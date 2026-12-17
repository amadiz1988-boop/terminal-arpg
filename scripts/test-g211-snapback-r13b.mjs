// G8L-211 r13b: real push stream drops lock the screen; degraded waits on the open transport.
// (overlay + inert root, last data kept), the client resubscribes in the background (doubling backoff, 30 s cap, jitter, never
// /api/state polling), a full unlocks it (after the full is applied), and 30 s without a full sends the player to the login page.
// The login page paints its server light from its own health check and never hangs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
const runClassic = (source, context) => runClassicAppInContext(source, context, appSource);

const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: deltaContext, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});
const appSource = readFileSync(new URL(process.env.G211_APP_JS ?? '../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL(process.env.G211_STYLES ?? '../ops/ro-stack/dashboard/styles.css', import.meta.url), 'utf8');
const html = readFileSync(new URL(process.env.G211_INDEX ?? '../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
const slice = (from, to) => {
  const start = appSource.indexOf(from);
  assert.ok(start >= 0, `app.js has ${from}`);
  const end = appSource.indexOf(to, start + from.length);
  assert.ok(end > start, `app.js has ${to}`);
  return appSource.slice(start, end);
};

function node(name) {
  return { tagName: name, inert: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
}
function fixture() {
  const elements = new Map();
  const el = (selector) => {
    if (!elements.has(selector)) {
      const classes = new Set(['hidden']);
      const e = { textContent: '', dataset: {}, inert: false, classes, classList: { contains: (n) => classes.has(n), toggle: (n, on) => (on ? classes.add(n) : classes.delete(n)) }, focus() { this.focused = true; }, addEventListener() {}, contains: (t) => t === e || t?.insideOverlay === true };
      elements.set(selector, e);
    }
    return elements.get(selector);
  };
  el('#status').textContent = '待機中';
  el('#game').classes.clear();
  const streams = [], timers = [], refreshes = [], handlers = {}, assigned = [];
  const clock = { now: 1_000_000 };
  const bodyChildren = [node('SECTION'), node('MAIN'), node('AUDIO'), node('SCRIPT'), el('#connectionLock')];
  const document = {
    visibilityState: 'visible', hidden: false, body: { children: bodyChildren },
    addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
  };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, setAfkStatus: (label) => { if (['掛機中', '補給中', '待機中'].includes(label)) el('#status').textContent = label; }, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    Date: { now: () => clock.now }, authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE' }, currentWebInterest: () => 'COMBAT_PAGE', document,
    location: { assign: (url) => assigned.push(url) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: (fn) => { c.intervalFn = fn; return 1; }, clearInterval() {},
    $: el, refresh: (arg) => { refreshes.push(arg); return Promise.resolve(); }, fillInventoryMetadata: () => {}, restartPositionPolling() {}, policyForInterest: () => ({ statePollMs: 5000 }),
    EventSource: class { constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; streams.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } close() { this.closed = true; this.readyState = 2; } },
    crypto: { randomUUID: () => 'tok' }, URL, encodeURIComponent, StateDelta: deltaContext.StateDelta,
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamHeartbeatMs: 15_000, streamWatchdog: null,
    stateStreamSession: deltaContext.StateDelta.createStreamSession(() => 'tok'), lastState: { character: { charId: 7 } }, connectionLock: null,
    applied: [],
  });
  const record = () => c.applied.push(el('#connectionLock').classes.has('hidden') ? 'unlocked' : 'locked');
  c.stateDeltaClient = deltaContext.StateDelta.createDeltaClient({ getState: () => c.lastState, apply: record, fullState: record, reconnect() {}, flashSupply() {} });
  runClassic(slice('// Belt for the inert root', 'function stateStreamHealthy()'), c);
  runClassic(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  runClassic(slice('function openStateStream(', 'function setCharacterHeader'), c);
  runClassic('openStateStream()', c);
  const fire = (type, data) => streams.at(-1).listeners[type]?.({ data: JSON.stringify(data), lastEventId: '' });
  const live = () => timers.filter((t) => t.live);
  return { c, el, streams, timers, refreshes, clock, fire, handlers, assigned, bodyChildren, live, startPolling: () => runClassic('restartStatePolling()', c) };
}
const FULL = { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } };
const WAITING = { timestamp: 1 };
const GONE = { v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 2, reason: 'left' };
const lockHidden = (h) => h.el('#connectionLock').classes.has('hidden');
// start() always arms the retry right after lost() armed the deadline, so the newest timer is the pending retry.
const retryTimers = (h) => [h.timers.at(-1)];

const triggers = {
  'EventSource error': (h) => h.streams.at(-1).onerror(),
  'silent stream (no heartbeat for two intervals)': (h) => { h.startPolling(); h.clock.now += 40_000; h.c.intervalFn(); },
};

test('waiting: degraded preserves interaction and shown values without a failure deadline or reads', () => {
  const h = fixture(); h.fire('full', FULL); h.refreshes.length = 0;
  h.fire('heartbeat', WAITING);
  assert.equal(lockHidden(h), true);
  assert.ok(h.bodyChildren.every(n => !n.inert));
  assert.equal(h.streams.at(-1).readyState, 1);
  assert.equal(h.c.lastState.character.charId, 7);
  assert.deepEqual(h.refreshes, []);
  assert.equal(h.live().length, 0);
});

// G8L-211 W3a: a Native gone (character not resident) is not a drop (the stream is live); it shows 待機中, never locks.
test('waiting: gone keeps the stream and interaction, arms no timer and reads nothing', () => {
  const h = fixture(); h.fire('full', FULL); h.refreshes.length = 0;
  const timers = h.live().length;
  h.fire('gone', GONE);
  assert.equal(lockHidden(h), true, 'no lock overlay');
  assert.ok(h.bodyChildren.every(n => !n.inert));
  assert.equal(h.streams.length, 1);
  assert.equal(h.streams.at(-1).readyState, 1);
  assert.equal(h.c.stateDeltaClient.goneReason(), 'NOT_RESIDENT');
  assert.equal(h.el('#status').textContent, '待機中', 'gone shows one of the three AFK statuses');
  assert.equal(h.el('#game').dataset.characterPresence, undefined, 'no new status text or marker');
  assert.equal(h.el('#automationNotice').textContent, '');
  assert.deepEqual(h.refreshes, []);
  assert.equal(h.live().length, timers, 'no retry or deadline timer');
});

for (const [name, trigger] of Object.entries(triggers)) {
  test(`lock: ${name} locks the whole screen at once, keeps the last data, no polling`, () => {
    const h = fixture();
    h.fire('full', FULL);
    assert.equal(lockHidden(h), true, 'unlocked while healthy');
    h.refreshes.length = 0;
    trigger(h);
    assert.equal(lockHidden(h), false, 'overlay shown');
    const roots = h.bodyChildren.filter((n) => ['SECTION', 'MAIN', 'AUDIO'].includes(n.tagName));
    assert.ok(roots.every((n) => n.inert === true && n.attrs['aria-hidden'] === 'true'), 'every root is inert + aria-hidden (nothing clickable or focusable)');
    assert.equal(h.el('#connectionLock').inert, false, 'the overlay itself stays interactive');
    assert.equal(h.el('#connectionLock').focused, true, 'focus moves to the overlay');
    assert.equal(h.el('#connectionLockCount').textContent, '1', 'first attempt is shown as 第 1 次, never 0');
    assert.equal(h.c.lastState.character.charId, 7, 'last data kept');
    assert.deepEqual(h.refreshes, [], 'no /api/state');
  });
}

test('lock: the guards drop clicks/keys outside the overlay while locked, and nothing when unlocked', () => {
  const h = fixture();
  const ev = (type, extra = {}) => { const e = { type, target: {}, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...extra }; for (const fn of h.handlers[type] ?? []) fn(e); return e; };
  assert.ok(h.handlers.click?.length && h.handlers.keydown?.length && h.handlers.submit?.length, 'capture guards registered');
  assert.equal(ev('click').stopped, false, 'unlocked: untouched');
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  for (const type of ['click', 'keydown', 'submit', 'pointerdown']) {
    const e = ev(type);
    assert.equal(e.prevented && e.stopped, true, `${type} outside the overlay is dropped`);
  }
  const inside = ev('keydown', { key: 'Tab', target: { insideOverlay: true } });
  assert.equal(inside.stopped, false);
  assert.equal(inside.prevented, true, 'Tab inside the overlay keeps the focus trapped');
});

test('lock: the attempt number starts at 1 and counts up with every failed reconnect attempt after the immediate one', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  assert.equal(h.el('#connectionLockCount').textContent, '1', 'shown as soon as the first attempt is scheduled');
  retryTimers(h).at(-1).fn(); // the immediate retry (0..100 ms)
  h.streams.at(-1).onerror(); // it fails (e.g. the Dashboard is restarting): not counted, still attempt 1
  assert.equal(h.el('#connectionLockCount').textContent, '1');
  for (let n = 1; n <= 4; n += 1) {
    retryTimers(h).at(-1).fn(); // the retry reopens the stream: still attempt n
    assert.equal(h.el('#connectionLockCount').textContent, String(n));
    h.streams.at(-1).onerror(); // it fails again: attempt n + 1 is scheduled
    assert.equal(h.el('#connectionLockCount').textContent, String(n + 1));
  }
  assert.equal(lockHidden(h), false);
});

test('texts: title, subtitle and login message are exactly the ruling (code points)', () => {
  const cp = (t) => [...t].map((ch) => ch.codePointAt(0).toString(16)).join(' ');
  const title = html.match(/id="connectionLockTitle">([^<]*)</)?.[1];
  assert.equal(cp(title), cp('與伺服器的連線中斷'));
  const sub = html.match(/id="connectionLockText">(.*?)<\/p>/)?.[1];
  assert.equal(cp(sub), cp('正在重新連線…（第 <span id="connectionLockCount">1</span> 次）'));
  assert.ok(sub.includes('\u2026') && sub.includes('\uFF08') && sub.includes('\uFF09'));
  const msg = appSource.match(/const LOGIN_DOWN_MESSAGE = '([^']*)'/)?.[1];
  assert.equal(cp(msg), cp('無法連上伺服器，請稍後再試'));
  assert.ok(msg.includes('\uFF0C'));
});

test('lock: first retry 0..100 ms, then backoff doubles 1,2,4,8,16 and caps at 30 s, each +0..50% jitter; zero polling in between', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  const delays = [];
  for (let i = 0; i < 9; i += 1) {
    const retry = retryTimers(h).at(-1);
    delays.push(retry.ms);
    retry.live = false;
    retry.fn();
    h.streams.at(-1).onerror();
  }
  assert.ok(delays[0] >= 0 && delays[0] <= 100, `attempt 1 is immediate: ${delays[0]}`);
  delays.slice(1).forEach((ms, i) => {
    const base = Math.min(30_000, 1000 * 2 ** i);
    assert.ok(ms >= base && ms <= Math.min(30_000, base * 1.5), `attempt ${i + 2}: ${ms} in [${base}, ${Math.min(30_000, base * 1.5)}]`);
  });
  assert.ok(delays[6] >= 30_000 && delays.every((ms) => ms <= 30_000), 'the whole wait including jitter is capped at 30 s');
  assert.deepEqual(h.refreshes, []);
});

