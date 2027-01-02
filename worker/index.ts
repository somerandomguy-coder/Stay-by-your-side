// The Worker: serves the site and the API from one address, and forwards each room's
// requests to that room's Durable Object.
import { Hono, type Context } from 'hono';
import { routePartyTracksRequest } from 'partytracks/server';
import { PIECE_MAX_BYTES } from '../shared/limits';
import type { ApiError } from '../shared/protocol';
import { randomHex } from './crypto';
import { cookieToken, type Room } from './room';

export { Budget } from './budget';
export { Room } from './room';

type C = Context<{ Bindings: Env }>;
const app = new Hono<{ Bindings: Env }>();

const STATUS: Record<ApiError, number> = {
  not_found: 404, password: 401, pin: 401, pin_required: 401, locked: 429, removed: 403, name_required: 400,
  forbidden: 403, unauthorized: 401, bad_request: 400, not_yet: 404, too_large: 413, not_recorder: 409, limit: 429, full: 409, budget: 507,
};

const ROOM_ID = /^[0-9a-f]{32}$/;
const rooms = (c: C) => c.env.ROOM as unknown as DurableObjectNamespace<Room>;
const stub = (c: C, id: string) => rooms(c).get(rooms(c).idFromName(id));
const token = (c: C) => cookieToken(c.req.raw);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;
const readJson = async (c: C): Promise<Body> => (await c.req.json().catch(() => null)) ?? {};

function result(c: C, res: { ok: boolean }) {
  const r = res as { ok: boolean; error?: ApiError; retryAfterMs?: number } & Body;
  if (!r.ok) {
    // "Not yet" never says why, so the client can't tell where a recording ends.
    const body = r.error === 'not_yet' ? { error: 'not_yet' } : { error: r.error, retryAfterMs: r.retryAfterMs };
    return c.json(body, STATUS[r.error!] as 400);
  }
  const { ok: _ok, token: _t, ...rest } = r;
  return c.json(rest);
}

function setDeviceCookie(c: C, roomId: string, value: string) {
  // HttpOnly, Secure, SameSite and scoped to this room's API, so other rooms never see it.
  c.header('Set-Cookie',
    `sbys_device=${encodeURIComponent(value)}; Path=/api/rooms/${roomId}; HttpOnly; Secure; SameSite=Strict; Max-Age=${400 * 86400}`, { append: true });
}

// The WebSocket and every write must come from our own pages.
app.use('/api/*', async (c, next) => {
  const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method);
  const isWs = c.req.header('Upgrade')?.toLowerCase() === 'websocket';
  if (isWrite || isWs) {
    const origin = c.req.header('Origin');
    if (!origin || origin !== new URL(c.req.url).origin) return c.json({ error: 'forbidden' }, 403);
  }
  c.header('Cache-Control', 'no-store');
  await next();
});

app.use('/api/rooms/:id/*', async (c, next) => {
  if (!ROOM_ID.test(c.req.param('id')!)) return c.json({ error: 'not_found' }, 404);
  await next();
});

app.post('/api/rooms', async (c) => {
  const body = await readJson(c);
  const roomId = randomHex(16); // 128 random bits: the link is the key
  const r = await stub(c, roomId).create({
    roomId, name: body.name, password: body.password || undefined, timezone: body.timezone,
    language: body.language, creatorName: body.creatorName, pin: body.pin,
  });
  if (r.ok) setDeviceCookie(c, roomId, r.token);
  return r.ok ? c.json({ roomId, me: r.me }) : result(c, r);
});

app.get('/api/rooms/:id', async (c) => {
  if (!ROOM_ID.test(c.req.param('id'))) return c.json({ error: 'not_found' }, 404);
  const info = await stub(c, c.req.param('id')).info();
  return info ? c.json(info) : c.json({ error: 'not_found' }, 404);
});

app.get('/api/rooms/:id/me', async (c) => result(c, await stub(c, c.req.param('id')!).me(token(c))));

