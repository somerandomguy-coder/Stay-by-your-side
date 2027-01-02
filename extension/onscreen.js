// The rules, with no browser in them so they can be tested: which tabs and apps can be looked at
// right now, and which one is in focus.
// @ts-check

/** @typedef {{ left: number, top: number, width: number, height: number }} Rect */
/** @typedef {{ id?: number, focused: boolean, state?: string, left?: number, top?: number, width?: number, height?: number }} Win */
/** @typedef {{ id?: number, windowId: number, active: boolean, url?: string, title?: string, audible?: boolean, splitViewId?: number }} Tab */
/** @typedef {{ name: string, exe: string, title?: string, focused: boolean }} AppWindow one window the helper can see; the title is only there for browsers */
/** @typedef {{ kind: 'tab' | 'app', name: string, focused: boolean, sound: boolean, here: boolean }} Thing */
/** @typedef {{ things: Thing[], hiddenSound: string[], focus: 'seen' | 'elsewhere', apps: boolean }} OnScreen */

/** A window counts when at least this much of it can be seen. */
export const ENOUGH = 0.15;

/** What's left of `a` once `b` lies on top of it: up to four pieces. @param {Rect} a @param {Rect} b @returns {Rect[]} */
function without(a, b) {
  const right = a.left + a.width, bottom = a.top + a.height;
  const l = Math.max(a.left, b.left), r = Math.min(right, b.left + b.width);
  const t = Math.max(a.top, b.top), u = Math.min(bottom, b.top + b.height);
  if (l >= r || t >= u) return [a];
  return [
    { left: a.left, top: a.top, width: a.width, height: t - a.top },
    { left: a.left, top: u, width: a.width, height: bottom - u },
    { left: a.left, top: t, width: l - a.left, height: u - t },
    { left: r, top: t, width: right - r, height: u - t },
  ].filter((p) => p.width > 0 && p.height > 0);
}

/** How much of each window can be seen, from 0 to 1. The first one is on top. @param {Rect[]} rects */
export function shownShare(rects) {
  return rects.map((rect, i) => {
    let pieces = [rect];
    for (const above of rects.slice(0, i)) pieces = pieces.flatMap((p) => without(p, above));
    const whole = rect.width * rect.height;
    return whole > 0 ? pieces.reduce((sum, p) => sum + p.width * p.height, 0) / whole : 0;
  });
}

/** A site's name, never the full address. @param {string | undefined} url */
export function siteName(url) {
  try {
    const u = new URL(url ?? '');
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.hostname.replace(/^www\./, '');
    if (u.protocol === 'file:') return 'file:';
  } catch { /* still loading */ }
  return 'browser:';
}

/** The tabs you can see in one window: the active one, and its neighbour in Split View. @param {Tab[]} tabs @param {number | undefined} windowId */
function tabsShown(tabs, windowId) {
  const mine = tabs.filter((t) => t.windowId === windowId);
  const active = mine.find((t) => t.active);
  if (!active) return [];
  const split = active.splitViewId ?? -1;
  return split === -1 ? [active] : [active, ...mine.filter((t) => t !== active && t.splitViewId === split)];
}

/**
 * Windows worth looking at when only the browser can be asked, from the top one down. At most one is in
 * focus: if the browser says so of several, believe the one used last.
 * @param {Win[]} windows @param {number[]} order most recently focused first
 */
function windowsShown(windows, order) {
  const used = (/** @type {Win} */ w) => { const i = order.indexOf(w.id ?? -1); return i < 0 ? order.length : i; };
  const front = windows.filter((w) => w.focused).sort((a, b) => used(a) - used(b))[0];
  const place = (/** @type {Win} */ w) => (w === front ? -1 : used(w));
  const open = windows.filter((w) => w.state !== 'minimized').sort((a, b) => place(a) - place(b));
  const shares = shownShare(open.map((w) => ({ left: w.left ?? 0, top: w.top ?? 0, width: w.width ?? 0, height: w.height ?? 0 })));
  return open.filter((w, i) => w === front || shares[i] >= ENOUGH).map((w) => ({ w, focused: w === front }));
}

const plain = (/** @type {string | undefined} */ s) => (s ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2060]/g, '').replace(/\s+/g, ' ').trim();

/**
 * Which of our windows each browser window from the helper is. A browser's window title starts with
 * its tab's title. Windows of another browser or profile stay unmatched and count as an app.
 * @param {AppWindow[]} apps @param {Win[]} windows @param {Tab[]} tabs
 */
function matchWindows(apps, windows, tabs) {
  /** @type {Map<AppWindow, Win>} */
  const found = new Map();
  const left = new Set(windows);
  const titleOf = (/** @type {Win} */ w) => plain(tabs.find((t) => t.windowId === w.id && t.active)?.title);
  // The focused window first: when two windows have the same title, it must get the right one.
  for (const app of [...apps].filter((a) => a.title !== undefined).sort((a, b) => Number(b.focused) - Number(a.focused))) {
    const fits = [...left].filter((w) => titleOf(w) && plain(app.title).startsWith(titleOf(w)))
      .sort((a, b) => titleOf(b).length - titleOf(a).length || Number(b.focused === app.focused) - Number(a.focused === app.focused));
    if (fits[0]) { found.set(app, fits[0]); left.delete(fits[0]); }
  }
  return found;
}

/**
 * @param {{ windows: Win[], tabs: Tab[], order: number[], apps: AppWindow[] | null, hereTabId?: number }} now
 *   `apps` is what the helper sees, or null without it.
 * @returns {OnScreen}
 */
export function onScreen({ windows, tabs, order, apps, hereTabId }) {
  /** @type {Map<string, Thing>} */
  const things = new Map();
  /** @type {Set<Tab>} */
  const seen = new Set();
  const add = (/** @type {Thing} */ t) => {
    const key = `${t.kind} ${t.here} ${t.name}`, same = things.get(key);
    things.set(key, same ? { ...same, focused: same.focused || t.focused, sound: same.sound || t.sound } : t);
  };
  const addWindow = (/** @type {Win} */ w, /** @type {boolean} */ focused) => {
    for (const tab of tabsShown(tabs, w.id)) {
      seen.add(tab);
      add({ kind: 'tab', name: siteName(tab.url), focused: focused && tab.active, sound: !!tab.audible, here: tab.id !== undefined && tab.id === hereTabId });
    }
  };

  if (apps) {
    const ours = matchWindows(apps, windows, tabs);
    for (const app of apps) {
      const w = ours.get(app);
      if (w) addWindow(w, app.focused);
      else add({ kind: 'app', name: app.name, focused: app.focused, sound: false, here: false });
    }
  } else for (const { w, focused } of windowsShown(windows, order)) addWindow(w, focused);

  const list = [...things.values()].sort((a, b) => Number(b.focused) - Number(a.focused));
  const hiddenSound = [...new Set(tabs.filter((t) => t.audible && !seen.has(t)).map((t) => siteName(t.url)))];
  return { things: list, hiddenSound, focus: list.some((t) => t.focused) ? 'seen' : 'elsewhere', apps: !!apps };
}
