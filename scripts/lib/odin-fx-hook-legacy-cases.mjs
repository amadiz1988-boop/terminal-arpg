// FX-HOOK round 3: each case states what roBrowserLegacy does (path:line under src/Renderer unless noted) and asserts our output against it, through the eye's public surface (M71).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { settled, customData, sprite, strFixture } from './odin-fx-fixture.mjs';
import { ZOOM, CELL, near, close, ring, rows, host, aged, clears } from './odin-fx-hook-cases.mjs';

const UNIT = { 'data/texture/effect/unit.tga': '/fixture/ring.png' };
// Options the fixture does not take (random, source.position, source.observed) reach the eye as a real host's would: through mount.
export function hostWith(mount, change, options) {
  const real = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...real, mount: given => real.mount(change(given)) };
  try { return host(mount, options); } finally { globalThis.roOdinEye = real; }
}
const withRandom = (mount, random, options) => hostWith(mount, given => ({ ...given, fx: { ...given.fx, random } }), options);
const GROUND_CELL = { x: 105, y: 98 };
const cellOnScreen = h => { const p = h.eye.projectDamage(20, [4, -3, 0]); return { x: p.x / ZOOM, y: p.y / ZOOM }; };

export function registerHookLegacyCases(behavior) {
  // MAJOR-1. MapRenderer.js:240,288 -> EffectManager.js:451-470: a map load frees every effect, persistent or not; nothing plays or comes back on the old map.
  const KINDS = [
    ['a persistent ground effect', h => h.eye.effect(800, null, h.now(), false, { position: GROUND_CELL, persistent: true })],
    ['a persistent effect on the player', h => h.eye.effect(800, 10, h.now(), false, { persistent: true })],
    ['a persistent effect on a monster', h => h.eye.effect(800, 20, h.now(), false, { persistent: true })],
    ['an until effect', h => h.eye.effect(800, 20, h.now(), false, { until: h.now() + 60000 })],
    ['an old call', h => h.eye.effect(800, 20)],
  ];
  for (const [label, place] of KINDS) behavior(`FX hook a new map ends ${String(label)}: nothing active, no new sound, no draw, and going back brings nothing`, async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 500, wav: 'effect/loop', delayWav: 400 })) });
    const made = place(h);
    await settled(); h.step(1);
    assert.equal(h.stats().active, 1);
    const waiting = h.sounds.at(-1), sounds = h.sounds.length, wiped = clears(h), free = h.stats().free, textures = h.stats().gl.textures, programs = h.stats().gl.programs;
    assert.equal(waiting.valid(), true);
    h.sink.live = live => ({ ...live, map: 'other', monsters: [] });
    const draws = c.draws.length;
    h.step(1);
    assert.equal(h.stats().active, 0, 'freed by the first frame on the new map');
    assert.deepEqual(h.stats().snapshot, { before: 0, after: 0 }, 'nothing left queued');
    assert.equal(h.stats().free, free + 1, 'back in the pool');
    assert.equal(h.stats().gl.references, 0, 'references back');
    assert.equal(waiting.valid(), true, 'EffectManager.js:735 keeps no uid and free (:451-470) leaves Events alone: a sound already waiting still plays, once');
    assert.equal(clears(h) - wiped, 1, 'the layer is wiped');
    for (let n = 0; n < 20; n++) h.step(500);
    assert.equal(h.sounds.length, sounds, 'no replay plays');
    assert.equal(c.draws.length, draws, 'no draw on the new map');
    h.sink.live = live => ({ ...live, map: 'prt_fild08' });
    h.step(500);
    assert.equal(h.stats().active, 0, 'going back brings nothing');
    assert.equal(c.draws.length, draws);
    if (made?.token) assert.equal(h.eye.stop(made.token), 0, 'nothing left to stop');
    assert.equal(h.stats().gl.textures, textures, 'files stay across maps (Core/MemoryManager.js)');
    assert.equal(h.stats().gl.programs, programs, 'and the program');
    assert.equal(await aged(h, 800, 1), 1, 'the eye keeps working');
    assert.equal(c.draws.length, draws + 1);
  });
  behavior('FX hook a new map ends STR and sprite effects as well', async mount => {
    const { data, json } = strFixture();
    data.effects[901] = [sprite({ attachedEntity: true })];
    const { h } = host(mount, { data, loadJson: async () => json });
    h.eye.effect(900, 20); h.eye.effect(901, 20);
    assert.equal(h.stats().active, 2);
    h.sink.live = live => ({ ...live, map: 'other' });
    h.step(1);
    assert.equal(h.stats().active, 0);
  });
  // RBL frees before any packet of the new map; the eye sees the change at its next frame, so what was placed on the new map in between is not the old map's.
  behavior('FX hook an effect placed on the new map before its first frame stays', async mount => {
    const { h, c } = host(mount);
    h.eye.effect(12, 20, h.now(), false, { persistent: true });
    assert.equal(h.stats().active, 1);
    h.sink.live = live => ({ ...live, map: 'other' });
    const made = h.eye.effect(12, 20, h.now(), false, { persistent: true });
    assert.equal(h.stats().active, 2);
    await settled(); h.step(1);
    assert.equal(h.stats().active, 1, 'only the old map\'s');
    assert.equal(c.draws.length, 1);
    assert.equal(h.eye.stop(made.token), 1, 'the new one is the one that stayed');
  });
  for (const [label, world] of [
    ['no map', live => { const { map, ...rest } = live; assert.ok(map); return rest; }],
    ['a null map', live => ({ ...live, map: null })],
  ]) behavior(`FX hook a world with ${String(label)} is not a new map`, async mount => {
    const { h, c } = host(mount);
    const made = await aged(h, 12, 1, { persistent: true });
    h.sink.live = world;
    h.step(1);
    assert.equal(h.stats().active, 1);
    h.sink.live = null;
    h.step(1);
    assert.equal(h.stats().active, 1, 'back on the same map nothing was lost');
    assert.ok(c.draws.length >= 2);
    h.eye.stop(made.token);
  });
  behavior('FX hook a world that cannot be read is not a new map', async mount => {
    const { h } = host(mount);
    await aged(h, 12, 1, { persistent: true });
    h.sink.live = () => { throw new Error('no world'); };
    h.step(1);
    h.sink.live = null;
    h.step(1);
    assert.equal(h.stats().active, 1);
  });
  behavior('FX hook a frame on the same map frees nothing and its sounds stay valid', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 5000, wav: 'effect/late', delayWav: 4000 })) });
    h.eye.effect(800, 20);
    await settled();
    for (let n = 0; n < 3; n++) h.step(16);
    assert.equal(h.stats().active, 1);
    assert.equal(h.sounds[0].valid(), true);
  });
  // RBL Core/MemoryManager.js:111-160: the idle clean runs on its own clock, with no map hook; MapRenderer.js:240 frees effects, not files.
  behavior('FX hook a new map leaves an idle sweep in progress alone', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1e6 })) });
    const made = h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    const loaded = h.stats().assets;
    assert.ok(loaded > 0);
    assert.equal(h.eye.stop(made.token), 1, 'stopped');
    h.step(20000);
    assert.equal(h.idleOnce(), 1, 'a first sweep, too early to take anything');
    h.step(20000);
    assert.equal(h.stats().assets, loaded, 'the sweep is asked for, not yet run');
    h.sink.live = live => ({ ...live, map: 'other' });
    h.step(1);
    assert.equal(h.idleOnce(), 1, 'one chunk was waiting');
    assert.ok(h.stats().assets < loaded, 'the chunk asked before the new map still removes what nothing used for 30 s');
  });
  behavior('FX hook an idle sweep that spans a new map does not stop the next one', async mount => {
    const { h } = host(mount);
    h.step(10000);
    assert.equal(h.idleOnce(), 1, 'the first sweep runs and finishes');
    h.step(10000);
    h.sink.live = live => ({ ...live, map: 'other' });
    h.step(1);
    h.idleOnce();
    h.step(10000);
    assert.equal(h.idleOnce(), 1, 'a new sweep was asked for');
  });
  // MAJOR-2. EffectManager.js:675,:703-705: Init.position wins whatever the row; attachedEntity only decides whether it is copied. Engine/MapEngine/Skill.js:142: caster + cell draws on the cell.
  for (const [label, last] of [['named', cell => ({ position: cell, until: 1e12 })], ['bare cell', cell => cell]]) {
    behavior(`FX hook an attached row with an entity and a position draws on the position (${String(label)})`, async mount => {
      const { h, c } = host(mount);
      h.eye.effect(12, 20, h.now(), false, last(GROUND_CELL));
      await settled(); h.step(1);
      const cell = cellOnScreen(h);
      near([c.draws[0].x, c.draws[0].y], [cell.x, cell.y], 'the cell, not the caster');
      h.sink.live = live => ({ ...live, monsters: [{ id: 20, x: 104, y: 101 }] });
      h.step(1);
      near([c.draws[1].x, c.draws[1].y], [cell.x, cell.y], 'and it does not follow the caster');
    });
    behavior(`FX hook a caster out of sight does not stop a position (${String(label)})`, async mount => {
      const { h, c } = host(mount);
      h.eye.effect(12, 99, h.now(), false, last(GROUND_CELL));
      await settled(); h.step(1);
      assert.equal(h.stats().active, 1);
      assert.equal(c.draws.length, 1, 'spamEffect only needs the owner when there is no position (:683-688)');
    });
  }
  // MAJOR-6. EffectManager.js:725-742 plays the sound before the type switch at :791.
  for (const [id, wav] of [[39, 'effect/ef_aqua'], [53, 'effect/ef_poisonattack'], [309, '_heal_effect'], [403, 'effect/swordman_provoke'], [604, 'effect/ef_hit6']]) {
    behavior(`FX hook real effect ${id}: a row we do not draw still plays ${String(wav)}`, async mount => {
      const { h, c } = host(mount);
      const start = h.now();
      assert.equal(h.eye.effect(id, 20), 0, 'not drawn');
      assert.deepEqual(h.sounds.map(sound => [sound.wav, sound.when]), [[wav, start]]);
      assert.equal(h.stats().active, 0);
      h.step(1);
      assert.equal(c.draws.length, 0);
    });
  }
  for (const row of [{ type: 'SPR', file: 'x' }, { type: 'FUNC' }, { type: 'QuadHorn' }, { type: '2D', file: 'unit.tga' }]) {
    behavior(`FX hook a ${row.type} row plays its sound with its gap, delay and roll`, async mount => {
      const h = mount({ data: customData({ 800: [{ ...row, wav: 'hit%d', rand: [3, 4], duplicate: 2, timeBetweenDupli: 100, delayWav: 10 }] }) }), start = h.now();
      assert.equal(h.eye.effect(800, 20), 0);
      assert.deepEqual(h.sounds.map(sound => [sound.wav, sound.when]), [['hit4', start + 10], ['hit4', start + 110]]);
    });
  }
  for (const [id, wav, times] of [[15, 'effect/ef_soulstrike', 1], [117, 'effect/wizard_waterball_chulung', 20], [265, 'effect/mon_탄지신통', 1], [361, 'effect/기공포', 1], [451, 'effect/ef_soulstrike', 1]]) behavior(`FX hook real effect ${id}: a row with a second position still sounds, draws nothing and is reported`, async mount => {
    const { h } = host(mount);
    assert.equal(h.eye.effect(id, 20), 0);
    assert.deepEqual(h.sounds.map(sound => sound.wav), Array(times).fill(wav));
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'secondary-position-required').map(([, value]) => value), [id]);
  });
  behavior('FX hook a typed row\'s sound takes the gap between duplicates (RBL :657 startTick + :739)', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000, wav: 'effect/a', duplicate: 3, timeBetweenDupli: 100, delayWav: 10 })) });
    const start = h.now();
    h.eye.effect(800, 20);
    assert.deepEqual(h.sounds.map(sound => sound.when), [start + 10, start + 110, start + 210]);
  });
  behavior('FX hook delayStart moves the start, and the sound waits only on delayWav (RBL :776-778, :739)', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 1000, delayStart: 300, wav: 'effect/a' })) });
    const start = h.now();
    h.eye.effect(800, 20);
    assert.deepEqual(h.stats().effects.map(effect => [effect.start, effect.end]), [[start + 300, start + 1300]]);
    assert.deepEqual(h.sounds.map(sound => sound.when), [start]);
    await settled(); h.step(299);
    assert.equal(c.draws.length, 0, 'not before its start');
    h.step(1);
    assert.equal(c.draws.length, 1);
  });
  behavior('FX hook a sound does not depend on the row being placed: a row already over still sounds (RBL has no such check)', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300, wav: 'effect/a' })) });
    const start = h.now();
    assert.deepEqual(h.eye.effect(800, 20, start - 400, false, { until: start + 1000 }), { count: 0, token: null });
    assert.deepEqual(h.sounds.map(sound => sound.when), [start - 400]);
    assert.equal(h.stats().active, 0);
  });
  // :738 hands the name to Sound.play, which fails alone.
  behavior('FX hook real effect 145: a missing sprite does not stop the row\'s sound', async mount => {
    const { h } = host(mount);
    assert.equal(h.eye.effect(145, 20), 0);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/hunter_shockwavetrap']);
  });
  behavior('FX hook real effect 628: a missing wav costs only the sound, the cylinders draw', async mount => {
    const { h, c } = host(mount);
    assert.ok(h.eye.effect(628, 20) > 0);
    assert.deepEqual(h.sounds, []);
    await settled(); h.step(1);
    assert.ok(c.draws.length > 0);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'missing-asset').map(([, path]) => path), ['data/wav/effect/bash3d5.wav']);
  });
  // :728-732 picks the file first, and the manifest's paths are lower case: the file looked up is the one this roll would play.
  behavior('FX hook the sound left out is the file the roll picked, whatever its case', async mount => {
    const data = { ...rows(ring({ duration: 1000, wav: 'Effect/A%d', rand: [1, 1] }), ring({ duration: 1000, wav: 'effect/b%d', rand: [1, 1] })), missing: [{ path: 'data/wav/effect/a1.wav', refs: ['800/0'] }] };
    const { h } = host(mount, { data });
    assert.equal(h.eye.effect(800, 20), 2);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/b1']);
  });
  // The missing wavs are worked out when the eye is made: every file a %d row can roll is one of them, not only the first.
  behavior('FX hook a missing wav at the top of the roll is left out and the others play', async mount => {
    let value = 1;
    const data = { ...rows(ring({ duration: 1000, wav: 'Effect/A%d', rand: [1, 3] })), missing: [{ path: 'data/wav/effect/a3.wav', refs: ['800/0'] }] };
    const { h } = withRandom(mount, () => value, { data });
    assert.equal(h.eye.effect(800, 20), 1, 'Math.round(1 + 2 * 1) is 3: no sound, the effect still draws');
    value = 0;
    assert.equal(h.eye.effect(800, 20), 1);
    value = .5;
    assert.equal(h.eye.effect(800, 20), 1);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['Effect/A1', 'Effect/A2']);
  });
  behavior('FX hook an id with nothing missing reports nothing missing', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000, wav: 'effect/a' })) });
    assert.equal(h.eye.effect(800, 20), 1);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/a']);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'missing-asset'), []);
  });
  // R4: a missing texture costs that row only, and the row's wav still plays (:725-742 before the switch at :791); the other row draws.
  for (const { row, path } of [{ row: ring({ textureName: 'gone', wav: 'effect/a' }), path: 'data/texture/effect/gone.tga' }, { row: { type: '3D', file: 'gone.tga', duration: 1000, size: 35, wav: 'effect/a' }, path: 'data/texture/gone.tga' }]) behavior(`FX hook a missing ${row.type} texture costs its row and not its sound`, async mount => {
    const data = { ...rows(row, ring({ duration: 1000 })), missing: [{ path, refs: ['800/0'] }] };
    const { h, c } = host(mount, { data });
    assert.equal(h.eye.effect(800, 20), 1, 'the other row');
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['effect/a']);
    await settled(); h.step(1);
    assert.equal(h.stats().active, 1);
    assert.equal(c.draws.length, 1);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'missing-asset').map(([, file]) => file), [path]);
  });
  // :322 re-spams; :687 reads ownerEntity.position again and :705 copies it.
  behavior('FX hook an unattached persistent row starts each run where its owner is then', async mount => {
    const { h, c, feet } = host(mount, { data: rows(ring({ attachedEntity: false, duration: 500 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    const first = feet();
    near([c.draws[0].x, c.draws[0].y], [first.x, first.y], 'first run');
    h.sink.live = live => ({ ...live, monsters: [{ id: 20, x: 104, y: 101 }] });
    h.step(1);
    near([c.draws[1].x, c.draws[1].y], [first.x, first.y], 'inside a run it holds its place');
    h.step(499);
    near([c.draws.at(-1).x, c.draws.at(-1).y], [feet().x, feet().y], 'the next run is on the owner');
    assert.notEqual(c.draws.at(-1).x, first.x);
    h.sink.live = live => ({ ...live, monsters: [] });
    const last = c.draws.at(-1), drawn = c.draws.length;
    h.step(501);
    assert.equal(c.draws.length, drawn + 1, 'an owner gone from view still draws');
    near([c.draws.at(-1).x, c.draws.at(-1).y], [last.x, last.y], 'on its last place');
  });
  behavior('FX hook a ground persistent row stays on its cell across runs (RBL :675: Init.position is kept)', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ attachedEntity: false, duration: 500 })) });
    h.eye.effect(800, 20, h.now(), false, { position: GROUND_CELL, persistent: true });
    await settled(); h.step(1);
    const first = c.draws[0];
    h.sink.live = live => ({ ...live, monsters: [{ id: 20, x: 104, y: 101 }] });
    h.step(600);
    near([c.draws.at(-1).x, c.draws.at(-1).y], [first.x, first.y], 'the cell');
  });
  // :728-732 picks the %d file on every spam; Effects/Cylinder.js:144 rolls angleZRandom in every constructor.
  behavior('FX hook a replay rolls its sound and its angle again', async mount => {
    let value = .25;
    const { h, c } = withRandom(mount, () => value, { data: rows(ring({ duration: 300, wav: 'hit%d', rand: [1, 9], angleZRandom: 360 })) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    const first = c.draws[0].turn;
    value = .75;
    h.step(299);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['hit3'], 'not yet: the end tick still belongs to the first run');
    h.step(1);
    assert.deepEqual(h.sounds.map(sound => sound.wav), ['hit3', 'hit7'], 'Math.round(1 + 8 * .75)');
    near(c.draws.at(-1).turn, [Math.cos(Math.PI * 1.5), Math.sin(Math.PI * 1.5), 0, 0, -Math.sin(Math.PI * 1.5), Math.cos(Math.PI * 1.5), 0, 0, 0, 0, 1, 0], '270 degrees');
    assert.notDeepEqual(c.draws.at(-1).turn, first);
  });
  behavior('FX hook angleZRandom is a whole degree (Effects/Cylinder.js:144 Math.floor)', async mount => {
    const { h, c } = withRandom(mount, () => .5, { data: rows(ring({ duration: 300, angleZRandom: 101 })) });
    await aged(h, 800, 1);
    const degrees = 50 * Math.PI / 180;
    close(c.draws[0].turn[0], Math.cos(degrees), 'floor(50.5)');
  });
  behavior('FX hook a replayed 3D row is sampled again from its own duplicate (RBL makes a new ThreeDEffect)', async mount => {
    let value = 0;
    const { h } = withRandom(mount, () => value, { data: customData({ 800: [sprite({ attachedEntity: true, duration: 300, sizeDelta: 35, posxRand: 1 })] }) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    const centre = draw => [0, 4, 8, 12].reduce((sum, at) => sum + draw.vertices[at], 0) / 4;
    const first = centre(h.gpu.draws[0]);
    value = 1;
    h.step(301);
    close(centre(h.gpu.draws.at(-1)) - first, 2 * CELL, 'from -1 cell to +1 cell');
  });
  behavior('FX hook a replayed row whose new file is missing is retired', async mount => {
    let value = 0;
    const { h } = withRandom(mount, () => value, { data: customData({ 800: [sprite({ attachedEntity: true, duration: 300, file: 'unit%d.tga', rand: [0, 1] })] }, { 'data/texture/unit0.tga': '/fixture/zero.png' }) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    assert.equal(h.stats().active, 1);
    value = 1;
    h.step(301);
    assert.equal(h.stats().active, 0);
    assert.deepEqual(h.diagnoses, [['missing-asset', 'data/texture/unit1.tga']]);
  });
  behavior('FX hook a replayed row draws its new file once it has loaded', async mount => {
    let value = 0;
    const { h } = withRandom(mount, () => value, { data: customData({ 800: [sprite({ attachedEntity: true, duration: 300, file: 'unit%d.tga', rand: [0, 1] })] }, { 'data/texture/unit0.tga': '/fixture/zero.png', 'data/texture/unit1.tga': '/fixture/one.png' }) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    assert.equal(h.gpu.draws.at(-1).image.url, '/fixture/zero.png');
    value = 1;
    h.step(301);
    await settled(); h.step(1);
    assert.equal(h.gpu.draws.at(-1).image.url, '/fixture/one.png');
    h.step(1);
    assert.equal(h.stats().gl.references, 2, 'both files stay referenced for the instance');
  });
  // P8. EffectManager.js:547 tick > endTick; Effects/Cylinder.js:370 and ThreeDEffect.js:891 needCleanUp = endTick < tick: the end tick still draws.
  for (const { label, data, draws } of [
    { label: 'a CYLINDER', data: rows(ring({ duration: 300 })), draws: (h, c) => c.draws.length },
    { label: 'a 3D row', data: customData({ 800: [sprite({ attachedEntity: true, duration: 300 })] }), draws: h => h.gpu.draws.length },
  ]) behavior(`FX hook ${label} still draws at its end tick and is gone on the next`, async mount => {
    const { h, c } = host(mount, { data });
    h.eye.effect(800, 20);
    await settled(); h.step(300);
    const seen = draws(h, c);
    assert.equal(seen, 1, 'drawn at the end tick');
    assert.equal(h.stats().active, 1);
    h.step(1);
    assert.equal(h.stats().active, 0);
    assert.equal(draws(h, c), seen);
  });
  behavior('FX hook a row whose end is now still starts, one past it does not', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300 })) });
    const start = h.now();
    assert.equal(h.eye.effect(800, 20, start - 300, false, { until: start + 1000 }).count, 1);
    assert.deepEqual(h.eye.effect(800, 20, start - 301, false, { until: start + 1000 }), { count: 0, token: null });
  });
  behavior('FX hook a loop whose cap is now still runs that tick and ends on the next', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300 })) });
    const start = h.now();
    h.eye.effect(800, 20, start, false, { persistent: true, until: start + 300 });
    await settled(); h.step(300);
    assert.equal(h.stats().active, 1);
    h.step(1);
    assert.equal(h.stats().active, 0);
  });
  behavior('FX hook a loop past its row end but inside its cap replays on the first tick past, a STR at its last key', async mount => {
    const { data, json } = strFixture();
    const { h } = host(mount, { data, loadJson: async () => json });
    const start = h.now();
    h.eye.effect(900, 20, start, false, { persistent: true, until: start + 5000 });
    await settled(); h.step(1); await settled();
    h.step(999);
    assert.deepEqual(h.stats().effects.map(effect => effect.start), [start + 1000], 'Effects/StrEffect.js:390 keyIndex >= maxKey');
  });
  // MINOR-1. Effects/Cylinder.js:331-346: with no posZ the tilt adds nothing and `magic` stays posY.
  for (const { label, extra, expected } of [
    { label: 'posY alone', extra: { posY: 2 }, expected: [0, 2] }, { label: 'posX alone', extra: { posX: 1 }, expected: [1, 0] }, { label: 'posX and posY', extra: { posX: 1, posY: 2 }, expected: [1, 2] },
  ]) behavior(`FX hook fixed perspective with no posZ: ${label}`, async mount => {
    const { h, c, feet } = host(mount, { data: rows(ring({ duration: 1000, fixedPerspective: true, ...extra })) });
    await aged(h, 800, 1);
    near([c.draws[0].x, c.draws[0].y], [feet().x + expected[0] * CELL, feet().y - expected[1] * CELL], 'cell offset');
  });
  // MINOR-4: what a throwing or reentrant host costs. RBL's sound is a timer, it can do neither.
  behavior('FX hook a row that throws from a named call leaves no effect nobody can stop', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300 }), ring({ duration: 300, wav: 'effect/a' })) });
    const real = h.options.playEffect;
    h.options.playEffect = () => { throw new Error('fixture sound'); };
    assert.throws(() => h.eye.effect(800, 20, h.now(), false, { persistent: true }), /fixture sound/);
    assert.equal(h.stats().active, 0);
    assert.equal(h.stats().gl.references, 0);
    h.options.playEffect = real;
    assert.equal(h.eye.effect(800, 20, h.now(), false, { persistent: true }).count, 2, 'the next call works');
  });
  behavior('FX hook a replay sound that throws costs that sound and FX stays on', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 300, wav: 'effect/a' })) });
    const made = await aged(h, 800, 1, { persistent: true });
    const real = h.options.playEffect;
    h.options.playEffect = () => { throw new Error('fixture sound'); };
    const draws = c.draws.length;
    h.step(300);
    assert.equal(h.stats().enabled, true);
    assert.equal(h.stats().active, 1);
    assert.equal(c.draws.length, draws + 1, 'it draws its next run');
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), [['frame-error', 'fixture sound']]);
    h.options.playEffect = real;
    h.step(300);
    assert.equal(h.sounds.length, 2, 'the run after that has its sound');
    h.eye.stop(made.token);
  });
  behavior('FX hook a stop from inside a replay sound takes effect in that frame', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 300, wav: 'effect/a' }), ring({ duration: 300 })) });
    const made = await aged(h, 800, 1, { persistent: true });
    const other = h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const real = h.options.playEffect, answers = [];
    h.options.playEffect = (...args) => { h.options.playEffect = real; answers.push(h.eye.stop(made.token), h.eye.stop(made.token)); return real(...args); };
    const drawn = c.draws.length;
    h.step(300);
    assert.equal(c.draws.length - drawn, 2, 'only the other call draws');
    assert.deepEqual(answers, [2, 0], 'both rows of that call, and a second stop finds nothing');
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), [], 'no fault');
    h.step(1);
    assert.equal(h.stats().active, 2, 'only the other call');
    const draws = c.draws.length;
    h.step(1);
    assert.equal(c.draws.length, draws + 2);
    assert.equal(h.eye.stop(made.token), 0, 'a second stop finds nothing');
    assert.equal(h.eye.stop(other.token), 2);
  });
  behavior('FX hook a close from inside a replay sound leaves nothing and revives nothing', async mount => {
    const { h, c } = host(mount, { data: rows(ring({ duration: 300, wav: 'effect/a' }), ring({ duration: 300, wav: 'effect/b' })) });
    await aged(h, 800, 1, { persistent: true });
    const real = h.options.playEffect;
    h.options.playEffect = (...args) => { h.options.playEffect = real; h.eye.close(); return real(...args); };
    const draws = c.draws.length;
    h.step(300);
    assert.equal(h.stats().active, 0);
    assert.equal(h.stats().assets, 0, 'the replay did not take a texture back after the reset');
    assert.equal(h.stats().gl.references, 0);
    assert.equal(c.draws.length, draws);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), []);
    for (let n = 0; n < 80 && h.frames.size; n++) h.step(16);
    assert.equal(h.frames.size, 0);
    h.eye.open(false); h.step(1); await settled(); h.step(1);
    assert.equal(h.stats().active, 0, 'not revived');
    const again = h.eye.effect(800, 20, h.now(), false, { persistent: true });
    assert.equal(again.count, 2);
    assert.equal(h.eye.stop(again.token), 2);
    assert.equal(h.stats().active, 0, 'a later stop is immediate again: no update is left open');
  });
  // MINOR-4. RBL has no cap and its sound waits on Events.setTimeout (EffectManager.js:735), so it has no such path. What it has is the rule: its render loop only appends (:578) and splices the effect it stands on (:584).
  // Whichever instance has to go, the sound inside update only adds and the list is trimmed once the loop is over: no fault, nothing lost from the pool, the 96 left all draw.
  const FULL = 96, EVICTED = [
    { label: 'already behind the loop', loopFirst: false, extra: undefined, related: false, stopped: 1 },
    { label: 'still ahead of the loop', loopFirst: true, extra: undefined, related: false, stopped: 1 },
    // A replay has just moved its start, so age does not pick it. It goes first as the one held call not related to the player.
    { label: 'the replaying instance itself', loopFirst: true, extra: { persistent: true }, related: true, stopped: 0 },
  ];
  for (const { label, loopFirst, extra, related, stopped } of EVICTED) behavior(`FX hook a replay sound that places past the cap keeps the list whole when the one to go is ${label}`, async mount => {
    const { h, c } = host(mount, { data: customData({ 800: [ring({ duration: 300, wav: 'effect/a' })], 801: [ring({ duration: 4000 })] }, UNIT) });
    const loop = () => h.eye.effect(800, 20, h.now(), false, { persistent: true });
    const held = [], place = () => { const one = h.eye.effect(801, 20, h.now(), related, extra); if (extra) held.push(one.token); };
    const fill = () => { for (let n = 0; n < FULL - 1; n++) place(); };
    let made;
    if (loopFirst) { made = loop(); fill(); } else { fill(); made = loop(); }
    await settled(); h.step(1);
    assert.equal(h.stats().active, FULL);
    const { dropped } = h.stats(), real = h.options.playEffect;
    h.options.playEffect = (...args) => {
      h.options.playEffect = real;
      for (let n = 0; n < 3; n++) place();
      return real(...args);
    };
    const drawn = c.draws.length;
    h.step(300);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), []);
    assert.equal(h.stats().enabled, true);
    assert.equal(h.stats().active, FULL, 'back to the cap by the end of the frame');
    assert.equal(h.stats().dropped, dropped + 3);
    assert.equal(h.stats().assetReferences, FULL, 'each one left holds its texture, the ones gone hold nothing');
    assert.equal(c.draws.length - drawn, FULL, 'the one gone does not draw in that frame');
    const next = c.draws.length;
    h.step(1);
    assert.equal(c.draws.length - next, FULL);
    assert.equal(h.stats().active, FULL);
    assert.equal(h.eye.stop(made.token), stopped);
    for (const token of held) h.eye.stop(token);
    h.step(4001);
    assert.equal(h.stats().active, 0);
    assert.equal(h.stats().assetReferences, 0, 'nothing kept a texture');
    assert.ok(h.stats().free >= FULL && h.stats().free <= FULL + 3, `every instance made is back in the pool, once: ${h.stats().free}`);
  });
  behavior('FX hook a frame at exactly the cap drops nothing', async mount => {
    const { h } = host(mount, { data: customData({ 800: [ring({ duration: 300, wav: 'effect/a' })], 801: [ring({ duration: 4000 })] }, UNIT) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    for (let n = 0; n < FULL - 1; n++) h.eye.effect(801, 20);
    await settled(); h.step(1); h.step(300);
    assert.equal(h.stats().active, FULL);
    assert.equal(h.stats().dropped, 0);
  });
  // Not update's list to trim: only what a sound placed inside update is. One over per nested sound until something ends, and a host's sound does not place (REPORT).
  behavior('FX hook a sound that places while a cue is placing stands one over the cap without a fault', async mount => {
    const { h } = host(mount, { data: customData({ 801: [ring({ duration: 4000 })], 802: [ring({ duration: 4000, wav: 'effect/a' })] }, UNIT) });
    for (let n = 0; n < FULL; n++) h.eye.effect(801, 20);
    const real = h.options.playEffect;
    h.options.playEffect = (...args) => { h.options.playEffect = real; h.eye.effect(801, 20); return real(...args); };
    assert.equal(h.eye.effect(802, 20), 1);
    await settled(); h.step(1);
    assert.equal(h.stats().active, FULL + 1);
    assert.deepEqual(h.diagnoses.filter(([code]) => code === 'frame-error'), []);
  });
  // MINOR-5. A token is not reused, across a close either: a stale one stops nothing.
  behavior('FX hook a token from before a close does not name anything after it', async mount => {
    const { h } = host(mount);
    const old = await aged(h, 12, 1, { persistent: true });
    h.eye.close();
    for (let n = 0; n < 80 && h.frames.size; n++) h.step(16);
    h.eye.open(false); h.step(1);
    const fresh = h.eye.effect(12, 20, h.now(), false, { persistent: true });
    assert.notEqual(fresh.token, old.token);
    assert.equal(h.eye.stop(old.token), 0);
    assert.equal(h.stats().active, 1);
  });
  // MINOR-9. Not in RBL: a GPU that refuses the program is not asked again on every cue.
  behavior('FX hook a cylinder program that keeps failing stops being compiled, until the next opening', async mount => {
    const { h } = host(mount);
    const real = h.gpu.gl.createProgram;
    let asked = 0;
    h.gpu.gl.createProgram = () => { asked++; return null; };
    for (let n = 0; n < 6; n++) assert.equal(h.eye.effect(12, 20), 0);
    assert.equal(asked, 3, 'three tries in one opening');
    assert.equal(h.eye.effect(0, 20), 4, 'sprites keep playing');
    h.eye.close();
    for (let n = 0; n < 80 && h.frames.size; n++) h.step(16);
    h.gpu.gl.createProgram = () => { asked++; return real(); };
    h.eye.open(false); h.step(1);
    asked = 0;
    assert.equal(h.eye.effect(12, 20), 1, 'a new opening tries again');
    assert.ok(asked >= 1);
  });
  behavior('FX hook a mesh that failed on a lost context is not counted against the GPU', async mount => {
    const { h } = host(mount);
    const real = { lost: h.gpu.gl.isContextLost, buffer: h.gpu.gl.createBuffer };
    h.gpu.gl.isContextLost = () => true;
    h.gpu.gl.createBuffer = () => null;
    for (let n = 0; n < 4; n++) h.eye.effect(12, 20);
    h.gpu.gl.isContextLost = real.lost;
    h.gpu.gl.createBuffer = real.buffer;
    assert.equal(h.eye.effect(12, 20), 1);
  });
  // MAJOR-3: trackFx answers a frame's lookup; it must place everything exactly where the projection that placed it does.
  const stay = given => given;
  const TRACKED = [
    ['the player', 10, stay, null],
    ['the player from source.position', 10, given => ({ ...given, position: key => (key === 'self' ? { x: 90, y: 95 } : null) }), null],
    ['a monster from the live table', 20, stay, null],
    ['a monster from source.position', 20, given => ({ ...given, position: key => (key === 'monster:20' ? { x: 103, y: 96 } : null) }), null],
    ['a player from the live table', 30, stay, null],
    ['a player from source.position', 30, given => ({ ...given, position: key => (key === 'player:30' ? { x: 96, y: 103 } : null) }), null],
    ['a monster with source.position throwing', 20, given => ({ ...given, position: () => { throw new Error('no position'); } }), null],
    ['string numbers in the live table', 20, stay, live => ({ ...live, playerX: '100', playerY: '100', monsters: [{ id: '20', x: '101', y: '101' }] })],
    ['a player whose selfId cannot be read, found as an actor', 30, given => ({ ...given, selfId: () => { throw new Error('no id'); } }), null],
    ['a monster when selfId is no id, though it reads as one', 20, given => ({ ...given, selfId: () => [20] }), null],
    ['a monster when source.position answers undefined', 20, given => ({ ...given, position: () => undefined }), null],
  ];
  for (const [label, entity, change, world] of TRACKED) behavior(`FX hook a frame tracks ${String(label)} exactly where the placing projection does`, async mount => {
    const { h, c } = hostWith(mount, change);
    if (world) h.sink.live = world;
    h.eye.effect(12, entity, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1, 'drawn');
    const p = h.eye.projectDamage(entity, [0, 0, 0]);
    near([c.draws[0].x, c.draws[0].y], [p.x / ZOOM, p.y / ZOOM], 'same place');
  });
  const LOST = [
    ['the world cannot be read', 20, stay, () => { throw new Error('no world'); }],
    ['the actor left the live table', 20, stay, live => ({ ...live, monsters: [] })],
    ['the actor table is not a list', 20, stay, live => ({ ...live, monsters: {} })],
    ['there is no actor table', 20, stay, live => ({ ...live, monsters: undefined })],
    ['a player left the live table', 30, stay, live => ({ ...live, players: [] })],
    ['the player table is not a list', 30, stay, live => ({ ...live, players: {} })],
    ['the player has no cell', 20, stay, live => ({ ...live, playerX: 'a' })],
    ['the player has half a cell', 20, stay, live => ({ ...live, playerY: undefined })],
    ['the actor has no cell', 20, stay, live => ({ ...live, monsters: [{ id: 20, x: 'a', y: 1 }] })],
    ['the actor has half a cell', 20, stay, live => ({ ...live, monsters: [{ id: 20, x: 1, y: 'a' }] })],
    ['the actor\'s x is null, which is no 0', 20, stay, live => ({ ...live, playerX: 0, playerY: 1, monsters: [{ id: 20, x: null, y: 1 }] })],
    ['the actor\'s y is null, which is no 0', 20, stay, live => ({ ...live, playerX: 1, playerY: 0, monsters: [{ id: 20, x: 1, y: null }] })],
  ];
  for (const [label, entity, change, world] of LOST) behavior(`FX hook a frame draws nothing and keeps the effect when ${String(label)}`, async mount => {
    const { h, c } = hostWith(mount, change);
    await aged(h, 12, 1, { persistent: true });
    assert.equal(c.draws.length, 1);
    if (entity !== 20) { h.eye.effect(12, entity, h.now(), false, { persistent: true }); await settled(); h.step(1); assert.equal(c.draws.length, 3); }
    const before = c.draws.length;
    h.sink.live = world;
    h.step(1);
    assert.equal(c.draws.length - before, entity === 20 ? 0 : 1, 'only the effect that lost its anchor stops');
    assert.equal(h.stats().active, entity === 20 ? 1 : 2);
  });
  behavior('FX hook a frame with an unreadable self position falls back on the live table, as the placing projection does', async mount => {
    let own = null;
    const { h, c } = hostWith(mount, given => ({ ...given, position: key => (key === 'self' ? own : null) }));
    await aged(h, 12, 1, { persistent: true });
    const first = c.draws[0];
    own = { x: 102, y: 100 };
    h.step(1);
    close(c.draws[1].x, first.x - 2 * CELL, 'source.position moves the camera');
    own = { x: 'a', y: 1 };
    h.step(1);
    assert.equal(c.draws.length, 2, 'a self position that says nothing usable is no position at all');
    own = null;
    h.step(1);
    close(c.draws[2].x, first.x, 'absent: the live table');
  });
  for (const [label, change] of [
    ['source.observed is false', given => ({ ...given, observed: () => false })],
  ]) behavior(`FX hook ${String(label)}: a monster's effect stops, the player's and a hold's still draw, as projectDamage has it`, async mount => {
    let observed = true;
    const { h, c } = hostWith(mount, given => ({ ...change(given), observed: () => observed }));
    h.eye.effect(12, 10, h.now(), false, { persistent: true });
    h.eye.effect(12, 20, h.now(), false, { persistent: true });
    h.eye.effect(12, null, h.now(), false, { position: GROUND_CELL, persistent: true });
    await settled(); h.step(1);
    assert.equal(c.draws.length, 3);
    observed = false;
    const before = c.draws.length;
    h.step(1);
    assert.equal(c.draws.length - before, 2, 'the player and the cell: only a new map frees a hold (test-g211-fx-sight-eye, an old-path hold keeps projecting)');
  });
  behavior('FX hook a held effect draws only on its own map, with its hold still recognised', async mount => {
    const { h, c } = host(mount);
    h.eye.effect(12, null, h.now(), false, { position: GROUND_CELL, persistent: true });
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    const before = c.draws.at(-1);
    h.sink.live = live => ({ ...live, playerX: 102 });
    h.step(1);
    close(c.draws.at(-1).x, before.x - 2 * CELL, 'the camera moves under it');
  });
  behavior('FX hook actor keys are built once per actor, kept apart by kind and bounded', async mount => {
    const asked = [];
    const { h } = hostWith(mount, given => ({ ...given, position: key => { asked.push(key); return null; } }));
    const set = Object.getOwnPropertyDescriptor(Map.prototype, 'set');
    let built = 0, biggest = 0;
    Map.prototype.set = function (key, value) { if (typeof value === 'string' && /^(monster|player):/.test(value)) { built++; biggest = Math.max(biggest, this.size + 1); } return set.value.call(this, key, value); };
    try {
      await aged(h, 12, 1, { persistent: true });
      built = 0; h.step(1); h.step(1);
      assert.equal(built, 0, 'no new key for an actor it has seen');
      h.eye.effect(12, 20, h.now(), false, { persistent: true });
      asked.length = 0;
      h.sink.live = live => ({ ...live, monsters: [], players: [{ id: 20, x: 101, y: 101 }] });
      h.step(1);
      assert.ok(asked.includes('player:20'), 'the same id as a player is another key');
      assert.ok(!asked.includes('monster:20'));
      for (let id = 100; id < 500; id++) {
        h.sink.live = live => ({ ...live, monsters: [{ id, x: 101, y: 101 }], players: [] });
        const made = h.eye.effect(12, id, h.now(), false, { persistent: true });
        h.step(1);
        h.eye.stop(made.token);
      }
      assert.ok(built >= 300);
      assert.ok(biggest <= 256, `bounded: ${biggest}`);
    } finally { Object.defineProperty(Map.prototype, 'set', set); }
  });
  // Round 3 survivors: what each still-untested judgement does, from the eye's surface.
  behavior('FX hook a row with nothing to draw or play is passed over without a word', async mount => {
    const h = mount({ data: customData({ 800: [{ fromSrc: true }] }) });
    assert.equal(h.eye.effect(800, 20), 0);
    assert.deepEqual(h.sounds, []);
    assert.deepEqual(h.diagnoses, []);
  });
  behavior('FX hook an SPR row with a second position is not reported: it would not draw anyway', async mount => {
    const h = mount({ data: customData({ 800: [{ type: 'SPR', file: 'x', fromSrc: true, wav: 'effect/a' }] }) });
    assert.equal(h.eye.effect(800, 20), 0);
    assert.equal(h.sounds.length, 1);
    assert.deepEqual(h.diagnoses, []);
  });
  behavior('FX hook a typed row with no gap of its own uses 200 ms for its sound too (RBL :657)', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 1000, wav: 'effect/a', duplicate: 2 })) });
    const start = h.now();
    h.eye.effect(800, 20);
    assert.deepEqual(h.sounds.map(sound => sound.when), [start, start + 200]);
  });
  behavior('FX hook an undrawn row\'s sound does not wait for delayStart either (RBL :739)', async mount => {
    const h = mount({ data: customData({ 800: [{ type: 'SPR', file: 'x', wav: 'effect/a', delayStart: 300, delayWav: 10 }] }) }), start = h.now();
    assert.equal(h.eye.effect(800, 20), 0);
    assert.deepEqual(h.sounds.map(sound => sound.when), [start + 10]);
  });
  behavior('FX hook a replay of a row with no sound plays nothing', async mount => {
    const { h } = host(mount, { data: rows(ring({ duration: 300 })) });
    await aged(h, 800, 1, { persistent: true });
    h.step(301);
    assert.equal(h.stats().active, 1, 'it did replay');
    assert.deepEqual(h.sounds, []);
  });
  behavior('FX hook a replay keeps each duplicate\'s own size (RBL :719 passes the same duplicateID)', async mount => {
    const { h } = host(mount, { data: customData({ 800: [sprite({ attachedEntity: true, duration: 300, duplicate: 2, timeBetweenDupli: 0, sizeDelta: 35 })] }) });
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    const width = draw => { const xs = [0, 4, 8, 12].map(at => draw.vertices[at]); return Math.max(...xs) - Math.min(...xs); };
    const first = h.gpu.draws.slice(-2).map(width);
    assert.notEqual(first[0], first[1], 'two sizes');
    h.step(301);
    close(h.gpu.draws.at(-2) && width(h.gpu.draws.at(-2)), first[0], 'the first');
    close(width(h.gpu.draws.at(-1)), first[1], 'the second');
  });
  behavior('FX hook actors drawn in turn each keep their own place in a frame', async mount => {
    const { h, c } = host(mount, { data: customData({ 12: [ring({ duration: 1e5 })] }, UNIT) });
    for (const entity of [20, 30, 20]) h.eye.effect(12, entity, h.now(), false, { persistent: true });
    await settled(); h.step(1);
    const a = h.eye.projectDamage(20, [0, 0, 0]), b = h.eye.projectDamage(30, [0, 0, 0]);
    assert.notEqual(a.x, b.x);
    assert.deepEqual(c.draws.map(draw => draw.x), [a.x / ZOOM, b.x / ZOOM, a.x / ZOOM]);
  });
  behavior('FX hook holds in one frame take one lookup, an actor between them or not', async mount => {
    let lookups = 0;
    const { h, c } = host(mount, { onLive: () => { lookups++; }, data: customData({ 12: [ring({ duration: 1e5 })], 800: [ring({ attachedEntity: false, duration: 1e5 })] }, UNIT) });
    h.step(1);
    lookups = 0; h.step(1);
    const idle = lookups;
    h.eye.effect(800, 20, h.now(), false, { persistent: true });
    h.eye.effect(12, 30, h.now(), false, { persistent: true });
    h.eye.effect(800, null, h.now(), false, { position: GROUND_CELL, persistent: true });
    await settled(); h.step(1);
    lookups = 0; h.step(1);
    assert.equal(lookups - idle, 2, 'the first hold and the actor; the second hold reads from the first');
    const cell = cellOnScreen(h);
    near([c.draws.at(-1).x, c.draws.at(-1).y], [cell.x, cell.y], 'and it is still its own cell');
  });
  behavior('FX hook a hold is not drawn while the world names no map, and is back when it does', async mount => {
    const { h, c } = host(mount);
    h.eye.effect(12, null, h.now(), false, { position: GROUND_CELL, persistent: true });
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1);
    h.sink.live = live => ({ ...live, map: null });
    h.step(1);
    assert.equal(c.draws.length, 1, 'no map, no hold (Damage.free: held.map === live.map)');
    assert.equal(h.stats().active, 1);
    h.sink.live = null;
    h.step(1);
    assert.equal(c.draws.length, 2);
  });
  // MAJOR-3, the frame guard. RBL Effects/Cylinder.js:116 keeps the position and reads it per frame, so nothing is built. This one runs the real eye's real projectFx through the real engine.
  // Counted names catch a builder by name here; the heap probe below catches what has no name, an object literal or a closure.
  const PLACED = [
    ['an attached monster', h => h.eye.effect(12, 20, h.now(), false, { persistent: true })],
    ['the attached player', h => h.eye.effect(12, 10, h.now(), false, { persistent: true })],
    ['an attached player actor', h => h.eye.effect(12, 30, h.now(), false, { persistent: true })],
    ['an unattached row on a monster', h => h.eye.effect(800, 20, h.now(), false, { persistent: true })],
    ['a ground cell', h => h.eye.effect(12, null, h.now(), false, { position: GROUND_CELL, persistent: true })],
    ['a monster from source.position', h => h.eye.effect(12, 21, h.now(), false, { persistent: true })],
    ['a player from source.position', h => h.eye.effect(12, 31, h.now(), false, { persistent: true })],
  ];
  for (const [label, place] of PLACED) behavior(`FX hook performance: frames for ${String(label)} go through the real projection and build nothing`, async mount => {
    const stable = { map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: 20, x: 101, y: 101 }, { id: 21, x: 102, y: 101 }], players: [{ id: 30, x: 99, y: 100 }, { id: 31, x: 98, y: 100 }] };
    const spots = new Map([['monster:21', { x: 102, y: 102 }], ['player:31', { x: 98, y: 101 }]]);
    const engineApi = globalThis.roOdinFxEngine;
    let engine = null;
    globalThis.roOdinFxEngine = { create: options => (engine = engineApi.create(options)) };
    let h, c;
    try {
      ({ h, c } = hostWith(mount, given => ({ ...given, live: () => stable, position: key => spots.get(key) ?? null }), { data: customData({ 12: [ring({ duration: 100000 })], 800: [ring({ attachedEntity: false, duration: 100000 })], 0: [], 1: [] }, UNIT) }));
    } finally { globalThis.roOdinFxEngine = engineApi; }
    const made = place(h);
    assert.equal(made.count, 1);
    await settled(); h.step(1);
    assert.equal(c.draws.length, 1, 'really drawing through the eye');
    // A silent GPU for the guarded frames: the recording double's own arrays are not the product's.
    const gl = h.gpu.gl;
    let draws = 0;
    for (const key of Object.keys(gl)) if (typeof gl[key] === 'function') gl[key] = () => {};
    gl.isContextLost = () => false;
    gl.drawArrays = () => { draws++; };
    let t = h.now();
    const frames = count => { for (let n = 0; n < count; n++) { t += 1; engine.update(t, 200, 200); engine.draw(true); engine.draw(false); } };
    frames(100);
    const counted = {}, restore = [];
    const spy = (proto, name) => { const raw = proto[name]; proto[name] = function (...args) { counted[name] = (counted[name] ?? 0) + 1; return raw.apply(this, args); }; restore.push(() => { proto[name] = raw; }); };
    spy(WeakSet.prototype, 'add');
    for (const name of ['find', 'every', 'map', 'filter', 'slice', 'concat']) spy(Array.prototype, name);
    for (const name of ['set', 'clear', 'delete']) spy(Map.prototype, name);
    try { draws = 0; frames(50); } finally { for (const undo of restore) undo(); }
    assert.deepEqual(counted, {}, 'nothing built by name');
    assert.equal(draws, 50, 'one draw per frame');
    assert.equal(h.stats().active, 1);
  });
  // Three hosts (review R2 MAJOR-2): the engine and the eye build nothing on the first two; what the real hosts build themselves is their own line, reported and bounded, never hidden behind a stand-in.
  for (const { host: kind, ownBytes } of [{ host: 'stable', ownBytes: 0 }, { host: 'sight', ownBytes: 0 }, { host: 'legacy', ownBytes: 600 }]) behavior(`FX hook performance: a frame adds nothing to the heap, on any kind of anchor, host ${kind}`, async () => {
    const hook = process.execArgv.flatMap((arg, at, all) => (arg === '--import' ? [arg, all[at + 1]] : []));
    const child = spawnSync(process.execPath, [...hook, fileURLToPath(new URL('./odin-fx-hook-heap-probe.mjs', import.meta.url)), kind], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
    const line = /^HEAP (.*)$/m.exec(child.stdout ?? '');
    assert.ok(line, `probe answered: status ${child.status}
${String(child.stderr).slice(-800)}`);
    const seen = JSON.parse(line[1]);
    assert.deepEqual(seen.placed, [1, 1, 1, 1, 1, 1, 1, 1], 'every kind of anchor placed');
    assert.equal(seen.cylinders, 7, 'and really drawn through the eye');
    assert.equal(seen.drawsPerFrame, 8);
    assert.equal(seen.active, 8);
    console.log(`HEAP_HOST ${kind} bytes=${seen.bytes.toFixed(1)} hostBytes=${seen.hostBytes.toFixed(1)}`);
    if (ownBytes) assert.ok(seen.bytes > 0 && seen.bytes < ownBytes, `the old path's own sample is a small object for each entity: ${seen.bytes.toFixed(2)} bytes per frame`);
    else assert.ok(Math.abs(seen.bytes) < 4, `${seen.bytes.toFixed(2)} bytes per frame after ${seen.rounds} rounds`);
  });
}
