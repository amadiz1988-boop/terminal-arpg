// G8L-211 S11-B R1: the review's survivors of #607 and the decisions the first full mutant table left alive, each from the public entry by a value only that line decides. Rules with Legacy's own numbers: test-odin-sight-view-legacy-rules.mjs.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {ATLAS, MOB, SELF, STAGE, createWorld, mob, pc} from './fixtures/odin-sight-view-case.mjs';
import {createOdinSightView, odinSpriteScale} from '../ops/ro-stack/dashboard/archive/self-written/odin-sight-view.mjs';
import {OdinEntity} from '../ops/ro-stack/dashboard/odin-entities.js';
import {createLegacyWorld} from './lib/rbl-entity-legacy.mjs';
import {ODIN_STAGE, emptyOdinScene, monsterFrame, reduceOdinScene, sampleOdinScene} from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-scene.mjs';

const opened = async options => { const w = createWorld(options); w.view.setActive(true); await w.tick(); return w; };
const west = async (options, dir = 2) => {
  const w = await opened(options);
  w.ev(mob(MOB, {x:97,y:100,dir,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  return w;
};
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
const live = w => w.mobs().filter(m => Math.round(m.x / STAGE.pxPerCell) === 5);

// G8L-211 P1 (D31 a, c): every sight entity is roBrowserLegacy's own Entity, so a walk's position and an entry's facing are expected to be
// what Legacy 00018f7 computes. The oracle is the pinned original code (scripts/lib/rbl-entity-legacy.mjs), given the sight events the world
// is given at their own at (another's in / mv = MapEngine/Entity.js:116-152 onEntitySpam, PLAN g211-odin-port-design §1.1) and one frame
// per sight view's at (EntityRender.js:117,120,350-352), the view the eye draws from. legacy(id) is Legacy's entity after the last view.
function besideLegacy(w) {
  const L = createLegacyWorld(), {ev} = w, view = w.session.view, pending = [];
  let stepped = null;
  L.setClock(1000, 1000);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_PC, GID:SELF, speed:150, job:0, PosDir:[100, 100, 0], state:0}); // the world's self()
  function play(event) {
    L.setClock(event.at, event.at);
    if (event.e === 'in') {
      L.handlers.onEntitySpam({objecttype:event.kd === 'pc' ? L.Entity.TYPE_PC : L.Entity.TYPE_MOB, GID:event.id, speed:event.spd, job:event.cls,
        PosDir:[event.x, event.y, event.dir], state:event.st});
      return;
    }
    const entity = L.EntityManager.get(event.id);
    if (entity && event.e === 'mv') {
      const pkt = {objecttype:entity.objecttype, GID:event.id};
      if (Number.isSafeInteger(event.spd) && event.spd > 0) pkt.speed = event.spd;
      L.handlers.onEntitySpam(Object.assign(pkt, {job:entity._job, moveStartTime:event.t0, MoveData:[event.fx, event.fy, event.tx, event.ty]}));
    }
  }
  w.ev = (...events) => { ev(...events); pending.push(...events); };
  w.session.view = t => {
    const seen = view(t);
    while (pending.length && pending[0].at <= seen.at) play(pending.shift());
    if (stepped !== seen.at) {
      stepped = seen.at;
      L.setClock(seen.at, seen.at);
      for (const entity of L.hosts.values()) L.frame(entity);
    }
    return seen;
  };
  w.legacy = id => L.EntityManager.get(id);
  return w;
}

// The review's survivors (MAJOR 6): each by a value only that line decides.
const BABY_TABLE = [4023,4024,4025,4026,4027,4028,4029,4030,4031,4032,4033,4034,4035,4036,4037,4038,4039,4040,4041,4042,4043,4044,4045,
  4096,4097,4098,4099,4100,4101,4102,4103,4104,4105,4106,4107,4108,4109,4110,
  4158,4159,4160,4161,4162,4163,4164,4165,4166,4167,4168,4169,4170,4171,4172,4173,4174,4175,4176,4177,4178,4179,4180,4181,4182,
  4191,4193,4194,4195,4196,4205,4206,4207,4208,4209,4210,4220,4222,4223,4224,4225,4226,4227,4228,4229,4238,4241,4242,4244]; // DB/Jobs/BabyTable.js
test('v06 v07 baby: every id of DB/Jobs/BabyTable.js is 0.8, its neighbours are 1', () => {
  assert.equal(BABY_TABLE.length, 87);
  const set = new Set(BABY_TABLE);
  for (let cls = 0; cls < 8000; cls += 1) assert.equal(odinSpriteScale(35, cls), set.has(cls) ? 0.8 : 1, `class ${cls}`);
});
test('v22 depth: the tie break is under one row: id%100/1000 never outweighs a whole y', async () => {
  const w = await opened();
  w.ev(mob(199, {x:101,y:100,at:1000}), mob(200, {x:102,y:101,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.deepEqual(w.mobs().map(m => Math.round(m.x / STAGE.pxPerCell)), [2, 1]);
});
const bare = (atlas, {canvases = []} = {}) => {
  const log = [];
  const ctx = new Proxy({globalAlpha:1, imageSmoothingEnabled:true},{get(o, k) {
    if (k === 'drawImage') return (...a) => { log.push({draw:a, smoothing:o.imageSmoothingEnabled, alpha:o.globalAlpha}); };
    if (k === 'save' || k === 'restore') return () => { log.push({call:k}); };
    return k in o ? o[k] : () => {};
  },set(o, k, v) { o[k] = v; return true; }});
  const makeCanvas = (w, h) => { const canvas = {w, h, getContext: () => null}; canvases.push(canvas); return canvas; };
  const view = createOdinSightView({monsterOf: () => atlas, imageOf: () => ({image:true}), makeCanvas});
  const entity = (id, x, y, kd = 'mob', extra = {}) => ({id, kd, cls:kd === 'mob' ? 1002 : 0, x, y, opacity:1, action:'idle', at:0, standAt:0, identity:{dir:0}, ...extra});
  const frame = (t, entities, stage = {}, selfId = 1, at = t) => { log.length = 0; view.draw(ctx, t, {selfId, at, entities}, {pxPerCell:35, feet:18, paintHero() { log.push({hero:true}); }, heroShadow:false, ...stage}); return log; };
  return {view, entity, frame, log};
};
// D31 (b, d): the turn is the on-screen entity's own Legacy lookTo, at the cue (MapEngine/Entity.js:695-700 dstEntity from EntityManager, the
// last frame's sight here): the record's identity is its OdinEntity, drawn once before the cue. Expected: the pinned Legacy entity given the
// same attack on itself (onEntityAction GID = targetGID), from the same facing.
test('v51 the self-attack in a bare world: the machine turns it even on itself', () => {
  const {view, entity, frame} = bare(ATLAS.monsters[1002]);
  const ours = new OdinEntity();
  ours.position[0] = 3; ours.position[1] = 0; ours.direction = 2; ours.headDir = 0;
  const me = entity(2, 3, 0, 'mob', {identity:ours});
  frame(0, [entity(1, 0, 0, 'pc'), me]);
  view.onCue({kind:'motion', entity:2, t:1, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:2}});
  frame(1, [entity(1, 0, 0, 'pc'), me]);
  const L = createLegacyWorld();
  L.setClock(0, 0);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:2, speed:150, job:1002, PosDir:[3, 0, 0], state:0});
  const legacy = L.EntityManager.get(2);
  legacy.direction = 2; legacy.headDir = 0;
  L.setClock(1, 1);
  L.handlers.onEntityAction({GID:2, targetGID:2, action:0, damage:0, leftDamage:0, attackMT:0, attackedMT:0, count:1});
  assert.deepEqual([me.identity.dir, me.identity.headDir], [legacy.direction, legacy.headDir]);
  assert.equal(me.identity.dir, 1);
});
test('v61 v64 an atlas that has neither the action nor delays: one frame, then the 100 ms fallback of monsterFrame', () => {
  const stand = {rects:[[[1,0,1,1,0,0],[2,0,1,1,0,0],[3,0,1,1,0,0],[4,0,1,1,0,0]]]};
  const {view, entity, frame} = bare({actions:{stand}});
  const mobRecord = entity(2, 3, 0);
  view.onCue({kind:'motion', entity:2, t:100, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9}});
  const sx = t => frame(t, [entity(1, 0, 0, 'pc'), mobRecord]).filter(row => row.draw?.[0]?.image).at(-1).draw[1];
  // No attack row: no frames to wait for, the action is over at once and the stand clock takes over from 100.
  assert.equal(sx(100), 1);
  assert.equal(sx(199), 1);
  assert.equal(sx(200), 2, 'stand delay falls back to 100 too');
  // With attack rows and no delay: 3 frames of the 100 ms fallback end the motion at 200 after it starts.
  const three = {rects:[[[11,0,1,1,0,0],[12,0,1,1,0,0],[13,0,1,1,0,0]]]};
  const b = bare({actions:{stand, attack:three}});
  const record = b.entity(2, 3, 0);
  b.view.onCue({kind:'motion', entity:2, t:100, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9}});
  const at = t => b.frame(t, [b.entity(1, 0, 0, 'pc'), record]).filter(row => row.draw?.[0]?.image).at(-1).draw[1];
  assert.equal(at(100), 11);
  assert.equal(at(299), 12);
  assert.equal(at(300), 1, 'the motion ended at 100 + 2 x 100');
});
test('v77 a body already dead with no time of death lies on the last frame, however small the clock', () => {
  const {entity, frame} = bare(ATLAS.monsters[1002]);
  const sx = frame(1, [entity(1, 0, 0, 'pc'), entity(2, 3, 0, 'mob', {action:'die'})]).filter(row => row.draw?.[0]?.image).at(-1).draw[1];
  assert.equal(sx % 100, 2);
  assert.equal(Math.floor(sx / 1000), 4);
});
test('v92 no rect anywhere: nothing is drawn and nothing is thrown, on any action', () => {
  const {view, entity, frame} = bare({actions:{stand:{rects:[]}, attack:{rects:[[]]}}});
  view.onCue({kind:'motion', entity:2, t:1, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9}});
  const rows = frame(2, [entity(1, 0, 0, 'pc'), entity(2, 3, 0)]);
  assert.equal(rows.some(row => row.draw?.[0]?.image), false);
  const none = bare({});
  assert.equal(none.frame(2, [none.entity(1, 0, 0, 'pc'), none.entity(2, 3, 0)]).some(row => row.draw?.[0]?.image), false);
});
test('v100 v101 the standing mark of another PC: centred on x, its centre 15 sprite px above the feet, scaled', () => {
  const canvases = [];
  const {entity, frame} = bare(ATLAS.monsters[1002], {canvases});
  const rows = frame(1, [entity(1, 0, 0, 'pc'), entity(30, 2, 0, 'pc')], {pxPerCell:17.5}).filter(row => row.draw?.[0] === canvases[1]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].draw.slice(1), [2 * 17.5 - 9 * .5, 18 - (6 + 9) * .5, 18 * .5, 18 * .5]);
});
test('v135 v136 v137 one save and one restore around the world, with smoothing off while it paints', () => {
  const {entity, frame, log} = bare(ATLAS.monsters[1002]);
  frame(1, [entity(1, 0, 0, 'pc'), entity(2, 3, 0)]);
  assert.equal(log[0].call, 'save');
  assert.equal(log.at(-1).call, 'restore');
  assert.equal(log.filter(row => row.call).length, 2);
  for (const row of log.filter(row => row.draw)) assert.equal(row.smoothing, false);
  frame(2, []);
  assert.deepEqual(log, [{hero:true}], 'nobody home: the canvas state is not touched');
});
test('v153 closing lets the mark texture go, as the shadow: both are made again', () => {
  const canvases = [];
  const {view, entity, frame} = bare(ATLAS.monsters[1002], {canvases});
  const world = () => [entity(1, 0, 0, 'pc'), entity(30, 2, 0, 'pc')];
  frame(1, world());
  assert.deepEqual(canvases.map(c => c.w), [40, 18]);
  frame(2, world());
  assert.equal(canvases.length, 2);
  view.close();
  frame(3, world());
  assert.deepEqual(canvases.map(c => c.w), [40, 18, 40, 18]);
});
// D31 (d): lookTo is the entity's own method, Legacy's (OdinEntity.prototype.lookTo, excerpts of Entity.js:634-700), from its position;
// each row also runs on the pinned Legacy Entity (scripts/lib/rbl-entity-legacy.mjs): the hand values must be Legacy's.
test('e09 e10 lookTo rounds, it does not floor: a fractional neighbour reads as the nearest cell', () => {
  const L = createLegacyWorld();
  for (const [dx, dy, dir] of [[0.6, 0, 6], [0.4, 0, 0], [-0.4, 0, 0], [-0.6, 0, 2], [0, 0.6, 4], [0, -0.4, 0], [0.6, 0.6, 5], [0.6, -0.4, 6], [-0.6, -0.6, 1], [0.4, 0.6, 4]]) {
    const body = new OdinEntity(), legacy = new L.Entity();
    for (const entity of [body, legacy]) { entity.position[0] = 10; entity.position[1] = 10; entity.direction = dir; entity.headDir = 0; entity.lookTo(10 + dx, 10 + dy); }
    assert.deepEqual([body.direction, body.headDir], [legacy.direction, legacy.headDir], `${dx},${dy}: oracle pairwise`);
    assert.deepEqual([body.direction, body.headDir], [dir, 0], `${dx},${dy}`);
  }
});
test('c13 c15 an atlas name in capitals is fine; the player stands on the feet of the stage it is given', async () => {
  const w = await opened({monsters:{monsters:{1002:{...ATLAS.monsters[1002],file:'PORING.PNG'}}},stage:{pxPerCell:17.5,feet:40}});
  w.ev(mob(MOB, {x:101,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.equal(w.mobs().length, 1);
  assert.equal(w.mobs()[0].y, 40);
  assert.equal(w.heroDraws.at(-1).y, 40);
});
test('c17 a lane with no entities (closed session, blocked) is not the schematic stage: the monster of the last fight is not shown', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,at:1000}));
  await w.tick(1000);
  w.session.destroy();
  w.punch({amo:900},1016);
  await w.tick(1016);
  assert.equal(w.mobs().length, 0);
  assert.deepEqual([w.heroDraws.at(-1).x, w.heroDraws.at(-1).y], [0, STAGE.feet]);
});
test('s06 the player is on the world origin of the schematic numbers too', () => {
  const heroId = 7, cue = {kind:'hit', t:0, occurredAt:'2026-01-01T00:00:00Z', entity:heroId, damage:3, segment:0, facts:{sk:'mob', tk:'pc', s:9, t:heroId, sc:1002}};
  const scene = reduceOdinScene({...emptyOdinScene(), mob:{entity:9, id:1002}}, cue, heroId);
  const [hit] = sampleOdinScene(scene, 100, heroId).hits;
  assert.equal(hit.x, 0);
  assert.equal(ODIN_STAGE.hero.x, 0);
});
test('M70 a skill cue with no amo holds the floor, not NaN', () => {
  const {view, entity, frame} = bare(ATLAS.monsters[1002]);
  const record = entity(2, 3, 0);
  view.onCue({kind:'motion', entity:2, t:100, action:'skill', skill:5, occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9}});
  const sx = t => frame(t, [entity(1, 0, 0, 'pc'), record]).filter(row => row.draw?.[0]?.image).at(-1).draw[1];
  assert.equal(Math.floor(sx(499) / 1000), 2, 'attack');
  assert.equal(Math.floor(sx(500) / 1000), 0);
});
test('frame: a walk distance decides nothing else; play:false, length and frame read as calcAnimation does', () => {
  const rects = [Array.from({length:6}, (_, i) => [i,0,1,1,0,0])];
  const monster = {actions:{stand:{delayMs:[10],rects}, attack:{delayMs:[10],rects}}};
  const at = (motion, t) => monsterFrame(monster, motion, t, 0)[0];
  assert.equal(at({action:'attack',t:0,play:false,frame:2}, 500), 2);
  assert.equal(at({action:'attack',t:0,play:false,frame:8}, 500), 2, 'wraps by the row');
  assert.equal(at({action:'attack',t:0}, 500), 5, 'holds the last');
  assert.equal(at({action:'attack',t:0,length:3}, 500), 2, 'holds the last of the slice');
  assert.equal(at({action:'attack',t:0,length:3,frame:1}, 500), 3);
  assert.equal(at({action:'stand',t:0}, 25), 2, 'stand repeats by default');
  assert.equal(at({action:'stand',t:0}, 65), 0);
  assert.equal(at({action:'stand',t:0,repeat:false}, 500), 5);
  assert.equal(at({action:'attack',t:0,repeat:true,length:3,frame:1}, 35), 1, 'repeat inside the slice');
  assert.equal(at({action:'attack',t:0,speed:100}, 150), 1, 'speed over the atlas');
});
// The rest of the table, kept honest: motionEnd and skillStep rely on these two facts of the generated file.
test('table: only the first step of a form has a delay on its next, only a repeating step has a slice, and every last step never ends', () => {
  const {actionForms} = globalThis.roOdinSkillTables;
  assert.equal(actionForms.length, 18);
  for (const form of actionForms) {
    assert.deepEqual(form.slice(2).filter(step => step.hold), []);
    assert.deepEqual(form.filter(step => step.length && !step.repeat), []);
    assert.ok(form.at(-1).repeat || form.at(-1).play === false);
  }
});
test('rest: the stand after an action counts from when the action ended, however late the frame', async () => {
  const w = await west();
  w.punch({amo:300},1300);
  await w.tick(1300);
  await w.tick(1301);
  assert.equal(w.mobs()[0].action, 'attack');
  await w.tick(1860);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['stand', 2], 'ended at 1600, 260 ms a 100 ms loop');
});
test('chain: a walk that starts just after a step was taken still ends the skill (EntityWalk.js:478-485)', async () => {
  const w = await west();
  w.punch({skl:136,lv:1,ty:8,amo:500,dmg:0},2000);
  await w.tick(2000);
  await w.tick(2000);
  await w.tick(2051);
  assert.equal(w.mobs()[0].action, 'attack', 'the second swing');
  w.ev({e:'mv',id:MOB,at:2052,fx:97,fy:100,tx:97,ty:110,t0:2052});
  await w.tick(2053);
  assert.equal(w.mobs()[0].action, 'move');
});
test('chain: a step once ended stays ended when the direction later changes its length', async () => {
  const monsters = structuredClone(ATLAS);
  monsters.monsters[1002].actions.attack.delayMs[4] = 500;
  const w = await opened({monsters});
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({amo:100},1100);
  await w.tick(1100);
  await w.tick(1250);
  assert.equal(w.mobs()[0].action, 'stand');
  w.ev(mob(MOB, {at:1300,dir:4}));
  await w.tick(1301);
  // D31 (c): the second in is Legacy's set() on the same entity: facing 4 first, then F-DIR of Native's dir 4 (Entity.js:233-239,:303). The
  // pinned Legacy given the same packets (in, the attack, in again; MapEngine/Entity.js:116-152, :590) says which.
  const L = createLegacyWorld();
  L.setClock(1000, 1000);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_PC, GID:SELF, speed:150, job:0, PosDir:[100, 100, 0], state:0});
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:MOB, speed:150, job:1002, PosDir:[103, 100, 0], state:0});
  L.setClock(1100, 1100);
  L.handlers.onEntityAction({GID:MOB, targetGID:SELF, action:0, damage:10, leftDamage:0, attackMT:100, attackedMT:300, count:1});
  L.setClock(1300, 1300);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:MOB, speed:150, job:1002, PosDir:[103, 100, 4], state:0});
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', L.EntityManager.get(MOB).direction]);
});
// D31 survivor 'chain: step not kept': the step an action has reached is the entity's own setAction (EntityAction.js:130-145), taken once at
// that action's last frame (EntityRender.js:1044-1049); a facing that changes after it does not take it back. Here the facing changes by a walk
// that began before the attack (its mv late on its lane), which keeps the attack (pose, EntityWalk.js:478-485 by the server's times), and the
// new facing's attack row is long enough to still be playing had the attack been timed by it.
test('chain: an action over stays over when a walk older than it turns the body to a longer row', async () => {
  const monsters = structuredClone(ATLAS);
  monsters.monsters[1002].actions.attack.rects[4] = Array.from({length:99}, (_, f) => [2400 + f, 0, 37, 36, 18, 30]);
  const w = await opened({monsters});
  w.ev(mob(MOB, {at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({amo:300}, 2000);
  await w.tick(2000);
  await w.tick(2010);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', 3]);
  await w.tick(2350); // past attackMT 300: the attack has ended on its own row
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', 3]);
  w.ev({e:'mv', id:MOB, at:1990, fx:103, fy:100, tx:103, ty:110, t0:1990});
  await w.tick(2400);
  // The pinned Legacy given the same packets: the walk is a setAction WALK of its own, facing the way it goes (MapEngine/Entity.js:116-152).
  const L = createLegacyWorld();
  L.setClock(1000, 1000);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_PC, GID:SELF, speed:150, job:0, PosDir:[100, 100, 0], state:0});
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:MOB, speed:150, job:1002, PosDir:[103, 100, 0], state:0});
  L.setClock(2000, 2000);
  L.handlers.onEntityAction({GID:MOB, targetGID:SELF, action:0, damage:10, leftDamage:0, attackMT:300, attackedMT:300, count:1});
  L.setClock(2350, 2350);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:MOB, speed:150, job:1002, moveStartTime:1990, MoveData:[103, 100, 103, 110]});
  L.setClock(2400, 2400);
  const legacy = L.EntityManager.get(MOB);
  L.frame(legacy);
  assert.equal(legacy.action, legacy.ACTION.WALK, 'oracle: Legacy walks');
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['move', legacy.direction]);
  await w.tick(3800); // ten cells at 150 ms, begun when the passed mv arrives (the 2400 frame), one cell made up: over at 3750 (Legacy above, handed it at 2350: 3700); the attack does not come back
  assert.equal(w.mobs()[0].action, 'stand');
});
test('death: a body seen dying plays from the die cue, not from sight that came after', async () => {
  const w = await west();
  w.kill(1500);
  await w.tick(1500);
  w.ev({e:'out',id:MOB,why:1,at:1600});
  await w.tick(1600);
  await w.tick(1625);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['die', 2], '125 ms at 25 a frame, not 25');
});
test('stop: it does not end an action, Legacy only stands a body that was walking (Entity.js:436-446)', async () => {
  const w = await west();
  w.ev({e:'mv',id:MOB,at:1300,fx:97,fy:100,tx:97,ty:120,t0:1300});
  await w.tick(1301);
  w.punch({amo:900},1400);
  await w.tick(1400);
  await w.tick(1401);
  assert.equal(w.mobs()[0].action, 'attack');
  w.ev({e:'stop',id:MOB,x:97,y:102,at:1450});
  await w.tick(1451);
  assert.equal(w.mobs()[0].action, 'attack');
  await w.tick(2301);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('stop: an action a new walk ended does not come back when that walk stops', async () => {
  const w = await west();
  w.punch({amo:5000},1300);
  await w.tick(1300);
  await w.tick(1301);
  w.ev({e:'mv',id:MOB,at:1400,fx:97,fy:100,tx:97,ty:120,t0:1400});
  await w.tick(1401);
  assert.equal(w.mobs()[0].action, 'move');
  w.ev({e:'stop',id:MOB,x:97,y:101,at:1500});
  await w.tick(1501);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('walk: a route after an arrival starts its distance over (EntityWalk.js:251-253)', async () => {
  const w = await west();
  w.ev({e:'mv',id:MOB,at:1300,fx:97,fy:100,tx:97,ty:102,t0:1300});
  await w.tick(1301);
  await w.tick(1700);
  assert.equal(w.mobs()[0].action, 'stand', 'arrived');
  w.ev({e:'mv',id:MOB,at:1800,fx:97,fy:102,tx:97,ty:110,t0:1800});
  await w.tick(1800);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['move', 0]);
});
test('end: an atlas with no row for the action times it by its attack row', () => {
  const {stand, attack} = ATLAS.monsters[1002].actions;
  const {view, entity, frame, log} = bare({actions:{stand, attack}});
  const sx = t => { frame(t, [entity(1, 0, 0, 'pc'), entity(2, 3, 0)]); return log.filter(row => row.draw?.[0]?.image).at(-1).draw[1]; };
  view.onCue({kind:'hurt', entity:2, t:1000, next:0, occurredAt:'2026-01-01T00:00:00Z', facts:{tk:'mob', s:1, t:2}});
  sx(1000);
  // Attack row of three at 25 ms: over at 1050.
  assert.equal(sx(1120) % 100, 0, 'still the first stand frame, 70 ms in');
  assert.equal(sx(1150) % 100, 1);
});
test('a skill the table lists as false throws nothing when it is only the view that hears it', () => {
  const {view, entity, frame} = bare(ATLAS.monsters[1002]);
  frame(1, [entity(1, 0, 0, 'pc'), entity(2, 3, 0)]);
  view.onCue({kind:'motion', entity:2, t:100, action:'skill', skill:1, occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:9}});
});
test('shadow: a body in the middle of an action, or just over it, keeps its shadow', async () => {
  const w = await west();
  const before = w.shadows().length;
  w.punch({amo:300},1300);
  await w.tick(1300);
  await w.tick(1301);
  assert.equal(w.mobs()[0].action, 'attack');
  assert.equal(w.shadows().length, before);
  await w.tick(1800);
  assert.equal(w.mobs()[0].action, 'stand');
  assert.equal(w.shadows().length, before);
});
test('memory: what the view keeps by id or identity goes with the body, and all of it on reset', () => {
  const RealMap = Map, maps = [];
  globalThis.Map = class extends RealMap { constructor(...rows) { super(...rows); maps.push(this); } };
  let world;
  try { world = bare(ATLAS.monsters[1002]); } finally { globalThis.Map = RealMap; }
  const {view, entity, frame} = world;
  assert.ok(maps.length >= 3);
  const me = entity(1, 0, 0, 'pc'), a = entity(2, 3, 0), b = entity(3, 4, 0);
  frame(1, [me, a, b]);
  view.onCue({kind:'motion', entity:2, t:2, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:1}});
  frame(2, [me, a, b]);
  assert.ok(maps.some(map => map.has(2)), 'it did keep the motion');
  frame(3, [me]);
  assert.deepEqual(maps.map(map => map.size).filter(size => size > 1), []);
  assert.equal(maps.some(map => map.has(2)), false, 'by id too');
  view.reset();
  assert.deepEqual(maps.map(map => map.size).filter(size => size > 0), []);
});
test('body: a birth forgotten by reset drops no cue of the next session', () => {
  const {view, entity, frame, log} = bare(ATLAS.monsters[1002]);
  frame(1, [entity(1, 0, 0, 'pc'), entity(2, 3, 0, 'mob', {at:9000000000000})]);
  view.reset();
  const again = entity(2, 3, 0, 'mob', {at:0});
  view.onCue({kind:'motion', entity:2, t:2, action:'attack', occurredAt:'2026-01-01T00:00:00Z', facts:{sk:'mob', s:2, t:1}});
  frame(3, [entity(1, 0, 0, 'pc'), again]);
  assert.equal(Math.floor(log.filter(row => row.draw?.[0]?.image).at(-1).draw[1] / 1000), 2);
});
test('body: sent in again on its id, a body keeps its action through a later arrival', async () => {
  const w = await west();
  w.punch({amo:5000},1300);
  await w.tick(1300);
  await w.tick(1301);
  w.ev(mob(MOB, {at:1400}));
  await w.tick(1401);
  w.ev(mob(MOB + 1, {x:104,at:1500}));
  await w.tick(1501);
  await w.tick(1502);
  assert.equal(w.mobs().find(m => Math.round(m.x / STAGE.pxPerCell) === 3).action, 'attack');
});
test('body: a corpse never drawn does not bring its older birth over the body after it', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,at:1000}));
  w.ev({e:'out',id:MOB,why:1,at:1500});
  w.ev(mob(MOB, {x:105,at:2000}));
  await w.tick(2001);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:190,dmo:300,dmg:10},1800);
  await w.tick(2001);
  await w.tick(2002);
  assert.equal(live(w)[0].action, 'stand', 'the blow began before this body came in');
});
for (const [name, facts] of [['attack', {amo:5000}], ['skill', {skl:5,lv:1,ty:8,amo:5000,dmg:0}]]) test('body: a ' + name + ' does not pass to the next body on its id, swapped between two frames', async () => {
  const w = await west();
  w.punch(facts,1300);
  await w.tick(1300);
  await w.tick(1301);
  assert.equal(w.mobs()[0].action, 'attack');
  w.ev({e:'out',id:MOB,why:2,at:1400});
  w.ev(mob(MOB, {x:105,at:1400}));
  await w.tick(1401);
  await w.tick(1402);
  assert.equal(live(w)[0].action, 'stand');
});
test('frame: the lines of monsterFrame the view does not reach by itself', () => {
  const rects = [Array.from({length:4}, (_, i) => [i,0,1,1,0,0])];
  const row = delayMs => ({delayMs, rects});
  const at = (monster, motion, t) => monsterFrame(monster, motion, t, 0)?.[0] ?? null;
  const attackOnly = {actions:{attack:row([10])}};
  assert.equal(at(attackOnly, {action:'skill',t:0}, 25), 2, 'the schematic path: a skill has the attack row');
  assert.equal(at(attackOnly, {action:'hurt',t:0}, 25), null, 'no other action does');
  assert.equal(monsterFrame({actions:{stand:{delayMs:[10],rects:[[]]}}}, {action:'stand',t:0}, 0, 0), null, 'an empty row');
  assert.equal(at({actions:{stand:row([10])}}, {action:'stand',t:100}, 50), 0, 'before it began');
  assert.equal(at({actions:{attack:row([0.25])}}, {action:'attack',t:0}, 2), 2, 'a frame is at least 1 ms');
  assert.equal(at({actions:{attack:row([100])}}, {action:'attack',t:0,speed:10}, 25), 2, 'speed over the atlas');
  assert.equal(at({actions:{attack:row([10])}}, {action:'attack',t:0}, 25), 2, 'the atlas over the default');
  assert.equal(at({actions:{attack:row([])}}, {action:'attack',t:0}, 150), 1, 'the default is 100 ms');
  assert.strictEqual(monsterFrame({actions:{move:row([10])}}, {action:'move',t:0,dist:NaN}, 0, 0), null, 'a walk read wrong is no frame');
  assert.strictEqual(monsterFrame({actions:{stand:row([10])}}, {action:'stand',t:0}, NaN, 0), null, 'a clock read wrong is no frame');
});
test('store: a walk to its own cell is over at once; a monster seen late catches up one cell, a player does not', async () => {
  const w = besideLegacy(createWorld());
  w.view.setActive(true);
  await w.tick();
  w.ev(mob(MOB, {x:97,y:100,dir:2,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,at:1300,fx:97,fy:100,tx:97,ty:100,t0:1300});
  await w.tick(1300);
  assert.equal(w.mobs()[0].action, 'stand');
  const m = w.session.view(1300).entities.find(entity => entity.id === MOB);
  assert.deepEqual([m.x, m.y, m.walking], [97, 100, false]);
  // t0 300 ms old, spd 150: it counts as started 150 ms ago.
  w.ev({e:'mv',id:MOB,at:2000,fx:97,fy:100,tx:97,ty:110,t0:1700});
  const late = w.session.view(2000).entities.find(entity => entity.id === MOB);
  near(late.y, 101, 'one cell');
  w.ev({...pc(77, {x:90,y:100,at:2000})});
  w.ev({e:'mv',id:77,at:2300,fx:90,fy:100,tx:90,ty:110,t0:2000});
  near(w.session.view(2300).entities.find(entity => entity.id === 77).y, 102, 'all of it');
  // A monster on its way already: no catching up beyond what it is owed. D31 (a): the mv goes on from where Legacy's walk is (walkTo within
  // 16 cells, EntityWalk.js:345-350), not from fx / fy: oracle pairwise.
  w.ev({e:'mv',id:MOB,at:2500,fx:97,fy:100,tx:97,ty:110,t0:2500});
  near(w.session.view(2500).entities.find(entity => entity.id === MOB).y, w.legacy(MOB).position[1], 'on time, from where it is');
});
const alone = (fixture, ...args) => {
  const inherited = process.execArgv.flatMap((arg, i, all) => arg === '--import' ? [arg, all[i + 1]] : []);
  const run = spawnSync(process.execPath, [...inherited, fileURLToPath(new URL(`./fixtures/${fixture}`, import.meta.url)), ...args], {encoding:'utf8', timeout:20000, windowsHide:true});
  assert.equal(run.status, 0, run.stderr.slice(-300));
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
};
const lazyTable = (...args) => alone('odin-sight-view-lazy-table.mjs', ...args);
test('rule 4: the skill table waits for the first frame; a cue before it plays nothing, a cue after it plays', () => {
  assert.deepEqual(lazyTable(), {atImport:false, beforeAnyFrame:false, cueWithNoTable:0, afterFrame:true, cueWithTable:2, unhandled:[]});
});
test('rule 4: a table that cannot load costs the skill actions only: nothing unhandled, the body still stands', () => {
  assert.deepEqual(lazyTable('fail'), {atImport:false, beforeAnyFrame:false, cueWithNoTable:0, afterFrame:false, cueWithTable:0, unhandled:[]});
});

// R2: ground and entities on one camera (MapRenderer.js:328 to Map/Ground.js:76,:83 and EntityRender.js:92). The ground is the truth: odin-ground.js project.
const {project} = globalThis.roOdinGround;
const COS_40 = 0.766044443; // odin-ground.js:8, the ground's tilt: the one number here that does not come from the module, so a change to it shows
const FOOT = ATLAS.monsters[1002].actions.stand.rects[0][0];
for (const [dx, dy] of [[0, 2], [0, 7], [0, -2], [0, -7], [3, 0], [-4, 7]]) test(`ground: at ${dx},${dy} cells the body, its shadow and a PC's mark stand on the ground's cell`, () => {
  const canvases = [];
  const {entity, frame} = bare(ATLAS.monsters[1002], {canvases});
  const at = project(dx, dy, 17.5), feetY = 18 + at.y;
  near(at.y, -dy * 17.5 * COS_40, 'the ground itself');
  near(at.x, dx * 17.5, 'x has no tilt');
  const rows = frame(1, [entity(1, 0, 0, 'pc'), entity(2, dx, dy), entity(30, dx, dy, 'pc')], {pxPerCell:17.5, heroShadow:true}).filter(row => row.draw);
  const [shadow, mark] = canvases, body = rows.find(row => row.draw[0].image).draw;
  const shadows = rows.filter(row => row.draw[0] === shadow).map(row => row.draw);
  assert.equal(shadows.length, 3, 'the player, the monster and the PC each on one');
  for (const [, x, y, w, h] of shadows.filter(([, x, y, w, h]) => Math.abs(x + w / 2) > 1e-9 || Math.abs(y + h / 2 - 18) > 1e-9)) { near(x + w / 2, at.x, 'shadow x'); near(y + h / 2, feetY, 'shadow y'); }
  near(body[5] + FOOT[4] * .5, at.x, 'body x');
  near(body[6] + FOOT[5] * .5, feetY, 'body y');
  const [, mx, my] = rows.find(row => row.draw[0] === mark).draw;
  near(mx + 9 * .5, at.x, 'mark x');
  near(my + (6 + 9) * .5, feetY, 'mark y');
});
test('ground: the sprite stays a billboard: the tilt moves it, it does not squash it', () => {
  const {entity, frame} = bare(ATLAS.monsters[1002]);
  const body = frame(1, [entity(1, 0, 0, 'pc'), entity(2, 1, 5)], {pxPerCell:17.5}).find(row => row.draw?.[0].image).draw;
  assert.deepEqual([body[7] / body[3], body[8] / body[4]], [.5, .5]);
});
test('ground: whatever the ground projects is what the view follows, x and y: no second copy of it', () => {
  const real = globalThis.roOdinGround, {entity, frame} = bare(ATLAS.monsters[1002]);
  globalThis.roOdinGround = {project: (dx, dy, cell) => ({x:dx * cell * 2, y:-dy * cell * .5})};
  try {
    const body = frame(1, [entity(1, 0, 0, 'pc'), entity(2, 3, 4)], {pxPerCell:10}).find(row => row.draw?.[0].image).draw;
    near(body[5] + FOOT[4] * 10 / 35, 60, 'x');
    near(body[6] + FOOT[5] * 10 / 35, 18 - 20, 'y');
  } finally { globalThis.roOdinGround = real; }
});
test('ground: rule 4: the view brings no ground of its own; before it is there a frame paints the player and throws nothing', () => {
  assert.deepEqual(alone('odin-sight-view-no-ground.mjs'), {atImport:false, thrown:null, heroes:2, drawnWithout:0, dirAfter:2, feetOffProject:0});
});

// R2 M54: every source of a change to the draw order, each alone. The still scene skips the sort (a case of this project), so each of these has to reach it by itself.
const sortsOf = fn => {
  const sort = Array.prototype.sort;
  let sorts = 0;
  Array.prototype.sort = function (...args) { if (this[0]?.identity) sorts += 1; return sort.apply(this, args); };
  try { fn(); } finally { Array.prototype.sort = sort; }
  return sorts;
};
const cellsOf = rows => rows.filter(row => row.draw?.[0].image).map(row => Math.round((row.draw[5] + FOOT[4]) / 35));
const orderWorld = () => {
  const world = bare(ATLAS.monsters[1002]), {entity} = world;
  return {...world, me:entity(1, 0, 20, 'pc'), a:entity(2, 1, 5), b:entity(3, 2, 3)};
};
for (const [source, next, order] of [
  ['added, nothing else', w => [w.me, w.a, w.b, w.entity(4, 3, 9)], [3, 1, 2]],
  ['removed, nothing else', w => [w.me, w.a], [1]],
  ['a new body on another id, the count the same', w => [w.me, w.a, w.entity(4, 3, 9)], [3, 1]],
  ['a new body on the same id, the count the same', w => [w.me, w.a, w.entity(3, 3, 9)], [3, 1]],
  ['the first listed is the new one: the rest are not looked at', w => [w.entity(4, 3, 9), w.me, w.a], [3, 1]],
]) test(`order: ${source} sorts on that frame`, () => {
  const w = orderWorld();
  w.frame(1, [w.me, w.a, w.b]);
  let drawn = null;
  assert.equal(sortsOf(() => { drawn = w.frame(2, next(w)).slice(); }), 1);
  assert.deepEqual(cellsOf(drawn), order);
});
test('order: a change of row alone sorts by the third frame, and after it there is nothing left to do', () => {
  const w = orderWorld();
  w.frame(1, [w.me, w.a, w.b]);
  const moved = {...w.a, y:1};
  let drawn = null;
  const sorts = sortsOf(() => { for (let t = 2; t <= 4; t += 1) drawn = w.frame(t, [w.me, moved, w.b]).slice(); });
  assert.equal(sorts, 1);
  assert.deepEqual(cellsOf(drawn), [2, 1]);
  assert.equal(sortsOf(() => { for (let t = 5; t <= 11; t += 1) w.frame(t, [w.me, moved, w.b]); }), 0);
});
test('order: a change of row while nobody could be drawn still reaches the order when they are back', () => {
  const w = orderWorld();
  w.frame(1, [w.me, w.a, w.b]);
  w.frame(2, [w.a, w.b]); // no self: the blocked lane draws nobody
  const moved = {...w.a, y:1};
  let drawn = null;
  assert.equal(sortsOf(() => { for (let t = 3; t <= 5; t += 1) drawn = w.frame(t, [w.me, moved, w.b]).slice(); }), 1);
  assert.deepEqual(cellsOf(drawn), [2, 1]);
});
test('order: after reset the same bodies are new again and are sorted at once', () => {
  const w = orderWorld();
  w.frame(1, [w.me, w.a, w.b]);
  w.view.reset();
  assert.equal(sortsOf(() => { w.frame(2, [w.me, w.a, w.b]); }), 1);
});
for (const [what, change] of [['x', {x:9}], ['fading', {opacity:.5}], ['a dead action', {action:'die'}], ['a new look', {cls:1003}]]) test(`order: ${what} alone does not reorder and does not sort`, () => {
  const w = orderWorld();
  w.frame(1, [w.me, w.a, w.b]);
  assert.equal(sortsOf(() => { for (let t = 2; t <= 7; t += 1) w.frame(t, [w.me, {...w.a, ...change}, w.b]); }), 0);
});
