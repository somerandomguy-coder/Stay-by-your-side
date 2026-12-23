// The study table: a ring of wood around a patterned floor, seen from a little above. Each person has
// a place with a notebook, a cup and a light in their own colour. The light is bright while they're here,
// soft for a recording, and out while they're on a break. It's one still drawing, so it costs nothing
// while you study. Colours come from the theme (--t-… in themes.css).
import { memo } from 'react';
import type { Table } from './layout';

export type Light = 'on' | 'soft' | 'off';
export interface Place { id: string; x: number; y: number; light: Light; colour: number }

export const COLOURS = ['#f2b84b', '#5aa9f0', '#ef7663', '#43c59e', '#a883ee', '#ee7fb4'];
const around = (n: number) => Array.from({ length: n }, (_, i) => (i * 360) / n);
const HOLE = 0.55; // the opening, as a share of the table

export const TableScene = memo(function TableScene({ table, places, w, h }: { table: Table; places: Place[]; w: number; h: number }) {
  const { cx, cy, rx, ry } = table;
  const flat = ry / rx;
  const thick = Math.max(8, rx * 0.075);
  const size = Math.min(1.25, Math.max(0.42, rx / 330));
  const ring = `M${-rx} 0a${rx} ${rx} 0 1 0 ${2 * rx} 0a${rx} ${rx} 0 1 0 ${-2 * rx} 0z`;
  const r = rx * HOLE;
  const hole = `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
  return (
    <svg className="table-scene" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <radialGradient id="t-floor"><stop offset="0.45" stopColor="var(--t-floor)" /><stop offset="1" stopColor="var(--t-floor)" stopOpacity="0" /></radialGradient>
        <radialGradient id="t-rug"><stop offset="0" stopColor="var(--t-rug)" /><stop offset="1" stopColor="var(--t-rug-deep)" /></radialGradient>
        <linearGradient id="t-top" x1="0.1" y1="0" x2="0.9" y2="1"><stop offset="0" stopColor="var(--t-top-light)" /><stop offset="0.5" stopColor="var(--t-top)" /><stop offset="1" stopColor="var(--t-top-deep)" /></linearGradient>
        <linearGradient id="t-edge" x1="0" x2="1"><stop offset="0" stopColor="var(--t-edge-deep)" /><stop offset="0.35" stopColor="var(--t-edge)" /><stop offset="1" stopColor="var(--t-edge-deep)" /></linearGradient>
        <radialGradient id="t-shade"><stop offset="0.72" stopColor="#000" stopOpacity="0.42" /><stop offset="1" stopColor="#000" stopOpacity="0" /></radialGradient>
        <clipPath id="t-hole"><path d={hole} /></clipPath>
        {COLOURS.map((c, i) => <radialGradient key={c} id={`t-glow-${i}`}><stop offset="0" stopColor={c} stopOpacity="0.95" /><stop offset="0.45" stopColor={c} stopOpacity="0.35" /><stop offset="1" stopColor={c} stopOpacity="0" /></radialGradient>)}
      </defs>

      {/* the floor around the table */}
      <g transform={`translate(${cx} ${cy + thick}) scale(1 ${flat})`}>
        <circle r={rx * 1.75} fill="url(#t-floor)" />
        <g className="t-floor-lines">
          <circle r={rx * 1.2} /><circle r={rx * 1.23} /><circle r={rx * 1.5} />
          {around(48).map((a) => <path key={a} transform={`rotate(${a})`} d={`M${rx * 1.27} 0L${rx * 1.46} 0`} />)}
        </g>
      </g>
      <ellipse className="t-shadow" cx={cx} cy={cy + thick * 2.6} rx={rx * 1.16} ry={ry * 1.2} fill="url(#t-shade)" />

      {/* what you see through the opening: a carved medallion */}
      <g transform={`translate(${cx} ${cy}) scale(1 ${flat})`}>
        <path d={hole} fill="url(#t-rug)" />
        <g className="t-mark" clipPath="url(#t-hole)">
          <circle r={r * 0.86} /><circle r={r * 0.8} /><circle r={r * 0.5} />
          {around(12).map((a) => <path key={a} transform={`rotate(${a})`} d={`M${r * 0.5} 0Q${r * 0.65} ${r * 0.13} ${r * 0.8} 0Q${r * 0.65} ${-r * 0.13} ${r * 0.5} 0`} />)}
          {around(24).map((a) => <circle key={a} transform={`rotate(${a + 7.5})`} cx={r * 0.92} r={r * 0.018} />)}
        </g>
      </g>
      {/* the inside wall of the ring, on the far side */}
      <g transform={`translate(${cx} ${cy}) scale(1 ${flat})`} clipPath="url(#t-hole)">
        <path d={`M${-r} 0A${r} ${r} 0 0 1 ${r} 0L${r} ${thick / flat}A${r} ${r} 0 0 0 ${-r} ${thick / flat}z`} fill="url(#t-edge)" />
      </g>

      {/* the outside edge, then the top */}
      <path className="t-side" d={`M${cx - rx} ${cy}v${thick}A${rx} ${ry} 0 0 0 ${cx + rx} ${cy + thick}v${-thick}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}z`} fill="url(#t-edge)" />
      <g transform={`translate(${cx} ${cy}) scale(1 ${flat})`}>
        <path className="t-top" d={ring + hole} fillRule="evenodd" fill="url(#t-top)" />
        <g className="t-grain">
          {[0.62, 0.65, 0.7, 0.745, 0.79, 0.84, 0.875, 0.9].map((k, i) => <circle key={k} r={rx * k} strokeDasharray={`${rx * (0.5 + (i % 3) * 0.4)} ${rx * (0.05 + (i % 4) * 0.06)}`} />)}
        </g>
        <g className="t-seam">{around(16).map((a) => <path key={a} transform={`rotate(${a + 11.25})`} d={`M${rx * 0.595} 0L${rx * 0.935} 0`} />)}</g>
        <g className="t-inlay"><circle r={rx * 0.94} /><circle r={rx * 0.59} /></g>
        <circle className="t-shine" r={rx * 0.985} />
        {places.map((p) => p.light !== 'off' && <circle key={p.id} cx={p.x} cy={p.y} r={rx * 0.3} fill={`url(#t-glow-${p.colour})`} opacity={p.light === 'on' ? 0.9 : 0.45} />)}
        {places.map((p) => (
          <g key={p.id} className="t-place" transform={`translate(${p.x} ${p.y}) rotate(${(Math.atan2(p.y, p.x) * 180) / Math.PI - 90}) scale(${size})`}>
            <Setting light={p.light} colour={COLOURS[p.colour]} />
          </g>
        ))}
      </g>
    </svg>
  );
});

