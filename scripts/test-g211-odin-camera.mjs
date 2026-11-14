// G8L-211 K8: the eye's camera follows the hero (ops/ro-stack/dashboard/odin-eye-camera.js), as roBrowserLegacy Renderer/Camera.js:490-512.
// Oracle: Legacy's own Camera.js, run from the pinned verbatim fixture (scripts/lib/rbl-camera-legacy.mjs), frame by frame on the same ticks.
// The eye is driven through its public entries only (mount, open, close, projectDamage, trackDamage, effect) on the manual-clock fixture.
// Geometry (the eye's own constants, odin-eye.js:18): CELL 6, ZM 2, FEET 18; the scene's cell is odin-ground.js project(1, 1, 35 / ZM).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { legacyCamera, legacyPreferenceDefaults } from './lib/rbl-camera-legacy.mjs';
import { scanFrameAllocations } from './lib/odin-eye-alloc-lint.mjs';

const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../tests/ops/odin-eye-fixture.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
const { fixture } = fixtureModule.exports;
await import('../ops/ro-stack/dashboard/odin-ground.js');
await import('../ops/ro-stack/dashboard/odin-eye-camera.js');
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');
const CAMERA = globalThis.roOdinEyeCamera;
const CELL = 6, ZM = 2, FEET = 18, SCENE = globalThis.roOdinGround.project(1, 1, 35 / ZM);
const SIGHT_X = SCENE.x / CELL, SIGHT_Y = -SCENE.y / CELL;
const settled = () => new Promise(resolve => setImmediate(resolve));
const near = (actual, expected, message, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} != ${expected}`);

// ---------- a hero walking (Legacy EntityWalk moves an entity cell to cell at its speed, in a straight line between cells) ----------
const ROUTE = [[150, 180], [151, 180], [152, 180], [153, 180], [154, 181], [155, 182], [156, 183], [156, 184], [156, 185]];
function walkAt(elapsed, msPerCell) {
  const steps = elapsed / msPerCell, i = Math.min(Math.floor(steps), ROUTE.length - 1);
  if (i >= ROUTE.length - 1) return ROUTE.at(-1);
  const k = steps - i, [ax, ay] = ROUTE[i], [bx, by] = ROUTE[i + 1];
  return [ax + (bx - ax) * k, ay + (by - ay) * k];
}
// Frame ticks: every `interval` ms until the walk has ended and the hero stood still for a second and a half.
function ticks(interval, msPerCell, start = 5000) {
  const out = [], end = msPerCell * (ROUTE.length - 1) + 1500;
  for (let t = 0; t <= end; t += interval) out.push(start + t);
  return out;
}

test('Legacy parity: three walking speeds x ticks of 16, 33 and 100 ms, every frame within 1e-6 of a whole Legacy frame (Camera.update toward the frame before, then walkProcess)', () => {
  const report = [];
  for (const msPerCell of [100, 150, 300]) for (const interval of [16, 33, 100]) {
    const ours = CAMERA.create(), legacy = legacyCamera(), frames = ticks(interval, msPerCell);
    let worst = 0, moved = 0;
    frames.forEach((tick, n) => {
      const [x, y] = walkAt(tick - frames[0], msPerCell);
      if (n === 0) legacy.init(x, y, tick); else legacy.frame(x, y, tick);
      CAMERA.follow(ours, 'prt_fild08', x, y, tick);
      worst = Math.max(worst, Math.abs(ours.x - legacy.x), Math.abs(ours.y - legacy.y));
      assert.ok(Math.abs(ours.x - legacy.x) <= 1e-6 && Math.abs(ours.y - legacy.y) <= 1e-6, `${msPerCell}ms/cell ${interval}ms frame ${n}: ours ${ours.x},${ours.y} legacy ${legacy.x},${legacy.y}`);
      near(ours.lagX, x - legacy.x, 'lag x is the hero less the camera'); near(ours.lagY, y - legacy.y, 'lag y');
      if (Math.abs(ours.lagX) > 0.05) moved++;
    });
    assert.ok(moved > 0, `${msPerCell}ms/cell ${interval}ms: the camera really trails a walking hero`);
    report.push(`${msPerCell}ms/cell @${interval}ms: ${frames.length} frames, worst |ours - legacy| = ${worst}`);
  }
  console.log(report.join('\n'));
});

test('Legacy parity: uneven ticks, a long frame (lerp capped at 1.0) and smooth off', () => {
  const uneven = [0, 16, 32, 65, 165, 166, 500, 516, 532, 900, 916];
  for (const smooth of [true, false]) {
    const ours = CAMERA.create(), legacy = legacyCamera();
    uneven.forEach((offset, n) => {
      const tick = 7000 + offset, [x, y] = walkAt(offset * 1.7, 150);
      if (n === 0) legacy.init(x, y, tick, smooth); else legacy.frame(x, y, tick);
      CAMERA.follow(ours, 'prt_fild08', x, y, tick, smooth);
      near(ours.x, legacy.x, `smooth=${smooth} frame ${n} x`); near(ours.y, legacy.y, `smooth=${smooth} frame ${n} y`);
    });
  }
  // A frame longer than 1 / 0.006 ms puts the camera on the hero (Camera.js:491 min(..., 1.0)), never past it.
  const cam = CAMERA.create();
  // Its target is the frame before's hero (101): on it, the hero one cell on.
  CAMERA.follow(cam, 'm', 100, 100, 0); CAMERA.follow(cam, 'm', 101, 100, 16); CAMERA.follow(cam, 'm', 102, 100, 516);
  assert.equal(cam.x, 101); assert.equal(cam.lagX, 1);
  CAMERA.follow(cam, 'm', 102, 100, 1016);
  assert.equal(cam.x, 102); assert.equal(cam.lagX, 0);
});

test('Legacy default: Preferences.smooth is true (Preferences/Camera.js:19), the eye follows smoothly', () => {
  assert.deepEqual(legacyPreferenceDefaults(), { smooth: true });
  assert.equal(CAMERA.SMOOTH, legacyPreferenceDefaults().smooth);
  assert.equal(CAMERA.RATE, 0.006);
});

test('camera rules: a first frame, a new map and a warp stand on the hero (Camera.init); a short step follows', () => {
  const cam = CAMERA.create();
  assert.equal(cam.ready, false);
  CAMERA.follow(cam, 'a', 100, 100, 0);
  assert.deepEqual([cam.x, cam.y, cam.lagX, cam.lagY, cam.ready], [100, 100, 0, 0, true], 'first frame: on the hero');
  CAMERA.follow(cam, 'a', 101, 100, 16);
  assert.ok(cam.lagX > 0.8, 'a step: the camera trails');
  CAMERA.follow(cam, 'b', 101, 100, 32);
  assert.deepEqual([cam.x, cam.lagX], [101, 0], 'a new map: on the hero');
  // Exactly 6 cells is still a walk; past 6 (on the diagonal too) is a warp, as app.js updateMinimapTrack draws it.
  CAMERA.follow(cam, 'b', 107, 100, 48);
  assert.ok(cam.lagX > 5, 'six cells: followed');
  CAMERA.follow(cam, 'b', 107, 100, 1000);
  CAMERA.follow(cam, 'b', 111.3, 104.3, 1016);
  assert.deepEqual([cam.x, cam.y, cam.lagX, cam.lagY], [Math.fround(111.3), Math.fround(104.3), 111.3 - Math.fround(111.3), 104.3 - Math.fround(104.3)], 'hypot 6.08: a warp');
  CAMERA.follow(cam, 'b', 112, 105, 1032);
  assert.ok(cam.lagX > 0.5 && cam.lagY > 0.5, 'then it follows again');
  CAMERA.release(cam);
  assert.deepEqual([cam.ready, cam.lagX, cam.lagY], [false, 0, 0]);
  CAMERA.follow(cam, 'b', 113, 105, 1048);
  assert.deepEqual([cam.x, cam.lagX], [113, 0], 'released: the next frame stands on the hero');
  assert.equal(cam.updates, 8);
  // snap and update on their own (the eye only calls follow): the smooth branch and its absence.
  const raw = CAMERA.create();
  // Camera.init keeps its tick (:273): the first update after it lerps from then. (Through follow that frame's target is where the snap
  // stood, so only snap and update on their own show it.)
  CAMERA.snap(raw, 10, 20, 500);
  CAMERA.update(raw, 11, 20, 600, true);
  near(raw.x, Math.fround(10 + 0.6), 'after a snap: 0.6 of the way at 100 ms from its tick');
  CAMERA.update(raw, 11, 20, 700, false);
  assert.deepEqual([raw.x, raw.lagX, raw.lastTick], [11, 0, 700], 'smooth off: on the target');
  CAMERA.update(raw, 12, 25, 800, true);
  near(raw.x, Math.fround(11 + 0.6), 'smooth: 0.6 of the way at 100 ms');
  near(raw.y, Math.fround(20 + 5 * 0.6), 'smooth y: 0.6 of the way at 100 ms');
  assert.deepEqual([raw.lagX, raw.lagY], [12 - raw.x, 25 - raw.y], 'update alone: the lag is its target less the camera');
});

// ---------- the eye ----------
const rng = seed => { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; };
// One eye on the manual clock. camera:false mounts it without the camera module (the camera stands on the hero, as before K8).
// minimap: the ground fails and the minimap picture is cut instead; tracked: false gives no position track (the live cell only); reads counts position('self').
function eye({ camera = true, scene = null, sight = null, count = null, minimap = null, tracked = true, reads = null } = {}) {
  const p = fixture();
  Object.assign(globalThis, p.globals);
  const hero = { x: 100, y: 100 }, live = { map: 'prt_fild08', playerX: 100, playerY: 100,
    monsters: [{ id: 20, x: 103, y: 101 }], players: [{ id: 30, x: 98, y: 102, name: 'b' }] };
  const grounds = [], world = { live };
  const ground = { draw(ctx, view) { grounds.push({ x: view.x, y: view.y, map: view.map }); return !minimap; }, close() {} };
  const saved = globalThis.roOdinEyeCamera;
  if (!camera) delete globalThis.roOdinEyeCamera;
  else if (count) globalThis.roOdinEyeCamera = Object.freeze({ ...CAMERA, follow: (...args) => { count.n++; return CAMERA.follow(...args); } });
  try {
    const api = globalThis.roOdinEye.mount({ ...p.options, ground, live: () => world.live, selfId: () => 10,
      // tracked: true (the track), false (null), 'missing' (undefined) or 'throws'.
      position: key => { if (key !== 'self' || !tracked) return null; if (tracked === 'missing') return undefined; if (tracked === 'throws') throw Error('track'); if (reads) reads.n++; return hero; }, map: () => minimap,
      ...(scene ? { scene } : {}), ...(sight ? { sight: sight.view, sightActive: () => true } : {}) });
    return { ...p, eye: api, hero, live, world, grounds };
  } finally { globalThis.roOdinEyeCamera = saved; }
}
const DRAWS = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'drawImage', 'fillText', 'strokeText', 'clearRect', 'putImageData']);
const TRANSFORM = new Set(['save', 'restore', 'translate']);
// One canvas call as text; pixel buffers by their size and a checksum (the fixture's ImageData carries the whole field).
const callText = ([name, args]) => `${name}(${args.map(arg => ArrayBuffer.isView(arg?.data) ? `ImageData#${arg.data.length}:${arg.data.reduce((s, v, i) => (s + v * (i % 251 + 1)) % 1000003, 0)}`
  : typeof arg === 'object' && arg !== null ? (arg.tagName ?? arg.constructor?.name ?? 'object') : String(arg)).join(',')})`;

test('eye: a hero standing still is drawn exactly as before K8 (same draw calls, same arguments, same projections)', async () => {
  const real = Math.random, runs = [];
  try {
    for (const camera of [false, true]) {
      Math.random = rng(611);
      const h = eye({ camera });
      h.eye.open(false);
      for (let n = 0; n < 40; n++) h.step(16);
      const f = h.eye.field();
      runs.push({ calls: h.calls.filter(([name, args]) => !(TRANSFORM.has(name) && (name !== 'translate' || (args[0] === 0 && args[1] === 0)))).map(callText), grounds: h.grounds,
        monster: h.eye.projectDamage(20, [0, 0, 0]), player: h.eye.projectDamage(30, [0.5, 0, 1]), self: h.eye.projectDamage(10, [0, 0, 0]), win: { x: f.win.x, y: f.win.y } });
      h.eye.destroy();
    }
  } finally { Math.random = real; }
  const [before, after] = runs;
  assert.ok(before.calls.filter(text => DRAWS.has(text.slice(0, text.indexOf('(')))).length > 100, 'the frames really drew');
  const first = after.calls.findIndex((call, n) => call !== before.calls[n]);
  assert.deepEqual([first, after.calls.length], [-1, before.calls.length], `every canvas call and argument, a zero translate aside (first difference: ${after.calls[first]} vs ${before.calls[first]})`);
  assert.deepEqual(after.grounds, before.grounds, 'the ground is cut around the same cell');
  assert.deepEqual(after.grounds.at(-1), { x: 100, y: 100, map: 'prt_fild08' });
  for (const key of ['monster', 'player', 'self']) assert.deepEqual({ x: after[key].x, y: after[key].y }, { x: before[key].x, y: before[key].y }, key);
  assert.deepEqual({ x: after.monster.x, y: after.monster.y }, { x: after.win.x + 3 * CELL * ZM, y: after.win.y + (FEET - 1 * CELL) * ZM }, 'hero = camera = origin');
});

// Walk the eye's hero and Legacy's camera on the same ticks; after every frame, hand the frame's camera to `check`.
function walkEye(h, msPerCell, interval, check) {
  const legacy = legacyCamera(), start = h.options.now();
  h.eye.open(false); // one frame later the eye's first frame stands on the hero
  let n = 0;
  for (let elapsed = 0; elapsed <= msPerCell * (ROUTE.length - 1) + 600; elapsed += interval) {
    const tick = start + interval + elapsed, [x, y] = walkAt(elapsed, msPerCell);
    h.hero.x = x; h.hero.y = y;
    h.step(interval);
    assert.equal(h.options.now(), tick);
    if (n++ === 0) legacy.init(x, y, tick); else legacy.frame(x, y, tick);
    check({ x, y, camX: legacy.x, camY: legacy.y, lagX: x - legacy.x, lagY: y - legacy.y, n });
  }
  return n;
}

test('eye: walking, the ground is cut around the camera and markers, hero and numbers move by its lag (live path)', () => {
  for (const [msPerCell, interval] of [[100, 16], [150, 33], [300, 100]]) {
    const h = eye(), f = () => h.eye.field();
    let trailed = 0;
    walkEye(h, msPerCell, interval, ({ x, y, camX, camY, lagX, lagY }) => {
      const g = h.grounds.at(-1);
      near(g.x, camX, 'ground centre x is the camera'); near(g.y, camY, 'ground centre y is the camera');
      // The markers and the hero sit in one translate by the lag, on the markers' scale.
      const moves = h.calls.filter(([name]) => name === 'translate');
      const [tx, ty] = moves.at(-1)[1];
      near(tx, lagX * CELL, 'markers x'); near(ty, -lagY * CELL, 'markers y');
      const monster = h.eye.projectDamage(20, [0, 0, 0]);
      near(monster.x, f().win.x + (103 - camX) * CELL * ZM, 'monster number x'); near(monster.y, f().win.y + (FEET - (101 - camY) * CELL) * ZM, 'monster number y');
      const self = h.eye.projectDamage(10, [0, 0, 0]);
      near(self.x, f().win.x + (x - camX) * CELL * ZM, 'hero number x'); near(self.y, f().win.y + (FEET - (y - camY) * CELL) * ZM, 'hero number y');
      const hold = {};
      const tracked = h.eye.trackDamage(20, hold);
      near(tracked.x, f().win.x + (103 - camX) * CELL * ZM, 'tracked number x'); near(tracked.y, f().win.y + (FEET - (101 - camY) * CELL) * ZM, 'tracked number y');
      if (Math.abs(lagX) > 0.1) trailed++;
    });
    assert.ok(trailed > 2, `${msPerCell}/${interval}: the camera trailed`);
    h.eye.destroy();
  }
});

test('eye: walking with sight, the scene and sight numbers move by the lag on the ground scale; a warp stands the camera on the hero', async () => {
  const draws = [];
  const scene = { setActive() {}, draw(ctx) { draws.push(ctx); }, presentSkillSight() { return 0; } };
  let identity = { base: 1 };
  const sightEntities = () => [{ id: 10, x: h.hero.x, y: h.hero.y, identity }, { id: 20, x: 103, y: 101, identity: { base: 20 } }];
  const sight = { view: () => ({ map: 'prt_fild08', selfId: 10, entities: sightEntities() }) };
  const h = eye({ scene, sight });
  await settled();
  let checked = 0;
  walkEye(h, 150, 16, ({ camX, camY, lagX, lagY, n }) => {
    if (n === 0) return;
    const moves = h.calls.filter(([name]) => name === 'translate'), [tx, ty] = moves.at(-1)[1];
    near(tx, lagX * SCENE.x, 'scene x'); near(ty, lagY * SCENE.y, 'scene y');
    const monster = h.eye.projectDamage(20, [0, 0, 0]);
    near(monster.x, h.eye.field().win.x + (103 - camX) * SIGHT_X * CELL * ZM, 'sight number x');
    near(monster.y, h.eye.field().win.y + (FEET - (101 - camY) * SIGHT_Y * CELL) * ZM, 'sight number y');
    checked++;
  });
  assert.ok(checked > 10 && draws.length > 10, 'the scene drew through the translate');
  // A warp within the map (a new self, Damage.free / EffectManager.free / Camera.init): the next frame stands on the hero.
  h.hero.x += 1; h.step(16);
  assert.ok(Math.abs(h.calls.filter(([name]) => name === 'translate').at(-1)[1][0]) > 1, 'walking: trailing');
  identity = { base: 2 }; h.hero.x += 1; h.step(16); h.step(16);
  assert.deepEqual(Array.from(h.calls.filter(([name]) => name === 'translate').at(-1)[1], Math.abs), [0, 0], 'after a warp: on the hero (the fixture records in its own realm)');
  const monster = h.eye.projectDamage(20, [0, 0, 0]);
  near(monster.x, h.eye.field().win.x + (103 - h.hero.x) * SIGHT_X * CELL * ZM, 'after a warp: numbers on the hero');
  h.eye.destroy();
});

test('eye: a new live map stands the camera on the hero that same frame', () => {
  const h = eye();
  h.eye.open(false); h.step(16);
  for (let n = 1; n <= 5; n++) { h.hero.x = 100 + n * 0.3; h.step(16); }
  assert.ok(Math.abs(h.grounds.at(-1).x - h.hero.x) > 0.1, 'trailing');
  h.live.map = 'pay_fild01'; h.hero.x = 50; h.hero.y = 60; h.step(16);
  assert.deepEqual(h.grounds.at(-1), { x: 50, y: 60, map: 'pay_fild01' });
  h.eye.destroy();
});

// R1 (PR #639 review F1): Legacy's frame order end to end, the reviewer's four walks (scenarios.mjs S6): 60 cells, a step up every 3,
// ground scale 35 px a cell, every frame within 0.5 px (and within 1e-6 cells) of Legacy's camera.
test('Legacy frame order: the camera follows the frame before\'s hero (reviewer S6, 4 paces x frame gaps, <= 0.5 px)', () => {
  const route = Array.from({ length: 61 }, (_, i) => [150 + i, 180 + Math.floor(i / 3)]);
  const walk = (elapsed, ms) => {
    const s = Math.max(0, elapsed) / ms, i = Math.min(Math.floor(s), route.length - 1);
    if (i >= route.length - 1) return route.at(-1);
    const k = s - i, [ax, ay] = route[i], [bx, by] = route[i + 1];
    return [ax + (bx - ax) * k, ay + (by - ay) * k];
  };
  for (const [ms, dt] of [[150, 16], [100, 16], [150, 33], [150, 100]]) {
    const ours = CAMERA.create(), legacy = legacyCamera();
    let worst = 0, trailed = 0;
    for (let n = 0, t = 60000; n < Math.ceil((ms * 12 + 1500) / dt); n++, t += dt) {
      const [x, y] = walk(n * dt, ms);
      if (n === 0) legacy.init(x, y, t); else legacy.frame(x, y, t);
      CAMERA.follow(ours, 'm', x, y, t);
      const px = Math.max(Math.abs(ours.x - legacy.x), Math.abs(ours.y - legacy.y)) * 35;
      worst = Math.max(worst, px);
      near(ours.lagX, x - legacy.x, `${ms}/${dt} frame ${n}: lag x is this frame's hero less Legacy's camera`);
      if (x - legacy.x > 1) trailed++;
    }
    assert.ok(worst <= 0.5 && worst <= 35e-6, `${ms}ms/cell @${dt}ms: worst ${worst} px`);
    assert.ok(trailed > 3, `${ms}/${dt}: Legacy's camera really trails by more than a cell`);
  }
});

