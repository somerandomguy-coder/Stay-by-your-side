// A recorded minute is an MP4 that starts with its index, followed by one complete picture. Everything
// after that only says what changed. So the first few KB are enough to show that minute as a still.

/** Read this much first: 205 real minutes needed 11 KB, 16 KB at most. */
export const STILL_READ_BYTES = 32 * 1024;
const STILL_MAX_BYTES = 256 * 1024;

/** Where the contents of a box inside `from..to` start and end. */
function box(v: DataView, type: string, from: number, to: number): [number, number] | null {
  for (let at = from; at + 8 <= to;) {
    let size = v.getUint32(at), head = 8;
    if (size === 1 && at + 16 <= to) { size = Number(v.getBigUint64(at + 8)); head = 16; }
    const name = String.fromCharCode(v.getUint8(at + 4), v.getUint8(at + 5), v.getUint8(at + 6), v.getUint8(at + 7));
    if (name === type) return at + size <= to && size >= head ? [at + head, at + size] : null;
    if (size < head) return null;
    at += size;
  }
  return null;
}

/** How many bytes from the start hold the first picture. Null when this isn't a recording we can read. */
export function stillBytes(start: Uint8Array): number | null {
  const v = new DataView(start.buffer, start.byteOffset, start.byteLength);
  let at: [number, number] | null = [0, start.byteLength];
  for (const type of ['moov', 'trak', 'mdia', 'minf', 'stbl']) at = at && box(v, type, ...at);
  if (!at) return null;
  const sizes = box(v, 'stsz', ...at), chunks = box(v, 'stco', ...at), chunks64 = box(v, 'co64', ...at);
  if (!sizes || sizes[1] - sizes[0] < 12) return null;
  const same = v.getUint32(sizes[0] + 4);
  if (!same && sizes[1] - sizes[0] < 16) return null;
  const size = same || v.getUint32(sizes[0] + 12);
  const offset = chunks && chunks[1] - chunks[0] >= 12 ? v.getUint32(chunks[0] + 8)
    : chunks64 && chunks64[1] - chunks64[0] >= 16 ? Number(v.getBigUint64(chunks64[0] + 8)) : null;
  if (offset === null || !size) return null;
  const end = offset + size;
  return end <= STILL_MAX_BYTES ? end : null;
}

/** Many pictures in one answer: each has its length in front, 0 when there is none. */
export function packStills(stills: (Uint8Array | null)[]): Uint8Array {
  const out = new Uint8Array(stills.reduce((n, s) => n + 4 + (s?.byteLength ?? 0), 0));
  const v = new DataView(out.buffer);
  let at = 0;
  for (const s of stills) {
    v.setUint32(at, s?.byteLength ?? 0);
    if (s) out.set(s, at + 4);
    at += 4 + (s?.byteLength ?? 0);
  }
  return out;
}
