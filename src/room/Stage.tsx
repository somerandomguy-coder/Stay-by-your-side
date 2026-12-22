// Everyone's tiles. Positions are worked out here, so people glide to their place and can be dragged.
// What you move is only for you, and is remembered on this device.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { translator } from '../i18n';
import { gridRects, inOrder, tableRects, tall, useSize, zoomRects, type Look, type Rect } from './layout';

export const ME = 'me';
export interface Person { id: string; name: string; node: ReactNode; loose?: boolean } // loose: places itself (you, in a corner)

interface Props { roomId: string; look: Look | 'side'; people: Person[]; center?: ReactNode; tidied: number; t: ReturnType<typeof translator>['t'] }
type Board = Record<string, Rect>; // shares of the stage: x and y of the middle, and the width

const read = <V,>(key: string, none: V): V => { try { return JSON.parse(localStorage.getItem(key) ?? '') ?? none; } catch { return none; } };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const PAD = 14;

export function Stage({ roomId, look, people, center, tidied, t }: Props) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const placed = look !== 'today' && look !== 'side';
  const size = useSize(el, placed);
  const w = Math.max(0, size.w - 2 * PAD), h = Math.max(0, size.h - 2 * PAD);
  const [order, setOrder] = useState<string[]>(() => read(`sbys-order-${roomId}`, []));
  const [board, setBoard] = useState<Board>(() => read(`sbys-board-${roomId}`, {}));
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [front, setFront] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; dw: number; over: string | null } | null>(null);
  const down = useRef<{ id: string; x: number; y: number; resize: boolean; moved: boolean } | null>(null);

  const saveOrder = (next: string[]) => { localStorage.setItem(`sbys-order-${roomId}`, JSON.stringify(next)); setOrder(next); };
  const saveBoard = (next: Board) => { localStorage.setItem(`sbys-board-${roomId}`, JSON.stringify(next)); setBoard(next); };
  const lastTidy = useRef(tidied);
  useEffect(() => { if (tidied !== lastTidy.current) { lastTidy.current = tidied; saveBoard({}); saveOrder([]); setZoomed(null); } });
  useEffect(() => { setZoomed(null); setDrag(null); down.current = null; }, [look]);
  useEffect(() => {
    if (!zoomed) return;
    const back = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') setZoomed(null); };
    window.addEventListener('keydown', back);
    return () => window.removeEventListener('keydown', back);
  }, [zoomed]);

  // ---------- where everyone goes ----------
  const seated = people.filter((p) => !p.loose).map((p) => p.id);
  const ids = look === 'table' ? [...inOrder(seated.filter((id) => id !== ME), order), ME] : inOrder(seated, order);
  const canZoom = look === 'meet' || look === 'move';
  const big = canZoom && zoomed ? ids.indexOf(zoomed) : -1;
  const rects = new Map<string, Rect>();
  if (placed && w && h) {
    const list = big >= 0 ? zoomRects(ids.length, big, w, h)
      : look === 'table' ? tableRects(ids.length - 1, w, h)
      : gridRects(ids.length, w, h, look === 'quiet' ? 400 : look === 'move' ? 380 : Infinity, look === 'quiet' ? 24 : 12);
    ids.forEach((id, i) => {
      const own = look === 'move' && big < 0 ? board[id] : undefined;
      if (!own) { rects.set(id, list[i]); return; }
      const width = clamp(own.w * w, 100, Math.min(w, (h * 16) / 9));
      rects.set(id, { x: clamp(own.x * w - width / 2, 0, w - width), y: clamp(own.y * h - tall(width) / 2, 0, h - tall(width)), w: width });
    });
  }
  const put = (id: string, r: Rect) => {
    const width = clamp(r.w, 100, Math.min(w, (h * 16) / 9));
    const x = clamp(r.x, 0, w - width), y = clamp(r.y, 0, h - tall(width));
    // The others stay where they are, whoever comes or goes.
    const all = Object.fromEntries([...rects].map(([k, o]) => [k, { x: (o.x + o.w / 2) / w, y: (o.y + tall(o.w) / 2) / h, w: o.w / w }]));
    saveBoard({ ...board, ...all, [id]: { x: (x + width / 2) / w, y: (y + tall(width) / 2) / h, w: width / w } });
  };
  const swap = (a: string, b: string) => {
    const next = ids.map((id) => (id === a ? b : id === b ? a : id));
    saveOrder([...next, ...order.filter((id) => !next.includes(id))]);
  };

  // ---------- moving ----------
  const free = look === 'move' && big < 0;
  const canMove = (id: string) => placed && rects.has(id) && !(look === 'table' && id === ME);
  const under = (e: PointerEvent, not: string) => {
    const box = el!.getBoundingClientRect();
    const x = e.clientX - box.left - PAD, y = e.clientY - box.top - PAD;
    return ids.find((id) => { const r = rects.get(id)!; return id !== not && canMove(id) && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + tall(r.w); }) ?? null;
  };
  const handlers = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || (e.target as Element).closest('button, a, input, select')) return;
      down.current = { id, x: e.clientX, y: e.clientY, resize: !!(e.target as Element).closest('.resize'), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      setFront(id);
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const d = down.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      d.moved = true;
      setDrag(d.resize ? { id, dx: 0, dy: 0, dw: Math.max(dx, (dy * 16) / 9), over: null } : { id, dx, dy, dw: 0, over: free ? null : under(e, id) });
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const d = down.current;
      down.current = null;
      setDrag(null);
      if (!d) return;
      const r = rects.get(id)!;
      if (!d.moved) { if (canZoom && !d.resize) setZoomed(zoomed === id ? null : id); return; }
      if (d.resize) put(id, { ...r, w: r.w + Math.max(e.clientX - d.x, ((e.clientY - d.y) * 16) / 9) });
      else if (free) put(id, { ...r, x: r.x + e.clientX - d.x, y: r.y + e.clientY - d.y });
      else { const other = under(e, id); if (other) swap(id, other); }
    },
    onPointerCancel: () => { down.current = null; setDrag(null); },
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      const r = rects.get(id)!;
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      const grow = e.key === '+' || e.key === '=' ? 40 : e.key === '-' ? -40 : 0;
      if (e.key === 'Enter' && canZoom) setZoomed(zoomed === id ? null : id);
      else if (free && step) put(id, { ...r, x: r.x + step[0] * 30, y: r.y + step[1] * 30 });
      else if (free && grow) put(id, { ...r, w: r.w + grow });
      else if (step) { const other = ids[ids.indexOf(id) + step[0] + step[1]]; if (other && canMove(other)) swap(id, other); }
      else return;
      e.preventDefault();
    },
  });

  const styleOf = (id: string): CSSProperties | undefined => {
    const r = rects.get(id);
    if (!r) return placed ? { visibility: 'hidden' } : undefined;
    const d = drag?.id === id ? drag : null;
    return { left: PAD + r.x + (d?.dx ?? 0), top: PAD + r.y + (d?.dy ?? 0), width: Math.max(100, r.w + (d?.dw ?? 0)), zIndex: d ? 4 : front === id ? 3 : 2 };
  };

  return (
    <main ref={setEl} className={placed ? 'stage' : look === 'side' ? 'strip' : 'grid'}>
      {center && <div className="stage-center">{center}</div>}
      {people.map((p) => {
        const moves = canMove(p.id);
        const cls = ['seat', p.id === ME && 'seat-me', p.loose && 'loose', moves && 'moves', drag?.id === p.id && 'dragging', drag?.over === p.id && 'over'].filter(Boolean).join(' ');
        return (
          <div key={p.id} className={cls} data-seat={p.id} style={p.loose ? undefined : styleOf(p.id)}
            {...(moves ? { ...handlers(p.id), tabIndex: 0, role: 'group', 'aria-label': `${p.name}. ${t(free ? 'moveFree' : 'moveSwap')}` } : {})}>
            {p.node}
            {free && moves && <span className="resize" title={t('resize')} />}
          </div>
        );
      })}
    </main>
  );
}
