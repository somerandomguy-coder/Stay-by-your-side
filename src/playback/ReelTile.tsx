import { useEffect, useRef, useState } from 'react';
import type { ReleasedPiece } from '../../shared/protocol';
import { apiSource, ReelPlayer, type ReelSource, type ReelView } from './reel';

export interface ReelTileProps {
  roomId: string;
  memberId: string;
  dayKey: string;
  name: string;
  label: string; // e.g. "from yesterday", so it's never mistaken for live
  isAdvancing: () => boolean;
  endText: (name: string, totalMs: number) => string;
  endNote?: string;
  waitingText: string;
  stillText: (why: 'not-studying' | 'caught-up') => string;
  onRemove?: () => void;
  removeText?: string;
  preload?: { pieces: ReleasedPiece[]; source: ReelSource }; // demo room
  speed?: number;
  onProgress?: (v: ReelView) => void;
}

export function ReelTile(p: ReelTileProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<ReelView>({ positionMs: 0, ended: false, totalMs: null, line: null, waiting: true, still: null });
  const advancing = useRef(p.isAdvancing);
  advancing.current = p.isAdvancing;
  const onProgress = useRef(p.onProgress);
  onProgress.current = p.onProgress;

  useEffect(() => {
    const source = p.preload?.source ?? apiSource(p.roomId, p.memberId, p.dayKey);
    let last = '';
    const player = new ReelPlayer(source, canvas.current!, () => advancing.current(), (v) => {
      onProgress.current?.(v);
      // Re-render only when something visible changes.
      const key = `${v.ended}|${v.line?.id}|${v.waiting}|${v.still}|${v.totalMs}`;
      if (key !== last) { last = key; setView(v); }
    }, p.speed ?? 1);
    if (p.preload) player.preload(p.preload.pieces, true);
    return () => player.dispose();
  }, [p.roomId, p.memberId, p.dayKey, p.preload, p.speed]);

  return (
    <div className="tile reel">
      <canvas ref={canvas} width={640} height={360} />
      <div className="tile-top">
        <span className="tile-name">{p.name}</span>
        <span className="tag recorded">{p.label}</span>
        {p.onRemove && <button className="tile-remove" onClick={p.onRemove} title={p.removeText}>×</button>}
      </div>
      {view.waiting && !view.ended && <div className="tile-center muted">{p.waitingText}</div>}
      {view.still && <div className="still">{p.stillText(view.still)}</div>}
      {view.line && !view.ended && !view.still && <div className="subtitle">{view.line.text}</div>}
      {view.ended && view.totalMs !== null && <div className="ending">{p.endText(p.name, view.totalMs)}{p.endNote && <small>{p.endNote}</small>}</div>}
    </div>
  );
}
