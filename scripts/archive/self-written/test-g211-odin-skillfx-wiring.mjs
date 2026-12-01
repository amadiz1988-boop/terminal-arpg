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
import { DELAY, laneOn } from './lib/odin-skillfx-lane.mjs';
import { createOdinSightLink } from '../ops/ro-stack/dashboard/odin-sight-link.mjs';
import { EQUIVALENT, MUTANTS, SIGHT } from './lib/odin-skillfx-mutants.mjs';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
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

// sight: a view per tick. It stands in for the lane the way odin-sight-link.mjs tick does it (one view a tick, handed to eye.presentSkills;
// a lane that is not open does nothing) and is the eye's own sight read (damage). laneOn() (odin-skillfx-lane.mjs) wires the real link.
function mountWired(t, sight, scene = sceneOf(), extra = {}) {
  const saved = globalThis.roOdinEye;
  let eye = null;
  const lane = sight ? { sight, sightFrame: tick => { if (extra.sightActive?.() === false) return; eye.presentSkills(sight(tick), tick); } } : {};
  globalThis.roOdinEye = { ...saved, mount: options => (eye = saved.mount({ ...options, scene, ...lane, ...extra })) };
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
  assert.deepEqual(counts(h), [4, 8], 'SM_BASH hitEffectId [0,1]: 0 is four 2D layers (approved list, Legacy 00018f7 SkillEffect.js:100), 1 is eight 2D layers on the target');
  assert.ok(ofId(h, 1).every(effect => effect.entity === 20));
  assert.equal(ofId(h, 16).length, 0, 'spamSkillMotion is not this package');
  const again = h.cues.find(cue => cue.kind === 'hit');
  h.eye.onCombatCue(again);
  assert.deepEqual(counts(h), [4, 8], 'one event id plays once');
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

test('skillfx a hit effect id outside the fx scope is not instanced', async t => {
  const h = mountWired(t);
  await settled();
  const rows = combatSkillHitCues({ s: 10, t: 20, skl: 370, lv: 1, amo: 1, dmo: 1, ty: 0 }, 120, 0);
  assert.deepEqual(rows, [], 'skill 370 hitEffectId 376 is not in the approved list, so no hit row is returned for it');
});

test('skillfx hitEffectOnce, first hit, caster hit, unknown id and a missing event id', async t => {
  const h = mountWired(t);
  await settled();
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 0 }));
  assert.equal(h.stats().active, 12);
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 1 }));
  assert.equal(h.stats().active, 24, 'Bash is not hitEffectOnce: the second segment plays');
  h.eye.onCombatCue(hitCue(h, { eventId: 'bash-0', segment: 1 }));
  assert.equal(h.stats().active, 24, 'the same segment does not play again');
  const mark = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'fire-0', segment: 0 }, { skl: 17, lv: 5, ty: 8, dmg: 40, div: 3 }));
  const once = h.stats().active - mark;
  assert.ok(once > 0, 'MG_FIREBALL segment 0 plays');
  h.eye.onCombatCue(hitCue(h, { eventId: 'fire-0', segment: 1, damage: 40 }, { skl: 17, lv: 5, ty: 8, dmg: 40, div: 3 }));
  assert.equal(h.stats().active - mark, once, 'hitEffectOnce plays on segment 0 only');
  const beforeFirst = h.stats().active;
  h.eye.onCombatCue(hitCue(h, { eventId: 'first-0', segment: 0 }, { skl: 13 }));
  assert.equal(h.stats().active - beforeFirst, 12, 'skill 13 firstHitEffectId 1 (8 layers) plus hitEffectId 0 (4 layers)');
  h.eye.onCombatCue(hitCue(h, { eventId: 'first-0', segment: 1 }, { skl: 13 }));
  assert.equal(h.stats().active - beforeFirst, 16, 'firstHitEffectId does not play after segment 0');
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
  assert.equal(h.stats().active - at, 12, 'the hit was not remembered before the table loaded');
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

const beginspell = h => h.sounds.filter(sound => sound.wav === 'effect/ef_beginspell').length;

test('skillfx the lane tick plays a cast and a unit in the frame that applies them, with no damage, and the eye reads no sight', async t => {
  const lane = laneOn(t, mountWired, sceneOf());
  const { h } = lane;
  await settled();
  h.step(20);
  assert.equal(lane.presented.length, 0, 'a lane that is not open presents nothing');
  lane.open();
  h.step(DELAY + 20);
  assert.equal(lane.link.isOpen(), true);
  const before = lane.presented.length;
  h.step(20);
  assert.equal(lane.presented.length, before + 1, 'one present a tick');
  assert.equal(lane.presented.at(-1).view, lane.link.view(h.now()), 'the view of the tick that applied it, not a second pass');
  assert.equal(lane.presented.at(-1).tick, h.now());
  assert.deepEqual(lane.eyeReads, [], 'the eye frame reads no sight for skills (with no damage and no effect playing, #610 reads none)');
  lane.ev(lane.cast());
  h.step(DELAY / 2);
  assert.equal(beginspell(h), 0, 'not applied yet');
  h.step(DELAY / 2 + 20);
  assert.equal(beginspell(h), 1, 'played in the frame whose tick applied it, with no damage number');
  assert.ok(countEffect(h, 12) > 0);
  h.step(20);
  assert.equal(beginspell(h), 1, 'the same cast does not play again');
  lane.ev(lane.unit());
  h.step(DELAY + 20);
  const placed = countEffect(h, 25);
  assert.ok(placed > 0, 'a unit is created in the frame that applies it (onSkillAppear)');
  h.step(20);
  assert.equal(countEffect(h, 25), placed);
  lane.ev(lane.unitdel());
  h.step(DELAY + 20);
  assert.equal(countEffect(h, 25), 0, 'unitdel stops it (onSkillDisapear)');
});

