// G8L-211 r9: command-result wake hints live exactly as long as the command (not 10 s, not forever), and a cid-less
// PA_RESULT_V1 wake reloads only characters whose command is still in flight.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const sse = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const { StateSseBroker } = sse;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });
const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR_FIELDS = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };

async function rig(count, { loadMs = 0 } = {}) {
  const state = { now: 1_000_000 };
  const clock = () => state.now;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const loads = new Map();
  let n = 0;
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200, maximumConcurrentLoads: 64, maximumViewers: 100,
    loadState: async (viewer) => { loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1); await sleep(loadMs); return { status: 200, body: { character: { charId: viewer.characterId }, n: (n += 1) } }; },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, DB])),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  for (const cid of ids) {
    broker.subscribe({ response: fakeResponse(), accountId: cid, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
    transport.emit(full(1, MIRROR_FIELDS, 'e1', cid));
  }
  state.now += 1500; await broker.tick(); await sleep(Math.ceil(count / 8) * loadMs + 200); // the connect body loads settle (8 at a time)
  state.now += 1500;
  const delta = (before) => ids.map((cid) => (loads.get(cid) ?? 0) - (before.get(cid) ?? 0));
  return { broker, state, ids, loads, delta, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('a wake hint survives the whole 12 s command wait: a late result at 11.5 s still gets the fast reload', async () => {
  const r = await rig(1);
  const before = new Map(r.loads);
  r.broker.expectWake(1); // default TTL, as the web's own call (outlasts the 12 s command wait)
  r.state.now += 11_500;
  r.broker.wake();
  await sleep(100);
  assert.deepEqual(r.delta(before), [1], 'the wake at 11.5 s reloads the character');
  r.close();
});

test('after the command ends the hint is gone: later cid-less wakes reload nothing', async () => {
  const r = await rig(1);
  r.broker.expectWake(1, 'cmd-1');
  r.broker.clearWake(1, 'cmd-1');
  r.state.now += 5000; // past the short grace for a datagram that trails the terminal status
  const before = new Map(r.loads);
  r.broker.wake();
  await sleep(100);
  assert.deepEqual(r.delta(before), [0]);
  r.close();
});

test('the result datagram may trail the terminal status read by a moment: the grace still serves it once', async () => {
  const r = await rig(1);
  r.broker.expectWake(1, 'cmd-1');
  r.broker.clearWake(1, 'cmd-1');
  r.state.now += 300;
  const before = new Map(r.loads);
  r.broker.wake();
  await sleep(100);
  assert.deepEqual(r.delta(before), [1]);
  r.state.now += 1100;
  r.broker.wake();
  await sleep(100);
  assert.deepEqual(r.delta(before), [1], 'the change was shown, so the hint is spent');
  r.close();
});

test('41 overlapping hints: after 40 commands end, one wake reloads only the one still in flight (cost bounded)', async () => {
  const r = await rig(41, { loadMs: 300 });
  for (const cid of r.ids) r.broker.expectWake(cid, `cmd-${cid}`);
  for (const cid of r.ids.slice(1)) r.broker.clearWake(cid, `cmd-${cid}`);
  r.state.now += 2000; // every grace is over
  const before = new Map(r.loads);
  const t0 = Date.now();
  r.broker.wake();
  await sleep(600);
  const cost = Date.now() - t0;
  const counts = r.delta(before);
  assert.equal(counts[0], 1, 'the character whose command is in flight is reloaded');
  assert.equal(counts.slice(1).reduce((a, b) => a + b, 0), 0, 'the finished ones are not');
  assert.ok(cost < 1000, `wake cost ${cost} ms`);
  r.state.now += 1500;
  r.broker.wake();
  await sleep(100);
  assert.equal(r.delta(before)[0], 2, 'a named hint stays until its own command ends (a change cannot be attributed to it)');
  r.broker.clearWake(r.ids[0], `cmd-${r.ids[0]}`);
  r.state.now += 2000;
  r.broker.wake();
  await sleep(100);
  assert.equal(r.delta(before)[0], 2, 'its own clearWake ended it');
  r.close();
});

test('an anonymous hint is spent by a wake reload that shows a change; a named one only by its own command end (r14b)', async () => {
  const r = await rig(5);
  for (const cid of r.ids.slice(0, 3)) r.broker.expectWake(cid); // anonymous
  for (const cid of r.ids.slice(3)) r.broker.expectWake(cid, `cmd-${cid}`); // named
  const before = new Map(r.loads);
  r.broker.wake();
  await sleep(100);
  assert.deepEqual(r.delta(before), [1, 1, 1, 1, 1]);
  r.state.now += 1500;
  r.broker.wake();
  await sleep(100);
  assert.deepEqual(r.delta(before), [1, 1, 1, 2, 2], 'anonymous hints are spent; named ones wait for their command end');
  r.close();
});

// ---- A/B4: a cold reload never touches state (title-bar label, start/stop buttons) ----


const appSource = readFileSync(new URL(process.env.G211_APP_JS ?? '../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const labelSource = appSource.slice(appSource.indexOf('const afkStatusSupplyPhases'), appSource.indexOf('// G8L-211: the only writer of the title-bar #status'));
const taskSource = appSource.slice(appSource.indexOf('function taskInProgress'), appSource.indexOf('const assassinPhaseNames'));
const page = vm.runInNewContext(`let lastState = null, taskCommandPendingUntil = 0; ${labelSource}\n${taskSource}; ({ afkStatusLabel, taskInProgress, set: (s) => { lastState = s; } })`);
// The page's start/stop ENABLED state, exactly as app.js computes it (line: #start.disabled / #stop.disabled).
const buttons = (state) => { page.set(state); const task = page.taskInProgress(state.derived); return { label: page.afkStatusLabel(state, task), start: !(task || state.running), stop: !(task || !state.running) }; };

const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
vm.runInNewContext(readFileSync(new URL(process.env.G211_STATE_DELTA ?? '../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), deltaContext);

test('A: supplyCycle and questRuntime are on neither cold whitelist', () => {
  for (const list of [sse.COLD_TOP_KEYS, sse.COLD_DERIVED_KEYS]) for (const key of ['supplyCycle', 'questRuntime']) assert.ok(!list.includes(key), key);
  const keys = JSON.parse(JSON.stringify(deltaContext.StateDelta.COLD_KEYS));
  for (const list of [keys.top, keys.derived]) for (const key of ['supplyCycle', 'questRuntime']) assert.ok(!list.includes(key), `client ${key}`);
});

test('A: a hostile cold event cannot change the state label or the start/stop buttons', () => {
  let state = { running: true, derived: { runtimePhase: undefined, supplyPhase: 'IDLE', supplyCycle: { stage: 'idle' } }, questRuntime: { adapterStatus: { active: false } } };
  const before = buttons(state);
  assert.deepEqual(before, { label: '掛機中', start: false, stop: true });
  const applied = [];
  const c = deltaContext.StateDelta.createDeltaClient({ getState: () => state, apply: (partial) => applied.push(JSON.parse(JSON.stringify(partial))), fullState() {}, reconnect() {}, flashSupply() {} });
  c.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' }, state: { character: { charId: 7 } } });
  applied.length = 0;
  c.handle('cold', { v: 1, t: 'cold', cid: 7, c: { supplyCycle: { stage: 'storageAuto' }, questRuntime: { adapterStatus: { active: true } }, derived: { supplyCycle: { stage: 'storageAuto' } }, kills: 5 } });
  const [partial] = applied;
  assert.ok(partial, 'the whitelisted kills still applied');
  assert.equal(partial.kills, 5);
  assert.ok(!('supplyCycle' in partial) && !('questRuntime' in partial) && !('supplyCycle' in partial.derived), 'ignored client-side');
  state = { ...state, ...partial, derived: { ...state.derived, ...partial.derived } };
  assert.deepEqual(buttons(state), before, 'label and buttons did not move');
  // Control: the same values arriving as real state (not cold) do move them, so the check above is meaningful.
  assert.notDeepEqual(buttons({ ...state, derived: { ...state.derived, supplyCycle: { stage: 'storageAuto' } } }), before);
  assert.notDeepEqual(buttons({ ...state, questRuntime: { adapterStatus: { active: true } } }), before);
});

test('A: the server strips supplyCycle/questRuntime from a cold frame', () => {
  const body = { character: { charId: 7, name: 'a' }, derived: { supplyCycle: { stage: 'x' }, skills: [] }, supplyCycle: { a: 1 }, questRuntime: { adapterStatus: { active: true } }, kills: 2 };
  const cold = sse.coldFields(body);
  assert.ok(!('supplyCycle' in cold) && !('questRuntime' in cold) && !('supplyCycle' in cold.derived));
  assert.equal(cold.kills, 2);
});

test('B4: OFFLINE shows 待機中 (never 離線) and the label list has three entries', () => {
  assert.equal(page.afkStatusLabel({ running: true, derived: { runtimePhase: 'OFFLINE' } }), '待機中');
  assert.equal(page.afkStatusLabel({ running: false, derived: { runtimePhase: 'OFFLINE' } }), '待機中');
  assert.ok(!appSource.includes("'離線'"), 'no 離線 label left');
});
