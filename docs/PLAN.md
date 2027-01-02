# Stay by your side: build plan

Written 2026-12-20. Target: steps 1-5 usable by friends on 2026-12-21.

## Status (2026-12-20)

Code for steps 1-9 is written and tested (unit, Worker and browser tests with a fake camera). Step 0 ran on a real camera: hidden tabs keep recording, and the recorder now uses 30 kbps to stay under 150 MB per 10 hours. It records 15 frames per second (see "Motion-aware recording"). The app is deployed on `workers.dev`, on the free plan, with its own spending limits; recording, playback and real subtitles were checked there with a fake camera and a computer voice. Still to do with you: the SFU app and its secret, the three-device test in step 4, real voices for subtitles, a 1-hour timelapse check, demo footage and the README clip.

## What it is

A study-with-me room for a small group of friends. While you study on camera, the app also records a tiny, silent, low-frame-rate video of you. Friends who study later see that recording play back at real speed, so nobody studies alone.

You can't upload a video, and you can't skip ahead in one. The only way to see how a friend's session ended is to study as long as they did.

## Product rules

### Rooms and people

- A room is reached by a hard-to-guess link, with an optional password. There is no login and no room search in v1.
- At most 6 people are live at once.
- The first device to use a name in a room owns it. Using that name on another device needs the PIN chosen at first join.
- The creator can reset PINs, remove people and delete the room.
- Each room has a timezone (taken from the creator) and a language: English, Vietnamese or Chinese. Anyone can change the language for themselves.
- A room unused for 30 days deletes itself and its videos.

### The study day

- A new day starts at 4am in the room's timezone. A session belongs to the day it started, even if it runs past 4am.
- Each person has one recording per day. Several sessions, refreshes and dropped connections all add to the same recording, with the gaps cut out.
- A day with less than 1 minute recorded in total is discarded.
- Recordings are kept for 7 days. Each person's latest study day is kept for up to 30 days.

### Who you see

| Situation | Default tiles |
|---|---|
| You're first today | Everyone's last study day, up to 5 most recent. They stay when others arrive later. |
| Others already studied today | Only those people: live if online, recorded if not |
| A friend comes online | Their live video replaces their recording |

- Anyone can add or remove recordings, for their own view only.
- You get a "1st today", "2nd today" (and so on) badge after your first recorded minute. It never changes that day.
- Recordings carry a label such as "from yesterday", so they're never mistaken for live.

### Playback

- A recording starts at its minute 0 when you start studying or add it.
- It plays at real speed. There is no seek bar, no speed control and no display of the total length.
- When it ends, the last frame stays up with "Linh finished after 4h".
- If Linh comes back and records more, it plays on from where you had got to, and it says so when there is nothing more yet.
- Only time with your camera on and not on break moves recordings forward.
- People without a camera can watch live friends, but get no badge and unlock nothing.

### Recording, breaks and sound

- If your camera is on, you're being recorded. A "recording" badge is always visible.
- Pausing starts a break: live friends see a break card with your name, a timer and a status (☕ 🍜 🚶 😴). Breaks are cut from the recording.
- The mic is off by default, and it also works when you're alone, so you can leave a message for whoever reaches that moment.
- Recordings never contain audio. Words spoken with the mic on become subtitles, after a visible "subtitles are being saved" notice. A line stays until the next one, for up to 30 seconds.
- You can delete your own recordings, and correct or delete your subtitle lines, at any time.

- You can blur your whole picture. It is blurred before anything is recorded or sent, so the clear picture never leaves your device.

### Who stayed with you

- When a friend studies with your recording, you're told: "Nam studied with you for 3h and stayed to the end."
- It appears once when you open the room, and stays listed under "My recording".
- Only the person in the recording sees it. Viewers are told that it's shared.
- There are no scores, streaks or rankings built on it.

### Not in v1

Phone recording, room search, text chat, Pomodoro, streaks, break music.

## What the research changed (2026-12-20)

**Positioning.** No app was found that replays a friend's recorded session beside you at real speed. Study timelapses with friend groups are common, though, so the timelapse is an extra and the company is the product: "Your friends study with you, even when they're offline." The search was mostly in English, and the store reviews of two close rivals couldn't be read.