test('lock: 30 s after the FIRST drop without a full the player goes to the login page; later failures do not extend it', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  const deadline = h.live().find((t) => t.ms === 30_000);
  assert.ok(deadline, 'a 30 s timer starts at the drop');
  for (let i = 0; i < 3; i += 1) { retryTimers(h).at(-1).fn(); h.streams.at(-1).onerror(); }
  assert.equal(h.timers.filter((t) => t.ms === 30_000 && t.live).length >= 1, true);
  assert.equal(deadline.live, true, 'the original deadline is untouched by retries');
  assert.deepEqual(h.assigned, []);
  deadline.fn();
  assert.deepEqual(h.assigned, ['/?disconnected=1']);
});

test('lock: a full before 30 s cancels the redirect; the unlock happens only after the full was applied', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.c.applied.length = 0;
  h.streams.at(-1).onerror();
  const deadline = h.live().find((t) => t.ms === 30_000);
  retryTimers(h).at(-1).fn();
  // a reopened stream that only sends heartbeat / delta / cold does not unlock
  h.fire('heartbeat', { v: 1, t: 'heartbeat' });
  h.fire('cold', {});
  assert.equal(lockHidden(h), false, 'still locked before the full');
  h.fire('full', FULL);
  assert.equal(lockHidden(h), true, 'unlocked by the full');
  assert.deepEqual(h.c.applied, ['locked'], 'the full was applied while the screen was still locked');
  assert.equal(deadline.live, false, 'redirect timer cancelled');
  assert.ok(h.bodyChildren.every((n) => n.inert === false && !('aria-hidden' in (n.attrs ?? {}))), 'roots interactive again');
  deadline.fn?.call(null); // even a stale firing must not redirect after the unlock
  assert.deepEqual(h.assigned, []);
});

