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
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await expect(linh.locator('.badge.rank')).toBeVisible({ timeout: 120_000 });
  await linh.getByRole('button', { name: 'Stop' }).click();
  await expect(linh.locator('.study-timer.paused')).toBeVisible();
  await linh.context().close();

  const an = await (await browser.newContext()).newPage();
  await an.goto(linh.url());
  await enter(an, 'An', 'Join');
  await an.getByRole('button', { name: 'Start studying' }).click();
  const reel = an.locator('.tile.reel');
  await expect(reel).toContainText('Linh');
  await expect(reel.locator('.tile-center')).toHaveCount(0); // it plays
  await an.evaluate(() => document.querySelectorAll('.tile video, .tile canvas').forEach((x) => { (x as HTMLElement).dataset.same = '1'; }));
  const width = async () => (await reel.boundingBox())!.width;
  const small = await width();
  const same = () => an.locator('.tile [data-same]').count();
  const look = (name: string) => an.getByRole('group', { name: 'Look' }).getByRole('button', { name }).click();
  const seat = an.locator('.seat', { has: reel });
  const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await an.mouse.move(from.x, from.y);
    await an.mouse.down();
    await an.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
    await an.mouse.up();
    await an.waitForTimeout(400); // it glides into place
  };

  // 1. Like Meet: the friend fills the space, you float in a corner.
  await look('Like Meet');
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
  await look('Quiet desk');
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

  // 3. Move freely: drag anywhere, resize, enlarge, and it's all remembered.
  await look('Move freely');
  expect(await same()).toBe(2);
  await an.waitForTimeout(400);
  const a = (await seat.boundingBox())!;
  await drag({ x: a.x + 60, y: a.y + 80 }, 90, 120);
  const b = (await seat.boundingBox())!;
  expect(Math.abs(b.x - a.x - 90)).toBeLessThan(3);
  expect(Math.abs(b.y - a.y - 120)).toBeLessThan(3);
  await drag({ x: b.x + b.width - 8, y: b.y + b.height - 8 }, -100, -56);
  const c = (await seat.boundingBox())!;
  expect(Math.abs(b.width - c.width - 100)).toBeLessThan(4);
  await seat.click({ position: { x: 60, y: 70 } });
  await expect.poll(width).toBeGreaterThan(c.width * 1.8);
  await an.keyboard.press('Escape');
  await expect.poll(width).toBeCloseTo(c.width, 0);

  // 4. Study table: you sit at the front.
  await look('Study table');
  await an.waitForTimeout(400);
  expect(await same()).toBe(2);
  expect((await an.locator('.seat-me').boundingBox())!.y).toBeGreaterThan((await seat.boundingBox())!.y);
  await expect(an.locator('.stage-center .study-timer')).toBeVisible();

  // 5. Side window: everyone moves out, keeps playing, and comes back.
  await look('Side window');
  await expect(an.locator('.away')).toBeVisible();
  const small5 = (f: string) => an.evaluate((code) => {
    const w = (window as unknown as { documentPictureInPicture: { window: Window | null } }).documentPictureInPicture.window;
    return new Function('d', `return ${code}`)(w!.document);
  }, f);
  expect(await small5(`d.querySelectorAll('.tile [data-same]').length`)).toBe(2);
  expect(await small5(`d.querySelector('.badge.rec') !== null`)).toBe(true);
  const clock = () => small5(`d.querySelector('.study-timer strong').textContent`);
  const then = await clock();
  await expect.poll(clock).not.toBe(then);
  const pixels = () => small5(`(() => { const x = d.querySelector('.tile.reel canvas'); return x.getContext('2d').getImageData(0, 0, x.width, x.height).data.reduce((n, v, i) => (n * 31 + v * (i % 97)) % 1e9, 0); })()`);
  const picture = await pixels();
  await expect.poll(pixels).not.toBe(picture);
  await an.getByRole('button', { name: 'Bring them back here' }).click();
  await expect(an.locator('.look-table')).toBeVisible();
  expect(await same()).toBe(2);

  await look('Move freely');
  await an.reload(); // both choices are remembered
  await expect(an.locator('html')).toHaveAttribute('data-theme', 'rose-pine');
  await expect(an.locator('.look-move')).toBeVisible();
  await an.getByRole('button', { name: 'Start studying' }).click();
  await an.waitForTimeout(500);
  expect(Math.abs((await seat.boundingBox())!.width - c.width)).toBeLessThan(4); // so is your arrangement
});
