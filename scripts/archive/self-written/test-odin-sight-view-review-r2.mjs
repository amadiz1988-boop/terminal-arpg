// G8L-211 S11-B R3: what the second review's mutants showed no test could see, from the public entries. Its table lives in fixtures/odin-sight-view-review-mutants.mjs.
// The clock tests keep t (the page's performance.now) and view.at (Native's wall clock) far apart, as the page has them. Pixels and request counts on the real page: lib/odin-sight-view-scenarios.mjs.
// Fixtures run alone, with this process's --import: a mutant in memory reaches them too.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {MOB, createWorld, mob} from './fixtures/odin-sight-view-case.mjs';
import {createOdinSightView} from '../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs';
import {createOdinCombatView} from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import {liveOdinCue, monsterFrame} from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-scene.mjs';
import {OdinEntity, createEntityStore} from '../ops/ro-stack/dashboard/odin-entities.js';
import {createLegacyWorld} from './lib/rbl-entity-legacy.mjs';

const row = (base, n) => Array.from({length:n}, (_, f) => [base + f, 0, 10, 10, 5, 10]);
const rows = (base, n) => ({delayMs:Array(8).fill(100), rects:Array.from({length:8}, (_, d) => row(base + 100 * d, n))});
const atlas = () => ({file:'a.png', actions:{stand:rows(0, 4), attack:rows(2000, 4), die:rows(4000, 3)}});
const IMAGE = {atlas:true};
function bare({monsterOf = () => atlas(), imageOf = () => IMAGE} = {}) {
  const canvases = [];
  const makeCanvas = (w, h) => {
    const calls = [], canvas = {w, h, calls, getContext: () => new Proxy({}, {get: (_, k) => (...a) => calls.push([k, ...a]), set: (_, k, v) => { calls.push(['set', k, v]); return true; }})};
    canvases.push(canvas);
    return canvas;
  };
  const view = createOdinSightView({monsterOf, imageOf, makeCanvas});
  const frame = (t, at, entities) => {
    const draws = [];
    const ctx = new Proxy({}, {get: (_, k) => k === 'drawImage' ? (image, ...a) => draws.push([image === IMAGE ? 'atlas' : `canvas${image.w}x${image.h}`, ...a]) : () => {}, set: () => true});
    view.draw(ctx, t, {selfId:1, at, entities}, {pxPerCell:35, feet:18, paintHero() {}, heroShadow:false});
    return draws;
  };
  return {view, frame, canvases};
}
const E = (id, x, y, extra = {}) => ({id, kd:'mob', cls:1002, x, y, opacity:1, action:'idle', at:0, standAt:0, identity:{dir:2}, ...extra});
const me = () => E(1, 0, 0, {kd:'pc', cls:0});
const bodies = draws => draws.filter(d => d[0] === 'atlas');
const sourceX = draws => bodies(draws).map(d => d[1]);
const cue = (extra, facts = {}) => ({kind:'motion', action:'attack', entity:2, t:1000, until:1400, speed:100, occurredAt:new Date(1000).toISOString(), ...extra, facts:{sk:'mob', s:2, t:1, amo:500, ...facts}});

// Tier 1: two clocks. A clock mixed up is a frozen body, whichever way.
test('clock r32 r34: a standing body runs on its own view.at, however far t is from it', () => {
  const {frame} = bare();
  const stander = E(2, 1, 5, {standAt:5000000});
  assert.deepEqual([0, 150, 250, 350].map(dt => sourceX(frame(1000 + dt, 5000000 + dt, [me(), stander]))[0]), [200, 201, 202, 203]);
});
test('clock r33: a corpse runs on its own view.at to its last frame and stays there', () => {
  const {frame} = bare();
  const corpse = E(2, 1, 5, {action:'die', deathAt:5000000, out:1});
  assert.deepEqual([0, 150, 1000].map(dt => sourceX(frame(1000 + dt, 5000000 + dt, [me(), corpse]))[0]), [4200, 4201, 4202]);
});
// Tier 1: the textures' own strokes. Their pixels are judged on the page; here, the same drawing with no browser.
test('texture r37 r38 r39 r44 r45 r46: the shadow and the mark are the shell\'s own: size, colours, whole shape, fill and stroke', () => {
  const {frame, canvases} = bare();
  frame(1, 1, [me(), E(30, 1, 5, {kd:'pc', cls:0})]);
  assert.deepEqual(canvases.map(c => [c.w, c.h, c.calls]), [
    [40, 12, [['set', 'fillStyle', 'rgba(0,0,0,.35)'], ['beginPath'], ['ellipse', 20, 6, 20, 6, 0, 0, Math.PI * 2], ['fill']]],
    [18, 18, [['set', 'fillStyle', '#3d6fa8'], ['set', 'strokeStyle', 'rgba(223,240,255,.85)'], ['set', 'lineWidth', 2], ['beginPath'], ['arc', 9, 9, 7, 0, Math.PI * 2], ['fill'], ['stroke']]],
  ]);
});

