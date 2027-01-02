// The first picture of a recorded minute, found without reading the rest of it.
import { ALL_FORMATS, BufferSource, BufferTarget, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Input, Mp4OutputFormat, Output } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { unpackStills } from '../../src/together/stills';
import { packStills, stillBytes } from '../../worker/stills';

/** A recording like ours: one complete picture, then small changes. */
async function recording(firstBytes: number, frames = 900) {
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new EncodedVideoPacketSource('vp8');
  output.addVideoTrack(source, { frameRate: 15 });
  await output.start();
  for (let i = 0; i < frames; i++) {
    await source.add(new EncodedPacket(new Uint8Array(i ? 200 : firstBytes).fill(i ? 1 : 9), i ? 'delta' : 'key', i / 15, 1 / 15),
      i ? undefined : { decoderConfig: { codec: 'vp8', codedWidth: 640, codedHeight: 360 } });
  }
  await output.finalize();
  return new Uint8Array((output.target as BufferTarget).buffer!);
}

describe('the first picture of a recorded minute', () => {
  it('is found from the start of the file, and can be read without the rest', async () => {
    const file = await recording(7000);
    const need = stillBytes(file.subarray(0, 32 * 1024))!;
    expect(need).toBeLessThan(file.byteLength / 5);
    expect([...file.subarray(need - 7000, need)].every((b) => b === 9)).toBe(true);
    expect(file[need]).toBe(1);
    const track = await new Input({ source: new BufferSource(file.slice(0, need)), formats: ALL_FORMATS }).getPrimaryVideoTrack();
    const first = await new EncodedPacketSink(track!).getFirstPacket();
    expect(first!.byteLength).toBe(7000);
  });

  it('says how much to read when the picture is larger than what was read', async () => {
    const file = await recording(60_000);
    expect(stillBytes(file.subarray(0, 32 * 1024))).toBeGreaterThan(60_000);
  });

  it('gives up on anything else', async () => {
    expect(stillBytes(new Uint8Array(0))).toBeNull();
    expect(stillBytes(new Uint8Array(1000).fill(7))).toBeNull();
    expect(stillBytes(new Uint8Array(1000))).toBeNull();
    const file = await recording(7000);
    for (let n = 0; n < 2000; n += 37) expect(() => stillBytes(file.subarray(0, n))).not.toThrow();
  });
});

describe('many pictures in one answer', () => {
  it('come out as they went in, with gaps where there is none', () => {
    const a = new Uint8Array([1, 2, 3]), b = new Uint8Array([4]);
    expect(unpackStills(packStills([a, null, b]).buffer as ArrayBuffer).map((s) => s && [...s])).toEqual([[1, 2, 3], null, [4]]);
    expect(unpackStills(packStills([]).buffer as ArrayBuffer)).toEqual([]);
    expect(unpackStills(packStills([a, b]).slice(0, 9).buffer as ArrayBuffer).map((s) => s && [...s])).toEqual([[1, 2, 3]]); // cut off on the way
  });
});
