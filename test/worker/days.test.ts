import { runDurableObjectAlarm } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { api, createRoom, env, join, MIN, setClock, Socket, stubOf, T0, upload } from './helpers';

const H = 3_600_000;

async function studyMinutes(roomId: string, cookie: string, day: string, start: number, minutes: number, tag: string) {
  await setClock(roomId, start);
  const s = await Socket.open(roomId, cookie);
  await s.study();
  for (let i = 0; i < minutes; i++) {
    await setClock(roomId, start + (i + 1) * MIN);
    const res = await upload(roomId, cookie, day, `${tag}-${i}-piece`);
    if (res.status !== 200) throw new Error(`upload ${res.status} ${await res.text()}`);
  }
  return s;
}

describe('daily order and badges', () => {
  it('ranks 1st, 2nd and 3rd arrivals after their first recorded minute', async () => {
    const { roomId, owner } = await createRoom();
    const an = await join(roomId, 'An');
    const binh = await join(roomId, 'Binh');
    const a = await studyMinutes(roomId, an.cookie, '2036-12-20', T0, 1, 'an');
    const b = await studyMinutes(roomId, binh.cookie, '2036-12-20', T0 + 2 * MIN, 2, 'binh');
    const l = await studyMinutes(roomId, owner, '2036-12-20', T0 + 5 * MIN, 1, 'linh');
    const final = l.last;
    const rank = (name: string) => final.members.find((m) => m.name === name)!.todayRank;
    expect([rank('An'), rank('Binh'), rank('Linh')]).toEqual([1, 2, 3]);
    // The badge never changes that day, even after deleting the recording.
    await api(`/api/rooms/${roomId}/reels/${an.me.id}/2036-12-20`, { method: 'DELETE', cookie: an.cookie });
    expect((await a.send({ camera: true, recorder: true })).me.rank).toBe(1);
    for (const s of [a, b, l]) await s.close();
  });

  it('keeps a session that runs past 4am in the day it started', async () => {
    const late = Date.parse('2036-12-21T03:50:00+07:00'); // still the 20th's study day
    const { roomId, owner } = await createRoom({ at: late });
    const s = await studyMinutes(roomId, owner, '2036-12-20', late, 20, 'night'); // runs to 4:10am
    expect(s.last.today).toBe('2036-12-21');
    expect(s.last.me.sessionDay).toBe('2036-12-20');
    expect(s.last.me.recordedMs).toBe(20 * MIN);
    await s.close();
  });

  it('starts a new day at 4am, in the room timezone, across a daylight-saving change', async () => {
    // New York clocks go back on 2036-11-02. 3:30am that night is still the 31st's day.
    const before = Date.parse('2036-11-02T03:30:00-05:00');
    const { roomId, owner } = await createRoom({ timezone: 'America/New_York', at: before });
    const s = await Socket.open(roomId, owner);
    expect(s.last.today).toBe('2036-11-01');
    await s.close();
    await setClock(roomId, Date.parse('2036-11-02T04:00:00-05:00'));
    const s2 = await Socket.open(roomId, owner);
    expect(s2.last.today).toBe('2036-11-02');
    await s2.close();
  });

  it('shows a first arrival everyone else’s last day, then only those who studied today', async () => {
    const { roomId, owner } = await createRoom({ at: T0 - 24 * H });
    const an = await join(roomId, 'An');
    (await studyMinutes(roomId, an.cookie, '2036-12-19', T0 - 24 * H, 2, 'an-y')).close();

    await setClock(roomId, T0);
    const linh = await Socket.open(roomId, owner);
    expect(linh.last.tiles).toEqual([{ kind: 'reel', memberId: an.me.id, dayKey: '2036-12-19' }]);

    // An comes online and studies: their live video replaces the recording.
    await setClock(roomId, T0 + MIN);
    const anSock = await Socket.open(roomId, an.cookie);
    const seen = linh.next();
    await anSock.study();
    expect((await seen).tiles).toEqual([{ kind: 'live', memberId: an.me.id }]);

    // Linh can still add yesterday's recording to her own view, and remove it again.
    await api(`/api/rooms/${roomId}/views`, { method: 'POST', cookie: owner, body: { memberId: an.me.id, dayKey: '2036-12-19', action: 'add' } });
    expect(linh.last.tiles).toContainEqual({ kind: 'reel', memberId: an.me.id, dayKey: '2036-12-19' });
    await api(`/api/rooms/${roomId}/views`, { method: 'POST', cookie: owner, body: { memberId: an.me.id, dayKey: '2036-12-19', action: 'remove' } });
    expect(linh.last.tiles).toEqual([{ kind: 'live', memberId: an.me.id }]);
    await linh.close();
    await anSock.close();
  });
});

describe('daily cleanup alarm', () => {
  it('discards short days and keeps recordings 7 days, the latest day 30 days', async () => {
    const start = Date.parse('2036-12-01T08:00:00+07:00');
    const { roomId, owner } = await createRoom({ at: start });
    const an = await join(roomId, 'An');
    (await studyMinutes(roomId, owner, '2036-12-01', start, 2, 'l1')).close();
    (await studyMinutes(roomId, owner, '2036-12-02', start + 24 * H, 2, 'l2')).close();
    (await studyMinutes(roomId, an.cookie, '2036-12-02', start + 24 * H + 10 * MIN, 1, 'a2')).close();
    // An's 30-second day.
    await setClock(roomId, start + 48 * H);
    const s = await Socket.open(roomId, an.cookie);
    await s.study();
    await setClock(roomId, start + 48 * H + 40_000);
    await upload(roomId, an.cookie, '2036-12-03', 'short-piece', 30_000);
    await s.close();

    const keys = async () => (await env.VIDEOS.list({ prefix: `rooms/${roomId}/` })).objects.map((o) => o.key.split('/').slice(3).join('/')).sort();
    expect(await keys()).toHaveLength(6);

    // The next 4am: An's short day goes.
    await setClock(roomId, Date.parse('2036-12-04T04:00:00+07:00'));
    expect(await runDurableObjectAlarm(stubOf(roomId))).toBe(true);
    expect((await keys()).some((k) => k.startsWith('2036-12-03'))).toBe(false);

    // 8 days later: Linh's older day expires, her latest stays; An's latest (Dec 2) stays.
    await setClock(roomId, Date.parse('2036-12-09T04:00:00+07:00'));
    await runDurableObjectAlarm(stubOf(roomId));
    expect(await keys()).toEqual(['2036-12-02/a2-0-piece.mp4', '2036-12-02/l2-0-piece.mp4', '2036-12-02/l2-1-piece.mp4']);

    // 30 days after Dec 2, the latest days go too.
    await setClock(roomId, Date.parse('2037-01-01T04:00:00+07:00'));
    await runDurableObjectAlarm(stubOf(roomId));
    expect(await keys()).toEqual([]);
  });

  it('deletes a room unused for 30 days, with its videos', async () => {
    const { roomId, owner } = await createRoom();
    (await studyMinutes(roomId, owner, '2036-12-20', T0, 1, 'x')).close();
    await setClock(roomId, T0 + 31 * 24 * H);
    await runDurableObjectAlarm(stubOf(roomId));
    expect((await api(`/api/rooms/${roomId}`)).status).toBe(404);
    expect((await env.VIDEOS.list({ prefix: `rooms/${roomId}/` })).objects).toEqual([]);
  });
});
