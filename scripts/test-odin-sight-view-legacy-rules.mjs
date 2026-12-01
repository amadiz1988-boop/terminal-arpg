// G8L-211 S11-B R1: the rules the review of #607 found wrong, from the public view with an injected clock. Expected values are Legacy 00018f7 worked by hand;
// the machine comparison with the real functions over the whole skill table is outside the repo (CI has no Legacy; REPORT, legacy-diff log).
import assert from 'node:assert/strict';
import test from 'node:test';
import {ATLAS, MOB, SELF, STAGE, createWorld, mob, pc} from './fixtures/odin-sight-view-case.mjs';
import {monsterFrame} from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-scene.mjs';
import {createLegacyWorld} from './lib/rbl-entity-legacy.mjs';

// G8L-211 P1 (D31 a, c): every sight entity is roBrowserLegacy's own Entity, so a walk and its frames are expected to be what Legacy 00018f7
// computes. The oracle is the pinned original code (scripts/lib/rbl-entity-legacy.mjs), run beside the world on the sight events the world is
// given, at their own at (another's in / mv = MapEngine/Entity.js:116-152 onEntitySpam, stop = :436-454 onEntityStopMove, PLAN
// g211-odin-port-design §1.1), and one frame per drawn at (EntityRender.js:117,120,350-352). legacyFrame is Legacy's calcAnimation of the body
// (EntityRender.js:922-1056) for an action of `count` frames at `delay` ms. Only sight events and frames: these tests' cues are not walks.
function besideLegacy(w) {
  const L = createLegacyWorld(), {ev, tick} = w, pending = [];
  let stepped = null, rendered = -Infinity;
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
    if (!entity) return;
    if (event.e === 'mv') {
      const pkt = {objecttype:entity.objecttype, GID:event.id};
      if (Number.isSafeInteger(event.spd) && event.spd > 0) pkt.speed = event.spd;
      L.handlers.onEntitySpam(Object.assign(pkt, {job:entity._job, moveStartTime:event.t0, MoveData:[event.fx, event.fy, event.tx, event.ty]}));
    } else if (event.e === 'stop') L.handlers.onEntityStopMove({AID:event.id, xPos:event.x, yPos:event.y});
  }
  w.ev = (...events) => { ev(...events); pending.push(...events); };
  w.tick = async (t = w.local) => {
    await tick(t);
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
  w.legacyFrame = (id, count, delay) => { const e = w.legacy(id); return L.calcAnimation(e, L.act(count, delay), 'body', L.now() - e.animation.tick); };
  return w;
}
const openedBesideLegacy = async options => { const w = besideLegacy(createWorld(options)); w.view.setActive(true); await w.tick(); return w; };
// The monster drawer's name of the Legacy entity's action while it only walks or stands (odin-sight-view: walking draws move).
const walkName = entity => entity.action === entity.ACTION.WALK ? 'move' : 'stand'; // Legacy draws WALK frames whenever its action is WALK (EntityRender.js:979-1017)

