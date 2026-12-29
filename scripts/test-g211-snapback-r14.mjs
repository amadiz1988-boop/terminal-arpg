// G8L-211 r14 (r14b ruling): (1) the 30 s redirect always lands on the login page (no auto-entry); pressing login with a still-valid
// session enters the character without a password or character select; the down message shows only while the server is unhealthy; (2) a hidden tab pauses the 30 s deadline and
// does not reconnect, coming back reconnects once at once (full -> unlock; failure -> fresh 30 s and backoff from 1 s);
// (3) entering the game and starting OAuth time out (8 s) with the down message and live controls. Zero /api/state while locked.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const runClassic = (source, context) => runClassicAppInContext(source, context, appSource);

const deltaContext = { setTimeout, clearTimeout };
deltaContext.globalThis = deltaContext;
loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: deltaContext, overrides: {'state-delta': process.env.G211_STATE_DELTA && new URL(process.env.G211_STATE_DELTA, import.meta.url)}});
const appSource = playerPageSource({ 'app.js': process.env.G211_APP_JS && new URL(process.env.G211_APP_JS, import.meta.url) });
const html = readFileSync(new URL(process.env.G211_INDEX ?? '../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
const slice = (from, to) => {
  const start = appSource.indexOf(from);
  assert.ok(start >= 0, `app.js has ${from}`);
  const end = appSource.indexOf(to, start + from.length);
  assert.ok(end > start, `app.js has ${to}`);
  return appSource.slice(start, end);
};
const FAST = (code) => code.replaceAll('8_000', '30'); // the real 8 s timeouts, shortened for the test run

// ---- (2) hidden tab / return to foreground -------------------------------------------------------------------------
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
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    Date, authenticated: true, ObservationInterest: { NO_WEB: 'NO_WEB', QUEST_PAGE: 'QUEST_PAGE' }, currentWebInterest: () => 'COMBAT_PAGE', document,
    location: { assign: (url) => assigned.push(url) },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: () => 1, clearInterval() {}, $: el, refresh: (arg) => { refreshes.push(arg); return Promise.resolve(); }, fillInventoryMetadata() {}, restartPositionPolling() {}, policyForInterest: () => ({ statePollMs: 5000 }),
    EventSource: class { constructor(url) { this.url = url; this.readyState = 1; this.listeners = {}; streams.push(this); } addEventListener(type, fn) { this.listeners[type] = fn; } close() { this.closed = true; this.readyState = 2; } },
    crypto: { randomUUID: () => 'tok' }, URL, encodeURIComponent, StateDelta: deltaContext.StateDelta,
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamHeartbeatMs: 15_000, streamWatchdog: null,
    stateStreamSession: deltaContext.StateDelta.createStreamSession(() => 'tok'), lastState: { character: { charId: 7 } }, connectionLock: null,
  });
  c.stateDeltaClient = deltaContext.StateDelta.createDeltaClient({ getState: () => c.lastState, apply() {}, fullState() {}, reconnect() {}, flashSupply() {} });
  runClassic(slice('// Belt for the inert root', 'function stateStreamHealthy()'), c);
  runClassic(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c);
  runClassic(slice('function reopenStateStream(', '// Opt-in per-hop trace'), c);
  runClassic(slice('function openStateStream(', 'function setCharacterHeader'), c);
  runClassic('openStateStream()', c);
  const setVisible = (visible) => {
    document.hidden = !visible; document.visibilityState = visible ? 'visible' : 'hidden';
    for (const fn of handlers.visibilitychange ?? []) fn();
  };
  const fire = (type, data) => streams.at(-1).listeners[type]?.({ data: JSON.stringify(data), lastEventId: '' });
  return { c, el, streams, timers, refreshes, assigned, fire, setVisible, live: () => timers.filter((t) => t.live), deadline: () => timers.filter((t) => t.live && t.ms === 30_000) };
}
const FULL = { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } };
const locked = (h) => !h.el('#connectionLock').classes.has('hidden');

