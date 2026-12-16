import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211 r14b: Codex r6 review items (logic F1-F10, perf F1-F7) and the PM rulings.
//  S1 overlapping hints (R3)            S2 wake reads: V2 = that character, pool-bounded, no viewer scaling (D3/F2)
//  S3 no 5 s hub-failure reload (D1/F3/R5) S4 cold reload: unchanged -> zero frames, 30 s gate (TRANSITIONAL, kept)
//  S5 stale wake read (F5)              S6 patch removals (F6)             S7 full on resubscribe (F1)
//  C1 backoff incl. jitter <= 30 s (F8/Rb)  C2 hidden tab (F7/F5)           C3 unlock only on a valid Native full (F2/F4)
//  D6 real on-screen latency in headless Chrome (state label, HP, zeny, item count) against an in-process SSE server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { captureBrowserTree, reapBrowserTree } from '../ops/ro-stack/krm-browser-process-tree.mjs';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, delta, full } from './g211-notify-fixtures.mjs';

const sse = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const { StateSseBroker } = sse;
const deltaPath = new URL(process.env.G211_STATE_DELTA ?? '../ops/ro-stack/dashboard/state-delta.js', import.meta.url);
const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
vm.runInNewContext(readFileSync(deltaPath, 'utf8'), deltaContext);
const viewPath = new URL('../ops/ro-stack/dashboard/state-delta-view.js', import.meta.url);
vm.runInNewContext(readFileSync(viewPath, 'utf8'), deltaContext);
const StateDelta = deltaContext.StateDelta;
const appSource = readFileSync(new URL(process.env.G211_APP_JS ?? '../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const slice = (from, to) => {
  const start = appSource.indexOf(from);
  assert.ok(start >= 0, `app.js has ${from}`);
  const end = appSource.indexOf(to, start + from.length);
  assert.ok(end > start, `app.js has ${to}`);
  return appSource.slice(start, end);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const of = (response, ...names) => response.writes.filter((chunk) => names.includes(eventOf(chunk)));
const MIRROR = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';

// ---- server rig: real broker + relay with a fake hub transport; the clock is injectable ----------------------------------
async function rig(characters, { delay = { ms: 0 }, bodyOf = null, brokerOptions = {}, viewersPerCharacter = 1, settleMs = 5, mirror = true } = {}) {
  const state = { now: 1_000_000 };
  const clock = () => state.now;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const reads = new Map(), values = new Map(characters.map((cid) => [cid, { kills: 1 }]));
  let activeReads = 0, peakReads = 0;
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200, maximumViewers: 5000, maximumConcurrentLoads: 8,
    loadState: async (viewer) => {
      const cid = viewer.characterId;
      reads.set(cid, (reads.get(cid) ?? 0) + 1);
      const body = bodyOf ? bodyOf(cid, values.get(cid)) : { character: { charId: cid }, kills: values.get(cid).kills };
      activeReads += 1; peakReads = Math.max(peakReads, activeReads);
      const wait = typeof delay.ms === 'function' ? delay.ms(reads.get(cid)) : delay.ms;
      try { if (wait) await sleep(wait); } finally { activeReads -= 1; }
      return { status: 200, body };
    },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    log: () => {},
    ...brokerOptions,
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const responses = new Map();
  let accountId = 0;
  for (const cid of characters) {
    for (let v = 0; v < viewersPerCharacter; v += 1) {
      const response = fakeResponse();
      if (v === 0) responses.set(cid, response);
      accountId += 1;
      broker.subscribe({ response, accountId, characterId: cid, optIn: viewersPerCharacter === 1, token: `tok-${cid}-${v}-aaaaaa` });
    }
    if (mirror) transport.emit(full(1, MIRROR, 'e1', cid));
  }
  state.now += 1500; await broker.tick();
  for (let i = 0; mirror && i < 2000 && ([...broker.viewers].some((viewer) => !viewer.body || viewer.dirty || viewer.computing) || broker.activeLoads); i += 1) await sleep(settleMs);
  state.now += 1500;
  const sum = () => [...reads.values()].reduce((a, b) => a + b, 0);
  return { broker, transport, relay, reads, values, responses, state, sum, peak: () => peakReads, resetPeak: () => { peakReads = 0; }, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

// ---- S1: overlapping hints (R3) ----------------------------------------------------------------------------------------
test('S1 [R3]: A ends, then a late identity-less wake shows A\'s change: only the anonymous hint is spent, B\'s survives and still wakes', async () => {
  const r = await rig([1]);
  let n = 0;
  r.broker.loadState = async (viewer) => { r.reads.set(1, (r.reads.get(1) ?? 0) + 1); return { status: 200, body: { character: { charId: viewer.characterId }, kills: (n += 1) + 1000 } }; };
  r.broker.expectWake(1, 'cmd-A');
  r.broker.expectWake(1, 'cmd-B');
  r.broker.clearWake(1, 'cmd-A'); // A reached its terminal status; its result datagram arrives later
  const before = r.reads.get(1) ?? 0;
  r.broker.wake();
  await sleep(60);
  assert.equal((r.reads.get(1) ?? 0) - before, 1, 'the late wake reads once');
  r.state.now += 1500;
  r.broker.wake(); // B's own result datagram
  await sleep(60);
  assert.equal((r.reads.get(1) ?? 0) - before, 2, 'B\'s hint was not deleted by A\'s change: its wake still reads');
  r.broker.clearWake(1, 'cmd-B');
  r.state.now += 3000;
  r.broker.wake();
  await sleep(60);
  assert.equal((r.reads.get(1) ?? 0) - before, 2, 'B ended by its own clearWake');
  r.close();
});

// ---- S2: wake read volume (D3 / F2) ---------------------------------------------------------------------------------------
test('S2 [D3]: wakeLoadLimit follows the DB pool (size minus headroom), never a fixed 64-way fan-out', () => {
  assert.equal(sse.wakeLoadLimit(8), 5);
  assert.equal(sse.wakeLoadLimit(16), 13);
  assert.equal(sse.wakeLoadLimit(99), 13, 'the pool itself is capped at 16');
  assert.equal(sse.wakeLoadLimit(4), 1);
  assert.equal(sse.wakeLoadLimit(undefined), 5);
  assert.equal(sse.wakeLoadLimit('x'), 5);
  assert.ok(sse.MAXIMUM_WAKE_LOADS < 16, `default ${sse.MAXIMUM_WAKE_LOADS}`);
});

test('S2 [D3]: 512 viewed characters: an identified (V2) wake reads that character only, in < 1 s with 300 ms reads', { timeout: 60_000 }, async () => {
  const delay = { ms: 0 };
  const r = await rig(Array.from({ length: 512 }, (_, i) => i + 1), { delay });
  assert.equal(r.broker.viewers.size, 512);
  delay.ms = 300;
  r.values.set(77, { kills: 9 });
  const base = r.sum();
  const response = r.responses.get(77), mark = response.writes.length;
  r.broker.expectWake(77, 'cmd-77');
  const t0 = Date.now();
  wakeForAction(r.broker, 77);
  while (!of({ writes: response.writes.slice(mark) }, 'patch').length && Date.now() - t0 < 3000) await sleep(5);
  const ms = Date.now() - t0;
  console.log('R14B V2 wake, 512 characters, 300 ms read:', ms, 'ms; reads', r.sum() - base);
  assert.equal(r.sum() - base, 1, 'one read for one woken character, none for the other 511');
  assert.ok(ms < 1000, `single V2 wake took ${ms} ms`);
  // a V2 wake for a character nobody has hinted still only touches that character
  const before = r.sum();
  wakeForAction(r.broker, 400);
  await sleep(500);
  assert.equal(r.sum() - before, 1);
  r.close();
});

test('S2 [D3]: reads == characters actually woken: 10 woken -> 10 reads; repeated wakes coalesce; bare wake without hints reads nothing', { timeout: 60_000 }, async () => {
  const delay = { ms: 0 };
  const r = await rig(Array.from({ length: 512 }, (_, i) => i + 1), { delay });
  delay.ms = 20;
  let base = r.sum();
  for (let cid = 1; cid <= 10; cid += 1) wakeForAction(r.broker, cid);
  await sleep(500);
  assert.equal(r.sum() - base, 10, 'ten woken characters, ten reads');
  r.state.now += 1500;
  base = r.sum();
  r.broker.wake();
  await sleep(100);
  assert.equal(r.sum() - base, 0, 'a bare wake with no hints reads nothing (512 viewers are irrelevant)');
  r.state.now += 1500;
  wakeForAction(r.broker, 5);
  wakeForAction(r.broker, 5);
  wakeForAction(r.broker, 5);
  await sleep(300);
  assert.ok(r.sum() - base <= 2, `repeated wakes of one character are coalesced (${r.sum() - base})`);
  r.close();
});

test('S2 [D3]: one woken character is one read regardless of the other viewers', async () => {
  const state = { now: 1_000_000 };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => state.now });
  transport.up(true);
  let reads = 0;
  const broker = new StateSseBroker({ relay, clock: () => state.now, heartbeatMs: 600_000, changeCheckMs: 600_000, log: () => {}, loadState: async (viewer) => { reads += 1; await sleep(5); return { status: 200, body: { character: { charId: viewer.characterId }, kills: reads } }; } });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = fakeResponse();
  broker.subscribe({ response, accountId: 1, characterId: 3, optIn: true, token: 'tok-3-aaaaaa' });
  transport.emit(full(1, MIRROR, 'e1', 3));
  state.now += 1500; await broker.tick(); await sleep(60);
  state.now += 1500;
  const before = reads;
  wakeForAction(broker, 3);
  await sleep(60);
  assert.equal(reads - before, 1);
  for (const viewer of [...broker.viewers]) broker.close(viewer);
});

test('S2 [D3]: wake reads never exceed the pool-bound concurrency (40 woken characters, 100 ms reads)', { timeout: 30_000 }, async () => {
  const delay = { ms: 0 };
  const r = await rig(Array.from({ length: 40 }, (_, i) => i + 1), { delay });
  delay.ms = 100;
  const base = r.sum();
  const limit = sse.wakeLoadLimit();
  let peak = 0;
  const sampler = setInterval(() => { peak = Math.max(peak, r.broker.activeWakeLoads); }, 2);
  for (let cid = 1; cid <= 40; cid += 1) wakeForAction(r.broker, cid);
  await sleep(1200);
  clearInterval(sampler);
  assert.equal(r.sum() - base, 40, 'every woken character read once');
  assert.ok(peak >= 2 && peak <= limit, `peak concurrent wake reads ${peak} within 2..${limit}`);
  r.close();
});

// ---- S3: no 5 s hub-failure reload (D1 / F3 / R5) -------------------------------------------------------------------------
test('S3 [D1/R5]: hub down for 10 minutes: a pushed viewer is never re-read periodically (zero /api/state reads), a legacy viewer is not re-read on a timer either (r14d: the 5 s reread is removed)', async () => {
  const r = await rig([1]);
  const before = r.sum();
  r.transport.up(false);
  for (let i = 0; i < 120; i += 1) { r.state.now += 5000; await r.broker.tick(); }
  await sleep(30);
  assert.equal(r.sum() - before, 0, 'no periodic read of a pushed viewer while the hub is down');
  r.close();
  const legacy = await rig([2]);
  legacy.broker.applySettings({ delta: false });
  const base = legacy.sum();
  for (let i = 0; i < 24; i += 1) { legacy.state.now += 6000; await legacy.broker.tick(); await sleep(2); }
  assert.equal(legacy.sum() - base, 0, 'a legacy viewer (rollout flag off) gets no timed reread when nothing changed');
  legacy.close();
});

test('S3 [R5]: no Native mirror: bounded full retries, one explicit degrade, then silence (no reads for 10 minutes); fallback frames are marked', async () => {
  const r = await rig([7], { mirror: false, brokerOptions: { minimumLoadIntervalMs: 0, fullWaitMs: 1500 } });
  for (let s = 0; s < 600; s += 1) { r.state.now += 1000; await r.broker.tick(); await sleep(2); }
  const reads = r.reads.get(7) ?? 0;
  assert.ok(reads <= 8, `reads ${reads} are bounded`);
  assert.equal(of(r.responses.get(7), 'degraded').length, 0);
  const states = of(r.responses.get(7), 'state');
  assert.ok(states.every((chunk) => chunk.includes('id: fallback')), 'every API fallback frame is marked so the page never unlocks on it');
  const after = r.reads.get(7);
  for (let s = 0; s < 120; s += 1) { r.state.now += 5000; await r.broker.tick(); }
  await sleep(30);
  assert.equal(r.reads.get(7), after, 'no reads after the degrade');
  r.close();
});

test('S3: the polling check allows no TRANSITIONAL reread and no periodic reread at all (r14d)', async () => {
  const check = await import('./check-no-state-polling.mjs');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = check.scanAll(root);
  assert.deepEqual(check.checkAll(result), []);
  assert.equal(result.server.filter((line) => line.startsWith('server-transitional::')).length, 0);
  assert.equal(result.server.filter((line) => /^server-(?:periodic-)?reread::/.test(line)).length, 0);
  const source = readFileSync(new URL(process.env.G211_STATE_SSE_FILE ?? '../ops/ro-stack/state-sse.mjs', import.meta.url), 'utf8');
  assert.ok(!/viewer\.delta && this\.relay\?\.healthy\)\s*&&\s*now - viewer\.lastLoadAt/.test(source), 'the hub-failure periodic reload is removed');
  assert.ok(!/setInterval\([^)]*loadState/.test(source));
});


// ---- S5: a stale wake read never overwrites a newer body (F5) -----------------------------------------------------------
test('S5 [F5]: a wake read that straddles a newer full/body is dropped without re-reading; its older value is never sent', async () => {
  const r = await rig([7], { delay: { ms: (n) => (n === 3 ? 300 : 10) } });
  wakeForAction(r.broker, 7); await sleep(30); r.state.now += 1500; // prior explicit action, not a connect read
  const response = r.responses.get(7), mark = response.writes.length;
  const stale = r.reads.get(7) ?? 0; // reads so far; the next one is #(stale + 1)
  r.broker.loadState = (() => { const inner = r.broker.loadState; let calls = 0; return async (viewer) => { calls += 1; const mine = calls; const value = r.values.get(7).kills; await sleep(mine === 1 ? 300 : 10); return { status: 200, body: { character: { charId: viewer.characterId }, kills: mine === 1 ? 5 : value } }; }; })();
  r.values.set(7, { kills: 9 });
  r.broker.expectWake(7, 'cmd');
  wakeForAction(r.broker, 7); // read #1 is slow and will say kills 5 (older)
  await sleep(50);
  r.transport.emit(full(2, { ...MIRROR, hp: [8, 10] }, 'e1', 7)); // a newer Native full + its body read (kills 9)
  await sleep(500);
  const sent = r.responses.get(7).writes.slice(mark).map((chunk) => chunk);
  assert.ok(!sent.some((chunk) => /"kills":5\b/.test(chunk)), 'the older wake result (kills 5) was never sent');
  assert.equal(r.broker.metrics.staleWakeReads, 1, 'the stale read was dropped');
  assert.equal(r.broker.viewers.values().next().value.body.kills, 1, 'cold fields keep the prior body until a pushed update or explicit action');
  r.close();
});

// ---- S6: patch removals (F6) ----------------------------------------------------------------------------------------
test('S6 [F6]: a field that disappears from the re-read body is named in the patch `del` and the client deletes it', async () => {
  const bodies = { with: { character: { charId: 7, name: 'A' }, derived: { npcDialog: { text: 'hi' }, shop: 1, playerX: 4 }, kills: 1, questRuntime: { q: 1 }, grindTarget: 'x' } };
  bodies.without = { character: { charId: 7, name: 'A' }, derived: { shop: 1, playerX: 4 }, kills: 1, grindTarget: 'x' };
  let current = bodies.with;
  const r = await rig([7], { bodyOf: () => structuredClone(current) });
  wakeForAction(r.broker, 7); await sleep(30); r.state.now += 1500; // establish prior action projection
  const response = r.responses.get(7), mark = response.writes.length;
  current = bodies.without;
  wakeForAction(r.broker, 7);
  await sleep(80);
  const patches = of({ writes: response.writes.slice(mark) }, 'patch').map(dataOf);
  assert.equal(patches.length, 1, 'one patch');
  assert.deepEqual(patches[0].del?.map((path) => path.join('.')).sort(), ['derived.npcDialog', 'questRuntime']);
  assert.ok(!('npcDialog' in (patches[0].s.derived ?? {})));
  // the page: baseline full, then the patch -> removed paths reach apply and the merge deletes them
  const applied = [];
  const client = StateDelta.createDeltaClient({ getState: () => null, apply: (partial) => applied.push(partial), fullState() {}, reconnect() {}, flashSupply() {} });
  assert.equal(client.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } }), 'full');
  applied.length = 0;
  assert.equal(client.handle('patch', patches[0]), 'patch');
  const state = { derived: { npcDialog: { text: 'hi' }, shop: 1 }, questRuntime: { q: 1 }, kills: 1 };
  StateDelta.removePaths(state, applied[0].removed);
  assert.deepEqual(state, { derived: { shop: 1 }, kills: 1 });
  r.close();
});

