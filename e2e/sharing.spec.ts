// Study in one room, and a friend in another room studies with that recording.
import { expect, test, type Page } from '@playwright/test';

async function room(page: Page, name: string) {
  await page.goto('/');
  await page.getByLabel('Room name').fill(name);
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL(/\/r\//);
  await expect(page.getByRole('button', { name: 'Start studying' })).toBeVisible();
  return page.url();
}

test('study once and appear in another room, until you take it back', async ({ browser }) => {
  const linh = await (await browser.newContext()).newPage();
  const other = await room(linh, 'Math club');
  await room(linh, 'Exam season');
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await linh.getByRole('button', { name: 'My recording' }).click();
  const row = linh.locator('.share-rooms > .row', { hasText: 'Math club' });
  await expect(row.getByRole('switch')).not.toBeChecked(); // off until you choose it
  await expect(linh.locator('.badge.rank')).toBeVisible({ timeout: 90_000 });
  await row.getByRole('switch').click();
  await expect(row.getByRole('switch')).toBeChecked();
  await row.getByRole('button', { name: 'Send earlier part (1m)' }).click();
  await expect(row).toContainText('1m shared today');
  if (process.env.SHOT) await linh.screenshot({ path: process.env.SHOT, fullPage: true });

  // Bo is only in the other room.
  const bo = await (await browser.newContext()).newPage();
  await bo.goto(other);
  await bo.getByLabel('Your name', { exact: true }).fill('Bo');
  await bo.getByLabel(/PIN/).fill('5555');
  await bo.getByRole('button', { name: 'Join' }).click();
  await expect(bo.locator('.tile.reel .tile-name')).toHaveText('Linh');
  await bo.getByRole('button', { name: 'Start studying' }).click();
  await expect.poll(() => bo.evaluate(() => {
    const c = document.querySelector('.tile.reel canvas') as HTMLCanvasElement;
    return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v > 40);
  }), { timeout: 30_000 }).toBe(true);
  await expect(bo.locator('body')).not.toContainText('Exam season');

  linh.on('dialog', (d) => void d.accept());
  await row.getByRole('button', { name: 'Take back' }).click();
  await expect(row.getByRole('switch')).not.toBeChecked();
  await expect(bo.locator('.tile.reel')).toHaveCount(0);
});
