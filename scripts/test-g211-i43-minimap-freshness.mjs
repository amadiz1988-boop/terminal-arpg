// G8L-211 I-43: the minimap 資料延遲 number kept growing (and, once derived carries players again, the marker froze).
// A /api/state read carries derived.freshness.ageMs measured at read time (now minus the last Native frame; a character
// standing still sends none). Pushed frames carry no freshness, so the merged derived kept the read's block forever:
// noteMinimapFreshness re-armed the banner from that old age on every pushed frame (資料延遲 8.0s, 8.3s, ... while frames
// were arriving), and updateMinimapTargets judged the player stale from it (retainStale: marker held) whenever the
// body carried players (combatObserved). Freshness now comes from the push stream itself: a frame or heartbeat within
// one liveness window (stateStreamHeartbeatMs) on the current stream is live; otherwise 資料延遲 counts from the last
// frame/heartbeat received (a withheld heartbeat, e.g. hub down, shows it without waiting for the 2-window watchdog).
// Browser fixture: the real app.js stream listeners (openStateStream), the real StateDelta client and the real minimap
// code, fed real frame shapes on a fake clock. Scenarios B/D of g211-minimap-lag/repro-sticky-freshness.mjs
// (read ageMs 8000 / 2000, then 5 POSITION deltas 300 ms apart).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { full, delta } from './g211-notify-fixtures.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const read = (file) => readFileSync(new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url), 'utf8');
const app = read('app.js');
// The real numbers: the client liveness window (app.js) and the server heartbeat cadence (state-sse.mjs default).
const appHeartbeatMs = Number(/^const stateStreamHeartbeatMs = ([\d_]+);/m.exec(app)?.[1].replaceAll('_', ''));
const serverHeartbeatMs = Number(/^\s*heartbeatMs = ([\d_]+),/m.exec(readFileSync(new URL('../ops/ro-stack/state-sse.mjs', import.meta.url), 'utf8'))?.[1].replaceAll('_', ''));
const slice = (start, end) => {
  const from = app.indexOf(start);
  assert.notEqual(from, -1, `app.js has ${start}`);
  const to = app.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `app.js has ${end} after ${start}`);
  return app.slice(from, to);
};

function clock() {
  let now = 1_000_000, serial = 0;
  const pending = new Map();
  return { now: () => now,
    setTimer(fn, ms) { pending.set(++serial, { fn, at: now + ms }); return serial; },
    clearTimer(id) { pending.delete(id); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at; pending.delete(next[0]); next[1].fn();
      }
      now = end;
    } };
}

