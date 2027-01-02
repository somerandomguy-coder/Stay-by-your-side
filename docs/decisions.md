# Decision notes

## Why 15 frames per second at 30 kbps

The product needs a recording that runs for 10 hours, plays at real speed, and costs almost nothing to store. The bitrate sets the size, not the frame rate, so 15 fps at 30 kbps costs about the same as 1 fps and looks far smoother. Each frame is a little softer, and a sudden big movement can turn blocky for a moment. The first version recorded 1 fps with a cross-fade; those recordings still play that way. The comparison, including why motion-triggered bursts were dropped, is in [motion-research.md](motion-research.md).

Step 0 measured it on a real camera in Chrome, with the tab hidden or minimized for 19 of 30 minutes. The longest gap was 1.1 seconds, so hidden tabs don't stop the recording, and the WebRTC workaround isn't needed. At 50 kbps a 10-hour day came to about 211 MB, over the 150 MB budget, so the app records at 30 kbps (about 127 MB). One frame every 5 seconds is much smaller (14 MB) but loses the feeling of someone being there. A 3-second clip every 30 seconds (103 MB) looks lively, but it doesn't fit real-speed playback: each clip would be followed by 27 seconds of stillness.

The recorder runs in a Web Worker. It reads frames with `MediaStreamTrackProcessor`, encodes them with WebCodecs through mediabunny, and cuts a standalone MP4 piece, starting with a keyframe, every 60 seconds of active time. Pieces wait in IndexedDB until the server confirms them, so a refresh or 5 minutes offline loses nothing.

## Why one Durable Object per room

Someone has to know who is in the room right now, whose camera is on and who is on a break, and to count everyone's study time precisely. A Durable Object is a single place for that: presence, active time, the unlock rule and the room's SQLite data all live together, with no races between servers. It hibernates its WebSockets when idle, so a quiet room costs nothing. Each room is isolated, so deleting a room is one `deleteAll` plus its R2 prefix. A separate database (D1) would only be needed for public room search, which v1 doesn't have.

Active time is written only when someone's state changes (camera on or off, break, disconnect), never every second. A disconnect under 2 minutes still counts, so flaky Wi-Fi doesn't cost study time.

## Why an SFU for live video

With 6 people in a mesh, each laptop would upload its camera 5 times for up to 10 hours, which means battery, heat and bandwidth. Through Cloudflare's Realtime SFU, each person uploads once (360p, 15 fps, at most 300 kbps) and the SFU fans it out. The Worker passes SFU requests through only for members of the room, so the SFU secret never reaches a browser. Nothing is sent while nobody else is in the room: most study time is solo, so that is where the battery and bandwidth go. It stops 15 seconds after the last friend leaves, so a page refresh doesn't interrupt it. The SFU drops a silent track after 30 seconds, so a break unpublishes the camera and coming back publishes a new track.

### One connection for every picture and sound

Until 2 January 2027 all of a page's live video shared one connection. The first track on a shared connection carries the rest. When the friend behind that track left, the SFU dropped the whole connection, including your own camera, and the browser still showed it as connected. `partytracks` then kept asking on a dead connection ("410 session_error"), and everyone's live video stayed black until they all refreshed. With two people the connection closes by itself when one leaves, so this only showed up with three, and only if you joined before you turned your camera on.

Now each track has its own connection, so closing one can't touch another, and a track that brings nothing for 20 seconds starts over on a new one. It costs a few more connections per person (2 for yourself, up to 2 per friend), not more video. `e2e/live.spec.ts` covers it with a stand-in that drops connections the same way.

## How the unlock rule works

The room object tracks each person's `active_ms` for the day: connected, camera on, not on a break. When you first see a friend's recording, the server saves your current `active_ms` as that view's starting point (`base_active_ms`). From then on:

```
unlocked_ms = your active_ms - base_active_ms
normal piece: released when piece.start_ms <= unlocked_ms + 2 minutes
final piece:  released when piece.start_ms <= unlocked_ms
```

