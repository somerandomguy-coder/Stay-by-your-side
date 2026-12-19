// Keeps the screen on while you study with the room visible. A sleeping laptop stops recording.
// (Browsers drop the lock when the tab is hidden, so ask again when it comes back.)
import { useEffect } from 'react';

export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const request = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const l = await navigator.wakeLock.request('screen');
        if (done) void l.release(); else lock = l;
      } catch { /* refused, for example on low battery */ }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => { done = true; document.removeEventListener('visibilitychange', request); void lock?.release(); };
  }, [on]);
}
