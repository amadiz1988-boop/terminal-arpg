// Isolated production broker -> relay -> actual app listeners / delta client.
// No runtime, DB, player authentication or notify-port connections.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const { StateSseBroker } = await import(process.env.G211_WAITING_BROKER ?? '../ops/ro-stack/state-sse.mjs');

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = process.env.G211_WAITING_BASELINE
  ? readFileSync(process.env.G211_WAITING_BASELINE, 'utf8') : playerPageSource();
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `app defines ${name}`);
  // App functions in this region end at column zero (nested blocks indented).
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function browser(initialInterest = 'combat') {
  let now = 1_000_000, next = 0, tokenSerial = 0;
  const timers = new Map(), intervals = new Map(), sources = [], redirects = [], visibilityListeners = [], stateRequests = [], pageListeners = new Map();
  class Source {
    constructor(url) { this.url = url; this.readyState = 1; this.listeners = new Map(); sources.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    emit(type, data) { if (this.readyState !== 2) this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
    close() { this.readyState = 2; this.onclose?.(); }
  }
  const c = vm.createContext({ console, URLSearchParams, AbortController, EventSource: Source, fetch() {},
    initialInterest, stateRequests, intervals,
    crypto: { randomUUID: () => tokenSerial++ ? `page.token.${tokenSerial}` : 'page.token' },
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => now }, // app.js stamps roServerTime from a full with performance.now() (畫面增強 R6)
    document: { hidden: false, visibilityState: 'visible', addEventListener(type, fn) { if (type === 'visibilitychange') visibilityListeners.push(fn); } },
    window: { addEventListener(type, fn) { pageListeners.set(type, fn); } },
    location: { assign: url => redirects.push(url) },
    setTimeout(fn, ms) { const id = ++next; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn) { const id = ++next; intervals.set(id, fn); return id; }, clearInterval(id) { intervals.delete(id); },
    $: () => ({ textContent: '', classList: { contains: () => false, toggle() {} } }),
  });
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking'], autoRequires: false, context: c});
  const realStateEventSource = c.StateDelta.StateEventSource;
  c.StateDelta.StateEventSource = Source;
  runClassicAppInContext(`
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, stateStreamSeenStream = null;
    const stateStreamHeartbeatMs = 15000;
    ${extract('stateStreamHealthy')}
    ${extract('minimapPushLive')}
    let inventoryLoading = false, pushApplyFailed = false, streamWatchdog = null;
    const authenticated = true, policyForInterest = () => ({ statePollMs: document.hidden ? 0 : 5000 });
    const webViewerId = 'viewer', ObservationInterest = { NO_WEB: 'none', COMBAT_PAGE: 'combat', QUEST_PAGE: 'quest' };
    let lastState = { character: { charId: 7 }, derived: { hp: 9 } };
    let interest = initialInterest;
    const currentWebInterest = () => interest, setInventoryLoading = () => {};
    const refresh = async ({ full }) => stateRequests.push('/api/state?view=' + (full ? 'full' : 'lean') + '&interest=' + interest);
    const stateStreamSession = StateDelta.createStreamSession(() => crypto.randomUUID());
    const connectionLock = StateDelta.createConnectionLock({ isVisible: () => !document.hidden,
      onTimeout: () => location.assign('/?disconnected=1') });
    const stateStreamResubscribe = StateDelta.createResubscriber({ reopen: () => openStateStream(), isVisible: () => !document.hidden });
    ${extract('connectionDropped')}
    const stateDeltaClient = StateDelta.createDeltaClient({ getState: () => lastState,
      apply: p => { lastState = { ...lastState, derived: { ...lastState.derived, ...p.derived } }; },
      fullState: p => { lastState = p; }, reconnect() {} });
    ${app.includes('const stateStreamWaiting =') ? app.slice(app.indexOf('const stateStreamWaiting ='), app.indexOf('// A dropped push stream locks')) : 'const stateStreamWaiting = { waiting: () => false };'}
    ${extract('closeStateStream')}
    ${extract('closeStateStreamTemporarily')}
    let appCommandController = null, appCommandCharId = null, statAuthoritativeState = null, statCharacterId = null;
    const statCommandQueue = [], skillCommandProjections = new Map();
    // fix9: resetAppCommandScope also releases the item observers and their projections.
    const itemCommandObservers = new Map(), pendingItemCommands = new Set(), optimisticItemActions = new Map(), settleStatIntent = () => {};
    ${extract('resetAppCommandScope')}
    ${['showStateStreamTaken', 'stateStreamTakenOver', 'continueHere'].map(extract).join('\n')}
    function closeCombatStream() {} const afkLabelHold = null;
    let audioSaveTimer = null, petSettingsSaveTimer = null;
    const loadEventsOnce = () => {}, loadSocialOnce = () => {}, reportWebPresence = () => {};
    function combatStreamAvailable() { return false; } function restartCombatDelivery() {}
    ${extract('reopenStateStream')}
    ${extract('openStateStream')}
    ${extract('restartStatePolling')}
    ${app.slice(app.indexOf("document.addEventListener('visibilitychange', () => {"), app.indexOf('// Opt-in per-hop trace'))}
    ${app.slice(app.indexOf("window.addEventListener('pagehide', (event) => {"), app.indexOf("document.addEventListener('click', (event) => {", app.indexOf("window.addEventListener('pagehide', (event) => {")))}
    openStateStream();
    this.inspect = () => ({ locked: connectionLock.isLocked(), state: lastState, waiting: stateStreamWaiting.waiting(), watchdog: streamWatchdog, taken: stateStreamSession.isTaken() });
    this.continueHere = continueHere;
    this.watch = () => restartStatePolling({loadQuest: false});
    this.live = minimapPushLive;
    this.watchdog = () => { for (const fn of intervals.values()) fn(); };
    this.lock = () => connectionLock.lost();
    this.visibility = hidden => { document.hidden = hidden; document.visibilityState = hidden ? 'hidden' : 'visible'; document.dispatchVisibility(); restartStatePolling(); };
    this.interest = value => { interest = value; restartStatePolling(); };
  `, c, app);
  c.document.dispatchVisibility = () => visibilityListeners.forEach(fn => fn());
  return { c, sources, redirects, stateRequests, realStateEventSource, source: sources[0], now: () => now,
    page: type => pageListeners.get(type)({persisted: true}),
    elapse(ms) { now += ms; }, // Suspended background: wall time passes before queued callbacks run.
    async advance(ms, broker) {
      now += ms;
      if (broker) await broker.tick();
      for (const [id, t] of [...timers]) if (t.at <= now && timers.delete(id)) t.fn();
    } };
}
async function rig() {
  const b = browser(), transport = new FakeTransport(), logs = [];
  const relay = new PaNotifyRelay({ transport, clock: b.now }); transport.up();
  let reads = 0;
  const broker = new StateSseBroker({ relay, clock: b.now, log: line => logs.push(line),
    changeCheckMs: 600_000, heartbeatMs: 600_000,
    loadState: async () => { reads++; throw Error('no reads allowed'); } });
  broker.applySettings({ delta: true });
  const response = Object.assign(new EventEmitter(), {
    writeHead() {}, write(frame) {
      const event = frame.match(/^event: (.+)$/m)?.[1], data = frame.match(/^data: (.+)$/m)?.[1];
      if (event && data) b.source.emit(event, JSON.parse(data));
      return true;
    }, end() { this.writableEnded = true; },
  });
  b.source.onclose = () => response.emit('close');
  broker.subscribe({ response, accountId: 1, characterId: 7, token: 'page.token', optIn: true, forceFull: true });
  return { b, transport, relay, broker, logs, response, reads: () => reads,
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); } };
}
// Actual TCP transport/relay/broker over one in-memory socket; never opens a port.
function sharedRig(b) {
  const sockets = [], commands = [];
  let reads = 0;
  const transport = new TcpHubTransport({ port: 1, pingMs: 600_000, connect() {
    const socket = Object.assign(new EventEmitter(), { setEncoding() {}, setNoDelay() {},
      write(line) { commands.push(line.trim()); return true; },
      destroy() { this.destroyed = true; },
    });
    sockets.push(socket); return socket;
  } });
  const relay = new PaNotifyRelay({ transport, clock: b.now });
  const broker = new StateSseBroker({ relay, clock: b.now, changeCheckMs: 600_000,
    loadState: async () => { reads++; throw Error('no DB/API reads'); } });
  broker.applySettings({ delta: true });
  transport.start();
  function connect(page) {
    const source = page.sources.at(-1), query = new URL(source.url, 'http://fixture').searchParams;
    const response = Object.assign(new EventEmitter(), { frames: [], writeHead() {},
      write(frame) {
        this.frames.push(frame);
        const type = frame.match(/^event: (.+)$/m)?.[1], data = frame.match(/^data: (.+)$/m)?.[1];
        if (type && data) source.emit(type, JSON.parse(data));
        return true;
      },
      end() { this.takenBeforeEnd = this.frames.at(-1)?.includes('event: taken\n'); this.writableEnded = true; if (source.readyState !== 2) source.onerror?.({}); },
    });
    source.onclose = () => response.emit('close');
    assert.equal(broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true,
      token: query.get('token'), resume: query.has('resume'), forceFull: query.has('full') }), true);
    if (!transport.connected) sockets.at(-1).emit('connect');
    return response;
  }
  return { broker, relay, sockets, commands, connect, reads: () => reads,
    full: seq => sockets.at(-1).emit('data', JSON.stringify(full(seq, { hp: [4, 10] })) + '\n'),
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); },
  };
}
test('default broker heartbeat: reconnect healthy no-full outlives true-loss deadline without unlocking stale data', async t => {
  t.mock.timers.enable({apis: ['setInterval']});
  const b = browser(), h = sharedRig(b);
  try {
    h.connect(b); h.full(1);
    b.source.onerror({});
    assert.equal(b.c.inspect().locked, true);
    await b.advance(1000); h.connect(b);
    // New upstream has no mirror; heartbeat comes from the actual default broker interval.
    for (let i = 0; i < 8; i++) { await b.advance(5000); t.mock.timers.tick(5000); }
    assert.deepEqual(b.redirects, [], 'healthy baseline wait must cancel only the disconnect deadline');
    assert.equal(b.c.inspect().locked, true, 'heartbeat is not a baseline and cannot unlock stale writes');
    assert.equal(b.c.live(), false, 'old coordinates are not live during baseline wait');
    assert.equal(b.sources.length, 2, 'no heartbeat recovery owner');
    h.full(2); assert.equal(b.c.inspect().locked, false);
  } finally {h.close();}
});
test('healthy-wait lock still detects a subsequently silent open stream', async () => {
  const b = browser(); b.source.onerror({}); await b.advance(1000);
  const current = b.sources.at(-1); current.emit('heartbeat', {timestamp:b.now()}); b.c.watch();
  assert.equal(b.c.inspect().locked, true);
  await b.advance(30000); b.c.watchdog();
  assert.equal(current.readyState, 2, 'a healthy-wait lock cannot disable silence detection');
  await b.advance(29999); assert.deepEqual(b.redirects, []);
  await b.advance(1); assert.deepEqual(b.redirects, ['/?disconnected=1']);
});
test('shared capacity allowance resets only on accepted baseline and never extends true loss', async () => {
  const b = browser(); let timeouts = 0;
  const lock = b.c.StateDelta.createConnectionLock({setTimer:b.c.setTimeout, clearTimer:b.c.clearTimeout, now:b.now, onTimeout:()=>timeouts++});
  lock.admission(); lock.waiting();
  lock.capacity(); lock.pause(); lock.resume(); lock.waiting(); lock.capacity();
  assert.equal(lock.isExpired(), false);
  lock.capacity(); assert.equal(lock.isExpired(), true, 'third refusal exhausts two automatic retries');
  assert.equal(timeouts, 1);
  const accepted = b.c.StateDelta.createConnectionLock({setTimer:b.c.setTimeout, clearTimer:b.c.clearTimeout, now:b.now, onTimeout:()=>timeouts++});
  accepted.capacity(); accepted.capacity(); accepted.restored(); accepted.capacity(); accepted.capacity();
  assert.equal(accepted.isExpired(), false, 'accepted baseline resets refusal budget');
  accepted.restored(); accepted.lost(); await b.advance(29999); accepted.capacity();
  await b.advance(1); assert.equal(accepted.isExpired(), true, 'capacity during a genuine loss cannot elevate its deadline');
});
test('watchdog open grace survives first default heartbeat but real silence retains 30s lock', async () => {
  const b = browser(); b.c.watch();
  await b.advance(5000); b.c.watchdog();
  assert.equal(b.source.readyState, 1, 'fresh open must survive the 5s watchdog before the 10s heartbeat');
  assert.equal(b.c.live(), false, 'open grace is not receive freshness');
  await b.advance(24999); b.c.watchdog(); assert.equal(b.source.readyState, 1);
  await b.advance(1); b.c.watchdog(); assert.equal(b.source.readyState, 2, 'real silence reaches the existing liveness deadline');
  assert.equal(b.c.inspect().locked, true);
  await b.advance(29999); assert.deepEqual(b.redirects, []);
  await b.advance(1); assert.deepEqual(b.redirects, ['/?disconnected=1']);
});

