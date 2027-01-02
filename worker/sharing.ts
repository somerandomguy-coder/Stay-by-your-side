// Study once, appear in several rooms. The room you study in ("source") copies your pieces to other
// rooms you belong to ("targets"), object to object: no browser can upload a copy.
// Each room keeps its own file, so deletion, retention and limits work there as for any recording.
import { dayKey } from '../shared/day';
import { MAX_SHARE_ROOMS, RECONNECT_GRACE_MS, SESSION_IDLE_MS } from '../shared/limits';
import type { ApiError, ShareInfo } from '../shared/protocol';
import { randomToken, sha256Hex } from './crypto';
import type { Room } from './room';

// share_piece.sent: 0 waiting, 1 copied, 2 not needed there.
export const SHARING_SCHEMA = `
CREATE TABLE IF NOT EXISTS share_out (
  member_id TEXT NOT NULL, target_room TEXT NOT NULL, target_name TEXT NOT NULL, key TEXT NOT NULL,
  is_on INTEGER NOT NULL, subtitles INTEGER NOT NULL, PRIMARY KEY (member_id, target_room)
);
CREATE TABLE IF NOT EXISTS share_piece (
  target_room TEXT NOT NULL, piece_id TEXT NOT NULL, member_id TEXT NOT NULL, day_key TEXT NOT NULL,
  fresh INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (target_room, piece_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS share_piece_waiting ON share_piece (target_room) WHERE sent = 0;
CREATE TABLE IF NOT EXISTS share_line (
  target_room TEXT NOT NULL, line_id INTEGER NOT NULL, member_id TEXT NOT NULL, day_key TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (target_room, line_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS share_line_waiting ON share_line (target_room) WHERE sent = 0;
CREATE TABLE IF NOT EXISTS share_in (
  key_hash TEXT PRIMARY KEY, member_id TEXT NOT NULL, source_room TEXT, expires_at INTEGER,
  day_key TEXT, going INTEGER NOT NULL DEFAULT 0, changed_at INTEGER NOT NULL DEFAULT 0
);
`;

const TICKET_MS = 2 * 60_000;
// One run stays well under the 1,000 calls a request may make on the free plan; an alarm continues it.
const PER_RUN = 200;
const SOON_MS = 5_000;
const RETRY_MS = 30 * 60_000;

type Fail = { ok: false; error: ApiError };
type Ok = { ok: true };
const fail = (error: ApiError): Fail => ({ ok: false, error });

interface ShareOut { member_id: string; target_room: string; target_name: string; key: string; is_on: number; subtitles: number }
interface ShareIn { key_hash: string; member_id: string; source_room: string | null; expires_at: number | null; day_key: string | null; going: number; changed_at: number }
interface Queued { target_room: string; piece_id: string; member_id: string; day_key: string; fresh: number }
interface Piece { id: string; day_key: string; at: number | null; start_ms: number; duration_ms: number; r2_key: string; codec: string; source: string | null }

export interface SharedPiece { sourceDay: string; startedAt: number; at: number; pieceId: string; durationMs: number; codec: string; body: ArrayBuffer; fresh: boolean }
export interface SharedLine { sourceDay: string; lineId: number; pieceId: string; offsetMs: number; text: string }
export interface NewPiece { pieceId: string; dayKey: string; at: number; // when it was really recorded
  durationMs: number; codec: string; body: ArrayBuffer; source: string | null }

/** What sharing needs from its room. */
export interface ShareHost {
  env: Env;
  one<T>(q: string, ...args: SqlStorageValue[]): T | null;
  all<T>(q: string, ...args: SqlStorageValue[]): T[];
  run(q: string, ...args: SqlStorageValue[]): void;
  now(): number;
  room(): { room_id: string; name: string; timezone: string } | null;
  isActive(memberId: string): boolean;
  storePiece(memberId: string, p: NewPiece): Promise<{ ok: true; startMs: number } | Fail>;
  deleteDay(memberId: string, day: string): Promise<void>;
  syncStored(): Promise<void>;
  broadcast(): void;
  wakeAt(ms: number): Promise<void>;
}

