// G8L-211 S13: public eye mount + numeric view, using the existing manual-clock eye fixture.
// Geometry authority: eye scene CELL=6, ZM=2, FEET=18; upstream Damage.js:581-649 adds world xyz offsets.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import { createDamageFxView } from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { numberDocument } from './lib/damage-gl-double.mjs';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
const { fixture } = fixtureModule.exports;
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

function page(extra = {}) {
  const p = fixture();
  Object.assign(globalThis, p.globals);
  // Extend the existing fixture only with browser cleanup primitives it does not yet exercise.
  p.document.removeEventListener = (key, callback) => { if (p.listeners.get(key) === callback) p.listeners.delete(key); };
  p.button.removeEventListener = (key, callback) => p.button.listeners.set(key, (p.button.listeners.get(key) ?? []).filter(f => f !== callback));
  p.log.offsetLeft = 17; p.log.offsetTop = 29;
  const live = { playerId: 999, playerX: 100, playerY: 100,
    monsters: [{ id: 20, x: 103, y: 101 }], players: [{ id: 30, x: 98, y: 102 }] };
  const tracks = new Map([['self', { x: 101, y: 101 }], ['monster:20', { x: 105, y: 104 }], ['player:30', { x: 99, y: 105 }]]);
  const keys = [];
  const eye = globalThis.roOdinEye.mount({ ...p.options, live: () => live, selfId: () => 10,
    position: key => { keys.push(key); return tracks.get(key) ?? null; }, ...extra });
  return { ...p, eye, live, tracks, keys };
}
// Q3: the eye's numbers are quads in a GL canvas inside the eye's number layer. The view gets the fixture's document with a counting
// WebGL2 canvas; numbers(view) presents what was last drawn in the fields the DOM numbers had (left/top = quad centre, visibility).
// The fixture's elements have no layout: the layer's client size is the LOG's (odin-eye-damage.js prepareDamage sets both).
function scene(p) {
  const gl = numberDocument(p.document), layer = p.eye.damageLayer();
  layer.clientWidth = p.log.offsetWidth; layer.clientHeight = p.log.offsetHeight;
  return gl;
}
function nearPoint(actual, x, y) {
  assert.ok(actual, 'known visible entity must project');
  assert.ok(Math.abs(actual.x - x) < 1e-9, `x ${actual.x} != ${x}`);
  assert.ok(Math.abs(actual.y - y) < 1e-9, `y ${actual.y} != ${y}`);
}