// Tier 1: the table (M58): here, not here, failed, failed then there. Each run alone: an import is per process.
const alone = (fixture, ...args) => {
  const inherited = process.execArgv.flatMap((arg, i, all) => arg === '--import' ? [arg, all[i + 1]] : []);
  const run = spawnSync(process.execPath, [...inherited, fileURLToPath(new URL(`./fixtures/${fixture}`, import.meta.url)), ...args], {encoding:'utf8', timeout:60000, windowsHide:true});
  assert.equal(run.status, 0, run.stderr.slice(-300));
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
};
const retry = mode => alone('odin-sight-view-table-retry.mjs', mode);
test('table r01 r02: it loads: one ask in an open of many frames, none in the next open, and a skill plays', () => {
  assert.deepEqual(retry('ok'), {firstOpen:1, thereAfterFirst:true, secondOpen:1, thereAfterSecond:true, skillAfterSecond:2, thirdOpen:1, unhandled:[]});
});
test('table r01 r02 MINOR 1: a 404 is that open\'s: no second ask in it, the next open asks, the skill plays, and then it is never asked again', () => {
  assert.deepEqual(retry('fail-once'), {firstOpen:1, thereAfterFirst:false, secondOpen:2, thereAfterSecond:true, skillAfterSecond:2, thirdOpen:2, unhandled:[]});
});
test('table q13: a 404, then a reset inside the same open (a new character): still one ask in that open; the next open asks, the skill plays', () => {
  assert.deepEqual(retry('fail-reset'), {firstOpen:1, thereAfterFirst:false, afterReset:1, secondOpen:2, thereAfterSecond:true, skillAfterSecond:2, thirdOpen:2, unhandled:[]});
});
test('table: a table that never comes costs one ask per open, nothing unhandled, the body standing', () => {
  assert.deepEqual(retry('fail'), {firstOpen:1, thereAfterFirst:false, secondOpen:2, thereAfterSecond:false, skillAfterSecond:0, thirdOpen:3, unhandled:[]});
});

// Tier 2: what real input reaches.
test('tie r05: the tie is GID%100 (EntityManager.js:307): 150 and 249 are 50 and 49, the far one first', () => {
  const {frame} = bare();
  assert.deepEqual(bodies(frame(1, 1, [me(), E(249, -1, 5), E(150, 1, 5)])).map(d => d[5]), [30, -40]);
});
test('tie r06: the tie is /1000: 0.05 of a row beats a difference of 99 in GID%100, whose tie is 0.099 only just above it', () => {
  const {frame} = bare();
  assert.deepEqual(bodies(frame(1, 1, [me(), E(200, 1, 5.05), E(399, -1, 5)])).map(d => d[5]), [-40, 30]);
});
test('fallback r35 r36: an atlas with no row for the action: the stand row of this direction, running on t', () => {
  const {view, frame} = bare();
  const hurt = E(2, 1, 5, {identity:{dir:5}});
  frame(1, 1, [me(), hurt]);
  view.onCue({kind:'hurt', entity:2, t:1000, next:300, occurredAt:new Date(1000).toISOString(), facts:{tk:'mob'}});
  assert.deepEqual([1250, 1350].map(t => sourceX(frame(t, t, [me(), hurt]))[0]), [500, 501]);
});
test('r51: a Baby PC\'s mark is 0.8 of a PC\'s, about the same feet', () => {
  const {frame} = bare();
  const y = 18 + globalThis.roOdinGround.project(1, 5, 35).y;
  const mark = frame(1, 1, [me(), E(30, 1, 5, {kd:'pc', cls:4023})]).find(d => d[0] === 'canvas18x18');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(mark[1], 35 - 9 * .8); near(mark[2], y - (6 + 9) * .8); near(mark[3], 18 * .8); near(mark[4], 18 * .8);
});
test('r64: a walk\'s frames are timed by this direction\'s delay', () => {
  const walkRow = {delayMs:[100, 100, 100, 100, 25, 100, 100, 100], rects:Array.from({length:8}, (_, d) => row(1000 + 100 * d, 8))};
  assert.equal(monsterFrame({actions:{move:walkRow}}, {action:'move', t:0, dist:1}, 0, 4)[0], 1406);
});
test('r72: a second in on a live id restarts its stand clock (EntityAction.js:133)', () => {
  const store = createEntityStore();
  const enter = at => ({e:'in', id:5, at, kd:'mob', cls:1002, x:1, y:1, dir:0, st:0, spd:150, opt:0, lv:1, src:'sight'});
  store.apply(enter(100));
  store.apply(enter(900));
  // D31 (a): standAt is the view's (odin-entities values: at - (now - animation.tick)) of the Legacy entity's own stand clock; expected:
  // the pinned Legacy given the same two packets (MapEngine/Entity.js:116-152 onEntitySpam -> set() -> setAction IDLE, EntityAction.js:133)
  // and the same frame at 900 (EntityRender.js:117,120,350-352).
  const L = createLegacyWorld();
  for (const at of [100, 900]) {
    L.setClock(at, at);
    L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:5, speed:150, job:1002, PosDir:[1, 1, 0], state:0});
  }
  const legacy = L.EntityManager.get(5);
  const ours = store.values(900).find(entity => entity.id === 5);
  L.setClock(900, 900);
  L.frame(legacy);
  assert.equal(ours.standAt, 900 - (L.now() - legacy.animation.tick), 'oracle pairwise');
  assert.equal(ours.standAt, 900);
});
test('r16: a fading body first seen here is no new body: the motion it came with goes on', () => {
  const {view, frame} = bare();
  frame(1, 1, [me()]);
  view.onCue(cue());
  assert.equal(sourceX(frame(1100, 1100, [me(), E(2, 1, 5, {at:2000, out:0, opacity:.5})]))[0], 2201);
});

