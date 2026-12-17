import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const app = playerPageSource();
const section = (start, end) => {
  const at = app.indexOf(start), until = app.indexOf(end, at);
  assert.ok(at >= 0 && until > at, start);
  return app.slice(at, until);
};
const deferred = () => {let resolve, reject; const promise = new Promise((a, b) => {resolve = a; reject = b;}); return {promise, resolve, reject};};
const flush = async () => {for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r));};
function fixture(extra = {}) {
  const nodes = new Map();
  const node = key => {
    if (!nodes.has(key)) {
      const classes = new Set();
      nodes.set(key, {dataset: {}, textContent: '', classList: {
        contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c),
      }, setAttribute() {}, focus() {}});
    }
    return nodes.get(key);
  };
  const c = vm.createContext({AbortController, setTimeout, clearTimeout, Blob, Date,
    stateStreamSession: {generation: () => 1, isTaken: () => false},
    audioSaveTimer: null, petSettingsSaveTimer: null, characterCreatePending: false, characterReleasePending: false,
    lastState: {character: {charId: 7}}, appCommandCharId: 7, appCommandController: null,
    $: node, ...extra});
  const run = source => runClassicAppInContext(source, c, app);
  run(section('let classicAuthEpoch', '\nconst api = async') + section('function appCommandScope(', '\nfunction deliverAppCommand'));
  return {c, node, run};
}
function voiceFixture() {
  const microphone = deferred(), upload = deferred(), recorders = [], requests = [];
  let stopped = 0;
  class Recorder {
    static isTypeSupported() {return true;}
    constructor() {this.state = 'inactive'; this.mimeType = 'audio/webm'; recorders.push(this);}
    start() {this.state = 'recording';}
    stop() {this.state = 'inactive'; return this.onstop?.();}
  }
  const stream = {getTracks: () => [{stop() {stopped++;}}]};
  const f = fixture({MediaRecorder: Recorder, window: {MediaRecorder: Recorder},
    navigator: {mediaDevices: {getUserMedia: () => microphone.promise}}, crypto: {randomUUID: () => 'voice-id'},
    chatCapabilities: {voiceMaxDurationMs: 1000, voiceRecorder: {audioBitsPerSecond: 16000, stopLeadMs: 0, maxBytes: 10000}},
    voiceStream: null, voiceChunks: [], mediaRecorder: null, voiceStartedAt: 0, voiceStopTimer: null, voiceLimitMs: 1000,
    currentChatSendChannel: 'public', selectChatSendChannel() {f.c.channelResets++;}, channelResets: 0,
    api: (url, options) => {requests.push({url, options}); return upload.promise;}});
  f.run(readFileSync(new URL('../ops/ro-stack/dashboard/command-tracking.js', import.meta.url), 'utf8'));
  f.run(section('function preferredVoiceMimeType()', "\n$('#logout').onclick"));
  return {...f, microphone, upload, recorders, requests, stream, stopped: () => stopped};
}
test('late microphone permission releases its own stream without starting an old recording', async () => {
  const f = voiceFixture(), work = f.run('startVoiceRecording()');
  await flush(); f.run('beginClassicAuthIntent()'); f.microphone.resolve(f.stream); await work;
  try {assert.equal(f.recorders.length, 0); assert.equal(f.stopped(), 1); assert.equal(f.c.mediaRecorder, null);}
  finally {f.run('clearTimeout(voiceStopTimer)');}
});
for (const change of ['account', 'channel']) for (const failure of [false, true])
  test(`late voice upload ${failure ? 'failure' : 'success'} cannot change a new ${change} view`, async () => {
    const f = voiceFixture(), work = f.run('startVoiceRecording()'); f.microphone.resolve(f.stream); await work;
    f.recorders[0].ondataavailable({data: new Blob(['x'.repeat(256)])});
    const uploading = f.recorders[0].stop(); await flush();
    assert.equal(f.requests.length, 1);
    if (change === 'account') f.run('beginClassicAuthIntent()'); else f.c.currentChatSendChannel = 'party';
    f.node('#chatStatus').textContent = 'new view';
    if (failure) f.upload.reject(Error('old upload failed')); else f.upload.resolve({voiceId: 'old'});
    await uploading;
    try {
      assert.equal(f.node('#chatStatus').textContent, 'new view');
      assert.equal(f.node('#voiceRecord').dataset.lastVoiceId, undefined);
      assert.equal(f.c.channelResets, 0);
    } finally {f.run('clearTimeout(voiceStopTimer)');}
  });
