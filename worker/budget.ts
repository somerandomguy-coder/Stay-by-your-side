// One object for the whole site that counts everything Cloudflare could charge for, and says no
// before the free amounts run out. Limits are in shared/limits.ts (BUDGET_*).
// Each room reserves first and spends after, so many uploads at once can't slip past a limit.
import { DurableObject } from 'cloudflare:workers';
import { BUDGET_LIVE_BYTES_PER_MONTH, BUDGET_SPEECH_MS_PER_DAY, BUDGET_STILLS_PER_MONTH, BUDGET_STORED_BYTES, BUDGET_UPLOADS_PER_MONTH } from '../shared/limits';

const month = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);

export class Budget extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS stored (room_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS used (what TEXT NOT NULL, period TEXT NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY (what, period));
    `);
  }

  private used(what: string, period: string) {
    return Number(this.sql.exec(`SELECT amount FROM used WHERE what = ? AND period = ?`, what, period).toArray()[0]?.amount ?? 0);
  }
  private add(what: string, period: string, amount: number) {
    this.sql.exec(`INSERT INTO used (what, period, amount) VALUES (?, ?, ?) ON CONFLICT (what, period) DO UPDATE SET amount = amount + excluded.amount`, what, period, amount);
    this.sql.exec(`DELETE FROM used WHERE what = ? AND period < ?`, what, period);
  }

  /** May this room store one more piece? If yes, the space is already counted. */
  async reserveUpload(roomId: string, bytes: number) {
    const total = Number(this.sql.exec(`SELECT COALESCE(SUM(bytes), 0) AS n FROM stored`).one().n);
    if (total + bytes > BUDGET_STORED_BYTES) return false;
    if (this.used('uploads', month()) >= BUDGET_UPLOADS_PER_MONTH) return false;
    this.add('uploads', month(), 1);
    this.sql.exec(`INSERT INTO stored (room_id, bytes) VALUES (?, ?) ON CONFLICT (room_id) DO UPDATE SET bytes = bytes + excluded.bytes`, roomId, bytes);
    return true;
  }

  /** Set what a room really stores now, after it deleted something or at its daily cleanup. */
  async setStored(roomId: string, bytes: number) {
    if (bytes > 0) this.sql.exec(`INSERT OR REPLACE INTO stored (room_id, bytes) VALUES (?, ?)`, roomId, bytes);
    else this.sql.exec(`DELETE FROM stored WHERE room_id = ?`, roomId);
  }

  async reserveSpeech(ms: number) {
    if (this.used('speech', today()) + ms > BUDGET_SPEECH_MS_PER_DAY) return false;
    this.add('speech', today(), Math.ceil(ms));
    return true;
  }

  /** Pictures for a timelapse of everyone: each is one read from storage. */
  async reserveStills(n: number) {
    if (this.used('stills', month()) + n > BUDGET_STILLS_PER_MONTH) return false;
    this.add('stills', month(), n);
    return true;
  }

  /** Count live video already sent (0 to just ask). False once this month's share is used up. */
  async addLive(bytes: number) {
    if (bytes > 0) this.add('live', month(), Math.ceil(bytes));
    return this.used('live', month()) < BUDGET_LIVE_BYTES_PER_MONTH;
  }
}
