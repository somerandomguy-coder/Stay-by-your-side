import { describe, expect, it } from 'vitest';
import { addDays, dayKey, dayStart, nextDayStart } from '../../shared/day';
import { daysToDelete, isRoomIdle, nextRank } from '../../shared/retention';
import { applyViews, defaultTiles } from '../../shared/tiles';
import { releasePieces, unlockedMs } from '../../shared/unlock';

const HCM = 'Asia/Ho_Chi_Minh'; // UTC+7, no daylight saving
const NY = 'America/New_York';
const at = (iso: string) => Date.parse(iso);

describe('the 4am day boundary', () => {
  it('counts 3:59am as the previous day and 4:00am as the new one', () => {
    expect(dayKey(at('2026-12-20T03:59:00+07:00'), HCM)).toBe('2026-12-19');
    expect(dayKey(at('2026-12-20T04:00:00+07:00'), HCM)).toBe('2026-12-20');
    expect(dayKey(at('2026-12-20T23:30:00+07:00'), HCM)).toBe('2026-12-20');
  });

  it('finds the instant a day starts and the next one', () => {
    expect(dayStart('2026-12-20', HCM)).toBe(at('2026-12-20T04:00:00+07:00'));
    expect(nextDayStart(at('2026-12-20T02:00:00+07:00'), HCM)).toBe(at('2026-12-20T04:00:00+07:00'));
    expect(nextDayStart(at('2026-12-20T05:00:00+07:00'), HCM)).toBe(at('2026-12-21T04:00:00+07:00'));
  });

  it('handles daylight-saving changes', () => {
    // US clocks go forward on 2026-03-08 at 2am and back on 2026-11-01 at 2am.
    expect(dayStart('2026-03-08', NY)).toBe(at('2026-03-08T04:00:00-04:00'));
    expect(dayStart('2026-03-07', NY)).toBe(at('2026-03-07T04:00:00-05:00'));
    expect(dayStart('2026-11-01', NY)).toBe(at('2026-11-01T04:00:00-05:00'));
    // The night the clocks change is 23 or 25 hours long.
    expect(dayStart('2026-03-08', NY) - dayStart('2026-03-07', NY)).toBe(23 * 3_600_000);
    expect(dayStart('2026-11-01', NY) - dayStart('2026-10-31', NY)).toBe(25 * 3_600_000);
    expect(dayKey(at('2026-11-01T01:30:00-05:00'), NY)).toBe('2026-10-31');
  });

  it('adds days across month ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('the unlock rule', () => {
  const pieces = [0, 1, 2, 3, 4].map((i) => ({ id: `p${i}`, startMs: i * 60_000, durationMs: 60_000 }));

  it('measures unlocked time from when the recording was added', () => {
    expect(unlockedMs(500_000, 200_000)).toBe(300_000);
    expect(unlockedMs(100_000, 200_000)).toBe(0);
  });

  it('releases normal pieces up to 2 minutes ahead', () => {
    expect(releasePieces(pieces, 0, false).released.map((p) => p.id)).toEqual(['p0', 'p1', 'p2']);
    expect(releasePieces(pieces, 30_000, false).released.map((p) => p.id)).toEqual(['p0', 'p1', 'p2']);
    expect(releasePieces(pieces, 60_000, false).released.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
  });

  it('holds back the final piece until the viewer reaches it', () => {
    const early = releasePieces(pieces, 200_000, true);
    expect(early.released.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(early.end).toBe(false);
    const done = releasePieces(pieces, 240_000, true);
    expect(done.released.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
    expect(done.end).toBe(true);
  });

  it('reports the end even when the client already has the final piece', () => {
    expect(releasePieces(pieces, 240_000, true, 300_000)).toEqual({ released: [], end: true });
    expect(releasePieces(pieces, 239_000, true, 300_000)).toEqual({ released: [], end: false });
  });

  it('stands still while paused', () => {
    expect(unlockedMs(900_000, 200_000, 500_000)).toBe(300_000);
  });

  it('starts from the first piece the client lacks', () => {
    expect(releasePieces(pieces, 60_000, false, 120_000).released.map((p) => p.id)).toEqual(['p2', 'p3']);
  });

  it('looks the same whether the recording ended or is not unlocked yet', () => {
    const ended = releasePieces(pieces.slice(0, 2), 0, true, 60_000);
    const notYet = releasePieces(pieces, 0, false, 180_000);
    expect(ended).toEqual(notYet);
  });
});

describe('default tiles', () => {
  const today = '2026-12-20';
  const days = [
    { memberId: 'linh', dayKey: '2026-12-19', recordedMs: 4 * 3_600_000, startedAt: 10 },
    { memberId: 'an', dayKey: '2026-12-18', recordedMs: 3_600_000, startedAt: 5 },
    { memberId: 'binh', dayKey: '2026-12-19', recordedMs: 30_000, startedAt: 20 }, // under a minute
    { memberId: 'me', dayKey: '2026-12-19', recordedMs: 3_600_000, startedAt: 1 },
  ];

  it("shows everyone's last study day when you're first today", () => {
    expect(defaultTiles('me', today, days, [])).toEqual([
      { kind: 'reel', memberId: 'linh', dayKey: '2026-12-19' },
      { kind: 'reel', memberId: 'an', dayKey: '2026-12-18' },
    ]);
  });

  it('shows at most 5 recordings to a first arrival', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ memberId: `m${i}`, dayKey: '2026-12-19', recordedMs: 120_000, startedAt: i }));
    expect(defaultTiles('me', today, many, [])).toHaveLength(5);
  });

  it('shows only people who studied today once anyone has, live if online', () => {
    const withToday = [...days,
      { memberId: 'linh', dayKey: today, recordedMs: 600_000, startedAt: 100 },
      { memberId: 'an', dayKey: today, recordedMs: 300_000, startedAt: 200 }];
    expect(defaultTiles('me', today, withToday, [{ memberId: 'an', live: true, onBreak: false }])).toEqual([
      { kind: 'reel', memberId: 'linh', dayKey: today },
      { kind: 'live', memberId: 'an' },
    ]);
  });

  it('keeps the first arrival’s recordings when friends come later', () => {
    const meFirst = [...days,
      { memberId: 'me', dayKey: today, recordedMs: 0, startedAt: 100 },
      { memberId: 'linh', dayKey: today, recordedMs: 0, startedAt: 200 }];
    const anReel = { kind: 'reel', memberId: 'an', dayKey: '2026-12-18' };
    expect(defaultTiles('me', today, meFirst, [{ memberId: 'linh', live: true, onBreak: false }]))
      .toEqual([anReel, { kind: 'live', memberId: 'linh' }]);
    // Second in: only the first.
    const linhFirst = meFirst.map((d) => (d.memberId === 'linh' && d.dayKey === today ? { ...d, startedAt: 50 } : d));
    expect(defaultTiles('me', today, linhFirst, [{ memberId: 'linh', live: true, onBreak: false }]))
      .toEqual([{ kind: 'live', memberId: 'linh' }]);
  });

  it('shows a break card for a friend on a break', () => {
    expect(defaultTiles('me', today, days, [{ memberId: 'linh', live: false, onBreak: true }])).toEqual([{ kind: 'break', memberId: 'linh' }]);
  });

  it('applies your own additions and removals', () => {
    const tiles = defaultTiles('me', today, days, []);
    const out = applyViews(tiles, [
      { memberId: 'linh', dayKey: '2026-12-19', added: false, hidden: true },
      { memberId: 'binh', dayKey: '2026-12-19', added: true, hidden: false },
    ], today);
    expect(out).toEqual([
      { kind: 'reel', memberId: 'an', dayKey: '2026-12-18' },
      { kind: 'reel', memberId: 'binh', dayKey: '2026-12-19' },
    ]);
  });
});

