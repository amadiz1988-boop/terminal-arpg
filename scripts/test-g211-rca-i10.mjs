import test from 'node:test';
import assert from 'node:assert/strict';
import {createTeleportLock} from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import {createHubReturn, hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {createWorldMapTeleportPresentation} from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import {readFileSync} from 'node:fs';
import {createContext, runInContext} from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const lockFixture = () => createTeleportLock({root: {querySelectorAll: () => [], addEventListener() {}}});
const storageFixture = () => {
  const values = new Map();
  return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
};

test('I-10 blocked hub return reports current holders without submitting or releasing them', async () => {
  const lock = lockFixture();
  const service = lock.claim('service-entry'); lock.acquire('world-map');
  let notice;
  const hub = createHubReturn({lock, notify: text => {notice = text;}, request: () => assert.fail('blocked return must not submit')});
  assert.deepEqual(await hub.run(7), {status: 'BUSY', blockers: ['service-entry', 'world-map']});
  assert.match(notice, /service-entry、world-map/);
  const reasons = lock.reasons; reasons.length = 0;
  assert.equal(lock.owns(service), true); assert.equal(lock.held, true);
  lock.release(service);
  assert.deepEqual(lock.reasons, ['world-map']);
});

const app = playerPageSource();
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
const between = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start > 0 && end > start, `${from} .. ${to}`);
  return app.slice(start, end);
};
const flush = async (n = 8) => {for (let i = 0; i < n; i += 1) await new Promise(resolve => setImmediate(resolve));};
// B2 (D31): one context runs the real state-delta bus, CommandTracking, reason tables and app command scope; only the browser
// platform (DOM nodes, fetch, timers) is supplied. rAthena clif.cpp packet_db dispatch owns the result; roBrowser
// NetworkManager hookPacket reacts to the pushed packet: the page waits for the pushed row, it never decides the travel itself.
function classicContext(extra) {
  const timers = new Map(); let next = 1;
  const context = createContext({console, crypto, AbortController, Response, setTimeout, clearTimeout, ...extra});
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
  context.StateDelta.commands = context.StateDelta.createCommandBus({setTimer: (cb, ms) => {timers.set(next, {cb, ms}); return next++;}, clearTimer: id => timers.delete(id)});
  return {context, timers, fire(ms) {const due = [...timers].filter(([, t]) => t.ms === ms); for (const [id] of due) timers.delete(id); for (const [, t] of due) t.cb(); return due.length;}};
}
async function appPresentation() {
  const lock = lockFixture(), service = lock.claim('service-entry'), nodes = new Map(), notices = [];
  const $ = key => {
    if (!nodes.has(key)) nodes.set(key, {dataset:{}, classList:{add() {}, remove() {}, contains:()=>true},
      setAttribute(name, value) {if (key === '#worldMapOverlay' && name === 'aria-busy') {
        if (value === 'true') lock.acquire('world-map'); else lock.release('world-map');}},
      querySelector: () => $('#layout'), addEventListener() {}, pause() {}});
    return nodes.get(key);
  };
  const {context} = classicContext({ $, createWorldMapTeleportPresentation,
    ensureHeimdallMedia: async () => ({play:async()=>{}, stop() {}, showFallback() {}}),
    setMusicContext() {}, showWorldMapTravelFilm() {}, closeWorldMap() {}, showWorldMapArrival() {},
    refresh() {}, showWorldMapNotice: text => notices.push(text),
    primeWorldMapTravelFilm() {}, releaseWorldMapTravelBlock() {},
  });
  context.setTimeout = () => 0; context.clearTimeout = () => {};
  const presentation = await runInContext(`let worldMapTravelPresentation = null, worldMapTravelWaiting = false, worldMapTravelBlockTimer = null,
    worldMapTravelFilmTarget = '', farmMapAvailabilityData = null, lastState = null;
    let worldMapTravelModulePromise = Promise.resolve({createWorldMapTeleportPresentation});
    ${between('const farmTargetRouteBlockerMessages =', '\nfunction farmTargetBlockedMessage(')}
    ${extract('teleportBlockedMessage')}
    ${extract('clearWorldMapTravelBlockTimer')}
    ${extract('musicMapContext')}; // G8L-211 雙來源：BGM 地圖改走真函式 musicMapContext
    async ${extract('ensureWorldMapTravelPresentation')}; ensureWorldMapTravelPresentation()`, context);
  return {presentation, $, lock, service, notices};
}
test('I-10 actual app onStage exits busy on failed, arrived and dispose, retaining unrelated holder', async () => {
  for (const outcome of ['failed', 'arrived', 'dispose']) {
    const {presentation:p, $, lock, service, notices} = await appPresentation();
    p.open(); p.beginSubmission();
    assert.equal($('#layout').inert, true);
    p.preflightAccepted({mapId:'g8l_hub'});
    if (outcome === 'failed') p.failed(Error('FAILED'));
    if (outcome === 'dispose') p.dispose();
    if (outcome === 'arrived') {p.authoritativeArrival('g8l_hub'); await Promise.resolve();}
    assert.equal($('#layout').inert, false);
    assert.equal($('#closeWorldMap').disabled, false);
    assert.equal(lock.owns(service), true);
    assert.deepEqual(lock.reasons, ['service-entry']);
    assert.equal(notices.length, outcome === 'failed' ? 1 : 0, 'only a failure tells the player');
  }
});
function appAuthorityWaiter() {
  const reads = [], nodes = new Map();
  const $ = key => {if (!nodes.has(key)) nodes.set(key, {}); return nodes.get(key);};
  const fixture = classicContext({$, stateStreamSession: {isTaken: () => false, generation: () => 1},
    fetch: async url => {reads.push(String(url)); return new Response(JSON.stringify({player: {}}), {status: 200, headers: {'content-type': 'application/json'}});}});
  const api = runClassicAppInContext(`let lastState = {character: {charId: 7}, derived: {}}, farmMapAvailabilityData = null, farmMapAvailabilityLoadedAt = 0;
    const pushedStateWaiters = new Set(); let worldMapTravelLifetime = new AbortController();
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    ${between('const statCommandQueue = [];', '\nfunction trackStatIntent(')}
    ${extract('settlePushedStateWaiters')}
    ${extract('pushedPlayerView')}
    async ${extract('waitForWorldMapAuthority')}
    ({wait: waitForWorldMapAuthority, waiters: pushedStateWaiters, settle: settlePushedStateWaiters,
      push(map) {lastState = {...lastState, derived: {map}};}})`, fixture.context, app);
  return Object.assign(api, {reads, $, fixture, bus: fixture.context.StateDelta.commands});
}
test('I-10 terminal command immediately ends app busy without arrival, reads or clearing other holders', async () => {
  for (const status of ['FAILED', 'REJECTED', 'CANCELLED']) {
    const {presentation:p, $, lock} = await appPresentation();
    p.open(); p.beginSubmission(); p.preflightAccepted({mapId:'g8l_hub'});
    const waiter = appAuthorityWaiter();
    waiter.push('prt_fild08');
    const pending = waiter.wait(() => false, 30000, {commandId:'travel-1', charId:7});
    await flush();
    assert.equal(waiter.waiters.size, 1);
    waiter.bus.deliver({command: {commandId:'travel-1', charId:7, action:'teleport', status, reasonCode:'NATIVE_REFUSED'}});
    await assert.rejects(pending, error => {p.failed(error); return /NATIVE_REFUSED/.test(error.message);});
    assert.equal($('#layout').inert, false);
    assert.equal(waiter.waiters.size, 0);
    assert.deepEqual(waiter.reads, [], 'a terminal row needs no read');
    assert.deepEqual(lock.reasons, ['service-entry']);
  }
  // both World Map travel callers pass the command identity (so a terminal row ends the wait) and the 30 s deadline
  assert.equal(app.match(/waitForWorldMapAuthority\(state => [^\n]*, 30000, \{commandId, charId\}, travelSignal\)/g)?.length, 2);
});
test('I-10 pending or unknown result keeps busy until authoritative arrival, terminal or dispose', async () => {
  const waiter = appAuthorityWaiter();
  waiter.push('old');
  let done = false;
  const pending = waiter.wait(({player}) => player.currentMap === 'g8l_hub', 30000, {commandId:'original', charId:7});
  void pending.then(() => {done = true;}, () => {done = true;});
  await flush();
  waiter.bus.deliver({command: {commandId:'original', charId:7, action:'teleport', status:'ACCEPTED', reasonCode:null}});
  await flush();
  assert.equal(done, false, 'ACCEPTED is not a result');
  assert.equal(waiter.waiters.size, 1);
  assert.equal(waiter.fixture.fire(30000), 1, 'one 30 s deadline');
  await flush();
  assert.equal(waiter.$('#worldMapStatus').textContent, '結果確認中', 'a deadline is not a failure');
  assert.equal(done, false);
  assert.equal(waiter.waiters.size, 1);
  assert.equal(waiter.fixture.timers.size, 0, 'no timer after the deadline');
  assert.deepEqual(waiter.reads, []);
  waiter.push('g8l_hub');
  waiter.settle();
  assert.equal((await pending).player.currentMap, 'g8l_hub');
  assert.equal(waiter.waiters.size, 0);
  assert.deepEqual(waiter.reads, ['/api/farm-map-availability']);
});
test('I-10 SUPPLY_RESTART_RETRY_REQUIRED is not terminal for the travel wait', async () => {
  const waiter = appAuthorityWaiter();
  waiter.push('old');
  let done = false;
  const pending = waiter.wait(({player}) => player.currentMap === 'g8l_hub', 30000, {commandId:'retry', charId:7});
  void pending.then(() => {done = true;}, () => {done = true;});
  await flush();
  waiter.bus.deliver({command: {commandId:'retry', charId:7, action:'teleport', status:'FAILED', reasonCode:'SUPPLY_RESTART_RETRY_REQUIRED'}});
  await flush();
  assert.equal(done, false);
  assert.equal(waiter.waiters.size, 1);
  waiter.push('g8l_hub');
  waiter.settle();
  assert.equal((await pending).player.currentMap, 'g8l_hub');
});


