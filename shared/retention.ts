// What the daily cleanup deletes.
import { daysBetween } from './day';
import { IDLE_ROOM_DAYS, LATEST_DAY_RETENTION_DAYS, MIN_DAY_MS, RETENTION_DAYS } from './limits';

export interface StoredDay { memberId: string; dayKey: string; recordedMs: number }

/**
 * Days to delete on `today`:
 * - finished days with under a minute recorded;
 * - days 7 or more days old, except each person's latest kept day, which lasts until 30 days old.
 */
export function daysToDelete(days: StoredDay[], today: string): StoredDay[] {
  const kept = days.filter((d) => !(d.dayKey < today && d.recordedMs < MIN_DAY_MS));
  const latest = new Map<string, string>();
  for (const d of kept) if (!latest.has(d.memberId) || d.dayKey > latest.get(d.memberId)!) latest.set(d.memberId, d.dayKey);

  return days.filter((d) => {
    if (d.dayKey < today && d.recordedMs < MIN_DAY_MS) return true;
    const age = daysBetween(d.dayKey, today);
    const limit = latest.get(d.memberId) === d.dayKey ? LATEST_DAY_RETENTION_DAYS : RETENTION_DAYS;
    return age >= limit;
  });
}

export function isRoomIdle(lastUsedAt: number, now: number) {
  return now - lastUsedAt >= IDLE_ROOM_DAYS * 86_400_000;
}

/** The rank badge: 1st, 2nd... today, given ranks already handed out. */
export function nextRank(existingRanks: (number | null)[]) {
  return existingRanks.reduce<number>((m, r) => Math.max(m, r ?? 0), 0) + 1;
}