const opened = async options => { const w = createWorld(options); w.view.setActive(true); await w.tick(); return w; };
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
const west = async (options, dir = 2) => {
  const w = await opened(options);
  w.ev(mob(MOB, {x:97,y:100,dir,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  return w;
};
const seen = w => { const m = w.mobs()[0]; return [m.action, m.frame, m.dir]; };

// Entity.js:1547 onEntityUseSkillToAttack has no lookTo; :700 onEntityAction has one, with no check of who the target is.
for (const [name, skl] of [['in the table, ATTACK', 5], ['in the table, IDLE', 34], ['not in the table', 60000]])
  test(`face: a monster's skill keeps its direction, ${name}`, async () => {
    const w = await west();
    w.punch({skl,lv:1,ty:8,amo:500,dmg:3},1000);
    await w.tick(1000);
    assert.equal(w.mobs()[0].dir, 2);
    await w.tick(1600);
    assert.equal(w.mobs()[0].dir, 2);
  });
test('face: a plain attack on itself turns by the lookTo table, x=0 y=0 is dir 0 (Entity.js:700 has no self check)', async () => {
  const w = await west();
  // Fresh dir 2 head 0, target dir 0: (2-0+8)%8-4 = -2 -> (0+9)%8 = 1, head 2.
  w.punch({t:MOB,tk:'mob',tc:1002,amo:100,dmg:0},1000);
  await w.tick(1000);
  assert.equal(w.mobs()[0].dir, 1);
});
// DB/Skills/SkillAction.js through EntityAction.js:115-145 for TYPE_MOB (ATTACK 2, every other non-IDLE action -1 = IDLE). The world's atlas: stand 4x100, attack 3x25.
const FORMS = [
  // skill, what it is, then [t after the cue, action, frame]
  [5, 'makeAttackSkillAction ATTACK: holds max(amo,400) on the last frame', [[0,'attack',0],[25,'attack',1],[50,'attack',2],[399,'attack',2],[400,'stand',0],[500,'stand',1]]],
  [28, 'listed makeGenericSkillAction SKILL: IDLE once, held', [[0,'stand',0],[100,'stand',1],[300,'stand',3],[399,'stand',3],[400,'stand',0],[500,'stand',1]]],
  [176, 'NPC skill, same form', [[0,'stand',0],[399,'stand',3],[400,'stand',0]]],
  [60000, 'unlisted: DEFAULT, SKILL then IDLE', [[0,'stand',0],[300,'stand',3],[399,'stand',3],[400,'stand',0]]],
  [42, 'ATTACK2 is -1 on a monster: IDLE', [[0,'stand',0],[300,'stand',3],[400,'stand',0]]],
  [59, 'ATTACK1 is -1 on a monster: IDLE', [[0,'stand',0],[300,'stand',3],[400,'stand',0]]],
  [47, 'ATTACK at its own speed 50', [[0,'attack',0],[50,'attack',1],[100,'attack',2],[399,'attack',2],[400,'stand',0]]],
  [29, 'plain IDLE repeat: the stand clock starts over, nothing to end', [[0,'stand',0],[100,'stand',1],[400,'stand',0],[3000,'stand',2]]],
  [61, 'ATTACK with play:false stays on frame 0 for good', [[0,'attack',0],[75,'attack',0],[5000,'attack',0]]],
  [266, 'play:false frame 4 of a 4-frame row wraps to 0', [[0,'stand',0],[250,'stand',0],[5000,'stand',0]]],
  [269, 'play:false frame 3 never takes its next: calcAnimation returns first', [[0,'stand',3],[3001,'stand',3],[9000,'stand',3]]],
  [527, 'play:false frame 1', [[0,'stand',1],[5000,'stand',1]]],
  [306, 'repeat with frame 1, length 3, speed 250', [[0,'stand',1],[250,'stand',2],[500,'stand',3],[750,'stand',1],[1000,'stand',2]]],
  // Eight swings: the first at the atlas delay, then 30 ms a frame. 50, +60 x7 = 470, then it stands: reaching the last frame is what takes the next (EntityRender.js:1044), so the last frame of a step with no delay is not seen.
  [136, 'chain of 8 ATTACK', [[0,'attack',0],[49,'attack',1],[50,'attack',0],[80,'attack',1],[110,'attack',0],[469,'attack',1],[470,'stand',0],[570,'stand',1]]],
];
for (const [skl, name, rows] of FORMS) test(`action: skill ${skl}, ${name}`, async () => {
  const w = await west();
  w.punch({skl,lv:1,ty:8,amo:100,dmg:0},2000);
  for (const [dt, action, frame] of rows) {
    await w.tick(2000 + dt);
    assert.deepEqual(seen(w), [action, frame, 2], `at +${dt}`);
  }
});
test('action: a skill the table lists as false does nothing at all (Entity.js:1602-1604)', async () => {
  const w = await west();
  await w.tick(1250);
  w.punch({skl:1,lv:1,ty:8,amo:500,dmg:0},1250);
  await w.tick(1250);
  assert.deepEqual(seen(w), ['stand', 2, 2], 'the stand goes on undisturbed');
  w.punch({amo:900},1300);
  await w.tick(1300);
  w.punch({skl:1,lv:1,ty:8,amo:500,dmg:0},1310);
  await w.tick(1325);
  assert.equal(w.mobs()[0].action, 'attack', 'and neither does it end an action under way');
});
test('action: the hold counts amo, the floor of 400 and the cap of 9999 from the skill', async () => {
  for (const [amo, end] of [[1, 400], [400, 400], [401, 401], [1000, 1000], [9999, 9999], [20000, 9999]]) {
    const w = await west();
    w.punch({skl:5,lv:1,ty:8,amo,dmg:0},2000);
    await w.tick(2000);
    await w.tick(2000 + end - 1);
    assert.equal(w.mobs()[0].action, 'attack', `amo ${amo} before`);
    await w.tick(2000 + end);
    assert.equal(w.mobs()[0].action, 'stand', `amo ${amo} after`);
  }
});
test('action: a slow atlas outlasts the hold: the step ends at its last frame, the next starts there', async () => {
  const slow = {monsters:{1002:{...ATLAS.monsters[1002], actions:{...ATLAS.monsters[1002].actions, stand:{...ATLAS.monsters[1002].actions.stand, delayMs:Array(8).fill(200)}}}}};
  const w = await west({monsters:slow});
  w.punch({skl:28,lv:1,ty:8,amo:100,dmg:0},2000);
  await w.tick(2599);
  assert.deepEqual(seen(w), ['stand', 2, 2], '3 x 200 = 600 to the last frame');
  await w.tick(2600);
  assert.deepEqual(seen(w), ['stand', 0, 2], 'the next begins');
  await w.tick(2800);
  assert.deepEqual(seen(w), ['stand', 1, 2], 'and loops from there');
});
test('action: the hurt that lands on a skill cue replaces it, and a skill does not outlive a hurt', async () => {
  const w = await west();
  w.punch({skl:61,lv:1,ty:8,amo:100,dmg:0},2000);
  await w.tick(2000);
  assert.equal(w.mobs()[0].action, 'attack');
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:10,dmo:50,dmg:5},2100);
  await w.tick(2110);
  assert.equal(w.mobs()[0].action, 'hurt');
  await w.tick(2400);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('action: a new walk ends any action, the endless ones too (EntityWalk.js:478-485); the walk under way does not', async () => {
  for (const skl of [5, 61, 306]) {
    const w = await west();
    w.punch({skl,lv:1,ty:8,amo:5000,dmg:0},2000);
    await w.tick(2010);
    assert.notEqual(w.mobs()[0].action, 'move');
    w.ev({e:'mv',id:MOB,fx:97,fy:100,tx:107,ty:100,t0:2020,at:2020});
    await w.tick(2020);
    assert.equal(w.mobs()[0].action, 'move', `skill ${skl}`);
  }
  const under = await west();
  under.ev({e:'mv',id:MOB,fx:97,fy:100,tx:107,ty:100,t0:2000,at:2000});
  await under.tick(2000);
  under.punch({skl:5,lv:1,ty:8,amo:500,dmg:0},2010);
  await under.tick(2100);
  assert.equal(under.mobs()[0].action, 'attack', 'a walk begun before the action leaves it alone');
  await under.tick(2511);
  assert.equal(under.mobs()[0].action, 'move', 'and is seen again after it');
  const stopped = await west();
  stopped.punch({skl:61,lv:1,ty:8,amo:100,dmg:0},2000);
  await stopped.tick(2000);
  stopped.ev({e:'stop',id:MOB,x:97,y:100,at:2010});
  await stopped.tick(2020);
  assert.equal(stopped.mobs()[0].action, 'attack', 'a stop is no walk');
});
test('guard: a dead one takes no skill action (Entity.js:1600), from the die cue or from sight', async () => {
  const w = await west();
  w.kill(2000);
  await w.tick(2100);
  w.punch({skl:5,lv:1,ty:8,amo:500,dmg:0},2100);
  await w.tick(2110);
  assert.deepEqual(seen(w), ['die', 2, 2]);
  const lying = await opened();
  lying.ev(mob(MOB, {st:1,at:1000}));
  await lying.tick(1000);
  lying.punch({skl:5,lv:1,ty:8,amo:500,dmg:0},1000);
  await lying.tick(1010);
  assert.equal(lying.mobs()[0].action, 'die');
});
test('guard: the SIT half of Entity.js:1600 is always true of a monster (ACTION.SIT is -1, EntityAction.js:115-117), so it plays the skill', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,st:2,at:1000}));
  await w.tick(1000);
  w.punch({skl:5,lv:1,ty:8,amo:500,dmg:0},1000);
  await w.tick(1010);
  assert.equal(w.mobs()[0].action, 'attack');
});

