const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the registered IPC handlers without loading Electron, spawning adb, or touching any phone.
function fixture() {
  const handlers = new Map();
  const sender = new EventEmitter();
  const steps = [];
  const inputs = [];
  const launches = [];
  const state = { transport: '2', usb: true, focus: 'com.linkedin.android/.MainActivity' };
  sender.send = (_, step) => steps.push(step);
  sender.isDestroyed = () => false;
  function execFile(file, args, options, done) {
    assert.equal(file, 'adb');
    assert.ok(!options.signal?.aborted);
    if (args[0] === 'version') return done(null, 'fake');
    if (args[0] === 'devices' && state.listFailed) return done(new Error('bridge unavailable'), '');
    if (args[0] === 'devices' && state.list !== undefined) return done(null, 'List of devices attached\n' + state.list);
    if (args[0] === 'devices') return done(null, `List of devices attached\nwifi:5555 device transport_id:1\nphone device transport_id:${state.transport}\n`);
    if (args[0] === '-d') return state.usb ? done(null, 'phone\n') : done(new Error('No unique USB phone'), '');
    assert.deepEqual([...args.slice(0, 2)], ['-t', state.transport]);
    const command = args.slice(3).join(' ');
    if (command.startsWith('getprop')) return done(null, state.brand ?? 'Demo');
    if (command.startsWith('pm list')) return done(null, 'package:com.linkedin.android');
    if (command === 'dumpsys power') return done(null, 'mWakefulness=Awake');
    if (command === 'dumpsys window') return done(null, `mCurrentFocus=Window{abc u0 ${state.focus}}`);
    if (command === 'dumpsys input_method') return done(null, state.keyboard ?? 'mInputShown=false');
    if (command.startsWith('am start')) {
      launches.push(command);
      return done(null, '');
    }
    if (command.startsWith('uiautomator')) {
      state.afterScreen?.();
      return done(null, state.screen ?? '<hierarchy><node package="com.linkedin.android" text="Demo"/><node package="other" text="Ignore"/></hierarchy>');
    }
    if (command.startsWith('input ')) {
      inputs.push(command);
      return done(null, '');
    }
    assert.fail('Unexpected adb command');
  }
  const fakes = {
    electron: { app: { getPath: () => '/fake' } },
    'node:child_process': { execFile },
    'node:timers/promises': { setTimeout: async (_, __, { signal }) => { await state.wait?.(signal); signal.throwIfAborted(); } },
    'node:path': path, 'node:crypto': require('node:crypto'), 'node:fs': {}, 'node:zlib': {},
  };
  const mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../electron/phone.js'), 'utf8'), {
    module: mod, require: (id) => fakes[id], process: { platform: 'linux', env: {} }, AbortController,
  });
  mod.exports.register({ handle: (name, fn) => handlers.set(name, fn) });
  const invoke = (action, token) => handlers.get('phone:' + action)({ sender }, token);
  return { invoke, state, inputs, steps, launches, sender, reset: mod.exports.cancel };
}

test('only the confirmed USB transport gets the three disclosed pages and scrolls', async () => {
  const { invoke, steps, inputs, launches } = fixture();
  const { device } = await invoke('state');
  assert.ok(device);
  const result = await invoke('read', device);
  assert.equal(result.ok, true);
  assert.deepEqual(steps, ['profile', 'applied', 'picks']);
  assert.equal(launches.length, 3);
  assert.ok(!launches.some((cmd) => cmd.includes('ARCHIVED')));
  assert.equal(result.pages.archived.length, 0);
  assert.deepEqual([...result.pages.profile], ['Demo']);
  assert.ok(inputs.length > 0 && inputs.every((cmd) => cmd.startsWith('input swipe ')));
  assert.equal((await invoke('read', device)).reason, 'gone');
});

test('reject absent or ambiguous USB, stale confirmation, and a reconnected phone', async () => {
  const { invoke, state, launches } = fixture();
  state.usb = false;
  assert.equal((await invoke('state')).step, 'select-usb');
  state.usb = true;
  const { device } = await invoke('state');
  assert.equal((await invoke('read', 'unconfirmed')).reason, 'gone');
  await invoke('cancel');
  assert.equal((await invoke('read', device)).reason, 'gone');
  const again = await invoke('state');
  state.transport = '3';
  assert.equal((await invoke('read', again.device)).reason, 'gone');
  assert.equal(launches.length, 0);
});