// R1: a long frame of a walking hero (the reviewer's S1: gaps of 120 ms to 2 s, up to 20 cells in one frame) is no warp: Legacy's lerp
// goes on. A jump past what any walk covers in that time (rAthena MIN_WALK_SPEED, a cell per 20 ms) still is one.
test('Legacy frame order: long frames of a walking hero stay with Legacy; a jump no walk could make in the gap stands on the hero', () => {
  const route = Array.from({ length: 61 }, (_, i) => [150 + i, 180 + Math.floor(i / 3)]);
  const walk = (elapsed, ms) => {
    const s = Math.max(0, elapsed) / ms, i = Math.min(Math.floor(s), route.length - 1);
    if (i >= route.length - 1) return route.at(-1);
    const k = s - i, [ax, ay] = route[i], [bx, by] = route[i + 1];
    return [ax + (bx - ax) * k, ay + (by - ay) * k];
  };
  const gaps = new Map([[20, 120], [40, 250], [60, 700], [80, 2000], [100, 166], [110, 167], [120, 168]]);
  for (const ms of [100, 150]) {
    const ours = CAMERA.create(), legacy = legacyCamera();
    let worst = 0, far = 0;
    for (let n = 0, t = 10000; n < 160; n++, t += gaps.get(n) ?? 16) {
      const [x, y] = walk(t - 10000, ms);
      if (n === 0) legacy.init(x, y, t); else legacy.frame(x, y, t);
      CAMERA.follow(ours, 'm', x, y, t);
      worst = Math.max(worst, Math.abs(ours.x - legacy.x), Math.abs(ours.y - legacy.y));
      if (x - legacy.x > 6) far++;
    }
    assert.ok(worst * 35 <= 0.5 && worst <= 1e-6, `${ms}ms/cell: worst ${worst * 35} px`);
    assert.ok(far > 0, `${ms}ms/cell: a long frame really left the hero past 6 cells from Legacy's camera`);
  }
  const cam = CAMERA.create();
  CAMERA.follow(cam, 'm', 100, 100, 0); CAMERA.follow(cam, 'm', 100.2, 100, 16);
  CAMERA.follow(cam, 'm', 125.1, 100, 516);
  assert.deepEqual([cam.x, cam.lagX], [100.19999694824219, 125.1 - 100.19999694824219], '24.9 cells in 500 ms: a walk (25 at a cell per 20 ms), Legacy lerps to the frame before');
  CAMERA.follow(cam, 'm', 125.1, 100, 532);
  CAMERA.follow(cam, 'm', 150.6, 100, 1032);
  assert.deepEqual([cam.x, cam.lagX], [Math.fround(150.6), 150.6 - Math.fround(150.6)], '25.5 cells in 500 ms: faster than any walk (25), a warp');
});

