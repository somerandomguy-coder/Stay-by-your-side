# UI experiments

Written 2026-12-22. Status: decided on 2026-12-23. Original, Like Meet and Study table stay, and so do all five themes. The other three are deleted.

**To try them:** open a room and use the layout buttons at the top. Everyone picks their own, and it's remembered on their device.

## The result

| Look | Verdict |
|---|---|
| Original | Kept. Liked. |
| Like Meet | Kept. Liked, and the most familiar. |
| Study table | Kept. People took to it. |
| Quiet desk, Zoom and move, Side window | Deleted. From Zoom and move, clicking to enlarge someone lives on in Like Meet, and dragging to swap places in Like Meet and Study table. |

The deleted code is in git, at commit `2d35d3a`. The rest of this page is the original plan, kept as a record.

## The tables

Study table has five tables to sit at, on round buttons at the top. Everyone picks their own, and it's remembered on their device.

| Table | What it is |
|---|---|
| Rainy café (default) | A round oak table under string lights, with books, candles and a sleeping cat |
| Morning meeting | A walnut and brass ring with blue chairs, plants and morning sun |
| Palace courtyard | Carved stone with a gold ring, a small table each, lanterns and plum blossom |
| Among the stars | A glass table in space, where everyone has a flame in their own colour |
| Drawn | A flat drawing in the colours of your theme ([TableScene.tsx](../src/room/TableScene.tsx)) |

- **Everyone has a colour.** Their tile's border, notebook and lamp share it, and you're always gold. The lamp is bright for someone who's here, soft for a recording, and out on a break, when their notebook closes too.
- **The first four are 3D, but only one still picture.** [src/table](../src/table) builds the scene in code, with no downloaded models, and averages up to 28 exposures with the light moved a little each time, which gives soft shadows. It takes 1 to 5 seconds in a background thread on a fast PC, then the graphics card is let go. It's made again when someone comes, goes or takes a break, or when the window changes.
- **The 3D library loads only when a 3D table is opened** (about 630 kB before compression).
- **When 3D isn't possible,** the drawn table stays: no graphics card, an old browser, or two tries that each hang for 20 seconds. One hang was seen in testing and never again in over 100 tries, so its cause is unknown.
- **Not measured yet:** a slow laptop or a real phone. After 4 seconds of exposures it stops early, with slightly grainier shadows.

## The plan

Five looks for the room, all switchable in the same room, so they can be compared while really studying. Nothing changes about recording, unlocking or who sees whom.