function rig() {
  const time = clock(), streams = [], nodes = new Map();
  const node = (selector) => {
    if (!nodes.has(selector)) nodes.set(selector, { textContent: '', dataset: {}, title: '', classList: { toggle() {}, contains: () => false }, focus() {}, addEventListener() {} });
    return nodes.get(selector);
  };
  class FixtureDate extends Date { static now() { return time.now(); } }
  const c = vm.createContext({
    console: { error() {}, warn() {}, log() {} }, Math, Number, Object, Array, Set, Map, WeakMap, Promise, JSON, String, Boolean, Error,
    Date: FixtureDate, performance: { now: () => time.now() },
    setTimeout: time.setTimer, clearTimeout: time.clearTimer, setInterval: () => 1, clearInterval() {}, requestAnimationFrame: () => 1,
    AbortController, TextDecoder, location: { assign() {} }, $: node, innerWidth: 1200, dispatchEvent() {}, CustomEvent: class {},
    document: { visibilityState: 'visible', hidden: false, body: { children: [] }, addEventListener() {}, querySelector: node },
    authenticated: true, inventoryLoading: false, webViewerId: 'fixture', interest: 'COMBAT_PAGE',
    ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT_PAGE' }, policyForInterest: () => ({ statePollMs: 1000 }),
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamSeenStream: null, stateStreamHeartbeatMs: appHeartbeatMs,
    nativeLogGeneration: 1, nativeLogCharacterId: 7, nativeLogSyncedAt: 0, renderNativeLogFreshness() {}, combatLogReady: Promise.resolve({ handle: (f) => f.k }),
    lastState: null, mapNames: {}, mapInfoData: null, mapFieldError: '',
    webExperienceTelemetry: { enabled: false, eligible: false, actions: new Set() },
    minimapLive: null, minimapFrame: null, minimapTracks: new Map(), minimapMotionLastMap: '', minimapMotionLastAuthoritativeAt: null,
    minimapMotionLastReceivedAt: null, minimapMotionGaps: [], minimapFreshnessTimer: null,
    minimapCombatObserved: true, minimapPlayerStale: false, lastLiveHp: null, damageFlashUntil: 0,
    minimapTelemetryLastAt: 0, minimapTelemetryLastPosition: null, minimapFreshnessTelemetryLastAt: 0,
    EventSource: class {
      constructor(url) { this.url = url; this.listeners = {}; this.readyState = 1; streams.push(this); }
      addEventListener(type, fn) { this.listeners[type] = fn; }
      close() { this.closed = true; this.readyState = 2; }
    },
  });
  c.globalThis = c; c.window = c; // a browser: window === globalThis (minimap-presence.js installs on window)
  loadDashboardCore({files: ['state-delta', 'state-delta-view'], autoRequires: false, context: c});
  vm.runInContext(read('minimap-presence.js'), c, { filename: 'minimap-presence.js' });
  assert.equal(typeof c.minimapPresence?.playerStaleThresholdMs, 'function', 'the real minimap presence helpers are installed');
  vm.runInContext(`var StateDelta = globalThis.StateDelta;
    var stateStreamSession = StateDelta.createStreamSession(() => 'page.a');
    var traceStatePush = StateDelta.traceStatePush;
    function currentWebInterest() { return interest; }
    function setInventoryLoading(value) { inventoryLoading = value; }
    function setAfkStatus() {}
    function restartStatePolling() {}
    function paintMinimap() {}
    function ensureMap() {}
    function syncMapInfoToLive() {}
    function noteMinimapDeliveryGap() {}
    function sendWebExperienceTelemetry() {}
    function pushedValueOmitted(...args) { return StateDelta.pushedValueOmitted(...args); }
    function logPositionLabel(live, error) { return StateDelta.logPositionLabel(live, error, mapNames); }`, c);
  vm.runInContext(slice('const characterBaseStatKeys', 'let lastInvalidCharacterStatSignature'), c, { filename: 'app.js#domains' });
  vm.runInContext(slice('function mergeDomainRevisions(', '// G8L-211 hotfix: the push merge guard'), c, { filename: 'app.js#revisions' });
  vm.runInContext(slice('function mergeProjectedDerived(', 'function mergePartialCharacter('), c, { filename: 'app.js#merge' });
  vm.runInContext(slice('const hasHan = ', 'function mapDisplayLabel('), c, { filename: 'app.js#mapDisplayName' }); // ac2bd79cd: the minimap line names the map in Chinese
  vm.runInContext(slice('const trackAt = ', 'function syncMinimapCanvas('), c, { filename: 'app.js#minimap' }); // 91a4b7655 (#651): sampleMinimapTrackInto and its scratch sit before the old shell
  vm.runInContext(slice('function renderMinimap(', '\n}\n') + '\n}\n', c, { filename: 'app.js#renderMinimap' });
  vm.runInContext(slice('function stateStreamHealthy()', '// G8L-211: pushed full'), c, { filename: 'app.js#stream-health' });
  // applyStateBody's minimap part (app.js applyStateBody): merge the derived block, then renderMinimap with combatObserved.
  vm.runInContext(`function applyStateBody(incoming) {
      const derived = mergeProjectedDerived(lastState?.derived, incoming.derived, 'state-poll');
      lastState = { ...(lastState ?? {}), ...incoming, character: { ...(lastState?.character ?? {}), ...(incoming.character ?? {}) }, derived };
      renderMinimap(lastState.derived, { combatObserved: Object.hasOwn(incoming.derived ?? {}, 'players') });
    }
    function applyPushed(incoming) { applyStateBody(incoming); return true; }
    var pushApplyFailed = false;
    var stateDeltaClient = StateDelta.createDeltaClient({ getState: () => lastState, apply: (p) => applyPushed(p),
      fullState: (body) => applyPushed(body), flashSupply() {}, reconnect() {} });`, c);
  vm.runInContext(slice('function openStateStream(', 'function restartStatePolling'), c, { filename: 'app.js#openStateStream' });
  const stream = () => streams.at(-1);
  const send = (type, data) => stream().listeners[type]?.({ data: JSON.stringify(data) });
  return {
    c, time, node, stream, send,
    // The login / game-entry read of /api/state: withLiveFreshness stamps ageMs = read time - last Native frame.
    read: (ageMs, x = 100) => vm.runInContext(`applyStateBody(${JSON.stringify({ character: { charId: 7, map: 'prt_fild06', x, y: 100 },
      derived: { map: 'prt_fild06', playerX: x, playerY: 100, updatedAt: 5000,
        freshness: { authoritativeAt: 5000, serverNow: 5000 + ageMs, ageMs }, domainRevisions: { live: 1 } } })})`, c),
    // I-35 shape: a body whose derived carries the nearby lists (players present => combatObserved).
    nearby: (x) => vm.runInContext(`applyPushed(${JSON.stringify({ partial: true, derived: { map: 'prt_fild06', playerX: x, playerY: 100, players: [], monsters: [] } })})`, c),
    open: () => vm.runInContext('openStateStream(null)', c),
    selfX: () => vm.runInContext("minimapTracks.get('self')?.toX", c),
    stale: () => vm.runInContext('minimapPlayerStale', c),
    banner: () => { vm.runInContext('renderMinimapFreshness()', c); const b = node('#mapFreshness'); return { text: b.textContent, state: b.dataset.state }; },
  };
}

