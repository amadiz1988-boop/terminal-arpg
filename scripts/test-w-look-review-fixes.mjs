// G8L-211 PR #283: rv-283's six regressions, using the real loader and app functions, no runtime or private art.
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { COSTUME_BASE, costumeRoutes, createFetch, createImage, headView, plain, read, settle, showcaseManifest } from './lib/look-fixtures.mjs';
import { createPaperdollApp } from './lib/paperdoll-app-rig.mjs';

const FILE = 'ops/ro-stack/dashboard/costume-sprites.js';
const need = (view, actions = ['stand']) => ({ kind: 'head', view, key: 'male', actions });
const heads = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [1000 + i, null]));
function rig(routes, options = {}, fetchOverride) {
  const net = createFetch(routes), images = createImage(), changes = [], logs = [];
  const c = vm.createContext({ console: { debug() {} }, Promise });
  vm.runInContext(read(FILE), c);
  const sprites = c.CostumeSprites.create({ fetch: fetchOverride ?? net.fetch, Image: images.Image,
    log: (code, detail) => logs.push([code, plain(detail)]), ...options });
  sprites.setListener({ changed: (keys) => changes.push(plain(keys)) });
  return { sprites, changes, logs, net, images };
}

test('rv283 M1: 1,000 switches with six held loads keep the default queue bounded before slots free', async () => {
  const routes = costumeRoutes({ head: heads(65) });
  const net = createFetch(routes);
  const r = rig(routes, {}, (url) => url.endsWith('index.json') ? net.fetch(url) : new Promise(() => {}));
  r.sprites.request('ranking', [need(1000)]);
  await settle();
  for (let i = 1; i < 1000; i += 1) r.sprites.request('ranking', [need(1000 + i % 65)]);
  await settle();
  const stats = plain(r.sprites.stats());
  console.log('rv283 held-load measurement', JSON.stringify(stats));
  assert.equal(stats.inFlight, 6);
  assert.ok(stats.views <= 64);
  assert.ok(stats.queued <= 64, `stale queued entries retained: ${stats.queued}`);
  assert.ok(stats.dropped > 0, 'dropped work must have a counter');
  assert.ok(r.logs.some(([code, detail]) => code === 'COSTUME_QUEUE_DROPPED' && detail.lost === true));
});

test('rv283 M1 eviction: obsolete work is removed immediately, before the queue cap is reached', async () => {
  const routes = costumeRoutes({ head: heads(2) }), net = createFetch(routes);
  const r = rig(routes, { maxViews: 1, maxInFlight: 1 }, (url) => url.endsWith('index.json') ? net.fetch(url) : new Promise(() => {}));
  r.sprites.request('ranking', [need(1000)]);
  await settle();
  for (let i = 1; i <= 100; i += 1) r.sprites.request('ranking', [need(1000 + i % 2)]);
  assert.equal(r.sprites.stats().queued, 1);
  assert.equal(r.sprites.stats().dropped, 99);
});

test('rv283 M1: hard queue cap drops oldest queued View, records loss and notifies; newest work drains', async () => {
  const routes = costumeRoutes({ head: heads(6) });
  const net = createFetch(routes), held = [];
  const r = rig(routes, { maxQueued: 2, maxInFlight: 1 }, (url) => url.endsWith('index.json')
    ? net.fetch(url) : new Promise((resolve) => held.push(() => resolve(net.fetch(url)))));
  r.sprites.request('ranking', [need(1000)]);
  await settle();
  for (let i = 1; i < 6; i += 1) {
    r.sprites.request('ranking', [need(1000 + i)]);
    assert.ok(r.sprites.stats().queued <= 2, `queue=${r.sprites.stats().queued}`);
  }
  assert.equal(r.sprites.peek('head', 1001, 'male', 'stand').state, 'missing');
  assert.ok(r.changes.some((keys) => keys.includes('head:1001')));
  assert.ok(r.logs.some(([code, d]) => code === 'COSTUME_QUEUE_DROPPED' && d.reason === 'QUEUE_LIMIT' && d.lost));
  for (let i = 0; i < 12 && held.length; i += 1) { held.splice(0).forEach((go) => go()); await settle(10); }
  assert.equal(r.sprites.peek('head', 1005, 'male', 'stand').state, 'ready');
  assert.ok(!net.calls.some((url) => url.includes('/head/1001.')), 'discarded JSON must not fetch');
});