test('lock: a mutating api() call is refused while locked, GET is not', async () => {
  const calls = [];
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    stateStreamSession: { isTaken: () => false, generation: () => 0 }, performance: { now: () => 1 }, URL, Headers, location: { href: 'http://x/' }, globalThis: {},
    setTimeout, clearTimeout, AbortController, webLatencyTrace: { enabled: false },
    fetch: async (url, o) => { calls.push([url, o?.method ?? 'GET']); return { ok: true, status: 200, headers: { get: (k) => (k === 'content-type' ? 'application/json' : null) }, text: async () => '{"ok":true}' }; },
    parseServerTiming: () => [],
  });
  runClassic(slice('let connectionLock = null;', 'const characterBaseStatKeys'), c);
  runClassic('connectionLock = { isLocked: () => true }', c);
  await assert.rejects(() => runClassic("api('/api/item-action', { method: 'POST' })", c), /連線中斷/);
  assert.deepEqual(calls, []);
  assert.equal((await runClassic("api('/api/session')", c)).ok, true);
});

test('login: a request that never answers aborts at the timeout with the down message', async () => {
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    stateStreamSession: { isTaken: () => false, generation: () => 0 }, performance: { now: () => 1 }, URL, Headers, location: { href: 'http://x/' }, globalThis: {},
    setTimeout, clearTimeout, AbortController, webLatencyTrace: { enabled: false }, parseServerTiming: () => [],
    fetch: (url, o) => new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
  });
  runClassic(slice('let connectionLock = null;', 'const characterBaseStatKeys'), c);
  const started = Date.now();
  await assert.rejects(() => runClassic("api('/api/account', { method: 'POST', timeoutMs: 30 })", c), (e) => e.message === runClassic('LOGIN_DOWN_MESSAGE', c) && e.code === 'SERVER_UNREACHABLE');
  assert.ok(Date.now() - started < 1000);
});

