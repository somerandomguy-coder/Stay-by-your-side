// Tells your study room what's on your screen. It only looks while a room you connected asks for it.
import { onScreen } from './onscreen.js';

const HELPER = 'com.stay_by_your_side.helper';
const SCRIPT = 'bridge';

/** @type {Map<chrome.runtime.Port, string>} rooms that are asking, and what each was told last */
const rooms = new Map();
/** @type {chrome.runtime.Port | null} */
let helper = null;
let apps = null; // windows the helper can see; null without it
let timer = 0;

// ---------- which window is on top ----------

// The browser doesn't say which window covers which, so remember the order they were used in.
// One change at a time: two at once would read the same old order, and one of them would be lost.
let ordering = Promise.resolve();
chrome.windows.onFocusChanged.addListener((id) => {
  ordering = ordering.then(async () => {
    if (id === chrome.windows.WINDOW_ID_NONE) return;
    const order = await focusOrder();
    await chrome.storage.session.set({ order: [id, ...order.filter((x) => x !== id)].slice(0, 50) });
  }).catch((e) => console.error(e)).then(soon);
});
const focusOrder = async () => (await chrome.storage.session.get('order')).order ?? [];

// ---------- telling the rooms ----------

/** Changes come in bursts (switching a tab fires several events), so wait a moment and look once. */
function soon() {
  if (!rooms.size) return;
  clearTimeout(timer);
  timer = setTimeout(() => void tell(), 120);
}

// One look at a time: if two overlapped, the older one could finish last and be believed.
let looking = false, again = false;
async function tell() {
  if (looking) { again = true; return; }
  looking = true;
  try { await look(); } finally {
    looking = false;
    if (again) { again = false; soon(); }
  }
}

async function look() {
  const [windows, tabs, order] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ['normal', 'popup', 'app'] }), chrome.tabs.query({}), focusOrder(),
  ]);
  for (const [room, last] of rooms) {
    const now = onScreen({ windows, tabs, order, apps, hereTabId: room.sender?.tab?.id });
    const text = JSON.stringify(now);
    if (text === last) continue;
    rooms.set(room, text);
    try { room.postMessage(now); } catch { /* the page just closed */ }
  }
}

const EVENTS = [
  chrome.tabs.onActivated, chrome.tabs.onUpdated, chrome.tabs.onRemoved, chrome.tabs.onReplaced, chrome.tabs.onAttached,
  chrome.windows.onCreated, chrome.windows.onRemoved, chrome.windows.onBoundsChanged,
];

chrome.runtime.onConnect.addListener((room) => {
  if (room.name !== 'room' || room.sender?.id !== chrome.runtime.id) return;
  if (!rooms.size) for (const e of EVENTS) e.addListener(soon);
  rooms.set(room, '');
  room.onDisconnect.addListener(() => {
    rooms.delete(room);
    if (rooms.size) return;
    for (const e of EVENTS) e.removeListener(soon);
    helper?.disconnect();
    helper = apps = null;
  });
  void startHelper();
  soon();
});

// ---------- the Windows helper ----------

/** @returns {Promise<void>} */
async function startHelper() {
  if (helper || !rooms.size || !(await chrome.permissions.contains({ permissions: ['nativeMessaging'] }))) return;
  if (helper || !rooms.size) return; // things may have changed while asking
  const port = helper = chrome.runtime.connectNative(HELPER);
  port.onMessage.addListener((m) => {
    if (helper !== port) return;
    apps = m.windows;
    void chrome.storage.session.set({ helper: 'on' });
    soon();
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError; // not installed, or it stopped: carry on with the browser alone
    if (helper !== port) return;
    helper = apps = null;
    void chrome.storage.session.set({ helper: 'missing' });
    soon();
  });
}

chrome.runtime.onMessage.addListener((m) => { if (m === 'helper') void startHelper(); });

// ---------- connected sites ----------

/** Put the bridge in every site you connected, and nowhere else. */
async function syncSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  const old = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT] });
  if (old.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT] });
  if (!origins.length) return;
  await chrome.scripting.registerContentScripts([{ id: SCRIPT, matches: origins, js: ['bridge.js'], runAt: 'document_start' }]);
  // Rooms that are already open shouldn't need a refresh.
  for (const tab of await chrome.tabs.query({ url: origins })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['bridge.js'] }).catch(() => { /* an error page */ });
  }
}

let syncing = Promise.resolve();
const sync = () => { syncing = syncing.then(syncSites).catch((e) => console.error(e)); };
chrome.runtime.onInstalled.addListener(sync);
chrome.permissions.onAdded.addListener((p) => { if (p.origins?.length) sync(); if (p.permissions?.length) void startHelper(); });
chrome.permissions.onRemoved.addListener((p) => { if (p.origins?.length) sync(); });