test('S6 [F6]: removals of Native-owned fields and hostile paths are dropped by the client; a removal-only patch is still applied', () => {
  const applied = [];
  const client = StateDelta.createDeltaClient({ getState: () => null, apply: (partial) => applied.push(partial), fullState() {}, reconnect() {}, flashSupply() {} });
  client.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM', hp: [10, 10], zeny: 5 } });
  applied.length = 0;
  assert.equal(client.handle('patch', { cid: 7, s: {}, del: [['character', 'hp'], ['derived', 'zeny'], ['__proto__', 'x'], ['character'], ['derived', '__proto__'], ['derived', 'npcDialog'], 'x', ['a', 'b', 'c']] }), 'patch');
  assert.deepEqual(applied[0].removed, [['derived', 'npcDialog']]);
  assert.equal(client.handle('patch', { cid: 7, s: {}, del: [['character', 'hp']] }), 'ignored', 'nothing left to apply');
  const target = { derived: { a: 1 } };
  StateDelta.removePaths(target, [['derived', 'a'], ['gone']]);
  assert.deepEqual(target, { derived: {} });
});

// ---- S7: a resubscribe always gets a Native full (F1) --------------------------------------------------------------------
test('S7 [F1]: a resubscribe with the same token and a covered Last-Event-ID gets a full when it asks for one (a bare replay would only send a heartbeat)', async () => {
  const r = await rig([7]);
  const resumeAs = (forceFull) => {
    const response = fakeResponse();
    r.broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-7-0-aaaaaa', resume: true, lastEventId: 'e1:1', lastCid: 7, forceFull });
    return response;
  };
  const plain = resumeAs(false);
  assert.equal(of(plain, 'full').length, 0, 'control: a covered replay sends no full');
  assert.ok(of(plain, 'heartbeat').length >= 1);
  await sleep(20);
  const snapshots = r.transport.snapshots.length;
  const forced = resumeAs(true);
  assert.equal(of(forced, 'full').length, 0, 'no full put together by the web');
  assert.equal(r.transport.snapshots.length, snapshots + 1, 'one SNAP asks Native for the requested full');
  r.transport.emit(full(2, MIRROR));
  await sleep(20);
  assert.ok(of(forced, 'full').length >= 1, 'forced: a full is sent');
  assert.equal(dataOf(of(forced, 'full')[0]).cid, 7);
  assert.equal(dataOf(of(forced, 'full')[0]).reason, 'resubscribe');
  r.close();
});

