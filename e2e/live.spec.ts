// Live video and sound between two people, through a stand-in for Cloudflare's SFU: a third page that
// answers the same API with real WebRTC connections. Everything but Cloudflare itself is the real thing.
import { expect, test, type Page } from '@playwright/test';

/** Runs in the stand-in's page. One connection per session; received tracks are forwarded to whoever asks. */
function sfu() {
  type Track = { trackName: string; sessionId?: string; mid?: string };
  const sessions = new Map<string, RTCPeerConnection>();
  const received = new Map<string, MediaStreamTrack>();
  const complete = async (pc: RTCPeerConnection) => {
    if (pc.iceGatheringState !== 'complete') await new Promise<void>((done) => {
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && done());
    });
    return { type: pc.localDescription!.type, sdp: pc.localDescription!.sdp };
  };
  const answer = async (pc: RTCPeerConnection, offer: RTCSessionDescriptionInit) => {
    await pc.setRemoteDescription(offer);
    await pc.setLocalDescription(await pc.createAnswer());
    return complete(pc);
  };
  (window as unknown as { sfu: unknown }).sfu = async (path: string, body: { sessionDescription?: RTCSessionDescriptionInit; tracks?: Track[] } | null) => {
    if (path === 'generate-ice-servers') return { iceServers: [] };
    if (path === 'sessions/new') {
      const id = crypto.randomUUID();
      sessions.set(id, new RTCPeerConnection({ bundlePolicy: 'max-bundle' }));
      return { sessionId: id };
    }
    const [, id, ...rest] = path.split('/');
    const pc = sessions.get(id)!;
    const action = rest.join('/');
    if (action === 'renegotiate') { await pc.setRemoteDescription(body!.sessionDescription!); return {}; }
    if (action === 'tracks/close') return { sessionDescription: await answer(pc, body!.sessionDescription!) };
    if (action !== 'tracks/new') throw new Error(`unknown: ${path}`);
    if (body!.sessionDescription) { // someone sends tracks
      const sessionDescription = await answer(pc, body!.sessionDescription);
      for (const t of body!.tracks!) {
        const { track } = pc.getTransceivers().find((x) => x.mid === t.mid)!.receiver;
        received.set(`${id}/${t.trackName}`, track);
        if (track.kind !== 'audio') continue;
        const el = new Audio(); // Chrome only decodes received sound, and so can only forward it, while it's playing
        el.srcObject = new MediaStream([track]);
        el.muted = true;
        void el.play();
      }
      return { tracks: body!.tracks, sessionDescription };
    }
    const added = body!.tracks!.map((t) => ({ t, tr: pc.addTransceiver(received.get(`${t.sessionId}/${t.trackName}`)!, { direction: 'sendonly' }) }));
    await pc.setLocalDescription(await pc.createOffer());
    const sessionDescription = await complete(pc);
    return { tracks: added.map(({ t, tr }) => ({ ...t, mid: tr.mid })), requiresImmediateRenegotiation: true, sessionDescription };
  };
}

async function useStandIn(page: Page, server: Page) {
  if (process.env.REAL_SFU) return; // npm run setup:live first; sends a few MB through Cloudflare
  await page.route('**/api/rooms/*/live/**', async (r) => {
    const path = new URL(r.request().url()).pathname.split('/live/')[1];
    const json = await server.evaluate(([p, b]) => (window as unknown as { sfu: (p: string, b: unknown) => Promise<unknown> }).sfu(p as string, b), [path, r.request().postDataJSON()]);
    await r.fulfill({ json }).catch(() => { /* the page has gone */ });
  });
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const room = ws.connectToServer();
    room.onMessage((m) => {
      const msg = JSON.parse(String(m));
      if (msg.t === 'state') msg.liveEnabled = true;
      ws.send(JSON.stringify(msg));
    });
  });
}

