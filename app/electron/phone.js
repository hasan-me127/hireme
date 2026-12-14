// The third way to read the user's own LinkedIn: their Android phone on a USB cable.
// The app notices whether a phone is plugged in and whether USB debugging is on, then opens LinkedIn on the phone
// and reads the text on a few of its pages. Nothing is installed on the phone, and the only thing done there is scrolling.

const { app, net } = require('electron');
const { execFile } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const zlib = require('node:zlib');

const LINKEDIN = 'com.linkedin.android';
const SITE = 'https://www.linkedin.com';
// [name, address the LinkedIn app opens, most swipes, is it a list of jobs]
const PAGES = [
  ['profile', `${SITE}/in/me/`, 10, false],
  ['applied', `${SITE}/my-items/saved-jobs/?cardType=APPLIED`, 4, true],
  ['archived', `${SITE}/my-items/saved-jobs/?cardType=ARCHIVED`, 3, true],
  ['picks', `${SITE}/jobs/`, 6, true], // the Jobs tab; the web link to the picks list opens an empty screen in the app
];
const NEXT_SCREEN = '(next screen; it overlaps the one before)';
const TOOLS_URL = 'https://dl.google.com/android/repository/platform-tools-latest-';
const TOOLS_OS = { linux: 'linux', darwin: 'darwin', win32: 'windows' };
const APPLE = '05ac';

// USB maker numbers of phones: [name to show, which settings guide fits].
const MAKERS = {
  '2717': ['Xiaomi', 'xiaomi'], '04e8': ['Samsung', 'samsung'], '18d1': ['Google', 'other'],
  '22d9': ['Oppo or Realme', 'oppo'], '2a70': ['OnePlus', 'oppo'], '2d95': ['Vivo', 'vivo'],
  '12d1': ['Huawei', 'other'], '339b': ['Honor', 'other'], '22b8': ['Motorola', 'other'], '2e04': ['Nokia', 'other'],
  '0fce': ['Sony', 'other'], '1004': ['LG', 'other'], '0bb4': ['HTC', 'other'], '17ef': ['Lenovo', 'other'],
  '19d2': ['ZTE', 'other'], '2a45': ['Meizu', 'other'], '1bbb': ['TCL', 'other'],
  '0e8d': ['Android', 'other'], '1782': ['Android', 'other'], '05c6': ['Android', 'other'],
};
const guideFor = (brand) => {
  const b = String(brand || '').toLowerCase();
  if (/xiaomi|redmi|poco/.test(b)) return 'xiaomi';
  if (/samsung/.test(b)) return 'samsung';
  if (/oppo|realme|oneplus/.test(b)) return 'oppo';
  if (/vivo|iqoo/.test(b)) return 'vivo';
  return 'other';
};
const android = (maker, name) => ({ brand: MAKERS[maker]?.[0] || 'Android', guide: MAKERS[maker]?.[1] || guideFor(name), name });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// adb also looks for phones over Wi-Fi, which makes Windows show a firewall alert. Only the cable is used here, so that search is off.
const QUIET_ADB = { ...process.env, ADB_MDNS: '0', ADB_MDNS_OPENSCREEN: '0' };

function run(file, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: QUIET_ADB }, (error, stdout) => {
      resolve({ ok: !error, out: String(stdout || '') });
    });
  });
}

// ── The adb tool: use the one on this computer, or fetch Google's once ──
const toolsDir = () => path.join(app.getPath('userData'), 'platform-tools');
let adbPath = null;

async function findAdb() {
  if (adbPath) return adbPath;
  const own = path.join(toolsDir(), process.platform === 'win32' ? 'adb.exe' : 'adb');
  for (const candidate of ['adb', own]) {
    if ((await run(candidate, ['version'], 8000)).ok) { adbPath = candidate; return adbPath; }
  }
  return null;
}

