// The promise that matters most: the site stops before it can cost money.
import { beforeEach, describe, expect, it } from 'vitest';
import { BUDGET_LIVE_BYTES_PER_MONTH, BUDGET_SPEECH_MS_PER_DAY, BUDGET_STORED_BYTES, BUDGET_UPLOADS_PER_MONTH, LIVE_BYTES_PER_MS } from '../../shared/limits';
import type { Budget } from '../../worker/budget';
import { api, createRoom, env, join, MIN, runInDurableObject, setClock, Socket, stubOf, T0, upload } from './helpers';
import type { Room } from '../../worker/room';

const DAY = '2036-12-20';
const ns = () => env.BUDGET as unknown as DurableObjectNamespace<Budget>;
const budget = () => ns().get(ns().idFromName('site'));
const rows = (q: string, ...a: SqlStorageValue[]) =>
  runInDurableObject(budget(), (_b: Budget, s: DurableObjectState) => s.storage.sql.exec(q, ...a).toArray());
const stored = async () => Number((await rows(`SELECT COALESCE(SUM(bytes), 0) AS n FROM stored`))[0].n);

async function studying() {
  const { roomId, owner } = await createRoom();
  const s = await Socket.open(roomId, owner);
  await s.study();
  await setClock(roomId, T0 + 10 * MIN);
  return { roomId, owner, s };
}

describe('spending limits', () => {
  beforeEach(async () => { await rows(`DELETE FROM stored`); await rows(`DELETE FROM used`); });

  it('counts stored video, and gives the space back when a recording is deleted', async () => {
    const { roomId, owner, s } = await studying();
    expect((await upload(roomId, owner, DAY, 'piece-0001', MIN, 1000)).status).toBe(200);
    expect((await upload(roomId, owner, DAY, 'piece-0002', MIN, 500)).status).toBe(200);
    expect((await upload(roomId, owner, DAY, 'piece-0002', MIN, 500)).status).toBe(200); // a retry isn't counted twice
    expect(await stored()).toBe(1500);
    const me = s.last.me.id;
    expect((await api(`/api/rooms/${roomId}/reels/${me}/${DAY}`, { method: 'DELETE', cookie: owner })).status).toBe(200);
    expect(await stored()).toBe(0);
  });

  it('refuses uploads, and stores nothing, once the whole site is full', async () => {
    const { roomId, owner } = await studying();
    await budget().setStored('another-room', BUDGET_STORED_BYTES - 1500);
    expect((await upload(roomId, owner, DAY, 'piece-0001', MIN, 1000)).status).toBe(200);
    const res = await upload(roomId, owner, DAY, 'piece-0002', MIN, 1000);
    expect(res.status).toBe(507);
    expect((await env.VIDEOS.list({ prefix: `rooms/${roomId}/` })).objects).toHaveLength(1);
    await budget().setStored('another-room', 0);
    expect((await upload(roomId, owner, DAY, 'piece-0002', MIN, 1000)).status).toBe(200); // the saved piece gets in later
  });

  it('holds the line when many uploads arrive at once', async () => {
    const b = budget();
    await b.setStored('another-room', BUDGET_STORED_BYTES - 3000);
    const ok = await Promise.all(Array.from({ length: 10 }, () => b.reserveUpload('room', 1000)));
    expect(ok.filter(Boolean)).toHaveLength(3);
  });

  it('stops at the monthly number of uploads and the daily subtitle time', async () => {
    const { roomId, owner } = await studying();
    await rows(`INSERT INTO used VALUES ('uploads', ?, ?)`, new Date().toISOString().slice(0, 7), BUDGET_UPLOADS_PER_MONTH);
    expect((await upload(roomId, owner, DAY, 'piece-0001')).status).toBe(507);
    const speak = () => api(`/api/rooms/${roomId}/speech`, {
      method: 'POST', cookie: owner, body: new Uint8Array(100), headers: { 'X-Day-Key': DAY, 'X-At-Ms': '0', 'X-Duration-Ms': '10000' },
    });
    expect((await speak()).status).toBe(200);
    await rows(`UPDATE used SET amount = ? WHERE what = 'speech'`, BUDGET_SPEECH_MS_PER_DAY);
    expect((await speak()).status).toBe(507);
  });

  it('allows live video only in approved rooms, and turns it off when the month is used up', async () => {
    const { roomId, s } = await studying();
    const state = () => runInDurableObject(stubOf(roomId), (room: Room) => room.buildState(s.last.me.id, 'x')!.liveEnabled);
    const set = (v: Partial<Env>) => runInDurableObject(stubOf(roomId), (room: Room) => { Object.assign((room as unknown as { env: Env }).env, v); });
    await set({ SFU_APP_ID: 'test', SFU_APP_TOKEN: 'test', LIVE_ROOMS: '' });
    expect(await state()).toBe(false); // keys alone aren't enough
    await set({ LIVE_ROOMS: 'ffffffffffffffffffffffffffffffff' });
    expect(await state()).toBe(false);
    await set({ LIVE_ROOMS: `ffffffffffffffffffffffffffffffff, ${roomId}` });
    expect(await state()).toBe(true);
    expect(await stubOf(roomId).mayUseLive()).toBe(true);
    await budget().addLive(BUDGET_LIVE_BYTES_PER_MONTH);
    expect(await stubOf(roomId).mayUseLive()).toBe(false);
    expect(await state()).toBe(false);
    await set({ SFU_APP_ID: undefined, SFU_APP_TOKEN: undefined, LIVE_ROOMS: undefined });
  });

  it('counts live video by how many people receive how many friends', async () => {
    const { roomId, s } = await studying();
    const set = (v: Partial<Env>) => runInDurableObject(stubOf(roomId), (room: Room) => { Object.assign((room as unknown as { env: Env }).env, v); });
    await set({ SFU_APP_ID: 'test', SFU_APP_TOKEN: 'test', LIVE_ROOMS: roomId });
    const an = await Socket.open(roomId, (await join(roomId, 'An')).cookie);
    const bo = await Socket.open(roomId, (await join(roomId, 'Bo')).cookie);
    const video = { sessionId: 's', trackName: 't', location: 'remote' };
    const publish = (x: Socket, tracks: object) => x.send({ camera: true, tracks } as never);
    await publish(s, { video });
    await publish(an, { video }); // 2 people sending, each to the 2 others: 4 streams
    await setClock(roomId, T0 + 20 * MIN);
    await bo.close();
    await new Promise((r) => setTimeout(r, 100));
    const used = Number((await rows(`SELECT amount FROM used WHERE what = 'live'`))[0]?.amount ?? 0);
    expect(used).toBe(4 * 10 * MIN * LIVE_BYTES_PER_MS);
    await set({ SFU_APP_ID: undefined, SFU_APP_TOKEN: undefined, LIVE_ROOMS: undefined });
  });
});
