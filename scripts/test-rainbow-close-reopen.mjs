// G8L-211 W-UI (contract v0.4 §12.3, flow-verify P10 / 1d): while a rainbow-bridge travel is only waiting for the
// pushed arrival, closing the card and opening the bridge again must work. The close only hides the screen; it never
// cancels the Native command and never sends a request. Real travel adapter + real openWorldMap/closeWorldMap
// from app.js against DOM doubles, no browser or runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createWorldMapTeleportPresentation } from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
import { runClassicAppInContext } from './lib/classic-app-fixture.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const app = playerPageSource();
const section = (start, end) => {
  const a = app.indexOf(start), b = app.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `app.js boundary: ${start}`);
  return app.slice(a, b);
};
const turn = () => new Promise(resolve => setImmediate(resolve));
// B2 (D31): the real account lifecycle (classic-app-fixture), state-delta bus, followResult / CommandTracking and app command
// scope run in the same context; the travel waits for the pushed arrival (rAthena clif.cpp packet_db dispatch owns the result;
// roBrowser NetworkManager hookPacket reacts to the push). Closing the card only ends the UI lifetime, never the Native command.
const CHAR_ID = 7;
const scopeSource = 'const pendingItemCommands = new Map(), optimisticItemActions = new Map();\n'
  + section('const statCommandQueue = [];', '\nfunction trackStatIntent(') + '\n'
  + section('const farmTargetRouteBlockerMessages =', '\nfunction farmTargetBlockedMessage(') + '\n'
  + section('function teleportBlockedMessage(', '\n// G8L-211: a refused World Map press.') + '\n';

