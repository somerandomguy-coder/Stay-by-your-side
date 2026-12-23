// The 3D table behind everyone, filling the window. The drawn table shows until the first picture is ready,
// and stays if this device can't draw 3D. A new picture is made when people, places or the window change.
import { useEffect, useRef, useState } from 'react';
import type { Light, Place } from './TableScene';
import type { Table, TableStyle } from './layout';

interface Props { stage: HTMLElement; style: Exclude<TableStyle, 'drawn'>; table: Table; places: (Place & { hex: string })[]; onReady: (ready: boolean) => void }

export function TablePhoto({ stage, style, table, places, onReady }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState('');
  const room = stage.closest('.room')!.getBoundingClientRect(), box = stage.getBoundingClientRect();
  const round = (n: number, to = 1) => Math.round(n / to) * to;
  const key = JSON.stringify({
    w: round(room.width), h: round(room.height), dpr: window.devicePixelRatio,
    cx: round(box.left - room.left + table.cx), cy: round(box.top - room.top + table.cy), rx: round(table.rx), ry: round(table.ry),
    seats: places.map((p) => ({ x: round(p.x / table.rx, 0.001), z: round(p.y / table.rx, 0.001), light: p.light satisfies Light, colour: p.hex })),
  });
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    const gone = new AbortController();
    // Wait a moment: people often arrive, and windows change size, in quick steps.
    const timer = setTimeout(() => {
      void import('../table').then(({ drawTable }) => drawTable(canvas.current!, style, JSON.parse(key), gone.signal))
        .then(() => { if (!gone.signal.aborted) { setShown(style); ready.current(true); } })
        .catch((e) => { if (!gone.signal.aborted) { console.warn('Showing the drawn table instead:', e); setShown(''); ready.current(false); } });
    }, 250);
    return () => { clearTimeout(timer); gone.abort(); };
  }, [style, key]);
  useEffect(() => () => ready.current(false), []);
  return <canvas ref={canvas} className="table-photo" data-shown={shown} aria-hidden="true" />;
}
