// FX-HOOK round 5: an effect on the production page (observed false, no monster list, sight holds the entities) and the review's minors. Each expected value is hand arithmetic or names its Legacy line under src/Renderer.
// A cell of sight is 35 px on screen (SpriteRenderer.js:88-89), 17.5 in the eye's scene at ZOOM 2; the feet sit 18 under the window's centre.
import assert from 'node:assert/strict';
import { settled, customData } from './odin-fx-fixture.mjs';
import { CELL, close, ring, rows } from './odin-fx-hook-cases.mjs';
import { hostWith } from './odin-fx-hook-legacy-cases.mjs';

const UNIT = { 'data/texture/effect/unit.tga': '/fixture/ring.png' };
const STEP = 17.5, GROUND = { x: 105, y: 98 };
const LOOKS = customData({ 800: [ring({ duration: 1e8 })], 801: [ring({ attachedEntity: false, duration: 1e8 })], 802: [ring({ duration: 300, attachedEntity: false, wav: 'effect/a' })], 803: [{ wav: 'effect/b', delayWav: 500 }] }, UNIT);
function sightPage(mount, extra = {}) {
  const lane = { map: 'prt_fild08', self: { id: 10, x: 100, y: 100 }, mob: { id: 20, x: 103, y: 102, identity: {} }, others: [], reads: 0, on: true };
  const live = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: null, players: [] };
  const made = hostWith(mount, given => ({ ...given, selfId: () => 10, observed: () => false, live: () => live,
    sight: () => { lane.reads++; return lane.on ? { map: lane.map, selfId: 10, entities: [lane.self, ...(lane.mob ? [lane.mob] : []), ...lane.others], units: [], blocked: false } : null; }, ...extra }), { data: LOOKS });
  made.h.step(1);
  const at = (dx, dy) => { const { win } = made.h.eye.field(); return { x: win.x / 2 + dx * STEP, y: win.y / 2 + 18 - dy * STEP }; };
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
    assert.equal(h.stats().active, 1, 'the same map by name: it waits for its own end or its stop');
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
  behavior('FX hook a sound with no effect left still plays on a new map, and a frame with nothing on the list stays free of the lane', async mount => {
    const { h, lane } = sightPage(mount);
    assert.equal(h.eye.effect(803, 20), 0, 'a sound-only row places no instance');
    const [waiting] = h.sounds;
    h.step(1);
    assert.equal(waiting.valid(), true, 'the same map');
    lane.map = 'other';
    lane.reads = 0;
    h.step(1);
    assert.equal(lane.reads, 0, 'the frame did not ask');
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
}
