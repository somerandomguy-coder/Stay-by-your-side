import { describe, expect, it } from 'vitest';
import type { PastMinutes } from '../../shared/protocol';
import { skyAt } from '../../src/together/sky';
import { makeShow, marks } from '../../src/together/timeline';

const MIN = 60_000, H = 60 * MIN;
const T = Date.parse('2036-12-20T08:00:00Z');
const hourOf = (at: number) => new Date(at).getUTCHours();
/** `n` minutes one after another from `at`. */
const minutes = (name: string, at: number, n: number): [string, number, number][] => Array.from({ length: n }, (_, i) => [`${name}${i}`, at + i * MIN, MIN]);
const day = (people: Record<string, [string, number, number][]>, dayKey = '2036-12-20'): PastMinutes =>
  ({ dayKey, people: Object.entries(people).map(([name, m]) => ({ id: name, name, minutes: m })) });

describe('the timelapse of everyone', () => {
  it('follows the clock: together when they were together, apart when they were apart', () => {
    const show = makeShow([day({ linh: minutes('l', T, 4), an: minutes('a', T + 2 * MIN, 4) })]);
    expect(show.moments.map((m) => m.who)).toEqual([['l0', null], ['l1', null], ['l2', 'a0'], ['l3', 'a1'], [null, 'a2'], [null, 'a3']]);
    expect(show.moments.map((m) => m.at)).toEqual(Array.from({ length: 6 }, (_, i) => T + i * MIN));
    expect(show.there).toEqual([[[0, 4 / 6]], [[2 / 6, 1]]]);
  });

  it('skips the hours when nobody studied, and keeps a break as a gap', () => {
    const show = makeShow([day({ linh: [...minutes('l', T, 2), ...minutes('m', T + 5 * H, 2)], an: minutes('a', T, 1) })]);
    expect(show.moments.map((m) => (m.at - T) / MIN)).toEqual([0, 1, 300, 301]);
  });

  it('carries on past midnight, on the day it began', () => {
    const late = Date.parse('2036-12-20T23:58:00Z');
    const show = makeShow([day({ linh: minutes('l', late, 4) })]);
    expect(show.moments.map((m) => m.day)).toEqual(Array(4).fill('2036-12-20'));
    expect(show.moments.map((m) => hourOf(m.at))).toEqual([23, 23, 0, 0]);
  });

  it('never shows the same minute twice when recordings start between whole minutes', () => {
    const show = makeShow([day({ linh: minutes('l', T, 30), an: minutes('a', T + 23_000, 30) })]);
    for (const k of [0, 1]) {
      const seen = show.moments.map((m) => m.who[k]).filter(Boolean);
      expect(new Set(seen).size).toBe(30);
      expect(seen.length).toBeLessThanOrEqual(31);
    }
  });

  it('lasts at most 30 seconds for a day, 12 for each day of a week, and a short day is slow enough to see', () => {
    const long = (key: string, at: number) => day({ linh: minutes(key + 'l', at, 600), an: minutes(key + 'a', at + 7 * H, 500) }, key);
    const one = makeShow([long('2036-12-20', T)]);
    expect(one.moments.length).toBeLessThanOrEqual(300);
    expect(one.moments.length).toBeGreaterThan(200);
    expect(one.perSecond).toBe(10);
    expect(one.moments.at(-1)!.at).toBeGreaterThan(T + 15 * H); // and still reaches the end of the day
    const week = makeShow([long('2036-12-20', T), long('2036-12-21', T + 24 * H), long('2036-12-22', T + 48 * H)]);
    expect(week.moments.length).toBeLessThanOrEqual(360);
    expect([...new Set(week.moments.map((m) => m.day))]).toEqual(['2036-12-20', '2036-12-21', '2036-12-22']);
    const short = makeShow([day({ linh: minutes('l', T, 20) })]);
    expect(short.moments.length / short.perSecond).toBe(10);
  });

  it('gives everyone in a week one place, also on days they were not there', () => {
    const show = makeShow([day({ linh: minutes('l', T, 1) }), day({ an: minutes('a', T + 24 * H, 1), linh: minutes('k', T + 24 * H, 1) }, '2036-12-21')]);
    expect(show.people.map((p) => p.name)).toEqual(['linh', 'an']);
    expect(show.moments.map((m) => m.who)).toEqual([['l0', null], ['k0', 'a0']]);
  });

  it('labels hours without crowding, and days in a week', () => {
    const show = makeShow([day({ linh: minutes('l', T, 180) })]);
    expect(marks(show, hourOf).map((m) => hourOf(m.at))).toEqual([8, 9, 10]);
    expect(marks(show, hourOf, 0.5).map((m) => hourOf(m.at))).toEqual([8, 10]);
    const week = makeShow([day({ linh: minutes('l', T, 30) }), day({ linh: minutes('k', T + 24 * H, 30) }, '2036-12-21')]);
    expect(marks(week, hourOf).map((m) => m.day)).toEqual(['2036-12-20', '2036-12-21']);
  });

  it('is empty when there is nothing', () => {
    expect(makeShow([]).moments).toEqual([]);
    expect(makeShow([day({})]).moments).toEqual([]);
  });
});

describe('the sky', () => {
  it('always keeps white words readable', () => {
    const light = (c: number[]) => { const [r, g, b] = c.map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    for (let h = 0; h < 24; h += 0.1) {
      const { top, low } = skyAt(h);
      for (const c of [top, low]) expect(1.05 / (light(c) + 0.05), `${h.toFixed(1)}h ${c}`).toBeGreaterThan(4.5);
    }
  });
});