// R1 F2: a warp is a jump of the hero itself, past 6 cells from the frame before; neither the camera nor an older target is measured.
test('eye: a warp is measured from the frame before\'s hero, not from the camera or an older target', () => {
  for (const [name, jump, warp] of [['forward 5.9: 7+ from the camera and from two frames back, a walk', 5.9, false], ['back 6.5: under 6 from the camera, a warp', -6.5, true]]) {
    const h = eye(), legacy = legacyCamera();
    h.eye.open(false); h.step(16); legacy.init(100, 100, h.options.now());
    for (let n = 1; n <= 40; n++) { h.hero.x = 100 + n * 0.16; h.step(16); legacy.frame(h.hero.x, 100, h.options.now()); }
    const before = h.grounds.at(-1).x;
    near(before, legacy.x, `${name}: walking with Legacy`);
    assert.ok(h.hero.x - before > 1.5, `${name}: trailing by more than a cell and a half`);
    h.hero.x += jump; h.step(16);
    const camera = h.grounds.at(-1).x;
    if (warp) {
      assert.ok(Math.abs(h.hero.x - before) <= 6, `${name}: the camera was within 6 cells`);
      near(camera, Math.fround(h.hero.x), `${name}: on the hero`, 1e-9);
    } else {
      assert.ok(h.hero.x - before > 6 && h.hero.x - (h.hero.x - jump - 0.16) > 6, `${name}: the camera and the hero two frames back were past 6 cells`);
      legacy.frame(h.hero.x, 100, h.options.now());
      near(camera, legacy.x, `${name}: Legacy's lerp goes on`);
      assert.ok(h.hero.x - camera > 6, `${name}: no snap`);
    }
    h.eye.destroy();
  }
});

