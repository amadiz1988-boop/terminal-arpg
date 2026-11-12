// G8L-211 S15: skill events reach eye.effect / eye.stop through the existing combat and sight entries.
// Literals are the Legacy table rows (SkillEffect / SkillUnit, roBrowserLegacy), not values computed by the product.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mountFx, settled } from './lib/odin-fx-fixture.mjs';
import { publicEntryProof } from './lib/odin-skillfx-proof.mjs';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import '../ops/ro-stack/dashboard/odin-ground.js';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/odin-combat-view.mjs';
import { combatSkillHitCues, skillCues } from '../ops/ro-stack/dashboard/odin-skill-cues.mjs';

const counts = h => [0, 1].map(id => h.stats().effects.filter(effect => effect.effectId === id).length);
const ofId = (h, id) => h.stats().effects.filter(effect => effect.effectId === id);

function sceneOf() {
  return createOdinCombatView({
    timeline: { offset: () => 0, subscribe() { return () => {}; } },
    identity: () => ({ charId: 150160, heroId: 10, session: 'skillfx' }),
    now: () => 0,
    hero: { draw() { return false; }, reset() {}, destroy() {} },
    loadMonsters: async () => ({ monsters: {} }),
    loadImage: async () => ({}),
  });
}

function mountWired(t, sight, scene = sceneOf()) {
  const saved = globalThis.roOdinEye;
  globalThis.roOdinEye = { ...saved, mount: options => saved.mount({ ...options, scene, ...(sight ? { sight } : {}) }) };
  let host;
  try { host = mountFx(); } finally { globalThis.roOdinEye = saved; }
  t.after(() => host.cleanup());
  return host;
}

function hitCue(h, patch, facts) {
  return { kind: 'hit', eventId: 'skillfx:hit', entity: 20, damage: 120, t: h.now(), segment: 0, hand: 0,
    facts: { s: 10, t: 20, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 1, dmo: 1, dmg: 120, dmg2: 0, div: 1, ty: 0, skl: 5, lv: 1, ...facts },
    ...patch };
}

function recorder() {
  const calls = [], stops = [];
  let token = 40;
  const eye = {
    effect(id, actor, t, related, last) {
      calls.push({ id, actor, t, related, last });
      return last && last.persistent ? { count: 1, token: ++token } : 1;
    },
    stop(value) { stops.push(value); return 1; },
  };
  return { calls, stops, eye };
}

function prime(scene, eye) {
  assert.equal(scene.presentSkillSight({ entities: [], units: [] }, eye, 0), 0);
}

const pc = (id, extra) => ({ id, kd: id === 20 ? 'mob' : 'pc', action: 'idle', cls: id === 20 ? 1002 : 0, ...extra });

describe('wiring', { concurrency: false }, () => {
test('skillfx bash hit plays hitEffectId on the target once', async t => {
  const h = mountWired(t);
  await settled();
  h.attack({ skl: 5, lv: 1 });
  h.step(1); await settled(); h.step(1);
  assert.deepEqual(counts(h), [0, 8], 'SM_BASH hitEffectId [0,1]: 0 is outside fx scope, 1 is eight 2D layers on the target');
  assert.ok(ofId(h, 1).every(effect => effect.entity === 20));
  assert.equal(ofId(h, 16).length, 0, 'spamSkillMotion is not this package');
  const again = h.cues.find(cue => cue.kind === 'hit');
  h.eye.onCombatCue(again);
  assert.deepEqual(counts(h), [0, 8], 'one event id plays once');
});

test('skillfx a basic hit and an incoming pc hit stay on the old path', async t => {
  const h = mountWired(t);
  await settled();
  h.attack({ ty: 0 });
  h.step(1); await settled(); h.step(1);
  assert.deepEqual(counts(h), [4, 0]);
  const before = h.stats().active;
  h.attack({ s: 20, t: 10, sk: 'mob', tk: 'pc', sc: 1002, tc: 0, ty: 10 });
  h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, before, 'tk pc is not a basic hit');
});

test('skillfx without the combat scene a skill hit still does not become F11', async t => {
  const h = mountFx();
  t.after(() => h.cleanup());
  h.attack({ skl: 5, lv: 1, ty: 10 });
  h.step(1); await settled(); h.step(1);
  assert.equal(h.stats().active, 0);
  assert.equal(h.sounds.length, 0);
  assert.equal(h.diagnoses.filter(row => row[0] === 'frame-error').length, 0, 'no installed skill rows is not a cue fault');
});

test('skillfx hitEffectOnce, first hit, caster hit, unknown id and a missing event id', async t => {
  const h = mountWired(t);
  await settled();
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 0 }));
  assert.equal(h.stats().active, 8);
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 1 }));
  assert.equal(h.stats().active, 16, 'Bash is not hitEffectOnce: the second segment plays');
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 1 }));
  assert.equal(h.stats().active, 16, 'the same segment does not play again');
  const mark = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'fire-0', segment: 0 }, { skl: 17, lv: 5, ty: 8, dmg: 40, div: 3 }));
  const once = h.stats().active - mark;
  assert.ok(once > 0, 'MG_FIREBALL segment 0 plays');
  h.eye.onCombatCue(hitCue(h, { eventId: 'fire-0', segment: 1, damage: 40 }, { skl: 17, lv: 5, ty: 8, dmg: 40, div: 3 }));
  assert.equal(h.stats().active - mark, once, 'hitEffectOnce plays on segment 0 only');
  const beforeFirst = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'first-0', segment: 0 }, { skl: 13 }));
  assert.equal(h.stats().active - beforeFirst, 8, 'skill 13 firstHitEffectId 1; hitEffectId 0 is not drawn');
  h.eye.onCombatCue(hitCue(h, { eventId: 'first-0', segment: 1 }, { skl: 13 }));
  assert.equal(h.stats().active - beforeFirst, 8, 'firstHitEffectId does not play after segment 0');
  const beforeCaster = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'cast-hit', entity: 20 }, { skl: 86, s: 10, t: 20 }));
  assert.equal(h.stats().active, beforeCaster, 'skill 86 hitEffectIdOnCaster 117 is fromSrc, so this engine does not instance it');
  assert.ok(h.sounds.some(sound => sound.wav === 'effect/wizard_waterball_chulung'));
  assert.equal(ofId(h, 116).length, 0, 'before-hit is not spamSkillHit');
  const at = h.stats().active;
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: 'missing' }, { skl: 99999 })));
  assert.equal(h.stats().active, at);
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: undefined }, { skl: 5 })));
  assert.equal(h.stats().active, at);
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { damage: 0 }, { skl: 5, dmg: 0 })));
  assert.equal(h.stats().active, at);
  assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: 'basic-miss', damage: 0 }, { skl: 0, dmg: 0 })));
  assert.equal(h.stats().active, at, 'a zero-damage basic hit does not enter F11');
  const faults = h.diagnoses.length;
  const saved = globalThis.roOdinSkillTables;
  try {
    delete globalThis.roOdinSkillTables;
    assert.doesNotThrow(() => h.eye.onCombatCue(hitCue(h, { eventId: 'late' })));
    assert.equal(h.diagnoses.length, faults, 'a missing table is not a cue fault');
    assert.equal(h.stats().active, at);
  } finally {
    globalThis.roOdinSkillTables = saved;
  }
  h.eye.onCombatCue(hitCue(h, { eventId: 'late' }));
  assert.equal(h.stats().active - at, 8, 'the hit was not remembered before the table loaded');
  assert.deepEqual(combatSkillHitCues(null, 120), []);
  assert.deepEqual(combatSkillHitCues({ skl: 5, s: 10, t: 20, ty: 0, lv: 1 }, 0), []);
  const heard = h.sounds.length;
  h.eye.onCombatCue(hitCue(h, { eventId: 'off-map', entity: 999 }, { skl: 86, s: 20, t: 999 }));
  assert.ok(h.sounds.length > heard, 'hitEffectIdOnCaster still sounds from the caster when the target cannot be projected');
});

