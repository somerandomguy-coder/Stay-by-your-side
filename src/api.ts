import type { ApiError, Me, PastDay, PastMinutes, RoomInfo, ShareInfo } from '../shared/protocol';

export class ApiFailure extends Error {
  constructor(public error: ApiError | string, public status: number, public retryAfterMs?: number) { super(error); }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method, credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiFailure(data.error ?? 'error', res.status, data.retryAfterMs);
  return data as T;
}

export const api = {
  createRoom: (b: { name: string; creatorName: string; pin: string; password?: string; timezone: string; language: string }) =>
    call<{ roomId: string; me: Me }>('POST', '/api/rooms', b),
  info: (id: string) => call<RoomInfo>('GET', `/api/rooms/${id}`),
  me: (id: string) => call<{ room: RoomInfo; me: Me }>('GET', `/api/rooms/${id}/me`),
  join: (id: string, b: { name: string; pin?: string; password?: string }) => call<{ me: Me }>('POST', `/api/rooms/${id}/join`, b),
  setLanguage: (id: string, language: string) => call('POST', `/api/rooms/${id}/language`, { language }),
  setView: (id: string, memberId: string, dayKey: string, action: 'add' | 'remove') => call('POST', `/api/rooms/${id}/views`, { memberId, dayKey, action }),
  days: (id: string) => call<{ days: PastDay[] }>('GET', `/api/rooms/${id}/days`),
  day: (id: string, dayKey: string) => call<{ day: PastMinutes }>('GET', `/api/rooms/${id}/days/${dayKey}`),
  deleteReel: (id: string, memberId: string, dayKey: string) => call('DELETE', `/api/rooms/${id}/reels/${memberId}/${dayKey}`),
  myLines: (id: string, dayKey: string) => call<{ lines: { id: number; atMs: number; text: string }[] }>('GET', `/api/rooms/${id}/my/${dayKey}/lines`),
  deleteLine: (id: string, lineId: number) => call('DELETE', `/api/rooms/${id}/lines/${lineId}`),
  editLine: (id: string, lineId: number, text: string) => call<{ text: string }>('PUT', `/api/rooms/${id}/lines/${lineId}`, { text }),
  shareTicket: (id: string) => call<{ ticket: string }>('POST', `/api/rooms/${id}/share-ticket`),
  shares: (id: string, dayKey: string) => call<{ shares: ShareInfo[] }>('GET', `/api/rooms/${id}/shares/${dayKey}`),
  setShare: (id: string, target: string, b: { on: boolean; subtitles: boolean; ticket?: string }) => call('PUT', `/api/rooms/${id}/shares/${target}/settings`, b),
  sendDay: (id: string, target: string, dayKey: string) => call('POST', `/api/rooms/${id}/shares/${target}/days/${dayKey}`),
  takeBack: (id: string, target: string, dayKey: string) => call('DELETE', `/api/rooms/${id}/shares/${target}/days/${dayKey}`),
  resetPin: (id: string, memberId: string) => call('POST', `/api/rooms/${id}/admin/reset-pin`, { memberId }),
  remove: (id: string, memberId: string) => call('POST', `/api/rooms/${id}/admin/remove`, { memberId }),
  setDemo: (id: string, enabled: boolean) => call('POST', `/api/rooms/${id}/admin/demo`, { enabled }),
  deleteRoom: (id: string) => call('DELETE', `/api/rooms/${id}/admin/room`),
  speech: async (id: string, dayKey: string, atMs: number, durationMs: number, wav: ArrayBuffer, words: string) => {
    const res = await fetch(`/api/rooms/${id}/speech`, {
      method: 'POST', body: wav, credentials: 'same-origin',
      headers: { 'Content-Type': 'audio/wav', 'X-Day-Key': dayKey, 'X-At-Ms': String(Math.round(atMs)), 'X-Duration-Ms': String(durationMs), 'X-Words': encodeURIComponent(words) },
    });
    return res.ok;
  },
};
