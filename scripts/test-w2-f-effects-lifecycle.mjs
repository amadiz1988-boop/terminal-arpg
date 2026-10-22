import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard/card-synthesis-effects.mjs', import.meta.url), 'utf8');
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const flush = async () => {for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));};
// Schema-only fixture, not private textures/audio or evidence of original asset validity.
const schema = () => ({effects: [
  {name: '100035_Sta_UI_Gamble', frames: 119, meshes: 2, loop: true,
    references: {ApKeyIndex: [0, 0], ApKeyMaterial: [0, 0], ApKeyVertex: Array(238).fill(0)}},
  {name: '100036_Sta_UI_Gamble_End', frames: 31, meshes: 1, loop: false,
    references: {ApKeyIndex: [0], ApKeyMaterial: [0], ApKeyVertex: Array(31).fill(0)}},
], resources: {0: {}}, materials: {0: {texIndex: 0}}, textures: {0: {url: 'textures/BLACK_BLACK.png'}}});
function fixture({fetch, imageDecode = async () => {}, audioPlay = async () => {}} = {}) {
  const images = [], audios = [];
  class Image {
    constructor() {images.push(this);}
    decode() {return imageDecode();}
  }
  class Audio {
    constructor() {audios.push(this); this.dataset = {}; this.volume = 1; this.pauses = 0;}
    play() {return audioPlay();}
    pause() {this.pauses++;}
  }
  const context = vm.createContext({...http, fetch, Image, Audio, AbortController, setTimeout, clearTimeout,
    applySoundVolume: () => {}, cancelAnimationFrame() {}, performance});
  vm.runInContext(source.replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '') +
    '\nthis.api = {prepareCardSynthesisEffects, primeCardSynthesisSound, BBCardEffects};', context);
  return {api: context.api, images, audios};
}
for (const stage of ['headers', 'body', 'image']) test(`effect assets have one deadline through ${stage} even when cancellation is ignored`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = deferred(); let outcome = 'pending', signal;
  const f = fixture({fetch: async (_url, options) => {
    signal = options?.signal;
    return stage === 'headers' ? pending.promise : {ok: true, json: () => stage === 'body' ? pending.promise : Promise.resolve(schema())};
  }, imageDecode: () => pending.promise});
  const work = f.api.prepareCardSynthesisEffects().then(() => {outcome = 'ready';}, () => {outcome = 'rejected';});
  await flush(); t.mock.timers.tick(12000); await flush();
  assert.equal(outcome, 'rejected', 'headers, body and native image decode must all finish by the same deadline');
  assert.equal(signal?.aborted, true);
  pending.resolve(stage === 'headers' ? {ok: true, json: async () => schema()} : schema());
  await work; await flush(); assert.equal(outcome, 'rejected', 'late work must not turn a timed-out cache entry into success');
});
test('an ending audio error completes the visual gate once, without requiring dispose', async () => {
  const f = fixture(); const effect = Object.create(f.api.BBCardEffects.prototype);
  Object.assign(effect, {host: {append() {}}, disposed: false, lanes: [], onAudioBlocked() {}});
  let completed = 0;
  const work = effect.playEnding().then(() => completed++);
  effect.endingAudio.onerror(); await flush();
  assert.equal(completed, 1, 'audio failure cannot strand a completed transaction reveal');
  effect.endingAudio.onended?.(); await work; assert.equal(completed, 1);
});
test('an ending audio with neither ended nor error releases its gate at the deadline', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture({audioPlay: () => new Promise(() => {})}), effect = Object.create(f.api.BBCardEffects.prototype);
  Object.assign(effect, {host: {append() {}}, disposed: false, lanes: [], onAudioBlocked() {}});
  let completed = false;
  const work = effect.playEnding().then(() => {completed = true;});
  t.mock.timers.tick(12000); await flush(); assert.equal(completed, true);
  await work;
});
test('unresponsive audio priming is bounded and cannot indefinitely block effect readiness', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = deferred(); let ready = false;
  // One module instance combines real asset preparation and real priming; only WebGL painting is a sink.
  const shared = fixture({fetch: async () => ({ok: true, json: async () => schema()}), audioPlay: () => pending.promise});
  shared.api.BBCardEffects.prototype.init = function () {ready = true;};
  shared.api.primeCardSynthesisSound();
  const effect = new shared.api.BBCardEffects({});
  await flush(); t.mock.timers.tick(12000); await flush();
  assert.equal(ready, true, 'silent prime may not hold ready forever');
  await effect.ready;
});
test('replaced priming cannot mute or pause the current prime', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture({audioPlay: () => new Promise(() => {})});
  f.api.primeCardSynthesisSound(); await flush();
  t.mock.timers.tick(1000);
  f.api.primeCardSynthesisSound(); await flush();
  const pauses = f.audios.map(a => a.pauses);
  t.mock.timers.tick(11000); await flush();
  assert.deepEqual(f.audios.map(a => a.pauses), pauses, 'the replaced prime deadline cannot pause the current owner');
  t.mock.timers.tick(1000); await flush();
  assert.deepEqual(f.audios.map(a => a.volume), [1, 1], 'the current prime restores the pre-prime volume, not the old muted volume');
});
test('late priming completion cannot pause a newer reel playback', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const plays = [];
  const f = fixture({audioPlay: () => {const p = deferred(); plays.push(p); return p.promise;}});
  f.api.primeCardSynthesisSound(); await flush();
  t.mock.timers.tick(12000); await flush();
  const effect = Object.create(f.api.BBCardEffects.prototype);
  Object.assign(effect, {host: {append() {}}, lanes: [{timeline: {effect: {loop: true}}}], onAudioBlocked() {}});
  effect.playSound(); await flush();
  const pauses = f.audios[0].pauses;
  plays[0].resolve(); await flush();
  assert.equal(f.audios[0].pauses, pauses, 'a timed-out prime cannot clean up the newer playback');
  effect.stopSound();
});
test('a departed reel play completion cannot pause the replacement effect', async () => {
  const plays = [];
  const f = fixture({audioPlay: () => {const p = deferred(); plays.push(p); return p.promise;}});
  const make = () => Object.assign(Object.create(f.api.BBCardEffects.prototype), {
    host: {append() {}}, lanes: [{timeline: {effect: {loop: true}}}], onAudioBlocked() {},
  });
  const old = make(), next = make();
  old.playSound(); old.disposed = true; next.playSound();
  const pauses = f.audios[0].pauses;
  plays[0].resolve(); await flush();
  assert.equal(f.audios[0].pauses, pauses, 'late success belongs to the departed effect, not the shared element current owner');
  next.stopSound();
});
test('a replaced ending deadline and dispose cannot clear the newer ending handlers', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const f = fixture({audioPlay: () => new Promise(() => {})});
  const make = () => Object.assign(Object.create(f.api.BBCardEffects.prototype), {
    host: {append() {}}, lanes: [], buffers: new Map(), textures: new Map(), onAudioBlocked() {},
  });
  const old = make(), next = make();
  let firstCompleted = false;
  const first = old.playEnding().then(() => {firstCompleted = true;}); t.mock.timers.tick(1000);
  let completed = false;
  const second = next.playEnding().then(() => {completed = true;});
  const audio = next.endingAudio, ended = audio.onended, error = audio.onerror, pauses = audio.pauses;
  t.mock.timers.tick(11000); await flush();
  assert.equal(firstCompleted, true, 'the old ending still has a bounded completion'); await first;
  assert.equal(audio.pauses, pauses, 'the old ending deadline cannot pause the replacement');
  assert.equal(audio.onended, ended); assert.equal(audio.onerror, error);
  old.dispose();
  assert.equal(audio.pauses, pauses); assert.equal(audio.onended, ended); assert.equal(audio.onerror, error);
  assert.equal(completed, false, 'the replacement has its own completion gate');
  t.mock.timers.tick(1000); await second;
  assert.equal(completed, true); assert.equal(audio.onended, null); assert.equal(audio.onerror, null);
  next.dispose();
});
