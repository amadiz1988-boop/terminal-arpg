// G8L-211 S11-B PLAN §5 tests 1-8 and the monster's side of a fight, from the public view with an injected clock. test-g211-odin-sight-view.mjs drives the same picture in Chromium.
// Expected values come from Legacy 00018f7 worked by hand: EntityWalk.js:145-166,:419,:434; Entity.js:634-697; EntityRender.js:371,:1044-1049; SpriteRenderer.js:96.
import assert from 'node:assert/strict';
import test from 'node:test';
import {ATLAS, MOB, SELF, STAGE, createWorld, mob, pc} from './fixtures/odin-sight-view-case.mjs';

const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);
const opened = async options => { const w = createWorld(options); w.view.setActive(true); await w.tick(); return w; };
const CELL = STAGE.pxPerCell;
const groundX = cells => cells * CELL, groundY = cells => STAGE.feet - cells * CELL;

// Durations by hand: 4 straight = 4 cells; 3,3 = 3 + 3*.414 = 4.242; 5,2 = 5 + 2*.414 = 5.828 (:434 straight*speed + diag*speed*1.414).
for (const [name, dx, dy, cells] of [['straight', 4, 0, 4], ['diagonal', 3, 3, 4.242], ['mixed', 5, 2, 5.828]]) for (const spd of [150, 100]) {
  test(`1 walk ${name} at speed ${spd}: midpoint at half the server time, end at its end`, async () => {
    const w = await opened();
    w.ev(mob(MOB, {x:100,y:100,spd,at:1000}));
    await w.tick(1000);
    w.ev({e:'mv',id:MOB,fx:100,fy:100,tx:100 + dx,ty:100 + dy,t0:1000,at:1000});
    const duration = cells * spd;
    await w.tick(1000 + duration / 2);
    near(w.mobs()[0].x, groundX(dx / 2), 'mid x'); near(w.mobs()[0].y, groundY(dy / 2), 'mid y');
    assert.equal(w.mobs()[0].action, 'move', 'D7 walking below k=1');
    await w.tick(1000 + duration);
    near(w.mobs()[0].x, groundX(dx), 'end x'); near(w.mobs()[0].y, groundY(dy), 'end y');
    assert.equal(w.mobs()[0].action, 'stand', 'D7 stands at k=1');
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
test('1 a mid-walk mv keeps the arrival time and starts where the monster is seen (EntityWalk.js:345,:411)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:100,fy:100,tx:110,ty:100,t0:1000,at:1000});
  await w.tick(1225); // 1.5 cells along
  w.ev({e:'mv',id:MOB,fx:102,fy:100,tx:106,ty:100,t0:1225,at:1225});
  await w.tick(1225);
  near(w.mobs()[0].x, groundX(1.5), 'no jump to the server cell');
  await w.tick(1225 + 300);
  near(w.mobs()[0].x, groundX(1.5 + 4.5 / 2), 'half of the way from the seen spot');
  await w.tick(1225 + 600);
  near(w.mobs()[0].x, groundX(6), 'server arrival');
});
test('2 D3: four times the walk later the monster stands at the end', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:104,ty:100,t0:1000,at:1000});
  await w.tick(1000 + 4 * 600 + 1);
  near(w.mobs()[0].x, groundX(4), 'end'); assert.equal(w.mobs()[0].action, 'stand');
});
for (const [cells, label] of [[16, 'walks from the seen spot'], [17, 'snaps to the server start']]) test(`2 D4: a start ${cells} cells away ${label}`, async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,at:1000}));
  await w.tick(1000);
  w.ev({e:'mv',id:MOB,fx:100 + cells,fy:100,tx:100 + cells,ty:110,t0:1000,at:1000});
  await w.tick(1000);
  near(w.mobs()[0].x, groundX(cells === 16 ? 0 : cells), 'x at the first frame');
});
// EntityWalk.js:145-166 by hand: dir = round((-atan2(dy,dx)/(PI/4) + 6) mod 8) mod 8.
const DIRECTIONS = [[0,-1,0],[-1,-1,1],[-1,0,2],[-1,1,3],[0,1,4],[1,1,5],[1,0,6],[1,-1,7],
  [2,1,5],[3,1,6],[1,2,5],[1,3,4],[-3,-1,2],[-1,-3,0],[1,-3,0],[-3,1,2]];
