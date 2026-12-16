// G8L-211 PK-W3 R3: a phone (iPhone above all) can cut a hidden page's state stream with no error, so the page still reads it open
// (readyState 1). Shown again the page tells the server (POST /api/web-presence) and the server writes that stream one frame at once
// (catch-up, full or heartbeat: showViewer in state-sse-helpers.mjs). No frame from it within ~3 s (StateDelta.connectionHealth.shownMs)
// -> one reconnect through the existing drop path (lock, backoff, full=1). The timer is one-shot, armed only by being shown; any frame,
// hiding again or closing clears it (never a poll). Covered: app.js on the page fixture (with each line put back counted), the service
// pages (service-push.mjs) on a fake clock, and service-push against the real broker + viewer registry when the server already lost
// the viewer (the presence POST finds nothing and writes nothing).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { SseViewerRegistry } from '../ops/ro-stack/web-observation.mjs';
import { connectServicePush } from '../ops/ro-stack/dashboard/service-push.mjs';
import { FakeTransport, delta } from './g211-notify-fixtures.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = 'ops/ro-stack/dashboard/app.js', CORE = 'ops/ro-stack/dashboard/state-delta.js';
const nativeFull = (seq, f = {}) => ({ v: 1, t: 'full', cid: 7, epoch: 'e1', seq, f });
const D = loadDashboardCore({ files: ['state-delta'], autoRequires: false, context: { setTimeout, clearTimeout, AbortController, TextDecoder } }).StateDelta;

// ---- app.js on the page fixture (scripts/g211-page-fixture.mjs, scenarios shown-*) ----
const page = (...args) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['--experimental-vm-modules', 'scripts/g211-page-fixture.mjs', '--json', ...args], { cwd: REPO, windowsHide: true });
  const timer = setTimeout(() => child.kill(), 180_000); // a page that never settles fails here, not at the CI timeout
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => { clearTimeout(timer); try { resolve(JSON.parse(out)); } catch { reject(new Error(`page ${args.join(' ')} exit ${code}: ${err.slice(-600)}`)); } });
});
const pool = async (items, fn, n = 4) => { const out = new Map(); const queue = [...items]; await Promise.all(Array.from({ length: n }, async () => { for (let it; (it = queue.shift()) !== undefined;) out.set(it, await fn(it)); })); return out; };

test('app.js: a stream cut while hidden reconnects once within ~3 s of being shown, with full=1 (once, 10 quick trips, shown 1 s then hidden again)', { timeout: 600_000 }, async () => {
  const runs = await pool(['shown-cut', 'shown-flap-cut', 'shown-rehide-cut'], (s) => page(`--scenario=${s}`));
  for (const [scenario, r] of runs) {
    assert.equal(r.ok, true, `${scenario}: ${JSON.stringify(r.violations)}`);
    assert.deepEqual([r.shown.early, r.shown.late], [0, 1], `${scenario}: nothing at 2.7 s, one reconnect by 3.3 s after the last show: ${JSON.stringify(r.shown)}`);
    assert.equal(r.shown.reopened, 1, `${scenario}: exactly one, a further minute of frames adds none`);
    assert.deepEqual(r.shown.full, ['1'], `${scenario}: the reconnect asks for its full`);
    assert.equal(r.shown.open, 1);
  }
});

test('app.js: a live stream shown again is never reconnected (shown once, 10 quick trips, waiting for Native\'s full with the hub down, a real drop just after being shown)', { timeout: 600_000 }, async () => {
  const runs = await pool(['shown-normal', 'shown-flap', 'shown-waiting', 'shown-drop'], (s) => page(`--scenario=${s}`));
  for (const scenario of ['shown-normal', 'shown-flap', 'shown-waiting']) {
    const r = runs.get(scenario);
    assert.equal(r.ok, true, `${scenario}: ${JSON.stringify(r.violations)}`);
    assert.deepEqual([r.shown.reopened, r.shown.open], [0, 1], `${scenario}: ${JSON.stringify(r.shown)}`);
  }
  // The drop's own reconnect, then a new connection that hears nothing for 3 s: the probe armed for the old stream must not drop it.
  const drop = runs.get('shown-drop');
  assert.deepEqual([drop.shown.early, drop.shown.reopened, drop.shown.full], [1, 1, ['1']], `shown-drop: ${JSON.stringify(drop.shown)}`);
});

