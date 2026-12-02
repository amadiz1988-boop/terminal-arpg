// G8L-211 #577: while the eye is open, sight is where an entity is; the minimap's observed flag and monster list are not.
// Expected places are hand arithmetic: the eye's window centre plus the ground's 35 px per cell across and 35 x Y_SCALE 0.766044443 up (odin-ground.js:8-9), feet at 18 x ZM 2 = 36 px (test-g211-damage-eye header).
// The kept position follows Renderer/Effects/Damage.js:346 (keeps its entity) and is freed on a new map or a warp within one (MapRenderer.js:194,238-240).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { numberDocument } from './lib/damage-gl-double.mjs';
import { CLOSED_VIEW, createTimeline } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { customData, mountFx, settled, sprite } from './lib/odin-fx-fixture.mjs';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
const { fixture } = fixtureModule.exports;

const CY = 35 * 0.766044443;
const NO_GROUND = { draw: () => false, close() {} }; // The projection stays the real module's; the ground's own loading is not under test.
const SELF = { id: 10, x: 100, y: 100 }, MOB = { id: 20, x: 103, y: 102 };
const unit = (id, kd, x, y, at) => ({ e: 'in', at, id, kd, cls: kd === 'mob' ? 1002 : 0, x, y, dir: 0, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' });
// The real timeline and store, served the way the link serves a blocked lane (odin-sight-link.mjs view).
function realLane(map = 'prt_fild08') {
  const timeline = createTimeline();
  let ts = 1000, ss = 0;
  const frame = (k, rest) => timeline.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k, ts, ...rest }, ts);
  const lane = {
    base(name, x, y, why = 'MAP') {
      ts += 1000; ss = 0;
      frame('base', { ss: 0, map: name, self: unit(10, 'pc', x, y, ts), why });
      lane.ev(unit(20, 'mob', x + 3, y + 2, ts));
    },
    ev(...ev) { frame('ev', { ss: ++ss, ev }); },
    walk(x) { lane.ev({ e: 'mv', id: 10, fx: 100, fy: 100, tx: x, ty: 100, t0: ts, at: ts }); },
    gap() { frame('ev', { ss: ss + 2, ev: [] }); },
    view(t) { const view = timeline.view(t + 1e6); return view.blocked && view.entities.length ? { ...view, entities: [], units: [] } : view; },
  };
  lane.base(map, 100, 100, 'OPEN');
  return lane;
}
const sightView = (entities = [SELF, MOB], extra = {}) => ({ map: 'prt_fild08', selfId: 10, entities, units: [], blocked: false, ...extra });
const PRODUCTION = { observed: () => false, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] }) };
function page(extra = {}) {
  const p = fixture();
  Object.assign(globalThis, p.globals);
  p.document.removeEventListener = (key, callback) => { if (p.listeners.get(key) === callback) p.listeners.delete(key); };
  p.button.removeEventListener = (key, callback) => p.button.listeners.set(key, (p.button.listeners.get(key) ?? []).filter(f => f !== callback));
  const eye = globalThis.roOdinEye.mount({ ...p.options, ground: NO_GROUND, selfId: () => 10, ...PRODUCTION, ...extra });
  eye.open(false); p.step();
  return { ...p, eye, win: eye.field().win };
}
function near(actual, x, y, label) {
  assert.ok(actual, `${label}: must project`);
  assert.ok(Math.abs(actual.x - x) < 1e-9 && Math.abs(actual.y - y) < 1e-9, `${label}: (${actual.x},${actual.y}) != (${x},${y})`);
}
// Q3: the eye's numbers are quads in a GL canvas inside the eye's number layer (damage-fx-gl.mjs). The view gets the fixture's document
// with a counting WebGL2 canvas; nodes is what the last frame drew, in the fields the DOM numbers had (a live read, no element to keep).
function numbers(p, hits = [20]) {
  const gl = numberDocument(p.document), layer = p.eye.damageLayer();
  layer.clientWidth = p.log.offsetWidth; layer.clientHeight = p.log.offsetHeight; // the fixture's elements have no layout
  const view = createDamageFxView({ document: gl.document, now: () => 5000, requestFrame: () => {}, eyeLayer: p.eye.damageLayer,
    project: p.eye.projectDamage, track: p.eye.trackDamage, layers: () => ({ log: false, eye: true }) });
  for (const entity of hits) view.onCue({ kind: 'hit', entity, damage: 246, t: 5000, facts: { s: 10, t: entity, tk: 'mob' } });
  gl.host.settle();
  return { view, get nodes() { return gl.numbers(view); }, render() { view.render(5000); } };
}