// ---- client fixture (vm) ---------------------------------------------------------------------------------------------
function node(name) {
  return { tagName: name, inert: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
}
function fixture() {
  const elements = new Map();
  const el = (selector) => {
    if (!elements.has(selector)) {
      const classes = new Set(['hidden']);
      const e = { textContent: '', dataset: {}, inert: false, classes, classList: { contains: (n) => classes.has(n), toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)) }, focus() {}, addEventListener() {}, contains: (t) => t === e };
      elements.set(selector, e);
    }
    return elements.get(selector);
  };
  el('#game').classes.clear();
  const streams = [], timers = [], refreshes = [], handlers = {}, assigned = [];
  const document = { visibilityState: 'visible', hidden: false, body: { children: [node('SECTION'), el('#connectionLock')] }, addEventListener(type, fn) { (handlers[type] ??= []).push(fn); } };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, setAfkStatus() {}, webViewerId: "fixture-viewer", settlePushedStateWaiters(){},
    Date, authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE' }, currentWebInterest: () => 'COMBAT_PAGE', document,
    location: { assign: (url) => assigned.push(url) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: () => 1, clearInterval() {}, $: el, refresh: (arg) => { refreshes.push(arg); return Promise.resolve(true); }, fillInventoryMetadata() {}, restartPositionPolling() {}, policyForInterest: () => ({ statePollMs: 5000 }),
    EventSource: class { constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; streams.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } close() { this.closed = true; this.readyState = 2; } },
    crypto: { randomUUID: () => 'tok' }, URL, encodeURIComponent, StateDelta,
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamHeartbeatMs: 15_000, streamWatchdog: null,
    stateStreamSession: StateDelta.createStreamSession(() => 'tok'), lastState: { character: { charId: 7 } }, connectionLock: null,
  });
  c.stateDeltaClient = StateDelta.createDeltaClient({ getState: () => c.lastState, apply() {}, fullState() {}, reconnect: (id) => c.reopenStateStream(id), flashSupply() {} });
  vm.runInContext(slice('// Belt for the inert root', 'function stateStreamHealthy()'), c);
  vm.runInContext(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice('function reopenStateStream(', '// Opt-in per-hop trace'), c);
  vm.runInContext(slice('function openStateStream(', 'function setCharacterHeader'), c);
  vm.runInContext('openStateStream()', c);
  const setVisible = (visible) => {
    document.hidden = !visible; document.visibilityState = visible ? 'visible' : 'hidden';
    for (const fn of handlers.visibilitychange ?? []) fn();
  };
  const fire = (type, data, lastEventId = '') => streams.at(-1).listeners[type]?.({ data: typeof data === 'string' ? data : JSON.stringify(data), lastEventId });
  return { c, el, streams, timers, refreshes, assigned, fire, setVisible, live: () => timers.filter((t) => t.live), deadline: () => timers.filter((t) => t.live && t.ms === 30_000) };
}
const FULL = { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 5, f: { phase: 'AUTO_FARM' } };
const locked = (h) => !h.el('#connectionLock').classes.has('hidden');

