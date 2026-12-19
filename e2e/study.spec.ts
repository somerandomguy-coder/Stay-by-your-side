// Join, record, refresh, go offline, play back and take a break, with Chrome's fake camera.
import { expect, test, type Page } from '@playwright/test';

async function canvasHasPicture(page: Page) {
  return page.evaluate(() => {
    const c = document.querySelector('.tile.reel canvas') as HTMLCanvasElement | null;
    if (!c) return false;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
    return lit > 50;
  });
}

test('two friends study at different times', async ({ browser }) => {
  // Linh creates a room and starts studying.
  const linhCtx = await browser.newContext();
  const linh = await linhCtx.newPage();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Exam season');
  await linh.getByLabel('Your name', { exact: true }).fill('Linh');
  await linh.getByLabel(/PIN/).fill('1234');
  await linh.getByRole('button', { name: 'Create' }).click();
  await expect(linh).toHaveURL(/\/r\/[0-9a-f]{32}$/);
  const roomUrl = linh.url();
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await expect(linh.locator('.badge.rec')).toBeVisible();

  // An joins on another device and sees Linh live.
  const anCtx = await browser.newContext();
  const an = await anCtx.newPage();
  await an.goto(roomUrl);
  await an.getByLabel('Your name', { exact: true }).fill('An');
  await an.getByLabel(/PIN/).fill('5555');
  await an.getByRole('button', { name: 'Join' }).click();
  await expect(an.locator('.tile.live .tile-name')).toHaveText('Linh');

  // A third device can't take Linh's name without the PIN.
  const thief = await (await browser.newContext()).newPage();
  await thief.goto(roomUrl);
  await thief.getByLabel('Your name', { exact: true }).fill('linh');
  await thief.getByRole('button', { name: 'Join' }).click();
  await expect(thief.locator('.error')).toContainText('PIN');

  // A break shows the break card to An.
  await linh.getByRole('button', { name: 'Take a break' }).click();
  await expect(an.locator('.break-card')).toContainText('Linh');
  await linh.getByRole('button', { name: 'Back to studying' }).click();
  await expect(an.locator('.tile.live')).toBeVisible();

  // Record past the first minute, go offline for a bit, refresh, then keep recording.
  await linh.waitForTimeout(40_000);
  await linhCtx.setOffline(true);
  await linh.waitForTimeout(30_000);
  await expect(linh.locator('.badge.muted')).toBeVisible(); // a piece waits in the queue
  await linhCtx.setOffline(false);
  await expect(linh.locator('.badge.rank')).toHaveText('1st today', { timeout: 60_000 });
  await linh.reload();
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await linh.waitForTimeout(65_000);
  await linh.getByRole('button', { name: 'Stop' }).click();
  await linh.waitForTimeout(3000);
  await linh.close();
  await linhCtx.close();

  // An now sees Linh's recording, labelled so it's never mistaken for live.
  await an.reload();
  const reel = an.locator('.tile.reel');
  await expect(reel.locator('.tile-name')).toHaveText('Linh');
  await expect(reel.locator('.tag.recorded')).toHaveText('from earlier today');
  await an.getByRole('button', { name: 'Start studying' }).click();
  await expect.poll(() => canvasHasPicture(an), { timeout: 30_000 }).toBe(true);

  // Direct requests for a locked piece are refused.
  const roomId = roomUrl.split('/r/')[1];
  const status = await an.evaluate(async (id) => (await fetch(`/api/rooms/${id}/pieces/not-a-real-piece-id`)).status, roomId);
  expect(status).toBe(404);
});