test('rv283 M1: PNG fanout also obeys the hard queue cap and closes the rejected View once', async () => {
  const view = headView(900, 1);
  const r = rig(costumeRoutes({ head: { 900: view } }), { maxQueued: 2, maxInFlight: 1 });
  r.sprites.request('paperdoll', [need(900, ['stand', 'walk', 'sit', 'attack'])]);
  await settle(15);
  assert.ok(r.sprites.stats().queued <= 2);
  assert.ok(r.sprites.stats().dropped > 0);
  assert.equal(r.sprites.peek('head', 900, 'male', 'stand').state, 'missing');
  assert.deepEqual(r.changes, [['index'], ['head:900']]);
  assert.equal(r.sprites.stats().inFlight, 0);
});

for (const mode of ['404', 'schema', 'bytes']) {
  test(`rv283 M2: terminal View ${mode} notifies once, becomes missing and never retries`, async () => {
    const routes = costumeRoutes({ head: { 900: null } });
    const url = Object.keys(routes).find((key) => !key.endsWith('index.json'));
    if (mode === '404') routes[url] = { status: 404, body: {} };
    if (mode === 'schema') routes[url] = { ...headView(900, 1), schema: 'bad' };
    const r = rig(routes, mode === 'bytes' ? { maxBytes: 1 } : {});
    r.sprites.request('paperdoll', [need(900)]);
    await settle(12);
    assert.equal(r.sprites.peek('head', 900, 'male', 'stand').state, 'missing');
    assert.deepEqual(r.changes, [['index'], ['head:900']]);
    const calls = r.net.calls.length;
    r.sprites.request('paperdoll', [need(900)]);
    await settle();
    assert.equal(r.net.calls.length, calls);
    assert.deepEqual(r.changes, [['index'], ['head:900']]);
  });
}

test('rv283 m1: old evicted JSON rejection cannot poison a replacement ready View or notify it again', async () => {
  const routes = costumeRoutes({ head: heads(2) });
  const net = createFetch(routes);
  let rejectOld, first = true;
  const r = rig(routes, { maxViews: 1, maxInFlight: 2 }, (url) => {
    if (first && url.includes('/head/1000.')) { first = false; return new Promise((resolve, reject) => { rejectOld = reject; }); }
    return net.fetch(url);
  });
  for (const view of [1000, 1001, 1000]) { r.sprites.request('ranking', [need(view)]); await settle(12); }
  assert.equal(r.sprites.peek('head', 1000, 'male', 'stand').state, 'ready');
  const changes = JSON.stringify(r.changes);
  rejectOld(new Error('old request'));
  await settle(10);
  assert.equal(r.sprites.peek('head', 1000, 'male', 'stand').state, 'ready');
  assert.ok(!r.sprites.stats().failures.includes('head:1000'));
  assert.equal(JSON.stringify(r.changes), changes);
});

const manifest = () => showcaseManifest({ headTop: { 2234: true } });
async function appRig(routes, options = {}) {
  const r = createPaperdollApp({ routes, manifest: manifest(), catalog: { 2234: 17, 20516: 900 } });
  await r.ready();
  if (Object.keys(options).length) {
    r.c.CostumeSprites = r.c.CostumeSprites.create({ fetch: r.net.fetch, Image: r.images.Image, ...options });
    r.c.setupCostumeSprites();
  }
  r.c.applyStateBody({ character: { charId: 7, name: 'fixture', classId: 0, sex: 'M', hair: 1, hairColor: 0 },
    derived: {}, inventory: [], equipment: [] });
  return r;
}

