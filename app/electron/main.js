const { app, BrowserWindow, ipcMain, shell, safeStorage, nativeTheme, net, Notification, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const linkedin = require('./linkedin');
const phone = require('./phone');
const { localStore, validJob } = require('./localStore');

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
  if (now === old || ['settings.json', 'session.json', 'personal-key.json'].some((name) => fs.existsSync(path.join(now, name)))
    || !fs.existsSync(path.join(old, 'settings.json'))) return;
  fs.mkdirSync(now, { recursive: true });
  for (const name of ['settings.json', 'session.json', 'cover_letters', 'platform-tools']) {
    const from = path.join(old, name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(now, name), { recursive: true, force: false });
  }
})();
nativeTheme.themeSource = 'dark';

const dataFile = (name) => path.join(app.getPath('userData'), name);

const { settings, saveSettings, requiresPersonalKey, loadSession, saveSession, resetSession, saveLetter } = localStore(dataFile);
let sessionGeneration = 0;
const rankingGeneration = new WeakMap();

// ── Settings and the API key ─────────────────────────────────
async function storeKey(key) {
  if (await safeStorage.isAsyncEncryptionAvailable()) {
    saveSettings({ key: (await safeStorage.encryptStringAsync(key)).toString('base64'), keyPlain: false });
  } else {
    saveSettings({ key, keyPlain: true });
  }
}

// A search can rank several batches at once. Share only an in-flight unlock
// for the same stored value, and drop the reference when it settles.
let unlocking;
async function readKey() {
  const s = settings();
  if (!s.key && requiresPersonalKey()) throw new Error('Personal key settings unavailable');
  if (!s.key) return '';
  if (s.keyPlain) return s.key;
  if (unlocking?.stored === s.key) return unlocking.promise;
  const operation = { stored: s.key, promise: unlockKey(s.key) };
  unlocking = operation;
  try { return await operation.promise; }
  finally { if (unlocking === operation) unlocking = undefined; }
}

