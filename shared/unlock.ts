// Locked playback: a recording only moves forward while the viewer studies.
import { LOOKAHEAD_MS } from './limits';

export interface PieceInfo { id: string; startMs: number; durationMs: number }

/** `pausedAtMs` is the viewer's active time when the recording was paused (its owner is live, or it was removed). */
export function unlockedMs(viewerActiveMs: number, baseActiveMs: number, pausedAtMs: number | null = null) {
  return Math.max(0, (pausedAtMs ?? viewerActiveMs) - baseActiveMs);
}

/**
 * Which pieces are released, starting at `fromMs` (the start of the first piece the client lacks).
 * A normal piece is released up to 2 minutes ahead so playback stays smooth; the final piece only
 * once the viewer has reached it, so the client can't learn where the recording ends.
 * `finished` means the recording won't grow any more, so its last piece is the final one.
 */
export function releasePieces<P extends PieceInfo>(pieces: P[], unlocked: number, finished: boolean, fromMs = 0) {
  const sorted = [...pieces].sort((a, b) => a.startMs - b.startMs);
  const last = sorted[sorted.length - 1];
  const released: P[] = [];
  // Reached the final piece. True even when the client already has that piece, which happens when it
  // was handed out before the recording turned out to be finished.
  const end = finished && !!last && last.startMs <= unlocked;
  for (const p of sorted) {
    if (p.startMs < fromMs) continue;
    const isFinal = finished && p === last;
    const ok = isFinal ? p.startMs <= unlocked : p.startMs <= unlocked + LOOKAHEAD_MS;
    if (!ok) break;
    released.push(p);
  }
  return { released, end };
}

/** Whether a single piece may be downloaded by this viewer. */
export function isPieceReleased(pieces: PieceInfo[], pieceId: string, unlocked: number, finished: boolean) {
  return releasePieces(pieces, unlocked, finished).released.some((p) => p.id === pieceId);
}
