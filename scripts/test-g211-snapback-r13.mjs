// G8L-211 r13: after an explicit degrade (no Native full) the client keeps the last data, shows a separate notice and
// resubscribes with backoff (1 s doubling to 30 s, +0..50% jitter, visible tabs only) instead of polling /api/state;
// the server sends one full when Native returns, then only deltas, and counts degrades.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const of = (response, ...names) => response.writes.filter((chunk) => names.includes(eventOf(chunk))).map(dataOf);
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });
const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
const bodyFor = (cid, v) => ({ character: { charId: cid, name: `c${cid}`, baseLevel: v.level, x: 4, y: 5, hp: 1 }, derived: { playerX: 4, playerY: 5, updatedAt: 1 }, kills: v.kills, inventory: [] });

async function rig(characters = [7]) {
  const state = { now: 1_000_000 };
  const clock = () => state.now;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const values = new Map(characters.map((cid) => [cid, { kills: 1, level: 50 }]));
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 200, maximumViewers: 1000,
    loadState: async (viewer) => ({ status: 200, body: bodyFor(viewer.characterId, values.get(viewer.characterId)) }),
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const responses = new Map();
  for (const cid of characters) {
    const response = fakeResponse();
    responses.set(cid, response);
    broker.subscribe({ response, accountId: cid, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
  }
  const advance = async (ms) => { state.now += ms; await broker.tick(); await sleep(30); };
  return { broker, transport, values, responses, state, advance, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('server: Native arrives after healthy waiting: exactly one full, then only deltas/patches; zero degrades', { timeout: 120_000 }, async () => {
  const r = await rig([7, 8]);
  for (let second = 0; second < 120; second += 1) await r.advance(1000);
  assert.equal(Object.hasOwn(r.broker.metrics, 'degraded'), false, 'server degradation counter is retired');
  assert.equal(of(r.responses.get(7), 'degraded').length, 0);
  r.transport.emit(full(2, MIRROR, 'e1', 7));
  await sleep(60);
  for (let second = 0; second < 5; second += 1) await r.advance(1000);
  r.values.set(7, { kills: 2, level: 50 });
  r.transport.emit({ v: 1, t: 'delta', cid: 7, epoch: 'e1', seq: 3, ts: 1, u: 'imm', r: 'X', f: { hp: [9, 10] } });
  for (let second = 0; second < 30; second += 1) await r.advance(1000);
  const response = r.responses.get(7);
  assert.equal(of(response, 'full').length, 1, 'exactly one full after the recovery');
  assert.ok(of(response, 'delta').length >= 1);
  assert.equal(of(r.responses.get(8), 'full').length, 0, 'the other character was not touched');
  assert.equal(Object.hasOwn(r.broker.metrics, 'degraded'), false, 'a late full cannot recreate the retired counter');
  r.close();
});

test('server: heartbeat proves hub liveness without a baseline, but real hub loss still degrades', { timeout: 10_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 1_000_000, reads = 0;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now });
  transport.up(true);
  const response = fakeResponse();
  const broker = new StateSseBroker({ relay, clock: () => now, heartbeatMs: 1000, changeCheckMs: 600_000,
    loadState: async () => { reads += 1; return { status: 200, body: { character: { charId: 7 } } }; }, log() {} });
  broker.applySettings({ delta: true });
  broker.subscribe({ response, accountId: 7, characterId: 7, token: 'tok-7-aaaaaa', optIn: true });
  try {
    now += 601_000;
    await broker.tick();
    t.mock.timers.tick(1000);
    assert.deepEqual(of(response, 'heartbeat'), [{ timestamp: now }], 'no baseline seq/epoch is claimed');
    assert.equal(of(response, 'degraded').length, 0);
    assert.equal(of(response, 'full').length, 0, 'hub health does not invent a full');
    assert.equal(reads, 0, 'waiting never reads state');
    assert.equal(transport.snapshots.length, 1, 'only the initial connect SNAP');
    transport.up(false);
    await broker.tick();
    assert.equal(of(response, 'degraded').length, 0, 'hub failure is transport loss, not a server world event');
    t.mock.timers.tick(1000);
    assert.equal(of(response, 'heartbeat').length, 1, 'a dead hub cannot renew transport health');
    transport.up(true);
    await broker.tick();
    t.mock.timers.tick(1000);
    assert.equal(of(response, 'heartbeat').length, 2, 'healthy hub can vouch again while its re-SUB full is pending');
    transport.emit(full(1, MIRROR));
    assert.equal(of(response, 'full').length, 1, 'late baseline takes over normally');
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); }
});

// ---- client ----
const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: deltaContext, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});
const appSource = playerPageSource({ 'app.js': process.env.G211_APP_JS && new URL(process.env.G211_APP_JS, import.meta.url) });
const seeded = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