for (const [dx, dy, dir] of DIRECTIONS) test(`3 walking ${dx},${dy} faces ${dir}`, async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:100 + dx * 4,ty:100 + dy * 4,t0:1000,at:1000});
  await w.tick(1100);
  assert.equal(w.mobs()[0].dir, dir);
});
test('3 walking in while walking takes its direction from the walk, not the packet dir (clif_sight.inc:250)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,dir:0,at:1000,w:{tx:104,ty:100,t0:1000}}));
  await w.tick(1100);
  assert.equal(w.mobs()[0].dir, 6);
  await w.tick(9000);
  assert.equal(w.mobs()[0].dir, 6, 'the direction stays after arriving');
});
test('3 a walk to its own cell keeps the direction (EntityWalk.js:471 total >= 2)', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:100,y:100,dir:3,at:1000}), {e:'mv',id:MOB,fx:100,fy:100,tx:100,ty:100,t0:1000,at:1000});
  await w.tick(1100);
  assert.equal(w.mobs()[0].dir, 3);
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
  const {odinShadowVisible} = await import('../ops/ro-stack/dashboard/odin-sight-view.mjs');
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
  assert.deepEqual(w.shadows().map(s => [s.x, s.y]).sort((a, b) => a[0] - b[0]), [[-CELL, STAGE.feet + CELL], [CELL, STAGE.feet - CELL]]);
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
  assert.deepEqual(first.map(([, frame]) => frame), [2, 2], 'stand loops at 100 ms a frame');
  await w.tick(1100);
  assert.deepEqual(w.mobs().map(m => m.x), first.map(([x]) => x));
  assert.deepEqual(w.mobs().map(m => m.frame), [3, 3]);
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