test('eye bridge behavior: real scene projection, shard clipping, resize and lifecycle', () => {
  const mounted = [];
  const p = page({ onMount: api => mounted.push(api) }), { eye } = p;
  assert.deepEqual(mounted, [eye], 'composition callback receives the public controller exactly once');
  assert.equal(eye.isOpen(), false);
  assert.equal(eye.damageLayer(), null);
  assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(p.frames.size, 0, 'closed eye must not schedule work');
  eye.open(false);
  p.step();
  const layer = eye.damageLayer(), field = eye.field();
  assert.ok(layer);
  assert.equal(layer.tagName, 'div');
  assert.equal(eye.isOpen(), true);
  assert.equal(layer.style.position, 'absolute');
  assert.equal(layer.style.pointerEvents, 'none');
  assert.equal(layer.style.left, '17px'); assert.equal(layer.style.top, '29px');
  assert.equal(layer.style.width, '390px'); assert.equal(layer.style.height, '410px');
  assert.equal(layer.style.overflow, 'hidden');
  assert.equal(layer.hidden, false);
  assert.ok(p.win.children.indexOf(layer) < p.win.children.indexOf(p.log), 'numbers remain beneath masked LOG');
  const under = p.win.children.find(n => n.className.includes('odin-eye-under'));
  assert.ok(p.win.children.indexOf(layer) > p.win.children.indexOf(under), 'numbers remain above world canvas');
  assert.equal(layer.style.zIndex, '0');
  assert.match(layer.style.clipPath, /^path\("M/);
  const triangles = [...layer.style.clipPath.matchAll(/M([^Z]+)Z/g)].map(match => match[1].match(/-?\d+(?:\.\d+)?/g).map(Number));
  assert.equal(triangles.length, field.revShards.length, 'clip contains each revealed triangle, not the full LOG rectangle');
  for (let i = 0; i < triangles.length; i++) {
    assert.equal(triangles[i].length, 6);
    field.revShards[i].p.flat().forEach((v, j) => assert.ok(Math.abs(v - triangles[i][j]) < .001));
  }
  // Hand-calculated screen deltas: one world cell = 12 CSS px, feet = 36 CSS px below field.win.
  nearPoint(eye.projectDamage(10, [0, 0, 0]), field.win.x, field.win.y + 36);
  nearPoint(eye.projectDamage('20', [1, -2, 3]), field.win.x + 60, field.win.y - 12);
  nearPoint(eye.projectDamage(30, [0, 0, 0]), field.win.x - 24, field.win.y - 12);
  assert.ok(p.keys.includes('monster:20')); assert.ok(p.keys.includes('player:30'));
  p.tracks.clear();
  nearPoint(eye.projectDamage(20, [0, 0, 2]), field.win.x + 36, field.win.y);
  nearPoint(eye.projectDamage(30, [0, 0, 0]), field.win.x - 24, field.win.y + 12);
  for (const id of [999, 12345, 0, -1, null, undefined, true, [20], 'monster:20']) assert.equal(eye.projectDamage(id, [0, 0, 0]), null, 'unknown IDs never get guessed anchors');
  for (const offset of [[NaN, 0, 0], [0, Infinity, 0], [0, 0, null], [true, 0, 0], [' ', 0, 0], [[1], 0, 0], [], null]) assert.equal(eye.projectDamage(10, offset), null);
  p.live.playerX = null;
  assert.equal(eye.projectDamage(20, [0, 0, 0]), null, 'missing self coordinates cannot become zero');
  p.live.playerX = 100;
  p.live.monsters[0].x = null;
  assert.equal(eye.projectDamage(20, [0, 0, 0]), null);
  p.live.monsters[0].x = 103;

  const gl = scene(p);
  const view = createDamageFxView({ document: gl.document, now: p.options.now, requestFrame: p.options.requestAnimationFrame,
    eyeLayer: eye.damageLayer, project: eye.projectDamage, track: eye.trackDamage, layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 20, damage: 0, t: p.options.now(), facts: { s: 20, t: 10, tk: 'pc' } });
  gl.host.settle();
  view.render(p.options.now());
  assert.ok(layer.children.length === 1 && layer.children[0] === gl.host.glCanvas, `Q3: the layer holds the numbers' one GL canvas and no node per number (${layer.children.length} children)`);
  assert.equal(gl.numbers(view).length, 1);
  assert.equal(gl.numbers(view)[0].dataset.damageText, 'MISS');
  assert.deepEqual(gl.numbers(view)[0].files, ['msg-0.png']); // G1: the msg.spr #0 frame, Damage.js:423-430
  assert.ok(Math.abs(parseFloat(gl.numbers(view)[0].style.left) - (field.win.x + 36)) < .01, gl.numbers(view)[0].style.left); // a GL vertex is float32
  // Feet at ground 12 px/cell (+24), MISS z=3.5 lifted at 35 px/cell through the 230 deg camera (3.5*35*.64279).
  assert.ok(Math.abs(parseFloat(gl.numbers(view)[0].style.top) - (field.win.y + 24 - 78.7415)) < .01, gl.numbers(view)[0].style.top);
  view.clear();
  const originalClip = layer.style.clipPath;
  p.log.offsetWidth = 900; p.log.offsetHeight = 520; p.log.offsetLeft = 23; p.log.offsetTop = 41;
  p.resize(); p.step();
  assert.equal(eye.damageLayer(), layer, 'resize reuses the single bounded layer');
  assert.equal(layer.style.width, '900px'); assert.equal(layer.style.height, '520px');
  assert.equal(layer.style.left, '23px'); assert.equal(layer.style.top, '41px');
  assert.notEqual(layer.style.clipPath, originalClip);
  nearPoint(eye.projectDamage(10, [0, 0, 0]), eye.field().win.x, eye.field().win.y + 36);
  layer.append(p.element('span'));
  p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')();
  assert.equal(layer.hidden, true); assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(layer.children.length, 0); assert.equal(p.frames.size, 0);
  p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')(); p.step();
  assert.equal(layer.hidden, false);
  layer.append(p.element('span'));
  eye.close();
  assert.equal(eye.isOpen(), false); assert.equal(eye.damageLayer(), null);
  assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(layer.hidden, true); assert.equal(layer.children.length, 0);
  p.step(1000); assert.equal(p.frames.size, 0);
  eye.open(false); p.step();
  eye.destroy();
  assert.equal(eye.isOpen(), false); assert.equal(eye.projectDamage(10, [0, 0, 0]), null);
  assert.equal(layer.parentNode, null); assert.equal(p.frames.size, 0);
  assert.equal(p.listeners.size, 0);
  p.button.click(); eye.open(false); p.resize();
  assert.equal(p.frames.size, 0, 'destroyed controller cannot restart');

  const q = page({ observed: () => false }); q.eye.open(true); q.step(16);
  assert.equal(q.eye.projectDamage(20, [0, 0, 0]), null, 'unobserved entities are not drawn in the eye');
  const initialMask = q.eye.damageLayer().style.maskImage;
  assert.match(initialMask, /radial-gradient/);
  q.step(240); assert.notEqual(q.eye.damageLayer().style.maskImage, initialMask, 'existing RAF advances reveal clipping');
  q.step(3000); assert.equal(q.eye.damageLayer().style.maskImage, '');
  q.eye.destroy();
});

// Damage.js:346,545-615: an effect keeps its entity object, so a target leaving the live list does not shorten the number.
function retained(extra = {}, withTrack = true) {
  const p = page(extra), { eye } = p;
  eye.open(false); p.step();
  let time = 5000;
  const gl = scene(p);
  const view = createDamageFxView({ document: gl.document, now: () => time, requestFrame: () => {},
    eyeLayer: eye.damageLayer, project: (entity, position) => eye.projectDamage(entity, position), track: withTrack ? (entity, keep) => eye.trackDamage(entity, keep) : null, layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 20, damage: 246, t: 5000, facts: { s: 10, t: 20, tk: 'mob' } });
  gl.host.settle();
  // node: the number as the last frame drew it (a live read: there is no element to hold on to).
  return { ...p, view, gl, get node() { return gl.numbers(view)[0]; }, at(t) { time = t; view.render(t); } };
}
test('M02 an already placed number keeps its entity position for its whole life after the entity leaves the live list', () => {
  const p = retained(), { eye, view } = p;
  p.at(5000);
  const x = parseFloat(p.node.style.left), y = parseFloat(p.node.style.top);
  assert.equal(p.node.style.visibility, '');
  p.live.monsters = []; p.tracks.delete('monster:20');
  assert.equal(eye.projectDamage(20, [0, 0, 0]), null, 'a bare id is still never guessed once the entity is gone');
  p.at(5000);
  assert.equal(p.node.style.visibility, '', 'not cut short');
  assert.ok(Math.abs(parseFloat(p.node.style.left) - x) < 1e-9 && Math.abs(parseFloat(p.node.style.top) - y) < 1e-9, 'same world place');
  p.at(6500);
  assert.equal(p.node.style.visibility, '', 'visible up to the last moment');
  p.at(6501);
  assert.equal(view.size(), 0, 'and still bounded by its own lifetime');
  eye.destroy();
});
test('M02 the position recorded when the cue arrived is enough, with no frame in between', () => {
  const p = retained(), { eye } = p;
  p.live.monsters = []; p.tracks.delete('monster:20');
  p.at(5001);
  assert.equal(p.node.style.visibility, '');
  eye.destroy();
});
test('M02 the kept position is a world position: it scrolls with the player like the scene does', () => {
  const p = retained(), { eye } = p;
  p.at(5000);
  const before = parseFloat(p.node.style.left);
  p.live.monsters = []; p.tracks.delete('monster:20');
  p.tracks.set('self', { x: 102, y: 101 }); // one cell east: 12 px/cell ground (test header)
  p.at(5000);
  assert.ok(Math.abs(parseFloat(p.node.style.left) - (before - 12)) < 1e-4, p.node.style.left); // a GL vertex is float32 (was 1e-9 on a CSS string)
  eye.destroy();
});
test('M02 retention never invents a place: an entity never seen stays hidden, a new map hides the number, lost observation does not', () => {
  const never = page(); never.eye.open(false); never.step();
  const gl = scene(never);
  const view = createDamageFxView({ document: gl.document, now: () => 5000, requestFrame: () => {},
    eyeLayer: never.eye.damageLayer, project: never.eye.projectDamage, track: never.eye.trackDamage, layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 77, damage: 1, t: 5000, facts: { s: 10, t: 77, tk: 'mob' } });
  gl.host.settle();
  view.render(5000);
  assert.equal(gl.numbers(view)[0].style.visibility, 'hidden');
  for (const forged of [{ x: 1, y: 2 }, { x: 1, y: 2, map: undefined }]) assert.equal(never.eye.projectDamage(forged, [0, 0, 0]), null, 'only the eye can issue a kept position');
  never.eye.destroy();

  const moved = retained(); moved.at(5000);
  moved.live.monsters = []; moved.tracks.delete('monster:20'); moved.live.map = 'other_map';
  moved.at(5000);
  assert.equal(moved.node.style.visibility, 'hidden', 'Damage.free on a map change (MapRenderer.js:194,239)');
  moved.eye.destroy();

  let observed = true;
  const lost = retained({ observed: () => observed }); lost.at(5000);
  lost.live.monsters = []; lost.tracks.delete('monster:20');
  observed = false;
  lost.at(5000);
  assert.equal(lost.node.style.visibility, '', 'an open eye is not stopped by the minimap observed flag: only a new map frees a kept position');
  lost.eye.destroy();
});

// Q3 R3 (MAJOR-2): a number's frame asks trackDamage (Damage.js render only rewrites the position it keeps): projectDamage's x/y from scratch.
const answer = a => a ? { x: a.x, y: a.y } : a;
const TARGETS = [10, 20, 30, '20', ' 20', 999, 12345, 0, -1, 1.5, NaN, Infinity, 2 ** 53, null, undefined, true, false, '', 'toString', '__proto__', 'constructor', 'hasOwnProperty', [20], {}, { x: 1, y: 2 }, 'monster:20'];
test('trackDamage places what projectDamage places for self, monster, player and kept positions; it holds nothing and builds nothing', () => {
  let observed = true;
  const p = page({ observed: () => observed }), { eye } = p;
  eye.open(false); p.step();
  const held = eye.projectDamage(20, [0, 0, 0])?.held;
  assert.ok(held, 'a placed entity hands out its kept position');
  for (const target of [...TARGETS, held]) assert.deepEqual(answer(eye.trackDamage(target)), answer(eye.projectDamage(target, [0, 0, 0])), `target ${String(target?.map ?? target)}`);
  const field = eye.field();
  nearPoint(eye.trackDamage(10), field.win.x, field.win.y + 36); // the scene's own self: 12 px per cell, feet 36 below
  nearPoint(eye.trackDamage('20'), field.win.x + 48, field.win.y); // the tracked monster, a cell offset from self
  assert.equal(eye.trackDamage(10), eye.trackDamage(20), 'one reused answer: nothing is built per number');
  assert.equal(eye.trackDamage(10).held, undefined, 'a frame answer carries no hold and takes no copy');
  // The monster leaves the live list: a bare id is nothing, the kept position still answers, and scrolls with the player.
  p.live.monsters = []; p.tracks.delete('monster:20');
  assert.equal(eye.trackDamage(20), null);
  assert.deepEqual(answer(eye.trackDamage(held)), answer(eye.projectDamage(held, [0, 0, 0])));
  const before = eye.trackDamage(held).x;
  p.tracks.set('self', { x: 102, y: 101 });
  assert.ok(Math.abs(eye.trackDamage(held).x - (before - 12)) < 1e-9, 'one cell east of the player');
  observed = false; // lost observation does not stop a kept position (Damage.js:346)
  assert.ok(eye.trackDamage(held)); assert.deepEqual(answer(eye.trackDamage(held)), answer(eye.projectDamage(held, [0, 0, 0])));
  observed = true;
  // A new map frees it (MapRenderer.js:194,239).
  p.live.map = 'other_map';
  assert.equal(eye.trackDamage(held), null); assert.equal(eye.projectDamage(held, [0, 0, 0]), null);
  p.live.map = undefined;
  // A forged object is no hold: only the eye issues one.
  assert.equal(eye.trackDamage({ x: 1, y: 2, map: undefined }), null);
  // An unobserved minimap places no unknown entity, and the player's own place is still the player's.
  const q = page({ observed: () => false }); q.eye.open(true); q.step(240);
  for (const target of [10, 20, 30]) assert.deepEqual(answer(q.eye.trackDamage(target)), answer(q.eye.projectDamage(target, [0, 0, 0])), `unobserved ${target}`);
  assert.equal(q.eye.trackDamage(20), null); assert.ok(q.eye.trackDamage(10));
  // Ids that are no entity's (0, negative, fractional, past the safe integers) place nothing, even when the live list holds a row with that very id or the player has it.
  const odd = page({ selfId: () => 0 });
  odd.live.monsters.push({ id: 0, x: 101, y: 101 }, { id: -1, x: 102, y: 101 }, { id: 2 ** 53, x: 103, y: 101 }, { id: 1.5, x: 104, y: 101 }, { id: 7, x: 105, y: 101 });
  odd.eye.open(false); odd.step();
  for (const id of [0, -1, 2 ** 53, 1.5, '0', '-1', '1.5']) {
    assert.equal(odd.eye.projectDamage(id, [0, 0, 0]), null, `project ${id}`); assert.equal(odd.eye.trackDamage(id), null, `track ${id}`);
  }
  assert.ok(odd.eye.projectDamage(7, [0, 0, 0]) && odd.eye.trackDamage(7), 'an ordinary id in the same list is placed');
  odd.eye.destroy();
  // A closed eye and a hidden tab answer nothing.
  p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')();
  for (const target of [10, held]) assert.equal(eye.trackDamage(target), null, 'hidden');
  p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')(); p.step();
  eye.close();
  for (const target of [10, 20, held]) assert.equal(eye.trackDamage(target), null, 'closed');
  q.eye.destroy(); eye.destroy();
});

// Q3 R4: the kept position is the entity's last seen place (Damage.js:346 keeps the entity, render :583-650 reads entity.position each frame, so a number whose
// entity left the scene stays where it was last). The frame's lookup writes the eye's own non-sight hold in place and builds nothing.
test('R4 a number whose entity walked and then left the live list stays at the last seen place, not at its spawn place', () => {
  const p = retained(), { eye } = p;
  p.at(5000);
  const spawn = parseFloat(p.node.style.left);
  p.tracks.set('monster:20', { x: 108, y: 104 }); // three cells east, 12 px per cell
  p.at(5000);
  const walked = parseFloat(p.node.style.left);
  assert.ok(Math.abs(walked - (spawn + 36)) < 1e-4, `walked ${walked} from ${spawn}`);
  p.live.monsters = []; p.tracks.delete('monster:20');
  p.at(5000);
  assert.equal(p.node.style.visibility, '');
  assert.ok(Math.abs(parseFloat(p.node.style.left) - walked) < 1e-4, `stays at the last seen place ${walked}, got ${p.node.style.left} (spawn ${spawn})`);
  eye.destroy();
});
test('R4 a host without track (asked through project every frame) also keeps the last seen place', () => {
  const p = retained({}, false), { eye } = p;
  p.at(5000);
  const spawn = parseFloat(p.node.style.left);
  p.tracks.set('monster:20', { x: 108, y: 104 });
  p.at(5000);
  const walked = parseFloat(p.node.style.left);
  assert.ok(Math.abs(walked - (spawn + 36)) < 1e-4, `walked ${walked} from ${spawn}`);
  p.live.monsters = []; p.tracks.delete('monster:20');
  p.at(5000);
  assert.ok(Math.abs(parseFloat(p.node.style.left) - walked) < 1e-4, `stays at ${walked}, got ${p.node.style.left}`);
  eye.destroy();
});
test('R4 a number that was placed at spawn builds no hold on any frame (the frame answers carry none)', () => {
  const built = [];
  const p = retained({}), { eye } = p;
  const real = eye.trackDamage;
  eye.trackDamage = (entity, keep) => { const a = real.call(eye, entity, keep); if (a) built.push(a.held); return a; };
  // retained's view was made with the unwrapped track: remake one through the wrapper
  const gl = scene(p);
  const view = createDamageFxView({ document: gl.document, now: () => 5000, requestFrame: () => {}, eyeLayer: eye.damageLayer,
    project: (entity, position) => eye.projectDamage(entity, position), track: (entity, keep) => eye.trackDamage(entity, keep), layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 20, damage: 7, t: 5000, facts: { s: 10, t: 20, tk: 'mob' } });
  gl.host.settle();
  for (let n = 0; n < 5; n++) view.render(5000);
  assert.ok(built.length >= 5, `frames asked (${built.length})`);
  assert.ok(built.every(held => held === undefined), 'no frame built a hold');
  eye.destroy();
});
test('R4 the kept place carries the map it was last seen on: a number kept from the new map is hidden once that map is left', () => {
  const p = retained(), { eye } = p;
  p.at(5000);
  p.live.map = 'other_map'; // the monster id is still listed on the new map: it is seen there
  p.tracks.set('monster:20', { x: 106, y: 104 });
  p.at(5000);
  assert.equal(p.node.style.visibility, '', 'seen on the new map');
  p.live.monsters = []; p.tracks.delete('monster:20');
  p.at(5000);
  assert.equal(p.node.style.visibility, '', 'kept, on the map it was last seen on');
  p.live.map = 'third_map';
  p.at(5000);
  assert.equal(p.node.style.visibility, 'hidden', 'and freed by the next map');
  eye.destroy();
});
test('R4 an entity first recognised after the number spawned is kept once, then followed to its last seen place', () => {
  const p = page(), { eye } = p;
  eye.open(false); p.step();
  p.live.monsters = []; p.tracks.delete('monster:20');
  const time = 5000;
  const gl = scene(p);
  const view = createDamageFxView({ document: gl.document, now: () => time, requestFrame: () => {}, eyeLayer: eye.damageLayer,
    project: (entity, position) => eye.projectDamage(entity, position), track: (entity, keep) => eye.trackDamage(entity, keep), layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 20, damage: 5, t: 5000, facts: { s: 10, t: 20, tk: 'mob' } });
  gl.host.settle(); view.render(5000);
  assert.equal(gl.numbers(view)[0].style.visibility, 'hidden', 'not placed while unknown');
  p.live.monsters = [{ id: 20, x: 103, y: 101 }]; p.tracks.set('monster:20', { x: 105, y: 104 });
  view.render(5000);
  assert.equal(gl.numbers(view)[0].style.visibility, '');
  const first = parseFloat(gl.numbers(view)[0].style.left);
  p.tracks.set('monster:20', { x: 106, y: 104 });
  view.render(5000);
  const moved = parseFloat(gl.numbers(view)[0].style.left);
  assert.ok(Math.abs(moved - (first + 12)) < 1e-4);
  p.live.monsters = []; p.tracks.delete('monster:20');
  view.render(5000);
  assert.equal(gl.numbers(view)[0].style.visibility, '');
  assert.ok(Math.abs(parseFloat(gl.numbers(view)[0].style.left) - moved) < 1e-4, 'the first recognition built the hold; it followed from then on');
  eye.destroy();
});
test('R4 trackDamage with a kept hold writes it in place and builds nothing; a forged or unknown keep is never written', () => {
  const p = page(), { eye } = p;
  eye.open(false); p.step();
  const placed = eye.projectDamage(20, [0, 0, 0]);
  assert.ok(placed, 'the monster projects'); const held = placed.held;
  assert.ok(held, 'and the eye issues its hold');
  p.tracks.set('monster:20', { x: 107, y: 104 });
  assert.equal(eye.trackDamage(20, held), eye.trackDamage(30, held), 'one reused answer');
  eye.trackDamage(20, held);
  assert.deepEqual({ x: held.x, y: held.y }, { x: 107, y: 104 }, 'the hold is the entity cell');
  assert.equal(eye.trackDamage(20, held).held, undefined, 'an existing keep is not reported as built');
  const forged = { x: 1, y: 2, map: p.live.map };
  eye.trackDamage(20, forged); assert.deepEqual(forged, { x: 1, y: 2, map: p.live.map }, 'only holds this eye issued are written');
  assert.equal(eye.trackDamage(20).held, undefined, 'no keep asked: nothing is built');
  const built = eye.trackDamage(20, null).held;
  assert.ok(built && built.x === 107 && built.y === 104 && built.map === p.live.map, 'a null keep gets one hold, built once');
  assert.equal(eye.trackDamage(20, built).held, undefined);
  // a target that is itself a hold is answered as it is: no keep is written or built for it
  const other = eye.projectDamage(30, [0, 0, 0]).held, otherBefore = { ...other };
  assert.ok(eye.trackDamage(held, other)); assert.deepEqual({ ...other }, otherBefore, 'a hold target writes no keep');
  assert.equal(eye.trackDamage(held, null).held, undefined, 'a hold target builds no keep');
  eye.destroy();
});
test('R4 a sight hold is not rewritten by a live answer: its units are sight table units, and sight rewrites it whenever the entity is seen', async () => {
  await import('../ops/ro-stack/dashboard/odin-ground.js');
  const both = [{ id: 10, x: 100, y: 100 }, { id: 20, x: 103, y: 102 }];
  let view = { map: 'prt_fild08', selfId: 10, entities: both, units: [], blocked: false };
  const p = page({ sight: () => view, ground: { draw: () => false, close() {} }, observed: () => true, position: () => null,
    live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 104, y: 101 }], players: [] }) });
  p.eye.open(false); p.step();
  const win = p.eye.field().win;
  const placed = p.eye.projectDamage(20, [0, 0, 0]);
  assert.ok(placed, 'sight places the monster'); const held = placed.held;
  assert.ok(held?.sight, 'sight issued this hold');
  const before = { ...held };
  view = { ...view, entities: [both[0]] }; // sight lost the monster; the live list still has it
  p.step(16);
  const live = p.eye.trackDamage(20, held);
  assert.ok(live && Math.abs(live.x - (win.x + 48)) < 1e-9, 'the answer is the live cell (4 cells east of self at 12 px)');
  assert.deepEqual({ ...held }, before, 'the sight hold keeps its own units');
  // a live hold built meanwhile, then sight sees it again: the reused answer must not still carry that hold
  const built = p.eye.trackDamage(20, null).held;
  assert.ok(built && !built.sight, 'a live hold is built for a number with none');
  view = { ...view, entities: both }; p.step(16);
  assert.equal(p.eye.trackDamage(20, built).held, undefined, 'a sight answer carries no stale hold');
  p.eye.destroy();
});

