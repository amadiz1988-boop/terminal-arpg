// G8L-211 W3a: Native "gone" is not a disconnect. A character that is not resident (gone NOT_RESIDENT) shows 待機中
// (one of the three AFK statuses, no new status text), and so does a logout (gone NOT_RESIDENT, delta RELEASED, gone FORGET). The stream stays open: no lock, no
// resubscribe, no timed re-read; Native sends the full by itself once the character is resident. Only a real stream error
// (or a takeover) is a disconnect. Real relay / broker / state-delta.js / app.js stream code against the aligned FakeHub.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { connectServicePush } from '../ops/ro-stack/dashboard/service-push.mjs';
import { FakeHub, FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

const D = vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8') + '; StateDelta',
  { setTimeout, clearTimeout, AbortController, TextDecoder });
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const load = (c, start, end) => vm.runInContext(app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start) + start.length)), c);
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)); };
const sse = (writes) => writes.map((w) => ({ type: /event: (\w+)/.exec(w)?.[1], data: JSON.parse(/^data: (.+)$/m.exec(w)?.[1] ?? 'null') })).filter((x) => x.type);
const label = (frames) => frames.filter((x) => ['full', 'delta', 'gone'].includes(x.type)).map((x) => x.type + (x.data?.r ? ':' + x.data.r : ''));
const response = () => Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(x) { this.writes.push(x); return true; }, end() { this.writableEnded = true; } });

function clock() {
  let now = 0, serial = 0;
  const pending = new Map();
  return { now: () => now,
    setTimer(fn, ms) { pending.set(++serial, { fn, at: now + ms }); return serial; },
    clearTimer(id) { pending.delete(id); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn();
      }
      now = end;
    } };
}

// Native answers over TCP, never inside the caller's stack: frames arrive in order one macrotask later.
function hubRig(hubOptions = {}, brokerOptions = {}) {
  const hub = new FakeHub({ f: { phase: 'AUTO_FARM', hp: [10, 10] }, ...hubOptions });
  const transport = hub.connect();
  for (const name of ['deliver', 'control']) { const fn = transport[name].bind(transport); transport[name] = (x) => setImmediate(() => fn(x)); }
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  const broker = new StateSseBroker({ relay, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, log: () => {},
    loadState: async () => ({ status: 200, body: { character: { charId: 7 }, derived: {} } }), ...brokerOptions });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const open = ({ token = 'tok-aaaaaaaa', resume = false } = {}) => {
    const r = response();
    broker.subscribe({ response: r, accountId: 1, characterId: 7, optIn: true, token, resume });
    return r;
  };
  return { hub, relay, broker, open, close: () => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); } };
}

