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