function loginContext({ health, sessionError = null }) {
  const els = new Map();
  const $ = (s) => els.get(s) ?? els.set(s, { textContent: '', dataset: {}, disabled: false, value: '', classList: { add() {}, remove() {}, toggle() {} } }).get(s);
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    $, URLSearchParams, location: { search: '' }, history: { replaceState() {} }, document: { title: '' }, sessionStorage: { removeItem() {} }, releaseReauthPendingKey: 'k',
    api: async (url) => { if (url.startsWith('/api/health')) { if (health instanceof Error) throw health; return health; } if (sessionError) throw sessionError; return { account: null }; },
    setTimeout, applyObservationPolicy() {}, applyWebExperienceTelemetry() {}, syncSupportDebugBanner() {}, syncDiscordUi() {}, syncGoogleUi() {},
    restartWebActivityHeartbeat() {}, applyCombatStreamState() {}, setAuthLoading() {}, setMusicContext() {}, show() {}, syncAudioControls() {}, accountCredentials: null,
    LOGIN_REQUEST_TIMEOUT_MS: 8000,
  });
  runClassic(`const LOGIN_DOWN_MESSAGE = 'DOWN'; ${slice('async function readLoginHealth(', 'async function hydrateCharacterSelectionEquipment')}`, c);
  runClassic('let disconnectedReturn = false;' + slice('function oauthReturnNotice()', 'async function beginOAuthAccountAction'), c);
  runClassic(slice('// The light follows the health check result', "  if (session.discord?.accessGate) {") + '}', c);
  return { c, $ };
}

