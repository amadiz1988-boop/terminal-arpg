// G8L-211 C-1: actual travel adapter + DOM doubles, no browser or runtime.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createWorldMapTeleportPresentation } from '../ops/ro-stack/dashboard/world-map-teleport-presentation.mjs';
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../ops/ro-stack/dashboard/styles.css', import.meta.url), 'utf8');
const section = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
const turn = () => new Promise(resolve => setImmediate(resolve));
async function fixture() {
  const nodes = new Map(), timers = new Map(), events = new Map();
  let now = 0, next = 0, endFilm, completed = 0, requests = 0;
  const node = () => ({ dataset: {}, attrs: {}, inert: false, disabled: false, textContent: '',
    classList: { values: new Set(), add(v) { this.values.add(v); }, remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); } },
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, focus() {}, pause() {},
    querySelector: key => $(key) });
  const $ = key => { if (!nodes.has(key)) nodes.set(key, node()); return nodes.get(key); };
  const media = { play() { $('#worldMapTravelCinematic').classList.remove('hidden');
    return new Promise(resolve => { endFilm = resolve; }); },
    stop() { $('#worldMapTravelCinematic').classList.add('hidden'); endFilm?.(); },
    showFallback() { $('#worldMapTravelCinematic').classList.remove('hidden'); }, dispose() {} };
  const noop = () => {};
  const context = { $, document: { body: node() }, createWorldMapTeleportPresentation,
    worldMapTravelPresentation: null, worldMapTravelModulePromise: null, worldMapTravelFilmTarget: '',
    ensureHeimdallMedia: async () => media, heimdallMedia: media, setMusicContext: noop,
    primeWorldMapTravelFilm: noop, farmMapAvailabilityData: null, lastState: { derived: { map: 'field' } },
    showWorldMapArrival() { completed++; }, refresh: noop, worldMapOpenGeneration: 0,
    RainbowWorldMap: { cancelPendingTap: noop }, closeWorldMapDetail: noop, worldMapZoom: null,
    reportWebPresence: noop, combatStreamAvailable: () => false, restartCombatDelivery: noop,
    restartStatePolling: noop, farmTargetBlockedMessage: v => v,
    fetch: async () => { requests++; return { ok: true, json: async () => ({}) }; },
    setTimeout(fn, ms) { const id = ++next; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); }, addEventListener: (type, fn) => events.set(type, fn) };
  vm.createContext(context);
  vm.runInContext(section('async function ensureWorldMapTravelPresentation()', '// The retained media controller')
    .replace("import('/world-map-teleport-presentation.mjs')", 'Promise.resolve({ createWorldMapTeleportPresentation: globalThis.createWorldMapTeleportPresentation })')
    + section('function showWorldMapTravelFilm(visible)', 'async function openWorldMap()')
    + section('function closeWorldMap()', 'function syncMapInfoToLive(')
    + section('const pushedStateWaiters = new Set();', 'function showWorldMapArrival(')
    + app.match(/addEventListener\('pagehide', \(\) => \{ clearWorldMapTravelBlockTimer\(\);[^\n]+/)[0], context);
  const presentation = await vm.runInContext('ensureWorldMapTravelPresentation()', context);
  presentation.open(); presentation.beginSubmission();
  context.document.body.classList.add('world-map-open');
  return { $, context, presentation, timers, events, media,
    requests: () => requests, completed: () => completed,
    accept: () => presentation.preflightAccepted({ mapId: 'g8l_hub', name: '世界樹' }),
    async advance(ms) { now += ms; for (const [id, timer] of timers) {
      if (timer.at <= now) { timers.delete(id); timer.fn(); }
    } await turn(); } };
}
function assertWaiting(f) {
  assert.equal(f.$('.world-map-layout').inert, false);
  assert.equal(f.$('#closeWorldMap').disabled, false);
  assert.equal(f.$('#worldMapConfirmCancel').disabled, false);
  assert.equal(f.$('#worldMapOverlay').attrs['aria-modal'], 'false');
  assert.equal(f.$('#worldMapOverlay').attrs['aria-busy'], 'false');
  assert.equal(f.$('#worldMapOverlay').dataset.travelWaiting, 'true');
  assert.equal(f.$('#worldMapNotice').textContent, '等待伺服器確認抵達');
  assert.equal(f.context.document.body.classList.contains('world-map-open'), false);
  assert.equal(f.$('#worldMapTravelCinematic').classList.contains('hidden'), true);
  assert.equal(f.timers.size, 0);
}
test('C-1: 3 s cap releases stalled cinematic/inert; one UI timer and zero requests or resends', async () => {
  const f = await fixture(); f.accept();
  assert.equal(f.$('.world-map-layout').inert, true);
  assert.equal(f.timers.size, 1);
  await f.advance(2999); assert.equal(f.$('.world-map-layout').inert, true);
  await f.advance(1); assertWaiting(f);
  await f.advance(420000); assert.equal(f.requests(), 0); assert.equal(f.completed(), 0);
  assert.equal(f.presentation.isTransitionActive(), true);
  assert.equal(f.presentation.beginSubmission(), false);
});
test('C-1: slow POST cannot restart film after cap; close preserves pending push completion', async () => {
  const f = await fixture(); await f.advance(3000); assertWaiting(f);
  f.accept(); await turn(); assertWaiting(f);
  vm.runInContext('closeWorldMap()', f.context);
  assert.equal(f.$('#worldMapOverlay').classList.contains('hidden'), true);
  assert.equal(f.presentation.isTransitionActive(), true);
  f.presentation.authoritativeArrival('wrong'); assert.equal(f.completed(), 0);
  f.presentation.authoritativeArrival('g8l_hub'); assert.equal(f.completed(), 1);
  assert.equal(f.timers.size, 0); assert.equal(f.requests(), 0);
});
test('C-1: matching confirmation clears cap before deadline and completes once', async () => {
  const f = await fixture(); f.accept();
  assert.equal(f.presentation.authoritativeArrival('wrong'), false); assert.equal(f.timers.size, 1);
  assert.equal(f.presentation.authoritativeArrival('g8l_hub'), true); assert.equal(f.timers.size, 0);
  await turn(); await f.advance(3000); assert.equal(f.completed(), 1);
  assert.equal(f.$('#worldMapOverlay').dataset.travelWaiting, undefined);
});
test('C-1: early media completion, failure, rejection and pagehide clear the cap', async () => {
  const ended = await fixture(); ended.accept(); ended.media.stop(); await turn(); assertWaiting(ended);
  const failed = await fixture(); failed.accept(); failed.presentation.failed(Error('rejected'));
  assert.equal(failed.timers.size, 0);
  const rejected = await fixture(); rejected.presentation.preflightRejected(); assert.equal(rejected.timers.size, 0);
  const disposed = await fixture(); disposed.accept(); disposed.events.get('pagehide')();
  assert.equal(disposed.timers.size, 0);
});
test('C-1: arrival still resolves from push after seven minutes; cap makes no network calls', async () => {
  const f = await fixture(); f.accept();
  const arrival = vm.runInContext("waitForWorldMapAuthority(s => s.player.currentMap === 'g8l_hub')", f.context);
  await f.advance(420000); assertWaiting(f); assert.equal(f.requests(), 0);
  f.context.lastState = { derived: { map: 'g8l_hub' } };
  vm.runInContext('settlePushedStateWaiters()', f.context);
  assert.equal((await arrival).player.currentMap, 'g8l_hub');
  assert.equal(f.requests(), 1, 'only the existing availability read after pushed arrival');
});
test('C-1: compact waiting panel removes full-page backdrop and hides map layout', () => {
  assert.match(css, /#worldMapOverlay\[data-travel-waiting='true'\]\s*\{[^}]*inset: auto 8px 8px auto;[^}]*width: min\(320px, calc\(100% - 16px\)\);[^}]*background: transparent;/);
  assert.match(css, /#worldMapOverlay\[data-travel-waiting='true'\] \.world-map-layout\s*\{\s*display: none;/);
});
