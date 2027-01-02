# Our days: a timelapse of everyone, master plan

Written 2027-01-02. Anyone picking this up can continue from this file alone.

## Goal, in Nam's words

> We kinda have the timelapse, right? At the end of the day, or maybe you can see yesterday's, there is the timelapse of all people studying that day (think of someone who studies through midnight as well). And maybe you can see several days like that, and things like last week's study timelapse.

**The idea of the screen:** the day's light moves from morning to midnight while your friends appear and leave.

## Decisions

1. **Finished days only.** A room's day runs from 4am to 4am, and a session keeps the day it started on, so studying past midnight stays in one piece. A day shows up once it's over, and a person in it once they have stopped. Today stays locked: that is the rule the whole app is built on.
2. **It follows the clock.** Two friends who studied at the same time are on screen at the same time. So every recorded minute now keeps the time it really started (`piece.at`). Minutes recorded before this have no such time, so they are laid one after another from the start of that day, without their breaks.
3. **One picture a minute.** Every recorded minute starts with a complete picture. Measured on 205 real minutes: the picture and what is needed to read it take 11 KB (16 KB at most) of about 227 KB. So a day with four friends is about 13 MB instead of 270 MB, nothing extra is stored, and it works for days recorded before this existed.
4. **Hours when nobody studied are skipped.** A day lasts at most 30 seconds, and a day within a week at most 12.
5. **It can't cost money.** Reading pictures counts against a monthly limit in `worker/budget.ts`, like everything else Cloudflare could charge for.
6. **Watch only, no download.** It shows everyone's faces, so there is no button to save it. Your own timelapse can still be downloaded.
7. **You can leave it.** Deleting your recording of a day takes you out of that day's timelapse too, and the view has a button for it.

## Parts

```
worker/room.ts        days(), day(), stills(): what's over, who was there when, and the pictures
worker/stills.ts      finds the first picture in a recorded minute (pure)
worker/budget.ts      reserveStills()
src/together/timeline.ts   turns recorded minutes into moments to show (pure)
src/together/sky.ts        the colour of the sky at a time of day (pure)
src/together/stills.ts     fetches and decodes pictures
src/together/OurDays.tsx   the screen
```

| Request | Answer |
|---|---|
| `GET /api/rooms/:id/days` | finished days, newest first, and who studied how long |
| `GET /api/rooms/:id/days/:day` | each person's minutes: id, start, length |
| `GET /api/rooms/:id/days/:day/stills?ids=a,b` | up to 32 pictures, each with its length in front |

## Steps

- [x] 1. Server. Check: `test/unit/stills.test.ts`, `test/worker/days-together.test.ts`, and the picture finder against real recordings.
- [x] 2. Screen, button in every layout, three languages. Check: `test/unit/timeline.test.ts`, `e2e/our-days.spec.ts`, screenshots at 1440, 390 and 320.
- [x] 3. Docs, diagrams, all tests, push to `main`.
- [x] 4. Deploy, and check the live site: it opens there and says when the first day will show up. A new room has no finished day, so the real thing still needs a room with yesterday's recordings.

## Rules for whoever continues

- This repo is public: no pictures of real people in it, not in screenshots either.
- Don't merge `own-subtitles` as part of this.

## What was checked, 2027-01-03

- All unit, Worker and browser tests. `e2e/our-days.spec.ts` uses a real recording from the fake camera; only the answers about earlier days are stand-ins.
- The picture finder agrees with a full MP4 reader on all 522 recordings on Nam's PC (sizes and bytes only, nothing was shown).
- Four drawn people on a laptop: 58 frames a second, no waiting.
- By eye at 1440, 1100, 390 and 320 px wide, in the Paper, Sketch and Cyberpunk themes.

## Not verified yet

- A real finished day in the real room, with everyone's own recordings.
- Firefox and Safari. Both need `VideoDecoder` for pictures (Firefox 130, Safari 16.4).
- More than 4 people at once.
