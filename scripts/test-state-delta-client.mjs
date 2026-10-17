// G8L-211: browser-side apply logic (dashboard/state-delta.js) and its app.js wiring.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout };
context.globalThis = context;
vm.runInNewContext(read('../ops/ro-stack/dashboard/state-delta.js'), context);
const { project, createLabelHold, createDeltaClient } = context.StateDelta;

function clientHarness(getState = () => null) {
  const log = { applied: [], fulls: [], reconnects: [], flashes: 0 };
  const client = createDeltaClient({
    getState,
    apply: (partial, meta) => log.applied.push({ partial, meta }),
    fullState: (body) => log.fulls.push(body),
    reconnect: (id) => log.reconnects.push(id),
    flashSupply: () => { log.flashes += 1; },
  });
  return { client, log };
}
const fullEvent = (seq, f = {}, epoch = 'e1') => ({ v: 1, t: 'full', cid: 7, epoch, seq, f: { phase: 'AUTO_FARM', hp: [10, 10], ...f }, state: { character: { charId: 7 }, n: seq } });
const deltaEvent = (seq, f = {}, epoch = 'e1') => ({ v: 1, t: 'delta', cid: 7, epoch, seq, f });

test('project maps Native fields onto the partial /api/state shape', () => {
  const out = project({ phase: 'SUPPLY', hp: [3, 9], sp: [1, 2], zeny: 50, map: 'prt', x: 1, y: 2 }, 7, null);
  assert.deepEqual(JSON.parse(JSON.stringify(out.character)), { charId: 7, hp: 3, maxHp: 9, sp: 1, maxSp: 2, zeny: 50, map: 'prt', x: 1, y: 2 });
  assert.equal(out.derived.runtimePhase, 'SUPPLY');
  assert.equal(out.running, true);
  assert.equal(out.partial, true);
  assert.equal(project({ phase: 'IDLE' }, 7, null).running, false);
  assert.equal(project({ phase: 'AUTO_FARM' }, 7, { derived: { supplyPhase: 'SUPPLY' } }).derived.supplyPhase, null);
  assert.equal(project({ phase: 'IDLE' }, 7, { derived: { supplyPhase: 'SUPPLY' } }).running, false, 'authoritative stop clears the supply overlay');
  assert.equal('running' in project({ hp: [1, 2] }, 7, null), false, 'hp-only delta does not touch running');
});

test('hp, sp, zeny and weight deltas reach the fields the UI renders (derived wins over character in setCharacter)', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(1));
  assert.equal(client.handle('delta', deltaEvent(2, { hp: [4, 9], sp: [5, 6], zeny: 1234, weight: [700, 2000] })), 'applied');
  const { derived, character } = JSON.parse(JSON.stringify(log.applied.at(-1).partial));
  assert.deepEqual(derived, { hp: 4, maxHp: 9, sp: 5, maxSp: 6, weight: 700, maxWeight: 2000, zeny: 1234 });
  assert.deepEqual(character, { charId: 7, hp: 4, maxHp: 9, sp: 5, maxSp: 6, zeny: 1234 });
  // The renderer prefers derived.* (stale values from the last full would otherwise win) and shows derived weight.
  const app = read('../ops/ro-stack/dashboard/app.js');
  assert.match(app, /finiteNumber\(derived\?\.hp \?\? c\.hp\)/);
  assert.match(app, /\$\('#weight'\)\.textContent = finiteNumber\(derived\?\.weight\)/);
  // A weight-only delta must not clobber hp.
  client.handle('delta', deltaEvent(3, { weight: [10, 2000] }));
  const only = JSON.parse(JSON.stringify(log.applied.at(-1).partial.derived));
  assert.deepEqual(only, { weight: 10, maxWeight: 2000 });
});

test('ordering: full sets the baseline, next seq applies, duplicates are ignored', () => {
  const { client, log } = clientHarness();
  assert.equal(client.handle('delta', deltaEvent(1)), 'wait', 'no baseline yet');
  assert.equal(client.handle('full', fullEvent(5)), 'full');
  assert.equal(client.lastId(), 'e1:5');
  assert.deepEqual(log.fulls, [{ character: { charId: 7 }, n: 5 }]);
  assert.equal(client.handle('delta', deltaEvent(6, { zeny: 1 })), 'applied');
  assert.equal(client.handle('delta', deltaEvent(6, { zeny: 99 })), 'dup');
  assert.equal(client.handle('delta', deltaEvent(4, { zeny: 99 })), 'dup');
  assert.equal(client.lastId(), 'e1:6');
  assert.equal(log.applied.at(-1).partial.character.zeny, 1);
  assert.equal(log.reconnects.length, 0);
});