// R1 F3: a new live map is Camera.init however near its cell is (MapEngine.js:697-698), not only past the warp distance.
test('eye: a new live map with the hero 0 or 2 cells from where it was stands the camera on it that frame', () => {
  for (const step of [0, 2]) {
    const h = eye();
    h.eye.open(false); h.step(16);
    for (let n = 1; n <= 8; n++) { h.hero.x = 100 + n * 0.3; h.step(16); }
    assert.ok(h.hero.x - h.grounds.at(-1).x > 0.3, 'trailing');
    h.live.map = 'prt_in'; h.hero.x += step; h.step(16);
    const g = h.grounds.at(-1);
    assert.equal(g.map, 'prt_in');
    near(g.x, Math.fround(h.hero.x), `+${step}: on the hero`, 1e-9); near(g.y, 100, `+${step}: y`, 1e-9);
    h.hero.x += 0.3; h.step(16);
    assert.ok(h.hero.x - h.grounds.at(-1).x > 0.29, `+${step}: then it follows again`);
    h.eye.destroy();
  }
});

// R1 F4: sight on a new map (the live map and the hero's identity not yet changed) frees what it showed and puts the camera on the hero.
test('eye: sight moving to a new map, live map and identity unchanged, stands the camera on the hero the next frame', async () => {
  let sightMap = 'prt_fild08';
  const identity = { base: 1 }, other = { base: 20 }, scene = { setActive() {}, draw() {}, presentSkillSight() { return 0; } };
  const box = {};
  const sight = { view: () => ({ map: sightMap, selfId: 10, entities: [{ id: 10, x: box.h.hero.x, y: box.h.hero.y, identity }, { id: 20, x: 103, y: 101, identity: other }] }) };
  const h = box.h = eye({ scene, sight });
  await settled();
  h.eye.open(false); h.step(16);
  assert.ok(h.eye.projectDamage(20, [0, 0, 0]), 'sight read');
  for (let n = 1; n <= 8; n++) { h.hero.x = 100 + n * 0.3; h.step(16); }
  assert.ok(h.hero.x - h.grounds.at(-1).x > 0.3, 'trailing');
  sightMap = 'prt_fild09'; h.hero.x += 0.3; h.step(16);
  near(h.grounds.at(-1).x, h.hero.x, 'the frame sight moves: released before the world is drawn, no lag', 1e-9);
  assert.equal(h.live.map, 'prt_fild08', 'the live map has not changed');
  h.eye.projectDamage(20, [0, 0, 0]); h.hero.x += 0.3; h.step(16);
  near(h.grounds.at(-1).x, Math.fround(h.hero.x), 'the next frame: on the hero', 1e-9);
  h.eye.destroy();
});

