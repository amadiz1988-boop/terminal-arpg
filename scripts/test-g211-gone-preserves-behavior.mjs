// Native availability must not replace its last pushed behavior. No runtime or DB.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { full, delta } from './g211-notify-fixtures.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const appSource = process.env.G211_GONE_APP_SOURCE
  ? readFileSync(process.env.G211_GONE_APP_SOURCE, 'utf8') : playerPageSource();
const deltaSource = process.env.G211_GONE_DELTA_SOURCE
  ? readFileSync(process.env.G211_GONE_DELTA_SOURCE, 'utf8') : read('ops/ro-stack/dashboard/state-delta.js');
const viewSource = read('ops/ro-stack/dashboard/state-delta-view.js');
function slice(source, start, end) {
  const at = source.indexOf(start), to = source.indexOf(end, at + start.length);
  assert.ok(at >= 0 && to > at, `source slice ${start}`);
  return source.slice(at, to);
}
function browser(app = appSource, source = deltaSource) {
  let now = 1_000_000, serial = 0;
  const timers = new Map(), streams = [], pages = [], nodes = new Map(), statuses = [];
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', dataset: {},
      classList: { toggle() {} }, focus() {} });
    return nodes.get(selector);
  };
  const c = vm.createContext({ console, AbortController, TextDecoder,
    Date: class extends Date { static now() { return now; } },
    setTimeout(fn, ms) { const id = ++serial; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    document: { hidden: false, visibilityState: 'visible', body: { children: [] }, addEventListener() {} },
    location: { assign: url => pages.push(url) }, $: node,
    authenticated: true, inventoryLoading: false, webViewerId: 'fixture',
    taskInProgress: () => false, farmTargetBlockedMessage: value => value,
    ObservationInterest: { NO_WEB: 'none' }, currentWebInterest: () => 'combat',
    setInventoryLoading() {}, restartStatePolling() {},
    lastState: { character: { charId: 7 }, derived: {} },
    EventSource: class {
      constructor() { this.readyState = 1; this.listeners = new Map(); streams.push(this); }
      addEventListener(type, fn) { this.listeners.set(type, fn); }
      close() { this.readyState = 2; }
    },
  });
  vm.runInContext(source + '\n' + viewSource, c);
  vm.runInContext(slice(app, 'const afkStatusSupplyPhases', '// G8L-211: supply is a fixed part'), c);
  vm.runInContext(slice(app, 'function syncAutomationControls(', 'function applyAutomationController('), c);
  c.stateStreamSession = c.StateDelta.createStreamSession(() => 'gone.behavior');
  c.stateStream = null;
  c.stateStreamInterest = null;
  c.stateStreamSeenAt = 0;
  c.stateStreamSeenStream = null;
  c.connectionLock = null;
  c.pushApplyFailed = false;
  c.traceStatePush = () => {};
  c.render = partial => {
    c.lastState = { ...c.lastState, ...partial,
      character: { ...c.lastState.character, ...partial.character },
      derived: { ...c.lastState.derived, ...partial.derived } };
    c.StateDelta.removePaths(c.lastState, partial.removed);
    vm.runInContext('renderAfkStatus(lastState); syncAutomationControls(lastState)', c);
    statuses.push(node('#status').textContent);
  };
  c.stateDeltaClient = c.StateDelta.createDeltaClient({ getState: () => c.lastState,
    apply: c.render, fullState: c.render, reconnect() { assert.fail('unexpected reconnect'); } });
  vm.runInContext(slice(app, 'function closeStateStream()', '// G8L-211: pushed full'), c);
  vm.runInContext(slice(app, 'function openStateStream(', 'function restartStatePolling'), c);
  vm.runInContext('openStateStream()', c);
  return {
    c, pages, streams, statuses, timers,
    status: () => node('#status').textContent,
    emit(type, data) { streams.at(-1).listeners.get(type)({ data: JSON.stringify(data) }); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; timers.delete(next[0]); next[1].fn();
      }
      now = end;
    },
    extraText: () => [...nodes].filter(([key, n]) => key !== '#status' && (n.textContent || Object.keys(n.dataset).length)),
  };
}
const gone = seq => ({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq, r: 'NOT_RESIDENT', f: {} });
function farming(b) {
  b.emit('full', full(1, { phase: 'AUTO_FARM', inv: { gen: 1, d: [] } }));
  assert.equal(b.status(), '掛機中');
}
function assertGoneKeepsBehavior(b, phase, label) {
  const before = b.statuses.length, timerCount = b.timers.size;
  b.emit('gone', gone(3));
  assert.equal(b.c.lastState.derived.runtimePhase, phase, 'gone must not synthesize OFFLINE');
  assert.equal(b.c.lastState.running, true);
  assert.equal(b.status(), label, 'gone must not overwrite the title');
  b.emit('gone', gone(3)); // Same terminal replay must preserve the label too.
  for (let i = 0; i < 12; i++) {
    b.advance(10_000);
    b.emit('heartbeat', { epoch: 'e1', seq: 3 });
    assert.equal(b.status(), label);
  }
  assert.ok(b.statuses.slice(before).every(value => value === label));
  assert.equal(b.timers.size, timerCount, 'gone creates no timer');
  assert.equal(b.streams.length, 1);
  assert.deepEqual(b.pages, []);
  assert.deepEqual(b.extraText(), [], 'no new player-visible words');
}

