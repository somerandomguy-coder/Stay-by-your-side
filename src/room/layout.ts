// The room's looks, and where everyone goes in each of them. A look only moves and restyles things:
// every look draws the same people in the same list, so switching never restarts anyone's video.
import { useEffect, useState } from 'react';
import type { Key } from '../i18n';

export const LOOKS = { today: 'lookToday', meet: 'lookMeet', table: 'lookTable' } as const satisfies Record<string, Key>;
export type Look = keyof typeof LOOKS;

const STORE = 'sbys-look';
export function savedLook(): Look {
  const saved = localStorage.getItem(STORE);
  return saved && Object.hasOwn(LOOKS, saved) ? (saved as Look) : 'today';
}
export const saveLook = (look: Look) => localStorage.setItem(STORE, look);

/** The tables in Study table. All but the drawn one are 3D scenes from src/table. */
export const TABLES = { cafe: 'tableCafe', meeting: 'tableMeeting', courtyard: 'tableCourtyard', stars: 'tableStars', drawn: 'tableDrawn' } as const satisfies Record<string, Key>;
export type TableStyle = keyof typeof TABLES;
export function savedTable(): TableStyle {
  const saved = localStorage.getItem('sbys-table');
  return saved && Object.hasOwn(TABLES, saved) ? (saved as TableStyle) : 'cafe';
}
export const saveTable = (table: TableStyle) => localStorage.setItem('sbys-table', table);

export interface Rect { x: number; y: number; w: number }
export const tall = (w: number) => (w * 9) / 16;
const GAP = 12;

/** The widest 16:9 tile that lets n of them fit in the space. */
export function tileWidth(n: number, width: number, height: number, gap: number, max = Infinity) {
  let best = 0;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    best = Math.max(best, Math.min((width - gap * (cols - 1)) / cols, ((height - gap * (rows - 1)) / rows) * (16 / 9)));
  }
  return Math.max(0, Math.floor(Math.min(best, max)));
}

/** Rows of equal tiles, centred. */
export function gridRects(n: number, width: number, height: number, max = Infinity): Rect[] {
  const gap = GAP, w = tileWidth(n, width, height, gap, max);
  const cols = Math.max(1, Math.min(n, Math.floor((width + gap + 0.5) / (w + gap))));
  const rows = Math.ceil(n / cols);
  const top = (height - rows * tall(w) - (rows - 1) * gap) / 2;
  return Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const left = (width - inRow * w - (inRow - 1) * gap) / 2;
    return { x: left + (i % cols) * (w + gap), y: top + row * (tall(w) + gap), w };
  });
}

/** One person large, the others in a strip beside them (below them in a tall window). */
export function zoomRects(n: number, zoomed: number, width: number, height: number): Rect[] {
  if (n === 1) return gridRects(1, width, height, 1200);
  const beside = width > height * 1.15;
  const others = n - 1;
  const strip = beside
    ? Math.min(width * 0.22, 240, (((height - GAP * (others - 1)) / others) * 16) / 9)
    : Math.min(200, (width - GAP * (others - 1)) / others);
  const big = Math.min(1200, beside ? width - strip - GAP : width, (beside ? height : height - tall(strip) - GAP) * (16 / 9));
  const bigX = (width - big - (beside ? strip + GAP : 0)) / 2, bigY = (height - tall(big) - (beside ? 0 : tall(strip) + GAP)) / 2;
  const line = others * (beside ? tall(strip) : strip) + GAP * (others - 1);
  let k = 0;
  return Array.from({ length: n }, (_, i) => {
    if (i === zoomed) return { x: bigX, y: bigY, w: big };
    const at = k++ * ((beside ? tall(strip) : strip) + GAP);
    return beside
      ? { x: bigX + big + GAP, y: (height - line) / 2 + at, w: strip }
      : { x: (width - line) / 2 + at, y: bigY + tall(big) + GAP, w: strip };
  });
}

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w + 6 && b.x < a.x + a.w + 6 && a.y < b.y + tall(b.w) + 6 && b.y < a.y + tall(a.w) + 6;