// R1 MINOR-3: opened again while closing (any gap, under 1 / 0.006 ms too) is a fresh open: Camera.init, not a slide.
test('eye: reopened 16 or 48 ms into its closing, the camera stands on the hero', () => {
  for (const gap of [1, 3]) {
    const h = eye();
    h.eye.open(false); h.step(16);
    for (let n = 1; n <= 8; n++) { h.hero.x = 100 + n * 0.3; h.step(16); }
    assert.ok(h.hero.x - h.grounds.at(-1).x > 0.3, 'trailing');
    h.eye.close();
    for (let n = 0; n < gap; n++) { h.hero.x += 0.3; h.step(16); }
    assert.equal(h.eye.state().phase, 'closing');
    h.hero.x += 0.3; h.eye.open(false); h.step(16);
    near(h.grounds.at(-1).x, Math.fround(h.hero.x), `${gap * 16} ms: on the hero`, 1e-9);
    h.eye.destroy();
  }
});

test('eye: effects follow the camera as the numbers do (FX anchor = the numbers formula / ZM)', async () => {
  const { mountFx, customData, sprite } = await import('./lib/odin-fx-fixture.mjs');
  const runs = [];
  for (const camera of [false, true]) {
    const saved = globalThis.roOdinEyeCamera;
    if (!camera) delete globalThis.roOdinEyeCamera;
    let h;
    try {
      h = mountFx({ data: customData({ 900: [sprite({ attachedEntity: true, duration: 5000 })] }), preheat: [], open: false, numbers: false });
    } finally { globalThis.roOdinEyeCamera = saved; }
    let playerX = 100, playerY = 100;
    h.sink.live = live => ({ ...live, playerX, playerY });
    h.eye.open(false); h.step(1);
    assert.equal(h.eye.effect(900, 20), 1);
    await settled(); h.step(16); await settled();
    const xs = [];
    for (let n = 1; n <= 12; n++) { playerX = 100 + n * 0.25; playerY = 100 + n * 0.15; h.step(16); xs.push(h.gpu.draws.at(-1).vertices.slice(0, 2)); }
    runs.push(xs);
    h.cleanup();
  }
  const [pinned, followed] = runs, legacy = legacyCamera();
  // The FX fixture's frames: open at +1, the effect's two frames at +17 and +33, then a walk of 0.25 cells per 16 ms.
  legacy.init(100, 100, 1001); legacy.frame(100, 100, 1017); legacy.frame(100, 100, 1033);
  let moved = 0;
  pinned.forEach(([x, y], n) => {
    const heroX = 100 + (n + 1) * 0.25, heroY = 100 + (n + 1) * 0.15;
    legacy.frame(heroX, heroY, 1033 + 16 * (n + 1));
    near(followed[n][0] - x, (heroX - legacy.x) * CELL, `frame ${n}: the effect moves by the lag, x`, 1e-4);
    near(followed[n][1] - y, -(heroY - legacy.y) * CELL, `frame ${n}: the effect moves by the lag, y`, 1e-4);
    if (Math.abs(followed[n][0] - x) > 0.5 && Math.abs(followed[n][1] - y) > 0.3) moved++;
  });
  assert.ok(moved > 5, 'the effect really moved with the camera');
});

