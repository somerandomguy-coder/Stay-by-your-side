# Stay by your side

A study room for a few friends where nobody studies alone, even if you're all there at different times.

![Three cats studying around a wooden table in a rainy café. Two are recordings from earlier today, one is you](docs/images/study-table.webp)

*The real app. The cats are drawings standing in for cameras, because my friends didn't sign up to be in a README.*

- **It films you at 15 frames a second while you study.** No sound, and about 140 MB for 10 hours.
- **Friends who come later see you next to them,** playing at real speed.
- **No skipping ahead.** To see how a friend's session ended, you study as long as they did.
- **If you're both there, it can be live video** (a bit of extra setup). In recordings, talking becomes subtitles and the sound is thrown away.
- **It can tell when you drift.** An optional browser extension sees which sites and apps are on your screen, tiled windows included, and reminds you when one of them is on your list. Your friends then see it on your picture, and what it is, like “👀 youtube.com”.
- **Yesterday in half a minute.** Our days plays everyone's day side by side, by the clock, past midnight too. One day, or the whole last week.

## How it works

```mermaid
flowchart TD
    you([You study on camera]) --> rec[15 frames a second, in 1-minute pieces]
    rec --> store[(Private storage)]
    store --> lock{Has your friend studied that long?}
    lock -- yes --> play([They see the next minute])
    lock -- not yet --> wait([Still locked])
```

The full set is in [docs/diagrams](docs/diagrams/README.md), and the reasons behind each choice are in [docs/decisions.md](docs/decisions.md).

## Three looks

| Original | Like Meet |
|---|---|
| ![Small tiles along the top and your timer in the middle](docs/images/original.webp) | ![Two big tiles side by side and you in the corner](docs/images/like-meet.webp) |

The third is the study table above. It comes in five styles: rainy café, morning meeting, palace courtyard, among the stars, and a drawn one.

## Before you try it

- AI agents wrote the code. I haven't read it in depth yet.
- A room holds 6 people.
- There's no public demo yet, so you run it yourself.
- It's built to cost $0 on Cloudflare's free plan and to stop instead of charging you. [Here's how](docs/running.md#what-it-can-cost).

## Run it locally

Needs Node 24 and Chrome or Edge (Safari 18+ works, and Firefox works with a warning).

```sh
npm install
npm run dev        # http://localhost:5173
```

Locally, a stand-in replaces Whisper, and live video stays off until the SFU secrets are set. Recording, playback, breaks, ranks and cleanup all work without a Cloudflare account. To use the real Whisper locally, sign in and run `CF_REMOTE=1 npm run dev`.

For live video locally, run `npm run setup:live` once, then `npm run dev:live`. The keys land in `.dev.vars.live`, which git ignores.

Tests, deploying and the measured numbers are in [docs/running.md](docs/running.md).

## Privacy

- Room links are 128-bit random values, and there's no room search.
- Devices are remembered by an HttpOnly, Secure, SameSite cookie scoped to the room. Only its hash is stored.
- PINs and passwords are salted and hashed.
- You can blur your camera. The clear picture then never leaves your device.
- Friends can see how long you studied with their recording.
- Once a day is over, everyone in the room can watch it as a timelapse in Our days. Delete your recording of that day and you're out of it.
- You can share your recording with your other rooms (off by default). Friends there aren't told which other rooms you're in.
- Recordings never contain audio. Speech becomes text and the audio is thrown away. Your own word list stays in your browser and is sent only along with your speech.
- Watching your screen is off until you turn it on. The page then gets names like “youtube.com”, never titles or addresses, and keeps them in your browser, with one exception: while you drift, friends see the name of what you drifted to. It is never stored, and you can switch it off.
- Recordings are kept 7 days. Each person's latest day is kept up to 30 days, and unused rooms delete themselves after 30 days.
- This repo is public: never commit `.dev.vars`, room links, or recordings of real people.

**Built with** React · TypeScript · Hono · Cloudflare Workers, Durable Objects, R2 and Realtime · Whisper

## License

[MIT](LICENSE)