for (const receivesFull of [true, false]) test(`waiting pagehide at 10s -> pageshow at 15s reopens one SSE; healthy waiting remains unexpired, full=${receivesFull}`, async () => {
  const b = browser(), h = sharedRig(b);
  try {
    h.connect(b);
    b.source.emit('heartbeat', { timestamp: 1 });
    await b.advance(10_000); b.page('pagehide');
    assert.equal(b.source.readyState, 2);
    assert.equal(h.broker.viewers.size, 0);
    await b.advance(5000); b.page('pageshow');
    assert.equal(b.sources.length, 2, 'pageshow reopens the waiting SSE');
    const resumed = b.sources.at(-1); h.connect(b);
    assert.equal(b.c.inspect().waiting, true);
    resumed.emit('heartbeat', { timestamp: 1 });
    await b.advance(14_999);
    assert.deepEqual(b.redirects, []);
    if (receivesFull) {
      h.full(1);
      assert.equal(b.c.inspect().state.derived.hp, 4);
      assert.equal(b.c.inspect().waiting, false);
      await b.advance(60_000);
      assert.deepEqual(b.redirects, []);
    } else {
      await b.advance(1);
      assert.deepEqual(b.redirects, [], 'healthy baseline wait has no login deadline');
      assert.equal(resumed.readyState, 1);
    }
    assert.deepEqual(h.commands.filter(c => /^(SUB|RESUME) /.test(c)), ['SUB 7 page.token', 'SUB 7 page.token']);
    assert.deepEqual(b.stateRequests, []);
    assert.equal(h.reads(), 0);
    assert.equal(h.sockets.length, 2, 'pagehide releases upstream; pageshow opens one replacement');
  } finally { h.close(); }
});
test('same relay TCP + same token: last SUB wins, taken stops auto reconnect in both tabs, continue sends SUB', async () => {
  const a = browser(), b = browser(), h = sharedRig(a);
  try {
    const ra = h.connect(a); h.full(1);
    const rb = h.connect(b); h.full(2);
    await a.advance(1500);
    assert.equal(a.sources.length, 1, 'A auto-reconnects zero times after the old stream ends');
    await a.advance(60_000); a.c.visibility(true); a.c.visibility(false); a.page('pageshow');
    assert.equal(a.sources.length, 1, 'A auto-reconnects zero times');
    assert.equal(a.c.inspect().taken, true);
    assert.equal(ra.frames.filter(f => f.includes('event: taken\n')).length, 1);
    assert.equal(ra.writableEnded, true);
    assert.equal(ra.takenBeforeEnd, true);
    assert.equal(b.c.inspect().taken, false, 'shared token does not poison the new owner');
    assert.equal(h.broker.isTaken(7, 'page.token'), false);
    assert.equal([...h.broker.viewers][0].response, rb);
    assert.equal(h.relay.channels.get(7).refs, 1);
    a.c.continueHere();
    assert.equal(a.sources.length, 2, 'manual continue opens exactly once');
    const resumed = h.connect(a); h.full(3);
    await b.advance(1500);
    assert.equal(b.sources.length, 1, 'B auto-reconnects zero times after the old stream ends');
    await b.advance(60_000); b.c.visibility(true); b.c.visibility(false); b.page('pageshow');
    assert.equal(b.sources.length, 1, 'B auto-reconnects zero times');
    assert.equal(b.c.inspect().taken, true);
    assert.equal(rb.frames.filter(f => f.includes('event: taken\n')).length, 1);
    assert.equal(rb.writableEnded, true);
    assert.equal(rb.takenBeforeEnd, true);
    assert.equal(a.c.inspect().taken, false);
    assert.equal(a.c.inspect().state.derived.hp, 4);
    assert.equal([...h.broker.viewers][0].response, resumed);
    assert.equal(h.relay.channels.get(7).refs, 1);
    assert.deepEqual(h.commands.filter(c => /^(SUB|RESUME) /.test(c)), ['SUB 7 page.token', 'SUB 7 page.token.2']);
    assert.equal(h.sockets.length, 1);
    assert.equal(h.reads(), 0);
    assert.deepEqual([...a.redirects, ...b.redirects, ...a.stateRequests, ...b.stateRequests], []);
  } finally { h.close(); }
});
for (const delay of [3000, 10000]) test(`Native full delayed ${delay}ms: open, unlocked, shown data preserved, full applies; zero false degradation`, async () => {
  const h = await rig(); try {
    await h.b.advance(1500, h.broker);
    assert.equal(h.b.c.inspect().locked, false);
    assert.equal(h.b.source.readyState, 1);
    assert.equal(h.b.c.inspect().state.derived.hp, 9);
    assert.equal(h.b.c.inspect().waiting, false, 'healthy server no longer emits degraded for missing full');
    await h.b.advance(delay - 1500, h.broker);
    h.transport.emit(full(1, { hp: [4, 10] }));
    assert.equal(h.b.c.inspect().state.derived.hp, 4);
    assert.equal(h.b.c.inspect().waiting, false);
    assert.equal(h.b.c.inspect().locked, false);
    assert.equal(h.b.source.readyState, 1);
    assert.equal(h.b.redirects.length, 0);
    assert.equal(h.broker.stats().waitingCount ?? 0, 0);
    assert.equal(h.broker.stats().waitingSeconds ?? 0, 0);
    assert.equal(h.logs.some(l => l.startsWith('STATE_SSE_FULL_DEGRADED ')), false);
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});
test('healthy waiting beyond 30s retains stream and late full without a failure deadline', async () => {
  const h = await rig(); try {
    await h.b.advance(1500, h.broker);
    await h.b.advance(20_000, h.broker);
    h.b.source.emit('heartbeat', { timestamp: 1 });
    await h.b.advance(9999, h.broker);
    assert.equal(h.b.redirects.length, 0);
    assert.equal(h.b.c.inspect().locked, false);
    await h.b.advance(1, h.broker);
    assert.deepEqual(h.b.redirects, []);
    assert.equal(h.b.source.readyState, 1);
    h.transport.emit(full(1, {hp: [4, 10]}));
    assert.equal(h.b.c.inspect().state.derived.hp, 4);
    assert.equal(h.broker.stats().waitingSeconds ?? 0, 0);
    assert.equal(h.broker.stats().waitingCount ?? 0, 0);
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});
test('degraded restores a prior drop lock; a real onerror still closes and locks', async () => {
  const b = browser(); b.c.lock();
  b.source.emit('heartbeat', { timestamp: 1 });
  assert.equal(b.c.inspect().locked, true, 'heartbeat waiting cannot unlock a prior disconnect without Native full');
  await b.advance(10_000);
  b.source.onerror({});
  assert.equal(b.source.readyState, 2);
  assert.equal(b.c.inspect().locked, true);
  await b.advance(29_999); assert.equal(b.redirects.length, 0);
  await b.advance(1); assert.deepEqual(b.redirects, ['/?disconnected=1']);
});
test('actual unavailable-hub degraded frame enters the original true-disconnect lock and deadline', async () => {
  const h = await rig();
  try {
    h.transport.up(false);
    await h.b.advance(30_000, h.broker);
    h.b.c.watch(); h.b.c.watchdog(); // existing silence detector owns real hub loss
    assert.equal(h.b.c.inspect().locked, true, 'unavailable hub must reach the existing silence lock');
    assert.equal(h.b.source.readyState, 2);
    assert.equal(h.b.c.inspect().waiting, false);
    await h.b.advance(29_999); assert.deepEqual(h.b.redirects, []);
    await h.b.advance(1); assert.deepEqual(h.b.redirects, ['/?disconnected=1']);
    assert.equal(h.reads(), 0);
  } finally {h.close();}
});
test('healthy wait survives background beyond the former 30s deadline', async () => {
  const b = browser(); b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(20_000); b.c.visibility(true);
  assert.equal(b.source.readyState, 1);
  assert.equal(b.c.inspect().waiting, true);
  await b.advance(9999); assert.deepEqual(b.redirects, []);
  await b.advance(1); assert.deepEqual(b.redirects, []);
  assert.equal(b.c.inspect().locked, false);
  await b.advance(30_000); assert.deepEqual(b.redirects, []);
  assert.equal(b.source.readyState, 1);
});
test('healthy wait -> background -> foreground -> full ends waiting normally', async () => {
  const b = browser(); b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(20_000); b.c.visibility(true);
  await b.advance(5000); b.c.visibility(false);
  const resumed = b.sources.at(-1);
  assert.equal(resumed, b.source);
  resumed.emit('heartbeat', { timestamp: 1 });
  await b.advance(4000);
  resumed.emit('full', full(1, { hp: [4, 10] }));
  assert.equal(b.c.inspect().state.derived.hp, 4);
  assert.equal(b.c.inspect().waiting, false);
  await b.advance(60_000);
  assert.deepEqual(b.redirects, []);
  assert.equal(b.c.inspect().locked, false);
});
test('visibility switches and duplicate degraded create no healthy failure deadline', async () => {
  const b = browser(); b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(20_000); b.c.visibility(true);
  await b.advance(5000); b.c.visibility(false);
  const resumed = b.sources.at(-1); resumed.emit('heartbeat', { timestamp: 1 });
  await b.advance(4999); assert.deepEqual(b.redirects, []);
  await b.advance(1); assert.deepEqual(b.redirects, []);
  assert.equal(resumed.readyState, 1);
});
test('waiting 20s -> background -> Native full at 25s applies on the same SSE, then the same SSE stays open (PK-W3) without login', async () => {
  const h = await rig(); try {
    await h.b.advance(1500, h.broker);
    h.b.source.emit('heartbeat', {timestamp: h.b.now()}); // existing transport healthy-wait signal
    await h.b.advance(20_000, h.broker); h.b.c.visibility(true);
    assert.equal(h.b.source.readyState, 1);
    assert.equal(h.transport.subs.has(7), true, 'upstream remains subscribed');
    assert.equal(h.relay.channels.get(7).refs, 1);
    await h.b.advance(5000, h.broker);
    h.transport.emit(full(1, { hp: [4, 10] }));
    assert.equal(h.b.c.inspect().state.derived.hp, 4);
    assert.equal(h.b.c.inspect().waiting, false);
    assert.equal(h.b.sources.length, 1, 'wait uses the original SSE');
    assert.equal(h.b.source.readyState, 1, 'PK-W3: full ends wait; the hidden page keeps the same SSE (no background close)');
    assert.equal(h.transport.subs.has(7), true);
    await h.b.advance(60_000, h.broker);
    assert.deepEqual(h.b.redirects, []);
    h.b.c.visibility(false);
    assert.equal(h.b.sources.length, 1, 'PK-W3: foreground resumes on the same SSE, no reopen');
    assert.equal(h.b.source.readyState, 1);
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});
test('waiting tab/interest switches retain the SSE without a failure deadline, and keep it after full (PK-W3)', async () => {
  const b = browser(); b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(20_000); b.c.interest('inventory'); b.c.interest('none');
  assert.equal(b.source.readyState, 1); assert.equal(b.sources.length, 1);
  await b.advance(5000); b.source.emit('full', full(1, { hp: [4, 10] }));
  assert.equal(b.c.inspect().state.derived.hp, 4);
  assert.equal(b.c.inspect().waiting, false);
  assert.equal(b.source.readyState, 1, 'PK-W3: full ends wait; an interest change never closes the SSE');
  await b.advance(60_000); assert.deepEqual(b.redirects, []);
  b.c.interest('inventory'); assert.equal(b.sources.length, 1, 'PK-W3: interest switch stays on the same SSE');
});
test('quest without a revision: degraded then Native full at 25s restores SSE/watchdog with zero state requests', async () => {
  const b = browser('quest');
  b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(25_000);
  assert.equal(b.c.inspect().waiting, true);
  b.source.emit('full', full(1, { hp: [4, 10] }));
  assert.equal(b.c.inspect().state.derived.domainRevisions?.quest, undefined);
  assert.equal(b.c.inspect().state.derived.hp, 4);
  assert.equal(b.c.inspect().waiting, false);
  assert.equal(b.c.inspect().locked, false);
  assert.ok(b.c.inspect().watchdog, 'watchdog restored after the wait');
  assert.equal(b.source.readyState, 1);
  assert.equal(b.sources.length, 1, 'same-interest SSE stays open');
  await b.advance(60_000);
  assert.deepEqual(b.redirects, []);
  assert.deepEqual(b.stateRequests, [], 'late full never triggers /api/state');
  b.c.interest('quest');
  assert.deepEqual(b.stateRequests, ['/api/state?view=full&interest=quest'], 'explicit quest entry still loads its revision');
});
test('foreground healthy wait remains unexpired after suspended background callbacks', async () => {
  const b = browser(); b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(20_000); b.c.visibility(true); b.elapse(40_000);
  b.c.visibility(false);
  assert.deepEqual(b.redirects, []);
  assert.equal(b.sources.length, 1, 'healthy wait does not open another stream');
});
test('a late Native full applies after suspended healthy waiting', async () => {
  const b = browser(); b.source.emit('heartbeat', { timestamp: 1 });
  await b.advance(20_000); b.c.visibility(true);
  await b.advance(5000); b.c.visibility(false); b.elapse(5001);
  b.sources.at(-1).emit('full', full(1, { hp: [4, 10] }));
  assert.deepEqual(b.redirects, []);
  assert.equal(b.c.inspect().state.derived.hp, 4, 'late Native full applies normally');
});
test('forceFull reconnect requests one SNAP and takes the Native answer', async () => {
  const h = await rig(); try {
    h.transport.emit(full(1, { hp: [4, 10] }));
    const frames = [];
    const response = Object.assign(new EventEmitter(), {
      writeHead() {}, write(frame) { frames.push(frame); return true; }, end() {},
    });
    const calls = h.transport.calls.length;
    const snapshots = h.transport.snapshots.length;
    await h.b.advance(1000, h.broker); // existing per-character SNAP rate limit
    h.broker.subscribe({ response, accountId: 1, characterId: 7, token: 'page.token', optIn: true, forceFull: true });
    assert.equal(h.transport.snapshots.length, snapshots + 1);
    assert.equal(frames.filter(f => f.includes('event: full')).length, 0);
    h.transport.emit(full(2, { hp: [3, 10] }));
    assert.equal(frames.filter(f => f.includes('event: full')).length, 1);
    assert.equal(h.transport.calls.length, calls);
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});
test('retired combat rollout has no HTTP transport or timed reconnect path', () => {
  assert.doesNotMatch(app, /function startCombatStream\(|function scheduleCombatStreamReconnect\(|\/api\/combat-stream/);
  assert.doesNotMatch(app, /combat=base/);
  assert.doesNotMatch(app, /\b(?:combatStreamAvailable|recoverCombatStream)\b/);
  const b = browser();
  const count = b.sources.length;
  b.page('pageshow');
  assert.equal(b.sources.length, count, 'page show retains the shared stream without legacy recovery');
  assert.deepEqual(b.stateRequests, []);
});
// G8L-211 P0 W-P0a (PLAN §1.2, T-F011-4): a 429 (account / global viewer limit) carries Retry-After like a 503; the page waits at
// least that long before the next connect instead of reconnecting at once.
test('capacity 429/503 shares one reconnect gate across the 30-second disconnect boundary', async () => {
  for (const status of [429, 503]) for (const floor of [5_000, 30_000]) {
    const b = browser();
    const count = b.sources.length;
    b.source.onerror({ status, retryAfterMs: floor });
    assert.equal(b.c.inspect().locked, true);
    await b.advance(floor - 1);
    assert.equal(b.sources.length, count, `${status}: no connect before Retry-After`);
    await b.advance(floor === 30_000 ? 1 : 2_501); // jitter is capped at 30 s, Retry-After is a lower bound
    assert.equal(b.sources.length, count + 1, `${status}: one connect after Retry-After`);
    assert.deepEqual(b.redirects, [], 'capacity refusal is not a true-disconnect deadline');
    b.sources.at(-1).emit('full', {cid: 7, epoch: 'e1', seq: 1, f: {hp: [4, 10]}});
    assert.equal(b.c.inspect().locked, false);
    await b.advance(30_001);
    assert.deepEqual(b.redirects, []);
  }
});
// G8L-211 P0 W-P0b (PLAN §1.3, F167): Native rejected the SUB (owner table full). The relay sends one reject frame with retryMs
// (5000..10000) and the broker closes the stream; the page closes its side and reconnects through the gated backoff with retryMs as
// the floor (it counts as a drop), instead of waiting on an open stream for a retry nobody sends.
test('a reject frame closes the page stream and the next connect waits for its retryMs', async () => {
  const r = await rig();
  try {
    r.relay.random = () => 0; // retryMs 5000
    const count = r.b.sources.length;
    r.relay.handleReject({ cid: 7, token: 'page.token' });
    assert.equal(r.b.source.readyState, 2, 'the page closed the rejected stream');
    assert.equal(r.b.c.inspect().locked, true, 'the screen is locked while it reconnects');
    assert.equal(r.broker.viewers.size, 0, 'and so did the broker');
    await r.b.advance(4_999);
    assert.equal(r.b.sources.length, count, 'no connect before retryMs');
    await r.b.advance(2_501); // floor 5 s plus at most 50 % jitter
    assert.equal(r.b.sources.length, count + 1, 'one connect after it');
    assert.deepEqual(r.transport.calls.filter(([verb]) => verb === 'SUB'), [['SUB', 7, 'page.token']], 'the relay sent no second SUB');
  } finally { r.close(); }
});
test('the page hands its one stream to the service panels: native:state on every accepted frame, native:reenter once per drop', async () => {
  const b = browser(), h = sharedRig(b), heard = [];
  b.c.CustomEvent = class { constructor(type, {detail} = {}) { this.type = type; this.detail = detail; } };
  b.c.dispatchEvent = event => heard.push(event);
  const types = () => heard.splice(0).map(event => event.type);
  try {
    h.connect(b); h.full(1);
    assert.equal(heard[0].detail, b.c.inspect().state, 'the panel gets the state the page shows');
    assert.deepEqual(types(), ['native:state'], 'the first full is no reconnect');
    b.source.onerror({}); await b.advance(1000); h.connect(b);
    assert.deepEqual(types(), [], 'nothing is vouched for before the new full');
    h.full(2);
    assert.deepEqual(types(), ['native:state', 'native:reenter']);
    h.full(3);
    assert.deepEqual(types(), ['native:state'], 'one drop is told once');
  } finally {h.close();}
});
