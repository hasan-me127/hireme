const { app, BrowserWindow, ipcMain, shell, safeStorage, nativeTheme, net, Notification, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const linkedin = require('./linkedin');
const phone = require('./phone');

const APP_NAME = 'HireMe';
const OLD_NAME = 'Landit'; // what the app was called up to version 1.0.1
const API = 'https://open.bigmodel.cn/api/paas/v4';
const MODEL = 'glm-5.3-flash';
const USER_AGENT = 'HireMe/1.0 (open-source desktop app)';
// The relay keeps one shared AI key on a server, so people need no key of their own. Its code is in ../../relay.
const RELAY = (process.env.HIREME_RELAY || 'https://hireme-relay.tamim-al-hasan-me.workers.dev').replace(/\/+$/, '');

app.setName(APP_NAME);

// What the app saved under its old name is copied over once, so nobody loses a profile, jobs or letters.
(function carryOverOldData() {
  if (process.argv.some((arg) => arg.startsWith('--user-data-dir'))) return; // a test or developer run with its own folder
  const now = app.getPath('userData');
  const old = path.join(app.getPath('appData'), OLD_NAME);
  if (now === old || fs.existsSync(path.join(now, 'settings.json')) || !fs.existsSync(path.join(old, 'settings.json'))) return;
  fs.mkdirSync(now, { recursive: true });
  for (const name of ['settings.json', 'session.json', 'cover_letters', 'platform-tools']) {
    const from = path.join(old, name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(now, name), { recursive: true });
  }
})();
nativeTheme.themeSource = 'dark';

const dataFile = (name) => path.join(app.getPath('userData'), name);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// ── Settings and the API key ─────────────────────────────────
const settings = () => readJson(dataFile('settings.json'), {});
const saveSettings = (patch) => writeJson(dataFile('settings.json'), { ...settings(), ...patch });

async function storeKey(key) {
  if (await safeStorage.isAsyncEncryptionAvailable()) {
    saveSettings({ key: (await safeStorage.encryptStringAsync(key)).toString('base64'), keyPlain: false });
  } else {
    saveSettings({ key, keyPlain: true });
  }
}

async function readKey() {
  const s = settings();
  if (!s.key) return '';
  if (s.keyPlain) return s.key;
  try {
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(s.key, 'base64'));
    if (shouldReEncrypt) await storeKey(result);
    return result;
  } catch {
    return '';
  }
}

