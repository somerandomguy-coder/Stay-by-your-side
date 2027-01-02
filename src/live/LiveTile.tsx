import { useEffect, useRef, type ReactNode } from 'react';
import type { TrackRef } from '../../shared/protocol';
import type { Live } from './live';

export function LiveTile(p: { live: Live | null; name: string; video?: TrackRef; audio?: TrackRef; liveText: string; note?: string; mic: boolean; drifted?: ReactNode }) {
  const videoEl = useRef<HTMLVideoElement>(null);
  const audioEl = useRef<HTMLAudioElement>(null);
  const vKey = p.video ? `${p.video.sessionId}/${p.video.trackName}` : '';
  const aKey = p.audio ? `${p.audio.sessionId}/${p.audio.trackName}` : '';

  useEffect(() => {
    if (!p.live || !p.video) return;
    const sub = p.live.pull(p.video, (track) => {
      if (videoEl.current) videoEl.current.srcObject = new MediaStream([track]);
    });
    // Never leave the last picture standing as if it were still live.
    return () => { sub.unsubscribe(); if (videoEl.current) videoEl.current.srcObject = null; };
  }, [p.live, vKey]);

  useEffect(() => {
    if (!p.live || !p.audio) return;
    const play = () => void audioEl.current?.play().catch(() => {});
    const sub = p.live.pull(p.audio, (track) => {
      if (audioEl.current) { audioEl.current.srcObject = new MediaStream([track]); play(); }
    });
    // After a refresh the browser may block sound until you click something: try again then.
    window.addEventListener('pointerdown', play);
    return () => { sub.unsubscribe(); window.removeEventListener('pointerdown', play); };
  }, [p.live, aKey]);

  return (
    <div className={`tile live ${p.drifted ? 'drifted' : ''}`}>
      <video ref={videoEl} autoPlay playsInline muted />
      <audio ref={audioEl} autoPlay />
      <div className="tile-top">
        <span className="tile-name">{p.name}</span>
        {!p.note && <span className="tag live-tag">● {p.liveText}</span>}
        {p.mic && <span className="tag">🎤</span>}
        {p.drifted}
      </div>
      {!p.video && <div className="tile-center muted">{p.note ?? '…'}</div>}
    </div>
  );
}
