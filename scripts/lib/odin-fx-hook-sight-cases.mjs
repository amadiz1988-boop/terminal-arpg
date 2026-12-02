// FX-HOOK round 5: an effect on the production page (observed false, no monster list, sight holds the entities) and the review's minors. Each expected value is hand arithmetic or names its Legacy line under src/Renderer.
// Sight stands on the ground's projection (#610, odin-ground.js:8-9): a cell is 35 px across and 35 x Y_SCALE 0.766044443 up on screen, half that in the eye's scene at ZOOM 2; the feet sit 18 under the window's centre.
import assert from 'node:assert/strict';
import '../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { settled, customData } from './odin-fx-fixture.mjs';
import { CELL, close, ring, rows } from './odin-fx-hook-cases.mjs';
import { hostWith } from './odin-fx-hook-legacy-cases.mjs';

const UNIT = { 'data/texture/effect/unit.tga': '/fixture/ring.png' };
const STEP_X = 17.5, STEP_Y = 17.5 * 0.766044443, GROUND = { x: 105, y: 98 };
const LOOKS = customData({ 0: [ring({ duration: 1e8 })], 1: [ring({ attachedEntity: false, duration: 1e8 })], 800: [ring({ duration: 1e8 })], 801: [ring({ attachedEntity: false, duration: 1e8 })], 802: [ring({ duration: 300, attachedEntity: false, wav: 'effect/a' })], 803: [{ wav: 'effect/b', delayWav: 500 }] }, UNIT);
function sightPage(mount, extra = {}) {
  const lane = { map: 'prt_fild08', self: { id: 10, x: 100, y: 100 }, mob: { id: 20, x: 103, y: 102, identity: {} }, others: [], reads: 0, on: true };
  const live = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] };
  const made = hostWith(mount, given => ({ ...given, selfId: () => 10, observed: () => false, live: () => live,
    sight: () => { lane.reads++; return lane.on ? { map: lane.map, selfId: 10, entities: [lane.self, ...(lane.mob ? [lane.mob] : []), ...lane.others], units: [], blocked: false } : null; }, ...extra }), { data: LOOKS });
  made.h.step(1);
  const at = (dx, dy) => { const { win } = made.h.eye.field(); return { x: win.x / 2 + dx * STEP_X, y: win.y / 2 + 18 - dy * STEP_Y }; };
  return { ...made, lane, live, at };
}
function placedAt(draw, spot, label) {
  assert.ok(draw, `${label}: drawn`);
  close(draw.x, spot.x, `${label} x`);
  close(draw.y, spot.y, `${label} y`);
}
const persistent = h => ({ until: undefined, persistent: true, now: h.now() });