test('production condition: observed false and no monster list, the sight entity places the anchor on the ground projection', () => {
  const p = page({ sight: () => sightView() }), { win } = p;
  near(p.eye.projectDamage(20, [0, 0, 0]), win.x + 3 * 35, win.y + 36 - 2 * CY, 'monster');
  near(p.eye.projectDamage(10, [0, 0, 0]), win.x, win.y + 36, 'self');
  near(p.eye.projectDamage(20, [1, 2, 3]), win.x + 3 * 35 + 12, win.y + 36 - 2 * CY - 5 * 12, 'world offsets stay on the number scale');
  p.eye.destroy();
});
test('production condition: a hit number is placed through the real damage view', () => {
  const p = page({ sight: () => sightView() }), n = numbers(p);
  n.render();
  const [node] = n.nodes;
  assert.equal(node.style.visibility, '', 'painted, not hidden');
  p.eye.destroy();
});
test('self and the entity share sight as their base even when the minimap disagrees', () => {
  const p = page({ sight: () => sightView([{ id: 10, x: 50, y: 60 }, { id: 20, x: 51, y: 59 }]), position: () => ({ x: 100, y: 100 }), selfId: () => null,
    observed: () => true, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 140, y: 140 }], players: [] }) });
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 35, p.win.y + 36 + CY, 'sight first, then self from the same view');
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
  const p = page({ sight: () => view }), n = numbers(p);
  n.render();
  let [node] = n.nodes;
  assert.equal(node.style.visibility, '');
  const left = parseFloat(node.style.left);
  view = sightView([{ id: 10, x: 101, y: 100 }]); p.step();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'a bare id is not guessed once it left');
  n.render();
  [node] = n.nodes;
  assert.equal(node.style.visibility, '', 'not cut short');
  assert.ok(Math.abs(parseFloat(node.style.left) - (left - 35)) < 1e-3, `one cell east scrolls 35 px: ${node.style.left} from ${left}`); // a GL vertex is float32 (was 1e-9 on a CSS string)
  p.eye.destroy();
});
test('a blocked lane keeps a kept position on its last self; only a new map frees it', () => {
  let view = sightView();
  const p = page({ sight: () => view }), held = p.eye.projectDamage(20, [0, 0, 0]).held;
  near(p.eye.projectDamage(held, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 2 * CY, 'kept');
  view = sightView([], { blocked: true }); p.step();
  near(p.eye.projectDamage(held, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 2 * CY, 'blocked: the map is unchanged and the base is awaited');
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null, 'blocked: no entity to look up');
  view = sightView([SELF, MOB], { map: 'geffen' }); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'Damage.free on a new map');
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 2 * CY, 'the new map places its own entities');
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
for (const [name, sight] of Object.entries({
  'not loaded yet (view undefined)': () => undefined, 'null view': () => null, 'the closed view': () => CLOSED_VIEW,
  'blocked and empty': () => sightView([], { blocked: true }), 'a view that throws': () => { throw new Error('lane'); },
  'no entity list': () => ({ map: 'm', selfId: 10 }), 'a list without self': () => sightView([MOB]),
  'a junk row': () => sightView([null, { id: 10, x: 'bad', y: 1 }, { id: 20 }]),
  'a row without a y': () => sightView([{ id: 10, x: 100, y: 'bad' }, { id: 20, x: 1, y: 'bad' }]),
})) test(`sight ${name}: no exception, and the old path answers`, () => {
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
test('the lane is read with the eye\'s frame clock, once a frame however many queries', () => {
  const times = [];
  const p = page({ sight: t => { times.push(t); return sightView(); } });
  p.eye.projectDamage(20, [0, 0, 0]);
  times.length = 0;
  const clock = p.options.now();
  p.step(16);
  assert.deepEqual(times, [clock + 16], 'the same t the frame gave sightFrame and the scene');
  for (let n = 0; n < 50; n++) p.eye.projectDamage(n % 2 ? 20 : 10, [0, 0, 0]);
  assert.equal(times.length, 1, 'fifty queries in one frame add no read');
  p.step(16);
  assert.equal(times.length, 2);
  p.eye.destroy();
});
test('real timeline: the view the shell ticks is the view that places the hit, tick first', () => {
  const timeline = createTimeline(), order = [];
  timeline.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: 1000, map: 'prt_fild08', self: unit(10, 'pc', 100, 100, 1000), why: 'OPEN' }, 1000);
  timeline.ingest({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'ev', ss: 1, ts: 1000, ev: [unit(20, 'mob', 102, 99, 1000)] }, 1000);
  const p = page({ sightFrame: () => order.push('tick'), sight: t => { order.push('view'); return timeline.view(t + 1e6); } });
  p.step();
  near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 70, p.win.y + 36 + CY, 'entity from the real store');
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
  near(first, p.win.x + 4.25 * 35, p.win.y + 36 - 2 * CY, 'and it has moved');
  const kept = p.eye.projectDamage(hold, [0, 0, 0]);
  near(kept, p.win.x + 4.25 * 35, p.win.y + 36 - 2 * CY, 'the kept object carries the last place');
  assert.equal(kept.held, undefined, 'a kept answer issues no second hold');
  const next = { id: 20, x: 90, y: 100, identity: {} };
  view = sightView([self, next]); p.step();
  assert.notEqual(p.eye.projectDamage(20, [0, 0, 0]).held, hold, 'a reused GID is a different object: an old number does not jump to the new one');
  near(p.eye.projectDamage(hold, [0, 0, 0]), p.win.x + 4.25 * 35, p.win.y + 36 - 2 * CY, 'the old kept place stays');
  p.eye.destroy();
});

