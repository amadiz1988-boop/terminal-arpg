// G8L-211 W-NEAR (I-35, nearby DESIGN v4 §4.2, §6 WN-3..WN-6): the minimap's nearby monsters / players / map player count
// come back, fed only by the Native NEARBY push (FakeHub speaks its shape and drops unknown lines).
// WN-3 push read model, WN-4 state-delta project()/gone, WN-5 browser fixture (real app.js minimap + paint, real StateDelta,
// real NearState, frames from FakeHub through the real relay and SSE broker), WN-6 static checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {projectLiveSnapshot} from '../ops/ro-stack/web-observation.mjs';
import {read, sliceApp, loadBrowserState, pageClient, nearPipeline, nearStateSource, sseEvents, mob, pc} from './g211-near-fixtures.mjs';

const app = read('ops/ro-stack/dashboard/app.js');
const EMPTY = {u: 0, lost: 0, m: [], p: []};
const plain = value => JSON.parse(JSON.stringify(value ?? null));

// ---------------------------------------------------------------- WN-3 push read model (GET /api/state body)
test('WN-3 snapshot() carries derived.near and the three minimap fields from the same mirror state', () => {
  const S = {u: 4, lost: 1, m: [mob(5, 10, 11, 1)], p: [pc(150070, 12, 13, '旅人')]};
  let live = {epoch: 'e1', seq: 3, f: {map: 'prt_fild08', x: 1, y: 2, near: S}, updatedAt: 1, sentAt: {}};
  const model = createPushReadModel({mirror: () => live});
  const snap = model.snapshot({characterId: 7});
  assert.deepEqual(plain(snap.near), S, 'derived.near = the mirror S');
  assert.deepEqual(plain(snap.monsters), [{id: 5, mobId: 1002, x: 10, y: 11, engaged: true}]);
  assert.deepEqual(plain(snap.players), [{id: 150070, x: 12, y: 13, name: '旅人', flags: 0}]);
  assert.equal(snap.mapPlayerCount, 4);
  // The COMBAT_PAGE projection keeps the four together (the browser never gets players without near).
  const projected = projectLiveSnapshot(snap, 'COMBAT_PAGE');
  for (const key of ['near', 'monsters', 'players', 'mapPlayerCount']) assert.deepEqual(plain(projected[key]), plain(snap[key]), key);
  live = {...live, f: {map: 'prt_fild08', x: 1, y: 2}};
  const empty = model.snapshot({characterId: 7});
  assert.deepEqual(plain(empty.near), EMPTY, 'a mirror without near: empty state, not undefined');
  assert.deepEqual([empty.monsters, empty.players, empty.mapPlayerCount], [[], [], 0]);
  live = null;
  assert.equal(model.snapshot({characterId: 7}), null, 'no mirror (gone / no full yet): null, the GET answers pushPending without derived');
  assert.match(read('ops/ro-stack/dashboard.mjs'), /if \(!pushReadModel\.snapshot\(account\)\)\r?\n\s+return json\(response, 200, \{partial: true, character: \{charId: account\.characterId\}, pushPending: true/);
});

// ---------------------------------------------------------------- WN-4 state-delta project() / gone
function hubPage({view, f} = {}) {
  const pipe = nearPipeline({f});
  if (view) pipe.hub.nearView = view;
  const ctx = loadBrowserState();
  const page = pageClient(ctx);
  const fed = new Set();
  const feed = () => { for (const frame of pipe.native) if (!fed.has(frame)) { fed.add(frame); page.handle(frame.t, frame); } };
  pipe.conn.subscribe(7, 'tok-wn4');
  feed();
  return {...pipe, ctx, page, feed, derived: () => page.state()?.derived};
}
const ids = list => plain((list ?? []).map(entry => entry.id));

test('WN-4 full resets, continuation and delta upsert; a POSITION-only delta keeps players; a 3-cell player keeps its name', () => {
  const h = hubPage({view: {u: 3, m: [mob(5, 10, 11), mob(6, 12, 13, 1)], p: [pc(150070, 14, 15, '旅人')]}});
  assert.deepEqual(ids(h.derived().monsters), [5, 6]);
  assert.deepEqual(plain(h.derived().players), [{id: 150070, x: 14, y: 15, name: '旅人', flags: 0}]);
  assert.equal(h.derived().mapPlayerCount, 3);
  h.hub.setNear(7, {u: 3, m: [mob(5, 20, 21), mob(6, 12, 13, 1)], p: [pc(150070, 16, 17, '旅人')]});
  const op = h.native.at(-1).f.near;
  assert.deepEqual(op.p, [[150070, 16, 17]], 'FakeHub sends a moved player as 3 cells');
  h.feed();
  assert.deepEqual(plain(h.derived().monsters.find(entry => entry.id === 5)), {id: 5, mobId: 1002, x: 20, y: 21, engaged: false});
  assert.deepEqual(plain(h.derived().players), [{id: 150070, x: 16, y: 17, name: '旅人', flags: 0}], 'the name of the earlier delta is kept');
  h.hub.push(7, {x: 101});
  h.feed();
  assert.equal(h.derived().playerX, 101);
  assert.deepEqual(ids(h.derived().players), [150070], 'a POSITION-only delta does not clear the players');
  assert.deepEqual(ids(h.derived().monsters), [6, 5], 'both monsters stay (the upserted one last)');
  h.close();
});

test('WN-4 gone empties near (arrays and 0, not null) without a removed path; a full without near leaves 0 old points', () => {
  const h = hubPage({view: {u: 2, m: [mob(5)], p: [pc(150070)]}});
  assert.equal(h.derived().players?.length, 1, 'ANCHOR:players before gone');
  h.hub.unload(7);
  h.feed();
  const gone = h.page.applied.find(partial => partial.derived?.runtimePhase === 'OFFLINE');
  assert.ok(gone, 'ANCHOR:gone projection');
  assert.ok(!(gone.removed ?? []).some(path => ['near', 'monsters', 'players', 'mapPlayerCount'].includes(path.at(-1))), 'near is not removed, it is emptied');
  assert.deepEqual(plain([h.derived().near, h.derived().monsters, h.derived().players, h.derived().mapPlayerCount]), [EMPTY, [], [], 0]);
  h.close();
  // A Native that sends no near (older build / rolled back): the next full clears what an older near drew.
  const old = hubPage({view: {u: 2, m: [mob(5)], p: [pc(150070)]}});
  old.hub.nearView = null;
  old.hub.teleport(7, {map: 'prt_fild09', x: 50, y: 50});
  old.feed();
  assert.equal(old.native.at(-1).f.near, undefined, 'ANCHOR:full without near');
  assert.deepEqual(plain([old.derived().near, old.derived().monsters, old.derived().players, old.derived().mapPlayerCount]), [EMPTY, [], [], 0]);
  old.close();
});

test('WN-4 a full for another character starts from empty (0 points of the previous character)', () => {
  const h = hubPage({view: {u: 2, m: [mob(5)], p: [pc(150070)]}});
  assert.equal(h.derived().monsters?.length, 1, 'ANCHOR:monsters before the switch');
  h.page.handle('full', {v: 1, t: 'full', cid: 8, epoch: 'e1', seq: 1, f: {phase: 'IDLE', map: 'prontera', x: 1, y: 1}});
  assert.equal(h.page.state().character.charId, 8);
  assert.deepEqual(plain([h.derived().monsters, h.derived().players, h.derived().mapPlayerCount]), [[], [], 0]);
  h.close();
});

// ---------------------------------------------------------------- WN-5 browser fixture
// The real applyStateBody minimap call (its combatObserved gate), sliced from app.js.
const realMinimapCall = () => {
  const body = sliceApp(app, 'function applyStateBody(incoming) {', '\nfunction applyPushed(');
  const start = body.indexOf('renderMinimap(state.derived, {');
  if (start < 0) throw new Error('ANCHOR:applyStateBody renderMinimap');
  return body.slice(start, body.indexOf('});', start) + 3);
};
function clock() {
  let now = 1_000_000, serial = 0;
  const pending = new Map();
  return {now: () => now,
    setTimer(fn, ms) { pending.set(++serial, {fn, at: now + ms}); return serial; },
    clearTimer(id) { pending.delete(id); },
    tick(ms) { now += ms; }};
}
function browser() {
  const time = clock(), streams = [], nodes = new Map(), painted = [];
  let fill = '';
  let shape = null;
  const ctx2d = new Proxy({}, {
    get: (target, key) => {
      if (key === 'fillStyle') return fill;
      if (key === 'arc') return (x, y, r) => { shape = {kind: 'arc', size: r * 2}; };
      if (key === 'rect') return () => { shape = {kind: 'rect'}; };
      if (key === 'fill') return () => { if (shape) painted.push({...shape, color: fill}); shape = null; };
      if (key === 'fillText') return text => painted.push({kind: 'text', text});
      return target[key] ?? (() => {});
    },
    set: (target, key, value) => { if (key === 'fillStyle') fill = value; else target[key] = value; return true; },
  });
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {textContent: '', dataset: {}, title: '', width: 300, height: 300, clientWidth: 300,
      classList: {toggle() {}, contains: () => false}, focus() {}, addEventListener() {}, getContext: () => ctx2d});
    return nodes.get(selector);
  };
  class FixtureDate extends Date { static now() { return time.now(); } }
  const c = vm.createContext({
    console: {error() {}, warn() {}, log() {}}, Math, Number, Object, Array, Set, Map, WeakMap, Promise, JSON, String, Boolean, Error,
    Date: FixtureDate, performance: {now: () => time.now()}, structuredClone,
    setTimeout: time.setTimer, clearTimeout: time.clearTimer, setInterval: () => 1, clearInterval() {}, requestAnimationFrame: () => 1,
    AbortController, TextDecoder, location: {assign() {}}, $: node, innerWidth: 1200, dispatchEvent() {}, CustomEvent: class {}, Event: class {},
    document: {visibilityState: 'visible', hidden: false, body: {children: []}, addEventListener() {}, querySelector: node, activeElement: null},
    authenticated: true, inventoryLoading: false, webViewerId: 'fixture', interest: 'COMBAT_PAGE',
    ObservationInterest: {NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT_PAGE'}, policyForInterest: () => ({statePollMs: 1000}),
    stateStream: null, stateStreamInterest: null, stateStreamSeenAt: 0, stateStreamSeenStream: null, stateStreamHeartbeatMs: 15_000,
    nativeLogGeneration: 1, nativeLogCharacterId: 7, nativeLogSyncedAt: 0, renderNativeLogFreshness() {}, combatLogReady: Promise.resolve({handle: f => f.k}),
    lastState: null, mapInfoData: null, mapFieldError: '', mapField: {width: 300, height: 300, cells: []}, mapFieldName: 'prt_fild08',
    webExperienceTelemetry: {enabled: false, eligible: false, actions: new Set()},
    minimapLive: null, minimapFrame: null, minimapTracks: new Map(), minimapMotionLastMap: '', minimapMotionLastAuthoritativeAt: null,
    minimapMotionLastReceivedAt: null, minimapMotionGaps: [], minimapFreshnessTimer: null, minimapLastPaint: 0,
    minimapCombatObserved: true, minimapPlayerStale: false, lastLiveHp: null, damageFlashUntil: 0,
    minimapTelemetryLastAt: 0, minimapTelemetryLastPosition: null, minimapFreshnessTelemetryLastAt: 0,
    EventSource: class {
      constructor(url) { this.url = url; this.listeners = {}; this.readyState = 1; streams.push(this); }
      addEventListener(type, fn) { this.listeners[type] = fn; }
      close() { this.closed = true; this.readyState = 2; }
    },
  });
  c.globalThis = c; c.window = c;
  const near = nearStateSource();
  if (near) vm.runInContext(near, c, {filename: 'near-state.js'});
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), c, {filename: 'state-delta.js'});
  vm.runInContext(read('ops/ro-stack/dashboard/minimap-presence.js'), c, {filename: 'minimap-presence.js'});
  vm.runInContext(`var StateDelta = globalThis.StateDelta;
    var stateStreamSession = StateDelta.createStreamSession(() => 'page.a');
    var traceStatePush = StateDelta.traceStatePush;
    function currentWebInterest() { return interest; }
    function setInventoryLoading(value) { inventoryLoading = value; }
    function setAfkStatus() {}
    function restartStatePolling() {}
    function ensureMap() {}
    function syncMapInfoToLive() {}
    function noteMinimapDeliveryGap() {}
    function sendWebExperienceTelemetry() {}
    function syncMinimapCanvas() {}
    function terrainLayer() { return {}; }
    function originalMinimapApi() { return null; }
    function ensureOriginalMinimapManager() { return null; }`, c);
  vm.runInContext(`const mapNames = {};\n${sliceApp(app, 'const characterBaseStatKeys', 'function characterCommandMeta(')}`, c, {filename: 'app.js#merge'});
  vm.runInContext(sliceApp(app, 'function sampleMinimapTrack(', 'function syncMinimapCanvas('), c, {filename: 'app.js#minimap'});
  vm.runInContext(sliceApp(app, 'function paintMinimap(', "window.addEventListener('resize'"), c, {filename: 'app.js#paintMinimap'});
  vm.runInContext(sliceApp(app, 'function renderMinimap(', '\n}\n') + '\n}\n', c, {filename: 'app.js#renderMinimap'});
  vm.runInContext(sliceApp(app, 'function stateStreamHealthy()', '// G8L-211: pushed full'), c, {filename: 'app.js#stream-health'});
  // applyStateBody's model step and its real minimap call (app.js), nothing else of the page.
  vm.runInContext(`function applyStateBody(incoming) {
      const state = mergeDashboardState(lastState, incoming, 'state-poll');
      if (Array.isArray(incoming.removed)) StateDelta.removePaths(state, incoming.removed);
      lastState = state;
      ${realMinimapCall()}
    }
    function applyPushed(incoming) { applyStateBody(incoming); return true; }
    var pushApplyFailed = false;
    var stateDeltaClient = StateDelta.createDeltaClient({ getState: () => lastState, apply: (p) => applyPushed(p),
      fullState: (body) => applyPushed(body), flashSupply() {}, reconnect() {} });`, c, {filename: 'fixture#applyStateBody'});
  vm.runInContext(sliceApp(app, 'function openStateStream(', 'function restartStatePolling'), c, {filename: 'app.js#openStateStream'});
  vm.runInContext('openStateStream(null)', c);
  const stream = () => streams.at(-1);
  return {
    c, time, node,
    deliver: ({event, data}) => stream().listeners[event]?.({data: JSON.stringify(data)}),
    paint() {
      painted.length = 0;
      vm.runInContext('minimapLastPaint = -1e9; paintMinimap(performance.now())', c);
      return {monsters: painted.filter(p => p.kind === 'arc' && ['#ff4f62', '#f4a7d2'].includes(p.color)).length,
        engaged: painted.filter(p => p.kind === 'arc' && p.color === '#ff4f62').length,
        players: painted.filter(p => p.kind === 'rect' && p.color === '#70b8ff').length,
        names: painted.filter(p => p.kind === 'text').map(p => p.text).sort(),
        self: painted.filter(p => p.kind === 'arc' && p.color === '#50ffb1').length};
    },
    selfX: () => vm.runInContext("minimapTracks.get('self')?.toX", c),
    count: () => node('#mapPlayerCount').textContent,
  };
}
// FakeHub -> relay -> SSE broker -> the page's stream listeners, in write order.
function wired(view) {
  const pipe = nearPipeline();
  pipe.hub.nearView = view;
  const page = browser();
  const response = pipe.open();
  let at = 0;
  const flush = () => { pipe.pump(); for (const event of sseEvents(response, at)) { page.time.tick(10); page.deliver(event); } at = response.writes.length; };
  flush();
  return {...pipe, page, flush, response};
}