test('hidden tab: the 30 s deadline pauses (no redirect after 60 s hidden), the lock stays, nothing reconnects', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  assert.equal(h.deadline().length, 1, 'deadline running while visible');
  const streamsBefore = h.streams.length;
  h.setVisible(false);
  assert.equal(h.deadline().length, 0, 'the deadline timer is stopped while hidden');
  assert.equal(h.live().length, 0, 'no retry timer either: nothing is scheduled while hidden');
  assert.equal(locked(h), true, 'lock stays shown while hidden');
  for (const t of h.timers.filter((x) => x.live)) t.fn(); // 60 s of hidden time: nothing live to fire
  assert.deepEqual(h.assigned, [], 'no redirect after 60 s hidden');
  assert.equal(h.streams.length, streamsBefore, 'no reconnect while hidden');
  assert.deepEqual(h.refreshes, [], 'zero /api/state');
});

test('hidden tab: a drop that happens while hidden locks without starting the deadline or reconnecting', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.setVisible(false);
  const streamsBefore = h.streams.length;
  h.streams.at(-1).onerror();
  assert.equal(locked(h), true);
  assert.equal(h.live().length, 0);
  assert.equal(h.streams.length, streamsBefore);
  assert.deepEqual(h.assigned, []);
});

test('foreground: one immediate reconnect; a full unlocks and cancels the deadline', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  h.setVisible(false);
  const before = h.streams.length;
  h.setVisible(true);
  assert.equal(h.streams.length, before + 1, 'exactly one immediate reconnect');
  assert.equal(h.live().filter((t) => t.ms < 30_000).length, 0, 'no backoff delay before the immediate try');
  assert.equal(locked(h), true, 'still locked until the full');
  h.fire('heartbeat', { v: 1, t: 'heartbeat' });
  assert.equal(locked(h), true, 'a heartbeat does not unlock');
  h.fire('full', FULL);
  assert.equal(locked(h), false, 'full -> unlocked');
  assert.equal(h.deadline().length, 0, 'deadline cancelled');
  assert.deepEqual(h.assigned, []);
  assert.deepEqual(h.refreshes.filter((r) => r.pushed === undefined), [], 'zero polling reads');
});

test('foreground: if the immediate try fails the 30 s timer restarts from that failure and the backoff restarts (1 s, then 2 s)', () => {
  const h = fixture();
  h.fire('full', FULL);
  h.streams.at(-1).onerror();
  // push the backoff far up before the tab goes away
  for (let i = 0; i < 4; i += 1) { h.timers.at(-1).fn(); h.streams.at(-1).onerror(); }
  h.setVisible(false);
  h.setVisible(true);
  const resumeDeadline = h.deadline()[0];
  assert.ok(resumeDeadline, 'a fresh deadline runs after returning');
  h.streams.at(-1).onerror(); // the immediate try fails
  assert.equal(resumeDeadline.live, false, 'the old timer is replaced');
  assert.equal(h.deadline().length, 1, 'exactly one 30 s timer, restarted at the failure');
  const retry = h.timers.at(-1);
  // The foreground try was the immediate one: no second 0..100 ms try (G8L-211 W1 review MINOR-2/4).
  assert.ok(retry.live && retry.ms >= 1000 && retry.ms <= 1500, `backoff restarted at 1 s (+jitter): ${retry.ms}`);
  retry.fn(); h.streams.at(-1).onerror();
  const next = h.timers.at(-1);
  assert.ok(next.live && next.ms >= 2000 && next.ms <= 3000, `then 2 s (+jitter): ${next.ms}`);
  assert.equal(h.deadline().length, 1, 'that failure does not restart the deadline again');
  assert.deepEqual(h.assigned, []);
  h.deadline()[0].fn();
  assert.deepEqual(h.assigned, ['/?disconnected=1'], 'the restarted deadline still redirects after 30 s');
});

