// One Durable Object per room. It owns the room's SQLite database, knows who is online,
// tracks everyone's active study time, and enforces the unlock rule for recordings.
import { DurableObject } from 'cloudflare:workers';
import { addDays, dayKey, isValidTimezone, nextDayStart } from '../shared/day';
import {
  BREAK_STATUSES, CODECS, DAY_MAX_RECORDED_MS, LANGUAGES, LINE_MAX_CHARS, LIVE_BYTES_PER_MS, LIVE_METER_MS, LOOKAHEAD_MS, MAX_DRIFT_NAME_CHARS, MAX_DRIFT_NAMES, MAX_LIVE, MIN_DAY_MS, PIECE_MAX_BYTES, PIECE_MAX_MS,
  PIN_LOCK_MS, PIN_MAX_TRIES, RECONNECT_GRACE_MS, RECORDED_SLACK_MS, SESSION_IDLE_MS, SPEECH_MAX_CLIP_MS,
  RETENTION_DAYS, SPEECH_MAX_MS_PER_DAY, STILLS_PER_REQUEST, type BreakStatus, type Codec, type Language,
} from '../shared/limits';
import type {
  ApiError, ClientMessage, CompanyInfo, Me, MemberState, NextResponse, PastDay, PastMinutes, RecordingInfo, ReleasedPiece, RoomInfo, RoomState, TrackRef,
} from '../shared/protocol';
import { daysToDelete, isRoomIdle, nextRank } from '../shared/retention';
import { applyViews, defaultTiles, type Tile } from '../shared/tiles';
import { releasePieces, unlockedMs } from '../shared/unlock';
import type { Budget } from './budget';
import { packStills, STILL_READ_BYTES, stillBytes } from './stills';
import { parseWords, promptOf, toSubtitle, type Transcript } from './subtitles';
import { Sharing, SHARING_SCHEMA, type NewPiece, type SharedLine, type SharedPiece } from './sharing';
import { hashSecret, randomHex, randomToken, sha256Hex, verifySecret } from './crypto';

type Fail = { ok: false; error: ApiError; retryAfterMs?: number };
const fail = (error: ApiError, retryAfterMs?: number): Fail => ({ ok: false, error, ...(retryAfterMs ? { retryAfterMs } : {}) });

interface RoomRow { room_id: string; name: string; password_hash: string | null; timezone: string; language: string; last_used_at: number; demo: number }
interface MemberRow { id: string; name: string; pin_hash: string | null; is_owner: number; language: string | null; removed_at: number | null }
interface DayRow { member_id: string; day_key: string; started_at: number; active_ms: number; recorded_ms: number; rank: number | null; speech_ms: number }
interface PieceRow { id: string; member_id: string; day_key: string; start_ms: number; duration_ms: number; r2_key: string; codec: string }
interface PresenceRow {
  member_id: string; session_day: string | null; active_since: number | null; active_end_at: number | null;
  ended_by_disconnect: number; camera: number; on_break: number; status: string | null; break_started_at: number | null;
  mic: number; recorder_device: string | null; tracks: string;
}
interface ViewRow {
  viewer_id: string; viewer_day: string; member_id: string; day_key: string;
  base_active_ms: number; paused_at_ms: number | null; added: number; hidden: number;
}
interface SocketState { camera: boolean; onBreak: boolean; status: BreakStatus | null; mic: boolean; drifted: boolean; driftedTo?: string[]; recorder: boolean; tracks: { video?: TrackRef; audio?: TrackRef } }
interface Attachment { memberId: string; deviceHash: string; state: SocketState }
interface Auth { member: MemberRow; deviceHash: string }