for (const focus of ['unknown', 'another.app/.Activity']) {
  test('stop before swiping when focus changes to ' + focus, async () => {
    const { invoke, state, inputs } = fixture();
    state.afterScreen = () => { state.focus = focus; };
    const result = await invoke('read', (await invoke('state')).device);
    assert.equal(result.ok, false);
    assert.equal(inputs.length, 0);
  });
}

for (const action of ['cancel', 'reset', 'destroyed', 'render-process-gone']) {
  test(action + ' stops active work, rejects overlap and permits a fresh read', async () => {
    const { invoke, state, sender, reset, inputs } = fixture();
    const waiting = Promise.withResolvers();
    state.wait = (signal) => new Promise((resolve) => {
      signal.addEventListener('abort', resolve, { once: true });
      waiting.resolve();
    });
    const { device } = await invoke('state');
    const pending = invoke('read', device);
    await waiting.promise;
    assert.equal((await invoke('read', device)).reason, 'busy');
    if (action === 'cancel') await invoke('cancel');
    else if (action === 'reset') reset();
    else sender.emit(action);
    const result = await pending;
    assert.equal(result.reason, 'cancelled');
    assert.equal(result.pages, undefined);
    assert.equal(inputs.length, 0);
    assert.equal(sender.listenerCount('destroyed'), 0);
    state.wait = undefined;
    assert.equal((await invoke('read', (await invoke('state')).device)).ok, true);
  });
}

for (const keyboard of ['mInputShown=true', 'unknown']) {
  test('interrupt the read when keyboard state is ' + keyboard + ' and allow a fresh start', async () => {
    const { invoke, state, inputs, launches } = fixture();
    state.keyboard = keyboard;
    const result = await invoke('read', (await invoke('state')).device);
    assert.equal(result.reason, 'cannot-read');
    assert.equal(result.page, 'profile');
    assert.equal(result.pages, undefined);
    assert.equal(inputs.length, 0);
    assert.equal(launches.length, 1);
    state.keyboard = 'mInputShown=false';
    assert.equal((await invoke('read', (await invoke('state')).device)).ok, true);
  });
}

test('a phone with scrolling disabled can still return an explicitly partial import', async () => {
  const { invoke, state, inputs } = fixture();
  state.brand = 'Redmi';
  const result = await invoke('read', (await invoke('state')).device);
  assert.equal(result.ok, true);
  assert.equal(result.partial, true);
  assert.equal(inputs.length, 0);
});

test('stop on the first sign-in screen before swiping through it', async () => {
  const { invoke, state, inputs, launches } = fixture();
  state.screen = '<hierarchy><node package="com.linkedin.android" text="Sign in"/></hierarchy>';
  const result = await invoke('read', (await invoke('state')).device);
  assert.equal(result.reason, 'signed-out');
  assert.equal(result.pages, undefined);
  assert.equal(inputs.length, 0);
  assert.equal(launches.length, 1);
});

test('bridge failure, denied USB permissions and offline phones each require fresh confirmation', async () => {
  const { invoke, state, launches } = fixture();
  const { device } = await invoke('state');
  state.listFailed = true;
  assert.equal((await invoke('state')).step, 'bridge-error');
  state.listFailed = false;
  assert.equal((await invoke('read', device)).reason, 'gone');
  state.list = '';
  assert.equal((await invoke('state')).step, 'no-phone');
  state.list = 'phone no permissions (user missing permissions) usb:1-1 transport_id:3';
  assert.equal((await invoke('state')).step, 'usb-permission');
  state.list = 'phone offline usb:1-1 transport_id:3';
  assert.equal((await invoke('state')).step, 'offline');
  state.list = 'phone unauthorized usb:1-1 transport_id:3';
  assert.equal((await invoke('state')).step, 'allow');
  delete state.list;
  const recovered = await invoke('state');
  assert.equal(recovered.step, 'ready');
  assert.notEqual(recovered.device, device);
  assert.equal(launches.length, 0);
});

test('a LinkedIn tab left in front instead of the profile never reaches analysis', async () => {
  const { invoke, state, inputs, launches } = fixture();
  state.screen = '<hierarchy><node package="com.linkedin.android" resource-id="com.linkedin.android:id/home_bottom_bar" text="Jobs"/></hierarchy>';
  const result = await invoke('read', (await invoke('state')).device);
  assert.equal(result.ok, false);
  assert.equal(result.page, 'profile');
  assert.equal(result.reason, 'blocked');
  assert.equal(result.pages, undefined);
  assert.equal(inputs.length, 0);
  assert.equal(launches.length, 1);
  assert.match(launches[0], /-f 0x18000000/);
});