// ---- (1) redirect -> login page; the login button re-enters on a still-valid session (r14b) ---------------------------
function entryContext({ health, session, enterError = null, search = '?disconnected=1' }) {
  const els = new Map();
  const shows = [];
  const $ = (s) => els.get(s) ?? els.set(s, { textContent: '', dataset: {}, disabled: false, value: '', hidden: false, noValidate: false, classList: { add() {}, remove() {}, toggle() {} }, checked: false }).get(s);
  const entered = [], calls = [];
  const state = { health, session };
  const location = { search }; // replaceState drops the marker, as in a browser
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    $, URLSearchParams, location, history: { replaceState() { location.search = ''; } }, document: { title: '', querySelector: () => ({}) }, sessionStorage: { removeItem() {}, getItem: () => null }, releaseReauthPendingKey: 'k', window: {},
    api: async (url, options) => {
      calls.push([url, options?.method ?? 'GET']);
      if (url.startsWith('/api/health')) { if (state.health instanceof Error) throw state.health; return state.health; }
      if (url === '/api/account') return {};
      if (state.session instanceof Error) throw state.session; return state.session;
    },
    setTimeout, applyObservationPolicy() {}, applyWebExperienceTelemetry() {}, syncSupportDebugBanner() {}, syncDiscordUi() {}, syncGoogleUi() {},
    restartWebActivityHeartbeat() {}, applyCombatStreamState() {}, setAuthLoading() {}, setMusicContext() {}, syncAudioControls() {}, accountCredentials: null,
    show: (target, on = true) => shows.push([target, on]), persistRememberedAccount() {}, showCharacterCreate() {},
    beginLatencyInteraction: () => ({}), completeLatencyInteraction: async () => {},
    LOGIN_REQUEST_TIMEOUT_MS: 8000, jobNames: {}, renderCharacterSelectionSummary() {}, prepareCharacterSelectionCore: async () => true, setCharacterSelectState() {},
    hydrateCharacterSelectionEquipment: async () => {}, loadAccountAudio: async () => {}, scheduleGameplayModuleWarmup() {}, openCharacterRelease() {}, showEmptyCharacterSelect() {},
    characterAutonomyEligible: false, characterReleaseUsed: false, currentCreateSex: 'M', gameEntryBootstrap: null,
    odinSightWanted: false, primeOdinMapEarly() {}, primeHubLooksEarly() {}, // app.js login-time map / look preloads (#772, #832): not this test's subject
    enterGame: async () => { if (enterError) throw enterError; entered.push('game'); },
  });
  runClassic(`const LOGIN_DOWN_MESSAGE = 'DOWN'; ${slice('async function readLoginHealth(', 'async function hydrateCharacterSelectionEquipment')}`, c);
  runClassic(`let releaseReauthVerified = false; let disconnectedReturn = false; function discordReturnNotice() { return null; } const googleMessages = {};
    function entryErrorMessage(e) { return e?.code === 'SERVER_UNREACHABLE' ? LOGIN_DOWN_MESSAGE : (e?.message || LOGIN_DOWN_MESSAGE); } ${slice('function oauthReturnNotice()', 'async function beginOAuthAccountAction').replace(/^[\s\S]*?(?=function oauthReturnNotice)/, '')}`, c);
  runClassic(slice('// The light follows the health check result', 'const persistentLifeState'), c);
  runClassic(slice('// Login button after the 30 s redirect', '// Character creation (CI-824'), c);
  const press = () => $('#loginForm').onsubmit({ preventDefault() {} });
  return { c, $, shows, entered, calls, state, press, selectShown: () => shows.filter(([t, on]) => t === $('#characterSelectForm') && on).length, loginShown: () => shows.filter(([t, on]) => t === $('#loginForm') && on).length };
}
const ACCOUNT = { account: { username: 'u', characterId: 5, characterName: 'Hero', sex: 'M' }, character: { baseExp: 1, jobExp: 1, zeny: 1, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, hp: 1, maxHp: 1, sp: 1, maxSp: 1, map: 'prontera', x: 1, y: 1, classId: 0, baseLevel: 1, jobLevel: 1 } };
const posts = (h) => h.calls.filter(([url, method]) => url === '/api/account' && method === 'POST');

test('redirect + healthy + valid session: the login page is shown (no auto-entry, no character select, no message)', async () => {
  const h = entryContext({ health: { ok: true }, session: ACCOUNT });
  await runClassic('enter()', h.c);
  assert.deepEqual(h.entered, [], 'nothing entered on load');
  assert.equal(h.selectShown(), 0, 'character select never shown');
  assert.equal(h.loginShown(), 1, 'login form shown');
  assert.equal(h.$('#authError').textContent, '');
  assert.equal(h.$('#loginForm').noValidate, true, 'the form needs no credentials for the resume press');
});

