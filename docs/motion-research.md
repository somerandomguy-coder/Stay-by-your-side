# Motion-aware recording: research notes

Started 2026-12-20. Decided 2026-12-23. The steady 15 fps was built on 2026-12-30 and went live on 2027-01-02.

The idea: take more frames when something happens and hold still when nothing does.

## Result: record a steady 15 fps, no bursts

**Record a steady frame rate well above 1 fps, at the same 30 kbps. Aim for 15 fps, the rate the camera already delivers; fall back to 10 or 5 if the real-browser test below fails.** The size per 10 hours stays the same, because the bitrate cap sets the size, not the frame count. Each frame gets softer, but watching them side by side, 5 fps looked clearly better than 1 fps, and in a second test at 1, 5, 10 and 15 fps, **15 fps looked smoothest**. The one weak spot is sudden, big movement: for a moment the cap leaves too few bytes for the change, and the picture smears or turns blocky until it catches up. Motion bursts didn't help at all.

Measured on two real recordings at 15 fps: a 66-minute laptop recording and a 37-minute desktop recording, one person, one room. Encoded with x264 set up like the app: 640×360, 30 kbps cap, baseline profile, a keyframe every 60 s.

| Steady rate | Size per 10 h | Sharpness, laptop | Sharpness, desktop |
|---|---|---|---|
| 1 fps (today) | 134 MB | 43.8 dB | 39.3 dB |
| 2 fps | 134 MB | 42.2 dB | 37.5 dB |
| **5 fps** | **135 MB** | 40.3 dB | 35.2 dB |

Sharpness is PSNR against the original frames: higher is closer, and above about 35 dB is hard to notice. Without the cap, keeping 1 fps quality at 5 fps would need about 510–820 MB per 10 hours.

**Why not motion bursts.** Five ways of deciding when to burst were tried on small grayscale frames:
- a fixed threshold
- the top 5% of the last 10 minutes
- a median-based score
- a running average (EWMA)
- an accumulated-change alarm (CUSUM)

Each could spend a budget of one 3-second burst at 8 fps every 20 seconds. They failed for three reasons:
- **They fire in calm stretches.** A rule that adapts to the last 10 minutes always finds *something* that stands out: 17–46 bursts per 30 minutes.
- **The bursts didn't show.** Bursts covered about 7% of the time. In a side-by-side video, steady 1 fps and "1 fps plus bursts" looked the same: both a slideshow.
- **They couldn't be scored.** There were too few hand-marked moments (4) to tell which rule was right.

A steady higher rate improves every moment instead of a few, and needs no detector.

**Also tried, not for now:**
- **Video textures** (Schödl et al. 2000): loop a short clip so it plays for longer. It works on calm stretches, but it's made-up footage.
- **Sending head pose instead of pictures** (face-vid2vid, via LivePortrait): the motion data is tiny, about 7–21 MB per 10 hours. But it only redraws the face, from one picture: body and room stay frozen. It failed on a side-on webcam (22 dB), needs a GPU to play, and its face-detection models are licensed for non-commercial use only.

### Checked in Chrome, 2026-12-30

One minute of real webcam footage, encoded by Chrome on Windows with the app's settings. The footage is the step 0 clip file: 10 fps clips of 3 seconds joined together, so it has a jump every 3 seconds, which real studying doesn't.

| Rate | Chrome's default encoder | Software encoder |
|---|---|---|
| 1 fps | 130 MB per 10 h | 141 MB |
| 5 fps | 138 MB | 148 MB |
| 10 fps | 140 MB | 165 MB |
| **15 fps** | **142 MB** | 180 MB |

A minute was at most 292 KB, far under the 2 MB limit. The default encoder stays under 150 MB. A browser that falls back to software may go over it. Chrome decoded about 6,000 frames a second, so decoding a 10-hour day for the timelapse should take about 90 seconds, plus downloads.

**A real session, 2026-12-31:** 168 minutes in Chrome came to 39 MB, about 139 MB per 10 hours, with no gaps, about 15 fps in every piece, and at most 0.24 MB a minute. Battery and heat on a laptop are still unmeasured, because that PC has no battery.