test('performance: the camera adds no draw call and builds nothing per frame; a closed eye (closing included) updates it 0 times', () => {
  // Same frames, with and without the camera: the canvas draws one-for-one (the camera adds save / translate / restore only).
  const real = Math.random, counts = [];
  try {
    for (const camera of [false, true]) {
      Math.random = rng(77);
      const reads = { n: 0 }, h = eye({ camera, reads });
      h.eye.open(false);
      reads.n = 0;
      for (let n = 0; n < 30; n++) { h.hero.x = 100 + n * 0.2; h.step(16); }
      counts.push({ draws: h.calls.filter(([name]) => DRAWS.has(name)).map(([name]) => name), reads: reads.n,
        saves: h.calls.filter(([name]) => name === 'save').length, restores: h.calls.filter(([name]) => name === 'restore').length });
      h.eye.destroy();
    }
  } finally { Math.random = real; }
  assert.deepEqual(counts[1].draws, counts[0].draws, 'one draw for one draw');
  for (const run of counts) assert.equal(run.saves, run.restores, 'every save has its restore');
  assert.equal(counts[1].reads, 30, 'the hero is read once a frame, for the camera and the world together');
  assert.equal(counts[0].reads, 30, 'as it was without the camera');
  // Nothing built in the camera's frame path (the eye's own allocation lint, scripts/lib/odin-eye-alloc-lint.mjs).
  const dash = name => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
  const { findings, missing } = scanFrameAllocations({ files: { 'odin-eye-camera.js': dash('odin-eye-camera.js'), 'odin-eye.js': dash('odin-eye.js') },
    roots: [{ file: 'odin-eye-camera.js', names: ['follow', 'update', 'snap', 'release'] }, { file: 'odin-eye.js', names: ['readHero', 'followHero'] }] });
  assert.deepEqual(missing, []);
  assert.deepEqual(findings.map(f => f.key), [], 'no literal, closure, template or allocating call');
  // Open: one update a frame. Closed (and its 0.9 s closing): none.
  const count = { n: 0 }, h = eye({ count });
  h.eye.open(false);
  for (let n = 0; n < 10; n++) { h.hero.x = 100 + n * 0.2; h.step(16); }
  assert.equal(count.n, 10, 'one update per frame of an open eye');
  h.eye.close();
  for (let n = 0; n < 70; n++) { h.hero.x += 0.2; h.step(16); }
  assert.equal(h.eye.state().phase, 'closed');
  assert.equal(h.frames.size, 0, 'no frame scheduled');
  assert.equal(count.n, 10, 'closing and closed: 0 updates');
  // Opening again stands on the hero where it now is (Camera.init), not a slide from where it was.
  h.hero.x = 140; h.eye.open(false); h.step(16);
  assert.equal(count.n, 11);
  assert.deepEqual(h.grounds.at(-1), { x: 140, y: 100, map: 'prt_fild08' });
  h.eye.destroy();
});

