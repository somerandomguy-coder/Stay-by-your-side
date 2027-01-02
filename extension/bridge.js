// Runs inside your study room's page and passes messages between the page and the extension.
(() => {
  const FROM_PAGE = 'sbys-page', FROM_HERE = 'sbys-extension', NEWER = 'sbys-bridge';
  let port = null;
  let wanted = false; // the room is asking
  let last = null;
  let openedAt = 0;

  const say = (m) => window.postMessage({ from: FROM_HERE, ...m }, location.origin);

  function open() {
    if (port || !wanted) return;
    openedAt = Date.now();
    try { port = chrome.runtime.connect({ name: 'room' }); } catch { leave(); say({ t: 'gone' }); return; } // removed or updated
    port.onMessage.addListener((screen) => { last = screen; say({ t: 'screen', screen }); });
    port.onDisconnect.addListener(() => {
      // The browser stops the extension's background script when nothing happens for 30 seconds.
      // Connecting again starts it again.
      port = null;
      setTimeout(open, Date.now() - openedAt < 2000 ? 2000 : 0);
    });
  }

  function hear(e) {
    if (e.source !== window || e.origin !== location.origin || e.data?.from !== FROM_PAGE) return;
    if (e.data.t === 'hello') say({ t: 'ready' });
    if (e.data.t === 'watch') { wanted = true; if (port && last) say({ t: 'screen', screen: last }); else open(); }
    if (e.data.t === 'rest') { wanted = false; port?.disconnect(); port = last = null; }
  }

  function leave() {
    wanted = false;
    window.removeEventListener('message', hear);
    document.removeEventListener(NEWER, leave);
    port?.disconnect();
    port = null;
  }

  document.dispatchEvent(new Event(NEWER)); // an older copy, from before an update, steps aside
  document.addEventListener(NEWER, leave);
  window.addEventListener('message', hear);
  say({ t: 'ready' });
})();
