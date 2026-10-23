// D08: availability is not Native behavior. Exercise actual browser functions, without runtime or DB.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { full, delta } from './g211-notify-fixtures.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js');
const source = read('ops/ro-stack/dashboard/state-delta.js');
const view = read('ops/ro-stack/dashboard/state-delta-view.js');
const html = read('ops/ro-stack/dashboard/index.html');
function slice(text, start, end) {
  const at = text.indexOf(start), to = text.indexOf(end, at + start.length);
  assert.ok(at >= 0 && to > at, start);
  return text.slice(at, to);
}
function browser(appSource = app, deltaSource = source) {
  let serial = 0;
  const nodes = new Map(), timers = new Map(), streams = [], pages = [], applied = [];
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {textContent: '', hidden: false, disabled: false,
      dataset: {}, classList: {toggle() {}}, focus() {}});
    return nodes.get(selector);
  };
  const c = vm.createContext({console, AbortController, TextDecoder, Date,
    setTimeout(fn, ms) {timers.set(++serial, {fn, ms}); return serial;}, clearTimeout(id) {timers.delete(id);},
    document: {title: '', hidden: false, visibilityState: 'visible', body: {children: []}, addEventListener() {}},
    location: {assign: url => pages.push(url)}, $: node, window: {dispatchEvent() {}},
    Event: class {}, CustomEvent: class {},
    authenticated: true, inventoryLoading: true, webViewerId: 'cold-fixture',
    ObservationInterest: {NO_WEB: 'none'}, currentWebInterest: () => 'combat',
    setInventoryLoading(value) {c.inventoryLoading = value;}, restartStatePolling() {},
    lastState: {character: {charId: 7}, derived: {}}, currentRunning: undefined,
    statCommandQueue: [], optimisticItemActions: new Map(), sessionStartedAt: null, sessionEndedAt: null,
    taskInProgress: () => false, farmTargetBlockedMessage: () => '拒絕',
    EventSource: class {
      constructor() {this.readyState = 1; this.listeners = new Map(); streams.push(this);}
      addEventListener(type, fn) {this.listeners.set(type, fn);}
      close() {this.readyState = 2;}
    },
  });
  for (const name of ['mountCharacterConfigEditor', 'syncAdminSurfaceLink', 'setCharacter', 'setCharacterHeader',
    'renderMinimap', 'renderOnboarding', 'renderJobQuest', 'renderEden', 'setMusicContext', 'setInventory',
    'setEquipment', 'setServices', 'setLoot', 'setSupplyCycle', 'syncGrindTargetSummary', 'resetAppCommandScope']) c[name] = () => {};
  c.duration = () => '';
  vm.runInContext(deltaSource + '\n' + view, c);
  vm.runInContext(slice(appSource, 'const characterBaseStatKeys', 'function characterCommandMeta('), c);
  vm.runInContext(slice(appSource, 'const afkStatusSupplyPhases', '// G8L-211: supply is a fixed part'), c);
  vm.runInContext(slice(appSource, 'function syncAutomationControls(', 'function applyAutomationController('), c);
  vm.runInContext(slice(appSource, 'function applyStateBody(', '// A pushed frame is applied synchronously'), c);
  vm.runInContext(slice(appSource, 'function applyGameEntryLeanState(', 'function normalizeGameEntryState('), c);
  vm.runInContext(slice(appSource, 'function applyGameEntryBootstrap(', 'async function loadGameEntryLeanState('), c);
  c.stateDeltaClient = c.StateDelta.createDeltaClient({getState: () => c.lastState,
    apply(partial) {applied.push(partial); c.applyStateBody(partial);},
    fullState: body => c.applyStateBody(body), reconnect() {assert.fail('no reconnect for gone');}});
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'cold.page');
  Object.assign(c, {stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0,
    stateStreamSeenStream: null, connectionLock: null, pushApplyFailed: false, traceStatePush() {}});
  vm.runInContext(slice(appSource, 'function closeStateStream()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice(appSource, 'function openStateStream(', 'function restartStatePolling'), c);
  vm.runInContext('openStateStream()', c);
  return {c, nodes, timers, streams, pages, applied, node,
    emit(type, data) {streams.at(-1).listeners.get(type)({data: JSON.stringify(data)});}};
}
const gone = seq => ({v: 1, t: 'gone', cid: 7, epoch: 'e1', seq, r: 'NOT_RESIDENT', f: {}});
function assertCold(b) {
  assert.equal(b.c.lastState.running, undefined, 'cold gone must not synthesize running=false');
  assert.equal(b.c.lastState.derived.runtimePhase, undefined, 'cold gone must not synthesize OFFLINE');
  assert.equal(b.node('#status').textContent, '', 'cold page must not claim standby');
  assert.equal(b.node('#status').hidden, true);
  assert.equal(b.c.document.title, '');
  assert.equal(b.node('#start').disabled, true);
  assert.equal(b.node('#stop').disabled, true);
  assert.equal(b.node('#automationNotice').textContent, '正在讀取角色即時狀態');
  assert.equal(b.c.inventoryLoading, true);
  assert.equal(b.c.connectionLock.isLocked(), false, 'availability is not transport loss');
  assert.equal(b.streams.length, 1);
  assert.deepEqual(b.pages, []);
}

test('D08 cold gone and its replay keep loading without synthesizing Native behavior', () => {
  const b = browser(), timers = b.timers.size;
  b.emit('gone', gone(1)); assertCold(b);
  b.emit('gone', gone(1)); assertCold(b);
  b.emit('heartbeat', {epoch: 'e1', seq: 1}); assertCold(b);
  assert.equal(b.timers.size, timers, 'no new wait/reconnect timer');
  assert.equal(b.c.lastState.ownership, undefined);
  assert.equal(b.c.stateDeltaClient.goneReason(), 'NOT_RESIDENT');
});

test('D08 initial HTML and bootstrap do not present a fabricated standby title', () => {
  assert.equal(html.match(/<title>(.*?)<\/title>/)[1], '');
  assert.match(html, /id="status"[^>]*hidden[^>]*><\/span>/);
  const b = browser();
  b.c.applyGameEntryBootstrap({account: {}, character: {charId: 7}});
  assertCold(b);
});

test('D08 cold HTTP behavior/controller cannot unlock automation or become a Native title', () => {
  const b = browser();
  b.c.applyGameEntryLeanState({contract: 'GAME_ENTRY_LEAN_STATE', uiReady: true, hydratedDomains: [],
    character: {charId: 7}, running: true, derived: {runtimePhase: 'AUTO_FARM'},
    ownership: {charId: 7, actions: {startFarm: true, stopFarm: true}}});
  assert.equal(b.node('#status').textContent, '');
  assert.equal(b.node('#start').disabled, true);
  assert.equal(b.node('#stop').disabled, true);
  b.emit('gone', gone(1));
  assert.equal(b.c.lastState.running, true, 'gone must not rewrite cold read model either');
  assert.equal(b.c.lastState.derived.runtimePhase, 'AUTO_FARM');
  assert.equal(b.node('#status').textContent, '');
  assert.equal(b.node('#automationNotice').textContent, '正在讀取角色即時狀態');
  assert.equal(b.node('#start').disabled, true);
  assert.equal(b.node('#stop').disabled, true);
  assert.equal(b.c.lastState.ownership, undefined);
});

for (const [phase, label] of [['AUTO_FARM', '掛機中'], ['SUPPLY', '補給中'], ['IDLE', '待機中']])
  test(`D08 cold gone -> Native ${phase} -> warm gone preserves ${label}`, () => {
    const b = browser(); b.emit('gone', gone(1)); assertCold(b);
    b.emit('full', full(2, {phase, standbyReason: phase === 'IDLE' ? 'STORAGE_FULL' : null, inv: {gen: 1, d: []}}));
    assert.equal(b.node('#status').hidden, false);
    assert.equal(b.node('#status').textContent, label);
    if (phase === 'IDLE') assert.equal(b.c.lastState.derived.standbyReason.code, 'STORAGE_FULL');
    const before = JSON.stringify(b.c.lastState.derived);
    b.emit('gone', gone(3));
    assert.equal(b.node('#status').textContent, label);
    assert.equal(JSON.stringify(b.c.lastState.derived), before);
    b.emit('full', full(2, {phase: 'IDLE'}));
    assert.equal(b.node('#status').textContent, label, 'old full cannot overwrite');
  });

test('D08 only explicit Native release may stop behavior after gone', () => {
  const b = browser(); b.emit('full', full(1, {phase: 'AUTO_FARM'}));
  b.emit('gone', gone(2));
  b.emit('delta', {...delta(3, {phase: 'IDLE', resident: false}), r: 'RELEASED'});
  assert.equal(b.c.lastState.running, false);
  assert.equal(b.c.lastState.derived.runtimePhase, 'OFFLINE');
  assert.equal(b.node('#status').textContent, '待機中');
});

test('D08 switching characters clears the hold cache before the same Native label returns', () => {
  const b = browser(); b.emit('full', full(1, {phase: 'AUTO_FARM'}));
  b.c.applyGameEntryLeanState({contract: 'GAME_ENTRY_LEAN_STATE', uiReady: true, hydratedDomains: [], character: {charId: 8}, derived: {}});
  assert.equal(b.node('#status').textContent, '');
  b.emit('full', {...full(1, {phase: 'AUTO_FARM'}), cid: 8});
  assert.equal(b.node('#status').textContent, '掛機中');
  assert.equal(b.node('#status').hidden, false);
});

test('D08 a cold HTTP body cannot replace retained Native behavior while suspended', () => {
  const b = browser(); b.emit('full', full(1, {phase: 'AUTO_FARM'}));
  b.c.stateDeltaClient.suspend();
  b.c.applyStateBody({character: {charId: 7}, running: false, derived: {runtimePhase: 'IDLE'}});
  assert.equal(b.node('#status').textContent, '掛機中');
  assert.equal(b.node('#start').disabled, true);
  b.emit('gone', gone(2));
  assert.equal(b.node('#status').textContent, '掛機中');
});

test('D08 unavailable automation preserves the explicit subscription rejection notice', () => {
  const b = browser(); b.c.stateStreamSession.isRejected = () => true;
  b.emit('gone', gone(1));
  assert.equal(b.node('#automationNotice').textContent, '連線名額已滿，稍後自動重試');
  assert.equal(b.node('#start').disabled, true);
  assert.equal(b.node('#stop').disabled, true);
});

test('D08 direct cold Eden action does not claim standby', async () => {
  const b = browser(); b.emit('gone', gone(1));
  vm.runInContext(slice(app, 'async function runEdenTask(', "$('#discordLoginButton')"), b.c);
  b.c.beginLatencyInteraction = () => null;
  b.c.pendingTaskEvents = [];
  b.c.renderTaskActionLog = () => {};
  b.c.api = async () => {throw new Error('refused');};
  b.c.completeLatencyInteraction = async () => {};
  b.c.runEdenTask('member').catch(() => {});
  assert.equal(b.node('#status').textContent, '');
});

test('D08 Native idle keeps automation usable and updates only the pushed current reason', () => {
  const b = browser(); b.emit('full', full(1, {phase: 'IDLE', standbyReason: 'STORAGE_FULL'}));
  assert.equal(b.node('#start').disabled, false);
  assert.equal(b.node('#stop').disabled, true);
  const reason = b.node('#automationNotice').textContent;
  assert.ok(reason.length > 0);
  b.emit('gone', gone(2));
  assert.equal(b.node('#automationNotice').textContent, reason);
  b.emit('full', full(3, {phase: 'IDLE', standbyReason: null}));
  assert.equal(b.node('#automationNotice').textContent, '');
  assert.equal(b.node('#status').textContent, '待機中');
  assert.equal(b.node('#start').disabled, false);
});

test('D08 direct cold automation action is locked without sending an HTTP command', async () => {
  const b = browser(); b.emit('gone', gone(1));
  vm.runInContext(slice(app, 'async function act(', 'async function runEdenTask('), b.c);
  let posts = 0;
  b.c.api = async () => {posts += 1;};
  await b.c.act('start');
  assert.equal(posts, 0);
  assertCold(b);
});

test('D08 mutations: restoring old cold synthesis and app standby call are caught', () => {
  const needle = 'remember(unavailable); apply(unavailable, { type, seq: last });';
  assert.ok(source.includes(needle));
  const mutant = source.replace(needle,
    "if (hot?.running === undefined) Object.assign(unavailable, { derived: { runtimePhase: 'OFFLINE', supplyPhase: null, supplyCycle: null }, running: false });\n" + needle);
  const b = browser(app, mutant); b.emit('gone', gone(1));
  assert.throws(() => assertCold(b), /must not synthesize running=false/);
  const start = app.indexOf("else if (type === 'gone' &&"), end = app.indexOf('\n      }', start);
  assert.ok(start > 0 && end > start);
  const oldApp = app.slice(0, end) + "\n        if (!lastState?.running) setAfkStatus('待機中');" + app.slice(end);
  const a = browser(oldApp); a.emit('gone', gone(1));
  assert.throws(() => assertCold(a), /must not claim standby/);
});