export interface Table { cx: number; cy: number; rx: number; ry: number }
/** A table that reaches just under everyone's tiles, so they sit at it rather than on it. */
export function tableFor(seats: Rect[], width: number, height: number): Table {
  const w = seats[0]?.w ?? 0, sides = seats.length > 3;
  const rx = Math.max(sides ? width / 2 - w + w * 0.16 : width * 0.3, Math.min(width * 0.36, height * 0.5));
  const front = seats[seats.length - 1]?.y ?? height; // yours
  const ry = Math.min(front - height / 2 + tall(w) * 0.12, rx * 0.95);
  return { cx: width / 2, cy: height / 2, rx, ry: Math.max(40, ry) };
}

/** Where someone's things go on the table, from its middle: in front of their tile, not under it. */
export function placeFor(seat: Rect, { cx, cy, rx, ry }: Table) {
  const angle = Math.atan2((seat.y + tall(seat.w) / 2 - cy) / ry, (seat.x + seat.w / 2 - cx) / rx);
  let far = 0.72;
  const at = () => ({ x: Math.cos(angle) * rx * far, y: Math.sin(angle) * rx * far });
  const hidden = () => { const p = at(), x = cx + p.x, y = cy + (p.y * ry) / rx, m = rx * 0.1; return x > seat.x - m && x < seat.x + seat.w + m && y > seat.y - m / 2 && y < seat.y + tall(seat.w) + m / 2; };
  while (far > 0.66 && hidden()) far -= 0.02;
  return at();
}

/** Everyone's colour. You're always the first one, and friends keep the one they had (`kept`). */
export function coloursFor(ids: string[], me: string, n: number, kept: ReadonlyMap<string, number> = new Map()) {
  const out = new Map<string, number>([[me, 0]]);
  for (const id of ids) if (kept.has(id)) out.set(id, kept.get(id)!);
  for (const id of ids.filter((x) => !out.has(x)).sort()) {
    let c = [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % n;
    for (let tries = 0; tries < n && [...out.values()].includes(c); tries++) c = (c + 1) % n;
    out.set(id, c);
  }
  return out;
}

/** Friends around the far side of a table, you at the front. The last one is you. */
export function tableRects(friends: number, width: number, height: number): Rect[] {
  const from = friends > 4 ? 200 : friends > 2 ? 180 : friends === 2 ? 140 : 90;
  // In a tall window, a few people sit close to the table instead of at the far ends.
  const room = friends <= 4 ? Math.min(height, Math.max(width * 1.15, 200)) : height, top = (height - room) / 2;
  const seats = (w: number): Rect[] => {
    const all = Array.from({ length: friends }, (_, i) => {
      const angle = ((friends === 1 ? 90 : from - (i * (2 * from - 180)) / (friends - 1)) * Math.PI) / 180;
      return { x: ((width - w) / 2) * (1 + Math.cos(angle)), y: top + ((room - tall(w)) / 2) * (1 - Math.sin(angle)), w };
    });
    return [...all, { x: (width - w) / 2, y: top + room - tall(w), w }];
  };
  for (let w = Math.floor(Math.min(Math.max(width * 0.27, Math.min(width * 0.32, 130)), height * 0.29 * (16 / 9))); w > 60; w -= 4) {
    const all = seats(w);
    if (all.every((a, i) => all.every((b, j) => j <= i || !overlap(a, b)))) return all;
  }
  return gridRects(friends + 1, width, height);
}

/** Saved order first, newcomers after. */
export function inOrder(ids: string[], saved: string[]) {
  const place = (id: string) => { const i = saved.indexOf(id); return i < 0 ? saved.length + ids.indexOf(id) : i; };
  return [...ids].sort((a, b) => place(a) - place(b));
}

export function useSize(el: HTMLElement | null, on: boolean) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!el || !on) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el, on]);
  return size;
}