// Read (ageMs) -> stream full -> 5 POSITION deltas every 300 ms (Native position_window_ms) -> where is the marker?
function walk(ageMs) {
  const r = rig();
  r.read(ageMs);
  r.open();
  r.time.tick(50);
  r.send('full', full(1, { map: 'prt_fild06', x: 100, y: 100 }));
  const marks = [];
  for (let i = 1; i <= 5; i += 1) {
    r.time.tick(300);
    r.send('delta', delta(1 + i, { x: 100 + i, y: 100 }));
    marks.push({ x: r.selfX(), stale: r.stale() });
  }
  return { r, marks };
}

for (const [label, ageMs] of [['B: read 8 s after the last Native frame', 8000], ['D: read at the 2000 ms boundary', 2000], ['A: read while frames were fresh', 300]]) {
  test(`I-43 ${label}: every pushed POSITION delta moves the self marker`, () => {
    const { marks } = walk(ageMs);
    assert.deepEqual(marks.map((m) => m.x), [101, 102, 103, 104, 105], 'the marker follows the pushed position');
    assert.deepEqual(marks.map((m) => m.stale), [false, false, false, false, false], 'a healthy push stream is not stale');
  });
}

test('I-43 B + I-35 shape: a body carrying players (combatObserved) still moves the marker on a healthy stream', () => {
  const { r } = walk(8000);
  for (let i = 1; i <= 3; i += 1) {
    r.time.tick(300);
    r.nearby(105 + i);
    assert.equal(r.selfX(), 105 + i, 'the read-time ageMs of an old read does not hold the marker');
    assert.equal(r.stale(), false);
  }
});

test('I-43 B: on a healthy stream the banner shows no 資料延遲 and no growing number while the character stands still', () => {
  const { r } = walk(8000);
  const first = r.banner();
  assert.deepEqual(first, { text: '即時', state: 'live' }, 'right after the deltas the minimap is live');
  // Standing still: no frames, only the server heartbeat (state-sse.mjs, every serverHeartbeatMs) keeps the stream live.
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    r.time.tick(serverHeartbeatMs - 100);
    seen.push(r.banner()); // just before the next heartbeat
    r.time.tick(100);
    r.send('heartbeat', { epoch: 'e1', seq: 6 });
    r.time.tick(1_000);
    seen.push(r.banner());
  }
  for (const b of seen) {
    assert.notEqual(b.state, 'stale', 'heartbeats keep the minimap live');
    assert.doesNotMatch(b.text, /資料延遲/);
  }
  assert.deepEqual(new Set(seen.map((b) => b.text)).size, 1, `the shown value does not keep counting up: ${seen.map((b) => b.text).join(' / ')}`);
});

test('I-43: a silent stream (no frame, no heartbeat for one liveness window) shows 資料延遲 counted from the last frame and holds the markers', () => {
  const { r } = walk(8000);
  assert.equal(r.selfX(), 105);
  r.time.tick(appHeartbeatMs - 100);
  assert.notEqual(r.banner().state, 'stale', 'within the liveness window the stream is still live');
  r.time.tick(200);
  const b = r.banner();
  assert.equal(b.state, 'stale');
  assert.equal(b.text, `資料延遲 ${((appHeartbeatMs + 100) / 1000).toFixed(1)}s`, 'age = time since the last frame or heartbeat received on this page');
  // A re-render while the stream is silent (e.g. map info finished loading) keeps the last markers.
  vm.runInContext('updateMinimapTargets({ ...minimapLive, playerX: 120 }, { combatObserved: true })', r.c);
  assert.equal(r.stale(), true, 'silent stream: players/monsters held, not refreshed');
  assert.equal(r.selfX(), 105, 'silent stream: the last pushed marker is held (retainStale)');
});

