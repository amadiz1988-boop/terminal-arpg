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
import { playerPageSource } from './lib/player-page-source.mjs';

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
    eyeLayer: eye.damageLayer, project: (entity, position) => eye.projectDamage(entity, position), track: withTrack ? (entity, hold) => eye.trackDamage(entity, hold) : null, layers: () => ({ log: false, eye: true }) });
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

// Q3 R5: a number's frame asks trackDamage(entity, hold) with the number's own hold, made once at its spawn (damage-fx-gl.mjs add).
// With a fresh hold the answer is projectDamage's x/y now; nothing is built, and only the hold handed in is ever written.
const answer = a => a ? { x: a.x, y: a.y } : a;
const HOLD = () => ({ x: 0, y: 0, map: null, known: false });
const TARGETS = [10, 20, 30, '20', ' 20', 999, 12345, 0, -1, 1.5, NaN, Infinity, 2 ** 53, null, undefined, true, false, '', 'toString', '__proto__', 'constructor', 'hasOwnProperty', [20], {}, { x: 1, y: 2 }, 'monster:20'];
test('trackDamage places what projectDamage places for self, monster and player; a hold is no target, and nothing is built', () => {
  let observed = true;
  const p = page({ observed: () => observed }), { eye } = p;
  eye.open(false); p.step();
  const held = eye.projectDamage(20, [0, 0, 0])?.held;
  assert.ok(held, 'a placed entity hands out an effect hold');
  for (const target of TARGETS) assert.deepEqual(answer(eye.trackDamage(target, HOLD())), answer(eye.projectDamage(target, [0, 0, 0])), `target ${String(target)}`);
  assert.equal(eye.trackDamage(held, HOLD()), null, 'a hold is not an entity: a number keeps its own');
  const field = eye.field();
  nearPoint(eye.trackDamage(10, HOLD()), field.win.x, field.win.y + 36); // the scene's own self: 12 px per cell, feet 36 below
  nearPoint(eye.trackDamage('20', HOLD()), field.win.x + 48, field.win.y); // the tracked monster, a cell offset from self
  assert.equal(eye.trackDamage(10, HOLD()), eye.trackDamage(20, HOLD()), 'one reused answer: nothing is built per number');
  // The hold handed in is the only thing written: the entity's world cell and the map it was seen on.
  const hold = HOLD();
  eye.trackDamage(20, hold);
  assert.deepEqual(hold, { x: 105, y: 104, map: p.live.map, known: true });
  p.tracks.set('self', { x: 101, y: 102 }); // x != y: the axes cannot swap unseen
  const self = HOLD(); eye.trackDamage(10, self);
  assert.deepEqual(self, { x: 101, y: 102, map: p.live.map, known: true }, 'the player is the player\'s own place');
  p.tracks.set('self', { x: 101, y: 101 });
  // No hold, or one that cannot be written: nothing is placed, nothing written, nothing thrown.
  for (const [n, bad] of [undefined, null, 0, 1, '', 'hold', true, false, NaN, Symbol('h'), () => ({}), Object.freeze(HOLD()), Object.freeze({ x: 1, y: 2, map: p.live.map, known: true })].entries()) {
    let got;
    assert.doesNotThrow(() => { got = eye.trackDamage(20, bad); }, `hold #${n}`);
    assert.equal(got, null, `hold #${n}`);
  }
  const fn = Object.assign(() => {}, { x: 0, y: 0, map: null, known: false });
  assert.equal(eye.trackDamage(20, fn), null, 'a function is no hold'); assert.equal(fn.known, false, 'and is not written');
  // The monster leaves the live list: its hold stays, and scrolls with the player.
  p.live.monsters = []; p.tracks.delete('monster:20');
  assert.equal(eye.trackDamage(20, HOLD()), null, 'a bare id with a fresh hold is nothing');
  const before = eye.trackDamage(20, hold)?.x;
  assert.deepEqual(hold, { x: 105, y: 104, map: p.live.map, known: true }, 'no answer writes nothing');
  p.tracks.set('self', { x: 102, y: 101 });
  assert.ok(Math.abs(eye.trackDamage(20, hold)?.x - (before - 12)) < 1e-9, 'one cell east of the player');
  observed = false; // lost observation does not stop a kept place (Damage.js:346)
  assert.ok(eye.trackDamage(20, hold));
  observed = true;
  // A new map frees it (MapRenderer.js:194,239); an unknown map name is still a name.
  p.live.map = 'other_map';
  assert.equal(eye.trackDamage(20, hold), null);
  p.live.map = undefined;
  assert.ok(eye.trackDamage(20, hold), 'the map it was seen on');
  // An unobserved minimap places no unknown entity, and the player's own place is still the player's.
  const q = page({ observed: () => false }); q.eye.open(true); q.step(240);
  for (const target of [10, 20, 30]) assert.deepEqual(answer(q.eye.trackDamage(target, HOLD())), answer(q.eye.projectDamage(target, [0, 0, 0])), `unobserved ${target}`);
  assert.equal(q.eye.trackDamage(20, HOLD()), null); assert.ok(q.eye.trackDamage(10, HOLD()));
  // The player's place: its own tracked cell first, the live list's only when it has none (null or undefined alike).
  for (const none of [null, undefined]) {
    const r = page({ position: key => key === 'self' ? none : p.tracks.get(key) ?? null }); r.live.playerY = 102; r.eye.open(false); r.step();
    assert.deepEqual(answer(r.eye.trackDamage(10, HOLD())), answer(r.eye.projectDamage(10, [0, 0, 0])), `self from the live list (${none})`);
    const h = HOLD(); r.eye.trackDamage(10, h);
    assert.deepEqual([h.x, h.y], [100, 102], `the live list's player cell (${none})`);
    r.eye.destroy();
  }
  // No live list: nothing is placed and a kept place is not drawn (there is no camera to draw it through).
  let src = null;
  const s = page({ live: () => src }); src = s.live; s.eye.open(false); s.step();
  const k = HOLD(); assert.ok(s.eye.trackDamage(20, k));
  src = null;
  assert.equal(s.eye.trackDamage(20, k), null); assert.equal(s.eye.trackDamage(20, HOLD()), null);
  s.eye.destroy();
  // Ids that are no entity's (0, negative, fractional, past the safe integers) place nothing, even when the live list holds a row with that very id or the player has it.
  const odd = page({ selfId: () => 0 });
  odd.live.monsters.push({ id: 0, x: 101, y: 101 }, { id: -1, x: 102, y: 101 }, { id: 2 ** 53, x: 103, y: 101 }, { id: 1.5, x: 104, y: 101 }, { id: 7, x: 105, y: 101 }, { id: 1, x: 106, y: 101 });
  odd.eye.open(false); odd.step();
  for (const id of [0, -1, 2 ** 53, 1.5, '0', '-1', '1.5']) {
    const h = HOLD();
    assert.equal(odd.eye.projectDamage(id, [0, 0, 0]), null, `project ${id}`); assert.equal(odd.eye.trackDamage(id, h), null, `track ${id}`);
    assert.equal(h.known, false, `nothing written for ${id}`);
  }
  assert.ok(odd.eye.projectDamage(7, [0, 0, 0]) && odd.eye.trackDamage(7, HOLD()), 'an ordinary id in the same list is placed');
  assert.ok(odd.eye.trackDamage(1, HOLD()), 'and the first id there is');
  odd.eye.destroy();
  // A player id that is not a finite number is nobody's: monster 1 is monster 1 even when selfId answers true (Number(true) is 1).
  const truthy = page({ selfId: () => true }); truthy.live.monsters.push({ id: 1, x: 106, y: 101 }); truthy.eye.open(false); truthy.step();
  const one = HOLD(); truthy.eye.trackDamage(1, one);
  assert.deepEqual([one.x, one.y], [106, 101], 'the monster, not the player');
  // A never seen number on a live list with no map name (null) is still not drawn: a hold is drawn only once it was written.
  truthy.live.map = null;
  assert.equal(truthy.eye.trackDamage(77, HOLD()), null);
  truthy.eye.destroy();
  // A player found in the live list, not a monster: its own tracked cell.
  const pl = HOLD(); eye.trackDamage(30, pl);
  assert.deepEqual([pl.x, pl.y], [99, 105]);
  // A closed eye and a hidden tab answer nothing and write nothing.
  p.document.visibilityState = 'hidden'; p.listeners.get('visibilitychange')();
  const hidden = HOLD();
  for (const target of [10, 30]) assert.equal(eye.trackDamage(target, hidden), null, 'hidden');
  assert.equal(hidden.known, false);
  p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')(); p.step();
  eye.close();
  for (const target of [10, 20, 30]) assert.equal(eye.trackDamage(target, HOLD()), null, 'closed');
  q.eye.destroy(); eye.destroy();
});

