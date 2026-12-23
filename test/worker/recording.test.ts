import { describe, expect, it } from 'vitest';
import { api, createRoom, join, MIN, next, setClock, Socket, T0, upload } from './helpers';

const DAY = '2036-12-20';

/** Linh studies for `minutes`, uploading one piece per minute, then leaves. */
async function linhStudies(roomId: string, owner: string, minutes: number, start = T0) {
  await setClock(roomId, start);
  const s = await Socket.open(roomId, owner);
  await s.study();
  for (let i = 0; i < minutes; i++) {
    await setClock(roomId, start + (i + 1) * MIN);
    expect((await upload(roomId, owner, DAY, `linh-${i}-piece`)).status).toBe(200);
  }
  await s.close();
  return s;
}

describe('recording', () => {
  it('stores pieces in order, safe to retry, and gives the rank badge after the first minute', async () => {
    const { roomId, owner } = await createRoom();
    const s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + 30_000);
    const half = await upload(roomId, owner, DAY, 'piece-aaaa', 30_000);
    expect(await half.json()).toEqual({ startMs: 0 });
    // Retrying the same piece changes nothing.
    expect(await (await upload(roomId, owner, DAY, 'piece-aaaa', 30_000)).json()).toEqual({ startMs: 0 });
    await setClock(roomId, T0 + 90_000);
    const state = s.next();
    expect(await (await upload(roomId, owner, DAY, 'piece-bbbb')).json()).toEqual({ startMs: 30_000 });
    expect((await state).me).toMatchObject({ rank: 1, recordedMs: 90_000 });
    await s.close();
  });

  it('refuses more recorded time than real time since the session started', async () => {
    const { roomId, owner } = await createRoom();
    const s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + MIN);
    expect((await upload(roomId, owner, DAY, 'p-000001')).status).toBe(200);
    expect((await upload(roomId, owner, DAY, 'p-000002')).status).toBe(200); // within the slack
    const third = await upload(roomId, owner, DAY, 'p-000003');
    expect(third.status).toBe(429);
    await s.close();
  });

  it('refuses pieces over 2 MB or 60 seconds, and from a device that is not recording', async () => {
    const { roomId, owner } = await createRoom();
    const s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + 10 * MIN);
    expect((await upload(roomId, owner, DAY, 'p-big0001', MIN, 2 * 1024 * 1024 + 1)).status).toBe(413);
    expect((await upload(roomId, owner, DAY, 'p-long0001', 70_000)).status).toBe(400);

    // Linh's second device is just watching, so it can't upload.
    const second = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Linh', pin: '1234' } });
    const cookie2 = second.headers.get('Set-Cookie')!.split(';')[0];
    expect((await upload(roomId, cookie2, DAY, 'p-other001')).status).toBe(409);
    await s.close();
  });

  it('keeps one recording per day across refreshes and short disconnects', async () => {
    const { roomId, owner } = await createRoom();
    let s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + 10 * MIN);
    await s.close(); // dropped connection
    await setClock(roomId, T0 + 11 * MIN);
    s = await Socket.open(roomId, owner);
    const st = await s.study();
    // The 1-minute gap still counts, so 11 minutes of study.
    expect(st.me.activeMs).toBe(11 * MIN);
    expect(st.me.sessionDay).toBe(DAY);
    await s.close();
    await setClock(roomId, T0 + 20 * MIN); // gone 9 minutes: that gap doesn't count
    s = await Socket.open(roomId, owner);
    expect((await s.study()).me.activeMs).toBe(11 * MIN);
    await s.close();
  });
});

