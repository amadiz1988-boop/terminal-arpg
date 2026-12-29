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
  const context = {displayItem: ({itemId}) => ({name: `card ${itemId}`}), console, ...http, AbortController, setTimeout, clearTimeout,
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

