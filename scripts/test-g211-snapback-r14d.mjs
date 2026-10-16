import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211 r14d (USER 12:01 / 12:06 final, PM 12:01 / 12:03; Codex r7 logic + perf reviews).
//  1 no 30 s TRANSITIONAL cold reload     2 an ordinary load never overwrites a newer wake result (L5 [9,5])
//  3 a failed full apply never unlocks / is never swallowed (F4)      6 no timed reread at all (5 s / 30 s / pushed / legacy); delta default ON
//  8 safety net: every 5 s compare only, budgeted, log only, JSON lines + exporter; no state polling on the client
// V1 read amplification (F2/E2/E3) is an accepted V1 -> V2 transition exception (tests of it live in test-g211-snapback-r12.mjs, labelled).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const sse = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const { StateSseBroker, StateSseRollout } = sse;
const deltaPath = new URL(process.env.G211_STATE_DELTA ?? '../ops/ro-stack/dashboard/state-delta.js', import.meta.url);
const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
vm.runInNewContext(readFileSync(deltaPath, 'utf8'), deltaContext);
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
async function rig(characters, { brokerOptions = {}, viewersPerCharacter = 1, settleMs = 5, delta = true, bodyOf = null } = {}) {
  const state = { now: 1_000_000 };
  const clock = () => state.now;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const reads = new Map(), values = new Map(characters.map((cid) => [cid, { kills: 1 }]));
  const checked = [];
  const logs = [];
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200, maximumViewers: 5000, maximumViewersPerAccount: 5000, maximumConcurrentLoads: 8,
    loadState: async (viewer) => {
      const cid = viewer.characterId;
      reads.set(cid, (reads.get(cid) ?? 0) + 1);
      return { status: 200, body: bodyOf ? bodyOf(cid, values.get(cid)) : { character: { charId: cid }, kills: values.get(cid).kills } };
    },
    checkChanges: async (ids) => { checked.push([...ids]); return new Map(ids.map((id) => [id, DB])); },
    log: (line) => logs.push(line),
    ...brokerOptions,
  });
  broker.applySettings({ delta, safetyNetMs: 5000 });
  const responses = new Map();
  let accountId = 0;
  for (const cid of characters) {
    for (let v = 0; v < viewersPerCharacter; v += 1) {
      const response = fakeResponse();
      if (v === 0) responses.set(cid, response);
      accountId += 1;
      broker.subscribe({ response, accountId, characterId: cid, optIn: delta, token: `tok-${cid}-${v}-aaaaaa` });
    }
    if (delta) transport.emit(full(1, MIRROR, 'e1', cid));
  }
  state.now += 1500; await broker.tick();
  for (let i = 0; i < 2000 && ([...broker.viewers].some((viewer) => !viewer.body || viewer.dirty || viewer.computing) || broker.activeLoads); i += 1) await sleep(settleMs);
  state.now += 1500;
  checked.length = 0;
  const sum = () => [...reads.values()].reduce((a, b) => a + b, 0);
  return { broker, transport, relay, reads, values, responses, state, sum, checked, logs, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}
const dataFrames = (response) => response.writes.filter((chunk) => ['full', 'patch', 'delta', 'state', 'cold'].includes(eventOf(chunk)));

// ---- 1: the 30 s TRANSITIONAL cold reload is gone (USER 12:01) -----------------------------------------------------------------
test('1 [L4/F3]: no cold reload: an hour of ticks with a viewer and a changing cold field -> zero reads, zero data frames, no cold code left', async () => {
  assert.equal(sse.coldFields, undefined, 'coldFields is removed');
  assert.equal(sse.COLD_RELOAD_MIN_MS, undefined);
  assert.equal(sse.diffCold, undefined);
  const r = await rig([7]);
  const base = r.sum(), response = r.responses.get(7), frames = dataFrames(response).length;
  r.values.set(7, { kills: 99 });
  for (let i = 0; i < 720; i += 1) { r.state.now += 5000; await r.broker.tick(); }
  await sleep(50);
  assert.equal(r.sum() - base, 0, 'not one /api/state read in an hour');
  assert.equal(dataFrames(response).length, frames, 'nothing is pushed: cold fields wait for Native #55');
  assert.equal(of(response, 'cold').length, 0);
  assert.equal(typeof r.broker.coldReloads, 'undefined');
  r.close();
});