async function unlockKey(stored) {
  const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(Buffer.from(stored, 'base64'));
  if (!result?.trim()) throw new Error('Key unavailable');
  if (settings().key !== stored) throw new Error('Key changed');
  if (shouldReEncrypt) {
    const encrypted = await safeStorage.encryptStringAsync(result);
    if (settings().key !== stored) throw new Error('Key changed');
    saveSettings({ key: encrypted.toString('base64'), keyPlain: false });
  }
  return result;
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
function remind(sender, day, note) {
  const prefs = settings();
  if (prefs.remind === false || prefs.lastReminderDay === day || !Notification.isSupported()) return false;
  saveSettings({ lastReminderDay: day });
  const generation = sessionGeneration;
  const notice = new Notification({ title: String(note?.title || APP_NAME).slice(0, 80), body: String(note?.body || '').slice(0, 240), icon: path.join(__dirname, '..', 'assets', 'icon.png') });
  notice.on('click', () => {
    if (generation !== sessionGeneration || sender.isDestroyed()) return;
    const win = BrowserWindow.fromWebContents(sender);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (typeof note?.taskId === 'string') sender.send('reminder:open', note.taskId);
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

function apiMessage(r) {
  const message = r.body?.error?.message ?? r.body?.message;
  return typeof message === 'string' && message.trim() ? message.trim() : `The AI service answered ${r.status}`;
}

async function connect(key) {
  key = String(key || '').trim();
  if (!key) return { ok: false, message: 'Paste a key first.' };
  let r;
  try {
    r = await getJson(`${API}/models`, { headers: { Authorization: `Bearer ${key}` } });
  } catch {
    return { ok: false, message: 'No internet, or the AI service did not answer.' };
  }
  if (r.status === 401) return { ok: false, message: 'That key did not work. Check it and paste it again.' };
  if (!r.ok) return { ok: false, message: apiMessage(r) };
  if (!Array.isArray(r.body?.data) || !r.body.data.some((m) => m?.id === MODEL)) return { ok: false, message: 'This key cannot use the AI this app needs.' };
  try {
    await storeKey(key);
  } catch {
    return { ok: false, message: 'Could not save your key. Check your keychain and storage, then try again.' };
  }
  return { ok: true };
}

async function relayChat(request) {
  let install;
  try {
    install = settings().install;
    if (!install) { install = crypto.randomUUID(); saveSettings({ install }); }
  } catch {
    return { ok: false, message: 'Could not save AI settings. Check your storage and try again.' };
  }
  try {
    const r = await getJson(`${RELAY}/v1/chat`, {
      method: 'POST',
      timeout: 120000,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ install, ...request }),
    });
    if (r.status === 429) {
      const reset = new Date();
      reset.setUTCHours(24, 0, 0, 0);
      return { ok: false, message: String(r.body?.message || 'Daily AI limit reached.'), retryAt: reset.getTime() };
    }
    if (r.ok && r.body?.ok === true && typeof r.body.text === 'string' && r.body.text.trim()) return { ok: true, text: r.body.text };
    return { ok: false, message: String(r.body?.message || 'The AI did not answer. Try again in a minute.') };
  } catch {
    return { ok: false, message: 'No internet, or the AI did not answer in time.' };
  }
}

async function chat(sender, { system, user, temperature = 0.7, ranking }) {
  const search = rankingGeneration.get(sender);
  const generation = sessionGeneration;
  let key;
  try {
    key = await readKey();
  } catch {
    return { ok: false, message: 'Unlock your system keychain or change your AI key in Settings, then try again.' };
  }
  // A reset can finish while the system keychain is waiting for user input.
  if (generation !== sessionGeneration) return { ok: false, message: 'Session cleared.' };
  if (ranking && search !== rankingGeneration.get(sender)) return { ok: false, message: 'Search stopped.' };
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

// A malformed listing must not erase the usable rows in the same response.
function mapJobs(rows, idField, titleField, convert) {
  const jobs = [];
  for (const row of rows) {
    try {
      const id = row?.[idField];
      if (!(typeof id === 'string' && id.trim()) && !Number.isFinite(id)) continue;
      if (typeof row[titleField] !== 'string') continue;
      const job = convert(row);
      if (!job.id || !job.title || !validJob(job)) continue;
      const link = new URL(job.url);
      if (link.protocol === 'https:' || link.protocol === 'http:') jobs.push({ ...job, url: link.href });
    } catch { /* invalid row, reflected in partial below */ }
  }
  return { jobs, partial: jobs.length !== rows.length };
}

// bdjobs.com has no official public API. This is the address its own website uses to list jobs.
async function bdjobs(role, place, fresher = false) {
  const query = new URLSearchParams({ rpp: '20', isPro: '0', ToggleJobs: 'true', isFresher: String(fresher), keyword: role, pg: '1' });
  if (place) query.set('location', String(place));
  const r = await getJson(`https://api.bdjobs.com/Jobs/api/JobSearch/GetJobSearch?${query}`, { headers: { Accept: 'application/json' } });
  if (!r.ok || !Array.isArray(r.body?.data)) throw new Error(`bdjobs answered ${r.status}`);
  const premium = r.body.premiumData ?? [];
  const result = mapJobs([...(Array.isArray(premium) ? premium : []), ...r.body.data], 'Jobid', 'jobTitle', (j) => {
    const needs = [j.experience && j.experience !== 'NA' ? `Experience: ${j.experience}.` : '', j.eduRec ? `Education: ${plain(j.eduRec)}.` : ''];
    return {
      id: j.Jobid ? `bdjobs-${j.Jobid}` : '',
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
  if (!Array.isArray(premium)) result.partial = true;
  return result;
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
async function jobicy(role, worldwideDev = false) {
  const query = worldwideDev ? 'count=50&geo=anywhere&industry=dev' : `count=15&tag=${encodeURIComponent(role)}`;
  const r = await getJson(`https://jobicy.com/api/v2/remote-jobs?${query}`);
  if (!r.ok || !Array.isArray(r.body?.jobs)) throw new Error(`Jobicy answered ${r.status}`);
  return mapJobs(r.body.jobs, 'id', 'jobTitle', (j) => ({
    id: j.id ? `jobicy-${j.id}` : '',
    title: plain(j.jobTitle),
    company: plain(j.companyName),
    location: plain(j.jobGeo) || 'Anywhere',
    remote: true,
    salary: monthlyPay(j.annualSalaryMin, j.annualSalaryMax, j.salaryCurrency || 'USD'),
    url: j.url || '',
    description: plain(j.jobExcerpt).slice(0, 300),
    tags: [].concat(worldwideDev && j.jobLevel ? [j.jobLevel] : [], j.jobType || []).map(plain).slice(0, 4),
    source: 'Jobicy',
    posted: j.pubDate || '',
    deadline: '',
  }));
}

async function himalayas(role, entryBD = false) {
  const filters = entryBD ? '&country=BD&seniority=entry-level' : '';
  const r = await getJson(`https://himalayas.app/jobs/api/search?limit=20&q=${encodeURIComponent(role)}${filters}`);
  if (!r.ok || !Array.isArray(r.body?.jobs)) throw new Error(`Himalayas answered ${r.status}`);
  return mapJobs(r.body.jobs.slice(0, entryBD ? 20 : 15), 'guid', 'title', (j) => ({
    id: j.guid ? `himalayas-${j.guid}` : '',
    title: plain(j.title),
    company: plain(j.companyName),
    // Keep the relevant country visible even when the AI sees only a short excerpt.
    location: [].concat(j.locationRestrictions || []).map(plain)
      .sort((a, b) => entryBD ? Number(b === 'Bangladesh') - Number(a === 'Bangladesh') : 0)
      .join(', ') || 'Worldwide',
    remote: true,
    salary: j.salaryPeriod === 'annual' ? monthlyPay(j.minSalary, j.maxSalary, j.currency || 'USD') : '',
    url: j.applicationLink || j.guid || '',
    description: plain(j.excerpt).slice(0, 300),
    tags: [].concat(entryBD ? j.seniority || [] : [], j.employmentType || []).map(plain).slice(0, 4),
    source: 'Himalayas',
    posted: j.pubDate ? new Date(Number(j.pubDate) * 1000).toISOString() : '',
    deadline: '',
  }));
}

async function remotive(role) {
  const r = await getJson(`https://remotive.com/api/remote-jobs?limit=15&search=${encodeURIComponent(role)}`);
  if (!r.ok || !Array.isArray(r.body?.jobs)) throw new Error(`Remotive answered ${r.status}`);
  return mapJobs(r.body.jobs, 'id', 'title', (j) => ({
    id: j.id ? `remotive-${j.id}` : '',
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

// Keep career stage for scoring, without searching for unrelated words like "entry".
function boardQuery(target) {
  const role = target.trim().replace(/\s*\((?:entry[ -]level|junior|fresher|new grad(?:uate)?)\)$/i, '')
    .replace(/^(?:junior|jr\.?|entry[ -]level|fresher|new grad(?:uate)?)\s+/i, '').trim();
  const entry = !!role && role !== target.trim();
  const alternate = /^software engineer$/i.test(role) ? 'Software Developer' : role;
  return { role: role || target, entry, alternate: alternate || target };
}

async function bangladesh({ role, entry, alternate }, where, accept = () => true) {
  const place = placeCode(where);
  // Use the second request for a graduate search when appropriate. Keep
  // the first page even if that narrower query fails, and vice versa.
  let local;
  try {
    local = await bdjobs(role, place);
  } catch (error) {
    if (!entry) throw error;
    local = { jobs: [], partial: true };
  }
  const jobs = local.jobs.filter(accept);
  if (!entry && (!place || jobs.length >= 10)) return local;
  const known = new Set(jobs.map((job) => job.id));
  try {
    const extra = await bdjobs(entry ? alternate : role, null, entry);
    return { jobs: jobs.concat(extra.jobs.filter((job) => accept(job) && !known.has(job.id))), partial: local.partial || extra.partial };
  } catch {
    return { jobs, partial: true };
  }
}

// Boards can include unrelated paid placements and remote jobs with country
// restrictions. Apply these checks only to the targeted early-career search.
function softwareOpening(job) {
  const title = job.title;
  if (/\b(sales|marketing|business development|real estate|civil|recruiter|product manager)\b/i.test(title)) return false;
  if (/\b(senior|sr|principal|lead|staff|manager|director)\b/i.test(title)
    && !/\b(junior|jr|intern|trainee|graduate)\b/i.test(title)) return false;
  if (job.source === 'Jobicy' && job.tags.some(tag => /^senior$/i.test(tag))) return false;
  if (job.remote && job.source !== 'bdjobs.com'
    && !/\b(worldwide|anywhere|bangladesh|asia|apac|global)\b/i.test(job.location)) return false;
  return /\b(software|developer|programmer|front[ -]?end|back[ -]?end|full[ -]?stack|swe|open source contributor|coding|sdet|qa engineer|test automation|(?:ai|machine learning|web|mobile|android|ios) (?:agent )?engineer)\b/i.test(title);
}

/** Mix sources so no board fills the list alone. */
async function searchBoards(role, where) {
  const query = boardQuery(role);
  const focused = query.entry && /^software (engineer|developer)$/i.test(query.role)
    && (placeCode(where) != null || /\bbangladesh\b/i.test(where));
  const answers = await Promise.allSettled(focused ? [
    bangladesh(query, where, softwareOpening), jobicy(query.alternate, true), remotive(query.role),
    himalayas('engineer', true), himalayas('developer', true),
  ] : [
    bangladesh(query, where), jobicy(query.alternate), remotive(query.role), himalayas(query.entry ? 'Junior ' + query.role : query.role),
  ]);
  const partial = answers.some((answer) => answer.status === 'rejected' || answer.value.partial);
  const lists = answers.map((answer) => (answer.status === 'fulfilled' ? answer.value.jobs : []));
  const jobs = [];
  const seen = new Set();
  for (let i = 0; lists.some((list) => i < list.length); i += 1) {
    for (const list of lists) {
      const job = list[i];
      if (!job || seen.has(job.id) || (focused && !softwareOpening(job))) continue;
      seen.add(job.id);
      jobs.push(job);
    }
  }
  // An incomplete empty search cannot establish that all previous matches disappeared.
  return { ok: jobs.length > 0 || !partial, jobs, partial };
}

const openExternal = (url) => { if (/^https?:\/\//i.test(String(url))) shell.openExternal(url); };

// ── IPC ──────────────────────────────────────────────────────
ipcMain.handle('store:load', async () => {
  const s = settings();
  const ownKey = requiresPersonalKey();
  return {
    aiReady: ownKey || Boolean(RELAY),
    ownKey,
    autoSearch: s.autoSearch !== false,
    remind: s.remind !== false,
    autoStart: s.autoStart !== false,
    sounds: s.sounds !== false,
    session: loadSession(),
  };
});
ipcMain.handle('store:saveSession', (_e, session) => { saveSession(session); return true; });
ipcMain.handle('store:resetSession', async () => {
  sessionGeneration++;
  await phone.cancel();
  resetSession();
  return true;
});
ipcMain.handle('settings:set', (_e, patch) => {
  const allowed = {};
  for (const name of ['autoSearch', 'remind', 'autoStart', 'sounds']) {
    if (typeof patch?.[name] === 'boolean') allowed[name] = patch[name];
  }
  if ('autoStart' in allowed) {
    const previous = settings().autoStart !== false;
    applyAutoStart(allowed.autoStart);
    try { saveSettings(allowed); }
    catch (error) {
      applyAutoStart(previous);
      throw error;
    }
  } else saveSettings(allowed);
  return true;
});
ipcMain.handle('reminder:show', (event, day, note) => remind(event.sender, String(day || ''), note));
ipcMain.handle('ai:connect', (_e, key) => connect(key));
ipcMain.handle('search:cancel', ({ sender }) => {
  rankingGeneration.set(sender, (rankingGeneration.get(sender) ?? 0) + 1);
});
ipcMain.handle('ai:chat', ({ sender }, request) => chat(sender, request));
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
    let startup;
    try { startup = settings(); } catch { /* store:load reports this and offers retry */ }
    if (startup) {
      try { applyAutoStart(startup.autoStart !== false); }
      catch { console.warn('Could not apply the login preference. Try changing it in Settings.'); }
    }
    createWindow();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}
