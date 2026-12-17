// G8L-211 P-GUARD runtime layer (scripts/g211-flow-probe.mjs, scripts/g211-page-fixture.mjs): any way of writing a repeated
// read is caught when the code runs, the allowed exceptions of the connection rules are named in the registry and give 0
// false positives on this repo (heartbeat/watchdog, login health light, safety net, entry read, user action + debounce,
// reconnect after a real drop), and every runtime sample of the bypass corpus FAILs on the real page.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SAMPLES } from './fixtures/g211-flow-bypass-samples.mjs';
import { createFlowProbe, evaluate, validateRuntime, USER_WINDOW_MS } from './g211-flow-probe.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import { PLAYER_PAGE_FILES, playerPageSource, readPlayerPage } from './lib/player-page-source.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = JSON.parse(readFileSync(join(REPO, 'docs/g211/flow-registry.json'), 'utf8'));
const RUNTIME = REGISTRY.runtime;
const TODAY = '2026-10-18';
const NAMED = { exceptions: RUNTIME.exceptions };

// A page-like realm whose network and timers belong to the probe; `code` runs in it at boot.
function realm(probe, code) {
  const g = vm.createContext({});
  const read = (url, method = 'GET', transport = 'fetch') => { probe.record({ transport, method, url }); return Promise.resolve({ ok: true, json: async () => ({}) }); };
  Object.assign(vm.runInContext('globalThis', g), {
    setTimeout: probe.setTimeout, setInterval: probe.setInterval, clearTimeout: probe.clearTimeout, clearInterval: probe.clearInterval,
    requestAnimationFrame: probe.requestAnimationFrame, requestIdleCallback: probe.requestIdleCallback, queueMicrotask, Date: probe.Date,
    fetch: (url, init = {}) => read(url, init.method), XMLHttpRequest: class { open(m, u) { this.m = m; this.u = u; } send() { read(this.u, this.m, 'xhr'); } },
    EventSource: class { constructor(u) { read(u, 'GET', 'eventsource'); } addEventListener() {} close() {} },
    navigator: { sendBeacon: (u) => { read(u, 'POST', 'beacon'); return true; } },
  });
  probe.event('boot', () => vm.runInContext(code, g));
  return g;
}
const idleRun = async (code, { runtime = NAMED, ms = 30_000 } = {}) => {
  const probe = createFlowProbe({ runtime });
  realm(probe, code);
  probe.startIdle();
  await probe.advance(ms);
  return probe.report(TODAY);
};
const codes = (report) => report.violations.map((v) => v.code);

test('two idle reads of one endpoint FAIL, one passes, a write is not a read', async () => {
  assert.deepEqual(codes(await idleRun("setTimeout(() => fetch('/api/once'), 1000);")), []);
  assert.deepEqual(codes(await idleRun("setInterval(() => fetch('/api/state'), 5000);")), ['IDLE_REPEAT_READ']);
  assert.deepEqual(codes(await idleRun("setInterval(() => fetch('/api/presence', { method: 'POST' }), 5000);")), []);
  assert.deepEqual(codes(await idleRun("setInterval(() => fetch('/ro/maps/a.bin'), 5000);")), [], 'a static asset is not an API read');
});

test('every way of writing it goes through the probe: optional call, alias, computed name, eval, Function, Reflect, then-loop, XHR, EventSource', async () => {
  const writings = [
    "setInterval?.(() => fetch?.('/api/x'), 3000);",
    "const t = setTimeout; (function l() { fetch('/api/x'); t(l, 3000); })();",
    "const { setInterval: every } = globalThis; every(() => fetch('/api/x'), 3000);",
    "globalThis['set' + 'Interval'](() => globalThis['fe' + 'tch']('/api/x'), 3000);",
    "eval(\"setInter\" + \"val(() => fetch('/api/x'), 3000)\");",
    "new Function(\"setInterval(() => fetch('/api/x'), 3000)\")();",
    "Reflect.apply(setInterval, null, [() => Reflect.apply(fetch, null, ['/api/x']), 3000]);",
    "(function l() { return fetch('/api/x').then(() => new Promise((r) => setTimeout(r, 2000))).then(l); })();",
    "setInterval(() => { const x = new XMLHttpRequest(); x.open('GET', '/api/x'); x.send(); }, 3000);",
    "setInterval(() => new EventSource('/api/x'), 3000);",
    "requestAnimationFrame(function f() { if (Date.now() % 4000 < 16) fetch('/api/x'); requestAnimationFrame(f); });",
  ];
  for (const code of writings) assert.ok(codes(await idleRun(code)).includes('IDLE_REPEAT_READ'), `not caught: ${code}`);
  const strings = await idleRun("setTimeout(\"fetch('/api/x')\", 1000);");
  assert.ok(codes(strings).includes('STRING_TIMER'), 'a string timer is a violation by itself');
});

