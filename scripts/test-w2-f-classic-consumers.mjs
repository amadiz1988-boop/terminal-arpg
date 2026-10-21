import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const section = (start, end) => {
  const at = app.indexOf(start), until = app.indexOf(end, at);
  assert.ok(at >= 0 && until > at, start);
  return app.slice(at, until).replace(/import\('\/http-read\.mjs[^']*'\)/g, 'Promise.resolve(http)');
};
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
const deferred = () => {let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {promise, resolve, reject};};
function mapFixture(fetch) {
  const c = vm.createContext({http, fetch, AbortController, setTimeout, clearTimeout, encodeURIComponent,
    globalThis: {roWorldTreeMinimap: null}, ensureOriginalMinimapManager: () => null,
    mapFieldRequestId: 0, mapFieldName: '', mapField: null, mapFieldError: '', minimapTerrain: null, minimapTerrainKey: '',
    minimapLive: {map: 'B'}, minimapFrame: 1, parseFld2: bytes => bytes[0]});
  const asset = app.includes('async function readClassicAsset(') ? section('async function readClassicAsset(', '\nasync function loadItemIconManifest') : '';
  vm.runInContext(asset + section('async function ensureMap(', '\nfunction sampleMinimapTrack') + ';globalThis.ensureMap = ensureMap;', c);
  return {c, run: name => vm.runInContext(`ensureMap('${name}')`, c)};
}
for (const failure of [false, true]) test(`classic map A cannot overwrite map B on late ${failure ? 'failure' : 'success'}`, async () => {
  const a = deferred();
  const {c, run} = mapFixture(async url => url.includes('/A.') ? a.promise : {ok: true, arrayBuffer: async () => new Uint8Array([2]).buffer});
  const first = run('A'); await flush(); await run('B');
  assert.equal(c.mapField, 2);
  if (failure) a.reject(Error('old A failed')); else a.resolve({ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer});
  await first;
  assert.equal(c.mapFieldName, 'B'); assert.equal(c.mapField, 2); assert.equal(c.mapFieldError, '');
});
for (const stage of ['headers', 'body']) test(`classic map ${stage} settles despite ignored abort`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const stuck = deferred(); let signal;
  const {c, run} = mapFixture(async (_url, options) => {signal = options.signal; return stage === 'headers' ? stuck.promise : {ok: true, arrayBuffer: () => stuck.promise};});
  let settled = false; const work = run('A').then(() => {settled = true;}); await flush();
  t.mock.timers.tick(12_000); await flush();
  assert.equal(settled, true); assert.equal(signal.aborted, true); assert.equal(c.mapFieldName, '');
  stuck.resolve(stage === 'headers' ? {ok: true, arrayBuffer: async () => new ArrayBuffer(1)} : new ArrayBuffer(1));
  await work; assert.equal(c.mapField, null);
});

test('ranking adopts only the latest selection and releases only its own busy state', async () => {
  const reads = [], nodes = Object.fromEntries(['#rankingJob', '#rankingRefresh', '#rankingStatus'].map(key => [key, {value: '1'}]));
  const c = vm.createContext({URLSearchParams, rankingState: {}, $: key => nodes[key],
    loadCharacterShowcase: async () => {}, renderRanking() {c.rendered = c.rankingState.classId;},
    api: async () => {const item = deferred(); reads.push(item); return item.promise;}});
  vm.runInContext(section('async function loadRanking(', '\nfunction setupRankings'), c);
  const first = vm.runInContext('loadRanking()', c); await flush();
  nodes['#rankingJob'].value = '2'; const second = vm.runInContext('loadRanking()', c); await flush();
  assert.equal(reads.length, 2, 'new selection must not be discarded by an older read');
  reads[0].resolve({ranking: {entries: ['old'], generatedAt: 1}}); await first;
  assert.equal(c.rendered, undefined); assert.equal(nodes['#rankingRefresh'].disabled, true);
  reads[1].resolve({ranking: {entries: ['new'], generatedAt: 2}}); await second;
  assert.equal(c.rendered, 2); assert.equal(nodes['#rankingRefresh'].disabled, false);
});

test('classic image deadline settles once and removes handlers', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const images = [];
  const c = vm.createContext({setTimeout, clearTimeout, Image: class {constructor() {images.push(this);}}});
  vm.runInContext(section('function preloadImage(', '\nfunction decorateOfficialDamage'), c);
  const work = vm.runInContext("preloadImage('/image')", c); const rejected = assert.rejects(work);
  const late = images[0].onload; t.mock.timers.tick(12_000); await flush();
  assert.equal(images[0].onload, null); assert.equal(images[0].onerror, null); late(); await rejected;
});

test('late initial entry cannot replace a newer entry screen', async () => {
  const reads = [], paints = [];
  const c = vm.createContext({AbortController, setTimeout, clearTimeout,
    stateStreamSession: {generation: () => 1, isTaken: () => false},
    LOGIN_REQUEST_TIMEOUT_MS: 8000, authenticated: true,
    api: () => {const item = deferred(); reads.push(item); return item.promise;},
    readLoginHealth: async () => ({ok: true}), paintLoginServerStatus: value => paints.push(value),
    applyObservationPolicy() {}, applyWebExperienceTelemetry() {}, syncSupportDebugBanner() {}, oauthReturnNotice: () => '',
    disconnectedReturn: false, syncDiscordUi() {}, syncGoogleUi() {}, accountCredentials: {}, characterAutonomyEligible: false,
    characterReleaseUsed: false, sessionResume: false, $: () => null, showLoginPage: (_resume, message) => paints.push(message)});
  const lifecycle = app.includes('let classicAuthEpoch') ? section('let classicAuthEpoch', '\nconst api = async') : '';
  vm.runInContext(lifecycle + section('async function enter(latencyTrace', '\nconst persistentLifeState'), c);
  const first = vm.runInContext('enter()', c); await flush(); const second = vm.runInContext('enter()', c); await flush();
  reads[1].resolve({account: null}); await second; const after = JSON.stringify(paints);
  reads[0].resolve({account: null}); await first;
  assert.equal(JSON.stringify(paints), after, 'old entry must not repaint login health or auth state');
});

test('presence has a finite headers-only lifecycle even when abort is ignored', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); let signal, settled = false;
  const source = section('async function reportWebPresence(', '\n// G8L-211: no web-activity heartbeat');
  const c = vm.createContext({http, setTimeout, clearTimeout, AbortController,
    authenticated: true, stateStreamSession: {isTaken: () => false, connect: () => ({token: 't'})},
    currentWebInterest: () => 'IDLE_PAGE', currentWebViewMode: () => 'low', webViewerId: 'v',
    fetch: async (_url, options) => {signal = options.signal; return new Promise(() => {});}});
  vm.runInContext(source, c);
  const work = vm.runInContext('reportWebPresence()', c).then(() => {settled = true;}); await flush();
  t.mock.timers.tick(12_000); await flush();
  assert.equal(settled, true); assert.equal(signal.aborted, true); await work;
});
