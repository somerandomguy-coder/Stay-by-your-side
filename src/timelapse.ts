// Re-encode your own day in the browser into a 1-4 minute timelapse MP4.
import {
  ALL_FORMATS, BufferSource, BufferTarget, getFirstEncodableVideoCodec, Input, Mp4OutputFormat, Output, VideoSample,
  VideoSampleSink, VideoSampleSource,
} from 'mediabunny';

const OUT_FPS = 30;
const MAX_SECONDS = 240;
const STALLED_MS = 30_000;

/**
 * Which moments to show, as seconds into each piece: one every whole number of seconds, spread evenly
 * over the day, so the result lasts at most 4 minutes (about 1-4 minutes for 0.5h-10h days). It goes by
 * time, not by counting frames, because older recordings have 1 frame per second and newer ones 15.
 */
export function timelapseMoments(durationsMs: number[]): number[][] {
  const totalS = durationsMs.reduce((n, d) => n + d, 0) / 1000;
  const step = Math.max(1, Math.ceil(totalS / (OUT_FPS * MAX_SECONDS)));
  let startS = 0, next = 0;
  return durationsMs.map((d) => {
    const at: number[] = [];
    for (; next < startS + d / 1000; next += step) at.push(next - startS);
    startS += d / 1000;
    return at;
  });
}

/**
 * A browser's hardware encoder can stop answering without an error. Rather than hang at "Making… 5%",
 * start over with the software encoder when nothing has happened for a while.
 */
export async function makeTimelapse(roomId: string, dayKey: string, onProgress: (f: number) => void): Promise<Blob> {
  for (const acceleration of ['no-preference', 'prefer-software'] as const) {
    let last = performance.now();
    let timer = 0;
    const gone = new AbortController();
    const stalled = new Promise<null>((resolve) => {
      timer = window.setInterval(() => { if (performance.now() - last > STALLED_MS) resolve(null); }, 1000);
    });
    try {
      const blob = await Promise.race([encode(roomId, dayKey, acceleration, gone.signal, () => { last = performance.now(); }, onProgress), stalled]);
      if (blob) return blob;
    } finally { clearInterval(timer); gone.abort(); }
  }
  throw new Error('Making the timelapse took too long. Refresh the page and try again.');
}

async function encode(roomId: string, dayKey: string, hardwareAcceleration: 'no-preference' | 'prefer-software', signal: AbortSignal, alive: () => void, onProgress: (f: number) => void): Promise<Blob> {
  const res = await fetch(`/api/rooms/${roomId}/my/${dayKey}/pieces`, { credentials: 'same-origin' });
  const { pieces } = (await res.json()) as { pieces: { id: string; durationMs: number }[] };
  if (!pieces.length) throw new Error('Nothing recorded that day.');
  const moments = timelapseMoments(pieces.map((p) => p.durationMs));

  const codec = (await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width: 640, height: 360 })) ?? 'avc';
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new VideoSampleSource({ codec, bitrate: 1_500_000, sizeChangeBehavior: 'cover', hardwareAcceleration });
  output.addVideoTrack(source, { frameRate: OUT_FPS });
  await output.start();

  let written = 0;
  signal.addEventListener('abort', () => { if (output.state !== 'finalized') void output.cancel().catch(() => {}); });
  for (let i = 0; i < pieces.length; i++) {
    signal.throwIfAborted();
    if (!moments[i].length) continue; // a piece shorter than the step
    const bytes = await (await fetch(`/api/rooms/${roomId}/pieces/${pieces[i].id}`, { credentials: 'same-origin' })).arrayBuffer();
    const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (track) {
      for await (const sample of new VideoSampleSink(track).samplesAtTimestamps(moments[i])) {
        if (sample) {
          const s = new VideoSample(sample.toVideoFrame(), { timestamp: written / OUT_FPS, duration: 1 / OUT_FPS });
          try { await source.add(s); } finally { s.close(); sample.close(); }
          written++;
        }
        signal.throwIfAborted();
        alive();
      }
    }
    input.dispose();
    onProgress((i + 1) / pieces.length);
  }
  await output.finalize();
  return new Blob([(output.target as BufferTarget).buffer!], { type: 'video/mp4' });
}