test('I-43: a closed stream counts 資料延遲 from the last frame; the next stream frame makes it live again', () => {
  const { r } = walk(300);
  r.time.tick(1_000);
  r.stream().onerror({});
  assert.deepEqual(r.banner(), { text: '資料延遲 1.0s', state: 'stale' }, 'the SSE drop shows at once (the next 250 ms clock tick)');
  r.time.tick(4_000);
  const b = r.banner();
  assert.equal(b.state, 'stale');
  assert.equal(b.text, '資料延遲 5.0s');
  r.open();
  r.time.tick(100);
  r.send('full', full(1, { map: 'prt_fild06', x: 110, y: 100 }, 'e2'));
  assert.notEqual(r.banner().state, 'stale');
  assert.equal(r.selfX(), 110, 'the reconnect full moves the marker');
  assert.equal(r.stale(), false);
});

test('I-43: a frame on the reconnected stream is live even before the lock lifts; a reopened stream with no frame yet is not', () => {
  const { r } = walk(300);
  r.stream().onerror({});
  r.time.tick(1_000); // the resubscriber reopens (0-250 ms); nothing has arrived on the new stream yet
  assert.equal(vm.runInContext('connectionLock.isLocked()', r.c), true, 'precondition: the screen is locked');
  assert.equal(r.banner().state, 'stale', 'an open stream that has delivered nothing is not live, however recent the old stream was');
  // The first frame on the new stream carries the nearby lists (I-35 shape) and arrives while the lock is still on.
  r.send('service', { characterId: 7, state: { partial: true, derived: { map: 'prt_fild06', playerX: 112, playerY: 100, players: [], monsters: [] } } });
  assert.equal(vm.runInContext('connectionLock.isLocked()', r.c), true, 'precondition: still locked when the frame renders');
  assert.equal(r.selfX(), 112, 'the frame that just arrived moves the marker');
  assert.equal(r.stale(), false);
  assert.deepEqual(r.banner(), { text: '即時', state: 'live' });
});

// Review MINOR-1 (rv-274): stale gates only the nearby lists. A body without players (the reconnect /api/state read, a
// POSITION-only body) is not combatObserved and moves the self marker even while the stream is down.
test('I-43: while the stream is down, a body without the nearby lists still moves the self marker', () => {
  const { r } = walk(300);
  r.stream().onerror({});
  r.time.tick(1_000);
  assert.equal(r.banner().state, 'stale', 'precondition: the push stream is not live');
  r.read(300, 120);
  assert.equal(r.selfX(), 120, 'a body that carries no players is not held by the stale state');
  assert.equal(r.stale(), false, 'without the nearby lists there is nothing stale to hold');
});

// Review MINOR-2 (rv-274): the hub drops while the SSE stays open. state-sse.mjs then withholds the heartbeat (a heartbeat
// vouches for the data); nothing closes the stream, and the watchdog only trips after two windows. The minimap must leave
// 即時 as soon as one liveness window (C-8: the server heartbeat is well inside it) passes with no heartbeat.
test('I-43: hub down on an open stream (heartbeats withheld): 資料延遲 after one liveness window, before the watchdog window', () => {
  assert.ok(serverHeartbeatMs > 0 && serverHeartbeatMs < appHeartbeatMs, `C-8: server heartbeat ${serverHeartbeatMs} ms is inside the ${appHeartbeatMs} ms window`);
  const { r } = walk(8000);
  for (let i = 0; i < 3; i += 1) {
    r.time.tick(serverHeartbeatMs);
    r.send('heartbeat', { epoch: 'e1', seq: 6 });
    assert.deepEqual(r.banner(), { text: '即時', state: 'live' }, 'heartbeats at the server cadence keep it live');
  }
  // Hub down: the server stops writing heartbeats; the stream stays open.
  r.time.tick(appHeartbeatMs - 100);
  assert.equal(r.banner().state, 'live', 'one late heartbeat inside the window is not a delay');
  r.time.tick(200);
  assert.equal(vm.runInContext('stateStream?.readyState', r.c), 1, 'precondition: the SSE is still open');
  assert.equal(vm.runInContext('stateStreamHealthy()', r.c), true, 'precondition: the 2-window watchdog has not tripped yet');
  assert.deepEqual(r.banner(), { text: `資料延遲 ${((appHeartbeatMs + 100) / 1000).toFixed(1)}s`, state: 'stale' }, 'heartbeat timeout shows at once, not 30 s later');
  vm.runInContext('updateMinimapTargets({ ...minimapLive, playerX: 130 }, { combatObserved: true })', r.c);
  assert.equal(r.stale(), true, 'heartbeat timeout: players/monsters held, not refreshed');
  assert.equal(r.selfX(), 105, 'heartbeat timeout: the last pushed marker is held');
  // The hub is back: the next heartbeat makes it live again.
  r.time.tick(1_000);
  r.send('heartbeat', { epoch: 'e1', seq: 6 });
  assert.deepEqual(r.banner(), { text: '即時', state: 'live' });
});