function unzip(buffer, dest) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip file');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const root = path.resolve(dest) + path.sep;
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('damaged zip file');
    const method = buffer.readUInt16LE(at + 10);
    const packed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const skip = buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + skip;
    const target = path.resolve(dest, name);
    if (!target.startsWith(root)) continue; // never write outside the folder
    if (name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + packed);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, method === 0 ? data : zlib.inflateRawSync(data), { mode: 0o755 });
  }
}

async function fetchTools() {
  if (await findAdb()) return true;
  const os = TOOLS_OS[process.platform];
  if (!os) return false;
  try {
    const res = await net.fetch(`${TOOLS_URL}${os}.zip`, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) return false;
    unzip(Buffer.from(await res.arrayBuffer()), app.getPath('userData'));
    return Boolean(await findAdb());
  } catch {
    return false;
  }
}

// ── What is on the USB ports, even when adb cannot see it ──
function linuxUsbPhones() {
  const base = '/sys/bus/usb/devices';
  const read = (file) => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } };
  const phones = [];
  for (const entry of fs.existsSync(base) ? fs.readdirSync(base) : []) {
    const dir = path.join(base, entry);
    const maker = read(path.join(dir, 'idVendor')).toLowerCase();
    if (!maker || entry.includes(':')) continue;
    const name = [read(path.join(dir, 'manufacturer')), read(path.join(dir, 'product'))].filter(Boolean).join(' ');
    if (maker === APPLE) { if (/iphone/i.test(name)) phones.push({ iphone: true }); continue; }
    const faces = fs.readdirSync(dir).filter((file) => file.startsWith(`${entry}:`)).map((file) => ({
      kind: [read(path.join(dir, file, 'bInterfaceClass')), read(path.join(dir, file, 'bInterfaceSubClass')), read(path.join(dir, file, 'bInterfaceProtocol'))].join('/'),
      label: read(path.join(dir, file, 'interface')),
    }));
    const looksLikePhone = MAKERS[maker] || faces.some((f) => f.kind === 'ff/42/01' || f.kind.startsWith('06/') || /mtp|adb|android/i.test(f.label));
    if (looksLikePhone) phones.push(android(maker, name));
  }
  return phones;
}

async function windowsUsbPhones() {
  const script = "Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like 'USB\\VID_*' } | Select-Object FriendlyName,InstanceId,Class | ConvertTo-Json -Compress";
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], 15000);
  let rows = [];
  try { rows = [].concat(JSON.parse(r.out || '[]')); } catch { /* no list */ }
  const phones = [];
  for (const row of rows) {
    const maker = (/VID_([0-9A-F]{4})/i.exec(row.InstanceId || '') || [])[1]?.toLowerCase();
    const name = String(row.FriendlyName || '');
    if (maker === APPLE) { if (/iphone|apple mobile device/i.test(name)) phones.push({ iphone: true }); continue; }
    const looksLikePhone = MAKERS[maker] || row.Class === 'WPD' || row.Class === 'AndroidUsbDeviceClass' || /adb|android|mtp/i.test(name);
    if (looksLikePhone) phones.push(android(maker, name));
  }
  return phones;
}

async function macUsbPhones() {
  const phones = [];
  for (const kind of ['SPUSBHostDataType', 'SPUSBDataType']) {
    const r = await run('system_profiler', [kind, '-json'], 15000);
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      const maker = (/0x([0-9a-f]{4})/i.exec(String(node.vendor_id || node.USBDeviceKeyVendorID || '')) || [])[1]?.toLowerCase();
      const name = String(node._name || '');
      if (/iphone/i.test(name)) phones.push({ iphone: true });
      else if (MAKERS[maker] || /android|galaxy|redmi|xiaomi|pixel|oneplus|oppo|vivo|realme/i.test(name)) phones.push(android(maker, name));
      Object.values(node).forEach(walk);
    };
    try { walk(JSON.parse(r.out || '{}')); } catch { /* no list */ }
    if (phones.length) break;
  }
  return phones;
}

async function usbPhones() {
  try {
    if (process.platform === 'linux') return linuxUsbPhones();
    if (process.platform === 'win32') return await windowsUsbPhones();
    if (process.platform === 'darwin') return await macUsbPhones();
  } catch { /* fall through */ }
  return [];
}