test('WN-5 nearby monsters, players with name labels and the map count are painted from the push; engaged monsters are red', () => {
  const w = wired({u: 6, m: [mob(5, 110, 110), mob(6, 112, 112, 1)], p: [pc(150070, 105, 105, '旅人'), pc(150071, 95, 95, '劍士')]});
  const shown = w.page.paint();
  assert.equal(shown.monsters, 2, `monster points: ${JSON.stringify(shown)}`);
  assert.equal(shown.engaged, 1);
  assert.equal(shown.players, 2);
  assert.deepEqual(shown.names, ['劍士', '旅人']);
  assert.equal(w.page.count(), '6');
  w.close();
});

test('WN-5 sticky: POSITION deltas (no near) keep the points; the self marker still follows a healthy stream (I-43)', () => {
  const w = wired({u: 2, m: [mob(5, 110, 110)], p: [pc(150070, 105, 105, '旅人')]});
  for (let i = 1; i <= 4; i += 1) {
    w.hub.push(7, {x: 100 + i});
    w.flush();
    assert.equal(w.page.selfX(), 100 + i, 'the self marker moves');
    const shown = w.page.paint();
    assert.deepEqual([shown.monsters, shown.players, shown.names], [1, 1, ['旅人']], `after POSITION delta ${i}`);
  }
  w.close();
});

