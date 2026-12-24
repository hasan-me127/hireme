const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

// Load only the two reviewed CommonJS modules. No Electron startup, host user data,
// keychain, notification service, or network is visible to the application.
function load(name, dependencies) {
  const file = fs.existsSync(path.join(__dirname, name)) ? path.join(__dirname, name) : path.join(__dirname, '..', 'electron', name);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    module, __dirname, process: { argv: dependencies.electron?.app.isPackaged ? [] : ['--user-data-dir=fake'], env: {}, platform: 'darwin' }, URL, URLSearchParams, Buffer,
    AbortSignal: { timeout: () => null },
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : ['2026-12-31T23:59:30Z'])); } },
    require(id) {
      assert.ok(Object.hasOwn(dependencies, id), 'unmocked dependency ' + id);
      return dependencies[id];
    },
  }, { filename: name });
  return module.exports;
}

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const request = { system: 'test', user: 'fixture' };
function setup(files = new Map(), setLoginItemSettings) {
  const calls = [];
  const events = [];
  const handlers = new Map();
  const fakeFs = {
    existsSync: (file) => files.has(file),
    mkdirSync() {},
    openSync(file, flags, mode) {
      assert.equal(flags, 'wx');
      assert.equal(mode, 0o600);
      assert.equal(files.has(file), false);
      files.set(file, '');
      return file;
    },
    readFileSync(file) {
      if (!files.has(file)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return files.get(file);
    },
    writeFileSync: (file, data) => files.set(file, data),
    fsyncSync() {},
    closeSync() {},
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    rmSync(file) { files.delete(file); events.push('removed'); },
  };
  const notice = new EventEmitter();
  const safeStorage = {};
  const net = { fetch: async () => { throw new Error('offline'); } };
  const sender = { isDestroyed: () => false, send: (...args) => events.push(args) };
  const electron = {
    app: { isPackaged: !!setLoginItemSettings, setLoginItemSettings, setName() {}, getPath: () => 'fixture', requestSingleInstanceLock: () => false, quit() {} },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    nativeTheme: {}, safeStorage,
    net: { fetch(url, options) { calls.push(url); return net.fetch(url, options); } },
    Notification: class {
      static isSupported() { return true; }
      on(...args) { notice.on(...args); }
      show() { events.push('shown'); }
    },
    BrowserWindow: { fromWebContents: (s) => s === sender && ({
      isMinimized: () => true, restore: () => events.push('restored'), show() {}, focus: () => events.push('focused'),
    }) },
  };
  const builtin = { 'node:path': path, 'node:fs': fakeFs, 'node:crypto': require('node:crypto') };
  load('main.js', {
    ...builtin, electron, './localStore': load('localStore.js', builtin),
    './linkedin': { register() {} }, './phone': { register() {}, cancel: async () => events.push('cancelled') },
  });
  const invoke = async (name, ...args) => handlers.get(name)({ sender }, ...args);
  return { files, calls, invoke, safeStorage, net, events, notice, fakeFs };
}

const sessionFile = path.join('fixture', 'session.json');
const settingsFile = path.join('fixture', 'settings.json');

test('letter exports are exclusive, bounded, distinct, and survive reset', async () => {
  const { files, invoke, events } = setup();
  const data = { company: '../CON', title: 'ডেভেলপার'.repeat(100), text: 'original' };
  const first = await invoke('letter:save', data);
  const second = await invoke('letter:save', { ...data, text: 'second' });
  assert.notEqual(first, second);
  assert.equal(path.dirname(first), path.join('fixture', 'cover_letters'));
  assert.ok(Buffer.byteLength(path.basename(first)) <= 255);
  await invoke('store:saveSession', { done: ['quick:0'] });
  await invoke('store:resetSession');
  assert.deepEqual(events, ['cancelled', 'removed']);
  assert.equal(files.size, 2);
  assert.match(files.get(first), /original\n$/);
  assert.match(files.get(second), /second\n$/);
});

test('unreadable stores are preserved until repaired, missing stores can initialize', async () => {
  const { files, invoke, fakeFs } = setup();
  assert.equal((await invoke('store:load')).session, null);
  for (const broken of ['{', 'null', '{"jobs":{}}', '{"profile":{}}']) {
    files.set(sessionFile, broken);
    await assert.rejects(invoke('store:load'), /session.json/);
    await assert.rejects(invoke('store:saveSession', { jobs: [] }));
    await assert.rejects(invoke('store:resetSession'));
    assert.equal(files.get(sessionFile), broken);
  }
  files.set(sessionFile, '{"status":"hired"}');
  files.set(settingsFile, '{"autoSearch":"false"}');
  await assert.rejects(invoke('store:load'), /settings.json/);
  await assert.rejects(invoke('settings:set', { autoSearch: true }));
  assert.equal(files.get(settingsFile), '{"autoSearch":"false"}');
  files.set(settingsFile, '{}');
  const read = fakeFs.readFileSync;
  fakeFs.readFileSync = () => { throw new Error('unavailable'); };
  await assert.rejects(invoke('store:load'));
  fakeFs.readFileSync = read;
  assert.equal((await invoke('store:load')).session.status, 'hired');
});

test('short writes and failed replacements retain previous state, clean up and permit retry', async () => {
  const { files, invoke, fakeFs } = setup();
  await invoke('store:saveSession', { done: ['one'] });
  for (const patch of [{ writeFileSync: (f) => files.set(f, '') }, { renameSync() { throw new Error('busy'); } }]) {
    const original = { ...fakeFs };
    Object.assign(fakeFs, patch);
    await assert.rejects(invoke('store:saveSession', { done: ['two'] }));
    assert.equal(files.size, 1);
    assert.equal((await invoke('store:load')).session.done[0], 'one');
    Object.assign(fakeFs, original);
  }
  await invoke('store:saveSession', { done: ['two'] });
  assert.equal((await invoke('store:load')).session.done[0], 'two');
});

test('locked or failed key rotation never dispatches to the relay, retry uses direct AI', async () => {
  const { files, calls, invoke, safeStorage, net } = setup();
  files.set(settingsFile, JSON.stringify({ key: 'Zml4dHVyZQ==', keyPlain: false }));
  assert.equal((await invoke('store:load')).ownKey, true);
  safeStorage.decryptStringAsync = async () => { throw new Error('locked'); };
  assert.match((await invoke('ai:chat', request)).message, /keychain/);
  safeStorage.decryptStringAsync = async () => ({ result: 'fixture', shouldReEncrypt: true });
  safeStorage.encryptStringAsync = async () => { throw new Error('unavailable'); };
  assert.equal((await invoke('ai:chat', request)).ok, false);
  assert.equal(calls.length, 0);
  safeStorage.encryptStringAsync = async () => Buffer.from('rotated');
  net.fetch = async () => reply({ choices: [{ message: { content: 'ok' } }] });
  assert.equal((await invoke('ai:chat', request)).text, 'ok');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/chat\/completions$/);
});