The 2-minute look-ahead lets playback stay smooth. The final piece waits until you reach it, so you can't tell how long the recording is. A locked piece and a missing piece get the same "not yet" answer. Subtitles and the "this is the end" flag only arrive with their released piece. The server enforces all of this; the browser only draws.

While a friend is live, their video takes the place of their recording. The server notes your active time at that moment (`paused_at_ms`) and shifts the starting point when they leave, so the recording continues from the same moment instead of skipping ahead.

If you had already seen all of it and studied on, your position is moved back to the old end as soon as something new is added (`holdAtEnd`). Before 3 January 2027 the new part counted as seen. Friends who came and went all evening then left you with their last picture, which looked like a broken player. A recording that isn't moving now says why: "Plays while you study", or "That's everything Linh has recorded so far".

A recording counts as finished 2 minutes after its owner stops, not immediately: that covers a reconnect and the last upload. A break doesn't finish it.

## Why the room tells you who stayed

A recording can't notice who is watching, which is the main weakness of recorded company compared with a live partner. The server already knows how far each viewer got, so it tells the person in the recording: "Nam studied with your recording for 3h, and stayed to the end." Only that person sees it, viewers are told it's shared, and nothing is ranked or counted up, because streaks and leaderboards are what people complain about in similar apps.

## Why the app has its own spending limits

Anyone can open the site, and R2 and live video have no spending cap on Cloudflare's side, only email alerts. So one `Budget` object counts usage for all rooms. A room reserves space before it stores anything, and one object handles requests in order, so many uploads at once can't slip past the limit. Each room reports its true total after a deletion and every day at 4am, which corrects any drift.

Live video can't be measured exactly, because it flows between browsers and the SFU. The room estimates it from who is publishing and who is online, at 400 kbps per stream. A modified browser could send more than that, so live video also works only in rooms listed in `LIVE_ROOMS`.

A stranger could still use up the shared 8 GB. That pauses new uploads for everyone, but it can't run up a bill.

## How Our days shows everyone at once

Our days is a timelapse of everyone who studied on a day, lined up by the clock.

- **One picture per recorded minute.** Every piece starts with a complete picture, and its index sits at the front of the file. So the room reads the first 32 KB of each file and sends only the part up to the end of that picture. On 205 real minutes that was 11 KB in the middle and 16 KB at most, out of about 227 KB. Nothing extra is stored, and it works for recordings made before this existed.
- **Only when a day is over.** Today stays locked, as everywhere else. Someone who studies on past 4am appears once they stop, on the day they began. It does show how yesterday's sessions went without studying along, one picture a minute. That's what it's for, and playing a recording at real speed is still locked.
- **The time each minute was recorded.** Recordings cut out breaks, so their position in the day doesn't say what time it was. Since January 2027 the browser sends how long ago each minute began, and the room works out the time, so a wrong clock on someone's computer doesn't matter. Older minutes are laid one after another from when the day started, without breaks.
- **No download.** It shows everyone, so there is no button to save it. Deleting your recording of a day takes you out of it.

## Why other rooms get their own copy

Someone in several rooms can study once and appear in all of them. Each room keeps its own file rather than pointing at a shared one, so deleting, expiry and storage limits work the same for every recording, and deleting one room can't break another. The cost is space: three rooms use three times as much.

The rooms copy between themselves on the server. The browser only fetches a one-time ticket from the other room, which proves it's signed in there, so "you can't upload a video" still holds. Friends aren't told that a recording came from another room. Subtitles need their own permission, because words meant for one group may not suit another.

A copy sent later in the day takes the next free "today" rank, since ranks already handed out never change. Deleting in the room you studied in removes every copy; deleting in a room that received a copy removes it only there.

## Why subtitles are filtered

Whisper learned from online video. Given noise, it writes what such videos usually say: on 2026-12-23, typing and a fan's hum both came back as "Hãy subscribe cho kênh La La School…", with high confidence. Its "nobody spoke" score is always 0 on Workers AI, so it can't be used.

