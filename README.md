<img src="app/assets/icon.png" width="88" alt="Landit logo">

# Landit

Landit is a free desktop app that finds jobs for you. It is made for job seekers in Bangladesh.

You answer no questions. Landit reads your LinkedIn, works out the job you want, and then:

- finds jobs that fit you on bdjobs.com and on three worldwide remote job boards
- adds the jobs LinkedIn itself picks for you
- gives every job a fit score from 1 to 10 and says why
- writes a cover letter for any job you pick
- plans your next 90 days if you are not ready yet
- shows how to organize your LinkedIn profile, part by part, with text you can paste
- helps you build a network: teachers, seniors and batchmates from your own university, and people at companies that are hiring
- reminds you of one small task every day
- searches again every 6 hours while it is open

No account. No API key. Nothing to pay.

![The jobs page of Landit](docs/screen-jobs.png)

## Download

| Your computer | File |
|---|---|
| Windows 10 or 11 | [Landit-win-x64.exe](https://github.com/hasan-me127/landit/releases/latest/download/Landit-win-x64.exe) |
| Mac with an Apple chip (M1 or newer) | [Landit-mac-arm64.zip](https://github.com/hasan-me127/landit/releases/latest/download/Landit-mac-arm64.zip) |
| Mac with an Intel chip | [Landit-mac-x64.zip](https://github.com/hasan-me127/landit/releases/latest/download/Landit-mac-x64.zip) |
| Linux | [Landit-linux-x86_64.AppImage](https://github.com/hasan-me127/landit/releases/latest/download/Landit-linux-x86_64.AppImage) |

The Mac files need macOS 13 or newer. Not sure which Mac you have? Open the Apple menu and press "About This Mac". "Chip: Apple M1" (or M2, M3, M4) means an Apple chip. "Processor: Intel" means Intel.

## Open it the first time

Landit is not signed with a paid certificate, so Windows and macOS warn you once.

**Windows**

1. Double-click `Landit-win-x64.exe`. There is nothing to install. It takes a few seconds to open.
2. If a blue box says "Windows protected your PC", press "More info", then "Run anyway".

**Mac**

1. Double-click the zip. You get the Landit app. Drag it into Applications.
2. Open it. macOS says it cannot check the app. Press "Done".
3. Open System Settings, then "Privacy & Security". Scroll down and press "Open Anyway".
4. If macOS says the app "is damaged" instead, open Terminal and run `xattr -cr /Applications/Landit.app`, then open it again.

**Linux**

1. Right-click the file, open Properties and allow it to run as a program. Or run `chmod +x Landit-linux-x86_64.AppImage`.
2. Double-click it.
3. If nothing happens on Ubuntu, install FUSE once: `sudo apt install libfuse2t64` (on Ubuntu 22.04: `sudo apt install libfuse2`).

## How it works

1. Press Start.
2. Plug your Android phone into the computer with its USB cable. Landit shows how to turn on USB debugging if it is off. Then it opens LinkedIn on the phone and reads three pages by itself: your profile, the jobs you applied to and the jobs LinkedIn picks for you.
   No Android phone or no cable? Press "Use my browser". Landit opens the same three pages in your own browser and you copy each one (Ctrl + A, then Ctrl + C).
3. Landit builds your profile and starts searching.

![Landit asks for your LinkedIn](docs/screen-linkedin.png)

After that it keeps a list of jobs with the best fits first, writes letters when you ask, and gives you a plan with tasks to tick off.

![The 90-day plan](docs/screen-plan.png)

## Your data

- Landit reads only three LinkedIn pages: your profile, the jobs you applied to and the jobs LinkedIn picks for you. On the phone it only scrolls and installs nothing. In the browser way it looks at the clipboard only while it waits for your copy.
- The text of those pages goes to an AI service (Zhipu AI) through Landit's own relay. The AI writes your profile, the job ratings, the letters and the plan.
- Your profile, jobs and letters are saved on your computer only. There is no Landit account.
- Landit never sees your LinkedIn password, on the phone or in your own browser.

## Good to know

- You need a LinkedIn profile. Without one Landit has nothing to read. A new, almost empty profile is fine: Landit then shows jobs as possibilities, not as a choice you must make, and starts with your profile.
- Landit opens when you turn the computer on, so the daily reminder can come. It also says a few short things out loud. Both can be turned off in Settings.
- For networking Landit never makes up names. Each button opens LinkedIn's own search for real people or companies.
- The free AI is shared by everyone. Each computer gets 60 uses a day, and one search uses 3. When the limit is reached it works again the next day. You can also add your own key in Settings.
- Job boards: [bdjobs.com](https://bdjobs.com), [Jobicy](https://jobicy.com), [Remotive](https://remotive.com) and [Himalayas](https://himalayas.app). Every job row names its board and opens the board's own page. bdjobs.com has no public API, so Landit uses the address the bdjobs website itself uses. It can stop working if bdjobs changes it.
- LinkedIn does not let apps fetch its jobs from the internet. So Landit reads your job picks from your own phone or from the page you copy, and a LinkedIn job row opens a LinkedIn search for that job, not the job itself.
- The phone way works with Android phones only. The first time, Landit downloads Google's small phone tool (about 10 MB). With an iPhone, use the browser way.
- Reading LinkedIn on your phone is automated use of your own account, and LinkedIn's rules do not welcome automation. Landit reads a few screens, only when you press the button.
- The Windows and Mac files are built on a Linux computer. If one does not start on yours, please open an issue.

## For developers

Electron, React and TypeScript. The app is in `app/`. The relay, a small Cloudflare Worker that holds the AI key, is in `relay/`.

```bash
cd app
npm install
npm start          # build and open the app
npm run dev        # the same, with live reload
npm run release    # build all four download files on Linux
```

More in [app/README.md](app/README.md).

## Licence

MIT. See [LICENSE](LICENSE).

The helper's voice lines in `app/assets/voice` were made with the open [Piper](https://github.com/OHF-Voice/piper1-gpl) speech tool and its "joe" voice, whose recordings are CC0.
