import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import * as recordingModule from '../ops/ro-stack/dashboard/voice-recording.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const read = file => readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 10; i++) await new Promise(setImmediate);};
function fixture({moduleLoad} = {}) {
  const account = new AbortController(), character = new AbortController(), nodes = new Map(), recordings = [];
  const grants = [];
  let stops = 0, requests = 0;
  const stream = {getTracks: () => [{stop() {stops++;}}]};
  class Recorder {
    static isTypeSupported(type) {return type === 'audio/webm;codecs=opus';}
    constructor() {this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; recordings.push(this);}
    start() {this.state = 'recording';}
    stop() {this.state = 'inactive';}
  }
  const node = key => {if (!nodes.has(key)) nodes.set(key, {dataset: {}, classList: {add() {}, remove() {}}, setAttribute() {}, textContent: '', disabled: false}); return nodes.get(key);};
  const context = vm.createContext({AbortController, setTimeout, clearTimeout, Blob, MediaRecorder: Recorder,
    window: {MediaRecorder: Recorder}, navigator: {mediaDevices: {getUserMedia() {requests++; return new Promise(resolve => {grants.push(resolve);});}}},
    $: node, chatCapabilities: {voiceMaxDurationMs: 30000, voiceRecorder: {audioBitsPerSecond: 16000, maxBytes: 100000, stopLeadMs: 0}},
    mediaRecorder: null, voiceStream: null, voiceChunks: [], voiceStopTimer: null, voiceLimitMs: 0, voiceStartedAt: 0,
    currentChatSendChannel: 'public', lastState: {character: {charId: 7}},
    captureClassicAccountScope: () => ({signal: account.signal, isCurrent: () => !account.signal.aborted}),
    appCommandScope: () => ({signal: character.signal, isCurrent: () => !character.signal.aborted}),
    selectChatSendChannel() {}, api() {assert.fail('recording cleanup must not upload without onstop');}, crypto: {randomUUID: () => 'fixture-id'}});
  if (moduleLoad) context.classicFixtureVoiceRecording = moduleLoad;
  loadDashboardCore({files: ['command-tracking'], context: context});
  const app = playerPageSource(), start = app.indexOf('function preferredVoiceMimeType()'), end = app.indexOf("$('#logout').onclick", start);
  assert.ok(start > 0 && end > start);
  runClassicAppInContext(app.slice(start, end), context, app);
  return {account, character, recordings, nodes, run: text => vm.runInContext(text, context), grant: (index = 0) => grants[index](stream), stops: () => stops, requests: () => requests};
}

for (const boundary of ['deadline', 'account', 'character']) test(`microphone module ${boundary} ends before permission is requested`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let loaded, ended = false;
  const f = fixture({moduleLoad: new Promise(resolve => {loaded = resolve;})});
  const work = f.run('startVoiceRecording()').catch(() => {}).finally(() => {ended = true;});
  await flush(); assert.equal(f.requests(), 0);
  if (boundary === 'deadline') t.mock.timers.tick(12000); else f[boundary].abort();
  await flush();
  try {assert.equal(ended, true, 'module loading shares the device acquisition deadline and cancellation');}
  finally {loaded(recordingModule); await flush(); if (f.requests()) f.grant(); await work; await flush();}
  assert.equal(f.requests(), 0, 'a late module may not ask for microphone permission');
  assert.equal(f.recordings.length, 0);
});

for (const failure of ['error', 'stop throws']) test(`device ${failure} closes once and clears callbacks`, t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const owner = new AbortController(); let stopped = 0, released = 0, missing = 0;
  const recording = {state: 'recording', onstop() {}, ondataavailable() {},
    stop() {if (failure === 'stop throws') throw Error('device stop failed');}};
  const lifetime = recordingModule.bindRecording(recording, {getTracks: () => [{stop() {stopped++;}}]},
    {signals: [owner.signal], onRelease() {released++;}, onMissingStop() {missing++;}});
  const lateError = recording.onerror;
  if (failure === 'error') recording.onerror(); else lifetime.stop();
  assert.equal(missing, 1); assert.equal(stopped, 1); assert.equal(released, 1);
  assert.equal(recording.onstop, null); assert.equal(recording.ondataavailable, null); assert.equal(recording.onerror, null);
  assert.equal(lifetime.finish(), false, 'finished device work must reject another completion');
  owner.abort(); lateError(); t.mock.timers.tick(12000);
  assert.equal(missing, 1); assert.equal(stopped, 1); assert.equal(released, 1);
});

