// Subtitles from the (fake) mic and the timelapse download. Whisper is replaced by a stand-in locally.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from 'mediabunny';

test('subtitles are saved and the timelapse downloads as a playable MP4', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Room name').fill('Extras');
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL(/\/r\//);
  await page.getByRole('button', { name: 'Start studying' }).click();
  await page.getByRole('button', { name: 'Mic on' }).click();
  await expect(page.getByText('Subtitles are being saved')).toBeVisible();
  await expect(page.locator('.badge.rank')).toHaveText('1st today', { timeout: 120_000 });
  await page.getByRole('button', { name: 'Mic off' }).click();

  // The timer counts while you study, and stands still when you stop.
  const seconds = async () => (await page.locator('.study-timer strong').innerText()).split(':').reduce((n, x) => n * 60 + Number(x), 0);
  const before = await seconds();
  expect(before).toBeGreaterThanOrEqual(60);
  await expect.poll(seconds).toBeGreaterThan(before);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.locator('.study-timer.paused')).toBeVisible();
  const stopped = await seconds();
  await page.waitForTimeout(2500);
  expect(await seconds()).toBe(stopped);

  await page.getByRole('button', { name: 'My recording' }).click();
  await expect(page.locator('.thumbnail canvas[data-drawn=true]')).toBeVisible();
  await expect(page.locator('.thumbnail')).toContainText('1m recorded');
  // Chrome's fake mic beeps, which the speech detector picks up as speech.
  await expect(page.locator('.panel .row .grow').first()).toContainText('(test)');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download timelapse' }).click();
  const file = await (await download).path();
  const input = new Input({ source: new BufferSource(readFileSync(file)), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  let frames = 0;
  for await (const _ of new EncodedPacketSink(track!).packets()) frames++;
  expect(frames).toBeGreaterThan(50); // about one frame per recorded second

  // An encoder that stops answering: it starts over instead of hanging forever.
  await page.evaluate(() => {
    const flush = VideoEncoder.prototype.flush;
    let first = true;
    VideoEncoder.prototype.flush = function () {
      if (!first) return flush.call(this);
      first = false;
      return new Promise(() => {});
    };
  });
  const again = page.waitForEvent('download', { timeout: 60_000 });
  const asked = Date.now();
  await page.getByRole('button', { name: 'Download timelapse' }).click();
  await again;
  expect(Date.now() - asked).toBeGreaterThan(25_000); // the first try really did stall
});