test('a skipped seq reconnects with the last applied id', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(5));
  client.handle('delta', deltaEvent(6));
  assert.equal(client.handle('delta', deltaEvent(8)), 'gap');
  assert.deepEqual(log.reconnects, ['e1:6']);
  assert.equal(log.applied.length, 2, 'the out-of-order delta is not applied');
});

test('an epoch change drops local state and reconnects without an id', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(500));
  assert.equal(client.handle('delta', deltaEvent(1, {}, 'e2')), 'epoch');
  assert.deepEqual(log.reconnects, [null]);
  assert.equal(client.lastId(), null);
  assert.equal(client.handle('delta', deltaEvent(2, {}, 'e2')), 'wait');
  client.handle('full', fullEvent(2, {}, 'e2'));
  assert.equal(client.lastId(), 'e2:2');
});

test('resync event and a heartbeat ahead of the client both reopen the stream', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(5));
  assert.equal(client.handle('heartbeat', { timestamp: 1, epoch: 'e1', seq: 5 }), 'ok');
  assert.equal(client.handle('heartbeat', { timestamp: 1 }), 'ok');
  assert.equal(client.handle('heartbeat', { timestamp: 1, epoch: 'e1', seq: 7 }), 'tail-gap');
  assert.equal(client.handle('resync', { reason: 'gap' }), 'resync');
  assert.deepEqual(log.reconnects, ['e1:5', 'e1:5']);
});

test('deltas are applied without any /api/state read: only apply() is called', () => {
  const { client, log } = clientHarness(() => ({ derived: {} }));
  client.handle('full', fullEvent(1));
  for (let seq = 2; seq < 12; seq += 1) client.handle('delta', deltaEvent(seq, { hp: [seq, 10] }));
  assert.equal(log.applied.length, 11);
  assert.equal(log.fulls.length, 1);
});

test('cycles.supply growing without a SUPPLY phase flashes 補給中 once', () => {
  const { client, log } = clientHarness();
  client.handle('full', fullEvent(1, { cycles: { supply: 3 } }));
  client.handle('delta', deltaEvent(2, { cycles: { supply: 4 }, phase: 'SUPPLY' }));
  assert.equal(log.flashes, 0, 'the phase was seen: no replay needed');
  client.handle('delta', deltaEvent(3, { phase: 'AUTO_FARM' }));
  client.handle('full', fullEvent(9, { cycles: { supply: 6 } }));
  assert.equal(log.flashes, 1, 'two supplies happened while disconnected');
  client.handle('delta', deltaEvent(10, { cycles: { supply: 6 } }));
  assert.equal(log.flashes, 1);
});

function holdHarness() {
  let now = 0;
  const timers = [];
  const written = [];
  const hold = createLabelHold({
    minMs: 1500, now: () => now, write: (label) => written.push(label),
    setTimer: (fn, ms) => { const timer = { fn, at: now + ms }; timers.push(timer); return timer; },
    clearTimer: (timer) => { if (timer) timer.cleared = true; },
  });
  const advance = (ms) => {
    now += ms;
    for (const timer of timers.filter((t) => !t.cleared && !t.fired && t.at <= now)) { timer.fired = true; timer.fn(); }
  };
  return { hold, written, advance };
}

test('補給中 is shown at least 1.5 s even when the phase flips back at once', () => {
  const { hold, written, advance } = holdHarness();
  hold.show('掛機中');
  hold.show('補給中');
  advance(300);
  hold.show('掛機中');
  assert.deepEqual(written, ['掛機中', '補給中'], 'held');
  advance(1000);
  assert.deepEqual(written, ['掛機中', '補給中'], 'still held at 1.3 s');
  advance(300);
  assert.deepEqual(written, ['掛機中', '補給中', '掛機中']);
});