Three filters, in order: the browser sends a clip only if part of it repeats like a voice does (a pitch between 70 and 400 Hz); Whisper's own speech filter (`vad_filter`) runs before transcribing; and known made-up lines and one word repeated over and over are dropped. In that test the speech filter alone stopped all five kinds of noise and kept all four spoken samples (English and Chinese; no Vietnamese voice was available).

**How loud counts as talking follows the room.** A fixed limit cut quiet Vietnamese speech into scraps, and Whisper turned the scraps into made-up lines. In one long recording of real talking it caught 4 minutes; the limit that follows the background noise caught 33, in whole sentences.

**With a word list, each clip is transcribed twice**, once without it. The list fixed real terms (such as "compress"), but on unclear sound it brought out invented English and repeats of the list itself. So the plain version decides whether anybody spoke, and the hinted one is used only if it's clearly the same sentence. Such clips count double towards the daily limit.

Your own word list is sent as a hint with each clip. It lives in the browser, not on the server, so it works across rooms without telling any room about the others. Retraining a model waits until real speech has been measured: a custom model can't run on the current free setup.

## Why watching your screen takes an extension

No website can see your other tabs or windows, so this needs a browser extension. It sees the tab shown in each browser window, works out which windows are covered from their positions and the order they were used in, and tells the page. An optional Windows helper does the same for every app, and is the only way to know about windows that komorebi or a second desktop has hidden. It follows the method Chromium itself uses: go through the windows from the top one down and subtract each from what's still free.

**Visible counts, not only focused.** With tiled windows, a film beside your notes is a distraction even while you type in the notes. Music in a hidden tab isn't.

**Friends see that you drifted, and to what.** At first nobody else was told, then friends saw only that it happened. Nam then asked for the name too, because friends noticing is what keeps you honest. So after the same 30 seconds as your own reminder, the page sends what's on your list and in view, such as `youtube.com`: never a title, an address, or anything that isn't on your list. The server keeps at most 3 short names with the connection and never stores them, so there is no history and no score. They go away when the distraction does, on a break and when you stop. You see the same mark on your own picture, the reminder says friends can see it, and one switch turns it off. Whoever turned the screen check on while it still promised "never to what" is asked once, and until they answer, friends see only that they drifted. The study timer doesn't change.

**It looks only while you study** or have the panel open. The extension asks for one site at a time, when you press Connect, and offers that only on a page that says it's this app.

## Smaller choices

- **Blur covers the whole picture.** It shrinks each frame to 32 pixels wide and stretches it back. That works in every browser and can't miss a face the way detection can. It happens in the browser before recording or sending, and until the blurred copy is ready nothing is shown or sent.
- **Every copy of the camera track is stopped** on Stop, on leaving and on being removed. One forgotten copy keeps the camera light on, so the browser tests check all of them.
- **Subtitles are placed by recorded time**, not study time: study time also counts short disconnects, and doesn't count time offline, so the two drift apart.

- **The 4am day uses the room's timezone**, and a session keeps the day it started, so studying past midnight (or past 4am) stays one day. Daylight-saving days are 23 or 25 hours long, and tests cover both.
- **Uploads are live-only:** only the device currently recording may upload, each piece is at most 62 s and 2 MB, and total recorded time can't exceed real time since the session started (plus one minute of slack). A determined person could fake a camera, and that's accepted.
- **When a live friend leaves** and you saw more than half of their session, their tile says "left after 2h" instead of replaying it, with a button to get the recording anyway. If you were partway through their recording before they arrived, it continues from there.
- **Subtitles appear only on recordings**, not on live video, after a visible "subtitles are being saved" notice. The browser sends 16 kHz mono WAV clips of up to 30 seconds. Text is kept and audio never is.
- **Firefox** has no `MediaStreamTrackProcessor`, so it draws the camera to a bitmap on a timer and shows a warning that recording may stop while the tab is hidden.
- **Configuration** uses `cloudflare.config.ts` (the current Cloudflare format). The Vite plugin no longer reads `wrangler.jsonc`.
