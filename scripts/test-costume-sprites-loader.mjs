// G8L-211 W-LOOK W3 (DESIGN g211-costume-paperdoll v5 §3.2.3, §3.2.4-3/5/6, §6.2): dashboard/costume-sprites.js loads the
// costume index once (guarded: ready / absent, 0 retries), View json + action PNGs only through request(), bounded
// (64 Views and a byte cap, pinned Views kept, 6 in flight, 128 failures newest kept), and tells app.js once per load.
// Second half: the real app path — nobody looking at the doll = 0 costume requests (rule 5), the resolver and the rAF
// loops only peek.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { COSTUME_BASE, costumeRoutes, createFetch, createImage, exists, headView, plain, read, settle, showcaseManifest } from './lib/look-fixtures.mjs';
import { appStatement, createPaperdollApp } from './lib/paperdoll-app-rig.mjs';

const FILE = 'ops/ro-stack/dashboard/costume-sprites.js';
function loader({ routes = costumeRoutes({ head: { 900: null } }), options = {}, broken, hold } = {}) {
  assert.ok(exists(FILE), `ANCHOR:${FILE} does not exist`);
  const net = createFetch(routes), images = createImage({ broken, hold });
  const c = vm.createContext({ console: { debug() {}, log() {}, warn() {} }, setImmediate, Promise, fetch: net.fetch, Image: images.Image });
  vm.runInContext(read(FILE), c);
  const changes = [], evicted = [];
  const sprites = c.CostumeSprites.create({ fetch: net.fetch, Image: images.Image, ...options });
  sprites.setListener({ changed: (keys) => changes.push(plain(keys)), evicted: (urls) => evicted.push(...urls) });
  return { sprites, net, images, changes, evicted, c };
}
const need = (view, key = 'male', actions = ['stand']) => ({ kind: 'head', view, key, actions });
const manyHeads = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [1000 + i, null]));

test('W3 index is read on the first request that needs a View, never before (empty needs = 0 fetch)', async () => {
  const { sprites, net } = loader();
  assert.equal(sprites.indexState(), 'idle');
  sprites.request('paperdoll', []);
  await settle();
  assert.deepEqual(net.calls, [], 'no need, no index read');
  sprites.request('paperdoll', [need(900)]);
  await settle();
  assert.equal(sprites.indexState(), 'ready');
  assert.equal(net.calls.filter((url) => url === `${COSTUME_BASE}index.json`).length, 1);
});

test('W3 the same View is fetched once (two consumers, repeated requests); each needed action PNG once', async () => {
  const { sprites, net, images } = loader();
  sprites.request('paperdoll', [need(900, 'male', ['stand', 'walk'])]);
  sprites.request('selection', [need(900, 'male', ['stand'])]);
  await settle(10);
  sprites.request('paperdoll', [need(900, 'male', ['stand', 'walk'])]);
  await settle(10);
  const jsons = net.calls.filter((url) => url.endsWith('.json') && !url.endsWith('index.json'));
  assert.equal(jsons.length, 1, jsons.join());
  assert.equal(images.created.length, 2, images.created.map((image) => image.src).join());
  const view = headView(900, 2);
  assert.equal(sprites.peek('head', 900, 'male', 'stand').state, 'ready');
  assert.equal(sprites.peek('head', 900, 'male', 'sit').state, 'loading', 'an action nobody requested is not loaded');
  assert.equal(sprites.peek('head', 900, 'female', 'stand').state, 'loading');
  assert.ok(sprites.peek('head', 900, 'male', 'stand').src.startsWith(`${COSTUME_BASE}png/head-900-male-stand.`), view.layers.male.stand.src);
});

test('W3 peek is pure: no fetch, no Image, no LRU change, no pin change; src only when json and the action PNG are loaded', async () => {
  const { sprites, net, images } = loader({ routes: costumeRoutes({ head: { 900: null, 901: null } }) });
  sprites.request('paperdoll', [need(900)]);
  await settle(10);
  sprites.request('paperdoll', [need(901)]);
  await settle(10);
  const before = [net.calls.length, images.created.length, JSON.stringify(plain(sprites.stats().order))];
  for (let i = 0; i < 1000; i += 1) { sprites.peek('head', 900, 'male', 'stand'); sprites.peek('head', 902, 'male', 'walk'); }
  assert.deepEqual([net.calls.length, images.created.length, JSON.stringify(plain(sprites.stats().order))], before);
  assert.equal(sprites.peek('head', 902, 'male', 'stand').state, 'missing', 'not in the index');
});