test('shared quota retries at the next UTC midnight, service errors remain transient', async () => {
  const { invoke, net } = setup();
  net.fetch = async () => reply({ message: 'limit' }, 429);
  const limited = await invoke('ai:chat', request);
  assert.equal(limited.ok, false);
  assert.equal(limited.retryAt, Date.parse('2027-01-01T00:00:00Z'));
  net.fetch = async () => reply({}, 502);
  assert.equal((await invoke('ai:chat', request)).retryAt, undefined);
});

test('failed national supplement leaves local listings and reports incomplete coverage', async () => {
  const { invoke, net, calls } = setup();
  net.fetch = async (url) => {
    if (!url.includes('bdjobs.com')) return reply({ jobs: [] });
    if (!url.includes('location=')) throw new Error('offline');
    return reply({ data: [{ Jobid: 12, jobTitle: 'Test' }] });
  };
  const result = await invoke('boards:search', 'Test', 'Dhaka');
  assert.equal(result.ok, true);
  assert.equal(result.partial, true);
  assert.equal(result.jobs[0].id, 'bdjobs-12');
  assert.equal(calls.length, 5);
});

test('malformed board replies do not establish an empty search, complete empty replies do', async () => {
  const { invoke, net } = setup();
  for (const missing of ['jobicy', 'remotive', '']) {
    net.fetch = async (url) => reply(missing && url.includes(missing) ? {} : { data: [], jobs: [] });
    const result = await invoke('boards:search', 'Test', '');
    assert.equal(result.ok, !missing);
    assert.equal(result.partial, !!missing);
    assert.equal(result.jobs.length, 0);
  }
});

