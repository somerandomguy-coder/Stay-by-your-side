// Talks to the browser extension, which knows which tabs and apps are on your screen. The names stay in
// this page. The room only ever hears `drifted`: yes or no, and only if you let friends see it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { choose, drift, ON_TRACK, pullingAway, type Choices, type OnScreen } from './rules';

const FROM_PAGE = 'sbys-page', FROM_EXTENSION = 'sbys-extension';
const ON = 'sbys-screen', CHOICES = 'sbys-distractions', PRIVATE = 'sbys-drift-private';

const ask = (t: 'hello' | 'watch' | 'rest') => window.postMessage({ from: FROM_PAGE, t }, location.origin);

/** The extension needs Chrome, Edge or another Chromium browser on a computer. */
export const canWatch = () => /Chrom(e|ium)\//.test(navigator.userAgent) && !/Mobile|Android/.test(navigator.userAgent);

function savedChoices(): Choices {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CHOICES) ?? '{}');
    return saved && typeof saved === 'object' ? Object.fromEntries(Object.entries(saved).filter(([, v]) => typeof v === 'boolean')) : {};
  } catch { return {}; }
}

export interface ScreenWatch {
  on: boolean; setOn: (on: boolean) => void;
  connected: boolean; // the extension is installed, and connected to this site
  screen: OnScreen | null; // null while nobody is looking
  choices: Choices; setChoice: (name: string, bad: boolean) => void;
  away: string[]; // what's pulling you away right now
  reminder: string[] | null; dismiss: () => void;
  drifted: boolean; // for long enough to be reminded, and still going
  friendsSee: boolean; setFriendsSee: (see: boolean) => void;
}

/** @param studying on camera or not, but not on a break  @param looking the panel is open */
export function useOnScreen({ studying, looking, notify }: { studying: boolean; looking: boolean; notify: (names: string[]) => void }): ScreenWatch {
  const [on, setOnState] = useState(localStorage.getItem(ON) === '1');
  const [connected, setConnected] = useState(false);
  const [screen, setScreen] = useState<OnScreen | null>(null);
  const [choices, setChoices] = useState(savedChoices);
  const [reminder, setReminder] = useState<string[] | null>(null);
  const [drifted, setDrifted] = useState(false);
  const [friendsSee, setFriendsSeeState] = useState(localStorage.getItem(PRIVATE) !== '1');

  const watching = on && connected && (studying || looking);
  const asking = useRef(watching);
  asking.current = watching;

  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== location.origin || e.data?.from !== FROM_EXTENSION) return;
      if (e.data.t === 'ready') {
        setConnected(true);
        if (asking.current) ask('watch'); // it was updated while we were watching, and starts from nothing
      }
      if (e.data.t === 'gone') { setConnected(false); setScreen(null); }
      if (e.data.t === 'screen') setScreen(e.data.screen as OnScreen);
    };
    window.addEventListener('message', hear);
    ask('hello');
    return () => window.removeEventListener('message', hear);
  }, []);

  useEffect(() => {
    if (!watching) return;
    ask('watch');
    return () => { ask('rest'); setScreen(null); };
  }, [watching]);

  const away = pullingAway(screen, choices);
  const pulled = on && studying && away.length > 0;
  const latest = useRef({ away, notify });
  latest.current = { away, notify };
  useEffect(() => {
    if (!pulled) return;
    let now = ON_TRACK;
    const look = () => {
      const next = drift(now, true, Date.now());
      now = next.drift;
      if (next.remind) { setDrifted(true); setReminder(latest.current.away); latest.current.notify(latest.current.away); }
    };
    look();
    const clock = new Worker(new URL('./tick.worker.ts', import.meta.url), { type: 'module' });
    clock.onmessage = look;
    return () => { clock.terminate(); setReminder(null); setDrifted(false); };
  }, [pulled]);

  const setOn = useCallback((next: boolean) => {
    localStorage.setItem(ON, next ? '1' : '0');
    setOnState(next);
    // The room is usually behind something when you drift, so the page alone isn't enough.
    if (next && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
  }, []);
  const setFriendsSee = useCallback((see: boolean) => { localStorage.setItem(PRIVATE, see ? '0' : '1'); setFriendsSeeState(see); }, []);
  const setChoice = useCallback((name: string, bad: boolean) => setChoices((c) => {
    const next = choose(c, name, bad);
    localStorage.setItem(CHOICES, JSON.stringify(next));
    return next;
  }), []);

  return { on, setOn, connected, screen, choices, setChoice, away, reminder, dismiss: useCallback(() => setReminder(null), []), drifted, friendsSee, setFriendsSee };
}

/** A system notification, so you see it while the room is hidden. Clicking it brings you back. */
export function notifyDrift(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const n = new Notification(title, { body, tag: 'sbys-drift' });
  n.onclick = () => { window.focus(); n.close(); };
}