/** Frames shown so far in the friend's live tile, and whether the picture is more than black. */
const picture = (page: Page) => page.evaluate(() => {
  const v = document.querySelector('.tile.live video') as HTMLVideoElement | null;
  if (!v || v.readyState < 2 || !v.videoWidth) return 0;
  const c = document.createElement('canvas');
  c.width = 32; c.height = 18;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(v, 0, 0, 32, 18);
  return ctx.getImageData(0, 0, 32, 18).data.some((x, i) => i % 4 !== 3 && x > 40) ? v.getVideoPlaybackQuality().totalVideoFrames : 0;
});
const movesOn = async (page: Page) => {
  await expect.poll(() => picture(page), { timeout: 30_000 }).toBeGreaterThan(0);
  const before = await picture(page);
  await expect.poll(() => picture(page), { timeout: 10_000 }).toBeGreaterThan(before);
};
/** The loudest the friend's sound gets in three seconds. */
const loudness = (page: Page) => page.evaluate(async () => {
  const el = document.querySelector('.tile.live audio') as HTMLAudioElement;
  if (!el?.srcObject) return 0;
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  ctx.createMediaStreamSource(el.srcObject as MediaStream).connect(an);
  const data = new Uint8Array(an.fftSize);
  let max = 0;
  for (let i = 0; i < 60; i++) {
    an.getByteTimeDomainData(data);
    for (const x of data) max = Math.max(max, Math.abs(x - 128));
    await new Promise((r) => setTimeout(r, 50));
  }
  await ctx.close();
  return max;
});

async function enter(page: Page, name: string, button: string) {
  await page.getByLabel('Your name', { exact: true }).fill(name);
  await page.getByLabel(/PIN/).fill('1234');
  await page.getByRole('button', { name: button }).click();
  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect(page.locator('.badge.rec')).toBeVisible();
}

test('two friends see and hear each other live, across a break and a refresh', async ({ browser }) => {
  const server = await (await browser.newContext()).newPage();
  await server.goto('/');
  // Opening a camera lets this page use real local addresses instead of hidden ones.
  await server.evaluate(async () => { await navigator.mediaDevices.getUserMedia({ video: true }); });
  await server.evaluate(sfu);
  const errors: string[] = [];
  const person = async () => {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await useStandIn(page, server);
    return page;
  };

  const linh = await person();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Together');
  await enter(linh, 'Linh', 'Create');
  const an = await person();
  await an.goto(linh.url());
  await enter(an, 'An', 'Join');

  await movesOn(linh);
  await movesOn(an);

  await linh.getByRole('button', { name: 'Mic on' }).click();
  await expect.poll(() => loudness(an), { timeout: 30_000 }).toBeGreaterThan(5);
  await linh.getByRole('button', { name: 'Mic off' }).click();

  // A break shows the card; coming back, the video returns.
  await linh.getByRole('button', { name: 'Take a break' }).click();
  await expect(an.locator('.break-card')).toContainText('Linh');
  await linh.getByRole('button', { name: 'Back to studying' }).click();
  await movesOn(an);

  // So does a refresh, for both of them.
  await linh.reload();
  await linh.getByRole('button', { name: 'Start studying' }).click();
  await movesOn(an);
  await movesOn(linh);

  // And moving into the side window and back.
  await linh.getByRole('button', { name: 'Side window' }).click();
  const frames = () => linh.evaluate(() => {
    const small = (window as unknown as { documentPictureInPicture: { window: Window } }).documentPictureInPicture.window;
    return (small.document.querySelector('.tile.live video') as HTMLVideoElement).getVideoPlaybackQuality().totalVideoFrames;
  });
  await expect(linh.locator('.away')).toBeVisible();
  const shown = await frames();
  await expect.poll(frames).toBeGreaterThan(shown + 5);
  await linh.getByRole('button', { name: 'Bring them back here' }).click();
  await movesOn(linh);
  expect(errors).toEqual([]);
});