export class Sharing {
  /** Everything sent to other rooms goes through one line, so a deletion can't overtake a copy. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(private h: ShareHost) {}

  private inLine<T>(f: () => Promise<T>): Promise<T> {
    const next = this.line.then(f, f);
    this.line = next.catch(() => {});
    return next;
  }
  private target(id: string) {
    const ns = this.h.env.ROOM as unknown as DurableObjectNamespace<Room>;
    return ns.get(ns.idFromName(id));
  }
  private startedAt(memberId: string, day: string) {
    return this.h.one<{ started_at: number }>(`SELECT started_at FROM study_day WHERE member_id = ? AND day_key = ?`, memberId, day)?.started_at ?? null;
  }
  private shareTo(memberId: string, targetRoom: string) {
    return this.h.one<ShareOut>(`SELECT * FROM share_out WHERE member_id = ? AND target_room = ?`, memberId, targetRoom);
  }
  private turnedOn(memberId: string) {
    return this.h.all<ShareOut>(`SELECT * FROM share_out WHERE member_id = ? AND is_on = 1`, memberId);
  }

  // ---------- the room you study in ----------

  list(memberId: string, day: string): ShareInfo[] {
    return this.h.all<ShareOut>(`SELECT * FROM share_out WHERE member_id = ? ORDER BY target_name`, memberId).map((s) => {
      const n = this.h.one<{ sent: number; waiting: number; unsent: number }>(
        `SELECT COALESCE(SUM(CASE WHEN q.sent = 1 THEN p.duration_ms END), 0) AS sent,
                COALESCE(SUM(CASE WHEN q.sent = 0 THEN p.duration_ms END), 0) AS waiting,
                COALESCE(SUM(CASE WHEN q.sent IS NULL THEN p.duration_ms END), 0) AS unsent
         FROM piece p LEFT JOIN share_piece q ON q.target_room = ? AND q.piece_id = p.id
         WHERE p.member_id = ? AND p.day_key = ? AND p.source IS NULL`, s.target_room, memberId, day)!;
      return { roomId: s.target_room, name: s.target_name, on: !!s.is_on, subtitles: !!s.subtitles, sentMs: n.sent, waitingMs: n.waiting, unsentMs: n.unsent };
    });
  }

  /** Turn sharing on or off, from now on. The first time needs a ticket from the other room. */
  async set(memberId: string, targetRoom: string, on: boolean, subtitles: boolean, session: { day: string; going: boolean } | null, ticket?: string): Promise<Ok | Fail> {
    const here = this.h.room()!;
    if (targetRoom === here.room_id) return fail('bad_request');
    const known = this.shareTo(memberId, targetRoom);
    if (ticket) {
      const count = this.h.one<{ n: number }>(`SELECT COUNT(*) AS n FROM share_out WHERE member_id = ?`, memberId)!.n;
      if (!known && count >= MAX_SHARE_ROOMS) return fail('limit');
      const claimed = await this.target(targetRoom).claimShare(ticket, here.room_id);
      if (!claimed.ok) return fail('unauthorized');
      this.h.run(`INSERT OR REPLACE INTO share_out (member_id, target_room, target_name, key, is_on, subtitles) VALUES (?, ?, ?, ?, ?, ?)`,
        memberId, targetRoom, claimed.name, ticket, on ? 1 : 0, subtitles ? 1 : 0);
    } else {
      if (!known) return fail('not_found');
      this.h.run(`UPDATE share_out SET is_on = ?, subtitles = ? WHERE member_id = ? AND target_room = ?`, on ? 1 : 0, subtitles ? 1 : 0, memberId, targetRoom);
    }
    if (session) void this.tell(memberId, session.day, on && session.going, targetRoom);
    return { ok: true };
  }

