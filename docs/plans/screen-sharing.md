# Screen sharing: master plan

Written 2027-01-03. Nothing here is built yet. Anyone picking this up can continue from this file alone.

## Goal, in Nam's words

> The plan for function of screen sharing: share one tab, one window and full screen as well, with sounds. Would you think it's gonna cost so so much? If it is really costing so much, we can consider default to compress the video or take very small resolution, and there is a tick to make it like HD.

## Short answer on cost

**$0, as long as the site's spending limits stay on.** Cloudflare charges for what it sends out, $0.05 per GB, and the first 1,000 GB each month are free. The app already stops live video at 700 GB. Sharing adds to that same counter.

The bitrate decides the cost, not the resolution. So the default keeps the screen sharp and lowers the frame rate and bitrate, because a shrunken screen has unreadable text. HD is a tick for films and anything that moves.

| | Camera today | Light (default) | HD (the tick) |
|---|---|---|---|
| Picture | 360p, 15 fps | up to 1080p, 5 fps | up to 1080p, 30 fps |
| Bitrate cap | 300 kbps | 500 kbps | 2,500 kbps |
| Counted, with sound and overhead | 400 kbps | 600 kbps | 2,800 kbps |
| For each friend watching | 0.18 GB an hour | 0.27 GB an hour | 1.26 GB an hour |

One person sharing, everyone's camera on:

| People in the room | The shared screen, per hour | If it were charged | Hours until 700 GB, cameras included |
|---|---|---|---|
| 2, light | 0.27 GB | 1.4 cents | 1,111 |
| 2, HD | 1.26 GB | 6.3 cents | 432 |
| 3, light | 0.54 GB | 2.7 cents | 432 |
| 3, HD | 2.52 GB | 12.6 cents | 194 |
| 6, light | 1.35 GB | 6.8 cents | 104 |
| 6, HD | 6.30 GB | 31.5 cents | 60 |

- In a full room, the cameras alone use 5.4 GB an hour. A light share adds a quarter to that. HD more than doubles it.
- Three friends, two hours a day, all month, with cameras: about 97 GB light or 216 GB HD.
- Six people, 10 hours every day, with no limits in the app: about $31 a month for cameras alone, $51 with a light share, $126 with HD. The limits stop it long before that.

These are the most it can use. A page that stands still sends much less. The caps are set here; step 6 measures the real numbers.

## What each browser can share

| | One tab | One window | Full screen |
|---|---|---|---|
| Chrome and Edge on Windows | ✅ with that tab's sound | ✅ with the whole PC's sound | ✅ with the whole PC's sound |
| Chrome and Edge on Mac | ✅ with that tab's sound | ✅ sound not certain | ✅ sound not certain |
| Firefox, Safari on a computer | The browser decides what's offered, never with sound | Same | Same |
| Android phones | Watch only | Watch only | Watch only |

- **No browser can share the sound of one window only.** The choice is the whole PC or nothing. To share a film or a song without everything else, share its tab.
- Sound from a Mac window or screen needs macOS 14.2 and Chrome 141, according to one blog. MDN's table says tab sound only. Try it before promising it.
- iPhones: MDN lists sharing from iOS 27, without sound. Watching is the plan there too, until someone asks.
- The browser shows its own picker every time, and the person ticks the sound there. A website can't skip it or choose for them.

## Decisions (made by the agent, open to Nam)

1. **Light by default, one HD tick.** It sits beside the Share button, is remembered on this device, and can be changed while sharing without picking the screen again.
2. **HD stops before light does.** At 500 GB in a month HD turns itself off and the share carries on in light. At 700 GB all live video stops, as today. So a film can't use up everyone's cameras.
3. **One shared screen per room at a time.** The cost stays easy to predict, and it's clear what everyone is looking at. A second person is told who is sharing.
4. **Never recorded.** A shared screen isn't in recordings, timelapses or Our days, and nothing of it is stored. Shared sound never goes to the subtitles either.
5. **It changes no study rules.** Sharing or watching doesn't count as studying, unlock recordings or earn a badge. Only the camera does.
6. **You can share without a camera, and during a break.** Watching something together on a break is a good use of it. Stop studying doesn't end the share; its own Stop button, leaving the page or being removed does.
7. **Nothing is sent while you're alone**, like the camera. The share waits and starts when a friend arrives.
8. **You always see that you're sharing:** a bar with a small preview, what kind of thing it is and Stop.
9. **Blur doesn't cover it.** The Share button's help text says friends see everything in what you pick, notifications included, and suggests a tab first.
10. **Only in rooms where live video is on** (`LIVE_ROOMS`). Elsewhere the button isn't shown.