app.post('/api/rooms/:id/join', async (c) => {
  const body = await readJson(c);
  const r = await stub(c, c.req.param('id')!).join({ token: token(c), name: body.name, password: body.password, pin: body.pin });
  if (r.ok && 'token' in r && r.token) setDeviceCookie(c, c.req.param('id')!, r.token);
  return result(c, r);
});

app.post('/api/rooms/:id/language', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).setLanguage(token(c), body.language));
});

app.get('/api/rooms/:id/ws', async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') return c.text('expected websocket', 426);
  return stub(c, c.req.param('id')!).fetch(c.req.raw);
});

app.put('/api/rooms/:id/pieces/:pieceId', async (c) => {
  const len = Number(c.req.header('Content-Length') ?? 0);
  if (len > PIECE_MAX_BYTES) return c.json({ error: 'too_large' }, 413);
  const body = await c.req.arrayBuffer();
  return result(c, await stub(c, c.req.param('id')!).putPiece({
    token: token(c), pieceId: c.req.param('pieceId')!, dayKey: c.req.header('X-Day-Key') ?? '',
    durationMs: Number(c.req.header('X-Duration-Ms')), ageMs: Number(c.req.header('X-Age-Ms')), codec: c.req.header('X-Codec') ?? '', body,
  }));
});

app.get('/api/rooms/:id/reels/:memberId/:dayKey/next', async (c) => {
  const r = await stub(c, c.req.param('id')!).next({
    token: token(c), memberId: c.req.param('memberId')!, dayKey: c.req.param('dayKey')!, fromMs: Number(c.req.query('from') ?? 0),
  });
  return r.ok ? c.json(r.data) : result(c, r);
});

app.get('/api/rooms/:id/pieces/:pieceId', async (c) => {
  const r = await stub(c, c.req.param('id')!).getPiece({ token: token(c), pieceId: c.req.param('pieceId')! });
  if (!r.ok) return result(c, r);
  return new Response(r.body, {
    headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=3600' },
  });
});

app.get('/api/rooms/:id/my/:dayKey/pieces', async (c) =>
  result(c, await stub(c, c.req.param('id')!).myPieces(token(c), c.req.param('dayKey')!)));

app.get('/api/rooms/:id/my/:dayKey/lines', async (c) =>
  result(c, await stub(c, c.req.param('id')!).myLines(token(c), c.req.param('dayKey')!)));

// Our days: everyone who studied on a day that is over.
app.get('/api/rooms/:id/days', async (c) => result(c, await stub(c, c.req.param('id')!).days(token(c))));

app.get('/api/rooms/:id/days/:dayKey', async (c) =>
  result(c, await stub(c, c.req.param('id')!).minutesOf(token(c), c.req.param('dayKey')!)));

app.get('/api/rooms/:id/days/:dayKey/stills', async (c) => {
  const r = await stub(c, c.req.param('id')!).stills(token(c), c.req.param('dayKey')!, (c.req.query('ids') ?? '').split(',').filter(Boolean));
  if (!r.ok) return result(c, r);
  return new Response(r.body, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' } });
});

app.delete('/api/rooms/:id/reels/:memberId/:dayKey', async (c) =>
  result(c, await stub(c, c.req.param('id')!).deleteReel(token(c), c.req.param('memberId')!, c.req.param('dayKey')!)));

app.post('/api/rooms/:id/views', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).setView(token(c), String(body.memberId), String(body.dayKey), body.action));
});