// ---- C1: backoff including jitter is capped at 30 s (F8 / Rb) -----------------------------------------------------------------
test('C1 [Rb]: the whole reconnect wait, jitter included, never exceeds 30 s (random = 0.99 and 0), and reaches exactly 30 s', () => {
  for (const random of [0.99, 0.5, 0]) {
    const delays = [];
    const timers = [];
    const sub = StateDelta.createResubscriber({ reopen() {}, isVisible: () => true, random: () => random, setTimer: (fn, ms) => { timers.push(ms); return timers.length; }, clearTimer() {} });
    sub.start();
    for (let i = 0; i < 12; i += 1) { delays.push(timers.at(-1)); sub.start(); }
    assert.ok(delays.every((ms) => ms <= 30_000), `random ${random}: ${delays.join(',')}`);
    // start() resets the arm but keeps the attempt counter only through arm(); run the real doubling sequence
  }
  const timers = [];
  let fire = null;
  const sub = StateDelta.createResubscriber({ reopen() {}, isVisible: () => true, random: () => 0.99, setTimer: (fn, ms) => { timers.push(ms); fire = fn; return timers.length; }, clearTimer() {} });
  sub.start();
  for (let i = 0; i < 9; i += 1) { fire(); sub.start(); }
  assert.deepEqual(timers.slice(0, 6), [99, 1495, 2990, 5980, 11960, 23920], 'jitter still spreads the early attempts');
  assert.ok(timers.every((ms) => ms <= 30_000), `max ${Math.max(...timers)}`);
  assert.equal(Math.max(...timers), 30_000);
});