// app.js stream code (openStateStream, connection lock, resubscriber, 30 s waits) with fake timers and DOM.
function appRig() {
  const time = clock(), streams = [], pages = [], nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', dataset: {}, classList: { toggle() {}, contains: () => false }, focus() {}, addEventListener() {} });
    return nodes.get(selector);
  };
  const c = vm.createContext({
    console: { error() {}, warn() {} }, setTimeout: time.setTimer, clearTimeout: time.clearTimer, setInterval: () => 1, clearInterval() {},
    location: { assign: (url) => pages.push(url) }, $: node, window: { dispatchEvent() {} }, CustomEvent: class {},
    document: { visibilityState: 'visible', hidden: false, body: { children: [] }, addEventListener() {} },
    StateDelta: D, authenticated: true, inventoryLoading: false, webViewerId: 'fixture', interest: 'COMBAT_PAGE',
    ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT_PAGE' }, policyForInterest: () => ({ statePollMs: 1000 }),
    stateStreamSession: D.createStreamSession(() => 'page.a'), stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0,
    nativeLogGeneration: 1, nativeLogCharacterId: 7, nativeLogSyncedAt: 0, renderNativeLogFreshness() {}, combatLogReady: Promise.resolve({ handle: (f) => f.k }),
    lastState: { character: { charId: 7 }, derived: {} }, reconnects: 0,
    EventSource: class {
      constructor(url) { this.url = url; this.listeners = {}; this.readyState = 1; streams.push(this); }
      addEventListener(type, fn) { this.listeners[type] = fn; }
      close() { this.closed = true; this.readyState = 2; }
    },
  });
  c.currentWebInterest = () => c.interest;
  c.setInventoryLoading = (value) => { c.inventoryLoading = value; };
  // The real setAfkStatus (app.js) is the only #status writer and accepts only the three AFK labels.
  const statuses = [];
  c.setAfkStatus = (label) => { if (!['掛機中', '補給中', '待機中'].includes(label)) return; statuses.push(label); node('#status').textContent = label; };
  c.stateDeltaClient = D.createDeltaClient({ getState: () => c.lastState, fullState() {}, reconnect: () => { c.reconnects += 1; },
    apply: (p) => { c.lastState = { ...c.lastState, ...p, character: { ...c.lastState.character, ...p.character }, derived: { ...c.lastState.derived, ...p.derived } }; } });
  load(c, 'function closeStateStream()', '// G8L-211: pushed full');
  load(c, 'function openStateStream(', 'function restartStatePolling');
  const sent = new WeakMap();
  // Hands the SSE frames the broker wrote since the last pump to the page's current EventSource.
  const pump = (r, stream = streams.at(-1)) => {
    const from = sent.get(r) ?? 0;
    sent.set(r, r.writes.length);
    for (const chunk of r.writes.slice(from)) {
      const type = /event: (\w+)/.exec(chunk)?.[1], data = chunk.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
      if (type && data) stream.listeners[type]?.({ data });
    }
  };
  const query = () => new URL(streams.at(-1).url, 'http://fixture').searchParams;
  return { c, time, streams, pages, nodes, pump, query,
    locked: () => vm.runInContext('connectionLock.isLocked()', c),
    statuses, status: () => node('#status').textContent,
    // Any text a gone could put in front of the player besides the one character status (#status).
    extraText: () => [...nodes].filter(([selector, n]) => selector !== '#status' && (n.textContent || Object.keys(n.dataset).length)).map(([selector]) => selector) };
}

test('W3a relay: a character that is not resident is forwarded as gone r=NOT_RESIDENT, and its later full as a full', async () => {
  const h = hubRig({ nonResident: [7] });
  try {
    const r = h.open();
    await settle();
    assert.deepEqual(label(sse(r.writes)).slice(0, 1), ['gone:NOT_RESIDENT'], 'the browser can tell NOT_RESIDENT from FORGET');
    assert.equal(r.writableEnded, undefined, 'the stream stays open');
    h.hub.load(7);
    await settle();
    assert.equal(label(sse(r.writes)).at(-1).startsWith('full'), true, 'Native full once resident reaches the browser');
    assert.equal([...h.broker.viewers][0].gone, false);
  } finally { h.close(); }
});

test('W3a relay: logout forwards gone NOT_RESIDENT, delta RELEASED, gone FORGET (nothing dropped)', async () => {
  const h = hubRig();
  try {
    const r = h.open();
    await settle();
    const before = r.writes.length, dropped = h.relay.metrics.dropped;
    h.hub.unload(7);
    await settle();
    const frames = sse(r.writes.slice(before));
    assert.deepEqual(label(frames), ['gone:NOT_RESIDENT', 'delta:RELEASED', 'gone:FORGET']);
    assert.equal(frames.find((x) => x.type === 'delta').data.f.resident, false);
    assert.equal(h.relay.metrics.dropped, dropped, 'the RELEASED delta is not dropped');
    assert.equal(h.relay.mirror(7), null, 'still waiting for a full: the RELEASED delta does not make a mirror');
  } finally { h.close(); }
});

