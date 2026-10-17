// G8L-211 W-LOOK W2 (DESIGN g211-costume-paperdoll v5 §3.2.2, §6.2 F1-F10): the real browser resolver
// (ro-asset-resolver.js resolvePaperDoll) draws the shown look like the original client: state A (no look, or the
// costume index not ready) = today's drawing; state B per layer: v=0 nothing, the costume View, the same View in the
// showcase manifest, the same View stored as the worn normal item, else nothing (logged once). The costume loader is a
// fake whose peek() answers what the test says; the resolver only peeks (a request/fetch/Image from it is a failure).
import assert from 'node:assert/strict';
import test from 'node:test';
import { COSTUME_BASE, costumeAction, plain, read, resolverContext, showcaseManifest, worn } from './lib/look-fixtures.mjs';

// Fake loader: index state + per (kind:view:key:action) answer. Every other entry point throws (the resolver must not load).
function fakeLoader({ index = 'ready', views = {} } = {}) {
  const peeks = [];
  const loader = {
    indexState: () => index,
    peek(kind, view, key, action) {
      peeks.push([kind, view, key, action]);
      if (index !== 'ready') return { state: 'absent' };
      const entry = views[`${kind}:${view}`];
      if (!entry) return { state: 'missing' };
      if (entry === 'loading' || entry === 'failed') return { state: entry === 'failed' ? 'missing' : 'loading' };
      const asset = entry[key]?.[action];
      return asset ? { state: 'ready', src: asset.src, asset } : { state: 'missing' };
    },
    request() { throw new Error('RESOLVER_REQUESTED'); },
    release() { throw new Error('RESOLVER_RELEASED'); },
  };
  return { loader, peeks, set: (key, value) => { views[key] = value; }, setIndex: (value) => { index = value; } };
}
const costumeLayer = (name, n) => Object.fromEntries(['stand', 'walk', 'sit', 'attack'].map((action, i) => [action, costumeAction(`${name}-${action}`, n * 10 + i)]));
const headEntry = (view) => ({ male: costumeLayer(`head-${view}-male`, view), female: costumeLayer(`head-${view}-female`, view + 1) });

// Items (catalog itemId -> View): 2234 normal head top View 17; 5001 normal head mid View 30; 20516 costume head top View 900;
// 20600 costume top+mid View 901; 2501 normal garment View 0 (no View); 20700 costume garment View 23.
const CATALOG = { 2234: 17, 5001: 30, 20516: 900, 20600: 901, 2501: 0, 20700: 23 };
const MANIFEST = showcaseManifest({ byView: { 5: 'headMid' }, headTop: { 2234: true }, headMid: { 5001: true }, garment: { 2501: true } });
const CHARACTER = { charId: 7, classId: 0, sex: 'M', hair: 1, hairColor: 0 };
const normalTop = worn(2234, 256), normalMid = worn(5001, 512), normalGarment = worn(2501, 4);
const costumeTop = worn(20516, 1024), costumeTopMid = worn(20600, 1024 | 2048), costumeGarment = worn(20700, 8192);
const look = (top = 0, mid = 0, low = 0, robe = 0) => ({ top, mid, low, robe });

async function resolve({ equipment = [], lookValue, loader = fakeLoader().loader, catalog = CATALOG }) {
  const { resolver } = resolverContext({ catalog, costume: loader });
  await resolver.load();
  const character = lookValue === undefined ? CHARACTER : { ...CHARACTER, look: lookValue };
  const result = resolver.resolvePaperDoll({ character, equipment }, MANIFEST);
  return { result, layers: result.layers, resolver };
}
const src = (layer, action = 'stand') => layer?.[action]?.src ?? layer?.[action]?.frontSrc ?? null;
const showcase = (name, action = 'stand') => `/ro/client/showcase/${name}-male-${action}.png`;
const costumeSrcs = (layers) => JSON.stringify(plain(layers)).match(/\/ro\/client\/costume\/[^"]+/g) ?? [];

test('W2 state A (no look): today\'s drawing; garment stays empty', async () => {
  const { layers } = await resolve({ equipment: [normalTop, costumeTop] });
  assert.equal(src(layers.headTop), showcase('top-2234'));
  assert.equal(layers.garment, null);
});

test('F1 index ready without v, costume head top worn, look.top a showcase View -> drawn from headgearByView (slot not checked)', async () => {
  const { layers } = await resolve({ equipment: [worn(20516, 1024)], lookValue: look(5) });
  assert.equal(src(layers.headTop), showcase('byview-5'), 'costume bit 1024 is drawn through look, not the 256 bit');
});

test('F2 index ready without v; costume top View v + normal top A (View A != v) -> head top blank, missing v logged once', async () => {
  const { layers, resolver } = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(900) });
  assert.equal(layers.headTop, null, 'no fallback to the other item under the costume');
  resolver.resolvePaperDoll({ character: { ...CHARACTER, look: look(900) }, equipment: [normalTop, costumeTop] }, MANIFEST);
  const missing = plain(resolver.costumeMissing());
  assert.deepEqual(missing.filter((key) => key === 'head:900'), ['head:900'], `missing ${missing}`);
});

test('F3 multi-position costume (1024|2048) without art, normal top A and mid B, look [V,0,..] -> top and mid blank', async () => {
  const { layers } = await resolve({ equipment: [normalTop, normalMid, costumeTopMid], lookValue: look(901, 0) });
  assert.equal(layers.headTop, null, 'top');
  assert.equal(layers.headMid, null, 'mid (v=0: covered by the multi-position costume)');
});

test('F4 robe 0 (20515 halo kind) with a drawable normal garment -> garment blank', async () => {
  const { layers } = await resolve({ equipment: [normalGarment], lookValue: look(0, 0, 0, 0) });
  assert.equal(layers.garment, null);
});

