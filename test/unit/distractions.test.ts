// What counts as a distraction, and when you're reminded.
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { choose, distracting, distracts, drift, ON_TRACK, pullingAway, REMIND_AFTER_MS, REMIND_AGAIN_MS, typedName, type OnScreen } from '../../src/screen/rules';
import { pack } from '../../tools/zip-plugin';

const tab = (name: string) => ({ name, kind: 'tab' as const });
const app = (name: string) => ({ name, kind: 'app' as const });

describe('distractions', () => {
  it('starts with a list that covers subdomains, but not lookalikes or music', () => {
    expect(distracts(tab('youtube.com'), {})).toBe(true);
    expect(distracts(tab('m.youtube.com'), {})).toBe(true);
    expect(distracts(tab('music.youtube.com'), {})).toBe(false);
    expect(distracts(tab('notyoutube.com'), {})).toBe(false);
    expect(distracts(tab('docs.google.com'), {})).toBe(false);
    expect(distracts(app('Discord'), {})).toBe(true);
    expect(distracts(app('Visual Studio Code'), {})).toBe(false);
    expect(distracts(app('constructor'), {})).toBe(false);
  });

  it('follows your own choices first', () => {
    const mine = choose(choose({}, 'youtube.com', false), 'News.example', true);
    expect(mine).toEqual({ 'youtube.com': false, 'news.example': true });
    expect(distracts(tab('youtube.com'), mine)).toBe(false);
    expect(distracts(tab('live.news.example'), mine)).toBe(true);
    expect(distracting(mine)).toContain('news.example');
    expect(distracting(mine)).not.toContain('youtube.com');
  });

  it('forgets a choice that only repeats the list', () => {
    expect(choose({ 'youtube.com': false }, 'youtube.com', true)).toEqual({});
    expect(choose({}, 'Discord', true)).toEqual({});
  });

  it('can allow one part of a site', () => {
    const mine = choose({}, 'studio.youtube.com', false);
    expect(distracts(tab('studio.youtube.com'), mine)).toBe(false);
    expect(distracts(tab('youtube.com'), mine)).toBe(true);
  });

  it('turns a pasted address into a name', () => {
    expect(typedName(' https://www.Example.com/some/page?q=1 ')).toBe('example.com');
    expect(typedName('example.com/x')).toBe('example.com');
    expect(typedName('League of Legends')).toBe('league of legends');
    expect(typedName('  ')).toBe('');
  });

  it('only counts what can be looked at, never this room or hidden sound', () => {
    const thing = (name: string, here = false) => ({ ...tab(name), focused: false, sound: true, here });
    const screen: OnScreen = { things: [thing('docs.google.com'), thing('reddit.com'), thing('youtube.com', true)], hiddenSound: ['youtube.com'], focus: 'seen', apps: false };
    expect(pullingAway(screen, {})).toEqual(['reddit.com']);
    expect(pullingAway(null, {})).toEqual([]);
  });
});

describe('reminders', () => {
  it('come after a while, then now and then, and start over once you are back', () => {
    const told: number[] = [];
    let d = ON_TRACK;
    for (let now = 0; now <= REMIND_AFTER_MS + REMIND_AGAIN_MS + 1000; now += 1000) {
      const r = drift(d, true, now);
      d = r.drift;
      if (r.remind) told.push(now);
    }
    expect(told).toEqual([REMIND_AFTER_MS, REMIND_AFTER_MS + REMIND_AGAIN_MS]);
    expect(drift(d, false, 1e9)).toEqual({ drift: ON_TRACK, remind: false });
  });
});

describe('downloads', () => {
  it('hold everything the extension and the helper need', () => {
    const extension = unzipSync(pack('extension'));
    const manifest = JSON.parse(new TextDecoder().decode(extension['manifest.json']));
    const needed = [manifest.background.service_worker, manifest.action.default_popup, ...Object.values<string>(manifest.icons), 'bridge.js', 'onscreen.js', '_locales/en/messages.json'];
    expect(Object.keys(extension)).toEqual(expect.arrayContaining(needed));
    expect(Object.keys(unzipSync(pack('helper')))).toEqual(expect.arrayContaining(['Install.cmd', 'Uninstall.cmd', 'install.ps1', 'StayHelper.cs', 'README.txt']));
  });
});
