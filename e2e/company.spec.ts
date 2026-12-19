// Blur, live video only when someone is there, the ending, and "who stayed with you".
import { expect, test, type Page } from '@playwright/test';

/** The sharpest edge in a picture: the biggest difference between neighbouring pixels. -1 if there is no picture yet. */
function detail(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLVideoElement | HTMLCanvasElement | null;
    if (!el || (el instanceof HTMLVideoElement && el.readyState < 2)) return -1;
    const c = document.createElement('canvas');
    c.width = 640; c.height = 360;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(el, 0, 0, 640, 360);
    const d = ctx.getImageData(0, 0, 640, 360).data;
    let sharpest = 0, light = 0;
    for (let i = 0; i < d.length - 4; i += 4) { if (i % 2560 < 2556) sharpest = Math.max(sharpest, Math.abs(d[i] - d[i + 4]), Math.abs(d[i + 1] - d[i + 5])); light += d[i + 1]; }
    return light === 0 ? -1 : sharpest;
  }, selector);
}

/** Keep track of every camera and mic track the page opens or copies. */
async function watchTracks(page: Page) {
  await page.addInitScript(() => {
    const all: MediaStreamTrack[] = [];
    (window as unknown as { allTracks: MediaStreamTrack[] }).allTracks = all;
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await open(c); all.push(...s.getTracks()); return s; };
    const clone = MediaStreamTrack.prototype.clone;
    MediaStreamTrack.prototype.clone = function () { const t = clone.call(this); all.push(t); return t; };
  });
  return () => page.evaluate(() => (window as unknown as { allTracks: MediaStreamTrack[] }).allTracks.map((t) => t.readyState));
}

/** Pretend live video is set up, and count the requests it makes. */
async function watchLive(page: Page) {
  const calls: string[] = [];
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => {
      const msg = JSON.parse(String(m));
      if (msg.t === 'state') msg.liveEnabled = true;
      ws.send(JSON.stringify(msg));
    });
  });
  await page.route('**/api/rooms/*/live/**', (r) => { calls.push(r.request().url()); return r.abort(); });
  return calls;
}

test('a blurred recording keeps a friend company to the end, and its owner hears about it', async ({ browser }) => {
  const linhCtx = await browser.newContext();
  const linh = await linhCtx.newPage();
  const errors: string[] = [];
  linh.on('pageerror', (e) => errors.push(e.message));
  const live = await watchLive(linh);
  const linhTracks = await watchTracks(linh);
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Night owls');
  await linh.getByLabel('Your name', { exact: true }).fill('Linh');
  await linh.getByLabel(/PIN/).fill('1234');
  await linh.getByRole('button', { name: 'Create' }).click();
  await linh.waitForURL(/\/r\//);

  await linh.getByRole('button', { name: 'Blur camera' }).click();
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await expect(linh.locator('.badge.rec')).toBeVisible();
  await expect.poll(() => detail(linh, '.tile.self video')).toBeGreaterThan(0);
  const blurredSelf = await detail(linh, '.tile.self video');
  await expect(linh.locator('.badge.rank')).toHaveText('1st today', { timeout: 90_000 });
  expect(live).toEqual([]); // alone: nothing is sent

  // An arrives, so live video starts.
  const anCtx = await browser.newContext();
  const an = await anCtx.newPage();
  an.on('pageerror', (e) => errors.push(e.message));
  await an.goto(linh.url());
  await an.getByLabel('Your name', { exact: true }).fill('An');
  await an.getByLabel(/PIN/).fill('5555');
  await an.getByRole('button', { name: 'Join' }).click();
  await expect.poll(() => live.length).toBeGreaterThan(0);

  await linh.getByRole('button', { name: 'Stop', exact: true }).click();
  // The camera is really off: no forgotten copy keeps its light on.
  await expect.poll(async () => (await linhTracks()).every((s) => s === 'ended')).toBe(true);
  expect((await linhTracks()).length).toBeGreaterThan(1);
  await an.reload();
  await an.getByRole('button', { name: 'Start studying' }).click();

  // What was recorded is blurred too, not just what Linh saw.
  await expect.poll(() => detail(an, '.tile.reel canvas'), { timeout: 30_000 }).toBeGreaterThan(0);
  await an.waitForTimeout(3000);
  const blurredReel = await detail(an, '.tile.reel canvas');
  await expect.poll(() => detail(an, '.tile.self video')).toBeGreaterThan(0);
  const clear = await detail(an, '.tile.self video');
  expect(blurredSelf).toBeLessThan(clear / 3);
  expect(blurredReel).toBeLessThan(clear / 3);

  await expect(an.locator('.ending')).toContainText('Linh finished after 1m', { timeout: 180_000 });
  await expect(an.locator('.ending')).toContainText('Linh will know you stayed.');

  // Linh comes back and is told once; the list under "My recording" keeps it.
  await linh.reload();
  const note = linh.locator('.company');
  await expect(note).toContainText('An studied with your recording from earlier today for 1m, and stayed to the end.');
  await note.getByRole('button').click();
  await expect(note).toBeHidden();
  await linh.reload();
  await linh.getByRole('button', { name: 'My recording' }).click();
  await expect(linh.locator('.panel')).toContainText('stayed to the end');
  await expect(note).toBeHidden();
  expect(errors).toEqual([]);
});

test('being removed from the room turns the camera and mic off', async ({ browser }) => {
  const linh = await (await browser.newContext()).newPage();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Small room');
  await linh.getByLabel('Your name', { exact: true }).fill('Linh');
  await linh.getByLabel(/PIN/).fill('1234');
  await linh.getByRole('button', { name: 'Create' }).click();
  await linh.waitForURL(/\/r\//);
  const an = await (await browser.newContext()).newPage();
  const tracks = await watchTracks(an);
  await an.goto(linh.url());
  await an.getByLabel('Your name', { exact: true }).fill('An');
  await an.getByLabel(/PIN/).fill('5555');
  await an.getByRole('button', { name: 'Join' }).click();
  await an.getByRole('button', { name: 'Start studying' }).click();
  await an.getByRole('button', { name: 'Mic on' }).click();
  await expect.poll(async () => (await tracks()).filter((s) => s === 'live').length).toBeGreaterThan(2);

  await linh.getByRole('button', { name: 'Room settings' }).click();
  await linh.locator('.panel .row', { hasText: 'An' }).getByRole('button', { name: 'Remove' }).click();
  await expect(an.getByText('You were signed out of this room.')).toBeVisible();
  await expect.poll(async () => (await tracks()).every((s) => s === 'ended')).toBe(true);
});