// Tier 3: only injecting reaches these. Their defence stays, so each has its own value.
const quietView = extra => {
  const canvases = [];
  return createOdinCombatView({timeline:{subscribe: () => () => {}, offset: () => 0}, identity: () => ({charId:1, heroId:1, session:'s'}), now: () => 0, loadMonsters:async () => ({monsters:{}}), loadImage:async () => ({}),
    makeCanvas: (w, h) => { canvases.push({w, h}); return {w, h, getContext: () => null}; }, ...extra});
};
const silent = new Proxy({}, {get: () => () => {}, set: () => true});
test('r03: a skill called like a property of Object is not listed: DEFAULT', async () => {
  await import('../ops/ro-stack/dashboard/odin-skill-tables.generated.js');
  const {view, frame} = bare();
  const body = E(2, 3, 0);
  frame(1, 1, [me(), body]);
  view.onCue(cue({action:'skill', skill:'constructor'}));
  assert.deepEqual([1500, 1650].map(t => sourceX(frame(t, t, [me(), body]))[0]), [200, 201]);
});
test('r28: no atlas, an image all the same: a shadow and no throw', () => {
  const {view, frame} = bare({monsterOf: () => undefined});
  const body = E(2, 1, 5);
  frame(1, 1, [me(), body]);
  view.onCue(cue());
  const draws = frame(1100, 1100, [me(), body]);
  assert.deepEqual(draws.map(d => d[0]), ['canvas40x12']);
});
test('r55: only a ready of true gives the player a shadow of its own', () => {
  const shapes = [];
  const c = quietView({sight: () => ({selfId:1, at:1, entities:[me()]}), hero:{refresh() {}, onCue() {}, draw: () => true, ready: () => 1, reset() {}}});
  c.setActive(true);
  c.draw(new Proxy({}, {get: (_, k) => k === 'drawImage' ? (...a) => shapes.push(a.length) : () => {}, set: () => true}), 1, () => {}, {pxPerCell:35, feet:18});
  assert.deepEqual(shapes, []);
});
test('r59: no stage: the player stands on the schematic feet, the same in the next frame', () => {
  const heroes = [];
  const c = quietView({});
  c.setActive(true);
  for (const t of [1, 2]) c.draw(silent, t, (_c, _t, p) => heroes.push(p));
  assert.deepEqual(heroes.map(p => [p.x, p.y, p.scale]), [[0, 18, .5], [0, 18, .5]]);
});
test('r58: no stage: the focused monster on the schematic spot, at that scale', async () => {
  const monsters = {1002:{file:'a.png', actions:atlas().actions}};
  let listener;
  const c = quietView({timeline:{subscribe: f => { listener = f; return () => {}; }, offset: () => 0}, loadMonsters:async () => ({monsters}), loadImage:async () => ({atlas:true})});
  c.setActive(true);
  await new Promise(resolve => setImmediate(resolve));
  listener({kind:'motion', action:'attack', entity:2, t:1, until:500, speed:100, occurredAt:new Date(1000).toISOString(), facts:{sk:'pc', s:1, tk:'mob', t:2, tc:1002, sc:0}});
  const draws = [];
  const ctx = new Proxy({}, {get: (_, k) => k === 'drawImage' ? (_image, ...a) => draws.push(a) : () => {}, set: () => true});
  c.draw(ctx, 2, () => {});
  await new Promise(resolve => setImmediate(resolve));
  draws.length = 0;
  c.draw(ctx, 3, () => {});
  assert.deepEqual(draws, [[2200, 0, 10, 10, 15, 13, 5, 5]]);
});
test('r61: an atlas file with no dot before png is no file of ours: nothing is asked', async () => {
  const urls = [];
  let listener;
  const c = quietView({timeline:{subscribe: f => { listener = f; return () => {}; }, offset: () => 0}, loadMonsters:async () => ({monsters:{1002:{file:'poringxpng', actions:atlas().actions}}}), loadImage:async url => { urls.push(url); return {}; }});
  c.setActive(true);
  await new Promise(resolve => setImmediate(resolve));
  listener({kind:'motion', action:'attack', entity:2, t:1, until:500, speed:100, occurredAt:new Date(1000).toISOString(), facts:{sk:'pc', s:1, tk:'mob', t:2, tc:1002, sc:0}});
  c.draw(silent, 2, () => {});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(urls, []);
});
test('r63: no cue is no live cue', () => {
  assert.deepEqual([liveOdinCue(null), liveOdinCue(undefined)], [false, false]);
});