test('login page: the server light is red when the health check says down, green when it says ok', async () => {
  const down = loginContext({ health: { ok: false } });
  await runClassic('enter()', down.c);
  assert.equal(down.$('#loginServerStatus').dataset.state, 'down');
  assert.equal(down.$('#authError').textContent, 'DOWN');
  assert.equal(down.$('#loginSubmit').disabled, false);
  const ok = loginContext({ health: { ok: true } });
  await runClassic('enter()', ok.c);
  assert.equal(ok.$('#loginServerStatus').dataset.state, 'ok');
  assert.equal(ok.$('#authError').textContent, '');
});

test('login page: the redirect param adds no message of its own; the light and message follow the health check', async () => {
  const healthy = loginContext({ health: { ok: true } });
  healthy.c.location.search = '?disconnected=1';
  await runClassic('enter()', healthy.c);
  assert.equal(healthy.$('#authError').textContent, '', 'r14: healthy and no session: the normal login form, no message');
  assert.equal(healthy.$('#loginServerStatus').dataset.state, 'ok', 'a healthy server is not painted red just because of the param');
  const broken = loginContext({ health: { ok: false } });
  broken.c.location.search = '?disconnected=1';
  await runClassic('enter()', broken.c);
  assert.equal(broken.$('#loginServerStatus').dataset.state, 'down');
  const dead = loginContext({ health: Object.assign(new Error('x'), { code: 'SERVER_UNREACHABLE' }) });
  await assert.rejects(() => runClassic('enter()', dead.c));
});

test('login page: a failed or timed-out login shows the message and re-enables the button', async () => {
  for (const error of [Object.assign(new Error('x'), { code: 'SERVER_UNREACHABLE' }), Object.assign(new Error('boom'), { status: 502 }), new TypeError('Failed to fetch')]) {
    const els = new Map();
    const $ = (s) => els.get(s) ?? els.set(s, { textContent: '', dataset: {}, disabled: false, value: 'a' }).get(s);
    const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
      $, window: {}, event: null, beginLatencyInteraction: () => ({}), completeLatencyInteraction: async () => {}, setAuthLoading() {}, persistRememberedAccount() {},
      api: async () => { throw error; }, enter: async () => {}, showCharacterCreate() {}, LOGIN_REQUEST_TIMEOUT_MS: 8000,
    });
    runClassic(`const LOGIN_DOWN_MESSAGE = 'DOWN'; ${slice('// The light follows the health check result', 'async function enter(')}`, c);
    runClassic(slice("$('#loginForm').onsubmit = async", '// Character creation (CI-824'), c);
    await $('#loginForm').onsubmit({ preventDefault() {} });
    assert.equal($('#authError').textContent, 'DOWN', String(error));
    assert.equal($('#loginServerStatus').dataset.state, 'down');
    assert.equal($('#loginSubmit').disabled, false, 'button re-enabled');
  }
  const wrong = Object.assign(new Error('密碼錯誤'), { status: 401 });
  const els = new Map();
  const $ = (s) => els.get(s) ?? els.set(s, { textContent: '', dataset: {}, disabled: false, value: 'a' }).get(s);
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){}, $, window: {}, beginLatencyInteraction: () => ({}), completeLatencyInteraction: async () => {}, setAuthLoading() {}, persistRememberedAccount() {}, api: async () => { throw wrong; }, enter: async () => {}, LOGIN_REQUEST_TIMEOUT_MS: 8000 });
  runClassic(`const LOGIN_DOWN_MESSAGE = 'DOWN'; ${slice('// The light follows the health check result', 'async function enter(')}`, c);
  runClassic(slice("$('#loginForm').onsubmit = async", '// Character creation (CI-824'), c);
  await $('#loginForm').onsubmit({ preventDefault() {} });
  assert.equal($('#authError').textContent, '密碼錯誤', 'a normal rejection keeps its own message');
});