// ---- C2: hidden tab (F7 / F5) -------------------------------------------------------------------------------------------------
test('C2 [F7]: a resync / gap / epoch event while the tab is hidden does not reconnect; returning reconnects once; a full unlocks', () => {
  for (const event of [
    () => ['resync', { v: 1, t: 'resync', cid: 7, epoch: 'e1', expected: 6, got: 9, reason: 'gap' }],
    () => ['delta', { v: 1, t: 'delta', cid: 7, epoch: 'e1', seq: 99, f: {} }],
    () => ['delta', { v: 1, t: 'delta', cid: 7, epoch: 'other', seq: 6, f: {} }],
    () => ['heartbeat', { v: 1, t: 'heartbeat', epoch: 'e1', seq: 99 }],
  ]) {
    const h = fixture();
    h.fire('full', FULL);
    h.setVisible(false);
    const before = h.streams.length;
    h.fire(...event());
    assert.equal(h.streams.length, before, 'no EventSource is created while hidden');
    assert.equal(locked(h), true, 'locked while the stream is gone');
    assert.equal(h.deadline().length, 0, 'the 30 s timer does not run while hidden');
    assert.equal(h.live().length, 0, 'nothing scheduled');
    assert.deepEqual(h.refreshes.filter((r) => r.pushed === undefined), [], 'zero /api/state');
    for (const t of h.timers.filter((x) => x.live)) t.fn();
    assert.deepEqual(h.assigned, []);
    h.setVisible(true);
    assert.equal(h.streams.length, before + 1, 'exactly one immediate reconnect on return');
    assert.ok(h.streams.at(-1).url.includes('full=1'));
    h.fire('full', { ...FULL, seq: 6 });
    assert.equal(locked(h), false);
  }
});

