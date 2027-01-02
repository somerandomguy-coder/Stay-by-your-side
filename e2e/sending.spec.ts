// After Stop: what is still being sent, the warning before closing too early, and correcting subtitles.
import { expect, test, type Page } from '@playwright/test';

/** Try to close the tab, and say whether the browser asked "Leave site?". We answer "stay". */
async function closingAsks(page: Page) {
  const asked = page.waitForEvent('dialog', { timeout: 10_000 }).then(async (d) => { await d.dismiss(); return d.type() === 'beforeunload'; }, () => false);
  const closed = page.waitForEvent('close', { timeout: 10_000 }).then(() => false, () => true);
  await page.close({ runBeforeUnload: true });
  return Promise.race([asked, closed]);
}

test('says what is still being sent, and warns before closing too early', async ({ context }) => {
  test.setTimeout(120_000);
  let page = await context.newPage();
  page.setDefaultTimeout(15_000);
  let mode: 'hold' | 'pass' | 'offline' = 'hold';
  const held: (() => void)[] = [];
  await context.route('**/pieces/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    if (mode === 'offline') return route.abort();
    if (mode === 'hold') await new Promise<void>((r) => held.push(r));
    await route.continue().catch(() => {});
  });
  await page.goto('/');
  await page.getByLabel('Room name').fill('Sending');
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForURL(/\/r\//);
  const url = page.url();
  const note = page.locator('.sending');

  await page.getByRole('button', { name: 'Start studying' }).click();
  await page.getByRole('button', { name: 'My recording' }).click();
  await page.getByText('Words it should know').click();
  await page.locator('.words textarea').fill('speech = Tailscale');
  // While you study, the top of the page stays as it is: no notes that come and go with every minute or sentence.
  await page.evaluate(() => {
    const w = window as unknown as { badges: string[] }, top = document.querySelector('.badges')!;
    w.badges = [];
    new MutationObserver(() => w.badges.push(top.textContent!)).observe(top, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole('button', { name: 'mic on' }).click();
  await page.waitForTimeout(6000);
  await page.getByRole('button', { name: 'mic off' }).click();
  await expect(page.locator('.line .grow').first()).toContainText('of Tailscale'); // appears while the panel is open
  await page.getByRole('button', { name: 'Take a break' }).click(); // sends what was recorded so far, and it's held back
  await expect.poll(() => held.length).toBe(1);
  const badges = await page.evaluate(() => (window as unknown as { badges: string[] }).badges);
  expect(badges.join()).toContain('Subtitles are being saved');
  expect(badges.filter((x) => /Writing|Sending|Saving the last/.test(x))).toEqual([]);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();

  // The last part is held back on its way out.
  await expect(note).toContainText('Sending your video (1 to go). Keep this tab open.');
  await page.screenshot({ path: 'test-results/sending.png' });
  expect(await closingAsks(page)).toBe(true);
  expect(page.url()).toBe(url);

  mode = 'pass';
  held.forEach((r) => r());
  await expect(note).toContainText('Everything is sent. You can close this tab.');

  // Correct a line, and it stays corrected.
  const line = page.locator('.line').first();
  await line.getByRole('button', { name: 'Edit' }).click();
  await line.getByRole('textbox').fill('Learning about eigenvalues');
  await page.screenshot({ path: 'test-results/editing.png', fullPage: true });
  await line.getByRole('textbox').press('Enter');
  await expect(line.locator('span.grow')).toHaveText('Learning about eigenvalues');

  // Offline: the parts are safe in this browser, so there is nothing to wait for and no warning.
  mode = 'offline';
  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect(note).toBeHidden();
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(note).toContainText('Offline: recording is saved here');
  expect(await closingAsks(page)).toBe(false);

  mode = 'pass';
  page = await context.newPage();
  const sent = page.waitForResponse((r) => r.request().method() === 'PUT' && /\/pieces\//.test(r.url()));
  await page.goto(url);
  expect((await sent).status()).toBe(200);
  await page.getByRole('button', { name: 'My recording' }).click();
  await expect(page.locator('.line span.grow').first()).toHaveText('Learning about eigenvalues');
  expect(await closingAsks(page)).toBe(false);
});