// MAJOR 2: the list is Legacy's own, never rebuilt (EntityManager.js:157-161, :231-236 on the one _list, stable sort :437-442). Legacy's column: review order-diff, Legacy's real sort under its render loop.
function orderWorld() {
  const view = createOdinSightView({monsterOf: cls => ({...atlas(), id:cls}), imageOf: monster => ({id:monster.id}), makeCanvas: () => ({getContext: () => null})});
  const self = {dir:0}, identities = new Map();
  let t = 0;
  return (world, order = [...world.keys()]) => {
    t += 16;
    const drawn = [];
    const ctx = new Proxy({}, {get: (_, k) => k === 'drawImage' ? image => { if (image.id !== undefined) drawn.push(image.id); } : () => {}, set: () => true});
    const entities = [{id:1, kd:'pc', cls:0, x:0, y:1000, opacity:1, action:'idle', at:0, standAt:0, identity:self}];
    for (const id of order) {
      const {x, y, out} = world.get(id);
      if (!identities.has(id)) identities.set(id, {dir:0});
      entities.push({id, kd:'mob', cls:id, x, y, opacity:1, action:'idle', at:0, standAt:0, identity:identities.get(id), ...(out === undefined ? {} : {out})});
    }
    view.draw(ctx, t, {selfId:1, at:t, entities}, {pxPerCell:35, feet:18, paintHero() {}, heroShadow:false});
    return drawn;
  };
}
const settle = (frame, world, order) => { let last; for (let i = 0; i < 6; i += 1) last = frame(world, order); return last; };
test('MAJOR 2 order: a tie made by walking stays when an unrelated body comes in: Legacy 355,200,100', () => {
  const frame = orderWorld(), world = new Map([[100, {x:0, y:10}], [200, {x:1, y:12}]]);
  assert.deepEqual(settle(frame, world), [200, 100]);
  world.get(200).y = 10;
  assert.deepEqual(settle(frame, world), [200, 100]);
  world.set(355, {x:5, y:40});
  assert.deepEqual(frame(world), [355, 200, 100], 'on the very frame it came in');
});
test('MAJOR 2 order: it stays when an unrelated body leaves: Legacy 200,100', () => {
  const frame = orderWorld(), world = new Map([[100, {x:0, y:10}], [200, {x:1, y:12}], [355, {x:5, y:40}]]);
  settle(frame, world);
  world.get(200).y = 10;
  assert.deepEqual(settle(frame, world), [355, 200, 100]);
  world.delete(355);
  assert.deepEqual(frame(world), [200, 100]);
});
test('MAJOR 2 order: a corpse goes last in values(), and stays where the sort left it when the next body comes', () => {
  const frame = orderWorld(), world = new Map([[100, {x:0, y:10}], [200, {x:1, y:12}]]);
  settle(frame, world);
  world.get(200).y = 10;
  settle(frame, world);
  world.get(200).out = 1;
  assert.deepEqual(frame(world, [100, 200]), [200, 100], 'the store has moved it behind the living');
  world.set(355, {x:5, y:40});
  assert.deepEqual(frame(world, [100, 355, 200]), [355, 200, 100]);
});
test('MAJOR 2 order: on the real store: walk to a tie, die, a third comes in', async () => {
  const w = createWorld();
  w.view.setActive(true);
  await w.tick();
  const xs = () => w.mobs().map(m => Math.round(m.x / 17.5));
  w.ev(mob(100, {x:101, y:100, at:1000}), mob(200, {x:102, y:102, at:1000}));
  await w.tick(1000);
  await w.tick(1001);
  assert.deepEqual(xs(), [2, 1]);
  w.ev({e:'stop', id:200, x:102, y:100, at:1100});
  for (const t of [1100, 1116, 1132, 1148]) await w.tick(t);
  assert.deepEqual(xs(), [2, 1]);
  w.ev({e:'out', id:200, why:1, at:1200});
  await w.tick(1200);
  assert.deepEqual(xs(), [2, 1]);
  w.ev(mob(355, {x:105, y:140, at:1300}));
  await w.tick(1300);
  assert.deepEqual(xs(), [5, 2, 1]);
});
test('MAJOR 2 order: one leaves and one comes in the same frame: the newcomer goes last in a tie, the rest keep their order', () => {
  const frame = orderWorld(), world = new Map([[100, {x:0, y:10}], [200, {x:1, y:10}], [300, {x:2, y:10}]]);
  assert.deepEqual(settle(frame, world), [100, 200, 300]);
  world.delete(200);
  world.set(400, {x:3, y:10});
  assert.deepEqual(frame(world, [400, 300, 100]), [100, 300, 400]);
});
test('MAJOR 2 order: nobody who left is ever drawn again, and two rounds of leaving and coming keep it so', () => {
  const frame = orderWorld(), world = new Map([[100, {x:0, y:10}], [200, {x:1, y:10}]]);
  settle(frame, world);
  world.delete(100);
  assert.deepEqual(frame(world), [200]);
  world.set(300, {x:2, y:10});
  assert.deepEqual(frame(world), [200, 300]);
  world.delete(300);
  world.set(400, {x:3, y:10});
  assert.deepEqual(frame(world), [200, 400]);
});
test('order: identities are unique: the same one listed twice is one body, not a second one', () => {
  const {frame} = bare();
  const body = E(2, 1, 5);
  frame(1, 1, [me(), body]);
  assert.equal(bodies(frame(2, 2, [me(), body, {...body}])).length, 1);
});

