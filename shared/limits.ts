// Every number the product rules and the budget depend on, in one place.
export const MAX_LIVE = 6;
export const MAX_SHARE_ROOMS = 5; // other rooms one person can share their recording to
export const DAY_START_HOUR = 4;

export const PIECE_MS = 60_000;
export const PIECE_MAX_MS = 62_000; // a little slack for encoder timing
export const PIECE_MAX_BYTES = 2 * 1024 * 1024;
export const DAY_MAX_RECORDED_MS = 16 * 3_600_000;
export const RECORDED_SLACK_MS = 60_000; // recorded time may exceed wall time by at most this
export const MIN_DAY_MS = 60_000; // a day with less is discarded; also when the rank badge appears

export const RECONNECT_GRACE_MS = 120_000; // a disconnect shorter than this still counts as active
export const SESSION_IDLE_MS = 3 * 3_600_000; // inactive this long while connected starts a new session

export const LOOKAHEAD_MS = 120_000;

export const SPEECH_MAX_CLIP_MS = 30_000;
export const SPEECH_MAX_MS_PER_DAY = 2 * 3_600_000;
export const LINE_SHOW_MS = 30_000;
export const LINE_MAX_CHARS = 500;
export const MAX_DRIFT_NAMES = 3; // how many sites or apps friends see when you drift
export const MAX_DRIFT_NAME_CHARS = 40;
export const MAX_WORDS_CHARS = 400; // your own word list; Whisper only reads a short hint

export const PIN_MAX_TRIES = 5;
export const PIN_LOCK_MS = 15 * 60_000;

export const FIRST_ARRIVAL_TILES = 5;
export const RETENTION_DAYS = 7;
export const LATEST_DAY_RETENTION_DAYS = 30;
export const IDLE_ROOM_DAYS = 30;
export const WEEK_DAYS = 7;
/** Pictures in one answer: about 400 KB, so the first ones show quickly. */
export const STILLS_PER_REQUEST = 32;

export const LIVE_MAX_BITRATE = 300_000;
export const LIVE_FRAMERATE = 15;
// The bitrate sets the size, not the frame rate, so 15 fps costs about the same storage as 1 fps (docs/motion-research.md).
// If a long recording turns out too big, or too heavy on a laptop, 10 and then 5 are the fallbacks.
export const RECORD_FPS = 15;
export const RECORD_BITRATE = 30_000;

// Spending limits for the whole site, all rooms together (worker/budget.ts). Each sits below what
// Cloudflare includes for free: 10 GB stored, 1M uploads and 1,000 GB of live video a month, and
// about 214 minutes of subtitles a day. At a limit, that one feature pauses instead of costing money.
export const BUDGET_STORED_BYTES = 8e9;
export const BUDGET_UPLOADS_PER_MONTH = 800_000;
export const BUDGET_LIVE_BYTES_PER_MONTH = 700e9;
export const BUDGET_STILLS_PER_MONTH = 5_000_000; // of 10M free reads; playing recordings can't reach 3M on the free plan
export const BUDGET_SPEECH_MS_PER_DAY = 200 * 60_000;
/** One person receiving one live friend: the video cap plus sound and overhead, about 400 kbps. */
export const LIVE_BYTES_PER_MS = 50;
export const LIVE_METER_MS = 5 * 60_000;

export const LANGUAGES = ['en', 'vi', 'zh'] as const;
export type Language = (typeof LANGUAGES)[number];

export const BREAK_STATUSES = ['coffee', 'food', 'walk', 'sleep'] as const;
export type BreakStatus = (typeof BREAK_STATUSES)[number];
export const BREAK_EMOJI: Record<BreakStatus, string> = { coffee: '☕', food: '🍜', walk: '🚶', sleep: '😴' };

export const CODECS = ['avc', 'vp8', 'vp9'] as const;
export type Codec = (typeof CODECS)[number];
