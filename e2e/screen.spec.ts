// "On my screen", with a stand-in for the browser extension. The real one is in extension.spec.ts.
import { expect, test, type Page } from '@playwright/test';

const thing = (name: string, more = {}) => ({ kind: 'tab', name, focused: false, sound: false, here: false, ...more });
const room = thing('localhost', { here: true });

/** Answers the page the way extension/bridge.js does. */
async function standIn(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { asked: string[]; show: (screen: unknown) => void };
    w.asked = [];
    const say = (m: object) => window.postMessage({ from: 'sbys-extension', ...m }, location.origin);
    window.addEventListener('message', (e) => {
      if (e.data?.from !== 'sbys-page') return;
      w.asked.push(e.data.t);
      if (e.data.t === 'hello') say({ t: 'ready' });
    });
    w.show = (screen) => say({ t: 'screen', screen });
  });
}
const show = (page: Page, things: object[], more = {}) =>
  page.evaluate((s) => (window as unknown as { show: (s: unknown) => void }).show(s), { things, hiddenSound: [], focus: 'seen', apps: false, ...more });
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: string[] }).asked.filter((x) => x !== 'hello').at(-1));

async function makeRoom(page: Page) {
  await page.goto('/');
  await page.getByLabel('Room name').fill('Screen');
  await page.getByLabel('Your name', { exact: true }).fill('Linh');
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('button', { name: 'Start studying' })).toBeVisible();
}
const openPanel = (page: Page) => page.getByRole('button', { name: 'On my screen' }).click();

test('explains how to install the extension, and offers both downloads', async ({ page }) => {
  await makeRoom(page);
  await openPanel(page);
  await expect(page.getByText('One step first')).toBeHidden(); // not before you ask for it
  await page.getByLabel('Watch my screen while I study').check();
  await expect(page.getByText('One step first')).toBeVisible();
  for (const file of ['/stay-extension.zip', '/stay-helper-windows.zip']) {
    const r = await page.request.get(file);
    expect(r.ok()).toBe(true);
    expect((await r.body()).subarray(0, 2).toString()).toBe('PK');
  }
});