// MINOR 2: a walk that began with or after an action ends it (EntityWalk.js:478-485), by the server's times.
const walkingWorld = async () => {
  const w = createWorld();
  w.view.setActive(true);
  await w.tick();
  w.ev(mob(MOB, {x:90, y:100, at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  return w;
};
const mv = (w, at) => w.ev({e:'mv', id:MOB, at, fx:90, fy:100, tx:100, ty:100, t0:at});
const actionsAt = async (w, times) => { const seen = []; for (const t of times) { await w.tick(t); seen.push(w.mobs()[0]?.action); } return seen; };
test('MINOR 2: an attack and a walk of the same instant, inside one frame: the walk (the review\'s amo=1500)', async () => {
  const w = await walkingWorld();
  w.punch({amo:1500}, 2000);
  mv(w, 2000);
  assert.deepEqual(await actionsAt(w, [2010, 2100, 2400]), ['move', 'move', 'move']);
});
test('MINOR 2: a walk begun after the attack ends it, inside one frame or later', async () => {
  const w = await walkingWorld();
  w.punch({amo:1500}, 2000);
  assert.deepEqual(await actionsAt(w, [2010]), ['attack']);
  mv(w, 2100);
  assert.deepEqual(await actionsAt(w, [2100, 2200]), ['move', 'move']);
});
test('MINOR 2: a walk begun before the attack does not end it, though its lane brings it after, and it goes on when the attack is over', async () => {
  const w = await walkingWorld();
  w.punch({amo:1500}, 2000);
  assert.deepEqual(await actionsAt(w, [2010]), ['attack']);
  mv(w, 1990);
  assert.deepEqual(await actionsAt(w, [2020, 2500]), ['attack', 'attack']);
  assert.deepEqual(await actionsAt(w, [3470, 3520]), ['move', 'stand'], 'ten cells at 150 ms from 1990');
});
test('MINOR 2: a skill\'s later step is ended the same way: the walk compares with when the skill began', async () => {
  const tables = (await import('../ops/ro-stack/dashboard/odin-skill-tables.generated.js'), globalThis.roOdinSkillTables);
  const chain = Object.entries(tables.actionFormOf).find(([, i]) => i !== null && tables.actionForms[i].length > 1 && tables.actionForms[i][0].action === 'ATTACK')?.[0];
  assert.ok(chain, 'a skill of more than one step, that begins attacking');
  const w = await walkingWorld();
  w.punch({skl:Number(chain), lv:1, amo:3000, dmg:3, ty:8}, 2000);
  await w.tick(2010);
  await w.tick(5100); // past the first step's hold, on a later step or its rest
  mv(w, 5200);
  assert.deepEqual(await actionsAt(w, [5210]), ['move']);
});
test('MINOR 2: a walk that is over, or no walk at all, ends nothing', async () => {
  const w = await walkingWorld();
  mv(w, 1100);
  await w.tick(1110);
  await w.tick(2000); // Six cells on; still walking, the walk began before the attack.
  w.punch({amo:1500}, 3000);
  assert.deepEqual(await actionsAt(w, [3010, 3400]), ['attack', 'attack']);
  const still = await walkingWorld();
  still.punch({amo:1500}, 2000);
  assert.deepEqual(await actionsAt(still, [2010, 2400]), ['attack', 'attack']);
});
// R3 review q02: the tests above give cue.t the server's time, so they cannot tell which clock the walk is compared with. As on the page: cue.t is the shell's
// (combat-timeline toLocal, small), occurredAt and walk.t0 are Native's wall clock; a walk long over stays on identity.walk (only stop, in, out clear it).
test('MINOR 2 q02: a walk long over, then an attack, on two clocks: the attack plays (the walk is compared with the server\'s time, not cue.t)', () => {
  const SERVER = 1_762_000_000_000, LOCAL = 50_000, local = s => s - SERVER + LOCAL;
  const {frame, view} = bare();
  // D31 (a): the walk's server time the store keeps is the identity's walkFrom, the at of the mv that began it (odin-entities.js move); walk stays as it was.
  const walked = E(2, 3, 0, {at:SERVER - 6000, standAt:SERVER - 4400, identity:{dir:2, walk:{fx:0, fy:0, tx:3, ty:0, t0:SERVER - 5000, walked:0}, walkFrom:SERVER - 5000}});
  const actionOf = s => ['stand', 'move', 'attack', 'hurt', 'die'][Math.floor(sourceX(frame(local(s), s, [me(), walked]))[0] / 1000)];
  assert.equal(actionOf(SERVER), 'stand');
  const hit = SERVER + 100;
  view.onCue(cue({t:local(hit), until:local(hit) + 600, occurredAt:new Date(hit).toISOString()}));
  assert.deepEqual([hit + 10, hit + 150, hit + 400].map(actionOf), ['attack', 'attack', 'attack']);
});

// #606's ratchet: what the frame used to build it now reuses. Two frames, the same object, the right values each.
test('position: the player gets one object in every frame, with this frame\'s feet and scale', () => {
  const seen = [], values = [];
  const hero = {refresh() {}, onCue() {}, ready: () => true, reset() {}, draw(_c, _t, p) { seen.push(p); values.push({...p}); return true; }};
  let cls = 0;
  const c = quietView({hero, sight: () => ({selfId:1, at:1, entities:[{...me(), cls}]})});
  c.setActive(true);
  c.draw(silent, 1, () => {}, {pxPerCell:35, feet:18});
  cls = 4023;
  c.draw(silent, 2, () => {}, {pxPerCell:17.5, feet:40});
  assert.equal(seen[0], seen[1]);
  assert.deepEqual(values, [{x:0, y:18, scale:1}, {x:0, y:40, scale:.4}]);
});
// D31 (b, d): the hero's sight record carries its own Legacy entity (odin-entities OdinEntity), which the eye hands to the hero's drawers:
// the one the sight store makes of a base's self (Legacy set() of a PC, MapEngine/Entity.js:116-152), standing at the world origin.
const sightHero = () => {
  const store = createEntityStore();
  store.base({map:'prontera', ts:1, self:{id:1, kd:'pc', cls:0, x:0, y:0, dir:0, st:0, spd:150, opt:0, lv:1, src:'sight'}});
  return store.get(1);
};
assert.ok(sightHero() instanceof OdinEntity);
test('position: the fallback gets one reused args object, every field rewritten: the values are each frames own', () => {
  const kept = [], refs = [];
  const hero = sightHero();
  const c = quietView({sight: () => ({selfId:1, at:1, entities:[E(1, 0, 0, {kd:'pc', cls:0, identity:hero})]})});
  c.setActive(true);
  c.draw(silent, 1, (_c, _t, p) => { refs.push(p); kept.push({...p}); }, {pxPerCell:35, feet:18});
  c.draw(silent, 2, (_c, _t, p) => { refs.push(p); kept.push({...p}); }, {pxPerCell:35, feet:40});
  assert.equal(refs[0], refs[1]); // B3 (Legacy's one _matrix, EntityRender.js:147-151): one args object, every field rewritten per frame, so no pose of an earlier frame shows
  assert.deepEqual(kept.map(p => [p.x, p.y, p.scale, p.action]), [[0, 18, 1, 'stand'], [0, 40, 1, 'stand']]);
});
test('paint: the player is painted with this frame\'s canvas, time and fallback, and the fallback shows this frame\'s motion', () => {
  let listener;
  const heroCalls = [], fallbacks = [];
  const hero = {refresh() {}, onCue() {}, ready: () => true, reset() {}, draw: (ctx, t) => { heroCalls.push([ctx, t]); return false; }};
  // D31 (b, d): the hero's sight record carries its own Legacy entity; the swing is that entity's setAction (MapEngine/Entity.js:848-885).
  const self = sightHero();
  const c = quietView({hero, timeline:{subscribe: f => { listener = f; return () => {}; }, offset: () => 0}, sight: () => ({selfId:1, at:1, entities:[E(1, 0, 0, {kd:'pc', cls:0, identity:self})]})});
  c.setActive(true);
  const a = {save() {}, restore() {}, drawImage() {}}, b = {save() {}, restore() {}, drawImage() {}};
  c.draw(a, 10, (ctx, t, p) => fallbacks.push(['first', ctx, t, p.action]), {pxPerCell:35, feet:18});
  listener({kind:'motion', action:'attack', entity:1, t:15, until:900, speed:100, occurredAt:new Date(1000).toISOString(), facts:{sk:'pc', s:1, tk:'mob', t:2, tc:1002, sc:0}});
  c.draw(b, 20, (ctx, t, p) => fallbacks.push(['second', ctx, t, p.action]), {pxPerCell:35, feet:18});
  assert.deepEqual(heroCalls, [[a, 10], [b, 20]]);
  assert.deepEqual(fallbacks, [['first', a, 10, 'stand'], ['second', b, 20, 'attack']]);
});
// D31 survivors 'position: fallback handed the object itself' and "paint: another frame's motion": the schematic branch (no sight lane) keeps the
// same promises as the sight branch above: each frame hands the fallback values of its own, and the pose is this frame's scene motion.
const heroCue = extra => ({kind:'motion', action:'attack', entity:1, t:15, until:900, speed:100, occurredAt:new Date(1000).toISOString(), facts:{sk:'pc', s:1, tk:'mob', t:2, tc:1002, sc:0}, ...extra});
test('position: with no sight lane too, the fallback gets one reused args object, every field rewritten: the values are each frames own', () => {
  const kept = [], refs = [];
  const c = quietView({});
  c.setActive(true);
  c.draw(silent, 1, (_c, _t, p) => { refs.push(p); kept.push({...p}); }, {pxPerCell:35, feet:18});
  c.draw(silent, 2, (_c, _t, p) => { refs.push(p); kept.push({...p}); }, {pxPerCell:17.5, feet:40});
  assert.equal(refs[0], refs[1]); // B3 (Legacy's one _matrix, EntityRender.js:147-151): one args object, every field rewritten per frame, so no pose of an earlier frame shows
  assert.deepEqual(kept.map(p => [p.x, p.y, p.scale, p.action]), [[0, 18, 1, 'stand'], [0, 40, .5, 'stand']]);
});
test('paint: with no sight lane, the fallback shows this frame\'s motion: a stand, then the swing that came after it', () => {
  let listener;
  const fallbacks = [];
  const c = quietView({timeline:{subscribe: f => { listener = f; return () => {}; }, offset: () => 0}});
  c.setActive(true);
  c.draw(silent, 10, (_c, t, p) => fallbacks.push([t, p.action, p.start]), {pxPerCell:35, feet:18});
  listener(heroCue());
  c.draw(silent, 20, (_c, t, p) => fallbacks.push([t, p.action, p.start]), {pxPerCell:35, feet:18});
  assert.deepEqual(fallbacks, [[10, 'stand', 0], [20, 'attack', 15]]);
});
// D31 survivor 'r62 view: close without reset': a closed eye is a reset (the shell's new character or session is the same): the scene, the
// hero drawer and the damage outlet are cleared, so an open after it starts from nothing, as the first open did.
test('close: what reset clears goes with a closed eye: the scene\'s swing, the hero drawer\'s state, the numbers', () => {
  let listener, heroResets = 0, damageClears = 0;
  const fallbacks = [];
  const hero = {refresh() {}, onCue() {}, ready: () => false, reset() { heroResets += 1; }, draw: () => false};
  const c = quietView({hero, clearDamage: () => { damageClears += 1; }, timeline:{subscribe: f => { listener = f; return () => {}; }, offset: () => 0}});
  c.setActive(true);
  assert.deepEqual([heroResets, damageClears], [1, 1], 'the first open is a new identity');
  listener(heroCue());
  c.draw(silent, 20, (_c, t, p) => fallbacks.push([t, p.action]), {pxPerCell:35, feet:18});
  c.setActive(false);
  assert.deepEqual([heroResets, damageClears], [2, 2]);
  c.setActive(true);
  assert.deepEqual([heroResets, damageClears], [2, 2], 'the same identity opens again: no reset of its own');
  c.draw(silent, 30, (_c, t, p) => fallbacks.push([t, p.action]), {pxPerCell:35, feet:18});
  assert.deepEqual(fallbacks, [[20, 'attack'], [30, 'stand']]);
});
// D31 survivor 'forget: turns kept': reset and close forget the sight, as Legacy's EntityManager.reset empties its list; a cue before the next
// frame then finds no entity (EntityManager.get, MapEngine/Entity.js:591-596, onEntityAction does nothing without its source): no turn, no setAction.
test('forget: after reset or close, a cue before the next frame turns and moves nobody of the forgotten sight', () => {
  for (const end of ['reset', 'close']) {
    const store = createEntityStore();
    store.base({map:'prontera', ts:1, self:{id:1, kd:'pc', cls:0, x:0, y:0, dir:0, st:0, spd:150, opt:0, lv:1, src:'sight'}});
    store.apply({e:'in', id:2, at:1, kd:'mob', cls:1002, x:3, y:0, dir:0, st:0, spd:150, opt:0, lv:1, src:'sight'});
    const self = store.get(1), body = store.get(2);
    const {view, frame} = bare();
    frame(1, 1, [E(1, 0, 0, {kd:'pc', cls:0, identity:self}), E(2, 3, 0, {identity:body})]);
    const before = [body.action, body.direction];
    view[end]();
    view.onCue(cue({t:1000}));
    assert.deepEqual([body.action, body.direction], before, end);
  }
  // The same cue on a frame that holds the body does act on it: what the test above asks is not a cue that acts on nobody anyway.
  const store = createEntityStore();
  store.base({map:'prontera', ts:1, self:{id:1, kd:'pc', cls:0, x:0, y:0, dir:0, st:0, spd:150, opt:0, lv:1, src:'sight'}});
  store.apply({e:'in', id:2, at:1, kd:'mob', cls:1002, x:3, y:0, dir:0, st:0, spd:150, opt:0, lv:1, src:'sight'});
  const self = store.get(1), body = store.get(2);
  const {view, frame} = bare();
  frame(1, 1, [E(1, 0, 0, {kd:'pc', cls:0, identity:self}), E(2, 3, 0, {identity:body})]);
  const before = [body.action, body.direction];
  view.onCue(cue({t:1000}));
  assert.notDeepEqual([body.action, body.direction], before);
});
test('rebuild: the frame that rebuilds the list draws this frame\'s copies, listed after a newcomer or not', () => {
  const {frame} = bare();
  const body = E(2, 1, 0);
  frame(1, 1, [me(), body]);
  const draws = bodies(frame(2, 2, [me(), E(3, 9, 40), {...body, x:4}]));
  assert.deepEqual(draws.map(d => d[5]), [9 * 35 - 5, 4 * 35 - 5]);
});
test('sightStage: the world gets one object and one paintHero in every frame, with this frame\'s stage and shadow', () => {
  assert.deepEqual(alone('odin-sight-view-stage-identity.mjs'), {sameStage:true, samePaint:true, values:[[35, 18, false], [17.5, 40, true]], painted:[[0, 18, 1], [0, 40, 1]], fields:['feet', 'heroShadow', 'paintHero', 'pxPerCell']});
});
