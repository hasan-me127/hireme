# Landit: desktop app

The Landit desktop app: a job finder with a helper character.
It asks you no questions. It reads your LinkedIn, works out the job you want from it,
builds your profile, searches bdjobs.com for Bangladesh and three worldwide
remote boards (Jobicy, Remotive, Himalayas), rates each job,
writes cover letters and makes a 90-day plan. It searches again on its own every 6 hours while open.

Your LinkedIn is all it needs. Three ways to let it read:

- **Your Android phone on a USB cable** (the main way): the app sees the phone, shows how to turn on USB debugging when it is off,
  then opens LinkedIn on the phone and reads the three pages itself. It only scrolls. The first time it downloads Google's adb tool (about 10 MB).
- **Your own browser**: the app opens your profile, your applied jobs and your job picks in the browser you already use,
  where you are already signed in, also with Google. You copy each page (Ctrl + A, Ctrl + C) and the app reads the copy.
- **A LinkedIn window inside the app**: you sign in there once with email and password, and the app reads the pages itself.
  Google sign-in does not work there, because Google refuses sign-ins inside app windows.

The phone way is for Android only; iPhone users take the browser way.

## Run it

Needs Node 20 or newer.

```bash
cd app
npm install
npm start        # builds the page and opens the app
npm run dev      # same, with live reload while you edit
```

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
| `Landit-win-x64.exe` | Windows. A no-install program: it runs on a double-click. |
| `Landit-mac-arm64.zip` | Mac with an Apple chip |
| `Landit-mac-x64.zip` | Mac with an Intel chip |
| `Landit-linux-x86_64.AppImage` | Linux |

- The Mac apps get a free ad-hoc signature from [rcodesign](https://github.com/indygreg/apple-platform-rs/releases), so it must be installed
  (or pass its path: `RCODESIGN=/path/to/rcodesign npm run release`). They are not notarized by Apple, so macOS still asks the user to allow them once.
- The Windows file is the `portable` kind because the usual installer (`nsis`) cannot be built on Linux without Wine.
- The file names carry no version, so the links in the main README always give the newest release.
- To publish: push a tag, make a GitHub release for it and attach the four files.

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
or start the app with `LANDIT_RELAY=<address>`.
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
- Saved data: profile, jobs and plan in `session.json`, letters as text files in `cover_letters/`, both in the app's user data folder.
