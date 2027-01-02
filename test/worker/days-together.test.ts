// Our days: everyone who studied on a day that is over, and nothing from a day that isn't.
import { beforeEach, describe, expect, it } from 'vitest';
import { BUDGET_STILLS_PER_MONTH, STILLS_PER_REQUEST } from '../../shared/limits';
import type { PastDay, PastMinutes } from '../../shared/protocol';
import type { Budget } from '../../worker/budget';
import { api, createRoom, env, join, MIN, runInDurableObject, setClock, Socket, T0 } from './helpers';

const DAY = '2036-12-20';
const H = 60 * MIN;
const NEXT_MORNING = T0 + 24 * H; // 8am the day after

/** A file shaped like a recording: an index that says where the first picture is, then the picture. */
function recording(picture: number, size = 50) {
  const box = (type: string, body: number[]) => {
    const n = body.length + 8;
    return [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body];
  };
  const u32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const index = (offset: number) => box('moov', box('trak', box('mdia', box('minf', box('stbl', [
    ...box('stsz', [...u32(0), ...u32(0), ...u32(2), ...u32(size), ...u32(9)]), ...box('stco', [...u32(0), ...u32(1), ...u32(offset)]),
  ])))));
  const offset = index(0).length + 8;
  return new Uint8Array([...index(offset), ...box('mdat', [...new Array(size).fill(picture), ...new Array(9).fill(0)])]);
}

const send = (roomId: string, cookie: string, day: string, id: string, body: Uint8Array, ageMs?: number) => api(`/api/rooms/${roomId}/pieces/${id}`, {
  method: 'PUT', cookie, body,
  headers: { 'X-Day-Key': day, 'X-Duration-Ms': String(MIN), 'X-Codec': 'avc', ...(ageMs !== undefined ? { 'X-Age-Ms': String(ageMs) } : {}) },
});
const daysOf = async (roomId: string, cookie: string) => ((await (await api(`/api/rooms/${roomId}/days`, { cookie })).json()) as { days: PastDay[] }).days;
const dayOf = async (roomId: string, cookie: string, day = DAY) => ((await (await api(`/api/rooms/${roomId}/days/${day}`, { cookie })).json()) as { day: PastMinutes }).day;
const stillsOf = (roomId: string, cookie: string, ids: string[], day = DAY) => api(`/api/rooms/${roomId}/days/${day}/stills?ids=${ids.join(',')}`, { cookie });
const pictures = async (res: Response) => {
  const b = new Uint8Array(await res.arrayBuffer()), v = new DataView(b.buffer), out: (number | null)[] = [];
  for (let at = 0; at < b.length; at += 4 + v.getUint32(at)) out.push(v.getUint32(at) ? b[at + 4 + v.getUint32(at) - 1] : null);
  return out;
};

/** Linh from 8:00 and An from 9:00, two minutes each, with a break for Linh in between. */
async function aDay() {
  const { roomId, owner } = await createRoom();
  const an = await join(roomId, 'An');
  const linh = await Socket.open(roomId, owner);
  await linh.study();
  await setClock(roomId, T0 + MIN);
  expect((await send(roomId, owner, DAY, 'linh-00001', recording(1), MIN)).status).toBe(200);
  await setClock(roomId, T0 + H);
  const anS = await Socket.open(roomId, an.cookie);
  await anS.study();
  await setClock(roomId, T0 + H + 5 * MIN);
  expect((await send(roomId, an.cookie, DAY, 'an-0000001', recording(2), 5 * MIN)).status).toBe(200);
  expect((await send(roomId, owner, DAY, 'linh-00002', recording(3), 4 * MIN)).status).toBe(200);
  return { roomId, owner, an, linh, anS };
}

const clearUsed = () => runInDurableObject((env.BUDGET as unknown as DurableObjectNamespace<Budget>).getByName('site'),
  (_b: Budget, s: DurableObjectState) => { s.storage.sql.exec(`DELETE FROM used`); });