// EntityRender.js:979-1017 floor(dist*170.2/delay)%count; EntityWalk.js:251-253,:397-399,:805.
const WALK = [
  // spd, delay, count, then [ms walked, frame], worked by hand
  [150, 100, 8, [[0,0],[88,0],[89,1],[1000,3],[2000,6]]], // 1000/150*1.702 = 11.3; 2000/150*1.702 = 22.7
  [300, 100, 8, [[0,0],[176,0],[177,1]]], // 176/300*1.702 = .9985, 177 is 1.004
  [150, 240, 4, [[0,0],[211,0],[212,1],[1000,0]]], // 212/150*.7092 = 1.002; 1000/150*.7092 = 4.73 -> 4%4 = 0
  [100, 25, 2, [[0,0],[14,0],[15,1],[30,0]]], // 15/100*6.808 = 1.02; 30/100*6.808 = 2.04
];
// D31 (a): the route is 32 cells, the longest Legacy walks (Utils/PathFinding.js:23 MAX_WALKPATH; a 40-cell one finds no path and stands,
// EntityWalk.js:331-499); each row's frame is also Legacy calcAnimation's of the walk (EntityRender.js:986-1015) on Legacy's own walk.dist.
for (const [spd, delay, count, rows] of WALK) test(`walk: spd ${spd}, delay ${delay}, ${count} frames`, async () => {
  const actions = {...ATLAS.monsters[1002].actions, move:{delayMs:Array(8).fill(delay), rects:Array.from({length:8},(_,dir) => Array.from({length:count},(_,f) => [1000 + dir * 100 + f,0,37,36,18,30]))}};
  const w = await openedBesideLegacy({monsters:{monsters:{1002:{...ATLAS.monsters[1002],actions}}}});
  w.ev(mob(MOB, {x:50,y:100,spd,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:50,fy:100,tx:82,ty:100,t0:1000,at:1000});
  for (const [dt, frame] of rows) {
    await w.tick(1000 + dt);
    assert.equal(walkName(w.legacy(MOB)), 'move', `Legacy walks at +${dt}`);
    assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['move', w.legacyFrame(MOB, count, delay)], `at +${dt}: oracle pairwise`);
    assert.equal(w.mobs()[0].frame, frame, `at +${dt}`);
  }
});
test('walk: an atlas with no delay reads 1 ms, like act.delay || 1', () => {
  const rects = [[0,0,1,1,0,0],[1,0,1,1,0,0],[2,0,1,1,0,0],[3,0,1,1,0,0]];
  const frame = delayMs => monsterFrame({actions:{move:{delayMs,rects:[rects]}}}, {action:'move',t:0,dist:0.01}, 5, 0)[0];
  assert.equal(frame([]), 1, 'floor(.01*170.2/1)=1');
  assert.equal(frame([0]), 1);
  assert.equal(frame([100]), 0);
});
test('walk: the frames of a new route start over; one taken mid-walk goes on from the distance it has', async () => {
  const w = await openedBesideLegacy();
  // The world atlas: move 2 x 25 -> a frame every 25/170.2 = .1469 cells.
  w.ev(mob(MOB, {x:50,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:50,fy:100,tx:60,ty:100,t0:1000,at:1000});
  await w.tick(1000 + 150);
  const whole = 150 / 150 * 170.2 / 25; // 6.808
  assert.equal(w.mobs()[0].frame, Math.floor(whole) % 2);
  // D31 (a): the mid-walk mv is Legacy walkTo's: whether walk.dist goes on or starts over is EntityWalk.js:357,395-397's, and the frame is
  // Legacy calcAnimation's on it (EntityRender.js:986-1015): oracle pairwise.
  w.ev({e:'mv',id:MOB,fx:51,fy:100,tx:51,ty:110,t0:1150,at:1150});
  await w.tick(1150 + 22);
  assert.equal(walkName(w.legacy(MOB)), 'move', 'Legacy walks the new route');
  assert.equal(w.mobs()[0].frame, w.legacyFrame(MOB, 2, 25));
  // Arrived, then a new route: 0.
  await w.tick(9000);
  assert.equal(w.mobs()[0].action, 'stand');
  w.ev({e:'mv',id:MOB,fx:51,fy:110,tx:51,ty:120,t0:9000,at:9000});
  await w.tick(9000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['move', 0]);
  // Stopped, then a new route: 0.
  await w.tick(9022);
  w.ev({e:'stop',id:MOB,x:51,y:110,at:9022});
  await w.tick(9022);
  w.ev({e:'mv',id:MOB,fx:51,fy:110,tx:51,ty:120,t0:9030,at:9030});
  await w.tick(9030);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['move', 0]);
});
test('walk: a diagonal counts its real length, 1.414 a step', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:50,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:50,fy:100,tx:60,ty:110,t0:1000,at:1000});
  await w.tick(1000 + 212); // 212/150 cells walked whatever the heading: 9.62 -> 9 -> 1
  assert.equal(w.mobs()[0].frame, 1);
  await w.tick(1000 + 220); // 9.98 -> 9 -> 1
  assert.equal(w.mobs()[0].frame, 1);
  await w.tick(1000 + 221); // 10.03 -> 10 -> 0
  assert.equal(w.mobs()[0].frame, 0);
});

