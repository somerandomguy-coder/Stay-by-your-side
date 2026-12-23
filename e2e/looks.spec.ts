// The three layouts and the themes: switching never restarts a friend's video, and nothing important hides.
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
  // Everyone glides into place: wait until nobody is moving.
  const settled = async () => {
    await an.waitForTimeout(100);
    await an.waitForFunction(() => document.getAnimations().every((x) => !(x instanceof CSSTransition) || x.playState !== 'running'));
  };
  const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await an.mouse.move(from.x, from.y);
    await an.mouse.down();
    await an.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
    await an.mouse.up();
    await settled();
  };

  // Like Meet: the friend fills the space, you float in a corner.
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

  // Click to enlarge someone, Escape to go back.
  await look('Like Meet');
  await an.getByRole('button', { name: 'More' }).click();
  await an.getByRole('button', { name: 'Show me beside my friends' }).click();
  await settled();
  const beside = await width();
  await seat.click({ position: { x: 60, y: 70 } });
  await expect.poll(width).toBeGreaterThan(beside * 1.3);
  await an.keyboard.press('Escape');
  await expect.poll(width).toBeCloseTo(beside, 0);

  // Drag yourself onto a friend to swap places. It's remembered.
  const mySeat = an.locator('.seat-me');
  const [a, b] = [(await mySeat.boundingBox())!, (await seat.boundingBox())!];
  await drag({ x: a.x + 60, y: a.y + 80 }, b.x - a.x, b.y - a.y);
  const swapped = async () => {
    const [mine, theirs] = [(await mySeat.boundingBox())!, (await seat.boundingBox())!];
    return Math.abs(mine.x - b.x) + Math.abs(mine.y - b.y) + Math.abs(theirs.x - a.x) + Math.abs(theirs.y - a.y);
  };
  expect(await swapped()).toBeLessThan(4);
  expect(await same()).toBe(2);
  await an.getByRole('button', { name: 'More' }).click();
  await an.getByLabel('Theme').selectOption('rose-pine');
  await an.keyboard.press('Escape');
  await expect(an.locator('.menu')).toHaveCount(0);

  // Study table: you sit at the front.
  await look('Study table');
  await settled();
  expect(await same()).toBe(2);
  expect((await an.locator('.seat-me').boundingBox())!.y).toBeGreaterThan((await seat.boundingBox())!.y);
  await expect(an.locator('.stage-center .study-timer')).toBeVisible();
  const pick = (name: string) => an.getByRole('group', { name: 'Table', exact: true }).getByRole('button', { name }).click();
  await pick('Drawn');
  await expect(an.locator('.table-photo')).toHaveCount(0);
  await expect(an.locator('.t-place')).toHaveCount(2); // a place at the table for each of you
  // The 3D tables need a graphics card. Without one (as on GitHub's computers) the drawn table stays.
  const card = await an.evaluate(() => !!document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true }));
  for (const [name, id] of [['Rainy café', 'cafe'], ['Morning meeting', 'meeting'], ['Palace courtyard', 'courtyard'], ['Among the stars', 'stars']]) {
    await pick(name);
    if (!card) { await expect(an.locator('.table-scene')).toBeVisible(); continue; }
    await expect(an.locator('.table-photo')).toHaveAttribute('data-shown', id, { timeout: 60_000 });
    await expect(an.locator('.table-scene')).toHaveCount(0);
    const colours = await an.locator('.table-photo').evaluate((c: HTMLCanvasElement) => { // a real picture, not one flat colour
      const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data, seen = new Set<number>();
      for (let i = 0; i < d.length; i += 4004) seen.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
      return seen.size;
    });
    expect(colours, name).toBeGreaterThan(40);
  }
  expect(await same()).toBe(2);

  await an.reload(); // both choices are remembered
  await expect(an.locator('html')).toHaveAttribute('data-theme', 'rose-pine');
  await expect(an.locator('.look-table')).toBeVisible();
  await expect(an.getByRole('button', { name: 'Among the stars' })).toHaveAttribute('aria-pressed', 'true'); // and so is your table

  // Someone who last used a layout that's gone gets the original one.
  await expect(an.getByRole('group', { name: 'Look' }).getByRole('button')).toHaveText(['Original', 'Like Meet', 'Study table']);
  await an.evaluate(() => localStorage.setItem('sbys-look', 'quiet'));
  await an.reload();
  await expect(an.getByRole('button', { name: 'Original' })).toHaveAttribute('aria-pressed', 'true');
  await expect(an.locator('.grid')).toBeVisible();
});