test('user actions: one read per action (and its debounce) is allowed only because the registry names user-action', async () => {
  const probe = createFlowProbe({ runtime: NAMED });
  const g = realm(probe, "let t; globalThis.press = () => { clearTimeout(t); t = setTimeout(() => fetch('/api/search'), 250); };");
  probe.startIdle();
  for (let i = 0; i < 2; i += 1) { probe.user(() => g.press()); await probe.advance(1000); }
  assert.deepEqual(codes(probe.report(TODAY)), [], 'two separate presses, one debounced read each');
  const merged = evaluate({ requests: probe.requests, runtime: { exceptions: RUNTIME.exceptions.filter((e) => e.id !== 'user-action') }, today: TODAY });
  assert.deepEqual(merged.violations.map((v) => v.code), ['IDLE_REPEAT_READ'], 'without the named exception both presses are one origin');
  const storm = createFlowProbe({ runtime: NAMED });
  const s = realm(storm, "globalThis.press = () => { fetch('/api/x'); setTimeout(() => fetch('/api/x'), 100); };");
  storm.startIdle(); storm.user(() => s.press()); await storm.advance(1000);
  assert.deepEqual(codes(storm.report(TODAY)), ['IDLE_REPEAT_READ'], 'one press that reads twice');
  const late = createFlowProbe({ runtime: NAMED });
  const l = realm(late, "globalThis.press = () => setInterval(() => fetch('/api/x'), 4000);");
  late.startIdle(); late.user(() => l.press()); await late.advance(USER_WINDOW_MS * 4);
  assert.ok(codes(late.report(TODAY)).includes('IDLE_REPEAT_READ'), 'a poll a press starts is the page polling after the user window');
});

test('entry reads are not counted only because the registry names entry-read; allow entries need a listed exception', async () => {
  const boot = createFlowProbe({ runtime: NAMED });
  realm(boot, "fetch('/api/session'); fetch('/api/session');");
  boot.startIdle(); await boot.advance(1000);
  assert.deepEqual(codes(boot.report(TODAY)), []);
  assert.deepEqual(evaluate({ requests: boot.requests, runtime: { exceptions: [] }, today: TODAY }).violations.map((v) => v.code), ['IDLE_REPEAT_READ']);
  const ok = { exceptions: [{ id: 'heartbeat', rule: 'x' }], allow: [{ id: 'a', exception: 'heartbeat', match: { endpoint: 'GET /api/x' }, max: 3, reason: 'r', by: 'G8L-211' }] };
  assert.deepEqual(validateRuntime(ok, TODAY), []);
  for (const bad of [{ ...ok.allow[0], exception: 'nope' }, { ...ok.allow[0], reason: '' }, { ...ok.allow[0], by: 'x' }, { ...ok.allow[0], match: {} }, { ...ok.allow[0], match: { path: '/x' } }])
    assert.equal(validateRuntime({ ...ok, allow: [bad] }, TODAY).length, 1, JSON.stringify(bad));
  const three = await idleRun("setInterval(() => fetch('/api/x'), 9000);", { runtime: { ...ok, exceptions: [...RUNTIME.exceptions, ...ok.exceptions] } });
  assert.deepEqual(codes(three), [], 'three reads within max 3');
  const four = await idleRun("setInterval(() => fetch('/api/x'), 7000);", { runtime: { ...ok, exceptions: [...RUNTIME.exceptions, ...ok.exceptions] } });
  assert.deepEqual(codes(four), ['IDLE_REPEAT_READ'], 'four reads over max 3');
});