// The stand clock is each body's own (EntityAction.js:133 anim.tick): MINOR 4.
test('stand: each monster runs from when it came in, and a late open keeps that phase', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:90,at:1000}));
  await w.tick(1000);
  w.ev(mob(MOB + 1, {x:91,y:90,at:1150}));
  await w.tick(1200);
  const byX = () => Object.fromEntries(w.mobs().map(m => [m.x, m.frame]));
  assert.deepEqual(Object.values(byX()).sort(), [0, 2], '200 ms and 50 ms');
  w.view.setActive(false);
  w.view.setActive(true);
  await w.tick(1210);
  await w.tick(1300);
  assert.deepEqual(Object.values(byX()).sort(), [1, 3], 'the same two clocks after closing and opening');
});
test('stand: arriving and stopping start it over, at the moment of the arrival or the stop', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:97,fy:100,tx:99,ty:100,t0:1033,at:1033});
  await w.tick(1100);
  assert.equal(w.mobs()[0].action, 'move');
  await w.tick(1033 + 300);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['stand', 0]);
  await w.tick(1033 + 399);
  assert.equal(w.mobs()[0].frame, 0);
  await w.tick(1033 + 400);
  assert.equal(w.mobs()[0].frame, 1);
  w.ev({e:'mv',id:MOB,fx:99,fy:100,tx:109,ty:100,t0:1500,at:1500});
  await w.tick(1500);
  w.ev({e:'stop',id:MOB,x:100,y:100,at:1650});
  await w.tick(1650);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['stand', 0]);
  await w.tick(1750);
  assert.equal(w.mobs()[0].frame, 1);
});
test('stand: an action that ended before a walk gives way to the walk\'s own arrival', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  w.punch({amo:100},1000);
  await w.tick(1000);
  await w.tick(1100); // ended
  w.ev({e:'mv',id:MOB,fx:97,fy:100,tx:98,ty:100,t0:1130,at:1130});
  await w.tick(1140);
  await w.tick(1280); // arrived at 1130 + 150
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['stand', 0]);
  await w.tick(1380);
  assert.equal(w.mobs()[0].frame, 1, 'from 1280, not from 1100');
});