test('C2 [F7]: a degraded / gone event while hidden does not reconnect either', () => {
  for (const type of ['heartbeat', 'gone']) {
    const h = fixture();
    h.fire('full', FULL);
    h.setVisible(false);
    const before = h.streams.length;
    h.fire(type, type === 'gone' ? { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 6 } : { timestamp: 1 });
    assert.equal(h.streams.length, before);
    assert.equal(h.live().length, 0, 'healthy waiting has no deadline; gone has no hidden retry');
    h.setVisible(true);
    assert.equal(h.streams.length, before, 'PK-W3: shown again on the same transport (waiting and gone alike), no reopen');
    assert.notEqual(h.streams.at(-1).closed, true, 'PK-W3: hidden never closed it');
  }
});

test('C2 [verify D1]: a reconnect that was still pending when the tab went away is replaced by one immediate try with a fresh 30 s deadline', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  h.timers.at(-1).fn(); // the backoff fires: an EventSource is pending (no event yet)
  const pending = h.streams.at(-1);
  h.setVisible(false);
  assert.equal(h.deadline().length, 0);
  const before = h.streams.length;
  h.setVisible(true);
  assert.equal(h.streams.length, before + 1, 'exactly one new stream (not two)');
  assert.equal(pending.closed, true, 'the pending one is closed');
  assert.equal(h.deadline().length, 1, 'a fresh 30 s deadline runs');
  h.streams.at(-1).onerror();
  assert.equal(h.deadline().length, 1, 'restarted at the failure');
  h.deadline()[0].fn();
  assert.deepEqual(h.assigned, ['/?disconnected=1']);
});