test('layout: overlay is full-viewport with wrapping text and no horizontal scroll at 1280 and 390', () => {
  const rule = (selector) => {
    const m = css.match(new RegExp(`(^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`));
    assert.ok(m, `css has ${selector}`);
    return m[2];
  };
  const lock = rule('.connection-lock');
  assert.match(lock, /position:\s*fixed/);
  assert.match(lock, /inset:\s*0/);
  assert.match(lock, /width:\s*100%/);
  assert.match(lock, /max-width:\s*100vw/);
  assert.match(lock, /height:\s*100dvh/);
  assert.match(lock, /overflow:\s*hidden/);
  assert.match(lock, /box-sizing:\s*border-box/);
  assert.match(lock, /pointer-events:\s*auto/);
  assert.match(lock, /z-index:\s*2147483000/);
  assert.match(lock, /rgba\([^)]*0?\.\d+\)/, 'semi-transparent');
  const box = rule('.connection-lock-box');
  assert.match(box, /width:\s*min\(92vw,\s*420px\)/, '390 wide: 92vw = 359 px; 1280 wide: 420 px');
  assert.match(box, /overflow-wrap:\s*anywhere/);
  assert.match(box, /box-sizing:\s*border-box/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.connection-lock-dots i\s*\{\s*animation:\s*none/);
  assert.match(css, /@keyframes connection-lock-dot/);
  assert.match(html, /id="connectionLock"[^>]*role="alertdialog"[^>]*aria-modal="true"[^>]*tabindex="-1"/);
  assert.match(html, /id="connectionLockTitle"/);
  assert.match(html, /id="connectionLockText">[^<]*<span id="connectionLockCount">1<\/span>/);
});

// B2: while locked nothing reads /api/state, whoever asks.
function lockedReaders() {
  const urls = [], handlers = [];
  const state = { locked: true };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    connectionLock: { isLocked: () => state.locked }, stateRefreshInFlight: null, stateRefreshInFlightFull: false,
    stateStreamSession: { isTaken: () => false, generation: () => 0, isRejected: () => false },
    stateStreamWaiting: { expireIfDue: () => false, waiting: () => false },
    stateDeltaClient: { version: () => 0, authoritative: (x) => x }, // QUEST_PAGE: since the push-only resume (app.js restartStatePolling) the quest page's one load is the only read a resume makes,
    // so the locked checks run where a read would otherwise happen and the unlocked control can see one.
    currentWebInterest: () => 'QUEST_PAGE',
    api: async (url) => { urls.push(url); return { startedAt: 0, needsCharacter: true }; },
    lastState: { grindTarget: { mapId: 'zz' } }, Date, performance, setTimeout, Promise,
    authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE', COMBAT_PAGE: 'COMBAT_PAGE' },
    $: () => ({ classList: { contains: () => false }, textContent: '' }), restartPositionPolling() {}, clearInterval() {}, setInterval: () => 1, streamWatchdog: null,
    policyForInterest: () => ({ statePollMs: 5000 }), openStateStream() {}, closeStateStream() {}, closeStateStreamTemporarily() {}, show() {},
    mergeDashboardState: (a, b) => b, applyCombatStreamState() {}, window: { dispatchEvent() {} }, Event: class {},
    document: { hidden: false, addEventListener: (type, fn) => handlers.push(fn) },
    reportWebActivityPresence() {}, reportWebPresence: async () => {}, beginLatencyInteraction: () => null, completeLatencyInteraction() {},
    webLatencyTrace: {}, restartCombatDelivery() {}, combatStreamAvailable: () => false, recoverCombatStream: async () => {},
    stateStream: null, // app.js: the resume handler resets the open stream's watchdog (PK-W3); no stream is open here
  });
  runClassic(slice('function restartStatePolling(', 'function setCharacterHeader'), c);
  runClassic(slice('async function refreshOnce(', 'function applyGameEntryLeanState'), c);
  runClassic(slice('async function reconcileFarmTargetAfterNonJsonResponse(', 'function '), c);

  runClassic(slice("document.addEventListener('visibilitychange', async () => {", "window.addEventListener('pagehide'"), c);
  return { c, urls, state, handlers };
}

