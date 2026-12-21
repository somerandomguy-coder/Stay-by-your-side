// The free plan stops the site at 5 million rows read and 100,000 written a day, and 100,000 requests.
// This measures what six friends use, and works out a 10-hour day for all of them.
import { expect, it } from 'vitest';
import type { Room } from '../../worker/room';
import { createRoom, join, MIN, next, runInDurableObject, setClock, Socket, stubOf, T0, upload, api } from './helpers';

it('six friends studying 10 hours with a week of recordings fit in the free plan', async () => {
  const { roomId, owner } = await createRoom();
  const cookies = [owner];
  for (const n of ['B', 'C', 'D', 'E', 'F']) cookies.push((await join(roomId, n)).cookie);
  const used = { read: 0, written: 0 };
  const ids = await runInDurableObject(stubOf(roomId), (room: Room) => {
    const r = room as unknown as { sql: SqlStorage };
    const sql = r.sql;
    const ids = sql.exec('SELECT id FROM member ORDER BY created_at').toArray().map((x) => String(x.id));
    for (const id of ids) for (let d = 14; d < 20; d++) {
      const day = `2036-12-${d}`;
      sql.exec(`INSERT INTO study_day (member_id, day_key, started_at, active_ms, recorded_ms, rank) VALUES (?, ?, 0, 36000000, 36000000, 1)`, id, day);
      for (let i = 0; i < 600; i++) sql.exec(`INSERT INTO piece (id, member_id, day_key, start_ms, duration_ms, r2_key, codec, bytes) VALUES (?, ?, ?, ?, 60000, 'k', 'avc', 1000)`, `${id}-${d}-${i}`, id, day, i * MIN);
      for (const v of ids) if (v !== id) sql.exec(`INSERT INTO view (viewer_id, viewer_day, member_id, day_key, base_active_ms) VALUES (?, ?, ?, ?, 0)`, v, day, id, `2036-12-${d - 1}`);
    }
    r.sql = {
      exec(q: string, ...args: SqlStorageValue[]) {
        const c = sql.exec(q, ...args);
        const rows = c.toArray();
        if (!q.includes('fake_now')) { used.read += c.rowsRead; used.written += c.rowsWritten; }
        return { toArray: () => rows, one: () => rows[0] };
      },
    } as unknown as SqlStorage;
    return ids;
  });
  const measure = async (times: number, f: (i: number) => Promise<unknown>) => {
    used.read = used.written = 0;
    for (let i = 0; i < times; i++) await f(i);
    return { read: used.read / times, written: used.written / times };
  };

  const sockets: Socket[] = [];
  for (const c of cookies) sockets.push(await Socket.open(roomId, c));
  for (const s of sockets) await s.study();
  await setClock(roomId, T0 + 60 * MIN);
  await upload(roomId, owner, '2036-12-20', 'first-piece-1');
  await upload(roomId, owner, '2036-12-20', 'first-piece-2');

  const put = await measure(20, (i) => upload(roomId, owner, '2036-12-20', `piece-${1000 + i}`));
  const poll = await measure(20, (i) => next(roomId, cookies[1], ids[0], '2036-12-19', i * MIN));
  const get = await measure(5, (i) => api(`/api/rooms/${roomId}/pieces/${ids[0]}-19-${i % 2}`, { cookie: cookies[1] }));
  const change = await measure(10, (i) => sockets[2].send({ camera: true, recorder: true, onBreak: i % 2 === 0 }));

  // A full day: 6 people, 600 minutes each, all watching 5 recordings, and 40 camera or break changes each.
  const uploads = 6 * 600;
  const polls = (6 * 5 * 36_000) / 45;
  const gets = 6 * 5 * 600;
  const changes = 6 * 40;
  const read = uploads * put.read + polls * poll.read + gets * get.read + changes * change.read;
  const written = uploads * put.written + polls * poll.written + gets * get.written + changes * change.written;
  const report = JSON.stringify({ put, poll, get, change, read: Math.round(read), written: Math.round(written), requests: uploads + polls + gets });
  expect(read, report).toBeLessThan(2_500_000); // half the allowance, so a second busy group still fits
  expect(written, report).toBeLessThan(50_000);
  expect(uploads + polls + gets, report).toBeLessThan(50_000);
  // throw new Error(report); // uncomment to see the numbers
});
