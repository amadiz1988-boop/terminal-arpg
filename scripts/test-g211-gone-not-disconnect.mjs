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
import { playerPageSource } from './lib/player-page-source.mjs';

const D = vm.runInNewContext(['state-delta.js', 'state-delta-view.js'].map(file => readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8')).join('\n') + '; StateDelta',
  { setTimeout, clearTimeout, AbortController, TextDecoder });
const app = playerPageSource();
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
  return { hub, transport, relay, broker, open, close: () => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); } };
}

// app.js stream code (openStateStream, connection lock, resubscriber, 30 s waits) with fake timers and DOM.
function appRig() {
  const time = clock(), streams = [], pages = [], nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', dataset: {}, classList: { toggle() {}, contains: () => false }, focus() {}, addEventListener() {} });
    return nodes.get(selector);
  };
  const c = vm.createContext({
    console: { error() {}, warn() {} }, performance, setTimeout: time.setTimer, clearTimeout: time.clearTimer, setInterval: () => 1, clearInterval() {},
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
    assert.equal(h.relay.position(7), null, 'still waiting for a full: the RELEASED delta does not make a mirror');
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
  assert.equal(relay.position(7), null);
  assert.equal(relay.requestSnapshot(7), false, 'no SNAP while gone (Native sends the full itself)');
  transport.emit(delta(5, { phase: 'IDLE' }));
  assert.equal(events.length, 3, 'a later gap still waits');
  transport.emit({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 4, r: 'FORGET', f: {} });
  assert.equal(events.at(-1).r, 'FORGET');
  transport.emit(full(5, { phase: 'AUTO_FARM' }));
  assert.equal(events.at(-1).type, 'full');
  assert.notEqual(relay.position(7), null);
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

function assertColdLoading(a) {
  assert.equal(a.status(), '');
  assert.deepEqual(a.statuses, [], 'the stream does not write a three-state title');
  // Drive the real presentation separately; leave the stream/transport fixture unchanged.
  const nodes = new Map();
  const query = key => { if (!nodes.has(key)) nodes.set(key, { textContent: '', disabled: false }); return nodes.get(key); };
  const c = vm.createContext({ StateDelta: D, stateDeltaClient: a.c.stateDeltaClient, lastState: a.c.lastState,
    stateStreamSession: a.c.stateStreamSession, document: { title: '' }, $: query,
    taskInProgress: () => false, farmTargetBlockedMessage: value => value });
  load(c, 'const afkStatusSupplyPhases', '// G8L-211: supply is a fixed part');
  load(c, 'function syncAutomationControls(', 'function applyAutomationController(');
  vm.runInContext('renderAfkStatus(lastState); syncAutomationControls(lastState)', c);
  assert.equal(c.document.title, '鬼島傳說');
  assert.equal(query('#status').textContent, '');
  assert.equal(query('#status').hidden, true);
  assert.equal(query('#automationNotice').textContent, '正在讀取角色即時狀態');
  assert.equal(query('#start').disabled, true);
  assert.equal(query('#stop').disabled, true);
  assert.deepEqual(a.extraText().filter(selector => !selector.startsWith('#connectionLock')), [], 'no new player-visible status text');
}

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
    assertColdLoading(a);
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
    for (let i = 0; i < 8; i++) { time.tick(15_000); fire('heartbeat', { timestamp: i }); }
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
      if (scenario === 'nonResident') assertColdLoading(a);
      else {
        assert.equal(a.status(), '待機中');
        // The lock overlay's own countdown is the existing connection notice (not a character status).
        assert.deepEqual(a.extraText().filter((selector) => !selector.startsWith('#connectionLock')), [], 'no new player-visible status text');
      }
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
    time.tick(15_000); fire('heartbeat', {timestamp: time.now()}); time.tick(16_000);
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

// Review r2 MAJOR-1: gone, then the hub (Dashboard <-> Native, inside the map-server) drops. Native cannot be reached, so
// the relay's cached gone is not replayed on reconnect: the gone viewer locks like a resident one (30 s rule) instead of
// locking and unlocking every watchdog period. When the hub comes back the relay re-SUBs and Native's answer (gone or
// full) ends the lock. Old viewers stay attached (the worst case: the relay channel and its cached gone survive).
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const heartbeats = (r, from = 0) => r.writes.slice(from).filter((w) => /event: heartbeat/.test(w)).length;
async function hubDownPage(scenario) {
  // Broker time jumps past the post-full heartbeat guarantee (3 x refreshMs) when the hub drops, so only the hub vouches.
  let skew = 0;
  const h = hubRig(scenario === 'nonResident' ? { nonResident: [7] } : {}, { heartbeatMs: 20, clock: () => Date.now() + skew }), a = appRig();
  const responses = [];
  // The broker side of each EventSource the page opens, with the page's own query (token, resume, lastEventId, full).
  const attach = async () => {
    while (responses.length < a.streams.length) {
      const q = new URL(a.streams[responses.length].url, 'http://fixture').searchParams, r = response();
      h.broker.subscribe({ response: r, accountId: 1, characterId: 7, optIn: true, token: q.get('token'), resume: q.get('resume') === '1',
        lastEventId: q.get('lastEventId'), request: { url: '/api/state-stream?' + q, headers: {} } });
      responses.push(r);
      await settle();
      a.pump(r, a.streams[responses.length - 1]);
    }
  };
  // Page time moves in 250 ms steps; a stream the page reopens is attached at once.
  const advance = async (ms) => { for (let t = 0; t < ms; t += 250) { a.time.tick(250); await attach(); } };
  const pumpAll = () => responses.forEach((r, i) => a.pump(r, a.streams[i]));
  // Same body as the restartStatePolling watchdog when the stream went silent for two heartbeats.
  const watchdog = () => vm.runInContext('if (!(stateStreamSession.isTaken() || connectionLock?.isLocked() || stateStreamWaiting.waiting())) { stateDeltaClient?.suspend(); closeStateStream(); connectionDropped(); }', a.c);
  vm.runInContext('openStateStream()', a.c);
  await attach();
  if (scenario === 'logout') { h.hub.unload(7); await settle(); pumpAll(); }
  if (scenario === 'nonResident') assertColdLoading(a);
  else assert.equal(a.status(), '待機中');
  assert.equal(a.locked(), false);
  h.transport.disconnect();
  skew = 200_000;
  await settle();
  return { h, a, responses, advance, pumpAll, watchdog };
}

for (const scenario of ['nonResident', 'logout'])
  test(`W3a page: gone (${scenario}) and the hub stays down: locks once, no lock/unlock cycle, 30 s rule as for a resident character`, async () => {
    const { h, a, responses, advance, watchdog } = await hubDownPage(scenario);
    try {
      const unlocks = [];
      for (let cycle = 1; cycle <= 3; cycle++) {
        const r = responses.at(-1), from = r.writes.length;
        await sleep(70);
        assert.equal(heartbeats(r, from), 0, `cycle ${cycle}: no heartbeat while the hub is down`);
        watchdog();
        assert.equal(a.locked(), true, `cycle ${cycle}: locked`);
        await advance(10_000);
        if (a.pages.length) break;
        if (!a.locked()) unlocks.push(cycle);
      }
      assert.deepEqual(unlocks, [], 'the cached gone does not lift the lock while Native cannot be reached');
      assert.equal(a.streams.length, 2, 'one reconnect, no reconnect every watchdog period');
      await advance(1_000);
      assert.deepEqual(a.pages, ['/?disconnected=1'], 'the 30 s rule returns to login, as for a resident character');
    } finally { h.close(); }
  });

for (const [scenario, after] of [['nonResident', 'gone'], ['logout', 'gone'], ['nonResident', 'full']])
  test(`W3a page: gone (${scenario}), hub down, hub back within 30 s with Native ${after}: the lock lifts`, async () => {
    const { h, a, responses, advance, pumpAll, watchdog } = await hubDownPage(scenario);
    try {
      const from = responses.at(-1).writes.length;
      await sleep(70);
      assert.equal(heartbeats(responses.at(-1), from), 0, 'no heartbeat while the hub is down');
      watchdog();
      await advance(2_000);
      assert.equal(a.streams.length, 2, 'reconnected once');
      assert.equal(a.locked(), true, 'still locked while the hub is down (no cached gone replay)');
      await advance(8_000);
      assert.equal(a.locked(), true);
      if (after === 'full') h.hub.load(7); // logs in while the hub is away: no owner, so Native answers the re-SUB with a full
      h.transport.reconnect();
      await settle();
      pumpAll();
      assert.equal(a.locked(), false, 'Native answered the re-SUB: the lock lifts');
      if (after === 'gone' && scenario === 'nonResident') assertColdLoading(a);
      else {
        if (after === 'gone') assert.equal(a.status(), '待機中');
        else assert.equal(a.c.lastState.derived.runtimePhase, 'AUTO_FARM');
        assert.deepEqual(a.extraText().filter((selector) => !selector.startsWith('#connectionLock')), [], 'no new player-visible status text');
      }
      await sleep(70);
      pumpAll();
      await advance(31_000);
      assert.deepEqual(a.pages, [], 'no return to login');
      assert.equal(a.locked(), false);
      assert.equal(a.streams.length, 2, 'no further reopen');
    } finally { h.close(); }
  });

test('W3a service page: gone and the hub down: locks once (shared silence), no unlock from the cached gone; hub back unlocks', async (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  for (const hubBack of [false, true]) {
    let brokerNow = Date.now();
    const h = hubRig({ nonResident: [7] }, { heartbeatMs: 15_000, clock: () => brokerNow }), time = clock(), streams = [], gone = [], timeouts = [], responses = [];
    const documentImpl = { hidden: false, addEventListener() {}, removeEventListener() {} };
    const windowImpl = { addEventListener() {}, removeEventListener() {} };
    const stateDelta = { ...D, commands: D.createCommandBus({ setTimer: time.setTimer, clearTimer: time.clearTimer }) };
    const pump = () => responses.forEach((r, i) => {
      const s = streams[i], from = s.pumped ?? 0;
      s.pumped = r.writes.length;
      for (const chunk of r.writes.slice(from)) {
        const type = /event: (\w+)/.exec(chunk)?.[1], data = chunk.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
        if (type && data) s.handlers[type]?.({ data });
      }
    });
    const attach = async () => {
      while (responses.length < streams.length) {
        const q = new URL(streams[responses.length].url, 'http://fixture').searchParams, r = response();
        h.broker.subscribe({ response: r, accountId: 1, characterId: 7, optIn: true, token: q.get('token'), resume: q.get('resume') === '1',
          request: { url: '/api/state-stream?' + q, headers: {} } });
        responses.push(r);
        await settle();
        pump();
      }
    };
    const advanceBroker = (ms) => {brokerNow += ms; t.mock.timers.tick(ms); pump();};
    const advance = async (ms) => { for (let elapsed = 0; elapsed < ms; elapsed += 1000) { time.tick(1000); advanceBroker(1000); await attach(); } };
    const control = connectServicePush({ characterId: 7, documentImpl, windowImpl, stateDelta, setTimer: time.setTimer, clearTimer: time.clearTimer,
      now: time.now, newToken: () => 'service-7', onTimeout: () => timeouts.push(1), onGone: (reason) => gone.push(reason),
      EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
    try {
      await attach();
      assert.ok(gone.length && gone.every((r) => r === 'NOT_RESIDENT'));
      assert.equal(control.isLocked(), false);
      const goneBefore = gone.length;
      h.transport.disconnect();
      await settle();
      const unlocks = [];
      for (let cycle = 1; cycle <= 3 && !timeouts.length; cycle++) {
        const from = responses.at(-1).writes.length;
        advanceBroker(15_000);
        assert.equal(heartbeats(responses.at(-1), from), 0, 'no heartbeat while the hub is down');
        await advance(cycle === 1 ? D.connectionHealth.silenceMs + 1000 : 10_000);
        if (cycle === 1) assert.equal(control.isLocked(), true, 'shared silence locks');
        else if (!control.isLocked() && !timeouts.length) unlocks.push(cycle);
        if (hubBack && cycle === 2) break;
      }
      assert.deepEqual(unlocks, [], 'the cached gone does not lift the lock while Native cannot be reached');
      assert.equal(streams.length, 2, 'one reopen, no reopen every silence period');
      if (!hubBack) {
        await advance(30_000);
        assert.deepEqual(timeouts, [1], 'the 30 s rule ends at the entry page, as for a resident character');
        continue;
      }
      assert.equal(control.isLocked(), true);
      h.transport.reconnect();
      await settle();
      pump();
      assert.equal(control.isLocked(), false, 'Native answered the re-SUB with gone: the lock lifts');
      assert.equal(gone.length, goneBefore + 1, 'onGone gets the re-SUB answer');
      assert.equal(gone.at(-1), 'NOT_RESIDENT');
      advanceBroker(15_000);
      await advance(31_000);
      assert.deepEqual(timeouts, []);
      assert.equal(streams.length, 2);
    } finally { control.stop(); h.close(); }
  }
});

// P0 W-P0a: was "a congested gone viewer that drains while the hub is down waits for the re-SUB answer, no cached gone". A drain
// re-sends nothing now (nothing is dropped below the per-viewer cap); a viewer that waits for drain still gets the re-SUB answer.
test('W3a broker: a gone viewer that waits for drain gets nothing re-sent on drain (hub up or down); the re-SUB answer still reaches it', async () => {
  for (const hubUp of [true, false]) {
    const h = hubRig({ nonResident: [7] });
    try {
      const r = h.open();
      await settle();
      const viewer = [...h.broker.viewers][0];
      assert.equal(viewer.gone, true);
      r.write = function (x) { this.writes.push(x); return false; };
      h.broker.write(viewer, ': probe\n\n');
      h.broker.write(viewer, ': written while waiting\n\n');
      assert.equal(r.writes.at(-1), ': written while waiting\n\n', 'written, not dropped');
      r.write = function (x) { this.writes.push(x); return true; };
      if (!hubUp) { h.transport.disconnect(); await settle(); }
      const before = r.writes.length;
      r.emit('drain');
      assert.equal(r.writes.length, before, 'the drain re-sends nothing (no cached gone, no full)');
      assert.equal(viewer.wantFull, null);
      if (hubUp) continue;
      h.transport.reconnect();
      await settle();
      assert.equal(sse(r.writes.slice(before)).filter((x) => x.type === 'gone').length, 1, 'Native answers the re-SUB with gone');
      assert.equal(viewer.wantFull, null);
    } finally { h.close(); }
  }
});

// Review r3 MAJOR-1: a viewer reopened while the hub is down waits for a full and is marked degraded by the change-check tick.
// Native's gone ends that wait like a full does; otherwise the stream never heartbeats again and the page watchdog locks once more.
for (const after of ['gone', 'full'])
  test(`W3a broker: a viewer degraded while the hub is down gets heartbeats again after Native ${after} (no second lock)`, async (t) => {
    // Count real broker interval callbacks on a test clock, not CPU time granted during a 150 ms sleep.
    t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
    let skew = 0; // as in hubDownPage: only the hub vouches for health once it drops
    const h = hubRig({ nonResident: [7] }, { heartbeatMs: 20, changeCheckMs: 30, fullWaitMs: 10, clock: () => Date.now() + skew });
    try {
      const first = h.open();
      await settle();
      h.transport.disconnect();
      skew = 200_000;
      await settle();
      const r = h.open({ resume: true }); // the page reconnects while the hub is down
      await settle();
      const viewer = [...h.broker.viewers].at(-1);
      t.mock.timers.tick(30);
      await settle();
      assert.equal(sse(r.writes).filter(x => x.type === 'degraded').length, 0, 'hub-down waiting never synthesizes degraded');
      assert.ok(!viewer.gone, 'not replayed from the cache');
      if (after === 'full') h.hub.load(7);
      const from = r.writes.length;
      h.transport.reconnect();
      await settle(8);
      assert.deepEqual(label(sse(r.writes.slice(from))).map((x) => x.split(':')[0]), [after], 'Native answered the re-SUB');
      assert.equal(sse(r.writes).filter(x => x.type === 'degraded').length, 0, 'Native answer needs no synthetic degraded state');
      assert.equal(viewer.waitingAt, undefined, 'the full wait is finished');
      const hbFrom = r.writes.length;
      t.mock.timers.tick(150);
      assert.ok(heartbeats(r, hbFrom) >= 3, 'the stream heartbeats, so the page watchdog never fires');
      assert.ok(first.writes.length > 0);
    } finally { h.close(); }
  });
