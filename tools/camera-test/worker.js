// Step 0 recorder worker: reads camera frames and writes three test recordings at once.
//   a) 1 frame every 5 s      b) 1 frame per second      c) a 3 s clip (10 fps) every 30 s
// a and b keep real-time timestamps (they play back at real speed); c's clips are joined back to back.
import {
  Output, Mp4OutputFormat, BufferTarget, VideoSampleSource, VideoSample,
  getFirstEncodableVideoCodec,
} from './mediabunny.mjs';

const STYLES = {
  a: { label: '1 frame every 5s', bitrate: 15_000, keyFrameInterval: 60 },
  b: { label: '1 frame per second', bitrate: 30_000, keyFrameInterval: 60 },
  c: { label: '3s clip every 30s', bitrate: 300_000, keyFrameInterval: 3 },
};

let stopping = false;
let state = null;

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'start') start(msg).catch((err) => self.postMessage({ type: 'error', message: String(err?.stack || err) }));
  if (msg.type === 'visibility') state?.visibility.push({ at: performance.now() - state.t0, hidden: msg.hidden });
  if (msg.type === 'stop') stopping = true;
};

async function start({ readable, width, height }) {
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height });
  if (!codec) throw new Error('This browser cannot encode video with WebCodecs.');

  const outputs = {};
  for (const [key, cfg] of Object.entries(STYLES)) {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const source = new VideoSampleSource({
      codec, bitrate: cfg.bitrate, keyFrameInterval: cfg.keyFrameInterval,
      sizeChangeBehavior: 'cover', latencyMode: 'quality',
    });
    output.addVideoTrack(source, { frameRate: key === 'c' ? 10 : 1 });
    await output.start();
    outputs[key] = { output, source, frames: 0, next: 0, lastKeptAt: null, maxGap: 0 };
  }

  const t0 = performance.now();
  state = { t0, visibility: [], rawGaps: [], keptGapsB: [] };
  let lastRawAt = null;
  let rawFrames = 0;
  let lastStats = 0;
  let clipIndex = -1;

  self.postMessage({ type: 'started', codec });
  const reader = readable.getReader();

  while (!stopping) {
    const { value: frame, done } = await reader.read();
    if (done) break;
    const now = performance.now() - t0; // ms since start
    const sec = now / 1000;
    rawFrames++;
    if (lastRawAt !== null && now - lastRawAt > 1500) {
      state.rawGaps.push({ atSec: +(lastRawAt / 1000).toFixed(1), lengthSec: +((now - lastRawAt) / 1000).toFixed(1), hidden: wasHidden(lastRawAt) });
    }
    lastRawAt = now;

    try {
      // a: one frame every 5 s
      const a = outputs.a;
      if (sec >= a.next) { await addFrame(a, frame, sec); a.next = Math.floor(sec / 5) * 5 + 5; }
      // b: one frame per second
      const b = outputs.b;
      if (sec >= b.next) {
        if (b.lastKeptAt !== null && sec - b.lastKeptAt > 3) {
          state.keptGapsB.push({ atSec: +b.lastKeptAt.toFixed(1), lengthSec: +(sec - b.lastKeptAt).toFixed(1), hidden: wasHidden(b.lastKeptAt * 1000) });
        }
        if (b.lastKeptAt !== null) b.maxGap = Math.max(b.maxGap, sec - b.lastKeptAt);
        b.lastKeptAt = sec;
        await addFrame(b, frame, sec);
        b.next = Math.floor(sec) + 1;
      }
      // c: frames at 10 fps during the first 3 s of every 30 s window
      const c = outputs.c;
      const windowStart = Math.floor(sec / 30) * 30;
      const inClip = sec - windowStart < 3;
      if (inClip && sec >= c.next) {
        const idx = windowStart / 30;
        if (idx !== clipIndex) { clipIndex = idx; c.clipNo = (c.clipNo ?? -1) + 1; }
        await addFrame(c, frame, c.clipNo * 3 + (sec - windowStart));
        c.next = sec + 0.1;
      }
    } finally {
      frame.close();
    }

    if (now - lastStats > 1000) {
      lastStats = now;
      self.postMessage({
        type: 'stats', elapsedSec: sec, rawFrames,
        frames: { a: outputs.a.frames, b: outputs.b.frames, c: outputs.c.frames },
        maxGapB: outputs.b.maxGap, gapsB: state.keptGapsB.length,
      });
    }
  }

  reader.cancel().catch(() => {});
  const elapsedSec = (performance.now() - t0) / 1000;
  const files = {};
  const transfer = [];
  for (const [key, o] of Object.entries(outputs)) {
    await o.output.finalize();
    files[key] = o.output.target.buffer;
    transfer.push(files[key]);
  }
  const report = {
    codec, elapsedSec, rawFrames,
    hiddenSec: hiddenSeconds(elapsedSec * 1000) / 1000,
    styles: Object.fromEntries(Object.entries(STYLES).map(([k, cfg]) => [k, {
      label: cfg.label, frames: outputs[k].frames, bytes: files[k].byteLength,
      projected10hMB: +(files[k].byteLength / elapsedSec * 36000 / 1e6).toFixed(1),
    }])),
    maxGapBSec: +outputs.b.maxGap.toFixed(2),
    gapsOver3sInB: state.keptGapsB,
    rawGapsOver1_5s: state.rawGaps,
    visibilityChanges: state.visibility.map((v) => ({ atSec: +(v.at / 1000).toFixed(1), hidden: v.hidden })),
  };
  report.pass = {
    noGapOver3s: report.maxGapBSec <= 3,
    under150MBper10h: report.styles.b.projected10hMB < 150,
  };
  self.postMessage({ type: 'done', files, report }, transfer);
}

async function addFrame(o, frame, timestampSec) {
  const sample = new VideoSample(new VideoFrame(frame), { timestamp: timestampSec });
  try { await o.source.add(sample); o.frames++; } finally { sample.close(); }
}

function wasHidden(atMs) {
  let hidden = false;
  for (const v of state.visibility) { if (v.at <= atMs) hidden = v.hidden; else break; }
  return hidden;
}

function hiddenSeconds(endMs) {
  let total = 0, since = null;
  for (const v of state.visibility) {
    if (v.hidden && since === null) since = v.at;
    if (!v.hidden && since !== null) { total += v.at - since; since = null; }
  }
  if (since !== null) total += endMs - since;
  return total;
}