test('skillfx use, cast, ground and unit go through presentSkillSight once', () => {
  const scene = sceneOf();
  const rec = recorder();
  prime(scene, rec.eye);
  const row = pc(10);
  const view = { entities: [row, pc(20)], units: [] };
  row.use = { e: 'use', s: 10, t: 20, sk: 57, ok: 0 };
  assert.equal(scene.presentSkillSight(view, rec.eye, 1000), 2);
  assert.deepEqual(rec.calls.map(call => [call.id, call.actor, call.last]), [[70, 20, null], [144, 10, null]]);
  assert.equal(scene.presentSkillSight(view, rec.eye, 1016), 0, 'the same use object does not play again');
  row.use = null;
  assert.doesNotThrow(() => scene.presentSkillSight(view, rec.eye, 1032));
  assert.equal(rec.calls.length, 2);

  const cast = sceneOf();
  const castRec = recorder();
  prime(cast, castRec.eye);
  const caster = pc(10, { cast: { e: 'cast', s: 10, sk: 271, ms: 0 } });
  assert.equal(cast.presentSkillSight({ entities: [caster], units: [] }, castRec.eye, 5), 1);
  assert.deepEqual(castRec.calls.map(call => [call.id, call.actor]), [[12, 10]]);
  assert.equal(cast.presentSkillSight({ entities: [caster], units: [] }, castRec.eye, 6), 0);

  const ground = sceneOf();
  const groundRec = recorder();
  prime(ground, groundRec.eye);
  const cell = pc(10, { gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 40, y: 41 } });
  assert.equal(ground.presentSkillSight({ entities: [cell], units: [] }, groundRec.eye, 7), 1);
  assert.deepEqual(groundRec.calls[0], { id: 30, actor: 10, t: 7, related: false, last: { position: { x: 40, y: 41 } } });
  const origin = pc(10, { gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 0, y: 0 } });
  const originRec = recorder();
  const originScene = sceneOf();
  prime(originScene, originRec.eye);
  assert.equal(originScene.presentSkillSight({ entities: [origin], units: [] }, originRec.eye, 8), 1);
  assert.deepEqual(originRec.calls[0].last, { position: { x: 0, y: 0 } });
  const half = pc(10, { gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 40 } });
  const halfRec = recorder();
  const halfScene = sceneOf();
  prime(halfScene, halfRec.eye);
  halfScene.presentSkillSight({ entities: [half], units: [] }, halfRec.eye, 9);
  assert.equal(halfRec.calls[0].last, null, 'one finite axis is not a cell');

  const unit = { e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 };
  const units = sceneOf();
  const unitRec = recorder();
  const board = { entities: [], units: [unit] };
  assert.equal(units.presentSkillSight(board, unitRec.eye, 10), 1);
  assert.equal(unitRec.calls[0].id, 25);
  assert.equal(unitRec.calls[0].actor, 50);
  assert.equal(unitRec.calls[0].last.persistent, true);
  assert.deepEqual(unitRec.calls[0].last.position, { x: 3, y: 4 });
  assert.equal(units.presentSkillSight(board, unitRec.eye, 11), 0);
  assert.deepEqual(unitRec.stops, []);
  board.units = [];
  assert.equal(units.presentSkillSight(board, unitRec.eye, 12), 0);
  assert.deepEqual(unitRec.stops, [41]);
  assert.equal(units.presentSkillSight(board, unitRec.eye, 13), 0);
  assert.deepEqual(unitRec.stops, [41], 'a gone unit stops once');

  const hidden = sceneOf();
  const hiddenRec = recorder();
  const trap = { e: 'unit', id: 51, x: 1, y: 1, kind: 126, src: 10, lv: 1 };
  assert.equal(hidden.presentSkillSight({ entities: [], units: [trap] }, hiddenRec.eye, 14), 0, 'kind 126 effect 315 is outside fx scope');
  assert.equal(hiddenRec.calls.length, 0);

  const unknown = sceneOf();
  const unknownRec = recorder();
  prime(unknown, unknownRec.eye);
  const who = pc(10, { use: { e: 'use', s: 10, t: 20, sk: 99999, ok: 0 } });
  assert.doesNotThrow(() => unknown.presentSkillSight({ entities: [who, pc(20)], units: [] }, unknownRec.eye, 15));
  assert.equal(unknownRec.calls.length, 0);
});

