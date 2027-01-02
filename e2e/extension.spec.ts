// The real browser extension, loaded in Chromium: does the room learn what's on the screen?
// Chrome itself no longer loads extensions from the command line, so this uses Playwright's Chromium.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page, type Worker } from '@playwright/test';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any; // only exists inside background.evaluate

const folder = mkdtempSync(join(tmpdir(), 'sbys-extension-'));
let context: BrowserContext, background: Worker, page: Page;

test.beforeAll(async () => {
  const extension = join(folder, 'extension');
  cpSync('extension', extension, { recursive: true });
  // Nobody can click Chrome's permission question in a test, so this copy is already connected.
  const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['http://localhost/*'];
  writeFileSync(join(extension, 'manifest.json'), JSON.stringify(manifest));
  context = await chromium.launchPersistentContext(join(folder, 'profile'), {
    channel: 'chromium', baseURL: 'http://localhost:5199',
    viewport: null, // or Playwright gives every new window its own size, just after the test did
    args: ['--screen-info={1600x900}', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  background = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  // Made-up sites, answered here, so the test doesn't need the internet.
  await context.route(/^https:\/\/[^/]+\.example\//, (r) => r.fulfill({ contentType: 'text/html', body: `<title>${new URL(r.request().url()).hostname}</title>` }));
  page = await context.newPage();
});
test.afterAll(async () => { await context?.close(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); });

/** Open a window at a place on the screen, as a tiling window manager would. */
const openWindow = (url: string, left: number, top: number, width: number, height: number) =>
  background.evaluate(async ({ url, ...place }) => {
    const { id } = await chrome.windows.create({ url, focused: true });
    await chrome.windows.update(id, place); // headless Chromium ignores a size given to create
    return id as number;
  }, { url, left, top, width, height });

test('the room sees tiled windows, the one in focus, and changes as they happen', async () => {
  await page.goto('/');
  await page.getByLabel('Room name').fill('Extension');
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: 'On my screen' }).click();
  await page.getByLabel('Watch my screen while I study').check();

  const rows = page.getByRole('list', { name: 'On my screen' }).getByRole('listitem');
  await expect(rows.filter({ hasText: 'This room' })).toHaveCount(1);
  const roomWindow = await background.evaluate(async () => (await chrome.tabs.query({ url: 'http://localhost/*' }))[0].windowId as number);
  await background.evaluate((id) => chrome.windows.update(id, { state: 'normal', left: 0, top: 0, width: 600, height: 600 }), roomWindow);

  // Beside the room: both can be looked at.
  const beside = await openWindow('https://notes.example/secret-page', 600, 0, 600, 600);
  await expect(rows.filter({ hasText: 'notes.example' })).toContainText('in focus');
  await expect(rows.filter({ hasText: 'This room' })).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'On my screen' })).not.toContainText('secret');

  // Another tab in that window takes its place.
  await background.evaluate((windowId) => chrome.tabs.create({ windowId, url: 'https://video.example/' }), beside);
  await expect(rows.filter({ hasText: 'video.example' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'notes.example' })).toHaveCount(0);

  // A window on top of it covers it.
  const over = await openWindow('https://cover.example/', 590, 0, 640, 640);
  await expect(rows.filter({ hasText: 'cover.example' })).toContainText('in focus');
  await expect(rows.filter({ hasText: 'video.example' })).toHaveCount(0);
  await background.evaluate((id) => chrome.windows.remove(id), over);
  await expect(rows.filter({ hasText: 'video.example' })).toHaveCount(1);

  // Updated while the room is open: the room carries on without a refresh. (Chromium switches unpacked
  // extensions off on reload unless Developer mode is on, as it is for anyone who installed one.)
  const settings = await context.newPage();
  await settings.goto('chrome://extensions');
  await settings.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await settings.close();
  const restarted = context.waitForEvent('serviceworker');
  await background.evaluate(() => chrome.runtime.reload()).catch(() => { /* it goes away while answering */ });
  background = await restarted;
  await background.evaluate((windowId) => chrome.tabs.create({ windowId, url: 'https://after.example/' }), beside);
  await expect(rows.filter({ hasText: 'after.example' })).toHaveCount(1);

  // Closed windows disappear from the list.
  await background.evaluate((windowId) => chrome.windows.remove(windowId), beside);
  await expect(rows.filter({ hasText: 'after.example' })).toHaveCount(0);
});
