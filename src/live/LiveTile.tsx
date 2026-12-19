import { useEffect, useRef } from 'react';
import type { TrackRef } from '../../shared/protocol';
import type { Live } from './live';

export function LiveTile(p: { live: Live | null; name: string; video?: TrackRef; audio?: TrackRef; liveText: string; note?: string; mic: boolean }) {
  const videoEl = useRef<HTMLVideoElement>(null);
  const audioEl = useRef<HTMLAudioElement>(null);
  const vKey = p.video ? `${p.video.sessionId}/${p.video.trackName}` : '';
  const aKey = p.audio ? `${p.audio.sessionId}/${p.audio.trackName}` : '';

  useEffect(() => {
    if (!p.live || !p.video) return;
    const sub = p.live.pull(p.video, (track) => {
      if (videoEl.current) videoEl.current.srcObject = new MediaStream([track]);
    });
    return () => sub.unsubscribe();
  }, [p.live, vKey]);

  useEffect(() => {
    if (!p.live || !p.audio) return;
    const sub = p.live.pull(p.audio, (track) => {
      if (audioEl.current) { audioEl.current.srcObject = new MediaStream([track]); void audioEl.current.play().catch(() => {}); }
    });
    return () => sub.unsubscribe();
  }, [p.live, aKey]);

  return (
    <div className="tile live">
      <video ref={videoEl} autoPlay playsInline muted />
      <audio ref={audioEl} autoPlay />
      <div className="tile-top">
        <span className="tile-name">{p.name}</span>
        <span className="tag live-tag">● {p.liveText}</span>
        {p.mic && <span className="tag">🎤</span>}
      </div>
      {!p.video && <div className="tile-center muted">{p.note ?? '…'}</div>}
    </div>
  );
}