test('pressing login after the redirect with a healthy server and a valid session enters the character: no password, no character select', async () => {
  const h = entryContext({ health: { ok: true }, session: ACCOUNT });
  await runClassic('enter()', h.c);
  await h.press();
  assert.deepEqual(h.entered, ['game'], 'entered');
  assert.equal(h.selectShown(), 0, 'character select never shown');
  assert.equal(posts(h).length, 0, 'no password login request');
  assert.equal(h.$('#authError').textContent, '');
  assert.equal(h.$('#loginSubmit').disabled, false);
});

test('pressing login while the server is still down: stays on the login page with the down message, then a later press enters', async () => {
  const h = entryContext({ health: { ok: false }, session: ACCOUNT });
  await runClassic('enter()', h.c);
  assert.equal(h.$('#authError').textContent, 'DOWN', 'the message shows while the server is unhealthy');
  await h.press();
  assert.deepEqual(h.entered, []);
  assert.equal(h.$('#authError').textContent, 'DOWN');
  assert.equal(h.selectShown(), 0);
  assert.equal(h.$('#loginSubmit').disabled, false, 'the button works again');
  h.state.health = { ok: true };
  await h.press();
  assert.deepEqual(h.entered, ['game'], 'server recovered: the same press enters');
  assert.equal(posts(h).length, 0);
});

test('pressing login while the health call itself fails keeps the login page with the down message and a working button', async () => {
  const h = entryContext({ health: { ok: true }, session: ACCOUNT });
  await runClassic('enter()', h.c);
  h.state.health = Object.assign(new Error('x'), { code: 'SERVER_UNREACHABLE' });
  await h.press();
  assert.equal(h.$('#authError').textContent, 'DOWN');
  assert.deepEqual(h.entered, []);
  assert.equal(h.$('#loginSubmit').disabled, false);
  h.state.health = { ok: true };
  await h.press();
  assert.deepEqual(h.entered, ['game'], 'still in resume mode: the next press enters');
});

test('pressing login with a session that has become invalid falls back to the normal login page (password login)', async () => {
  const h = entryContext({ health: { ok: true }, session: ACCOUNT });
  await runClassic('enter()', h.c);
  h.state.session = { account: null };
  await h.press();
  assert.deepEqual(h.entered, []);
  assert.equal(h.$('#loginForm').noValidate, false, 'normal validation is back');
  assert.equal(posts(h).length, 0, 'no credentials were invented');
  h.$('#username').value = 'u'; h.$('#password').value = 'pw123456';
  h.state.session = ACCOUNT;
  await h.press();
  assert.equal(posts(h).length, 1, 'the next press is a normal password login');
});

test('no redirect marker + valid session: the normal flow still stops at character select', async () => {
  const h = entryContext({ health: { ok: true }, session: ACCOUNT, search: '' });
  await runClassic('enter()', h.c);
  assert.deepEqual(h.entered, []);
  assert.equal(h.selectShown(), 1);
});

test('press-to-enter that fails inside the game entry shows the character select with the down message', async () => {
  const h = entryContext({ health: { ok: true }, session: ACCOUNT, enterError: Object.assign(new Error('x'), { code: 'SERVER_UNREACHABLE' }) });
  await runClassic('enter()', h.c);
  await h.press();
  assert.equal(h.selectShown(), 1);
  assert.equal(h.$('#characterSelectError').textContent, 'DOWN');
});

test('redirect + unhealthy: the down message is on the login page (with or without a session), nothing enters', async () => {
  for (const session of [{ account: null }, ACCOUNT]) {
    const h = entryContext({ health: { ok: false }, session });
    await runClassic('enter()', h.c);
    assert.equal(h.$('#authError').textContent, 'DOWN');
    assert.deepEqual(h.entered, []);
    assert.equal(h.selectShown(), 0);
  }
});

test('redirect + healthy + no session: the normal login form, no message', async () => {
  const h = entryContext({ health: { ok: true }, session: { account: null } });
  await runClassic('enter()', h.c);
  assert.equal(h.$('#authError').textContent, '');
  assert.equal(h.$('#loginForm').noValidate, false);
  assert.deepEqual(h.entered, []);
});