// The product's real FX engine and GL pipeline against the typed GL double; only sight and the production flags are added at the mount.
function mountSight(sight, options, extra = {}) {
  const real = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...real, mount: mounted => real.mount({ ...mounted, ground: NO_GROUND, ...PRODUCTION, sight, ...extra }) };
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
      assert.ok(Math.abs(c.x - (win.x + 105) / ZOOM) < .001 && Math.abs(c.y - (win.y + 36 - 2 * CY) / ZOOM) < .001, `(${c.x},${c.y})`);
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
    const { win } = h.eye.field(), at = ([x, y]) => [(win.x + x * 35) / ZOOM, (win.y + 36 - y * CY) / ZOOM];
    const places = h.gpu.draws.map(draw => { const c = centre(draw); return [c.x, c.y]; });
    for (const cell of [[3, 2], [5, 2], [-2, 1]]) {
      const [px, py] = at(cell);
      assert.ok(places.some(([x, y]) => Math.abs(x - px) < .001 && Math.abs(y - py) < .001), `${cell.join()} at ${px},${py} in ${JSON.stringify(places)}`);
    }
  } finally { h.cleanup(); }
});
test('FX observed drops mid-effect: a hold issued earlier still draws (the #577 second layer), and a new map stops it', async () => {
  let map = 'prt_fild08', observed = true;
  const real = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...real, mount: mounted => real.mount({ ...mounted, ground: NO_GROUND, observed: () => observed }) };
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
test('a number that saw another map stays freed after the player returns', () => {
  let view = sightView();
  const p = page({ sight: () => view }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
  view = sightView([SELF], { map: 'geffen' }); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'freed there');
  view = sightView(); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'and still freed back here');
  p.eye.destroy();
});
test('a number that saw another map stays freed even with nothing projected in between: the frame sees the map, not a query', () => {
  let view = sightView();
  const p = page({ sight: () => view }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
  view = sightView([SELF], { map: 'geffen' }); p.step();
  view = sightView(); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null);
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
for (const [name, position] of Object.entries({ undefined: undefined, null: null, 'not a list': 'abc', 'too short': [0, 0], 'too long': [0, 0, 0, 0], 'bad x': ['a', 0, 0], 'bad y': [0, null, 0], 'bad z': [0, 0, undefined], 'text x': ['1', 0, 0], 'text y': [0, '2', 0], 'text z': [0, 0, '3'] }))
  test(`position ${name} projects nothing, in sight and on the old path`, () => {
    const p = page({ sight: () => sightView() }), { held } = p.eye.projectDamage(20, [0, 0, 0]);
    assert.equal(p.eye.projectDamage(20, position), null);
    assert.equal(p.eye.projectDamage(held, position), null);
    p.eye.destroy();
  });
for (const [name, entity] of Object.entries({ undefined: undefined, null: null, zero: 0, negative: -20, fraction: 20.5, 'beyond safe': 2 ** 53, text: 'x', blank: ' ', 'forged hold': { x: 103, y: 102, map: 'prt_fild08', sight: true }, 'forged old hold': { x: 103, y: 102, map: 'prt_fild08' } }))
  test(`entity ${name} is never guessed`, () => {
    const entities = [SELF, MOB, { id: 0, x: 1, y: 1 }, { id: -20, x: 1, y: 1 }, { id: 20.5, x: 1, y: 1 }, { id: 2 ** 53, x: 1, y: 1 }];
    const p = page({ sight: () => sightView(entities) });
    assert.equal(p.eye.projectDamage(entity, [0, 0, 0]), null);
    p.eye.destroy();
  });
test('a text id asks for the number it spells; a row of the sight table is numbers, as rift-core validates them', () => {
  const p = page({ sight: () => sightView() });
  near(p.eye.projectDamage('20', [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 2 * CY, 'text id');
  p.eye.destroy();
  for (const [name, view] of Object.entries({ 'text row id': sightView([SELF, { id: '20', x: 103, y: 102 }]), 'text row x': sightView([SELF, { id: 20, x: '103', y: 102 }]), 'text row y': sightView([SELF, { id: 20, x: 103, y: '102' }]), 'text selfId': sightView([SELF, MOB], { selfId: '10' }), 'no selfId': sightView([SELF, MOB, { x: 1, y: 1 }], { selfId: undefined }) })) {
    const q = page({ sight: () => view });
    assert.equal(q.eye.projectDamage(20, [0, 0, 0]), null, name);
    q.eye.destroy();
  }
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
test('M52 real shape: a fresh record per frame, one identity: same hold walking in x and y', () => {
  const identity = {}, record = { id: 20, x: 103, y: 102, identity };
  let view = sightView([SELF, { ...record }]);
  const p = page({ sight: () => view }), hold = p.eye.projectDamage(20, [0, 0, 0]).held;
  record.x = 104; record.y = 103;
  view = sightView([SELF, { ...record }]); p.step();
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]).held, hold);
  near(p.eye.projectDamage(hold, [0, 0, 0]), p.win.x + 140, p.win.y + 36 - 3 * CY, 'the hold followed in both axes');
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
  let bare = null;
  vm.runInNewContext(app.slice(start, end + 4), { globalThis: { roOdinEye: { mount: value => { bare = value; } } } });
  assert.equal(bare.sight(1234), undefined, 'no lane object: no view, no exception');
});

// M36, MAJOR-3 of the #610 review: a new base frees numbers and effects (MapRenderer.js:238-240), on the real store.
const FX_DATA = () => customData({ 700: [sprite({ attachedEntity: true })], 701: [sprite()], 702: [sprite(), sprite(), sprite()] });
for (const [name, map, x, y] of [['a warp on the same map', 'prt_fild08', 150, 160], ['an instance named like its source map, same cell', '1@tower', 100, 100]])
  test(`${name}: the old hold answers null, numbers and effects are cleared, and the next hit plays`, async () => {
    const lane = realLane(map);
    let cleared = 0;
    const h = mountSight(t => lane.view(t), { data: FX_DATA() }, { clearDamage: () => { cleared++; } });
    try {
      h.step(1);
      const { held } = h.eye.projectDamage(20, [0, 0, 0]);
      assert.equal(h.eye.effect(701, 20), 1);
      await settled(); h.step(1);
      assert.equal(h.eye.fxStats().active, 1);
      const before = cleared;
      lane.base(map, x, y); h.step(1);
      assert.equal(h.eye.projectDamage(held, [0, 0, 0]), null, 'the old hold');
      assert.equal(h.eye.fxStats().active, 0, 'effects cleared');
      assert.equal(cleared, before + 1, 'numbers cleared, once');
      h.step(1);
      assert.equal(cleared, before + 1, 'the same base frees once');
      assert.equal(h.eye.fxStats().enabled, true, 'the engine is ready again');
      assert.equal(h.eye.fxStats().free, h.eye.fxStats().limits.instances, 'prepared outside a cue frame, as when the eye opens');
      assert.equal(h.eye.effect(701, 20), 1, 'the next hit makes an effect');
      await settled(); h.gpu.draws.length = 0; h.step(1);
      assert.equal(h.gpu.draws.length, 1, 'and draws it');
      assert.ok(h.eye.projectDamage(20, [0, 0, 0]).held !== held, 'on a new hold');
    } finally { h.cleanup(); }
  });
test('walking within one base clears nothing and the hold stays good', async () => {
  const lane = realLane();
  let cleared = 0;
  const h = mountSight(t => lane.view(t), { data: FX_DATA() }, { clearDamage: () => { cleared++; } });
  try {
    h.step(1);
    const { held } = h.eye.projectDamage(20, [0, 0, 0]);
    h.eye.effect(701, 20);
    await settled(); h.step(1);
    const before = cleared;
    lane.walk(105); h.step(1); h.step(1);
    assert.equal(cleared, before);
    assert.equal(h.eye.fxStats().active, 1);
    assert.ok(h.eye.projectDamage(held, [0, 0, 0]), 'the hold still projects');
  } finally { h.cleanup(); }
});
test('a lost frame blocks the lane without freeing; the base that recovers it frees once', () => {
  const lane = realLane();
  let cleared = 0;
  const p = page({ sight: t => lane.view(t), clearDamage: () => { cleared++; } });
  const { held } = p.eye.projectDamage(20, [0, 0, 0]), before = cleared, { x, y } = p.eye.projectDamage(held, [0, 0, 0]);
  lane.gap(); p.step();
  near(p.eye.projectDamage(held, [0, 0, 0]), x, y, 'blocked: the base is awaited');
  assert.equal(cleared, before);
  lane.base('prt_fild08', 100, 100, 'REBASE'); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null);
  assert.equal(cleared, before + 1);
  p.eye.destroy();
});
test('a self that arrives after the map change belongs to that change: it does not free a second time', () => {
  const self = () => ({ id: 10, x: 100, y: 100, identity: {} });
  let view = sightView([self(), MOB]), cleared = 0;
  const p = page({ sight: () => view, clearDamage: () => { cleared++; } }), opening = cleared;
  p.eye.projectDamage(20, [0, 0, 0]);
  view = sightView([], { map: 'geffen' }); p.step();
  assert.equal(cleared, opening + 1, 'the new map, no self yet');
  view = sightView([self(), MOB], { map: 'geffen' }); p.step();
  assert.equal(cleared, opening + 1, 'its self is no new base');
  p.eye.destroy();
});
test('a monster that outlasts a new self is held on the new token: a number placed after it keeps its place when the monster leaves', () => {
  const self = () => ({ id: 10, x: 100, y: 100, identity: {} }), mob = { id: 20, x: 103, y: 102, identity: {} };
  let view = sightView([self(), mob]);
  const p = page({ sight: () => view });
  const first = p.eye.projectDamage(20, [0, 0, 0]).held;
  view = sightView([self(), mob]); p.step(); // odin-entities.js enter: a self re-entering with another class is a new object, with no base.
  assert.equal(p.eye.projectDamage(first, [0, 0, 0]), null, 'the old token is gone');
  const { held } = p.eye.projectDamage(20, [0, 0, 0]);
  near(p.eye.projectDamage(held, [0, 0, 0]), p.win.x + 105, p.win.y + 36 - 2 * CY, 're-issued');
  p.eye.destroy();
});
test('a number on self follows its id, so only clearing ends it on a new map', () => {
  const lane = realLane();
  let n = null;
  const p = page({ sight: t => lane.view(t), clearDamage: () => n?.view.clear() });
  n = numbers(p, [10]);
  n.render();
  assert.equal(n.view.size(), 1);
  lane.base('geffen', 50, 50); p.step();
  assert.equal(n.view.size(), 0);
  p.eye.destroy();
});
test('a closed lane frees the hold, also after it reopens; the first base frees nothing', () => {
  let view, cleared = 0;
  const p = page({ sight: () => view, clearDamage: () => { cleared++; } });
  const opening = cleared;
  view = sightView(); p.step();
  assert.equal(cleared, opening, 'nothing to free before the first base');
  const { held } = p.eye.projectDamage(20, [0, 0, 0]);
  view = CLOSED_VIEW; p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'closed');
  assert.equal(cleared, opening + 1, 'freed with it');
  view = sightView(); p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'reopened');
  assert.equal(cleared, opening + 1, 'the reopening base has nothing left to free');
  p.eye.destroy();
});
test('a lane that is not open is not read, frame after frame; closing under an open eye frees once', () => {
  let open = false, reads = 0, cleared = 0;
  const p = page({ sightActive: () => open, sight: () => { reads++; return sightView(); }, clearDamage: () => { cleared++; } });
  p.step(); p.step();
  assert.equal(reads, 0, 'frames stay idle while the lane is held (test-g211-odin-sight-wiring: frame-while-held)');
  assert.equal(p.eye.projectDamage(20, [0, 0, 0]), null);
  const opening = cleared;
  open = true; p.step();
  assert.equal(reads, 0, 'nothing stands on sight yet');
  assert.equal(cleared, opening, 'the lane opening has nothing to free');
  const { held } = p.eye.projectDamage(20, [0, 0, 0]);
  assert.equal(reads, 1);
  open = false; p.step();
  assert.equal(cleared, opening + 1, 'freed with the lane');
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null);
  open = true; p.step();
  assert.equal(p.eye.projectDamage(held, [0, 0, 0]), null, 'and not revived');
  assert.equal(cleared, opening + 1);
  p.eye.destroy();
  const thrown = page({ sightActive: () => { throw new Error('lane'); }, sight: () => sightView() });
  thrown.step();
  assert.equal(thrown.eye.projectDamage(20, [0, 0, 0]), null, 'a throwing answer is not open, and the frame goes on');
  thrown.eye.destroy();
  const truthy = page({ sightActive: () => 'yes', sight: () => sightView() });
  assert.equal(truthy.eye.projectDamage(20, [0, 0, 0]), null, 'only true opens it');
  truthy.eye.destroy();
});
test('frames read sight only from the first query on, and stop again once it is gone', () => {
  let current = sightView(), reads = 0;
  const p = page({ sight: () => { reads++; return current; } });
  p.step(); p.step();
  assert.equal(reads, 0, 'no hit yet: the frames leave the lane alone');
  p.eye.projectDamage(20, [0, 0, 0]);
  assert.equal(reads, 1, 'the query itself reads');
  p.eye.projectDamage(20, [0, 0, 0]);
  assert.equal(reads, 1, 'once per frame');
  p.step(); p.step();
  assert.equal(reads, 3, 'each frame now reads, to see a new base');
  p.step();
  current = sightView([], { map: null });
  p.step();
  const gone = reads;
  p.step(); p.step();
  assert.equal(reads, gone, 'lane closed: back to idle');
  assert.equal(p.eye.projectDamage(30, [0, 0, 0]), null);
  assert.equal(reads, gone + 1, 'a query still looks');
  p.eye.destroy();
});
test('a frame reads sight after the lane has ticked: the entities the scene paints, not the frame before', () => {
  const calls = [];
  const p = page({ sightFrame: () => { calls.push('tick'); }, sight: () => { calls.push('view'); return sightView(); } });
  p.eye.projectDamage(20, [0, 0, 0]);
  calls.length = 0;
  p.step();
  assert.deepEqual(calls, ['tick', 'view']);
  p.eye.destroy();
});
test('the frames of a closing eye free nothing more', async () => {
  let cleared = 0;
  const h = mountSight(() => sightView(), { data: FX_DATA() }, { clearDamage: () => { cleared++; } });
  try {
    h.step(1);
    h.eye.projectDamage(20, [0, 0, 0]); // Something stands on sight: the closing frame would have it to free.
    h.eye.close();
    const assets = h.eye.fxStats().assets, after = cleared;
    h.step(100); h.step(100);
    await settled();
    assert.equal(cleared, after);
    assert.equal(h.eye.fxStats().assets, assets, 'the engine is not made ready on the way out');
  } finally { h.cleanup(); }
});
test('an engine a fault halted stays off through a warp', async () => {
  const lane = realLane();
  let boom = false;
  const h = mountSight(t => lane.view(t), { data: FX_DATA(), onDraw: () => { if (boom) throw new Error('draw'); } });
  try {
    h.step(1);
    h.eye.effect(701, 20);
    await settled(); boom = true; h.step(1); boom = false;
    assert.equal(h.eye.fxStats().enabled, false, 'halted');
    lane.base('prt_fild08', 150, 150); h.step(1);
    assert.equal(h.eye.fxStats().enabled, false, 'until the eye next opens or resumes');
  } finally { h.cleanup(); }
});
test('a fault while freeing effects does not stop the eye\'s frame, and numbers still clear', async () => {
  const lane = realLane();
  let cleared = 0;
  const h = mountSight(t => lane.view(t), { data: FX_DATA() }, { clearDamage: () => { cleared++; } });
  try {
    h.step(1);
    h.eye.effect(701, 20);
    await settled(); h.step(1);
    const before = cleared, frames = h.eye.state().frames, remove = h.gpu.gl.deleteTexture;
    h.gpu.gl.deleteTexture = () => { throw new Error('gl'); };
    lane.base('prt_fild08', 150, 150);
    try { h.step(1); h.step(1); } finally { h.gpu.gl.deleteTexture = remove; }
    assert.equal(cleared, before + 1);
    assert.equal(h.eye.state().frames, frames + 2, 'both frames ran');
    assert.equal(h.eye.fxStats().enabled, false, 'it ends as any fault does');
  } finally { h.cleanup(); }
});
test('a throwing clearDamage does not stop the frame, and the effects still clear', async () => {
  const lane = realLane();
  let armed = false;
  const h = mountSight(t => lane.view(t), { data: FX_DATA() }, { clearDamage: () => { if (armed) throw new Error('clear'); } });
  try {
    h.step(1);
    h.eye.effect(701, 20);
    await settled(); h.step(1);
    armed = true;
    lane.base('prt_fild08', 150, 150); h.step(1);
    armed = false;
    assert.equal(h.eye.fxStats().active, 0);
  } finally { h.cleanup(); }
});
test('M52: one hit\'s instances share one kept copy, and an attached effect takes none frame after frame', async () => {
  const counted = async run => {
    const add = WeakSet.prototype.add;
    let adds = 0;
    WeakSet.prototype.add = function (value) { adds++; return add.call(this, value); };
    try { await run(); } finally { WeakSet.prototype.add = add; }
    return adds;
  };
  const h = mountSight(() => sightView(), { data: FX_DATA() });
  try {
    h.step(1);
    h.eye.projectDamage(20, [0, 0, 0]); // The live hold exists before the counting starts.
    assert.equal(await counted(() => { assert.equal(h.eye.effect(702, 20), 3); }), 1, 'three instances, one copy');
    h.eye.effect(700, 20);
    await settled(); h.step(1);
    assert.equal(await counted(() => { for (let n = 0; n < 10; n++) h.step(1); }), 0, 'no copy per frame, attached or held');
  } finally { h.cleanup(); }
});
// EffectManager.js:609-621 copies the position only for an effect it keeps; a sound-only row (:725-742) keeps no instance, so nothing is copied.
test('M52: a spawn that is only a sound and keeps no instance takes no copy', async () => {
  const add = WeakSet.prototype.add;
  let adds = 0;
  const h = mountSight(() => sightView(), { data: customData({ 701: [sprite()], 703: [{ wav: 'effect/b' }] }) });
  try {
    h.step(1);
    h.eye.projectDamage(20, [0, 0, 0]); // The live hold exists before the counting starts.
    WeakSet.prototype.add = function (value) { adds++; return add.call(this, value); };
    try {
      assert.equal(h.eye.effect(703, 20), 0, 'no instance');
      assert.equal(h.sounds.length, 1, 'the sound is scheduled');
      assert.equal(adds, 0, 'a sound-only spawn takes no copy');
      assert.equal(h.eye.effect(701, 20), 1);
      assert.equal(adds, 1, 'a kept instance takes one');
    } finally { WeakSet.prototype.add = add; }
  } finally { h.cleanup(); }
});
test('the sight path stands on the ground\'s project: dy 7 is 35 x 0.766 x 7 px, in the answer, in a hold and after a scroll', () => {
  let view = sightView([SELF, { id: 20, x: 100, y: 107 }]);
  const p = page({ sight: () => view });
  const feet = p.win.y + 36, { held } = p.eye.projectDamage(20, [0, 0, 0]);
  const answer = p.eye.projectDamage(20, [0, 0, 0]).y, kept = p.eye.projectDamage(held, [0, 0, 0]).y;
  assert.ok(Math.abs(feet - answer - 35 * 0.766044443 * 7) < 1e-9, `answer ${answer}`);
  assert.ok(Math.abs(feet - kept - 35 * 0.766044443 * 7) < 1e-9, `hold ${kept}`);
  assert.ok(Math.abs(answer - feet - globalThis.roOdinGround.project(0, 7, 35).y) < 1e-9, 'what the ground says');
  assert.ok(Math.abs(held.y * 6 * 2 - 35 * 0.766044443 * 107) < 1e-9, 'a hold stores eye cells: CELL x ZM brings back css px');
  view = sightView([{ id: 10, x: 100, y: 107 }]); p.step();
  assert.ok(Math.abs(p.eye.projectDamage(held, [0, 0, 0]).y - feet) < 1e-9, 'scrolls by the same scale');
  p.eye.destroy();
});
test('the projection is the module\'s, not a second copy of its numbers; no ground module, no sight', () => {
  const real = globalThis.roOdinGround;
  try {
    globalThis.roOdinGround = { project: (dx, dy, px) => ({ x: dx * px * 2, y: -dy * px * .5 }) };
    const p = page({ sight: () => sightView() });
    near(p.eye.projectDamage(20, [0, 0, 0]), p.win.x + 3 * 70, p.win.y + 36 - 2 * 17.5, 'follows project');
    p.eye.destroy();
    delete globalThis.roOdinGround;
    let calls = 0;
    const q = page({ sight: () => { calls++; return sightView(); } });
    assert.equal(q.eye.projectDamage(20, [0, 0, 0]), null);
    assert.equal(calls, 0);
    near(q.eye.projectDamage(10, [0, 0, 0]), q.win.x, q.win.y + 36, 'the old path still answers');
    q.eye.destroy();
  } finally { globalThis.roOdinGround = real; }
});