test('duplicate device stop callback cannot upload the same recording twice', async () => {
  const f = voiceFixture(), work = f.run('startVoiceRecording()'); f.microphone.resolve(f.stream); await work;
  f.recorders[0].ondataavailable({data: new Blob(['x'.repeat(256)])});
  const stopped = f.recorders[0].onstop, first = stopped(); await flush();
  const duplicate = stopped(); await flush();
  try {assert.equal(f.requests.length, 1, 'one captured device completion owns one upload');}
  finally {f.upload.resolve({voiceId: 'voice-id'}); await Promise.all([first, duplicate]); f.run('clearTimeout(voiceStopTimer)');}
});
test('voice upload timeout remains unknown and never reuploads the recording', async () => {
  const f = voiceFixture(), work = f.run('startVoiceRecording()'); f.microphone.resolve(f.stream); await work;
  f.recorders[0].ondataavailable({data: new Blob(['x'.repeat(256)])});
  const uploading = f.recorders[0].stop(); await flush();
  f.upload.reject(Object.assign(Error('REQUEST_TIMEOUT'), {code: 'REQUEST_TIMEOUT'})); await uploading;
  try {assert.equal(f.requests.length, 1); assert.match(f.node('#chatStatus').textContent, /未定|確認/);}
  finally {f.run('clearTimeout(voiceStopTimer)');}
});
for (const stage of ['construct', 'start']) test(`voice ${stage} failure releases its own stream and permits another recording`, async () => {
  const f = voiceFixture();
  f.c.MediaRecorder = class {
    constructor() {if (stage === 'construct') throw Error('recorder failed'); this.state = 'inactive';}
    start() {throw Error('recorder failed');}
  };
  const work = f.run('startVoiceRecording()'); f.microphone.resolve(f.stream);
  await assert.rejects(work, /recorder failed/);
  assert.equal(f.stopped(), 1);
  assert.equal(f.c.voiceStream, null); assert.equal(f.c.mediaRecorder, null);
  assert.equal(f.run('voiceRecordingIntent'), null);
});
for (const phase of ['permission', 'upload']) test(`voice ${phase} is invalid after changing channel away and back`, async () => {
  const f = voiceFixture();
  f.run(section("$('#chatSendChannel').onchange", "\n$('#chatForm').onsubmit"));
  const work = f.run('startVoiceRecording()'); await flush();
  let uploading;
  if (phase === 'upload') {
    f.microphone.resolve(f.stream); await work;
    f.recorders[0].ondataavailable({data: new Blob(['x'.repeat(256)])});
    uploading = f.recorders[0].stop(); await flush();
  }
  f.node('#chatSendChannel').onchange({target: {value: 'party'}});
  f.node('#chatSendChannel').onchange({target: {value: 'public'}});
  f.node('#chatStatus').textContent = 'new channel intent';
  if (phase === 'permission') {f.microphone.resolve(f.stream); await work;}
  else {f.upload.resolve({voiceId: 'old'}); await uploading;}
  try {
    assert.equal(f.node('#chatStatus').textContent, 'new channel intent');
    assert.equal(f.node('#voiceRecord').dataset.lastVoiceId, undefined);
    assert.equal(f.stopped(), 1);
    if (phase === 'permission') assert.equal(f.recorders.length, 0);
  } finally {f.run('clearTimeout(voiceStopTimer)');}
});
test('older reset-info cannot replace a newer read or an in-flight reset', async () => {
  const reads = [], adopted = [];
  const f = fixture({authenticated: true, characterResetPendingCommandId: null,
    api: () => {const d = deferred(); reads.push(d); return d.promise;}, applyCharacterResetInfo: info => adopted.push(info)});
  f.run(section(app.includes('let characterResetReadSerial') ? 'let characterResetReadSerial' : 'async function refreshCharacterResetInfo()', '\nfunction applyCharacterResetInfo'));
  const first = f.run('refreshCharacterResetInfo()'), second = f.run('refreshCharacterResetInfo()');
  reads[1].resolve({new: true}); await second; reads[0].resolve({old: true}); await first;
  assert.deepEqual(adopted, [{new: true}]);
  const third = f.run('refreshCharacterResetInfo()'); f.c.characterResetPendingCommandId = 'reset-id';
  reads[2].resolve({beforeReset: true}); await third;
  assert.deepEqual(adopted, [{new: true}]);
});
test('world-map open intent is captured before its presentation loader resolves', async () => {
  const loader = deferred(); let opened = 0;
  const f = fixture({worldMapOpenGeneration: 0, ensureWorldMapTravelPresentation: () => loader.promise,
    worldMapTravelWaiting: false});
  f.run(section('async function openWorldMap()', '\nfunction closeWorldMap'));
  const work = f.run('openWorldMap()'); f.c.worldMapOpenGeneration++;
  loader.resolve({open() {opened++; return false;}}); await work;
  assert.equal(opened, 0);
});
test('old world-map availability failure cannot close a newer opening', async () => {
  const read = deferred(); let closed = 0;
  const presentation = {open: () => true, state: 'MAP_PORTAL_OPEN'};
  const f = fixture({worldMapOpenGeneration: 0, ensureWorldMapTravelPresentation: async () => presentation,
    worldMapTravelWaiting: false, RainbowWorldMap: {cancelPendingTap() {}}, closeWorldMapDetail() {},
    document: {body: {classList: {add() {}}}}, worldMapZoom: null, activateDeferredGameImages() {},
    prepareWorldMapTravelFilm() {}, farmMapAvailabilityData: null, farmMapAvailabilityPromise: null,
    loadFarmMapAvailability: () => read.promise, closeWorldMap() {closed++;}});
  f.run(section('async function openWorldMap()', '\nfunction closeWorldMap'));
  const work = f.run('openWorldMap()'); await flush(); f.c.worldMapOpenGeneration++;
  read.reject(Error('old map')); await work.catch(() => {});
  assert.equal(closed, 0);
});
test('ranking prerequisite cannot start a read after its account leaves', async () => {
  const showcase = deferred(); let reads = 0;
  const f = fixture({rankingState: {}, URLSearchParams, loadCharacterShowcase: () => showcase.promise,
    api: async () => {reads++; return {ranking: {entries: [], generatedAt: 1}};}, renderRanking() {}});
  f.node('#rankingJob').value = '1';
  f.run(section('async function loadRanking()', '\nfunction setupRankings'));
  const work = f.run('loadRanking()'); f.run('beginClassicAuthIntent()');
  f.node('#rankingStatus').textContent = 'new account'; showcase.resolve(); await work;
  assert.equal(reads, 0); assert.equal(f.node('#rankingStatus').textContent, 'new account');
});
for (const failure of [false, true]) test(`map detail late ${failure ? 'failure' : 'success'} does not adopt after its account leaves`, async () => {
  const detail = deferred(); let renders = 0, minimaps = 0;
  const f = fixture({mapInfoRequestId: 0, mapInfoData: {maps: {A: {detail: '/A', name: 'A'}}},
    mapInfoCache: new Map(), mapInfoLoadingId: '', mapNames: {}, minimapLive: {map: 'A'}, minimapCombatObserved: false,
    currentMapInfoId: () => 'A', readClassicAsset: () => detail.promise, renderMapInfo() {renders++;}, updateMinimapTargets() {minimaps++;}});
  f.run(section('async function loadMapInfo(', '\nfunction levelRangeText'));
  const work = f.run("loadMapInfo('A')"); f.run('beginClassicAuthIntent()');
  f.node('#mapInfoSource').textContent = 'new account';
  if (failure) detail.reject(Error('old map')); else detail.resolve({id: 'A'});
  await assert.doesNotReject(work, 'stale failure must not escape to an unscoped UI catch');
  assert.equal(renders, 0); assert.equal(minimaps, 0); assert.equal(f.node('#mapInfoSource').textContent, 'new account');
  if (!failure) assert.ok(f.c.mapInfoCache.has('A'), 'static cache may still complete');
});
test('availability cannot reuse a previous account projection or its pending read', async () => {
  const reads = [], data = n => ({maps: [], towns: [], worldMap: {regions: [], maps: {}}, player: {zeny: n}});
  const f = fixture({farmMapAvailabilityData: null, farmMapAvailabilityPromise: null, farmMapAvailabilityLoadedAt: 0,
    api: () => {const d = deferred(); reads.push(d); return d.promise;}});
  f.run(section(app.includes('let farmMapAvailabilityScope') ? 'let farmMapAvailabilityScope' : 'async function loadFarmMapAvailability()', '\nfunction farmMapAvailabilityFor'));
  const first = f.run('loadFarmMapAvailability()'); reads[0].resolve(data(1)); await first;
  f.run('beginClassicAuthIntent()'); const second = f.run('loadFarmMapAvailability()');
  assert.equal(reads.length, 2); f.run('beginClassicAuthIntent()'); const third = f.run('loadFarmMapAvailability()');
  assert.equal(reads.length, 3); reads[2].resolve(data(3)); await third; reads[1].resolve(data(2)); await second;
  assert.equal(f.c.farmMapAvailabilityData.player.zeny, 3);
});
test('reset non-delivery closes the exact pending command and uses player text', () => {
  const f = fixture({characterResetCharId: 7, characterResetPendingCommandId: 'reset-id', characterResetPending: 'stat', renderCharacterResetState() {}});
  f.run(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'));
  f.run(section('function settleResetCommand(', '\nasync function submitCharacterReset'));
  f.run("settleResetCommand({commandId: 'reset-id', charId: 7, action: 'abandon', status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'})");
  assert.equal(f.c.characterResetPendingCommandId, null); assert.equal(f.c.characterResetPending, null);
  assert.equal(f.node('#statNotice').textContent, '沒有送達，請再試一次');
});
function worldMapWaitFixture() {
  let reads = 0;
  const f = fixture({fetch: async () => {reads++; throw Error('non-delivery must not read availability');}});
  for (const file of ['command-tracking.js', 'state-delta.js', 'state-delta-commands.js'])
    f.run(readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'));
  f.run(section('const pushedStateWaiters = new Set();', '\nfunction showWorldMapArrival'));
  return {...f, reads: () => reads};
}
for (const delivery of ['initial', 'push']) test(`world-map ${delivery} non-delivery ends arrival wait and releases its observer`, async () => {
  const f = worldMapWaitFixture(), row = {commandId: 'travel-id', charId: 7, action: 'abandon',
    status: 'ABANDONED', reasonCode: 'COMMAND_NOT_DELIVERED'};
  f.c.command = delivery === 'initial' ? row : {commandId: row.commandId, charId: 7};
  let outcome;
  const work = f.run('waitForWorldMapAuthority(() => false, null, command)').then(
    value => {outcome = {value};}, error => {outcome = {error};});
  try {
    if (delivery === 'push') f.c.StateDelta.commands.deliver({command: row});
    await flush();
    assert.ok(outcome?.error, 'non-delivery must close without waiting for arrival or a timeout');
    assert.equal(outcome.error.message, 'COMMAND_NOT_DELIVERED');
    assert.equal(f.run('pushedStateWaiters.size'), 0);
    assert.equal(f.c.StateDelta.commands.pending().length, 0);
    assert.equal(f.reads(), 0);
  } finally {f.run('worldMapTravelLifetime.abort()'); await work;}
});
test('world-map owner cancellation immediately releases arrival and command observers', async () => {
  const f = worldMapWaitFixture(); let settled = false;
  const work = f.run("waitForWorldMapAuthority(() => false, null, {commandId: 'travel-id', charId: 7})")
    .catch(() => {settled = true;});
  try {
    f.run('appCommandController.abort()'); await flush();
    assert.equal(settled, true, 'owner cancellation must not wait for another pushed event');
    assert.equal(f.run('pushedStateWaiters.size'), 0);
    assert.equal(f.c.StateDelta.commands.pending().length, 0);
    assert.equal(f.reads(), 0);
  } finally {f.run('worldMapTravelLifetime.abort()'); await work;}
});
test('hair cache can complete after closing creation without repainting another auth view', async () => {
  const asset = deferred(); let renders = 0;
  const f = fixture({hairColorIndexLoad: null, hairColorIndex: null, hairColorRoot: '/hair',
    readClassicAsset: () => asset.promise, renderCreateAppearance() {renders++;}});
  f.run(section('function loadHairColorIndex()', '\nconst hairColorZeroAlias'));
  const work = f.run('loadHairColorIndex()'); f.run('beginClassicAuthIntent()');
  asset.resolve({swatch: {male: Array(42), female: Array(42)}}); await work;
  assert.ok(f.c.hairColorIndex); assert.equal(renders, 0);
});