test('the hold applies only to 補給中: other labels switch immediately and the latest wins', () => {
  const { hold, written, advance } = holdHarness();
  hold.show('待機中');
  hold.show('掛機中');
  assert.deepEqual(written, ['待機中', '掛機中']);
  hold.show('補給中');
  hold.show('待機中');
  hold.show('掛機中');
  advance(1500);
  assert.deepEqual(written, ['待機中', '掛機中', '補給中', '掛機中']);
  hold.show('補給中');
  advance(2000);
  hold.show('掛機中');
  assert.equal(written.at(-1), '掛機中', 'after the minimum, no delay');
});

test('flash() replays a missed supply for the minimum time, then shows the current label', () => {
  const { hold, written, advance } = holdHarness();
  hold.show('掛機中');
  hold.flash();
  hold.show('掛機中');
  assert.deepEqual(written, ['掛機中', '補給中']);
  advance(1500);
  assert.deepEqual(written, ['掛機中', '補給中', '掛機中']);
});

test('app.js wiring: full/delta/resync listeners, reopen with the last id, #status only through the hold', () => {
  const source = read('../ops/ro-stack/dashboard/app.js');
  assert.match(source, /for \(const type of \['full', 'delta', 'resync', 'gone'\]\)/);
  assert.match(source, /data = JSON\.parse\(event\.data\);\s*result = stateDeltaClient\?\.handle\(type, data\)/);
  assert.match(source, /&lastEventId=\$\{encodeURIComponent\(lastId\)\}/);
  assert.match(source, /document\.addEventListener\('visibilitychange', \(\) => \{\s*if \(!document\.hidden && stateStream && !stateStreamSession\.isTaken\(\) && !connectionLock\?\.isLocked\(\)\)\s*reopenStateStream/);
  assert.match(source, /createLabelHold\(\{ write: writeAfkStatus \}\)/);
  const apply = source.slice(source.indexOf('const stateDeltaClient'), source.indexOf('function reopenStateStream'));
  assert.doesNotMatch(apply, /api\(|fetch\(/, 'pushed events never reread /api/state');
  assert.match(read('../ops/ro-stack/dashboard/index.html'), /state-delta\.js[^\n]*defer/);
});

// ---- G8L-211 C1: Retry-After of the connect gate, the last try before the 30 s deadline, busy login text ----
const C1 = vm.runInNewContext(read('../ops/ro-stack/dashboard/state-delta.js') + '; StateDelta', { setTimeout, clearTimeout, AbortController, TextDecoder });
const appSource = read('../ops/ro-stack/dashboard/app.js');
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)); };
// A top-level `function name(` / `async function name(` of app.js up to its closing brace at column 0.
const appFunction = (head) => {
  const start = appSource.indexOf(`\n${head}`) + 1;
  assert.ok(start > 0, head);
  return appSource.slice(start, appSource.indexOf('\n}\n', start) + 3);
};
const appSlice = (start, end) => {
  const from = appSource.indexOf(start);
  assert.ok(from >= 0, start);
  return appSource.slice(from, appSource.indexOf(end, from + start.length));
};
function fakeClock() {
  let now = 0, serial = 0;
  const pending = new Map();
  return { now: () => now, pending,
    setTimer(fn, ms) { pending.set(++serial, { fn, at: now + ms, ms }); return serial; },
    clearTimer(id) { pending.delete(id); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn();
      }
      now = end;
    },
    // The earliest timer other than the 30 s deadline (reconnect tries are never armed for exactly 30 s here).
    retry() { return [...pending].filter(([, t]) => t.ms !== 30_000).sort((a, b) => a[1].at - b[1].at)[0]?.[1] ?? null; },
    runRetry() { const t = this.retry(); this.tick(t.at - now); return t.ms; } };
}
const failingSource = (status, headers) => new Promise((resolve) => {
  const source = new C1.StateEventSource('/api/state-stream', { fetcher: async () => ({ ok: false, status, body: null,
    headers: { get: (name) => headers[name] ?? null } }) });
  source.onerror = resolve;
});
const nativeFull = (seq) => JSON.stringify({ v: 1, t: 'full', cid: 7, epoch: 'e1', seq, f: { phase: 'AUTO_FARM', hp: [10, 10], inv: { gen: 1, d: [] } } });

