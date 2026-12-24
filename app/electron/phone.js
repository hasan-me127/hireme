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

const { setTimeout: wait } = require('node:timers/promises');
const { randomUUID } = require('node:crypto');

// adb also looks for phones over Wi-Fi, which makes Windows show a firewall alert. Only the cable is used here, so that search is off.
const QUIET_ADB = { ...process.env, ADB_MDNS: '0', ADB_MDNS_OPENSCREEN: '0' };

function run(file, args, timeout = 20000, signal) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, signal, windowsHide: true, maxBuffer: 32 * 1024 * 1024, env: QUIET_ADB }, (error, stdout) => {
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

async function fetchTools(signal) {
  if (await findAdb()) return true;
  if (signal.aborted) return false;
  const os = TOOLS_OS[process.platform];
  if (!os) return false;
  try {
    const res = await net.fetch(`${TOOLS_URL}${os}.zip`, { signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) });
    if (!res.ok) return false;
    const data = await res.arrayBuffer();
    if (signal.aborted) return false;
    unzip(Buffer.from(data), app.getPath('userData'));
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

// -d resolves exactly one USB transport, unlike "devices" which includes Wi-Fi and emulators.
// Keep the serial in the main process. A reconnect must be confirmed again, even for the same model.
let confirmations = new WeakMap();
let connecting = new AbortController();
async function usbDevice(adb, signal) {
  signal.throwIfAborted();
  const list = await run(adb, ['devices', '-l'], 10000, signal);
  signal.throwIfAborted();
  // Only a successful device listing can establish that a phone is absent.
  if (!list.ok || !list.out.includes('List of devices attached')) return { step: 'bridge-error' };
  const devices = list.out.split('\n').slice(1).map((line) => {
    const [serial, state] = line.trim().split(/\s+/);
    return { serial, state, transport: /\btransport_id:(\d+)/.exec(line)?.[1] };
  });
  const ready = devices.filter((d) => d.state === 'device');
  if (ready.length) {
    const usb = await run(adb, ['-d', 'get-serialno'], 8000, signal);
    signal.throwIfAborted();
    const matching = ready.filter((d) => d.serial === usb.out.trim());
    if (usb.ok && matching.length === 1 && matching[0].transport) return { device: matching[0] };
  }
  if (/^\S+\s+no permissions\b/m.test(list.out)) return { step: 'usb-permission' };
  if (/^\S+\s+offline\s+.*\busb:/m.test(list.out)) return { step: 'offline' };
  if (devices.some((d) => d.state === 'unauthorized')) return { step: 'allow' };
  return { step: ready.length ? 'select-usb' : null };
}

function commands(adb, device, signal) {
  const execute = async (args, timeout) => {
    signal?.throwIfAborted();
    const result = await run(adb, ['-t', device.transport, ...args], timeout, signal);
    signal?.throwIfAborted();
    return result;
  };
  return {
    execute,
    shell: (command, timeout) => execute(['shell', command], timeout),
    prop: async (name) => (await execute(['shell', 'getprop', name], 8000)).out.trim(),
    pause: (ms) => wait(ms, undefined, { signal }),
  };
}

const sameDevice = (a, b) => a && b && a.transport === b.transport && a.serial === b.serial;

async function phoneState(sender, signal) {
  const adb = await findAdb();
  if (!adb) return { step: 'tools' };
  const { device, step } = await usbDevice(adb, signal);
  if (device) {
    const { prop, shell } = commands(adb, device, signal);
    const brand = await prop('ro.product.brand');
    const name = (await prop('ro.product.marketname')) || (await prop('ro.product.model')) || 'phone';
    const problem = !(await shell(`pm list packages ${LINKEDIN}`, 8000)).out.includes(LINKEDIN) ? 'no-linkedin' : LOCKED.test((await shell('dumpsys window', 8000)).out) ? 'locked' : undefined;
    signal.throwIfAborted();
    const previous = confirmations.get(sender);
    const token = sameDevice(previous, device) ? previous.token : randomUUID();
    confirmations.set(sender, { ...device, token });
    return { step: 'ready', name, guide: guideFor(brand), problem, device: token };
  }
  confirmations.delete(sender);
  if (step) return { step };
  const seen = await usbPhones();
  const off = seen.find((p) => !p.iphone);
  if (off) return { step: 'debug-off', brand: off.brand, guide: off.guide, name: off.name };
  if (seen.length) return { step: 'iphone' };
  return { step: 'no-phone' };
}

// ── Reading LinkedIn off the phone's screen ──
const LOCKED = /mDreamingLockscreen=true|isKeyguardShowing=true|mShowingLockscreen=true/;

/** What is in the way right now, by name, or null when LinkedIn is in front on an unlocked screen. */
async function trouble({ shell }) {
  const power = await shell('dumpsys power', 10000);
  if (!power.ok) return 'gone';
  if (!power.out.includes('mWakefulness=Awake')) return 'asleep';
  const window = await shell('dumpsys window', 10000);
  if (!window.ok || !window.out.trim()) return 'cannot-read';
  if (LOCKED.test(window.out)) return 'locked';
  // An overlay (including the notification shade) can take focus while LinkedIn remains resumed.
  const focus = /mCurrentFocus=Window\{[^\n]*? ([\w.]+)\/([\w.$]+)/.exec(window.out);
  if (!focus) return 'cannot-read';
  if (focus[1] === LINKEDIN) return null;
  return focus[1] === 'android' || /resolver|chooser/i.test(focus[2]) ? 'chooser' : 'other-app';
}

const decode = (text) => text
  .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The words on the phone's screen, top to bottom. On a list of jobs repeats are kept: two cards can share a company or a place. */
async function screenText({ execute, shell }, keepRepeats) {
  let r = await execute(['exec-out', 'uiautomator', 'dump', '/dev/tty'], 30000);
  if (!r.ok || !r.out.includes('<hierarchy')) {
    // Keep creation and cleanup in the same remote shell, even if the desktop cancels the read.
    const file = `/data/local/tmp/hireme-${randomUUID()}.xml`;
    r = await shell(`umask 077; trap 'rm -f ${file}' EXIT; uiautomator dump ${file} && cat ${file}`, 30000);
  }
  const size = /bounds="\[0,0\]\[(\d+),(\d+)\]"/.exec(r.out);
  const lines = [];
  let homeTabs = false;
  for (const node of r.out.match(/<node [^>]*>/g) || []) {
    if (!node.includes(`package="${LINKEDIN}"`)) continue;
    if (node.includes(`resource-id="${LINKEDIN}:id/home_bottom_bar"`)) homeTabs = true;
    let last = '';
    for (const attr of ['text', 'content-desc']) {
      const found = new RegExp(` ${attr}="([^"]*)"`).exec(node);
      const value = found ? decode(found[1]).replace(/\s+/g, ' ').trim() : '';
      if (value && value !== last && (keepRepeats || !lines.includes(value))) lines.push(value);
      last = value || last;
    }
  }
  return { lines, homeTabs, readable: r.ok && r.out.includes('</hierarchy>') && lines.length > 0, width: size ? Number(size[1]) : 1080, height: size ? Number(size[2]) : 1920 };
}

function screenProblem(screen) {
  if (!screen.readable) return 'cannot-read';
  if (screen.lines.some((line) => /^(sign in|join now|join linkedin)$/i.test(line))) return 'signed-out';
  return null;
}

async function readPage(phone, url, maxScrolls, canScroll, list) {
  const { shell, pause } = phone;
  // LinkedIn can deliver /in/me/ to an existing Jobs activity without navigating.
  // NEW_TASK | MULTIPLE_TASK opens the profile separately without clearing the user's stack.
  const flags = list ? '' : '-f 0x18000000 ';
  const launch = await shell(`am start -W ${flags}-a android.intent.action.VIEW -d '${url}' -p ${LINKEDIN}`);
  if (!launch.ok || /Error:/i.test(launch.out)) return { wrong: 'blocked' };
  await pause(6000);
  // Say exactly what is in the way: a locked or dark screen, another app in front, a pulled cable.
  const wrong = await trouble(phone);
  if (wrong) return { wrong };
  let screen = await screenText(phone, list);
  let issue = screenProblem(screen);
  if (issue) return { wrong: issue };
  if (!list && screen.homeTabs) return { wrong: 'blocked' };
  const lines = [...screen.lines];
  const seen = new Set(lines);
  let quiet = 0;
  for (let i = 0; canScroll && i < maxScrolls && quiet < 2 && lines.length < 400; i += 1) {
    // A swipe on an open keyboard would type, so stop instead.
    const keyboard = await shell('dumpsys input_method');
    if (!keyboard.ok || !keyboard.out.includes('mInputShown=false') || keyboard.out.includes('mInputShown=true')) return { wrong: 'cannot-read' };
    const interrupted = await trouble(phone);
    if (interrupted) return { wrong: interrupted };
    const x = Math.round(screen.width / 2);
    const swipe = await shell(`input swipe ${x} ${Math.round(screen.height * 0.78)} ${x} ${Math.round(screen.height * 0.28)} 450`);
    if (!swipe.ok) return { wrong: 'cannot-read' };
    await pause(2000);
    screen = await screenText(phone, list);
    issue = screenProblem(screen);
    if (issue) return { wrong: issue };
    if (!list && screen.homeTabs) return { wrong: 'blocked' };
    const fresh = screen.lines.filter((line) => !seen.has(line));
    quiet = fresh.length ? 0 : quiet + 1;
    if (!fresh.length) continue;
    // A list of jobs keeps the whole new screen in order, so every card keeps its company and place. The AI is told screens overlap.
    lines.push(...(list ? [NEXT_SCREEN, ...screen.lines] : fresh));
    screen.lines.forEach((line) => seen.add(line));
  }
  // The screen can lock or the cable can come out in the middle of a page.
  const after = await trouble(phone);
  return after ? { wrong: after } : { lines };
}

async function readLinkedIn(confirmed, signal, report) {
  const adb = await findAdb();
  const { device } = adb ? await usbDevice(adb, signal) : {};
  if (!sameDevice(device, confirmed)) return { ok: false, reason: 'gone' };
  const phone = commands(adb, device, signal);
  const { shell, prop } = phone;
  if (!(await shell(`pm list packages ${LINKEDIN}`)).out.includes(LINKEDIN)) return { ok: false, reason: 'no-linkedin' };
  if (!(await shell('dumpsys power')).out.includes('mWakefulness=Awake')) return { ok: false, reason: 'asleep' };
  if (LOCKED.test((await shell('dumpsys window')).out)) return { ok: false, reason: 'locked' };
  // Xiaomi phones block swipes until a second switch in Developer options is on.
  const xiaomi = guideFor(await prop('ro.product.brand')) === 'xiaomi';
  const canScroll = !xiaomi || (await prop('persist.security.adbinput')) === '1';

  const pages = { archived: [] };
  for (const [name, url, swipes, list] of PAGES) {
    report(name);
    const page = await readPage(phone, url, swipes, canScroll, list);
    if (page.wrong) return { ok: false, reason: page.wrong, page: name };
    pages[name] = page.lines;
  }

  return { ok: true, partial: !canScroll, pages };
}

let active = null;
function cancel() {
  connecting.abort();
  connecting = new AbortController();
  confirmations = new WeakMap();
  active?.abort();
  return true;
}

async function beginRead(sender, token) {
  if (active) return { ok: false, reason: 'busy' };
  const confirmed = confirmations.get(sender);
  if (!confirmed || confirmed.token !== token) return { ok: false, reason: 'gone' };
  confirmations.delete(sender);
  const controller = new AbortController();
  active = controller;
  const stop = () => controller.abort();
  sender.once('destroyed', stop);
  sender.once('render-process-gone', stop);
  sender.once('will-navigate', stop);
  try {
    const result = await readLinkedIn(confirmed, controller.signal, (step) => {
      controller.signal.throwIfAborted();
      if (!sender.isDestroyed()) sender.send('phone:progress', step);
    });
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    return { ok: false, reason: 'cancelled' };
  } finally {
    sender.removeListener('destroyed', stop);
    sender.removeListener('render-process-gone', stop);
    sender.removeListener('will-navigate', stop);
    active = null;
  }
}

function register(ipcMain) {
  ipcMain.handle('phone:state', async (event) => {
    const { signal } = connecting;
    try { return await phoneState(event.sender, signal); }
    catch (error) {
      if (!signal.aborted) throw error;
      return { step: 'no-phone' };
    }
  });
  ipcMain.handle('phone:prepare', () => fetchTools(connecting.signal));
  ipcMain.handle('phone:read', (event, token) => beginRead(event.sender, token));
  ipcMain.handle('phone:cancel', cancel);
}

module.exports = { register, cancel };