// ---- (3) timeouts ----------------------------------------------------------------------------------------------------
function entryTimeoutContext() {
  const els = new Map();
  const $ = (s) => els.get(s) ?? els.set(s, { textContent: '', dataset: {}, disabled: false, value: '', classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, onsubmit: null, addEventListener(t, fn) { this[`on_${t}`] = fn; } }).get(s);
  const urls = [];
  const shows = [];
  const hang = (url, o) => { urls.push(url); return new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))); };
  const c = vm.createContext({ inventoryLoading: false, setInventoryLoading() {}, webViewerId: "fixture-viewer", lastState: null, gameEntryBootstrap: null /* api() reads lastState, else the entered character (R2), for the request owner */, settlePushedStateWaiters(){},
    $, urls, shows, stateStreamSession: { isTaken: () => false, generation: () => 0 }, performance: { now: () => 1 }, URL, Headers, location: { href: 'http://x/', assign() {} }, globalThis: {},
    setTimeout, clearTimeout, AbortController, webLatencyTrace: { enabled: false }, parseServerTiming: () => [], fetch: hang, authenticated: true, webViewerId: 'v', currentWebViewMode: () => 'm',
    ObservationInterest: { COMBAT_PAGE: 'COMBAT_PAGE' }, show: (t, on = true) => shows.push([t, on]), resetNativeLog() {}, resetCompletedQuestSection() {}, applyGameEntryBootstrap() {}, activateDeferredGameImages() {},
    loadGameplayModules: async () => {}, loadOfficialDamageAssets() {}, applyChatReadiness() {}, selectChatChannel() {}, selectChatSendChannel() {}, currentChatChannel: 'a', currentChatSendChannel: 'a', gameEntryBootstrap: {},
    applyGameEntryLeanState: (x) => x, normalizeGameEntryState: (x) => x, beginLatencyInteraction: () => ({}), completeLatencyInteraction: async () => {}, sessionStorage: { removeItem() {}, setItem() {} }, releaseReauthPendingKey: 'k',
    refreshPersistentLife() {}, clearInterval() {}, closeCombatStream() {}, restartStatePolling() {}, loadSocialOnce() {}, hydrateGameEntryBackground: async () => {}, scheduleWorldMapWarmup() {},
    loadDeferredScript: async () => {}, loadRoAssetResolver: async () => {}, // app.js enterGameUnguarded awaits the asset resolver script; not this test's subject
    accountPreferences: null, window: {}, streamWatchdog: null, eventTimer: null, socialTimer: null, eventCursor: null, gameplayLogCursor: null, gameplayStatusKey: null, socialCursor: null, eventPollFailures: 0, socialPollFailures: 0,
  });
  runClassic(FAST(slice('let connectionLock = null;', 'const characterBaseStatKeys')), c);
  runClassic(FAST(slice('async function reportWebPresence(', '// G8L-211: no web-activity heartbeat')), c);
  runClassic(FAST(slice('async function loadGameEntryLeanState(', 'async function hydrateGameEntryBackground')), c);
  runClassic(slice('// A network failure or timeout while entering', 'async function act('), c);
  runClassic(slice("$('#characterSelectForm').onsubmit = async", "$('#selectLogout').onclick"), c);
  return { c, $, urls, shows };
}

test('enterGame: an entry that never answers times out with the down message, back on the entry screen, controls enabled', async () => {
  const h = entryTimeoutContext();
  const started = Date.now();
  await h.$('#characterSelectForm').onsubmit({ preventDefault() {} });
  assert.ok(Date.now() - started < 2000, 'bounded');
  assert.equal(h.$('#characterSelectError').textContent, runClassic('LOGIN_DOWN_MESSAGE', h.c));
  assert.equal(h.$('#selectEnter').disabled, false, 'enter button enabled again');
  assert.ok(h.urls.includes('/api/web-presence') && h.urls.some((u) => u.startsWith('/api/state?view=entry')), 'both entry fetches carry the timeout');
  const lastGame = h.shows.filter(([t]) => t === h.$('#game')).at(-1);
  const lastAuth = h.shows.filter(([t]) => t === h.$('#auth')).at(-1);
  assert.deepEqual([lastGame[1], lastAuth[1]], [false, true], 'game hidden, entry screen shown again');
});