test('eye: when the ground fails, the minimap picture is cut around the camera', () => {
  const img = { width: 400, height: 400, naturalWidth: 400, naturalHeight: 400 };
  const h = eye({ minimap: { width: 200, height: 200, background: { mode: 'RO_ORIGINAL', image: img } } });
  let checked = 0;
  walkEye(h, 150, 33, ({ camX, camY }) => {
    const [, sx, sy, , , dx, dy] = h.calls.filter(([name, args]) => name === 'drawImage' && args[0] === img).at(-1)[1];
    // kx = ky = CELL / (400 / 200) = 3; dx = (sx - px) * kx, px = camX / 200 * 400, py = (200 - camY) / 200 * 400 (odin-eye.js battleView).
    near((sx - dx / 3) / 2, camX, 'minimap centre x is the camera', 1e-6);
    near(200 - (sy - dy / 3) / 2, camY, 'minimap centre y is the camera', 1e-6);
    checked++;
  });
  assert.ok(checked > 20);
  h.eye.destroy();
});

for (const tracked of [false, 'missing', 'throws']) test(`eye: with no position track (${tracked}) the live cell is the hero; no live world releases the camera, its return stands on the hero`, () => {
  const h = eye({ tracked }), legacy = legacyCamera();
  h.eye.open(false);
  for (let n = 0; n <= 12; n++) {
    h.live.playerX = 100 + n * 0.25; h.step(16);
    if (n === 0) legacy.init(h.live.playerX, 100, h.options.now()); else legacy.frame(h.live.playerX, 100, h.options.now());
    near(h.grounds.at(-1).x, legacy.x, `frame ${n}: ground on the camera`);
  }
  assert.ok(Math.abs(h.grounds.at(-1).x - h.live.playerX) > 0.3, 'trailing');
  h.world.live = null; h.step(16); h.step(16);
  assert.equal(h.grounds.at(-1).map, undefined, 'no world: no map for the ground');
  h.world.live = h.live; h.live.playerX += 2; h.step(16);
  assert.equal(h.grounds.at(-1).x, h.live.playerX, 'back: on the hero, not a slide');
  h.eye.destroy();
});