describe('locked playback', () => {
  it('releases a recording only as fast as the viewer studies', async () => {
    const { roomId, owner } = await createRoom();
    await linhStudies(roomId, owner, 6);
    const linhId = ((await (await api(`/api/rooms/${roomId}/me`, { cookie: owner })).json()) as { me: { id: string } }).me.id;

    await setClock(roomId, T0 + 60 * MIN);
    const an = await join(roomId, 'An');
    const s = await Socket.open(roomId, an.cookie);
    expect(s.last.tiles).toEqual([{ kind: 'reel', memberId: linhId, dayKey: DAY }]);

    // Before An studies: minute 0 plus 2 minutes of look-ahead.
    let r = await next(roomId, an.cookie, linhId, DAY);
    expect(r.pieces.map((p) => p.startMs)).toEqual([0, MIN, 2 * MIN]);
    expect(r.end).toBe(false);

    // A locked piece can't be fetched directly.
    const locked = await api(`/api/rooms/${roomId}/pieces/linh-4-piece`, { cookie: an.cookie });
    expect(locked.status).toBe(404);
    expect(await locked.json()).toEqual({ error: 'not_yet' });
    const missing = await api(`/api/rooms/${roomId}/pieces/no-such-piece`, { cookie: an.cookie });
    expect(await missing.json()).toEqual({ error: 'not_yet' });
    expect((await api(`/api/rooms/${roomId}/pieces/linh-0-piece`, { cookie: an.cookie })).status).toBe(200);

    // Waiting without studying unlocks nothing.
    await setClock(roomId, T0 + 90 * MIN);
    r = await next(roomId, an.cookie, linhId, DAY);
    expect(r.unlockedMs).toBe(0);

    await s.study();
    await setClock(roomId, T0 + 93 * MIN);
    r = await next(roomId, an.cookie, linhId, DAY);
    expect(r.unlockedMs).toBe(3 * MIN);
    expect(r.pieces.map((p) => p.startMs)).toEqual([0, MIN, 2 * MIN, 3 * MIN, 4 * MIN]);
    expect(r.end).toBe(false); // the last piece stays hidden until reached

    // A 5-minute break unlocks nothing.
    await s.send({ camera: true, recorder: true, onBreak: true, status: 'coffee' });
    await setClock(roomId, T0 + 98 * MIN);
    expect((await next(roomId, an.cookie, linhId, DAY)).unlockedMs).toBe(3 * MIN);
    await s.study();
    await setClock(roomId, T0 + 100 * MIN);
    r = await next(roomId, an.cookie, linhId, DAY, 5 * MIN);
    expect(r.unlockedMs).toBe(5 * MIN);
    expect(r.pieces.map((p) => p.startMs)).toEqual([5 * MIN]);
    expect(r.end).toBe(true);
    await s.close();
  });

  it('shows a break card to live friends and records nothing during the break', async () => {
    const { roomId, owner } = await createRoom();
    const an = await join(roomId, 'An');
    const linh = await Socket.open(roomId, owner);
    const anSock = await Socket.open(roomId, an.cookie);
    await linh.study();
    const seen = anSock.next();
    await setClock(roomId, T0 + 5 * MIN);
    await linh.send({ camera: true, recorder: true, onBreak: true, status: 'food' });
    const st = await seen;
    const linhState = st.members.find((m) => m.name === 'Linh')!;
    expect(linhState).toMatchObject({ onBreak: true, status: 'food', breakStartedAt: T0 + 5 * MIN });
    expect(st.tiles).toContainEqual({ kind: 'break', memberId: linhState.id });
    await setClock(roomId, T0 + 10 * MIN);
    const back = await linh.study();
    expect(back.me.activeMs).toBe(5 * MIN);
    await linh.close();
    await anSock.close();
  });

  it('saves subtitles at their recording position and sends them with their piece', async () => {
    const { roomId, owner } = await createRoom();
    const s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + 3 * MIN);
    await upload(roomId, owner, DAY, 'sub-piece-1');
    await upload(roomId, owner, DAY, 'sub-piece-2');
    await upload(roomId, owner, DAY, 'sub-piece-3'); // the final piece, held back from An
    const res = await api(`/api/rooms/${roomId}/speech`, {
      method: 'POST', cookie: owner, body: new Uint8Array(3200),
      headers: { 'X-Day-Key': DAY, 'X-At-Ms': String(75_000), 'X-Duration-Ms': '4000' },
    });
    const { line } = (await res.json()) as { line: { id: number; text: string } };
    expect(line.text).toContain('4s of speech');
    await s.close();

    const linhId = s.last.me.id;
    const an = await join(roomId, 'An');
    await setClock(roomId, T0 + 30 * MIN);
    const r = await next(roomId, an.cookie, linhId, DAY);
    expect(r.pieces[0].lines).toEqual([]);
    expect(r.pieces[1].lines.map((l) => l.text)).toEqual([line.text]);

    // You can correct your own lines, but not someone else's. Friends see the new words.
    const edit = (cookie: string, text: unknown) => api(`/api/rooms/${roomId}/lines/${line.id}`, { method: 'PUT', cookie, body: { text } });
    expect((await edit(an.cookie, 'hacked')).status).toBe(403);
    for (const bad of ['  ', 'x'.repeat(501), 5]) expect((await edit(owner, bad)).status).toBe(400);
    expect((await edit(owner, ' Học Tailscale ')).status).toBe(200);
    expect((await next(roomId, an.cookie, linhId, DAY)).pieces[1].lines.map((l) => l.text)).toEqual(['Học Tailscale']);

    // Your own words arrive with the speech and are used right away.
    const spoken = await api(`/api/rooms/${roomId}/speech`, {
      method: 'POST', cookie: owner, body: new Uint8Array(100),
      headers: { 'X-Day-Key': DAY, 'X-At-Ms': '80000', 'X-Duration-Ms': '4000', 'X-Words': encodeURIComponent('speech = tiếng nói') },
    });
    expect(((await spoken.json()) as { line: { text: string } }).line.text).toBe('(test) 4s of tiếng nói');

    // You can delete your own lines, but not someone else's.
    expect((await api(`/api/rooms/${roomId}/lines/${line.id}`, { method: 'DELETE', cookie: an.cookie })).status).toBe(403);
    expect((await api(`/api/rooms/${roomId}/lines/${line.id}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
  });

  it('lets you delete your own recording', async () => {
    const { roomId, owner } = await createRoom();
    const linh = await linhStudies(roomId, owner, 2);
    const linhId = linh.last.me.id;
    const an = await join(roomId, 'An');
    expect((await api(`/api/rooms/${roomId}/reels/${linhId}/${DAY}`, { method: 'DELETE', cookie: an.cookie })).status).toBe(403);
    expect((await api(`/api/rooms/${roomId}/reels/${linhId}/${DAY}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
    expect((await next(roomId, an.cookie, linhId, DAY)).pieces).toEqual([]);
  });
});
