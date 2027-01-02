// The little window under the extension's icon: connect the study room that's open in this tab.
const $ = (id) => document.getElementById(id);
const text = (key, ...args) => chrome.i18n.getMessage(key, args);
for (const el of document.querySelectorAll('[data-text]')) el.textContent = text(el.dataset.text);
document.documentElement.lang = chrome.i18n.getUILanguage();

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

/** Only offer to connect a page that says it's this app, so nobody connects another site by mistake. */
async function roomHost() {
  try {
    const url = new URL(tab.url);
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: () => document.querySelector('meta[name="application-name"]')?.content,
    });
    return result === 'Stay by your side' ? url : null;
  } catch { return null; } // a browser page
}

const url = await roomHost();
const site = url && { origins: [`${url.protocol}//${url.hostname}/*`] };
const APPS = { permissions: ['nativeMessaging'] };

async function show() {
  const connected = !!site && (await chrome.permissions.contains(site));
  $('notRoom').hidden = !!site;
  $('connect').hidden = !site || connected;
  $('connected').hidden = !connected;
  if (!site) return;
  $('connectButton').textContent = text('connect', url.host);
  $('connectedText').textContent = text('connected', url.host);

  const mayAsk = await chrome.permissions.contains(APPS);
  const { helper } = await chrome.storage.session.get('helper');
  $('apps').hidden = (await chrome.runtime.getPlatformInfo()).os !== 'win';
  $('appsText').textContent = text(!mayAsk ? 'appsHelp' : helper === 'on' ? 'appsOn' : helper === 'missing' ? 'appsMissing' : 'appsWaiting');
  $('appsButton').hidden = mayAsk && helper === 'on';
}

// Asking may close this window, so the background script does the rest when the answer is yes.
$('connectButton').onclick = () => void chrome.permissions.request(site).then(show);
$('disconnect').onclick = () => void chrome.permissions.remove(site).then(show);
$('appsButton').onclick = async () => {
  if (await chrome.permissions.request(APPS)) await chrome.runtime.sendMessage('helper').catch(() => {});
  void show();
};
chrome.storage.session.onChanged.addListener(() => void show());
await show();