  /** Copy what was recorded before sharing was turned on. */
  sendDay(memberId: string, targetRoom: string, day: string): Ok | Fail {
    const s = this.shareTo(memberId, targetRoom);
    if (!s) return fail('not_found');
    this.h.run(`INSERT OR IGNORE INTO share_piece (target_room, piece_id, member_id, day_key, fresh)
      SELECT ?, id, member_id, day_key, 0 FROM piece WHERE member_id = ? AND day_key = ? AND source IS NULL`, targetRoom, memberId, day);
    if (s.subtitles) this.h.run(`INSERT OR IGNORE INTO share_line (target_room, line_id, member_id, day_key)
      SELECT ?, id, member_id, day_key FROM line WHERE member_id = ? AND day_key = ? AND source IS NULL`, targetRoom, memberId, day);
    this.push();
    return { ok: true };
  }

  pieceStored(memberId: string, pieceId: string, day: string) {
    const to = this.turnedOn(memberId);
    for (const s of to) this.h.run(`INSERT OR IGNORE INTO share_piece (target_room, piece_id, member_id, day_key, fresh) VALUES (?, ?, ?, ?, 1)`, s.target_room, pieceId, memberId, day);
    if (to.length) this.push();
  }

  lineStored(memberId: string, lineId: number, day: string) {
    const to = this.turnedOn(memberId).filter((s) => s.subtitles);
    for (const s of to) this.h.run(`INSERT OR IGNORE INTO share_line (target_room, line_id, member_id, day_key) VALUES (?, ?, ?, ?)`, s.target_room, lineId, memberId, day);
    if (to.length) this.push();
  }

  /** You corrected a line: rooms that have it, or are about to, get the new words. */
  lineEdited(lineId: number) {
    if (!this.h.one(`SELECT 1 FROM share_line WHERE line_id = ? LIMIT 1`, lineId)) return;
    this.h.run(`UPDATE share_line SET sent = 0 WHERE line_id = ?`, lineId);
    this.push();
  }

  /** Tell the other rooms whether you're still at it, so your recording there doesn't look finished. */
  async tell(memberId: string, day: string, going: boolean, only?: string) {
    const startedAt = this.startedAt(memberId, day);
    const share = only ? this.shareTo(memberId, only) : null;
    const to = only ? (share ? [share] : []) : this.turnedOn(memberId);
    if (startedAt === null || !to.length) return;
    await this.inLine(async () => { for (const s of to) await this.target(s.target_room).sharedStatus(s.key, startedAt, going); })
      .catch(() => { /* the other room falls back to a time limit */ });
  }

  /** Send whatever is waiting. Anything that fails stays queued and is tried again later. */
  push() {
    void this.inLine(() => this.pushNow()).catch(() => this.h.wakeAt(this.h.now() + RETRY_MS)).catch(() => {});
  }

  /** Waits until everything queued so far has been handled. */
  settled() { return this.inLine(async () => {}); }

  waiting() {
    return !!this.h.one(`SELECT 1 FROM share_piece WHERE sent = 0 LIMIT 1`) || !!this.h.one(`SELECT 1 FROM share_line WHERE sent = 0 LIMIT 1`);
  }

