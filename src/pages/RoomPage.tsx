import { useEffect, useState } from 'react';
import type { Language } from '../../shared/limits';
import type { Me, RoomInfo } from '../../shared/protocol';
import { api, ApiFailure } from '../api';
import { translator } from '../i18n';
import { Room } from '../room/Room';
import { rememberRoom } from '../room/ShareRooms';

type Phase = { k: 'loading' } | { k: 'missing' } | { k: 'join'; room: RoomInfo } | { k: 'in'; room: RoomInfo; me: Me };

export function RoomPage({ roomId }: { roomId: string }) {
  const [phase, setPhase] = useState<Phase>({ k: 'loading' });

  const load = async () => {
    try {
      const r = await api.me(roomId);
      setPhase({ k: 'in', room: r.room, me: r.me });
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 401) {
        try { setPhase({ k: 'join', room: await api.info(roomId) }); } catch { setPhase({ k: 'missing' }); }
      } else setPhase({ k: 'missing' });
    }
  };
  useEffect(() => { void load(); }, [roomId]);

  useEffect(() => { if (phase.k === 'in') rememberRoom(phase.room.id, phase.room.name); }, [phase]);

  const lang = ((localStorage.getItem('sbys-lang') as Language) || (phase.k === 'join' || phase.k === 'in' ? phase.room.language : 'en'));
  const { t } = translator(lang);

  if (phase.k === 'loading') return <div className="center muted">…</div>;
  if (phase.k === 'missing') return <div className="center"><p>{t('roomNotFound')}</p><a href="/">{t('createRoom')}</a></div>;
  if (phase.k === 'join') return <JoinForm room={phase.room} t={t} onJoined={(me) => setPhase({ k: 'in', room: phase.room, me })} />;
  return <Room room={phase.room} me={phase.me} onLeave={() => void load()} />;
}

function JoinForm({ room, t, onJoined }: { room: RoomInfo; t: ReturnType<typeof translator>['t']; onJoined: (me: Me) => void }) {
  const [name, setName] = useState(localStorage.getItem('sbys-name') ?? '');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { me } = await api.join(room.id, { name, pin: pin || undefined, password: password || undefined });
      localStorage.setItem('sbys-name', name);
      onJoined(me);
    } catch (err) {
      const code = err instanceof ApiFailure ? err.error : '';
      const msg: Record<string, string> = {
        password: t('errPassword'), pin: t('errPin'), pin_required: t('errPinRequired'), removed: t('errRemoved'),
        locked: t('errLocked', { min: Math.ceil(((err as ApiFailure).retryAfterMs ?? 900_000) / 60_000) }),
      };
      setError(msg[code] ?? t('errGeneric'));
    }
    setBusy(false);
  };

  return (
    <div className="home">
      <form className="card" onSubmit={submit}>
        <h2>{t('joinRoom', { room: room.name })}</h2>
        <label>{t('yourName')}<input required maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>{t('pin')}<input inputMode="numeric" pattern="\d{4,8}" value={pin} onChange={(e) => setPin(e.target.value)} />
          <small className="muted">{t('pinHint')}</small></label>
        {room.hasPassword && <label>{t('password').replace(/ \(.*\)/, '')}<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>{t('join')}</button>
      </form>
    </div>
  );
}