test('skillfx a sight event waits until the skill table is loaded', () => {
  const saved = globalThis.roOdinSkillTables;
  const scene = sceneOf();
  const rec = recorder();
  prime(scene, rec.eye);
  const row = pc(10, { use: { e: 'use', s: 10, t: 20, sk: 57, ok: 0 } });
  const view = { entities: [row, pc(20)], units: [] };
  try {
    delete globalThis.roOdinSkillTables;
    assert.equal(scene.presentSkillSight(view, rec.eye, 1), 0);
    assert.equal(rec.calls.length, 0);
  } finally {
    globalThis.roOdinSkillTables = saved;
  }
  assert.equal(scene.presentSkillSight(view, rec.eye, 2), 2, 'the event was not consumed while the table was missing');
});

test('skillfx an open eye does not spend its hold while the skill table is missing', () => {
  const saved = globalThis.roOdinSkillTables;
  const scene = sceneOf();
  const rec = recorder();
  const row = pc(10, { cast: { e: 'cast', s: 10, sk: 271, ms: 0 } });
  const view = { entities: [row], units: [] };
  try {
    delete globalThis.roOdinSkillTables;
    assert.equal(scene.presentSkillSight(view, rec.eye, 1), 0);
    assert.equal(rec.calls.length, 0);
  } finally {
    globalThis.roOdinSkillTables = saved;
  }
  assert.equal(scene.presentSkillSight(view, rec.eye, 2), 0, 'the cast stored at open is noted once the table arrives');
  assert.equal(rec.calls.length, 0);
  row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  assert.equal(scene.presentSkillSight(view, rec.eye, 3), 1, 'a cast that arrives after the table loaded plays once');
});

test('skillfx a missing view, entity list, unit list, or effect function does not throw', () => {
  const scene = sceneOf();
  const rec = recorder();
  prime(scene, rec.eye);
  assert.equal(scene.presentSkillSight(null, rec.eye, 1), 0);
  assert.equal(scene.presentSkillSight(undefined, rec.eye, 1), 0);
  assert.doesNotThrow(() => scene.presentSkillSight({ units: [] }, rec.eye, 1));
  assert.equal(scene.presentSkillSight({ units: [] }, rec.eye, 1), 0);
  assert.doesNotThrow(() => scene.presentSkillSight({ entities: [] }, rec.eye, 1));
  assert.equal(scene.presentSkillSight({ entities: [] }, rec.eye, 1), 0);
  assert.equal(scene.presentSkillSight({ entities: [], units: [] }, {}, 1), 0);
  const bare = { stop() { return 0; } };
  const cast = { entities: [pc(10, { cast: { e: 'cast', s: 10, sk: 271, ms: 0 } })], units: [] };
  assert.doesNotThrow(() => scene.presentSkillSight(cast, bare, 4));
  assert.equal(scene.presentSkillSight(cast, bare, 4), 0, 'an eye without effect() plays nothing');
});

test('skillfx the same unit id with a new object stops the previous effect', () => {
  const scene = sceneOf();
  const rec = recorder();
  prime(scene, rec.eye);
  const board = { entities: [], units: [{ e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 }] };
  assert.equal(scene.presentSkillSight(board, rec.eye, 1), 1);
  board.units = [{ e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 }];
  assert.equal(scene.presentSkillSight(board, rec.eye, 2), 1);
  assert.deepEqual(rec.stops, [41], 'EffectManager.js:902 removes the uid before the new zone');
  assert.equal(scene.presentSkillSight(board, rec.eye, 3), 0);
});

test('skillfx the first present notes a stored cast and still creates a skill unit', () => {
  const scene = sceneOf();
  const rec = recorder();
  const row = pc(10, {
    cast: { e: 'cast', s: 10, sk: 271, ms: 0 },
    use: { e: 'use', s: 10, t: 20, sk: 57, ok: 0 },
    gnd: { e: 'gnd', s: 10, sk: 21, lv: 1, x: 1, y: 2 },
  });
  const unit = { e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 };
  const view = { entities: [row, pc(20)], units: [unit] };
  assert.equal(scene.presentSkillSight(view, rec.eye, 1), 1, 'unit enters view; cast, use and ground already stored are not played');
  assert.equal(rec.calls.length, 1);
  assert.equal(rec.calls[0].id, 25);
  assert.equal(scene.presentSkillSight(view, rec.eye, 1.5), 0, 'the same stored cast is not played on the next frame');
  row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  assert.equal(scene.presentSkillSight(view, rec.eye, 2), 1);
  assert.equal(rec.calls.at(-1).id, 12);
  row.use = { e: 'use', s: 10, t: 20, sk: 57, ok: 0 };
  assert.equal(scene.presentSkillSight(view, rec.eye, 3), 2);
  row.gnd = { e: 'gnd', s: 10, sk: 21, lv: 1, x: 4, y: 5 };
  assert.equal(scene.presentSkillSight(view, rec.eye, 4), 1);
  scene.setActive(true);
  const again = recorder();
  row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  assert.equal(scene.presentSkillSight({ entities: [row], units: [] }, again.eye, 5), 0, 'reset notes the cast already in the store');
  row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  assert.equal(scene.presentSkillSight({ entities: [row], units: [] }, again.eye, 6), 1);
});

