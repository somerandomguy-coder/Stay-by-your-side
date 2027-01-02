// Pictures for the timelapse of everyone: one per recorded minute, fetched a few dozen at a time and
// decoded just before they're shown.
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from 'mediabunny';
import { STILLS_PER_REQUEST } from '../../shared/limits';

/** Each picture has its length in front, 0 when there is none. */
export function unpackStills(all: ArrayBuffer): (Uint8Array | null)[] {
  const v = new DataView(all), out: (Uint8Array | null)[] = [];
  for (let at = 0; at + 4 <= all.byteLength;) {
    const size = v.getUint32(at);
    if (at + 4 + size > all.byteLength) break; // cut off on the way
    out.push(size ? new Uint8Array(all, at + 4, size) : null);
    at += 4 + size;
  }
  return out;
}

const AT_ONCE = 3;
const TRY_AGAIN_MS = 3000;

export interface Wanted { day: string; id: string }

export class Stills {
  private bytes = new Map<string, Uint8Array | null>();
  private coming = new Set<string>();
  private decoded = new Map<string, ImageBitmap | null | undefined>();
  private running = 0;
  private notBefore = 0;
  private closed = false;
  private abort = new AbortController();
  private decoder = new StillDecoder();
  /** Set when the site refuses, for example because its monthly limit is reached. */
  failed: number | null = null;

  /** `keep`: how many decoded pictures to hold on to. About 1 MB each. */
  constructor(private roomId: string, private keep: number) {}

  /** Fetch these, most urgent first. Call it as often as you like. */
  want(list: Wanted[]) {
    if (this.closed || performance.now() < this.notBefore) return;
    while (this.running < AT_ONCE) {
      const missing = list.filter((w) => !this.bytes.has(w.id) && !this.coming.has(w.id));
      if (!missing.length) return;
      const day = missing[0].day;
      void this.fetch(day, missing.filter((w) => w.day === day).slice(0, STILLS_PER_REQUEST).map((w) => w.id));
    }
  }

  private async fetch(day: string, ids: string[]) {
    this.running++;
    ids.forEach((id) => this.coming.add(id));
    try {
      const res = await fetch(`/api/rooms/${this.roomId}/days/${day}/stills?ids=${ids.join(',')}`, { credentials: 'same-origin', signal: this.abort.signal });
      this.failed = res.ok ? null : res.status;
      if (!res.ok) throw new Error(`stills ${res.status}`);
      const got = unpackStills(await res.arrayBuffer());
      ids.forEach((id, i) => { if (got[i] !== undefined) this.bytes.set(id, got[i]); });
    } catch {
      this.notBefore = performance.now() + TRY_AGAIN_MS;
    } finally {
      ids.forEach((id) => this.coming.delete(id));
      this.running--;
    }
  }

  has(id: string) { return this.bytes.has(id); }

  /** The picture if it's decoded; null when there is none, undefined while it's on its way. Asking starts it. */
  picture(id: string): ImageBitmap | null | undefined {
    if (this.decoded.has(id)) {
      const b = this.decoded.get(id);
      this.decoded.delete(id); // and back in at the end: the newest stay
      this.decoded.set(id, b);
      return b;
    }
    const bytes = this.bytes.get(id);
    if (!bytes) return bytes;
    this.decoded.set(id, undefined);
    void this.decoder.decode(bytes).catch(() => null).then((b) => {
      if (this.closed || !this.decoded.has(id)) { b?.close(); return; }
      this.decoded.set(id, b);
    });
    for (const [old, b] of this.decoded) {
      if (this.decoded.size <= this.keep) break;
      this.decoded.delete(old);
      b?.close();
    }
    return undefined;
  }

  close() {
    this.closed = true;
    this.abort.abort();
    for (const b of this.decoded.values()) b?.close();
    this.decoded.clear();
    this.decoder.close();
  }
}

/** One decoder for all pictures, one at a time. Each is complete on its own. */
class StillDecoder {
  private decoder: VideoDecoder | null = null;
  private setUp = '';
  private out: VideoFrame | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  decode(bytes: Uint8Array): Promise<ImageBitmap | null> {
    const p = this.queue.then(() => this.one(bytes));
    this.queue = p.catch(() => {});
    return p;
  }

  private async one(bytes: Uint8Array) {
    const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      const config = await track?.getDecoderConfig();
      const packet = track && (await new EncodedPacketSink(track).getFirstPacket());
      if (!config || !packet) return null;
      const key = `${config.codec} ${config.codedWidth}x${config.codedHeight} ${config.description ? new Uint8Array(config.description as ArrayBuffer).join() : ''}`;
      if (!this.decoder || this.decoder.state === 'closed') {
        this.decoder = new VideoDecoder({ output: (f) => { this.out?.close(); this.out = f; }, error: () => { this.setUp = ''; } });
        this.setUp = '';
      }
      if (key !== this.setUp) { this.decoder.configure(config); this.setUp = key; }
      this.decoder.decode(packet.toEncodedVideoChunk());
      await this.decoder.flush();
      const frame = this.out as VideoFrame | null;
      this.out = null;
      if (!frame) return null;
      try { return await createImageBitmap(frame); } finally { frame.close(); }
    } finally { input.dispose(); }
  }

  close() {
    void this.queue.then(() => { if (this.decoder && this.decoder.state !== 'closed') this.decoder.close(); this.out?.close(); });
  }
}
