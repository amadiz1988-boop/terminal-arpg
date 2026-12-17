// G8L-211 eye-resume race (R86c ⑥): a reload with the eye remembered open lets `pageshow` open the state stream
// (restartStatePolling) while /api/state?view=entry is still in flight. The stream's first `full` then arrives before the
// entry body sets lastState. That full is the only baseline the page gets (the entry's own restartStatePolling keeps the
// open stream: same interest), so it must not be dropped: the page would show 正在讀取角色即時狀態 for good.
// Real app.js / state-delta.js slices in a vm, no runtime or DB (same fixture shape as test-g211-cold-gone.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { full, delta } from './g211-notify-fixtures.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const app = playerPageSource();
const source = read('ops/ro-stack/dashboard/state-delta.js');
const view = read('ops/ro-stack/dashboard/state-delta-view.js');
function slice(text, start, end) {
  const at = text.indexOf(start), to = text.indexOf(end, at + start.length);
  assert.ok(at >= 0 && to > at, start);
  return text.slice(at, to);
}
// A freshly reloaded page: no lastState yet, the entry bootstrap (from /api/session) names character 7.
function reloadedPage() {
  const nodes = new Map(), streams = [];
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {textContent: '', hidden: false, disabled: false,
      dataset: {}, classList: {toggle() {}}, focus() {}});
    return nodes.get(selector);
  };
  const c = vm.createContext({console, AbortController, TextDecoder, Date,
    setTimeout() { return 0; }, clearTimeout() {},
    document: {title: '', hidden: false, visibilityState: 'visible', body: {children: []}, addEventListener() {}},
    location: {assign() { assert.fail('no redirect'); }}, $: node, window: {dispatchEvent() {}},
    Event: class {}, CustomEvent: class {},
    authenticated: true, inventoryLoading: true, webViewerId: 'eye-resume',
    ObservationInterest: {NO_WEB: 'none'}, currentWebInterest: () => 'combat',
    setInventoryLoading(value) { c.inventoryLoading = value; }, restartStatePolling() {},
    lastState: null, currentRunning: undefined,
    gameEntryBootstrap: {account: {username: 'u'}, character: {charId: 7, accountId: 1}},
    statCommandQueue: [], optimisticItemActions: new Map(), sessionStartedAt: null, sessionEndedAt: null,
    taskInProgress: () => false, farmTargetBlockedMessage: () => '拒絕',
    EventSource: class {
      constructor(url) { this.url = url; this.readyState = 1; this.listeners = new Map(); streams.push(this); }
      addEventListener(type, fn) { this.listeners.set(type, fn); }
      close() { this.readyState = 2; }
    },
  });
  for (const name of ['mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'setCharacterHeader',
    'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory',
    'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary', 'resetAppCommandScope']) c[name] = () => {};
  c.duration = () => '';
  vm.runInContext(source + '\n' + view, c);
  vm.runInContext(slice(app, 'const characterBaseStatKeys', 'function characterCommandMeta('), c);
  vm.runInContext(slice(app, 'const afkStatusSupplyPhases', '// G8L-211: supply is a fixed part'), c);
  vm.runInContext(slice(app, 'function syncAutomationControls(', 'function applyAutomationController('), c);
  vm.runInContext(slice(app, 'function applyStateBody(', '// A pushed frame is applied synchronously'), c);
  vm.runInContext(slice(app, 'function applyGameEntryLeanState(', 'function normalizeGameEntryState('), c);
  vm.runInContext(slice(app, 'function applyGameEntryBootstrap(', 'async function loadGameEntryLeanState('), c);
  vm.runInContext(slice(app, 'function entryCharacterId()', 'async function enterGameUnguarded('), c);
  c.stateDeltaClient = c.StateDelta.createDeltaClient({getState: () => c.lastState,
    apply: partial => c.applyStateBody(partial), fullState: body => c.applyStateBody(body),
    reconnect() { assert.fail('no reconnect'); }});
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'eye.page');
  Object.assign(c, {stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0,
    stateStreamSeenStream: null, connectionLock: null, pushApplyFailed: false, traceStatePush() {}});
  vm.runInContext(slice(app, 'function closeStateStream()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice(app, 'function openStateStream(', 'function restartStatePolling'), c);
  return {c, node, streams,
    bootstrap() { c.applyGameEntryBootstrap(c.gameEntryBootstrap); },
    open() { vm.runInContext('openStateStream()', c); },
    entry() {
      c.applyGameEntryLeanState({contract: 'GAME_ENTRY_LEAN_STATE', uiReady: true, hydratedDomains: [],
        character: {charId: 7, accountId: 1}, derived: {}});
    },
    emit(type, data) { streams.at(-1).listeners.get(type)({data: JSON.stringify(data)}); }};
}
function assertNativeBehaviorShown(b, label) {
  assert.equal(b.c.stateDeltaClient.hasFull(), true, 'the stream full is the baseline');
  assert.notEqual(b.node('#automationNotice').textContent, '正在讀取角色即時狀態');
  assert.equal(b.node('#status').hidden, false);
  assert.equal(b.node('#status').textContent, label);
  assert.equal(b.c.lastState.character.charId, 7);
}

test('eye-resume: stream full before the entry body (pageshow opened the stream) still becomes the baseline', () => {
  const b = reloadedPage();
  b.bootstrap();
  assert.equal(b.node('#automationNotice').textContent, '正在讀取角色即時狀態');
  b.open(); // pageshow -> restartStatePolling while the entry read is in flight
  b.emit('full', full(1, {phase: 'AUTO_FARM', inv: {gen: 1, d: []}}));
  b.entry(); // the entry body lands after the full
  assertNativeBehaviorShown(b, '掛機中');
  b.emit('delta', delta(2, {phase: 'IDLE'}));
  assert.equal(b.node('#status').textContent, '待機中', 'deltas after that full apply in order');
  assert.equal(b.streams.length, 1);
});

test('eye-resume: the usual order (entry body, then the stream full) shows the same behavior', () => {
  const b = reloadedPage();
  b.bootstrap();
  b.entry();
  b.open();
  b.emit('full', full(1, {phase: 'AUTO_FARM', inv: {gen: 1, d: []}}));
  assertNativeBehaviorShown(b, '掛機中');
});

test('eye-resume: before the entry body a frame of another character is still dropped', () => {
  const b = reloadedPage();
  b.bootstrap();
  b.open();
  b.emit('full', full(1, {phase: 'AUTO_FARM'}, 'e1', 8));
  assert.equal(b.c.stateDeltaClient.hasFull(), false);
  assert.equal(b.c.lastState, null);
  b.entry();
  assert.equal(b.node('#automationNotice').textContent, '正在讀取角色即時狀態');
});

test('eye-resume: before any character was entered (no bootstrap) a frame is not taken', () => {
  const b = reloadedPage();
  b.c.gameEntryBootstrap = null;
  b.open();
  b.emit('full', full(1, {phase: 'AUTO_FARM'}));
  assert.equal(b.c.stateDeltaClient.hasFull(), false);
  assert.equal(b.c.lastState, null);
});