test('skillfx the open eye notes a stored cast, plays a later one, and reads sight once a frame', async t => {
  const standing = { ...pc(10), x: 100, y: 100, cast: { e: 'cast', s: 10, sk: 271, ms: 0 } };
  const unit = { e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 };
  let view = { map: 'prt_fild08', selfId: 10, entities: [standing], units: [unit] };
  const reads = [];
  const scene = sceneOf();
  const presents = [];
  const realPresent = scene.presentSkillSight.bind(scene);
  scene.presentSkillSight = (seen, eye, tick) => { presents.push(seen); return realPresent(seen, eye, tick); };
  const h = mountWired(t, tick => { reads.push(tick); return view; }, scene);
  await settled();
  assert.equal(presents.length, 0, 'the opening step has no map name yet, so it does not present');
  assert.equal(reads.length, 0, 'that step does not read sight');
  h.step(20);
  assert.equal(presents.length, 0, 'the scene is installed and the eye is open, but this frame has no snapshot so it does not present');
  assert.equal(reads.length, 0, 'a frame with no map name does not read sight');
  h.eye.projectDamage(20, [0, 0, 0]);
  const armed = reads.length;
  assert.equal(armed, 1, 'one query reads the lane and learns the map');
  assert.equal(presents.length, 0, 'a query is not the frame that presents');
  h.step(20);
  assert.equal(reads.length, armed + 1, 'the frame reads sight once');
  assert.equal(presents.length, 1);
  assert.equal(presents[0], view, 'present gets the snapshot that read returned');
  assert.equal(h.sounds.filter(sound => sound.wav === 'effect/ef_beginspell').length, 0, 'the cast already in the store is not played');
  assert.ok(h.stats().effects.some(effect => effect.effectId === 25), 'the skill unit is created when it enters view');
  view = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100, cast: { e: 'cast', s: 10, sk: 271, ms: 0 } }], units: [unit] };
  h.step(20);
  assert.equal(reads.length, armed + 2, 'the next frame adds one sight read');
  assert.equal(h.sounds.filter(sound => sound.wav === 'effect/ef_beginspell').length, 1, 'a cast that arrives after the eye opened plays once');
  const heard = h.sounds.length;
  h.step(20);
  assert.equal(reads.length, armed + 3, 'each frame still adds one sight read');
  assert.equal(h.sounds.length, heard, 'the same cast object does not play again');
});

test('skillfx a throwing sight or a throwing present does not stop the frame', async t => {
  let boom = false;
  const view = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }], units: [] };
  const h = mountWired(t, () => { if (boom) throw new Error('sight down'); return view; });
  await settled();
  h.eye.projectDamage(20, [0, 0, 0]);
  boom = true;
  assert.doesNotThrow(() => h.step(20));
  assert.ok(h.eye.state().frames > 1);
  const scene = sceneOf();
  scene.presentSkillSight = () => { throw new Error('present down'); };
  const quiet = mountWired(t, () => view, scene);
  await settled();
  quiet.eye.projectDamage(20, [0, 0, 0]);
  const beforeFault = quiet.diagnoses.length;
  assert.doesNotThrow(() => quiet.step(20));
  assert.ok(quiet.eye.state().frames > 1);
  assert.ok(quiet.diagnoses.slice(beforeFault).some(row => row[0] === 'frame-error'), 'a present that throws is reported');
});

test('skillfx a skill hit keeps the cue tick and is related when the hero is in it', async t => {
  const h = mountWired(t);
  await settled();
  const tick = h.now() + 50000;
  h.eye.onCombatCue(hitCue(h, { eventId: 'tick-hit', t: tick }));
  const hits = ofId(h, 1);
  assert.ok(hits.length > 0);
  assert.ok(hits.every(effect => effect.start >= tick), 'spamSkillHit uses this hit\'s start tick');
  assert.ok(hits.every(effect => effect.relatedToSelf === true));
});

test('skillfx the eye stop for a skill unit returns 0 when the engine returns nothing', async t => {
  const saved = globalThis.roOdinFxEngine;
  globalThis.roOdinFxEngine = Object.freeze({ ...saved, create(options) {
    const engine = saved.create(options);
    engine.stop = () => undefined;
    return engine;
  } });
  t.after(() => { globalThis.roOdinFxEngine = saved; });
  let sink = null;
  const scene = sceneOf();
  const real = scene.presentSkillSight.bind(scene);
  scene.presentSkillSight = (view, eye, tick) => { sink = eye; return real(view, eye, tick); };
  const view = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }], units: [] };
  const h = mountWired(t, () => view, scene);
  await settled();
  h.eye.projectDamage(20, [0, 0, 0]);
  h.step(20);
  assert.ok(sink);
  assert.equal(sink.stop(1), 0);
});

test('skillfx a null tick on the skill sink still places the effect', async t => {
  let sink = null;
  const scene = sceneOf();
  scene.presentSkillSight = (view, eye) => { sink = eye; return 0; };
  const view = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }, { ...pc(20), x: 101, y: 101 }], units: [] };
  const h = mountWired(t, () => view, scene);
  await settled();
  h.eye.projectDamage(20, [0, 0, 0]);
  h.step(20);
  assert.ok(sink);
  assert.ok(sink.effect(1, 20, null, false) > 0);
  assert.ok(ofId(h, 1).every(effect => Number.isFinite(effect.start)));
});

function countEffect(h, id) { return h.stats().effects.filter(effect => effect.effectId === id).length; }