test('W3a relay: after gone only the next seq of the same epoch is forwarded; gaps and other epochs still wait for a full', () => {
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport }), events = [];
  transport.up();
  relay.onEvent((event) => events.push(event));
  relay.subscribe(7, 'tok-a');
  transport.emit(full(1));
  transport.emit({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT', f: {} });
  transport.emit(delta(4, { phase: 'IDLE' }));
  transport.emit(delta(3, { phase: 'IDLE' }, 'e2'));
  assert.deepEqual(events.map((e) => e.type), ['full', 'gone'], 'a gap or another epoch after gone is not forwarded');
  assert.equal(events[1].r, 'NOT_RESIDENT');
  assert.deepEqual(relay.terminal(7), { type: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT' });
  transport.emit(delta(3, { phase: 'IDLE' }));
  assert.deepEqual(events.map((e) => e.type), ['full', 'gone'], 'only the closing RELEASED delta is forwarded after gone');
  transport.emit({ ...delta(3, { phase: 'IDLE', resident: false }), r: 'RELEASED' });
  transport.emit({ ...delta(3, { phase: 'IDLE', resident: false }), r: 'RELEASED' });
  assert.deepEqual(events.map((e) => e.type), ['full', 'gone', 'delta'], 'the next seq is forwarded once, a duplicate is not');
  assert.equal(relay.mirror(7), null);
  assert.equal(relay.requestSnapshot(7), false, 'no SNAP while gone (Native sends the full itself)');
  transport.emit(delta(5, { phase: 'IDLE' }));
  assert.equal(events.length, 3, 'a later gap still waits');
  transport.emit({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 4, r: 'FORGET', f: {} });
  assert.equal(events.at(-1).r, 'FORGET');
  transport.emit(full(5, { phase: 'AUTO_FARM' }));
  assert.equal(events.at(-1).type, 'full');
  assert.notEqual(relay.mirror(7), null);
});

test('W3a broker: a waiting (gone) viewer still gets the stream heartbeat, so the page never thinks the stream died', async () => {
  const h = hubRig({ nonResident: [7] }, { heartbeatMs: 20 });
  try {
    const r = h.open();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.ok(sse(r.writes).some((x) => x.type === 'heartbeat'), 'heartbeat while gone');
    assert.ok(sse(r.writes).every((x) => x.type !== 'degraded'), 'gone is not degraded');
  } finally { h.close(); }
});

test('W3a client: gone keeps r; the RELEASED delta applies (still offline); a gap after gone does not reconnect', () => {
  let state = { character: { charId: 7 }, derived: {} }, reconnects = 0;
  const client = D.createDeltaClient({ getState: () => state, fullState() {}, reconnect: () => { reconnects += 1; },
    apply: (p) => { state = { ...state, ...p, derived: { ...state.derived, ...p.derived } }; } });
  assert.equal(client.handle('full', full(1)), 'full');
  assert.equal(client.handle('gone', { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT', f: {} }), 'gone');
  assert.equal(client.goneReason(), 'NOT_RESIDENT');
  assert.equal(client.handle('delta', delta(4, { phase: 'IDLE' })), 'wait');
  assert.equal(client.handle('delta', delta(3, { phase: 'AUTO_FARM' })), 'wait', 'only the closing RELEASED delta applies after gone');
  assert.equal(reconnects, 0);
  assert.equal(client.handle('delta', { ...delta(3, { phase: 'IDLE', resident: false }), r: 'RELEASED' }), 'applied');
  assert.equal(state.derived.runtimePhase, 'OFFLINE');
  assert.equal(state.running, false);
  assert.equal(client.handle('gone', { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 4, r: 'FORGET', f: {} }), 'gone');
  assert.equal(client.goneReason(), 'FORGET');
  assert.equal(client.handle('full', full(5)), 'full');
  assert.equal(client.goneReason(), null);
  assert.equal(reconnects, 0);
});

test('W3a page: opening a character that is not resident shows waiting, never locks, never reconnects, never returns to login', async () => {
  const h = hubRig({ nonResident: [7] }), a = appRig();
  try {
    vm.runInContext('openStateStream()', a.c);
    const first = a.streams[0];
    const r = h.open({ token: a.query().get('token') });
    await settle();
    a.pump(r);
    assert.equal(a.locked(), false, 'no connection lock');
    assert.equal(first.closed, undefined, 'the stream is kept open');
    assert.equal(a.status(), '待機中', 'gone shows one of the three AFK statuses');
    assert.ok(a.statuses.length > 0 && a.statuses.every((x) => x === '待機中'), 'only 待機中 is written');
    assert.deepEqual(a.extraText(), [], 'no new player-visible status text');
    a.time.tick(120_000);
    assert.equal(a.streams.length, 1, 'no resubscribe and no timed reopen');
    assert.deepEqual(a.pages, [], 'no return to the login page');
    assert.equal(a.locked(), false);
    assert.equal(a.c.reconnects, 0);
    h.hub.load(7);
    await settle();
    a.pump(r);
    assert.deepEqual(a.extraText(), [], 'the Native full adds no status text either');
    assert.equal(a.c.lastState.derived.runtimePhase, 'AUTO_FARM');
    assert.equal(a.streams.length, 1);
  } finally { h.close(); }
});

test('W3a page: logout while watched shows 待機中 (not a disconnect); a real stream error still locks', async () => {
  const h = hubRig(), a = appRig();
  try {
    vm.runInContext('openStateStream()', a.c);
    const r = h.open({ token: a.query().get('token') });
    await settle();
    a.pump(r);
    assert.equal(a.c.lastState.derived.runtimePhase, 'AUTO_FARM');
    h.hub.unload(7);
    await settle();
    a.pump(r);
    assert.equal(a.locked(), false, 'logout is not a disconnect');
    assert.equal(a.streams[0].closed, undefined);
    assert.equal(a.status(), '待機中', 'logout shows 待機中, not a fourth status');
    assert.ok(a.statuses.length > 0 && a.statuses.every((x) => x === '待機中'), 'only 待機中 is written');
    assert.deepEqual(a.extraText(), [], 'no new player-visible status text');
    assert.equal(a.c.lastState.derived.runtimePhase, 'OFFLINE');
    assert.equal(a.c.lastState.running, false);
    a.time.tick(120_000);
    assert.deepEqual(a.pages, []);
    assert.equal(a.streams.length, 1);
    a.streams[0].onerror();
    assert.equal(a.locked(), true, 'the transport closing is still a disconnect (30 s rule)');
    a.time.tick(100);
    assert.equal(a.streams.length, 2, 'and reconnects');
  } finally { h.close(); }
});

test('W3a service page: gone is not lost (no reopen, no lock timeout), onGone gets r', () => {
  const time = clock(), streams = [], gone = [], timeouts = [];
  const documentImpl = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const windowImpl = { addEventListener() {}, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer: time.setTimer, clearTimer: time.clearTimer }) };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl, stateDelta, setTimer: time.setTimer, clearTimer: time.clearTimer,
    now: time.now, newToken: () => 'service-7', onTimeout: () => timeouts.push(1), onGone: (reason) => gone.push(reason),
    EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  const fire = (t, body) => streams.at(-1).handlers[t]({ data: JSON.stringify(body) });
  try {
    fire('gone', { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 1, r: 'NOT_RESIDENT', f: {} });
    assert.deepEqual(gone, ['NOT_RESIDENT']);
    assert.equal(streams[0].closed, undefined);
    for (let i = 0; i < 4; i++) { time.tick(30_000); fire('heartbeat', { timestamp: i }); }
    assert.equal(streams.length, 1, 'no reopen');
    assert.deepEqual(timeouts, [], 'no return to the entry page');
    assert.equal(control.isLocked(), false);
    fire('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 2, f: {} });
    assert.equal(control.isLocked(), false);
    streams[0].onerror();
    assert.equal(control.isLocked(), true, 'a real error still locks');
  } finally { control.stop(); }
});

// Review MAJOR-1: a real stream error while gone. The page reconnects before the server has closed the old viewer, so the
// relay channel stays and the broker replays the same terminal gone (same id as the page's last). That replay is Native
// confirming again that the character is not resident: the transport is back, the lock lifts, no return to login.
for (const scenario of ['nonResident', 'logout'])
  test(`W3a page: gone (${scenario}), real stream error, reconnect gets the same terminal gone: lock lifts, no return to login`, async () => {
    const h = hubRig(scenario === 'nonResident' ? { nonResident: [7] } : {}), a = appRig();
    try {
      vm.runInContext('openStateStream()', a.c);
      const r1 = h.open({ token: a.query().get('token') });
      await settle();
      a.pump(r1);
      if (scenario === 'logout') { h.hub.unload(7); await settle(); a.pump(r1); }
      const lastId = a.c.stateDeltaClient.lastId();
      a.streams[0].onerror();
      assert.equal(a.locked(), true, 'the transport closing is a disconnect');
      a.time.tick(100);
      assert.equal(a.streams.length, 2, 'reconnects at once');
      assert.equal(a.query().get('resume'), '1');
      const r2 = h.open({ token: a.query().get('token'), resume: true });
      await settle();
      const replay = sse(r2.writes).filter((x) => x.type === 'gone');
      assert.equal(replay.length, 1, 'the broker replays the terminal gone');
      assert.equal(replay[0].data.epoch + ':' + replay[0].data.seq, lastId, 'with the id the page already has');
      a.pump(r2);
      assert.equal(a.locked(), false, 'the transport is back: the lock lifts');
      assert.equal(a.status(), '待機中');
      // The lock overlay's own countdown is the existing connection notice (not a character status).
      assert.deepEqual(a.extraText().filter((selector) => !selector.startsWith('#connectionLock')), [], 'no new player-visible status text');
      a.time.tick(31_000);
      assert.deepEqual(a.pages, [], 'no return to the login page');
      assert.equal(a.locked(), false);
      assert.equal(a.streams.length, 2, 'no further reopen');
      h.hub.load(7);
      await settle();
      a.pump(r2);
      assert.equal(a.c.lastState.derived.runtimePhase, 'AUTO_FARM', 'the Native full still ends the wait');
    } finally { h.close(); }
  });

test('W3a page: a duplicate gone when the page is not gone (stale) does not lift a lock', () => {
  const a = appRig();
  vm.runInContext('openStateStream()', a.c);
  a.streams[0].listeners.gone({ data: JSON.stringify({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT', f: {} }) });
  a.streams[0].listeners.full({ data: JSON.stringify(full(3)) });
  a.streams[0].onerror();
  a.time.tick(100);
  assert.equal(a.locked(), true);
  a.streams[1].listeners.gone({ data: JSON.stringify({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, r: 'NOT_RESIDENT', f: {} }) });
  assert.equal(a.locked(), true, 'an older gone than the shown full is not a confirmation');
});

test('W3a service page: gone, real stream error, reconnect gets the same terminal gone: lock lifts, no timeout', () => {
  const time = clock(), streams = [], gone = [], timeouts = [];
  const documentImpl = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const windowImpl = { addEventListener() {}, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer: time.setTimer, clearTimer: time.clearTimer }) };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl, stateDelta, setTimer: time.setTimer, clearTimer: time.clearTimer,
    now: time.now, newToken: () => 'service-7', onTimeout: () => timeouts.push(1), onGone: (reason) => gone.push(reason),
    EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  const fire = (t, body) => streams.at(-1).handlers[t]({ data: JSON.stringify(body) });
  try {
    const terminal = { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 1, r: 'NOT_RESIDENT', f: {} };
    fire('gone', terminal);
    streams[0].onerror();
    assert.equal(control.isLocked(), true);
    for (let i = 0; i < 40 && streams.length < 2; i++) time.tick(1000);
    assert.equal(streams.length, 2, 'reopened');
    assert.match(streams[1].url, /resume=1/);
    fire('gone', terminal);
    assert.equal(control.isLocked(), false, 'the transport is back: the lock lifts');
    time.tick(31_000);
    assert.deepEqual(timeouts, [], 'no return to the entry page');
    assert.equal(control.isLocked(), false);
    assert.equal(streams.length, 2, 'no further reopen');
    fire('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 2, f: {} });
    streams[1].onerror();
    assert.equal(control.isLocked(), true);
    for (let i = 0; i < 40 && streams.length < 3; i++) time.tick(1000);
    fire('gone', terminal);
    assert.equal(control.isLocked(), true, 'an older gone than the shown full is not a confirmation');
  } finally { control.stop(); }
});
