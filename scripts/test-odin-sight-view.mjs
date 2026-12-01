// G8L-211 S11-B PLAN §5 tests 1-8 and the monster's side of a fight, from the public view with an injected clock. test-g211-odin-sight-view.mjs drives the same picture in Chromium.
// Expected values come from Legacy 00018f7 worked by hand: EntityWalk.js:145-166,:419,:434; Entity.js:634-697; EntityRender.js:371,:1044-1049; SpriteRenderer.js:96.
import assert from 'node:assert/strict';
import test from 'node:test';
import {ATLAS, MOB, SELF, STAGE, createWorld, mob, pc, self as selfUnit} from './fixtures/odin-sight-view-case.mjs';
import {createLegacyWorld} from './lib/rbl-entity-legacy.mjs';

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
const opened = async options => { const w = createWorld(options); w.view.setActive(true); await w.tick(); return w; };

// G8L-211 P1 (D31 a, c): every sight entity is roBrowserLegacy's own Entity, so a walk's position and every facing are expected to be what
// Legacy 00018f7 computes. The oracle is the pinned original code (scripts/lib/rbl-entity-legacy.mjs), run beside the world on what the world
// is given, in the order the eye plays it each tick: the combat cues due by then (an ATTACK_ACT is MapEngine/Entity.js:590 onEntityAction at
// its own time, its hurt the Events.setTimeout of onEntityWillBeHitSub at its own time), then the sight events up to the frame's at (another's
// in / mv = onEntitySpam :116-152, stop = onEntityStopMove :436-454, PLAN g211-odin-port-design §1.1), then one frame per at
// (EntityRender.js:117,120,350-352). A skill ATTACK_ACT is ZC_NOTIFY_SKILL, onEntityUseSkillToAttack (:1547, hook :3035-3036), which has no
// lookTo: it turns nobody (asserted on the pinned file below). w.legacy(id) is Legacy's entity after the last tick.
const LEGACY_ORIGIN = performance.timeOrigin;
function besideLegacy(w, selfExtra = {}) {
  const L = createLegacyWorld(), {ev, punch, tick} = w, pending = [], acts = [];
  let stepped = null, rendered = -Infinity;
  const hero = selfUnit(selfExtra);
  L.setClock(1000, 1000);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_PC, GID:SELF, speed:hero.spd, job:hero.cls, PosDir:[hero.x, hero.y, hero.dir], state:hero.st});
  L.Session.Entity = L.EntityManager.get(SELF);
  function play(event) {
    L.setClock(event.at, event.at);
    if (event.e === 'in') {
      const pkt = {objecttype:event.kd === 'pc' ? L.Entity.TYPE_PC : L.Entity.TYPE_MOB, GID:event.id, speed:event.spd, job:event.cls};
      if (event.w) Object.assign(pkt, {moveStartTime:event.w.t0, MoveData:[event.x, event.y, event.w.tx, event.w.ty]});
      else Object.assign(pkt, {PosDir:[event.x, event.y, event.dir], state:event.st});
      L.handlers.onEntitySpam(pkt);
      return;
    }
    const entity = L.EntityManager.get(event.id);
    if (!entity) return;
    if (event.e === 'mv') {
      const pkt = {objecttype:entity.objecttype, GID:event.id};
      if (Number.isSafeInteger(event.spd) && event.spd > 0) pkt.speed = event.spd;
      L.handlers.onEntitySpam(Object.assign(pkt, {job:entity._job, moveStartTime:event.t0, MoveData:[event.fx, event.fy, event.tx, event.ty]}));
    } else if (event.e === 'stop') L.handlers.onEntityStopMove({AID:event.id, xPos:event.x, yPos:event.y});
  }
  function act({at, facts}) {
    L.setClock(at, at);
    if (facts.skl > 0) return; // onEntityUseSkillToAttack: no lookTo (see the test on the pinned file)
    L.handlers.onEntityAction({GID:facts.s, targetGID:facts.t, action:facts.ty, damage:facts.dmg, leftDamage:facts.dmg2, attackMT:facts.amo,
      attackedMT:facts.dmo, count:facts.div});
  }
  w.ev = (...events) => { ev(...events); pending.push(...events); };
  w.punch = (facts, at = w.local) => {
    punch(facts, at);
    acts.push({at, facts:{s:MOB, t:SELF, amo:500, dmo:300, dmg:10, dmg2:0, div:1, ty:0, skl:0, ...facts}});
  };
  w.tick = async (t = w.local) => {
    await tick(t);
    for (;;) {
      L.timers.sort((a, b) => a.at - b.at);
      const timer = L.timers[0]?.at - LEGACY_ORIGIN <= t ? L.timers[0] : null, next = acts.find(a => a.at <= t);
      if (!timer && !next) break;
      if (next && (!timer || next.at <= timer.at - LEGACY_ORIGIN)) { acts.splice(acts.indexOf(next), 1); act(next); }
      else { L.timers.shift(); L.setClock(timer.at - LEGACY_ORIGIN); timer.fn(); }
    }
    const at = rendered = Math.max(rendered, t);
    while (pending.length && pending[0].at <= at) play(pending.shift());
    if (stepped !== at) {
      stepped = at;
      L.setClock(at, at);
      for (const entity of L.hosts.values()) L.frame(entity);
    }
    return w;
  };
  w.legacy = id => L.EntityManager.get(id);
  // The screen point of a Legacy entity, relative to Legacy's hero, as the eye draws it (odin-sight-view: (x - self.x) * cell).
  w.legacyAt = id => ({x:groundX(w.legacy(id).position[0] - w.legacy(SELF).position[0]), y:groundY(w.legacy(id).position[1] - w.legacy(SELF).position[1])});
  return w;
}
const openedBesideLegacy = async options => { const w = besideLegacy(createWorld(options), options?.selfExtra); w.view.setActive(true); await w.tick(); return w; };
// The monster drawer's name of the Legacy entity's action while it only walks or stands (odin-sight-view: walking draws move).
const walkName = entity => entity.action === entity.ACTION.WALK ? 'move' : 'stand'; // Legacy draws WALK frames whenever its action is WALK (EntityRender.js:979-1017)
const CELL = STAGE.pxPerCell;
const {Y_SCALE} = globalThis.roOdinGround;
const groundX = cells => cells * CELL, groundY = cells => STAGE.feet - cells * CELL * Y_SCALE;

