// Live video and sound through the Realtime SFU, via partytracks. Each person uploads once;
// the Worker checks room membership and keeps the SFU secret server-side.
//
// Every picture and sound has a connection of its own. Sharing one breaks live video for a whole room:
// the first track on a connection carries the rest, so when that friend leaves, the SFU drops the
// connection with everything on it, your own camera too. The browser still thinks it's connected, and
// partytracks then asks for more on it forever ("410 session_error").
import { PartyTracks, type TrackMetadata } from 'partytracks/client';
import { BehaviorSubject, defer, of, retry, timeout, type Observable, type Subscription } from 'rxjs';
import { LIVE_FRAMERATE, LIVE_MAX_BITRATE } from '../../shared/limits';
import type { TrackRef } from '../../shared/protocol';

/** Nothing came through for this long: start again on a new connection. */
const STUCK_MS = 20_000;

export class Live {
  private videoSub: Subscription | null = null;
  private audioSub: Subscription | null = null;
  readonly published = new BehaviorSubject<{ video?: TrackRef; audio?: TrackRef }>({});

  constructor(private roomId: string) {}

  private connect<T>(use: (pt: PartyTracks) => Observable<T>): Observable<T> {
    return defer(() => use(new PartyTracks({ prefix: `/api/rooms/${this.roomId}/live` })))
      .pipe(timeout({ first: STUCK_MS }), retry({ delay: 1000 }));
  }

  /** Publish the camera. A break unpublishes it (the SFU drops silent tracks after 30 s anyway). */
  setVideo(track: MediaStreamTrack | null) {
    this.videoSub?.unsubscribe();
    this.videoSub = null;
    if (!track) { this.published.next({ ...this.published.value, video: undefined }); return; }
    const encodings = of([{ maxBitrate: LIVE_MAX_BITRATE, maxFramerate: LIVE_FRAMERATE }]);
    this.videoSub = this.connect((pt) => pt.push(of(track), { sendEncodings$: encodings })).subscribe((meta) => {
      this.published.next({ ...this.published.value, video: refOf(meta) });
    });
  }

  setAudio(track: MediaStreamTrack | null) {
    this.audioSub?.unsubscribe();
    this.audioSub = null;
    if (!track) { this.published.next({ ...this.published.value, audio: undefined }); return; }
    this.audioSub = this.connect((pt) => pt.push(of(track))).subscribe((meta) => {
      this.published.next({ ...this.published.value, audio: refOf(meta) });
    });
  }

  /** Receive a friend's track. Unsubscribe to stop receiving. */
  pull(ref: TrackRef, onTrack: (t: MediaStreamTrack) => void): Subscription {
    return this.connect((pt) => pt.pull(of(ref))).subscribe(onTrack);
  }

  close() {
    this.videoSub?.unsubscribe();
    this.audioSub?.unsubscribe();
  }
}

const refOf = (meta: TrackMetadata): TrackRef => ({ sessionId: meta.sessionId, trackName: meta.trackName, location: 'remote' });