**Closest rivals**

| App | What it does | What it lacks |
|---|---|---|
| Thaw | Friends who study at different hours melt one shared block of ice. Optional camera sends a still every 15 seconds. | Playback of a friend's session |
| Komogon, StudyProof, StudyReel, Latent | Timelapses and friend groups | Video is something to look at afterwards, not company while you study |
| Focusmate | Booked one-to-one sessions with strangers | Company when the partner doesn't show up, the top complaint |
| StudyStream | Large public rooms | Personal connection; users ask for smaller, private rooms |

**Main risk.** In one experiment with 60 students (read only as a summary), a recorded study video worked no better than studying alone. Those were strangers and a short task. The bet is that a *friend's* recording is different, so ask the first users directly after a week.

**What was learned, and the response**

| Problem seen elsewhere | Response |
|---|---|
| A recording can't notice you, so there's no accountability | "Who stayed with you" (step 9) |
| Heat and battery drain over long sessions | No live video while you're alone (step 9), plus a 3-hour test by hand |
| Discomfort with being on camera | Blur option (step 9) |
| Wrong study day for people in other timezones | Known limit: one timezone per room. Reconsider if a friend abroad complains. |
| The timer keeps counting after you stop studying | Known limit: an empty chair still counts. Left alone. If you have your own screen watched, friends see when you drift (step 13), but the timer still counts. |
| Streaks and leaderboards stress some people | Stay out of v1 |

## Architecture

Everything runs on Cloudflare, as one TypeScript project.

```mermaid
flowchart LR
  subgraph Browser
    UI[React + Vite UI]
    REC[Recorder worker]
    Q[(IndexedDB upload queue)]
    PLAY[Playback]
  end
  W[Worker: API + static files]
  DO[(Room object: SQLite + presence)]
  R2[(R2: 1-minute video pieces)]
  SFU[Realtime SFU: live video]
  AI[Workers AI: Whisper]

  UI <-->|WebSocket: presence| DO
  UI <-->|WebRTC| SFU
  REC --> Q --> W
  PLAY -->|next unlocked piece| W
  W --> DO
  W --> R2
  W --> AI
  W -->|keeps SFU secret server-side| SFU
```

| Part | Choice | Why |
|---|---|---|
| Frontend | React + Vite | No server rendering needed |
| API | Worker with Hono | Serves the site and the API from one address |
| Room state | One Durable Object per room, with its own SQLite | Someone must know who's in the room right now. It sleeps when idle. |
| Video storage | Private R2 bucket | 10 GB free and no download fees |
| Live video | Realtime SFU through `partytracks` | Each person uploads once instead of five times, which matters over 10 hours on a laptop |
| Subtitles | Workers AI `whisper-large-v3-turbo` | About $0.0005 per audio minute, and accepts a language setting |
| Video files | WebCodecs + `mediabunny` | Writes small standard MP4 pieces in the browser |

No separate database. D1 is only needed once public room search exists.

### Recording

1. Open the camera once, at 640x360. The same track feeds live video and the recorder.
2. A Web Worker takes 15 frames per second (`RECORD_FPS`) and encodes them with WebCodecs at 30 kbps. Try H.264 first, and fall back to VP8 using `VideoEncoder.isConfigSupported`.
3. Every 60 seconds of active time becomes one standalone piece that starts with a keyframe.
4. The piece goes into IndexedDB first, then uploads in order. It is removed only after the server confirms it, so bad Wi-Fi loses nothing.
5. Closing the tab loses at most the piece in progress.

How frames are read depends on the browser:

| Browser | Method |
|---|---|
| Chrome, Edge | `MediaStreamTrackProcessor` on the page, stream transferred to the worker |
| Safari 18+ | `MediaStreamTrackProcessor` inside the worker |
| Firefox | Not supported: draw the video to a canvas on a worker timer. May fail in hidden tabs. |

### Keeping uploads live-only

The server accepts a piece only from the person's one active recorder, at most 60 seconds and 2 MB each. Total recorded time may not exceed the real time since the session started. This stops casual cheating. Someone determined could still fake a camera, and that's acceptable.

### Locked playback

The room object tracks `active_ms` for each person per day: time connected, camera on, not on break. It is computed from state changes, so no per-second messages are needed. A disconnect under 2 minutes still counts if the person comes back.

