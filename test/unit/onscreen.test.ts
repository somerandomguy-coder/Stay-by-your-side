// The extension's rules: what can be looked at, with and without the Windows helper.
import { describe, expect, it } from 'vitest';
import { onScreen, shownShare, siteName } from '../../extension/onscreen.js';

const screen = { left: 0, top: 0, width: 1000, height: 800 };
const half = (side: 0 | 1) => ({ left: side * 500, top: 0, width: 500, height: 800 });
const win = (id: number, at = screen, more = {}) => ({ id, focused: false, state: 'normal', ...at, ...more });
const tab = (id: number, windowId: number, url: string, more = {}) => ({ id, windowId, url, title: `Title ${id}`, active: true, ...more });
const names = (r: { things: { name: string }[] }) => r.things.map((t) => t.name);

describe('what covers what', () => {
  it('measures the part of each window that shows', () => {
    expect(shownShare([half(0), screen])).toEqual([1, 0.5]);
    expect(shownShare([screen, half(0), half(1)])).toEqual([1, 0, 0]);
    expect(shownShare([{ left: 250, top: 200, width: 500, height: 400 }, screen])[1]).toBeCloseTo(0.75);
    expect(shownShare([half(0), half(1), screen])[2]).toBe(0);
    // Two overlapping windows on top must not be subtracted twice.
    expect(shownShare([half(0), { ...half(0), left: 250 }, screen])[2]).toBeCloseTo(0.25);
    expect(shownShare([{ ...screen, width: 0 }])).toEqual([0]);
  });
});

describe('site names', () => {
  it('never include the address', () => {
    expect(siteName('https://www.youtube.com/watch?v=secret')).toBe('youtube.com');
    expect(siteName('https://docs.google.com/document/d/secret')).toBe('docs.google.com');
    expect(siteName('file:///C:/Users/me/secret.pdf')).toBe('file:');
    for (const u of ['chrome://newtab/', 'chrome-extension://abc/x.html', '', undefined]) expect(siteName(u)).toBe('browser:');
  });
});

describe('with the browser alone', () => {
  const base = { order: [], apps: null };

  it('sees tiled windows side by side, and which one is in focus', () => {
    const r = onScreen({ ...base, windows: [win(1, half(0)), win(2, half(1), { focused: true })], tabs: [tab(1, 1, 'https://a.com'), tab(2, 2, 'https://b.com')], hereTabId: 1 });
    expect(r.things).toEqual([
      { kind: 'tab', name: 'b.com', focused: true, sound: false, here: false },
      { kind: 'tab', name: 'a.com', focused: false, sound: false, here: true },
    ]);
    expect(r).toMatchObject({ focus: 'seen', apps: false });
  });

  it('leaves out background tabs, covered windows and minimized windows', () => {
    const r = onScreen({ ...base, order: [1, 2], windows: [win(1, screen, { focused: true }), win(2), win(3, half(0), { state: 'minimized' })],
      tabs: [tab(1, 1, 'https://a.com'), tab(2, 1, 'https://tab.com', { active: false }), tab(3, 2, 'https://covered.com'), tab(4, 3, 'https://min.com')] });
    expect(names(r)).toEqual(['a.com']);
  });

  it('uses the order windows were used in when another app is in focus', () => {
    const windows = [win(1), win(2)], tabs = [tab(1, 1, 'https://a.com'), tab(2, 2, 'https://b.com')];
    expect(onScreen({ ...base, order: [2, 1], windows, tabs })).toMatchObject({ things: [{ name: 'b.com', focused: false }], focus: 'elsewhere' });
  });

  it('has one window in focus at most, whatever the browser says', () => {
    const r = onScreen({ ...base, order: [2, 1], windows: [win(1, screen, { focused: true }), win(2, screen, { focused: true })], tabs: [tab(1, 1, 'https://a.com'), tab(2, 2, 'https://b.com')] });
    expect(r.things.map((t) => [t.name, t.focused])).toEqual([['b.com', true]]);
  });

  it('calls music in a hidden tab hidden sound, not something you look at', () => {
    const r = onScreen({ ...base, windows: [win(1, screen, { focused: true })], tabs: [tab(1, 1, 'https://a.com'), tab(2, 1, 'https://www.youtube.com/x', { active: false, audible: true })] });
    expect(names(r)).toEqual(['a.com']);
    expect(r.hiddenSound).toEqual(['youtube.com']);
  });

  it('sees both halves of a Split View', () => {
    const r = onScreen({ ...base, windows: [win(1, screen, { focused: true })], tabs: [
      tab(1, 1, 'https://a.com', { splitViewId: 7 }), tab(2, 1, 'https://b.com', { active: false, splitViewId: 7 }), tab(3, 1, 'https://c.com', { active: false, splitViewId: -1 })] });
    expect(r.things.map((t) => [t.name, t.focused])).toEqual([['a.com', true], ['b.com', false]]);
  });

  it('lists a site once, even in several windows', () => {
    const r = onScreen({ ...base, windows: [win(1, half(0)), win(2, half(1), { focused: true })], tabs: [tab(1, 1, 'https://a.com/1', { audible: true }), tab(2, 2, 'https://a.com/2')] });
    expect(r.things).toEqual([{ kind: 'tab', name: 'a.com', focused: true, sound: true, here: false }]);
  });
});

describe('with the Windows helper', () => {
  const chrome = (title: string, focused = false) => ({ name: 'Google Chrome', exe: 'chrome', title: `${title} - Google Chrome`, focused });

  it('believes the helper: a window on another workspace is gone, and apps are added', () => {
    const r = onScreen({ order: [1, 2], windows: [win(1, half(0)), win(2, half(1))], tabs: [tab(1, 1, 'https://a.com'), tab(2, 2, 'https://b.com')],
      apps: [{ name: 'Visual Studio Code', exe: 'code', focused: true }, chrome('Title 2')] });
    expect(r.things.map((t) => [t.kind, t.name, t.focused])).toEqual([['app', 'Visual Studio Code', true], ['tab', 'b.com', false]]);
    expect(r).toMatchObject({ apps: true, focus: 'seen' });
  });

  it('tells windows apart by title, and the focused one when titles are equal', () => {
    const tabs = [tab(1, 1, 'https://a.com', { title: 'New' }), tab(2, 2, 'https://b.com', { title: 'New Tab' }), tab(3, 3, 'https://c.com', { title: 'New Tab' })];
    const windows = [win(1), win(2), win(3, screen, { focused: true })];
    expect(names(onScreen({ order: [], windows, tabs, apps: [chrome('New Tab', true)] }))).toEqual(['c.com']);
    expect(names(onScreen({ order: [], windows, tabs, apps: [chrome('New')] }))).toEqual(['a.com']);
  });

  it('counts a browser window it does not know as an app, without its title', () => {
    const r = onScreen({ order: [], windows: [win(1)], tabs: [tab(1, 1, 'https://a.com')], apps: [chrome('Someone else’s secret page', true)] });
    expect(r.things).toEqual([{ kind: 'app', name: 'Google Chrome', focused: true, sound: false, here: false }]);
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});