test('skillfx a blocked lane hands over no half scene, so its units stop', async t => {
  const lane = laneOn(t, mountWired, sceneOf());
  const { h } = lane;
  await settled();
  lane.open();
  h.step(DELAY + 20);
  lane.ev(lane.unit());
  h.step(DELAY + 20);
  assert.ok(countEffect(h, 25) > 0);
  lane.gap(lane.cast());
  h.step(20);
  assert.equal(lane.link.view(h.now()).entities.length, 0, 'rift-core is waiting for its next base');
  assert.equal(lane.presented.at(-1).view.units.length, 0);
  assert.equal(countEffect(h, 25), 0, 'the units of a blocked lane end with its picture');
});

test('skillfx a lane tick that throws for one frame plays the cast on the next frame, with and without damage', async t => {
  for (const damage of [false, true]) {
    let boom = false;
    const row = { ...pc(10), x: 100, y: 100 };
    const view = { map: 'prt_fild08', selfId: 10, entities: [row], units: [] };
    const h = mountWired(t, () => { if (boom) throw new Error('sight down'); return view; });
    await settled();
    if (damage) h.eye.projectDamage(10, [0, 0, 0]);
    h.step(20);
    const faults = h.diagnoses.length;
    const frames = h.eye.state().frames;
    boom = true;
    row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
    assert.doesNotThrow(() => h.step(20), `damage=${damage}`);
    assert.equal(h.eye.state().frames, frames + 1, `the frame goes on (damage=${damage})`);
    assert.equal(beginspell(h), 0, `the throwing frame presents nothing (damage=${damage})`);
    assert.equal(h.diagnoses.slice(faults).filter(r => r[0] === 'frame-error').length, 0);
    boom = false;
    h.step(20);
    assert.equal(beginspell(h), 1, `the next frame plays the cast once (damage=${damage})`);
    assert.ok(countEffect(h, 12) > 0);
    h.step(20);
    assert.equal(beginspell(h), 1);
  }
  const lane = laneOn(t, mountWired, sceneOf());
  await settled();
  lane.open();
  lane.h.step(DELAY + 20);
  lane.fail(true);
  lane.ev(lane.cast());
  assert.doesNotThrow(() => lane.h.step(DELAY + 20));
  assert.equal(beginspell(lane.h), 0, 'the real lane: its tick threw before the present');
  lane.fail(false);
  lane.h.step(20);
  assert.equal(beginspell(lane.h), 1, 'the real lane: the next tick plays it once');
});

test('skillfx a throwing present is reported and does not stop the frame', async t => {
  const view = { map: 'prt_fild08', selfId: 10, entities: [{ ...pc(10), x: 100, y: 100 }], units: [] };
  const scene = sceneOf();
  scene.presentSkillSight = () => { throw new Error('present down'); };
  const quiet = mountWired(t, () => view, scene);
  await settled();
  const beforeFault = quiet.diagnoses.length;
  assert.doesNotThrow(() => quiet.step(20));
  assert.ok(quiet.eye.state().frames > 1);
  assert.ok(quiet.diagnoses.slice(beforeFault).some(row => row[0] === 'frame-error'), 'a present that throws is reported');
  const saved = globalThis.roOdinFxEngine;
  delete globalThis.roOdinFxEngine;
  let bare;
  try { bare = mountWired(t, null, scene); } finally { globalThis.roOdinFxEngine = saved; }
  await settled();
  assert.doesNotThrow(() => bare.eye.presentSkills(view, bare.now()), 'with no FX engine a throwing present is dropped, not thrown');
});

test('skillfx a closed eye or a page without the scene presents nothing and reports nothing', async t => {
  const row = { ...pc(10), x: 100, y: 100 };
  const view = { map: 'prt_fild08', selfId: 10, entities: [row], units: [] };
  const h = mountWired(t, () => view);
  await settled();
  h.step(20);
  h.eye.close();
  row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
  h.step(20);
  h.eye.presentSkills(view, h.now());
  assert.equal(beginspell(h), 0, 'a closed eye places nothing');
  view.units = [{ e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 }];
  h.eye.presentSkills(view, h.now());
  h.step(1000);
  assert.equal(countEffect(h, 25), 0);
  h.eye.open(false);
  h.step(20);
  assert.ok(countEffect(h, 25) > 0, 'a closed eye does not use up the unit it could not place: the reopened eye places it');
  const plain = mountWired(t, () => view, null);
  await settled();
  plain.step(20);
  assert.doesNotThrow(() => plain.eye.presentSkills(view, plain.now()));
  assert.equal(plain.diagnoses.filter(r => r[0] === 'frame-error').length, 0, 'with no scene there is nothing to present (counted from the mount: the engine reports a code once)');
});

