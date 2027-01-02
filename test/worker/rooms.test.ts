import { describe, expect, it } from 'vitest';
import { api, cookieOf, createRoom, join, MIN, setClock, Socket, T0 } from './helpers';

describe('rooms, names and PINs', () => {
  it('lets two browsers join and refuses a used name without its PIN', async () => {
    const { roomId, owner } = await createRoom();
    const me = await api(`/api/rooms/${roomId}/me`, { cookie: owner });
    expect(((await me.json()) as { me: { name: string; isOwner: boolean } }).me).toMatchObject({ name: 'Linh', isOwner: true });

    const an = await join(roomId, 'An', '5555');
    expect(an.me.id).toBeTruthy();

    // A third device can't take "An" without the PIN.
    const noPin = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'an' } });
    expect(noPin.status).toBe(401);
    expect(await noPin.json()).toMatchObject({ error: 'pin' });
    const wrong = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '0000' } });
    expect(await wrong.json()).toMatchObject({ error: 'pin' });
    const right = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '5555' } });
    expect(right.status).toBe(200);
  });

  it('needs a PIN for a new name', async () => {
    const { roomId } = await createRoom();
    const res = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Binh' } });
    expect(await res.json()).toMatchObject({ error: 'pin_required' });
  });

  it('locks a name for 15 minutes after five wrong PINs', async () => {
    const { roomId } = await createRoom();
    await join(roomId, 'An', '5555');
    for (let i = 0; i < 4; i++) {
      const r = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '0000' } });
      expect(await r.json()).toMatchObject({ error: 'pin' });
    }
    const fifth = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '0000' } });
    expect(fifth.status).toBe(429);
    // Even the right PIN is refused while locked.
    const locked = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '5555' } });
    expect(await locked.json()).toMatchObject({ error: 'locked' });
    await setClock(roomId, T0 + 16 * MIN);
    const later = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '5555' } });
    expect(later.status).toBe(200);
  });

  it('checks the room password', async () => {
    const { roomId } = await createRoom({ password: 'secret words' });
    const info = (await (await api(`/api/rooms/${roomId}`)).json()) as { hasPassword: boolean };
    expect(info.hasPassword).toBe(true);
    const bad = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '1111', password: 'nope' } });
    expect(await bad.json()).toMatchObject({ error: 'password' });
    await join(roomId, 'An', '1111', { password: 'secret words' });
  });

  it('lets the creator reset a PIN, remove a person and delete the room', async () => {
    const { roomId, owner } = await createRoom();
    const an = await join(roomId, 'An', '5555');
    const binh = await join(roomId, 'Binh', '6666');

    // Only the creator can do this.
    const notOwner = await api(`/api/rooms/${roomId}/admin/remove`, { method: 'POST', cookie: an.cookie, body: { memberId: binh.me.id } });
    expect(notOwner.status).toBe(403);

    await api(`/api/rooms/${roomId}/admin/reset-pin`, { method: 'POST', cookie: owner, body: { memberId: an.me.id } });
    expect((await api(`/api/rooms/${roomId}/me`, { cookie: an.cookie })).status).toBe(401); // signed out everywhere
    const newPin = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '7777' } });
    expect(newPin.status).toBe(200);

    await api(`/api/rooms/${roomId}/admin/remove`, { method: 'POST', cookie: owner, body: { memberId: binh.me.id } });
    const back = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'Binh', pin: '6666' } });
    expect(await back.json()).toMatchObject({ error: 'removed' });

    const del = await api(`/api/rooms/${roomId}/admin/room`, { method: 'DELETE', cookie: owner });
    expect(del.status).toBe(200);
    expect((await api(`/api/rooms/${roomId}`)).status).toBe(404);
  });

  it('refuses writes and sockets from other sites', async () => {
    const { roomId, owner } = await createRoom();
    const res = await api(`/api/rooms/${roomId}/join`, { method: 'POST', body: { name: 'An', pin: '1111' }, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    const noOrigin = await api(`/api/rooms/${roomId}/ws`, { cookie: owner, headers: { Upgrade: 'websocket' }, origin: null });
    expect(noOrigin.status).toBe(403);
  });

  it('sets an HttpOnly, Secure, SameSite cookie scoped to the room', async () => {
    const res = await api('/api/rooms', { method: 'POST', body: { name: 'R', creatorName: 'L', pin: '1234', timezone: 'UTC', language: 'vi' } });
    const { roomId } = (await res.json()) as { roomId: string };
    expect(roomId).toMatch(/^[0-9a-f]{32}$/);
    const cookie = res.headers.get('Set-Cookie')!;
    expect(cookie).toContain(`Path=/api/rooms/${roomId}`);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookieOf(res)).toMatch(/^sbys_device=/);
  });

  it('tells friends that you drifted and to what, only while you study', async () => {
    const { roomId, owner } = await createRoom();
    const an = await join(roomId, 'An');
    const linh = await Socket.open(roomId, owner);
    const friend = await Socket.open(roomId, an.cookie);
    const linhNow = () => friend.last.members.find((m) => m.name === 'Linh')!;
    const seen = () => linhNow().drifted;
    const study = { camera: true, recorder: true };
    const send = async (state: Parameters<Socket['send']>[0]) => { const heard = friend.next(); await linh.send(state); await heard; };

    await send(study);
    expect(seen()).toBe(false);
    await send({ ...study, drifted: true }); // they keep the names to themselves, or have an older page open
    expect(linhNow()).toMatchObject({ drifted: true, driftedTo: [] });
    await send({ ...study, drifted: true, driftedTo: ['video.example', 'Some Game'] });
    expect(linhNow()).toMatchObject({ drifted: true, driftedTo: ['video.example', 'Some Game'] });
    expect(friend.last.members.find((m) => m.name === 'An')!).toMatchObject({ drifted: false, driftedTo: [] });

    // Whatever a page sends, friends get a few short names.
    await send({ ...study, drifted: true, driftedTo: [' a\n\u202eb ', 7, '', 'x'.repeat(500), 'a b', 'c', 'd'] });
    expect(linhNow().driftedTo).toEqual(['a b', 'x'.repeat(40), 'c']);
    await send({ ...study, drifted: true, driftedTo: 'video.example' });
    expect(linhNow().driftedTo).toEqual([]);

    const named = { drifted: true, driftedTo: ['video.example'] };
    const hidden = () => { expect(linhNow()).toMatchObject({ drifted: false, driftedTo: [] }); expect(JSON.stringify(friend.last)).not.toContain('video.example'); };
    await send({ ...study, ...named, drifted: false });
    hidden(); // a name without a drift goes nowhere
    await send({ ...study, ...named, onBreak: true, status: 'coffee' });
    hidden(); // a break is theirs
    await send(named);
    hidden(); // not studying
    await send({ ...study, ...named });
    expect(linhNow().driftedTo).toEqual(['video.example']);

    const gone = friend.next();
    await linh.close();
    await gone;
    expect(seen()).toBe(false);
    await friend.close();
  });

  it('allows at most 6 people live at once', async () => {
    const { roomId, owner } = await createRoom();
    const sockets = [await Socket.open(roomId, owner)];
    for (let i = 0; i < 5; i++) sockets.push(await Socket.open(roomId, (await join(roomId, `P${i}`)).cookie));
    const seventh = await join(roomId, 'Seventh');
    const res = await api(`/api/rooms/${roomId}/ws`, { cookie: seventh.cookie, headers: { Upgrade: 'websocket' } });
    const ws = res.webSocket!;
    const got = new Promise<string>((r) => ws.addEventListener('message', (e) => r(e.data as string)));
    ws.accept();
    expect(JSON.parse(await got)).toEqual({ t: 'full' });
    for (const s of sockets) await s.close();
  });
});