test('OAuth begin: a begin call that never answers times out with the down message and the buttons are enabled again', async () => {
  const h = entryTimeoutContext();
  runClassic(FAST(slice('// Starting OAuth must not hang', 'const characterNameLetters')), h.c);
  runClassic(slice("$('#googleLinkButton')?.addEventListener", "$('#googleUnlinkButton')"), h.c);
  runClassic(slice("$('#discordRequiredLink')?.addEventListener", "$('#discordUnlinkButton')"), h.c);
  runClassic(slice("for (const [id, provider] of [['#characterReleaseGoogle'", "$('#characterReleaseCancel').onclick"), h.c);
  const down = runClassic('LOGIN_DOWN_MESSAGE', h.c);
  const cases = [
    ['#googleLinkButton', 'on_click', '#googleSettingsNotice'],
    ['#discordRequiredLink', 'on_click', '#discordRequiredMessage'],
    ['#discordLinkButton', 'on_click', '#discordSettingsNotice'],
    ['#characterReleaseGoogle', 'onclick', '#characterReleaseError'],
    ['#characterReleaseDiscord', 'onclick', '#characterReleaseError'],
  ];
  for (const [button, handler, notice] of cases) {
    const el = h.$(button);
    el[handler]();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(el.disabled, true, `${button} disabled while the begin call is pending`);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(h.$(notice).textContent, down, `${button}: down message`);
    assert.equal(el.disabled, false, `${button}: enabled again`);
  }
});

// ---- layout in real headless Chrome: login message + character-entry error at 1280 / 390 ----------------------------------
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(existsSync);
for (const width of [1280, 390]) {
  test(`layout (headless Chrome, ${width} px): login message and character-entry error fit, wrap and do not scroll sideways`, { skip: !CHROME }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'g211-r14-'));
    try {
      const base = pathToFileURL(fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url))).href;
      const message = '無法連上伺服器，請稍後再試';
      const pageHtml = html.replace(/<script[\s\S]*?<\/script>/g, '').replace('<head>', `<head><base href="${base}">`);
      const probe = `<script>
const q = (s) => document.querySelector(s);
function measure(id) { const e = q(id), r = e.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, h: r.height, vis: r.width > 0 && r.height > 0, sw: e.scrollWidth <= Math.ceil(r.width) + 1 }; }
const out = {};
q('#game')?.classList.add('hidden');
q('#authError').textContent = ${JSON.stringify(message)};
out.login = measure('#authError');
q('#loginForm').classList.add('hidden');
const select = q('#characterSelectForm'); select.classList.remove('hidden'); select.hidden = false;
q('#characterSelectError').textContent = ${JSON.stringify(message)};
out.select = measure('#characterSelectError');
out.iw = innerWidth; out.sw = document.documentElement.scrollWidth;
document.title = 'RESULT' + JSON.stringify(out);
</script>`;
      writeFileSync(join(dir, 'page.html'), pageHtml.replace('</body>', `${probe}</body>`));
      writeFileSync(join(dir, 'outer.html'), `<!doctype html><body style="margin:0"><iframe id="f" src="page.html" style="border:0;width:${width}px;height:900px"></iframe><pre id="res"></pre><script>
f.onload = () => { setTimeout(() => { document.getElementById('res').textContent = f.contentDocument.title; }, 500); };</script>`);
      const run = spawnSync(CHROME, ['--headless', '--disable-gpu', '--no-sandbox', '--no-first-run', '--allow-file-access-from-files', `--user-data-dir=${join(dir, 'profile')}`, '--window-size=1400,1000', '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(join(dir, 'outer.html')).href], { encoding: 'utf8', timeout: 90_000, windowsHide: true });
      const m = run.stdout?.match(/<pre id="res">RESULT([\s\S]*?)<\/pre>/);
      assert.ok(m, `chrome produced the metrics (${run.status} ${run.stderr?.slice(0, 200)})`);
      const out = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      assert.equal(out.iw, width, 'rendered at this width');
      assert.ok(out.sw <= out.iw, `no horizontal scroll: ${out.sw} <= ${out.iw}`);
      for (const key of ['login', 'select']) {
        const m1 = out[key];
        assert.ok(m1.vis, `${key} message is visible`);
        assert.ok(m1.l >= 0 && m1.r <= out.iw + 1, `${key} message inside the viewport (${m1.l}..${m1.r})`);
        assert.ok(m1.sw, `${key} message text does not overflow its box`);
      }
    } finally {
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch { /* chrome may hold the profile */ }
    }
  });
}
