// G8L-211 #577: while the eye is open, sight is where an entity is; the minimap's observed flag and monster list are not.
// Expected places are hand arithmetic: the eye's window centre plus 35 px per cell (RBL SpriteRenderer.js:88-89), feet at 18 x ZM 2 = 36 px (test-g211-damage-eye header).
// The kept position follows Renderer/Effects/Damage.js:346 (keeps its entity) and is freed on a new map (MapRenderer.js:194,239).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { CLOSED_VIEW, createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import { customData, mountFx, settled, sprite } from './lib/odin-fx-fixture.mjs';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
const { fixture } = fixtureModule.exports;

const SELF = { id: 10, x: 100, y: 100 }, MOB = { id: 20, x: 103, y: 102 };
const sightView = (entities = [SELF, MOB], extra = {}) => ({ map: 'prt_fild08', selfId: 10, entities, units: [], blocked: false, ...extra });
const PRODUCTION = { observed: () => false, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] }) };
function page(extra = {}) {
  const p = fixture();
  Object.assign(globalThis, p.globals);
  p.document.removeEventListener = (key, callback) => { if (p.listeners.get(key) === callback) p.listeners.delete(key); };
  p.button.removeEventListener = (key, callback) => p.button.listeners.set(key, (p.button.listeners.get(key) ?? []).filter(f => f !== callback));
  const eye = globalThis.roOdinEye.mount({ ...p.options, selfId: () => 10, ...PRODUCTION, ...extra });
  eye.open(false); p.step();
  return { ...p, eye, win: eye.field().win };
}
function near(actual, x, y, label) {
  assert.ok(actual, `${label}: must project`);
  assert.ok(Math.abs(actual.x - x) < 1e-9 && Math.abs(actual.y - y) < 1e-9, `${label}: (${actual.x},${actual.y}) != (${x},${y})`);
}
function numbers(p, hits = [20]) {
  const view = createDamageFxView({ document: p.document, now: () => 5000, requestFrame: () => {}, eyeLayer: p.eye.damageLayer,
    project: p.eye.projectDamage, layers: () => ({ log: false, eye: true }) });
  for (const entity of hits) view.onCue({ kind: 'hit', entity, damage: 246, t: 5000, facts: { s: 10, t: entity, tk: 'mob' } });
  return { view, nodes: Array.from(p.eye.damageLayer().children), render() { view.render(5000); } };
}