test('I-10 settled failed presentation releases only hub-return and retains ambiguous command identity', async () => {
  const lock = lockFixture(), storage = storageFixture();
  storage.setItem(hubReturnPendingKey(7), JSON.stringify({charId: 7, requestId: 'original-id'}));
  const hub = createHubReturn({lock, storage, request: async (_path, options) => {
    assert.equal(JSON.parse(options.body).requestId, 'original-id');
    lock.acquire('world-map');
    throw Error('transport lost');
  }});
  assert.equal((await hub.run(7)).status, 'FAILED');
  assert.equal(hub.busy, false);
  assert.deepEqual(lock.reasons, ['world-map']);
  assert.equal(JSON.parse(storage.getItem(hubReturnPendingKey(7))).requestId, 'original-id');
});

test('I-10 world-map presentation terminal callbacks leave busy state without clearing other holders', async () => {
  for (const outcome of ['failed', 'arrived', 'dispose']) {
    const lock = lockFixture(); const service = lock.claim('service-entry');
    const presentation = createWorldMapTeleportPresentation({
      onStage(stage) {
        if (['PREFLIGHT_PENDING', 'TELEPORT_CONFIRMED', 'FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(stage))
          lock.acquire('world-map');
        else lock.release('world-map');
      },
      stopPresentation() {}, pauseBgm() {}, resumeBgm() {}, onFailure() {}, onComplete() {},
      playPresentation: async () => {},
    });
    presentation.open(); presentation.beginSubmission();
    presentation.preflightAccepted({mapId: 'g8l_hub'});
    if (outcome === 'failed') presentation.failed(Error('rejected'));
    if (outcome === 'dispose') presentation.dispose();
    if (outcome === 'arrived') {presentation.authoritativeArrival('g8l_hub'); await Promise.resolve();}
    assert.equal(presentation.isTransitionActive(), false);
    assert.equal(lock.owns(service), true);
    assert.deepEqual(lock.reasons, ['service-entry']);
  }
});
