// G8L-211 eye-resume R2 (R88 正式機 3/6 退回選角「無法連上伺服器」、guard 後仍 2/6): a reload with the eye remembered open opens the
// state stream while /api/state?view=entry is still being read. The stream's first full is the entered character's first state (R1
// accepts it, test-g211-eye-resume-race.mjs); applying it must not count as a change of character, or resetAppCommandScope ->
// CommandTracking.cancelAll and api()'s own character check cancel the entry read in flight (READ_CANCELLED, AbortError) and
// enterGame falls back to character select with the server-down message. Expected order is Legacy's: the character is known from
// character select (Engine/CharEngine.js:841 Session.GID) before any map packet, and a map packet never cancels the entry.
// Real app.js slices (api, resetAppCommandScope, applyStateBody, applyGameEntryLeanState, loadGameEntryLeanState, entryErrorMessage),
// real state-delta.js, command-tracking.js and http-read.mjs in a vm; fetch is a deferred stub (no runtime, no DB). Mutants: each
// site of the rule put back to the old check must turn a case red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import { full } from './g211-notify-fixtures.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const APP = playerPageSource();
const tracking = read('ops/ro-stack/dashboard/command-tracking.js');
const delta = read('ops/ro-stack/dashboard/state-delta.js');
const deltaView = read('ops/ro-stack/dashboard/state-delta-view.js');
const LOGIN_DOWN = '無法連上伺服器，請稍後再試';
function slice(text, start, end) {
  const at = text.indexOf(start), to = text.indexOf(end, at + start.length);
  assert.ok(at >= 0 && to > at, start);
  return text.slice(at, to);
}
const deferred = () => { let resolve, reject; const promise = new Promise((ok, no) => { resolve = ok; reject = no; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const ENTRY = { contract: 'GAME_ENTRY_LEAN_STATE', uiReady: true, hydratedDomains: ['identity'], character: { charId: 7, accountId: 1, map: 'prt_fild08' }, derived: {} };

// A reloaded page: no lastState, the entry bootstrap (from /api/session) names character 7.
function page(app = APP) {
  const nodes = new Map(), streams = [], requests = [];
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', hidden: false, disabled: false, dataset: {}, classList: { toggle() {} }, focus() {} });
    return nodes.get(selector);
  };
  const c = vm.createContext({ console: { ...console, error() {}, warn() {} }, AbortController, TextDecoder, Date, Headers, URL,
    setTimeout, clearTimeout, performance: { now: () => 0 }, crypto: { randomUUID: () => 'id' },
    document: { title: '', hidden: false, visibilityState: 'visible', body: { children: [] }, addEventListener() {} },
    location: { href: 'https://fixture.invalid/', assign() { assert.fail('no redirect'); } }, $: node,
    Event: class {}, CustomEvent: class {}, httpRead: http,
    authenticated: true, inventoryLoading: true, webViewerId: 'eye-resume', connectionLock: null, odinEyeSeen: false,
    ObservationInterest: { NO_WEB: 'none', COMBAT_PAGE: 'COMBAT_PAGE' }, currentWebInterest: () => 'combat',
    setInventoryLoading(value) { c.inventoryLoading = value; }, restartStatePolling() {},
    lastState: null, currentRunning: undefined, LOGIN_DOWN_MESSAGE: LOGIN_DOWN, GAME_ENTRY_TIMEOUT_MS: 8000,
    gameEntryBootstrap: { account: { username: 'u' }, character: { charId: 7, accountId: 1 } },
    statCommandQueue: [], optimisticItemActions: new Map(), pendingItemCommands: new Set(), skillCommandProjections: new Map(),
    itemCommandObservers: new Map(), statAuthoritativeState: null, statCharacterId: null, settleStatIntent() {},
    sessionStartedAt: null, sessionEndedAt: null, taskInProgress: () => false, farmTargetBlockedMessage: () => '拒絕',
    fetch: (url, options) => { const response = deferred(), body = deferred(); requests.push({ url, options, response, body }); return response.promise; },
    EventSource: class {
      constructor(url) { this.url = url; this.readyState = 1; this.listeners = new Map(); streams.push(this); }
      addEventListener(type, fn) { this.listeners.set(type, fn); }
      close() { this.readyState = 2; }
    },
  });
  c.window = c;
  c.dispatchEvent = () => {};
  for (const name of ['mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'setCharacterHeader', 'renderMinimap',
    'setMusicContext', 'setInventory', 'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary']) c[name] = () => {};
  c.duration = () => '';
  vm.runInContext(tracking, c);
  vm.runInContext(delta + '\n' + deltaView, c);
  c.StateDelta.StateEventSource = undefined; // the stream as a plain EventSource: fetch here is the entry read only (the transport is not this rule)
  vm.runInContext(`let appCommandController = null, appCommandCharId = null;\n${slice(app, 'function resetAppCommandScope(', 'function appCommandScope(')}`, c);
  vm.runInContext(slice(app, 'const api = async', '\nconst characterBaseStatKeys').replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve(httpRead)'), c);
  vm.runInContext(slice(app, 'const characterBaseStatKeys', 'function characterCommandMeta('), c);
  vm.runInContext(slice(app, 'const afkStatusSupplyPhases', '// G8L-211: supply is a fixed part'), c);
  vm.runInContext(slice(app, 'function syncAutomationControls(', 'function applyAutomationController('), c);
  vm.runInContext(slice(app, 'function applyStateBody(', '// A pushed frame is applied synchronously'), c);
  vm.runInContext(slice(app, 'function applyGameEntryLeanState(', 'async function hydrateGameEntryBackground('), c);
  vm.runInContext(`const ENTRY_PAGE_ERROR_MESSAGE = ${JSON.stringify(/const ENTRY_PAGE_ERROR_MESSAGE = '([^']*)'/.exec(app)?.[1] ?? 'none')};\n` +
    slice(app, 'function entryErrorMessage(', 'async function enterGame('), c);
  vm.runInContext(slice(app, 'function entryCharacterId()', 'async function enterGameUnguarded('), c);
  c.stateDeltaClient = c.StateDelta.createDeltaClient({ getState: () => c.lastState,
    apply: partial => c.applyStateBody(partial), fullState: body => c.applyStateBody(body), reconnect() { assert.fail('no reconnect'); } });
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'eye.page');
  Object.assign(c, { stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamSeenStream: null, pushApplyFailed: false, traceStatePush() {} });
  vm.runInContext(slice(app, 'function closeStateStream()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice(app, 'function openStateStream(', 'function restartStatePolling'), c);
  const respond = (n, body) => {
    const r = requests[n];
    r.response.resolve({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: () => r.body.promise });
    return () => r.body.resolve(JSON.stringify(body));
  };
  return { c, node, streams, requests, respond,
    // enterGameUnguarded's entry read, with the classic account intent it is given (never aborted here)
    entryRead() { return vm.runInContext('loadGameEntryLeanState(null, {signal: undefined, isCurrent: () => true})', c); },
    open() { vm.runInContext('openStateStream()', c); },
    emit(type, data) { streams.at(-1).listeners.get(type)({ data: JSON.stringify(data) }); } };
}
const settle = promise => promise.then(value => ({ ok: true, value }), error => ({ ok: false, error }));

// The rule, one row per way the stream's first full can meet the entry read (R88: headers and full in the same ms, or the body still read).
async function fullDuringEntryRead(p, when) {
  p.c.applyGameEntryBootstrap(p.c.gameEntryBootstrap);
  const entry = settle(p.entryRead());
  await flush();
  assert.equal(p.requests.length, 1, 'the entry read has left');
  assert.match(String(p.requests[0].url), /view=entry/);
  p.open(); // pageshow / the eye: the stream opens before the entry body is in
  let body = null;
  if (when === 'body') { body = p.respond(0, ENTRY); await flush(); }
  p.emit('full', full(1, { phase: 'AUTO_FARM', inv: { gen: 1, d: [] } }));
  await flush();
  if (when === 'headers') body = p.respond(0, ENTRY);
  body();
  const result = await entry;
  assert.equal(result.ok, true, `the entry read is not cancelled by the stream's first full: ${result.error?.name} ${result.error?.code} ${result.error?.message}`);
  assert.equal(p.c.lastState.character.charId, 7);
  assert.equal(p.c.stateDeltaClient.hasFull(), true, 'the full stays the baseline');
  assert.equal(p.node('#status').textContent, '掛機中', 'Native behavior shown, not 正在讀取角色即時狀態');
}
for (const when of ['headers', 'body'])
  test(`R2: stream full while the entry read waits for its ${when} -> the entry read completes`, () => fullDuringEntryRead(page(), when));

test('R2 control: a state of another character still resets the command scope and cancels the reads in flight', async () => {
  const p = page();
  const entry = settle(p.entryRead());
  await flush();
  p.c.applyStateBody({ character: { charId: 8, accountId: 1 }, derived: {} });
  p.respond(0, ENTRY)();
  const result = await entry;
  assert.equal(result.ok, false, 'another character is a real change of character');
  assert.equal(result.error.name, 'AbortError');
});

test('R2 control: the usual order (entry body, then the full) still enters', async () => {
  const p = page();
  p.c.applyGameEntryBootstrap(p.c.gameEntryBootstrap);
  const entry = settle(p.entryRead());
  await flush();
  p.respond(0, ENTRY)();
  assert.equal((await entry).ok, true);
  p.open();
  p.emit('full', full(1, { phase: 'AUTO_FARM', inv: { gen: 1, d: [] } }));
  await flush();
  assert.equal(p.node('#status').textContent, '掛機中');
});

// The entry body is the entered character's first state too: it does not cancel what the entry runs beside it (enterGameUnguarded
// Promise.all: the presence report; the select screen's equipment read), as the stream's full does not cancel the entry read.
async function entryBesideRead(p) {
  p.c.applyGameEntryBootstrap(p.c.gameEntryBootstrap);
  const entry = settle(p.entryRead());
  const beside = settle(vm.runInContext("api('/api/session?view=equipment', {timeoutMs: 8000})", p.c));
  await flush();
  assert.equal(p.requests.length, 2);
  p.respond(0, ENTRY)();
  assert.equal((await entry).ok, true);
  p.respond(1, { account: { characterId: 7 } })();
  const result = await beside;
  assert.equal(result.ok, true, `the read beside the entry completes: ${result.error?.name} ${result.error?.message}`);
}
test('R2 control: the entry body does not cancel the read beside it', () => entryBesideRead(page()));

// entryErrorMessage: only the network is 無法連上伺服器; the page's own fault is said as such (R88: TypeError of updateSelfLook).
const PAGE_ERROR = /const ENTRY_PAGE_ERROR_MESSAGE = '([^']*)'/.exec(APP)?.[1];
const messages = (app = APP) => {
  const p = page(app);
  const network = Object.assign(new TypeError('Failed to fetch'));
  const cases = [
    [new TypeError("Cannot read properties of null (reading 'cls')"), PAGE_ERROR],
    [new ReferenceError('x is not defined'), PAGE_ERROR],
    [network, LOGIN_DOWN],
    [new TypeError('Load failed'), LOGIN_DOWN], // Safari
    [new TypeError('NetworkError when attempting to fetch resource.'), LOGIN_DOWN], // Firefox
    [Object.assign(new Error('x'), { code: 'SERVER_UNREACHABLE' }), LOGIN_DOWN],
    [Object.assign(new Error('stopped'), { name: 'AbortError' }), LOGIN_DOWN],
    [new Error('角色資料尚未完整，請重試登入'), '角色資料尚未完整，請重試登入'],
    [null, LOGIN_DOWN], [undefined, LOGIN_DOWN], [{}, LOGIN_DOWN], [new Error(''), LOGIN_DOWN],
  ];
  for (const [error, expected] of cases) assert.equal(p.c.entryErrorMessage(error), expected, `${error?.name}: ${error?.message}`);
};
test('R2: entryErrorMessage says 無法連上伺服器 only for the network; a page fault is a page error', () => {
  assert.ok(PAGE_ERROR && PAGE_ERROR !== LOGIN_DOWN, 'a page-error text of its own');
  messages();
});

// Mutants: each site of the rule put back to the old check, and the old entryErrorMessage.
const mutant = (from, to) => { assert.equal(APP.split(from).length, 2, `mutation anchor: ${from}`); return APP.replace(from, () => to); };
const MUTANTS = {
  applyStateBodyOld: () => [mutant("  if (Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0) !== Number(state.character?.charId ?? 0)) { // the page's character (R2, api)\n    resetAppCommandScope();\n    window.dispatchEvent(new Event('merchant-scope-reset'));\n  }\n  if (incoming.character?.look",
    "  if (lastState?.character?.charId !== state.character?.charId) {\n    resetAppCommandScope();\n    window.dispatchEvent(new Event('merchant-scope-reset'));\n  }\n  if (incoming.character?.look"), 'body'],
  apiRequestCharOld: () => [mutant('requestCharId = Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0),', 'requestCharId = Number(lastState?.character?.charId ?? 0),'), 'headers'],
  apiCurrentCharOld: () => [mutant('ownershipGeneration && Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0) === requestCharId', 'ownershipGeneration && Number(lastState?.character?.charId ?? 0) === requestCharId'), 'body'],
  entryLeanStateOld: () => [mutant("  if (Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0) !== Number(state.character?.charId ?? 0)) { // the page's character (R2, api)\n    resetAppCommandScope();\n    window.dispatchEvent(new Event('merchant-scope-reset'));\n  }\n  lastState = state;",
    "  if (lastState?.character?.charId !== state.character?.charId) {\n    resetAppCommandScope();\n    window.dispatchEvent(new Event('merchant-scope-reset'));\n  }\n  lastState = state;"), 'beside'],
};
for (const [name, make] of Object.entries(MUTANTS))
  test(`mutant ${name} -> red`, async () => { const [app, when] = make(); await assert.rejects(() => (when === 'beside' ? entryBesideRead(page(app)) : fullDuringEntryRead(page(app), when)), assert.AssertionError); });
test('mutant entryErrorMessage old (TypeError = server down) -> red', () => {
  const app = mutant("  const networkTypeError = error?.name === 'TypeError' && /fetch|network|load failed/i.test(String(error?.message ?? ''));\n  if (error?.code === 'SERVER_UNREACHABLE' || networkTypeError || error?.name === 'AbortError') return LOGIN_DOWN_MESSAGE;",
    "  if (error?.code === 'SERVER_UNREACHABLE' || error?.name === 'TypeError' || error?.name === 'AbortError') return LOGIN_DOWN_MESSAGE;");
  assert.throws(() => messages(app), assert.AssertionError);
});
test('mutant entryErrorMessage page fault falls through to its message -> red', () => {
  const app = mutant("['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError'].includes(error?.name)", "false");
  assert.throws(() => messages(app), assert.AssertionError);
});

// The item screens' resolver before the game shows (R2 acceptance: a pushed full that came before /ro-asset-resolver.js had run threw in
// setEquipment -> bindItemName, its apply stopped half way and the bag stayed loading). Legacy loads its tables before it connects
// (Engine/GameEngine.js:83-93). Real enterGameUnguarded with its collaborators stubbed; the stream can only open once #game shows
// (restartStatePolling, pageshow).
async function gameShowsAfterResolver(app = APP, fail = false) {
  const shown = [], script = deferred(), $ = selector => ({ id: selector.replace('#', ''), classList: { contains: () => false } });
  const c = vm.createContext({ console: { ...console, warn() {} }, $, show: (el, on = true) => shown.push([el.id, on]),
    gameEntryBootstrap: { character: { charId: 7 } }, accountPreferences: null, ObservationInterest: { COMBAT_PAGE: 'COMBAT_PAGE' }, GAME_ENTRY_TIMEOUT_MS: 8000,
    loadDeferredScript: () => script.promise, loadGameplayModules: () => Promise.resolve(), loadRoAssetResolver: () => new Promise(() => {}), reportWebPresence: async () => {}, loadGameEntryLeanState: async () => {},
    refreshCharacterResetInfo: async () => {}, hydrateGameEntryBackground: async () => {}, clearInterval() {} });
  for (const name of ['resetNativeLog', 'applyGameEntryBootstrap', 'activateDeferredGameImages', 'loadOfficialDamageAssets', 'applyChatReadiness', 'selectChatChannel',
    'selectChatSendChannel', 'closeCombatStream', 'restartStatePolling', 'loadSocialOnce', 'restartCombatDelivery', 'scheduleWorldMapWarmup', 'scheduleOdinRblWarmup']) c[name] = () => {};
  vm.runInContext('var currentChatChannel, currentChatSendChannel, streamWatchdog, characterResetCharId, eventCursor, gameplayLogCursor, gameplayStatusKey, socialCursor, eventPollFailures;', c);
  vm.runInContext(slice(app, 'function entryCharacterId()', 'async function act('), c);
  const entered = settle(vm.runInContext('enterGameUnguarded(null, {isCurrent: () => true})', c));
  await flush();
  assert.equal(shown.some(([id, on]) => id === 'game' && on), false, 'the game is not shown before the resolver script ran');
  if (fail) script.reject(new Error('script failed')); else script.resolve();
  assert.equal((await entered).ok, true);
  assert.equal(shown.some(([id, on]) => id === 'game' && on), true, fail ? 'a resolver that failed to load does not keep the player out' : 'then the game shows');
}
test('R2: the game shows only once the item resolver script is there', () => gameShowsAfterResolver());
test('R2: a resolver script that fails to load still enters the game', () => gameShowsAfterResolver(APP, true));
// 12/25 (live): a character standing still kept a question mark for every icon. The bag was drawn before /api/ro-assets answered and no push came to draw it again.
async function iconsAfterIndex(app = APP, current = true) {
  const index = deferred(), drawn = [], state = { character: { charId: 7 }, inventory: ['bag'], equipment: ['worn'] };
  const c = vm.createContext({ console, $: () => ({ classList: { contains: () => false } }), show() {}, gameEntryBootstrap: { character: { charId: 7 } }, accountPreferences: null,
    ObservationInterest: {}, GAME_ENTRY_TIMEOUT_MS: 8000, loadDeferredScript: async () => {}, loadGameplayModules: () => Promise.resolve(), loadRoAssetResolver: () => index.promise,
    reportWebPresence: async () => {}, loadGameEntryLeanState: async () => {}, refreshCharacterResetInfo: async () => {}, hydrateGameEntryBackground: async () => {}, clearInterval() {},
    lastState: state, inventoryLoading: false, optimisticItemActions: new Map(), equippedItemEntries: () => [], intent: { on: true },
    setInventory: items => drawn.push(items), setEquipment: (who, items) => drawn.push(items) });
  for (const name of ['resetNativeLog', 'applyGameEntryBootstrap', 'activateDeferredGameImages', 'loadOfficialDamageAssets', 'applyChatReadiness', 'selectChatChannel',
    'selectChatSendChannel', 'closeCombatStream', 'restartStatePolling', 'loadSocialOnce', 'restartCombatDelivery', 'scheduleWorldMapWarmup', 'scheduleOdinRblWarmup']) c[name] = () => {};
  vm.runInContext('var currentChatChannel, currentChatSendChannel, streamWatchdog, characterResetCharId, eventCursor, gameplayLogCursor, gameplayStatusKey, socialCursor, eventPollFailures;', c);
  vm.runInContext(slice(app, 'function entryCharacterId()', 'async function act('), c);
  assert.equal((await settle(vm.runInContext('enterGameUnguarded(null, {isCurrent: () => intent.on})', c))).ok, true);
  assert.deepEqual(drawn, [], 'nothing to draw again before the index is in');
  c.intent.on = current; index.resolve(); await flush();
  assert.deepEqual(drawn, current ? [['bag'], ['worn']] : [], current ? 'the bag and the worn items are drawn again with their pictures' : 'another entry has taken over');
}
test('the bag is drawn again when the picture index arrives, without a push', async () => { await iconsAfterIndex(); await iconsAfterIndex(APP, false); });
test('mutant the bag waits for a push -> red', async () => {
  await assert.rejects(() => iconsAfterIndex(mutant("    if (!inventoryLoading) setInventory(lastState.inventory ?? []);", '')), assert.AssertionError);
});
test('mutant resolver not awaited before the game shows -> red', async () => {
  const app = mutant("  await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0').catch(", "  void loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0').catch(");
  await assert.rejects(() => gameShowsAfterResolver(app), assert.AssertionError);
});