function resubscriber({ random, visible = { now: true }, clock = { now: 0 } } = {}) {
  const timers = [];
  const reopened = [];
  let id = 0;
  const r = deltaContext.StateDelta.createResubscriber({
    reopen: () => reopened.push(1), isVisible: () => visible.now, random, now: () => clock.now,
    setTimer: (fn, ms) => { const t = { id: ++id, fn, ms }; timers.push(t); return t.id; },
    clearTimer: (tid) => { const t = timers.find((x) => x.id === tid); if (t) t.cleared = true; },
  });
  const fire = () => { const t = timers.filter((x) => !x.cleared && !x.fired).at(-1); if (t) { t.fired = true; t.fn(); } return t; };
  return { r, timers, reopened, fire, visible };
}

test('client: the first resubscribe is immediate (0..100 ms), then the backoff starts at 1 s, doubles, caps at 30 s, jitter 0..50%', () => {
  const clock = { now: 0 };
  const zero = resubscriber({ random: () => 0, clock });
  const delays = [];
  for (let i = 0; i < 9; i += 1) { zero.r.start(); delays.push(zero.timers.at(-1).ms); }
  assert.deepEqual(delays, [0, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  const seededRun = resubscriber({ random: seeded(42) });
  for (let i = 0; i < 40; i += 1) {
    seededRun.r.start();
    const ms = seededRun.timers.at(-1).ms;
    if (i === 0) { assert.ok(ms >= 0 && ms <= 100, `attempt 0: ${ms} within [0, 100]`); continue; }
    const base = Math.min(30_000, 1000 * 2 ** (i - 1));
    assert.ok(ms >= base && ms <= base * 1.5, `attempt ${i}: ${ms} within [${base}, ${base * 1.5}]`);
  }
  assert.ok(new Set(seededRun.timers.map((t) => t.ms)).size > 5, 'the jitter varies');
  zero.r.reset(); zero.r.start();
  // G8L-211 P0 F011: a full no longer resets the backoff; a connection that drops within 10 s goes on with it (here the cap).
  assert.equal(zero.timers.at(-1).ms, 30000, 'a full does not reset the backoff; a connection that drops within 10 s goes on with it');
  zero.r.reset(); clock.now += 10_000; zero.r.start();
  assert.equal(zero.timers.at(-1).ms, 0, 'after 10 s up the next drop is immediate again');
});

test('client: a hidden tab does not retry; it resumes with a fresh short delay when visible', () => {
  const h = resubscriber({ random: () => 0 });
  h.r.start(); h.fire(); h.r.start(); h.fire(); h.r.start();
  assert.equal(h.timers.at(-1).ms, 2000);
  const before = h.timers.length;
  h.visible.now = false;
  h.r.hidden();
  assert.equal(h.timers.at(-1).cleared, true, 'the pending retry is cancelled');
  const reopenedBefore = h.reopened.length;
  h.fire();
  assert.equal(h.reopened.length, reopenedBefore, 'no retry while hidden');
  assert.equal(h.timers.length, before);
  h.r.start(); // a degrade that arrives while hidden only waits
  assert.equal(h.timers.length, before);
  h.visible.now = true;
  h.r.visible();
  assert.equal(h.timers.at(-1).ms, 0, 'fresh immediate try');
  h.fire();
  assert.equal(h.reopened.length, reopenedBefore + 1);
  // a timer that fires after the tab became hidden does nothing and waits for visible
  h.r.start();
  h.visible.now = false;
  h.timers.at(-1).fn();
  assert.equal(h.reopened.length, reopenedBefore + 1);
  h.visible.now = true; h.r.visible();
  assert.equal(h.timers.at(-1).ms, 0);
});

function appFixture() {
  const elements = new Map();
  const el = (selector) => {
    if (!elements.has(selector)) {
      const classes = new Set(['hidden']);
      elements.set(selector, { textContent: '', classes, classList: { contains: (n) => classes.has(n), toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)) }, focus() {}, addEventListener() {} });
    }
    return elements.get(selector);
  };
  el('#status').textContent = '待機中';
  el('#game').classes.clear();
  const streams = [], timers = [], refreshes = [];
  const clock = { now: 1_000_000 };
  const document = { visibilityState: 'visible', hidden: false, addEventListener() {} };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", settlePushedStateWaiters(){},
    Date: { now: () => clock.now }, authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE' }, currentWebInterest: () => 'COMBAT_PAGE', document,
    performance, setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: (fn) => { c.intervalFn = fn; return 1; }, clearInterval() {},
    $: el, refresh: (arg) => refreshes.push(arg), fillInventoryMetadata: () => {}, restartPositionPolling() {}, policyForInterest: () => ({ statePollMs: 5000 }),
    EventSource: class { constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; streams.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } close() { this.closed = true; } },
    crypto: { randomUUID: () => 'tok' }, URL, encodeURIComponent, StateDelta: deltaContext.StateDelta,
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamRetryMs: 2000, stateStreamRetryTimer: null, stateStreamHeartbeatMs: 15_000, streamWatchdog: null,
    stateStreamSession: deltaContext.StateDelta.createStreamSession(() => 'tok'), lastState: { character: { charId: 7 } },
  });
  c.stateDeltaClient = deltaContext.StateDelta.createDeltaClient({ getState: () => c.lastState, apply() {}, fullState() {}, reconnect() {}, flashSupply() {} });
  const slice = (from, to) => appSource.slice(appSource.indexOf(from), appSource.indexOf(to, appSource.indexOf(from) + from.length));
  vm.runInContext(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice('function openStateStream(', 'function setCharacterHeader'), c);
  vm.runInContext('openStateStream()', c);
  const fire = (type, data) => streams.at(-1).listeners[type]?.({ data: JSON.stringify(data), lastEventId: '' });
  return { c, el, streams, timers, refreshes, clock, fire, startPolling: () => vm.runInContext('restartStatePolling()', c) };
}
const FULL = { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } };
const WAITING = { timestamp: 1 };

