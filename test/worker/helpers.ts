import { env, runInDurableObject, SELF } from 'cloudflare:test';
import type { RoomState } from '../../shared/protocol';
import type { Room } from '../../worker/room';

export const ORIGIN = 'https://stay.test';
// Far in the future on purpose: the test runtime fires any alarm whose real date has passed, at random moments.
export const T0 = Date.parse('2036-12-20T08:00:00+07:00'); // 8am in Ho Chi Minh City
export const MIN = 60_000;

export function api(path: string, opts: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; origin?: string | null } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.origin !== null) headers.Origin = opts.origin ?? ORIGIN;
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body: BodyInit | undefined;
  if (opts.body instanceof ArrayBuffer || opts.body instanceof Uint8Array) body = opts.body as BodyInit;
  else if (opts.body !== undefined) { body = JSON.stringify(opts.body); headers['Content-Type'] = 'application/json'; }
  return SELF.fetch(ORIGIN + path, { method: opts.method ?? 'GET', headers, body });
}

export function cookieOf(res: Response) {
  const c = res.headers.get('Set-Cookie');
  if (!c) throw new Error('no cookie set');
  return c.split(';')[0];
}

const ns = () => env.ROOM as unknown as DurableObjectNamespace<Room>;
const stubOf = (roomId: string) => ns().get(ns().idFromName(roomId));

export async function setClock(roomId: string, ms: number) {
  await runInDurableObject(stubOf(roomId), (room: Room) => room.setFakeNow(ms));
}

/** Rooms get random ids; tests pick theirs by creating the room with a fixed clock first. */
export async function createRoom(opts: { password?: string; timezone?: string; at?: number } = {}) {
  // The clock lives inside the room, so create first, then move it to `at` and refresh state.
  const res = await api('/api/rooms', {
    method: 'POST',
    body: { name: 'Exam season', creatorName: 'Linh', pin: '1234', timezone: opts.timezone ?? 'Asia/Ho_Chi_Minh', language: 'en', password: opts.password },
  });
  if (res.status !== 200) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  const { roomId } = (await res.json()) as { roomId: string };
  await setClock(roomId, opts.at ?? T0);
  return { roomId, owner: cookieOf(res) };
}

export async function join(roomId: string, name: string, pin = '1111', extra: Record<string, string> = {}) {
  const res = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name, pin, ...extra } });
  if (res.status !== 200) throw new Error(`join failed: ${res.status} ${await res.text()}`);
  return { cookie: cookieOf(res), me: ((await res.json()) as { me: { id: string } }).me };
}

export class Socket {
  states: RoomState[] = [];
  other: unknown[] = [];
  private waiters: ((s: RoomState) => void)[] = [];
  constructor(public ws: WebSocket) {
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data as string);
      if (m.t === 'state') { this.states.push(m); this.waiters.splice(0).forEach((w) => w(m)); } else this.other.push(m);
    });
  }
  static async open(roomId: string, cookie: string) {
    const res = await api(`/api/rooms/${roomId}/ws`, { cookie, headers: { Upgrade: 'websocket' } });
    if (!res.webSocket) throw new Error(`ws failed: ${res.status}`);
    res.webSocket.accept();
    const s = new Socket(res.webSocket);
    await s.next();
    return s;
  }
  get last() { return this.states[this.states.length - 1]; }
  next() { return new Promise<RoomState>((r) => this.waiters.push(r)); }
  async send(state: Partial<{ camera: boolean; onBreak: boolean; status: string | null; mic: boolean; drifted: unknown; driftedTo: unknown; recorder: boolean }>) {
    const p = this.next();
    this.ws.send(JSON.stringify({ t: 'state', camera: false, onBreak: false, status: null, mic: false, recorder: false, tracks: {}, ...state }));
    return p;
  }
  async study() { return this.send({ camera: true, recorder: true }); }
  async close() { this.ws.close(1000); await new Promise((r) => setTimeout(r, 20)); }
}

export async function upload(roomId: string, cookie: string, dayKey: string, id: string, durationMs = MIN, bytes = 1000) {
  return api(`/api/rooms/${roomId}/pieces/${id}`, {
    method: 'PUT', cookie, body: new Uint8Array(bytes).fill(7),
    headers: { 'X-Day-Key': dayKey, 'X-Duration-Ms': String(durationMs), 'X-Codec': 'avc' },
  });
}

export async function next(roomId: string, cookie: string, memberId: string, dayKey: string, from = 0) {
  const res = await api(`/api/rooms/${roomId}/reels/${memberId}/${dayKey}/next?from=${from}`, { cookie });
  return (await res.json()) as { pieces: { id: string; startMs: number; lines: { text: string }[] }[]; end: boolean; unlockedMs: number };
}

export { env, runInDurableObject, stubOf };
