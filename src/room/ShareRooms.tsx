// "Also share here": your other rooms, with a switch for each. Only you see this.
import { useCallback, useEffect, useState } from 'react';
import type { ShareInfo } from '../../shared/protocol';
import { api } from '../api';
import type { translator } from '../i18n';

const STORE = 'sbys-rooms';
interface KnownRoom { id: string; name: string }

function knownRooms(): KnownRoom[] {
  try { return JSON.parse(localStorage.getItem(STORE) ?? '[]'); } catch { return []; }
}

/** Remember the rooms this browser is signed in to: the server never lists them, because each room is separate. */
export function rememberRoom(id: string, name: string) {
  localStorage.setItem(STORE, JSON.stringify([{ id, name }, ...knownRooms().filter((r) => r.id !== id)].slice(0, 20)));
}

interface Props { roomId: string; day: string; recordedMs: number; t: ReturnType<typeof translator>['t']; duration: (ms: number) => string }

export function ShareRooms({ roomId, day, recordedMs, t, duration }: Props) {
  const [others, setOthers] = useState<KnownRoom[]>([]);
  const [shares, setShares] = useState<ShareInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => api.shares(roomId, day).then((r) => setShares(r.shares)).catch(() => {}), [roomId, day]);
  useEffect(() => { void load(); }, [load, recordedMs]);
  // Rooms you were removed from, or that are gone, don't answer and aren't shown.
  useEffect(() => {
    let gone = false;
    void Promise.all(knownRooms().filter((r) => r.id !== roomId).map((r) => api.me(r.id).then((x) => ({ id: r.id, name: x.room.name }), () => null)))
      .then((list) => { if (!gone) setOthers(list.filter((r) => r !== null)); });
    return () => { gone = true; };
  }, [roomId]);
  const copying = !!shares?.some((s) => s.waitingMs > 0);
  useEffect(() => {
    if (!copying) return;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [copying, load]);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try { await f(); } catch { setError(t('errGeneric')); }
    await load();
    setBusy(false);
  };
  const set = (s: ShareInfo, on: boolean, subtitles: boolean) => act(async () => {
    const isNew = !shares!.some((x) => x.roomId === s.roomId);
    const ticket = isNew ? (await api.shareTicket(s.roomId)).ticket : undefined;
    await api.setShare(roomId, s.roomId, { on, subtitles, ticket });
  });

  if (!shares) return null;
  const rows: ShareInfo[] = [...shares, ...others.filter((r) => !shares.some((s) => s.roomId === r.id))
    .map((r) => ({ roomId: r.id, name: r.name, on: false, subtitles: false, sentMs: 0, waitingMs: 0, unsentMs: 0 }))];

  return (
    <div className="share-rooms">
      <h4>{t('shareTitle')}</h4>
      <p className="muted">{rows.length ? t('shareHelp') : t('shareNoRooms')}</p>
      {rows.map((s) => (
        <div className="row" key={s.roomId}>
          <label className="row grow"><input type="checkbox" role="switch" disabled={busy} checked={s.on} onChange={(e) => void set(s, e.target.checked, s.subtitles)} /> {s.name}</label>
          {s.on && <label className="row muted"><input type="checkbox" disabled={busy} checked={s.subtitles} onChange={(e) => void set(s, true, e.target.checked)} /> {t('shareSubtitles')}</label>}
          {s.waitingMs > 0 && <span className="muted">{t('shareCopying', { time: duration(s.waitingMs) })}</span>}
          {s.sentMs > 0 && <span className="muted">✓ {t('shareSent', { time: duration(s.sentMs) })}</span>}
          {s.on && s.unsentMs > 0 && <button disabled={busy} onClick={() => void act(() => api.sendDay(roomId, s.roomId, day))}>{t('shareEarlier', { time: duration(s.unsentMs) })}</button>}
          {s.sentMs + s.waitingMs > 0 && <button className="danger" disabled={busy} onClick={() => {
            // Still sharing? Then turn it off too, or the next minute would appear there again.
            if (confirm(t('shareConfirmRemove', { room: s.name }))) void act(async () => {
              if (s.on) await api.setShare(roomId, s.roomId, { on: false, subtitles: s.subtitles });
              await api.takeBack(roomId, s.roomId, day);
            });
          }}>{t('shareRemove')}</button>}
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
