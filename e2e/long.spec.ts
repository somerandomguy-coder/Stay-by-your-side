// Things that only show up in real use: an hour-long day, a screen that would fall asleep, and a page
// that was closed for a while.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from 'mediabunny';

async function createRoom(page: Page) {
  await page.goto('/');
  await page.getByLabel('Room name').fill('Long day');
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL(/\/r\//);
}

test('the screen stays awake only while studying, and an hour becomes a playable timelapse', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { locks: number };
    w.locks = 0;
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
      w.locks++;
      return { release: async () => { w.locks--; }, addEventListener() {}, removeEventListener() {} };
    } } });
  });
  const locks = () => page.evaluate(() => (window as unknown as { locks: number }).locks);
  // The server lists one real minute; pretend it is 60 of them.
  await page.route('**/my/*/pieces', async (route) => {
    const body = (await (await route.fetch()).json()) as { pieces: object[] };
    await route.fulfill({ json: { ...body, pieces: Array.from({ length: 60 }, () => body.pieces[0]) } });
  });
  await createRoom(page);
  expect(await locks()).toBe(0);
  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect.poll(locks).toBe(1);
  await expect(page.locator('.badge.rank')).toHaveText('1st today', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect.poll(locks).toBe(0);

  await page.getByRole('button', { name: 'My recording' }).click();
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Download timelapse' }).click();
  const bytes = readFileSync(await (await download).path());
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  let frames = 0;
  for await (const _ of new EncodedPacketSink((await input.getPrimaryVideoTrack())!).packets()) frames++;
  expect(frames).toBeGreaterThan(3400); // 3600 recorded seconds, every one kept
  // A real player opens it and can jump to the end: two minutes long.
  const played = await page.evaluate(async (b64) => {
    const v = document.createElement('video');
    v.muted = true;
    v.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'video/mp4' }));
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('cannot play')); });
    v.currentTime = v.duration - 1;
    await new Promise((ok) => { v.onseeked = ok; });
    return { duration: v.duration, width: v.videoWidth };
  }, bytes.toString('base64'));
  expect(played.width).toBe(640);
  expect(played.duration).toBeGreaterThan(110);
  expect(played.duration).toBeLessThan(129); // a piece is at most 62 s, so up to 63 or 64 frames
});

test('subtitles follow the recording, not the clock, after the page was closed for a while', async ({ page }) => {
  await createRoom(page);
  const url = page.url();
  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect(page.locator('.badge.rec')).toBeVisible();
  await page.waitForTimeout(10_000);
  await page.goto('about:blank');
  await page.waitForTimeout(45_000); // counts as studying (a short disconnect), but nothing was recorded
  await page.goto(url);
  const at: number[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/speech')) at.push(Number(r.headers()['x-at-ms'])); });
  await page.getByRole('button', { name: 'Start studying' }).click();
  await page.getByRole('button', { name: 'Mic on' }).click();
  const started = Date.now();
  await expect.poll(() => at.length, { timeout: 60_000 }).toBeGreaterThan(0);
  // At most the first 10-odd seconds plus what was recorded since coming back.
  expect(at[0]).toBeLessThan(14_000 + (Date.now() - started));
  expect(at[0]).toBeLessThan(45_000);
});
