// Study once, appear in several rooms.
import { beforeEach, describe, expect, it } from 'vitest';
import { BUDGET_STORED_BYTES } from '../../shared/limits';
import type { ShareInfo } from '../../shared/protocol';
import type { Budget } from '../../worker/budget';
import { Room } from '../../worker/room';
import { api, createRoom, env, join, MIN, next, runInDurableObject, setClock, Socket, stubOf, T0, upload } from './helpers';

const DAY = '2036-12-20';
const budget = () => { const ns = env.BUDGET as unknown as DurableObjectNamespace<Budget>; return ns.get(ns.idFromName('site')); };
const settled = (roomId: string) => runInDurableObject(stubOf(roomId), (r: Room) => r.sharingSettled());
const rows = (roomId: string, q: string) => runInDurableObject(stubOf(roomId), (_r: Room, s: DurableObjectState) => s.storage.sql.exec(q).toArray());
const files = async (roomId: string) => (await env.VIDEOS.list({ prefix: `rooms/${roomId}/` })).objects.length;

/** Linh owns room A, and is also in B, where Bo is. */
async function twoRooms(timezone?: string) {
  const a = await createRoom();
  const b = await createRoom({ timezone });
  const bo = await join(b.roomId, 'Bo');
  const clock = async (ms: number) => { await setClock(a.roomId, ms); await setClock(b.roomId, ms); };
  const settings = (body: object, cookie = a.owner) => api(`/api/rooms/${a.roomId}/shares/${b.roomId}/settings`, { method: 'PUT', cookie, body });
  const ticket = async () => ((await (await api(`/api/rooms/${b.roomId}/share-ticket`, { method: 'POST', cookie: b.owner })).json()) as { ticket: string }).ticket;
  const share = async (subtitles = false) => { expect((await settings({ on: true, subtitles, ticket: await ticket() })).status).toBe(200); };
  const list = async () => ((await (await api(`/api/rooms/${a.roomId}/shares/${DAY}`, { cookie: a.owner })).json()) as { shares: ShareInfo[] }).shares;
  const day = (method: string) => api(`/api/rooms/${a.roomId}/shares/${b.roomId}/days/${DAY}`, { method, cookie: a.owner });
  const s = await Socket.open(a.roomId, a.owner);
  await s.study();
  const record = async (from: number, to: number) => {
    for (let i = from; i < to; i++) { await clock(T0 + (i + 1) * MIN); expect((await upload(a.roomId, a.owner, DAY, `linh-${i}-piece`)).status).toBe(200); }
    await settled(a.roomId);
  };
  const boSees = async () => { const w = await Socket.open(b.roomId, bo.cookie); const st = w.last; await w.close(); return st; };
  return { a, b, bo, clock, settings, ticket, share, list, day, s, record, boSees };
}