// rAthena respawns under the same id (mob.cpp:1096-1100); Legacy frees the GID at death (Entity.js:393-397), so a corpse and its successor are two objects.
const kill = async (w, T, amo) => {
  w.ev({e:'act',s:SELF,t:MOB,amo,dmo:300,dmg:10,dmg2:0,div:1,ty:0,at:T});
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo,dmo:300,dmg:10},T);
  w.ev({e:'out',id:MOB,why:1,at:T});
  w.kill(T);
  await w.tick(T);
};
const live = w => w.mobs().filter(m => Math.round(m.x / STAGE.pxPerCell) === 5);
for (const interval of [1000, 5000, 10000]) for (const amo of [0, 100, 500]) test(`respawn after ${interval} ms, killed with amo ${amo}: alive, walks and takes hurt`, async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  const T = 2000;
  await kill(w, T, amo);
  for (let t = T + 50; t < T + interval; t += 500) await w.tick(t);
  w.ev(mob(MOB, {x:105,y:100,at:T + interval}));
  await w.tick(T + interval + 1);
  assert.equal(live(w)[0].action, 'stand', 'just back');
  await w.tick(T + interval + 3000);
  assert.equal(live(w)[0].action, 'stand');
  w.ev({e:'mv',id:MOB,at:T + interval + 3100,fx:105,fy:100,tx:105,ty:110,t0:T + interval + 3100});
  await w.tick(T + interval + 3300);
  assert.equal(live(w)[0].action, 'move');
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:100,dmo:300,dmg:10},T + interval + 3400);
  await w.tick(T + interval + 3400);
  await w.tick(T + interval + 3501);
  assert.equal(live(w)[0].action, 'hurt');
});
test('respawn: while the old corpse is held, it lies dead and the new body stands, each its own; the shadow is the new one\'s', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  await kill(w, 2000, 100);
  await w.tick(2500);
  w.ev(mob(MOB, {x:105,y:100,at:3000}));
  await w.tick(3000);
  const byCell = Object.fromEntries(w.mobs().map(m => [Math.round(m.x / STAGE.pxPerCell), [m.action, m.frame]]));
  assert.deepEqual(byCell, {1:['die',2], 5:['stand',0]});
  assert.deepEqual(w.shadows().map(s => Math.round(s.x / STAGE.pxPerCell)), [5]);
});
test('respawn: a killing blow still falling when the new body comes in lands on nothing (Legacy closes over the old object)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  await kill(w, 2000, 2000); // hurt at 4000, die cue at 4200
  w.ev(mob(MOB, {x:105,y:100,at:3000}));
  await w.tick(3000);
  assert.equal(live(w)[0].action, 'stand');
  await w.tick(4001);
  assert.equal(live(w)[0].action, 'stand', 'the old hurt');
  await w.tick(4201);
  assert.equal(live(w)[0].action, 'stand', 'the old death');
  assert.equal(w.shadows().length, 1, 'and its shadow stays');
  w.punch({s:MOB,t:SELF,sk:'mob',tk:'pc',sc:1002,tc:0,amo:100,dmg:0},4300);
  await w.tick(4300);
  assert.equal(live(w)[0].action, 'attack', 'the new body\'s own cue is heard');
});
test('respawn: a new body that dies too does not replay the old corpse', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  await kill(w, 2000, 0);
  w.ev(mob(MOB, {x:105,y:100,at:3000}));
  await w.tick(3000);
  w.kill(3500);
  await w.tick(3500);
  const byCell = Object.fromEntries(w.mobs().map(m => [Math.round(m.x / STAGE.pxPerCell), [m.action, m.frame]]));
  assert.deepEqual(byCell, {1:['die',2], 5:['die',0]}, 'the corpse stays on its last frame');
});
test('respawn: a cue from this body, delivered before its first frame, is not thrown away', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  w.punch({amo:400},1000);
  await w.tick(1000);
  await w.tick(1001);
  assert.equal(w.mobs()[0].action, 'attack');
});
test('respawn: a corpse seen for the first time is no new body: it does not drop a cue, nor block a later one', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}), {e:'out',id:MOB,why:1,at:1000});
  w.kill(990);
  await w.tick(1100);
  await w.tick(1101);
  assert.equal(w.mobs()[0].action, 'die');
  w.ev(mob(MOB, {x:105,y:100,at:1200}));
  await w.tick(1200);
  await w.tick(1201);
  w.punch({amo:100},1150);
  await w.tick(1210);
  assert.equal(live(w)[0].action, 'stand', 'before this body came in');
});
test('respawn: a body gone with no successor forgets its birth, and a new one in the same id needs no old state', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:5000}));
  await w.tick(5000);
  w.ev({e:'out',id:MOB,why:2,at:5100});
  await w.tick(5100);
  assert.equal(w.mobs().length, 0);
  // A cue older than the body that left is judged by nobody: with nobody here it costs nothing, and the next body at an earlier stamp still hears its own.
  w.ev(mob(MOB, {x:97,y:100,at:5200}));
  await w.tick(5200);
  w.punch({amo:100},5300);
  await w.tick(5300);
  assert.equal(w.mobs()[0].action, 'attack');
});