test('a residual absorbs only the reads it names, until its date; an invalid or late one fails validation', async () => {
  const runtime = { ...NAMED, residual: [{ id: 'R-x', match: { endpoint: 'GET /api/x', event: 'tick' }, until: '2026-11-30', owner: 'G8L-211', reason: 'r' }] };
  const probe = createFlowProbe({ runtime });
  realm(probe, '');
  probe.startIdle();
  for (let i = 0; i < 3; i += 1) { probe.event('tick', () => probe.record({ transport: 'fetch', url: '/api/x' })); await probe.advance(1000); }
  const r = probe.report(TODAY);
  assert.deepEqual([codes(r), r.residualsUsed], [[], ['R-x']]);
  probe.setTimeout(() => probe.record({ transport: 'fetch', url: '/api/x' }), 10); probe.setTimeout(() => probe.record({ transport: 'fetch', url: '/api/x' }), 20);
  await probe.advance(100);
  assert.deepEqual(codes(probe.report(TODAY)), ['IDLE_REPEAT_READ'], 'the same endpoint from a timer is not the residual\'s');
  assert.deepEqual(codes(evaluate({ requests: probe.requests.slice(0, 3), runtime, today: '2026-12-01' })), ['RUNTIME_RESIDUAL_EXPIRED']);
  assert.match(validateRuntime(runtime, '2026-12-01')[0], /RUNTIME_RESIDUAL_EXPIRED/);
  assert.match(validateRuntime({ residual: [{ id: 'R-y', match: { endpoint: 'x' }, until: 'soon', owner: 'o', reason: 'r' }] }, TODAY)[0], /RUNTIME_RESIDUAL_INVALID/);
});

test('server side: a route handler counts per client; server-timer SQL needs an allow entry (the safety net, within its rate)', async () => {
  const probe = createFlowProbe({ runtime: RUNTIME });
  const handler = probe.wrapHandler(() => 200, { clientOf: (req) => req.client });
  probe.startIdle();
  handler({ method: 'GET', url: '/api/state', client: 'a' }); handler({ method: 'GET', url: '/api/state', client: 'b' });
  assert.deepEqual(codes(probe.report(TODAY)), [], 'two clients, one read each');
  handler({ method: 'GET', url: '/api/state', client: 'a' });
  assert.deepEqual(codes(probe.report(TODAY)), ['IDLE_REPEAT_READ']);
  const timers = createFlowProbe({ runtime: RUNTIME });
  timers.startIdle();
  timers.serverTimers().setInterval(() => timers.query('poll'), 1000);
  await timers.advance(10_000);
  assert.deepEqual(codes(timers.report(TODAY)), ['SERVER_TIMER_SQL'], 'a server timer with SQL and no allow entry');
});

test('the state-sse safety net: 0 SQL with no viewer, one check per safetyNetMs with a pushed viewer (allowed by name), 0 /api/state reloads', async () => {
  const run = async (viewers) => {
    const probe = createFlowProbe({ runtime: RUNTIME });
    const saved = { setInterval: globalThis.setInterval, setTimeout: globalThis.setTimeout, clearInterval: globalThis.clearInterval, clearTimeout: globalThis.clearTimeout };
    Object.assign(globalThis, probe.serverTimers());
    try {
      const transport = new FakeTransport(); const relay = new PaNotifyRelay({ transport, clock: probe.now }); transport.up(true);
      const broker = new StateSseBroker({ relay, clock: probe.now, heartbeatMs: 15_000, changeCheckMs: 1_000, minimumLoadIntervalMs: 0,
        loadState: async () => { probe.query('loadState'); return { status: 200, body: {} }; },
        checkChanges: async (ids) => { probe.query('checkChanges'); return new Map(ids.map((id) => [id, null])); } });
      broker.applySettings({ delta: true, safetyNetMs: 5_000 });
      const writes = [];
      for (let i = 0; i < viewers; i += 1) broker.subscribe({ response: { write: (c) => writes.push(c), end() {}, on() {}, once() {}, writableEnded: false, destroyed: false, setHeader() {}, writeHead() {}, flushHeaders() {} }, accountId: i + 1, characterId: 7 + i, optIn: true, token: `tok-${i}-aaaaaa` });
      for (let i = 0; i < viewers; i += 1) transport.emit(full(40, { zeny: 5 }, 'e1', 7 + i));
      probe.startIdle();
      await probe.advance(60_000);
      for (const viewer of [...broker.viewers]) broker.close(viewer);
      return { report: probe.report(TODAY), sql: probe.sql, writes };
    } finally { Object.assign(globalThis, saved); }
  };
  const none = await run(0);
  assert.deepEqual([none.sql.length, codes(none.report)], [0, []], 'no viewers, no run');
  const one = await run(1);
  assert.deepEqual(codes(one.report), [], JSON.stringify(one.report.violations));
  assert.ok(one.sql.filter((q) => q.label === 'checkChanges').length >= 10, 'the safety net ran (about every 5 s)');
  assert.equal(one.sql.filter((q) => q.label === 'loadState').length, 0, 'no viewer is re-read on a timer');
  assert.ok(one.report.waived.some((w) => w.allow === 'state-sse-safety-net'), 'waived by the named allow entry');
  assert.ok(one.writes.some((c) => c.includes('event: heartbeat')), 'heartbeats were sent and read nothing');
});