test('one daily reminder opens the task in its originating window', async () => {
  const { invoke, events, notice } = setup();
  const note = { title: 'Today', body: 'Task', taskId: 'quick:1' };
  assert.equal(await invoke('reminder:show', 'day', note), true);
  assert.equal(await invoke('reminder:show', 'day', note), false);
  notice.emit('click');
  assert.deepEqual(events, ['shown', 'restored', 'focused', ['reminder:open', 'quick:1']]);
});

test('earlier session without optional LinkedIn sections can be loaded and updated', async () => {
  const { invoke } = setup();
  const previous = {
    profile: { name: '', work_preference: '', target_role: 'QA', skills: [], strengths: [], gaps: [], location_preference: [] },
    linkedin: { skills: [], education: 'Testing', applications: [], experience: [], missing: [], tips: [] },
    roadmap: { gap_analysis: [], quick_wins: [], portfolio_projects: [], month_3: { tasks: [], resources: [] } },
  };
  assert.equal(await invoke('store:saveSession', previous), true);
  assert.equal(await invoke('settings:set', { autoSearch: false }), true);
  const loaded = await invoke('store:load');
  assert.equal(loaded.session.linkedin.education, 'Testing');
  assert.equal(loaded.autoSearch, false);
  assert.equal(await invoke('store:resetSession'), true);
});

test('loss of personal settings after launch cannot switch an active session to the relay', async () => {
  const { files, invoke, calls, net, safeStorage } = setup();
  files.set(settingsFile, JSON.stringify({ key: 'fixture', keyPlain: true }));
  assert.equal((await invoke('store:load')).ownKey, true);
  files.delete(settingsFile);
  assert.equal((await invoke('ai:chat', request)).ok, false);
  assert.equal(calls.length, 0);
  assert.equal(files.has(settingsFile), false);
  net.fetch = async () => reply({ data: [{ id: 'glm-5.3-flash' }] });
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.encryptStringAsync = async () => Buffer.from('replacement');
  assert.equal((await invoke('ai:connect', 'replacement')).ok, true);
  assert.equal((await invoke('store:load')).ownKey, true);
});

test('a board with malformed listings keeps its usable results and warns about partial data', async () => {
  const { invoke, net } = setup();
  net.fetch = async (url) => reply(url.includes('remotive')
    ? { jobs: [null, { title: 'Missing ID' }, { id: 1, title: 'Valid', url: 'https://example.test/1' }] }
    : { jobs: [], data: [] });
  const result = await invoke('boards:search', 'Test', '');
  assert.equal(result.ok, true);
  assert.equal(result.partial, true);
  assert.equal(result.jobs.length, 1);
  assert.equal(result.jobs[0].id, 'remotive-1');
});

test('reset while unlocking the keychain prevents dispatch and permits a new request', async () => {
  const { files, safeStorage, invoke, calls, net } = setup();
  files.set(settingsFile, JSON.stringify({ key: 'Zml4dHVyZQ==', keyPlain: false }));
  let unlock;
  safeStorage.decryptStringAsync = () => new Promise((resolve) => { unlock = resolve; });
  const waiting = invoke('ai:chat', request);
  assert.equal(typeof unlock, 'function');
  await invoke('store:resetSession');
  unlock({ result: 'fixture', shouldReEncrypt: false });
  assert.equal((await waiting).ok, false);
  assert.equal(calls.length, 0);
  net.fetch = async () => reply({ choices: [{ message: { content: 'fresh' } }] });
  safeStorage.decryptStringAsync = async () => ({ result: 'fixture', shouldReEncrypt: false });
  assert.equal((await invoke('ai:chat', request)).text, 'fresh');
  assert.equal(calls.length, 1);
});

test('nested malformed session values cannot reach the renderer or be overwritten', async () => {
  const { files, invoke } = setup();
  const linkedin = {
    education: 'Testing', applications: [{ title: 'QA', company: 'Sample', when: '', status: 'applied' }],
    skills: [], experience: [], missing: [], tips: [],
    follow: [{ who: 'Testers', why: '', search: 'QA' }],
    jobPicks: [{ title: 'QA', company: 'Sample', location: 'Remote' }],
    profileSteps: [{ part: 'Education', done: false, do: 'Update', write: '' }],
  };
  for (const patch of [
    { follow: [{ who: {}, why: '', search: '' }] },
    { applications: [{ title: 'QA' }] },
    { jobPicks: [{ title: 'QA', company: 'Sample', location: [] }] },
    { profileSteps: [{ part: 'Education', done: 'no', do: '', write: '' }] },
  ]) {
    const invalid = JSON.stringify({ linkedin: { ...linkedin, ...patch } });
    files.set(sessionFile, invalid);
    await assert.rejects(invoke('store:load'), /session.json/);
    await assert.rejects(invoke('store:saveSession', { linkedin }));
    assert.equal(files.get(sessionFile), invalid);
  }
  files.set(sessionFile, JSON.stringify({ linkedin }));
  assert.equal((await invoke('store:load')).session.linkedin.follow[0].who, 'Testers');
});

