// Turns on live video: npm run setup:live
// Creates the Realtime SFU app in your Cloudflare account, and gives its secret straight to the site
// and to .dev.vars.live on this computer (which git ignores; `npm run dev:live` uses it). The secret is never printed.
// Run it again with another room link to allow that room too.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

const WORKER = 'stay-by-your-side';
const CF = new URL('../node_modules/cf/bin/cf', import.meta.url);
const FILE = new URL('../.dev.vars.live', import.meta.url);

function cf(...args) {
  const r = spawnSync(process.execPath, [CF.pathname.replace(/^\/([A-Z]:)/i, '$1').replaceAll('%20', ' '), ...args], { encoding: 'utf8' });
  if (r.status !== 0) stop(`Cloudflare refused "${args.slice(0, 4).join(' ')}". If you're signed out, run: npx cf auth login`);
  return r.stdout;
}
function stop(message) { console.error(`\n${message}`); process.exit(1); }

const vars = Object.fromEntries((existsSync(FILE) ? readFileSync(FILE, 'utf8') : '').split(/\r?\n/)
  .filter((l) => /^\w+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const had = !!(vars.SFU_APP_ID && vars.SFU_APP_TOKEN);

const ask = createInterface({ input: process.stdin, output: process.stdout });
console.log('This turns on live video for one room. Cloudflare includes 1,000 GB a month; the app stops itself at 700 GB.');
const link = await ask.question('\nPaste the room link and press Enter: ');
ask.close();
const room = link.match(/\/r\/([0-9a-f]{32})\b/)?.[1];
if (!room) stop("That doesn't look like a room link. It ends in /r/ and 32 letters and numbers. Nothing was changed.");

if (!had) {
  console.log('Creating the live video app…');
  const out = cf('realtime', 'sfu', 'apps', 'create', '--name', WORKER);
  let app;
  try { app = JSON.parse(out.slice(out.indexOf('{'))); app = app.result ?? app; } catch { /* handled below */ }
  if (!app?.uid || !app?.secret) stop('Cloudflare created the app but its answer was not understood. Delete it in the dashboard (Realtime → SFU) before trying again.');
  vars.SFU_APP_ID = app.uid;
  vars.SFU_APP_TOKEN = app.secret;
}
// This computer may use every room; the site only the rooms you listed.
vars.LIVE_ROOMS = '*';
const allowed = new Set((vars.SITE_LIVE_ROOMS ?? '').split(',').filter(Boolean));
allowed.add(room);
vars.SITE_LIVE_ROOMS = [...allowed].join(',');
writeFileSync(FILE, Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join(''));

console.log('Giving the site its settings…');
const secret = (name, text) => [name, { name, text, type: 'secret_text' }];
cf('workers', 'secrets', 'bulk-edit', '--worker', WORKER, '--secrets', JSON.stringify(Object.fromEntries([
  secret('SFU_APP_ID', vars.SFU_APP_ID), secret('SFU_APP_TOKEN', vars.SFU_APP_TOKEN), secret('LIVE_ROOMS', vars.SITE_LIVE_ROOMS),
])));
console.log(`\nDone. Live video is on for ${allowed.size} room${allowed.size === 1 ? '' : 's'}. Refresh the room page to use it.`);