// ── Opening with the computer ────────────────────────────────
/** Makes the computer open (or stop opening) the app at sign-in. Only for the installed program, never a test or developer run. */
function applyAutoStart(on) {
  if (!app.isPackaged || process.argv.some((arg) => arg.startsWith('--user-data-dir'))) return;
  if (process.platform === 'linux') {
    const program = process.env.APPIMAGE; // the AppImage file the person started
    if (!program) return;
    const folder = path.join(app.getPath('appData'), 'autostart');
    const file = path.join(folder, 'hireme.desktop');
    fs.rmSync(path.join(folder, 'landit.desktop'), { force: true }); // the start-up entry this app made under its old name
    if (!on) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=${APP_NAME}\nComment=Your daily job task\nExec="${program}"\nX-GNOME-Autostart-enabled=true\n`);
    return;
  }
  // The start-up entry this app made on Windows under its old name.
  if (process.platform === 'win32') app.setLoginItemSettings({ openAtLogin: false, name: `electron.app.${OLD_NAME}` });
  // On Windows the no-install program runs from a temporary copy, so point at the file the person really has.
  app.setLoginItemSettings({ openAtLogin: on, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath });
}

// ── The daily reminder: one notice a day with today's task ───
function remind(day, note) {
  if (settings().lastReminderDay === day || !Notification.isSupported()) return false;
  saveSettings({ lastReminderDay: day });
  const notice = new Notification({ title: String(note?.title || APP_NAME).slice(0, 80), body: String(note?.body || '').slice(0, 240), icon: path.join(__dirname, '..', 'assets', 'icon.png') });
  notice.on('click', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  });
  notice.show();
  return true;
}

// ── Network calls live here so the page never needs the key ──
async function getJson(url, options = {}) {
  const res = await net.fetch(url, {
    ...options,
    headers: { 'User-Agent': USER_AGENT, ...(options.headers || {}) },
    signal: AbortSignal.timeout(options.timeout || 20000),
  });
  let body = null;
  try { body = await res.json(); } catch { /* not json */ }
  return { ok: res.ok, status: res.status, body };
}

const apiMessage = (r) => r.body?.error?.message || r.body?.message || `The AI service answered ${r.status}`;

async function connect(key) {
  key = String(key || '').trim();
  if (!key) return { ok: false, message: 'Paste a key first.' };
  let r;
  try {
    r = await getJson(`${API}/models`, { headers: { Authorization: `Bearer ${key}` } });
  } catch {
    return { ok: false, message: 'No internet, or the AI service did not answer.' };
  }
  const models = (r.body?.data || []).map((m) => m.id).filter(Boolean);
  if (r.status === 401) return { ok: false, message: 'That key did not work. Check it and paste it again.' };
  if (!r.ok) return { ok: false, message: apiMessage(r) };
  if (!models.includes(MODEL)) return { ok: false, message: 'This key cannot use the AI this app needs.' };
  await storeKey(key);
  return { ok: true };
}

async function relayChat(request) {
  let { install } = settings();
  if (!install) { install = crypto.randomUUID(); saveSettings({ install }); }
  try {
    const r = await getJson(`${RELAY}/v1/chat`, {
      method: 'POST',
      timeout: 120000,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ install, ...request }),
    });
    if (r.body?.ok === true && typeof r.body.text === 'string') return { ok: true, text: r.body.text };
    return { ok: false, message: String(r.body?.message || 'The AI did not answer. Try again in a minute.') };
  } catch {
    return { ok: false, message: 'No internet, or the AI did not answer in time.' };
  }
}

async function chat({ system, user, temperature = 0.7 }) {
  const key = await readKey();
  if (!key && RELAY) return relayChat({ system, user, temperature });
  if (!key) return { ok: false, message: 'No API key saved.' };
  try {
    const r = await getJson(`${API}/chat/completions`, {
      method: 'POST',
      timeout: 120000,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
        temperature,
        thinking: { type: 'disabled' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
    });
    const text = r.body?.choices?.[0]?.message?.content;
    if (!r.ok || typeof text !== 'string' || !text.trim()) return { ok: false, message: apiMessage(r) };
    return { ok: true, text: text.trim() };
  } catch {
    return { ok: false, message: 'The AI service did not answer in time.' };
  }
}

const plain = (html) => String(html || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&quot;/g, '"')
  .replace(/&[a-z#0-9]+;/gi, ' ')
  .replace(/\s+/g, ' ').trim();

// bdjobs.com's own numbers for each district and division of Bangladesh.
const PLACES = {
  'dhaka division': 1003, dhaka: 14, faridpur: 16, gazipur: 19, gopalganj: 20, kishoreganj: 29, madaripur: 34, manikganj: 36,
  munshiganj: 39, narayanganj: 43, narsingdi: 44, rajbari: 53, shariatpur: 58, tangail: 63,
  'chattogram division': 1002, 'chittagong division': 1002, bandarban: 3, brahmanbaria: 1, chandpur: 8, chattogram: 10, chittagong: 10,
  "cox's bazar": 13, cumilla: 12, comilla: 12, feni: 17, khagrachhari: 27, lakshmipur: 33, noakhali: 48, rangamati: 55,
  'barishal division': 1001, 'barisal division': 1001, barguna: 7, barishal: 4, barisal: 4, bhola: 5, jhalakathi: 24, patuakhali: 51, pirojpur: 52,
  'khulna division': 1004, bagerhat: 2, chuadanga: 11, jashore: 23, jessore: 23, jhenaidah: 25, khulna: 28, kushtia: 31, magura: 35,
  meherpur: 37, narail: 42, satkhira: 57,
  'mymensingh division': 1005, jamalpur: 22, mymensingh: 40, netrokona: 46, sherpur: 59,
  'rajshahi division': 1006, bogura: 6, bogra: 6, chapainawabganj: 9, joypurhat: 26, naogaon: 41, natore: 45, pabna: 49, rajshahi: 54, sirajganj: 60,
  'rangpur division': 1007, dinajpur: 15, gaibandha: 18, kurigram: 30, lalmonirhat: 32, nilphamari: 47, panchagarh: 50, rangpur: 56, thakurgaon: 64,
  'sylhet division': 1008, habiganj: 21, moulvibazar: 38, sunamganj: 61, sylhet: 62,
};
const PLACE_NAMES = Object.keys(PLACES).sort((x, y) => y.length - x.length);

/** The bdjobs place number for the first district or division named in the text, or null for all of Bangladesh. */
function placeCode(text) {
  const padded = ` ${String(text || '').toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ')} `;
  const name = PLACE_NAMES.find((place) => padded.includes(` ${place} `));
  return name ? PLACES[name] : null;
}

/** "Tk. 15000 - 30000 (Monthly)" becomes "Tk 15,000–30,000 a month". Anything without a number becomes empty. */
function pay(text) {
  const raw = String(text || '').trim();
  const monthly = /^Tk\. (\d+)(?: - (\d+))? \(Monthly\)$/.exec(raw);
  const n = (digits) => Number(digits).toLocaleString('en-US');
  if (monthly) return monthly[2] && monthly[2] !== monthly[1] ? `Tk ${n(monthly[1])}–${n(monthly[2])} a month` : `Tk ${n(monthly[1])} a month`;
  return /\d/.test(raw) ? raw : '';
}

// bdjobs.com has no official public API. This is the address its own website uses to list jobs.
async function bdjobs(role, place) {
  const query = new URLSearchParams({ rpp: '20', isPro: '0', ToggleJobs: 'true', isFresher: 'false', keyword: role, pg: '1' });
  if (place) query.set('location', String(place));
  const r = await getJson(`https://api.bdjobs.com/Jobs/api/JobSearch/GetJobSearch?${query}`, { headers: { Accept: 'application/json' } });
  if (!r.ok || !Array.isArray(r.body?.data)) throw new Error(`bdjobs answered ${r.status}`);
  return [...(r.body.premiumData || []), ...r.body.data].filter((j) => j && j.Jobid && j.jobTitle).map((j) => {
    const needs = [j.experience && j.experience !== 'NA' ? `Experience: ${j.experience}.` : '', j.eduRec ? `Education: ${plain(j.eduRec)}.` : ''];
    return {
      id: `bdjobs-${j.Jobid}`,
      title: plain(j.jobTitle),
      company: plain(j.companyName),
      location: plain(j.location) || 'Bangladesh',
      remote: j.WorkPlace === 'Home',
      salary: pay(j.Salary),
      url: `https://bdjobs.com/h/details/${j.Jobid}`,
      description: [...needs, plain(j.jobContext || j.jobDescription)].filter(Boolean).join(' ').slice(0, 300),
      tags: [j.JobType, j.WorkPlace === 'Home' ? 'Work from home' : ''].filter(Boolean).map(plain),
      source: 'bdjobs.com',
      posted: j.publishDate || '',
      deadline: plain(j.deadline),
    };
  });
}

/** Yearly pay from a worldwide board, shown per month. */
function monthlyPay(low, high, currency = 'USD') {
  const sign = { USD: '$', GBP: '£', EUR: '€' }[currency] || `${currency} `;
  const month = (yearly) => (Math.round(yearly / 12 / 100) * 100).toLocaleString('en-US');
  const [from, to] = [Number(low) || 0, Number(high) || 0];
  if (from && to > from) return `${sign}${month(from)}–${month(to)} a month`;
  if (from || to) return `${sign}${month(from || to)} a month`;
  return '';
}

// Three worldwide boards for remote jobs. Each asks that its jobs link back to it and name it as the source;
// the app does both (the job title opens the board's own page, and each row names the board).
async function jobicy(role) {
  const r = await getJson(`https://jobicy.com/api/v2/remote-jobs?count=15&tag=${encodeURIComponent(role)}`);
  if (!r.ok) throw new Error(`Jobicy answered ${r.status}`);
  return (r.body?.jobs || []).map((j) => ({
    id: `jobicy-${j.id}`,
    title: plain(j.jobTitle),
    company: plain(j.companyName),
    location: plain(j.jobGeo) || 'Anywhere',
    remote: true,
    salary: monthlyPay(j.annualSalaryMin, j.annualSalaryMax, j.salaryCurrency || 'USD'),
    url: j.url || '',
    description: plain(j.jobExcerpt).slice(0, 300),
    tags: [].concat(j.jobType || []).map(plain).slice(0, 4),
    source: 'Jobicy',
    posted: j.pubDate || '',
    deadline: '',
  }));
}

async function himalayas(role) {
  const r = await getJson(`https://himalayas.app/jobs/api/search?limit=20&q=${encodeURIComponent(role)}`);
  if (!r.ok || !Array.isArray(r.body?.jobs)) throw new Error(`Himalayas answered ${r.status}`);
  return r.body.jobs.slice(0, 15).map((j) => ({
    id: `himalayas-${j.guid}`,
    title: plain(j.title),
    company: plain(j.companyName),
    location: [].concat(j.locationRestrictions || []).map(plain).join(', ') || 'Worldwide',
    remote: true,
    salary: j.salaryPeriod === 'annual' ? monthlyPay(j.minSalary, j.maxSalary, j.currency || 'USD') : '',
    url: j.applicationLink || j.guid || '',
    description: plain(j.excerpt).slice(0, 300),
    tags: [].concat(j.employmentType || []).map(plain).slice(0, 4),
    source: 'Himalayas',
    posted: j.pubDate ? new Date(Number(j.pubDate) * 1000).toISOString() : '',
    deadline: '',
  }));
}

async function remotive(role) {
  const r = await getJson(`https://remotive.com/api/remote-jobs?limit=15&search=${encodeURIComponent(role)}`);
  if (!r.ok) throw new Error(`Remotive answered ${r.status}`);
  return (r.body?.jobs || []).map((j) => ({
    id: `remotive-${j.id}`,
    title: plain(j.title),
    company: plain(j.company_name),
    location: plain(j.candidate_required_location) || 'Worldwide',
    remote: true,
    salary: /\d/.test(String(j.salary || '')) ? plain(j.salary) : '',
    url: j.url || '',
    description: plain(j.description).slice(0, 300),
    tags: (j.tags || []).map(plain).slice(0, 4),
    source: 'Remotive',
    posted: j.publication_date || '',
    deadline: '',
  }));
}

/** bdjobs in the place the user named; a place with few jobs is topped up from all of Bangladesh. */
async function bangladesh(role, where) {
  const place = placeCode(where);
  const jobs = await bdjobs(role, place);
  if (!place || jobs.length >= 10) return jobs;
  const known = new Set(jobs.map((job) => job.id));
  return jobs.concat((await bdjobs(role, null)).filter((job) => !known.has(job.id)));
}

/** Asks Bangladesh's biggest portal and three worldwide boards at once, then mixes them so no board fills the list alone. */
async function searchBoards(role, where) {
  const answers = await Promise.allSettled([bangladesh(role, where), jobicy(role), remotive(role), himalayas(role)]);
  const lists = answers.map((answer) => (answer.status === 'fulfilled' ? answer.value : []));
  const jobs = [];
  for (let i = 0; lists.some((list) => i < list.length); i += 1) {
    for (const list of lists) if (i < list.length) jobs.push(list[i]);
  }
  return { ok: answers.some((answer) => answer.status === 'fulfilled'), jobs };
}

function saveLetter({ title, company, url, text }) {
  const dir = dataFile('cover_letters');
  fs.mkdirSync(dir, { recursive: true });
  const safe = String(company || 'company').replace(/[^\p{L}\p{N}_ ]/gu, '').trim().replace(/\s+/g, '_') || 'company';
  const file = path.join(dir, `${safe}.txt`);
  fs.writeFileSync(file, `Job: ${title} at ${company}\nURL: ${url || ''}\n${'-'.repeat(50)}\n\n${text}\n`, 'utf8');
  return file;
}

const openExternal = (url) => { if (/^https?:\/\//i.test(String(url))) shell.openExternal(url); };

// ── IPC ──────────────────────────────────────────────────────
ipcMain.handle('store:load', async () => {
  const s = settings();
  const ownKey = Boolean(await readKey());
  return {
    aiReady: ownKey || Boolean(RELAY),
    ownKey,
    autoSearch: s.autoSearch !== false,
    remind: s.remind !== false,
    autoStart: s.autoStart !== false,
    sounds: s.sounds !== false,
    session: readJson(dataFile('session.json'), null),
  };
});
ipcMain.handle('store:saveSession', (_e, session) => { writeJson(dataFile('session.json'), session); return true; });
ipcMain.handle('store:resetSession', () => { fs.rmSync(dataFile('session.json'), { force: true }); return true; });
ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = {};
  for (const name of ['autoSearch', 'remind', 'autoStart', 'sounds']) {
    if (typeof patch?.[name] === 'boolean') allowed[name] = patch[name];
  }
  saveSettings(allowed);
  if ('autoStart' in allowed) applyAutoStart(allowed.autoStart);
  return true;
});
ipcMain.handle('reminder:show', (_e, day, note) => remind(String(day || ''), note));
ipcMain.handle('ai:connect', (_e, key) => connect(key));
ipcMain.handle('ai:chat', (_e, request) => chat(request));
ipcMain.handle('boards:search', (_e, role, where) => searchBoards(String(role || ''), String(where || '')));
ipcMain.handle('letter:save', (_e, letter) => saveLetter(letter));
ipcMain.handle('open:url', (_e, url) => openExternal(url));
// Copy buttons go through here: the page's own clipboard call fails when the window is not in front.
ipcMain.handle('copy:text', async (_e, text) => { await clipboard.writeText(String(text || '')); return true; });
ipcMain.handle('open:letters', () => {
  const dir = dataFile('cover_letters');
  fs.mkdirSync(dir, { recursive: true });
  return shell.openPath(dir);
});
linkedin.register(ipcMain);
phone.register(ipcMain);

// ── Window ───────────────────────────────────────────────────
function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    backgroundColor: '#0B1830',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) { event.preventDefault(); openExternal(url); }
  });
  if (process.argv.includes('--dev')) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    applyAutoStart(settings().autoStart !== false);
    createWindow();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}
