// A friend leaves while you are in the room. Their recording takes their place, unless you watched them live.
import { expect, test, type Page } from '@playwright/test';

async function enter(page: Page, name: string, pin: string, button: string) {
  await page.getByLabel('Your name', { exact: true }).fill(name);
  await page.getByLabel(/PIN/).fill(pin);
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('button', { name: 'Start studying' })).toBeVisible();
}

/** Make the page believe live video works and Linh is sending hers. */
async function fakeLive(page: Page) {
  await page.route('**/api/rooms/*/live/**', (r) => r.abort());
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => {
      const msg = JSON.parse(String(m));
      if (msg.t === 'state') {
        msg.liveEnabled = true;
        for (const x of msg.members) if (x.camera) x.tracks = { video: { sessionId: 's', trackName: 't', location: 'remote' } };
      }
      ws.send(JSON.stringify(msg));
    });
  });
}

test('when a friend leaves you get their recording, or a card if you watched them live', async ({ browser }) => {
  const page = async () => (await browser.newContext()).newPage();
  const linh = await page();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Leaving');
  await enter(linh, 'Linh', '1234', 'Create');
  const bo = await page(); // sees Linh live the whole time
  await fakeLive(bo);
  await bo.goto(linh.url());
  await enter(bo, 'Bo', '2222', 'Join');
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await expect(linh.locator('.badge.rank')).toHaveText('1st today', { timeout: 90_000 });
  const an = await page(); // arrives just before Linh leaves, and live video is off
  await an.goto(linh.url());
  await enter(an, 'An', '5555', 'Join');
  await an.getByRole('button', { name: 'Start studying' }).click();
  await linh.getByRole('button', { name: 'Stop', exact: true }).click();

  await expect(an.locator('.tile.reel')).toContainText('Linh');
  await expect(an.getByText(/left after/)).toHaveCount(0);

  await expect(bo.getByText('Linh left after 1m')).toBeVisible();
  await bo.getByRole('button', { name: 'Study with their recording' }).click();
  await expect(bo.locator('.tile.reel')).toContainText('Linh');
});

test('a friend who comes back and leaves again plays on from there, not as a still picture', async ({ browser }) => {
  const page = async () => (await browser.newContext()).newPage();
  const linh = await page();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Back again');
  await enter(linh, 'Linh', '1234', 'Create');
  const an = await page();
  await an.goto(linh.url());
  await enter(an, 'An', '5555', 'Join');
  const reel = an.locator('.tile.reel');
  /** How many different pictures the tile shows in 3 seconds. */
  const pictures = () => an.evaluate(async () => {
    const small = document.createElement('canvas'); small.width = 64; small.height = 36;
    const ctx = small.getContext('2d', { willReadFrequently: true })!;
    const seen = new Set<string>();
    for (const until = performance.now() + 3000; performance.now() < until;) {
      ctx.drawImage(document.querySelector<HTMLCanvasElement>('.tile.reel canvas')!, 0, 0, 64, 36);
      seen.add(ctx.getImageData(0, 0, 64, 36).data.join());
      await new Promise(requestAnimationFrame);
    }
    return seen.size;
  });
  const studyFor = async (ms: number) => {
    await linh.getByRole('button', { name: 'Start studying' }).click();
    await expect(an.locator('.tile.live')).toBeVisible();
    await linh.waitForTimeout(ms);
    await linh.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(linh.locator('.sending')).toContainText('Everything is sent');
  };

  await studyFor(8000);
  await an.getByRole('button', { name: 'Start studying' }).click();
  await expect(reel).toContainText('everything Linh has recorded so far', { timeout: 40_000 });
  await an.screenshot({ path: 'test-results/caught-up.png' });
  await an.getByRole('button', { name: 'Take a break' }).click();
  await expect(reel).toContainText('Plays while you study');
  await an.getByRole('button', { name: 'Back to studying' }).click();
  await expect(reel).not.toContainText('Plays while you study');

  await studyFor(20_000);
  await expect.poll(pictures, { timeout: 15_000 }).toBeGreaterThan(20); // 15 a second
  await expect(reel).not.toContainText('has recorded so far');
});
