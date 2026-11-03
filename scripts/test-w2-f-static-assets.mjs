import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const source = name => readFileSync(new URL('../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8');
const deferred = () => {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise, resolve};};
const flush = async () => {for (let i = 0; i < 30; i++) await Promise.resolve();};
function fixture(extra = {}) {
  const timers = new Map(); let next = 0;
  const c = vm.createContext({AbortController, console, ...extra,
    setTimeout: (callback, delay) => {timers.set(++next, {callback, delay}); return next;},
    clearTimeout: id => timers.delete(id)});
  c.window = c;
  loadDashboardCore({files: ['command-tracking'], context: c});
  return {c, timers, run: name => vm.runInContext(source(name), c), expire() {
    assert.equal(timers.size, 1, 'one deadline must cover the complete load');
    const {callback, delay} = [...timers.values()][0];
    assert.ok(delay > 0 && delay <= 12000); callback();
  }};
}

test('static bounded task settles despite ignored cancellation and consumes a late result', async () => {
  const f = fixture(), late = deferred();
  assert.equal(typeof f.c.CommandTracking.boundedAsset, 'function');
  let signal;
  const work = f.c.CommandTracking.boundedAsset(value => {signal = value; return late.promise;});
  const rejected = assert.rejects(work, {name: 'TimeoutError'});
  await flush(); f.expire(); await rejected;
  assert.equal(signal.aborted, true); assert.equal(f.timers.size, 0);
  late.resolve('late'); await flush(); assert.equal(f.timers.size, 0);
});

test('static bounded task cancels and cleans its listener exactly once', async () => {
  const f = fixture();
  assert.equal(typeof f.c.CommandTracking.boundedAsset, 'function');
  const owner = new AbortController(), late = deferred(); let adds = 0, removes = 0;
  const signal = {get aborted() {return owner.signal.aborted;},
    addEventListener(...args) {adds++; owner.signal.addEventListener(...args);},
    removeEventListener(...args) {removes++; owner.signal.removeEventListener(...args);}};
  const work = f.c.CommandTracking.boundedAsset(() => late.promise, {signal});
  const rejected = assert.rejects(work, {name: 'AbortError'});
  owner.abort(); await flush();
  assert.equal(adds, 1, 'cancellation must be subscribed before work starts');
  assert.equal(f.timers.size, 0, 'cancellation releases the deadline without waiting for work');
  assert.equal(removes, 1);
  await rejected; late.resolve('late'); await flush();
  assert.equal(f.timers.size, 0); assert.equal(adds, 1); assert.equal(removes, 1);
});

for (const stage of ['headers', 'body']) test(`asset resolver ${stage} is bounded and late payload cannot rebuild`, async () => {
  const late = deferred(); let signal;
  const f = fixture({fetch: (_url, options) => {signal = options.signal; return stage === 'headers' ? late.promise : Promise.resolve({ok: true, json: () => late.promise});}});
  f.run('ro-asset-resolver.js');
  const work = f.c.roAssetResolver.load(), rejected = assert.rejects(work, {name: 'TimeoutError'});
  await flush(); f.expire(); await rejected;
  assert.equal(signal.aborted, true);
  const payload = {version: 'late', indexes: {}};
  late.resolve(stage === 'headers' ? {ok: true, json: async () => payload} : payload);
  await flush(); assert.equal(f.c.roAssetResolver.version(), ''); assert.equal(f.timers.size, 0);
});

test('asset resolver keeps ETag/304 semantics, shared work and deadline cleanup', async () => {
  const requests = [], body = deferred();
  const f = fixture({fetch: async (_url, options) => {requests.push(options); return requests.length === 1 ? {ok: true, json: () => body.promise} : {status: 304, ok: false, json() {assert.fail('304 has no body');}};}});
  f.run('ro-asset-resolver.js');
  const first = f.c.roAssetResolver.load(), second = f.c.roAssetResolver.load();
  await flush(); assert.equal(requests.length, 1); assert.equal(f.timers.size, 1);
  body.resolve({version: 'v1', indexes: {}});
  assert.equal(await first, 'v1'); assert.equal(await second, 'v1');
  assert.equal(await f.c.roAssetResolver.reload(), 'v1');
  assert.equal(requests[1].headers['if-none-match'], '"v1"'); assert.equal(f.timers.size, 0);
});

for (const stage of ['manifest', 'image']) test(`minimap ${stage} has a finite fallback and one-shot cleanup`, async () => {
  const images = [], changes = [], late = deferred();
  const f = fixture({Image: class {constructor() {images.push(this);}}, fetch: async () => stage === 'manifest' ? late.promise : {ok: true, json: async () => ({entries: [{map: 'a', availability: 'AVAILABLE', webAsset: '/a.png', width: 1, height: 1}]})}});
  f.run('original-minimap.js');
  const manager = f.c.roOriginalMinimap.createManager({onChange: value => changes.push(value)});
  const work = manager.load('a'); await flush();
  const oldLoad = images[0]?.onload;
  f.expire(); const record = await work;
  assert.equal(record.status, 'FALLBACK'); assert.equal(changes.length, 1); assert.equal(f.timers.size, 0);
  if (stage === 'image') {
    assert.equal(images[0].onload, null); assert.equal(images[0].onerror, null); assert.equal(images[0].src, '');
    oldLoad(); await flush(); assert.equal(record.status, 'FALLBACK'); assert.equal(changes.length, 1);
  } else {late.resolve({ok: true, json: async () => ({entries: []})}); await flush(); assert.equal(changes.length, 1);}
});

