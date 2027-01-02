# What's on your screen: master plan

Written 2027-01-02. Anyone picking this up can continue from this file alone.

## Goal, in Nam's words

> The website should know which tab you're opening right now. It should work if you're active on multiple tabs or multiple windows, like when I'm using komorebi to tile them. Normal people might just have music on. The website just needs to know the group of tabs or windows that is open and lookable, and which one is in focus. It's an anti-slack-off mechanism.

So there are two answers to give, all the time: **what can be looked at**, and **what is in focus**. Music playing in a hidden tab is neither.

## What the research found

| Way | What it can tell | Verdict |
|---|---|---|
| Plain website | Only whether its own tab is visible and focused. No web API lists other tabs or windows, on purpose | Not enough |
| Screen sharing (`getDisplayMedia`) | A video of what you pick, asked for every time | Far too private, and it needs image recognition |
| Idle Detection API | Whether you're at the computer | Different question |
| **Browser extension** | The tab shown in each window, Split View tabs, sound, window positions, focus | Works for everyone on Chrome and Edge |
| **Small Windows helper** | Every app, what covers what, and what komorebi or another desktop hides | The only exact answer. Optional |

Facts that shaped the design:

- `chrome.windows` has no "is it covered" flag. The extension works it out from window positions and the order windows were last focused.
- It can't see that komorebi moved a window to another workspace: Chrome still reports it as normal. Windows itself knows (`DWMWA_CLOAKED`). Hence the helper.
- komorebi draws a border window as big as the screen. Checked on a real PC: it is a tool window, so tool windows are skipped, or everything would look covered.
- Chrome's Split View shows two tabs in one window, but only one is `active`. `Tab.splitViewId` (Chrome 140+) finds the other.
- The extension's background script is stopped after 30 quiet seconds, so the page's side reconnects by itself.
- Chrome 137+ ignores `--load-extension`, so tests use Playwright's Chromium.

Sources: [chrome.windows](https://developer.chrome.com/docs/extensions/reference/api/windows), [chrome.tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs), [optional permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions), [background script lifetime](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle), [native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), [how Chromium itself finds covered windows](https://chromium.googlesource.com/chromium/src/+/main/docs/windows_native_window_occlusion_tracking.md), [komorebi hides windows by cloaking](https://komorebi.lgug2z.com/reference/komorebi-windows/), [Idle Detection](https://developer.chrome.com/docs/capabilities/web-apis/idle-detection), [the `--load-extension` change](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY).

## Decisions

1. **Friends see that you drifted, and to what** (Nam, 2027-01-03; the day before it was only that you drifted). The room gets `drifted` and `driftedTo`, the names on your list that are in view, at the same moment as your own reminder, and they go away when the distraction does. They live with the connection and are never stored. It's on by default once you turn the screen check on, and one switch turns it off. Whoever turned it on before names were shown is asked once first.
2. **Only names.** The page gets a site (`youtube.com`) or an app name (`Spotify`), never a page title or full address.
3. **Only while it's needed:** you turned it on, and you're studying (not on a break) or have the panel open.
4. **You choose what distracts you.** A starting list of sites and apps, and one button per row to change it. It's kept in this browser.
5. **Visible counts, not only focused.** A film tiled next to your notes is a distraction. Sound from a hidden tab never is.
6. **A reminder, not a punishment.** After 30 seconds in view: a message on the page and a system notification, then every 5 minutes. The study timer isn't touched, and there is no score.
7. **The extension works with any address.** It asks for one site, once, when you press Connect, so people who host their own copy can use it, and no address is written in this public repo.
8. **Not on the Chrome Web Store** (Nam, 2027-01-02). People install it from the download in the room.
9. **Released from `main`.** The first release left the 15 fps branch out. It went live with the second one, after Nam's own long test.

## Parts

```
extension/            the browser extension, plain JavaScript, no build step
  manifest.json       fixed ID (the public "key"), optional access to one site
  background.js       listens to tabs and windows, sends the list
  onscreen.js         pure rules: what's covered, which tabs show, merging with the helper
  bridge.js           runs in the room's page, passes messages both ways
  popup.html/.js      Connect this site, Also see desktop apps
helper/               optional, Windows only
  StayHelper.cs       lists uncovered windows, built on your PC by install.ps1
src/screen/           the website's side: connection, rules, panel, reminder
tools/zip-plugin.ts   makes /stay-extension.zip and /stay-helper-windows.zip when the site is built
```

Message to the page: `{ things: [{ kind: 'tab' | 'app', name, focused, sound, here }], hiddenSound: [name], focus: 'seen' | 'elsewhere', apps: boolean }`. `apps` is true when the helper is connected.

## Steps

- [x] 1. Extension. Check: `npx vitest run --project unit`, and `e2e/extension.spec.ts` in a real Chromium.
- [x] 2. Website: panel, badge, reminder, three languages. Check: `e2e/screen.spec.ts`, with a stand-in for the extension.
- [x] 3. Windows helper. Check: run it under komorebi, and through the extension.
- [x] 4. Docs and diagrams, then commit and push to `main`.
- [x] 5. Deploy with `npm run deploy` and check the live site: both downloads, the panel, and that the secrets are still there.
- [x] 6. Friends see that you drifted, and to what: a mark and a ring on your picture in their room, and on your own. Only while you're on camera and not on a break, since otherwise you have no live picture there. Check: `test/worker/rooms.test.ts` and `e2e/screen.spec.ts`.
- [x] 7. Deploy step 6 and check it on the live site with two people.

## Later

- [ ] Mac helper, if someone asks for it.

## Rules for whoever continues

- This repo is public: no site address, room links, or lists of what's really on someone's screen.
- Don't merge `own-subtitles` as part of this.

## What was checked, 2027-01-02

- Unit, Worker and browser tests, including the real extension in Chromium.
- On a real Windows 11 PC with komorebi, by hand: the helper through the extension reports the app in focus, adds a second browser window, and drops it once minimized. Windows that were cloaked weren't listed.
- The first-time steps with the unmodified extension: click the icon, Connect, Allow. The room fills in without a refresh.
- The browser stops the idle extension after about 30 seconds. The room reconnects by itself and sees the next change.
- Installing and uninstalling the helper from the built zip.
- On the live site, with the extension from its own download: the list, the badge, and the reminder while the room was a hidden tab. Nothing about the screen was sent (that was before step 6).
- Step 6 on the live site, with two people: the friend saw the mark 31 seconds after YouTube came on screen, and it went away when YouTube closed. The word "youtube" was never sent, and never reached the friend. (That was before friends saw names.)
- Names on the live site, 2027-01-03, with two people and the extension: the friend saw "youtube.com" after 31 seconds, then "instagram.com", and nothing once the tab closed. No page title or address reached the friend.

## Not verified yet

- Chrome and Edge themselves (tests use Chromium, because Chrome no longer loads extensions from the command line), and Brave.
- Split View with two real tabs: only the rule is tested.
- Several monitors, and monitors with different scaling.
- A browser's Picture-in-Picture video shows up as the browser, not as the site it came from.
- How the system notification looks, and whether Windows' Do not disturb hides it. It probably does.
