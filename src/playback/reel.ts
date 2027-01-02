// Plays a friend's recording at real speed, as far as the viewer has unlocked it.
// The server decides what is unlocked; this only fetches released pieces and draws smoothly.
import { ALL_FORMATS, BufferSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny';
import { LINE_SHOW_MS } from '../../shared/limits';
import type { NextResponse, ReleasedPiece } from '../../shared/protocol';

export interface ReelSource {
  /** Released pieces from `fromMs` on. */
  next(fromMs: number): Promise<NextResponse>;
  bytes(pieceId: string): Promise<ArrayBuffer>;
}

export function apiSource(roomId: string, memberId: string, dayKey: string): ReelSource {
  return {
    async next(fromMs) {
      const res = await fetch(`/api/rooms/${roomId}/reels/${memberId}/${dayKey}/next?from=${fromMs}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`next ${res.status}`);
      return res.json();
    },
    async bytes(id) {
      const res = await fetch(`/api/rooms/${roomId}/pieces/${id}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`piece ${res.status}`);
      return res.arrayBuffer();
    },
  };
}

interface Loaded { piece: ReleasedPiece; input: Input; sink: VideoSampleSink }

// Recordings made before 15 fps have 1 frame per second. Those fade from one picture to the next.
const SLOW_FRAME_S = 0.5;
const FADE_MS = 600;
/** New pieces are asked for every 4 seconds near the end, so this long past it there really is nothing more yet. */
const CAUGHT_UP_MS = 6000;

/**
 * Reads forward through one piece with a single decoder. A piece has one keyframe, at its start, so
 * asking for each picture separately would decode everything before it again, every time.
 */
class PieceReader {
  private samples: AsyncGenerator<VideoSample, void, unknown>;
  private next: VideoSample | null = null;
  private done = false;
  private closed = false;
  current: VideoSample | null = null;

  constructor(readonly pieceId: string, sink: VideoSampleSink, startS: number) {
    this.samples = sink.samples(startS);
  }

  /** The picture showing at `t` seconds. Decodes only what lies between the last picture and this one. */
  async at(t: number) {
    while (!this.closed) {
      if (!this.next && !this.done) {
        const r = await this.samples.next();
        if (r.done) this.done = true;
        else if (this.closed) { r.value.close(); break; }
        else this.next = r.value;
      }
      if (!this.next || (this.current && this.next.timestamp > t)) break;
      this.current?.close();
      this.current = this.next;
      this.next = null;
    }
    return this.closed ? null : this.current;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.current?.close();
    this.next?.close();
    this.current = this.next = null;
    void this.samples.return().catch(() => {});
  }
}

export interface ReelView {
  positionMs: number;
  ended: boolean;
  totalMs: number | null; // known only once the end is reached
  line: { id: number; text: string } | null;
  waiting: boolean; // no frame unlocked yet
  still: 'not-studying' | 'caught-up' | null; // why the picture isn't moving
}

export class ReelPlayer {
  private pieces: ReleasedPiece[] = [];
  private end = false;
  private loaded = new Map<string, Promise<Loaded | null>>();
  private nextFrom = 0;
  private lastPoll = 0;
  private polling = false;
  private pos = 0;
  private posAt = performance.now();
  private reader: PieceReader | null = null;
  private shown: VideoSample | null = null;
  private fade: { from: HTMLCanvasElement; start: number } | null = null;
  private raf = 0;
  private disposed = false;
  private snapshot = document.createElement('canvas');

  /**
   * `isAdvancing()` says whether the viewer's own study time is moving (camera on, not on break),
   * so the position can move smoothly between server answers. `speed` is only for the demo room.
   */
  constructor(
    private source: ReelSource,
    private canvas: HTMLCanvasElement,
    private isAdvancing: () => boolean,
    private onView: (v: ReelView) => void,
    private speed = 1,
  ) {
    this.snapshot.width = canvas.width;
    this.snapshot.height = canvas.height;
    void this.poll();
    this.loop();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.reader?.close();
    for (const p of this.loaded.values()) void p.then((l) => l?.input.dispose());
  }

  /** Pieces already delivered (the demo room gives them all at once). */
  preload(pieces: ReleasedPiece[], end: boolean) {
    this.pieces = pieces;
    this.end = end;
    this.nextFrom = Infinity;
  }

  /** Moves the position by the time since the last call, if the viewer is studying. */
  private positionMs() {
    const now = performance.now();
    if (this.isAdvancing()) this.pos += (now - this.posAt) * this.speed;
    this.posAt = now;
    return this.pos;
  }

  private async poll() {
    if (this.polling || this.disposed || this.nextFrom === Infinity) return;
    this.polling = true;
    this.lastPoll = performance.now();
    try {
      const r = await this.source.next(this.nextFrom);
      // The server is right about the position, but don't jump back over a few seconds of delay.
      const pos = this.positionMs();
      this.pos = pos > r.unlockedMs && pos - r.unlockedMs < 5000 ? pos : r.unlockedMs;
      for (const p of r.pieces) if (!this.pieces.some((x) => x.id === p.id)) this.pieces.push(p);
      if (r.pieces.length) this.nextFrom = r.pieces[r.pieces.length - 1].startMs + r.pieces[r.pieces.length - 1].durationMs;
      this.end = r.end;
    } catch { /* try again on the next poll */ } finally {
      this.polling = false;
    }
  }

  private load(p: ReleasedPiece) {
    let l = this.loaded.get(p.id);
    if (!l) {
      l = (async () => {
        try {
          const input = new Input({ source: new BufferSource(await this.source.bytes(p.id)), formats: ALL_FORMATS });
          const track = await input.getPrimaryVideoTrack();
          if (!track) return null;
          return { piece: p, input, sink: new VideoSampleSink(track) };
        } catch {
          this.loaded.delete(p.id);
          return null;
        }
      })();
      this.loaded.set(p.id, l);
      // Keep memory small: only the pieces around the current position stay decoded.
      const idx = this.pieces.indexOf(p);
      for (const [id, other] of this.loaded) {
        const j = this.pieces.findIndex((x) => x.id === id);
        if (j < idx - 1 || j > idx + 2) { this.loaded.delete(id); void other.then((o) => o?.input.dispose()); }
      }
    }
    return l;
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    void this.frame();
  };

  private drawing = false;

  private async frame() {
    const now = performance.now();
    let pos = this.positionMs();
    const last = this.pieces[this.pieces.length - 1];
    const loadedEnd = last ? last.startMs + last.durationMs : 0;
    const totalMs = this.end && last ? loadedEnd : null;
    const ended = totalMs !== null && pos >= totalMs;
    if (ended) pos = totalMs!;

    // The server hands out 2 minutes ahead, so every 45 seconds is enough. Ask faster only close to the
    // end of what we have, and only while studying: otherwise nothing new can unlock.
    const wait = pos > loadedEnd - 45_000 && this.isAdvancing() ? 4000 : 45_000;
    if (!this.end && now - this.lastPoll > wait) void this.poll();

    const current = this.pieces.find((p) => pos >= p.startMs && pos < p.startMs + p.durationMs) ?? (ended ? last : this.lastBefore(pos));
    this.onView({ positionMs: pos, ended, totalMs, line: this.lineAt(pos), waiting: !current,
      still: ended || !current ? null : !this.isAdvancing() ? 'not-studying' : !this.end && pos > loadedEnd + CAUGHT_UP_MS ? 'caught-up' : null });
    if (!current || this.drawing) return;
    const next = this.pieces[this.pieces.indexOf(current) + 1];
    if (next) void this.load(next); // fetch ahead

    this.drawing = true;
    try {
      const l = await this.load(current);
      if (!l || this.disposed) return;
      const t = Math.max(0, Math.min((pos - current.startMs) / 1000, current.durationMs / 1000 - 0.001));
      // Start a new decoder only for a new piece, or when the position moved back.
      if (this.reader?.pieceId !== current.id || (this.reader.current && t < this.reader.current.timestamp - 0.001)) {
        this.reader?.close();
        this.reader = new PieceReader(current.id, l.sink, t);
        this.shown = null;
      }
      const picture = await this.reader.at(t);
      if (!picture || this.disposed) return;
      const ctx = this.canvas.getContext('2d')!;
      if (picture !== this.shown) {
        this.shown = picture;
        this.fade = null;
        if (picture.duration / this.speed >= SLOW_FRAME_S) { // on screen long enough to fade in
          this.snapshot.getContext('2d')!.drawImage(this.canvas, 0, 0);
          this.fade = { from: this.snapshot, start: performance.now() };
        }
      } else if (!this.fade) return; // already on screen
      const k = this.fade ? Math.min(1, (performance.now() - this.fade.start) / FADE_MS) : 1;
      if (this.fade && k < 1) ctx.drawImage(this.fade.from, 0, 0);
      ctx.globalAlpha = k;
      picture.drawWithFit(ctx, { fit: 'cover' });
      ctx.globalAlpha = 1;
      if (k >= 1) this.fade = null;
    } catch {
      // The piece was closed while its frame was being decoded: start over on the next frame.
      this.reader?.close();
      this.reader = null;
    } finally {
      this.drawing = false;
    }
  }

  private lastBefore(pos: number) {
    let found: ReleasedPiece | undefined;
    for (const p of this.pieces) if (p.startMs <= pos) found = p;
    return found;
  }

  /** A line stays until the next one, for up to 30 seconds. */
  private lineAt(pos: number) {
    let line: { id: number; atMs: number; text: string } | null = null;
    for (const p of this.pieces) for (const l of p.lines) if (l.atMs <= pos && (!line || l.atMs > line.atMs)) line = l;
    return line && pos - line.atMs < LINE_SHOW_MS ? { id: line.id, text: line.text } : null;
  }
}