// Durations by hand: 4 straight = 4 cells; 3,3 = 3 + 3*.414 = 4.242; 5,2 = 5 + 2*.414 = 5.828 (:434 straight*speed + diag*speed*1.414).
for (const [name, dx, dy, cells] of [['straight', 4, 0, 4], ['diagonal', 3, 3, 4.242], ['mixed', 5, 2, 5.828]]) for (const spd of [150, 100]) {
  // D31 (a): at half and at the whole of the server time the monster is where Legacy walkProcess has it (EntityWalk.js:649-826), oracle pairwise.
  test(`1 walk ${name} at speed ${spd}: at half the server time and at its end it is where Legacy's walk is`, async () => {
    const w = await openedBesideLegacy();
    w.ev(mob(MOB, {x:100,y:100,spd,at:1000}));
    await w.tick(1000);
    w.ev({e:'mv',id:MOB,fx:100,fy:100,tx:100 + dx,ty:100 + dy,t0:1000,at:1000});
    const duration = cells * spd;
    await w.tick(1000 + duration / 2);
    near(w.mobs()[0].x, w.legacyAt(MOB).x, 'mid x'); near(w.mobs()[0].y, w.legacyAt(MOB).y, 'mid y');
    assert.equal(w.legacy(MOB).action, w.legacy(MOB).ACTION.WALK, 'Legacy walks at half the server time');
    assert.equal(w.mobs()[0].action, walkName(w.legacy(MOB)), 'D7 walking below k=1');
    await w.tick(1000 + duration);
    near(w.mobs()[0].x, w.legacyAt(MOB).x, 'end x'); near(w.mobs()[0].y, w.legacyAt(MOB).y, 'end y');
    assert.equal(w.mobs()[0].action, walkName(w.legacy(MOB)), 'D7 at the end of the server time: Legacy walks or stands');
  });
}
test('1 stop freezes at once and the next mv starts over from its own start', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:100,fy:100,tx:110,ty:100,t0:1000,at:1000});
  await w.tick(1300);
  w.ev({e:'stop',id:MOB,x:102,y:100,at:1300});
  await w.tick(1300);
  near(w.mobs()[0].x, groundX(2), 'stopped'); assert.equal(w.mobs()[0].action, 'stand');
  await w.tick(5000);
  near(w.mobs()[0].x, groundX(2), 'stays stopped');
  w.ev({e:'mv',id:MOB,fx:102,fy:100,tx:102,ty:104,t0:5000,at:5000});
  await w.tick(5300);
  near(w.mobs()[0].x, groundX(2), 'new walk x'); near(w.mobs()[0].y, groundY(2), 'new walk y');
});
// D31 (a): a mid-walk mv within 16 cells goes on from where Legacy's walk is (EntityWalk.js:331-499 walkTo; :345-350 snaps beyond 16 only).
test('1 a mid-walk mv goes on from where Legacy\'s walk is (walkTo), and arrives where Legacy does', async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:100,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:100,fy:100,tx:110,ty:100,t0:1000,at:1000});
  await w.tick(1225); // 1.5 cells along
  w.ev({e:'mv',id:MOB,fx:102,fy:100,tx:106,ty:100,t0:1225,at:1225});
  await w.tick(1225);
  near(w.mobs()[0].x, w.legacyAt(MOB).x, 'the cell after the mv');
  await w.tick(1225 + 300);
  near(w.mobs()[0].x, w.legacyAt(MOB).x, 'half of the new walk');
  await w.tick(1225 + 600);
  near(w.mobs()[0].x, w.legacyAt(MOB).x, 'server arrival');
});
test('2 D3: four times the walk later the monster stands at the end', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:104,ty:100,t0:1000,at:1000});
  await w.tick(1000);
  await w.tick(1000 + 4 * 600 + 1);
  near(w.mobs()[0].x, groundX(4), 'end'); assert.equal(w.mobs()[0].action, 'stand');
});
// D31 (a): D4 retired. Legacy's walkTo starts on the server start only beyond 16 cells (EntityWalk.js:345-350), else from where it stands.
for (const cells of [1, 16, 17, 40]) test(`2 a start ${cells} cells away is at the first frame where Legacy walkTo puts it (EntityWalk.js:345-350)`, async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:100,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:100 + cells,fy:100,tx:100 + cells,ty:110,t0:1000,at:1000});
  await w.tick(1000);
  near(w.mobs()[0].x, w.legacyAt(MOB).x, 'x at the first frame');
});
// D31 (a): the facing of a walk is Legacy walkProcess's per segment (EntityWalk.js:145-166 offsetToFloatDir / quantizeDir on each step of
// the PathFinding route, :649-826), oracle pairwise; a route that starts diagonal faces its first segment.
const DIRECTIONS = [[0,-1],[-1,-1],[-1,0],[-1,1],[0,1],[1,1],[1,0],[1,-1],
  [2,1],[3,1],[1,2],[1,3],[-3,-1],[-1,-3],[1,-3],[-3,1]];