**Names in the code:** call it `cast`. `screen` is already "On my screen" (`src/screen/`), and `share` is already "share with your other rooms" (`worker/sharing.ts`).

## How it works

```mermaid
sequenceDiagram
  participant A as Person sharing
  participant R as Room object
  participant S as Cloudflare SFU
  participant B as Friends
  A->>A: Share, pick a tab, window or screen
  A->>R: cast: wanted, HD or light
  R-->>A: yes, or who is already sharing
  A->>S: one picture and one sound, sent once
  A->>R: where to find them
  R-->>B: cast: who, HD or light, where
  S-->>B: one copy for each friend (this is what costs)
  R->>R: count bytes for each friend, by quality
```

| File | Change |
|---|---|
| `shared/limits.ts` | `CAST_LIGHT` and `CAST_HD`: width, height, fps, bitrate cap and counted bytes per ms (75 and 350). `BUDGET_HD_BYTES_PER_MONTH = 500e9` |
| `shared/protocol.ts` | The browser's `state` message gets an optional `cast`. `RoomState` gets `cast` (who, quality, tracks) and `hdAllowed` |
| `src/cast/capture.ts` | Asks the browser for the screen, applies the quality, notices when it ends |
| `src/live/live.ts` | `setCast(stream, quality)`, next to `setVideo` and `setAudio` |
| `src/cast/CastTile.tsx`, `CastBar.tsx` | What friends see, and the sharer's own bar |
| `src/room/Room.tsx`, `Bars.tsx`, `Stage.tsx`, `layout.ts` | The button, the tick, and a large place for the screen |
| `worker/room.ts` | Who may share, telling friends, and counting by quality |
| `worker/budget.ts` | `addLive` also says whether HD is still allowed |
| `src/i18n.ts` | English, Vietnamese, Chinese |

## Traps found in the code and the docs

| Trap | What to do |
|---|---|
| **Friends hear themselves.** The whole PC's sound includes their own voices from this page | Ask with `restrictOwnAudio: true` (Chrome 141+). If `getSupportedConstraints()` doesn't list it, ask with `systemAudio: 'exclude'` and `windowAudio: 'exclude'`, so only a tab can bring sound |
| **Speakers leak into the mic** | The mic already asks for echo cancellation. Try it by hand with a loud film |
| **A still page may go quiet.** Cloudflare drops a track after 30 seconds without data | Check first, in step 1: a page that doesn't move for 3 minutes, and a friend who arrives in the middle of it |
| **Today's counter is too low for this.** `meterLive` counts every sender at 400 kbps, whatever they send | Count bytes per ms instead of `links`. Read an old stored `{ links }` as `links * 50`, so the switch loses nothing |
| **A second tab hides the share.** `aggregate()` listens only to the tab with the camera | Look for `cast` across all of a person's connections |
| **Two people press Share together** | The room object decides: the first one wins, and the other browser stops its capture |
| **One dropped connection took a whole room down** (fixed on 3 January) | Keep the cast on a connection of its own, as the comment in `live.ts` explains |
| **Lips and sound may drift apart**, since picture and sound travel separately today | Send both on the cast's one connection, play them in one `<video>`, and check with a clap |
| **Tiles crop to 16:9** (`object-fit: cover`) | The cast uses `contain`, or the edges of the screen are lost |
| **The browser blocks sound until you click** | Use the same "try again on the next click" as `LiveTile` |
| **The browser's own "Stop sharing" bar** | Listen for `ended` on the track and clean up as if Stop was pressed |

## Asking for the screen

```ts
navigator.mediaDevices.getDisplayMedia({
  video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: hd ? 30 : 5 } },
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true },
  selfBrowserSurface: 'exclude',   // not this room itself: a hall of mirrors
  surfaceSwitching: 'include',     // change to another tab without starting again
  monitorTypeSurfaces: 'include',
  systemAudio: ownAudioCanBeRemoved ? 'include' : 'exclude',
  windowAudio: ownAudioCanBeRemoved ? 'system' : 'exclude',
})
```