// ---- 2: an ordinary load never overwrites a newer wake result (L5, the reviewer's [9,5] reproduction) ----------------------------
test('2 [L5]: an ordinary load that was out while a wake read installed newer values is dropped: the viewer sees [9], never [9,5]', async () => {
  const transport = new FakeTransport(), clock = () => Date.now();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  let calls = 0, release = null, slow = false, wakeResult = false;
  const broker = new StateSseBroker({
    relay, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 0, log: () => {},
    loadState: async () => {
      calls += 1;
      if (slow) { slow = false; wakeResult = true; return new Promise((resolve) => { release = () => resolve({ status: 200, body: { character: { charId: 7 }, kills: 5 } }); }); } // the ordinary read: slow, older
      return { status: 200, body: { character: { charId: 7 }, kills: wakeResult ? 9 : 1 } };
    },
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = fakeResponse();
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-7-aaaaaa' });
  transport.emit(full(1, MIRROR, 'e1', 7));
  await sleep(150);
  const viewer = [...broker.viewers][0];
  const settled = calls;
  slow = true;
  viewer.dirty = true;
  void broker.flush([viewer]); // an ordinary read starts and hangs
  await sleep(30);
  assert.equal(calls, settled + 1, 'the ordinary read is out');
  broker.expectWake(7, 'cmd-1');
  wakeForAction(broker, 7); // the command result: a wake read finishes first with the newer value
  await sleep(100);
  const kills = () => of(response, 'patch').map((chunk) => dataOf(chunk).s?.kills).filter((value) => value !== undefined);
  assert.deepEqual(kills(), [9], 'the wake result is on screen');
  release(); // the older ordinary read now returns kills 5
  await sleep(100);
  assert.deepEqual(kills().filter((value) => value === 5), [], 'the older value is never sent after the newer one');
  assert.equal(viewer.body.kills, 9, 'and the cached body keeps the newer one');
  for (const v of [...broker.viewers]) broker.close(v);
});

// ---- 6 / 8: no timed reread of any kind -----------------------------------------------------------------------------------------
for (const count of [1, 41, 512]) {
  test(`6 [E1/USER 12:06]: ${count} pushed viewer(s), 10 minutes of ticks (120 x 5 s), nothing changed -> 0 full rereads`, { timeout: 120_000 }, async () => {
    const r = await rig(Array.from({ length: count }, (_, i) => i + 1), { settleMs: 2 });
    const base = r.sum();
    for (let i = 0; i < 120; i += 1) { r.state.now += 5000; await r.broker.tick(); }
    await sleep(30);
    const reread = r.sum() - base;
    const stats = r.broker.stats?.() ?? {};
    console.log(`R14D E1 full rereads, ${count} pushed viewer(s), 120 ticks / 10 min: ${reread} (legacyViewers=${stats.legacyViewers}, periodicReads=${stats.periodicReads})`);
    assert.equal(reread, 0);
    assert.equal(stats.legacyViewers, 0, 'normally no legacy (non-pushed) viewer');
    assert.equal(stats.periodicReads, 0);
    r.close();
  });
}

test('6 [E1]: a viewer with push OFF (explicit delta:false / old client) gets no 5 s reread either; it is counted as a legacy viewer; fingerprint changes also never reload', async () => {
  const r = await rig([1, 2, 3], { delta: false });
  const base = r.sum();
  for (let i = 0; i < 120; i += 1) { r.state.now += 5000; await r.broker.tick(); }
  await sleep(30);
  assert.equal(r.sum() - base, 0, 'no timed reread');
  const stats = r.broker.stats();
  assert.equal(stats.legacyViewers, 0);
  assert.equal(stats.viewers, 0, 'disabled subscriptions are rejected');
  assert.equal(stats.pushedViewers, 0);
  assert.equal(stats.periodicReads, 0);
  // r14e: a changed DB fingerprint cannot trigger any read, legacy viewers included.
  r.broker.checkChanges = async (ids) => new Map(ids.map((id) => [id, id === 2 ? DB.replace('|prt_fild08|', '|moc_fild01|') : DB]));
  const before = r.sum();
  r.state.now += 5000; await r.broker.tick(); await sleep(60);
  r.state.now += 5000; await r.broker.tick(); await sleep(60);
  assert.equal(r.sum() - before, 0, 'legacy changes never cause reads');
  r.close();
});

test('6 [E1]: delta/push defaults to ON: no rollout file -> delta true; only an explicit false turns it off', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'g211-r14d-'));
  try {
    const settings = (file) => new StateSseRollout({ configPath: join(dir, file), cacheMs: 0 }).settings();
    assert.equal((await settings('absent.json')).delta, true);
    writeFileSync(join(dir, 'on.json'), JSON.stringify({ enabled: true }));
    assert.equal((await settings('on.json')).delta, true, 'a file that does not mention delta keeps it on');
    writeFileSync(join(dir, 'off.json'), JSON.stringify({ delta: false }));
    assert.equal((await settings('off.json')).delta, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 8: safety net: every 5 s, compare only, fixed budget, log only -----------------------------------------------------------------
test('8 [budget]: a safety tick compares at most `safetyBudget` characters whatever the viewer count; the rotation covers everyone', { timeout: 60_000 }, async () => {
  const widths = {};
  for (const count of [30, 300]) {
    const r = await rig(Array.from({ length: count }, (_, i) => i + 1), { settleMs: 2, brokerOptions: { safetyBudget: 25 } });
    r.checked.length = 0;
    const seen = new Set();
    for (let i = 0; i < Math.ceil(count / 25) + 2; i += 1) { r.state.now += 5000; await r.broker.tick(); }
    for (const ids of r.checked) { assert.ok(ids.length <= 25, `a tick compared ${ids.length} > 25 characters`); for (const id of ids) seen.add(id); }
    widths[count] = Math.max(...r.checked.map((ids) => ids.length));
    assert.equal(seen.size, count, `all ${count} characters are compared within ceil(n/25) rounds`);
    r.close();
  }
  console.log('R14D safety-net compared characters per tick, 30 vs 300 viewed characters:', JSON.stringify(widths));
  assert.equal(widths[30], 25);
  assert.equal(widths[300], 25, 'ten times the viewers, the same per-tick cost');
});

test('8 [cadence]: the safety compare runs every 5 s, not on every 500 ms tick', async () => {
  const r = await rig([1, 2, 3]);
  r.checked.length = 0;
  for (let i = 0; i < 9; i += 1) { r.state.now += 500; await r.broker.tick(); }
  assert.ok(r.checked.length <= 1, `${r.checked.length} compares in 4.5 s of 500 ms ticks`);
  r.state.now += 5000; await r.broker.tick();
  assert.ok(r.checked.length >= 1);
  r.close();
});

test('8 [no viewers]: nobody viewing -> no timer, no compare, no read', async () => {
  const r = await rig([1, 2]);
  r.close();
  assert.equal(r.broker.timer, null, 'the interval timer is stopped');
  r.checked.length = 0;
  const base = r.sum();
  for (let i = 0; i < 50; i += 1) { r.state.now += 5000; await r.broker.tick(); }
  assert.equal(r.checked.length, 0);
  assert.equal(r.sum(), base);
});

test('8 [screen]: a miss produces one JSON line per field and ZERO frames to any viewer, no read, no snapshot request', async () => {
  const r = await rig([7, 8]);
  let db = DB;
  r.broker.checkChanges = async (ids) => new Map(ids.map((id) => [id, id === 7 ? db : DB]));
  const marks = new Map([...r.responses].map(([cid, response]) => [cid, response.writes.length]));
  const reads = r.sum(), snapshots = r.transport.snapshots.length;
  db = DB.replace('|10|5|100|700', '|10|5|90|650'); // zeny and weight the push never reflected
  for (let i = 0; i < 3; i += 1) { r.state.now += 6000; await r.broker.tick(); await sleep(20); }
  const lines = r.logs.filter((line) => line.includes('g211.safety_miss')).map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.field).sort(), ['character.weight', 'character.zeny']);
  for (const line of lines) {
    assert.equal(line.event, 'g211.safety_miss');
    assert.equal(line.characterId, 7);
    assert.match(line.serverValueHash, /^[0-9a-f]{12}$/);
    assert.ok(line.serverValue !== undefined);
    assert.equal(new Date(line.detectedAt).toISOString(), line.detectedAt, 'ISO time');
  }
  assert.equal(r.broker.stats().safetyMisses, 1);
  for (const [cid, response] of r.responses) assert.equal(response.writes.length, marks.get(cid), `viewer ${cid}: zero frames from a miss`);
  assert.equal(r.sum(), reads, 'no /api/state read');
  assert.equal(r.transport.snapshots.length, snapshots, 'no snapshot request');
  r.close();
});

test('8 [exporter]: scripts/g211-export-safety-misses.mjs turns log lines (with prefixes and noise) into a CSV / JSON miss list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'g211-r14d-export-'));
  try {
    const line = (characterId, field, detectedAt) => JSON.stringify({ event: 'g211.safety_miss', characterId, field, serverValueHash: 'abcdef012345', serverValue: '650', nativeValue: '700', detectedAt, epoch: 'e1', seq: 3 });
    const log = ['2026-10-16T04:00:01Z INFO boot', '2026-10-16T04:00:09Z ' + line(8, 'character.zeny', '2026-10-16T04:00:09.000Z'), 'garbage {not json', line(7, 'character.weight, "x"', '2026-10-16T04:00:05.000Z'), '{"event":"other"}'].join('\n');
    writeFileSync(join(dir, 'dash.log'), log);
    const script = fileURLToPath(new URL('./g211-export-safety-misses.mjs', import.meta.url));
    const csv = spawnSync(process.execPath, [script, join(dir, 'dash.log')], { encoding: 'utf8' });
    assert.equal(csv.status, 0, csv.stderr);
    const rows = csv.stdout.trim().split('\n');
    assert.equal(rows[0], 'characterId,field,detectedAt,serverValueHash,serverValue,nativeValue');
    assert.equal(rows.length, 3, 'two misses, noise skipped');
    assert.equal(rows[1], '7,"character.weight, ""x""",2026-10-16T04:00:05.000Z,abcdef012345,650,700', 'sorted by time, CSV-escaped');
    assert.ok(rows[2].startsWith('8,character.zeny,2026-10-16T04:00:09.000Z'));
    const json = spawnSync(process.execPath, [script, join(dir, 'dash.log'), '--format', 'json', '--out', join(dir, 'out.json')], { encoding: 'utf8' });
    assert.equal(json.status, 0, json.stderr);
    const parsed = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
    assert.deepEqual(parsed.map((row) => [row.characterId, row.field]), [[7, 'character.weight, "x"'], [8, 'character.zeny']]);
    const stdin = spawnSync(process.execPath, [script, '--format', 'json'], { input: log, encoding: 'utf8' });
    assert.equal(JSON.parse(stdin.stdout).length, 2, 'stdin works too');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


// ---- client fixture (vm): the real app.js stream / apply code --------------------------------------------------------------------
function node(name) {
  return { tagName: name, inert: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
}
function fixture({ refreshResult = true } = {}) {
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
  const streams = [], timers = [], refreshes = [], handlers = {}, assigned = [], intervals = [], errors = [], hold = { interest: 'COMBAT_PAGE', refreshResult, renderFails: false };
  const document = { visibilityState: 'visible', hidden: false, body: { children: [node('SECTION'), el('#connectionLock')] }, addEventListener(type, fn) { (handlers[type] ??= []).push(fn); } };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", settlePushedStateWaiters(){},
    Date, authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE' }, currentWebInterest: () => hold.interest, document,
    location: { assign: (url) => assigned.push(url) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, clearInterval() {}, console: { error: (...args) => errors.push(args.join(' ')), log() {}, warn() {} }, $: el, refresh: (arg) => { refreshes.push(arg); return Promise.resolve(hold.refreshResult); }, fillInventoryMetadata() {}, restartPositionPolling() {}, policyForInterest: () => ({ statePollMs: 5000 }),
    EventSource: class { constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; streams.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } close() { this.closed = true; this.readyState = 2; } },
    crypto: { randomUUID: () => 'tok' }, URL, encodeURIComponent, StateDelta,
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamHeartbeatMs: 15_000, streamWatchdog: null,
    stateStreamSession: StateDelta.createStreamSession(() => 'tok'), lastState: { character: { charId: 7 } }, connectionLock: null,
  });
  c.afkLabelHold = null;
  vm.runInContext(slice('// Belt for the inert root', 'function stateStreamHealthy()'), c);
  vm.runInContext(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  // The pre-r14d app.js applied pushed frames through refresh(); there the stand-in below fails the same way a failed render did.
  const legacyApply = !appSource.includes('function applyPushed(');
  if (legacyApply) c.refresh = (arg) => { refreshes.push(arg); return c.__renderFails ? Promise.resolve(false) : Promise.resolve(hold.refreshResult); };
  else vm.runInContext(slice('// Applies one state body', 'let stateRefreshInFlight'), c);
  if (!legacyApply) vm.runInContext('applyStateBody = (incoming) => { if (globalThis.__renderFails) throw new Error("render failed"); lastState = Object.assign({}, lastState, incoming); }', c);
  vm.runInContext(slice(legacyApply ? 'const stateDeltaClient =' : 'let pushApplyFailed', 'function reopenStateStream('), c);
  vm.runInContext(slice('function reopenStateStream(', '// Opt-in per-hop trace'), c);
  vm.runInContext(slice('function openStateStream(', 'async function loadEventsOnce'), c);
  vm.runInContext('openStateStream()', c);
  const setVisible = (visible) => {
    document.hidden = !visible; document.visibilityState = visible ? 'visible' : 'hidden';
    for (const fn of handlers.visibilitychange ?? []) fn();
  };
  const fire = (type, data, lastEventId = '') => streams.at(-1).listeners[type]?.({ data: typeof data === 'string' ? data : JSON.stringify(data), lastEventId });
  return { hold, intervals, errors, setRenderFails: (v) => { c.__renderFails = v; }, c, el, streams, timers, refreshes, assigned, fire, setVisible, live: () => timers.filter((t) => t.live), deadline: () => timers.filter((t) => t.live && t.ms === 30_000) };
}
const FULL = { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 5, f: { phase: 'AUTO_FARM' } };
const locked = (h) => !h.el('#connectionLock').classes.has('hidden');

// ---- 3: a failed full apply never unlocks, and is never swallowed (F4) --------------------------------------------------------------
test('3 [F4]: a pushed full that cannot be applied to the screen keeps the lock, closes the stream, schedules the resubscribe and logs the error', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  assert.equal(locked(h), true);
  h.timers.at(-1).fn(); // the resubscribe opens a new stream (asks for a full)
  const opened = h.streams.length;
  h.setRenderFails(true);
  h.fire('full', { ...FULL, seq: 6 });
  assert.equal(locked(h), true, 'a full that failed to render does not unlock');
  assert.equal(h.streams.at(-1).closed, true, 'the stream is dropped');
  assert.ok(h.errors.some((line) => /pushed state apply failed/.test(line)), 'the error is surfaced, not swallowed');
  assert.ok(h.timers.some((t) => t.live), 'a resubscribe is pending');
  h.timers.filter((t) => t.live).at(-1).fn();
  assert.ok(h.streams.length > opened, 'and it reconnects');
  h.setRenderFails(false);
  h.fire('full', { ...FULL, seq: 7 });
  assert.equal(locked(h), false, 'the next full that really renders unlocks');
});

test('3 [F4]: a pushed full that renders unlocks at once (control)', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  h.timers.at(-1).fn();
  h.fire('full', { ...FULL, seq: 9 });
  assert.equal(locked(h), false);
  assert.deepEqual(h.errors, []);
});

test('3 [F4]: refreshOnce reports failure (false) and logs it instead of swallowing it; success returns true', async () => {
  const lamp = { textContent: '' };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", settlePushedStateWaiters(){},
    console: { error: (...args) => (c.__errors ??= []).push(args.join(' ')), log() {}, warn() {} }, StateDelta,
    $: (selector) => (selector === '#worldLamp' ? lamp : { classList: { contains: () => false }, textContent: '' }),
    stateStreamSession: StateDelta.createStreamSession(() => 'tok'), stateDeltaClient: { version: () => 0, authoritative: (body) => body },
    connectionLock: { isLocked: () => false }, currentWebInterest: () => 'COMBAT_PAGE', api: async () => ({ character: { charId: 7 } }),
    ObservationInterest: { NO_WEB: 'NO_WEB' }, lastState: null, show() {}, closeStateStream() {}, clearInterval() {}, clearTimeout() {}, applyChatReadiness() {},
  });
  vm.runInContext(slice('async function refreshOnce(', 'let stateRefreshInFlight'), c);
  vm.runInContext('applyStateBody = (incoming) => { if (globalThis.__fail) throw new Error("render failed"); }', c);
  c.__fail = true;
  assert.equal(await vm.runInContext('refreshOnce(false)', c), false, 'failure is reported to the caller');
  assert.equal(lamp.textContent, '無法連線');
  assert.ok((c.__errors ?? []).some((line) => /state apply failed/.test(line)), 'and logged');
  c.__fail = false;
  assert.equal(await vm.runInContext('refreshOnce(false)', c), true);
});

