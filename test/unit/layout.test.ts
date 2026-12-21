import { describe, expect, it } from 'vitest';
import { tileWidth } from '../../src/room/layout';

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