export function registerHookSightCases(behavior) {
  behavior('FX hook production page: an effect on a monster draws where sight has it and follows it', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    const made = h.eye.effect(800, 20, h.now(), false, persistent(h));
    assert.equal(made.count, 1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1, 'draw > 0 with observed false and monsters null');
    placedAt(c.draws[0], at(3, 2), 'three cells right, two up');
    lane.mob = { id: 20, x: 104, y: 102 };
    h.step(1);
    placedAt(c.draws[1], at(4, 2), 'it moved');
    lane.self = { id: 10, x: 101, y: 100 };
    h.step(1);
    placedAt(c.draws[2], at(3, 2), 'the camera moved with the player');
    lane.mob = null;
    h.step(1);
    assert.equal(c.draws.length, 3, 'gone from sight, and the old path has no monster list');
    assert.equal(h.stats().active, 1);
    lane.mob = { id: 20, x: 102, y: 100 };
    h.step(1);
    placedAt(c.draws[3], at(1, 0), 'and back');
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), []);
  });
  behavior('FX hook production page: an effect on the player stays at the feet while sight moves the player', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    h.eye.effect(800, 10, h.now(), false, persistent(h));
    await settled(); h.step(1);
    placedAt(c.draws[0], at(0, 0), 'feet');
    lane.self = { id: 10, x: 110, y: 90 };
    h.step(1);
    placedAt(c.draws[1], at(0, 0), 'still');
  });
  behavior('FX hook production page: an unattached row keeps the place it started, only the camera moves under it', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    h.eye.effect(801, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    placedAt(c.draws[0], at(3, 2), 'where it started');
    lane.mob = { id: 20, x: 110, y: 110 };
    h.step(1);
    placedAt(c.draws[1], at(3, 2), 'EffectManager.js:609-621: it does not follow');
    lane.self = { id: 10, x: 101, y: 101 };
    h.step(1);
    placedAt(c.draws[2], at(2, 1), 'the camera');
  });
  behavior('FX hook production page: a ground cell is on sight\'s scale and map', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    const made = h.eye.effect(800, null, h.now(), false, { position: GROUND, persistent: true });
    assert.equal(made.count, 1);
    await settled(); h.step(1);
    placedAt(c.draws[0], at(5, -2), 'five right, two down');
    lane.self = { id: 10, x: 101, y: 100 };
    h.step(1);
    placedAt(c.draws[1], at(4, -2), 'the camera');
    h.step(1);
    assert.equal(h.stats().active, 1);
    lane.map = 'other';
    h.step(1);
    assert.equal(h.stats().active, 0, 'MapRenderer.js:240,288: sight named a new map');
  });
  behavior('FX hook production page: sight\'s map is the one that frees, a live map moving first frees nothing', async mount => {
    const { h, c, lane, live } = sightPage(mount);
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    h.eye.effect(800, 10, h.now(), false, persistent(h));
    h.eye.effect(801, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    assert.equal(c.draws.length, 3);
    live.map = 'other';
    h.step(1);
    assert.equal(h.stats().active, 3, 'the minimap\'s map is not the scene\'s');
    assert.equal(c.draws.length, 6);
    lane.map = 'other';
    const drawn = c.draws.length;
    h.step(1);
    assert.equal(h.stats().active, 0);
    assert.equal(c.draws.length, drawn);
  });
  behavior('FX hook production page: a loop sounds every run, its sound is valid and its next run starts where the owner is now', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    h.eye.effect(802, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    placedAt(c.draws[0], at(3, 2), 'first run');
    assert.equal(h.sounds.length, 1);
    lane.mob = { id: 20, x: 104, y: 103 };
    h.step(300);
    assert.equal(h.sounds.length, 2, 'EffectManager.js:322,:728-732: the second run plays its wav');
    assert.equal(h.sounds[1].valid(), true);
    placedAt(c.draws.at(-1), at(4, 3), ':687,:705: the second run takes the owner\'s place at its start');
  });
  behavior('FX hook production page: what sight does not hold falls to the old path, on the old path\'s scale', async mount => {
    const { h, c, lane, at } = sightPage(mount, { observed: () => true, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 40, x: 102, y: 100 }], players: [] }) });
    h.eye.effect(800, 40, h.now(), false, persistent(h));
    await settled(); h.step(1);
    assert.equal(lane.reads > 0, true);
    const { x, y } = at(0, 0);
    placedAt(c.draws[0], { x: x + 2 * CELL, y }, 'two cells at the minimap\'s scale');
  });
  behavior('FX hook production page: no lane yet, an effect takes the old path, and the lane takes it over once it names the same map', async mount => {
    const { h, c, lane, at } = sightPage(mount, { observed: () => true, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 102, y: 100 }], players: [] }) });
    lane.on = false;
    h.step(1);
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    h.eye.effect(800, null, h.now(), false, { position: GROUND, persistent: true });
    await settled(); h.step(1);
    assert.equal(c.draws.length, 2);
    const { x, y } = at(0, 0);
    placedAt(c.draws[0], { x: x + 2 * CELL, y }, 'the live table');
    placedAt(c.draws[1], { x: x + 5 * CELL, y: y + 2 * CELL }, 'the live table\'s scale for its cell');
    lane.on = true;
    h.step(1);
    assert.equal(h.stats().active, 2, 'the same map by name: nothing was left');
    placedAt(c.draws.at(-2), at(3, 2), 'sight holds the monster now');
  });
  behavior('FX hook production page: a number kept on a monster follows it through the frames of an effect on it, and the kept copy of an unattached row does not', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    const kept = h.eye.projectDamage(20, [0, 0, 0]).held;
    h.eye.effect(801, 20, h.now(), false, persistent(h));
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    lane.mob = { id: 20, x: 105, y: 102, identity: lane.mob.identity };
    c.draws.length = 0;
    h.step(1);
    placedAt(c.draws[0], at(3, 2), 'the unattached row stays');
    placedAt(c.draws[1], at(5, 2), 'the attached one follows');
    const number = h.eye.projectDamage(kept, [0, 0, 0]);
    close(number.x / 2, at(5, 2).x, 'Damage.js:346: the number keeps its entity');
  });
  behavior('FX hook production page: a lane that names no self places nothing by its own table', async mount => {
    const view = { map: 'prt_fild08', selfId: 10, entities: [{ id: 20, x: 110, y: 110 }], units: [], blocked: false };
    const { h, c, at } = sightPage(mount, { sight: () => view, observed: () => true, live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 102, y: 100 }], players: [] }) });
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    const { x, y } = at(0, 0);
    placedAt(c.draws[0], { x: x + 2 * CELL, y }, 'with no self to measure from, the old path answers');
  });
  behavior('FX hook production page: a kept place belongs to one visit of the lane, as a number\'s does', async mount => {
    const { h, c, lane } = sightPage(mount);
    h.eye.effect(801, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    lane.on = false;
    h.step(1);
    lane.on = true;
    h.step(1); h.step(1);
    assert.equal(c.draws.length, 1, 'MapRenderer.js:194,239 through sightMap: what went with the lane does not come back');
    assert.equal(h.stats().active, 0, '#610 freeSight: a lane that goes away frees what stood on it, numbers and effects alike');
  });
  behavior('FX hook a frame reads the lane once with an effect on it and not at all without one', async mount => {
    const { h, lane } = sightPage(mount);
    lane.reads = 0;
    h.step(1); h.step(1);
    assert.equal(lane.reads, 0, 'nothing placed, nothing read');
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    h.eye.effect(801, 20, h.now(), false, persistent(h));
    h.eye.effect(800, null, h.now(), false, { position: GROUND, persistent: true });
    await settled();
    lane.reads = 0;
    h.step(1); h.step(1); h.step(1);
    assert.equal(lane.reads, 3);
  });
  behavior('FX hook a sound with no effect left still plays on a new map, and a frame reads the lane once', async mount => {
    const { h, lane } = sightPage(mount);
    assert.equal(h.eye.effect(803, 20), 0, 'a sound-only row places no instance');
    const [waiting] = h.sounds;
    h.step(1);
    assert.equal(waiting.valid(), true, 'the same map');
    lane.map = 'other';
    lane.reads = 0;
    h.step(1);
    assert.equal(lane.reads, 1, '#610: once a query has named a map, each frame reads the lane once, at its start');
    assert.equal(waiting.valid(), true, 'EffectManager.js:735: a new map does not take back a sound already waiting');
  });

  // MINOR-1: EffectManager.js:584 splices on the spot, so its stop only ever finds the living. Ours retires in the loop and trims after it: a stop must not see what the loop already retired.
  behavior('FX hook a stop inside update finds only the living, and costs the next effect nothing', async mount => {
    const { h, c } = hostWith(mount, given => given, { data: customData({ 800: [ring({ duration: 300, wav: 'effect/a' })], 801: [ring({ duration: 4000 })] }, UNIT) });
    // In this order the first has been retired and its slot not yet written over when the second's sound plays; the third is still ahead of the loop.
    const gone = h.eye.effect(801, 20, h.now(), false, { until: h.now() + 100 });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const alive = h.eye.effect(801, 20, h.now(), false, { until: h.now() + 4000 });
    await settled(); h.step(1);
    assert.equal(h.stats().active, 3);
    const real = h.options.playEffect;
    let late = -1, live = -1;
    h.options.playEffect = (...args) => {
      h.options.playEffect = real;
      late = h.eye.stop(gone.token);
      live = h.eye.stop(alive.token);
      return real(...args);
    };
    h.step(300);
    assert.equal(late, 0, 'the first one already ended in this frame');
    assert.equal(live, 1, 'the third is still there to stop');
    assert.equal(h.stats().active, 1, 'the loop reaches it in this very frame');
    const drawn = c.draws.length;
    assert.equal(h.eye.effect(801, 20), 1, 'the next effect takes a clean instance from the pool');
    assert.equal(h.stats().active, 2);
    await settled(); h.step(1);
    assert.equal(c.draws.length - drawn, 2);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), []);
  });

  // R6: EffectManager.js:735 schedules the sound with Events.setTimeout and keeps no uid; free (:451-470) does not touch Events and Events.free (Core/Events.js:100) has no caller. A waiting sound plays whatever the map.
  behavior('FX hook a sound still waiting plays on whatever map comes next, the old map\'s and the new one\'s alike', async mount => {
    const { h } = hostWith(mount, given => given, { data: rows(ring({ duration: 1e6, wav: 'effect/a', delayWav: 400 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const [old] = h.sounds;
    h.sink.live = live => ({ ...live, map: 'other', monsters: [{ id: 20, x: 101, y: 101 }] });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const fresh = h.sounds.at(-1);
    assert.equal(fresh.valid(), true);
    h.step(1);
    assert.equal(h.stats().active, 1, 'the new map\'s effect stays');
    assert.equal(fresh.valid(), true, 'and so does its sound');
    assert.equal(old.valid(), true, 'the old map\'s plays too, once');
    h.sink.live = live => ({ ...live, map: 'third', monsters: [{ id: 20, x: 101, y: 101 }] });
    h.step(1);
    assert.equal(fresh.valid(), true, 'the next map does not take it');
    h.sink.live = live => ({ ...live, map: 'other', monsters: [{ id: 20, x: 101, y: 101 }] });
    h.step(1);
    assert.equal(fresh.valid(), true, 'nor does going back');
    assert.equal(h.sounds.length, 2, 'the persistent effects are gone: no replay sounds');
  });
  behavior('FX hook a sound placed before the eye\'s very first frame on a map survives that frame', async mount => {
    const { h } = hostWith(mount, given => given, { data: rows(ring({ duration: 1e6, wav: 'effect/a', delayWav: 400 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const [sound] = h.sounds;
    h.step(1);
    assert.equal(sound.valid(), true);
    assert.equal(h.stats().active, 1);
    h.eye.close();
    assert.equal(sound.valid(), false, 'closing still ends it');
  });

  behavior('FX hook a replay\'s waiting sound still plays after a new map, and no further replay sounds', async mount => {
    const { h } = hostWith(mount, given => given, { data: rows(ring({ duration: 300, wav: 'effect/a', delayWav: 100 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    h.step(300);
    const replayed = h.sounds.at(-1);
    assert.equal(h.sounds.length, 2);
    assert.equal(replayed.valid(), true);
    h.sink.live = live => ({ ...live, map: 'other', monsters: [] });
    h.step(1);
    assert.equal(replayed.valid(), true);
    for (let n = 0; n < 5; n++) h.step(300);
    assert.equal(h.sounds.length, 2);
  });
  behavior('FX hook a sound placed where no map is known plays on whatever map is named next', async mount => {
    const { h } = hostWith(mount, given => given, { data: rows(ring({ duration: 1e6, wav: 'effect/a', delayWav: 400 })) });
    h.sink.live = live => ({ ...live, map: undefined });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const [sound] = h.sounds;
    h.sink.live = live => ({ ...live, map: 'other' });
    h.step(1);
    assert.equal(sound.valid(), true);
  });
  behavior('FX hook a world that stops naming its map does not silence a sound placed on one', async mount => {
    const { h } = hostWith(mount, given => given, { data: rows(ring({ duration: 1e6, wav: 'effect/a', delayWav: 400 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const [sound] = h.sounds;
    h.sink.live = live => ({ ...live, map: undefined });
    h.step(1);
    assert.equal(sound.valid(), true);
  });
  behavior('FX hook closing right after a map change ends a sound of that map, however soon the eye reopens', async mount => {
    const { h } = hostWith(mount, given => given, { data: rows(ring({ duration: 1e6, wav: 'effect/a', delayWav: 400 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    h.sink.live = live => ({ ...live, map: 'other' });
    h.step(1);
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const sound = h.sounds.at(-1);
    assert.equal(sound.valid(), true);
    h.eye.close();
    h.eye.open(false);
    h.step(1);
    assert.equal(sound.valid(), false);
  });

  // MINOR-4: EffectManager.js:294,:301 only starts a run while repeatEnd is past its start. A late frame landing on until itself has no next run: no NaN, no extra sound.
  behavior('FX hook a loop whose next run would start at its very until has no next run', async mount => {
    const { h, c } = hostWith(mount, given => given, { data: rows(ring({ duration: 300, wav: 'effect/a' })) });
    const start = h.now();
    h.eye.effect(800, 20, start, false, { persistent: true, until: start + 600 });
    await settled(); h.step(1);
    const sounds = h.sounds.length, drawn = c.draws.length;
    h.step(start + 600 - h.now());
    assert.equal(h.stats().active, 0, 'it ends on that tick');
    assert.equal(h.sounds.length, sounds, 'with no extra sound');
    assert.equal(c.draws.length, drawn, 'and no draw');
  });
  behavior('FX hook a loop one tick short of its until still starts its last run', async mount => {
    const { h, c } = hostWith(mount, given => given, { data: rows(ring({ duration: 300, wav: 'effect/a' })) });
    const start = h.now();
    h.eye.effect(800, 20, start, false, { persistent: true, until: start + 600 });
    await settled(); h.step(1);
    const sounds = h.sounds.length, drawn = c.draws.length;
    h.step(start + 599 - h.now());
    assert.equal(h.stats().active, 1);
    assert.equal(h.sounds.length, sounds + 1);
    assert.equal(c.draws.length, drawn + 1);
    assert.ok(Number.isFinite(c.draws.at(-1).shape[0]), 'a real shape');
  });

  // MINOR-5: what the table's own rules say, with the inputs no case had.
  behavior('FX hook a missing sound named with a backslash is found under its normal path', async mount => {
    const data = { ...rows(ring({ duration: 1000, wav: 'effect\\Gone' })), missing: [{ path: 'data/wav/effect/gone.wav', refs: ['800/0'] }] };
    const { h } = hostWith(mount, given => given, { data });
    assert.equal(h.eye.effect(800, 20), 1);
    assert.deepEqual(h.sounds, []);
  });
  behavior('FX hook a missing file names every effect that refers to it', async mount => {
    const data = { ...rows(ring({ duration: 1000 })), missing: [{ path: 'data/wav/effect/gone.wav', refs: ['900/0', '800/0'] }] };
    const { h } = hostWith(mount, given => given, { data });
    h.eye.effect(800, 20);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'missing-asset').map(([, file]) => file), ['data/wav/effect/gone.wav']);
  });
  behavior('FX hook frames take an entity id written as a string, as the placing projection does', async mount => {
    const { h, c } = hostWith(mount, given => given, { data: rows(ring({ duration: 1e6 })) });
    assert.equal(h.eye.effect(800, '20'), 1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
  });
  behavior('FX hook frames take a self id written as a string, as the placing projection does', async mount => {
    const { h, c } = hostWith(mount, given => ({ ...given, selfId: () => '10' }), { data: rows(ring({ duration: 1e6 })) });
    assert.equal(h.eye.effect(800, 10), 1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
  });
  behavior('FX hook an observed that throws inside a frame is an unanswered question, not a fault', async mount => {
    let broken = false;
    const { h, c } = hostWith(mount, given => ({ ...given, observed: () => { if (broken) throw new Error('host'); return true; } }), { data: rows(ring({ duration: 1e6 })) });
    assert.equal(h.eye.effect(800, 20), 1);
    await settled(); h.step(1);
    broken = true;
    h.step(1);
    assert.equal(c.draws.length, 2);
    assert.equal(h.stats().enabled, true);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), []);
  });
  behavior('FX hook a shape already built is still handed out after the GPU has refused three others', async mount => {
    const { h } = hostWith(mount, given => given, { data: customData({ 800: [ring({ duration: 1000, totalCircleSides: 20 })], 801: [ring({ duration: 1000, totalCircleSides: 30 })] }, UNIT) });
    assert.equal(h.eye.effect(800, 20), 1, 'built');
    const real = h.gpu.gl.createBuffer;
    h.gpu.gl.createBuffer = () => null;
    for (let n = 0; n < 4; n++) assert.equal(h.eye.effect(801, 20), 0, 'refused');
    h.gpu.gl.createBuffer = real;
    assert.equal(h.eye.effect(800, 20), 1, 'the cache does not ask the GPU');
  });

  // R6b, review R3 item 3 on merging #610. (b) One Y: a frame's spot is the numbers' answerSight, so a hit's number and its effect cannot part on any ground.
  behavior('FX hook production page: a hit\'s number and its effect stand on one spot, on the ground\'s own axes', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    const number = h.eye.projectDamage(20, [0, 0, 0]);
    close(c.draws[0].x, number.x / 2, 'x');
    close(c.draws[0].y, number.y / 2, 'y');
    placedAt(c.draws[0], at(3, 2), 'three across, two up at 0.766 a cell');
    lane.mob = { id: 20, x: 103, y: 106, identity: lane.mob.identity };
    h.step(1);
    const moved = h.eye.projectDamage(20, [0, 0, 0]);
    close(c.draws[1].y, moved.y / 2, 'and after it moved');
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), [], '(a) no SIGHT_SCALE left to throw');
  });
  // (c) MapRenderer.js:180-240: a local teleport frees as a new map does (EntityManager, Damage and EffectManager.free). A name alone cannot see it, so freeSight does, before the frame's leaveMap.
  behavior('FX hook production page: a warp on the same map frees every effect, a sound already waiting still plays, and the next hit draws', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    lane.self = { id: 10, x: 100, y: 100, identity: {} };
    h.step(1);
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    h.eye.effect(803, 20);
    const waiting = h.sounds.at(-1);
    await settled(); h.step(1);
    assert.equal(h.stats().active, 1);
    lane.self = { id: 10, x: 100, y: 100, identity: {} };
    h.step(1);
    assert.equal(h.stats().active, 0, 'a new self on the same map name');
    assert.equal(waiting.valid(), true, 'EffectManager.js:735: Events keeps the sound');
    const drawn = c.draws.length;
    assert.equal(h.eye.effect(800, 20, h.now(), false, persistent(h)).count, 1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, drawn + 1);
    placedAt(c.draws.at(-1), at(3, 2), 'on the new base');
  });
  // (d) The frame reads sight at its start, after the lane's tick. A host whose tick asks the eye first takes that frame's change (the production tick asks nothing, odin-sight-link.mjs:249-254): what was held on the last visit still does not draw.
  behavior('FX hook production page: a query from inside the lane\'s tick on a warp frame draws nothing of the last visit', async mount => {
    const ref = { ask: false };
    const { h, c, lane } = sightPage(mount, { sightFrame: () => { if (ref.ask) ref.h.eye.projectDamage(10, [0, 0, 0]); } });
    ref.h = h;
    lane.self = { id: 10, x: 100, y: 100, identity: {} };
    h.step(1);
    h.eye.effect(801, 20, h.now(), false, persistent(h));
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    lane.self = { id: 10, x: 101, y: 100, identity: {} };
    ref.ask = true;
    h.step(1); h.step(1);
    assert.equal(c.draws.length, 1, 'a hold of the last visit is not placed on this one');
  });
  // (d), a new map: the tick's query took the change, so the frame frees nothing and the engine's leaveMap sorts the list. A sight hold carries its visit, whose name is the map's (odin-fx-engine.mjs mapOf).
  behavior('FX hook production page: an effect placed from inside the lane\'s tick on a new map stays, the last map\'s goes', async mount => {
    const ref = { place: false };
    const { h, c, lane } = sightPage(mount, { sightFrame: () => {
      if (!ref.place) return;
      ref.place = false; ref.lane.map = 'prt_fild09';
      ref.made = ref.h.eye.effect(801, 20, ref.h.now(), false, persistent(ref.h));
    } });
    Object.assign(ref, { h, lane });
    assert.equal(h.eye.effect(801, 20, h.now(), false, persistent(h)).count, 1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    ref.place = true;
    h.step(1);
    assert.equal(ref.made.count, 1, 'placed on the new map');
    assert.equal(h.stats().active, 1, 'the last map\'s effect is gone, the new one stays');
    const before = c.draws.length;
    await settled(); h.step(1);
    assert.equal(c.draws.length - before, 1, 'and only the new one draws');
  });
  // (e) A lane that closes is #610's freeSight too: what stood on it goes, numbers and effects alike. The sound keeps RBL's rule.
  behavior('FX hook production page: a lane that closes frees its effects, a sound already waiting still plays, and closing the eye still silences', async mount => {
    let open = true;
    const { h, c } = sightPage(mount, { sightActive: () => open });
    h.eye.effect(800, 20, h.now(), false, persistent(h));
    h.eye.effect(803, 20);
    const waiting = h.sounds.at(-1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    open = false;
    h.step(1);
    assert.equal(h.stats().active, 0, 'freed with the lane');
    assert.equal(waiting.valid(), true);
    h.eye.close();
    assert.equal(waiting.valid(), false, 'closed means silent');
  });
  // (f) #610 matches sight's rows strictly (e?.id === id): a row whose id is text is no one's, for numbers and effects alike.
  behavior('FX hook production page: a sight row with a text id is found neither by a number nor by an effect', async mount => {
    const { h, c, lane } = sightPage(mount);
    lane.mob = { id: '20', x: 103, y: 102 };
    h.step(1);
    assert.equal(h.eye.projectDamage(20, [0, 0, 0]), null, 'numbers');
    assert.equal(h.eye.effect(800, 20, h.now(), false, persistent(h)).count, 0, 'effects: the old path has no monster list either');
    await settled(); h.step(1);
    assert.equal(c.draws.length, 0);
  });
  // Review R3 MINOR-4 x-ground-any-sight-map: sight with a map but no self has no camera, so a ground cell is not placed on it (as a number is not).
  behavior('FX hook production page: a ground cell is not placed on a sight that has no self, and with no world either nothing is', async mount => {
    const { h, c, lane } = sightPage(mount, { live: () => null });
    lane.self = null;
    h.step(1);
    assert.equal(h.eye.projectDamage(20, [0, 0, 0]), null);
    assert.equal(h.eye.effect(800, null, h.now(), false, { position: GROUND, persistent: true }).count, 0);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 0);
  });
  // Review R3 MINOR-4 x-fxmap-live-first-idle: an idle frame takes sight's map first, as a busy one does, so a change nobody made frees nothing.
  behavior('FX hook production page: with sight and the world naming different maps, an effect placed after idle frames is not freed', async mount => {
    const { h, c, lane, live } = sightPage(mount);
    lane.map = 'prt_fild09';
    lane.self = null;
    h.step(1);
    assert.equal(h.eye.projectDamage(10, [0, 0, 0]).x > 0, true, 'a query: sight now names its map');
    h.step(1);
    assert.equal(h.eye.effect(800, null, h.now(), false, { position: GROUND, persistent: true }).count, 1, 'no self in sight: the old path holds it');
    await settled(); h.step(1); h.step(1);
    assert.equal(h.stats().active, 1);
    assert.equal(c.draws.length, 2);
    assert.equal(live.map, 'prt_fild08');
  });
  // Review R3 MINOR-5 (M74): the production page's own entry, app.js:4204 onCombatCue -> odin-eye.js onCombatCue -> fx.onCue, under the production page's conditions.
  behavior('FX hook production page: a hit through onCombatCue draws where sight has the monster, F11 follows it and F12 stays', async mount => {
    const { h, c, lane, at } = sightPage(mount);
    h.eye.onCombatCue({ kind: 'hit', t: h.now(), eventId: 'cue-1', entity: 20, segment: 0, hand: 'right', damage: 120, facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 10, skl: 0 } });
    await settled(); h.step(1);
    assert.equal(h.stats().active, 2, 'F11 and F12');
    assert.equal(c.draws.length, 2, 'draw > 0');
    for (const draw of c.draws) placedAt(draw, at(3, 2), 'sight\'s place');
    lane.mob = { id: 20, x: 104, y: 102, identity: lane.mob.identity };
    h.step(1);
    const [attached, kept] = c.draws.slice(2).sort((a, b) => b.x - a.x);
    placedAt(attached, at(4, 2), 'the attached row follows (EffectManager.js:609-621)');
    placedAt(kept, at(3, 2), 'the other keeps where it started');
    h.eye.onCombatCue({ kind: 'hit', t: h.now(), eventId: 'cue-2', entity: 20, segment: 0, hand: 'right', damage: 120, facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', ty: 10, skl: 3 } });
    assert.equal(h.stats().active, 2, 'a skill hit is not a basic hit');
  });
  // A frame asks trackFx, so the host's copy is taken only when a spawn keeps an instance (EffectManager.js:609-621 copies the position of an unattached effect); a sound alone keeps nothing.
  behavior('FX hook production page: a spawn that keeps no instance takes no copy of the place', async mount => {
    const { h } = sightPage(mount);
    h.eye.projectDamage(20, [0, 0, 0]); // The live hold exists before the counting starts.
    const add = WeakSet.prototype.add;
    let adds = 0;
    WeakSet.prototype.add = function (value) { adds++; return add.call(this, value); };
    try {
      assert.equal(h.eye.effect(803, 20), 0);
      assert.equal(h.sounds.length, 1, 'the sound is scheduled');
      assert.equal(adds, 0, 'a sound-only spawn takes no copy');
      assert.equal(h.eye.effect(802, 20), 1);
      assert.equal(adds, 1, 'an unattached instance takes one');
    } finally { WeakSet.prototype.add = add; }
  });
}
