import { describe, expect, it } from 'vitest';
import { api, createRoom, join, MIN, next, setClock, Socket, T0, upload } from './helpers';

const DAY = '2036-12-20';
const YESTERDAY = '2036-12-19';
const at = (min: number) => T0 + min * MIN;

/** Study from `from` to `from + minutes`, uploading a piece a minute. The socket stays open. */
async function study(roomId: string, s: Socket, cookie: string, from: number, minutes: number, tag: string, day = DAY, base = T0) {
  await setClock(roomId, base + from * MIN);
  await s.study();
  for (let i = 0; i < minutes; i++) {
    await setClock(roomId, base + (from + i + 1) * MIN);
    const res = await upload(roomId, cookie, day, `${tag}-${i}-piece`);
    if (res.status !== 200) throw new Error(`upload ${res.status}`);
  }
}
const pressStop = (s: Socket) => s.send({ camera: false });
/** Ask the server for a fresh state. */
const refresh = (s: Socket) => s.send({});

describe('endings', () => {
  it('finishes soon after Stop, even while the friend keeps the room open', async () => {
    const { roomId, owner } = await createRoom();
    const linh = await Socket.open(roomId, owner);
    const linhId = linh.last.me.id;
    await study(roomId, linh, owner, 0, 3, 'linh');
    await pressStop(linh);

    const an = await join(roomId, 'An');
    const s = await Socket.open(roomId, an.cookie);
    await s.study();
    await next(roomId, an.cookie, linhId, DAY); // starts watching
    await setClock(roomId, at(8));
    const r = await next(roomId, an.cookie, linhId, DAY);
    expect(r.end).toBe(true);
    // Also for a client that already had every piece.
    expect(await next(roomId, an.cookie, linhId, DAY, 3 * MIN)).toMatchObject({ pieces: [], end: true });
    await s.close();
    await linh.close();
  });

  it('is not the end while the friend is only on a break', async () => {
    const { roomId, owner } = await createRoom();
    const linh = await Socket.open(roomId, owner);
    await study(roomId, linh, owner, 0, 2, 'linh');
    await linh.send({ camera: true, recorder: true, onBreak: true, status: 'food' });
    const an = await join(roomId, 'An');
    const s = await Socket.open(roomId, an.cookie);
    await s.study();
    await next(roomId, an.cookie, linh.last.me.id, DAY);
    await setClock(roomId, at(30));
    expect((await next(roomId, an.cookie, linh.last.me.id, DAY)).end).toBe(false);
    await s.close();
    await linh.close();
  });
});

describe('a friend who comes back live', () => {
  it('pauses their recording and continues it from the same moment', async () => {
    const { roomId, owner } = await createRoom();
    let linh = await Socket.open(roomId, owner);
    const linhId = linh.last.me.id;
    await study(roomId, linh, owner, 0, 20, 'linh');
    await linh.close();

    const an = await join(roomId, 'An');
    await setClock(roomId, at(60));
    const s = await Socket.open(roomId, an.cookie);
    await s.study();
    await next(roomId, an.cookie, linhId, DAY);
    await setClock(roomId, at(65));
    expect((await next(roomId, an.cookie, linhId, DAY)).unlockedMs).toBe(5 * MIN);

    // Linh is live from 65 to 95 minutes, with a break in between.
    linh = await Socket.open(roomId, owner);
    await linh.study();
    await setClock(roomId, at(80));
    await linh.send({ camera: true, recorder: true, onBreak: true, status: 'walk' });
    await setClock(roomId, at(90));
    await linh.study();
    await setClock(roomId, at(95));
    expect((await next(roomId, an.cookie, linhId, DAY)).unlockedMs).toBe(5 * MIN);
    await linh.close();
    await setClock(roomId, at(97));
    expect((await next(roomId, an.cookie, linhId, DAY)).unlockedMs).toBe(7 * MIN);
    await s.close();
  });

  it('plays what they add, also for someone who had already seen everything', async () => {
    const { roomId, owner } = await createRoom();
    const linh = await Socket.open(roomId, owner);
    const linhId = linh.last.me.id;
    await study(roomId, linh, owner, 0, 3, 'one');
    await pressStop(linh);
    const an = await join(roomId, 'An');
    const s = await Socket.open(roomId, an.cookie);
    await s.study();
    await next(roomId, an.cookie, linhId, DAY);
    await setClock(roomId, at(40)); // An studies on, long after the 3 minutes are over
    expect((await next(roomId, an.cookie, linhId, DAY)).end).toBe(true);

    await study(roomId, linh, owner, 40, 5, 'two'); // Linh is back for 5 minutes
    await pressStop(linh);
    const r = await next(roomId, an.cookie, linhId, DAY, 3 * MIN);
    expect(r).toMatchObject({ unlockedMs: 3 * MIN, end: false });
    expect(r.pieces.map((p) => p.id)).toEqual(['two-0-piece', 'two-1-piece', 'two-2-piece']);
    await setClock(roomId, at(47));
    expect((await next(roomId, an.cookie, linhId, DAY)).unlockedMs).toBe(5 * MIN); // and moves on as An studies
    await s.close();
    await linh.close();
  });

  it('keeps the first arrival’s other recordings on screen', async () => {
    const y = T0 - 24 * 60 * MIN;
    const { roomId, owner } = await createRoom({ at: y });
    const an = await join(roomId, 'An');
    const binh = await join(roomId, 'Binh');
    for (const [p, tag] of [[an, 'an'], [binh, 'binh']] as const) {
      const s = await Socket.open(roomId, p.cookie);
      await study(roomId, s, p.cookie, 0, 2, tag, YESTERDAY, y);
      await s.close();
    }
    await setClock(roomId, T0);
    const linh = await Socket.open(roomId, owner);
    await linh.study();
    expect(linh.last.tiles).toHaveLength(2);
    await setClock(roomId, at(10));
    const anSock = await Socket.open(roomId, an.cookie);
    const seen = linh.next();
    await anSock.study();
    expect((await seen).tiles).toEqual([
      { kind: 'reel', memberId: binh.me.id, dayKey: YESTERDAY },
      { kind: 'live', memberId: an.me.id },
    ]);
    // An came second, so An sees only Linh.
    expect(anSock.last.tiles).toEqual([{ kind: 'live', memberId: linh.last.me.id }]);
    await anSock.close();
    await linh.close();
  });

  it('plays an older recording you add while that friend is live', async () => {
    const y = T0 - 24 * 60 * MIN;
    const { roomId, owner } = await createRoom({ at: y });
    const an = await join(roomId, 'An');
    let anSock = await Socket.open(roomId, an.cookie);
    await study(roomId, anSock, an.cookie, 0, 10, 'an', YESTERDAY, y);
    await anSock.close();
    await setClock(roomId, T0);
    const linh = await Socket.open(roomId, owner);
    await linh.study();
    await next(roomId, owner, an.me.id, YESTERDAY);
    await setClock(roomId, at(3));
    anSock = await Socket.open(roomId, an.cookie);
    await anSock.study(); // An's live video replaces yesterday's recording, 3 minutes in
    await setClock(roomId, at(5));
    await api(`/api/rooms/${roomId}/views`, { method: 'POST', cookie: owner, body: { memberId: an.me.id, dayKey: YESTERDAY, action: 'add' } });
    await setClock(roomId, at(6));
    expect((await next(roomId, owner, an.me.id, YESTERDAY)).unlockedMs).toBe(4 * MIN);
    await anSock.close();
    await linh.close();
  });
});

