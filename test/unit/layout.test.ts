import { describe, expect, it } from 'vitest';
import { coloursFor, gridRects, inOrder, placeFor, tableFor, tableRects, tall, tileWidth, zoomRects, type Rect } from '../../src/room/layout';

describe('tileWidth', () => {
  it('fills the space with one tile, limited by the shorter side', () => {
    expect(tileWidth(1, 1600, 900, 12)).toBe(1600);
    expect(tileWidth(1, 1600, 450, 12)).toBe(800);
  });
  it('always fits every tile', () => {
    for (let n = 1; n <= 12; n++) for (const [w, h] of [[1400, 650], [380, 600], [900, 300]]) {
      const tile = tileWidth(n, w, h, 12);
      const cols = Math.floor((w + 12) / (tile + 12));
      const rows = Math.ceil(n / cols);
      expect(rows * (tile * 9) / 16 + (rows - 1) * 12).toBeLessThanOrEqual(h + 0.01);
    }
  });
  it('respects a maximum, and never goes below zero', () => {
    expect(tileWidth(2, 1600, 900, 12, 400)).toBe(400);
    expect(tileWidth(3, 0, 0, 12)).toBe(0);
  });
});

describe('where people go', () => {
  const sizes = [[1400, 650], [930, 780], [360, 560], [900, 300]];
  const fits = (all: Rect[], w: number, h: number) => all.every((a, i) =>
    a.x >= -0.5 && a.y >= -0.5 && a.x + a.w <= w + 0.5 && a.y + tall(a.w) <= h + 0.5 &&
    all.every((b, j) => j <= i || a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + tall(a.w) <= b.y + 0.5 || b.y + tall(b.w) <= a.y + 0.5));
  it('nobody overlaps or falls off, in any look, for up to 10 people', () => {
    for (const [w, h] of sizes) for (let n = 1; n <= 10; n++) {
      expect(fits(gridRects(n, w, h), w, h), `grid ${n} ${w}x${h}`).toBe(true);
      expect(fits(zoomRects(n, n - 1, w, h), w, h), `zoom ${n} ${w}x${h}`).toBe(true);
      expect(fits(tableRects(n, w, h), w, h), `table ${n} ${w}x${h}`).toBe(true);
    }
  });
  it('the table stays on screen, with everyone\'s things on its wood', () => {
    for (const [w, h] of sizes) for (let n = 1; n <= 6; n++) {
      const seats = tableRects(n, w, h), table = tableFor(seats, w, h);
      expect(table.rx * 2, `${n} ${w}x${h}`).toBeLessThanOrEqual(w);
      expect(table.ry * 2, `${n} ${w}x${h}`).toBeLessThanOrEqual(h);
      for (const s of seats) {
        const p = placeFor(s, table), far = Math.hypot(p.x, p.y) / table.rx;
        expect(far).toBeGreaterThan(0.6);
        expect(far).toBeLessThan(0.8);
      }
    }
  });
  it('everyone keeps their own colour when others join', () => {
    const before = coloursFor(['x', 'me', 'b'], 'me', 6);
    const after = coloursFor(['a', 'b', 'c', 'me', 'x', 'd'], 'me', 6, before);
    for (const id of ['me', 'x', 'b']) expect(after.get(id)).toBe(before.get(id));
    expect(new Set(after.values()).size).toBe(6);
  });
  it('keeps your order, with newcomers last', () => {
    expect(inOrder(['a', 'b', 'c', 'd'], ['c', 'x', 'a'])).toEqual(['c', 'a', 'b', 'd']);
  });
});