test('lock: restartStatePolling immediate / refresh / refreshOnce while locked request no /api/state', async () => {
  const h = lockedReaders();
  runClassic('restartStatePolling({ immediate: true })', h.c);
  await runClassic('refresh({ full: false })', h.c);
  await runClassic('refreshOnce(false)', h.c);
  assert.deepEqual(h.urls, [], 'zero /api/state while locked');
  h.state.locked = false;
  await runClassic('refresh({ full: false })', h.c);
  assert.equal(h.urls.length, 1, 'control: an unlocked refresh does read /api/state');
});

test('lock: the real visibilitychange (resume) handler reads no /api/state while locked, and does when unlocked', async () => {
  const h = lockedReaders();
  assert.equal(h.handlers.length, 1);
  await h.handlers[0]();
  assert.deepEqual(h.urls, [], 'resume while locked: zero /api/state');
  h.state.locked = false;
  await h.handlers[0]();
  assert.ok(h.urls.length >= 1, 'control: an unlocked resume reads /api/state');
});

test('lock: an action finally refresh() / waitForState / reconcile loop request no /api/state while locked', async () => {
  const h = lockedReaders();
  await runClassic('(async () => { try { throw new Error("x"); } catch {} finally { await refresh({ full: false }); } })()', h.c);
  assert.equal(runClassic('typeof waitForState', h.c), 'undefined');
  assert.equal(await runClassic("reconcileFarmTargetAfterNonJsonResponse('m', 300)", h.c), null);
  assert.deepEqual(h.urls, [], 'zero /api/state while locked');
  h.state.locked = false;
  await runClassic('refresh({full:false})', h.c);
  assert.equal(h.urls.length, 1, 'control: an explicit unlocked refresh reads once');
});

test('lock: api() refuses a GET /api/state while locked (belt for any other reader)', async () => {
  const calls = [];
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    stateStreamSession: { isTaken: () => false, generation: () => 0 }, performance: { now: () => 1 }, URL, Headers, location: { href: 'http://x/' }, globalThis: {},
    setTimeout, clearTimeout, AbortController, webLatencyTrace: { enabled: false }, parseServerTiming: () => [],
    fetch: async (url) => { calls.push(url); return { ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => '{}' }; },
  });
  runClassic(slice('let connectionLock = null;', 'const characterBaseStatKeys'), c);
  runClassic('connectionLock = { isLocked: () => true }', c);
  await assert.rejects(() => runClassic("api('/api/state?view=lean')", c), /連線中斷/);
  assert.deepEqual(calls, []);
  await runClassic("api('/api/session')", c);
  assert.deepEqual(calls, ['/api/session']);
});

