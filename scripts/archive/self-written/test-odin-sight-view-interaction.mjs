// G8L-211 S11-B: the monster's side of a fight, the view on its own, and every asynchronous dependency, from the public view with an injected clock. Plan tests 1-8: test-odin-sight-view.mjs.
// Expected values come from Legacy 00018f7 worked by hand: Entity.js:634-697,:1547; EntityRender.js:1044-1049; DB/Skills/SkillAction.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import {ATLAS, MOB, SELF, STAGE, createWorld, mob, pc, self as selfUnit} from './fixtures/odin-sight-view-case.mjs';
import {createLegacyWorld} from './lib/rbl-entity-legacy.mjs';
import {readFixture} from './gen-rbl-entity-vendor.mjs';

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
const opened = async options => { const w = createWorld(options); w.view.setActive(true); await w.tick(); return w; };
const CELL = STAGE.pxPerCell;
const {Y_SCALE} = globalThis.roOdinGround;
const groundX = cells => cells * CELL, groundY = cells => STAGE.feet - cells * CELL * Y_SCALE;

// G8L-211 P1 (D31 b, c): every sight entity is roBrowserLegacy's own Entity, so every facing is expected to be what Legacy 00018f7 computes:
// the entry's F-DIR (Entity.js:303), an attack's lookTo (MapEngine/Entity.js:695-700, Entity.js:634-700), a walk's (EntityWalk.js). The oracle is
// the pinned original code (scripts/lib/rbl-entity-legacy.mjs), run beside the world on what the world is given, in the order the eye plays
// it each tick: the combat cues due by then (an ATTACK_ACT is MapEngine/Entity.js:590 onEntityAction at its own time, its hurt the
// Events.setTimeout of onEntityWillBeHitSub at its own time), then the sight events up to the frame's at (another's in / mv = onEntitySpam
// :116-152, stop = onEntityStopMove :436-454, PLAN g211-odin-port-design §1.1), then one frame per at (EntityRender.js:117,120,350-352).
// A skill ATTACK_ACT is ZC_NOTIFY_SKILL, onEntityUseSkillToAttack (:1547, hook :3035-3036), which has no lookTo (SKILL_TO_ATTACK below,
// read off the pinned file): it turns nobody. w.legacy(id) is Legacy's entity after the last tick.
const LEGACY_ORIGIN = performance.timeOrigin;
const SKILL_TO_ATTACK = (() => {
  const engine = readFixture().text['Engine/MapEngine/Entity.js'], start = engine.indexOf('\nfunction onEntityUseSkillToAttack(');
  return engine.slice(start, engine.indexOf('\n}\n', start));
})();
function besideLegacy(w) {
  const L = createLegacyWorld(), {ev, punch, tick} = w, pending = [], acts = [];
  let stepped = null, rendered = -Infinity;
  const hero = selfUnit();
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
    if (facts.skl > 0) return; // ZC_NOTIFY_SKILL: onEntityUseSkillToAttack has no lookTo
    try {
      L.handlers.onEntityAction({GID:facts.s, targetGID:facts.t, action:facts.ty, damage:facts.dmg, leftDamage:facts.dmg2, attackMT:facts.amo,
        attackedMT:facts.dmo, count:facts.div});
    } catch (error) {
      // Legacy's own battle chat line (MapEngine/Entity.js:949-958) reads dstEntity.GID / display after the facing and the setAction are
      // done; with the target out of sight it throws there. Nothing else may throw.
      if (!(error instanceof TypeError) || L.EntityManager.get(facts.t) || !(facts.dmg > 0)) throw error;
    }
  }
  w.ev = (...events) => { ev(...events); pending.push(...events); };
  w.punch = (facts, at = w.local) => {
    punch(facts, at);
    acts.push({at, facts:{s:MOB, t:SELF, amo:500, dmo:300, dmg:10, dmg2:0, div:1, ty:0, skl:0, ...facts}});
  };
  // A cue the eye drops (it happened before this open): Legacy never got that packet in this open.
  w.punchBeforeOpen = punch;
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
  return w;
}
const openedBesideLegacy = async options => { const w = besideLegacy(createWorld(options)); w.view.setActive(true); await w.tick(); return w; };