describe('who stayed with you', () => {
  it('tells only the person in the recording, and says who reached the end', async () => {
    const { roomId, owner } = await createRoom();
    const linh = await Socket.open(roomId, owner);
    const linhId = linh.last.me.id;
    await study(roomId, linh, owner, 0, 4, 'linh');
    await linh.close();

    const an = await join(roomId, 'An');
    const binh = await join(roomId, 'Binh');
    await setClock(roomId, at(60));
    const anSock = await Socket.open(roomId, an.cookie);
    await anSock.study();
    await next(roomId, an.cookie, linhId, DAY);
    await setClock(roomId, at(62));
    await anSock.close(); // An leaves after 2 minutes

    await setClock(roomId, at(100));
    const binhSock = await Socket.open(roomId, binh.cookie);
    await binhSock.study();
    await next(roomId, binh.cookie, linhId, DAY);
    await setClock(roomId, at(110)); // Binh studies 10 minutes, past the end
    expect((await binhSock.study()).me.company).toEqual([]);
    await binhSock.close();

    // Linh opens the room two days later and still learns about it.
    await setClock(roomId, at(48 * 60));
    const back = await Socket.open(roomId, owner);
    const company = [...back.last.me.company].sort((a, b) => a.name.localeCompare(b.name));
    expect(company).toEqual([
      { viewerId: an.me.id, name: 'An', viewerDay: DAY, dayKey: DAY, watchedMs: 2 * MIN, stayedToEnd: false },
      { viewerId: binh.me.id, name: 'Binh', viewerDay: DAY, dayKey: DAY, watchedMs: 4 * MIN, stayedToEnd: true },
    ]);
    await back.close();
  });

  it('counts neither breaks, nor time after removing it, nor under a minute', async () => {
    const { roomId, owner } = await createRoom();
    let linh = await Socket.open(roomId, owner);
    const linhId = linh.last.me.id;
    await study(roomId, linh, owner, 0, 20, 'linh');
    await linh.close();
    const an = await join(roomId, 'An');
    await setClock(roomId, at(60));
    const s = await Socket.open(roomId, an.cookie);
    await s.study();
    await next(roomId, an.cookie, linhId, DAY);

    await setClock(roomId, T0 + 60 * MIN + 30_000);
    linh = await Socket.open(roomId, owner);
    expect(linh.last.me.company).toEqual([]);

    await setClock(roomId, at(63));
    await s.send({ camera: true, recorder: true, onBreak: true, status: 'coffee' });
    await setClock(roomId, at(70));
    await s.study();
    await setClock(roomId, at(72));
    await api(`/api/rooms/${roomId}/views`, { method: 'POST', cookie: an.cookie, body: { memberId: linhId, dayKey: DAY, action: 'remove' } });
    await setClock(roomId, at(80));
    expect((await refresh(linh)).me.company).toMatchObject([{ name: 'An', watchedMs: 5 * MIN, stayedToEnd: false }]);
    await s.close();
    await linh.close();
  });
});