// app.js stream code (lock, resubscriber, openStateStream, refreshOnce/refresh) with a fake clock, DOM and api().
function c1AppRig({ random = 0.5, interest = 'COMBAT_PAGE' } = {}) {
  const time = fakeClock(), streams = [], pages = [], nodes = new Map(), reads = [], applied = [];
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', dataset: {}, classList: { toggle() {}, contains: () => false }, focus() {}, addEventListener() {} });
    return nodes.get(selector);
  };
  const StateDelta = { ...C1,
    createConnectionLock: (options) => C1.createConnectionLock({ ...options, now: time.now }),
    createResubscriber: (options) => C1.createResubscriber({ ...options, now: time.now, random: () => random }),
    createQuestReread: (options) => C1.createQuestReread({ ...options, now: time.now }) };
  const c = vm.createContext({
    console: { error() {}, warn() {} }, setTimeout: time.setTimer, clearTimeout: time.clearTimer, setInterval: () => 1, clearInterval() {},
    location: { assign: (url) => pages.push(url) }, $: node, show() {}, window: { dispatchEvent() {} }, CustomEvent: class {},
    document: { visibilityState: 'visible', hidden: false, body: { children: [] }, addEventListener() {} },
    StateDelta, authenticated: true, inventoryLoading: false, webViewerId: 'fixture', interest,
    ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT_PAGE', QUEST_PAGE: 'QUEST_PAGE' }, policyForInterest: () => ({ statePollMs: 1000 }),
    stateStreamSession: C1.createStreamSession(() => 'page.c1'), stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0,
    nativeLogGeneration: 1, nativeLogCharacterId: 7, renderNativeLogFreshness() {}, combatLogReady: Promise.resolve({ handle: () => null }),
    lastState: { character: { charId: 7 }, derived: {} }, setAfkStatus() {}, restartStatePolling() {},
    showStateStreamTaken() {}, closeCombatStream() {}, applyChatReadiness() {}, streamWatchdog: null,
    applyStateBody: (body) => applied.push(body), answers: [],
    api: async (url) => { reads.push(url); const answer = c.answers.shift() ?? { body: {} }; if (answer.error) throw answer.error; return answer.body; },
    EventSource: class {
      constructor(url) { this.url = url; this.listeners = {}; this.readyState = 1; streams.push(this); }
      addEventListener(type, fn) { this.listeners[type] = fn; }
      close() { this.closed = true; this.readyState = 2; }
    },
  });
  c.currentWebInterest = () => c.interest;
  c.setInventoryLoading = (value) => { c.inventoryLoading = value; };
  c.stateDeltaClient = C1.createDeltaClient({ getState: () => c.lastState, fullState() {}, reconnect() {}, apply() {} });
  vm.runInContext(appSlice('function closeStateStream()', '// G8L-211: pushed full'), c);
  vm.runInContext(appSlice('function openStateStream(', 'function restartStatePolling'), c);
  vm.runInContext(appFunction('async function refreshOnce(') + appSlice('let stateRefreshInFlight = null', 'function syncAutomationControls('), c);
  const push = (type, data) => streams.at(-1).listeners[type]?.({ data });
  return { c, time, streams, pages, node, reads, applied, push,
    // A live stream whose full arrived 10 s ago (the next drop gets the immediate try).
    connect() { vm.runInContext('openStateStream()', c); push('full', nativeFull(1)); time.tick(10_000); },
    fail(error = {}) { streams.at(-1).onerror(error); },
    notAfter: () => new URL(streams.at(-1).url, 'http://fixture').searchParams.get('notAfter') };
}

test('c1: marked 503 RA=2 waits 2..3s even when backoff would be 8s', async () => {
  const marked = await failingSource(503, { 'retry-after': '2', 'x-ro-admission': '1' });
  assert.equal(marked.retryAfterMs, 2000);
  assert.equal(marked.admission, true, 'the stream reads the gate marker');
  assert.equal((await failingSource(503, { 'retry-after': '1' })).admission, false);
  for (const random of [0, 0.5, 0.99]) {
    const time = fakeClock();
    const retry = C1.createResubscriber({ ...time, random: () => random, isVisible: () => true, reopen() {} });
    retry.start(); retry.start(); retry.start(); retry.start(); // immediate, 1 s, 2 s, 4 s: the next backoff step is 8 s
    const wait = retry.start(marked.retryAfterMs, { admission: marked.admission });
    assert.ok(wait >= 2000 && wait <= 3000, `random ${random}: ${wait} ms`);
  }
  // app.js hands the 503 Retry-After and the marker of the stream error to the resubscriber.
  const a = c1AppRig();
  a.connect();
  for (let i = 0; i < 4; i += 1) { a.fail(new Error('network')); a.time.runRetry(); }
  a.fail(marked);
  const wait = a.time.retry().ms;
  assert.ok(wait >= 2000 && wait <= 3000, `page: ${wait} ms`);
});