test('farming -> gone stays farming for 120s of heartbeats -> Native full farming', () => {
  const b = browser(); farming(b);
  assertGoneKeepsBehavior(b, 'AUTO_FARM', '掛機中');
  b.emit('full', full(4, { phase: 'AUTO_FARM' }));
  assert.equal(b.status(), '掛機中');
  assert.equal(b.c.stateDeltaClient.goneReason(), null);
});
test('farming -> gone -> Native full idle must update to standby', () => {
  const b = browser(); farming(b);
  b.emit('gone', gone(2));
  assert.equal(b.status(), '掛機中');
  b.emit('full', full(3, { phase: 'IDLE' }));
  assert.equal(b.c.lastState.derived.runtimePhase, 'IDLE');
  assert.equal(b.c.lastState.running, false);
  assert.equal(b.status(), '待機中');
});
test('Native phase supply -> gone preserves supply including overlay -> full/phase idle updates', () => {
  const b = browser(); farming(b);
  b.emit('delta', delta(2, { phase: 'SUPPLY', supply: { phase: 'SUPPLY', stage: 'buyAuto' } }));
  assert.equal(b.status(), '補給中');
  b.advance(2000);
  assertGoneKeepsBehavior(b, 'SUPPLY', '補給中');
  assert.equal(b.c.lastState.derived.supplyCycle.stage, 'buyAuto');
  assert.equal(b.c.lastState.derived.supplyPhase, 'SUPPLY');
  b.emit('full', full(4, { phase: 'AUTO_FARM' }));
  assert.equal(b.status(), '掛機中');
  b.emit('delta', delta(5, { phase: 'IDLE' }));
  assert.equal(b.status(), '待機中');
});
function assertColdLoading(b) {
  assert.equal(b.status(), '');
  assert.equal(b.c.document.title, '鬼島傳說');
  assert.equal(b.c.$('#status').hidden, true);
  assert.equal(b.c.$('#automationNotice').textContent, '正在讀取角色即時狀態');
  assert.equal(b.c.$('#start').disabled, true);
  assert.equal(b.c.$('#stop').disabled, true);
  assert.deepEqual(b.extraText().map(([key]) => key), ['#automationNotice']);
}
test('cold gone without any Native behavior keeps loading outside the three-state title', () => {
  const b = browser();
  b.emit('gone', gone(1));
  assertColdLoading(b);
});
test('cold gone does not mistake a cold read model for Native behavior', () => {
  const b = browser();
  b.c.render({ running: true, derived: { runtimePhase: 'AUTO_FARM' } });
  b.emit('gone', gone(1));
  assertColdLoading(b);
});
test('Native idle remains idle through gone; ownership fields are still removed', () => {
  const b = browser();
  b.emit('full', full(1, { phase: 'IDLE' }));
  b.c.lastState.ownership = { controller: 'old' };
  b.c.lastState.automationControllerEpoch = 'old';
  b.emit('gone', gone(2));
  assert.equal(b.c.lastState.derived.runtimePhase, 'IDLE');
  assert.equal(b.status(), '待機中');
  assert.equal(b.c.lastState.ownership, undefined);
  assert.equal(b.c.lastState.automationControllerEpoch, undefined);
});
test('gone with known farming then degraded keeps the original 30s expiry', () => {
  const b = browser(); farming(b);
  b.emit('gone', gone(2));
  b.advance(120_000);
  assert.deepEqual(b.pages, [], 'healthy gone alone has no deadline');
  b.streams.at(-1).onerror();
  b.advance(20_000);
  b.streams.at(-1).onerror();
  b.advance(9999);
  assert.deepEqual(b.pages, []);
  b.advance(1);
  assert.deepEqual(b.pages, ['/?disconnected=1']);
  assert.equal(b.streams[0].readyState, 2);
});
for (const fields of [{ r: 'RELEASED', f: { phase: 'IDLE', resident: false } }, { f: { resident: false } }])
  test(`explicit terminal ${JSON.stringify(fields)} still stops known farming`, () => {
    const b = browser(); farming(b);
    b.emit('gone', gone(2));
    b.emit('delta', { ...delta(3), ...fields });
    assert.equal(b.c.lastState.running, false);
    assert.equal(b.c.lastState.derived.runtimePhase, 'OFFLINE');
    assert.equal(b.status(), '待機中');
  });

// Exercise deliberate mutants in fresh VMs: no production or existing test files are overwritten.
test('mutation: restoring gone OFFLINE/running=false is caught', () => {
  const needle = "goneReason = typeof data.r === 'string' && data.r ? data.r : 'NOT_RESIDENT';";
  assert.ok(deltaSource.includes(needle));
  const mutant = deltaSource.replace(needle, needle + "\napply({ derived: { runtimePhase: 'OFFLINE', supplyPhase: null, supplyCycle: null }, running: false });");
  const b = browser(appSource, mutant); farming(b);
  assert.throws(() => assertGoneKeepsBehavior(b, 'AUTO_FARM', '掛機中'), /gone must not synthesize OFFLINE/);
});
test('mutation: dropping a later full behavior update is caught', () => {
  const needle = "if (type === 'full') {";
  assert.ok(deltaSource.includes(needle));
  const mutant = deltaSource.replace(needle, needle + "\nif (epoch !== null) return 'full';");
  const b = browser(appSource, mutant); farming(b);
  b.emit('gone', gone(2));
  b.emit('full', full(3, { phase: 'IDLE' }));
  assert.throws(() => assert.equal(b.status(), '待機中'));
});
test('mutation: app gone forcing standby is caught independently', () => {
  const start = appSource.indexOf("else if (type === 'gone' &&"), end = appSource.indexOf('\n      }', start);
  assert.ok(start >= 0 && end > start);
  const mutant = appSource.slice(0, end) + "\n        setAfkStatus('待機中');" + appSource.slice(end);
  const b = browser(mutant); farming(b);
  b.emit('gone', gone(2));
  assert.throws(() => assert.equal(b.status(), '掛機中'));
});