test('personal routing survives restart without the settings file, older unmarked sessions still use relay', async () => {
  const { files, invoke } = setup();
  files.set(sessionFile, '{"done":["quick:1"]}');
  files.set(settingsFile, JSON.stringify({ key: 'fixture', keyPlain: true }));
  assert.equal((await invoke('store:load')).ownKey, true);
  files.delete(settingsFile);
  assert.equal(files.get(path.join('fixture', 'personal-key.json')), JSON.stringify({ required: true }, null, 2));
  const restarted = setup(files);
  assert.equal((await restarted.invoke('store:load')).ownKey, true);
  assert.match((await restarted.invoke('ai:chat', request)).message, /keychain/);
  assert.equal(restarted.calls.length, 0);
  const legacy = setup(new Map([[sessionFile, files.get(sessionFile)]]));
  legacy.net.fetch = async () => reply({ ok: true, text: 'relay' });
  assert.equal((await legacy.invoke('store:load')).ownKey, false);
  assert.equal((await legacy.invoke('ai:chat', request)).text, 'relay');
});

test('reminders created before reset cannot open a new session task with the same ID', async () => {
  const { invoke, events, notice } = setup();
  await invoke('reminder:show', 'day', { title: 'Today', body: 'Task', taskId: 'quick:1' });
  await invoke('store:resetSession');
  notice.emit('click');
  assert.deepEqual(events, ['shown', 'cancelled', 'removed']);
});

test('board rows with unusable links or malformed dates never block saving good results', async () => {
  const { invoke, net } = setup();
  const listing = { id: 1, title: 'QA', url: 'https://example.test/1' };
  net.fetch = async (url) => reply(url.includes('remotive')
    ? { jobs: [listing, { ...listing, id: 2, url: {} }, { ...listing, id: 3, publication_date: {} },
      { ...listing, id: 4, url: '' }, { ...listing, id: 5, title: {} }, { ...listing, id: {} }] }
    : { jobs: [], data: [{ Jobid: 10, jobTitle: 'Developer' }], premiumData: {} });
  const result = await invoke('boards:search', 'Test', '');
  assert.equal(result.partial, true);
  await invoke('store:saveSession', { jobs: result.jobs });
  assert.deepEqual(Array.from((await invoke('store:load')).session.jobs, (j) => j.id), ['bdjobs-10', 'remotive-1']);
});

test('a replacement key wins over an earlier pending unlock', async () => {
  const { invoke, files, safeStorage, net, calls } = setup();
  files.set(settingsFile, JSON.stringify({ key: 'Zml4dHVyZQ==', keyPlain: false }));
  let unlock;
  safeStorage.decryptStringAsync = () => new Promise((resolve) => { unlock = resolve; });
  const pending = invoke('ai:chat', request);
  net.fetch = async () => reply({ data: [{ id: 'glm-5.3-flash' }] });
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.encryptStringAsync = async () => Buffer.from('replacement');
  assert.equal((await invoke('ai:connect', 'replacement')).ok, true);
  unlock({ result: 'fixture', shouldReEncrypt: true });
  assert.equal((await pending).ok, false);
  assert.equal(calls.length, 1);
});

test('a failed routing marker cannot leave a rejected key active', async () => {
  const { invoke, files, fakeFs, net, safeStorage } = setup();
  net.fetch = async () => reply({ data: [{ id: 'glm-5.3-flash' }] });
  safeStorage.isAsyncEncryptionAvailable = async () => false;
  const rename = fakeFs.renameSync;
  fakeFs.renameSync = (from, to) => {
    if (to.endsWith('personal-key.json')) throw new Error('busy');
    rename(from, to);
  };
  assert.equal((await invoke('ai:connect', 'fixture')).ok, false);
  assert.equal(files.size, 0);
  assert.equal((await invoke('store:load')).ownKey, false);
});