test('login: a non-network initial-entry error keeps its own message; network/timeout/5xx use the down message', async () => {
  const m = appSource.match(/\.catch\(\(error\) => \{\s*setAuthLoading\(false\);[\s\S]*?\n\}\);/)?.[0];
  assert.ok(m, 'initial entry catch');
  for (const [error, down] of [[Object.assign(new Error('x'), { code: 'SERVER_UNREACHABLE' }), true], [Object.assign(new Error('x'), { status: 503 }), true], [new TypeError('f'), true], [new Error('角色資料尚未完整，請重試登入'), false]]) {
    const els = new Map();
    const $ = (s) => els.get(s) ?? els.set(s, { textContent: '', disabled: true }).get(s);
    const lights = [];
    const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){}, $, setAuthLoading() {}, paintLoginServerStatus: (v) => lights.push(v), LOGIN_DOWN_MESSAGE: 'DOWN', Promise, failure: error });
    await runClassic(`Promise.reject(failure)${m}`, c);
    assert.equal($('#authError').textContent, down ? 'DOWN' : error.message);
    assert.deepEqual(lights, down ? [false] : []);
  }
});

// Real layout check in headless Chrome (skipped where Chrome is not installed): static fixture = the real styles.css + the
// real overlay markup over a wide filler page; no server, no production.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
for (const width of [1280, 390]) {
  test(`layout (headless Chrome, ${width} px): overlay fills the viewport, text wraps, no horizontal scroll`, { skip: !CHROME }, () => {
    const overlay = html.match(/<div id="connectionLock"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/)?.[0];
    assert.ok(overlay, 'overlay markup in index.html');
    const dir = mkdtempSync(join(tmpdir(), 'g211-lock-'));
    try {
      const stylesUrl = pathToFileURL(fileURLToPath(new URL('../ops/ro-stack/dashboard/styles.css', import.meta.url))).href;
      const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${stylesUrl}">
<main inert aria-hidden="true" style="padding:8px"><button>道具</button> <button>轉蛋</button><p>最後一次資料</p></main>${overlay.replace('class="connection-lock hidden"', 'class="connection-lock"')}
<pre id="out"></pre><script>
const r = document.getElementById('connectionLock').getBoundingClientRect();
const b = document.querySelector('.connection-lock-box').getBoundingClientRect();
document.getElementById('out').textContent = JSON.stringify({ iw: innerWidth, ih: innerHeight, sw: document.documentElement.scrollWidth, lock: [r.left, r.top, r.width, r.height], box: [b.left, b.right], text: document.getElementById('connectionLockTitle').scrollWidth <= b.width, top: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('#connectionLock') ? 'overlay' : 'other' });
</script>`;
      writeFileSync(join(dir, 'page.html'), page);
      // Headless Chrome will not make its window narrower than 500 px: render the page in an iframe of the tested width.
      writeFileSync(join(dir, 'outer.html'), `<!doctype html><body style="margin:0"><iframe id="f" src="page.html" style="border:0;width:${width}px;height:640px"></iframe><pre id="res"></pre><script>
f.onload = () => { document.getElementById('res').textContent = f.contentDocument.getElementById('out').textContent; };</script>`);
      const run = spawnSync(CHROME, ['--headless', '--disable-gpu', '--no-sandbox', '--no-first-run', '--allow-file-access-from-files', `--user-data-dir=${join(dir, 'profile')}`, '--window-size=1400,800', '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(join(dir, 'outer.html')).href], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
      const m = run.stdout?.match(/<pre id="res">([\s\S]*?)<\/pre>/);
      assert.ok(m, `chrome produced the metrics (${run.status} ${run.stderr?.slice(0, 200)})`);
      const out = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      assert.equal(out.iw, width, 'the page really rendered at this width');
      assert.ok(out.sw <= out.iw, `no horizontal scroll: scrollWidth ${out.sw} <= ${out.iw}`);
      assert.equal(out.lock[0], 0); assert.equal(out.lock[1], 0);
      assert.equal(out.lock[2], out.iw, 'overlay width = viewport'); assert.equal(out.lock[3], out.ih, 'overlay height = viewport');
      assert.ok(out.box[0] >= 0 && out.box[1] <= out.iw, 'the box stays inside the viewport');
      assert.equal(out.text, true, 'the title wraps inside the box');
      assert.equal(out.top, 'overlay', 'the overlay is what a click lands on');
    } finally {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* chrome may still hold the profile */ }
    }
  });
}