for (const mode of ['404', 'schema', 'bytes']) {
  test(`rv283 M2 app: ${mode} closes placeholder without another push, render or API read`, async () => {
    const routes = costumeRoutes({ head: { 900: null } });
    const url = Object.keys(routes).find((key) => !key.endsWith('index.json'));
    if (mode === '404') routes[url] = { status: 404, body: {} };
    if (mode === 'schema') routes[url].schema = 'bad';
    const r = await appRig(routes, mode === 'bytes' ? { maxBytes: 1 } : {});
    r.full({ lk: [900, 0, 0, 0], equip: [[256, 2234, 0], [1024, 20516, 0]] });
    r.click('equipment');
    await settle(24);
    // Official same-View fallback: View 900 has no legacy image, not the unrelated normal View 17.
    assert.equal(r.layer('paperdollHeadFrontLayer'), '');
    assert.equal(r.layer('paperdollHeadBackLayer'), '');
    assert.equal(r.c.characterShowcase.assetsReady, true);
    assert.ok(r.net.calls.every((path) => !path.startsWith('/api/')));
  });
}

test('rv283 M2 app: failed costume View falls back to the matching normal equipment image', async () => {
  const routes = costumeRoutes({ head: { 17: null } });
  const url = Object.keys(routes).find((key) => !key.endsWith('index.json'));
  routes[url] = { status: 404, body: {} };
  const r = await appRig(routes);
  r.full({ lk: [17, 0, 0, 0], equip: [[256, 2234, 0], [1024, 20516, 0]] });
  r.click('equipment');
  await settle(24);
  assert.match(r.layer('paperdollHeadFrontLayer'), /top-2234/);
});

test('rv283 m2: single-src head layers paint only the front in the doll and selection painter', async () => {
  const r = await appRig(costumeRoutes({ head: { 900: null } }));
  r.full({ lk: [900, 900, 900, 0], equip: [[1024, 20516, 0]] });
  r.click('equipment');
  await settle(24);
  for (const name of ['Head', 'HeadMid', 'HeadLow']) {
    assert.equal(r.layer(`paperdoll${name}BackLayer`), '', name);
    assert.match(r.layer(`paperdoll${name}FrontLayer`), /costume/);
  }
  const card = r.dom.$('#fixture-selection');
  const entry = { classId: 0, appearance: { sex: 'M', hair: 1, look: { top: 900, mid: 900, low: 900, robe: 0 } }, equipment: [] };
  r.c.paintRankingCharacter(card, entry, 'stand', 0);
  for (const name of ['head', 'head-mid', 'head-low']) {
    assert.equal(card.querySelector(`.ranking-${name}-back-layer`).style.backgroundImage, '', name);
    assert.match(card.querySelector(`.ranking-${name}-front-layer`).style.backgroundImage, /costume/);
  }
});

test('rv283 m3: the existing showcase DOM regression assertion accepts garment layers without private art', () => {
  const source = read('scripts/test-character-showcase.mjs');
  const start = source.indexOf('assert.match(html, /id="paperdollHairBackLayer"/);');
  const end = source.indexOf('assert.equal((html.match(/data-showcase-action=', start);
  assert.ok(start >= 0 && end > start, 'ANCHOR:showcase DOM assertions');
  vm.runInNewContext(source.slice(start, end), { assert, html: read('ops/ro-stack/dashboard/index.html') });
  assert.match(source.slice(start, end), /paperdollGarmentBackLayer/);
  assert.match(source.slice(start, end), /paperdollGarmentFrontLayer/);
});

test('rv283 m4: sync probe setup preloads an explicit input from isolated lastState, not removed copies', async () => {
  const source = read('scripts/probe-ro-paperdoll-sync.mjs');
  const setup = source.match(/    async function setup\([^]*?\n    }/)[0];
  const r = await appRig({});
  const before = plain(r.c.lastState);
  vm.runInContext(`${setup}; globalThis.probeSetup = setup;`, r.c);
  assert.equal(await r.c.probeSetup(1, 'M', 465), true);
  assert.equal(r.c.lastState.character.classId, 1);
  assert.equal(r.c.lastState.equipment[0].viewId, 465);
  assert.equal(r.c.characterShowcase.character, undefined);
  assert.equal(r.c.characterShowcase.equipment, undefined);
  assert.notDeepEqual(plain(r.c.lastState), before);
  assert.ok(!/currentShowcaseLayers\(\)/.test(source));
  assert.ok(!/preloadCharacterShowcase\(\)/.test(source));
});
