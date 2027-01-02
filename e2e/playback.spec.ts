// A recording plays smoothly, and without decoding the same video again and again: one decoder reads
// forward through each minute, and nothing is decoded once there is nothing new to show.
import { expect, test, type Page } from '@playwright/test';

/** Count the video decoders the page starts and the frames it gives them. */
async function watchDecoding(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { decoding: { decoders: number; frames: number } };
    w.decoding = { decoders: 0, frames: 0 };
    const { configure, decode } = VideoDecoder.prototype;
    VideoDecoder.prototype.configure = function (c) { w.decoding.decoders++; return configure.call(this, c); };
    VideoDecoder.prototype.decode = function (c) { w.decoding.frames++; return decode.call(this, c); };
  });
  return () => page.evaluate(() => ({ ...(window as unknown as { decoding: { decoders: number; frames: number } }).decoding }));
}

/** How many different pictures the recording shows in five seconds. */
const pictures = (page: Page) => page.evaluate(async () => {
  const el = document.querySelector('.tile.reel canvas') as HTMLCanvasElement;
  const c = document.createElement('canvas');
  c.width = 160; c.height = 90;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  let last = '', seen = 0;
  const until = performance.now() + 5000;
  while (performance.now() < until) {
    ctx.drawImage(el, 0, 0, 160, 90);
    const now = ctx.getImageData(0, 0, 160, 90).data.join();
    if (now !== last) { seen++; last = now; }
    await new Promise(requestAnimationFrame);
  }
  return seen;
});

test('a recording plays smoothly with one decoder, and decodes nothing when paused or over', async ({ browser }) => {
  const linh = await (await browser.newContext()).newPage();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Smooth');
  await linh.getByLabel('Your name', { exact: true }).fill('Linh');
  await linh.getByLabel(/PIN/).fill('1234');
  await linh.getByRole('button', { name: 'Create' }).click();
  await linh.waitForURL(/\/r\//);
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await expect(linh.locator('.badge.rank')).toHaveText('1st today', { timeout: 90_000 });
  await linh.waitForTimeout(6000); // into a second piece
  await linh.getByRole('button', { name: 'Stop', exact: true }).click();
  await linh.waitForTimeout(3000);

  const an = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  an.on('pageerror', (e) => errors.push(e.message));
  const decoding = await watchDecoding(an);
  await an.goto(linh.url());
  await an.getByLabel('Your name', { exact: true }).fill('An');
  await an.getByLabel(/PIN/).fill('5555');
  await an.getByRole('button', { name: 'Join' }).click();
  await an.getByRole('button', { name: 'Start studying' }).click();
  await expect.poll(async () => (await decoding()).frames, { timeout: 30_000 }).toBeGreaterThan(30);

  const shown = await pictures(an);
  console.log('pictures in 5 s:', shown);
  expect(shown).toBeGreaterThan(process.env.CI ? 15 : 40); // 1 frame per second would be 5

  await an.getByRole('button', { name: 'Take a break' }).click();
  await an.waitForTimeout(2000);
  const paused = await decoding();
  await an.waitForTimeout(4000);
  expect(await decoding()).toEqual(paused);
  await an.getByRole('button', { name: 'Back to studying' }).click();

  await expect(an.locator('.tile.reel .ending')).toBeVisible({ timeout: 120_000 });
  await an.waitForTimeout(1500);
  const over = await decoding();
  console.log('whole recording:', over);
  expect(over.decoders).toBeLessThanOrEqual(8); // it was about 57 a second
  expect(over.frames).toBeLessThan(2500); // about 70 seconds at 15 fps, plus a restart or two
  await an.waitForTimeout(3000);
  expect(await decoding()).toEqual(over);
  expect(errors).toEqual([]);
});

test('recordings of any frame rate keep up, at real speed and at the demo room\'s 60×', async ({ page }) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const reel = '/src/playback/reel.ts';
    const lib = /from "([^"]*mediabunny[^"]*)"/.exec(await (await fetch(reel)).text())![1]; // the copy the player uses
    const M = await import(/* @vite-ignore */ lib) as typeof import('mediabunny');
    const { ReelPlayer } = await import(/* @vite-ignore */ reel) as typeof import('../src/playback/reel');
    /** A piece that gets steadily brighter, so its brightness says which moment is showing. */
    const piece = async (fps: number, secs: number) => {
      const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
      const c = new OffscreenCanvas(640, 360);
      const ctx = c.getContext('2d')!;
      const video = new M.CanvasSource(c, { codec: 'avc', bitrate: 30_000, keyFrameInterval: 3600 });
      output.addVideoTrack(video, { frameRate: fps });
      await output.start();
      for (let i = 0; i < fps * secs; i++) {
        const g = Math.round(30 + (i / (fps * secs)) * 200);
        ctx.fillStyle = `rgb(${g},${g},${g})`;
        ctx.fillRect(0, 0, 640, 360);
        await video.add(i / fps, 1 / fps);
      }
      await output.finalize();
      return output.target.buffer!;
    };
    const play = async (fps: number, secs: number, speed: number) => {
      const bytes = await piece(fps, secs);
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 360;
      const player = new ReelPlayer({ next: async () => ({ pieces: [], end: true, unlockedMs: 0 }), bytes: async () => bytes.slice(0) }, canvas, () => true, () => {}, speed);
      player.preload(Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, startMs: i * secs * 1000, durationMs: secs * 1000, codec: 'avc', lines: [] })), true);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const shown = new Set<number>();
      const until = performance.now() + 5000;
      while (performance.now() < until) { await new Promise(requestAnimationFrame); shown.add(ctx.getImageData(320, 180, 1, 1).data[0]); }
      player.dispose();
      return shown.size;
    };
    return { oldReal: await play(1, 60, 1), newReal: await play(15, 10, 1), oldDemo: await play(1, 60, 60), newDemo: await play(15, 60, 60) };
  });
  console.log('brightness levels shown in 5 s:', results);
  expect(results.oldReal).toBeGreaterThan(3); // fades through five pictures
  expect(results.newReal).toBeGreaterThan(20);
  expect(results.oldDemo).toBeGreaterThan(20); // a fade slower than the pictures once kept these from ever showing
  expect(results.newDemo).toBeGreaterThan(20);
});