test('F5 index has v, View still loading -> head top = A (today); loaded -> the costume art; no costume URL while loading', async () => {
  const fake = fakeLoader({ views: { 'head:900': 'loading' } });
  const loading = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(900), loader: fake.loader });
  assert.equal(src(loading.layers.headTop), showcase('top-2234'), 'placeholder = state A');
  assert.deepEqual(costumeSrcs(loading.layers), [], 'a loading View never reaches the DOM');
  fake.set('head:900', headEntry(900));
  const ready = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(900), loader: fake.loader });
  assert.equal(src(ready.layers.headTop), headEntry(900).male.stand.src);
});

test('F5b one action still loading -> that action of the layer = state A, the loaded ones = costume', async () => {
  const entry = headEntry(900);
  const partial = { male: { stand: entry.male.stand } }; // walk/sit/attack PNGs not loaded yet: peek -> missing for the action
  const fake = fakeLoader({ views: { 'head:900': partial } });
  fake.loader.peek = ((peek) => (kind, view, key, action) => (action === 'stand' ? peek(kind, view, key, action) : { state: 'loading' }))(fake.loader.peek);
  const { layers } = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(900), loader: fake.loader });
  assert.equal(src(layers.headTop, 'stand'), entry.male.stand.src);
  assert.equal(src(layers.headTop, 'walk'), showcase('top-2234', 'walk'));
});

test('F6 index has v and it is loaded -> the costume art', async () => {
  const fake = fakeLoader({ views: { 'head:900': headEntry(900) } });
  const { layers } = await resolve({ equipment: [costumeTop], lookValue: look(900), loader: fake.loader });
  assert.equal(src(layers.headTop), headEntry(900).male.stand.src);
  assert.equal(src(layers.head), headEntry(900).male.stand.src, 'head mirrors headTop');
});

test('F7 nothing worn, look all 0 -> the 4 layers blank, nothing logged', async () => {
  const { layers, resolver } = await resolve({ equipment: [], lookValue: look() });
  for (const name of ['headTop', 'headMid', 'headLow', 'garment']) assert.equal(layers[name], null, name);
  assert.deepEqual(plain(resolver.costumeMissing()), []);
});

test('F8 costume index 404 (absent), look present, costume + normal top A -> head top = A (state A = today)', async () => {
  const { layers } = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(900), loader: fakeLoader({ index: 'absent' }).loader });
  assert.equal(src(layers.headTop), showcase('top-2234'));
});

test('F9 only normal top A (no costume), A\'s View unknown, look.top = A\'s View, not in index nor manifest -> A (step 3 b)', async () => {
  const { layers } = await resolve({ equipment: [normalTop], lookValue: look(17), catalog: { ...CATALOG, 2234: undefined } });
  assert.equal(src(layers.headTop), showcase('top-2234'));
});

test('F10 nocostume map: costume (View 900 known) + normal A, look.top = A\'s View -> A (step 3 a / c)', async () => {
  const { layers } = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(17) });
  assert.equal(src(layers.headTop), showcase('top-2234'));
  const unknownA = await resolve({ equipment: [normalTop, costumeTop], lookValue: look(17), catalog: { ...CATALOG, 2234: undefined } });
  assert.equal(src(unknownA.layers.headTop), showcase('top-2234'), 'step 3 c: the costume item shows another View');
});

test('W2 look.robe -> garment layer from the costume robe View (job-sex key); robe has no showcase-manifest step', async () => {
  const robe = { 'novice-male': costumeLayer('robe-23-novice-male', 23) };
  const fake = fakeLoader({ views: { 'robe:23': robe } });
  const { layers } = await resolve({ equipment: [costumeGarment], lookValue: look(0, 0, 0, 23), loader: fake.loader });
  assert.notEqual(layers.garment, null, 'garment is no longer hard-wired to null');
  assert.equal(src(layers.garment), robe['novice-male'].stand.src);
  assert.ok(fake.peeks.some(([kind, view, key]) => kind === 'robe' && view === 23 && key === 'novice-male'), JSON.stringify(fake.peeks));
  const missing = await resolve({ equipment: [costumeGarment], lookValue: look(0, 0, 0, 24), loader: fake.loader });
  assert.equal(missing.layers.garment, null, 'robe View without art: blank');
});

test('W2 costumeNeeds: the non-zero look cells as loader needs (head by sex, robe by job-sex)', async () => {
  const { resolver } = resolverContext({ costume: fakeLoader().loader });
  assert.equal(typeof resolver.costumeNeeds, 'function', 'roAssetResolver.costumeNeeds');
  const needs = plain(resolver.costumeNeeds({ character: { ...CHARACTER, sex: 'F', look: look(900, 0, 33, 23) }, equipment: [] }, ['stand', 'walk']));
  assert.deepEqual(needs, [
    { kind: 'head', view: 900, key: 'female', actions: ['stand', 'walk'] },
    { kind: 'head', view: 33, key: 'female', actions: ['stand', 'walk'] },
    { kind: 'robe', view: 23, key: 'novice-female', actions: ['stand', 'walk'] },
  ]);
  assert.deepEqual(plain(resolver.costumeNeeds({ character: CHARACTER, equipment: [] }, ['stand'])), [], 'no look: no need');
});

test('W2 static: the resolver only peeks (no request(, fetch( of costume files, new Image)', () => {
  const source = read('ops/ro-stack/dashboard/ro-asset-resolver.js').replace(/\/\/.*$/gm, '');
  const paperDoll = source.slice(source.indexOf('function resolvePaperDoll'));
  assert.ok(paperDoll.includes('.peek('), 'ANCHOR:peek');
  for (const word of ['request(', 'new Image', COSTUME_BASE]) assert.ok(!paperDoll.includes(word), word);
});