// Q3 R4: the kept position is the entity's last seen place (Damage.js:346 keeps the entity, render :583-650 reads entity.position each frame, so a number whose
// entity left the scene stays where it was last). The frame's lookup writes the number's own hold in place and builds nothing.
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
// R5: numbers no longer ask projectDamage for a kept position; the holds it hands out are the effects' (fxProject, spawnSpot). Their two rules,
// asked directly: a new map frees one (MapRenderer.js:194,239), lost observation does not stop one (Damage.js:346 keeps the entity).
test('R5 an effect hold from projectDamage is freed by a new map and is not stopped by lost observation', () => {
  let observed = true;
  const p = page({ observed: () => observed }), { eye } = p;
  eye.open(false); p.step();
  const held = eye.projectDamage(20, [0, 0, 0])?.held;
  assert.ok(held, 'the eye hands out a hold with its answer');
  p.live.monsters = []; p.tracks.delete('monster:20');
  observed = false;
  assert.ok(eye.projectDamage(held, [0, 0, 0]), 'lost observation does not stop it');
  observed = true;
  p.live.map = 'other_map';
  assert.equal(eye.projectDamage(held, [0, 0, 0]), null, 'a new map frees it');
  eye.destroy();
});
test('R5 a number has one hold from its spawn: every frame hands the eye that same object, and no frame builds one', () => {
  const asked = [];
  const p = page(), { eye } = p;
  eye.open(false); p.step();
  const gl = scene(p);
  const view = createDamageFxView({ document: gl.document, now: () => 5000, requestFrame: () => {}, eyeLayer: eye.damageLayer,
    project: (entity, position) => eye.projectDamage(entity, position), track: (entity, hold) => { asked.push(hold); return eye.trackDamage(entity, hold); }, layers: () => ({ log: false, eye: true }) });
  view.onCue({ kind: 'hit', entity: 20, damage: 7, t: 5000, facts: { s: 10, t: 20, tk: 'mob' } });
  view.onCue({ kind: 'hit', entity: 20, damage: 8, t: 5000, facts: { s: 10, t: 20, tk: 'mob' } });
  gl.host.settle();
  for (let n = 0; n < 5; n++) view.render(5000);
  assert.equal(asked.length, 2 + 2 * 5, 'asked once at each spawn, then once per number per frame');
  assert.notEqual(asked[0], asked[1], 'each number its own hold');
  assert.ok(asked.every((hold, n) => hold === asked[n % 2]), 'the same two objects throughout');
  assert.deepEqual(asked[0], { x: 105, y: 104, map: p.live.map, known: true }, 'the entity, written in place');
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
    project: (entity, position) => eye.projectDamage(entity, position), track: (entity, hold) => eye.trackDamage(entity, hold), layers: () => ({ log: false, eye: true }) });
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
// Q3 R5 (RETRO-r5, review R4-1): Damage.js:346 keeps one entity object and render :583-650 reads entity.position every frame, so a number
// stays where its entity was last seen, whichever table saw it last. Six scenarios through the public entries: the real eye, the real
// view, and the track app.js connectCombatCues hands the view (read from app.js and run against this eye, as the page runs it).
function appTrack(eye) {
  const source = playerPageSource();
  const start = source.indexOf('eyeLayer: () => odinDamageView?.damageLayer() ?? null,'), end = source.indexOf('}) };', start);
  assert.ok(start > 0 && end > start, 'app.js connectCombatCues hands the view the eye\'s layer');
  const wired = source.slice(start, end).match(/\btrack: (.+?)\s*,?\s*$/m)?.[1];
  return wired ? vm.runInNewContext(`(${wired})`, { odinDamageView: eye }) : null; // the page's own expression, with the page's name for the eye
}
async function lastSeen(lane) {
  await import('../ops/ro-stack/dashboard/archive/self-written/odin-ground.js');
  const sighted = 'CDEF'.includes(lane);
  const p = fixture(); Object.assign(globalThis, p.globals);
  p.document.removeEventListener = () => {}; p.button.removeEventListener = () => {};
  p.log.offsetLeft = 17; p.log.offsetTop = 29;
  const live = { map: 'prt_fild08', playerId: 999, playerX: 100, playerY: 100, monsters: [], players: [] };
  const tracks = new Map([['self', { x: 100, y: 100 }]]);
  const selfRow = { id: 10, x: 100, y: 100, identity: { k: 'self' } }, mobRow = { id: 20, x: 103, y: 102, identity: { k: 'mob20' } };
  let sight = { map: 'prt_fild08', selfId: 10, entities: [selfRow], units: [], blocked: false };
  const eye = globalThis.roOdinEye.mount({ ...p.options, live: () => live, selfId: () => 10, position: k => tracks.get(k) ?? null,
    ...(sighted ? { sight: () => sight, ground: { draw: () => false, close() {} }, observed: () => true } : {}) });
  eye.open(false); p.step();
  const gl = scene({ ...p, eye });
  const view = createDamageFxView({ document: gl.document, now: () => 5000, requestFrame: () => {}, eyeLayer: eye.damageLayer,
    project: (e, pos) => eye.projectDamage(e, pos) ?? null, track: appTrack(eye), layers: () => ({ log: false, eye: true }) });
  const at = () => { p.step(16); view.render(5000); const n = gl.numbers(view)[0]; return n?.style.visibility === '' ? { x: parseFloat(n.style.left), y: parseFloat(n.style.top) } : null; };
  const place = () => { const a = eye.projectDamage(20, [0, 0, 0]); return a && { x: a.x, y: a.y }; }; // where the scene puts the entity now
  const mobLive = (x, y) => { live.monsters = [{ id: 20, x, y }]; tracks.set('monster:20', { x, y }); };
  const mobGone = () => { live.monsters = []; tracks.delete('monster:20'); };
  const sightSees = (x, y) => { mobRow.x = x; mobRow.y = y; sight = { ...sight, entities: [selfRow, mobRow] }; };
  const sightLoses = () => { sight = { ...sight, entities: [selfRow] }; };
  const spawn = () => { view.onCue({ kind: 'hit', entity: 20, damage: 246, t: 5000, facts: { s: 10, t: 20, tk: 'mob' } }); gl.host.settle(); };
  return { p, eye, at, place, mobLive, mobGone, sightSees, sightLoses, spawn, setSight: patch => { sight = { ...sight, ...patch }; } };
}
// The number's own offset from its anchor (motion at elapsed 0), the same in every frame of a scenario.
const offsetOf = (drawn, anchor) => { assert.ok(drawn && anchor, `drawn ${JSON.stringify(drawn)} and placed ${JSON.stringify(anchor)}`); return { x: drawn.x - anchor.x, y: drawn.y - anchor.y }; };
const same = (a, b, label) => assert.ok(a && b && Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3, `${label}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
const LIVE_CELL = 12, SIGHT_CELL = 35; // the fixture's 12 px per cell; sight stands on the ground's 35 px cell (odin-ground.js)
// The number's own offset from its anchor at elapsed 0, measured once on the live path (no sight camera in it). Each sight scenario's
// drawn place minus the scene's place for its entity (projectDamage) must equal it: that pins sight's camera, not only its deltas.
let reference = null;
async function numberOffset() {
  if (reference) return reference;
  const s = await lastSeen('A');
  s.mobLive(105, 104); s.spawn();
  reference = offsetOf(s.at(), s.place());
  s.eye.destroy();
  return reference;
}

test('R5 A live: hit, walked 3 cells, left the live list: the number stays where it was last seen (R3-1)', async () => {
  const s = await lastSeen('A');
  s.mobLive(105, 104); s.spawn();
  const first = s.at(), off = offsetOf(first, s.place());
  s.mobLive(108, 104);
  const walked = s.at();
  same(walked, { x: first.x + 3 * LIVE_CELL, y: first.y }, 'followed the walk');
  same(offsetOf(walked, s.place()), off, 'on the entity');
  s.mobGone();
  same(s.at(), walked, 'last seen, not the spawn');
  s.eye.destroy();
});
test('R5 B live: spawned while unknown, recognised, walked 1 cell, left: last seen', async () => {
  const s = await lastSeen('B');
  s.spawn();
  assert.equal(s.at(), null, 'nothing to place yet');
  s.mobLive(105, 104);
  const first = s.at();
  assert.ok(first, 'placed once recognised');
  s.mobLive(106, 104);
  const walked = s.at();
  same(walked, { x: first.x + LIVE_CELL, y: first.y }, 'followed the walk');
  s.mobGone();
  same(s.at(), walked, 'last seen');
  s.eye.destroy();
});
test('R5 C sight: spawned unknown to sight and live, sight then sees it, it walks 2 in sight and leaves sight: last seen', async () => {
  const s = await lastSeen('C');
  s.at(); s.spawn();
  assert.equal(s.at(), null, 'nothing to place yet');
  s.sightSees(103, 102);
  const first = s.at();
  assert.ok(first, 'placed once sight sees it');
  const off = offsetOf(first, s.place());
  same(off, await numberOffset(), "drawn on the place the scene gives it (sight camera, absolute)");
  s.sightSees(105, 102);
  const walked = s.at();
  same(walked, { x: first.x + 2 * SIGHT_CELL, y: first.y }, 'followed the walk on the ground\'s cells');
  same(offsetOf(walked, s.place()), off, 'on the entity');
  s.sightLoses();
  same(s.at(), walked, 'last seen, not hidden');
  s.eye.destroy();
});
test('R5 D sight then live: seen by sight at spawn, sight loses it while the live list has it, it walks 3 there and leaves: last seen', async () => {
  const s = await lastSeen('D');
  s.sightSees(103, 102); s.at(); s.spawn();
  const first = s.at();
  assert.ok(first, 'placed by sight');
  same(offsetOf(first, s.place()), await numberOffset(), "drawn on the place the scene gives it (sight camera, absolute)");
  s.sightLoses(); s.mobLive(103, 102);
  same(s.at(), first, 'the same cell from the live list: the same place (one camera, one unit)');
  s.mobLive(106, 102);
  const walked = s.at();
  same(walked, { x: first.x + 3 * SIGHT_CELL, y: first.y }, 'followed the walk, through sight\'s camera');
  s.mobGone();
  same(s.at(), walked, 'last seen, not where sight last saw it');
  s.eye.destroy();
});
test('R5 E live then sight: spawned on the live path, sight then sees it walk 2, it leaves both: last seen', async () => {
  const s = await lastSeen('E');
  s.setSight({ selfId: 999 }); // sight has no player yet: the live path places the spawn
  s.sightSees(110, 102); // sight lists the monster elsewhere, but without the player it is no answer (projectDamage's rule)
  s.mobLive(102, 102); s.at(); s.spawn();
  const spawned = s.at();
  assert.ok(spawned, 'placed by the live list');
  s.mobLive(103, 102);
  const first = s.at();
  same(first, { x: spawned.x + LIVE_CELL, y: spawned.y }, 'it follows the live list, not sight\'s row, while sight has no player');
  s.setSight({ selfId: 10 }); s.sightSees(103, 102);
  const seen = s.at(), off = offsetOf(seen, s.place());
  same(off, await numberOffset(), "drawn on the place the scene gives it (sight camera, absolute)");
  s.sightSees(105, 102); s.mobLive(105, 102);
  const walked = s.at();
  same(walked, { x: seen.x + 2 * SIGHT_CELL, y: seen.y }, 'followed the walk');
  same(offsetOf(walked, s.place()), off, 'on the entity');
  s.sightLoses(); s.mobGone();
  same(s.at(), walked, 'last seen, not the spawn');
  s.eye.destroy();
});
test('R5 F sight: seen, walked 2 in sight, left sight: last seen; a new sight map frees it', async () => {
  const s = await lastSeen('F');
  s.sightSees(103, 102); s.at(); s.spawn();
  const first = s.at(), off = offsetOf(first, s.place());
  same(off, await numberOffset(), "drawn on the place the scene gives it (sight camera, absolute)");
  s.sightSees(105, 102);
  const walked = s.at();
  same(walked, { x: first.x + 2 * SIGHT_CELL, y: first.y }, 'followed the walk');
  same(offsetOf(walked, s.place()), off, 'on the entity');
  s.sightLoses();
  same(s.at(), walked, 'last seen');
  s.setSight({ map: 'geffen' });
  assert.equal(s.at(), null, 'Damage.free: kept from another map, not drawn on this one');
  s.eye.destroy();
});
test('R5 the number is asked where its entity is only through the hold app.js hands on (wiring read from app.js)', async () => {
  const s = await lastSeen('A');
  const track = appTrack(s.eye), hold = { x: 0, y: 0, map: null, known: false };
  s.mobLive(105, 104);
  assert.ok(track(20, hold), 'the page\'s track places the entity');
  assert.deepEqual(hold, { x: 105, y: 104, map: 'prt_fild08', known: true }, 'and writes the hold it was handed');
  s.mobGone();
  assert.ok(track(20, hold), 'the hold answers once the entity left');
  s.eye.destroy();
});

if (process.env.G211_DAMAGE_EYE_PROBE !== '1') {
  const target = new URL('../ops/ro-stack/dashboard/odin-eye-damage.js', import.meta.url).href;
  const mutants = [
    ['delete-projection-call', 'projectPointInto(out, p, selfCell, position);', 'return null;'],
    // R4 M02: retention, each half restored to the old "hide once it left the live list".
    ['m02-eye-issues-no-hold', 'else damageHolds.add(hold = { x: p.x, y: p.y, map: live.map });', 'else hold = { x: p.x, y: p.y, map: live.map };'],
    ['m02-eye-any-object-is-a-hold', 'const held = damageHolds.has(entity) ? entity : null;', "const held = entity && typeof entity === 'object' && 'x' in entity ? entity : null;"],
    ['m02-hold-survives-map-change', 'held.map === live.map ? held : null', 'true ? held : null'],
    ['m02-hold-stopped-by-observation', 'held.map === live.map ? held : null', 'safe(source.observed) !== false && held.map === live.map ? held : null'],
    ['wrong-self-id', 'const selfId = safe(source.selfId);', 'const selfId = live.playerId;'],
    ['wrong-monster-id-map', "if (record) p = actorInto('monster', record, id);", "if (record) p = actorInto('player', record, id);"],
    ['drop-shard-clip', 'st.damage.style.clipPath =', 'st.damage.style.unusedClip ='],
    ['ignore-close', 'if (!st.opened || !visible() || !st.field) return null;', 'if (!visible() || !st.field) return null;'],
    // R3 MAJOR-2: trackDamage, the number frame's zero-allocation lookup: each of its decisions, deleted and changed.
    // Not here: dropping `st.field` from its guard is equivalent (st.opened implies st.field: finishClose runs before destroy nulls it); proof in REPORT (tools/equiv-track-field.mjs).
    ['track-ignores-close', 'if (!(st.opened && visible() && st.field)) return null;', 'if (!(visible() && st.field)) return null;'],
    ['track-ignores-hidden', 'if (!(st.opened && visible() && st.field)) return null;', 'if (!(st.opened && st.field)) return null;'],
    ['track-answers-when-any-holds', 'if (!(st.opened && visible() && st.field)) return null;', 'if (!(st.opened || visible() || st.field)) return null;'],
    ['track-guard-deleted', 'if (!(st.opened && visible() && st.field)) return null;', ''],
    // R5: the rest of trackDamage (one hold per number, written in place) and its helpers keepAt/liveCellOf are in test-g211-damage-gl-mutations.mjs (eyed-* rows),
    // whose runner also counts a TypeError as a kill; the R3/R4 rows of track()'s keep block went with that block (RETRO-r5: no source branches).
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
