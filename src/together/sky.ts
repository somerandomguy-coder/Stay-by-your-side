// The colour of the sky at a time of day, top and bottom. Never so bright that white words on it get hard to read.
type Rgb = [number, number, number];
const SKY: [hour: number, top: Rgb, low: Rgb][] = [
  [0, [9, 12, 32], [22, 27, 60]],
  [4.5, [13, 17, 44], [38, 38, 80]],
  [6, [44, 52, 104], [150, 84, 82]],
  [7.5, [44, 92, 142], [140, 102, 78]],
  [10, [36, 98, 152], [62, 116, 150]],
  [15, [38, 96, 148], [70, 114, 142]],
  [17.5, [50, 78, 132], [156, 98, 62]],
  [19, [44, 42, 98], [148, 70, 76]],
  [20.5, [18, 21, 54], [52, 42, 88]],
  [24, [9, 12, 32], [22, 27, 60]],
];

export function skyAt(hour: number): { top: Rgb; low: Rgb } {
  const i = Math.max(1, SKY.findIndex(([h]) => h >= hour));
  const [h0, t0, l0] = SKY[i - 1], [h1, t1, l1] = SKY[i];
  const f = Math.min(1, Math.max(0, (hour - h0) / (h1 - h0)));
  const mix = (a: Rgb, b: Rgb) => a.map((x, k) => Math.round(x + (b[k] - x) * f)) as Rgb;
  return { top: mix(t0, t1), low: mix(l0, l1) };
}

export const isNight = (hour: number) => hour < 6 || hour >= 18.5;
export const css = (c: Rgb) => `rgb(${c.join(' ')})`;