describe('our days', () => {
  beforeEach(clearUsed);

  it("keeps today locked, and shows it once it's over", async () => {
    const { roomId, owner, an, linh, anS } = await aDay();
    await linh.close(); await anS.close();
    expect(await daysOf(roomId, an.cookie)).toEqual([]);
    expect((await dayOf(roomId, an.cookie)).people).toEqual([]);
    expect(await pictures(await stillsOf(roomId, an.cookie, ['linh-00001']))).toEqual([null]);

    await setClock(roomId, NEXT_MORNING);
    expect((await daysOf(roomId, an.cookie)).map((d) => [d.dayKey, d.people.map((p) => [p.name, p.recordedMs])]))
      .toEqual([[DAY, [['Linh', 2 * MIN], ['An', MIN]]]]);
    const day = await dayOf(roomId, owner);
    // Each minute keeps the time it was really recorded, breaks and slow uploads included.
    expect(day.people.map((p) => p.minutes)).toEqual([
      [['linh-00001', T0, MIN], ['linh-00002', T0 + H + MIN, MIN]],
      [['an-0000001', T0 + H, MIN]],
    ]);
    const res = await stillsOf(roomId, an.cookie, ['an-0000001', 'not-a-piece', 'linh-00002']);
    expect(res.headers.get('Cache-Control')).toContain('private');
    expect(await pictures(res)).toEqual([2, null, 3]);
  });

  it('waits for someone who studies on through the night, and keeps it on the day they began', async () => {
    const { roomId, owner } = await createRoom({ at: T0 + 15 * H }); // 11pm
    const an = await join(roomId, 'An');
    const s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + 17 * H); // 1am
    expect((await send(roomId, owner, DAY, 'linh-night1', recording(5), 2 * MIN)).status).toBe(200);
    await setClock(roomId, T0 + 21 * H); // 5am, still going
    expect((await send(roomId, owner, DAY, 'linh-night2', recording(6), MIN)).status).toBe(200);
    expect(await daysOf(roomId, an.cookie)).toEqual([]);
    expect(await pictures(await stillsOf(roomId, an.cookie, ['linh-night1']))).toEqual([null]);

    await s.send({ camera: false });
    await setClock(roomId, T0 + 22 * H);
    expect((await dayOf(roomId, an.cookie)).people[0].minutes.map((m) => m[1])).toEqual([T0 + 17 * H - 2 * MIN, T0 + 21 * H - MIN]);
  });

  it('is only for people in the room', async () => {
    const { roomId, linh, anS } = await aDay();
    await linh.close(); await anS.close();
    await setClock(roomId, NEXT_MORNING);
    const other = await createRoom();
    for (const cookie of [undefined, other.owner]) {
      for (const path of ['days', `days/${DAY}`, `days/${DAY}/stills?ids=linh-00001`]) {
        expect((await api(`/api/rooms/${roomId}/${path}`, { cookie })).status).toBe(401);
      }
    }
  });

  it('leaves out anyone who deletes their day, or is removed from the room', async () => {
    const { roomId, owner, an, linh, anS } = await aDay();
    const linhId = linh.last.me.id;
    await linh.close(); await anS.close();
    await setClock(roomId, NEXT_MORNING);
    expect((await api(`/api/rooms/${roomId}/reels/${linhId}/${DAY}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
    expect((await dayOf(roomId, an.cookie)).people.map((p) => p.name)).toEqual(['An']);
    expect(await pictures(await stillsOf(roomId, an.cookie, ['linh-00001', 'an-0000001']))).toEqual([null, 2]);
    await api(`/api/rooms/${roomId}/admin/remove`, { method: 'POST', cookie: owner, body: { memberId: an.me.id } });
    expect(await daysOf(roomId, owner)).toEqual([]);
    expect(await pictures(await stillsOf(roomId, owner, ['an-0000001']))).toEqual([null]);
  });

  it('places recordings from before this by their length, and ignores nonsense ages', async () => {
    const { roomId, owner } = await createRoom();
    const s = await Socket.open(roomId, owner);
    await s.study();
    await setClock(roomId, T0 + 10 * MIN);
    await send(roomId, owner, DAY, 'no-age-001', recording(1));
    await send(roomId, owner, DAY, 'future-001', recording(1), -H);
    await send(roomId, owner, DAY, 'ancient-01', recording(1), 1e15);
    await runInDurableObject((env.ROOM as unknown as DurableObjectNamespace).getByName(roomId), (_r, st: DurableObjectState) => {
      st.storage.sql.exec(`INSERT INTO piece (id, member_id, day_key, start_ms, duration_ms, r2_key, codec, bytes) SELECT 'old-000001', member_id, day_key, 180000, 60000, 'nowhere', 'avc', 1 FROM piece LIMIT 1`);
    });
    await s.close();
    await setClock(roomId, NEXT_MORNING);
    const minutes = (await dayOf(roomId, owner)).people[0].minutes;
    expect(Object.fromEntries(minutes.map((m) => [m[0], (m[1] - T0) / MIN]))).toEqual({ 'no-age-001': 9, 'future-001': 9, 'ancient-01': 0, 'old-000001': 3 });
    expect(await pictures(await stillsOf(roomId, owner, ['old-000001']))).toEqual([null]); // its file is gone: a gap, not an error
  });

  it('stops before it can cost money', async () => {
    const { roomId, owner, linh, anS } = await aDay();
    await linh.close(); await anS.close();
    await setClock(roomId, NEXT_MORNING);
    expect((await stillsOf(roomId, owner, Array.from({ length: STILLS_PER_REQUEST + 1 }, () => 'linh-00001'))).status).toBe(400);
    expect((await stillsOf(roomId, owner, [])).status).toBe(400);
    await runInDurableObject((env.BUDGET as unknown as DurableObjectNamespace<Budget>).getByName('site'), (_b: Budget, s: DurableObjectState) => {
      s.storage.sql.exec(`INSERT INTO used VALUES ('stills', ?, ?)`, new Date().toISOString().slice(0, 7), BUDGET_STILLS_PER_MONTH - 1);
    });
    expect((await stillsOf(roomId, owner, ['linh-00001', 'linh-00002'])).status).toBe(507);
    expect((await stillsOf(roomId, owner, ['linh-00001'])).status).toBe(200);
  });
});