  private async pushNow() {
    const full = new Set<string>(); // rooms that can't take more right now
    const queue = this.h.all<Queued>(
      `SELECT q.target_room, q.piece_id, q.member_id, q.day_key, q.fresh FROM share_piece q JOIN piece p ON p.id = q.piece_id
       WHERE q.sent = 0 ORDER BY q.day_key, p.start_ms LIMIT ${PER_RUN}`);
    for (const q of queue) {
      if (full.has(q.target_room)) continue;
      const s = this.shareTo(q.member_id, q.target_room);
      const p = this.h.one<Piece>(`SELECT * FROM piece WHERE id = ?`, q.piece_id);
      const startedAt = this.startedAt(q.member_id, q.day_key);
      const file = s && p && startedAt !== null ? await this.h.env.VIDEOS.get(p.r2_key) : null;
      const body = file ? await file.arrayBuffer() : null;
      // Taken back while we were busy? Then it must not go out any more.
      if (!this.h.one(`SELECT 1 FROM share_piece WHERE target_room = ? AND piece_id = ? AND sent = 0`, q.target_room, q.piece_id)) continue;
      if (!s || !p || !body || startedAt === null) { this.h.run(`DELETE FROM share_piece WHERE target_room = ? AND piece_id = ?`, q.target_room, q.piece_id); continue; }
      const r = await this.target(s.target_room).putShared(s.key, {
        sourceDay: q.day_key, startedAt, at: p.at ?? startedAt + p.start_ms, pieceId: p.id, durationMs: p.duration_ms, codec: p.codec, body, fresh: !!q.fresh,
      });
      if (r.ok || r.error === 'limit') this.h.run(`UPDATE share_piece SET sent = ? WHERE target_room = ? AND piece_id = ?`, r.ok && !r.skipped ? 1 : 2, q.target_room, q.piece_id);
      else if (r.error === 'unauthorized') this.forget(q.member_id, q.target_room); // you left that room, or it was deleted
      else full.add(q.target_room);
    }
    await this.pushLines(full);
    if (full.size) await this.h.wakeAt(this.h.now() + RETRY_MS);
    else if (queue.length === PER_RUN) await this.h.wakeAt(this.h.now() + SOON_MS);
  }

  private async pushLines(full: Set<string>) {
    const lines = this.h.all<{ target_room: string; line_id: number; member_id: string; day_key: string; at_ms: number; text: string; key: string }>(
      `SELECT q.target_room, q.line_id, q.member_id, q.day_key, l.at_ms, l.text, s.key FROM share_line q JOIN line l ON l.id = q.line_id
       JOIN share_out s ON s.member_id = q.member_id AND s.target_room = q.target_room WHERE q.sent = 0 LIMIT ${PER_RUN}`);
    for (const l of lines) {
      if (full.has(l.target_room)) continue;
      // The words belong to a moment in a piece. If that piece isn't recorded or copied yet, they wait for it.
      const p = this.h.one<Piece>(`SELECT * FROM piece WHERE member_id = ? AND day_key = ? AND start_ms <= ? ORDER BY start_ms DESC LIMIT 1`, l.member_id, l.day_key, l.at_ms);
      if (!p || p.start_ms + p.duration_ms <= l.at_ms) continue;
      const sent = this.h.one<{ sent: number }>(`SELECT sent FROM share_piece WHERE target_room = ? AND piece_id = ?`, l.target_room, p.id)?.sent;
      if (!sent) continue;
      if (sent === 1) await this.target(l.target_room).putSharedLine(l.key, { sourceDay: l.day_key, lineId: l.line_id, pieceId: p.id, offsetMs: l.at_ms - p.start_ms, text: l.text });
      // Edited while it was on its way? Then it stays queued and goes again.
      this.h.run(`UPDATE share_line SET sent = 1 WHERE target_room = ? AND line_id = ? AND EXISTS (SELECT 1 FROM line WHERE id = ? AND text = ?)`, l.target_room, l.line_id, l.line_id, l.text);
    }
  }

  /** Take back every copy of this day. Throws if a room can't be reached, so a failure is never silent. */
  async takeBack(memberId: string, day: string, only?: string) {
    const to = this.h.all<ShareOut>(`SELECT * FROM share_out WHERE member_id = ?`, memberId).filter((s) => !only || s.target_room === only);
    const clear = (s: ShareOut, extra = '') => {
      for (const table of ['share_piece', 'share_line']) this.h.run(`DELETE FROM ${table} WHERE target_room = ? AND member_id = ? AND day_key = ? ${extra}`, s.target_room, memberId, day);
    };
    for (const s of to) clear(s, 'AND sent = 0'); // stops a copy in progress
    await this.inLine(async () => {
      for (const s of to) {
        await this.target(s.target_room).deleteShared(s.key, day);
        clear(s);
      }
    });
  }