test('interaction: a monster attacking the player faces it with the Entity.js:634-697 machine, plays attack, then stands', async () => {
  const w = await opened();
  // West of the player, so it must look east. Fresh dir 0, target dir 6: (0-6+8)%8-4=-2 -> direction (6+9)%8=7, headDir 2.
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', 0]);
  w.punch({amo:100},1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir, w.mobs()[0].frame], ['attack', 7, 0]);
  await w.tick(1025);
  assert.equal(w.mobs()[0].frame, 1);
  await w.tick(1050);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['attack', 2], 'the last frame');
  await w.tick(1099);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame], ['attack', 2], 'attackMT holds the last frame (:878, EntityAction.js:82-90)');
  await w.tick(1100);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame, w.mobs()[0].dir], ['stand', 0, 7], 'READYFIGHT is idle for a monster and starts over; the body keeps facing');
  // Second swing: prev 7, dir 6: (7-6+8)%8-4=-3 with headDir 2 -> direction 6, headDir 0.
  w.punch({amo:100},1200);
  await w.tick(1200);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', 6]);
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
  // prev=0,headDir=0. target 0 -> equal; 4 -> 0 -> 4; 2 -> 2 -> (2+7)%8=1; 6 -> -2 -> 7; 5 -> -1 -> (5+9)%8=6; 3 -> 1 -> (3+7)%8=2; 1 -> 3 -> (1+7)%8=0; 7 -> -3 -> (7+9)%8=0.
  for (const [[dx, dy], body] of [[[0,3],0],[[0,-3],4],[[3,0],1],[[-3,0],7],[[-3,-3],6],[[3,-3],2],[[3,3],0],[[-3,3],0]]) {
    const w = await opened();
    w.ev(mob(MOB, {x:100 + dx,y:100 + dy,at:1000}));
    await w.tick(1000);
    await w.tick(1000);
    w.punch({amo:100},1000);
    await w.tick(1000);
    assert.equal(w.mobs()[0].dir, body, `mob at ${dx},${dy}`);
  }
});
test('interaction: the lookTo machine keeps its head state across turns, by hand from Entity.js:634-697', async () => {
  const {lookTo} = await import('../ops/ro-stack/dashboard/odin-entities.js');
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
    lookTo(entity, x, y);
    assert.deepEqual([entity.dir, entity.headDir], [bodyAfter, headAfter], `from ${dir}/${head} to ${x},${y}`);
  }
  const fractional = facing(0, 0);
  lookTo(fractional, 0.4, -0.4); // rounds to 0,0: x===0, y<1 -> direction 0 (Entity.js:640-642)
  assert.deepEqual([fractional.dir, fractional.headDir], [0, 0]);
});
test('interaction: the player hitting a monster plays hurt, then dmo after its last frame it stands; it does not turn', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:103,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:100,dmo:50},1000);
  await w.tick(1099);
  assert.equal(w.mobs()[0].action, 'stand');
  await w.tick(1100);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].frame, w.mobs()[0].dir], ['hurt', 0, 0]);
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
test('interaction: a monster\'s self-targeted skill does not turn it (Entity.js:1474-1476), a skill on the player does', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({t:MOB,tk:'mob',tc:1002,skl:5,lv:1,ty:6,dmg:0},1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', 0], 'a skill falls back to the attack atlas');
  w.punch({skl:5,lv:1,ty:8,amo:600},1500);
  await w.tick(1500);
  assert.equal(w.mobs()[0].dir, 7);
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
  w.punch({skl:5,lv:1,ty:8,amo:20000,dmg:10},2000);
  await w.tick(11999);
  assert.equal(w.mobs()[0].action, 'attack');
  await w.tick(12000);
  assert.equal(w.mobs()[0].action, 'stand');
});
test('interaction: a target out of sight leaves the monster\'s facing alone (Entity.js:700 needs dstEntity); an attacker out of sight draws nothing', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({t:999,tk:'pc'},1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['attack', 0]);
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
  const w = await opened();
  w.ev(mob(MOB, {x:103,y:100,at:1000}), pc(30, {x:102,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({s:SELF,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:400},1000);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', 0], 'the swing is the player\'s');
  w.punch({s:30,t:MOB,sk:'pc',tk:'mob',sc:0,tc:1002,amo:400},1010);
  await w.tick(1010);
  assert.equal(w.markers().length, 1);
});
test('interaction: a historical or late cue, or one from before this open, moves nobody', async () => {
  const w = await opened();
  w.ev(mob(MOB, {x:97,y:100,at:1000}));
  await w.tick(1000);
  await w.tick(1000);
  w.punch({amo:900},500);
  await w.tick(1000);
  assert.deepEqual([w.mobs()[0].action, w.mobs()[0].dir], ['stand', 0]);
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
test('the player keeps facing what the world shows: the A0 hero is told sight positions before the page\'s own', async () => {
  const {createOdinCombatView} = await import('../ops/ro-stack/dashboard/odin-combat-view.mjs');
  let positionOf = null;
  const hero = {onCue() {}, refresh: async () => true, reset() {}, destroy() {}, draw: () => true};
  const entities = [{id:SELF,x:100,y:100,kd:'pc',identity:{}}, {id:MOB,x:97,y:100,kd:'mob',cls:1002,identity:{}}];
  const view = createOdinCombatView({timeline:{subscribe:() => () => {},offset:() => 0},identity:() => ({charId:9,heroId:SELF,session:'s'}),now:() => 1,
    loadMonsters: async () => ATLAS, loadImage: async url => ({monster:url}), makeCanvas: () => ({getContext:() => null}),
    sight: () => ({open:true,selfId:SELF,at:1,entities}),
    loadHero: async () => ({createOdinA0Hero: options => { positionOf = options.positionOf; return hero; }}),
    heroOptions:{positionOf: id => (id === 777 ? {x:1,y:2} : null)}});
  view.setActive(true);
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
  view.draw(new Proxy({},{get:() => () => {},set:() => true}),1,() => {},STAGE);
  assert.deepEqual(positionOf(MOB), {x:97,y:100});
  assert.deepEqual(positionOf(SELF), {x:100,y:100});
  assert.deepEqual(positionOf(777), {x:1,y:2}, 'outside sight the page still answers');
  view.setActive(false);
  assert.equal(positionOf(MOB), null, 'nothing is remembered from a closed open');
});