test('interaction: a monster attacking the player faces it with the Entity.js:634-697 machine, plays attack, then stands', async () => {
  const w = await openedBesideLegacy();
  // West of the player, so it must look east. D31 (c): it comes in facing Legacy's F-DIR of dir 0 (Entity.js:303), and every facing after
  // that is Legacy lookTo's (MapEngine/Entity.js:700): oracle pairwise.
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', w.legacy(MOB).direction]);
  w.punch({amo:100},1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir, w.mobs()[0].frame], ['attack', w.legacy(MOB).direction, 0]);
  await w.tick(1025);
  assert.equal(w.mobs()[0].frame, 1);
  await w.tick(1050);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['attack', 2], 'the last frame');
  await w.tick(1099);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['attack', 2], 'attackMT holds the last frame (:878, EntityAction.js:82-90)');
  await w.tick(1100);
  const faced = w.legacy(MOB).direction;
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame, w.mobs()[0].dir], ['stand', 0, faced], 'READYFIGHT is idle for a monster and starts over; the body keeps facing');
  // Second swing: Legacy's lookTo from the head state the first left (Entity.js:634-700), oracle pairwise; it ends facing the player (east, 6).
  w.punch({amo:100},1200);
  await w.tick(1200);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', w.legacy(MOB).direction]);
  assert.equal(w.legacy(MOB).direction, 6, 'Legacy: two turns bring the body round to the player');
});
test('interaction: a slow ACT is not cut by a short attackMT; the action changes only at its last frame (EntityRender.js:1044-1049)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({amo:10},1000);
  await w.tick(1049);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['attack', 1]);
  await w.tick(1050);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('interaction: lookTo table from the Legacy machine, one turn from a fresh monster', async () => {
  // D31 (c): a fresh monster comes in facing Legacy's F-DIR of dir 0 (Entity.js:303), so the one turn is Legacy lookTo's from there
  // (Entity.js:634-700, MapEngine/Entity.js:700): oracle pairwise, facing and head.
  for (const [dx, dy] of [[0,3],[0,-3],[3,0],[-3,0],[-3,-3],[3,-3],[3,3],[-3,3]]) {
    const w = await openedBesideLegacy();
    w.ev(mob(MOB, {x:100 + dx,y:100 + dy,at:1000}));
    await w.tick(1000);
    await w.tick(1000);
    w.punch({amo:100},1000);
    await w.tick(1000);
    assert.equal(w.mobs()[0].dir, w.legacy(MOB).direction, `mob at ${dx},${dy}`);
    assert.equal(w.timeline.store.get(MOB).headDir, w.legacy(MOB).headDir, `mob at ${dx},${dy}: head`);
  }
});
test('interaction: the lookTo machine keeps its head state across turns, by hand from Entity.js:634-697', async () => {
  // D31 (d): lookTo is the entity's own method, Legacy's (OdinEntity.prototype.lookTo, excerpts of Entity.js:634-700), from its position.
  // Each row is also run on the pinned Legacy Entity (scripts/lib/rbl-entity-legacy.mjs): the hand values must be Legacy's.
  const {OdinEntity} = await import('../ops/ro-stack/dashboard/odin-entities.js');
  const L = createLegacyWorld();
  const lookTo = (entity, x, y) => {
    const legacy = new L.Entity();
    legacy.direction = entity.dir; legacy.headDir = entity.headDir;
    legacy.lookTo(x, y);
    const ours = new OdinEntity();
    ours.direction = entity.dir; ours.headDir = entity.headDir;
    ours.lookTo(x, y);
    assert.deepEqual([ours.direction, ours.headDir], [legacy.direction, legacy.headDir], `oracle pairwise from ${entity.dir}/${entity.headDir} to ${x},${y}`);
    entity.dir = ours.direction; entity.headDir = ours.headDir;
  };
  const facing = (direction, headDir) => ({x:0,y:0,dir:direction,headDir});
  const WEST = [-3,0], EAST = [3,0], NORTH = [0,3], SOUTH = [0,-3];
  // [start direction, head, target, body after, head after]
  for (const [dir, head, [x, y], bodyAfter, headAfter] of [
    [6, 1, EAST, 6, 0],     // same direction: the head comes straight
    [7, 2, EAST, 6, 0],     // -3 with head 2: finish the turn
    [7, 0, EAST, 7, 2],     // -3 with head 0: (6+9)%8=7, head 2
    [5, 1, EAST, 6, 0],     // 3 with head 1: finish the turn
    [5, 0, EAST, 5, 1],     // 3 with head 0: (6+7)%8=5, head 1
    [4, 0, EAST, 5, 1],     // 2 with head 0
    [0, 0, NORTH, 4, 0],    // opposite with head 0: turn fully
    [0, 2, NORTH, 5, 2],    // opposite with head 2: (4+9)%8=5
    [0, 1, NORTH, 3, 1],    // opposite with head 1: (4+7)%8=3
    [4, 0, SOUTH, 0, 0],
    [2, 0, WEST, 2, 0],
  ]) {
    const entity = facing(dir, head);
    lookTo(entity, x, y, 0, 0);
    assert.deepEqual([entity.dir, entity.headDir], [bodyAfter, headAfter], `from ${dir}/${head} to ${x},${y}`);
  }
  const fractional = facing(0, 0);
  lookTo(fractional, 0.4, -0.4, 0, 0); // rounds to 0,0: x===0, y<1 -> direction 0 (Entity.js:640-642)
  assert.deepEqual([fractional.dir, fractional.headDir], [0, 0]);
});
test('interaction: the player hitting a monster plays hurt, then dmo after its last frame it stands; it does not turn', async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:103,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  const entered = w.legacy(MOB).direction; // D31 (c): Legacy's F-DIR of dir 0 (Entity.js:303)
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:100,dmo:50},1000);
  await w.tick(1099);
  assert.equal(w.mobs()[0].action, 'stand');
  await w.tick(1100);
  assert.equal(w.legacy(MOB).direction, entered, 'Legacy: the hurt (onEntityWillBeHitSub :2817-2834) turns nobody');
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame, w.mobs()[0].dir], ['hurt', 0, w.legacy(MOB).direction]);
  await w.tick(1200);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['hurt', 1]);
  await w.tick(1249);
  assert.equal(w.mobs()[0].action, 'hurt');
  await w.tick(1250);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('interaction: a miss has no hurt (Entity.js:2698-2758), the kill cue plays the death and hurt never replaces it', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:100,dmg:0},1000);
  await w.tick(1100);
  assert.equal(w.mobs()[0].action, 'stand');
  w.kill(1200);
  await w.tick(1200);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['die', 0]);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:10},1205);
  await w.tick(1250);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['die', 2]);
  await w.tick(9000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['die', 2], 'it lies there until Native removes it');
});
test('interaction: a monster\'s skill never turns it, on itself or on the player (onEntityUseSkillToAttack, Entity.js:1547, has no lookTo)', async () => {
  assert.equal(SKILL_TO_ATTACK.includes('lookTo'), false, 'the pinned onEntityUseSkillToAttack has no lookTo');
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({t:MOB,tk:'mob',tc:1002,skl:5,lv:1,ty:6,dmg:0},1000);
  await w.tick(1000);
  // D31 (c): the facing it came in with is Legacy's F-DIR of dir 0 (Entity.js:303); the skill keeps it.
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', w.legacy(MOB).direction], 'skill 5 is the ATTACK form of SkillAction.js');
  w.punch({skl:5,lv:1,ty:8,amo:600},1500);
  await w.tick(1500);
  assert.equal(w.mobs()[0].dir, w.legacy(MOB).direction);
});
test('interaction: a skill holds at least 400 ms (SkillAction.js makeGenericSkillAction), then stands', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({skl:5,lv:1,ty:8,amo:1,dmg:10},1000);
  await w.tick(1399);
  assert.equal(w.mobs()[0].action, 'attack');
  await w.tick(1400);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('interaction: a skill longer than 400 ms holds its amo, capped at 9999', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({skl:5,lv:1,ty:8,amo:800,dmg:10},1000);
  await w.tick(1799);
  assert.equal(w.mobs()[0].action, 'attack');
  await w.tick(1800);
  assert.equal(w.mobs()[0].action, 'stand');
  await w.tick(2000);
  w.punch({skl:5,lv:1,ty:8,amo:20000,dmg:10},2000);
  await w.tick(2000);
  await w.tick(11998);
  assert.equal(w.mobs()[0].action, 'attack');
  await w.tick(11999);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('interaction: a monster whose atlas lacks the action stays on its stand frames instead of vanishing, and ends by its next', async () => {
  const {hurt: _hurt, ...actions} = ATLAS.monsters[1002].actions;
  const w = await opened({monsters:{monsters:{1002:{...ATLAS.monsters[1002],actions}}}});
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:100,dmo:50},1000);
  await w.tick(1100);
  assert.equal(w.mobs()[0].action, 'stand');
  const {attack: _attack, ...none} = ATLAS.monsters[1002].actions;
  const w2 = await opened({monsters:{monsters:{1002:{...ATLAS.monsters[1002],actions:none}}}});
  w2.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w2.tick(1000);
  await w2.tick(1000);
  w2.punch({amo:40},1000);
  await w2.tick(1000);
  assert.equal(w2.mobs()[0].action, 'stand');
  await w2.tick(1040);
  assert.equal(w2.mobs()[0].action, 'stand');
});
test('interaction: a long hurt delay holds; a hurt with no next ends at its last frame', async () => {
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const drawn = [];
  const ctx = new Proxy({},{get:(_,k) => k === 'drawImage' ? (...a) => drawn.push(a[1]) : () => {},set:() => true});
  const view = createOdinSightView({monsterOf: () => ATLAS.monsters[1002], imageOf: () => ({}), makeCanvas: () => ({getContext: () => null})});
  const entity = {id:2, kd:'mob', cls:1002, x:0, y:0, opacity:1, action:'idle', identity:{dir:0}};
  const frame = t => { drawn.length = 0; view.draw(ctx, t, {selfId:1, at:t, entities:[{id:1, kd:'pc', cls:0, x:5, y:0, opacity:1, action:'idle', identity:{}}, entity]}, {pxPerCell:17.5, feet:18, paintHero() {}, heroShadow:false}); return drawn.at(-1); };
  view.onCue({kind:'hurt', entity:2, t:100, occurredAt:'2026-01-01T00:00:00Z', action:'hurt', facts:{tk:'mob'}});
  assert.equal(Math.floor(frame(199) / 1000), 3);
  assert.equal(Math.floor(frame(200) / 1000), 0, 'no next: tail only, one frame of 100 ms');
  view.onCue({kind:'motion', entity:2, t:300, occurredAt:'2026-01-01T00:00:00Z', action:'attack', speed:10, facts:{sk:'mob', s:2, t:9}});
  assert.equal(Math.floor(frame(319) / 1000), 2, 'no until: two frames of the cue speed');
  assert.equal(Math.floor(frame(320) / 1000), 0);
  for (const bad of [{late:true}, {historical:true}, {t:NaN}, {occurredAt:'nope'}]) {
    view.onCue({kind:'die', entity:2, t:400, occurredAt:'2026-01-01T00:00:00Z', ...bad});
    assert.equal(Math.floor(frame(500) / 1000), 0, JSON.stringify(bad));
  }
  view.onCue({kind:'motion', entity:2, t:NaN, occurredAt:'2026-01-01T00:00:00Z', action:'attack', facts:{sk:'mob', s:2, t:1}});
  frame(501);
  assert.equal(entity.identity.dir, 0, 'a cue with no time turns nobody');
  view.onCue({kind:'hurt', entity:2, t:600, occurredAt:'2026-01-01T00:00:00Z', action:'hurt', facts:{tk:'pc'}});
  assert.equal(Math.floor(frame(601) / 1000), 0, 'a hurt on a PC with that id is not this body');
  view.onCue({kind:'motion', entity:2, t:600, occurredAt:'2026-01-01T00:00:00Z', action:'attack', facts:{sk:'pc', s:2, t:9}});
  assert.equal(Math.floor(frame(601) / 1000), 0, 'nor a PC swing');
  view.reset();
  view.onCue({kind:'die', entity:2, t:700, occurredAt:'2026-01-01T00:00:00Z'});
  assert.equal(Math.floor(frame(701) / 1000), 4);
  view.reset();
  assert.equal(Math.floor(frame(702) / 1000), 0, 'reset forgets it');
  view.onCue({kind:'motion', entity:2, t:800, occurredAt:'2026-01-01T00:00:00Z', action:'attack', facts:{sk:'mob', s:2, t:1}});
  view.reset();
  entity.identity.dir = 0;
  frame(801);
  assert.equal(entity.identity.dir, 0, 'reset forgets a pending turn');
  view.onCue({kind:'motion', entity:2, t:900, occurredAt:'2026-01-01T00:00:00Z', action:'attack', facts:{sk:'mob', s:2, t:1}});
  view.close();
  frame(901);
  assert.equal(entity.identity.dir, 0, 'close forgets it too');
  view.onCue({kind:'die', entity:2, t:1000, occurredAt:'2026-01-01T00:00:00Z'});
  view.close();
  assert.equal(Math.floor(frame(1001) / 1000), 0, 'and a death');
});
// The view alone, on hand-made sight records.
const bareView = (atlas = ATLAS.monsters[1002]) => {
  const drawn = [], painted = [];
  const ctx = new Proxy({},{get:(_,k) => k === 'drawImage' ? (...a) => { if (!a[0]) throw new TypeError('not an image'); drawn.push(a); } : () => {},set:() => true});
  return {ctx, drawn, painted, make: createOdinSightView => createOdinSightView({monsterOf: () => atlas, imageOf: () => ({}), makeCanvas: () => ({getContext: () => null})}),
    frame(view, t, entities, selfId = 1) { drawn.length = 0; view.draw(ctx, t, {selfId, at:t, entities}, {pxPerCell:17.5, feet:18, paintHero: scale => painted.push(scale), heroShadow:false}); return drawn.at(-1); }};
};
const sightRecord = (id, x, y, kd = 'mob', dir = 0) => ({id, kd, cls:kd === 'mob' ? 1002 : 0, x, y, opacity:1, action:'idle', identity:{dir}});
const LIVE = {occurredAt:'2026-01-01T00:00:00Z'};
test('6 one row: GID%100/1000 breaks the tie, the higher one first, whatever order sight lists them (EntityManager.js:307)', async () => {
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const bare = bareView(), view = bare.make(createOdinSightView);
  const self = sightRecord(1, 0, 5, 'pc');
  bare.frame(view, 1, [self, sightRecord(101, 1, 0), sightRecord(150, 2, 0)]);
  const lefts = () => bare.drawn.filter(a => a.length === 9).map(a => a[5] + 18 * .5);
  assert.deepEqual(lefts(), [35, 17.5], 'id 150 at x 2 first, id 101 at x 1 over it');
});
test('6 one leaving as another arrives keeps the count: the new one is still sorted in', async () => {
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const bare = bareView(), view = bare.make(createOdinSightView);
  const self = sightRecord(1, 0, 5, 'pc');
  bare.frame(view, 1, [self, sightRecord(101, 1, 0)]);
  bare.frame(view, 2, [self, sightRecord(102, 3, 0)]);
  assert.deepEqual(bare.drawn.filter(a => a.length === 9).map(a => a[5] + 18 * .5), [52.5]);
});
test('sight without the player: the player alone, at the shell scale, and no world around nobody', async () => {
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  for (const entities of [[], [sightRecord(2, 3, 0)]]) {
    const bare = bareView(), view = bare.make(createOdinSightView);
    bare.frame(view, 1, entities);
    assert.deepEqual(bare.painted, [.5]);
    assert.equal(bare.drawn.length, 0);
  }
});
test('interaction: a skill on itself does not turn the caster (Entity.js:1547)', async () => {
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const bare = bareView(), view = bare.make(createOdinSightView);
  const entity = sightRecord(2, 3, 0, 'mob', 6);
  view.onCue({...LIVE, kind:'motion', entity:2, t:1, action:'skill', facts:{sk:'mob', s:2, t:2, amo:500}});
  bare.frame(view, 1, [sightRecord(1, 0, 0, 'pc'), entity]);
  assert.equal(entity.identity.dir, 6);
});
test('interaction: a monster skill plays its attack frames to the last, past a shorter hold (the atlas has no skill action)', async () => {
  const {createOdinSightView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs');
  const attack = ATLAS.monsters[1002].actions.attack;
  const bare = bareView({...ATLAS.monsters[1002], actions:{...ATLAS.monsters[1002].actions, attack:{...attack, delayMs:Array(8).fill(300)}}}), view = bare.make(createOdinSightView);
  const entity = sightRecord(2, 0, 0);
  view.onCue({...LIVE, kind:'motion', entity:2, t:1000, action:'skill', skill:5, facts:{sk:'mob', s:2, t:9, amo:1}});
  const at = t => Math.floor(bare.frame(view, t, [sightRecord(1, 0, 0, 'pc'), entity]) [1] / 1000);
  assert.equal(at(1599), 2, '3 frames of 300: the last begins at 600, the hold of 400 is over');
  assert.equal(at(1600), 0, 'then it stands');
});
test('interaction: a monster that swings mid-walk turns from where it is drawn, not where the walk began', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}), {e:'mv',id:MOB,fx:97,fy:100,tx:107,ty:100,t0:1000,at:1000});
  await w.tick(1000);
  await w.tick(1900); // 6 cells on: three cells past the player
  w.punch({amo:50},1900);
  await w.tick(1900);
  assert.equal(w.mobs()[0].dir, 2, 'the player is now to the west');
});
test('a new character keeps no monster\'s motion', async () => {
  let charId = 9;
  const w = await opened({identity: () => ({charId,heroId:SELF,session:'s'})});
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  w.kill(1000);
  await w.tick(1000);
  assert.equal(w.mobs()[0].action, 'die');
  charId = 10;
  await w.tick(1001);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('the A0 hero answers ready only with its snapshot, and takes the scale it is given', async () => {
  const {createOdinA0Hero} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-a0-combat.mjs');
  const drawn = [];
  const hero = createOdinA0Hero({now: () => 1, lookOf: () => ({job:0,hair:1,weapon:0,shield:0,headBottom:0,headTop:0,headMid:0,hairColor:0,clothesColor:0,robe:0,sex:1,body:0}), prepare: async () => ({loader:{}, cadence:Array.from({length:104},() => ({count:1,intervalMs:100})), profile:{motions:{}}, dispose() {}}),
    createActor: () => ({prepare: async () => {}, draw: options => { drawn.push(options); return true; }, destroy() {}})});
  assert.strictEqual(hero.ready(), false);
  await hero.refresh();
  assert.strictEqual(hero.ready(), true);
  // D31 (b): the A0 hero has no state of its own; it draws the hero's Legacy entity it is handed (odin-entities OdinEntity).
  const {OdinEntity} = await import('../ops/ro-stack/dashboard/odin-entities.js');
  const entity = new OdinEntity();
  hero.draw({}, 1, {x:0, y:18, scale:.4}, entity);
  assert.equal(drawn.at(-1).scale, .4);
  hero.draw({}, 1, {x:0, y:18}, entity);
  assert.equal(drawn.at(-1).scale, .5, 'a caller without a stage keeps the shell scale');
  hero.destroy();
  assert.strictEqual(hero.ready(), false);
});
test('interaction: a target out of sight leaves the monster\'s facing alone (Entity.js:700 needs dstEntity); an attacker out of sight draws nothing', async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({t:999,tk:'pc'},1000);
  await w.tick(1000);
  // D31 (c): the facing it came in with, Legacy's F-DIR of dir 0 (Entity.js:303), kept: oracle pairwise.
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', w.legacy(MOB).direction]);
  w.punch({s:MOB + 9,sc:1002},1010);
  await w.tick(1010);
  assert.equal(w.mobs().length, 1, 'no stand-in for an unseen attacker');
});
test('interaction: the same GID coming back alive drops the old motion', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.kill(1000);
  await w.tick(1000);
  assert.equal(w.mobs()[0].action, 'die');
  w.ev({e:'out',id:MOB,why:2,at:1100});
  await w.tick(1100);
  assert.equal(w.mobs().length, 0);
  w.ev(mob(MOB, {at:1200}));
  await w.tick(1200);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('interaction: the player\'s own swing never reaches a monster body, and another PC stays a mark', async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:103,y:100,at:1000}), pc(30, {x:102,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:400},1000);
  await w.tick(1000);
  // D31 (b, c): the player's swing turns the player (Legacy lookTo on the source, MapEngine/Entity.js:700), the monster keeps Legacy's F-DIR.
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', w.legacy(MOB).direction], 'the swing is the player\'s');
  assert.deepEqual([w.timeline.store.get(SELF).direction, w.timeline.store.get(SELF).headDir], [w.legacy(SELF).direction, w.legacy(SELF).headDir],
    'the player turned as Legacy\'s did');
  w.punch({s:30,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:400},1010);
  await w.tick(1010);
  assert.equal(w.markers().length, 1);
});
test('interaction: a historical or late cue, or one from before this open, moves nobody', async () => {
  const w = await openedBesideLegacy();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punchBeforeOpen({amo:900},500);
  await w.tick(1000);
  // D31 (c): nobody moved: the facing it came in with, Legacy's F-DIR of dir 0 (Entity.js:303), which never got that packet.
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', w.legacy(MOB).direction]);
});
test('without a sight lane the combat stage keeps its schematic spot at the shared scale', async () => {
  const w = createWorld({sight:false});
  w.view.setActive(true);
  await w.tick();
  w.punch({amo:100},1000);
  await w.tick(1000);
  await w.tick(1001);
  assert.equal(w.mobs().length, 1);
  assert.equal(w.mobs()[0].scale, 0.5);
  assert.deepEqual([w.mobs()[0].x, w.mobs()[0].y], [CELL, STAGE.feet], 'one cell beside the world origin');
  assert.deepEqual([w.heroDraws.at(-1).x, w.heroDraws.at(-1).y], [0, STAGE.feet]);
});