async function fixture() {
  const nodes = new Map(), timers = new Map(), listeners = new Map();
  let now = 0, next = 0, endFilm, completed = 0, requests = 0, loads = 0;
  const node = () => ({ dataset: {}, attrs: {}, inert: false, disabled: false, textContent: '',
    classList: { values: new Set(), add(v) { this.values.add(v); }, remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); } },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, focus() {}, pause() {},
    querySelector: key => $(key) });
  const $ = key => { if (!nodes.has(key)) nodes.set(key, node()); return nodes.get(key); };
  $('#worldMapOverlay').classList.add('hidden');
  const media = { play() { $('#worldMapTravelCinematic').classList.remove('hidden');
    return new Promise(resolve => { endFilm = resolve; }); },
    stop() { $('#worldMapTravelCinematic').classList.add('hidden'); endFilm?.(); },
    showFallback() { $('#worldMapTravelCinematic').classList.remove('hidden'); }, dispose() {} };
  const noop = () => {};
  const musicContexts = [];
  const context = { $, document: { body: node() }, createWorldMapTeleportPresentation, AbortController,
    worldMapTravelPresentation: null, worldMapTravelModulePromise: null, worldMapTravelFilmTarget: '',
    ensureHeimdallMedia: async () => media, heimdallMedia: media, setMusicContext: c => musicContexts.push(c),
    primeWorldMapTravelFilm: noop, farmMapAvailabilityData: null, farmMapAvailabilityPromise: null,
    lastState: { character: { charId: CHAR_ID }, derived: { map: 'field' } }, console,
    stateStreamSession: { isTaken: () => false, generation: () => 1 },
    showWorldMapArrival() { completed++; }, refresh: noop, worldMapOpenGeneration: 0,
    RainbowWorldMap: { cancelPendingTap: noop }, closeWorldMapDetail: noop, worldMapZoom: null,
    reportWebPresence: noop, restartCombatDelivery: noop, restartStatePolling: noop, farmTargetBlockedMessage: v => v,
    activateDeferredGameImages: noop, prepareWorldMapTravelFilm: noop, renderWorldMapNodes: noop, syncGrindTargetSummary: noop,
    selectedWorldMapCategory: 'towns',
    loadFarmMapAvailability: async () => { loads++; },
    api: async () => { requests++; return {}; },
    fetch: async () => { requests++; return { ok: true, json: async () => ({}) }; },
    setTimeout(fn, ms) { const id = ++next; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); } };
  vm.createContext(context);
  context.globalThis = context;
  loadDashboardCore({files: ['state-delta', 'state-delta-commands'], autoRequires: false, context: context});
  runClassicAppInContext(scopeSource + section('function musicMapContext()', 'function setMusicContext(') // G8L-211 雙來源：BGM 地圖走真函式
    + section('async function ensureWorldMapTravelPresentation()', '// The retained media controller')
    .replace("import('/world-map-teleport-presentation.mjs')",
      'Promise.resolve({ createWorldMapTeleportPresentation: globalThis.createWorldMapTeleportPresentation })')
    + section('function showWorldMapTravelFilm(visible)', 'function showWorldMapNotice(')
    + section('function showWorldMapNotice(', 'function syncMapInfoToLive(')
    + section('const pushedStateWaiters = new Set();', 'function showWorldMapArrival(')
    + app.match(/addEventListener\('pagehide', \(\) => \{ clearWorldMapTravelBlockTimer\(\);[^\n]+/)[0], context, app);
  const presentation = await vm.runInContext('ensureWorldMapTravelPresentation()', context);
  const open = () => vm.runInContext('openWorldMap()', context);
  const close = () => vm.runInContext('closeWorldMap()', context);
  const f = { $, context, presentation, timers, media, musicContexts, open, close,
    requests: () => requests, loads: () => loads, completed: () => completed,
    overlayHidden: () => $('#worldMapOverlay').classList.contains('hidden'),
    async advance(ms) { now += ms; for (const [id, timer] of timers) {
      if (timer.at <= now) { timers.delete(id); timer.fn(); }
    } await turn(); } };
  // The player opens the bridge, confirms a destination and the server accepts it.
  await open(); assert.equal(f.overlayHidden(), false);
  presentation.beginSubmission();
  presentation.preflightAccepted({ mapId: 'g8l_hub', name: '世界樹' });
  return f;
}

// Two ways to be "only waiting": the 3 s cap releases a stalled film (card compacts), or the film ended first.
const waitModes = {
  'cap released while the film is stuck': async f => { await f.advance(3000); assert.equal(f.presentation.state, 'WAIT_FOR_ARRIVAL');
    assert.equal(f.$('#worldMapOverlay').dataset.travelWaiting, 'true'); },
  'WAIT_FOR_ARRIVAL after the film ended': async f => { f.media.stop(); await turn(); assert.equal(f.presentation.state, 'WAIT_FOR_ARRIVAL'); },
};

for (const [mode, wait] of Object.entries(waitModes)) {
  test(`close while waiting, then open again: ${mode}`, async () => {
    const f = await fixture(); await wait(f);
    const requestsBefore = f.requests();
    f.close();
    assert.equal(f.overlayHidden(), true, 'close hides the card');
    assert.equal(f.presentation.isTransitionActive(), true, 'closing alone still keeps the pending arrival');
    await f.open();
    assert.equal(f.overlayHidden(), false, 'the bridge opens again');
    assert.equal(f.presentation.state, 'MAP_PORTAL_OPEN');
    assert.equal(f.loads(), 2, 'one availability load per open, nothing else');
    assert.equal(f.requests(), requestsBefore, 'close/reopen sends no request and no command');
    assert.equal(f.$('#worldMapOverlay').dataset.travelWaiting, undefined);
    assert.equal(f.$('#worldMapOverlay').attrs['aria-modal'], 'true');
    assert.equal(f.$('.world-map-layout').inert, false);
    assert.equal(f.$('#closeWorldMap').disabled, false);
    assert.equal(f.timers.size, 0);
    assert.equal(f.presentation.beginSubmission(), true, 'a new destination can be chosen');
  });
}

test('the abandoned waiting travel cannot touch the reopened bridge', { timeout: 5000 }, async () => {
  const f = await fixture(); await waitModes['WAIT_FOR_ARRIVAL after the film ended'](f);
  f.context.commandId = 'stuck';
  const stale = vm.runInContext(`waitForWorldMapAuthority(s => s.player.currentMap === 'g8l_hub', 300000, { commandId }).then(
    state => { worldMapTravelPresentation.authoritativeArrival(state.player.currentMap); return 'arrived'; },
    error => { if (error.name !== 'AbortError') worldMapTravelPresentation.failed(error); return error.name; })`, f.context);
  f.close(); await f.open();
  assert.equal(await stale, 'AbortError', 'its UI observer is gone');
  f.presentation.beginSubmission();
  f.presentation.preflightAccepted({ mapId: 'prontera', name: '普隆德拉' });
  f.context.lastState = { character: { charId: CHAR_ID }, derived: { map: 'g8l_hub', runtimePhase: 'PERSISTENT_IDLE' } };
  vm.runInContext('settlePushedStateWaiters()', f.context); await turn();
  assert.equal(f.presentation.isTransitionActive(), true, 'new travel is untouched by the old arrival');
  assert.equal(f.completed(), 0);
});

test('reopen resumes the bridge music once; a normal close/open (no travel) is unchanged', async () => {
  const f = await fixture(); await waitModes['WAIT_FOR_ARRIVAL after the film ended'](f);
  f.close(); await f.open();
  assert.equal(f.musicContexts.length, 1, 'bgm resumed once by the release');
  const g = await fixture(); g.presentation.dispose(); g.presentation.open();
  g.close(); assert.equal(g.overlayHidden(), true);
  const before = g.musicContexts.length;
  await g.open(); assert.equal(g.overlayHidden(), false); assert.equal(g.presentation.state, 'MAP_PORTAL_OPEN');
  assert.equal(g.musicContexts.length, before, 'no release, no extra bgm change');
});

test('a locked (not yet released) travel still refuses close and open', async () => {
  const f = await fixture();
  assert.equal(f.presentation.state, 'TELEPORT_CONFIRMED');
  f.close(); assert.equal(f.overlayHidden(), false, 'close is still blocked while the film plays and nothing is released');
  assert.equal(f.presentation.isTransitionActive(), true);
});

test('pushed arrival still completes after a plain close while waiting (C-1 behaviour kept)', async () => {
  const f = await fixture(); await waitModes['WAIT_FOR_ARRIVAL after the film ended'](f);
  f.close();
  assert.equal(f.presentation.authoritativeArrival('g8l_hub'), true);
  assert.equal(f.completed(), 1);
});

test('opening while the travel is still locked (not waiting) never drops it', async () => {
  const f = await fixture();
  assert.equal(vm.runInContext('worldMapTravelWaiting', f.context), false);
  await f.open();
  assert.equal(f.presentation.state, 'TELEPORT_CONFIRMED', 'the active travel is kept');
  assert.equal(f.musicContexts.length, 0);
  assert.equal(f.requests(), 0);
});
