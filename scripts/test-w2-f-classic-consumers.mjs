import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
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
  vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8')
    .replace("import('/http-read.mjs?v=g211-w2-f-http')", 'Promise.resolve(http)'), c);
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
  runClassicAppInContext(section('async function loadRanking(', '\nfunction setupRankings'), c, app);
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
  vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8'), c);
  vm.runInContext(section('function preloadImage(', '\nfunction decorateOfficialDamage'), c);
  const work = vm.runInContext("preloadImage('/image')", c); const rejected = assert.rejects(work);
  const late = images[0].onload; t.mock.timers.tick(12_000); await flush();
  assert.equal(images[0].onload, null); assert.equal(images[0].onerror, null); late(); await rejected;
});

test('late initial entry cannot replace a newer entry screen', async () => {
  const reads = [], paints = [];
  const c = vm.createContext({AbortController, setTimeout, clearTimeout,
    stateStreamSession: {generation: () => 1, isTaken: () => false}, audioSaveTimer: null, petSettingsSaveTimer: null,
    LOGIN_REQUEST_TIMEOUT_MS: 8000, authenticated: true, characterCreatePending: false, characterReleasePending: false,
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

test('late social failure cannot change readiness or release a new read', async () => {
  const reads = [], readiness = [];
  let owner = 1;
  const c = vm.createContext({socialLoadActive: false, authenticated: true, socialCursor: null,
    stateStreamSession: {isTaken: () => false}, currentWebInterest: () => 'CHAT', ObservationInterest: {NO_WEB: 'NONE'},
    captureClassicAccountScope: () => {const at = owner; return {isCurrent: () => at === owner};},
    appCommandScope: () => {const at = owner; return {isCurrent: () => at === owner};}, lastState: {character: {charId: 1}},
    applyChatReadiness: (...args) => readiness.push(args), api: () => {const d = deferred(); reads.push(d); return d.promise;},
    renderSocialDelta() {}, chatReady: false, $: () => ({textContent: ''})});
  vm.runInContext(section('async function loadSocialOnce()', '\nfunction parseFld2'), c);
  const first = vm.runInContext('loadSocialOnce()', c); owner++;
  const second = vm.runInContext('loadSocialOnce()', c); await flush();
  assert.equal(reads.length, 2, 'new owner must not inherit old busy flag');
  reads[0].reject(Error('old')); await first;
  assert.equal(readiness.length, 0); assert.ok(c.socialLoadActive);
  reads[1].resolve({events: [], cursor: 2}); await second;
  assert.equal(c.socialCursor, 2); assert.equal(c.socialLoadActive, false);
});

test('chat observes before POST and keeps an unknown admission pending', async () => {
  const nodes = new Map(), order = [], rows = new Map(), response = deferred();
  const node = key => {if (!nodes.has(key)) nodes.set(key, {value: key === '#chatInput' ? 'hi' : '', textContent: '',
    focus() {}, append() {}, querySelector: () => null, scrollHeight: 0}); return nodes.get(key);};
  const pending = {dataset: {}, classList: {remove() {}, add() {}}, querySelector: () => ({textContent: ''})};
  const c = vm.createContext({TextEncoder, crypto: {randomUUID: () => 'id'}, $: node,
    chatReady: true, chatPrerequisitesMet: () => true, chatCapabilityReady: () => true,
    chatChannelDefs: {public: {}}, currentChatSendChannel: 'public', currentCharacterName: 'test', pendingChatRows: rows,
    lastState: {character: {charId: 1}}, appCommandScope: () => ({isCurrent: () => true}),
    socialNode: () => pending, chatErrorText: x => x, applyChatReadiness() {},
    trackChatCommand: () => {order.push('observer');},
    api: (_url, options) => {order.push('post'); c.options = options; return response.promise;}});
  vm.runInContext(section("$('#chatForm').onsubmit", '\nasync function trackChatCommand'), c);
  const work = node('#chatForm').onsubmit({preventDefault() {}}); await flush();
  assert.deepEqual(order, ['observer', 'post']); assert.equal(c.options.command, true);
  response.reject(Object.assign(Error('lost response'), {code: 'REQUEST_TIMEOUT', acceptanceUnknown: true})); await work;
  assert.equal(rows.get('id'), pending); assert.match(node('#chatStatus').textContent, /確認|未定/);
});

function preferencesFixture() {
  const reads = [], writes = [], store = new Map(); let petChange;
  const c = vm.createContext({AbortController, setTimeout, clearTimeout,
    stateStreamSession: {generation: () => 1, isTaken: () => false},
    audioSaveTimer: null, petSettingsSaveTimer: null, characterCreatePending: false, characterReleasePending: false,
    authenticated: true, petsEnabled: true, audioPrefs: {volume: 1}, defaultAudio: {}, accountPreferences: null,
    localStorage: {getItem: key => store.get(key), setItem: (key, value) => store.set(key, value)},
    window: {PetCompanionSettings: {hydrateFromApi: value => writes.push(value)}},
    addEventListener: (_name, listener) => {petChange = listener;}, syncAudioControls() {}, unlockAudio() {},
    api: (url, options = {}) => {const item = deferred(); reads.push({url, options, ...item}); return item.promise;}});
  const start = app.includes('let accountAudioReadSerial') ? 'let accountAudioReadSerial' : 'function persistAudio()';
  vm.runInContext(section('let classicAuthEpoch', '\nconst api = async') + section(start, '\nfunction monsterDisplayName'), c);
  return {c, reads, writes, petChange, run: source => vm.runInContext(source, c)};
}

test('preferences read from an old account cannot hydrate the current account', async () => {
  const f = preferencesFixture(); const work = f.run('loadAccountAudio()');
  f.run('beginClassicAuthIntent()'); f.reads[0].resolve({preferences: {volume: 9}}); await work;
  assert.equal(f.c.accountPreferences, null); assert.equal(f.c.audioPrefs.volume, 1); assert.equal(f.writes.length, 0);
});

test('older preference reads cannot overwrite a newer read or local edit', async () => {
  const f = preferencesFixture(), first = f.run('loadAccountAudio()'), second = f.run('loadAccountAudio()');
  f.reads[1].resolve({preferences: {volume: 2}}); await second;
  f.reads[0].resolve({preferences: {volume: 9}}); await first;
  assert.equal(f.c.audioPrefs.volume, 2);
  const third = f.run('loadAccountAudio()'); f.c.authenticated = false; f.run('setAudio({volume: 3})');
  f.reads[2].resolve({preferences: {volume: 8}}); await third;
  assert.equal(f.c.audioPrefs.volume, 3);
});

test('audio and pet debounce never write after their original owner changes', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); const f = preferencesFixture();
  f.run('persistAudio()'); f.petChange({detail: {source: 'user', api: {pet: true}}});
  f.run('stateStreamSession = {generation: () => 2, isTaken: () => false}');
  t.mock.timers.tick(250); await flush();
  assert.equal(f.reads.length, 0);
});

test('presence has a finite headers-only lifecycle even when abort is ignored', async t => {
  t.mock.timers.enable({apis: ['setTimeout']}); let signal, settled = false;
  const source = section('async function reportWebPresence(', '\n// G8L-211: no web-activity heartbeat');
  const c = vm.createContext({http, setTimeout, clearTimeout, AbortController,
    authenticated: true, stateStreamSession: {isTaken: () => false, connect: () => ({token: 't'})},
    currentWebInterest: () => 'IDLE_PAGE', currentWebViewMode: () => 'low', webViewerId: 'v',
    fetch: async (_url, options) => {signal = options.signal; return new Promise(() => {});}});
  vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8'), c);
  vm.runInContext(source, c);
  const work = vm.runInContext('reportWebPresence()', c).then(() => {settled = true;}); await flush();
  t.mock.timers.tick(12_000); await flush();
  assert.equal(settled, true); assert.equal(signal.aborted, true); await work;
});