test('app.js: each line of the probe, put back the old way, is counted by the scenarios above', { timeout: 600_000 }, async () => {
  const app = readFileSync(join(REPO, APP), 'utf8'), core = readFileSync(join(REPO, CORE), 'utf8');
  const dir = mkdtempSync(join(tmpdir(), 'pkw3r3-'));
  const variant = (name, rel, text, from, to) => {
    assert.equal(text.split(from).length, 2, `anchor ${name}`);
    const f = join(dir, `${name}.json`); writeFileSync(f, JSON.stringify({ [rel]: text.replace(from, to) })); return `--files=${f}`;
  };
  const cases = {
    'no-arm': ['shown-cut', variant('no-arm', APP, app, '    else if (!stateStreamWaiting.waiting()) stateStreamShown.shown();', '')],
    'armed-waiting': ['shown-waiting', variant('armed-waiting', APP, app, '    else if (!stateStreamWaiting.waiting()) stateStreamShown.shown();', '    else stateStreamShown.shown();')],
    'no-frame-clear': ['shown-normal', variant('no-frame-clear', APP, app, "    if (typeof stateStreamShown !== 'undefined') stateStreamShown.clear(); // any frame: the stream is alive\n", '')],
    'no-hidden-clear': ['shown-rehide-cut', variant('no-hidden-clear', APP, app, '    stateStreamShown.clear();\n    stateStreamResubscribe?.hidden();', '    stateStreamResubscribe?.hidden();')],
    'no-close-clear': ['shown-drop', variant('no-close-clear', APP, app, "function closeStateStreamTemporarily() {\n  if (typeof stateStreamShown !== 'undefined') stateStreamShown.clear();", 'function closeStateStreamTemporarily() {')],
    'no-drop': ['shown-cut', variant('no-drop', APP, app, '  stateDeltaClient?.suspend();\n  closeStateStreamTemporarily();\n  connectionDropped();\n} });', '} });')],
    // R2's foreground grace still matters for a stream waiting for Native's full (the probe is not armed there).
    'no-grace': ['shown-waiting', variant('no-grace', APP, app, '  if (!document.hidden && stateStream) { stateStream.heard = false; stateStream.openedAt = Date.now(); }', '')],
    'shown-30s': ['shown-cut', variant('shown-30s', CORE, core, 'shownMs: 3_000', 'shownMs: 30_000')],
  };
  try {
    const runs = await pool(Object.keys(cases), (name) => page(`--scenario=${cases[name][0]}`, cases[name][1]));
    const s = (name) => runs.get(name).shown;
    assert.equal(s('no-arm').late, 0, `no-arm: the cut stream is not reconnected at 3 s: ${JSON.stringify(s('no-arm'))}`);
    assert.equal(s('armed-waiting').late, 1, `armed-waiting: a waiting stream reconnected at 3 s: ${JSON.stringify(s('armed-waiting'))}`);
    assert.ok(s('no-frame-clear').reopened > 0, `no-frame-clear: the server's frame did not stop the reconnect: ${JSON.stringify(s('no-frame-clear'))}`);
    assert.equal(s('no-hidden-clear').early, 1, `no-hidden-clear: dropped while hidden, so reopened at once when shown: ${JSON.stringify(s('no-hidden-clear'))}`);
    assert.equal(s('no-close-clear').reopened, 2, `no-close-clear: the old probe dropped the new connection: ${JSON.stringify(s('no-close-clear'))}`);
    assert.equal(s('no-drop').late, 0, `no-drop: ${JSON.stringify(s('no-drop'))}`);
    assert.ok(s('no-grace').reopened > 0, `no-grace: a waiting stream's silent hidden minute read as dead: ${JSON.stringify(s('no-grace'))}`);
    assert.equal(s('shown-30s').late, 0, `shown-30s: ${JSON.stringify(s('shown-30s'))}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('app.js: both ways of closing the stream clear the probe (a logout, a takeover, a pagehide)', () => {
  const app = readFileSync(join(REPO, APP), 'utf8');
  const lift = (name) => { const at = app.indexOf(`function ${name}() {`); return app.slice(at, app.indexOf('\n}\n', at) + 2); };
  for (const name of ['closeStateStream', 'closeStateStreamTemporarily']) {
    let cleared = 0;
    const c = vm.createContext({ stateStreamShown: { clear: () => { cleared += 1; } }, stateStream: { close() {} }, globalThis: {} });
    vm.runInContext(`${lift(name)}; ${name}();`, c);
    assert.equal(cleared, 1, name);
  }
});

test('StateDelta.createShownProbe: one-shot after shownMs (3 s); shown again restarts it, clear stops it, a fired probe holds no timer', () => {
  let now = 0, serial = 0, fired = 0;
  const timers = new Map(), cleared = [];
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => { cleared.push(id); timers.delete(id); };
  const run = (ms) => { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); } };
  const probe = D.createShownProbe({ onSilent: () => { fired += 1; }, setTimer, clearTimer });
  assert.equal(D.connectionHealth.shownMs, 3_000);
  probe.shown(); run(2_999); assert.equal(fired, 0); run(1); assert.equal(fired, 1, 'fires at 3 s'); run(60_000); assert.equal(fired, 1, 'once');
  probe.clear(); assert.deepEqual(cleared, [], 'after firing there is no timer left to clear');
  probe.shown(); run(2_000); probe.shown(); assert.equal(timers.size, 1, 'shown again: still one timer'); run(2_999); assert.equal(fired, 1); run(1); assert.equal(fired, 2);
  probe.shown(); run(1_000); probe.clear(); run(60_000); assert.equal(fired, 2, 'cleared: never fires'); assert.equal(timers.size, 0);
  probe.clear(); assert.equal(cleared.length, 2, 'only a live timer is ever cleared (shown again, then clear)');
});

// ---- service pages (service-push.mjs) on a fake clock ----
function servicePage({ onTimeout = () => assert.fail('no exit') } = {}) {
  let now = 0, serial = 0, seq = 0, locks = 0;
  const timers = new Map(), streams = [], handlers = {}, posts = [];
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => timers.delete(id);
  const run = (ms) => { const until = now + ms; for (;;) { const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); } now = until; };
  const documentImpl = { hidden: false, addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer, clearTimer }) };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl: { addEventListener() {}, removeEventListener() {} }, stateDelta, setTimer, clearTimer,
    now: () => now, newToken: (() => { let n = 0; return () => `service-7-token-${++n}`; })(), onLock: ({ locked }) => { if (locked) locks += 1; }, onTimeout,
    readCommand: async () => null, fetchImpl: async (url, init) => { posts.push({ url, body: JSON.parse(init.body) }); return new Response('{}'); },
    EventSourceImpl: class { constructor(url) { this.url = new URL(url, 'http://x'); this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  const frame = (type, extra = {}) => streams.at(-1).handlers[type]({ data: JSON.stringify({ v: 1, cid: 7, epoch: 'e1', seq: type === 'heartbeat' ? seq : ++seq, timestamp: now, ...extra }) });
  const visibility = (hidden) => { documentImpl.hidden = hidden; handlers.visibilitychange(); };
  const beats = (ms) => { for (let t = 0; t < ms; t += 10_000) { run(10_000); frame('heartbeat'); } };
  return { streams, posts, run, frame, visibility, beats, control, locks: () => locks, timers, now: () => now };
}

test('service page: a stream cut while hidden is dropped 3 s after being shown and reconnects once with full=1; later frames add no reconnect', () => {
  const p = servicePage();
  try {
    p.frame('full', { f: {} });
    const locked = p.locks();
    p.visibility(true); p.run(5 * 60_000); p.visibility(false);
    p.run(2_999);
    assert.deepEqual([p.streams.length, p.streams[0].closed], [1, undefined], 'not yet at 2.999 s');
    p.run(1);
    assert.deepEqual([p.streams[0].closed, p.locks()], [true, locked + 1], 'dropped at 3 s, as the watchdog drops a silent stream');
    p.run(100);
    assert.equal(p.streams.length, 2, 'one reconnect (0-100 ms jitter)');
    assert.equal(p.streams[1].url.searchParams.get('full'), '1');
    p.frame('full', { f: {} }); p.beats(60_000);
    assert.equal(p.streams.length, 2, 'exactly one');
  } finally { p.control.stop(); }
});

test('service page: a live stream shown again (the server\'s frame arrives) is never reconnected, also after 10 quick trips', () => {
  for (const trips of [1, 10]) {
    const p = servicePage();
    try {
      p.frame('full', { f: {} });
      const locked = p.locks();
      p.visibility(true); p.run(60_000);
      for (let i = 0; i < trips; i += 1) { if (i) { p.visibility(true); p.run(300); } p.visibility(false); p.frame('heartbeat'); p.run(300); }
      p.beats(60_000);
      assert.deepEqual([p.streams.length, p.streams[0].closed, p.locks()], [1, undefined, locked], `${trips} trip(s)`);
    } finally { p.control.stop(); }
  }
});

test('service page: 10 quick trips on a cut stream (no frame ever answers) still make exactly one reconnect, 3 s after the last show', () => {
  const p = servicePage();
  try {
    p.frame('full', { f: {} });
    p.visibility(true); p.run(60_000);
    for (let i = 0; i < 10; i += 1) { if (i) { p.visibility(true); p.run(300); } p.visibility(false); p.run(300); }
    p.run(2_400); assert.equal(p.streams.length, 1, 'nothing at 2.7 s after the last show (no earlier show fired)');
    p.run(700); assert.equal(p.streams.length, 2, 'one reconnect by 3.4 s');
    p.frame('full', { f: {} }); p.beats(60_000);
    assert.equal(p.streams.length, 2);
  } finally { p.control.stop(); }
});

test('service page: shown then hidden again within 3 s, the probe is cleared: 10 hidden minutes, no drop, no lock', () => {
  const p = servicePage();
  try {
    p.frame('full', { f: {} });
    const locked = p.locks();
    p.visibility(true); p.run(60_000); p.visibility(false); p.run(1_000); p.visibility(true); p.run(10 * 60_000);
    assert.deepEqual([p.streams.length, p.streams[0].closed, p.locks()], [1, undefined, locked]);
  } finally { p.control.stop(); }
});

test('service page: the hub down (nothing for being shown, nothing on the new stream): one reconnect at 3 s, then the existing 30 s rule, not a 3 s loop', () => {
  const exits = [];
  const p = servicePage({ onTimeout: () => exits.push(p.now()) });
  try {
    p.frame('full', { f: {} });
    p.visibility(true); p.run(60_000); p.visibility(false);
    p.run(3_100); assert.equal(p.streams.length, 2, 'one reconnect');
    p.run(29_000); assert.deepEqual([p.streams.length, exits], [2, []], 'the new stream is not dropped by the probe (armed only by being shown)');
    p.run(2_000); assert.deepEqual(exits, [93_000], '30 s after the drop with no full the page leaves for login (the existing rule), never looping on 3 s');
    assert.equal(p.streams.length, 2);
  } finally { p.control.stop(); }
});

test('service page: a real drop right after being shown: the old probe is cleared by the close and never drops the new connection', () => {
  const p = servicePage();
  try {
    p.frame('full', { f: {} });
    p.visibility(true); p.run(60_000); p.visibility(false);
    p.run(300); p.streams[0].onerror();
    p.run(100); assert.equal(p.streams.length, 2, 'the drop\'s reconnect');
    p.run(10_000); assert.deepEqual([p.streams.length, p.streams[1].closed], [2, undefined], 'the new silent connection keeps its 30 s window');
  } finally { p.control.stop(); }
});

test('service page: closing the page right after being shown leaves no timer behind (the close clears the probe)', () => {
  const p = servicePage();
  p.frame('full', { f: {} });
  p.visibility(true); p.run(60_000); p.visibility(false);
  p.run(1_000); p.control.stop();
  assert.equal(p.timers.size, 0, 'stopped: nothing left to fire');
});

// ---- service-push against the real broker and viewer registry ----
function serverRig() {
  let now = 0, serial = 0;
  const timers = new Map(), streams = [], posts = [];
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => timers.delete(id);
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
  transport.up();
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, loadState: async () => assert.fail('no DB read'), log() {} });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const registry = new SseViewerRegistry(() => broker);
  const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
  const run = async (ms) => { const until = now + ms; for (;;) { const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); await settle(); } now = until; await settle(); };
  // The page's EventSource is one broker viewer; what the broker writes reaches the page's listeners. The page never hears the server
  // closing it (a phone cut: no error); the page closing it is the connection's close on the server.
  class Source {
    constructor(url) {
      this.url = new URL(url, 'http://x'); this.handlers = {}; this.received = []; streams.push(this);
      let buffer = '';
      const q = this.url.searchParams;
      this.response = Object.assign(new EventEmitter(), { writableLength: 0, writeHead() {}, end() { this.writableEnded = true; this.emit('close'); },
        write: (x) => {
          buffer += String(x);
          const blocks = buffer.split('\n\n'); buffer = blocks.pop();
          for (const b of blocks) {
            const event = b.match(/^event: (.+)$/m)?.[1], data = b.match(/^data: (.+)$/m)?.[1];
            if (event && data && !this.closed) { this.received.push(event); queueMicrotask(() => this.handlers[event]?.({ data })); }
          }
          return true;
        } });
      broker.subscribe({ response: this.response, accountId: 1, characterId: 7, optIn: true, token: q.get('token'), resume: q.get('resume') === '1', forceFull: q.get('full') === '1',
        sessionHash: 's', presenceId: q.get('viewer'), query: q.toString() });
    }
    addEventListener(k, f) { this.handlers[k] = f; }
    close() { this.closed = true; this.response.emit('close'); }
  }
  const documentImpl = { hidden: false, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; }, removeEventListener() {} };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl: { addEventListener() {}, removeEventListener() {} },
    stateDelta: { ...D, commands: D.createCommandBus({ setTimer, clearTimer }) }, setTimer, clearTimer, now: () => now,
    newToken: (() => { let n = 0; return () => `00000000-0000-4000-8000-00000000000${++n}`; })(), onTimeout: () => assert.fail('no exit'), readCommand: async () => null,
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body); posts.push(body.interest);
      return Response.json(registry.update(7, body.viewerId, body.interest, init.headers['x-state-token']));
    },
    EventSourceImpl: Source });
  const visibility = async (hidden) => { documentImpl.hidden = hidden; documentImpl.handlers.visibilitychange(); await settle(); };
  const viewer = () => [...broker.viewers].find((v) => !v.closed);
  return { transport, broker, streams, posts, run, settle, visibility, viewer, control, subs: () => transport.calls.filter((c) => c[0] === 'SUB').length,
    stop() { control.stop(); for (const v of [...broker.viewers]) broker.close(v); relay.stop(); } };
}

test('real broker: the server lost the viewer while hidden; the presence POST finds nothing and writes nothing, and the page is back with a full 3 s later', async () => {
  const h = serverRig();
  try {
    await h.settle();
    h.transport.emit(nativeFull(1, { hp: [10, 10] })); await h.settle();
    assert.ok(h.streams[0].received.includes('full'), 'the page has its first full');
    assert.equal(h.control.isLocked(), false);
    await h.visibility(true);
    h.broker.close(h.viewer()); // the phone cut the connection: the server closed its viewer, the page got no error
    assert.equal(h.viewer(), undefined);
    await h.run(60_000);
    const writes = h.streams[0].received.length;
    await h.visibility(false);
    assert.deepEqual(h.posts, ['HIDDEN', 'IDLE_PAGE'], 'the shown POST went out');
    await h.run(2_900);
    assert.deepEqual([h.streams.length, h.streams[0].received.length], [1, writes], 'no viewer: the POST wrote nothing, nothing reconnected yet');
    await h.run(300);
    assert.equal(h.streams.length, 2, 'one reconnect ~3 s after being shown');
    assert.deepEqual([h.streams[1].url.searchParams.get('full'), h.streams[1].url.searchParams.get('resume')], ['1', '1']);
    h.transport.emit(nativeFull(5, { hp: [3, 10] })); await h.settle();
    assert.ok(h.streams[1].received.includes('full'), 'Native\'s full reached the new connection');
    assert.equal(h.control.isLocked(), false, 'the full lifted the lock');
    h.transport.emit(delta(6, { hp: [4, 10] })); await h.settle();
    assert.ok(h.streams[1].received.includes('delta'), 'deltas flow again');
    await h.run(20_000);
    assert.equal(h.streams.length, 2, 'exactly one reconnect');
  } finally { h.stop(); }
});

test('real broker: a live viewer shown again gets its frame at once from the presence POST, so the page never reconnects', async () => {
  const h = serverRig();
  try {
    await h.settle();
    h.transport.emit(nativeFull(1, { hp: [10, 10] })); await h.settle();
    await h.visibility(true);
    await h.run(60_000); // (held deltas caught up on being shown: test-g211-pk-w3-hidden-stream.mjs)
    const before = h.streams[0].received.length;
    await h.visibility(false);
    assert.ok(h.streams[0].received.length > before, `shown: the server wrote this stream at once (${h.streams[0].received.slice(before)})`);
    assert.deepEqual(h.streams[0].received.slice(before), ['heartbeat'], 'the heartbeat for being shown, at once');
    await h.run(10_000);
    assert.deepEqual([h.streams.length, h.subs(), h.control.isLocked()], [1, 1, false], 'one stream, one SUB, no lock');
  } finally { h.stop(); }
});