When a recording is added, its starting point is saved as `base_active_ms`. While that friend is live, their recording is paused for you, so it continues from the same moment when they leave. Then:

```
unlocked_ms = viewer.active_ms - view.base_active_ms   (frozen while paused)

normal piece: released when piece.start_ms <= unlocked_ms + 120_000
final piece:  released when piece.start_ms <= unlocked_ms
```

- Refused requests all return the same "not yet" answer, so the client can't tell where the end is.
- Subtitle lines and the "this is the end" flag arrive only with their released piece.
- The server enforces the limit. The browser handles smooth display, cross-fading between frames.

### Live video

- 360p, 15fps, capped at 300 kbps per person.
- The Worker checks room membership before passing any request to the SFU. The SFU secret never reaches the browser.
- Nothing is sent while nobody else is in the room. Sending starts when someone arrives, and stops 15 seconds after the last one leaves.
- The SFU drops a track after 30 seconds without data. A break therefore unpublishes the track, and coming back publishes a new one.

### Data

SQLite inside each room object:

| Table | Main columns |
|---|---|
| `room` | name, password_hash, timezone, language, last_used_at |
| `member` | id, name, pin_hash, is_owner, language, removed_at |
| `device` | token_hash, member_id |
| `study_day` | member_id, day_key, started_at, active_ms, recorded_ms, rank |
| `piece` | id, member_id, day_key, start_ms, duration_ms, r2_key, codec |
| `line` | member_id, day_key, at_ms, text |
| `view` | viewer_id, viewer_day, member_id, day_key, base_active_ms, paused_at_ms, added, hidden |

R2 keys: `rooms/{roomId}/{memberId}/{dayKey}/{pieceId}.mp4`

### API

| Route | Purpose |
|---|---|
| `POST /api/rooms` | Create a room |
| `POST /api/rooms/:id/join` | Join with name, plus password or PIN if needed |
| `GET /api/rooms/:id/ws` | Presence: camera on/off, break, mic, live track info |
| `PUT /api/rooms/:id/pieces/:pieceId` | Upload a piece. Safe to retry. |
| `GET /api/rooms/:id/reels/:memberId/:dayKey/next?from=` | Details and subtitles for unlocked pieces |
| `GET /api/rooms/:id/pieces/:pieceId` | Video bytes, after the unlock check |
| `POST /api/rooms/:id/speech` | One speech clip in, one subtitle line saved, audio discarded |
| `PUT /api/rooms/:id/lines/:lineId` | Correct one of your subtitle lines, also in rooms it was shared with |
| `GET /api/rooms/:id/days` | Days that are over, and who studied how long |
| `GET /api/rooms/:id/days/:dayKey` | Each person's recorded minutes on that day: id, start, length |
| `GET /api/rooms/:id/days/:dayKey/stills?ids=` | The first picture of up to 32 of those minutes |
| `DELETE /api/rooms/:id/reels/:memberId/:dayKey` | Delete your own recording |
| `/api/rooms/:id/live/*` | Checked pass-through to the SFU |
| `/api/rooms/:id/admin/*` | Reset PIN, remove person, delete room |

### Security and privacy

- Room IDs are 128-bit random values.
- The device token sits in an HttpOnly, Secure, SameSite cookie scoped to its room. Only its hash is stored.
- PINs and passwords are salted and hashed. Five wrong tries lock that name for 15 minutes.
- The WebSocket and all write routes check the request's origin.
- The bucket is private. Every video request goes through the membership and unlock checks.
- **This repo is public.** Never commit `.dev.vars`, room links, or any recording of a real person.

### Cleanup

One alarm per room runs daily at 4am room time. It deletes expired recordings (R2 first, then the rows), discards days under 1 minute, and deletes idle rooms. An R2 rule that deletes anything older than 35 days is the safety net.

## Cost

**Decided 2026-12-20: no surprise bills.** The site stays on the free Workers plan and pauses a feature before it would cost money (8 GB stored, 800,000 uploads and 700 GB of live video a month, 200 minutes of subtitles a day). The table below is what the heaviest use would cost without those limits. See "What it can cost" in the README.