// EntityManager.js:437-442.
const crowd = async (extra = () => {}) => {
  const w = await opened();
  const ev = [];
  for (let i = 0; i < 100; i += 1) ev.push(mob(MOB + i, {x:90 + i % 20,y:90 + Math.floor(i / 20),at:1000}));
  w.ev(...ev);
  await w.tick(1000);
  await w.tick(1000);
  await w.tick(1016);
  extra(w);
  return w;
};
async function counted(w, frames, from = 1100) {
  const sort = Array.prototype.sort, RealMap = globalThis.Map;
  const receivers = new Set();
  let sorts = 0, maps = 0;
  Array.prototype.sort = function (...args) { if (this[0]?.identity) { sorts += 1; receivers.add(this); } return sort.apply(this, args); };
  globalThis.Map = class extends RealMap { constructor(...args) { super(...args); maps += 1; } };
  try {
    for (let i = 1; i <= frames; i += 1) await w.tick(from + i * 16);
  } finally {
    Array.prototype.sort = sort;
    globalThis.Map = RealMap;
  }
  return {sorts, receivers:receivers.size, maps};
}
for (const [name, mover, sorts] of [
  ['100 still', () => {}, 0],
  ['one of 100 walks east', w => w.ev({e:'mv',id:MOB,at:1100,fx:90,fy:90,tx:110,ty:90,t0:1100}), 0],
  ['one of 100 walks north', w => w.ev({e:'mv',id:MOB,at:1100,fx:90,fy:90,tx:90,ty:110,t0:1100}), 10],
  ['the player walks north', w => w.ev({e:'mv',id:SELF,at:1100,fx:100,fy:100,tx:100,ty:120,t0:1100}), 10],
]) test(`sort: ${name}: ${sorts} sorts in 30 frames, in the same array, no new Map`, async () => {
  const w = await crowd(mover);
  const result = await counted(w, 30);
  assert.equal(result.sorts, sorts);
  assert.equal(result.receivers, sorts ? 1 : 0, 'one array, sorted in place');
  assert.equal(result.maps, 0);
});
test('sort: a row change is shown within three frames, and a comer at once, whatever the count', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}), mob(MOB + 1, {x:102,y:101,at:1000}));
  await w.tick(1000);
  await w.tick(1016);
  assert.deepEqual(w.mobs().map(m => Math.round(m.x / STAGE.pxPerCell)), [2, 1], 'the farther first');
  w.ev({e:'mv',id:MOB,at:1016,fx:101,fy:100,tx:101,ty:110,t0:1016});
  // It passes the other one's row at 1016 + 150 ms; frames are 16 ms apart.
  let crossed = null, flipped = null;
  for (let frame = 1; frame <= 30; frame += 1) {
    const t = 1016 + frame * 16;
    await w.tick(t);
    if (crossed === null && t - 1016 > 151) crossed = frame;
    if (flipped === null && w.mobs()[0].x < w.mobs()[1].x) flipped = frame;
  }
  assert.ok(flipped - crossed >= 0 && flipped - crossed <= 2, `crossed at frame ${crossed}, redrawn in order at ${flipped}`);
});
test('sort: the third frame exactly: two frames of waiting after a sort, then one', async () => {
  const w = await crowd(c => c.ev({e:'mv',id:MOB,at:1100,fx:90,fy:90,tx:90,ty:110,t0:1100}));
  const each = [];
  for (let i = 1; i <= 7; i += 1) each.push((await counted(w, 1, 1100 + (i - 1) * 16)).sorts);
  assert.deepEqual(each, [1, 0, 0, 1, 0, 0, 1]);
});
test('sort: nothing moved since the last sort is not sorted again, however many frames', async () => {
  const w = await crowd(c => c.ev({e:'mv',id:MOB,at:1100,fx:90,fy:90,tx:90,ty:91,t0:1100}));
  await counted(w, 12);
  const after = await counted(w, 12, 1400);
  assert.equal(after.sorts, 0, 'arrived');
});
test('sort: a departure with an arrival at the same count sorts the newcomer in, and it keeps its fresh record from then on', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:105,at:1000}), mob(MOB + 1, {x:102,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'out',id:MOB,why:2,at:1100}, mob(MOB + 2, {x:103,y:90,at:1100}));
  await w.tick(1100);
  assert.deepEqual(w.mobs().map(m => Math.round(m.x / STAGE.pxPerCell)), [2, 3]);
  w.ev({e:'mv',id:MOB + 2,at:1200,fx:103,fy:90,tx:110,ty:90,t0:1200});
  await w.tick(1500);
  assert.ok(w.mobs()[1].x > 3 * STAGE.pxPerCell, 'this frame\'s position');
});