test('skillfx the lane tick with no eye, or an eye without presentSkills, still runs', async t => {
  const make = eye => createOdinSightLink({ charId: () => 0, viewerToken: () => '', ready: () => false, closeView() {}, changed() {}, notify() {}, trace() {},
    commands: undefined, eye, mapCellsFetch: () => Promise.resolve(new Response(new Uint8Array(4), { status: 404 })) });
  const placed = [];
  const stateOnly = { fxEra: () => 0, effect: (...args) => { placed.push(args); return 1; }, stop: () => 1, sound() {} };
  for (const eye of [() => null, () => stateOnly]) {
    const link = make(eye);
    t.after(() => link.destroy());
    assert.ok(Object.isFrozen(link.view(0)), 'a lane with no base hands over rift-core CLOSED_VIEW itself');
    link.setWanted(true);
    link.state({ eye: { on: true } });
    link.frame({ v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a', k: 'base', ss: 0, ts: 1000, map: 'prt_fild08', why: 'OPEN',
      self: { e: 'in', at: 1000, id: 10, kd: 'pc', cls: 0, x: 100, y: 100, dir: 2, st: 0, spd: 100, opt: 0, lv: 7, nm: 'x', src: 'sight' } }, 1000);
    for (const tick of [1100, 1400, 1700]) assert.doesNotThrow(() => link.tick(tick));
    assert.equal(link.view(1700).selfId, 10);
  }
});

test('skillfx a reset with an eye that cannot stop, and a present with no eye, keep the units stoppable', () => {
  const scene = sceneOf();
  const blind = { effect(id, actor, t, related, last) { return last && last.persistent ? { count: 1, token: 9 } : 1; } };
  const unit = { e: 'unit', id: 50, x: 3, y: 4, kind: 127, src: 10, lv: 1 };
  assert.equal(scene.presentSkillSight({ entities: [], units: [unit] }, blind, 1), 1, 'an eye without stop still places');
  assert.doesNotThrow(() => scene.setActive(true), 'a reset with no eye that can stop does not throw');
  const rec = recorder();
  const board = { entities: [], units: [unit] };
  assert.equal(scene.presentSkillSight(board, rec.eye, 2), 1, 'reset: the unit in view is created on the new eye');
  assert.equal(scene.presentSkillSight(board, null, 3), 0, 'a present with no eye places nothing');
  assert.equal(scene.presentSkillSight(board, blind, 4), 0, 'the same unit object is already placed');
  scene.setActive(false);
  assert.deepEqual(rec.stops, [41], 'the eye that placed the unit stops it, not the null or stop-less one presented after it');
});

test('skillfx present alone asks for the skill table', () => {
  const url = new URL('../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs', import.meta.url).href;
  const body = `
    const { createOdinCombatView } = await import(${JSON.stringify(url)});
    const scene = createOdinCombatView({ timeline: { offset: () => 0, subscribe() { return () => {}; } }, identity: () => ({ charId: 1, heroId: 10, session: 's' }), now: () => 0,
      hero: { draw() { return false; }, reset() {}, destroy() {} }, loadMonsters: async () => ({ monsters: {} }), loadImage: async () => ({}) });
    const calls = [];
    const eye = { effect(id) { calls.push(id); return 1; }, stop() { return 1; } };
    const row = { id: 10, kd: 'pc', action: 'idle', cls: 0, cast: { e: 'cast', s: 10, sk: 271, ms: 0 } };
    const view = { entities: [row], units: [] };
    const first = scene.presentSkillSight(view, eye, 1);
    for (let i = 0; i < 400 && !globalThis.roOdinSkillTables; i++) await new Promise(resolve => setTimeout(resolve, 5));
    const loaded = Boolean(globalThis.roOdinSkillTables);
    const noted = scene.presentSkillSight(view, eye, 2);
    row.cast = { e: 'cast', s: 10, sk: 271, ms: 0 };
    const played = scene.presentSkillSight(view, eye, 3);
    console.log('SKILLFX_ASK ' + JSON.stringify({ first, loaded, noted, played, calls }));`;
  const execArgv = [];
  for (let i = 0; i < process.execArgv.length; i++) if (process.execArgv[i] === '--import') execArgv.push('--import', process.execArgv[++i]);
  const run = spawnSync(process.execPath, [...execArgv, '--input-type=module', '-e', body], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  const line = (run.stdout ?? '').split('\n').find(item => item.startsWith('SKILLFX_ASK '));
  assert.ok(line, `child printed no result: rc=${run.status} ${(run.stderr ?? '').slice(-300)}`);
  assert.deepEqual(JSON.parse(line.slice('SKILLFX_ASK '.length)), { first: 0, loaded: true, noted: 0, played: 1, calls: [12] });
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