  async takeBackLine(memberId: string, lineId: number, day: string) {
    const to = this.h.all<ShareOut>(`SELECT * FROM share_out WHERE member_id = ?`, memberId)
      .filter((s) => this.h.one(`SELECT 1 FROM share_line WHERE target_room = ? AND line_id = ?`, s.target_room, lineId));
    if (!to.length) return;
    await this.inLine(async () => {
      for (const s of to) {
        await this.target(s.target_room).deleteSharedLine(s.key, day, lineId);
        this.h.run(`DELETE FROM share_line WHERE target_room = ? AND line_id = ?`, s.target_room, lineId);
      }
    });
  }

  /** The day is gone here. Copies elsewhere live by their own room's calendar. */
  dayGone(memberId: string, day: string) {
    for (const table of ['share_piece', 'share_line']) this.h.run(`DELETE FROM ${table} WHERE member_id = ? AND day_key = ?`, memberId, day);
  }

  private forget(memberId: string, targetRoom: string) {
    for (const table of ['share_out', 'share_piece', 'share_line']) this.h.run(`DELETE FROM ${table} WHERE member_id = ? AND target_room = ?`, memberId, targetRoom);
  }

  /** The person was removed from this room, or their PIN was reset: stop sharing both ways. */
  memberGone(memberId: string) {
    for (const table of ['share_out', 'share_piece', 'share_line', 'share_in']) this.h.run(`DELETE FROM ${table} WHERE member_id = ?`, memberId);
  }

  // ---------- the room that receives ----------

  /** Proves to another room that you belong here. Works once, for two minutes. */
  async ticket(memberId: string) {
    const key = randomToken();
    const hash = await sha256Hex(key);
    this.h.run(`DELETE FROM share_in WHERE expires_at < ?`, this.h.now());
    this.h.run(`INSERT INTO share_in (key_hash, member_id, expires_at) VALUES (?, ?, ?)`, hash, memberId, this.h.now() + TICKET_MS);
    return key;
  }

  async claim(key: string, sourceRoom: string): Promise<{ ok: true; name: string } | Fail> {
    const hash = await sha256Hex(key);
    const s = this.h.one<ShareIn>(`SELECT * FROM share_in WHERE key_hash = ?`, hash);
    if (!s || s.source_room || !s.expires_at || s.expires_at < this.h.now()) return fail('unauthorized');
    this.h.run(`UPDATE share_in SET source_room = ?, expires_at = NULL WHERE key_hash = ?`, sourceRoom, hash);
    return { ok: true, name: this.h.room()!.name };
  }

  private async known(key: string) {
    const hash = await sha256Hex(key);
    return this.h.room() ? this.h.one<ShareIn>(`SELECT * FROM share_in WHERE key_hash = ? AND source_room IS NOT NULL`, hash) : null;
  }

  /** Marks a copy with the room and day it came from, so a renewed ticket still finds old copies. */
  private sourceOf(s: ShareIn, day: string) { return `${s.source_room}/${day}`; }

  async put(key: string, p: SharedPiece): Promise<{ ok: true; skipped: boolean } | Fail> {
    const s = await this.known(key);
    if (!s) return fail('unauthorized');
    // Studying here too, in another tab: this room is already recording these same minutes.
    if (p.fresh && this.h.isActive(s.member_id)) return { ok: true, skipped: true };
    const day = dayKey(p.startedAt, this.h.room()!.timezone);
    this.h.run(`INSERT INTO study_day (member_id, day_key, started_at) VALUES (?, ?, ?)
      ON CONFLICT (member_id, day_key) DO UPDATE SET started_at = MIN(started_at, excluded.started_at)`, s.member_id, day, p.startedAt);
    const r = await this.h.storePiece(s.member_id, { pieceId: p.pieceId, dayKey: day, at: p.at, durationMs: p.durationMs, codec: p.codec, body: p.body, source: this.sourceOf(s, p.sourceDay) });
    if (!r.ok) return r;
    this.h.run(`UPDATE share_in SET day_key = ?, changed_at = ? WHERE key_hash = ?`, day, this.h.now(), s.key_hash);
    return { ok: true, skipped: false };
  }