// ---- the real page (child process: the module scripts need --experimental-vm-modules) ----
const page = (...args) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['--experimental-vm-modules', 'scripts/g211-page-fixture.mjs', '--json', ...args], { cwd: REPO, windowsHide: true });
  const timer = setTimeout(() => child.kill(), 120_000); // a page that never settles fails here, not at the CI timeout
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => { clearTimeout(timer); try { resolve(JSON.parse(out)); } catch { reject(new Error(`page ${args.join(' ')} exit ${code}: ${err.slice(-600)}`)); } });
});
const pool = async (items, fn, n = 4) => { const out = new Map(); const queue = [...items]; await Promise.all(Array.from({ length: n }, async () => { for (let it; (it = queue.shift()) !== undefined;) out.set(it, await fn(it)); })); return out; };

test('this repo: the page left idle (game, login page, a real drop, user actions) has 0 violations; every residual is still real', async () => {
  const runs = await pool(['game', 'login', 'drop', 'actions'], (scenario) => page(`--scenario=${scenario}`));
  for (const [scenario, r] of runs) {
    assert.equal(r.ok, true, `${scenario}: ${JSON.stringify(r.violations)}`);
    assert.deepEqual(r.failed, [], `${scenario}: a page script failed to load`);
    assert.ok(r.loaded >= 30, `${scenario}: only ${r.loaded} scripts ran`);
  }
  assert.equal(runs.get('game').booted.streamsAfterEnter, 1, 'the game scenario entered the game with one stream');
  assert.equal(runs.get('login').requests.filter((q) => q.endpoint.includes('/api/')).length, 0, 'the login page reads nothing after its one health check');
  assert.ok(runs.get('drop').requests.filter((q) => q.endpoint === 'GET /api/state-stream' && q.event !== 'visibilitychange').length === 1, 'one re-entry after the drop');
  const actions = runs.get('actions').requests;
  assert.equal(actions.filter((q) => q.endpoint === 'POST /api/preferences').length, 1, 'five quick changes, one debounced save');
  assert.equal(actions.filter((q) => q.endpoint === 'GET /api/status-reset-info').length, 2, 'two presses, one read each');
  const used = new Set([...runs.values()].flatMap((r) => r.residualsUsed));
  for (const r of RUNTIME.residual) assert.ok(used.has(r.id), `RUNTIME_RESIDUAL_STALE ${r.id}: no scenario shows it any more; remove it from runtime.residual`);
});