describe('retention and ranks', () => {
  const today = '2026-12-20';
  it('keeps recordings 7 days and each latest day 30 days', () => {
    const days = [
      { memberId: 'a', dayKey: '2026-12-14', recordedMs: 120_000 }, // 6 days old: kept
      { memberId: 'a', dayKey: '2026-12-13', recordedMs: 120_000 }, // 7 days old: deleted
      { memberId: 'a', dayKey: '2026-12-19', recordedMs: 120_000 },
      { memberId: 'b', dayKey: '2026-11-25', recordedMs: 120_000 }, // b's latest, 25 days: kept
      { memberId: 'c', dayKey: '2026-11-20', recordedMs: 120_000 }, // c's latest, 30 days: deleted
      { memberId: 'd', dayKey: '2026-12-19', recordedMs: 59_000 }, // under a minute: discarded
      { memberId: 'd', dayKey: today, recordedMs: 10_000 }, // today: still running, kept
    ];
    expect(daysToDelete(days, today).map((d) => `${d.memberId}/${d.dayKey}`)).toEqual(['a/2026-12-13', 'c/2026-11-20', 'd/2026-12-19']);
  });

  it('does not let a discarded short day count as the latest', () => {
    const days = [
      { memberId: 'a', dayKey: '2026-12-01', recordedMs: 120_000 },
      { memberId: 'a', dayKey: '2026-12-19', recordedMs: 1_000 },
    ];
    expect(daysToDelete(days, today).map((d) => d.dayKey)).toEqual(['2026-12-19']);
  });

  it('deletes rooms after 30 idle days', () => {
    expect(isRoomIdle(0, 29 * 86_400_000)).toBe(false);
    expect(isRoomIdle(0, 30 * 86_400_000)).toBe(true);
  });

  it('hands out the next rank', () => {
    expect(nextRank([])).toBe(1);
    expect(nextRank([1, null, 2])).toBe(3);
  });
});
