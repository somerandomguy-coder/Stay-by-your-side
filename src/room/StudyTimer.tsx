// How long you've studied today, ticking every second. The server owns the number; between its
// messages we count on from the last one. It stands still on a break and when you're stopped.
import { useRef } from 'react';
import { useEverySecond } from './sideWindow';

export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

export function StudyTimer({ activeMs, running, receivedAt, label }: { activeMs: number; running: boolean; receivedAt: number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEverySecond(el, running);
  return (
    <div ref={el} className={running ? 'study-timer' : 'study-timer paused'} role="timer" aria-label={label}>
      <strong>{clock(activeMs + (running ? Date.now() - receivedAt : 0))}</strong> <span>{label}</span>
    </div>
  );
}
