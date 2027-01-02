/// <reference lib="webworker" />
// The recorder: takes a steady 15 frames per second of *active* time and writes standalone
// 1-minute MP4 pieces, each starting with a keyframe. Breaks and camera-off time are cut out.
import { BufferTarget, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, VideoSample, VideoSampleSource } from 'mediabunny';
import { makeBlurrer } from '../camera/blur';
import { PIECE_MS, RECORD_BITRATE, RECORD_FPS } from '../../shared/limits';

export type RecorderIn =
  | { type: 'init'; source: 'stream'; readable: ReadableStream<VideoFrame>; width: number; height: number; blur: boolean }
  | { type: 'init'; source: 'track'; track: MediaStreamTrack; width: number; height: number; blur: boolean }
  | { type: 'init'; source: 'bitmaps'; width: number; height: number; blur: boolean }
  | { type: 'blur'; on: boolean }
  | { type: 'frame'; bitmap: ImageBitmap }
  | { type: 'run'; running: boolean }
  | { type: 'stop' };

export type RecorderOut =
  | { type: 'ready'; codec: string }
  | { type: 'piece'; id: string; startedAt: number; durationMs: number; codec: string; bytes: ArrayBuffer }
  | { type: 'tick'; activeMs: number; framesInPiece: number; pieceMs: number }
  | { type: 'stopped' }
  | { type: 'flushed' } // everything recorded before a pause or stop has been handed over
  | { type: 'error'; message: string };

const post = (m: RecorderOut, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const FRAME_EVERY_MS = 1000 / RECORD_FPS;
const TICK_EVERY_MS = 1000;
const MAX_WAITING_FRAMES = 2; // Firefox: a slow encoder drops frames rather than letting them pile up

let codec: 'avc' | 'vp8' | 'vp9' = 'avc';
let width = 640, height = 360;
let running = false;
let blurOn = false;
let blurred: { canvas: OffscreenCanvas; draw: (frame: VideoFrame) => void } | null = null;
let activeMs = 0; // active time recorded so far by this recorder
let runningSince = 0; // performance.now() when the current active stretch began
let nextFrameAt = 0;
let lastTickAt = -Infinity;
let waitingFrames = 0;
let piece: { output: Output; source: VideoSampleSource; startActiveMs: number; startedAt: number; frames: number } | null = null;
// Frames, pauses and stops run one at a time, so a piece is never finished while a frame is being added.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>) => (queue = queue.then(fn, fn)) as Promise<T>;
let stopped = false;
let ownTrack: MediaStreamTrack | null = null; // Safari: the camera copy handed to this worker

const activeNow = () => activeMs + (running ? performance.now() - runningSince : 0);

self.onmessage = async (e: MessageEvent<RecorderIn>) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      blurOn = m.blur; // set before the first frame can arrive
      width = m.width; height = m.height;
      const found = await getFirstEncodableVideoCodec(['avc', 'vp8', 'vp9'], { width, height });
      if (!found) throw new Error('This browser cannot encode video.');
      codec = found as typeof codec;
      post({ type: 'ready', codec });
      if (m.source === 'stream') void readLoop(m.readable);
      if (m.source === 'track') {
        // Safari: MediaStreamTrackProcessor exists only inside workers.
        const Processor = (self as unknown as { MediaStreamTrackProcessor: new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> } }).MediaStreamTrackProcessor;
        ownTrack = m.track;
        void readLoop(new Processor({ track: m.track }).readable);
      }
    } else if (m.type === 'frame') {
      // Firefox: the page draws the camera to a bitmap on a timer.
      if (waitingFrames >= MAX_WAITING_FRAMES) { m.bitmap.close(); return; }
      const frame = new VideoFrame(m.bitmap, { timestamp: Math.round(performance.now() * 1000) });
      m.bitmap.close();
      waitingFrames++;
      try { await serial(() => onFrame(frame)); } finally { waitingFrames--; }
    } else if (m.type === 'blur') {
      blurOn = m.on;
    } else if (m.type === 'run') {
      if (m.running && !running) { running = true; runningSince = performance.now(); }
      if (!m.running && running) {
        activeMs += performance.now() - runningSince;
        running = false;
        await serial(() => finishPiece()); // a break or camera-off ends the piece in progress
      }
    } else if (m.type === 'stop') {
      ownTrack?.stop(); // release the camera at once
      if (running) { activeMs += performance.now() - runningSince; running = false; }
      await serial(() => finishPiece());
      stopped = true;
    }
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.message ?? err) });
  } finally {
    if (m.type === 'stop' || (m.type === 'run' && !m.running)) post({ type: 'flushed' });
    if (m.type === 'stop') post({ type: 'stopped' });
  }
};

async function readLoop(readable: ReadableStream<VideoFrame>) {
  const reader = readable.getReader();
  while (!stopped) {
    const { value, done } = await reader.read();
    if (done) break;
    try { await serial(() => onFrame(value)); } catch (err) { post({ type: 'error', message: String(err) }); }
  }
  reader.cancel().catch(() => {});
}

async function onFrame(frame: VideoFrame) {
  try {
    if (!running) return;
    const now = activeNow();
    if (now < nextFrameAt) return;
    nextFrameAt = Math.max(nextFrameAt + FRAME_EVERY_MS, now - FRAME_EVERY_MS / 2);

    if (!piece) await startPiece(now);
    const p = piece!;
    const sample = new VideoSample(blurOn ? blurFrame(frame) : new VideoFrame(frame), { timestamp: (now - p.startActiveMs) / 1000 });
    try { await p.source.add(sample); p.frames++; } finally { sample.close(); }
    if (now - lastTickAt >= TICK_EVERY_MS || p.frames === 1) {
      lastTickAt = now;
      post({ type: 'tick', activeMs: now, framesInPiece: p.frames, pieceMs: now - p.startActiveMs });
    }
    if (now - p.startActiveMs >= PIECE_MS) await finishPiece(now);
  } finally {
    frame.close();
  }
}

function blurFrame(frame: VideoFrame) {
  if (!blurred) {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    const blur = makeBlurrer(width, height);
    blurred = { canvas, draw: (f) => blur(f, ctx) };
  }
  blurred.draw(frame);
  return new VideoFrame(blurred.canvas, { timestamp: frame.timestamp });
}

async function startPiece(startActiveMs: number) {
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new VideoSampleSource({
    codec, bitrate: RECORD_BITRATE, keyFrameInterval: 3600, sizeChangeBehavior: 'cover', latencyMode: 'quality',
  });
  output.addVideoTrack(source, { frameRate: RECORD_FPS });
  await output.start();
  piece = { output, source, startActiveMs, startedAt: Date.now(), frames: 0 };
}

async function finishPiece(endActiveMs = activeNow()) {
  const p = piece;
  piece = null;
  if (!p) return;
  if (p.frames === 0) { await p.output.cancel(); return; }
  await p.output.finalize();
  const bytes = (p.output.target as BufferTarget).buffer!;
  const durationMs = Math.max(1, Math.min(Math.round(endActiveMs - p.startActiveMs), 62_000));
  post({ type: 'piece', id: crypto.randomUUID(), startedAt: p.startedAt, durationMs, codec, bytes }, [bytes]);
}
