# Playback decodes far too much video

Found 2026-12-22 while testing the UI. **Status: fixed 2026-12-30** on the `record-15fps` branch, except the memory check at the end. The numbers below are from before the fix. Watching a 70-second recording to the end now starts 2 decoders and decodes about 990 frames, at 15 fps.

## The problem

A recording has 1 new picture per second. While you watch one, `ReelPlayer` in [`src/playback/reel.ts`](../src/playback/reel.ts) decodes video again on every screen refresh.

| | Needed | Measured, one viewer and one recording |
|---|---|---|
| Video decoders started | about 1 per minute-long piece | about 57 a second |
| Frames decoded | about 1 a second | up to about 1,300 a second |

It costs processor time and battery for every recording on screen, for as long as you study. It may explain part of the heat over long sessions (see the 3-hour laptop test in [PLAN.md](PLAN.md)).

## Why it happens

- `loop()` runs `frame()` on every animation frame, and `frame()` calls `sink.getCanvas(t)` each time. Each call starts a new decoder.
- Pieces start with their only planned keyframe, so reaching second 50 means decoding about 50 frames first. That fits the measurements: decoding rose through the minute and dropped at the end of the piece.
- It continues after the recording runs out. Decoders were still starting at about 60 a second when the last picture was standing still.

## Measured

Headless Chrome on Windows with fake cameras. One friend recorded 66 seconds and left, then one viewer watched. `VideoDecoder` was wrapped to count calls.

| Time watching | Decoders started | Frames decoded | Memory, whole browser |
|---|---|---|---|
| 10 s | 590 | 3,780 | 572 MB |
| 29 s | 1,617 | 24,876 | 595 MB |
| 58 s | 2,650 | 71,715 | 605 MB |
| 96 s | 4,853 | 84,510 | 518 MB |

Decoders were closed properly: at most one was open at each check.

## Not proven: memory growth

With four pretend friends in one Chrome, its graphics process reached 4.9 GB, and two tabs reached 3.0 GB and 0.9 GB. The graphics process and one tab were still growing, by about 300 MB each in 40 seconds. Wasted decoding is a suspect, but that isn't confirmed:

- One person studying alone stayed flat over 30 seconds, and so did one viewer with one recording (table above).
- The growth has only been seen with several people in the same browser. It hasn't been reproduced separately.

## Suggested fix

1. Decode a picture only when the position reaches a new one, and keep it until then. The cross-fade can redraw the kept pictures without decoding.
2. Read forward through a piece with one decoder (for example mediabunny's `canvases()` iterator) rather than starting over for each picture. Start over only when the position jumps.
3. When nothing moves (paused, on a break, or ended), decode nothing.

Keep these working: real-speed playback, the cross-fade, and continuing at the right moment after a friend was live.

## Done when

- [x] Watching one recording starts one decoder a minute and decodes each frame once.
- [x] Nothing is decoded while paused or after the end.
- [x] A browser test counts decoders, so this can't come back unnoticed (`e2e/playback.spec.ts`).
- [ ] Memory is measured again with four people in one browser for at least 5 minutes, and either stays flat or gets its own note.