test('c1: unmarked 503 retry-after 1 keeps W1 backoff (DB_QUEUE_FULL)', async () => {
  const unmarked = await failingSource(503, { 'retry-after': '1' });
  const time = fakeClock();
  const retry = C1.createResubscriber({ ...time, random: () => 0.5, isVisible: () => true, reopen() {} });
  retry.start(); retry.start(); retry.start(); retry.start();
  assert.equal(retry.start(unmarked.retryAfterMs, { admission: unmarked.admission }), 10_000, 'max(8 s backoff + 25%, Retry-After)');
  const a = c1AppRig();
  a.connect();
  for (let i = 0; i < 4; i += 1) { a.fail(new Error('network')); a.time.runRetry(); }
  a.fail(unmarked);
  assert.equal(a.time.retry().ms, 10_000, 'page: a DB_QUEUE_FULL 503 is not retried every 1..1.5 s');
});

test('c1: 429 retry-after is honoured', async () => {
  const a = c1AppRig();
  a.connect();
  a.fail(await failingSource(429, { 'retry-after': '5' }));
  const wait = a.time.retry().ms;
  assert.ok(wait >= 5000 && wait <= 7500, `stream 429: ${wait} ms`);
  // api() reads Retry-After and the marker of a 429 as well as a 503.
  const answer = (status, headers) => {
    const c = vm.createContext({ StateDelta: C1, connectionLock: null, inventoryLoading: false, location: { href: 'http://fixture/' }, URL, Headers,
      stateStreamSession: { generation: () => 1, isTaken: () => false, connect: () => ({ token: 't' }) }, performance: { now: () => 0 },
      AbortController, setTimeout, clearTimeout, webLatencyTrace: {}, parseServerTiming: () => null, stateStreamHeld: () => false, stateStreamTakenOver() {},
      fetch: async () => ({ status, ok: false, headers: { get: (name) => headers[name] ?? null }, text: async () => '{"error":"busy","code":"busy"}' }) });
    vm.runInContext(appSlice('const LOGIN_DOWN_MESSAGE', 'const characterBaseStatKeys'), c);
    return vm.runInContext("api('/api/state?view=full&interest=QUEST_PAGE')", c).then(() => null, (error) => error);
  };
  const limited = await answer(429, { 'retry-after': '3', 'x-ro-admission': '1' });
  assert.deepEqual([limited.status, limited.retryAfterMs, limited.admission], [429, 3000, true]);
  const plain = await answer(503, { 'retry-after': '1' });
  assert.deepEqual([plain.retryAfterMs, plain.admission], [1000, false]);
});

test('c1: next wait never past deadline minus 2.5s; none scheduled when less remains', () => {
  const time = fakeClock(), pages = [];
  const lock = C1.createConnectionLock({ ...time, onTimeout: () => pages.push('login') });
  const retry = C1.createResubscriber({ ...time, random: () => 0.5, isVisible: () => true, reopen() {} });
  lock.restored(); retry.reset(); time.tick(10_000);
  const tries = [];
  const dropped = () => { lock.lost(); const wait = retry.start(0, { notAfter: lock.remaining() }); if (retry.waiting()) tries.push(time.now() + wait); };
  const drop = time.now();
  dropped();
  while (retry.waiting()) { time.runRetry(); dropped(); }
  const deadline = drop + 30_000;
  assert.ok(tries.every((at) => at <= deadline - 2500), `tries ${tries.map((at) => at - drop)}`);
  assert.ok(tries.at(-1) >= deadline - 3000, `the last try ${tries.at(-1) - drop} ms after the drop still leaves time for the full`);
  assert.equal(retry.waiting(), false, 'less than 2.5 s left: nothing scheduled, the deadline decides');
  time.tick(deadline - time.now());
  assert.deepEqual(pages, ['login']);
  // The page: a Retry-After past the deadline is cut to the last try.
  const a = c1AppRig();
  a.connect();
  a.fail({ status: 503, retryAfterMs: 40_000 });
  assert.ok(a.time.retry().ms <= 30_000 - 2500, `page: ${a.time.retry().ms} ms`);
});

