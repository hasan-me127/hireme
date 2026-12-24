# HireMe: desktop app

The HireMe desktop app: a job finder with a helper character.
It asks you no questions. It reads your LinkedIn, works out the job you want from it,
builds your profile, searches bdjobs.com for Bangladesh and three worldwide
remote boards (Jobicy, Remotive, Himalayas), rates each job,
writes cover letters and makes a 90-day plan. It searches again on its own every 6 hours while open.

On **Jobs**, type words from a job title, company or location to narrow the list. For example,
`engineer Dhaka` finds jobs matching both words, even across different fields. Select **Remote only**
to show listings marked as remote. Filtering keeps the original order and works locally without using
an AI request.

Your LinkedIn is all it needs, and it is read from **your Android phone on a USB cable**: the app sees the phone,
shows how to turn on USB debugging when it is off, then opens LinkedIn on the phone and reads three pages itself.
It only scrolls. The first time it downloads Google's adb tool (about 10 MB). When something is in the way
(a locked or dark screen, a pulled cable, another app in front) the app names it.

Check the name and role on the import preview before selecting **Continue**.
**Read again** starts a fresh phone read. **Discard import** drops the preview.
If analysis fails, **Retry analysis** resends the same pages to the AI without reading
the phone again. Leaving the import screen clears those pages from the retry flow.
An interrupted read may require closing the keyboard or signing in again on the phone.

Two older ways are still in the code but no screen offers them: copying the pages from the user's own browser, and a
LinkedIn sign-in window inside the app. iPhones cannot be read.

## Run it

Needs Node 20 or newer.

```bash
cd app
npm install
npm start        # builds the page and opens the app
npm run dev      # same, with live reload while you edit
```

### Offline checks

Run `npm run typecheck` and `npm test` from `app` with Node 22.18 or newer.
Tests use synthetic profiles, job boards, USB devices, AI responses and local storage.
For the renderer tests, use an environment with Python Playwright and its Chromium browser already installed.

```bash
./node_modules/.bin/vite build
python3 tests/renderer.py
```

The browser tests serve the build from disk, block external requests and simulate Electron IPC.
They exercise cancellation, saving and retrying, job and letter matching, plan progress,
profile updates, search timing, reminder navigation, keyboard confirmation and clipboard failures.

Pausing the job hunt cancels pending searches. Turning off automatic search stops a
background search while still allowing **Search now**. Requests already sent to a
provider can finish, but cancelled results will not replace your jobs. If you leave
the Jobs page while a letter is being drafted, find the finished draft under Letters.

If the app does not open after `npm install`, the Electron download was skipped. Run `node node_modules/electron/install.js` once.

The app needs no AI key: it talks to a small relay that holds one (see below). Anyone who prefers their own
Zhipu AI (GLM) key can add it in Settings; that key is saved on their computer only, locked with the system keychain where there is one.

## Build the download files

```bash
npm run release
```

One command on a Linux computer builds all four files into `app/release/`:

| File | For |
|---|---|
| `HireMe-win-x64.exe` | Windows. A no-install program: it runs on a double-click. |
| `HireMe-mac-arm64.zip` | Mac with an Apple chip |
| `HireMe-mac-x64.zip` | Mac with an Intel chip |
| `HireMe-linux-x86_64.AppImage` | Linux |

- The Mac apps get a free ad-hoc signature from [rcodesign](https://github.com/indygreg/apple-platform-rs/releases), so it must be installed
  (or pass its path: `RCODESIGN=/path/to/rcodesign npm run release`). They are not notarized by Apple, so macOS still asks the user to allow them once.
- The Windows file is the `portable` kind because the usual installer (`nsis`) cannot be built on Linux without Wine.
- The file names carry no version, so the links in the main README always give the newest release.
- For GitHub releases, update the app and lockfile versions on `main`. Pushing that same commit to
  `release/vX.Y.Z` starts the release workflow and **publishes automatically** after the checks pass.
  GitHub Actions builds on Windows, Linux and Intel Macs, tests packaged onboarding and signs Mac apps
  ad hoc with `codesign`. It checks the four draft downloads against SHA256SUMS before publication.
  The workflow uses the existing arm64 download name for a universal Mac build. It verifies
  both architectures in the app and its helpers, then tests startup on Intel.
  The Linux script above remains available for local cross-builds with separate Mac architectures.

## The AI relay

People who download the app need no AI key. The app sends its AI requests to a small Cloudflare Worker in `../relay`.
The Worker holds one Zhipu key as a secret and limits use: 60 a day per install, 300 per address, 3000 in total.

```bash
cd relay
npx wrangler login
npx wrangler deploy
npx wrangler secret put ZHIPU_KEY
```

The address of the live relay is set in `RELAY` in `app/electron/main.js`. To use your own relay, change it there
or start the app with `HIREME_RELAY=<address>`.
To stop all use at once, set `PAUSED` to `"true"` in `relay/wrangler.jsonc` and deploy again.
Anyone can still use their own key: Settings, then "Use my own key".

## The helper

One character, nine moods: idle, looking, scrolling, running, thinking, typing, tired, happy, celebrating.
It is a small jointed figure drawn in SVG and moved by code in `src/components/Character.tsx`, with no image files.

| It does this | When |
|---|---|
| Swipes through a big phone | Reading LinkedIn on your phone |
| Runs | Asking the job boards |
| Thinks | Rating jobs, building your profile or plan |
| Types at a desk | Writing a cover letter |
| Catches its breath | A search found nothing or failed |
| Cheers | Good news, a ticked task |
| Jumps with confetti | You press "I got the job" |

## Where things live

- `electron/main.js`: the window, saved data, and every network call (AI and the job boards). The key never reaches the page.
  bdjobs.com has no official public API; the app uses the address its own website uses, so bdjobs can change or block it.
  Jobicy, Remotive and Himalayas are named and linked: each job row names its board and opens the board's own page.
- `electron/phone.js`: the phone way. It finds adb (or downloads it), tells apart no phone, an iPhone, USB debugging off, waiting for Allow and ready, and reads LinkedIn's screen text with `uiautomator`.
- `electron/linkedin.js`: the browser way and the sign-in window. The clipboard is looked at only while a copy is expected. The in-app sign-in is kept apart from the app's own pages.
- `src/services/sound.ts` and `assets/voice/`: the helper's spoken lines (11 small files) and when each is said.
- `src/services/today.ts`: the task of the day, which the daily reminder shows.
- `src/`: the screens (React + TypeScript). `styles/globals.css` holds the colours, type and button rules.
- The app stores your profile, jobs, letters and plan in `session.json` in its user data folder.
  Each export has a unique name in `cover_letters/`. Start over clears the session and keeps exported files.
  If saving fails, keep the app open and use Retry saving after fixing the local storage problem.
  If loading fails, preserve the original files and restore a readable copy before retrying.
- When the app sees a personal key in `settings.json`, it records that choice in `personal-key.json`.
  This marker contains no key. If the key is missing or locked, AI requests pause until you
  unlock the keychain or replace the key. If both files are lost, or the key disappeared
  before this version first ran, the app has no record of the choice and defaults to the relay.