test('W3 the 65th View evicts the least recently requested unpinned one; the evicted PNGs are reported', async () => {
  const { sprites, evicted } = loader({ routes: costumeRoutes({ head: manyHeads(65) }) });
  for (let i = 0; i < 65; i += 1) { sprites.request('ranking', [need(1000 + i)]); await settle(8); }
  assert.equal(sprites.stats().views, 64);
  assert.equal(sprites.peek('head', 1000, 'male', 'stand').state, 'loading', 'oldest evicted (not failed: it may load again on a request)');
  assert.equal(sprites.peek('head', 1064, 'male', 'stand').state, 'ready');
  assert.ok(evicted.some((url) => url.includes('head-1000-male-stand')), `evicted ${evicted}`);
});

test('W3 eviction order is "least recently requested": a View requested again outlives an older one', async () => {
  const { sprites } = loader({ routes: costumeRoutes({ head: manyHeads(3) }), options: { maxViews: 2 } });
  for (const view of [1000, 1001, 1000]) { sprites.request('ranking', [need(view)]); await settle(8); }
  sprites.request('ranking', [need(1002)]);
  await settle(8);
  assert.equal(sprites.peek('head', 1000, 'male', 'stand').state, 'ready', 'requested again: kept');
  assert.equal(sprites.peek('head', 1001, 'male', 'stand').state, 'loading', 'least recently requested: evicted');
  assert.deepEqual(plain(sprites.stats().order), ['head:1000', 'head:1002']);
});

test('W3 the byte cap evicts before 64 Views', async () => {
  const { sprites } = loader({ routes: costumeRoutes({ head: manyHeads(5) }), options: { maxBytes: 3 * 4096 } });
  for (let i = 0; i < 5; i += 1) { sprites.request('ranking', [need(1000 + i)]); await settle(8); }
  assert.ok(sprites.stats().bytes <= 3 * 4096, `${sprites.stats().bytes}`);
  assert.equal(sprites.stats().views, 3);
});

test('W3 pinned Views are never evicted; with the pins over the cap a new View is not loaded and logged once as failed', async () => {
  const { sprites, net } = loader({ routes: costumeRoutes({ head: manyHeads(4) }), options: { maxViews: 2 } });
  sprites.request('paperdoll', [need(1000), need(1001)]);
  await settle(10);
  sprites.request('ranking', [need(1002)]);
  await settle(10);
  assert.equal(sprites.peek('head', 1000, 'male', 'stand').state, 'ready');
  assert.equal(sprites.peek('head', 1001, 'male', 'stand').state, 'ready');
  assert.equal(sprites.peek('head', 1002, 'male', 'stand').state, 'missing', 'over the cap = load failure');
  const fetched = net.calls.length;
  sprites.request('ranking', [need(1002)]);
  await settle(10);
  assert.equal(net.calls.length, fetched, '0 automatic retry');
  assert.equal(plain(sprites.stats().failures).filter((key) => key.startsWith('head:1002')).length, 1);
  sprites.release('paperdoll');
  assert.equal(sprites.peek('head', 1000, 'male', 'stand').state, 'ready', 'release unpins, it does not drop the cache');
});

test('W3 at most 6 loads in flight', async () => {
  const routes = costumeRoutes({ head: manyHeads(10) });
  const net = createFetch(routes);
  const pending = [];
  const slowFetch = (url) => (url.endsWith('index.json') ? net.fetch(url) : new Promise((resolve) => pending.push(() => resolve(net.fetch(url)))));
  const images = createImage();
  const c = vm.createContext({ console: { debug() {}, log() {} }, setImmediate, Promise });
  vm.runInContext(read(FILE), c);
  const sprites = c.CostumeSprites.create({ fetch: slowFetch, Image: images.Image });
  sprites.request('ranking', Array.from({ length: 10 }, (_, i) => need(1000 + i)));
  await settle(10);
  assert.equal(pending.length, 6, 'in flight');
  assert.equal(sprites.stats().inFlight, 6);
  pending.splice(0, 1)[0]();
  await settle(10);
  assert.ok(pending.length <= 6 && sprites.stats().inFlight <= 6, `${sprites.stats().inFlight}`);
});

