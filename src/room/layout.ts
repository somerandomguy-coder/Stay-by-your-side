// The room's looks, and where everyone goes in each of them. A look only moves and restyles things:
// every look draws the same people in the same list, so switching never restarts anyone's video.
import { useEffect, useState } from 'react';
import type { Key } from '../i18n';

export const LOOKS = { today: 'lookToday', meet: 'lookMeet', quiet: 'lookQuiet', move: 'lookMove', table: 'lookTable' } as const satisfies Record<string, Key>;
export type Look = keyof typeof LOOKS;

const STORE = 'sbys-look';
export function savedLook(): Look {
  const saved = localStorage.getItem(STORE);
  return saved && Object.hasOwn(LOOKS, saved) ? (saved as Look) : 'today';
}
export const saveLook = (look: Look) => localStorage.setItem(STORE, look);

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
export function gridRects(n: number, width: number, height: number, max = Infinity, gap = GAP): Rect[] {
  const w = tileWidth(n, width, height, gap, max);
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

/** Friends around the far side of a table, you at the front. The last one is you. */
export function tableRects(friends: number, width: number, height: number): Rect[] {
  const from = friends > 4 ? 200 : friends > 2 ? 180 : friends === 2 ? 140 : 90;
  const seats = (w: number): Rect[] => {
    const all = Array.from({ length: friends }, (_, i) => {
      const angle = ((friends === 1 ? 90 : from - (i * (2 * from - 180)) / (friends - 1)) * Math.PI) / 180;
      return { x: ((width - w) / 2) * (1 + Math.cos(angle)), y: ((height - tall(w)) / 2) * (1 - Math.sin(angle)), w };
    });
    return [...all, { x: (width - w) / 2, y: height - tall(w), w }];
  };
  for (let w = Math.floor(Math.min(width * 0.32, height * 0.34 * (16 / 9))); w > 60; w -= 4) {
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

/** True after a few seconds without mouse, touch or keyboard. */
export function useIdle(on: boolean, ms = 4000) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), ms);
    };
    wake();
    const events = ['pointermove', 'pointerdown', 'keydown', 'focusin'];
    for (const e of events) window.addEventListener(e, wake);
    return () => { clearTimeout(timer); for (const e of events) window.removeEventListener(e, wake); setIdle(false); };
  }, [on, ms]);
  return idle;
}