// ── Which situation are we in? tools, no-phone, iphone, debug-off, allow or ready ──
async function adbDevices(adb) {
  const r = await run(adb, ['devices'], 10000);
  return r.out.split('\n').slice(1).map((line) => line.trim().split(/\s+/)).filter((p) => p.length >= 2)
    .map(([serial, state]) => ({ serial, state }));
}

async function prop(adb, serial, name) {
  return (await run(adb, ['-s', serial, 'shell', 'getprop', name], 8000)).out.trim();
}

async function phoneState() {
  const adb = await findAdb();
  if (!adb) return { step: 'tools' };
  const devices = await adbDevices(adb);
  const ready = devices.find((d) => d.state === 'device');
  if (ready) {
    const brand = await prop(adb, ready.serial, 'ro.product.brand');
    const name = (await prop(adb, ready.serial, 'ro.product.marketname')) || (await prop(adb, ready.serial, 'ro.product.model')) || 'phone';
    const shell = (command) => run(adb, ['-s', ready.serial, 'shell', command], 8000);
    const problem = !(await shell(`pm list packages ${LINKEDIN}`)).out.includes(LINKEDIN) ? 'no-linkedin' : LOCKED.test((await shell('dumpsys window')).out) ? 'locked' : undefined;
    return { step: 'ready', name, guide: guideFor(brand), problem };
  }
  if (devices.some((d) => d.state === 'unauthorized')) return { step: 'allow' };
  const seen = await usbPhones();
  const off = seen.find((p) => !p.iphone);
  if (off) return { step: 'debug-off', brand: off.brand, guide: off.guide, name: off.name };
  if (seen.length) return { step: 'iphone' };
  return { step: 'no-phone' };
}

// ── Reading LinkedIn off the phone's screen ──
const LOCKED = /mDreamingLockscreen=true|isKeyguardShowing=true|mShowingLockscreen=true/;

/** What is in the way right now, by name, or null when LinkedIn is in front on an unlocked screen. */
async function trouble(adb, serial) {
  if (!(await adbDevices(adb)).some((d) => d.serial === serial && d.state === 'device')) return 'gone';
  const shell = (command) => run(adb, ['-s', serial, 'shell', command], 10000);
  if (!(await shell('dumpsys power')).out.includes('mWakefulness=Awake')) return 'asleep';
  if (LOCKED.test((await shell('dumpsys window')).out)) return 'locked';
  const front = /(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:][^\n]*? ([\w.]+)\/([\w.$]+)/.exec((await shell('dumpsys activity activities')).out);
  if (!front || front[1] === LINKEDIN) return null;
  return front[1] === 'android' || /resolver|chooser/i.test(front[2]) ? 'chooser' : 'other-app';
}

const decode = (text) => text
  .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The words on the phone's screen, top to bottom. On a list of jobs repeats are kept: two cards can share a company or a place. */
async function screenText(adb, serial, keepRepeats) {
  let r = await run(adb, ['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'], 30000);
  if (!r.out.includes('<hierarchy')) {
    const file = '/data/local/tmp/landit-screen.xml';
    await run(adb, ['-s', serial, 'shell', `uiautomator dump ${file}`], 30000);
    r = await run(adb, ['-s', serial, 'shell', `cat ${file}; rm -f ${file}`], 15000);
  }
  const size = /bounds="\[0,0\]\[(\d+),(\d+)\]"/.exec(r.out);
  const lines = [];
  for (const node of r.out.match(/<node [^>]*>/g) || []) {
    if (!node.includes(`package="${LINKEDIN}"`)) continue;
    let last = '';
    for (const attr of ['text', 'content-desc']) {
      const found = new RegExp(` ${attr}="([^"]*)"`).exec(node);
      const value = found ? decode(found[1]).replace(/\s+/g, ' ').trim() : '';
      if (value && value !== last && (keepRepeats || !lines.includes(value))) lines.push(value);
      last = value || last;
    }
  }
  return { lines, readable: r.out.includes('<hierarchy'), width: size ? Number(size[1]) : 1080, height: size ? Number(size[2]) : 1920 };
}