test('production condition: observed false and no monster list, the sight entity places the anchor at 35 px per cell', () => {
  const p = page({ sight: () => sightView() }), { win } = p;
  near(p.eye.projectDamage(20, [0, 0, 0]), win.x + 3 * 35, win.y + 36 - 2 * 35, 'monster');
  near(p.eye.projectDamage(10, [0, 0, 0]), win.x, win.y + 36, 'self');
  near(p.eye.projectDamage(20, [1, 2, 3]), win.x + 3 * 35 + 12, win.y + 36 - 2 * 35 - 5 * 12, 'world offsets stay on the number scale');
  p.eye.destroy();
});
test('production condition: a hit number is placed through the real damage view', () => {
  const p = page({ sight: () => sightView() }), n = numbers(p), [node] = n.nodes;
  n.render();
  assert.equal(node.style.visibility, '', 'painted, not hidden');
  p.eye.destroy();
});
test('self and the entity share sight as their base even when the minimap disagrees', () => {
  const p = page({ sight: () => sightView([{ id: 10, x: 50, y: 60 }, { id: 20, x: 51, y: 59 }]), position: () => ({ x: 100, y: 100 }), selfId: () => null,
    observed: () => true, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 140, y: 140 }], players: [] }) });
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 35, p.win.y + 36 + 35, 'sight first, then self from the same view');
  near(p.eye.projectDamage(10, [0, 0, 0]), p.win.x, p.win.y + 36, 'self entity found through sight without a selfId');
  p.eye.destroy();
});
test('an entity sight does not hold falls to the old path unchanged', () => {
  const p = page({ sight: () => sightView([SELF]), observed: () => true,
    live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 103, y: 101 }], players: [{ id: 30, x: 98, y: 102 }] }) });
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 36, p.win.y + 36 - 12, 'monster list at the old 12 px per cell');
  near(p.eye.projectDamage(30, [0, 0, 0]), p.win.x - 24, p.win.y + 36 - 24, 'player list');
  assert.equal(p.eye.projectDamage(77, [0, 0, 0]), null, 'an unknown id is never guessed');
  p.eye.destroy();
});
test('old condition, no sight option: observed true, monsters present, same anchors, keys and hold as before', () => {
  const keys = [], tracks = new Map([['self', { x: 101, y: 101 }], ['monster:20', { x: 105, y: 104 }]]);
  const p = page({ observed: () => true, live: () => ({ map: 'm', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 103, y: 101 }], players: [] }),
    position: key => { keys.push(key); return tracks.get(key) ?? null; } });
  keys.length = 0;
  const anchor = p.eye.projectDamage(20, [1, 1, 1]);
  near(anchor, p.win.x + 5 * 12, p.win.y + 36 - 5 * 12, 'tracked position at 12 px per cell');
  assert.deepEqual({ ...anchor.held }, { x: 105, y: 104, map: 'm' });
  assert.deepEqual(keys, ['self', 'monster:20']);
  near(p.eye.projectDamage(anchor.held, [0, 0, 0]), p.win.x + 4 * 12, p.win.y + 36 - 3 * 12, 'a kept position projects again');
  const off = page({ observed: () => false, live: () => ({ map: 'm', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 103, y: 101 }], players: [] }) });
  assert.equal(off.eye.projectDamage(20, [0, 0, 0]), null, 'the old path still honours observed for a bare id');
  p.eye.destroy(); off.eye.destroy();
});
test('a kept position outlives the entity and scrolls with the sight self, observed false throughout', () => {
  let view = sightView();
  const p = page({ sight: () => view }), n = numbers(p), [node] = n.nodes;
  n.render();
  assert.equal(node.style.visibility, '');
  const left = parseFloat(node.style.left);
  view = sightView([{ id: 10, x: 101, y: 100 }]); p.step();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'a bare id is not guessed once it left');
  n.render();
  assert.equal(node.style.visibility, '', 'not cut short');
  assert.ok(Math.abs(parseFloat(node.style.left) - (left - 35)) < 1e-9, `one cell east scrolls 35 px: ${node.style.left} from ${left}`);
  p.eye.destroy();
});
test('a blocked lane keeps a kept position on its last self; only a new map frees it', () => {
  let view = sightView();
  const p = page({ sight: () => view }), held = p.eye.projectDamage(20, [0, 0, 0]).held;
  near(p.eye.projectDamage(held, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 70, 'kept');
  view = sightView([], { blocked: true }); p.step();
  near(p.eye.projectDamage(held, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 70, 'blocked: the map is unchanged and the base is awaited');
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'blocked: no entity to look up');
  view = sightView([SELF, MOB], { map: 'geffen' }); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'Damage.free on a new map');
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 70, 'the new map places its own entities');
  view = sightView(); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'coming back does not revive a freed number');
  p.eye.destroy();
});
test('the sight map is the one compared for a sight hold: live.map moving first does not free it, an old-path hold still follows live.map', () => {
  let map = 'a';
  const p = page({ sight: () => sightView(), observed: () => true, live: () => ({ map, playerX: 100, playerY: 100, monsters: [{ id: 21, x: 101, y: 100 }], players: [] }) });
  const sightHold = p.eye.projectDamage(20, [0, 0, 0]).held, oldHold = p.eye.projectDamage(21, [0, 0, 0]).held;
  map = 'b'; p.step(); // state arrives at once; the sight base waits for its 300 ms presentation delay (rift-core createTimeline)
  assert.ok(p.eye.projectDamage(sightHold, [0, 0, 0]), 'painted on the sight clock: still the old map there');
  assert.equal(p.eye.projectDamage(oldHold, [0, 0, 0]), null, 'an old-path hold follows live.map');
  p.eye.destroy();
});
test('an old-path hold keeps projecting when observed drops: only a new map frees it', () => {
  let observed = true, map = 'm';
  const list = [{ id: 20, x: 103, y: 101 }];
  const p = page({ observed: () => observed, live: () => ({ map, playerX: 100, playerY: 100, monsters: list, players: [] }) });
  const { held } = p.eye.projectDamage(20, [0, 0, 0]);
  observed = false;
  near(p.eye.projectDamage(held, [0, 0, 0]), p.win.x + 36, p.win.y + 36 - 12, 'not stopped by observed');
  map = 'other';
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'stopped by the map');
  p.eye.destroy();
});
for (const [name, sight] of [
  ['not loaded yet (view undefined)', () => undefined], ['null view', () => null], ['the closed view', () => CLOSED_VIEW],
  ['blocked and empty', () => sightView([], { blocked: true })], ['a view that throws', () => { throw new Error('lane'); }],
  ['no entity list', () => ({ map: 'm', selfId: 10 })], ['a list without self', () => sightView([MOB])],
  ['a junk row', () => sightView([null, { id: 10, x: 'bad', y: 1 }, { id: 20 }])],
  ['a row without a y', () => sightView([{ id: 10, x: 100, y: 'bad' }, { id: 20, x: 1, y: 'bad' }])],
]) test(`sight ${name}: no exception, and the old path answers`, () => {
  const p = page({ sight });
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'production condition has nothing else');
  near(p.eye.projectDamage(10, [0, 0, 0]), p.win.x, p.win.y + 36, 'self still has its old-path place');
  p.step();
  p.eye.destroy();
  const q = page({ sight, observed: () => true, live: () => ({ map: 'm', playerX: 100, playerY: 100, monsters: [{ id: 21, x: 101, y: 100 }], players: [] }) });
  near(q.eye.projectDamage(21, [0, 0, 0]), q.win.x + 12, q.win.y + 36, 'old monster list');
  q.eye.destroy();
});
test('a closed eye projects nothing, and a reopened one starts from a fresh frame', () => {
  let calls = 0;
  const p = page({ sight: () => { calls++; return sightView(); } }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
  assert.ok(held);
  p.eye.close(); p.step(2000);
  assert.equal(p.eye.isOpen(), false);
  calls = 0;
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null);
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null);
  assert.equal(calls, 0, 'closed: the lane is not read');
  p.eye.open(false);
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'no frame since the reopen: the last open\'s picture is not reused');
  p.step();
  assert.ok(p.eye.projectDamage(20, [0, 0, 0]));
  p.eye.destroy();
});
test('the lane is read with the eye\'s frame clock, at most once a frame and only when asked', () => {
  const times = [];
  const p = page({ sight: t => { times.push(t); return sightView(); } });
  p.step(); p.step();
  assert.deepEqual(times, [], 'no hit, no read');
  for (let n = 0; n < 50; n++) p.eye.projectDamage(n % 2 ? 20 : 10, [0, 0, 0]);
  assert.equal(times.length, 1, 'fifty queries in one frame read the lane once');
  const clock = p.options.now();
  p.step(16);
  p.eye.projectDamage(20, [0, 0, 0]);
  assert.equal(times.length, 2);
  assert.equal(times[1], clock + 16, 'the same t the frame gave sightFrame and the scene');
  p.eye.destroy();
});
test('real timeline: the view the shell ticks is the view that places the hit, tick first', () => {
  const unit = (id, kd, x, y) => ({ e: 'in', at: 1000, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 0, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
  const timeline = createTimeline(), order = [];
  timeline.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: 1000, map: 'prt_fild08', self: unit(10, 'pc', 100, 100), why: 'OPEN' }, 1000);
  timeline.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'ev', ss: 1, ts: 1000, ev: [unit(20, 'mob', 102, 99)] }, 1000);
  const p = page({ sightFrame: () => order.push('tick'), sight: t => { order.push('view'); return timeline.view(t + 1e6); } });
  p.step();
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 70, p.win.y + 36 + 35, 'entity from the real store');
  assert.deepEqual(order.slice(-2), ['tick', 'view']);
  p.eye.destroy();
});
test('M52: repeated queries reuse the answer: a counted scan, no list method, no new hold while the target walks', () => {
  const mob = { id: 20, x: 103, y: 102, identity: {} }, self = { id: 10, x: 100, y: 100, identity: {} };
  const banned = new Set(['find', 'findIndex', 'filter', 'map', 'forEach', 'slice', 'concat', 'reduce', 'some', 'every', 'sort', Symbol.iterator]);
  const touched = [];
  const list = new Proxy([self, mob], { get(target, key) { if (banned.has(key)) touched.push(String(key)); return target[key]; } });
  let view = sightView(list);
  const p = page({ sight: () => view });
  const first = p.eye.projectDamage(20, [0, 0, 0]), hold = first.held;
  for (let n = 0; n < 5; n++) {
    mob.x += .25; p.step();
    const a = p.eye.projectDamage(20, [0, 0, 0]), b = p.eye.projectDamage(20, [0, 0, 0]);
    assert.equal(a, first, 'the same answer object each frame');
    assert.equal(b, first);
    assert.equal(a.held, hold, 'the same kept object while the same entity walks (Damage.js:346 keeps the entity)');
  }
  assert.deepEqual(touched, [], 'a counted scan, no callback or copy');
  near(first, p.win.x + 4.25 * 35, p.win.y + 36 - 70, 'and it has moved');
  const kept = p.eye.projectDamage(hold, [0, 0, 0]);
  near(kept, p.win.x + 4.25 * 35, p.win.y + 36 - 70, 'the kept object carries the last place');
  assert.equal(kept.held, undefined, 'a kept answer issues no second hold');
  const next = { id: 20, x: 90, y: 100, identity: {} };
  view = sightView([self, next]); p.step();
  assert.notEqual(p.eye.projectDamage(20, [0, 0, 0]).held, hold, 'a reused GID is a different object: an old number does not jump to the new one');
  near(p.eye.projectDamage(hold, [0, 0, 0]), p.win.x + 4.25 * 35, p.win.y + 36 - 70, 'the old kept place stays');
  p.eye.destroy();
});