  async status(key: string, startedAt: number, going: boolean) {
    const s = await this.known(key);
    if (s) this.h.run(`UPDATE share_in SET day_key = ?, going = ?, changed_at = ? WHERE key_hash = ?`, dayKey(startedAt, this.h.room()!.timezone), going ? 1 : 0, this.h.now(), s.key_hash);
  }

  /** Is this person still studying in another room that shares here? */
  stillGoing(memberId: string, day: string, now: number) {
    return this.h.all<ShareIn>(`SELECT * FROM share_in WHERE member_id = ? AND day_key = ?`, memberId, day)
      .some((s) => now - s.changed_at <= (s.going ? SESSION_IDLE_MS : RECONNECT_GRACE_MS));
  }

  async putLine(key: string, l: SharedLine) {
    const s = await this.known(key);
    const p = s && this.h.one<Piece>(`SELECT * FROM piece WHERE id = ? AND member_id = ?`, l.pieceId, s.member_id);
    if (!s || !p) return;
    const source = `${this.sourceOf(s, l.sourceDay)}/${l.lineId}`;
    const known = this.h.one<{ id: number }>(`SELECT id FROM line WHERE member_id = ? AND day_key = ? AND source = ?`, s.member_id, p.day_key, source);
    if (known) { this.h.run(`UPDATE line SET text = ? WHERE id = ?`, l.text, known.id); return; }
    this.h.run(`INSERT INTO line (member_id, day_key, at_ms, text, source) VALUES (?, ?, ?, ?, ?)`, s.member_id, p.day_key, p.start_ms + l.offsetMs, l.text, source);
  }

  async deleteLine(key: string, day: string, lineId: number) {
    const s = await this.known(key);
    if (s) this.h.run(`DELETE FROM line WHERE member_id = ? AND source = ?`, s.member_id, `${this.sourceOf(s, day)}/${lineId}`);
  }

  /** Remove one source's pieces, and close the gaps they leave in what was recorded here. */
  async deleteCopies(key: string, sourceDay: string) {
    const s = await this.known(key);
    if (!s) return;
    const source = this.sourceOf(s, sourceDay);
    const gone = this.h.all<Piece>(`SELECT * FROM piece WHERE member_id = ? AND source = ?`, s.member_id, source);
    for (const day of new Set(gone.map((p) => p.day_key))) {
      const files = gone.filter((p) => p.day_key === day).map((p) => p.r2_key);
      for (let i = 0; i < files.length; i += 1000) await this.h.env.VIDEOS.delete(files.slice(i, i + 1000));
      // From here on nothing waits, so a piece arriving meanwhile can't get a wrong place.
      const kept = this.h.all<Piece>(`SELECT * FROM piece WHERE member_id = ? AND day_key = ? ORDER BY start_ms`, s.member_id, day).filter((p) => p.source !== source);
      if (!kept.length) { await this.h.deleteDay(s.member_id, day); continue; }
      this.h.run(`DELETE FROM piece WHERE member_id = ? AND day_key = ? AND source = ?`, s.member_id, day, source);
      this.h.run(`DELETE FROM line WHERE member_id = ? AND day_key = ? AND source LIKE ? || '/%'`, s.member_id, day, source);
      let at = 0;
      for (const p of kept) {
        if (p.start_ms !== at) {
          this.h.run(`UPDATE line SET at_ms = at_ms - ? WHERE member_id = ? AND day_key = ? AND at_ms >= ? AND at_ms < ?`, p.start_ms - at, s.member_id, day, p.start_ms, p.start_ms + p.duration_ms);
          this.h.run(`UPDATE piece SET start_ms = ? WHERE id = ?`, at, p.id);
        }
        at += p.duration_ms;
      }
      this.h.run(`UPDATE study_day SET recorded_ms = ? WHERE member_id = ? AND day_key = ?`, at, s.member_id, day);
    }
    if (!gone.length) return;
    await this.h.syncStored();
    this.h.broadcast();
  }
}