### Before shipping 15 fps
- **Measure the real encoder.** x264 stood in for WebCodecs. Browser and hardware H.264 encoders are often worse than x264 at very low bitrates: they can overshoot the cap or look blockier. Record an hour in Chrome at 15 fps and 30 kbps and check that it stays under 150 MB per 10 hours and 2 MB per piece, and how sudden movement looks. If it fails, try 10, then 5.
- **Recorder:** set `RECORD_FPS` in `shared/limits.ts` to 15 and leave `RECORD_BITRATE` alone. It encodes 15 times as many frames as today, so check CPU, heat and battery on the 3-hour laptop test. This is the main risk of 15 over 5.
- **Player** (`src/playback/reel.ts`): the 0.6 s cross-fade is for 1 fps. At 15 fps frames are 0.07 s apart, so drop the fade.
- **Timelapse** (`src/timelapse.ts`): it assumes 1 frame per second (`durationMs / 1000`), so at 15 fps it would come out 15 times too long. Count frames from the frame rate. A 10-hour day is also 540,000 frames to decode in the browser, so check how long "Making…" takes on the 1-hour timelapse check.
- **Anything else that counts frames** as seconds, such as the `framesInPiece` tick and tests with a fake camera.
- **Update** "Why 1 frame per second" in [decisions.md](decisions.md).

The notebooks, the recorder page and the raw numbers stay on the researcher's laptop, out of git, because they hold frames of a real person.

## What a real recording shows

Measured on the 30-minute step 0 recording (1 frame per second, one person, one room). Each frame was shrunk to 64x36 grayscale and compared with the one before it, counting how much of the picture clearly changed.

| Rule | How often it fires | Size for 10 hours |
|---|---|---|
| Today: steady 1 fps | | about 127 MB |
| "More than 5% of the picture moved", then 5 fps | 75% of seconds | about 507 MB |
| Only moments that stand out from the last 10 minutes (top 5%), 3 s at 8 fps, otherwise 1 fps | 31 bursts in 30 min | about 173 MB |
| The same, otherwise 1 frame every 2 s | 31 bursts in 30 min | about 113 MB |

Sizes assume every frame costs the same as in the 1 fps recording, which still has to be measured. The target is under 150 MB.

**A simple motion alarm doesn't work.** Studying is full of small movement, so a fixed threshold is on most of the time. The rule has to compare a moment with that person's own last 10 minutes, and spend from a fixed budget, for example one 3-second burst every 20 seconds at most. A budget also means the size can't grow past what we choose.

**Comparing frames is almost free:** 0.007 ms per comparison on this laptop, not counting shrinking the frame.

## Would an AI model be better?

A pose or face model could tell stretching from a flickering lamp. I found no published battery or per-frame numbers for running [MediaPipe's pose model](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker) in a laptop browser for hours, so that would need our own test. Start with frame comparison. If its bursts turn out dull, run a model only on the few moments it picks, not on every frame.

Frame comparison has known weak spots: [camera noise, lighting changes and small camera shifts](https://docs.openmv.io/openmvcam/tutorial/image/pixel-math/frame-differencing.html). Subtracting each frame's average brightness, as in the measurement above, removes some of the lighting problem.

## What would have to change in the app

- **Recorder:** the camera already delivers about 15 frames per second and the recorder keeps one. It would also keep the burst frames. A burst should start slightly before the moment, so it needs the last second in memory.
- **Player:** it draws by time, so uneven frames already play at the right speed. Its 0.6-second cross-fade would smear a burst and must get shorter there.
- **Timelapse:** it counts frames, so bursts would play in slow motion. It must count time instead.
- **Blur:** compare the blurred picture, so nothing sharper than what's saved is ever used.
- **Unlocking, piece limits and storage limits:** no change. They use time and bytes, not frames.

## Still to decide

1. Is a calm background of 1 frame every 2 seconds acceptable, or must it stay at 1 per second?
2. Make one side-by-side clip from a fresh recording (steady and bursts) and watch both. The step 0 files can't show this, because the 15 fps version exists only for 3 seconds in every 30.
3. Test on a second person and room. One recording is too little to set the thresholds.