/** Seen from above, with the person below it. The table's own tilt flattens it. */
function Setting({ light, colour }: { light: Light; colour: string }) {
  return (
    <>
      <ellipse cx="3" cy="5" rx="42" ry="27" fill="#0003" />
      {light === 'off'
        ? <g><rect x="-20" y="-25" width="40" height="50" rx="3" fill={colour} /><path d="M-13 -25v50" stroke="#0004" strokeWidth="2" /><rect x="-5" y="-13" width="17" height="9" rx="1.500" fill="#fffc" /></g>
        : <g>
            <rect x="-38" y="-25" width="76" height="51" rx="3" fill={colour} />
            <path d="M0 -21Q-17 -26 -35 -22V22Q-17 18 0 23z" fill="#fffdf6" /><path d="M0 -21Q17 -26 35 -22V22Q17 18 0 23z" fill="#f4eddd" />
            <path d="M-29 -13h22M-29 -5h22M-29 3h17M7 -13h22M7 -5h15" stroke="#8b8577" strokeWidth="1.600" fill="none" />
            <path d="M10 14L31 -1" stroke={colour} strokeWidth="4" strokeLinecap="round" />
          </g>}
      <g transform="translate(58 -10)">
        <circle cx="2" cy="4" r="14" fill="#0003" /><path d="M11 0h8" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
        <circle r="13" fill="#fff" /><circle r="9.500" fill="#6b4226" /><path d="M-5 -3a6 6 0 0 1 6 -3" stroke="#fff8" strokeWidth="1.600" fill="none" strokeLinecap="round" />
      </g>
    </>
  );
}
