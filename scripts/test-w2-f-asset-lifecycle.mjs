import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import * as http from '../ops/ro-stack/dashboard/http-read.mjs';
import {ReasonText} from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
import '../ops/ro-stack/dashboard/command-tracking.js';

const read = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const flush = async () => {for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve));};
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};

for (const stage of ['headers', 'blob', 'reader', 'decode']) test(`card art ${stage} cannot exhaust four slots or release a slot twice`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const downloads = [], images = [], readers = [], bodies = [];
  const context = {console, ...http, AbortController, setTimeout, clearTimeout,
    window: {roAssetResolver: {resolveItemAsset: ({itemId}) => ({cardArt: {assetRole: 'card-art', verified: true, webPath: `/card/${itemId}`}})}},
    Image: class {constructor() {images.push(this);} decode() {const body = deferred(); bodies.push(body); return body.promise;}
      set src(value) {this.value = value; if (stage === 'decode') queueMicrotask(() => this.onload?.());}},
    FileReader: class {constructor() {readers.push(this);} readAsDataURL() {if (stage === 'decode') {this.result = 'data:image/png;base64,AA'; this.onload?.();}} abort() {this.aborted = true;}},
    fetch: async (url, options) => {
      downloads.push({url, options});
      const body = deferred(); bodies.push(body);
      return stage === 'headers' ? body.promise : {ok: true, blob: () => stage === 'blob' ? body.promise : Promise.resolve(new Blob(['art']))};
    }, queueMicrotask};
  const source = read('card-synthesis-reveal.mjs').replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const art = vm.runInNewContext(`${source}; ({warmArt, active: () => active, entries: ART})`, context);
  art.warmArt([1, 2, 3, 4, 5], {limit: 5}); await flush();
  assert.equal(downloads.length, 4); assert.equal(art.active(), 4);
  t.mock.timers.tick(12_000); await flush();
  assert.equal(downloads.length, 5, 'fifth queued illustration must get a slot after the first deadline');
  assert.equal(art.active(), 1);
  for (const reader of readers) reader.onload?.();
  for (const image of images) {image.onerror?.(); image.onload?.();}
  for (const body of bodies) body.resolve(stage === 'headers' ? {ok: true, blob: async () => new Blob(['late'])} : new Blob(['late']));
  await flush(); assert.ok(art.active() >= 0 && art.active() <= 1, 'late callbacks cannot double-release or revive a failed slot');
  t.mock.timers.tick(12_000); await flush(); assert.equal(art.active(), 0);
});

for (const stage of ['headers', 'body']) test(`auction preferences ${stage} is bounded and cannot hold the mount hostage`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const pending = deferred(), requests = [], scripts = [], window = new EventTarget();
  const saved = {musicVolume: 37, muted: true}, storage = new Map([['ro-audio', JSON.stringify(saved)]]);
  const client = {raw: {charId: 7}, refresh: async () => {}, detach() {}, acceptPush() {}};
  const context = {console, ...http, ReasonText, CommandTracking: globalThis.CommandTracking, window, Event, setTimeout, clearTimeout,
    createAuctionClient: () => client, auctionProjection: value => value, connectServicePush: () => ({stop() {}}),
    localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    document: {createElement: () => ({}), body: {append: node => scripts.push(node)}, querySelector() {throw Error('unexpected error UI');}},
    location: {assign() {}}, fetch: async (url, options) => {requests.push({url, options});
      return stage === 'headers' ? pending.promise : {ok: true, json: () => pending.promise};},
  };
  const source = read('poc/auction-v1/live-bootstrap.mjs').replace(/^import .*;\r?\n/gm, '').replace('await open();', 'globalThis.openingWork = open();');
  vm.runInNewContext(source, context); await flush(); assert.equal(scripts.length, 0);
  t.mock.timers.tick(12_000); await flush();
  assert.equal(scripts.length, 1); assert.equal(window.AUCTION_LIVE.audio.get().volume, 37);
  assert.equal(requests.length, 1); assert.equal(requests[0].options.signal.aborted, true);
  pending.resolve(stage === 'headers' ? {ok: true, json: async () => ({preferences: {musicVolume: 99}})} : {preferences: {musicVolume: 99}});
  await flush(); assert.equal(window.AUCTION_LIVE.audio.get().volume, 37);
  window.dispatchEvent(new Event('pagehide')); await context.openingWork;
});

for (const end of ['deadline', 'pagehide', 'debounce', 'success']) test(`auction audio save ${end} has one bounded view-owned transport`, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const requests = [], pending = deferred(), window = new EventTarget();
  let bodyReads = 0;
  const context = {console, ...http, ReasonText, CommandTracking: globalThis.CommandTracking, window, Event, setTimeout, clearTimeout,
    createAuctionClient: () => ({raw: {charId: 7}, refresh: async () => {}, detach() {}, acceptPush() {}}),
    auctionProjection: value => value, connectServicePush: () => ({stop() {}}),
    localStorage: {getItem: () => null, setItem() {}}, document: {createElement: () => ({}), body: {append() {}},
      querySelector() {throw Error('unexpected error UI');}}, location: {assign() {}},
    fetch: async () => ({ok: true, json: async () => ({preferences: {musicVolume: 37}})}),
    stateFetch: async (url, options) => {requests.push({url, options});
      return end === 'success' ? {ok: true, json() {bodyReads++; throw Error('unused save response body');}} : pending.promise;},
  };
  const source = read('poc/auction-v1/live-bootstrap.mjs').replace(/^import .*;\r?\n/gm, '').replace('await open();', 'globalThis.openingWork = open();');
  vm.runInNewContext(source, context); await context.openingWork;
  const audio = window.AUCTION_LIVE.audio;
  audio.set({volume: 38, muted: true}); audio.set({volume: 39, muted: false});
  if (end === 'debounce') window.dispatchEvent(new Event('pagehide'));
  t.mock.timers.tick(250); await flush();
  assert.equal(requests.length, end === 'debounce' ? 0 : 1);
  if (requests.length) {
    assert.deepEqual(JSON.parse(requests[0].options.body), {musicVolume: 39, musicEnabled: true, muted: false});
    assert.ok(requests[0].options.signal, 'save must carry its view lifetime signal');
    if (end === 'pagehide') window.dispatchEvent(new Event('pagehide'));
    if (end === 'deadline') t.mock.timers.tick(12_000);
    await flush();
    assert.equal(requests[0].options.signal.aborted, end !== 'success');
  }
  t.mock.timers.tick(60_000); await flush();
  assert.equal(requests.length, end === 'debounce' ? 0 : 1, 'deadline and close never retry a save');
  window.dispatchEvent(new Event('pagehide'));
  const before = JSON.stringify(audio.get()); pending.resolve({ok: true}); await flush();
  assert.equal(JSON.stringify(audio.get()), before, 'late save cannot overwrite current audio');
  assert.equal(bodyReads, 0, 'a successful preference save completes at headers without reading a response body');
});