test('skillfx an identity change keeps one unit effect, skips the stored cast, and plays a later use', async t => {
  let who = { charId: 150160, heroId: 10, session: 'a' };
  const scene = createOdinCombatView({
    timeline: { offset: () => 0, subscribe() { return () => {}; } },
    identity: () => who, now: () => 0,
    hero: { draw() { return false; }, reset() {}, destroy() {} },
    loadMonsters: async () => ({ monsters: {} }), loadImage: async () => ({}),
  });
  const unit = { e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 };
  const self = { ...pc(10), x: 100, y: 100 };
  let view = { map: 'prt_fild08', selfId: 10, entities: [self], units: [unit] };
  const h = mountWired(t, () => view, scene);
  await settled();
  h.eye.projectDamage(20, [0, 0, 0]);
  h.step(20);
  const once = countEffect(h, 25);
  assert.ok(once > 0, 'the unit in view is created');
  who = { charId: 150161, heroId: 11, session: 'b' };
  const other = { ...pc(11), x: 100, y: 100, cast: { e: 'cast', s: 11, sk: 271, ms: 0 } };
  view = { map: 'prt_fild08', selfId: 11, entities: [other], units: [unit] };
  h.step(20);
  assert.equal(countEffect(h, 25), once, 'reset leaves one set for the unit still in view');
  assert.equal(h.sounds.filter(sound => sound.wav === 'effect/ef_beginspell').length, 0, 'the cast already in the new store is not played');
  other.use = { e: 'use', s: 11, t: 11, sk: 57, ok: 0 };
  h.step(20);
  assert.ok(countEffect(h, 70) > 0, 'a use that arrives after the switch plays once');
  view = { map: 'prt_fild08', selfId: 11, entities: [other], units: [] };
  h.step(20);
  assert.equal(countEffect(h, 25), 0, 'the unit that left view leaves no effect');
});

test('skillfx a null snapshot or a view without lists is not a frame error', async t => {
  let view = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }], units: [] };
  const h = mountWired(t, () => view);
  await settled();
  h.eye.projectDamage(20, [0, 0, 0]);
  h.step(20);
  const faults = () => h.diagnoses.filter(row => row[0] === 'frame-error').length;
  const before = faults();
  view = { map: 'prt_fild08' };
  h.step(20);
  view = null;
  h.step(20);
  assert.equal(faults(), before);
  assert.ok(h.eye.state().frames > 2);
});