| Item | Included | Heaviest use: 6 people, 10h every day | Extra |
|---|---|---|---|
| Workers paid plan | | | $5.00 |
| Live video | 1,000 GB/month | about 1,200 GB | about $11 |
| Storage | 10 GB | about 4 GB at 100 MB per day each | $0 |
| Subtitles | about 3.5h of speech per day | 6h of speech per day | about $2.50 |
| **Total** | | | **about $19/month** |

The 100 MB figure is an estimate that step 0 must confirm. The app itself enforces the limits that protect the budget: 6 live people, 300 kbps, 16 recorded hours per person per day, and 2 hours of transcribed speech per person per day. Set a Cloudflare billing alert at $20 as well.

## Build order

Steps 1-5 must work by tomorrow. Steps 6-8 slip first.

### Step 0: Prove the risky part *(needs you)*

You'll study with the tab hidden behind other windows, where browsers slow pages down. If frames stop arriving, the product doesn't work, so this comes before any UI.

- [x] Build a bare test page that records the real camera.
- [x] Record 30 minutes in Chrome with the tab hidden and the window minimized for part of it.
- [x] From the same camera, save three styles: (a) 1 frame per 5s, (b) 1fps, (c) a 3s clip every 30s.
- [x] Note the file sizes, then choose the style by watching all three. At 50 kbps, 10 hours projected to 14 MB (a), 211 MB (b) and 103 MB (c). Both (b) and (c) were fun to watch. Chosen for now: (b), since lowered to 30 kbps, about 127 MB if size follows bitrate.

**Done when:** no gap is longer than 3 seconds in the 1fps recording, its size projects to under 150 MB per 10 hours, and you've picked a style.

**If hidden tabs fail:** try holding an open WebRTC connection, which Chrome exempts from its strictest slowdown. The last resort is a small always-visible pop-out window.

### Step 1: Rooms, names and PINs

- [x] Project setup: React, Vite, Worker, room object, R2, tests, automatic checks on GitHub.
- [x] Create a room, join it, password, PIN on a second device, creator controls.
- [x] First deploy to `workers.dev`.

**Done when:** two browsers can join one deployed room, and a third can't take a used name without its PIN.

### Step 2: Recording and locked playback

- [x] Recorder, upload queue, piece storage.
- [x] `active_ms` tracking, unlock rule, playback tile, ending card.
- [x] Recording badge and delete button.

**Done when:** a recording survives a refresh and 5 minutes offline, plays back at real speed, and direct requests for a locked piece are refused.

### Step 3: Daily order and badges

- [x] 4am day boundary, default tiles, add/remove recordings, rank badges.
- [x] Daily cleanup alarm.

**Done when:** tests with a fake clock cover 1st, 2nd and 3rd arrival, a session crossing 4am, a daylight-saving change, and the 7-day and 30-day limits.

### Step 4: Live video *(needs you: run `npm run setup:live`)*

- [x] Publish and receive camera and mic, tested between two browsers with a stand-in for the SFU (`e2e/live.spec.ts`).
- [x] Swap a recording for live video when a friend arrives, and back when they leave.
- [x] One command that creates the SFU app and stores its secret without showing it.
- [x] Three people through Cloudflare's real SFU, one of them leaving, taking a break and coming back (3 January 2027, by script).
- [ ] The same test through Cloudflare's real SFU (`REAL_SFU=1 npx playwright test e2e/live.spec.ts`).

**Done when:** three real devices on at least two networks stay connected for 30 minutes while still recording.

### Step 5: Breaks

- [x] Pause and resume across recording, playback and live video.
- [x] `BreakScene` component receiving `{ name, status, startedAt }`, chosen from a registry, so music and effects can be added without touching room logic.

**Done when:** a 5-minute break adds nothing to the recording and unlocks nothing.

**Friends can start using it here.**

### Step 6: Subtitles

- [x] Detect speech in the browser while the mic is on, in clips up to 30 seconds.
- [x] Transcribe with the person's language, save the line at its recording position, discard the audio.
- [x] Show lines during playback, and let people delete their own.

Cloudflare doesn't document accepted audio formats, so test 16 kHz mono WAV first.

**Done when:** one spoken sentence in each of the three languages appears at the right moment, and 10 minutes of silence produces no lines.