test('client: a degraded stream triggers zero /api/state polling over a long simulated period', () => {
  const h = appFixture();
  h.startPolling();
  h.fire('full', FULL);
  h.fire('heartbeat', WAITING);
  h.refreshes.length = 0;
  for (let tick = 0; tick < 2000; tick += 1) { h.clock.now += 5000; h.c.intervalFn(); } // ~2.7 hours of poll ticks
  assert.deepEqual(h.refreshes, [], 'the fallback poll never fires while degraded');
});

test('client: degraded keeps the last data and open stream without lock or resubscribe; a full clears waiting', () => {
  const h = appFixture();
  h.fire('full', FULL);
  const first = h.streams.at(-1);
  h.refreshes.length = 0;
  h.fire('heartbeat', WAITING);
  assert.notEqual(first.closed, true, 'the waiting stream remains open');
  assert.equal(h.el('#connectionLock').classes.has('hidden'), true, 'waiting keeps the screen unlocked');
  assert.equal(h.el('#status').textContent, '待機中', 'the AFK label is not touched');
  assert.equal(h.c.lastState.character.charId, 7, 'the last data stays');
  assert.deepEqual(h.refreshes, [], 'nothing cleared or reloaded');
  assert.equal(h.timers.filter(t => t.live && t.ms < 30_000).length, 0, 'waiting never schedules a reconnect');
  const count = h.streams.length;
  h.c.openStateStream();
  assert.equal(h.streams.length, count);
  h.fire('heartbeat', WAITING);
  assert.equal(h.timers.filter(t => t.live).length, 0, 'duplicate healthy waiting arms no failure deadline');
  h.fire('full', {...FULL, seq: FULL.seq + 1});
  assert.equal(h.el('#connectionLock').classes.has('hidden'), true);
  assert.equal(h.timers.filter(t => t.live).length, 0, 'late full cancels waiting');
  h.fire('heartbeat', WAITING);
  assert.equal(h.timers.filter(t => t.live && t.ms === 30_000).length, 0, 'a healthy episode never gets a failure deadline');
});
