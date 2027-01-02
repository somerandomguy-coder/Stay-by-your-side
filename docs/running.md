# Running it yourself

Tests, deploying, what it can cost, the demo room, and the numbers I measured. The short version is in the [README](../README.md).

## Tests

```sh
npm run typecheck
npm test           # unit tests + Worker tests in the Workers runtime, with a fake clock
npm run e2e        # Playwright with Chrome's fake camera and mic (starts the dev server)
```

| Kind | Covers |
|---|---|
| Unit | 4am day boundary and daylight saving, default tiles, ranks, the unlock rule, retention, what's visible on a screen, distractions and reminders |
| Worker | Spending limits, endings, pausing while a friend is live, who stayed with you, join, PINs and the 15-minute lockout, password, creator controls, origin checks, the 6-person limit, upload limits, locked pieces, breaks, subtitles, 1st/2nd/3rd arrival, a session past 4am, the cleanup alarm, idle rooms |
| Browser | A day that is over playing back for everyone, live video and sound between two people, and one of three people leaving (a stand-in replaces Cloudflare's SFU; `REAL_SFU=1` uses the real one), study timer, looks and themes, blur, camera and mic released on Stop and removal, live video only with a friend present, join, PIN refusal, break card, recording while offline, refresh, playback, locked piece refused, subtitles and correcting them, what is still being sent after Stop, the warning before closing too early, timelapse download, what's on your screen, the reminder and what friends see of it, the real extension in Chromium |

The fake clock exists only in the test environment (`TEST_CLOCK`), never in production. GitHub runs all three on every push and pull request.

## On my screen: the extension and the Windows helper

Both are packed when the site is built and offered in the room, under **On my screen**, at `/stay-extension.zip` and `/stay-helper-windows.zip`. They work with whatever address you host the site at.

- To work on the extension, load the `extension` folder itself at `chrome://extensions` with Developer mode on.
- The helper is optional. `helper/install.ps1` builds it with the C# compiler that comes with Windows and registers it for your account only. `install.ps1 -Uninstall` removes it. `StayHelper.exe --once` prints what it sees.
- It can't be tested on GitHub's machines. Try it by hand after changing it: [docs/plans/on-screen.md](plans/on-screen.md).

## Deploy

1. Sign up at Cloudflare and stay on the **free** Workers plan. Turn on R2 in the dashboard (it asks for a payment method), then run `npx cf auth login`.
2. Create the bucket: `npx cf r2 buckets create --name stay-by-your-side-videos`. Leave its public address off.
3. Add a rule that deletes anything older than 35 days, as a safety net: dashboard → R2 → bucket → Settings → Object lifecycle rules.
4. `npm run deploy`.
5. For live video, run `npm run setup:live` and paste your room's link. It creates a Realtime SFU app and stores three Worker secrets: `SFU_APP_ID`, `SFU_APP_TOKEN`, and `LIVE_ROOMS` (the only rooms allowed to use it). Run it again to allow another room. TURN (`TURN_APP_ID`, `TURN_APP_TOKEN`) is optional but helps on strict networks.
6. Set a budget alert: dashboard → Billing → Billable Usage.

## What it can cost

It's built to cost $0 and to stop instead of charging. On the free plan, Workers, Durable Objects and Workers AI refuse work past their free limits. R2 and live video would charge instead, so [worker/budget.ts](../worker/budget.ts) counts them for the whole site and refuses first:

| | Free each month | The app stops at | What happens then |
|---|---|---|---|
| Stored video | 10 GB | 8 GB | Recordings wait on your device and upload when there's room |
| Uploads | 1 million | 800,000 | Same |
| Live video | 1,000 GB | 700 GB, approved rooms only | Friends see recordings instead |
| Pictures in Our days | 10 million reads | 5 million | Our days waits for next month |
| Subtitles | about 214 minutes a day | 200 minutes a day | New speech isn't written down until the next day. Speech counts double for people with a word list |

The live video number is an estimate from how many people are connected, because the video itself doesn't pass through the Worker. Upgrading to the paid Workers plan removes the free plan's hard stop, so set spending limits there first.

## Demo room

Create a room, study in it with your own camera (only your own footage), then open **Room settings → Public demo room**. Anyone can then open `/demo/<room-id>` without a camera and see the recordings sped up 60×, since normal playback unlocks nothing without a camera.

## Measured numbers (step 0, real camera, Chrome on Windows)

| | Result |
|---|---|
| 30-minute test, 19.4 minutes of it with the tab hidden or minimized | no gap over 1.1 s in the 1 fps recording |
| 1 fps at 50 kbps | 10.6 MB per 30 min, about 211 MB per 10 h |
| 1 fps at 30 kbps (the app's setting until January 2027) | about 127 MB per 10 h, by the same measurement |
| 15 fps at 30 kbps (the app's setting) | about 139 MB per 10 h: 168 minutes of real studying, no gaps, largest minute 0.24 MB |
| 1 frame every 5 s | about 14 MB per 10 h |
| 3 s clip every 30 s | about 103 MB per 10 h |

The camera test tool is in [tools/camera-test](../tools/camera-test).
