// Everyone's tiles. Positions are worked out here, so people glide to their place and can be dragged.
// What you move is only for you, and is remembered on this device.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { translator } from '../i18n';
import { TablePhoto } from './TablePhoto';
import { COLOURS, TableScene, type Light, type Place } from './TableScene';
import { coloursFor, gridRects, inOrder, placeFor, tableFor, tableRects, tall, useSize, zoomRects, type Look, type Rect, type TableStyle } from './layout';

export const ME = 'me';
export interface Person { id: string; name: string; node: ReactNode; loose?: boolean; light?: Light } // loose: places itself (you, in a corner)

interface Props { roomId: string; look: Look; tableStyle: TableStyle; people: Person[]; center?: ReactNode; t: ReturnType<typeof translator>['t'] }

const read = <V,>(key: string, none: V): V => { try { return JSON.parse(localStorage.getItem(key) ?? '') ?? none; } catch { return none; } };
const PAD = 14;

export function Stage({ roomId, look, tableStyle, people, center, t }: Props) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const placed = look !== 'today';
  const size = useSize(el, placed);
  const w = Math.max(0, size.w - 2 * PAD), h = Math.max(0, size.h - 2 * PAD);
  const [order, setOrder] = useState<string[]>(() => read(`sbys-order-${roomId}`, []));
  const [zoomed, setZoomed] = useState<string | null>(null);
  const [front, setFront] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; over: string | null } | null>(null);
  const down = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);

  const saveOrder = (next: string[]) => { localStorage.setItem(`sbys-order-${roomId}`, JSON.stringify(next)); setOrder(next); };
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
  const canZoom = look === 'meet';
  const big = canZoom && zoomed ? ids.indexOf(zoomed) : -1;
  const rects = new Map<string, Rect>();
  if (placed && w && h) {
    const list = big >= 0 ? zoomRects(ids.length, big, w, h)
      : look === 'table' ? tableRects(ids.length - 1, w, h)
      : gridRects(ids.length, w, h);
    ids.forEach((id, i) => rects.set(id, list[i]));
  }
  const swap = (a: string, b: string) => {
    const next = ids.map((id) => (id === a ? b : id === b ? a : id));
    saveOrder([...next, ...order.filter((id) => !next.includes(id))]);
  };

  // ---------- moving ----------
  const canMove = (id: string) => placed && rects.has(id) && !(look === 'table' && id === ME);
  const under = (e: PointerEvent, not: string) => {
    const box = el!.getBoundingClientRect();
    const x = e.clientX - box.left - PAD, y = e.clientY - box.top - PAD;
    return ids.find((id) => { const r = rects.get(id)!; return id !== not && canMove(id) && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + tall(r.w); }) ?? null;
  };
  const handlers = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || (e.target as Element).closest('button, a, input, select')) return;
      down.current = { id, x: e.clientX, y: e.clientY, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
      setFront(id);
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const d = down.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 6) return;
      d.moved = true;
      setDrag({ id, dx, dy, over: under(e, id) });
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const d = down.current;
      down.current = null;
      setDrag(null);
      if (!d) return;
      if (!d.moved) { if (canZoom) setZoomed(zoomed === id ? null : id); return; }
      const other = under(e, id);
      if (other) swap(id, other);
    },
    onPointerCancel: () => { down.current = null; setDrag(null); },
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (e.key === 'Enter' && canZoom) setZoomed(zoomed === id ? null : id);
      else if (step) { const other = ids[ids.indexOf(id) + step]; if (other && canMove(other)) swap(id, other); }
      else return;
      e.preventDefault();
    },
  });

  const styleOf = (id: string): CSSProperties | undefined => {
    const r = rects.get(id);
    if (!r) return placed ? { visibility: 'hidden' } : undefined;
    const d = drag?.id === id ? drag : null;
    return { left: PAD + r.x + (d?.dx ?? 0), top: PAD + r.y + (d?.dy ?? 0), width: r.w, zIndex: d ? 4 : front === id ? 3 : 2 };
  };

  // Places are on the table, in front of each tile, so they don't follow a tile being dragged.
  const table = look === 'table' && rects.size ? tableFor([...rects.values()], w, h) : null;
  const [photo, setPhoto] = useState(false); // the 3D table is on screen
  const kept = useRef(new Map<string, number>());
  const colours = coloursFor(ids, ME, COLOURS.length, kept.current);
  useEffect(() => { for (const [id, c] of colours) kept.current.set(id, c); });
  const places: Place[] = !table ? [] : ids.flatMap((id) => {
    const light = people.find((p) => p.id === id)?.light;
    return light ? [{ id, light, colour: colours.get(id)!, ...placeFor(rects.get(id)!, table) }] : [];
  });

  return (
    <main ref={setEl} className={placed ? `stage ${photo ? 'photo' : ''}` : 'grid'}>
      {table && el && tableStyle !== 'drawn' && <TablePhoto stage={el} style={tableStyle} table={{ ...table, cx: table.cx + PAD, cy: table.cy + PAD }}
        places={places.map((p) => ({ ...p, hex: COLOURS[p.colour] }))} onReady={setPhoto} />}
      {table && !photo && <TableScene table={{ ...table, cx: table.cx + PAD, cy: table.cy + PAD }} places={places} w={size.w} h={size.h} />}
      {center && <div className="stage-center">{center}</div>}
      {people.map((p) => {
        const moves = canMove(p.id);
        const cls = ['seat', p.id === ME && 'seat-me', p.loose && 'loose', moves && 'moves', drag?.id === p.id && 'dragging', drag?.over === p.id && 'over'].filter(Boolean).join(' ');
        return (
          <div key={p.id} className={cls} data-seat={p.id} style={p.loose ? undefined : { ...styleOf(p.id), ...(table && p.light ? { '--mine': COLOURS[colours.get(p.id)!] } : {}) } as CSSProperties}
            {...(moves ? { ...handlers(p.id), tabIndex: 0, role: 'group', 'aria-label': `${p.name}. ${t('moveSwap')}` } : {})}>
            {p.node}
          </div>
        );
      })}
    </main>
  );
}
