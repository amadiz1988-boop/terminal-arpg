import test from 'node:test';
import assert from 'node:assert/strict';
import {createTeleportLock} from '../ops/ro-stack/dashboard/world-tree-teleport-lock.mjs';
import {createHubReturn, hubReturnPendingKey} from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import {createWorldMapTeleportPresentation} from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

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

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const extract = name => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0);
  return app.slice(start, app.indexOf('\n}', start) + 2);
};
async function appPresentation() {
  const lock = lockFixture(), service = lock.claim('service-entry'), nodes = new Map();
  const $ = key => {
    if (!nodes.has(key)) nodes.set(key, {dataset:{}, classList:{add() {}, remove() {}, contains:()=>true},
      setAttribute(name, value) {if (key === '#worldMapOverlay' && name === 'aria-busy') {
        if (value === 'true') lock.acquire('world-map'); else lock.release('world-map');}},
      querySelector: () => $('#layout'), addEventListener() {}, pause() {}});
    return nodes.get(key);
  };
  const context = { $, createWorldMapTeleportPresentation,
    ensureHeimdallMedia: async () => ({play:async()=>{}, stop() {}, showFallback() {}}),
    setMusicContext() {}, showWorldMapTravelFilm() {}, closeWorldMap() {}, showWorldMapArrival() {},
    refresh() {}, showWorldMapNotice() {}, farmTargetBlockedMessage: value => value,
    primeWorldMapTravelFilm() {}, setTimeout: () => 0, clearTimeout() {}, releaseWorldMapTravelBlock() {},
  };
  const presentation = await runInNewContext(`let worldMapTravelPresentation = null, worldMapTravelWaiting = false, worldMapTravelBlockTimer = null,
    worldMapTravelFilmTarget = '', farmMapAvailabilityData = null, lastState = null;
    let worldMapTravelModulePromise = Promise.resolve({createWorldMapTeleportPresentation});
    ${extract('clearWorldMapTravelBlockTimer')}
    async ${extract('ensureWorldMapTravelPresentation')}; ensureWorldMapTravelPresentation()`, context);
  return {presentation, $, lock, service};
}
test('I-10 actual app onStage exits busy on failed, arrived and dispose, retaining unrelated holder', async () => {
  for (const outcome of ['failed', 'arrived', 'dispose']) {
    const {presentation:p, $, lock, service} = await appPresentation();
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
  }
});
function appAuthorityWaiter(commands) {
  const context = {AbortController, StateDelta: {commands}, fetch: async () => ({ok: true, json: async () => ({player: {}})})};
  const api = runInNewContext(`let lastState = null, farmMapAvailabilityData = null, farmMapAvailabilityLoadedAt = 0;
    const pushedStateWaiters = new Set(); let worldMapTravelLifetime = new AbortController();
    ${extract('settlePushedStateWaiters')}
    ${extract('pushedPlayerView')}
    async ${extract('waitForWorldMapAuthority')}
    ({wait: waitForWorldMapAuthority, waiters: pushedStateWaiters, settle: settlePushedStateWaiters,
      push(map) {lastState = {derived: {map}};}})`, context);
  return api;
}
test('I-10 terminal command immediately ends app busy without arrival, reads or clearing other holders', async () => {
  for (const status of ['FAILED', 'REJECTED', 'CANCELLED']) {
    const {presentation:p, $, lock} = await appPresentation();
    p.open(); p.beginSubmission(); p.preflightAccepted({mapId:'g8l_hub'});
    let receive, accepted, waitOptions;
    const waiter = appAuthorityWaiter({wait(id, options) {assert.equal(id, 'travel-1'); accepted = options.until; waitOptions = options;
      return new Promise(resolve => {receive = resolve;});}});
    waiter.push('prt_fild08');
    const pending = waiter.wait(() => false, 1000, {commandId:'travel-1'});
    const waiters = waiter.waiters;
    const row = {commandId:'travel-1', status, reasonCode:'NATIVE_REFUSED'};
    assert.equal(accepted(row), true);
    assert.equal(waitOptions.timeoutMs, null);
    receive(row);
    await assert.rejects(pending, error => {p.failed(error); return /NATIVE_REFUSED/.test(error.message);});
    assert.equal($('#layout').inert, false);
    assert.equal(waiters.size, 0);
    assert.deepEqual(lock.reasons, ['service-entry']);
  }
  assert.match(app, /30000, result.command\)/);
  assert.match(app, /300000 : 30000,\s*result.command\)/);
});
test('I-10 pending or unknown result keeps busy until authoritative arrival, terminal or dispose', async () => {
  let accept;
  const waiter = appAuthorityWaiter({wait(_id, {until}) {accept=until; return Promise.resolve(null);}});
  waiter.push('old');
  const pending = waiter.wait(({player}) => player.currentMap === 'g8l_hub', 1000, {commandId:'original'});
  await Promise.resolve();
  assert.equal(accept({status:'ACCEPTED'}), false);
  assert.equal(accept({status:'FAILED', reasonCode:'SUPPLY_RESTART_RETRY_REQUIRED'}), false);
  assert.equal(waiter.waiters.size, 1);
  waiter.push('g8l_hub');
  waiter.settle();
  assert.equal((await pending).player.currentMap, 'g8l_hub');
  assert.equal(waiter.waiters.size, 0);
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
