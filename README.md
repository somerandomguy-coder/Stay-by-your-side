# Stay by your side

A study-with-me room for a small group of friends. While you study on camera, the app also records a tiny, silent, 15 frames-per-second video of you. Friends who study later see that recording play back at real speed, so nobody studies alone.

You can't upload a video, and you can't skip ahead in one. The only way to see how a friend's session ended is to study as long as they did.

<!-- Demo clip goes here once the demo room has real footage (see "Demo room" below). -->

## How it works

```mermaid
flowchart LR
    subgraph browser [Browser]
        ui[React UI]
        rec[[Recorder worker: 15 fps, 1-minute MP4 pieces]]
        queue[(IndexedDB upload queue)]
        play[Playback: decode + cross-fade]
        speech[Speech detector]
        livec[partytracks client]
    end
    subgraph cf [Cloudflare]
        worker[Worker: Hono API + static files]
        room[(Room Durable Object: SQLite, presence, alarm)]
        r2[(R2: private video pieces)]
        ai[Workers AI: Whisper]
        sfu[Realtime SFU: live video]
    end
    ui <-->|WebSocket presence| worker
    worker <--> room
    rec --> queue -->|PUT piece| worker
    play -->|next unlocked pieces| worker
    speech -->|clip| worker
    room <--> budget[(Budget: spending limits)]
    room --> r2
    room --> ai
    livec <-->|checked pass-through| worker
    worker --> sfu
    livec <-->|WebRTC| sfu
```

All eleven design diagrams (data, sequences, state machines, cleanup, roles) are in [docs/diagrams](docs/diagrams/README.md). Why things are built this way is in [docs/decisions.md](docs/decisions.md), and the original plan is in [docs/PLAN.md](docs/PLAN.md).

## Measured numbers (step 0, real camera, Chrome on Windows)

| | Result |
|---|---|
| 30-minute test, 19.4 minutes of it with the tab hidden or minimized | no gap over 1.1 s in the 1 fps recording |
| 1 fps at 50 kbps | 10.6 MB per 30 min, about 211 MB per 10 h |
| 1 fps at 30 kbps (the app's setting until December 2026) | about 127 MB per 10 h, by the same measurement |
| 15 fps at 30 kbps (the app's setting) | about 142 MB per 10 h in Chrome, from 1 minute of real footage; a full hour isn't measured yet |
| 1 frame every 5 s | about 14 MB per 10 h |
| 3 s clip every 30 s | about 103 MB per 10 h |

The camera test tool is in [tools/camera-test](tools/camera-test).

## Run it locally

Needs Node 24 and Chrome or Edge (Safari 18+ works, and Firefox works with a warning).

```sh
npm install
npm run dev        # http://localhost:5173
```

Locally, a stand-in replaces Whisper, and live video stays off until the SFU secrets are set. Recording, playback, breaks, ranks and cleanup all work without a Cloudflare account. To use the real Whisper locally, sign in and run `CF_REMOTE=1 npm run dev`.

For live video locally, run `npm run setup:live` once, then `npm run dev:live`. The keys land in `.dev.vars.live`, which git ignores.

## Tests

```sh
npm run typecheck
npm test           # unit tests + Worker tests in the Workers runtime, with a fake clock
npm run e2e        # Playwright with Chrome's fake camera and mic (starts the dev server)
```

| Kind | Covers |
|---|---|
| Unit | 4am day boundary and daylight saving, default tiles, ranks, the unlock rule, retention |
| Worker | Spending limits, endings, pausing while a friend is live, who stayed with you, join, PINs and the 15-minute lockout, password, creator controls, origin checks, the 6-person limit, upload limits, locked pieces, breaks, subtitles, 1st/2nd/3rd arrival, a session past 4am, the cleanup alarm, idle rooms |
| Browser | Live video and sound between two people (a stand-in replaces Cloudflare's SFU; `REAL_SFU=1` uses the real one), study timer, looks and themes, blur, camera and mic released on Stop and removal, live video only with a friend present, join, PIN refusal, break card, recording while offline, refresh, playback, locked piece refused, subtitles and correcting them, what is still being sent after Stop, the warning before closing too early, timelapse download |

The fake clock exists only in the test environment (`TEST_CLOCK`), never in production. GitHub runs all three on every push and pull request.

## Deploy

1. Sign up at Cloudflare and stay on the **free** Workers plan. Turn on R2 in the dashboard (it asks for a payment method), then run `npx cf auth login`.
2. Create the bucket: `npx cf r2 buckets create --name stay-by-your-side-videos`. Leave its public address off.
3. Add a rule that deletes anything older than 35 days, as a safety net: dashboard → R2 → bucket → Settings → Object lifecycle rules.
4. `npm run deploy`.
5. For live video, run `npm run setup:live` and paste your room's link. It creates a Realtime SFU app and stores three Worker secrets: `SFU_APP_ID`, `SFU_APP_TOKEN`, and `LIVE_ROOMS` (the only rooms allowed to use it). Run it again to allow another room. TURN (`TURN_APP_ID`, `TURN_APP_TOKEN`) is optional but helps on strict networks.
6. Set a budget alert: dashboard → Billing → Billable Usage.

## What it can cost

It's built to cost $0 and to stop instead of charging. On the free plan, Workers, Durable Objects and Workers AI refuse work past their free limits. R2 and live video would charge instead, so [worker/budget.ts](worker/budget.ts) counts them for the whole site and refuses first:

| | Free each month | The app stops at | What happens then |
|---|---|---|---|
| Stored video | 10 GB | 8 GB | Recordings wait on your device and upload when there's room |
| Uploads | 1 million | 800,000 | Same |
| Live video | 1,000 GB | 700 GB, approved rooms only | Friends see recordings instead |
| Subtitles | about 214 minutes a day | 200 minutes a day | New speech isn't written down until the next day. Speech counts double for people with a word list |

The live video number is an estimate from how many people are connected, because the video itself doesn't pass through the Worker. Upgrading to the paid Workers plan removes the free plan's hard stop, so set spending limits there first.

## Demo room

Create a room, study in it with your own camera (only your own footage), then open **Room settings → Public demo room**. Anyone can then open `/demo/<room-id>` without a camera and see the recordings sped up 60×, since normal playback unlocks nothing without a camera.

## Privacy

- Room links are 128-bit random values, and there's no room search.
- Devices are remembered by an HttpOnly, Secure, SameSite cookie scoped to the room. Only its hash is stored.
- PINs and passwords are salted and hashed.
- You can blur your camera. The clear picture then never leaves your device.
- Friends can see how long you studied with their recording.
- You can share your recording with your other rooms (off by default). Friends there aren't told which other rooms you're in.
- Recordings never contain audio. Speech becomes text and the audio is thrown away. Your own word list stays in your browser and is sent only along with your speech.
- Recordings are kept 7 days. Each person's latest day is kept up to 30 days, and unused rooms delete themselves after 30 days.
- This repo is public: never commit `.dev.vars`, room links, or recordings of real people.
