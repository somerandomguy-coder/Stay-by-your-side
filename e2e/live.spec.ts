// Live video and sound between two people, through a stand-in for Cloudflare's SFU: a third page that
// answers the same API with real WebRTC connections. Everything but Cloudflare itself is the real thing.
// Like Cloudflare, it drops a whole connection when the first track on it is closed, and tells nobody.
import { expect, test, type Browser, type Page } from '@playwright/test';

/** Runs in the stand-in's page. One connection per session; received tracks are forwarded to whoever asks. */
function sfu() {
  type Track = { trackName: string; sessionId?: string; mid?: string };
  const sessions = new Map<string, RTCPeerConnection>();
  const received = new Map<string, MediaStreamTrack>();
  const dead = new Set<string>();
  const drop = (id: string) => {
    dead.add(id);
    const lost = [...received].filter(([key]) => key.startsWith(id)).map(([, track]) => track);
    for (const pc of sessions.values()) for (const s of pc.getSenders()) if (s.track && lost.includes(s.track)) void s.replaceTrack(null);
    for (const s of sessions.get(id)!.getSenders()) void s.replaceTrack(null);
  };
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
    if (dead.has(id)) return { errorCode: 'session_error', errorDescription: 'Session appears to be disconnected.' };
    if (action === 'renegotiate') { await pc.setRemoteDescription(body!.sessionDescription!); return {}; }
    if (action === 'tracks/close') {
      const first = pc.getTransceivers()[0]?.mid;
      const sessionDescription = await answer(pc, body!.sessionDescription!);
      if (body!.tracks!.some((t) => t.mid === first)) drop(id);
      return { sessionDescription };
    }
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
}
async function study(page: Page) {
  await page.getByRole('button', { name: 'Start studying' }).click();
  await expect(page.locator('.badge.rec')).toBeVisible();
}

/** Opens pages that share one stand-in. */
async function group(browser: Browser) {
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
  return { person, errors };
}

test('two friends see and hear each other live, across a break and a refresh', async ({ browser }) => {
  const { person, errors } = await group(browser);

  const linh = await person();
  await linh.goto('/');
  await linh.getByLabel('Room name').fill('Together');
  await enter(linh, 'Linh', 'Create');
  await study(linh);
  const an = await person();
  await an.goto(linh.url());
  await enter(an, 'An', 'Join');
  await study(an);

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
  expect(errors).toEqual([]);
});

/** Whose live picture is moving on this page right now. */
const moving = (page: Page) => page.evaluate(async () => {
  const frames = () => new Map([...document.querySelectorAll('.tile.live')].map((t) => {
    const v = t.querySelector('video')!;
    return [t.querySelector('.tile-name')!.textContent!, v.srcObject ? v.getVideoPlaybackQuality().totalVideoFrames : 0];
  }));
  const before = frames();
  await new Promise((r) => setTimeout(r, 1000));
  return [...frames()].filter(([name, n]) => n > (before.get(name) ?? 0)).map(([name]) => name).sort().join(' ');
});

test('someone leaving does not take anyone else’s live video with them', async ({ browser }) => {
  const { person, errors } = await group(browser);
  const nam = await person(), an = await person(), linh = await person();
  await nam.goto('/');
  await nam.getByLabel('Room name').fill('Three');
  await enter(nam, 'Nam', 'Create');
  await study(nam);
  // An and Linh watch Nam before they start themselves, so Nam's video is the first on their side.
  for (const [page, name] of [[an, 'An'], [linh, 'Linh']] as const) {
    await page.goto(nam.url());
    await enter(page, name, 'Join');
    await expect.poll(() => moving(page), { timeout: 30_000 }).toContain('Nam');
    await study(page);
  }
  const everyone = async () => {
    await expect.poll(() => moving(nam), { timeout: 30_000 }).toBe('An Linh');
    await expect.poll(() => moving(an), { timeout: 30_000 }).toBe('Linh Nam');
    await expect.poll(() => moving(linh), { timeout: 30_000 }).toBe('An Nam');
  };
  await everyone();

  await nam.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(an.locator('.tile.live')).toHaveCount(1);
  await an.waitForTimeout(3000);
  expect(await moving(an)).toBe('Linh');
  expect(await moving(linh)).toBe('An');

  await nam.reload();
  await study(nam);
  await everyone();
  expect(errors).toEqual([]);
});
