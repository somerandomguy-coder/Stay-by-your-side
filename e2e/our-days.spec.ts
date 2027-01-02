// Our days: a real recording from the fake camera, shown as part of a day that is over. Only the server's
// answers about earlier days are stand-ins, because a day can't be over within a test.
import { expect, test, type Page } from '@playwright/test';
import { packStills, stillBytes } from '../worker/stills';

const MIN = 60_000, HOUR = 60 * MIN;
const daysAgo = (today: string, n: number) => new Date(Date.parse(today + 'T00:00:00Z') - n * 24 * HOUR).toISOString().slice(0, 10);

/** How much of a friend's window is lit: bright pixels in the picture, 0 when it's dark. */
const lit = (page: Page, name: string) => page.evaluate((name) => {
  const w = [...document.querySelectorAll('.window')].find((x) => x.textContent === name) as HTMLElement;
  if (w.dataset.lit !== 'true') return 0;
  const c = w.querySelector('canvas')!, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
  return n;
}, name);

test('a day that is over plays back with everyone who was there', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let piece: Buffer | null = null, age = 0;
  page.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/pieces/') && !piece) { piece = r.postDataBuffer(); age = Number(r.headers()['x-age-ms']); }
  });
  await page.goto('/');
  await page.getByLabel('Room name').fill('Exam season');
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect(page.locator('.badge.rec')).toBeVisible();

  // Today isn't over, so there is nothing to see yet, straight from the real server.
  await page.getByRole('button', { name: 'Our days' }).click();
  await expect(page.getByRole('dialog')).toContainText('A day shows up here once it is over');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await expect.poll(() => !!piece, { timeout: 90_000 }).toBe(true);
  expect(age).toBeGreaterThan(59_000); // it says how long ago the minute began
  expect(age).toBeLessThan(75_000);
  const need = stillBytes(new Uint8Array(piece!))!;
  expect(need).toBeLessThan(piece!.length / 2);
  const still = new Uint8Array(piece!).subarray(0, need);

  // Linh from 8:00 to 8:10 and An from 8:05 to 8:15, yesterday and the day before.
  const today = await page.evaluate(async () => (await import('/shared/day.ts' as string)).dayKey(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone));
  const me = (await (await page.request.get(`/api${new URL(page.url()).pathname.replace('/r/', '/rooms/')}/me`)).json()).me.id as string;
  const days = [1, 2].map((n) => daysAgo(today, n));
  let gone = false;
  const offset = await page.evaluate(() => new Date().getTimezoneOffset() * 60_000);
  const minutes = (who: string, day: string, from: number) => Array.from({ length: 10 }, (_, i) => [`${who}-${day}-${i}`, Date.parse(day + 'T08:00:00Z') + offset + (from + i) * MIN, MIN]);
  const people = (day: string) => [...(gone && day === days[0] ? [] : [{ id: me, name: 'Linh', minutes: minutes('linh', day, 0) }]), { id: 'an', name: 'An', minutes: minutes('an', day, 5) }];
  await page.route(/\/api\/rooms\/[^/]+\/days/, async (r) => {
    const url = new URL(r.request().url()), [, day, stills] = url.pathname.match(/\/days(?:\/([\d-]+)(\/stills)?)?$/)!;
    if (stills) return r.fulfill({ body: Buffer.from(packStills(url.searchParams.get('ids')!.split(',').map(() => still))), contentType: 'application/octet-stream' });
    if (day) return r.fulfill({ json: { day: { dayKey: day, people: people(day) } } });
    return r.fulfill({ json: { days: days.map((d) => ({ dayKey: d, people: people(d).map((p) => ({ id: p.id, name: p.name, recordedMs: 10 * MIN })) })) } });
  });
  await page.getByRole('button', { name: 'Our days' }).click();
  const clock = page.locator('.days-clock'), scrub = page.getByRole('slider', { name: 'Time of day' });
  await expect(page.getByRole('dialog')).toContainText('2 people, 20m together');

  // It plays by itself: Linh alone, then both, then An alone, and it ends.
  await expect.poll(() => lit(page, 'Linh')).toBeGreaterThan(50);
  expect(await lit(page, 'An')).toBe(0);
  await expect.poll(() => lit(page, 'An')).toBeGreaterThan(50);
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible({ timeout: 20_000 });
  await expect(clock).toHaveText('08:14');
  expect(await lit(page, 'Linh')).toBe(0);

  // Any moment is one drag, or a few keys, away.
  await scrub.focus();
  await page.keyboard.press('Home');
  await expect(clock).toHaveText('08:00');
  await page.keyboard.press('ArrowRight');
  await expect(clock).toHaveText('08:01');
  const box = (await scrub.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(clock).toHaveText('08:07');
  expect(await lit(page, 'Linh')).toBeGreaterThan(50);

  await page.getByRole('button', { name: 'Last week' }).click();
  await expect(scrub).toHaveAttribute('max', '29');

  // Deleting your recording takes you out of that day.
  await page.getByRole('button', { name: 'Yesterday' }).click();
  await page.route('**/reels/**', (r) => { gone = r.request().method() === 'DELETE'; return r.fulfill({ json: {} }); });
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete my recording of this day' }).click();
  await expect(page.getByRole('dialog')).toContainText('1 person');
  await expect(page.locator('.window')).toHaveText(['An']);
  expect(errors).toEqual([]);
});