test('disabled reminders are suppressed and enabling them still allows today’s task', async () => {
  const { invoke, events } = setup();
  await invoke('settings:set', { remind: false });
  assert.equal(await invoke('reminder:show', 'day', {}), false);
  await invoke('settings:set', { remind: true });
  assert.equal(await invoke('reminder:show', 'day', {}), true);
  assert.deepEqual(events, ['shown']);
});

test('a failed first key write rolls back only its own marker and can be retried', async () => {
  const { invoke, files, fakeFs, net, safeStorage } = setup();
  await invoke('settings:set', { sounds: false });
  net.fetch = async () => reply({ data: [{ id: 'glm-5.3-flash' }] });
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.encryptStringAsync = async () => Buffer.from('fixture');
  const rename = fakeFs.renameSync;
  fakeFs.renameSync = (from, to) => {
    if (to === settingsFile) throw new Error('busy');
    rename(from, to);
  };
  assert.equal((await invoke('ai:connect', 'fixture')).ok, false);
  assert.equal(files.size, 1);
  assert.equal((await invoke('store:load')).ownKey, false);
  fakeFs.renameSync = rename;
  assert.equal((await invoke('ai:connect', 'fixture')).ok, true);
  assert.equal((await invoke('store:load')).ownKey, true);
  assert.equal((await invoke('store:load')).sounds, false);
});

test('a failed login preference leaves the previous setting and permits retry', async () => {
  const login = [];
  let reject = true;
  const { invoke, fakeFs } = setup(new Map(), ({ openAtLogin }) => {
    if (reject) throw new Error('login refused');
    login.push(openAtLogin);
  });
  await assert.rejects(invoke('settings:set', { autoStart: false }), /login refused/);
  assert.equal((await invoke('store:load')).autoStart, true);
  reject = false;
  const rename = fakeFs.renameSync;
  fakeFs.renameSync = () => { throw new Error('read only'); };
  await assert.rejects(invoke('settings:set', { autoStart: false }), /read only/);
  assert.deepEqual(login, [false, true]);
  fakeFs.renameSync = rename;
  await invoke('settings:set', { autoStart: false });
  assert.deepEqual(login, [false, true, false]);
  assert.equal((await invoke('store:load')).autoStart, false);
});

test('malformed model lists and unsuccessful relay responses do not report success', async () => {
  const { invoke, net } = setup();
  net.fetch = async () => reply({ data: {} });
  assert.equal((await invoke('ai:connect', 'fixture')).ok, false);
  net.fetch = async () => reply({ ok: true, text: 'result' }, 500);
  assert.equal((await invoke('ai:chat', request)).ok, false);
  net.fetch = async () => reply({ ok: true, text: '   ' });
  assert.equal((await invoke('ai:chat', request)).ok, false);
});

test('concurrent batches share one key rotation and both use direct AI', async () => {
  const { files, safeStorage, net, invoke, calls } = setup();
  files.set(settingsFile, JSON.stringify({ key: 'Zml4dHVyZQ==', keyPlain: false }));
  let rotations = 0;
  safeStorage.decryptStringAsync = async () => ({ result: 'fixture', shouldReEncrypt: true });
  safeStorage.encryptStringAsync = async () => { rotations++; return Buffer.from('rotated'); };
  net.fetch = async () => reply({ choices: [{ message: { content: 'ok' } }] });
  const results = await Promise.all([invoke('ai:chat', request), invoke('ai:chat', request)]);
  assert.deepEqual(results.map((r) => r.text), ['ok', 'ok']);
  assert.equal(rotations, 1);
  assert.equal(calls.length, 2);
  assert(calls.every(url => url.endsWith('/chat/completions')));
});

test('pausing ranking during key unlock blocks pending ranking but leaves other requests alone', async () => {
  const { files, safeStorage, net, invoke, calls } = setup();
  files.set(settingsFile, JSON.stringify({ key: 'Zml4dHVyZQ==', keyPlain: false }));
  let unlock;
  safeStorage.decryptStringAsync = () => new Promise(resolve => { unlock = resolve; });
  net.fetch = async () => reply({ choices: [{ message: { content: 'ok' } }] });
  const ranking = invoke('ai:chat', { ...request, ranking: true });
  const other = invoke('ai:chat', request);
  await invoke('search:cancel');
  unlock({ result: 'fixture', shouldReEncrypt: false });
  assert.equal((await ranking).ok, false);
  assert.equal((await other).text, 'ok');
  assert.equal(calls.length, 1);
});