Then set `track.contentHint`: `'detail'` for light, so text stays sharp and frames are dropped, and `'motion'` for HD. Changing quality later is `applyConstraints` plus new `sendEncodings$`, which `partytracks` accepts on a running track.

## How it looks

- **Share button** in the bar of every look, with the HD tick in a small menu beside it. Hidden on phones and where live video is off.
- **Like Meet:** the screen takes the large place and people move to the strip (`zoomRects` already does this).
- **Study table:** the same large place while something is shared, then everyone returns to the table.
- **Original:** the screen takes the full width above the tiles.
- **On the shared screen:** who is sharing, "HD" when it's on, a volume slider, full screen, and hide. Hiding it stops receiving it, which also saves data.

## Steps

Each step works on its own and ends with all tests passing.

- [ ] **1. Prove the risky parts.** Share a real tab through Cloudflare's real SFU between two browsers (`npm run dev:live`). Check a still page for 3 minutes, a friend arriving late, and lips against sound. Compare 720p and 1080p on a page of code at 500 kbps, by eye. **If a still page is dropped:** redraw the last frame once a second.
- [ ] **2. Counting and rules on the server.** Bytes by quality, the 500 GB line for HD, one sharer at a time, and no cast outside `LIVE_ROOMS`. Check: new cases in `test/worker/budget.test.ts` and `rooms.test.ts`, including an old stored counter and a person with two tabs. This comes before the button, so nothing can be shared uncounted.
- [ ] **3. Share and watch, light only.** Tab, window and full screen, with sound. Check: `e2e/cast.spec.ts` with the stand-in SFU. Chrome's `--auto-select-desktop-capture-source` answers the picker.
- [ ] **4. The HD tick,** also while sharing, and falling back to light when HD is used up.
- [ ] **5. All three looks, three languages, narrow windows.** Check: `e2e/looks.spec.ts`, and by eye at 1440, 1100, 390 and 320 px.
- [ ] **6. Measure.** One hour each of reading, scrolling code and a film, in light and HD. Compare `getStats()` with Cloudflare's own dashboard, and correct the counted numbers if they're too low.
- [ ] **7. Finish.** README, `docs/running.md` (cost table), `docs/decisions.md`, and the diagrams: system architecture, join and presence, roles, and a new one for the cast. Push to `main`, `npm run deploy`, then check the live site with two people.

**Done when:** on the live site, a friend on another network reads a shared page of code comfortably in light, watches a film with sound in HD, nobody hears themselves, and the counted GB are not below Cloudflare's own number.

## Considered and left out

| Idea | Why not now |
|---|---|
| Very small resolution as the default | It saves nothing by itself, since the bitrate sets the cost, and it makes text unreadable |
| Sending straight to each friend, without Cloudflare | No cost at all, but the sharer uploads once per friend, and it needs a second way of connecting that fails on some networks |
| Each friend picks their own quality (simulcast) | The cheapest design for mixed rooms, but the sharer's laptop encodes twice. Worth another look if step 6 shows HD is used a lot |
| A newer codec (VP9 or AV1) | Sharper at the same cost, but more work for the laptop. Try it in step 1 only if 500 kbps looks bad |
| Two people sharing at once, drawing on the screen, remote control | Nobody has asked for them |

## Rules for whoever continues

- Start from `main`. The `record-15fps` branch is old and already merged.
- This repo is public: no room links, no site address, and no pictures of anyone's real screen.
- Don't merge `own-subtitles` as part of this.

## Not verified yet

- Everything in step 1, and how well `restrictOwnAudio` really removes friends' voices on Windows.
- Sound from a window or a full screen on a Mac.
- Whether music arrives in stereo. Video calls often send mono unless told otherwise.
- How much an hour really uses. The table shows the caps, not measurements.
- Battery and heat while recording, sending a camera and sharing at the same time.

## Sources, checked 2027-01-03

[Cloudflare Realtime prices](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) and [limits](https://developers.cloudflare.com/realtime/sfu/platform/limits/), [`getDisplayMedia`](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia) with MDN's [browser support data](https://github.com/mdn/browser-compat-data/blob/main/api/MediaDevices.json), [`restrictOwnAudio`](https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints/restrictOwnAudio), [Chrome's sharing options](https://developer.chrome.com/docs/web-platform/screen-sharing-controls), [Mac system sound, a blog's own test](https://blog.addpipe.com/getdisplaymedia-allows-capturing-the-screen-with-system-sounds-on-chrome-on-macos/).