test('c1: last try spread 0..500ms across tabs dropped at the same instant', () => {
  const fires = [0, 0.25, 0.5, 0.75, 0.999].map((random) => {
    const time = fakeClock();
    const lock = C1.createConnectionLock({ ...time });
    const retry = C1.createResubscriber({ ...time, random: () => random, isVisible: () => true, reopen() {} });
    lock.restored(); retry.reset(); time.tick(10_000);
    lock.lost();
    return retry.start(40_000, { notAfter: lock.remaining() });
  });
  assert.ok(fires.every((at) => at >= 27_000 && at <= 27_500), `last tries at ${fires}`);
  assert.ok(Math.max(...fires) - Math.min(...fires) >= 400, `spread ${fires}`);
});

test('c1: a cut last try that fails schedules nothing more until reset', () => {
  // Spread 0.999 on the cut try, 0 on the next start: without the latch 30 s - 27 s - 2.5 s = 0.5 s is still left for another try.
  let random = 0.999;
  const time = fakeClock(), opened = [];
  const lock = C1.createConnectionLock({ ...time });
  const retry = C1.createResubscriber({ ...time, random: () => random, isVisible: () => true, reopen: () => opened.push(time.now()) });
  lock.restored(); retry.reset(); time.tick(10_000);
  const drop = time.now();
  lock.lost();
  const cut = retry.start(40_000, { admission: true, notAfter: lock.remaining() });
  assert.ok(cut >= 26_900 && cut <= 27_000, `cut to the last try: ${cut}`);
  time.runRetry();
  random = 0;
  time.tick(20); // the last try fails fast
  assert.equal(retry.start(0, { notAfter: lock.remaining() }), null, 'no second try after the cut one');
  assert.equal(retry.start(1000, { admission: true, notAfter: lock.remaining() }), null, 'whatever the error says');
  assert.equal(retry.waiting(), false);
  assert.deepEqual(opened.map((at) => at - drop), [cut]);
  // reset() (the stream came back) ends the latch: the next drop is scheduled again.
  retry.reset(); lock.restored(); time.tick(10_000); lock.lost();
  assert.equal(typeof retry.start(0, { notAfter: lock.remaining() }), 'number');
  assert.equal(retry.waiting(), true);
  // A first start with less than 2.5 s left (back from hidden near the deadline): nothing, not an at-once try.
  retry.reset();
  assert.equal(retry.start(0, { notAfter: 2400 }), null);
  assert.equal(retry.waiting(), false);
});

test('c1: stream url carries notAfter = remaining - 1.7s', () => {
  const a = c1AppRig();
  a.connect();
  assert.equal(a.notAfter(), null, 'a live stream has no deadline');
  a.fail(new Error('network'));
  a.time.runRetry(); // the immediate try, 50 ms after the drop
  assert.equal(a.notAfter(), String(30_000 - 50 - 1700));
  a.fail(new Error('network'));
  a.time.runRetry(); // + 1250 ms
  assert.equal(a.notAfter(), String(30_000 - 1300 - 1700));
});

