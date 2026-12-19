# Motion-aware recording: research notes

Started 2026-12-20. Decide on 2026-12-23. Nothing here is built.

The idea: take more frames when something happens and hold still when nothing does.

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