test('WN-5 gone: 0 monster / player points and map count 0; a Native full without near (rolled back) leaves 0 old points', () => {
  const w = wired({u: 2, m: [mob(5, 110, 110)], p: [pc(150070, 105, 105, '旅人')]});
  assert.equal(w.page.paint().monsters, 1, 'ANCHOR:points before gone');
  w.hub.unload(7);
  w.flush();
  let shown = w.page.paint();
  assert.deepEqual([shown.monsters, shown.players, shown.names, w.page.count()], [0, 0, [], '0'], 'after gone');
  w.close();
  const r = wired({u: 2, m: [mob(5, 110, 110)], p: [pc(150070, 105, 105, '旅人')]});
  assert.equal(r.page.paint().players, 1, 'ANCHOR:points before the old full');
  r.hub.nearView = null;
  r.hub.teleport(7, {map: 'prt_fild08', x: 120, y: 120});
  r.flush();
  shown = r.page.paint();
  assert.deepEqual([shown.monsters, shown.players, r.page.count()], [0, 0, '0'], 'after a full without near');
  r.close();
});

// ---------------------------------------------------------------- WN-6 static
test('WN-6 static: no live_entity read, no map player COUNT, no portal paint, sticky gate, script order, wire field list', () => {
  const dashboard = read('ops/ro-stack/dashboard.mjs');
  assert.ok(!dashboard.includes('persistent_agent_live_entity'), 'dashboard.mjs reads persistent_agent_live_entity');
  assert.ok(!dashboard.includes("COUNT(*) FROM \\`char\\` WHERE online=1 AND last_map"), 'dashboard.mjs counts map players with SQL');
  assert.ok(!/mapPlayerCountCache|queryMapPlayerCount|withMapPlayerCount|parseLiveEntityRows/.test(dashboard), 'dead map count / entity code is gone');
  assert.ok(!app.includes('live.portals'), 'app.js still paints live.portals (never filled)');
  assert.ok(!app.includes("combatObserved: Object.hasOwn(incoming.derived ?? {}, 'players')"), 'per-packet combatObserved gate');
  assert.equal(app.split('combatObserved: Array.isArray(state.derived?.players)').length - 1, 2, 'sticky gate in applyStateBody and the game entry');
  const html = read('ops/ro-stack/dashboard/index.html');
  const nearTag = html.indexOf('<script src="/near-state.js?v='), deltaTag = html.indexOf('<script src="/state-delta.js?v=');
  assert.ok(nearTag >= 0 && nearTag < deltaTag, 'near-state.js is loaded before state-delta.js');
  const fRow = read('docs/g211/notify-wire-protocol.md').split('\n').find(line => line.startsWith('| `f` |'));
  assert.match(fRow ?? '', /Fields per DESIGN §3\.1: `[^`]*\bnear\{[^`]*`/, 'notify-wire-protocol.md f list has near');
  for (const file of ['ops/ro-stack/pa-notify-relay.mjs', 'ops/ro-stack/dashboard-push-read-model.mjs'])
    assert.match(read(file), /import '\.\/dashboard\/near-state\.js';/, `${file} uses the shared reducer`);
});