// Login page: the entry reads, the password login and the resume press, with a fake api().
function c1LoginRig(route, { search = '', health = async () => ({ ok: true }) } = {}) {
  const nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', value: 'player', dataset: {}, disabled: false, noValidate: false, classList: { contains: () => false } });
    return nodes.get(selector);
  };
  const c = vm.createContext({ $: node, show() {}, setAuthLoading() {}, setMusicContext() {}, syncAudioControls() {}, window: {}, console: { error() {} },
    beginLatencyInteraction: () => null, completeLatencyInteraction: async () => {}, persistRememberedAccount() {}, showCharacterCreate() {},
    readLoginHealth: health, initialEntryTrace: null, URLSearchParams, document: { title: '' },
    location: { search, pathname: '/' }, history: { replaceState: (state, title, url) => { c.location.search = ''; c.replaced = url; } }, worldTreeReturnRequested: false, authenticated: false,
    api: async (url, options) => { const answer = route(url, options); if (answer instanceof Error) throw answer; return answer; } });
  vm.runInContext(appSlice('const LOGIN_DOWN_MESSAGE', 'const api = async'), c);
  vm.runInContext(appSlice('// The light follows the health check result itself', 'async function enter('), c);
  vm.runInContext(appFunction('function takeDisconnectedReturn(') + appFunction('async function enter(') + appFunction('function entryErrorMessage(') + appFunction('async function submitLoginResume('), c);
  vm.runInContext(appSlice("$('#loginForm').onsubmit = async", '\n};\n') + '\n};', c);
  return { c, node, initial: () => vm.runInContext(appSlice('enter(initialEntryTrace).then(', '\n});\n') + '\n});', c),
    submit: () => node('#loginForm').onsubmit({ preventDefault() {} }) };
}
const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status, code: message, payload: { error: message }, ...extra });

test('c1-ui: login 503/429 shows busy text, lamp not red, no password prompt', async () => {
  const BUSY = '伺服器忙碌，請稍後再登入', DOWN = '無法連上伺服器，請稍後再試';
  // Opening the page: the entry read meets a 503 (DB_QUEUE_FULL) or a 429.
  for (const error of [httpError(503, 'DB_QUEUE_FULL'), httpError(429, 'CONNECT_ADMISSION_RATE')]) {
    const page = c1LoginRig(() => error);
    page.initial(); await settle();
    assert.equal(page.node('#authError').textContent, BUSY, `entry ${error.status}`);
    assert.notEqual(page.node('#loginServerStatus').dataset.state, 'down', `entry ${error.status}: the light is not red`);
  }
  // Password login: the login POST meets a 503; the entry read after a good login meets a 429.
  for (const failing of ['/api/account', '/api/session?view=entry']) {
    const page = c1LoginRig((url) => (url === failing ? httpError(failing === '/api/account' ? 503 : 429, 'busy') : {}));
    await page.submit();
    assert.equal(page.node('#authError').textContent, BUSY, failing);
    assert.notEqual(page.node('#loginServerStatus').dataset.state, 'down', `${failing}: the light is not red`);
  }
  // Back from the 30 s redirect: the resume press meets a 503 and stays a resume press (no password asked).
  const resume = c1LoginRig(() => httpError(503, 'DB_QUEUE_FULL'));
  vm.runInContext("showLoginPage(true, '')", resume.c);
  await resume.submit();
  assert.equal(resume.node('#authError').textContent, BUSY);
  assert.notEqual(resume.node('#loginServerStatus').dataset.state, 'down');
  assert.equal(vm.runInContext('sessionResume', resume.c), true, 'the next press still needs no password');
  assert.equal(resume.node('#loginForm').noValidate, true);
  // Unchanged: a too-many-attempts 429 of the password login keeps its own text; a dead server is still "down".
  const throttled = c1LoginRig((url) => (url === '/api/account' ? httpError(429, '登入嘗試過多，請五分鐘後再試') : {}));
  await throttled.submit();
  assert.equal(throttled.node('#authError').textContent, '登入嘗試過多，請五分鐘後再試');
  for (const error of [new TypeError('Failed to fetch'), httpError(502, '操作失敗', { code: 'NON_JSON_RESPONSE' }),
    httpError(503, '操作失敗', { code: 'NON_JSON_RESPONSE' })]) {
    const page = c1LoginRig(() => error);
    page.initial(); await settle();
    assert.equal(page.node('#authError').textContent, DOWN, `${error.status ?? error.name}: down`);
    assert.equal(page.node('#loginServerStatus').dataset.state, 'down');
  }
});

