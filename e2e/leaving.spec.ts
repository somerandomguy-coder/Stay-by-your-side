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