### Step 7: Timelapse download

- [x] Re-encode your own day in the browser into a 1-4 minute MP4.

**Done when:** a 1-hour recording downloads and plays in a normal video player.

### Step 8: Demo room and resume polish

- [ ] A demo room a recruiter can open alone, using only your own footage, with no camera required. It must show a time-compressed example, since normal playback unlocks nothing without a camera.
- [x] README with a short demo clip, the diagram above and measured numbers.
- [x] Short decision notes: why 1fps, why a room object, why an SFU, how the unlock rule works.
- [ ] Optional: move to `stay.nicholasnamle.dev`.

### Step 9: Changes from the research

- [x] "Who stayed with you": a note when you open the room, and a list under "My recording".
- [x] Send no live video or sound while you're alone in the room.
- [x] Blur option, applied before recording and sending.
- [x] Keep the laptop screen awake while you study with the room visible.
- [x] A timer on your own tile: time studied today, standing still on breaks.
- [x] "Friends' recordings" and "My recording" say what they are for, and "My recording" shows a still from the day.
- [ ] 3-hour battery and heat test on a real laptop *(needs you)*.

Bugs found while reviewing the code:

- [x] Watching a recording decoded up to about 1,300 frames a second instead of about 1. Fixed with one decoder per piece: [playback-performance.md](playback-performance.md).
- [x] A recording counted as unfinished for up to 3 hours after Stop, so "finished after 4h" came late.
- [x] If you caught up just as a friend finished, the ending never appeared.
- [x] The first person lost all their recordings as soon as anyone else arrived.
- [x] A recording skipped ahead by however long that friend had been live.
- [x] A friend who came back after you had seen all of their recording left a still picture when they went again. What they add now plays from its start.
- [x] Notes about sending a minute or writing a subtitle came and went at the top of the page while you studied, and moved it in a small window. Now only trouble is shown there.
- [x] The camera stayed on after Stop, and after being removed from the room.
- [x] Subtitles drifted from the video after a reconnect or time offline.
- [x] Six friends on a heavy day would have used about 11 times the free plan's daily database reads, which stops the site. Now about a fifth of it, with a test.
- [x] Arriving just as a friend left gave you a "left" card instead of their recording.
- [x] After switching to another device, the old one retried its leftover uploads forever.
- [x] Making a timelapse once froze at 5% in a test and could not be reproduced in 83 tries. It now starts over with the software encoder after 30 seconds without progress.

**Done when:** each item has an automated test, except the real laptop test. The screen lock, subtitle timing and an hour-long timelapse have browser tests too.

### Step 10: Study once, appear in several rooms

- [x] A switch per room in "My recording", off by default, with separate permission for subtitles.
- [x] Send the part of today recorded before turning it on.
- [x] Take a copy back, and delete every copy together with the recording.
- [x] Copies wait when storage is full, and stop when you leave the other room.

### Step 11: Better subtitles, and knowing when it's safe to close

- [x] Noise no longer turns into made-up lines.
- [x] Correct a subtitle line, and keep a list of your own words.
- [x] After Stop, see what is still being sent, and get asked before closing too early.
- [ ] Measure Vietnamese accuracy with a real voice before trying another model.

### Step 12: See your own subtitles while you study *(asked for 2026-12-31, the one-hour 15 fps test passed)*

Today your words show only under My recording → My subtitles, and on your recording when a friend watches it. You should be able to check on screen that the app heard you right.

- [ ] Show your newest line at the bottom of your own tile as soon as it's transcribed, then fade it out after a few seconds.
- [ ] Show nothing when a clip turns out to have no words, or when it couldn't be sent.
- [ ] Keep it readable in every layout, including the small floating tile and the study tables.
- [ ] Only you see it. Friends on a live call still just hear you.

It appears after you pause, not word by word: a clip ends after 0.9 seconds of silence, or at 30 seconds. Locally a stand-in shows "(test) 3s of speech", so check real words on the website or with `CF_REMOTE=1`.

**Done when:** a browser test with the fake mic sees the line on your own tile and sees it go away, and a friend's page never shows it on your live tile.

### Step 13: Know what's on your screen *(asked for 2027-01-02)*