test('3 [F4]: a legacy `state` snapshot that could not be applied does not unlock and drops the stream; one that applied unlocks', async () => {
  const h = fixture({ refreshResult: false });
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  h.timers.at(-1).fn();
  assert.equal(locked(h), true);
  h.fire('state', { character: { charId: 7 } }, 'legacy');
  await sleep(5);
  assert.equal(locked(h), true, 'apply failed (false): still locked');
  assert.ok(h.errors.length === 0 || h.errors.every((line) => !/unlock/.test(line)));
  assert.equal(h.streams.at(-1).closed, true, 'the stream is dropped for a clean resubscribe');
  h.timers.filter((t) => t.live).at(-1).fn();
  h.hold.refreshResult = true;
  h.fire('state', { character: { charId: 7 } }, 'legacy');
  await sleep(5);
  assert.equal(locked(h), false, 'applied (true): unlocks');
});

// ---- 6 / 8: the client never polls the player state ------------------------------------------------------------------------------
test('8 [no polling]: the stream watchdog never reads /api/state: 2000 ticks (~2.8 h) healthy, silent or dropped -> zero refresh calls; a silent stream turns into the lock', () => {
  const h = fixture();
  h.c.authenticated = true;
  vm.runInContext('restartStatePolling()', h.c);
  assert.equal(h.refreshes.length, 0, 'restarting the stream loads nothing: the new subscription brings its own full');
  assert.equal(h.intervals.length >= 1, true, 'the watchdog interval exists');
  const watchdog = h.intervals.at(-1);
  const before = h.refreshes.length;
  h.fire('full', FULL);
  h.fire('heartbeat', { timestamp: 1 });
  for (let i = 0; i < 2000; i += 1) watchdog.fn();
  assert.equal(h.refreshes.length, before, 'healthy stream: no /api/state read on any tick');
  assert.equal(locked(h), false);
  h.c.stateStreamSeenAt = 0; // two heartbeats of silence
  for (let i = 0; i < 2000; i += 1) watchdog.fn();
  assert.equal(h.refreshes.length, before, 'silent stream: still no read');
  assert.equal(locked(h), true, 'the silent stream is the lock overlay + resubscribe, not a poll');
});

