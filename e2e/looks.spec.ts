// The Look menu and themes: switching never restarts a friend's video, and nothing important hides.
import { expect, test, type Page } from '@playwright/test';

async function enter(page: Page, name: string, button: string) {
  await page.getByLabel('Your name', { exact: true }).fill(name);
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('button', { name: 'Start studying' })).toBeVisible();
}

test('looks and themes switch in place', async ({ browser }) => {
  const linh = await (await browser.newContext()).newPage();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Looks');
  await enter(linh, 'Linh', 'Create');
  await expect(linh.getByLabel('Look', { exact: true })).toHaveCount(0); // friends never see the menu
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await expect(linh.locator('.badge.rank')).toBeVisible({ timeout: 120_000 });
  await linh.getByRole('button', { name: 'Stop' }).click();
  await expect(linh.locator('.study-timer.paused')).toBeVisible();
  await linh.context().close();

  const an = await (await browser.newContext()).newPage();
  await an.goto(`${linh.url()}?looks`);
  await enter(an, 'An', 'Join');
  await an.getByRole('button', { name: 'Start studying' }).click();
  const reel = an.locator('.tile.reel');
  await expect(reel).toContainText('Linh');
  await expect(reel.locator('.tile-center')).toHaveCount(0); // it plays
  await an.evaluate(() => document.querySelectorAll('.tile video, .tile canvas').forEach((x) => { (x as HTMLElement).dataset.same = '1'; }));
  const width = async () => (await reel.boundingBox())!.width;
  const small = await width();
  const same = () => an.locator('.tile [data-same]').count();
  const look = an.getByLabel('Look', { exact: true });

  // 1. Like Meet: the friend fills the space, you float in a corner.
  await look.selectOption('meet');
  await expect.poll(width).toBeGreaterThan(small * 1.8);
  expect(await same()).toBe(2);
  await expect(an.locator('.badge.rec')).toBeVisible();
  const me = an.locator('.tile.self');
  await expect(me).toHaveClass(/float br/);
  const box = (await me.boundingBox())!;
  await an.mouse.move(box.x + 20, box.y + 20);
  await an.mouse.down();
  await an.mouse.move(40, 90, { steps: 5 });
  await an.mouse.up();
  await expect(me).toHaveClass(/float tl/);
  await me.press('ArrowRight');
  await expect(me).toHaveClass(/float tr/);
  const full = await width();
  await an.getByRole('button', { name: 'My recording' }).click();
  await expect(an.locator('.panel')).toBeVisible();
  await expect.poll(width).toBeLessThan(full); // friends make room for the panel
  await an.getByRole('button', { name: 'Close' }).click();
  await an.getByRole('button', { name: 'Take a break' }).click();
  await an.getByRole('button', { name: 'Eating' }).click();
  await expect(me).toContainText('🍜');
  await an.getByRole('button', { name: 'Back to studying' }).click();

  // 2. Quiet desk: the buttons step aside, the recording sign doesn't.
  await look.selectOption('quiet');
  expect(await same()).toBe(2);
  const bar = an.locator('.bar');
  await expect(bar).toHaveClass(/idle/);
  await expect(an.locator('.badge.rec')).toBeVisible();
  await an.mouse.move(300, 300);
  await expect(bar).not.toHaveClass(/idle/);
  await an.getByRole('button', { name: 'More' }).click();
  await an.waitForTimeout(5000);
  await expect(bar).not.toHaveClass(/idle/); // not while a menu is open
  await an.getByLabel('Theme').selectOption('rose-pine');
  await an.keyboard.press('Escape');
  await expect(an.locator('.menu')).toHaveCount(0);

  await an.reload(); // both choices are remembered
  await expect(an.locator('html')).toHaveAttribute('data-theme', 'rose-pine');
  await expect(an.locator('.look-quiet')).toBeVisible();
});