test('microphone permission deadline settles without waiting for a browser decision', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture(); let ended = false, error;
  const work = f.run('startVoiceRecording()').catch(value => {error = value;}).finally(() => {ended = true;});
  await flush(); assert.equal(f.requests(), 1);
  t.mock.timers.tick(12000); await flush();
  try {assert.equal(ended, true, 'permission acquisition must settle at its own deadline'); assert.ok(error);}
  finally {f.account.abort(); f.grant(); await work;}
  assert.equal(f.recordings.length, 0); assert.equal(f.stops(), 1);
});

for (const boundary of ['account', 'character']) test(`microphone ${boundary} cancellation settles and stops a late granted stream`, async () => {
  const f = fixture(); let ended = false;
  const work = f.run('startVoiceRecording()').catch(() => {}).finally(() => {ended = true;});
  await flush(); f[boundary].abort(); await flush();
  try {assert.equal(ended, true, 'cancellation may not depend on getUserMedia cooperation');}
  finally {f.grant(); await work; await flush();}
  assert.equal(f.stops(), 1); assert.equal(f.recordings.length, 0);
});

for (const boundary of ['manual', 'account', 'character', 'duration']) test(`recording ${boundary} stop releases tracks even if onstop never arrives`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture(), work = f.run('startVoiceRecording()'); await flush(); f.grant(); await work;
  assert.equal(f.recordings.length, 1); assert.equal(f.recordings[0].state, 'recording');
  if (boundary === 'manual') f.run('stopVoiceRecording()');
  else if (boundary === 'duration') t.mock.timers.tick(30000);
  else f[boundary].abort();
  await flush();
  try {assert.equal(f.stops(), 1, 'stream release must not depend on the recorder stop event'); assert.equal(f.run('mediaRecorder'), null);}
  finally {f.recordings[0].onstop?.(); await flush();}
  assert.equal(f.stops(), 1, 'late stop must not release the same tracks twice');
});

test('missing stop event closes the recording intent without pretending to upload', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture(), work = f.run('startVoiceRecording()'); await flush(); f.grant(); await work;
  f.run('stopVoiceRecording()'); t.mock.timers.tick(12000); await flush();
  try {
    assert.equal(f.run('voiceRecordingIntent'), null, 'a missing device event must not permanently lock the next recording');
    assert.equal(f.nodes.get('#voiceRecord').textContent, '錄音');
    assert.match(f.nodes.get('#chatStatus').textContent, /未完成|重新錄音/);
    assert.equal(f.stops(), 1);
  } finally {f.recordings[0].onstop?.(); await flush();}
});

test('late stop from an expired capture cannot release or repaint the next recording', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture(), first = f.run('startVoiceRecording()'); await flush(); f.grant(); await first;
  const lateStop = f.recordings[0].onstop;
  f.run('stopVoiceRecording()'); t.mock.timers.tick(12000); await flush();
  try {
    assert.equal(f.run('voiceRecordingIntent'), null);
    const second = f.run('startVoiceRecording()'); await flush(); f.grant(1); await second;
    f.nodes.get('#chatStatus').textContent = 'new recording';
    await lateStop(); await flush();
    assert.equal(f.run('mediaRecorder'), f.recordings[1]);
    assert.equal(f.nodes.get('#chatStatus').textContent, 'new recording');
    assert.equal(f.stops(), 1, 'an old stop callback must not release the new stream');
  } finally {f.account.abort(); for (const recording of f.recordings) recording.onstop?.(); await flush();}
});