test('W3 a failed View json or PNG is never retried; the failure list keeps the newest 128', async () => {
  const routes = costumeRoutes({ head: manyHeads(130) });
  const { sprites, net } = loader({ routes: Object.fromEntries(Object.entries(routes).map(([url, body]) =>
    [url, url.endsWith('index.json') ? body : { status: 500, body: {} }])) });
  for (let i = 0; i < 130; i += 1) { sprites.request('ranking', [need(1000 + i)]); await settle(4); }
  const failures = plain(sprites.stats().failures);
  assert.equal(failures.length, 128);
  assert.ok(failures.includes('head:1129') && !failures.includes('head:1000'), 'newest kept');
  const fetched = net.calls.length;
  sprites.request('ranking', [need(1129)]);
  await settle(4);
  assert.equal(net.calls.length, fetched);
  assert.equal(sprites.peek('head', 1129, 'male', 'stand').state, 'missing');
});

test('W3 index 404 / network error / wrong schema -> absent for this page load, 0 re-reads', async () => {
  for (const [name, routes] of [['404', {}], ['error', { [`${COSTUME_BASE}index.json`]: new Error('net') }],
    ['schema', { [`${COSTUME_BASE}index.json`]: { schema: 'other', head: {} } }]]) {
    const { sprites, net } = loader({ routes });
    sprites.request('paperdoll', [need(900)]);
    await settle();
    assert.equal(sprites.indexState(), 'absent', name);
    sprites.request('paperdoll', [need(901)]);
    sprites.request('selection', [need(900)]);
    await settle();
    assert.equal(net.calls.length, 1, `${name}: ${net.calls}`);
    assert.equal(sprites.peek('head', 900, 'male', 'stand').state, 'absent');
  }
});

test('W3 a loaded action and the index becoming ready notify app.js once each, with the View key', async () => {
  const { sprites, changes } = loader();
  sprites.request('paperdoll', [need(900, 'male', ['stand'])]);
  await settle(10);
  assert.deepEqual(changes, [['index'], ['head:900']]);
});

test('W3 rv1 MINOR-1: an action entry without any sheet URL counts as settled, so the View still notifies', async () => {
  const view = headView(900, 2);
  view.layers.male.walk = { frameCounts: [1], anchors: [[]], delay: 100 }; // no src/backSrc/frontSrc
  const routes = costumeRoutes({ head: { 900: view } });
  const { sprites, changes } = loader({ routes });
  sprites.request('paperdoll', [need(900, 'male', ['stand', 'walk'])]);
  await settle(12);
  assert.deepEqual(changes, [['index'], ['head:900']]);
  assert.equal(sprites.peek('head', 900, 'male', 'walk').state, 'missing');
});

test('W3 rv1 MINOR-3: a View evicted while queued and requested again is fetched once (stale queue entries are dropped)', async () => {
  const routes = costumeRoutes({ head: manyHeads(2) });
  const net = createFetch(routes);
  const held = [];
  const slowFetch = (url) => (url.endsWith('index.json') ? net.fetch(url) : new Promise((resolve) => held.push(() => resolve(net.fetch(url)))));
  const images = createImage();
  const c = vm.createContext({ console: { debug() {}, log() {} }, setImmediate, Promise });
  vm.runInContext(read(FILE), c);
  const sprites = c.CostumeSprites.create({ fetch: slowFetch, Image: images.Image, maxViews: 1, maxInFlight: 1 });
  for (const view of [1000, 1001, 1000, 1001]) { sprites.request('ranking', [need(view)]); await settle(6); }
  for (let i = 0; i < 10 && held.length; i += 1) { held.splice(0).forEach((go) => go()); await settle(8); }
  const jsons = net.calls.filter((url) => url.includes('/head/1001.'));
  assert.equal(jsons.length, 1, `View 1001 json fetched ${jsons.length} times`);
  assert.equal(sprites.peek('head', 1001, 'male', 'stand').state, 'ready');
});

test('W3 static: costume-sprites.js has no interval and no self-rescheduling timer (rule 1)', () => {
  const source = read(FILE).replace(/\/\/.*$/gm, '');
  for (const word of ['setInterval', 'setTimeout', 'requestAnimationFrame', 'EventSource', '/api/']) assert.ok(!source.includes(word), word);
});

// ---- real app path -------------------------------------------------------------------------------------------------
const CATALOG = { 2234: 17, 20516: 900, 20517: 901 };
const MANIFEST = showcaseManifest({ headTop: { 2234: true } });
async function appRig() {
  const rig = createPaperdollApp({ routes: costumeRoutes({ head: { 900: null, 901: null } }), manifest: MANIFEST, catalog: CATALOG });
  await rig.ready();
  rig.c.applyStateBody({ character: { charId: 7, name: 'T', classId: 0, sex: 'M', hair: 1, hairColor: 0 }, derived: {}, inventory: [], equipment: [] });
  return rig;
}
const paperdollWrites = (rig) => [...rig.dom.writes.bySelector].filter(([selector]) => selector.startsWith('#paperdoll')).reduce((sum, [, n]) => sum + n, 0);

