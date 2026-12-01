import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211 r12: (1) a wake sends only the changed fields and an unchanged cold read sends nothing; (2) the safety net and a
// cid-less wake use the per-character index (no quadratic scans); (3) overlapping commands on one character keep their own
// hints; (4) 41 pending commands still reach the screen in < 1 s with 300 ms reads; (5) with no Native mirror the requested
// waits without degrading a healthy hub, with bounded reads/SNAP and no cold events vouching for hot data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: deltaContext, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});
const sse = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const { StateSseBroker } = sse;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const of = (response, ...names) => response.writes.filter((chunk) => names.includes(eventOf(chunk))).map(dataOf);
const fakeResponse = () => ({ writes: [], times: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); this.times.push(Date.now()); return true; }, end() { this.writableEnded = true; }, once() {} });
const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
const bodyFor = (cid, v) => ({ character: { charId: cid, name: `c${cid}`, baseLevel: v.level, x: 4, y: 5, hp: 1 }, derived: { playerX: 4, playerY: 5, updatedAt: v.at ?? 1 }, kills: v.kills, inventory: [] });

async function rig(characters = [7], { loadMs = 0, mirror = true, broker: options = {} } = {}) {
  const state = { now: 1_000_000 };
  const clock = () => state.now;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const values = new Map(characters.map((cid) => [cid, { kills: 1, level: 50 }]));
  const reads = new Map(characters.map(cid => [cid, 0]));
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200, maximumViewers: 1000,
    loadState: async (viewer) => {
      const cid = viewer.characterId;
      reads.set(cid, (reads.get(cid) ?? 0) + 1);
      const value = { ...values.get(cid) };
      if (loadMs) await sleep(loadMs);
      return { status: 200, body: bodyFor(cid, value) };
    },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    log: () => {},
    ...options,
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const responses = new Map();
  for (const cid of characters) {
    const response = fakeResponse();
    responses.set(cid, response);
    broker.subscribe({ response, accountId: cid, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
    if (mirror) transport.emit(full(1, MIRROR, 'e1', cid));
  }
  state.now += 1500; await broker.tick(); await sleep(loadMs + 60);
  for (let i = 0; mirror && i < 600 && ([...broker.viewers].some((viewer) => !viewer.body || viewer.dirty || viewer.computing) || broker.activeLoads); i += 1) await sleep(25); // the connect loads settle
  state.now += 1500;
  const advance = async (ms) => { state.now += ms; await broker.tick(); await sleep(30); };
  return { broker, transport, relay, values, reads, responses, state, advance, sum: () => [...reads.values()].reduce((a, b) => a + b, 0), close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

// ---- Rule 1: only changed fields ----

test('1: a wake sends only the changed fields (no state, no mirror), and nothing when nothing changed', async () => {
  const r = await rig();
  wakeForAction(r.broker, 7); await sleep(80); // explicit action establishes the prior cold projection
  r.state.now += 1500;
  const response = r.responses.get(7);
  const mark = response.writes.length;
  r.values.set(7, { kills: 5, level: 50 });
  r.broker.expectWake(7);
  wakeForAction(r.broker, 7);
  await sleep(80);
  const sent = response.writes.slice(mark).map((chunk) => ({ event: eventOf(chunk), data: dataOf(chunk) }));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event, 'patch');
  assert.deepEqual(sent[0].data.s, { kills: 5 }, 'only the changed field');
  assert.ok(!('f' in sent[0].data) && !('state' in sent[0].data), 'no mirror, no whole state');
  r.state.now += 1500;
  wakeForAction(r.broker, 7);
  await sleep(80);
  assert.equal(response.writes.length, mark + 1, 'an unchanged body sends nothing');
  r.state.now += 1500;
  r.values.set(7, { kills: 5, level: 51, at: 99 });
  wakeForAction(r.broker, 7);
  await sleep(80);
  const second = of(response, 'patch').at(-1);
  assert.deepEqual(second.s, { character: { baseLevel: 51 } }, 'a timestamp alone is not a change');
  r.close();
});



test('1: the client applies a partial patch, and leaves what Native pushes to Native', () => {
  const applied = [];
  const client = deltaContext.StateDelta.createDeltaClient({ getState: () => null, apply: (partial) => applied.push(JSON.parse(JSON.stringify(partial))), fullState() {}, reconnect() {}, flashSupply() {} });
  assert.equal(client.handle('patch', { cid: 7, s: { kills: 1 } }), 'ignored', 'no baseline, no patch');
  client.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM', hp: [10, 10], x: 4, y: 5 }, state: { character: { charId: 7 } } });
  applied.length = 0;
  assert.equal(client.handle('patch', { cid: 7, s: { kills: 5, character: { baseLevel: 52, hp: 1, x: 99 }, derived: { playerX: 99, questMissions: [1] } } }), 'patch');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].kills, 5);
  assert.equal(applied[0].character.baseLevel, 52);
  assert.ok(!('hp' in applied[0].character) && !('x' in applied[0].character) && !('playerX' in applied[0].derived), 'hot fields are not taken from a patch');
  assert.deepEqual(applied[0].derived.questMissions, [1]);
  assert.equal(client.handle('patch', { cid: 7, s: { character: { hp: 2 } } }), 'ignored', 'nothing left to apply');
  assert.equal(client.handle('patch', { cid: 8, s: { kills: 1 } }), 'ignored', 'other character');
});

// ---- Rule 3: no quadratic scans ----

function countedViewers(broker) {
  const counter = { reads: 0, iterations: 0 };
  for (const viewer of broker.viewers) {
    const value = viewer.characterId;
    Object.defineProperty(viewer, 'characterId', { get() { counter.reads += 1; return value; }, set() {}, configurable: true });
  }
  const original = broker.viewers[Symbol.iterator].bind(broker.viewers);
  broker.viewers[Symbol.iterator] = () => { counter.iterations += 1; return original(); };
  return counter;
}

test('3: a safety-net round reads viewer.characterId O(viewers), not O(viewers^2); a cid-less wake never scans the viewers', async () => {
  const reads = [];
  for (const count of [41, 82]) {
    const r = await rig(Array.from({ length: count }, (_, i) => i + 1));
    const counter = countedViewers(r.broker);
    r.state.now += 6000;
    await r.broker.tick();
    reads.push(counter.reads);
    counter.reads = counter.iterations = 0;
    r.broker.expectWake(3, 'cmd');
    r.broker.wake();
    assert.equal(counter.iterations, 0, 'a cid-less wake iterates only the hinted characters');
    assert.ok(counter.reads <= 4, `wake read characterId ${counter.reads} times`);
    r.close();
  }
  assert.ok(reads[0] <= 6 * 41 && reads[1] <= 6 * 82, `characterId reads ${reads}`);
  assert.ok(reads[1] <= 2.6 * reads[0] + 8, `82 viewers cost ${reads[1]} vs ${reads[0]} for 41 (quadratic would be ~4x)`);
});

// ---- Rule 6: overlapping commands on one character ----

test('6: two overlapping commands on one character: the first one\'s update does not delete the second one\'s hint', async () => {
  const r = await rig();
  const response = r.responses.get(7);
  r.broker.expectWake(7, 'A');
  r.broker.expectWake(7, 'B');
  r.values.set(7, { kills: 2, level: 50 });
  r.broker.wake();
  await sleep(80);
  assert.equal(of(response, 'patch').length, 1, 'A\'s result is shown');
  r.broker.clearWake(7, 'A'); // A ended
  assert.ok(r.broker.expectedWakes.get(7)?.ids.has('B'), 'B\'s hint survives');
  r.state.now += 1500;
  const before = r.reads.get(7);
  r.values.set(7, { kills: 3, level: 50 });
  r.broker.wake(); // B's identity-less result
  await sleep(80);
  assert.equal(r.reads.get(7), before + 1, 'B\'s wake reads the character');
  assert.deepEqual(of(response, 'patch').at(-1).s, { kills: 3 });
  r.broker.clearWake(7, 'B');
  r.close();
});

// ---- Rule 6: 41 pending commands, 300 ms reads ----

// r14b: the end point is the moment the page's delta client has APPLIED the frame (the real createDeltaClient fed with every written chunk),
// not the moment the server wrote it.
function appliedProbe(responses, cids) {
  const clients = new Map(), appliedAt = new Map();
  for (const cid of cids) {
    const client = deltaContext.StateDelta.createDeltaClient({ getState: () => null, apply(partial, meta) { if (meta.type === 'patch' || partial.kills !== undefined) appliedAt.set(cid, Date.now()); }, fullState() {}, reconnect() {}, flashSupply() {} });
    clients.set(cid, client);
    const response = responses.get(cid), write = response.write;
    const feed = (chunk) => {
      const name = eventOf(chunk), line = chunk.split('\n').find((l) => l.startsWith('data: '));
      if (name && line && ['full', 'patch', 'delta'].includes(name)) clients.get(cid).handle(name, JSON.parse(line.slice(6)));
    };
    for (const chunk of response.writes) feed(chunk); // the baseline full(s) already written
    response.write = function (chunk) { const ok = write.call(this, chunk); feed(String(chunk)); return ok; };
  }
  return appliedAt;
}

test('6: 41 pending commands on 41 characters, results arriving one after another (identified V2 wakes, 300 ms reads): every frame is client-applied < 1000 ms after its own wake', { timeout: 30_000 }, async () => {
  const hinted = Array.from({ length: 41 }, (_, i) => i + 1), others = Array.from({ length: 30 }, (_, i) => 100 + i);
  const r = await rig([...hinted, ...others], { loadMs: 300 });
  const base = r.sum();
  const appliedAt = appliedProbe(r.responses, hinted);
  for (const cid of hinted) { r.values.set(cid, { kills: 7, level: 50 }); r.broker.expectWake(cid, `cmd-${cid}`); }
  const wokeAt = new Map();
  let peak = 0;
  for (const cid of hinted) {
    wokeAt.set(cid, Date.now());
    wakeForAction(r.broker, cid);
    peak = Math.max(peak, r.broker.activeWakeLoads);
    await sleep(60);
  }
  for (let i = 0; i < 400 && appliedAt.size < hinted.length; i += 1) await sleep(5);
  const worst = Math.max(...hinted.map((cid) => appliedAt.get(cid) - wokeAt.get(cid)));
  console.log('R12 41 pending (V2, staggered): worst wake -> client-applied', worst, 'ms, peak concurrent reads', peak);
  assert.equal(appliedAt.size, 41, 'every frame was applied by the client');
  assert.ok(peak <= sse.wakeLoadLimit(), `peak ${peak} within the pool bound`);
  assert.ok(worst < 1000, `worst ${worst} ms < 1000`);
  await sleep(100);
  assert.equal(r.sum() - base, 41, 'one read per hinted character, none for the other 30 viewed characters');
  r.close();
});

// V1 EXCEPTION (ruling 11:43 / 12:03): a bare PA_RESULT_V1 wake with 41 commands ending at the same instant cannot be served inside
// 1 s under the DB-pool bound (ceil(41 / limit) x 300 ms). Accepted transition cost until Native sends V2 (PA_RESULT_V2 <char_id>);
// this test only pins the schedule, it is NOT the 1 s acceptance test.
test('6 [V1 exception]: 41 results at one instant through a bare V1 wake: one read per hinted character, concurrency bounded by the DB pool, schedule-bound (not a 1 s test)', { timeout: 20_000 }, async () => {
  const hinted = Array.from({ length: 41 }, (_, i) => i + 1), others = Array.from({ length: 30 }, (_, i) => 100 + i);
  const r = await rig([...hinted, ...others], { loadMs: 300 });
  const base = r.sum();
  const appliedAt = appliedProbe(r.responses, hinted);
  for (const cid of hinted) { r.values.set(cid, { kills: 7, level: 50 }); r.broker.expectWake(cid, `cmd-${cid}`); }
  const limit = sse.wakeLoadLimit();
  let peak = 0;
  const t0 = Date.now();
  r.broker.wake();
  while (appliedAt.size < hinted.length && Date.now() - t0 < 8000) {
    peak = Math.max(peak, r.broker.activeWakeLoads);
    await sleep(5);
  }
  const worst = Math.max(...[...appliedAt.values()].map((at) => at - t0));
  console.log('R12 41 pending (V1 exception): worst client-applied', worst, 'ms, peak concurrent reads', peak, 'limit', limit);
  assert.equal(appliedAt.size, 41, 'every frame was applied by the client');
  assert.ok(peak <= limit, `peak ${peak} <= ${limit}`);
  assert.ok(worst < Math.ceil(41 / limit) * 300 + 700, `worst ${worst} ms follows the pool-bounded schedule`);
  await sleep(100);
  assert.equal(r.sum() - base, 41, 'one read per hinted character, none for the other 30 viewed characters');
  r.close();
});

// ---- 5: no Native mirror ----

test('5: healthy hub without mirror for 10 minutes: zero degrades, bounded reads/SNAP, no periodic reloads or cold', { timeout: 60_000 }, async () => {
  const logs = [];
  const r = await rig([7], { mirror: false, broker: { minimumLoadIntervalMs: 0, log: (line) => logs.push(line) } });
  const response = r.responses.get(7);
  for (let second = 0; second < 600; second += 1) await r.advance(1000);
  const degraded = of(response, 'degraded');
  assert.equal(degraded.length, 0, 'missing baseline does not degrade a healthy hub');
  assert.equal(Object.hasOwn(r.broker.metrics, 'degraded'), false);
  assert.equal(logs.some((line) => line.includes('STATE_SSE_FULL_DEGRADED')), false, 'no false failure log');
  assert.ok(r.transport.snapshots.length <= 1 + 4, `snapshot requests ${r.transport.snapshots.length}`);
  assert.ok(r.reads.get(7) <= 8, `reads ${r.reads.get(7)} are bounded (no periodic reload)`);
  assert.equal(of(response, 'cold').length, 0, 'cold never reaches a viewer without a full');
  assert.equal(of(response, 'full').length, 0);
  assert.equal(of(response, 'state').length, 0, 'no fallback body while Native is missing');
  // The mirror appears much later: the viewer recovers with a full and is no longer degraded.
  r.transport.emit(full(2, MIRROR, 'e1', 7));
  await sleep(30);
  assert.equal(of(response, 'full').length, 1);
  assert.equal(Object.hasOwn([...r.broker.viewers][0], 'degraded'), false);
  r.close();
});

test('5: mirror arrives before the single full deadline: recovered, never degraded', async () => {
  const r = await rig([7], { mirror: false, broker: { minimumLoadIntervalMs: 0, fullWaitMs: 10_000 } });
  const response = r.responses.get(7);
  await r.advance(1000);
  r.transport.emit(full(2, MIRROR, 'e1', 7));
  await sleep(30);
  for (let second = 0; second < 120; second += 1) await r.advance(1000);
  assert.equal(of(response, 'full').length, 1);
  assert.equal(of(response, 'degraded').length, 0);
  r.close();
});

// ---- 5: client health ----

const appSource = readFileSync(new URL(process.env.G211_APP_JS ?? '../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function clientFixture() {
  const clock = { now: 1_000_000 };
  const streams = [];
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", settlePushedStateWaiters(){},
    Date: { now: () => clock.now }, setTimeout() { return 1; }, clearTimeout() {}, authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB' }, currentWebInterest: () => 'COMBAT_PAGE',
    $: () => ({ classList: { contains: () => false, toggle() {} }, focus() {}, addEventListener() {} }), refresh: () => {}, fillInventoryMetadata: () => {}, reopenStateStream() {}, restartStatePolling() {},
    EventSource: class { constructor() { this.readyState = 1; this.listeners = {}; streams.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } close() {} },
    crypto: { randomUUID: () => 'tok' }, URL, StateDelta: deltaContext.StateDelta, document: { visibilityState: 'visible', hidden: false }, encodeURIComponent,
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamRetryMs: 2000, stateStreamRetryTimer: null, stateStreamHeartbeatMs: 15_000,
    lastState: {character: {charId: 7}},
    stateStreamSession: deltaContext.StateDelta.createStreamSession(() => 'tok'),
  });
  c.stateDeltaClient = deltaContext.StateDelta.createDeltaClient({ getState: () => null, apply() {}, fullState() {}, reconnect() {}, flashSupply() {} });
  const slice = (from, to) => appSource.slice(appSource.indexOf(from), appSource.indexOf(to, appSource.indexOf(from) + from.length));
  vm.runInContext(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice('function openStateStream(', 'function restartStatePolling'), c);
  vm.runInContext('openStateStream()', c);
  const stream = streams.at(-1);
  const fire = (type, data) => stream.listeners[type]?.({ data: JSON.stringify(data), lastEventId: '' });
  return { c, clock, fire, healthy: () => vm.runInContext('stateStreamHealthy()', c), seenAt: () => vm.runInContext('stateStreamSeenAt', c) };
}

test('5: cold events never extend hot-data health', () => {
  const h = clientFixture();
  h.fire('cold', { v: 1, t: 'cold', cid: 7, c: { kills: 1 } });
  assert.equal(h.seenAt(), 0, 'a cold event does not renew the health time');
  assert.equal(h.healthy(), false);
  h.fire('heartbeat', { timestamp: 1 });
  assert.equal(h.healthy(), true, 'heartbeats vouch for the stream (r13: no polling fallback for a missing full)');
  h.fire('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } });
  assert.equal(h.healthy(), true);
  h.clock.now += 40_000;
  h.fire('cold', { v: 1, t: 'cold', cid: 7, c: { kills: 2 } });
  assert.equal(h.healthy(), false, 'only 40 s later: cold did not keep it healthy');
});

test('5: an explicit degrade keeps the live stream while awaiting a Native full', () => {
  const h = clientFixture();
  h.fire('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } });
  assert.equal(h.healthy(), true);
  h.fire('heartbeat', { timestamp: h.clock.now });
  assert.equal(vm.runInContext('stateStream.readyState', h.c), 1, 'waiting retains the open transport');
  assert.equal(vm.runInContext('stateStreamSession.isDegraded()', h.c), true);
});