// The product's real FX engine and GL pipeline against the typed GL double; only sight and the production flags are added at the mount.
function mountSight(sight, options) {
  const real = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...real, mount: mounted => real.mount({ ...mounted, ...PRODUCTION, sight }) };
  try {
    return mountFx({ numbers: false, ...options });
  } finally { globalThis.roOdinEye = real; }
}
const centre = draw => { const v = [0, 1, 4, 5, 8, 9, 12, 13].map(i => draw.vertices[i]); return { x: (v[0] + v[2] + v[4] + v[6]) / 4, y: (v[1] + v[3] + v[5] + v[7]) / 4 }; };
const ZOOM = 2;
test('FX production condition: a hit makes instances and draws them on the sight entity', async () => {
  const h = mountSight(() => sightView(), { data: customData({ 700: [sprite({ attachedEntity: true })], 701: [sprite()] }) });
  try {
    h.step(1);
    assert.equal(h.eye.effect(700, 20), 1, 'attached instance');
    assert.equal(h.eye.effect(701, 20), 1, 'held instance');
    await settled(); h.gpu.draws.length = 0; h.step(1);
    assert.equal(h.gpu.draws.length, 2);
    const { win } = h.eye.field();
    for (const draw of h.gpu.draws) {
      const c = centre(draw);
      assert.ok(Math.abs(c.x - (win.x + 105) / ZOOM) < .001 && Math.abs(c.y - (win.y + 36 - 70) / ZOOM) < .001, `(${c.x},${c.y})`);
    }
  } finally { h.cleanup(); }
});
test('FX a held effect stays where it started while its target walks; an attached one follows; a second hold places by delta on the same scale', async () => {
  const mob = { id: 20, x: 103, y: 102, identity: {} }, other = { id: 21, x: 98, y: 101, identity: {} };
  const h = mountSight(() => sightView([SELF, mob, other]), { data: customData({ 700: [sprite({ attachedEntity: true })], 701: [sprite()] }) });
  try {
    h.step(1);
    h.eye.effect(701, 20); h.eye.effect(700, 20); h.eye.effect(701, 21);
    await settled(); h.step(1);
    mob.x = 105; h.gpu.draws.length = 0; h.step(1);
    assert.equal(h.gpu.draws.length, 3);
    const { win } = h.eye.field(), at = ([x, y]) => [(win.x + x * 35) / ZOOM, (win.y + 36 - y * 35) / ZOOM];
    const places = h.gpu.draws.map(draw => { const c = centre(draw); return [c.x, c.y]; });
    for (const cell of [[3, 2], [5, 2], [-2, 1]]) {
      const [px, py] = at(cell);
      assert.ok(places.some(([x, y]) => Math.abs(x - px) < .001 && Math.abs(y - py) < .001), `${cell} at ${px},${py} in ${JSON.stringify(places)}`);
    }
  } finally { h.cleanup(); }
});
test('FX observed drops mid-effect: a hold issued earlier still draws (the #577 second layer), and a new map stops it', async () => {
  let map = 'prt_fild08', observed = true;
  const real = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...real, mount: mounted => real.mount({ ...mounted, observed: () => observed }) };
  let h;
  try { h = mountFx({ numbers: false, data: customData({ 701: [sprite()] }) }); } finally { globalThis.roOdinEye = real; }
  try {
    h.sink.live = live => ({ ...live, map });
    h.step(1);
    assert.equal(h.eye.effect(701, 20), 1);
    await settled(); h.step(1);
    observed = false; h.gpu.draws.length = 0; h.step(1);
    assert.equal(h.gpu.draws.length, 1, 'observed false does not stop it');
    map = 'other'; h.gpu.draws.length = 0; h.step(1);
    assert.equal(h.gpu.draws.length, 0, 'the map does');
  } finally { h.cleanup(); }
});
test('a number that saw another map stays freed after the player returns, even with nothing projected in between', () => {
  let view = sightView();
  const p = page({ sight: () => view }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
  view = sightView([SELF], { map: 'geffen' }); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'freed there');
  view = sightView(); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'and still freed back here');
  p.eye.destroy();
});
test('a new map without a self yet places nothing on the last map\'s self', () => {
  let view = sightView();
  const p = page({ sight: () => view });
  assert.ok(p.eye.projectDamage(20, [0, 0, 0]));
  view = sightView([MOB], { map: 'geffen' }); p.step();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null);
  p.eye.destroy();
});
test('a view with no map is no sight, whatever its list says', () => {
  const p = page({ sight: () => sightView([SELF, MOB], { map: null }) });
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null);
  p.eye.destroy();
});
test('the frames of a closing eye leave no picture for the next open', () => {
  const p = page({ sight: () => sightView() });
  p.eye.close(); p.step(100); p.step(100); p.step(2000);
  p.eye.open(false);
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'no frame since the reopen');
  p.eye.destroy();
});
test('a hidden page reads nothing, and coming back starts from a fresh frame', () => {
  let calls = 0;
  const p = page({ sight: () => { calls++; return sightView(); } }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
  calls = 0;
  p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null);
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null);
  assert.equal(calls, 0);
  p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'the frame has not run since the page came back');
  p.step();
  assert.ok(p.eye.projectDamage(20, [0, 0, 0]));
  p.eye.destroy();
});
test('a zero-sized LOG projects nothing', () => {
  const p = page({ sight: () => sightView() });
  p.log.offsetWidth = 0; p.resize();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null);
  p.eye.destroy();
});
for (const [name, position] of [['undefined', undefined], ['null', null], ['not a list', 'abc'], ['too short', [0, 0]], ['too long', [0, 0, 0, 0]], ['bad x', ['a', 0, 0]], ['bad y', [0, null, 0]], ['bad z', [0, 0, undefined]]])
  test(`position ${name} projects nothing, in sight and on the old path`, () => {
    const p = page({ sight: () => sightView() }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
    assert.equal(p.eye.projectDamage(20, position), null);
    assert.equal(p.eye.projectDamage(held, position), null);
    p.eye.destroy();
  });
for (const [name, entity] of [['undefined', undefined], ['null', null], ['zero', 0], ['negative', -20], ['fraction', 20.5], ['beyond safe', 2 ** 53], ['text', 'x'], ['blank', ' '], ['forged hold', { x: 103, y: 102, map: 'prt_fild08', sight: true }], ['forged old hold', { x: 103, y: 102, map: 'prt_fild08' }]])
  test(`entity ${name} is never guessed`, () => {
    const entities = [SELF, MOB, { id: 0, x: 1, y: 1 }, { id: -20, x: 1, y: 1 }, { id: 20.5, x: 1, y: 1 }, { id: 2 ** 53, x: 1, y: 1 }];
    const p = page({ sight: () => sightView(entities) });
    assert.equal(p.eye.projectDamage(entity, [0, 0, 0]), null);
    p.eye.destroy();
  });
test('a numeric text id is the same entity', () => {
  const p = page({ sight: () => sightView([SELF, { id: '20', x: '103', y: '102' }]) });
  near(p.eye.projectDamage('20', [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 70, 'text fields');
  p.eye.destroy();
});
test('old path: no live state or no self position answers nothing, in either form', () => {
  const none = page({ live: () => null });
  assert.equal(none.eye.projectDamage(10, [0, 0, 0]), null);
  none.eye.destroy();
  const lost = page({ observed: () => true, live: () => ({ map: 'm', playerX: null, playerY: 100, monsters: [{ id: 20, x: 1, y: 1 }], players: [] }) });
  assert.equal(lost.eye.projectDamage(20, [0, 0, 0]), null, 'no x');
  lost.eye.destroy();
  const noY = page({ observed: () => true, live: () => ({ map: 'm', playerX: 100, monsters: [], players: [] }) });
  assert.equal(noY.eye.projectDamage(10, [0, 0, 0]), null, 'no y');
  noY.eye.destroy();
});
test('old path: a monster wins over a player of the same id, and a throwing track falls to the record', () => {
  const p = page({ observed: () => true, position: key => { if (key === 'self') return null; throw new Error('track'); },
    live: () => ({ map: 'm', playerX: 100, playerY: 100, monsters: [{ id: 21, x: 101, y: 100 }], players: [{ id: 21, x: 105, y: 100 }, { id: 22, x: 99, y: 100 }] }) });
  near(p.eye.projectDamage(21, [0, 0, 0]), p.win.x + 12, p.win.y + 36, 'monster first');
  near(p.eye.projectDamage(22, [0, 0, 0]), p.win.x - 12, p.win.y + 36, 'player next');
  p.eye.destroy();
});
test('M52 real shape: a fresh record per frame, one identity: same hold walking in x and y, and across a base that keeps the identity', () => {
  const identity = {}, record = { id: 20, x: 103, y: 102, identity };
  let view = sightView([SELF, { ...record }]);
  const p = page({ sight: () => view }), hold = p.eye.projectDamage(20, [0, 0, 0]).held;
  record.x = 104; record.y = 103;
  view = sightView([SELF, { ...record }]); p.step();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]).held, hold);
  near(p.eye.projectDamage(hold, [0, 0, 0]), p.win.x + 140, p.win.y + 36 - 105, 'the hold followed in both axes');
  view = sightView([SELF, { ...record }], { map: 'geffen' }); p.step();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]).held, hold);
  assert.ok(p.eye.projectDamage(hold, [0, 0, 0]), 'an entity still in the table is on this map');
  p.eye.destroy();
});
test('FX an unknown target builds nothing and does not throw', () => {
  const h = mountSight(() => sightView(), { data: customData({ 701: [sprite()] }) });
  try {
    h.step(1);
    assert.equal(h.eye.effect(701, 77), 0);
  } finally { h.cleanup(); }
});
test('app.js hands the eye the existing sight view', () => {
  const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('globalThis.roOdinEye?.mount('), end = app.indexOf('\n});', start);
  assert.ok(start > 0 && end > start, 'the mount call is in app.js');
  let options = null;
  const asks = [];
  vm.runInNewContext(app.slice(start, end + 4), { globalThis: { roOdinEye: { mount: value => { options = value; } }, roOdinSight: { view: t => { asks.push(t); return 'the view'; } } } });
  assert.equal(options.sight(1234), 'the view');
  assert.deepEqual(asks, [1234]);
});
