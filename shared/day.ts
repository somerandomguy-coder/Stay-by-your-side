// The study day: a new day starts at 4am in the room's timezone.
// Day keys are 'YYYY-MM-DD', named after the calendar date the day starts on.
import { DAY_START_HOUR } from './limits';

const DAY_MS = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Wall-clock parts of an instant in a timezone. */
export function localParts(ms: number, tz: string) {
  const parts: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') parts[p.type] = Number(p.value);
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
}

/** Local time minus UTC, in ms, at an instant. */
export function tzOffsetMs(ms: number, tz: string) {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

export function isValidTimezone(tz: string) {
  try { formatter(tz); return true; } catch { return false; }
}

/** The study day an instant belongs to. */
export function dayKey(ms: number, tz: string): string {
  const p = localParts(ms, tz);
  let date = Date.UTC(p.year, p.month - 1, p.day);
  if (p.hour < DAY_START_HOUR) date -= DAY_MS;
  return new Date(date).toISOString().slice(0, 10);
}

export function addDays(key: string, n: number): string {
  return new Date(Date.parse(key + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
}

/** The instant a study day starts: 4am local on that date. Handles daylight-saving changes. */
export function dayStart(key: string, tz: string): number {
  const wall = Date.parse(key + 'T00:00:00Z') + DAY_START_HOUR * 3_600_000;
  let t = wall - tzOffsetMs(wall, tz);
  t = wall - tzOffsetMs(t, tz);
  return t;
}

/** The next 4am after an instant. */
export function nextDayStart(ms: number, tz: string): number {
  return dayStart(addDays(dayKey(ms, tz), 1), tz);
}

/** "from yesterday", "from 3 days ago" etc. are built from this. */
export function dayAge(key: string, today: string) {
  return daysBetween(key, today);
}
