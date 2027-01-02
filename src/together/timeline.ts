// Turns "who was recorded when" into the moments a timelapse shows. It follows the clock: two friends who
// studied at the same time are on screen at the same time. Hours when nobody studied are skipped.
import type { PastMinutes } from '../../shared/protocol';

const MINUTE = 60_000;
/** Pictures a second, and the most moments a day may have: 30 seconds alone, 12 within a week. */
export const PICTURES_PER_S = 10;
const MOST = { day: 300, week: 120 };
const SHORTEST_S = 10; // a day with half an hour of study would flash past

export interface Moment { day: string; at: number; who: (string | null)[] } // `who`: the minute to show, per person
export interface Person { id: string; name: string }
export interface Show {
  people: Person[];
  moments: Moment[];
  perSecond: number;
  /** Stretches each person was there, as positions from 0 to 1. */
  there: [number, number][][];
}

type Minute = [id: string, at: number, ms: number];

/** One day's moments, `step` apart. A slot shows whichever minute covers most of it. */
function slots(rows: Minute[][], step: number): Omit<Moment, 'day'>[] {
  const start = Math.min(...rows.flat().map((m) => m[1]));
  const found = new Map<number, { id: string; covers: number }[]>();
  rows.forEach((minutes, person) => {
    for (const [id, at, ms] of minutes) {
      for (let slot = Math.floor((at - start) / step); start + slot * step < at + ms; slot++) {
        const from = start + slot * step;
        const covers = Math.min(from + step, at + ms) - Math.max(from, at);
        const row = found.get(slot) ?? [];
        if (covers > (row[person]?.covers ?? 0)) row[person] = { id, covers };
        found.set(slot, row);
      }
    }
  });
  // A minute that spills into the next slot isn't worth a second picture.
  return [...found].sort((a, b) => a[0] - b[0])
    .map(([slot, row]) => ({ at: start + slot * step, who: rows.map((_, i) => row[i]?.id ?? null) }))
    .filter((m, i, all) => m.who.some((id, p) => id && id !== all[i - 1]?.who[p]));
}

export function makeShow(days: PastMinutes[]): Show {
  const people: Person[] = [];
  for (const d of days) for (const p of d.people) if (!people.some((x) => x.id === p.id)) people.push({ id: p.id, name: p.name });
  const most = days.length > 1 ? MOST.week : MOST.day;
  const moments: Moment[] = [];
  for (const d of days) {
    const rows = people.map((x) => d.people.find((p) => p.id === x.id)?.minutes ?? []);
    if (!rows.some((r) => r.length)) continue;
    let step = MINUTE, found = slots(rows, step);
    while (found.length > most) { step = Math.ceil(step * Math.max(1.05, (found.length / most) * 0.98)); found = slots(rows, step); }
    moments.push(...found.map((m) => ({ ...m, day: d.dayKey })));
  }
  const n = moments.length;
  const there = people.map((_, p) => {
    const runs: [number, number][] = [];
    moments.forEach((m, i) => {
      if (!m.who[p]) return;
      const last = runs.at(-1);
      if (last && last[1] === i) last[1] = i + 1; else runs.push([i, i + 1]);
    });
    return runs.map(([a, b]): [number, number] => [a / n, b / n]);
  });
  return { people, moments, perSecond: Math.max(1, Math.min(PICTURES_PER_S, n / SHORTEST_S)), there };
}

/** Labels under the timeline: the days of a week, or the hours of a day, without crowding. */
export function marks(show: Show, hourOf: (at: number) => number, room = 0.09): { x: number; at: number; day: string }[] {
  const { moments } = show, week = moments.some((m) => m.day !== moments[0].day);
  const out: { x: number; at: number; day: string }[] = [];
  moments.forEach((m, i) => {
    const before = moments[i - 1];
    const fresh = !before || (week ? before.day !== m.day : hourOf(before.at) !== hourOf(m.at));
    const x = i / moments.length;
    if (fresh && (!out.length || x - out.at(-1)!.x >= room)) out.push({ x, at: m.at, day: m.day });
  });
  return out;
}
