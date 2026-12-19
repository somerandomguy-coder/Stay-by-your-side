# Stay by your side

A study-with-me room for a small group of friends. While you study on camera, the app also records a tiny, silent, 1 frame-per-second video of you. Friends who study later see that recording play back at real speed, so nobody studies alone.

You can't upload a video, and you can't skip ahead in one. The only way to see how a friend's session ended is to study as long as they did.

<!-- Demo clip goes here once the demo room has real footage (see "Demo room" below). -->

## How it works

```mermaid
flowchart LR
    subgraph browser [Browser]
        ui[React UI]
        rec[[Recorder worker: 1 fps, 1-minute MP4 pieces]]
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
    room --> r2
    room --> ai
    livec <-->|checked pass-through| worker
    worker --> sfu
    livec <-->|WebRTC| sfu
```

All ten design diagrams (data, sequences, state machines, cleanup, roles) are in [docs/diagrams](docs/diagrams/README.md). Why things are built this way is in [docs/decisions.md](docs/decisions.md), and the original plan is in [docs/PLAN.md](docs/PLAN.md).

## Measured numbers (step 0, real camera, Chrome on Windows)

| | Result |
|---|---|
| 30-minute test, 19.4 minutes of it with the tab hidden or minimized | no gap over 1.1 s in the 1 fps recording |
| 1 fps at 50 kbps | 10.6 MB per 30 min, about 211 MB per 10 h |
| 1 fps at 30 kbps (the app's setting) | about 127 MB per 10 h, by the same measurement |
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

For live video locally, put the SFU app's id and token in `.dev.vars` (copy `.dev.vars.example`). Never commit `.dev.vars`.

## Tests

```sh
npm run typecheck
npm test           # unit tests + Worker tests in the Workers runtime, with a fake clock
npm run e2e        # Playwright with Chrome's fake camera and mic (starts the dev server)
```

| Kind | Covers |
|---|---|
| Unit | 4am day boundary and daylight saving, default tiles, ranks, the unlock rule, retention |
| Worker | Endings, pausing while a friend is live, who stayed with you, join, PINs and the 15-minute lockout, password, creator controls, origin checks, the 6-person limit, upload limits, locked pieces, breaks, subtitles, 1st/2nd/3rd arrival, a session past 4am, the cleanup alarm, idle rooms |
| Browser | Blur, camera and mic released on Stop and removal, live video only with a friend present, join, PIN refusal, break card, recording while offline, refresh, playback, locked piece refused, subtitles, timelapse download |

The fake clock exists only in the test environment (`TEST_CLOCK`), never in production. GitHub runs all three on every push and pull request.

## Deploy (needs you)

1. Sign up at Cloudflare, add a payment method (Workers paid plan, $5/month), then `npx cf auth login`.
2. Create the bucket: `npx cf r2 buckets create stay-by-your-side-videos`.
3. Add the safety-net rule that deletes anything older than 35 days, with `npx cf r2 buckets lifecycle replace` or in the dashboard (R2 → bucket → Settings → Object lifecycle rules).
4. `npm run deploy`.
5. For live video, create a Realtime SFU app in the dashboard, then `npx cf workers secrets update SFU_APP_ID` and `npx cf workers secrets update SFU_APP_TOKEN`. TURN (`TURN_APP_ID`, `TURN_APP_TOKEN`) is optional but helps on strict networks.
6. Set a Cloudflare billing alert at $20.

## Demo room

Create a room, study in it with your own camera (only your own footage), then open **Room settings → Public demo room**. Anyone can then open `/demo/<room-id>` without a camera and see the recordings sped up 60×, since normal playback unlocks nothing without a camera.

## Privacy

- Room links are 128-bit random values, and there's no room search.
- Devices are remembered by an HttpOnly, Secure, SameSite cookie scoped to the room. Only its hash is stored.
- PINs and passwords are salted and hashed.
- You can blur your camera. The clear picture then never leaves your device.
- Friends can see how long you studied with their recording.
- Recordings never contain audio. Speech becomes text and the audio is thrown away.
- Recordings are kept 7 days. Each person's latest day is kept up to 30 days, and unused rooms delete themselves after 30 days.
- This repo is public: never commit `.dev.vars`, room links, or recordings of real people.