test('rainbow timeout does not start a fresh unbounded fallback or adopt a late index', async () => {
  const late = deferred(), calls = [];
  const f = fixture({DecompressionStream: class {}, fetch: url => {calls.push(url); return late.promise;}});
  f.run('rainbow-item-search.js');
  const work = f.c.RainbowItemSearch.load(), rejected = assert.rejects(work, {name: 'TimeoutError'});
  await flush(); f.expire(); await rejected;
  assert.equal(calls.length, 1); assert.equal(f.c.RainbowItemSearch.index, null); assert.equal(f.timers.size, 0);
  late.resolve({ok: true, body: {pipeThrough() {assert.fail('late gzip must not decode');}}}); await flush();
  assert.equal(f.c.RainbowItemSearch.index, null); assert.equal(calls.length, 1);
});

test('rainbow decompression/body shares the load deadline', async () => {
  const late = deferred(), calls = [];
  const f = fixture({DecompressionStream: class {}, Response: class {json() {return late.promise;}}, fetch: async url => {
    calls.push(url); return {ok: true, body: {pipeThrough: () => ({})}};
  }});
  f.run('rainbow-item-search.js');
  const work = f.c.RainbowItemSearch.load(), rejected = assert.rejects(work, {name: 'TimeoutError'});
  await flush(); f.expire(); await rejected;
  late.resolve({items: [], maps: {}, mobs: {}}); await flush();
  assert.equal(calls.length, 1); assert.equal(f.c.RainbowItemSearch.index, null); assert.equal(f.timers.size, 0);
});

for (const stage of ['headers', 'body', 'decode']) test(`Kafra audio ${stage} settles without reviving a late buffer`, async () => {
  const late = deferred(); let signal;
  const f = fixture({fetch: async (_url, options) => {signal = options?.signal; return stage === 'headers' ? late.promise : {ok: true, arrayBuffer: () => stage === 'body' ? late.promise : Promise.resolve(new ArrayBuffer(1))};}});
  const text = source('kafra-film.mjs'), start = text.indexOf('const buffers=new Map();'), end = text.indexOf('\n// The sound toggle', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(text.slice(start, end) + ';globalThis.loadBuffer = loadBuffer;', f.c);
  let decodes = 0;
  const work = f.c.loadBuffer({decodeAudioData: () => {decodes++; return stage === 'decode' ? late.promise : Promise.resolve('buffer');}}, '/audio');
  await flush(); f.expire(); assert.equal(await work, null); assert.equal(signal.aborted, true);
  late.resolve(stage === 'headers' ? {ok: true, arrayBuffer: async () => new ArrayBuffer(1)} : stage === 'body' ? new ArrayBuffer(1) : 'late buffer');
  await flush(); assert.equal(decodes, stage === 'decode' ? 1 : 0); assert.equal(f.timers.size, 0);
});

test('rainbow window/query ABA cannot repaint a departed mount', async () => {
  const late = deferred(), paints = [];
  const f = fixture({fetch: async () => ({ok: true, json: () => late.promise}), document: {createElement: () => ({})}});
  f.run('rainbow-item-search.js');
  const list = {dataset: {}, isConnected: true, replaceChildren: (...nodes) => paints.push(nodes)}, input = {value: 'A'};
  const api = f.c.RainbowItemSearch;
  api.mountQuery(list, input, {}, () => {});
  input.value = ''; api.mountQuery(list, input, {}, () => {});
  input.value = 'A';
  const before = paints.length;
  late.resolve({items: [], maps: {}, mobs: {}}); await flush();
  assert.equal(paints.length, before, 'returning to the same query must not revive the old window');
});

test('rainbow replacement mount alone paints after a shared load, even when the query returns to A', async () => {
  const late = deferred(), paints = [];
  const f = fixture({fetch: async () => ({ok: true, json: () => late.promise}), document: {createElement: () => ({})}});
  f.run('rainbow-item-search.js');
  const list = {dataset: {}, isConnected: true, replaceChildren: (...nodes) => paints.push(nodes)}, input = {value: 'A'};
  const api = f.c.RainbowItemSearch;
  api.mountQuery(list, input, {}, () => {});
  input.value = 'B'; api.mountQuery(list, input, {}, () => {});
  input.value = 'A'; api.mountQuery(list, input, {}, () => {});
  const before = paints.length;
  late.resolve({items: [], maps: {}, mobs: {}}); await flush();
  assert.equal(paints.length, before + 1, 'only the newest window may paint the shared result');
});