test('provider error objects cannot become React content', async () => {
  const { net, invoke } = setup();
  net.fetch = async () => reply({ message: { detail: 'invalid' } }, 400);
  const result = await invoke('ai:connect', 'fixture');
  assert.equal(result.ok, false);
  assert.match(result.message, /400/);
});

test('accepted board links can be opened even with surrounding spaces', async () => {
  const { net, invoke } = setup();
  net.fetch = async url => reply(url.includes('remotive')
    ? { jobs: [{ id: 1, title: 'QA', url: ' https://example.test/123 ' }] }
    : { jobs: [], data: [] });
  const result = await invoke('boards:search', 'QA', '');
  assert.equal(result.jobs[0].url, 'https://example.test/123');
});

test('entry-level queries preserve role punctuation, supplement graduates and recover a failed first page', async () => {
  for (const role of ['Software Engineer', 'C++ Developer', 'UI/UX Designer', 'বিক্রয় প্রতিনিধি']) {
    const { invoke, net, calls } = setup();
    net.fetch = async url => {
      if (!url.includes('bdjobs.com')) return reply({ jobs: [] });
      if (url.includes('location=')) throw Error('offline');
      return reply({ data: [{ Jobid: 45, jobTitle: role }] });
    };
    const result = await invoke('boards:search', role + ' (Entry Level)', 'Dhaka');
    assert.equal(result.partial, true);
    assert.equal(result.jobs[0].title, role);
    assert.equal(calls.length, role === 'Software Engineer' ? 6 : 5);
    const queries = calls.map(url => new URL(url).searchParams);
    const local = queries.filter(q => q.has('keyword'));
    assert.equal(local[0].get('keyword'), role);
    assert.equal(local[1].get('isFresher'), 'true');
    assert.equal(local[1].get('keyword'), role === 'Software Engineer' ? 'Software Developer' : role);
    assert.equal(queries.find(q => q.has('search')).get('search'), role);
  }
});

test('entry software search screens promotions before dedupe and targets eligible remote listings', async () => {
  const { net, invoke, calls } = setup();
  net.fetch = async url => {
    if (url.includes('bdjobs.com')) return reply({
      premiumData: [{ Jobid: 1, jobTitle: 'Software Sales Intern' }, { Jobid: 2, jobTitle: 'Junior Web Developer' }],
      data: [{ Jobid: 1, jobTitle: 'AI Developer Intern' }, { Jobid: 3, jobTitle: 'Senior Software Engineer' }],
    });
    if (!url.includes('himalayas')) return reply({ jobs: [] });
    return reply({ jobs: ['Backend Engineer', 'Sales Engineer', 'Frontend Engineer'].map((title, i) => ({
      guid: 'https://example.test/' + i, title, locationRestrictions: i === 2 ? ['USA'] : ['India', 'Bangladesh'],
      seniority: ['Entry-level'],
    })) });
  };
  const result = await invoke('boards:search', 'Software Engineer (Entry Level)', 'Dhaka, Remote');
  assert.equal(result.partial, false);
  assert.deepEqual(Array.from(result.jobs, j => j.title).sort(), ['AI Developer Intern', 'Backend Engineer', 'Junior Web Developer']);
  const remote = result.jobs.find(j => j.source === 'Himalayas');
  assert.equal(remote.location, 'Bangladesh, India');
  assert.equal(remote.tags[0], 'Entry-level');
  const searches = calls.filter(url => url.includes('himalayas')).map(url => new URL(url).searchParams);
  assert.deepEqual(searches.map(q => q.get('q')).sort(), ['developer', 'engineer']);
  assert.ok(searches.every(q => q.get('country') === 'BD' && q.get('seniority') === 'entry-level'));
});

test('a foreign junior search never inherits Bangladesh-specific remote restrictions', async () => {
  const { net, invoke, calls } = setup();
  net.fetch = async () => reply({ data: [], jobs: [] });
  await invoke('boards:search', 'Junior Software Engineer', 'Toronto, Canada');
  assert.equal(calls.length, 5);
  assert.ok(calls.every(url => !url.includes('country=BD')));
});