describe('sharing with another room', () => {
  beforeEach(async () => { await runInDurableObject(budget(), (_b: Budget, s: DurableObjectState) => { s.storage.sql.exec(`DELETE FROM stored`); s.storage.sql.exec(`DELETE FROM used`); }); });

  it('copies each minute from when it is turned on, and the friend there plays it as usual', async () => {
    const { b, bo, clock, share, list, s, record, boSees } = await twoRooms();
    await record(0, 2);
    expect((await boSees()).recordings).toEqual([]);
    await share();
    await record(2, 5);
    expect(await list()).toMatchObject([{ roomId: b.roomId, on: true, sentMs: 3 * MIN, waitingMs: 0, unsentMs: 2 * MIN }]);
    const st = await boSees();
    expect(st.recordings).toMatchObject([{ dayKey: DAY, recordedMs: 3 * MIN, startedAt: T0 }]);
    expect(st.members.find((m) => m.name === 'Linh')).toMatchObject({ online: false, todayRank: 1 });
    expect(JSON.stringify(st)).not.toContain('share'); // friends never learn it comes from elsewhere

    // Bo studies with it: it unlocks at real speed, and ends only once Linh has really stopped.
    const linh = st.recordings[0].memberId;
    const w = await Socket.open(b.roomId, bo.cookie);
    await w.study();
    expect((await next(b.roomId, bo.cookie, linh, DAY)).pieces.length).toBeLessThanOrEqual(3);
    await s.send({ camera: true, onBreak: true });
    await settled(s.last.room.id);
    await clock(T0 + 25 * MIN); // a 20-minute break is not the end
    expect((await next(b.roomId, bo.cookie, linh, DAY)).end).toBe(false);
    await s.close();
    await settled(s.last.room.id);
    await clock(T0 + 28 * MIN);
    expect((await next(b.roomId, bo.cookie, linh, DAY)).end).toBe(true);
    await w.close();
  });

  it('sends what was recorded earlier only when asked, once, and stops when turned off', async () => {
    const { a, b, settings, share, list, day, record, boSees, s } = await twoRooms();
    await record(0, 3);
    await share();
    expect((await day('POST')).status).toBe(200);
    expect((await day('POST')).status).toBe(200);
    await settled(a.roomId);
    expect((await list())[0]).toMatchObject({ sentMs: 3 * MIN, unsentMs: 0 });
    expect(await files(b.roomId)).toBe(3);
    expect((await settings({ on: false, subtitles: false })).status).toBe(200);
    await record(3, 5);
    expect((await boSees()).recordings[0].recordedMs).toBe(3 * MIN);
    expect((await list())[0]).toMatchObject({ on: false, unsentMs: 2 * MIN });
    await s.close();
  });

  it('needs a fresh ticket from the other room, usable once', async () => {
    const { a, b, settings, ticket, clock } = await twoRooms();
    expect((await settings({ on: true })).status).toBe(404);
    expect((await settings({ on: true, ticket: 'made-up' })).status).toBe(401);
    expect((await api(`/api/rooms/${b.roomId}/share-ticket`, { method: 'POST', cookie: a.owner })).status).toBe(401); // not signed in there
    const old = await ticket();
    await clock(T0 + 3 * MIN);
    expect((await settings({ on: true, ticket: old })).status).toBe(401);
    const good = await ticket();
    expect((await settings({ on: true, ticket: good })).status).toBe(200);
    expect((await settings({ on: true, ticket: good })).status).toBe(401);
    expect((await api(`/api/rooms/${a.roomId}/shares/${a.roomId}/settings`, { method: 'PUT', cookie: a.owner, body: { on: true, ticket: 'x' } })).status).toBe(400);
  });

  it('deleting takes back every copy, here and there, but not what was recorded there', async () => {
    const { a, b, clock, share, s, record, boSees, day, list } = await twoRooms();
    await share();
    await record(0, 2);
    await s.close();
    // Later Linh studies in B itself, then in A again.
    const inB = await Socket.open(b.roomId, b.owner);
    await clock(T0 + 10 * MIN);
    await inB.study();
    await clock(T0 + 11 * MIN);
    expect(await (await upload(b.roomId, b.owner, DAY, 'own-piece-1')).json()).toEqual({ startMs: 2 * MIN });
    await inB.close();
    expect((await boSees()).recordings[0].recordedMs).toBe(3 * MIN);

    expect((await day('DELETE')).status).toBe(200);
    expect((await list())[0]).toMatchObject({ sentMs: 0, unsentMs: 2 * MIN });
    expect((await boSees()).recordings[0].recordedMs).toBe(MIN);
    expect(await rows(b.roomId, `SELECT id, start_ms FROM piece`)).toEqual([{ id: 'own-piece-1', start_ms: 0 }]); // no gap left behind
    expect(await files(b.roomId)).toBe(1);

    await day('POST'); // send it again, then delete the recording itself
    await settled(a.roomId);
    expect(await files(b.roomId)).toBe(3);
    const me = s.last.me.id;
    expect((await api(`/api/rooms/${a.roomId}/reels/${me}/${DAY}`, { method: 'DELETE', cookie: a.owner })).status).toBe(200);
    expect(await files(a.roomId)).toBe(0);
    expect(await files(b.roomId)).toBe(1);
  });

  it('copies subtitles only if you allow it, at the right moment, and deletes them everywhere', async () => {
    const { a, b, settings, share, s, record } = await twoRooms();
    await record(0, 2);
    await share(false);
    const speak = async (atMs: number) => {
      const r = await api(`/api/rooms/${a.roomId}/speech`, { method: 'POST', cookie: a.owner, body: new Uint8Array(100), headers: { 'X-Day-Key': DAY, 'X-At-Ms': String(atMs), 'X-Duration-Ms': '5000' } });
      return ((await r.json()) as { line: { id: number } }).line.id;
    };
    await speak(130_000);
    await settings({ on: true, subtitles: true });
    const id = await speak(150_000); // spoken during minute 3, which isn't uploaded yet
    await settled(a.roomId);
    expect(await rows(b.roomId, `SELECT * FROM line`)).toEqual([]);
    await record(2, 3); // minute 3 of A is minute 1 of B
    expect(await rows(b.roomId, `SELECT at_ms, text FROM line`)).toEqual([{ at_ms: 30_000, text: '(test) 5s of speech' }]);
    // A correction reaches the copy too, without making a second one.
    expect((await api(`/api/rooms/${a.roomId}/lines/${id}`, { method: 'PUT', cookie: a.owner, body: { text: 'fixed' } })).status).toBe(200);
    await settled(a.roomId);
    expect(await rows(b.roomId, `SELECT at_ms, text FROM line`)).toEqual([{ at_ms: 30_000, text: 'fixed' }]);
    expect(await rows(a.roomId, `SELECT * FROM share_line WHERE sent = 0`)).toEqual([]);
    expect((await api(`/api/rooms/${a.roomId}/lines/${id}`, { method: 'DELETE', cookie: a.owner })).status).toBe(200);
    expect(await rows(b.roomId, `SELECT * FROM line`)).toEqual([]);
    await s.close();
  });

  it('keeps copies waiting while the site is full, and sends them later', async () => {
    const { a, b, share, s, record, list } = await twoRooms();
    await share();
    await budget().setStored('someone-else', BUDGET_STORED_BYTES - 1000); // room for exactly one more piece: A's own
    await record(0, 1);
    expect(await files(a.roomId)).toBe(1);
    expect((await list())[0]).toMatchObject({ sentMs: 0, waitingMs: MIN });
    await budget().setStored('someone-else', 0);
    await runInDurableObject(stubOf(a.roomId), (r: Room) => r.alarm()); // the retry; not the daily cleanup
    expect((await list())[0]).toMatchObject({ sentMs: MIN, waitingMs: 0 });
    expect(await files(b.roomId)).toBe(1);
    await s.close();
  });

  it('records each minute once when both rooms are open', async () => {
    const { b, share, s, record } = await twoRooms();
    await share();
    const inB = await Socket.open(b.roomId, b.owner);
    await inB.study();
    await record(0, 2);
    expect(await files(b.roomId)).toBe(0);
    await inB.close();
    await s.close();
  });

  it('uses the other room\'s calendar', async () => {
    const { b, share, s, record } = await twoRooms('America/Los_Angeles'); // 5pm on the 19th there
    await share();
    await record(0, 1);
    expect(await rows(b.roomId, `SELECT day_key FROM study_day`)).toEqual([{ day_key: '2036-12-19' }]);
    await s.close();
  });

  it('works in rooms made before sharing existed', async () => {
    const { roomId } = await createRoom();
    const columns = await runInDurableObject(stubOf(roomId), (_r: Room, s: DurableObjectState) => {
      for (const t of ['piece', 'line']) s.storage.sql.exec(`ALTER TABLE ${t} DROP COLUMN source`);
      for (const t of ['share_out', 'share_piece', 'share_line', 'share_in']) s.storage.sql.exec(`DROP TABLE ${t}`);
      new Room(s, env as unknown as Env); // what happens when the updated site first wakes an old room
      return ['piece', 'line', 'share_in'].map((t) => s.storage.sql.exec(`SELECT COUNT(*) AS n FROM pragma_table_info('${t}') WHERE name IN ('source', 'source_room')`).one().n);
    });
    expect(columns).toEqual([1, 1, 1]);
  });

  it('stops by itself when you are removed from the other room, or it is deleted', async () => {
    const { a, bo, b, clock, share, list, record, s } = await twoRooms();
    // Bo studies in a room of his own and shares to B, which Linh owns.
    const mine = await createRoom();
    const t = ((await (await api(`/api/rooms/${b.roomId}/share-ticket`, { method: 'POST', cookie: bo.cookie })).json()) as { ticket: string }).ticket;
    await api(`/api/rooms/${mine.roomId}/shares/${b.roomId}/settings`, { method: 'PUT', cookie: mine.owner, body: { on: true, ticket: t } });
    const bs = await Socket.open(mine.roomId, mine.owner);
    await bs.study();
    await api(`/api/rooms/${b.roomId}/admin/remove`, { method: 'POST', cookie: b.owner, body: { memberId: bo.me.id } });
    await setClock(mine.roomId, T0 + MIN);
    await clock(T0 + MIN);
    expect((await upload(mine.roomId, mine.owner, DAY, 'bo-piece-1')).status).toBe(200);
    await settled(mine.roomId);
    expect(await files(b.roomId)).toBe(0);
    expect(await rows(mine.roomId, `SELECT * FROM share_out`)).toEqual([]);
    await bs.close();

    await share();
    await api(`/api/rooms/${b.roomId}/admin/room`, { method: 'DELETE', cookie: b.owner });
    await record(1, 2);
    expect(await list()).toEqual([]);
    expect(await files(a.roomId)).toBe(1);
    expect(await files(b.roomId)).toBe(0);
    await s.close();
  });
});