async function readPage(adb, serial, url, maxScrolls, canScroll, list) {
  const shell = (command, timeout) => run(adb, ['-s', serial, 'shell', command], timeout);
  await shell(`am start -a android.intent.action.VIEW -d '${url}' -p ${LINKEDIN}`);
  await wait(6000);
  // Say exactly what is in the way: a locked or dark screen, another app in front, a pulled cable.
  const wrong = await trouble(adb, serial);
  if (wrong) return { wrong };
  let screen = await screenText(adb, serial, list);
  if (!screen.readable) return { wrong: 'cannot-read' };
  const lines = [...screen.lines];
  const seen = new Set(lines);
  let quiet = 0;
  for (let i = 0; canScroll && i < maxScrolls && quiet < 2 && lines.length < 400; i += 1) {
    // A swipe on an open keyboard would type, so stop instead.
    if ((await shell('dumpsys input_method')).out.includes('mInputShown=true')) break;
    const x = Math.round(screen.width / 2);
    await shell(`input swipe ${x} ${Math.round(screen.height * 0.78)} ${x} ${Math.round(screen.height * 0.28)} 450`);
    await wait(2000);
    screen = await screenText(adb, serial, list);
    const fresh = screen.lines.filter((line) => !seen.has(line));
    quiet = fresh.length ? 0 : quiet + 1;
    if (!fresh.length) continue;
    // A list of jobs keeps the whole new screen in order, so every card keeps its company and place. The AI is told screens overlap.
    lines.push(...(list ? [NEXT_SCREEN, ...screen.lines] : fresh));
    screen.lines.forEach((line) => seen.add(line));
  }
  // The screen can lock or the cable can come out in the middle of a page.
  const after = await trouble(adb, serial);
  return after ? { wrong: after } : { lines };
}

async function readLinkedIn(report) {
  const adb = await findAdb();
  const device = adb && (await adbDevices(adb)).find((d) => d.state === 'device');
  if (!device) return { ok: false, reason: 'gone' };
  const { serial } = device;
  const shell = (command, timeout) => run(adb, ['-s', serial, 'shell', command], timeout);

  if (!(await shell(`pm list packages ${LINKEDIN}`)).out.includes(LINKEDIN)) return { ok: false, reason: 'no-linkedin' };
  if (!(await shell('dumpsys power')).out.includes('mWakefulness=Awake')) {
    await shell('input keyevent KEYCODE_WAKEUP');
    await wait(1200);
  }
  if (LOCKED.test((await shell('dumpsys window')).out)) return { ok: false, reason: 'locked' };
  // Xiaomi phones block swipes until a second switch in Developer options is on.
  const xiaomi = guideFor(await prop(adb, serial, 'ro.product.brand')) === 'xiaomi';
  const canScroll = !xiaomi || (await prop(adb, serial, 'persist.security.adbinput')) === '1';

  const pages = {};
  for (const [name, url, swipes, list] of PAGES) {
    report(name);
    const page = await readPage(adb, serial, url, swipes, canScroll, list);
    if (page.wrong) return { ok: false, reason: page.wrong, page: name };
    pages[name] = page.lines;
    if (name !== 'profile') continue;
    if (!pages.profile.length) return { ok: false, reason: 'blocked', page: name };
    if (pages.profile.some((line) => /^(sign in|join now|join linkedin)$/i.test(line))) return { ok: false, reason: 'signed-out', page: name };
  }

  if (canScroll) await shell('input keyevent KEYCODE_HOME');
  return { ok: true, partial: !canScroll, pages };
}

function register(ipcMain) {
  ipcMain.handle('phone:state', () => phoneState());
  ipcMain.handle('phone:prepare', () => fetchTools());
  ipcMain.handle('phone:read', (event) => readLinkedIn((step) => {
    if (!event.sender.isDestroyed()) event.sender.send('phone:progress', step);
  }));
}

module.exports = { register };
