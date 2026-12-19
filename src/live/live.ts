// Live video and sound through the Realtime SFU, via partytracks. Each person uploads once;
// the Worker checks room membership and keeps the SFU secret server-side.
import { PartyTracks } from 'partytracks/client';
import { BehaviorSubject, of, type Subscription } from 'rxjs';
import { LIVE_FRAMERATE, LIVE_MAX_BITRATE } from '../../shared/limits';
import type { TrackRef } from '../../shared/protocol';

export class Live {
  private pt: PartyTracks;
  private videoSub: Subscription | null = null;
  private audioSub: Subscription | null = null;
  readonly published = new BehaviorSubject<{ video?: TrackRef; audio?: TrackRef }>({});

  constructor(roomId: string) {
    this.pt = new PartyTracks({ prefix: `/api/rooms/${roomId}/live` });
  }

  /** Publish the camera. A break unpublishes it (the SFU drops silent tracks after 30 s anyway). */
  setVideo(track: MediaStreamTrack | null) {
    this.videoSub?.unsubscribe();
    this.videoSub = null;
    if (!track) { this.published.next({ ...this.published.value, video: undefined }); return; }
    const encodings = of([{ maxBitrate: LIVE_MAX_BITRATE, maxFramerate: LIVE_FRAMERATE }]);
    this.videoSub = this.pt.push(of(track), { sendEncodings$: encodings }).subscribe((meta) => {
      this.published.next({ ...this.published.value, video: { sessionId: meta.sessionId, trackName: meta.trackName, location: 'remote' } });
    });
  }

  setAudio(track: MediaStreamTrack | null) {
    this.audioSub?.unsubscribe();
    this.audioSub = null;
    if (!track) { this.published.next({ ...this.published.value, audio: undefined }); return; }
    this.audioSub = this.pt.push(of(track)).subscribe((meta) => {
      this.published.next({ ...this.published.value, audio: { sessionId: meta.sessionId, trackName: meta.trackName, location: 'remote' } });
    });
  }

  /** Receive a friend's track. Unsubscribe to stop receiving. */
  pull(ref: TrackRef, onTrack: (t: MediaStreamTrack) => void): Subscription {
    return this.pt.pull(of(ref)).subscribe(onTrack);
  }

  close() {
    this.videoSub?.unsubscribe();
    this.audioSub?.unsubscribe();
  }
}