const CHILD = process.env.ODIN_SKILLFX_MUTANT_CHILD === '1';
const CUES = 'odin-skill-cues.mjs';
const ENGINE = 'odin-fx-engine.mjs';
const SIGHT = 'odin-sight-view.mjs';
const EYE = 'odin-eye.js';
const COMBAT = 'odin-combat-view.mjs';
// Each changed decision: delete the line, and change the comparison. The public tests above are what kills them.
const MUTANTS = [
  ['hit slots dropped', CUES, `    if (cue.slot !== 'hitEffectId' && cue.slot !== 'hitEffectIdOnCaster' && cue.slot !== 'firstHitEffectId') continue;\n`, ``],
  ['hit slots inverted', CUES, `cue.slot !== 'hitEffectId'`, `cue.slot === 'hitEffectId'`],
  ['first hit later segments kept', CUES, `    if (cue.slot === 'firstHitEffectId' && segment > 0) continue;\n`, ``],
  ['first hit also skipped on segment 0', CUES, `cue.slot === 'firstHitEffectId' && segment > 0`, `cue.slot === 'firstHitEffectId' && segment >= 0`],
  ['hitEffectOnce ignored', CUES, `  if (segment > 0 && entry && entry.hitEffectOnce) return [];\n`, ``],
  ['every later segment skipped', CUES, `segment > 0 && entry && entry.hitEffectOnce`, `segment > 0`],
  ['hitEffectOnce includes segment 0', CUES, `segment > 0 && entry && entry.hitEffectOnce`, `segment >= 0 && entry && entry.hitEffectOnce`],
  ['missing table still builds rows', CUES, `  if (!tables) return null;\n`, ``],
  ['skill row gates dropped', CUES, `  if (!facts || !(facts.skl > 0) || !(damage > 0)) return [];\n`, ``],
  ['skill id gate inverted', CUES, `!(facts.skl > 0)`, `facts.skl > 0`],
  ['damage gate inverted', CUES, `!(damage > 0)`, `damage > 0`],
  ['undrawable hit rows kept', CUES, `    if (!cue.draw) continue;\n`, ``],
  ['hit actor is always the caster', ENGINE, `const actor = row.on === 'target' ? cue.entity : f.s;`, `const actor = f.s;`],
  ['hit actor is always the target', ENGINE, `const actor = row.on === 'target' ? cue.entity : f.s;`, `const actor = cue.entity;`],
  ['skill hit call removed', ENGINE, `      if (f.skl > 0) { playSkillHit(cue, f); return; }\n`, ``],
  ['skill hit gate inverted', ENGINE, `if (f.skl > 0) { playSkillHit(cue, f); return; }`, `if (!(f.skl > 0)) { playSkillHit(cue, f); return; }`],
  ['basic-hit mob gate removed', ENGINE, `      if (f.tk !== 'mob') return;\n`, ``],
  ['basic-hit mob gate inverted', ENGINE, `if (f.tk !== 'mob') return;`, `if (f.tk === 'mob') return;`],
  ['zero damage still enters onCue', ENGINE, `if (!enabled() || cue.kind !== 'hit' || !f || !(cue.damage > 0)) return;`, `if (!enabled() || cue.kind !== 'hit' || !f) return;`],
  ['skill hit plays with no event id', ENGINE, `      if (rows == null) return;\n      if (cue.eventId === undefined || cue.eventId === null) return;\n`, `      if (rows == null) return;\n`],
  ['skill hit remembers nothing', ENGINE, `      if (!remember(events, cue.eventId + '|' + (cue.segment ?? 0) + '|sk')) return;\n`, ``],
  ['unloaded table is remembered', ENGINE, `      if (rows == null) return;\n`, ``],
  ['ground position dropped', SIGHT, `      if (positioned) last.position = { x: cue.x, y: cue.y };\n`, ``],
  ['ground position inverted', SIGHT, `if (positioned) last.position = { x: cue.x, y: cue.y };`, `if (!positioned) last.position = { x: cue.x, y: cue.y };`],
  ['one axis is enough for a cell', SIGHT, `Number.isFinite(cue.x) && Number.isFinite(cue.y)`, `Number.isFinite(cue.x) || Number.isFinite(cue.y)`],
  ['position object requires both flags', SIGHT, `if (positioned || cue.persistent)`, `if (positioned && cue.persistent)`],
  ['undrawable sight rows kept', SIGHT, `    if (!cue.draw) return 0;\n`, ``],
  ['motion effect is drawn', SIGHT, `    if (cue.slot === 'motionEffect') return 0;\n`, ``],
  ['non-effect cues are sent to the eye', SIGHT, `    if (kind !== 'effect' && kind !== 'ring' && kind !== 'lockon' && kind !== 'groundSample' && kind !== 'groundUnit') return 0;\n`, ``],
  ['persistent flag dropped', SIGHT, `      if (cue.persistent) last.persistent = true;\n`, ``],
  ['unit stop removed', SIGHT, `    for (let i = 0; i < tokens.length; i++) if (typeof eye.stop === 'function') eye.stop(tokens[i]);\n`, ``],
  ['unit stop inverted', SIGHT, `typeof eye.stop === 'function'`, `typeof eye.stop !== 'function'`],
  ['living units are stopped', SIGHT, `if (rec.gen !== unitGen) deadIds.push(id);`, `if (rec.gen === unitGen) deadIds.push(id);`],
  ['gone units are not collected', SIGHT, `  function collectDead(rec, id) { if (rec.gen !== unitGen) deadIds.push(id); }\n`, `  function collectDead() {}\n`],
  ['unit end pass removed', SIGHT, `      if (unitSeen.size) endUnits(eye);\n`, ``],
  ['seen event plays every frame', SIGHT, `    if (prev === next || (prev === undefined && next === null)) return 0;\n`, ``],
  ['new event is treated as already seen', SIGHT, `prev === next || (prev === undefined && next === null)`, `prev !== next || (prev === undefined && next === null)`],
  ['cleared event is played', SIGHT, `    if (!next) return 0;\n`, ``],
  ['table-less frame consumes the event', SIGHT, `      if (!globalThis.roOdinSkillTables) return 0;\n`, ``],
  ['open frame replays a stored cast', SIGHT, `        if (holding) {\n          note(castSeen, row.id, row.cast);\n          note(useSeen, row.id, row.use);\n          note(gndSeen, row.id, row.gnd);\n        } else {\n          calls += watch(castSeen, row.id, row.cast, view, eye, t);\n          calls += watch(useSeen, row.id, row.use, view, eye, t);\n          calls += watch(gndSeen, row.id, row.gnd, view, eye, t);\n        }`, `          calls += watch(castSeen, row.id, row.cast, view, eye, t);\n          calls += watch(useSeen, row.id, row.use, view, eye, t);\n          calls += watch(gndSeen, row.id, row.gnd, view, eye, t);`],
  ['open frame hold inverted', SIGHT, `        if (holding) {`, `        if (!holding) {`],
  ['open frame never releases', SIGHT, `      if (holding) holdSkills = false;\n`, ``],
  ['open frame release inverted', SIGHT, `if (holding) holdSkills = false`, `if (!holding) holdSkills = false`],
  ['reset replays a stored cast', SIGHT, `    holdSkills = true;\n    slots.length = 0; present = null;`, `    slots.length = 0; present = null;`],
  ['frame no longer presents skills', EYE, `        try { scene.presentSkillSight(sightSnap, skillSink, t); }\n        catch (error) { if (fx) fxFault(fx.cueFailed, error); }\n`, ``],
  ['a throwing present aborts the frame', EYE, `        try { scene.presentSkillSight(sightSnap, skillSink, t); }\n        catch (error) { if (fx) fxFault(fx.cueFailed, error); }`, `        scene.presentSkillSight(sightSnap, skillSink, t);`],
  ['frame presents without a snapshot', EYE, `if (st.opened && scene && sightGen === st.sightAt)`, `if (st.opened && scene)`],
  ['frame presents on the wrong tick', EYE, `sightGen === st.sightAt`, `sightGen !== st.sightAt`],
  ['sight reader ignores the supplied sight', EYE, `    if (suppliedSight) options.sight = takenSight;\n`, ``],
  ['sight reader wraps a missing sight', EYE, `if (suppliedSight) options.sight = takenSight`, `if (!suppliedSight) options.sight = takenSight`],
  ['sight snapshot is not kept', EYE, `      sightGen = tick;\n      sightSnap = view;\n`, ``],
  ['combat view drops the sight call', COMBAT, `    return world.presentSkillSight(view, eye, t);\n`, `    return 0;\n`],
  ['scene does not install skill hits', EYE, `      if (typeof value?.skillHitCues === 'function') fx?.setSkillHits(value.skillHitCues);\n`, ``],
  ['R01 present guard removed', SIGHT, `      if (!view || !eye || typeof eye.effect !== 'function') return 0;\n`, ``],
  ['R02 present guard: no view check', SIGHT, `if (!view || !eye || typeof eye.effect !== 'function') return 0;`, `if (!eye || typeof eye.effect !== 'function') return 0;`],
  ['R03 present guard: no effect-type check', SIGHT, `if (!view || !eye || typeof eye.effect !== 'function') return 0;`, `if (!view || !eye) return 0;`],
  ['R04 hold released before the table check', SIGHT, `      if (!globalThis.roOdinSkillTables) return 0;\n      let calls = 0;\n      const holding = holdSkills;\n      if (holding) holdSkills = false;\n`, `      const holding = holdSkills;\n      if (holding) holdSkills = false;\n      if (!globalThis.roOdinSkillTables) return 0;\n      let calls = 0;\n`],
  ['R05 entities guard removed', SIGHT, `      if (entities) for (let i = 0; i < entities.length; i++) {`, `      for (let i = 0; i < entities.length; i++) {`],
  ['R06 units guard removed', SIGHT, `      if (units) for (let i = 0; i < units.length; i++) calls += watchUnit(units[i], view, eye, t);`, `      for (let i = 0; i < units.length; i++) calls += watchUnit(units[i], view, eye, t);`],
  ['R07 end pass runs with no unit seen', SIGHT, `      if (unitSeen.size) endUnits(eye);`, `      endUnits(eye);`],
  ['R08 watch keeps an event with no e', SIGHT, `    const next = event && event.e ? event : null;`, `    const next = event ? event : null;`],
  ['R09 watch prev ignores map.has', SIGHT, `    const prev = map.has(id) ? map.get(id) : undefined;`, `    const prev = map.get(id) ?? null;`],
  ['R10 note keeps an event with no e', SIGHT, `    map.set(id, event && event.e ? event : null);`, `    map.set(id, event);`],
  ['R11 note removed', SIGHT, `    map.set(id, event && event.e ? event : null);\n`, ``],
  ['R12 same unit object loses its generation', SIGHT, `if (rec && rec.event === event) { rec.gen = unitGen; return 0; }`, `if (rec && rec.event === event) { return 0; }`],
  ['R13 same unit object replays', SIGHT, `    if (rec && rec.event === event) { rec.gen = unitGen; return 0; }\n`, ``],
  ['R14 replaced unit keeps old effects', SIGHT, `    if (rec) stopHeld(eye, rec);\n`, ``],
  ['R15 persistent tokens not kept', SIGHT, `      if (tokens && cue.persistent && placed && placed.token) tokens.push(placed.token);\n`, ``],
  ['R16 token kept without persistent', SIGHT, `if (tokens && cue.persistent && placed && placed.token)`, `if (tokens && placed && placed.token)`],
  ['R17 sight cue count ignored', SIGHT, `    const times = cue.count > 0 ? cue.count : 1;`, `    const times = 1;`],
  ['R18 entity context always null', SIGHT, `      if (row.id === id) return { kd: row.kd, action: row.action, cls: row.cls };`, `      if (false) return null;`],
  ['R19 entity context no entities guard', SIGHT, `    if (!entities) return null;\n    for (let i = 0; i < entities.length; i++) {\n      const row = entities[i];\n      if (row.id === id)`, `    for (let i = 0; i < entities.length; i++) {\n      const row = entities[i];\n      if (row.id === id)`],
  ['R20 forget keeps seen maps', SIGHT, `    castSeen.clear(); useSeen.clear(); gndSeen.clear(); unitSeen.clear(); deadIds.length = 0;\n`, ``],
  ['R21 skill hit without installed rows throws', ENGINE, `      if (typeof skillHits !== 'function') return;\n`, ``],
  ['R22 setSkillHits keeps a non-function', ENGINE, `skillHits = typeof fn === 'function' ? fn : null;`, `skillHits = fn;`],
  ['R23 skill hit start ignores cue.t', ENGINE, `      const start = Number.isFinite(cue.t) ? cue.t : now(), related = f.s === selfId() || f.t === selfId();\n      for (let i = 0; i < rows.length; i++) {`, `      const start = now(), related = f.s === selfId() || f.t === selfId();\n      for (let i = 0; i < rows.length; i++) {`],
  ['R24 skill hit never related to self', ENGINE, `      const start = Number.isFinite(cue.t) ? cue.t : now(), related = f.s === selfId() || f.t === selfId();\n      for (let i = 0; i < rows.length; i++) {`, `      const start = Number.isFinite(cue.t) ? cue.t : now(), related = false;\n      for (let i = 0; i < rows.length; i++) {`],
  ['R25 skill hit row count ignored', ENGINE, `        for (let n = 0; n < row.count; n++) spawn(row.effectId, actor, start, related);`, `        spawn(row.effectId, actor, start, related);`],
  ['R26 hit rows count ignored (cues)', CUES, `    rows.push({ effectId: cue.effectId, on: cue.on, count: cue.count > 0 ? cue.count : 1 });`, `    rows.push({ effectId: cue.effectId, on: cue.on, count: 1 });`],
  ['R27 hit table lookup without hasOwn', CUES, `  const entry = Object.hasOwn(tables.effects, skillId) ? tables.effects[skillId] : null;`, `  const entry = tables.effects[skillId];`],
  ['R28 eye installs skill hits without type check', EYE, `      if (typeof value?.skillHitCues === 'function') fx?.setSkillHits(value.skillHitCues);`, `      fx?.setSkillHits(value?.skillHitCues);`],
  ['R29 sink tick ignores now() fallback', EYE, `placeEffect(fx, id, entity, tick ?? now(), related, last)`, `placeEffect(fx, id, entity, tick, related, last)`],
  ['R30 sink stop returns undefined', EYE, `stop: token => fx?.stop(token) ?? 0 };`, `stop: token => fx?.stop(token) };`],
  ['R31 sink stop removed', EYE, `stop: token => fx?.stop(token) ?? 0 };`, `stop: undefined };`],
  ['R32 present while closed', EYE, `if (st.opened && scene && sightGen === st.sightAt)`, `if (scene && sightGen === st.sightAt)`],
  ['R33 present fault not reported', EYE, `        catch (error) { if (fx) fxFault(fx.cueFailed, error); }`, `        catch (error) { }`],
  ['R34 skill hit cues forwarded empty', COMBAT, `skillHitCues:combatSkillHitCues,`, `skillHitCues:() => [],`],
];

