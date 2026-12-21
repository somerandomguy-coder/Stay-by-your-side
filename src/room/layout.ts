// Which look the room has, and how big the tiles are in it. A look only moves and restyles things:
// every look draws the same tiles in the same list, so switching never restarts anyone's video.
import { useEffect, useState } from 'react';
import type { Key } from '../i18n';

export const LOOKS = { today: 'lookToday', meet: 'lookMeet', quiet: 'lookQuiet' } as const satisfies Record<string, Key>;
export type Look = keyof typeof LOOKS;

const SWITCH = 'sbys-looks';
const STORE = 'sbys-look';

/** The Look menu is only for a browser that has opened the room with ?looks. */
export function canSwitchLooks() {
  if (new URLSearchParams(location.search).has('looks')) localStorage.setItem(SWITCH, '1');
  return localStorage.getItem(SWITCH) === '1';
}

export function savedLook(): Look {
  const saved = localStorage.getItem(STORE);
  return canSwitchLooks() && saved && Object.hasOwn(LOOKS, saved) ? (saved as Look) : 'today';
}

export const saveLook = (look: Look) => localStorage.setItem(STORE, look);

/** The widest 16:9 tile that lets n of them fit in the space. */
export function tileWidth(n: number, width: number, height: number, gap: number, max = Infinity) {
  let best = 0;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    best = Math.max(best, Math.min((width - gap * (cols - 1)) / cols, ((height - gap * (rows - 1)) / rows) * (16 / 9)));
  }
  return Math.max(0, Math.floor(Math.min(best, max)));
}

/** Keeps the tiles as big as the space allows, as people come and go and the window changes. */
export function useTileWidth(stage: HTMLElement | null, n: number, max: number, on: boolean) {
  useEffect(() => {
    if (!stage || !on) return;
    const fit = () => {
      const css = getComputedStyle(stage);
      const width = stage.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      const height = stage.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
      stage.style.setProperty('--tile', `${tileWidth(n, width, height, parseFloat(css.columnGap) || 0, max)}px`);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(stage);
    return () => watch.disconnect();
  }, [stage, n, max, on]);
}

/** True after a few seconds without mouse, touch or keyboard. */
export function useIdle(on: boolean, ms = 4000) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), ms);
    };
    wake();
    const events = ['pointermove', 'pointerdown', 'keydown', 'focusin'];
    for (const e of events) window.addEventListener(e, wake);
    return () => { clearTimeout(timer); for (const e of events) window.removeEventListener(e, wake); setIdle(false); };
  }, [on, ms]);
  return idle;
}
