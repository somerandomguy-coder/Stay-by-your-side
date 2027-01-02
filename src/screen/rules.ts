// What counts as a distraction, and when to say something about it. No browser in here, so it can be tested.

/** One site or app that can be looked at right now. Sent by the browser extension (extension/onscreen.js). */
export interface Thing { kind: 'tab' | 'app'; name: string; focused: boolean; sound: boolean; here: boolean }
export interface OnScreen {
  things: Thing[]; // in focus first
  hiddenSound: string[]; // sites playing something in a tab you can't see
  focus: 'seen' | 'elsewhere'; // elsewhere: an app the extension can't see
  apps: boolean; // the Windows helper is there, so this is everything on the screen
}

/** Your own choices, by name. Anything not in here follows the starting list. */
export type Choices = Record<string, boolean>;

// Only a start: one click changes it. Sites also cover everything under them (m.youtube.com).
export const SITES = [
  'youtube.com', 'tiktok.com', 'douyin.com', 'instagram.com', 'facebook.com', 'messenger.com', 'threads.com', 'x.com', 'twitter.com',
  'reddit.com', 'pinterest.com', '9gag.com', 'discord.com', 'twitch.tv', 'netflix.com', 'disneyplus.com', 'primevideo.com', 'crunchyroll.com',
  'bilibili.com', 'weibo.com', 'xiaohongshu.com', 'iqiyi.com', 'youku.com', 'v.qq.com', 'shopee.vn', 'tiki.vn', 'lazada.vn',
];
export const APPS = [
  'discord', 'steam', 'steam client webhelper', 'epicgameslauncher', 'riot client', 'league of legends', 'valorant', 'roblox', 'roblox game client',
  'minecraft', 'netflix', 'tiktok', 'messenger',
];
const FINE = ['music.youtube.com'];
const START: Choices = Object.fromEntries([...[...SITES, ...APPS].map((n) => [n, true] as const), ...FINE.map((n) => [n, false] as const)]);

const key = (name: string) => name.trim().toLowerCase();

/** The most exact rule wins, and for the same name, your own choice. */
export function distracts(thing: Pick<Thing, 'name' | 'kind'>, mine: Choices): boolean {
  const name = key(thing.name);
  const ask = (n: string) => (Object.hasOwn(mine, n) ? mine[n] : Object.hasOwn(START, n) ? START[n] : undefined);
  if (thing.kind === 'app') return ask(name) ?? false;
  const parts = name.split('.');
  for (let i = 0; i < parts.length; i++) {
    const found = ask(parts.slice(i).join('.'));
    if (found !== undefined) return found;
  }
  return false;
}

/** Everything on your list, yours and the starting one. */
export function distracting(mine: Choices): string[] {
  const all = { ...START, ...mine };
  return Object.keys(all).filter((n) => all[n]).sort();
}

/** Remember a choice, but not one that only repeats the starting list. */
export function choose(mine: Choices, name: string, bad: boolean): Choices {
  const { [key(name)]: _old, ...rest } = mine;
  const same = distracts({ name, kind: name.includes('.') ? 'tab' : 'app' }, rest) === bad;
  return same ? rest : { ...rest, [key(name)]: bad };
}

/** What someone typed: a site pasted as an address becomes its name. */
export function typedName(text: string): string {
  const t = key(text);
  if (!/^[^\s]+\.[^\s]+$/.test(t)) return t;
  try { return new URL(t.includes('://') ? t : `https://${t}`).hostname.replace(/^www\./, ''); } catch { return t; }
}

/** What's pulling you away: anything on your list that can be looked at. Sound from a hidden tab never counts. */
export const pullingAway = (screen: OnScreen | null, mine: Choices): string[] =>
  [...new Set((screen?.things ?? []).filter((t) => !t.here && distracts(t, mine)).map((t) => t.name))];

export const REMIND_AFTER_MS = 30_000;
export const REMIND_AGAIN_MS = 5 * 60_000;

export interface Drift { since: number | null; toldAt: number | null }
export const ON_TRACK: Drift = { since: null, toldAt: null };

/** One look at the clock. Moving between two distractions is still one drift. */
export function drift(d: Drift, away: boolean, now: number): { drift: Drift; remind: boolean } {
  if (!away) return { drift: ON_TRACK, remind: false };
  const since = d.since ?? now;
  const remind = now - since >= REMIND_AFTER_MS && (d.toldAt === null || now - d.toldAt >= REMIND_AGAIN_MS);
  return { drift: { since, toldAt: remind ? now : d.toldAt }, remind };
}