test('W3 app: on the AFK page 10 deltas (look changes included) and 10 frames -> 0 costume fetch, 0 doll DOM writes', async () => {
  const rig = await appRig();
  rig.full({ lk: [900, 0, 0, 0], equip: [[1024, 20516, 0]] });
  for (let i = 0; i < 10; i += 1) rig.delta(i % 2 ? { hp: [9 - (i % 3), 10] } : { lk: [i % 4 ? 900 : 901, 0, 0, 0] });
  await settle(10);
  for (let t = 1; t <= 10; t += 1) rig.frame(t * 16);
  await settle(10);
  assert.deepEqual(rig.costumeFetches(), []);
  assert.equal(rig.costumeImages().length, 0);
  assert.equal(paperdollWrites(rig), 0, 'renderCharacterShowcase wrote the hidden equipment page');
  assert.equal(rig.counters.rigLoads, 0, 'no preload while the equipment page is hidden');
});

test('W3 app: switching to the equipment page requests once and fetches only the Views in use; back on AFK a look push fetches 0', async () => {
  const rig = await appRig();
  rig.full({ lk: [900, 0, 0, 0], equip: [[1024, 20516, 0]] });
  await settle();
  const requests = [];
  const sprites = rig.c.CostumeSprites;
  assert.ok(sprites, 'ANCHOR:CostumeSprites');
  const realRequest = sprites.request;
  rig.c.CostumeSprites = { ...sprites, request: (consumer, needs) => { requests.push([consumer, plain(needs)]); return realRequest(consumer, needs); } };
  rig.click('equipment');
  await settle(12);
  assert.equal(requests.filter(([consumer]) => consumer === 'paperdoll').length, 1, JSON.stringify(requests));
  assert.deepEqual(rig.costumeFetches().map((url) => url.replace(/\.[0-9a-f]{16}\./, '.')), [`${COSTUME_BASE}index.json`, `${COSTUME_BASE}head/900.json`]);
  rig.click('hunt');
  const fetched = rig.costumeFetches().length;
  rig.delta({ lk: [901, 0, 0, 0], equip: [[1024, 20517, 0]] });
  await settle(10);
  assert.equal(rig.costumeFetches().length, fetched, 'hidden page: no fetch for the new View');
});

test('W3 app: the resolver run 1,000 times (one rAF each) fetches 0, creates 0 Image and leaves the LRU order alone', async () => {
  const rig = await appRig();
  rig.full({ lk: [900, 0, 0, 0], equip: [[1024, 20516, 0]] });
  rig.click('equipment');
  await settle(12);
  const before = [rig.net.calls.length, rig.images.created.length, JSON.stringify(plain(rig.c.CostumeSprites.stats().order))];
  const input = rig.c.RoPaperdollFit.paperdollInput(rig.c.lastState);
  for (let i = 0; i < 1000; i += 1) rig.c.roAssetResolver.resolvePaperDoll(input, MANIFEST);
  for (let t = 1; t <= 50; t += 1) rig.frame(t * 16);
  assert.deepEqual([rig.net.calls.length, rig.images.created.length, JSON.stringify(plain(rig.c.CostumeSprites.stats().order))], before);
});

test('W3 static: the resolver and both rAF loops never request(, fetch( or new Image', () => {
  const resolver = read('ops/ro-stack/dashboard/ro-asset-resolver.js').replace(/\/\/.*$/gm, '');
  const app = read('ops/ro-stack/dashboard/app.js');
  const loops = [...app.matchAll(/const animate = \(now\) => \{[^]*?\n {2}\};/g)].map((match) => match[0]);
  assert.equal(loops.length, 2, 'ANCHOR:two rAF loops');
  const body = resolver.slice(resolver.indexOf('function resolvePaperDoll'));
  for (const [name, text] of [['resolver', body], ['showcase rAF', loops[0]], ['ranking rAF', loops[1]]])
    for (const word of ['request(', 'fetch(', 'new Image']) assert.ok(!text.includes(word), `${name}: ${word}`);
  assert.ok(loops[0].includes('equipmentPageShown()'), 'the showcase rAF skips the frame while the equipment page is hidden');
  assert.ok(appStatement('showcasePreloads'), 'ANCHOR:showcasePreloads');
  assert.match(app, /evicted: \(urls\) => \{[^}]*showcasePreloads\.delete/, 'showcasePreloads follows the costume LRU');
});