for (const axis of ['x', 'y']) test(`eye: a hero cell that is no number (${axis}) releases the camera; the next good one stands on the hero`, () => {
  const h = eye();
  h.eye.open(false); h.step(16);
  for (let n = 1; n <= 6; n++) { h.hero.x = 100 + n * 0.3; h.hero.y = 100 + n * 0.2; h.step(16); }
  assert.ok(Math.abs(h.grounds.at(-1).x - h.hero.x) > 0.3, 'trailing');
  const good = h.hero[axis];
  h.hero[axis] = 'far'; h.step(16);
  h.hero[axis] = good + 1; h.step(16);
  assert.deepEqual([h.grounds.at(-1).x, h.grounds.at(-1).y], [Math.fround(h.hero.x), Math.fround(h.hero.y)], 'on the hero, not a slide');
  h.eye.destroy();
});

test('eye: without the ground module the scene moves by the lag on the markers scale; the scene keeps every save with its restore', async () => {
  const scene = { setActive() {}, draw() {}, presentSkillSight() { return 0; } };
  const ground = globalThis.roOdinGround;
  delete globalThis.roOdinGround;
  let h;
  try { h = eye({ scene }); } finally { globalThis.roOdinGround = ground; }
  await settled();
  let checked = 0;
  walkEye(h, 150, 16, ({ lagX, lagY, n }) => {
    if (n === 0) return;
    const [tx, ty] = h.calls.filter(([name]) => name === 'translate').at(-1)[1];
    near(tx, lagX * CELL, 'scene x'); near(ty, -lagY * CELL, 'scene y');
    if (Math.abs(lagX) > 0.1 && Math.abs(lagY) > 0.1) checked++;
  });
  assert.ok(checked > 5);
  assert.equal(h.calls.filter(([name]) => name === 'save').length, h.calls.filter(([name]) => name === 'restore').length, 'every save has its restore');
  h.eye.destroy();
});

test('eye: closed while closing, hidden and opened again at once: the camera stands on the hero, not a slide from before', () => {
  const h = eye();
  h.eye.open(false); h.step(16);
  for (let n = 1; n <= 8; n++) { h.hero.x = 100 + n * 0.3; h.step(16); }
  assert.ok(Math.abs(h.grounds.at(-1).x - h.hero.x) > 0.3, 'trailing');
  h.eye.close(); h.step(16);
  assert.equal(h.eye.state().phase, 'closing');
  h.document.visibilityState = 'hidden'; h.listeners.get('visibilitychange')();
  assert.equal(h.eye.state().phase, 'closed', 'hidden while closing finishes the close');
  h.document.visibilityState = 'visible';
  h.hero.x += 0.5;
  h.eye.open(false); h.step(16);
  assert.equal(h.grounds.at(-1).x, Math.fround(h.hero.x), 'opened: on the hero (Camera.position is float32)');
  h.eye.destroy();
});

test('eye: sight read for the first time mid-walk is no map change; without the camera module a warp on sight still answers', async () => {
  const view = { closed: false };
  const sightOf = hero => ({ view: () => view.closed ? { map: null, entities: [] } : ({ map: 'prt_fild08', selfId: 10, entities: [{ id: 10, x: hero.x, y: hero.y, identity: hero.identity }, { id: 20, x: 103, y: 101, identity: { base: 20 } }] }) });
  const scene = { setActive() {}, draw() {}, presentSkillSight() { return 0; } };
  const hero = { x: 100, y: 100, identity: { base: 1 } }, h = eye({ scene, sight: sightOf(hero) });
  await settled();
  h.eye.open(false); h.step(16);
  for (let n = 1; n <= 8; n++) { hero.x = h.hero.x = 100 + n * 0.3; h.step(16); }
  assert.ok(h.eye.projectDamage(20, [0, 0, 0]), 'the first sight query');
  hero.x = h.hero.x += 0.3; h.step(16);
  assert.ok(h.grounds.at(-1).x < h.hero.x - 0.3, 'still trailing: a first read of sight is not Camera.init');
  // Sight closing (its map gone) and coming back is no move either.
  view.closed = true; h.eye.projectDamage(20, [0, 0, 0]);
  hero.x = h.hero.x += 0.3; h.step(16);
  view.closed = false; h.eye.projectDamage(20, [0, 0, 0]);
  hero.x = h.hero.x += 0.3; h.step(16);
  assert.ok(h.grounds.at(-1).x < h.hero.x - 0.3, 'still trailing: sight closing and opening is not Camera.init');
  h.eye.destroy();
  const bare = { x: 100, y: 100, identity: { base: 1 } }, b = eye({ camera: false, scene, sight: sightOf(bare) });
  await settled();
  b.eye.open(false); b.step(16);
  assert.ok(b.eye.projectDamage(20, [0, 0, 0]));
  bare.identity = { base: 2 }; bare.x = b.hero.x = 101; b.step(16);
  const after = b.eye.projectDamage(20, [0, 0, 0]);
  near(after.x, b.eye.field().win.x + (103 - 101) * SIGHT_X * CELL * ZM, 'pinned on the hero after a warp');
  b.eye.destroy();
});