test('skillfx motion entry proof', { skip: process.env.ODIN_SKILLFX_PROOF !== '1' }, t => publicEntryProof(t, {
  sceneOf, recorder, prime, pc, mountWired, settled, hitCue, combatSkillHitCues, skillCues,
}));

function entryProof(file, root, spec) {
  const hook = new URL('./fixtures/odin-skillfx-mutation-hook.mjs', import.meta.url).href;
  function run(mutant) {
    const env = { ...process.env, ODIN_SKILLFX_PROOF: '1', ODIN_SKILLFX_MUTANT_CHILD: '1' };
    delete env.NODE_TEST_CONTEXT;
    const args = ['--max-old-space-size=1024', '--test', '--test-isolation=none', '--test-name-pattern', 'motion entry proof', '--test-timeout=180000', file];
    if (mutant) {
      env.ODIN_SKILLFX_MUTANT = JSON.stringify([spec.file, spec.anchor, spec.replacement]);
      args.splice(1, 0, '--import', hook);
    }
    return spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 240000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  }
  const plain = run(false);
  const changed = run(true);
  const take = (result) => (result.stdout ?? '').split('\n').find(line => line.startsWith('PROOF_JSON '))?.slice('PROOF_JSON '.length) ?? '';
  const left = take(plain);
  const right = take(changed);
  const applied = `${changed.stdout ?? ''}\n${changed.stderr ?? ''}`.includes('MUTATION_APPLIED');
  const same = applied && left.length > 0 && left === right;
  return {
    same, status: changed.status,
    detail: same ? '' : `applied=${applied} plain=${plain.status} changed=${changed.status} ${(changed.stderr ?? '').slice(-300)} ${right.slice(0, 240)}`,
    body: [
      spec.title,
      'Public presentSkillSight(view, eye, t), onCombatCue(cue), combatSkillHitCues(facts, damage, segment), and the eye frame while open and closed.',
      'Inputs include null and undefined. The two runs printed the same JSON.',
      left,
    ].join('\n') + '\n',
  };
}