// M58: every asynchronous dependency arriving first, later, or never, seen from the public view.
const gate = () => { let open, shut; const promise = new Promise((yes, no) => { open = yes; shut = no; }); return {promise, open, shut}; };
const FLUSH = async w => { for (let i = 0; i < 3; i += 1) await w.tick(w.local); };
for (const dep of ['manifest', 'image']) for (const mode of ['first', 'later', 'failed']) test(`async ${dep} ${mode}: player and shadow stand; a body only with both`, async () => {
  const pending = gate();
  const w = createWorld({
    loadMonsters: dep === 'manifest' ? () => (mode === 'first' ? ATLAS : pending.promise) : () => ATLAS,
    loadImage: dep === 'image' ? url => (mode === 'first' ? {monster:url} : pending.promise.then(() => ({monster:url}))) : async url => ({monster:url}),
  });
  w.view.setActive(true);
  w.ev(mob(MOB, {at:1000}));
  await FLUSH(w);
  assert.equal(w.shadows().length, 1, 'the shadow never waits');
  assert.equal(w.heroDraws.length > 0, true, 'the player never waits');
  assert.equal(w.mobs().length, mode === 'first' ? 1 : 0, 'no stand-in body');
  if (mode === 'later') pending.open(ATLAS);
  if (mode === 'failed') pending.shut(new Error(`${dep} unavailable`));
  await FLUSH(w);
  assert.equal(w.mobs().length, mode === 'failed' ? 0 : 1);
  assert.equal(w.shadows().length, 1);
});
test('async manifest: one capture per open, a failed one stays failed for that open and is asked again by the next', async () => {
  let fail = true;
  const w = createWorld({loadMonsters: async () => { if (fail) throw new Error('down'); return ATLAS; }});
  w.view.setActive(true);
  w.ev(mob(MOB, {at:1000}));
  await FLUSH(w);
  await FLUSH(w);
  assert.equal(w.counts.manifests, 1, 'many frames, one capture');
  assert.equal(w.mobs().length, 0);
  fail = false;
  await FLUSH(w);
  assert.equal(w.counts.manifests, 1, 'still the same open');
  assert.equal(w.mobs().length, 0, 'not borrowed from anywhere');
  w.view.setActive(false);
  w.view.setActive(true);
  await FLUSH(w);
  assert.equal(w.counts.manifests, 2);
  assert.equal(w.mobs().length, 1);
});
test('async manifest: a good manifest is not fetched again by the next open', async () => {
  const w = await opened();
  w.ev(mob(MOB, {at:1000}));
  await FLUSH(w);
  w.view.setActive(false);
  w.view.setActive(true);
  await FLUSH(w);
  assert.equal(w.counts.manifests, 1, 'static data, 12 MB of JSON: once a page');
  assert.equal(w.mobs().length, 1);
});
test('async manifest: an answer to a closed open does not light up the next open early', async () => {
  const slow = gate(), later = gate();
  let calls = 0;
  const w = createWorld({loadMonsters: () => (calls++ === 0 ? slow.promise : later.promise)});
  w.view.setActive(true);
  w.ev(mob(MOB, {at:1000}));
  await FLUSH(w);
  w.view.setActive(false);
  slow.shut(new Error('down'));
  await FLUSH(w);
  w.view.setActive(true);
  await FLUSH(w);
  assert.equal(w.mobs().length, 0);
  later.open(ATLAS);
  await FLUSH(w);
  assert.equal(w.mobs().length, 1);
});
test('async manifest: closed before it arrives, the next open of the same request still uses it', async () => {
  const slow = gate();
  const w = createWorld({loadMonsters: () => slow.promise});
  w.view.setActive(true);
  w.ev(mob(MOB, {at:1000}));
  await FLUSH(w);
  w.view.setActive(false);
  w.view.setActive(true);
  await FLUSH(w);
  slow.open(ATLAS);
  await FLUSH(w);
  assert.equal(w.counts.manifests, 1, 'one request in flight is enough');
  assert.equal(w.mobs().length, 1);
});
test('async image: a late atlas of a closed open is not drawn, and each kind loads once however many monsters', async () => {
  const slow = gate();
  const urls = [];
  const w = createWorld({loadImage: url => { urls.push(url); return slow.promise.then(() => ({monster:url})); }});
  w.view.setActive(true);
  w.ev(mob(MOB, {at:1000}), mob(MOB + 1, {x:104,at:1000}), mob(MOB + 2, {x:105,at:1000}));
  await FLUSH(w);
  await FLUSH(w);
  assert.equal(urls.length, 1, 'one load per kind');
  w.view.setActive(false);
  slow.open();
  w.view.setActive(true);
  await FLUSH(w);
  assert.equal(urls.length, 2, 'a new open asks again');
});
test('more kinds than the old eight stay loaded while the eye is open', async () => {
  const kinds = Array.from({length:12},(_,i) => 2000 + i);
  const monsters = Object.fromEntries(kinds.map(cls => [cls,{...ATLAS.monsters[1002],file:`m${cls}.png`}]));
  const w = await opened({monsters:{monsters}});
  w.ev(...kinds.map((cls,i) => mob(MOB + i, {cls,x:90 + i,at:1000})));
  await FLUSH(w);
  await FLUSH(w);
  assert.equal(w.counts.images.length, 12, 'each once, no eviction churn');
  assert.equal(w.mobs().length, 12);
});
test('unknown monster, or an atlas file that is no plain name: shadow without a body', async () => {
  const w = await opened({monsters:{monsters:{1002:{...ATLAS.monsters[1002],file:'../secret.png'}}}});
  w.ev(mob(MOB, {at:1000}), mob(MOB + 1, {cls:9999,x:105,at:1000}));
  await FLUSH(w);
  assert.deepEqual([w.mobs().length, w.shadows().length, w.counts.images.length], [0, 2, 0]);
});
// D31 (b): the A0 hero keeps no facing and asks no positions (its lookTo is gone): it faces as the hero's own Legacy entity in sight does,
// which turns on the act itself (MapEngine/Entity.js:700). What the world shows is that entity, handed to the A0 draw each frame.
test('the player keeps facing what the world shows: the A0 hero is handed the hero\'s own sight entity, never the page\'s', async () => {
  const {createOdinCombatView} = await import('../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs');
  let options = null;
  const handed = [];
  const hero = {onCue() {}, refresh: async () => true, reset() {}, destroy() {}, draw: (ctx, t, position, entity) => { handed.push(entity); return true; }};
  const selfIdentity = {direction:6, headDir:1}, mobIdentity = {direction:2, headDir:0};
  const entities = [{id:SELF,x:100,y:100,kd:'pc',identity:selfIdentity}, {id:MOB,x:97,y:100,kd:'mob',cls:1002,identity:mobIdentity}];
  const view = createOdinCombatView({timeline:{subscribe:() => () => {},offset:() => 0},identity:() => ({charId:9,heroId:SELF,session:'s'}),now:() => 1,
    loadMonsters: async () => ATLAS, loadImage: async url => ({monster:url}), makeCanvas: () => ({getContext:() => null}),
    sight: () => ({open:true,selfId:SELF,at:1,entities}),
    loadHero: async () => ({createOdinA0Hero: given => { options = given; return hero; }}),
    heroOptions:{positionOf: id => (id === 777 ? {x:1,y:2} : null)}});
  view.setActive(true);
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  const ctx = new Proxy({},{get:() => () => {},set:() => true});
  view.draw(ctx,1,() => {},STAGE);
  assert.equal(handed.at(-1), selfIdentity, 'the hero\'s own sight entity, not the monster\'s');
  assert.notEqual(handed.at(-1), mobIdentity);
  assert.deepEqual(options.positionOf(777), {x:1,y:2}, 'the page\'s own options reach the hero as they are');
  assert.equal(options.positionOf(MOB), null, 'no sight answer is put in front of the page\'s');
  view.setActive(false);
  const before = handed.length;
  view.draw(ctx,2,() => {},STAGE);
  assert.equal(handed.length, before, 'nothing is drawn from a closed open');
});
