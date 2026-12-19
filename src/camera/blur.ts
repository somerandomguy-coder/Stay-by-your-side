// Blurs the whole camera picture before anything is recorded or sent: shrink it to a few dozen
// pixels, then stretch it back. You can tell someone is there, but not read a face or a page.
// It works in every browser, unlike canvas filters, and can't miss a face the way detection can.
const SMALL_WIDTH = 32;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function makeBlurrer(width: number, height: number) {
  const step = (w: number) => {
    const c = new OffscreenCanvas(w, Math.max(1, Math.round((w * height) / width)));
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    return { c, ctx };
  };
  const mid = step(SMALL_WIDTH * 4); // halfway, so the shrink averages pixels instead of skipping them
  const small = step(SMALL_WIDTH);
  return (source: CanvasImageSource, out: Ctx) => {
    mid.ctx.drawImage(source, 0, 0, mid.c.width, mid.c.height);
    small.ctx.drawImage(mid.c, 0, 0, small.c.width, small.c.height);
    out.imageSmoothingEnabled = true;
    out.imageSmoothingQuality = 'high';
    out.drawImage(small.c, 0, 0, width, height);
  };
}

type Processor = new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };
type Generator = new (o: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };

/** A blurred copy of a camera track, for your own tile and for live video. The original keeps running. */
export function blurTrack(track: MediaStreamTrack): { track: MediaStreamTrack; stop: () => void } {
  const { width = 640, height = 360 } = track.getSettings();
  const blur = makeBlurrer(width, height);
  const w = window as unknown as { MediaStreamTrackProcessor?: Processor; MediaStreamTrackGenerator?: Generator };

  if (w.MediaStreamTrackProcessor && w.MediaStreamTrackGenerator) {
    // Chrome, Edge: frame by frame, with no timers, so it keeps going in a hidden tab.
    const input = track.clone();
    const out = new w.MediaStreamTrackGenerator({ kind: 'video' });
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d')!;
    const abort = new AbortController();
    new w.MediaStreamTrackProcessor({ track: input }).readable
      .pipeThrough(new TransformStream<VideoFrame, VideoFrame>({
        transform(frame, c) {
          try {
            blur(frame, ctx);
            c.enqueue(new VideoFrame(canvas, { timestamp: frame.timestamp }));
          } finally { frame.close(); }
        },
      }), { signal: abort.signal })
      .pipeTo(out.writable, { signal: abort.signal })
      .catch(() => {}); // stopped
    return { track: out, stop: () => { abort.abort(); input.stop(); out.stop(); } };
  }

  // Safari, Firefox: draw on a timer.
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  void video.play();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const timer = window.setInterval(() => { if (video.readyState >= 2) blur(video, ctx); }, 1000 / 15);
  const out = canvas.captureStream(15).getVideoTracks()[0];
  return { track: out, stop: () => { clearInterval(timer); video.srcObject = null; out.stop(); } };
}