const IDLE_STATE: SocketState = { camera: false, onBreak: false, status: null, mic: false, drifted: false, recorder: false, tracks: {} };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS room (
  key INTEGER PRIMARY KEY CHECK (key = 1), room_id TEXT NOT NULL, name TEXT NOT NULL, password_hash TEXT,
  timezone TEXT NOT NULL, language TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL,
  demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS member (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pin_hash TEXT, is_owner INTEGER NOT NULL DEFAULT 0,
  language TEXT, removed_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS device (token_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS study_day (
  member_id TEXT NOT NULL, day_key TEXT NOT NULL, started_at INTEGER NOT NULL, active_ms INTEGER NOT NULL DEFAULT 0,
  recorded_ms INTEGER NOT NULL DEFAULT 0, rank INTEGER, speech_ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, day_key)
);
CREATE TABLE IF NOT EXISTS piece (
  id TEXT PRIMARY KEY, member_id TEXT NOT NULL, day_key TEXT NOT NULL, start_ms INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL, r2_key TEXT NOT NULL, codec TEXT NOT NULL, bytes INTEGER NOT NULL,
  source TEXT, -- where a copy from another room came from; NULL when recorded here
  at INTEGER -- when it was really recorded; NULL for recordings from before 2027
);
CREATE INDEX IF NOT EXISTS piece_reel ON piece (member_id, day_key, start_ms);
CREATE TABLE IF NOT EXISTS line (
  id INTEGER PRIMARY KEY AUTOINCREMENT, member_id TEXT NOT NULL, day_key TEXT NOT NULL, at_ms INTEGER NOT NULL, text TEXT NOT NULL,
  source TEXT
);
CREATE INDEX IF NOT EXISTS line_reel ON line (member_id, day_key, at_ms);
CREATE TABLE IF NOT EXISTS view (
  viewer_id TEXT NOT NULL, viewer_day TEXT NOT NULL, member_id TEXT NOT NULL, day_key TEXT NOT NULL,
  base_active_ms INTEGER NOT NULL, paused_at_ms INTEGER, added INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (viewer_id, viewer_day, member_id, day_key)
);
CREATE TABLE IF NOT EXISTS presence (
  member_id TEXT PRIMARY KEY, session_day TEXT, active_since INTEGER, active_end_at INTEGER,
  ended_by_disconnect INTEGER NOT NULL DEFAULT 0, camera INTEGER NOT NULL DEFAULT 0, on_break INTEGER NOT NULL DEFAULT 0,
  status TEXT, break_started_at INTEGER, mic INTEGER NOT NULL DEFAULT 0, recorder_device TEXT, tracks TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS attempt (key TEXT PRIMARY KEY, count INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
${SHARING_SCHEMA}`;

const validName = (s: unknown): s is string => typeof s === 'string' && s.trim().length >= 1 && s.trim().length <= 30;
const validPin = (s: unknown): s is string => typeof s === 'string' && /^\d{4,8}$/.test(s);

const COMPANY_FRESH_MS = 5 * 60_000;

export class Room extends DurableObject<Env> {
  private sql: SqlStorage;
  /** "Who stayed with you" is the most expensive part of the room state, so it's reused for a few minutes. */
  private company = new Map<string, { at: number; list: CompanyInfo[] }>();

  private sharing: Sharing;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
    // Answer keep-alive pings without waking the room.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    // Rooms made before these columns existed.
    for (const [table, column, type] of [['view', 'paused_at_ms', 'INTEGER'], ['piece', 'source', 'TEXT'], ['piece', 'at', 'INTEGER'], ['line', 'source', 'TEXT']]) {
      if (!this.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`).some((c) => c.name === column)) {
        this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      }
    }
    this.sharing = new Sharing({
      env, one: (q, ...a) => this.one(q, ...a), all: (q, ...a) => this.all(q, ...a), run: (q, ...a) => { this.sql.exec(q, ...a); },
      now: () => this.now(), room: () => this.room(), isActive: (id) => this.presence(id).active_since !== null,
      storePiece: (id, p) => this.storePiece(id, p),
      deleteDay: (id, day) => this.deleteDay(id, day, false),
      syncStored: () => this.syncStored(this.room()!.room_id), broadcast: () => this.broadcast(), wakeAt: (ms) => this.wakeAt(ms),
    });
  }

  // ---------- small helpers ----------

  private one<T>(q: string, ...args: SqlStorageValue[]): T | null {
    return (this.sql.exec(q, ...args).toArray()[0] as T | undefined) ?? null;
  }
  private all<T>(q: string, ...args: SqlStorageValue[]): T[] {
    return this.sql.exec(q, ...args).toArray() as T[];
  }

  /** The clock. Tests may set it; production always uses the real time. */
  private now(): number {
    if (this.env.TEST_CLOCK === '1') {
      const row = this.one<{ v: string }>(`SELECT v FROM kv WHERE k = 'fake_now'`);
      if (row) return Number(row.v);
    }
    return Date.now();
  }

  /** Test-only: move the clock. Refused outside the test environment. */
  async setFakeNow(ms: number) {
    if (this.env.TEST_CLOCK !== '1') throw new Error('fake clock is only available in tests');
    this.sql.exec(`INSERT INTO kv (k, v) VALUES ('fake_now', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, String(ms));
  }

  private room(): RoomRow | null { return this.one<RoomRow>(`SELECT * FROM room WHERE key = 1`); }
  private today(room = this.room()!) { return dayKey(this.now(), room.timezone); }
  private touch() { this.sql.exec(`UPDATE room SET last_used_at = ? WHERE key = 1`, this.now()); }

  private roomInfo(r: RoomRow): RoomInfo {
    return { id: r.room_id, name: r.name, hasPassword: !!r.password_hash, language: r.language as Language, timezone: r.timezone };
  }
  private meOf(m: MemberRow): Me {
    return { id: m.id, name: m.name, isOwner: !!m.is_owner, language: (m.language as Language) ?? null };
  }

  private async auth(token: string | null | undefined): Promise<Auth | null> {
    if (!token || !this.room()) return null;
    const deviceHash = await sha256Hex(token);
    const member = this.one<MemberRow>(
      `SELECT m.* FROM device d JOIN member m ON m.id = d.member_id WHERE d.token_hash = ? AND m.removed_at IS NULL`, deviceHash);
    return member ? { member, deviceHash } : null;
  }

  private async newDevice(memberId: string) {
    const token = randomToken();
    this.sql.exec(`INSERT INTO device (token_hash, member_id, created_at) VALUES (?, ?, ?)`, await sha256Hex(token), memberId, this.now());
    return token;
  }

  // ---------- rooms, names and PINs ----------

  async create(input: { roomId: string; name: string; password?: string; timezone: string; language: string; creatorName: string; pin: string }) {
    if (this.room()) return fail('forbidden');
    if (!validName(input.name) || !validName(input.creatorName) || !validPin(input.pin)) return fail('bad_request');
    if (!isValidTimezone(input.timezone) || !LANGUAGES.includes(input.language as Language)) return fail('bad_request');
    if (input.password && input.password.length > 100) return fail('bad_request');
    const now = this.now();
    const passwordHash = input.password ? await hashSecret(input.password) : null;
    const pinHash = await hashSecret(input.pin);
    this.sql.exec(
      `INSERT INTO room (key, room_id, name, password_hash, timezone, language, created_at, last_used_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
      input.roomId, input.name.trim(), passwordHash, input.timezone, input.language, now, now);
    const memberId = randomHex(12);
    this.sql.exec(`INSERT INTO member (id, name, pin_hash, is_owner, created_at) VALUES (?, ?, ?, 1, ?)`,
      memberId, input.creatorName.trim(), pinHash, now);
    const token = await this.newDevice(memberId);
    await this.setDailyAlarm(nextDayStart(now, input.timezone));
    return { ok: true as const, token, me: this.meOf(this.one<MemberRow>(`SELECT * FROM member WHERE id = ?`, memberId)!) };
  }

  async info() {
    const r = this.room();
    return r ? this.roomInfo(r) : null;
  }

  async me(token: string | null) {
    const a = await this.auth(token);
    const r = this.room();
    if (!r) return fail('not_found');
    if (!a) return fail('unauthorized');
    return { ok: true as const, room: this.roomInfo(r), me: this.meOf(a.member) };
  }

  async join(input: { token?: string | null; name?: string; password?: string; pin?: string }) {
    const r = this.room();
    if (!r) return fail('not_found');
    const existing = await this.auth(input.token);
    if (existing && (!input.name || existing.member.name.toLowerCase() === input.name.trim().toLowerCase())) {
      this.touch();
      return { ok: true as const, me: this.meOf(existing.member) };
    }
    if (!validName(input.name)) return fail('name_required');
    const name = input.name.trim();
    if (r.password_hash && !(input.password && (await verifySecret(input.password, r.password_hash)))) return fail('password');

    const now = this.now();
    const member = this.one<MemberRow>(`SELECT * FROM member WHERE name = ?`, name);
    if (member?.removed_at) return fail('removed');

    if (!member) {
      if (!validPin(input.pin)) return fail('pin_required');
      const id = randomHex(12);
      this.sql.exec(`INSERT INTO member (id, name, pin_hash, created_at) VALUES (?, ?, ?, ?)`, id, name, await hashSecret(input.pin), now);
      this.touch();
      return { ok: true as const, token: await this.newDevice(id), me: this.meOf(this.one<MemberRow>(`SELECT * FROM member WHERE id = ?`, id)!) };
    }

    // The PIN was reset by the creator: whoever comes next with this name chooses a new one.
    if (!member.pin_hash) {
      if (!validPin(input.pin)) return fail('pin_required');
      this.sql.exec(`UPDATE member SET pin_hash = ? WHERE id = ?`, await hashSecret(input.pin), member.id);
      this.touch();
      return { ok: true as const, token: await this.newDevice(member.id), me: this.meOf(member) };
    }

    const key = `pin:${member.id}`;
    const att = this.one<{ count: number; locked_until: number }>(`SELECT count, locked_until FROM attempt WHERE key = ?`, key);
    if (att && att.locked_until > now) return fail('locked', att.locked_until - now);
    if (!input.pin) return fail('pin');
    if (!(await verifySecret(input.pin, member.pin_hash))) {
      const count = (att && att.locked_until <= now && att.locked_until !== 0 ? 0 : att?.count ?? 0) + 1;
      const lockedUntil = count >= PIN_MAX_TRIES ? now + PIN_LOCK_MS : 0;
      this.sql.exec(
        `INSERT INTO attempt (key, count, locked_until) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET count = excluded.count, locked_until = excluded.locked_until`,
        key, lockedUntil ? 0 : count, lockedUntil);
      return lockedUntil ? fail('locked', PIN_LOCK_MS) : fail('pin');
    }
    this.sql.exec(`DELETE FROM attempt WHERE key = ?`, key);
    this.touch();
    return { ok: true as const, token: await this.newDevice(member.id), me: this.meOf(member) };
  }

  async setLanguage(token: string | null, language: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    if (!LANGUAGES.includes(language as Language)) return fail('bad_request');
    this.sql.exec(`UPDATE member SET language = ? WHERE id = ?`, language, a.member.id);
    this.broadcast();
    return { ok: true as const };
  }

  // ---------- spending limits ----------

  private budget() {
    const ns = this.env.BUDGET as unknown as DurableObjectNamespace<Budget>;
    return ns.get(ns.idFromName('site'));
  }

  /** Tell the site-wide counter what this room really stores. */
  private async syncStored(roomId: string) {
    const { n } = this.one<{ n: number }>(`SELECT COALESCE(SUM(bytes), 0) AS n FROM piece`)!;
    await this.budget().setStored(roomId, n);
  }

  private setKv(k: string, v: string) {
    this.sql.exec(`INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v`, k, v);
  }

  /** Live video is set up, this room is on the owner's list, and this month's share isn't used up. */
  private liveEnabled() {
    if (!this.env.SFU_APP_ID || !this.env.SFU_APP_TOKEN) return false;
    const allowed = (this.env.LIVE_ROOMS ?? '').split(',').map((x) => x.trim());
    if (!allowed.includes('*') && !allowed.includes(this.room()!.room_id)) return false;
    return this.one<{ v: string }>(`SELECT v FROM kv WHERE k = 'live_off'`)?.v !== new Date().toISOString().slice(0, 7);
  }

  private async countLive(bytes: number) {
    const ok = await this.budget().addLive(bytes);
    if (ok || !this.liveEnabled()) return ok;
    this.setKv('live_off', new Date().toISOString().slice(0, 7));
    this.broadcast();
    return false;
  }

  async mayUseLive() {
    return this.liveEnabled() && this.countLive(0);
  }

  /** Add up live video as it's sent: everyone online receives everyone who is publishing. */
  private meterLive(except?: WebSocket) {
    if (!this.liveEnabled()) return;
    const now = this.now();
    const atts = this.ctx.getWebSockets().filter((w) => w !== except).map((w) => w.deserializeAttachment() as Attachment);
    const online = new Set(atts.map((a) => a.memberId)).size;
    const links = new Set(atts.filter((a) => a.state.tracks.video || a.state.tracks.audio).map((a) => a.memberId)).size * Math.max(0, online - 1);
    const row = this.one<{ v: string }>(`SELECT v FROM kv WHERE k = 'live_meter'`);
    const last = row ? (JSON.parse(row.v) as { at: number; links: number }) : { at: now, links: 0 };
    if (links === last.links && (links === 0 || now - last.at < LIVE_METER_MS)) return;
    this.setKv('live_meter', JSON.stringify({ at: now, links }));
    const bytes = (now - last.at) * last.links * LIVE_BYTES_PER_MS;
    if (bytes > 0) this.ctx.waitUntil(this.countLive(bytes));
  }

  // ---------- presence and active time ----------

  private presence(memberId: string): PresenceRow {
    return this.one<PresenceRow>(`SELECT * FROM presence WHERE member_id = ?`, memberId) ?? {
      member_id: memberId, session_day: null, active_since: null, active_end_at: null, ended_by_disconnect: 0,
      camera: 0, on_break: 0, status: null, break_started_at: null, mic: 0, recorder_device: null, tracks: '{}',
    };
  }

  private savePresence(p: PresenceRow) {
    this.sql.exec(
      `INSERT OR REPLACE INTO presence (member_id, session_day, active_since, active_end_at, ended_by_disconnect, camera, on_break, status, break_started_at, mic, recorder_device, tracks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.member_id, p.session_day, p.active_since, p.active_end_at, p.ended_by_disconnect, p.camera, p.on_break,
      p.status, p.break_started_at, p.mic, p.recorder_device, p.tracks);
  }

  private ensureDay(memberId: string, day: string, startedAt: number) {
    this.sql.exec(`INSERT OR IGNORE INTO study_day (member_id, day_key, started_at) VALUES (?, ?, ?)`, memberId, day, startedAt);
  }

  private addActive(memberId: string, day: string, ms: number) {
    if (ms > 0) this.sql.exec(`UPDATE study_day SET active_ms = active_ms + ? WHERE member_id = ? AND day_key = ?`, ms, memberId, day);
  }

  /** Whether the person's last session is still going (connected, or only just left). */
  private sessionContinues(p: PresenceRow, now: number) {
    if (!p.session_day) return false;
    if (p.active_since !== null) return true;
    if (p.active_end_at === null) return false;
    return now - p.active_end_at <= (p.ended_by_disconnect ? RECONNECT_GRACE_MS : SESSION_IDLE_MS);
  }

  /** The study day a person's viewing and recording count toward right now. */
  private viewerDay(memberId: string, now = this.now()) {
    const p = this.presence(memberId);
    return this.sessionContinues(p, now) || (p.session_day && this.online(memberId) && p.session_day === this.today())
      ? p.session_day! : this.today();
  }

  /** Total active time today (for the viewer's current day), including the stretch running now. */
  private activeNow(memberId: string, now = this.now()) {
    const p = this.presence(memberId);
    const day = this.viewerDay(memberId, now);
    const row = this.one<{ active_ms: number }>(`SELECT active_ms FROM study_day WHERE member_id = ? AND day_key = ?`, memberId, day);
    const running = p.active_since !== null && p.session_day === day ? now - p.active_since : 0;
    return { day, activeMs: (row?.active_ms ?? 0) + running, active: p.active_since !== null };
  }

  /**
   * Apply a presence change and keep active_ms right. Active means connected, camera on, not on break.
   * Active time is only written at transitions, so no per-second messages are needed.
   */
  private updatePresence(memberId: string, connected: boolean, s: SocketState, deviceHash?: string) {
    const now = this.now();
    const p = this.presence(memberId);
    const wasShown = !!(p.camera || p.on_break);
    const wasActive = p.active_since !== null;
    const willActive = connected && s.camera && !s.onBreak;

    if (wasActive && !willActive) {
      this.addActive(memberId, p.session_day!, now - p.active_since!);
      p.active_since = null;
      p.active_end_at = now;
      p.ended_by_disconnect = connected ? 0 : 1;
    } else if (!wasActive && willActive) {
      const gap = p.active_end_at === null ? Infinity : now - p.active_end_at;
      const continues = this.sessionContinues(p, now);
      if (!continues) {
        p.session_day = this.today();
        this.ensureDay(memberId, p.session_day, now);
      } else {
        this.ensureDay(memberId, p.session_day!, now);
        // A disconnect under 2 minutes still counts as studying.
        if (p.ended_by_disconnect && gap <= RECONNECT_GRACE_MS) this.addActive(memberId, p.session_day!, gap);
      }
      p.active_since = now;
      p.ended_by_disconnect = 0;
    }

    const onBreak = connected && s.onBreak;
    if (onBreak && !p.on_break) p.break_started_at = now;
    if (!onBreak) p.break_started_at = null;
    p.camera = connected && s.camera ? 1 : 0;
    p.on_break = onBreak ? 1 : 0;
    p.status = onBreak ? s.status : null;
    p.mic = connected && s.mic ? 1 : 0;
    p.tracks = JSON.stringify(connected ? s.tracks : {});
    if (connected && s.recorder && s.camera && deviceHash) p.recorder_device = deviceHash;
    this.savePresence(p);
    const shown = !!(p.camera || p.on_break);
    if (shown !== wasShown) {
      this.pauseViewsOf(memberId, shown, now);
      if (p.session_day) void this.sharing.tell(memberId, p.session_day, shown);
    }
  }

  /**
   * While a friend is live (or on a break) their tile replaces their recording, so that recording
   * stands still for everyone who was watching it, and continues from the same moment afterwards.
   */
  private pauseViewsOf(memberId: string, pause: boolean, now: number) {
    const today = this.today();
    const recordedToday = this.one(`SELECT 1 FROM study_day WHERE member_id = ? AND day_key = ? AND recorded_ms > 0`, memberId, today);
    for (const v of this.all<ViewRow>(`SELECT * FROM view WHERE member_id = ? AND hidden = 0`, memberId)) {
      const active = this.activeNow(v.viewer_id, now);
      if (active.day !== v.viewer_day) continue;
      let base = v.base_active_ms;
      let pausedAt = v.paused_at_ms;
      if (pause) {
        // An older day you added yourself stays on screen next to the live video.
        if (pausedAt !== null || (v.added && v.day_key !== today)) continue;
        pausedAt = active.activeMs;
      } else {
        // An older day comes back only if there is nothing from today to show instead.
        if (pausedAt === null || (v.day_key !== today && recordedToday)) continue;
        base += active.activeMs - pausedAt;
        pausedAt = null;
      }
      this.sql.exec(`UPDATE view SET base_active_ms = ?, paused_at_ms = ? WHERE viewer_id = ? AND viewer_day = ? AND member_id = ? AND day_key = ?`,
        base, pausedAt, v.viewer_id, v.viewer_day, v.member_id, v.day_key);
    }
  }

  /**
   * A recording that had ended at `endMs` just got longer. Whoever had seen all of it and studied on
   * continues from there. Otherwise the new part would count as seen, and they'd only get its last picture.
   */
  private holdAtEnd(memberId: string, day: string, endMs: number) {
    for (const v of this.all<ViewRow>(`SELECT * FROM view WHERE member_id = ? AND day_key = ?`, memberId, day)) {
      const active = this.activeNow(v.viewer_id, this.now());
      const past = unlockedMs(active.activeMs, v.base_active_ms, v.paused_at_ms) - endMs;
      if (active.day !== v.viewer_day || past <= 0) continue;
      this.sql.exec(`UPDATE view SET base_active_ms = base_active_ms + ? WHERE viewer_id = ? AND viewer_day = ? AND member_id = ? AND day_key = ?`,
        past, v.viewer_id, v.viewer_day, memberId, day);
    }
  }

  private online(memberId: string) {
    return this.ctx.getWebSockets(memberId).length > 0;
  }

  /** A person may have several tabs open; the one with the camera on speaks for them. */
  private aggregate(memberId: string, except?: WebSocket) {
    const sockets = this.ctx.getWebSockets(memberId).filter((w) => w !== except);
    const atts = sockets.map((w) => w.deserializeAttachment() as Attachment);
    const lead = atts.find((a) => a.state.recorder && a.state.camera) ?? atts.find((a) => a.state.camera) ?? atts[0];
    return { connected: sockets.length > 0, state: lead?.state ?? IDLE_STATE, deviceHash: lead?.deviceHash };
  }

  private refreshPresence(memberId: string, except?: WebSocket) {
    const agg = this.aggregate(memberId, except);
    this.updatePresence(memberId, agg.connected, agg.state, agg.deviceHash);
  }

  // ---------- WebSocket ----------

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const a = await this.auth(cookieToken(request));
    if (!a) return new Response('unauthorized', { status: 401 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];

    const othersOnline = new Set(this.ctx.getWebSockets().map((w) => (w.deserializeAttachment() as Attachment).memberId));
    othersOnline.delete(a.member.id);
    if (othersOnline.size >= MAX_LIVE) {
      server.accept();
      server.send(JSON.stringify({ t: 'full' }));
      server.close(4001, 'full');
      return new Response(null, { status: 101, webSocket: client });
    }

    this.ctx.acceptWebSocket(server, [a.member.id]);
    server.serializeAttachment({ memberId: a.member.id, deviceHash: a.deviceHash, state: IDLE_STATE } satisfies Attachment);
    this.touch();
    this.company.delete(a.member.id); // always up to date when you open the room
    this.refreshPresence(a.member.id);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const att = ws.deserializeAttachment() as Attachment;
    const member = this.one<MemberRow>(`SELECT * FROM member WHERE id = ? AND removed_at IS NULL`, att.memberId);
    if (!member || !this.one(`SELECT 1 FROM device WHERE token_hash = ?`, att.deviceHash)) {
      ws.close(4003, 'signed out');
      return;
    }
    let msg: ClientMessage;
    try { msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { return; }
    if (msg.t === 'ping') { ws.send(JSON.stringify({ t: 'pong' })); return; }
    if (msg.t !== 'state') return;
    const state: SocketState = {
      camera: !!msg.camera,
      onBreak: !!msg.onBreak,
      status: BREAK_STATUSES.includes(msg.status as BreakStatus) ? msg.status : null,
      mic: !!msg.mic,
      drifted: !!msg.drifted,
      driftedTo: msg.drifted ? sanitizeNames(msg.driftedTo) : [],
      recorder: !!msg.recorder,
      tracks: sanitizeTracks(msg.tracks),
    };
    ws.serializeAttachment({ ...att, state } satisfies Attachment);
    this.refreshPresence(att.memberId);
    this.broadcast();
  }

  async webSocketClose(ws: WebSocket) { this.onSocketGone(ws); }
  async webSocketError(ws: WebSocket) { this.onSocketGone(ws); }

  private onSocketGone(ws: WebSocket) {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || !this.room()) return;
    this.refreshPresence(att.memberId, ws);
    this.broadcast(ws);
  }

  private broadcast(except?: WebSocket) {
    if (!this.room()) return;
    this.meterLive(except);
    for (const ws of this.ctx.getWebSockets()) this.sendState(ws, except);
  }

  private sendState(ws: WebSocket, except?: WebSocket) {
    if (ws !== except) {
      const att = ws.deserializeAttachment() as Attachment;
      try {
        const state = this.buildState(att.memberId, att.deviceHash, except);
        if (state) ws.send(JSON.stringify(state));
      } catch { /* the socket is closing */ }
    }
  }

  /** Everything one person's page needs, computed for them. */
  buildState(viewerId: string, deviceHash: string, except?: WebSocket): RoomState | null {
    const r = this.room();
    const viewer = this.one<MemberRow>(`SELECT * FROM member WHERE id = ? AND removed_at IS NULL`, viewerId);
    if (!r || !viewer) return null;
    const now = this.now();
    const today = this.today(r);
    const members = this.all<MemberRow>(`SELECT * FROM member WHERE removed_at IS NULL ORDER BY created_at`);
    const days = this.all<DayRow>(`SELECT * FROM study_day`);
    const isOnline = (id: string) => this.ctx.getWebSockets(id).some((w) => w !== except);

    const memberStates: MemberState[] = members.map((m) => {
      const p = this.presence(m.id);
      const online = isOnline(m.id);
      // Kept with the connection, never stored. Only while they're studying: a break is theirs.
      const live = p.active_since !== null ? this.aggregate(m.id, except).state : IDLE_STATE;
      const todayRow = days.find((d) => d.member_id === m.id && d.day_key === (this.sessionContinues(p, now) ? p.session_day : today));
      return {
        id: m.id, name: m.name, isOwner: !!m.is_owner, online,
        camera: online && !!p.camera, onBreak: online && !!p.on_break, status: (p.status as BreakStatus) ?? null,
        breakStartedAt: p.break_started_at, mic: online && !!p.mic,
        drifted: !!live.drifted, driftedTo: live.driftedTo ?? [],
        tracks: online ? JSON.parse(p.tracks) : {},
        todayRank: todayRow?.rank ?? null, todayRecordedMs: todayRow?.recorded_ms ?? 0,
      };
    });

    const active = this.activeNow(viewerId, now);
    const views = this.all<{ member_id: string; day_key: string; added: number; hidden: number }>(
      `SELECT member_id, day_key, added, hidden FROM view WHERE viewer_id = ? AND viewer_day = ?`, viewerId, active.day);
    const memberIds = new Set(members.map((m) => m.id));
    const keptDays = days.filter((d) => memberIds.has(d.member_id));
    const tiles = applyViews(
      defaultTiles(viewerId, today,
        keptDays.map((d) => ({ memberId: d.member_id, dayKey: d.day_key, recordedMs: d.recorded_ms, startedAt: d.started_at })),
        memberStates.map((m) => ({ memberId: m.id, live: m.online && m.camera && !m.onBreak, onBreak: m.online && m.onBreak }))),
      views.map((v) => ({ memberId: v.member_id, dayKey: v.day_key, added: !!v.added, hidden: !!v.hidden })),
      today,
    ).filter((t: Tile) => t.kind !== 'reel' || keptDays.some((d) => d.member_id === t.memberId && d.day_key === t.dayKey && d.recorded_ms > 0));

    const recordings: RecordingInfo[] = keptDays
      .filter((d) => d.member_id !== viewerId && d.recorded_ms >= MIN_DAY_MS)
      .sort((a, b) => (a.day_key === b.day_key ? b.started_at - a.started_at : a.day_key < b.day_key ? 1 : -1))
      .map((d) => ({ memberId: d.member_id, dayKey: d.day_key, recordedMs: d.recorded_ms, startedAt: d.started_at }));

    const myDay = days.find((d) => d.member_id === viewerId && d.day_key === active.day);
    const p = this.presence(viewerId);
    return {
      t: 'state', now, today, room: this.roomInfo(r),
      me: {
        ...this.meOf(viewer), sessionDay: active.day, activeMs: active.activeMs, active: active.active,
        rank: myDay?.rank ?? null, recordedMs: myDay?.recorded_ms ?? 0, isRecorder: p.recorder_device === deviceHash,
        company: this.companyOf(viewerId, now),
      },
      members: memberStates, tiles, recordings,
      liveEnabled: this.liveEnabled(),
    };
  }

  // ---------- recording ----------

  async putPiece(input: { token: string | null; pieceId: string; dayKey: string; durationMs: number; ageMs: number; codec: string; body: ArrayBuffer }) {
    const a = await this.auth(input.token);
    if (!a) return fail('unauthorized');
    if (!/^[\w-]{8,64}$/.test(input.pieceId) || !/^\d{4}-\d{2}-\d{2}$/.test(input.dayKey)) return fail('bad_request');
    if (!CODECS.includes(input.codec as Codec)) return fail('bad_request');
    if (!(input.durationMs > 0 && input.durationMs <= PIECE_MAX_MS)) return fail('bad_request');
    if (input.body.byteLength === 0) return fail('bad_request');
    if (input.body.byteLength > PIECE_MAX_BYTES) return fail('too_large');

    const dup = this.one<PieceRow>(`SELECT * FROM piece WHERE id = ?`, input.pieceId);
    if (dup) return dup.member_id === a.member.id ? { ok: true as const, startMs: dup.start_ms } : fail('forbidden');

    if (this.presence(a.member.id).recorder_device !== a.deviceHash) return fail('not_recorder');
    const stored = await this.storePiece(a.member.id, {
      pieceId: input.pieceId, dayKey: input.dayKey, durationMs: input.durationMs, codec: input.codec, body: input.body, source: null,
      // How long ago it began, rather than when: nobody's clock has to be right.
      at: this.now() - Math.max(input.durationMs, Number.isFinite(input.ageMs) ? input.ageMs : 0),
    });
    if (stored.ok) this.sharing.pieceStored(a.member.id, input.pieceId, input.dayKey);
    return stored;
  }

  /** Put one piece at the end of a person's day, whether recorded here or copied from another room. */
  private async storePiece(memberId: string, input: NewPiece): Promise<{ ok: true; startMs: number } | Fail> {
    const r = this.room()!;
    const dup = this.one<PieceRow>(`SELECT * FROM piece WHERE id = ?`, input.pieceId);
    if (dup) return dup.member_id === memberId ? { ok: true, startMs: dup.start_ms } : fail('forbidden');
    const check = () => {
      const day = this.one<DayRow>(`SELECT * FROM study_day WHERE member_id = ? AND day_key = ?`, memberId, input.dayKey);
      if (!day) return fail('bad_request');
      const after = day.recorded_ms + input.durationMs;
      if (after > DAY_MAX_RECORDED_MS || after > this.now() - day.started_at + RECORDED_SLACK_MS) return fail('limit');
      return day;
    };
    const pre = check();
    if ('ok' in pre) return pre;

    const key = `rooms/${r.room_id}/${memberId}/${input.dayKey}/${input.pieceId}.mp4`;
    if (!(await this.budget().reserveUpload(r.room_id, input.body.byteLength))) return fail('budget');
    try {
      await this.env.VIDEOS.put(key, input.body, {
        httpMetadata: { contentType: 'video/mp4' },
      });
    } catch (e) {
      await this.syncStored(r.room_id);
      throw e;
    }

    // Everything below runs without awaiting, so concurrent uploads can't interleave.
    const again = this.one<PieceRow>(`SELECT * FROM piece WHERE id = ?`, input.pieceId);
    if (again) return { ok: true as const, startMs: again.start_ms };
    const day = check();
    if ('ok' in day) {
      // Never leave a file behind that no row knows about: it would cost space unseen.
      await this.env.VIDEOS.delete(key);
      await this.syncStored(r.room_id);
      return day;
    }
    const startMs = day.recorded_ms;
    const recorded = startMs + input.durationMs;
    this.sql.exec(`INSERT INTO piece (id, member_id, day_key, start_ms, duration_ms, r2_key, codec, bytes, source, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.pieceId, memberId, input.dayKey, startMs, input.durationMs, key, input.codec, input.body.byteLength, input.source, Math.round(Math.max(input.at, day.started_at)));
    this.holdAtEnd(memberId, input.dayKey, startMs);
    let rank = day.rank;
    if (rank === null && recorded >= MIN_DAY_MS) {
      rank = nextRank(this.all<{ rank: number | null }>(`SELECT rank FROM study_day WHERE day_key = ?`, input.dayKey).map((x) => x.rank));
    }
    this.sql.exec(`UPDATE study_day SET recorded_ms = ?, rank = ? WHERE member_id = ? AND day_key = ?`, recorded, rank, memberId, input.dayKey);
    this.touch();
    // Every minute of everyone's studying ends here, so tell the others only when it changes what they
    // see: a new rank, or a recording long enough to be listed. Its owner needs the new length each time.
    if (rank !== day.rank || (startMs < MIN_DAY_MS && recorded >= MIN_DAY_MS)) this.broadcast();
    else {
      this.meterLive();
      for (const ws of this.ctx.getWebSockets(memberId)) this.sendState(ws);
    }
    return { ok: true as const, startMs };
  }

  /**
   * A recording is finished once its owner has stopped (not just paused for a break) for 2 minutes,
   * which leaves time for a reconnect and for the last piece to upload. Studying again later that
   * day simply makes it longer.
   */
  private isFinished(memberId: string, day: string, now: number) {
    if (this.sharing.stillGoing(memberId, day, now)) return false;
    const p = this.presence(memberId);
    if (p.session_day !== day) return true;
    if (p.active_since !== null || p.on_break) return false;
    return p.active_end_at === null || now - p.active_end_at > RECONNECT_GRACE_MS;
  }

  /** Who studied with this person's recordings, and for how long. */
  private companyOf(memberId: string, now: number): CompanyInfo[] {
    const known = this.company.get(memberId);
    if (known && Math.abs(now - known.at) < COMPANY_FRESH_MS) return known.list;
    const list = this.readCompany(memberId, now);
    this.company.set(memberId, { at: now, list });
    return list;
  }

  private readCompany(memberId: string, now: number): CompanyInfo[] {
    const rows = this.all<ViewRow & { name: string; recorded_ms: number; viewer_active_ms: number }>(
      `SELECT v.*, m.name, d.recorded_ms, vd.active_ms AS viewer_active_ms FROM view v
       JOIN member m ON m.id = v.viewer_id AND m.removed_at IS NULL
       JOIN study_day d ON d.member_id = v.member_id AND d.day_key = v.day_key
       JOIN study_day vd ON vd.member_id = v.viewer_id AND vd.day_key = v.viewer_day
       WHERE v.member_id = ? ORDER BY v.viewer_day DESC, v.day_key DESC LIMIT 50`, memberId);
    return rows.map((v) => {
      const active = this.activeNow(v.viewer_id, now);
      const unlocked = unlockedMs(active.day === v.viewer_day ? active.activeMs : v.viewer_active_ms, v.base_active_ms, v.paused_at_ms);
      return {
        viewerId: v.viewer_id, name: v.name, viewerDay: v.viewer_day, dayKey: v.day_key,
        watchedMs: Math.min(unlocked, v.recorded_ms),
        stayedToEnd: v.recorded_ms > 0 && unlocked >= v.recorded_ms && this.isFinished(memberId, v.day_key, now),
      };
    }).filter((c) => c.watchedMs >= MIN_DAY_MS);
  }

  private viewFor(viewerId: string, memberId: string, day: string) {
    const now = this.now();
    const active = this.activeNow(viewerId, now);
    let view = this.one<{ base_active_ms: number; paused_at_ms: number | null }>(
      `SELECT base_active_ms, paused_at_ms FROM view WHERE viewer_id = ? AND viewer_day = ? AND member_id = ? AND day_key = ?`,
      viewerId, active.day, memberId, day);
    if (!view) {
      this.sql.exec(`INSERT INTO view (viewer_id, viewer_day, member_id, day_key, base_active_ms) VALUES (?, ?, ?, ?, ?)`,
        viewerId, active.day, memberId, day, active.activeMs);
      view = { base_active_ms: active.activeMs, paused_at_ms: null };
    }
    return { unlocked: unlockedMs(active.activeMs, view.base_active_ms, view.paused_at_ms), now };
  }

  private piecesOf(memberId: string, day: string) {
    return this.all<PieceRow>(`SELECT * FROM piece WHERE member_id = ? AND day_key = ? ORDER BY start_ms`, memberId, day)
      .map((p) => ({ ...p, id: p.id, startMs: p.start_ms, durationMs: p.duration_ms }));
  }

  /**
   * Only the pieces this viewer could receive now, plus the last one, which decides where the recording
   * ends. Reading all 600 pieces of a 10-hour day on every request would use up the free daily reads.
   */
  private piecesNear(memberId: string, day: string, fromMs: number, toMs: number) {
    return this.all<PieceRow>(
      `SELECT * FROM piece WHERE member_id = ?1 AND day_key = ?2 AND start_ms >= ?3 AND start_ms <= ?4
       UNION SELECT * FROM (SELECT * FROM piece WHERE member_id = ?1 AND day_key = ?2 ORDER BY start_ms DESC LIMIT 1)`,
      memberId, day, fromMs, toMs).map((p) => ({ ...p, id: p.id, startMs: p.start_ms, durationMs: p.duration_ms }));
  }

  private withLines(memberId: string, day: string, pieces: ReturnType<Room['piecesOf']>): ReleasedPiece[] {
    if (!pieces.length) return [];
    const from = pieces[0].startMs;
    const to = pieces[pieces.length - 1].startMs + pieces[pieces.length - 1].durationMs;
    const lines = this.all<{ id: number; at_ms: number; text: string }>(
      `SELECT id, at_ms, text FROM line WHERE member_id = ? AND day_key = ? AND at_ms >= ? AND at_ms < ? ORDER BY at_ms`, memberId, day, from, to);
    return pieces.map((p) => ({
      id: p.id, startMs: p.startMs, durationMs: p.durationMs, codec: p.codec as Codec,
      lines: lines.filter((l) => l.at_ms >= p.startMs && l.at_ms < p.startMs + p.durationMs).map((l) => ({ id: l.id, atMs: l.at_ms, text: l.text })),
    }));
  }

  /** The pieces of a recording this viewer has unlocked, from `fromMs` on. Locked pieces are simply absent. */
  async next(input: { token: string | null; memberId: string; dayKey: string; fromMs: number }): Promise<{ ok: true; data: NextResponse } | Fail> {
    const a = await this.auth(input.token);
    if (!a) return fail('unauthorized');
    if (input.memberId === a.member.id) {
      return { ok: true, data: { pieces: this.withLines(input.memberId, input.dayKey, this.piecesOf(input.memberId, input.dayKey).filter((p) => p.startMs >= (input.fromMs || 0))), end: false, unlockedMs: 0 } };
    }
    if (!this.one(`SELECT 1 FROM member WHERE id = ? AND removed_at IS NULL`, input.memberId)) {
      return { ok: true, data: { pieces: [], end: false, unlockedMs: 0 } };
    }
    const { unlocked, now } = this.viewFor(a.member.id, input.memberId, input.dayKey);
    const pieces = this.piecesNear(input.memberId, input.dayKey, input.fromMs || 0, unlocked + LOOKAHEAD_MS);
    const { released, end } = releasePieces(pieces, unlocked, this.isFinished(input.memberId, input.dayKey, now), input.fromMs || 0);
    return { ok: true, data: { pieces: this.withLines(input.memberId, input.dayKey, released), end, unlockedMs: unlocked } };
  }

  /** Video bytes of one piece, only once it is released to this viewer. */
  async getPiece(input: { token: string | null; pieceId: string }): Promise<{ ok: true; body: ArrayBuffer; codec: string } | Fail> {
    const piece = this.one<PieceRow>(`SELECT * FROM piece WHERE id = ?`, input.pieceId);
    const r = this.room();
    if (!r) return fail('not_yet');
    let allowed = false;
    if (piece && r.demo) allowed = true;
    else if (piece) {
      const a = await this.auth(input.token);
      if (!a) return fail('unauthorized');
      if (piece.member_id === a.member.id) allowed = true;
      else if (this.one(`SELECT 1 FROM member WHERE id = ? AND removed_at IS NULL`, piece.member_id)) {
        const { unlocked, now } = this.viewFor(a.member.id, piece.member_id, piece.day_key);
        const { released } = releasePieces(this.piecesNear(piece.member_id, piece.day_key, piece.start_ms, piece.start_ms), unlocked, this.isFinished(piece.member_id, piece.day_key, now));
        allowed = released.some((p) => p.id === piece.id);
      }
    }
    if (!piece || !allowed) return fail('not_yet');
    const obj = await this.env.VIDEOS.get(piece.r2_key);
    if (!obj) return fail('not_yet');
    return { ok: true, body: await obj.arrayBuffer(), codec: piece.codec };
  }

  /** Your own pieces of a day, for the timelapse download. */
  async myPieces(token: string | null, day: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    return { ok: true as const, pieces: this.piecesOf(a.member.id, day).map((p) => ({ id: p.id, startMs: p.startMs, durationMs: p.durationMs, codec: p.codec })) };
  }

  // ---------- our days: everyone together ----------

  /** A day is over at 4am, and for someone who studied on past it, once they stop. Until then it stays locked. */
  private overDays(day?: string) {
    const now = this.now(), today = this.today();
    return this.all<{ member_id: string; name: string; day_key: string; recorded_ms: number; started_at: number }>(
      `SELECT d.member_id, m.name, d.day_key, d.recorded_ms, d.started_at FROM study_day d JOIN member m ON m.id = d.member_id AND m.removed_at IS NULL
       WHERE d.day_key < ?1 AND d.recorded_ms >= ?2 AND (?3 IS NULL OR d.day_key = ?3) ORDER BY d.day_key DESC, d.started_at`, today, MIN_DAY_MS, day ?? null)
      .filter((d) => this.isFinished(d.member_id, d.day_key, now));
  }

  async days(token: string | null): Promise<{ ok: true; days: PastDay[] } | Fail> {
    if (!(await this.auth(token))) return fail('unauthorized');
    const days: PastDay[] = [];
    for (const d of this.overDays()) {
      if (days.at(-1)?.dayKey !== d.day_key) days.push({ dayKey: d.day_key, people: [] });
      days.at(-1)!.people.push({ id: d.member_id, name: d.name, recordedMs: d.recorded_ms });
    }
    return { ok: true, days };
  }

  async minutesOf(token: string | null, day: string): Promise<{ ok: true; day: PastMinutes } | Fail> {
    if (!(await this.auth(token))) return fail('unauthorized');
    return { ok: true, day: { dayKey: day, people: this.overDays(day).map((d) => ({
      id: d.member_id, name: d.name,
      minutes: this.all<{ id: string; at: number | null; start_ms: number; duration_ms: number }>(
        `SELECT id, at, start_ms, duration_ms FROM piece WHERE member_id = ? AND day_key = ? ORDER BY start_ms`, d.member_id, day)
        .map((p): [string, number, number] => [p.id, p.at ?? d.started_at + p.start_ms, p.duration_ms]),
    })) } };
  }

  /** The first picture of each of these minutes, in the order asked for. */
  async stills(token: string | null, day: string, ids: string[]): Promise<{ ok: true; body: Uint8Array } | Fail> {
    if (!(await this.auth(token))) return fail('unauthorized');
    if (!ids.length || ids.length > STILLS_PER_REQUEST) return fail('bad_request');
    const over = new Set(this.overDays(day).map((d) => d.member_id));
    const keys = ids.map((id) => this.one<PieceRow>(`SELECT * FROM piece WHERE id = ? AND day_key = ?`, id, day)).map((p) => (p && over.has(p.member_id) ? p.r2_key : null));
    const n = keys.filter(Boolean).length;
    if (n && !(await this.budget().reserveStills(n))) return fail('budget');
    const read = async (key: string, length: number) => {
      const file = await this.env.VIDEOS.get(key, { range: { offset: 0, length } });
      return file && new Uint8Array(await file.arrayBuffer());
    };
    return { ok: true, body: packStills(await Promise.all(keys.map(async (key) => {
      const start = key && (await read(key, STILL_READ_BYTES));
      const need = start && stillBytes(start);
      if (!need) return null;
      return need <= start.byteLength ? start.subarray(0, need) : read(key, need);
    }))) };
  }

  async deleteReel(token: string | null, memberId: string, day: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    if (a.member.id !== memberId) return fail('forbidden');
    // Copies first: if another room can't be reached, nothing is deleted here and you can try again.
    await this.sharing.takeBack(memberId, day);
    await this.deleteDay(memberId, day, false);
    this.broadcast();
    return { ok: true as const };
  }

  private async deleteDay(memberId: string, day: string, dropRow: boolean) {
    const keys = this.all<{ r2_key: string }>(`SELECT r2_key FROM piece WHERE member_id = ? AND day_key = ?`, memberId, day).map((x) => x.r2_key);
    for (let i = 0; i < keys.length; i += 1000) await this.env.VIDEOS.delete(keys.slice(i, i + 1000));
    this.sql.exec(`DELETE FROM piece WHERE member_id = ? AND day_key = ?`, memberId, day);
    this.sql.exec(`DELETE FROM line WHERE member_id = ? AND day_key = ?`, memberId, day);
    this.sharing.dayGone(memberId, day);
    if (dropRow) {
      this.sql.exec(`DELETE FROM study_day WHERE member_id = ? AND day_key = ?`, memberId, day);
      this.sql.exec(`DELETE FROM view WHERE member_id = ? AND day_key = ?`, memberId, day);
    } else {
      // The rank badge never changes that day, so the row stays; only the recording goes.
      this.sql.exec(`UPDATE study_day SET recorded_ms = 0 WHERE member_id = ? AND day_key = ?`, memberId, day);
    }
    await this.syncStored(this.room()!.room_id);
  }

  // ---------- views ----------

  async setView(token: string | null, memberId: string, day: string, action: 'add' | 'remove') {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !['add', 'remove'].includes(action)) return fail('bad_request');
    const active = this.activeNow(a.member.id);
    const owner = this.presence(memberId);
    const live = !!(owner.camera || owner.on_break);
    const old = this.one<ViewRow>(`SELECT * FROM view WHERE viewer_id = ? AND viewer_day = ? AND member_id = ? AND day_key = ?`,
      a.member.id, active.day, memberId, day);
    // Adding starts at minute 0, unless it is already in your view: then it continues where it was.
    const keep = old && !(action === 'add' && old.hidden);
    const unlocked = keep ? unlockedMs(active.activeMs, old.base_active_ms, old.paused_at_ms) : 0;
    // A removed recording stands still, and so does today's recording of someone who is live.
    const paused = action === 'remove' || (live && day === this.today());
    this.sql.exec(
      `INSERT OR REPLACE INTO view (viewer_id, viewer_day, member_id, day_key, base_active_ms, paused_at_ms, added, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      a.member.id, active.day, memberId, day, active.activeMs - unlocked, paused ? active.activeMs : null,
      action === 'add' ? 1 : 0, action === 'remove' ? 1 : 0);
    this.broadcast();
    return { ok: true as const };
  }

  // ---------- subtitles ----------

  async speech(input: { token: string | null; dayKey: string; atMs: number; durationMs: number; audio: ArrayBuffer; words?: string }) {
    const a = await this.auth(input.token);
    if (!a) return fail('unauthorized');
    if (!(input.durationMs > 0 && input.durationMs <= SPEECH_MAX_CLIP_MS + 1000) || !(input.atMs >= 0)) return fail('bad_request');
    if (input.audio.byteLength > PIECE_MAX_BYTES) return fail('too_large');
    const day = this.one<DayRow>(`SELECT * FROM study_day WHERE member_id = ? AND day_key = ?`, a.member.id, input.dayKey);
    if (!day) return fail('bad_request');
    if (day.speech_ms + input.durationMs > SPEECH_MAX_MS_PER_DAY) return fail('limit');
    const words = parseWords(input.words ?? '');
    const hint = promptOf(words);
    if (!(await this.budget().reserveSpeech(input.durationMs * (hint ? 2 : 1)))) return fail('budget');
    const language = (a.member.language ?? this.room()!.language) as Language;
    const [heard, hinted] = await Promise.all([
      this.transcribe(input.audio, language, input.durationMs),
      hint ? this.transcribe(input.audio, language, input.durationMs, hint).catch(() => undefined) : undefined,
    ]);
    const text = toSubtitle(heard, words, hinted).slice(0, LINE_MAX_CHARS);
    // The audio is never stored: only the text survives this call.
    this.sql.exec(`UPDATE study_day SET speech_ms = speech_ms + ? WHERE member_id = ? AND day_key = ?`, input.durationMs, a.member.id, input.dayKey);
    if (!text) return { ok: true as const, line: null };
    const row = this.one<{ id: number }>(`INSERT INTO line (member_id, day_key, at_ms, text) VALUES (?, ?, ?, ?) RETURNING id`,
      a.member.id, input.dayKey, Math.round(input.atMs), text);
    this.sharing.lineStored(a.member.id, row!.id, input.dayKey);
    return { ok: true as const, line: { id: row!.id, atMs: Math.round(input.atMs), text } };
  }

  private async transcribe(audio: ArrayBuffer, language: Language, durationMs: number, hint?: string): Promise<Transcript> {
    if (this.env.FAKE_AI === '1') return { text: `(test) ${Math.round(durationMs / 1000)}s of speech` };
    let bin = '';
    const bytes = new Uint8Array(audio);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    // The filter matters most: without it, typing or a fan becomes "subscribe to the channel".
    return ((await this.env.AI.run('@cf/openai/whisper-large-v3-turbo' as never, {
      audio: btoa(bin), language, vad_filter: true, condition_on_previous_text: false, initial_prompt: hint,
    } as never)) ?? {}) as Transcript;
  }

  async myLines(token: string | null, day: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    return { ok: true as const, lines: this.all<{ id: number; at_ms: number; text: string }>(
      `SELECT id, at_ms, text FROM line WHERE member_id = ? AND day_key = ? ORDER BY at_ms`, a.member.id, day)
      .map((l) => ({ id: l.id, atMs: l.at_ms, text: l.text })) };
  }

  async editLine(token: string | null, lineId: number, text: unknown) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    if (typeof text !== 'string' || !text.trim() || text.trim().length > LINE_MAX_CHARS) return fail('bad_request');
    const line = this.one<{ member_id: string }>(`SELECT member_id FROM line WHERE id = ?`, lineId);
    if (!line || line.member_id !== a.member.id) return fail('forbidden');
    this.sql.exec(`UPDATE line SET text = ? WHERE id = ?`, text.trim(), lineId);
    this.sharing.lineEdited(lineId);
    return { ok: true as const, text: text.trim() };
  }

  async deleteLine(token: string | null, lineId: number) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    const line = this.one<{ member_id: string; day_key: string }>(`SELECT member_id, day_key FROM line WHERE id = ?`, lineId);
    if (!line || line.member_id !== a.member.id) return fail('forbidden');
    await this.sharing.takeBackLine(a.member.id, lineId, line.day_key);
    this.sql.exec(`DELETE FROM line WHERE id = ?`, lineId);
    return { ok: true as const };
  }

  // ---------- sharing with your other rooms (see sharing.ts) ----------

  async shareTicket(token: string | null) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    return { ok: true as const, ticket: await this.sharing.ticket(a.member.id) };
  }

  async shares(token: string | null, day: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    return { ok: true as const, shares: this.sharing.list(a.member.id, day) };
  }

  async setShare(token: string | null, target: string, on: boolean, subtitles: boolean, ticket?: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    const p = this.presence(a.member.id);
    return this.sharing.set(a.member.id, target, on, subtitles, p.session_day ? { day: p.session_day, going: !!(p.camera || p.on_break) } : null, ticket);
  }

  async sendDay(token: string | null, target: string, day: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    return this.sharing.sendDay(a.member.id, target, day);
  }

  async takeBack(token: string | null, target: string, day: string) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    await this.sharing.takeBack(a.member.id, day, target);
    return { ok: true as const };
  }

  // Called by other rooms only; no web address leads here.
  async claimShare(key: string, sourceRoom: string) { return this.room() ? this.sharing.claim(key, sourceRoom) : fail('not_found'); }
  async putShared(key: string, p: SharedPiece) { return this.sharing.put(key, p); }
  async putSharedLine(key: string, l: SharedLine) { await this.sharing.putLine(key, l); }
  async sharedStatus(key: string, startedAt: number, going: boolean) { await this.sharing.status(key, startedAt, going); }
  async deleteShared(key: string, sourceDay: string) { await this.sharing.deleteCopies(key, sourceDay); }
  async deleteSharedLine(key: string, sourceDay: string, lineId: number) { await this.sharing.deleteLine(key, sourceDay, lineId); }

  /** For tests: wait for copies to arrive. */
  async sharingSettled() { await this.sharing.settled(); }

  // ---------- creator controls ----------

  async admin(token: string | null, action: 'reset-pin' | 'remove' | 'delete-room' | 'demo', arg?: string | boolean) {
    const a = await this.auth(token);
    if (!a) return fail('unauthorized');
    if (!a.member.is_owner) return fail('forbidden');
    if (action === 'delete-room') { await this.deleteEverything('deleted'); return { ok: true as const }; }
    if (action === 'demo') {
      this.sql.exec(`UPDATE room SET demo = ? WHERE key = 1`, arg ? 1 : 0);
      return { ok: true as const };
    }
    const target = this.one<MemberRow>(`SELECT * FROM member WHERE id = ? AND removed_at IS NULL`, String(arg));
    if (!target) return fail('not_found');
    if (target.id === a.member.id) return fail('forbidden');
    this.sql.exec(`DELETE FROM device WHERE member_id = ?`, target.id);
    this.sharing.memberGone(target.id);
    if (action === 'reset-pin') this.sql.exec(`UPDATE member SET pin_hash = NULL WHERE id = ?`, target.id);
    if (action === 'remove') this.sql.exec(`UPDATE member SET removed_at = ? WHERE id = ?`, this.now(), target.id);
    for (const ws of this.ctx.getWebSockets(target.id)) {
      try { ws.send(JSON.stringify({ t: 'removed' })); ws.close(4003, action); } catch { /* already closed */ }
    }
    this.updatePresence(target.id, false, IDLE_STATE);
    this.broadcast();
    return { ok: true as const };
  }

  // ---------- demo room ----------

  async demo() {
    const r = this.room();
    if (!r || !r.demo) return fail('not_found');
    const members = this.all<{ id: string; name: string }>(`SELECT id, name FROM member WHERE removed_at IS NULL`);
    const days = this.all<DayRow>(`SELECT * FROM study_day WHERE recorded_ms >= ? ORDER BY day_key DESC`, MIN_DAY_MS);
    return {
      ok: true as const, room: this.roomInfo(r),
      reels: days.filter((d) => members.some((m) => m.id === d.member_id)).map((d) => ({
        memberId: d.member_id, name: members.find((m) => m.id === d.member_id)!.name, dayKey: d.day_key, recordedMs: d.recorded_ms,
        pieces: this.withLines(d.member_id, d.day_key, this.piecesOf(d.member_id, d.day_key)),
      })),
    };
  }

  // ---------- daily cleanup ----------

  /** There is one alarm: normally the daily cleanup, sometimes an earlier one to go on sharing. */
  private async setDailyAlarm(ms: number) {
    this.setKv('daily_at', String(ms));
    await this.ctx.storage.setAlarm(ms);
  }

  private async wakeAt(ms: number) {
    const at = await this.ctx.storage.getAlarm();
    if (this.room() && (at === null || at > ms)) await this.ctx.storage.setAlarm(ms);
  }

  async alarm() {
    await this.dailyAlarm();
    if (!this.room() || !this.sharing.waiting()) return;
    this.sharing.push(); // sets an earlier alarm again if there is more to do
    await this.sharing.settled();
  }

  private async dailyAlarm() {
    const r = this.room();
    if (!r) return;
    const now = this.now();
    const daily = Number(this.one<{ v: string }>(`SELECT v FROM kv WHERE k = 'daily_at'`)?.v ?? 0);
    if (now < daily) { await this.ctx.storage.setAlarm(daily); return; }
    if (isRoomIdle(r.last_used_at, now)) { await this.deleteEverything('deleted'); return; }
    await this.cleanup();
    await this.setDailyAlarm(nextDayStart(now, r.timezone));
  }

  /** Delete expired recordings (R2 first, then rows) and discard days under a minute. */
  async cleanup() {
    const r = this.room()!;
    const now = this.now();
    const today = this.today(r);
    const days = this.all<DayRow>(`SELECT * FROM study_day`);
    const doomed = daysToDelete(days.map((d) => ({ memberId: d.member_id, dayKey: d.day_key, recordedMs: d.recorded_ms })), today)
      .filter((d) => this.isFinished(d.memberId, d.dayKey, now));
    for (const d of doomed) await this.deleteDay(d.memberId, d.dayKey, true);
    // Kept as long as recordings are, so you can still see who stayed with you.
    this.sql.exec(`DELETE FROM view WHERE viewer_day < ?`, addDays(today, -RETENTION_DAYS));
    this.sql.exec(`DELETE FROM attempt WHERE locked_until < ? AND locked_until != 0`, now);
    await this.syncStored(r.room_id);
    return doomed;
  }

  private async deleteEverything(reason: 'deleted') {
    const r = this.room();
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(JSON.stringify({ t: reason })); ws.close(4004, reason); } catch { /* closed */ }
    }
    if (r) {
      let cursor: string | undefined;
      do {
        const list = await this.env.VIDEOS.list({ prefix: `rooms/${r.room_id}/`, cursor });
        if (list.objects.length) await this.env.VIDEOS.delete(list.objects.map((o) => o.key));
        cursor = list.truncated ? list.cursor : undefined;
      } while (cursor);
      await this.budget().setStored(r.room_id, 0);
    }
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.sql.exec(SCHEMA);
  }
}

/** Names of sites or apps, as a page sent them: a few, short, on one line. */
function sanitizeNames(names: unknown): string[] {
  if (!Array.isArray(names)) return [];
  const clean = names.filter((n): n is string => typeof n === 'string')
    .map((n) => n.slice(0, 200).replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, MAX_DRIFT_NAME_CHARS)).filter(Boolean);
  return [...new Set(clean)].slice(0, MAX_DRIFT_NAMES);
}

function sanitizeTracks(t: unknown): SocketState['tracks'] {
  const out: SocketState['tracks'] = {};
  if (!t || typeof t !== 'object') return out;
  for (const k of ['video', 'audio'] as const) {
    const v = (t as Record<string, unknown>)[k] as TrackRef | undefined;
    if (v && typeof v.sessionId === 'string' && typeof v.trackName === 'string' && v.sessionId.length < 200 && v.trackName.length < 200) {
      out[k] = { sessionId: v.sessionId, trackName: v.trackName, location: 'remote' };
    }
  }
  return out;
}

export function cookieToken(request: Request) {
  const cookie = request.headers.get('Cookie') ?? '';
  const m = cookie.match(/(?:^|;\s*)sbys_device=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
