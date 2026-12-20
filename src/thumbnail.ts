// One frame from the middle of your own day, for the "My recording" panel.
import { ALL_FORMATS, BufferSource, Input, VideoSampleSink } from 'mediabunny';

/** Draw it on the canvas. Downloads a single one-minute piece (about 200 KB), not the whole day. */
export async function drawThumbnail(roomId: string, dayKey: string, canvas: HTMLCanvasElement, signal: AbortSignal): Promise<boolean> {
  const get = (path: string) => fetch(`/api/rooms/${roomId}/${path}`, { credentials: 'same-origin', signal });
  const { pieces = [] } = (await (await get(`my/${dayKey}/pieces`)).json()) as { pieces?: { id: string }[] };
  if (!pieces.length) return false;
  const res = await get(`pieces/${pieces[Math.floor(pieces.length / 2)].id}`);
  if (!res.ok) return false;
  const input = new Input({ source: new BufferSource(await res.arrayBuffer()), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    const sample = track && (await new VideoSampleSink(track).getSample(await track.getFirstTimestamp()));
    if (!sample) return false;
    if (!signal.aborted) sample.draw(canvas.getContext('2d')!, 0, 0, canvas.width, canvas.height);
    sample.close();
    return !signal.aborted;
  } finally { input.dispose(); }
}