![Sketches of today's room and the five experiments](ui-experiments.svg)

## What feels off today

Checked with four people and fake cameras, on a 1440×810 window.

| Problem | Seen |
|---|---|
| Friends are tiny | Four tiles cover about 18% of the window, and most of the rest is empty |
| Too many equal buttons | 8 text controls in a row. Things you use hourly (break) look the same as things you use once (room settings). |
| Stop is easy to hit by accident | It sits between the break menu and Blur |
| "Mic on" is unclear | It could mean "the mic is on" or "turn the mic on" |
| Panels open in the wrong place | "My recording" opens below the tiles and runs under the bottom bar |
| Repeated messages | "Recording" and "Live video is not on" each appear twice |
| Small windows | At phone width the bar wraps to four rows and takes 27% of the height |

## What the research says

- **Google Meet** keeps one bottom bar that never hides, so you always know whether you're muted. Main controls are in the middle, and side panels are on the right. Tiles use all the available space. With two people, your own picture floats in a corner and can be dragged to any of the four corners. ([Meet help](https://support.google.com/meet/answer/10550593?hl=en), [9to5Google](https://9to5google.com/2021/05/27/google-meet-web-redesign/))
- **Seeing yourself all the time is tiring**, and so are large faces close up. Stanford's advice is to hide your own picture once you're framed. ([Stanford](https://news.stanford.edu/stories/2021/02/four-causes-zoom-fatigue-solutions)) So every experiment makes "You" small.
- **Seating people in one shared scene** made some people feel more together, and others found it chaotic. That was a small preprint (34 students, interviews only, group discussion rather than silent study), so treat it as a hint. ([arXiv 2602.12771](https://arxiv.org/html/2602.12771v1))
- **A small always-on-top web window** is possible in desktop Chrome and Edge, and Mozilla planned it for Firefox 151. Safari doesn't have it. ([Chrome](https://developer.chrome.com/docs/web-platform/document-picture-in-picture), [Mozilla](https://groups.google.com/a/mozilla.org/g/dev-platform/c/ZYhF7VNXwQU))
- **Not found:** any study of which layout suits silent studying for hours. That's why these are experiments.

The main difference from Meet: a meeting is something you look at, but a study room is something you glance at. Experiment 1 copies Meet, and 2 to 5 each bet on a different way of being glanced at.

## The five experiments

### 1. Like Meet

*Bet: familiar beats clever.*

- Dark background, and tiles grow to fill the window.
- Bar, always visible. Left: room name and study time. Middle: round icon buttons for mic, blur, break, more, and a red Stop. Right: friends' recordings and my recording.
- Panels slide in on the right, and the tiles shrink to make room.
- Your picture floats in a corner, and can be dragged to another corner or put back in the grid.

### 2. Quiet desk

*Bet: fewer things on screen makes it easier to study.*

- Three buttons with lots of space: mic, break, more. Everything else is inside "more", including Stop.
- The buttons fade after a few seconds without moving the mouse. The recording and mic signs never fade.
- One large study timer, medium-sized friends, soft background.

### 3. Zoom and move

*Bet: you want to choose who sits closest.*

- Click a friend to enlarge them, and the others line up at the side. Click again or press Esc to go back.
- Drag a tile anywhere, and pull its corner to resize it. In Like Meet, Quiet desk and Study table, dragging someone onto another person swaps their places instead.
- Your order is remembered on this device. "Tidy up" resets it. Friends don't see that you moved or enlarged them.
- Everything also works with the keyboard.

### 4. Study table

*Bet: sitting together feels better than a grid of boxes.*

- One warm scene with a table, and everyone keeps the same seat every day.
- Live friends are bright. Recordings are slightly softer, with their "from yesterday" label.
- A friend on a break leaves an empty chair with a cup and their timer.

### 5. Side window

*Bet: while you really study, the room is hidden behind your notes.*

- A button pops friends out into a small window that stays on top of your notes, with the timer, break and Stop.
- Closing it brings everyone back to the page.
- Desktop Chrome and Edge first. Elsewhere the button is hidden.

## Themes

Colours are separate from looks, so any theme works with any look. Everyone can pick one, and it's remembered per device: Paper (the default, follows the light or dark setting of the computer), Rosé Pine, Rosé Pine Dawn, Doodle (hand-drawn, like Excalidraw) and Cyberpunk. In "Original" the menu is at the top right. In the other looks it's under More.

## How to compare them

- The buttons at the top switch instantly. They were first hidden behind `?looks`, and the first tester never found them.
- Study at least 30 minutes with each, and at least one session with a friend live. First impressions favour what's new.
- After each one, answer three things:
  1. What annoyed you, or did you have to search for?
  2. Did it feel like someone was there?
  3. Did you forget about the screen and study?
- Then pick one as the base, take the best parts of the others, and delete the rest.

## Build order

| Step | What | Done when |
|---|---|---|
| 0. Groundwork (built) | Separate the room's logic from its look. Add icon buttons, a "more" menu, a side panel and the layout buttons. Fix the repeated messages and the unclear mic button in every look. | Today's look still passes every test |
| A (built) | Looks 1 and 2 | You've studied with both |
| B (built) | Look 3 | Enlarging or moving a friend never restarts their video |
| C (built) | Looks 4 and 5 | You've studied with both |
| D (done) | Choose, combine, delete the losers | Only the chosen looks left, and their browser tests pass |

The plan was to test after A, but all five were built first so they can be compared properly.

## Things to be careful about

- **Switching looks must not restart anyone.** All tiles stay in one list and only their position changes. Recreating a tile would reconnect live video and reload a recording.
- **Always visible, in every look:** that you're recording, that the mic is on, and that a recording isn't live.
- **Zoom has a limit.** Live video is 640×360 and recordings are more compressed, so a full-screen face will look soft. Enlarged tiles need a maximum size.
- **The side window is the riskiest.** Recordings are drawn with a timer that browsers pause in hidden tabs, so it must run from the small window instead. Try that first, before designing it.
- **Three languages.** Icons need labels and tooltips in English, Vietnamese and Chinese, and Vietnamese text can be longer.
- **Existing browser tests** click buttons by name, so icon buttons keep the same names for screen readers.
