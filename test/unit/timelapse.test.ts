import { describe, expect, it } from 'vitest';
import { timelapseMoments } from '../../src/timelapse';

const count = (m: number[][]) => m.reduce((n, x) => n + x.length, 0);

describe('timelapse moments', () => {
  it('takes one picture per second for up to two hours', () => {
    const m = timelapseMoments(Array.from({ length: 60 }, () => 60_000));
    expect(count(m)).toBe(3600);
    expect(m[1].slice(0, 3)).toEqual([0, 1, 2]);
  });
  it('spreads a 10-hour day evenly over at most 4 minutes', () => {
    const m = timelapseMoments(Array.from({ length: 600 }, () => 60_000));
    expect(count(m)).toBe(7200);
    expect(m[0].slice(0, 3)).toEqual([0, 5, 10]);
  });
  it('keeps the rhythm across uneven pieces, and never asks past the end of one', () => {
    const durations = [2500, 400, 300, 5000];
    const m = timelapseMoments(durations);
    expect(m.map((at) => at.map((t) => Math.round(t * 10) / 10))).toEqual([[0, 1, 2], [], [0.1], [0.8, 1.8, 2.8, 3.8, 4.8]]);
    m.forEach((at, i) => at.forEach((t) => expect(t * 1000).toBeLessThan(durations[i])));
  });
});