// Copies of your recording in your other rooms. The ticket comes from the other room, so it proves
// that this browser is signed in to both.
app.post('/api/rooms/:id/share-ticket', async (c) => result(c, await stub(c, c.req.param('id')!).shareTicket(token(c))));
app.get('/api/rooms/:id/shares/:dayKey', async (c) => result(c, await stub(c, c.req.param('id')!).shares(token(c), c.req.param('dayKey')!)));
app.use('/api/rooms/:id/shares/:target/*', async (c, next) => {
  if (c.req.method !== 'GET' && !ROOM_ID.test(c.req.param('target')!)) return c.json({ error: 'not_found' }, 404);
  await next();
});
app.put('/api/rooms/:id/shares/:target/settings', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).setShare(token(c), c.req.param('target')!, !!body.on, !!body.subtitles, typeof body.ticket === 'string' ? body.ticket : undefined));
});
app.post('/api/rooms/:id/shares/:target/days/:dayKey', async (c) =>
  result(c, await stub(c, c.req.param('id')!).sendDay(token(c), c.req.param('target')!, c.req.param('dayKey')!)));
app.delete('/api/rooms/:id/shares/:target/days/:dayKey', async (c) =>
  result(c, await stub(c, c.req.param('id')!).takeBack(token(c), c.req.param('target')!, c.req.param('dayKey')!)));

/** Headers only carry plain letters, so the word list comes percent-encoded. */
const decoded = (v = '') => { try { return decodeURIComponent(v); } catch { return ''; } };

app.post('/api/rooms/:id/speech', async (c) => {
  const len = Number(c.req.header('Content-Length') ?? 0);
  if (len > PIECE_MAX_BYTES) return c.json({ error: 'too_large' }, 413);
  return result(c, await stub(c, c.req.param('id')!).speech({
    token: token(c), dayKey: c.req.header('X-Day-Key') ?? '', atMs: Number(c.req.header('X-At-Ms')),
    durationMs: Number(c.req.header('X-Duration-Ms')), audio: await c.req.arrayBuffer(), words: decoded(c.req.header('X-Words')),
  }));
});

app.put('/api/rooms/:id/lines/:lineId', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).editLine(token(c), Number(c.req.param('lineId')), body.text));
});
app.delete('/api/rooms/:id/lines/:lineId', async (c) =>
  result(c, await stub(c, c.req.param('id')!).deleteLine(token(c), Number(c.req.param('lineId')))));

app.post('/api/rooms/:id/admin/reset-pin', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).admin(token(c), 'reset-pin', String(body.memberId)));
});
app.post('/api/rooms/:id/admin/remove', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).admin(token(c), 'remove', String(body.memberId)));
});
app.post('/api/rooms/:id/admin/demo', async (c) => {
  const body = await readJson(c);
  return result(c, await stub(c, c.req.param('id')!).admin(token(c), 'demo', !!body.enabled));
});
app.delete('/api/rooms/:id/admin/room', async (c) => {
  const r = await stub(c, c.req.param('id')!).admin(token(c), 'delete-room');
  if (r.ok) c.header('Set-Cookie', `sbys_device=; Path=/api/rooms/${c.req.param('id')}; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
  return result(c, r);
});

// Live video: the SFU secret stays here. Only members of the room get through.
app.all('/api/rooms/:id/live/*', async (c) => {
  const id = c.req.param('id')!;
  if (!c.env.SFU_APP_ID || !c.env.SFU_APP_TOKEN) return c.json({ error: 'live video is not set up' }, 503);
  const me = await stub(c, id).me(token(c));
  if (!me.ok) return c.json({ error: 'unauthorized' }, 401);
  if (!(await stub(c, id).mayUseLive())) return c.json({ error: 'budget' }, 507);
  return routePartyTracksRequest({
    appId: c.env.SFU_APP_ID, token: c.env.SFU_APP_TOKEN, request: c.req.raw, prefix: `/api/rooms/${id}/live`,
    lockSessionToInitiator: true, // a session can only be used by the device that opened it
    turnServerAppId: c.env.TURN_APP_ID, turnServerAppToken: c.env.TURN_APP_TOKEN,
  });
});

// The public demo room: read-only, everything unlocked, no camera needed.
app.get('/api/demo/:id', async (c) => {
  if (!ROOM_ID.test(c.req.param('id'))) return c.json({ error: 'not_found' }, 404);
  return result(c, await stub(c, c.req.param('id')).demo());
});

app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));

export default app;
