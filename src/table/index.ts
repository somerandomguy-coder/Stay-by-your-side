// Asks a background thread for a picture of a table, so videos and clicks aren't held up. The thread and
// the 3D library load only when someone opens a 3D table, and are gone once the picture is ready.
import type { Shot } from './engine';
import type { SceneName } from './scenes';

const STUCK_MS = 20_000; // it takes 1 to 5 seconds. Once, in testing, it never came back.

/** Rejects when this device can't draw it. Nothing is drawn once `gone` is aborted. */
export async function drawTable(canvas: HTMLCanvasElement, name: SceneName, shot: Shot, gone: AbortSignal) {
  const photo = (await attempt(name, shot, gone)) ?? (gone.aborted ? null : await attempt(name, shot, gone));
  if (gone.aborted) { photo?.close(); return; }
  if (!photo) throw new Error('The 3D table took too long');
  canvas.width = photo.width;
  canvas.height = photo.height;
  canvas.getContext('2d')!.drawImage(photo, 0, 0);
  photo.close();
}

/** One try. Null when it got stuck or was called off. */
function attempt(name: SceneName, shot: Shot, gone: AbortSignal) {
  return new Promise<ImageBitmap | null>((done, fail) => {
    const worker = new Worker(new URL('./table.worker.ts', import.meta.url), { type: 'module' });
    const end = () => { worker.terminate(); clearTimeout(timer); gone.removeEventListener('abort', stop); };
    const stop = () => { end(); done(null); };
    const timer = setTimeout(stop, STUCK_MS);
    gone.addEventListener('abort', stop);
    worker.onmessage = ({ data }: MessageEvent<ImageBitmap | string>) => { end(); if (typeof data === 'string') fail(new Error(data)); else done(data); };
    worker.onerror = (e) => { end(); fail(new Error(e.message || 'The table could not be drawn')); };
    worker.postMessage({ name, shot });
  });
}