// Q3 R5: a number's frame asks trackDamage(entity, hold) with the number's own hold (damage-fx-gl.mjs add). With a fresh hold the answer
// is where projectDamage places the entity now; there is one camera per frame, so an entity only the live list has is drawn through
// sight's camera while sight has the player (as a sight entity on the same cell would be).
const HOLD = () => ({ x: 0, y: 0, map: null, known: false });
const AT = (eye, target, hold = HOLD()) => { const a = eye.trackDamage(target, hold); return a ? { x: a.x, y: a.y } : a; };
const PROJECT = (eye, target) => { const a = eye.projectDamage(target, [0, 0, 0]); return a ? { x: a.x, y: a.y } : a; };
const TARGETS = [10, 20, '20', ' 20', 0, -1, 1.5, NaN, Infinity, 2 ** 53, null, undefined, true, false, '', 'toString', '__proto__', 'constructor', 'hasOwnProperty', [20], {}, { x: 1, y: 2 }, 'monster:20'];
test('trackDamage places what projectDamage places, under sight and on the old path, for every kind of target; a closed or hidden eye answers nothing', () => {
  let view = sightView([SELF, MOB, { id: 22, x: 101, y: 100 }]);
  const p = page({ sight: () => view, observed: () => true, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 21, x: 101, y: 100 }], players: [] }) });
  const { eye } = p, held = eye.projectDamage(20, [0, 0, 0]).held;
  for (const target of TARGETS) assert.deepEqual(AT(eye, target), PROJECT(eye, target), `target ${String(target)}`);
  assert.ok(AT(eye, 20) && AT(eye, 10), 'sight places its entities');
  assert.deepEqual(AT(eye, 21), AT(eye, 22), 'a live-only entity: its cell through sight\'s camera, where a sight entity on that cell is drawn');
  assert.equal(AT(eye, held), null, 'a hold is not an entity');
  assert.equal(eye.trackDamage(20, HOLD()), eye.trackDamage(10, HOLD()), 'one reused answer: nothing is built per number');
  // Without a hold, or with one it cannot write, nothing is placed and nothing is written.
  for (const hold of [undefined, null, 0, '', false, true, 7, 'hold', Object.freeze(HOLD())]) assert.equal(eye.trackDamage(20, hold), null, `hold ${String(hold)}`);
  // A number's hold follows its entity: after a scroll and on a new map it agrees with projectDamage.
  const kept = HOLD();
  AT(eye, 20, kept);
  view = sightView([{ id: 10, x: 101, y: 100 }, MOB]); p.step();
  assert.deepEqual(AT(eye, 20, kept), PROJECT(eye, 20), 'after a scroll');
  view = sightView([SELF, MOB], { map: 'geffen' }); p.step();
  assert.deepEqual(AT(eye, 20, kept), PROJECT(eye, 20), 'after a new map');
  p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')();
  assert.equal(eye.trackDamage(20, kept), null, 'a hidden eye');
  p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')(); p.step();
  eye.close();
  for (const target of [20, 10]) assert.equal(eye.trackDamage(target, kept), null, 'a closed eye');
  eye.destroy();
});
test('trackDamage reads sight itself when no query has yet: a lane that becomes ready after the eye opened places the number at once', () => {
  let view = null; // the lane has no map yet
  const p = page({ sight: () => view }), { eye } = p, hold = HOLD();
  assert.equal(eye.trackDamage(20, hold), null);
  view = sightView(); p.step(); // the frame does not read before a query has seen a map (odin-eye-damage.js syncSight)
  near(eye.trackDamage(20, hold), p.win.x + 3 * 35, p.win.y + 36 - 2 * CY, 'sight places it');
  assert.deepEqual(AT(eye, 20), PROJECT(eye, 20));
  eye.destroy();
});