test('shows what is on screen, reminds you once you drift, and sends no names when friends may not see', async ({ page, context }) => {
  await context.grantPermissions(['camera', 'microphone', 'notifications']);
  await standIn(page);
  await page.addInitScript(() => {
    const w = window as unknown as { notes: string[] };
    w.notes = [];
    class Note { static permission = 'granted'; static requestPermission = async () => 'granted'; close() {} constructor(_: string, o: { body: string }) { w.notes.push(o.body); } }
    Object.assign(window, { Notification: Note });
  });
  const sent: string[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
  page.on('request', (r) => sent.push(r.url() + (r.postData() ?? '')));

  await makeRoom(page);
  await openPanel(page);
  await page.getByLabel('Watch my screen while I study').check();
  await page.getByLabel('Let friends see when I drift').uncheck();
  await expect.poll(() => asked(page)).toBe('watch'); // the panel is open
  const list = page.getByRole('list', { name: 'On my screen' });
  await show(page, [thing('notes.example', { focused: true }), room], { hiddenSound: ['youtube.com'] });
  await expect(list.getByRole('listitem')).toHaveText([/notes\.example.*in focus/, /This room/]);
  await expect(page.getByText('Playing out of sight: youtube.com')).toBeVisible();

  // Closed, and not studying: it stops looking.
  await openPanel(page);
  await expect.poll(() => asked(page)).toBe('rest');

  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect.poll(() => asked(page)).toBe('watch');
  const badge = page.locator('.screen-badge');
  await show(page, [thing('notes.example', { focused: true })], { hiddenSound: ['youtube.com'] });
  await expect(badge).toHaveText('👀 On track'); // music out of sight is fine
  // Visible is enough, even when something else is in focus.
  await show(page, [thing('notes.example', { focused: true }), thing('youtube.com', { sound: true })]);
  await expect(badge).toHaveText('👀 youtube.com in view');
  const reminder = page.getByRole('alert');
  await expect(reminder).toBeHidden();
  await expect(reminder).toContainText('youtube.com has been on your screen for a while', { timeout: 45_000 });
  expect(await page.evaluate(() => (window as unknown as { notes: string[] }).notes)).toEqual(['youtube.com has been on your screen for a while. Back to studying?']);

  // "It's for studying" is remembered, also after a refresh.
  await reminder.getByRole('button', { name: "It's for studying" }).click();
  await expect(reminder).toBeHidden();
  await expect(badge).toHaveText('👀 On track');
  await openPanel(page);
  const button = list.getByRole('button', { name: 'Distracts me: youtube.com' });
  await expect(button).toHaveAttribute('aria-pressed', 'false');

  // A break is yours: nobody looks.
  await openPanel(page);
  await page.getByRole('button', { name: 'Take a break' }).click();
  await expect(badge).toBeHidden();
  await expect.poll(() => asked(page)).toBe('rest');

  await page.reload();
  await openPanel(page);
  await expect.poll(() => asked(page)).toBe('watch');
  await show(page, [thing('youtube.com', { focused: true })]);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');

  expect(sent.filter((x) => /youtube|notes\.example/.test(x))).toEqual([]);
});

test('friends see that you drifted and to what, and you can switch that off', async ({ page, browser }) => {
  await standIn(page);
  await makeRoom(page);
  const anContext = await browser.newContext();
  const an = await anContext.newPage();
  const heard: string[] = [];
  an.on('websocket', (ws) => ws.on('framereceived', (f) => heard.push(String(f.payload))));
  await an.goto(page.url());
  await an.getByLabel('Your name', { exact: true }).fill('An');
  await an.getByLabel(/PIN/).fill('5555');
  await an.getByRole('button', { name: 'Join' }).click();

  await openPanel(page);
  await page.getByLabel('Watch my screen while I study').check();
  const friendsSee = page.getByLabel('Let friends see when I drift');
  await expect(friendsSee).toBeChecked();
  await page.getByRole('button', { name: 'Start studying' }).click();
  const linhsTile = an.locator('.tile.live', { hasText: 'Linh' });
  await expect(linhsTile).toBeVisible();

  await show(page, [thing('youtube.com', { focused: true })]);
  await expect(page.locator('.screen-badge')).toHaveText('👀 youtube.com in view');
  await expect(linhsTile).not.toContainText('👀'); // not for a quick look
  await expect(linhsTile).toContainText('👀 youtube.com', { timeout: 45_000 });
  await expect(page.getByRole('alert')).toContainText('Friends can see this too.');
  await expect(page.locator('.tile.self')).toContainText('👀 youtube.com'); // you see what they see
  // It follows what's there now, and never says what isn't a distraction.
  await show(page, [thing('instagram.com', { focused: true }), thing('youtube.com'), thing('notes.example')]);
  await expect(linhsTile).toContainText('👀 instagram.com, youtube.com');

  // Switched off: still reminded, but it's yours alone.
  await friendsSee.uncheck();
  await expect(linhsTile).not.toContainText('👀');
  await expect(page.locator('.tile.self')).not.toContainText('👀');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).not.toContainText('Friends can see');
  await friendsSee.check();
  await expect(linhsTile).toContainText('👀 instagram.com');

  // Back to the notes: it goes away at once.
  await show(page, [thing('notes.example', { focused: true })]);
  await expect(linhsTile).not.toContainText('👀');
  await expect(linhsTile).toBeVisible();

  expect(heard.some((x) => x.includes('"drifted":true'))).toBe(true);
  expect(heard.filter((x) => x.includes('notes.example'))).toEqual([]);

  await friendsSee.uncheck();
  page.on('dialog', (d) => void d.accept()); // still recording, so the page asks before closing
  await page.reload();
  await openPanel(page);
  await expect(friendsSee).not.toBeChecked();
  await anContext.close();
});

test('whoever turned it on when friends saw no names is asked first', async ({ page }) => {
  await standIn(page);
  await page.addInitScript(() => { if (!localStorage.getItem('sbys-screen')) localStorage.setItem('sbys-screen', '1'); });
  const sent: string[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => sent.push(String(f.payload))));
  await makeRoom(page);
  const question = page.getByRole('status').filter({ hasText: 'friends can also see what to' });
  await expect(question).toBeVisible();
  await page.getByRole('button', { name: 'Start studying' }).click();
  await show(page, [thing('youtube.com', { focused: true })]);
  const mine = page.locator('.tile.self');
  await expect(mine).toContainText('👀 drifted off', { timeout: 45_000 });
  await expect(page.getByRole('alert')).toContainText('Friends can see that you drifted, but not to what.');
  expect(sent.filter((x) => x.includes('youtube'))).toEqual([]);
  await question.getByRole('button', { name: 'Yes, show them' }).click();
  await expect(question).toBeHidden();
  await expect(mine).toContainText('👀 youtube.com');
  page.on('dialog', (d) => void d.accept());
  await page.reload();
  await expect(page.getByRole('button', { name: 'On my screen' })).toBeVisible();
  await expect(question).toBeHidden(); // asked once
});

test('your own list, and every layout has the button', async ({ page }) => {
  await standIn(page);
  await makeRoom(page);
  await openPanel(page);
  await page.getByText(/^What distracts me/).click();
  await page.getByLabel('Site or app, like example.com').fill('https://www.news.example/today');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const chip = page.locator('.chip', { hasText: 'news.example' });
  await expect(chip).toBeVisible();
  await chip.getByRole('button').click();
  await expect(chip).toHaveCount(0);
  for (const look of ['Like Meet', 'Study table']) {
    await page.getByRole('group', { name: 'Look' }).getByRole('button', { name: look }).click();
    await expect(page.getByLabel('Watch my screen while I study')).toBeVisible();
    await openPanel(page);
    await expect(page.getByLabel('Watch my screen while I study')).toBeHidden();
    await openPanel(page);
  }
});
