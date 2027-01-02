// Shapes exchanged between the browser and the server.
import type { BreakStatus, Codec, Language } from './limits';
import type { Tile } from './tiles';

export interface TrackRef { sessionId?: string; trackName?: string; location?: 'local' | 'remote'; mid?: string | null }

export interface RoomInfo { id: string; name: string; hasPassword: boolean; language: Language; timezone: string }

export interface Me { id: string; name: string; isOwner: boolean; language: Language | null }

export interface MemberState {
  id: string;
  name: string;
  isOwner: boolean;
  online: boolean;
  camera: boolean;
  onBreak: boolean;
  status: BreakStatus | null;
  breakStartedAt: number | null;
  mic: boolean;
  drifted: boolean; // something distracting is on their screen
  driftedTo: string[]; // what it is, like "youtube.com", if they let friends see
  tracks: { video?: TrackRef; audio?: TrackRef };
  todayRank: number | null;
  todayRecordedMs: number;
}

export interface RecordingInfo { memberId: string; dayKey: string; recordedMs: number; startedAt: number }

/** A friend who studied with one of your recordings. Only you see this. */
export interface CompanyInfo { viewerId: string; name: string; viewerDay: string; dayKey: string; watchedMs: number; stayedToEnd: boolean }

/** Another of your rooms that gets a copy of your recording. Only you see this. Times are for one day. */
export interface ShareInfo { roomId: string; name: string; on: boolean; subtitles: boolean; sentMs: number; waitingMs: number; unsentMs: number }

/** Sent by the server to each socket whenever something changes. */
export interface RoomState {
  t: 'state';
  now: number;
  today: string;
  room: RoomInfo;
  me: Me & {
    sessionDay: string;
    activeMs: number; // includes the running stretch up to `now`
    active: boolean;
    rank: number | null;
    recordedMs: number;
    isRecorder: boolean;
    company: CompanyInfo[]; // most recent first
  };
  members: MemberState[];
  tiles: Tile[];
  recordings: RecordingInfo[]; // everything you could add to your view
  liveEnabled: boolean;
}

/** Sent by the browser over the WebSocket. */
export type ClientMessage =
  | {
      t: 'state';
      camera: boolean;
      onBreak: boolean;
      status: BreakStatus | null;
      mic: boolean;
      drifted: boolean;
      driftedTo?: string[]; // pages opened before this existed don't send it
      recorder: boolean; // this device is recording
      tracks: { video?: TrackRef; audio?: TrackRef };
    }
  | { t: 'ping' };

export type ServerMessage = RoomState | { t: 'pong' } | { t: 'removed' } | { t: 'deleted' } | { t: 'full' };

export interface ReleasedPiece {
  id: string;
  startMs: number;
  durationMs: number;
  codec: Codec;
  lines: { id: number; atMs: number; text: string }[];
}

export interface NextResponse {
  pieces: ReleasedPiece[];
  end: boolean;
  unlockedMs: number;
}

/** A day that is over, and who studied. */
export interface PastDay { dayKey: string; people: { id: string; name: string; recordedMs: number }[] }
/** When each of them was there: every recorded minute as [id, when it started, how long it is]. */
export interface PastMinutes { dayKey: string; people: { id: string; name: string; minutes: [string, number, number][] }[] }

export type ApiError =
  | 'not_found' | 'password' | 'pin' | 'pin_required' | 'locked' | 'removed' | 'name_required'
  | 'forbidden' | 'unauthorized' | 'bad_request' | 'not_yet' | 'too_large' | 'not_recorder' | 'limit' | 'full' | 'budget';