// ---- C3: unlock only on a valid Native full (F2 / F4 / Rd) ------------------------------------------------------------------
test('C3 [Rd]: only a valid Native full unlocks: an API fallback state, an unparseable full, an ignored full and a duplicate full all stay locked', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  assert.equal(locked(h), true);
  h.streams.at(-1).onerror?.call;
  // reconnect (the retry timer), new stream
  h.timers.at(-1).fn();
  assert.ok(h.streams.at(-1).url.includes('full=1'), 'a locked resubscribe asks for a full');
  const refreshesBefore = h.refreshes.length;
  h.fire('state', { character: { charId: 7 } }, 'fallback');
  assert.equal(locked(h), true, 'fallback state does not unlock');
  assert.equal(h.refreshes.length, refreshesBefore, 'and is not even applied while locked');
  h.fire('full', '{not json');
  assert.equal(locked(h), true, 'unparseable full does not unlock');
  h.fire('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 'x' });
  assert.equal(locked(h), true, 'ignored (invalid) full does not unlock');
  h.fire('full', { ...FULL, seq: 3 });
  assert.equal(locked(h), true, 'a duplicate / older full does not unlock');
  h.fire('heartbeat', { v: 1, t: 'heartbeat' });
  assert.equal(locked(h), true);
  h.fire('full', { ...FULL, seq: 6 });
  assert.equal(locked(h), false, 'a valid full unlocks');
  assert.equal(h.deadline().length, 0);
  assert.deepEqual(h.assigned, []);
  assert.ok(!h.streams.at(0).url.includes('full=1'), 'the first (unlocked) open does not ask for a forced full');
});

test('C3: fallback and legacy state frames are ignored both unlocked and locked; only Native full recovers', async () => {
  const h = fixture();
  h.fire('full', FULL);
  const before = h.refreshes.length;
  h.fire('state', {character: {charId: 7}}, 'fallback');
  assert.equal(h.refreshes.length, before);
  h.streams.at(-1).onerror(); h.timers.at(-1).fn();
  h.fire('state', {character: {charId: 7}}, 'legacy');
  await sleep(5);
  assert.equal(locked(h), true);
  assert.equal(h.refreshes.length, before);
  h.fire('full', {...FULL, seq: FULL.seq + 1});
  assert.equal(locked(h), false);
});

// ---- D6: real on-screen latency in headless Chrome (state label, HP, zeny, item count) -----------------------------------------
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
const PAGE = `<!doctype html><meta charset="utf-8"><body>
<span id="label"></span> <span id="hp"></span> <span id="zeny"></span> <span id="items"></span>
<script src="/state-delta.js"></script>
<script src="/state-delta-view.js"></script>
<script>
const state = { character: {}, derived: {}, inventory: [] };
const labels = { AUTO_FARM: '掛機中', SUPPLY: '補給中', IDLE: '待機中' };
const shown = {};
function put(id, value) { const e = document.getElementById(id); if (e.textContent !== value) e.textContent = value; }
function render() {
  put('label', labels[state.derived.runtimePhase] ?? '');
  put('hp', state.character.hp === undefined ? '' : String(state.character.hp));
  put('zeny', state.character.zeny === undefined ? '' : String(state.character.zeny));
  put('items', String(state.inventory.filter((item) => item.itemId === 501).reduce((sum, item) => sum + item.amount, 0)));
}
function merge(part) {
  Object.assign(state.character, part.character); Object.assign(state.derived, part.derived);
  if (part.inventory) state.inventory = part.inventory;
  render();
}
const client = StateDelta.createDeltaClient({ getState: () => state, apply: merge, fullState: (body) => merge({ character: body.character, derived: body.derived }), reconnect() {}, flashSupply() {} });
new MutationObserver(() => {
  const seen = [];
  for (const id of ['label', 'hp', 'zeny', 'items']) {
    const text = document.getElementById(id).textContent;
    if (shown[id] !== text) { shown[id] = text; seen.push({ id, text, t: performance.timeOrigin + performance.now() }); }
  }
  if (seen.length) fetch('/report', { method: 'POST', body: JSON.stringify(seen), keepalive: true });
}).observe(document.body, { childList: true, subtree: true, characterData: true });
const stream = new EventSource('/api/state-stream?view=lean&interest=COMBAT_PAGE&delta=1&token=tok-chrome-aaaaaa');
for (const type of ['full', 'delta']) stream.addEventListener(type, (event) => client.handle(type, JSON.parse(event.data)));
</script>`;