test('c1-ui: first open after the 30 s redirect while busy keeps the resume form; the light follows health, never red', async () => {
  const BUSY = '伺服器忙碌，請稍後再登入';
  const calls = [];
  const page = c1LoginRig((url, options) => { calls.push(`${options?.method ?? 'GET'} ${url}`); return httpError(503, 'DB_QUEUE_FULL'); },
    { search: '?disconnected=1' });
  page.initial(); await settle();
  assert.equal(page.node('#authError').textContent, BUSY);
  assert.equal(vm.runInContext('sessionResume', page.c), true, 'no password asked');
  assert.equal(page.node('#loginForm').noValidate, true);
  assert.equal(page.c.location.search, '', 'the redirect marker is dropped (a reload is clean, the press is not sent back here)');
  assert.equal(page.node('#loginServerStatus').dataset.state, 'ok', 'the health answer still paints the light');
  // The press is a resume press (no POST /api/account); still busy: same text, still no password.
  await page.submit();
  assert.ok(!calls.includes('POST /api/account'), calls.join());
  assert.equal(page.node('#authError').textContent, BUSY);
  assert.equal(vm.runInContext('sessionResume', page.c), true);
  // A health check that does not answer ok leaves the light as it is (never 無法連線 for a busy server).
  for (const health of [async () => ({ ok: false }), async () => { throw httpError(503, 'DB_QUEUE_FULL'); }]) {
    const slow = c1LoginRig(() => httpError(429, 'CONNECT_ADMISSION_RATE'), { search: '?disconnected=1', health });
    slow.initial(); await settle();
    assert.equal(slow.node('#authError').textContent, BUSY);
    assert.notEqual(slow.node('#loginServerStatus').dataset.state, 'down');
    assert.notEqual(slow.node('#loginServerStatus').dataset.state, 'ok');
  }
  // A plain first open (no redirect) while busy: busy text, the light from health, the normal form.
  const plain = c1LoginRig(() => httpError(503, 'DB_QUEUE_FULL'));
  plain.initial(); await settle();
  assert.equal(plain.node('#authError').textContent, BUSY);
  assert.equal(plain.node('#loginServerStatus').dataset.state, 'ok');
  assert.equal(vm.runInContext('sessionResume', plain.c), false);
});

test('c1-ui: quest page marked 503 re-reads once after RA, lamp unchanged', async () => {
  const a = c1AppRig({ interest: 'QUEST_PAGE' });
  a.connect();
  const lamp = a.node('#worldLamp');
  lamp.textContent = '世界伺服器正常';
  const beat = () => a.push('heartbeat', JSON.stringify({ epoch: 'e1', seq: 1 }));
  const busy = () => ({ error: httpError(503, 'CONNECT_ADMISSION_QUEUE', { retryAfterMs: 2000, admission: true }) });
  a.c.answers.push(busy(), { body: { derived: {} } });
  await vm.runInContext('refresh({ full: true })', a.c);
  assert.equal(lamp.textContent, '世界伺服器正常', 'a busy gate is not 無法連線');
  assert.equal(a.reads.length, 1);
  a.time.tick(1000); beat(); await settle();
  assert.equal(a.reads.length, 1, 'not before Retry-After');
  a.time.tick(1000); beat(); await settle();
  assert.equal(a.reads.length, 2, 'read again on the first push after Retry-After');
  beat(); await settle();
  assert.equal(a.reads.length, 2, 'once');
  assert.equal(a.applied.length, 1);
  // Still loading (pushPending): read again on the next full, not on a heartbeat.
  a.c.answers.push({ body: { pushPending: true } }, { body: { derived: {} } });
  await vm.runInContext('refresh({ full: true })', a.c);
  assert.equal(a.applied.length, 1, 'a loading body is not applied');
  a.time.tick(5000); beat(); await settle();
  assert.equal(a.reads.length, 3);
  a.push('full', nativeFull(2)); await settle();
  assert.equal(a.reads.length, 4, 'read again after the next full');
  assert.equal(a.applied.length, 2);
  // At most two re-reads, and no timer ever reads.
  a.c.answers.push(busy(), busy(), busy(), busy());
  await vm.runInContext('refresh({ full: true })', a.c);
  for (let i = 0; i < 4; i += 1) { a.time.tick(3000); beat(); await settle(); }
  assert.equal(a.reads.length, 4 + 1 + 2, 'busy, then two re-reads, then nothing');
  assert.equal(lamp.textContent, '世界伺服器正常');
  assert.deepEqual([...a.time.pending.values()].filter((t) => /refresh|api\(/.test(String(t.fn))), []);
});