test('8 [no polling]: entering the quest page loads the full once (its revision is not pushed) and never repeats it on a timer', () => {
  const h = fixture();
  h.c.authenticated = true;
  h.hold.interest = 'QUEST_PAGE';
  h.c.lastState = { character: { charId: 7 }, derived: {} };
  vm.runInContext('restartStatePolling()', h.c);
  const fullReads = () => h.refreshes.filter((arg) => arg?.full === true).length;
  assert.equal(fullReads(), 1, 'one load on entering');
  for (const interval of h.intervals) for (let i = 0; i < 500; i += 1) interval.fn();
  assert.equal(fullReads(), 1, 'ticks never reload it');
});

test('8 [no polling]: app.js has no setInterval / setTimeout that reads the player state, and no restartStatePolling fallback branch', () => {
  assert.ok(!/statePoll\b/.test(appSource), 'the old statePoll timer is gone');
  const body = slice('function restartStatePolling(', 'async function loadEventsOnce');
  assert.ok(!/refresh\(\{ full \}\)/.test(body) && !/stateStreamHealthy\(\) \|\| stateStreamSession\.isDegraded/.test(body), 'the 5 s fallback branch is gone');
  assert.match(body, /No 5 s|nothing here reads \/api\/state on a timer/);
  assert.ok(!/addEventListener\('cold'/.test(appSource), 'no cold listener');
  assert.equal(deltaContext.StateDelta.coldPartial, undefined, 'no cold merge in the client');
  assert.equal(StateDelta.createDeltaClient({ getState: () => null, apply() {}, fullState() {}, reconnect() {}, flashSupply() {} }).handle('cold', { v: 1, t: 'cold', cid: 7, c: { kills: 1 } }), 'ignored', 'a stray cold event is ignored');
});

// ---- 4 [L10]: publish -> on-screen in the REAL dashboard page (headless Chrome) ---------------------------------------------------
// dashboard.mjs itself cannot start without the production secrets file and MariaDB, so the real front end (index.html + app.js +
// state-delta.js, unmodified) is served by scripts/measure-g211-real-dashboard-latency.mjs against the real broker/relay/SSE framing.
const { measure, CHROME } = await import('./measure-g211-real-dashboard-latency.mjs');
test('4 [L10]: real dashboard page in headless Chrome: Native publish -> DOM change < 1 s for the state label, HP, zeny and item count (8 rounds each); the page applies every frame without error', { skip: !CHROME, timeout: 180_000 }, async () => {
  const result = await measure({ rounds: 8, log: () => {} });
  console.log('R14D real dashboard publish -> DOM (ms):', JSON.stringify(result.stats));
  assert.deepEqual(result.errors, [], 'no page error while applying pushed frames');
  for (const [field, stats] of Object.entries(result.stats)) {
    assert.equal(stats.n, 8, `${field}: 8 rounds`);
    assert.ok(Number.isFinite(stats.max) && stats.max < 1000, `${field}: max ${stats.max} ms < 1000`);
  }
});
