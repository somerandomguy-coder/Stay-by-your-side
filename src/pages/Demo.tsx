// The public demo room: someone can open it alone, without a camera. Normal playback unlocks
// nothing without a camera, so this shows recordings sped up instead.
import { useEffect, useMemo, useState } from 'react';
import type { Language } from '../../shared/limits';
import type { ReleasedPiece } from '../../shared/protocol';
import { browserLanguage, translator } from '../i18n';
import { ReelTile } from '../playback/ReelTile';
import type { ReelSource } from '../playback/reel';

const SPEED = 60;

interface DemoReel { memberId: string; name: string; dayKey: string; recordedMs: number; pieces: ReleasedPiece[] }

export function Demo({ roomId }: { roomId: string }) {
  const [data, setData] = useState<{ room: { name: string; language: Language }; reels: DemoReel[] } | null | 'missing'>(null);
  const lang = (localStorage.getItem('sbys-lang') as Language) || browserLanguage();
  const { t, duration } = translator(lang);

  useEffect(() => {
    fetch(`/api/demo/${roomId}`).then(async (r) => setData(r.ok ? await r.json() : 'missing')).catch(() => setData('missing'));
  }, [roomId]);

  // One recording per person: their latest day.
  const reels = useMemo(() => {
    if (!data || data === 'missing') return [];
    const seen = new Set<string>();
    return data.reels.filter((r) => !seen.has(r.memberId) && seen.add(r.memberId)).slice(0, 6);
  }, [data]);

  if (data === null) return <div className="center muted">…</div>;
  if (data === 'missing') return <div className="center"><p>{t('roomNotFound')}</p></div>;

  return (
    <div className="room">
      <header className="room-header"><h1>{data.room.name} · demo</h1></header>
      <div className="info">{t('demoIntro')}</div>
      <main className="grid">
        {reels.length === 0 && <div className="tile empty"><div className="tile-center muted">{t('demoNone')}</div></div>}
        {reels.map((r) => <DemoTile key={r.memberId} roomId={roomId} reel={r} endText={(n, ms) => t('finishedAfter', { name: n, time: duration(ms) })} />)}
      </main>
    </div>
  );
}

function DemoTile({ roomId, reel, endText }: { roomId: string; reel: DemoReel; endText: (n: string, ms: number) => string }) {
  const preload = useMemo(() => {
    const source: ReelSource = {
      next: async () => ({ pieces: [], end: true, unlockedMs: 0 }),
      bytes: async (id) => (await fetch(`/api/rooms/${roomId}/pieces/${id}`)).arrayBuffer(),
    };
    return { pieces: reel.pieces, source };
  }, [roomId, reel]);
  return (
    <ReelTile roomId={roomId} memberId={reel.memberId} dayKey={reel.dayKey} name={reel.name} label={`${SPEED}×`}
      isAdvancing={() => true} endText={endText} waitingText="" stillText={() => ''} preload={preload} speed={SPEED} />
  );
}
