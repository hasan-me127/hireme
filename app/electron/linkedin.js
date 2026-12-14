// Two ways to read the user's own LinkedIn pages:
// 1. In their own browser, where they are already signed in (also with Google): the app opens the page there,
//    the user copies it, and the app reads the copy.
// 2. In a LinkedIn window inside the app: the user signs in there once and the app reads the pages itself.
//    Google sign-in does not work in that window (Google refuses app windows), which is why way 1 exists.

const { BrowserWindow, session, shell, clipboard } = require('electron');

const SITE = 'https://www.linkedin.com';
const PAGES = [
  ['profile', `${SITE}/in/me/`, 10],
  ['applied', `${SITE}/my-items/saved-jobs/?cardType=APPLIED`, 4],
  ['archived', `${SITE}/my-items/saved-jobs/?cardType=ARCHIVED`, 3],
  ['picks', `${SITE}/jobs/collections/recommended/`, 4],
];
const SIGN_IN_PATH = /^\/(login|checkpoint|uas|authwall|signup)/;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Page text as clean lines: no blanks, and nothing from the chat panel at the end of the page.
 * Repeats are dropped on the profile only: on a list of jobs two cards can share a company or a place, and both lines are needed.
 */
function pageLines(text, keepRepeats) {
  const lines = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (lines.length > 20 && /^messaging$/i.test(line)) break;
    if (line && (keepRepeats || !lines.includes(line))) lines.push(line);
  }
  return lines.slice(0, 500);
}

// ── Way 1: the user's own browser ────────────────────────────
// The clipboard is looked at only between "open the page" and the copy arriving.
// A copy of the applied-jobs page does not hold the word LinkedIn, so that page is known by its tab names,
// and the job picks page by the words on its job cards.
const TABS = ['Saved', 'In Progress', 'Applied', 'Archived'];
const CARD_WORDS = [/easy apply/i, /promoted/i, /job picks/i, /applicants/i, /\bapply\b/i, /\bjobs\b/i];
const LOOKS_RIGHT = {
  profile: (text) => text.length >= 300 && /linkedin/i.test(text),
  applied: (text) => text.length >= 100 && (/linkedin/i.test(text) || TABS.filter((tab) => text.includes(tab)).length >= 3),
  picks: (text) => text.length >= 200 && (/linkedin/i.test(text) || CARD_WORDS.filter((word) => word.test(text)).length >= 2),
};
let copying = null;

async function openInBrowser(page) {
  const found = PAGES.find(([name]) => name === page);
  if (!found || !LOOKS_RIGHT[page]) return false;
  // "Open it again" keeps what was on the clipboard at the first open, so a copy made since then still counts as new.
  if (!copying || copying.page !== page) copying = { page, before: await clipboard.readText() };
  shell.openExternal(found[1]);
  return true;
}

/** The copy once it arrived: its lines, or "unsure" when it does not look like the page that was opened. */
async function copied(anyway) {
  if (!copying) return null;
  const text = await clipboard.readText();
  if (!copying || !text.trim() || text === copying.before) return null;
  if (!anyway && !LOOKS_RIGHT[copying.page](text)) return { unsure: true };
  const { page } = copying;
  copying = null;
  return { lines: pageLines(text, page !== 'profile') };
}

// ── Way 2: a LinkedIn window inside the app ──────────────────
const store = () => session.fromPartition('persist:linkedin');
let win = null;

async function signedIn() {
  return (await store().cookies.get({ url: SITE, name: 'li_at' })).length > 0;
}

function openWindow(parent) {
  const ses = store();
  // LinkedIn turns away browsers it does not know, so present the plain Chrome this window is built on.
  const system = (/\(([^)]+)\)/.exec(ses.getUserAgent()) || [])[1] || 'X11; Linux x86_64';
  ses.setUserAgent(`Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`);
  win = new BrowserWindow({
    width: 1000,
    height: 760,
    parent,
    title: 'LinkedIn',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.on('closed', () => { win = null; });
  return win;
}

const pathOf = (w) => { try { return new URL(w.webContents.getURL()).pathname; } catch { return ''; } };

async function pageText(w, url, scrolls, keepRepeats) {
  // A redirect cancels the first load, but the page still arrives, so a failed promise here is fine.
  await w.loadURL(url).catch(() => {});
  await wait(3500);
  let lines = [];
  let quiet = 0;
  for (let i = 0; i <= scrolls && quiet < 2 && !w.isDestroyed(); i += 1) {
    const text = await w.webContents.executeJavaScript('(document.querySelector("main") || document.body).innerText', true).catch(() => '');
    const now = pageLines(text, keepRepeats);
    quiet = now.length > lines.length ? 0 : quiet + 1;
    if (now.length > lines.length) lines = now;
    await w.webContents.executeJavaScript('window.scrollBy(0, Math.round(window.innerHeight * 0.85))', true).catch(() => {});
    await wait(1500);
  }
  return lines;
}

async function read(parent, report) {
  if (win) { win.focus(); return { ok: false, reason: 'busy' }; }
  const w = openWindow(parent);
  const open = () => win === w && !w.isDestroyed();
  try {
    report('signin');
    await w.loadURL(`${SITE}/login`).catch(() => {});
    while (open() && (!(await signedIn()) || SIGN_IN_PATH.test(pathOf(w)))) await wait(1000);
    if (!open()) return { ok: false, reason: 'closed' };

    const pages = {};
    for (const [name, url, scrolls] of PAGES) {
      report(name);
      pages[name] = await pageText(w, url, scrolls, name !== 'profile');
      if (!open()) return { ok: false, reason: 'closed' };
      if (SIGN_IN_PATH.test(pathOf(w))) return { ok: false, reason: 'blocked' };
    }
    if (!pages.profile.length) return { ok: false, reason: 'blocked' };
    return { ok: true, pages };
  } finally {
    if (open()) w.close();
  }
}

function register(ipcMain) {
  ipcMain.handle('linkedin:openInBrowser', (_event, page) => openInBrowser(page));
  ipcMain.handle('linkedin:copied', (_event, anyway) => copied(anyway === true));
  ipcMain.handle('linkedin:stopCopy', () => { copying = null; return true; });
  ipcMain.handle('linkedin:read', (event) => read(BrowserWindow.fromWebContents(event.sender), (step) => {
    if (!event.sender.isDestroyed()) event.sender.send('linkedin:progress', step);
  }));
  ipcMain.handle('linkedin:cancel', () => { if (win) win.close(); return true; });
  ipcMain.handle('linkedin:signedIn', () => signedIn());
  ipcMain.handle('linkedin:signOut', async () => { await store().clearStorageData(); return true; });
}

module.exports = { register };
