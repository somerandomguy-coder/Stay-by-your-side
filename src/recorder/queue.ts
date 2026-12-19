// Pieces go into IndexedDB first, then upload in order. A piece is removed only after the
// server confirms it, so bad Wi-Fi, a refresh or 5 minutes offline lose nothing.

export interface QueuedPiece {
  id: string;
  roomId: string;
  dayKey: string;
  durationMs: number;
  codec: string;
  bytes: ArrayBuffer;
  seq: number;
}

// Another of your devices took over recording. These pieces go up if this one takes over again; after
// a day they can't fit anywhere, and would hold up everything behind them.
const OTHER_DEVICE_RETRY_MS = 5 * 60_000;
const OTHER_DEVICE_KEEP_MS = 24 * 3_600_000;

const DB = 'stay-by-your-side';
const STORE = 'pieces';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: 'id' });
      s.createIndex('seq', 'seq');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req.result); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}

export const addPiece = (p: Omit<QueuedPiece, 'seq'>) => tx('readwrite', (s) => s.put({ ...p, seq: Date.now() + performance.now() / 1e6 }));
export const removePiece = (id: string) => tx('readwrite', (s) => s.delete(id));

export async function oldestPiece(roomId: string): Promise<QueuedPiece | null> {
  const all = (await tx('readonly', (s) => s.index('seq').getAll())) as QueuedPiece[];
  return all.find((p) => p.roomId === roomId) ?? null;
}

export async function pendingPieces(roomId: string) {
  const all = ((await tx('readonly', (s) => s.getAll())) as QueuedPiece[]).filter((p) => p.roomId === roomId);
  return { pending: all.length, pendingMs: all.reduce((n, p) => n + p.durationMs, 0) };
}

export type UploadState = { pending: number; pendingMs: number; offline: boolean; full: boolean };

/** Uploads queued pieces one at a time, in order, retrying with backoff while offline. */
export class Uploader {
  private running = false;
  private wake: (() => void) | null = null;
  private stopped = false;
  onChange: (s: UploadState) => void = () => {};

  constructor(private roomId: string) {
    window.addEventListener('online', () => this.kick());
  }

  kick() {
    this.wake?.();
    if (!this.running) void this.loop();
  }

  stop() { this.stopped = true; this.wake?.(); }

  private sleep(ms: number) {
    return new Promise<void>((r) => { const t = setTimeout(r, ms); this.wake = () => { clearTimeout(t); r(); }; });
  }

  private async loop() {
    this.running = true;
    let backoff = 2000;
    let full = false; // the site's storage limit is reached: keep the pieces here and try again later
    try {
      while (!this.stopped) {
        const p = await oldestPiece(this.roomId);
        this.onChange({ ...(await pendingPieces(this.roomId)), offline: false, full });
        if (!p) break;
        let res: Response | null = null;
        try {
          res = await fetch(`/api/rooms/${this.roomId}/pieces/${p.id}`, {
            method: 'PUT', body: p.bytes, credentials: 'same-origin',
            headers: { 'X-Day-Key': p.dayKey, 'X-Duration-Ms': String(p.durationMs), 'X-Codec': p.codec },
          });
        } catch { /* offline */ }
        full = res?.status === 507;
        if (res?.ok || (res && [400, 403, 413, 429].includes(res.status))) {
          // Accepted, or refused for good (too long, too big, over the limits): either way it's done.
          await removePiece(p.id);
          backoff = 2000;
          continue;
        }
        if (res?.status === 409) {
          if (Date.now() - p.seq > OTHER_DEVICE_KEEP_MS) { await removePiece(p.id); continue; }
          this.onChange({ ...(await pendingPieces(this.roomId)), offline: false, full });
          await this.sleep(OTHER_DEVICE_RETRY_MS);
          continue;
        }
        if (res?.status === 401) break; // signed out; keep the pieces for when they're back
        this.onChange({ ...(await pendingPieces(this.roomId)), offline: !res, full });
        await this.sleep(backoff);
        backoff = Math.min(backoff * 2, 60_000);
      }
    } finally {
      this.running = false;
    }
  }
}