if (process.env.G211_DAMAGE_EYE_PROBE !== '1') {
  const target = new URL('../ops/ro-stack/dashboard/odin-eye-damage.js', import.meta.url).href;
  const mutants = [
    ['delete-projection-call', 'const anchor = projectPoint(p, self, position);', 'return null;'],
    // R4 M02: retention, each half restored to the old "hide once it left the live list".
    ['m02-eye-issues-no-hold', 'if (!held) damageHolds.add(anchor.held = { x: p.x, y: p.y, map: live.map });', ''],
    ['m02-eye-any-object-is-a-hold', 'const held = damageHolds.has(entity) ? entity : null;', "const held = entity && typeof entity === 'object' && 'x' in entity ? entity : null;"],
    ['m02-hold-survives-map-change', 'held.map === live.map ? held : null', 'true ? held : null'],
    ['m02-hold-stopped-by-observation', 'held.map === live.map ? held : null', 'safe(source.observed) !== false && held.map === live.map ? held : null'],
    ['wrong-self-id', 'const selfId = safe(source.selfId);', 'const selfId = live.playerId;'],
    ['wrong-monster-id-map', "key = actorKey('monster', id);", "key = actorKey('player', id);"],
    ['drop-shard-clip', 'st.damage.style.clipPath =', 'st.damage.style.unusedClip ='],
    ['ignore-close', 'if (!st.opened || !visible() || !st.field) return null;', 'if (!visible() || !st.field) return null;'],
    // R3 MAJOR-2: trackDamage, the number frame's zero-allocation lookup: each of its decisions, deleted and changed.
    // Not here: dropping `st.field` from its guard is equivalent (st.opened implies st.field: finishClose runs before destroy nulls it); proof in REPORT (tools/equiv-track-field.mjs).
    ['track-ignores-close', 'if (!(st.opened && visible() && st.field)) return null;', 'if (!(visible() && st.field)) return null;'],
    ['track-ignores-hidden', 'if (!(st.opened && visible() && st.field)) return null;', 'if (!(st.opened && st.field)) return null;'],
    ['track-answers-when-any-holds', 'if (!(st.opened && visible() && st.field)) return null;', 'if (!(st.opened || visible() || st.field)) return null;'],
    ['track-guard-deleted', 'if (!(st.opened && visible() && st.field)) return null;', ''],
    ['track-hold-always-checked', 'if (!damageHolds.has(target)) {\n        if (!finite(target))', 'if (true) {\n        if (!finite(target))'],
    ['track-hold-never-skips-checks', 'if (!damageHolds.has(target)) {\n        if (!finite(target))', 'if (false) {\n        if (!finite(target))'],
    ['track-hold-skips-checks-inverted', 'if (!damageHolds.has(target)) {\n        if (!finite(target))', 'if (damageHolds.has(target)) {\n        if (!finite(target))'],
    ['track-non-number-passes', 'if (!finite(target)) return null;\n        const id = Number(target);', 'const id = Number(target);'],
    ['track-number-rejected', 'if (!finite(target)) return null;\n        const id = Number(target);', 'if (finite(target)) return null;\n        const id = Number(target);'],
    ['track-id-unchecked', 'if (id < 1 || !Number.isSafeInteger(id)) return null;', ''],
    ['track-zero-id-passes', 'if (id < 1 || !Number.isSafeInteger(id)) return null;', 'if (id < 0 || !Number.isSafeInteger(id)) return null;'],
    ['track-negative-id-passes', 'if (id < 1 || !Number.isSafeInteger(id)) return null;', 'if (id === 0 || !Number.isSafeInteger(id)) return null;'],
    ['track-unsafe-id-passes', 'if (id < 1 || !Number.isSafeInteger(id)) return null;', 'if (id < 1) return null;'],
    ['track-every-id-rejected', 'if (id < 1 || !Number.isSafeInteger(id)) return null;', 'if (id < 1 || Number.isSafeInteger(id)) return null;'],
    ['track-id-rule-and', 'if (id < 1 || !Number.isSafeInteger(id)) return null;', 'if (id < 1 && !Number.isSafeInteger(id)) return null;'],
    ['track-answer-zoomed-as-cells', 'return track(target, 1, keep);', 'return track(target, ZM, keep);'],
    ['track-answer-no-scale', 'return track(target, 1, keep);', 'return track(target, 0, keep);'],
    ['track-drops-keep', 'return track(target, 1, keep);', 'return track(target, 1);'],
    // R4: the last-seen write and its decisions (track's keep), each deleted and changed.
    // Not here (equivalent, M70 matrix 221 target x keep rows identical, REPORT R4; tools/equiv-r4.mjs): dropping `keep !== undefined` from the keep block's guard (undefined falls to the foreign-keep branch and is nulled), and `keep === null` -> `keep == null` (inside that guard keep is never undefined).
    ['track-no-in-place-write', 'if (keep) { keep.x = cell.x; keep.y = cell.y; keep.map = live.map; }', ''],
    ['track-write-skips-x', 'keep.x = cell.x; keep.y', 'keep.y'],
    ['track-write-skips-y', 'keep.y = cell.y; keep.map', 'keep.map'],
    ['track-write-skips-map', 'keep.map = live.map; }\n      }', '}\n      }'],
    ['track-write-never', 'if (keep) { keep.x = cell.x;', 'if (false) { keep.x = cell.x;'],
    ['track-keep-block-deleted', 'if (!held && keep !== undefined) {', 'if (false) {'],
    ['track-keep-block-for-holds', 'if (!held && keep !== undefined) {', 'if (held && keep !== undefined) {'],
    ['track-keep-block-even-for-holds', 'if (!held && keep !== undefined) {', 'if (keep !== undefined) {'],
    ['track-keep-block-needs-either', 'if (!held && keep !== undefined) {', 'if (!held || keep !== undefined) {'],
    ['track-keep-block-defined-inverted', 'if (!held && keep !== undefined) {', 'if (!held && keep === undefined) {'],
    ['track-null-keep-builds-nothing', 'if (keep === null) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });', 'if (keep === null) built = keep = { x: 0, y: 0, map: live.map };'],
    ['track-null-keep-never-built', 'if (keep === null) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });', 'if (false) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });'],
    ['track-keep-built-always', 'if (keep === null) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });', 'if (true) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });'],
    ['track-keep-built-inverted', 'if (keep === null) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });', 'if (keep !== null) damageHolds.add(built = keep = { x: 0, y: 0, map: live.map });'],
    ['track-built-not-reported', 'spot.held = built;', ''],
    ['track-keep-reported', 'spot.held = built;', 'spot.held = keep;'],
    ['track-answer-held-not-reset', 'frameSpot.held = undefined;', ''],
    ['track-foreign-keep-written', 'else if (!damageHolds.has(keep) || keep.sight) keep = null;', ''],
    ['track-sight-keep-written', 'else if (!damageHolds.has(keep) || keep.sight) keep = null;', 'else if (!damageHolds.has(keep)) keep = null;'],
    ['track-any-keep-skipped', 'else if (!damageHolds.has(keep) || keep.sight) keep = null;', 'else if (true) keep = null;'],
    ['track-eye-keep-skipped', 'else if (!damageHolds.has(keep) || keep.sight) keep = null;', 'else if (!damageHolds.has(keep) || !keep.sight) keep = null;'],
    ['track-keep-rule-and', 'else if (!damageHolds.has(keep) || keep.sight) keep = null;', 'else if (!damageHolds.has(keep) && keep.sight) keep = null;'],
    ['track-foreign-only-keep', 'else if (!damageHolds.has(keep) || keep.sight) keep = null;', 'else if (damageHolds.has(keep) || keep.sight) keep = null;'],
  ];
  for (const [name, from, to] of mutants) test(`eye bridge mutant ${name} is killed`, { timeout: 30000 }, () => {
    const hook = `import { registerHooks } from 'node:module';
      registerHooks({ load(url, context, next) { const result = next(url, context);
        if (url !== ${JSON.stringify(target)}) return result;
        const source = String(result.source), from = ${JSON.stringify(from)};
        if (source.split(from).length !== 2) throw Error('mutation anchor drift');
        console.log('MUTANT_APPLIED ${name}');
        return { ...result, source: source.replace(from, ${JSON.stringify(to)}) };
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
      '--test', '--test-timeout=20000', fileURLToPath(import.meta.url)], { encoding: 'utf8', windowsHide: true, timeout: 25000,
      maxBuffer: 2 * 1024 * 1024, env: { ...process.env, G211_DAMAGE_EYE_PROBE: '1', NODE_TEST_CONTEXT: undefined } });
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp(`MUTANT_APPLIED ${name}`));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, output); assert.match(output, /AssertionError/);
    console.log(`KILLED ${name} exit=1 AssertionError`);
  });
}