// MINOR 1, 2.
test('blocked: a turn with nobody to look at is dropped, not carried into the next base', async () => {
  const w = await opened();
  const real = w.session.view;
  w.session.view = t => { const v = real(t); return v.blocked && v.entities.length ? {...v, entities:[], units:[]} : v; }; // the link's mask, odin-sight-link.mjs
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.session.ingest({v:1,t:'sight',cid:9,aid:SELF,epoch:'e',k:'ev',ss:99,ts:1100,lost:0,ev:[{e:'hp',id:SELF,hp:1,mhp:1,at:1100}]},1100);
  w.punch({amo:100},1100);
  await w.tick(1200);
  assert.equal(w.mobs().length, 0);
  w.session.ingest({v:1,t:'sight',cid:9,aid:SELF,epoch:'e',k:'base',ss:0,ts:2000,why:'OPEN',map:'prt_fild08',lost:0,self:{id:SELF,kd:'pc',cls:0,x:100,y:100,dir:0,st:0,spd:150,opt:0,lv:1,src:'sight',look:[0,0,0,0,0,0,0,0,0,0,0,0]}},2000);
  w.session.ingest({v:1,t:'sight',cid:9,aid:SELF,epoch:'e',k:'ev',ss:1,ts:2000,lost:0,ev:[mob(MOB, {x:97,y:100,at:2000,dir:0})]},2000);
  await w.tick(2500);
  // D31 (c): Native's dir 0 is Legacy's F-DIR of it (Entity.js:303), the pinned set() given the same in (MapEngine/Entity.js:116-152).
  const L = createLegacyWorld();
  L.setClock(2000, 2000);
  L.handlers.onEntitySpam({objecttype:L.Entity.TYPE_MOB, GID:MOB, speed:150, job:1002, PosDir:[97, 100, 0], state:0});
  assert.deepEqual([w.mobs()[0].dir, w.mobs()[0].action], [L.EntityManager.get(MOB).direction, 'stand'], 'Native says 0 and no new cue');
});
test('shadow: the die cue is already DIE, before sight\'s out (EntityRender.js:371)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:101,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  assert.equal(w.shadows().length, 1);
  w.kill(1000);
  await w.tick(1100);
  assert.equal(w.mobs()[0].action, 'die');
  assert.equal(w.shadows().length, 0);
});
