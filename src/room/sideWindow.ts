// The side window: the whole page moves into a small window that stays on top of your notes, and back.
// Moving the page rather than drawing a second one keeps the recording and every video going.
import { useEffect, useRef, useState, type RefObject } from 'react';

const MOVED = 'sbys-moved';
interface PipApi { requestWindow(o: { width: number; height: number }): Promise<Window> }
const pipApi = () => (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
export const hasSideWindow = () => !!pipApi();

/** The window an element is in now. Its clock keeps running when the page it came from is hidden. */
export const homeOf = (el: Element | null) => el?.ownerDocument.defaultView ?? window;
export function onMoved(f: () => void) {
  window.addEventListener(MOVED, f);
  return () => window.removeEventListener(MOVED, f);
}

/** Redraws every second, on the clock of the window the element is in. */
export function useEverySecond(ref: RefObject<Element | null>, on = true) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let home = homeOf(ref.current), timer = home.setInterval(() => tick((n) => n + 1), 1000);
    const off = onMoved(() => { home.clearInterval(timer); home = homeOf(ref.current); timer = home.setInterval(() => tick((n) => n + 1), 1000); });
    return () => { off(); home.clearInterval(timer); };
  }, [on, ref]);
}

export function useSideWindow(text: string, back: string) {
  const [out, setOut] = useState(false);
  const pip = useRef<Window | null>(null);
  useEffect(() => () => pip.current?.close(), []);

  const open = async () => {
    const small = await pipApi()?.requestWindow({ width: 300, height: 600 }).catch(() => null);
    if (!small) return;
    pip.current = small;
    for (const css of document.querySelectorAll('style, link[rel=stylesheet]')) small.document.head.append(css.cloneNode(true));
    small.document.documentElement.dataset.theme = document.documentElement.dataset.theme;
    small.document.documentElement.lang = document.documentElement.lang;
    small.document.title = document.title;

    const root = document.getElementById('root')!;
    const note = document.createElement('div');
    note.className = 'center away';
    const button = document.createElement('button');
    button.textContent = back;
    button.onclick = () => small.close();
    note.append(Object.assign(document.createElement('p'), { textContent: text }), button);

    const arrived = () => {
      window.dispatchEvent(new Event(MOVED));
      for (const m of root.querySelectorAll<HTMLMediaElement>('video, audio')) if (m.srcObject) void m.play().catch(() => {});
    };
    root.replaceWith(note);
    small.document.body.append(root);
    arrived();
    setOut(true);
    small.addEventListener('pagehide', () => {
      note.replaceWith(root);
      pip.current = null;
      arrived();
      setOut(false);
    }, { once: true });
  };
  return { out, open: () => void open(), close: () => pip.current?.close() };
}
