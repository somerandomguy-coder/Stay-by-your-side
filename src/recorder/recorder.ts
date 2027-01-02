// Starts the recorder worker and feeds it camera frames in whichever way this browser allows.
import { RECORD_FPS } from '../../shared/limits';
import { addPiece, Uploader, type UploadState } from './queue';
import type { RecorderIn, RecorderOut } from './recorder.worker';

export type FrameMethod = 'stream' | 'track' | 'bitmaps';

type ProcessorCtor = new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };

export function frameMethod(): FrameMethod {
  if ('MediaStreamTrackProcessor' in window) return 'stream'; // Chrome, Edge
  const ua = navigator.userAgent;
  if (/Safari\//.test(ua) && !/Chrome|Chromium|Firefox/.test(ua)) return 'track'; // Safari 18+: processor in the worker
  return 'bitmaps'; // Firefox: draw to a bitmap on a timer; may stop in hidden tabs
}

const STOP_TIMEOUT_MS = 20_000;

export class Recorder {
  private worker: Worker | null = null;
  private timer: number | null = null;
  private video: HTMLVideoElement | null = null;
  private copy: MediaStreamTrack | null = null; // our own copy of the camera track; it must be stopped too, or the camera stays on
  readonly uploader: Uploader;
  readonly method = frameMethod();
  onUpload: (s: UploadState) => void = () => {};
  private tick: { pieceMs: number; at: number } | null = null;
  onError: (msg: string) => void = () => {};
  /** True from a pause or stop until the piece in progress is safely in this browser's storage. */
  onSaving: (saving: boolean) => void = () => {};
  private flushes = 0;
  private handled: Promise<unknown> = Promise.resolve();

  constructor(private roomId: string, private dayKey: () => string) {
    this.uploader = new Uploader(roomId);
    this.uploader.onChange = (s) => this.onUpload(s);
    this.uploader.kick(); // anything left over from before a refresh
  }

  start(track: MediaStreamTrack, blur: boolean) {
    if (this.worker) return;
    const worker = new Worker(new URL('./recorder.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (e: MessageEvent<RecorderOut>) => { this.handled = this.handled.then(() => this.onMessage(e.data)).catch((err) => this.onError(String(err))); };
    const { width = 640, height = 360 } = track.getSettings();
    const send = (m: RecorderIn, t: Transferable[] = []) => worker.postMessage(m, t);

    if (this.method === 'stream') {
      const Processor = (window as unknown as { MediaStreamTrackProcessor: ProcessorCtor }).MediaStreamTrackProcessor;
      this.copy = track.clone();
      const readable = new Processor({ track: this.copy }).readable;
      send({ type: 'init', source: 'stream', readable, width, height, blur }, [readable as unknown as Transferable]);
    } else if (this.method === 'track') {
      const clone = track.clone();
      send({ type: 'init', source: 'track', track: clone, width, height, blur }, [clone as unknown as Transferable]);
    } else {
      send({ type: 'init', source: 'bitmaps', width, height, blur });
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = new MediaStream([track]);
      void video.play();
      this.video = video;
      let busy = false;
      this.timer = window.setInterval(async () => {
        if (busy || video.readyState < 2) return;
        busy = true;
        try {
          const bitmap = await createImageBitmap(video);
          worker.postMessage({ type: 'frame', bitmap } satisfies RecorderIn, [bitmap]);
        } catch { /* the camera is just closing */ } finally { busy = false; }
      }, 1000 / RECORD_FPS);
    }
  }

  /** Recording runs only while the camera is on and you're not on a break. */
  setRunning(running: boolean) {
    if (!this.worker) return;
    this.worker.postMessage({ type: 'run', running } satisfies RecorderIn);
    if (!running) this.flushing(1);
  }

  setBlur(on: boolean) {
    this.worker?.postMessage({ type: 'blur', on } satisfies RecorderIn);
  }

  /** Recorded time that isn't in the upload queue yet: the piece in progress. */
  pieceMs() {
    return this.tick ? this.tick.pieceMs + (performance.now() - this.tick.at) : 0;
  }

  private flushing(by: 1 | -1) {
    this.flushes = Math.max(0, this.flushes + by);
    this.onSaving(this.flushes > 0);
  }

  async stop() {
    const w = this.worker;
    if (!w) return;
    w.postMessage({ type: 'stop' } satisfies RecorderIn);
    this.flushing(1);
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.copy?.stop();
    this.copy = null;
    this.video?.pause();
    this.video = null;
    // It ends once the last piece is handed over. A worker that never answers is given up on.
    const giveUp = setTimeout(() => { w.terminate(); this.flushes = 0; this.onSaving(false); }, STOP_TIMEOUT_MS);
    w.addEventListener('message', (e: MessageEvent<RecorderOut>) => {
      if (e.data.type === 'stopped') { clearTimeout(giveUp); w.terminate(); }
    });
    this.worker = null;
  }

  private async onMessage(m: RecorderOut) {
    if (m.type === 'piece') {
      this.tick = null;
      await addPiece({ id: m.id, roomId: this.roomId, dayKey: this.dayKey(), startedAt: m.startedAt, durationMs: m.durationMs, codec: m.codec, bytes: m.bytes });
      this.uploader.kick();
    } else if (m.type === 'tick') {
      this.tick = { pieceMs: m.pieceMs, at: performance.now() };
    } else if (m.type === 'flushed') {
      await this.uploader.report(); // so "saving" turns straight into "sending"
      this.flushing(-1);
    } else if (m.type === 'error') {
      this.onError(m.message);
    }
  }
}