test('D6 [R4]: headless Chrome: server publish -> DOM text change < 1 s for state label, HP, zeny and an item count (real EventSource, real delta client)', { skip: !CHROME, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g211-r14b-'));
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: Date.now });
  transport.up(true);
  const broker = new StateSseBroker({
    relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log: () => {},
    loadState: async (viewer) => ({ status: 200, body: { character: { charId: viewer.characterId, name: 'Hero' }, derived: { map: 'prt_fild08' }, kills: 1 } }),
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const reports = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x');
    if (url.pathname === '/page.html') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); response.end(PAGE); return; }
    if (url.pathname === '/state-delta.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(readFileSync(deltaPath)); return; }
    if (url.pathname === '/state-delta-view.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(readFileSync(viewPath)); return; }
    if (url.pathname === '/report' && request.method === 'POST') {
      let body = '';
      request.on('data', (chunk) => { body += chunk; });
      request.on('end', () => { try { reports.push(...JSON.parse(body)); } catch {} response.writeHead(204); response.end(); });
      return;
    }
    if (url.pathname === '/api/state-stream') {
      broker.subscribe({ request, response, accountId: 1, characterId: 7, optIn: true, token: url.searchParams.get('token'), query: '', headers: {} });
      return;
    }
    response.writeHead(404); response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const chrome = spawn(CHROME, ['--headless', '--disable-gpu', '--no-sandbox', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', `--user-data-dir=${join(dir, 'profile')}`, `http://127.0.0.1:${port}/page.html`], { stdio: 'ignore', windowsHide: true });
  const rootPid = chrome.pid, profile = join(dir, 'profile');
  const exited = new Promise(resolve => { chrome.once('exit', resolve); chrome.once('error', resolve); });
  const treeReady = process.platform === 'win32'
    ? captureBrowserTree(profile, Date.now() + 60_000).then(rows => ({ rows }), error => ({ error }))
    : Promise.resolve({ rows: [] });
  try {
    for (let i = 0; i < 400 && !broker.viewers.size; i += 1) await sleep(25);
    assert.ok(broker.viewers.size, 'the page subscribed');
    transport.emit(full(1, { ...MIRROR, phase: 'AUTO_FARM', hp: [100, 100], zeny: 1000 }, 'e1', 7));
    for (let i = 0; i < 400 && !reports.some((r) => r.id === 'label' && r.text === '掛機中'); i += 1) await sleep(25);
    assert.ok(reports.some((r) => r.id === 'label' && r.text === '掛機中'), 'the full reached the screen');
    await sleep(300);
    const phases = ['SUPPLY', 'IDLE', 'AUTO_FARM'], names = { SUPPLY: '補給中', IDLE: '待機中', AUTO_FARM: '掛機中' };
    const samples = { label: [], hp: [], zeny: [], items: [] };
    let seq = 1;
    const push = async (field, f, expected) => {
      seq += 1;
      const emittedAt = Date.now();
      transport.emit(delta(seq, f, 'e1', 7));
      for (let i = 0; i < 400; i += 1) {
        const hit = reports.find((r) => r.id === field && r.text === expected && r.t >= emittedAt - 50);
        if (hit) { samples[field].push(Math.max(0, hit.t - emittedAt)); return; }
        await sleep(5);
      }
      samples[field].push(Infinity);
    };
    for (let round = 0; round < 8; round += 1) {
      const phase = phases[round % 3];
      await push('label', { phase }, names[phase]);
      await push('hp', { hp: [90 - round, 100] }, String(90 - round));
      await push('zeny', { zeny: 2000 + round }, String(2000 + round));
      await push('items', { inv: { gen: round + 1, d: [{ i: 1, id: 501, n: 10 + round }] } }, String(10 + round));
      await sleep(40);
    }
    const stat = (list) => { const sorted = [...list].sort((a, b) => a - b); return { n: list.length, p50: Math.round(sorted[Math.floor(sorted.length / 2)]), max: Math.round(sorted.at(-1)) }; };
    const summary = Object.fromEntries(Object.entries(samples).map(([key, list]) => [key, stat(list)]));
    console.log('R14B-ONSCREEN-MS', JSON.stringify(summary));
    for (const [key, list] of Object.entries(samples)) {
      assert.equal(list.length, 8);
      assert.ok(Math.max(...list) < 1000, `${key}: worst ${Math.max(...list)} ms`);
    }
  } finally {
    try {
      const captured = await treeReady;
      // Node uses its original handle; after exit kill is a no-op, never reopening a PID.
      chrome.kill();
      await exited;
      if (process.platform === 'win32') await reapBrowserTree(profile, captured.rows ?? [], rootPid, Date.now() + 60_000);
      if (captured.error) throw captured.error;
      rmSync(dir, { recursive: true, force: true });
    } finally {
      for (const viewer of [...broker.viewers]) broker.close(viewer);
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  }
});