for (const [dx, dy] of DIRECTIONS) test(`3 walking ${dx},${dy} faces Legacy's walk direction`, async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:100,y:100,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:100 + dx * 4,ty:100 + dy * 4,t0:1000,at:1000});
  await w.tick(1000);
  await w.tick(1100);
  assert.equal(w.legacy(MOB).action, w.legacy(MOB).ACTION.WALK, 'Legacy is walking');
  assert.equal(w.mobs()[0].dir, w.legacy(MOB).direction);
});
test('3 walking frames go by the distance walked (EntityRender.js:979-1017), and the attack after them starts at its first frame', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,spd:300,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:104,ty:100,t0:1000,at:1000});
  await w.tick(1000);
  const frames = [];
  for (const t of [1000, 1044, 1045, 1088, 1089]) { await w.tick(t); frames.push(w.mobs()[0].frame); }
  assert.deepEqual(frames, [0, 0, 1, 1, 0], 'floor(ms/300*170.2/25)%2: 44 ms is 0.998, 45 is 1.02, 88 is 1.997, 89 is 2.02');
  w.punch({t:999,tk:'pc',amo:900},1100);
  await w.tick(1100);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['attack', 0], 'the action wins over the walk (EntityAction.js setAction)');
});
// D31 (a, b, c): facing and head after the attack, the walk and the second attack are Legacy's (lookTo Entity.js:634-700, walkTo
// EntityWalk.js:471-476, entry F-DIR Entity.js:303), oracle pairwise; the head is read on the store's entity beside Legacy's.
test('3 a walk straightens the head (EntityWalk.js:476): the next turn starts from a whole body', async () => {
  const w = await openedBesideLegacy();
  const facing = () => [w.mobs()[0].dir, w.timeline.store.get(MOB).headDir];
  const legacyFacing = () => [w.legacy(MOB).direction, w.legacy(MOB).headDir];
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({amo:50},1000);
  await w.tick(1000);
  assert.notEqual(w.legacy(MOB).headDir, 0, 'Legacy: the first attack leaves the head turned');
  assert.deepEqual(facing(), legacyFacing(), 'after the first attack');
  await w.tick(1100);
  w.ev({e:'mv',id:MOB,fx:97,fy:101,tx:98,ty:100,t0:1100,at:1100});
  await w.tick(1100);
  assert.equal(w.legacy(MOB).headDir, 0, 'Legacy: the walk straightens the head');
  assert.deepEqual(facing(), legacyFacing(), 'walking');
  w.ev({e:'stop',id:MOB,x:97,y:100,at:1200});
  await w.tick(1200);
  w.punch({amo:50},1200);
  await w.tick(1200);
  assert.deepEqual(facing(), legacyFacing(), 'the second turn starts from the whole body Legacy has');
});
test('3 walking in while walking takes its direction from the walk, not the packet dir (clif_sight.inc:250)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,dir:0,at:1000,w:{tx:104,ty:100,t0:1000}}));
  await w.tick(1000);
  await w.tick(1100);
  assert.equal(w.mobs()[0].dir, 6);
  await w.tick(9000);
  assert.equal(w.mobs()[0].dir, 6, 'the direction stays after arriving');
});
// D31 (a, c): Legacy's set() of the MOVEENTRY faces 4 first (Entity.js:233-239) and walkTo to its own cell turns nothing (EntityWalk.js:471
// total >= 2): the direction is Legacy's, oracle pairwise.
test('3 a walk to its own cell keeps the direction Legacy\'s set() left (EntityWalk.js:471 total >= 2)', async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:100,y:100,dir:3,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:100,ty:100,t0:1000,at:1000});
  await w.tick(1000);
  await w.tick(1100);
  assert.equal(w.mobs()[0].dir, w.legacy(MOB).direction);
});
for (const [name, entity, expected] of [
  ['standing', mob(MOB, {st:0}), 1],
  ['dead', mob(MOB, {st:1}), 0],
  ['sitting', pc(30, {st:2}), 0],
  ['warp class 45', mob(MOB, {cls:45}), 0],
]) test(`4 shadow ${name}: ${expected}`, async () => {
  const w = await opened();
  w.ev({...entity,at:1000});
  await w.tick(1000);
  assert.equal(w.shadows().length, expected);
});
test('4 the shadow rule answers a strict boolean', async () => {
  const {odinShadowVisible} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  for (const [entity, expected] of [[{action:'idle',cls:1002},true],[{action:'die',cls:1002},false],[{action:'sit',cls:0},false],[{action:'idle',cls:45},false],[{action:'attack',cls:1002},true]])
    assert.strictEqual(odinShadowVisible(entity), expected);
});
test('4 shadows are all painted before any body, under the monster they belong to', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:101,at:1000}), mob(MOB + 1, {x:99,y:99,at:1000}));
  await w.tick(1000);
  const lastShadow = Math.max(...w.shadows().map(s => s.index));
  await w.tick(1016);
  const firstBody = Math.min(...w.mobs().map(m => m.index));
  assert.equal(w.shadows().length, 2);
  assert.ok(lastShadow < firstBody);
  assert.deepEqual(w.shadows().map(s => [s.x, s.y]).sort((a, b) => a[0] - b[0]), [[-CELL, STAGE.feet + CELL * Y_SCALE], [CELL, STAGE.feet - CELL * Y_SCALE]]);
});
test('4 textures are made once however many frames, and a canvas with no context costs nothing', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}), pc(30, {x:101,at:1000}));
  await w.tick(1000);
  const made = w.canvases.length;
  assert.equal(made, 2, 'one shadow, one mark');
  for (const t of [1016, 1032, 1048]) await w.tick(t);
  assert.equal(w.canvases.length, made);
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const bare = createOdinSightView({monsterOf: () => null, imageOf: () => null, makeCanvas: () => ({getContext: () => null})});
  const entity = (id, kd) => ({id, kd, cls:0, x:0, y:0, opacity:1, action:'idle', identity:{}});
  const ctx = new Proxy({},{get:() => () => {},set:() => true});
  bare.draw(ctx, 1, {selfId:1, at:1, entities:[entity(1,'pc'), entity(2,'pc'), entity(3,'mob')]}, {pxPerCell:17.5, feet:18, paintHero() {}, heroShadow:true});
});
test('4 the player\'s own shadow is painted here only when the A0 body, which has none, will be used', async () => {
  const hero = ready => ({draw: () => true, ready: () => ready, onCue() {}, refresh: async () => true, reset() {}, destroy() {}});
  const a0 = await opened({hero:hero(true)});
  await a0.tick(1000);
  assert.deepEqual(a0.shadows().map(s => [s.x, s.y, s.w]), [[0, STAGE.feet, 20]]);
  const pending = await opened({hero:hero(false)});
  await pending.tick(1000);
  assert.equal(pending.shadows().length, 0, 'the shell\'s body paints its own');
  const dead = await opened({hero:hero(true),selfExtra:{st:1}});
  await dead.tick(1000);
  assert.equal(dead.shadows().length, 0);
});
test('5 scale: a body is the source size times pxPerCell/35 and follows the stage', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.equal(w.mobs()[0].dh, 36 * 0.5);
  assert.equal(w.mobs()[0].scale, 0.5);
  const whole = await opened({stage:{pxPerCell:35,feet:18}});
  whole.ev(mob(MOB, {at:1000}));
  await whole.tick(1000);
  await whole.tick(1016);
  assert.equal(whole.mobs()[0].dh, 36, 'ZM=1 would draw one sprite pixel per canvas unit');
  near(whole.mobs()[0].x, 3 * 35, 'and a cell is 35 of them');
});
test('5 scale: a baby is 0.8 of that, for the player and for another baby PC shadow (EntityView.js:270)', async () => {
  const seen = [];
  const hero = {draw: (_, __, p) => {seen.push(p); return true;}, onCue() {}, refresh: async () => true, reset() {}, destroy() {}};
  const w = await opened({hero,selfExtra:{cls:4023}});
  w.ev(pc(30, {cls:4023,x:101,at:1000}), pc(31, {cls:0,x:102,at:1000}));
  await w.tick(1000);
  assert.equal(seen.at(-1).scale, 0.5 * 0.8);
  assert.deepEqual([seen.at(-1).x, seen.at(-1).y], [0, STAGE.feet], 'the player stands on the world origin');
  const widths = w.shadows().map(s => s.w).sort((a, b) => a - b);
  assert.deepEqual(widths, [40 * 0.4, 40 * 0.5]);
});
test('5 the same picture: the player and Poring share one scale, so heights keep the client ratio', async () => {
  const seen = [];
  const hero = {draw: (_, __, p) => {seen.push(p); return true;}, onCue() {}, refresh: async () => true, reset() {}, destroy() {}};
  const w = await opened({hero});
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.equal(seen.at(-1).scale, w.mobs()[0].scale);
});
test('6 far is painted before near; equal depth falls to id%100/1000 like EntityManager.js:307', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}), mob(MOB + 1, {x:102,y:105,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.deepEqual(w.mobs().map(m => m.x), [groundX(2), groundX(1)]);
  const tie = await opened();
  tie.ev(mob(305, {x:101,y:100,at:1000}), mob(203, {x:102,y:100,at:1000}));
  await tie.tick(1000);
  await tie.tick(1016);
  assert.deepEqual(tie.mobs().map(m => m.x), [groundX(1), groundX(2)], 'bigger remainder first');
});
test('6 the player takes its depth turn among the bodies', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:105,at:1000}), mob(MOB + 1, {x:100,y:95,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  const [far, closer] = w.mobs();
  assert.ok(far.index < w.heroDraws.at(-1).order && w.heroDraws.at(-1).order <= closer.index, JSON.stringify([far.index, w.heroDraws.at(-1).order, closer.index]));
});
test('6 no sort while nobody moves or comes and goes; a walk, an arrival and a departure each sort', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}), mob(MOB + 1, {x:102,y:105,at:1000}));
  await w.tick(1000);
  const sort = Array.prototype.sort;
  let sorts = 0;
  // The timeline sorts its own cues; only a sort of entities is this rule's.
  Array.prototype.sort = function (...args) { if (this[0]?.identity) sorts += 1; return sort.apply(this, args); };
  try {
    for (const t of [1016, 1032, 1048]) await w.tick(t);
    assert.equal(sorts, 0, 'still scene');
    w.ev({e:'mv',id:MOB,fx:101,fy:100,tx:101,ty:110,t0:1050,at:1050});
    await w.tick(1100);
    assert.equal(sorts, 1, 'moved');
    w.ev({e:'stop',id:MOB,x:101,y:103,at:1200});
    await w.tick(1200); sorts = 0;
    await w.tick(1216); assert.equal(sorts, 0, 'stopped again');
    w.ev(mob(MOB + 2, {x:90,y:90,at:1220}));
    await w.tick(1220); assert.equal(sorts, 1, 'arrived');
    w.ev({e:'out',id:MOB + 2,why:2,at:1230});
    await w.tick(1230); assert.equal(sorts, 2, 'left');
  } finally {
    Array.prototype.sort = sort;
  }
});
test('6 a still scene keeps its order on later frames and still shows the frame of now', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}), mob(MOB + 1, {x:102,y:105,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  const first = w.mobs().map(m => [m.x, m.frame]);
  assert.deepEqual(first.map(([, frame]) => frame), [0, 0], 'each on its own clock, from when it came in (EntityAction.js:133)');
  await w.tick(1100);
  assert.deepEqual(w.mobs().map(m => m.x), first.map(([x]) => x));
  assert.deepEqual(w.mobs().map(m => m.frame), [1, 1], 'stand loops at 100 ms a frame');
});
test('6 a replaced monster at the same count and place is drawn as itself', async () => {
  const w = await opened({monsters:{monsters:{...ATLAS.monsters,1003:{...ATLAS.monsters[1002],file:'lunatic.png'}}}});
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  w.ev(mob(MOB, {cls:1003,at:1100}));
  await w.tick(1100);
  await w.tick(1116);
  assert.equal(w.records.filter(r => r.a[0]?.monster).at(-1).a[0].monster.endsWith('/lunatic.png'), true);
});
test('7 out why=0 fades over 1000 ms on shadow and body, then leaves', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  w.ev({e:'out',id:MOB,why:0,at:2000});
  await w.tick(2250);
  near(w.mobs()[0].alpha, .75, 'body'); near(w.shadows()[0].alpha, .75, 'shadow');
  assert.equal(w.heroDraws.length > 0, true);
  await w.tick(2999);
  assert.equal(w.mobs().length, 1);
  await w.tick(3000);
  assert.equal(w.mobs().length, 0);
});
test('7 an entity that fades does not leave the canvas faded for the next one', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:103,y:105,at:1000}), mob(MOB + 1, {x:104,y:95,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  w.ev({e:'out',id:MOB,why:0,at:2000});
  await w.tick(2500);
  assert.deepEqual(w.mobs().map(m => m.alpha), [.5, 1]);
  assert.deepEqual(w.shadows().map(m => m.alpha), [.5, 1]);
});
test('7 out why=1 plays the death and keeps the monster 5000 ms; the shadow goes at once (EntityRender.js:371)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  w.ev({e:'out',id:MOB,why:1,at:2000});
  await w.tick(2000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['die', 0]);
  assert.equal(w.shadows().length, 0);
  await w.tick(2025);
  assert.equal(w.mobs()[0].frame, 1);
  await w.tick(6999);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame, w.mobs()[0].alpha], ['die', 2, 1]);
  await w.tick(7000);
  assert.equal(w.mobs().length, 0);
});
test('7 a PC corpse stays until it really leaves, with no shadow', async () => {
  const w = await opened();
  w.ev(pc(30, {at:1000}));
  await w.tick(1000);
  assert.deepEqual([w.markers().length, w.shadows().length], [1, 1], 'a PC is a shadow and a standing mark, no stand-in body');
  w.ev({e:'out',id:30,why:1,at:2000});
  await w.tick(60000);
  assert.deepEqual([w.markers().length, w.shadows().length], [1, 0]);
  w.ev(pc(30, {at:61000}));
  await w.tick(61000);
  assert.deepEqual([w.markers().length, w.shadows().length], [1, 1], 'the same PC coming back replaces its corpse');
});
for (const why of [2, 3]) test(`7 out why=${why} removes at once`, async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  w.ev({e:'out',id:MOB,why,at:2000});
  await w.tick(2000);
  assert.deepEqual([w.mobs().length, w.shadows().length], [0, 0]);
});
test('7 a dead monster seen on arrival lies on the last frame', async () => {
  const w = await opened();
  w.ev(mob(MOB, {st:1,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['die', 2]);
});
test('8 closed: no drawing, the atlases and pre-composed textures are let go and made again on the next open', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.equal(w.mobs().length, 1);
  const textures = w.canvases.length, atlases = w.counts.images.length;
  assert.ok(textures >= 1); assert.equal(atlases, 1);
  w.view.setActive(false);
  await w.tick(1032);
  assert.equal(w.records.length, 0);
  w.view.setActive(true);
  await w.tick(1048);
  await w.tick(1064);
  assert.equal(w.counts.images.length, atlases + 1, 'the atlas was released');
  assert.equal(w.canvases.length, textures + 1, 'the shadow texture was released');
  assert.equal(w.mobs().length, 1);
});
test('8 a closed session gives the view nothing to draw and the player still stands', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  w.session.destroy();
  await w.tick(1016);
  assert.deepEqual([w.mobs().length, w.shadows().length], [0, 0]);
  assert.deepEqual([w.heroDraws.at(-1).x, w.heroDraws.at(-1).y], [0, STAGE.feet]);
});
test('8 closing forgets the motions of the last open', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  w.punch({amo:900},1000);
  await w.tick(1000);
  await w.tick(1016);
  assert.equal(w.mobs()[0].action, 'attack');
  w.view.setActive(false);
  w.view.setActive(true);
  await w.tick(1032);
  await w.tick(1048);
  assert.equal(w.mobs()[0].action, 'stand');
});