const EQUIVALENT = new Set([
  'motion effect is drawn',
  'R07 end pass runs with no unit seen',
  'R08 watch keeps an event with no e',
  'R09 watch prev ignores map.has',
  'R10 note keeps an event with no e',
  'R16 token kept without persistent',
  'R17 sight cue count ignored',
  'R19 entity context no entities guard',
  'R22 setSkillHits keeps a non-function',
  'R25 skill hit row count ignored',
  'R26 hit rows count ignored (cues)',
  'R27 hit table lookup without hasOwn',
  'R28 eye installs skill hits without type check',
  'R32 present while closed',
]);
function writeEvidence(name, body) {
  const dir = process.env.ODIN_SKILLFX_EVIDENCE_DIR;
  console.log(`EVIDENCE ${name} bytes=${Buffer.byteLength(body)} dir=${dir ? 'set' : 'unset'}`);
  if (!dir) return;
  writeFileSync(join(dir, name), body, 'utf8');
}
function runMutant(file, hook, entry) {
  const [name, target, anchor, replacement] = entry;
  const env = { ...process.env, ODIN_SKILLFX_MUTANT: JSON.stringify([target, anchor, replacement]), ODIN_SKILLFX_MUTANT_CHILD: '1' };
  delete env.NODE_TEST_CONTEXT;
  delete env.ODIN_SKILLFX_PROOF;
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', hook, '--test', '--test-isolation=none', '--test-timeout=60000', file], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), env, windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    const timer = setTimeout(() => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }, 120000);
    child.on('close', status => {
      clearTimeout(timer);
      const tool = out.includes('MUTATION_TOOL_ERROR') || !out.includes('MUTATION_APPLIED');
      const dead = !tool && status !== 0;
      const line = `${tool ? 'TOOL' : EQUIVALENT.has(name) ? 'EQUIVALENT' : dead ? 'KILLED' : 'SURVIVED'} ${status} ${name}`;
      console.log(line);
      resolve({ name, status, tool, dead, tail: out.slice(-500) });
    });
  });
}
if (!CHILD) test('mutant catalog kills every changed decision', { timeout: 1800000 }, async () => {
  const hook = new URL('./fixtures/odin-skillfx-mutation-hook.mjs', import.meta.url).href;
  const file = fileURLToPath(import.meta.url);
  const killed = [];
  const survived = [];
  const equivalent = [];
  const queue = [...MUTANTS];
  async function worker() {
    while (queue.length) {
      const item = await runMutant(file, hook, queue.shift());
      if (EQUIVALENT.has(item.name)) {
        if (item.dead || item.tool) survived.push(item);
      } else if (item.dead) killed.push(item.name);
      else survived.push(item);
    }
  }
  await Promise.all([worker(), worker()]);
  const sha = spawnSync('git', ['rev-parse', '--short=9', 'HEAD'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', windowsHide: true,
  }).stdout.trim();
  const root = fileURLToPath(new URL('..', import.meta.url));
  const motionAnchor = `    if (cue.slot === 'motionEffect') return 0;\n`;
  for (const name of EQUIVALENT) {
    const row = MUTANTS.find(item => item[0] === name);
    const spec = row
      ? { file: row[1], anchor: row[2], replacement: row[3], title: `${name}. Public entries compared with and without the change.` }
      : { file: SIGHT, anchor: motionAnchor, replacement: '', title: 'motionEffect skip removed versus kept.' };
    const proof = entryProof(file, root, spec);
    const proofName = `equiv-${name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()}-${sha}.log`;
    if (!proof.same) survived.push({ name, status: proof.status, tail: proof.detail });
    else equivalent.push(name);
    writeEvidence(proofName, proof.body);
  }
  const log = [
    ...killed.map(name => `KILLED ${name}`),
    ...equivalent.map(name => `EQUIVALENT ${name}; public entries in equiv-*-${sha}.log`),
    ...survived.map(item => `SURVIVED ${item.status} ${item.name}`),
  ].join('\n') + '\n';
  console.log(log);
  writeEvidence('mutation-log.txt', log);
  assert.deepEqual(survived.map(item => item.name), []);
  assert.deepEqual(equivalent.sort(), [...EQUIVALENT].sort());
  assert.equal(killed.length, MUTANTS.length - EQUIVALENT.size);
});
});