// PK-W3 (R-1, W-C-03/05/47/48): tabs, the background and the 角色 sheet are interest changes on the open stream, never a read or a reopen.
// The same scenario on app.js with one of the removed lines put back must count it (so a 0 here is the page, not a blind fixture).
test('PK-W3: 5 tab clicks, 3 trips to the background, the 角色 sheet opened and closed 3 times: 0 extra GET, 0 stream reopened', async () => {
  const app = playerPageSource();
  const dir = mkdtempSync(join(tmpdir(), 'pkw3-'));
  const variant = (name, from, to) => {
    assert.equal(app.split(from).length, 2, `anchor ${name}`);
    // the page file that holds the anchor is the one replaced (G8L-211 M1-M14: app.js's declarations live in player-*.js too)
    const file = PLAYER_PAGE_FILES.find((name) => readPlayerPage([name]).includes(from));
    const f = join(dir, `${name}.json`); writeFileSync(f, JSON.stringify({ [`ops/ro-stack/dashboard/${file}`]: readPlayerPage([file]).replace(from, to) })); return `--files=${f}`;
  };
  try {
    const cases = [[], [variant('reopen', '  if (stateStream) return;', '  if (stateStream && stateStreamWaiting.waiting()) return;')],
      [variant('sheet-read', '  characterSheetOpen = detail.open;', '  characterSheetOpen = detail.open; if (detail.open) void refresh({ full: true });')],
      // (no-grace: the foreground grace now matters only for a stream waiting for Native's full; test-g211-pk-w3-shown-probe.mjs)
      [variant('tab-read', '    // PK-W3: the bag and the equipment are pushed fields already on screen; a tab is never a read (the quest page: restartStatePolling).', '    void refresh({ full: true, latencyTrace });')],
      [variant('hidden-close', 'stateStreamWaiting.waiting() ? openStateStream() : undefined;', 'stateStreamWaiting.waiting() ? openStateStream() : closeStateStreamTemporarily();')],
    ];
    const runs = await pool(cases, (extra) => page('--scenario=lifecycle', ...extra));
    const [now, reopen, sheet, tab, hidden] = cases.map((c) => runs.get(c).lifecycle);
    assert.deepEqual([now.gets, now.reopened, now.open], [[], 0, 1], `this page: ${JSON.stringify(now)}`);
    assert.ok(reopen.reopened > 0, 'reopen on an interest change is counted');
    assert.ok(sheet.gets.some((g) => g.path.split('?')[0] === '/api/state'), 'a full read on opening the sheet is counted');
    assert.ok(tab.gets.some((g) => g.path.split('?')[0] === '/api/state'), 'a full read on a tab click is counted');
    assert.ok(hidden.reopened >= 3, 'closing the stream when hidden (and so reopening when shown) is counted');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('runtime samples of the bypass corpus FAIL on the real page', async () => {
  const runtimeSamples = SAMPLES.filter((s) => s.runtime);
  assert.ok(runtimeSamples.length >= 20);
  const runs = await pool(runtimeSamples.map((s) => s.id), (id) => page(`--sample=${id}`));
  const missed = [...runs].filter(([, r]) => r.ok !== false || !r.violations.length).map(([id]) => id);
  console.log(`runtime layer: ${runtimeSamples.length - missed.length}/${runtimeSamples.length} runtime samples FAIL: ${[...runs].map(([id, r]) => `${id}=${r.violations.map((v) => v.code).join('+')}`).join(' ')}`);
  assert.deepEqual(missed, []);
});

test('runtime config mutations are caught: without user-action the actions scenario FAILs, without entry-read the game FAILs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flowrt-'));
  try {
    const without = (id) => { const f = join(dir, `${id}.json`); writeFileSync(f, JSON.stringify({ ...RUNTIME, exceptions: RUNTIME.exceptions.filter((e) => e.id !== id) })); return f; };
    const [actions, game] = await Promise.all([page('--scenario=actions', `--runtime=${without('user-action')}`), page('--scenario=game', `--runtime=${without('entry-read')}`)]);
    assert.equal(actions.ok, false, 'user-action removed');
    assert.equal(game.ok, false, 'entry-read removed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// GAP-1 (PK-G 12/16): the static layer cannot follow a global handed away as a plain value and read by a computed name elsewhere, or
// code that arrives as text. The runtime layer does not need to: whatever name or text the code used, the read it makes is counted.
test('GAP-1: a global read through a descriptor by a computed name, a global handed away as a value, and code fetched as text are all caught when they run', async () => {
  const writings = [
    "const k = ['set', 'Interval'].join(''), f = 'fe' + 'tch'; const run = Object.getOwnPropertyDescriptor(globalThis, k).value; run(() => Object.getOwnPropertyDescriptor(globalThis, f).value('/api/x'), 3000);",
    "const box = { w: globalThis }; const pick = (o, n) => o.w[n]; pick(box, 'setInterval')(() => pick(box, 'fetch')('/api/x'), 3000);",
    "const text = ['setInterval(() => fetch(', \"'/api/x'\", '), 3000)'].join(''); (0, eval)(text);",
    "Promise.resolve(\"setInterval(() => fetch('/api/x'), 3000)\").then((code) => new Function(code)());",
  ];
  for (const code of writings) assert.ok(codes(await idleRun(code)).includes('IDLE_REPEAT_READ'), `not caught: ${code}`);
});