The room knows which tabs and windows can be looked at and which one is in focus, and reminds you when one of them distracts you. Friends see that you drifted, and to what. The research, decisions, steps and what's left are in [plans/on-screen.md](plans/on-screen.md).

### Motion-aware recording *(decided 2026-12-23: a steady 15 fps at 30 kbps, no bursts. Live since 2027-01-02)*

**Result:** record 15 frames per second all the time, at the same 30 kbps, so the size stays about 135 MB per 10 hours. Fall back to 10 or 5 fps if a real hour in Chrome goes over the size or costs too much battery. Motion bursts were dropped. The numbers, and what must change in the recorder, player and timelapse, are in [motion-research.md](motion-research.md#result-record-a-steady-15-fps-no-bursts).

The idea: let the recording choose its own pace. Take more frames when something happens (stretching, laughing, a page turning) and hold still when nothing does. It would combine what was fun about 1 frame per second and about the 3-second clips.

First findings are in [motion-research.md](motion-research.md): a simple motion alarm would fire 75% of the time, so it needs a fixed budget for standout moments.

The questions the research started from:

- **What decides?** Compare the difference between small grayscale frames (no model, almost free) with a person or pose model in the browser (better judgement, more battery). Try the simple one first.
- **What must not change?** Playback time. A recorded minute still has to last a minute and unlock a minute, so frames may be unevenly spaced but never sped up. Check that the player, timelapse and server limits accept uneven spacing.
- **What does it cost?** Stay under 150 MB per 10 hours, 2 MB per piece, and the battery result of the 3-hour laptop test.
- **What goes wrong?** Flickering light, a fan, a pet or a moving background counting as action. Blur must still apply before anything is measured or saved.

**Done when:** the same 30 minutes, recorded steady and motion-aware, can be watched side by side, and one is chosen.

### Step 14: Our days *(asked for 2027-01-02)*

A timelapse of everyone who studied on a day that is over, or over the whole last week, lined up by the clock. The plan, the decisions and what's left: [plans/our-days.md](plans/our-days.md).

### Step 15: Screen sharing *(asked for 2027-01-03, not started)*

Share a tab, a window or the full screen with friends who are live, with sound. Sharp but slow by default, with a tick for HD, and inside the same spending limits. The costs, decisions and steps are in [plans/screen-sharing.md](plans/screen-sharing.md).

### UI experiments *(done)*

Five looks were tried. Original, Like Meet and Study table stayed, with buttons to switch between them, and the rest were deleted: [ui-experiments.md](ui-experiments.md).

### Later

Phone recording, break music and effects, room search with public rooms, chat, Pomodoro, streaks.

## Testing

| Kind | Covers |
|---|---|
| Unit | Day boundary, default tiles, ranks, unlock rule, retention |
| Worker | Join and PIN lockout, upload limits, locked pieces, cleanup |
| Browser (Playwright, Chrome's fake camera) | Join, record, refresh, go offline, play back, take a break |
| By hand | Hidden tab, real cameras, different networks, laptop heat over a long session |

A fake clock is available only in the test environment, never in production.

## Working from the train

**Before leaving, with you:** step 0, the Cloudflare login, the first deploy, the SFU secret, the real-device test in step 4, and everything pushed to GitHub.

**In a cloud session:** steps 6-8 and more tests, on a branch with a pull request. It has no real camera and no Cloudflare login, so it uses the fake camera and a stand-in for Whisper.

**When you're back:** test subtitles with real voices, then deploy.

## Choices I made that you haven't confirmed

1. When a friend leaves and you watched more than half of their session live, their tile shows "left after 2h" rather than replaying it, with a button to study with the recording anyway. Otherwise you get their recording. If you were partway through their recording before they arrived, it continues from there.
2. Subtitles appear only on recordings, not on live video.
3. A first arrival sees at most 5 recordings by default.
4. Playback never shows the total length, so the ending is a surprise.
5. Firefox gets a warning that recording may stop when the tab is hidden.
6. Blur covers the whole picture, not just the face. It's simpler, works in every browser, and can't miss a face.
7. "Who stayed with you" can't be turned off. It only appears after at least 1 minute together.
8. Words spoken while you aren't recording (before you start, or on a break) aren't saved as subtitles.
