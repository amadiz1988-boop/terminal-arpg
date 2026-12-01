// G8L-211 odin K1: a skill damage packet's own rows (spamSkillBeforeHit / spamSkillDamage / spamSkillRelease / spamSkill) reach the eye
// through the page entry: combat timeline -> real app.js presentCombatCue (odin-fx-app-fixture.mjs) -> eye.onCombatCue -> FX engine.
// Expected ids are the Legacy rows (roBrowserLegacy 00018f7 DB/Skills/SkillEffect.js), expected ticks Entity.js:1714,1728,1733-1734.
// The effect descriptors are fixture sprites (one instance per spawn, start = the spawn tick), so each instance's start is the tick Legacy hands spam().
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { assertBalanced, customData, image, mountFx, settled, sprite, typedGl } from './lib/odin-fx-fixture.mjs';
import { attachOdinApp } from './lib/odin-fx-app-fixture.mjs';
import { lane } from './lib/odin-state-lane.mjs';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import '../ops/ro-stack/dashboard/archive/self-written/odin-ground.js';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/archive/self-written/odin-combat-view.mjs';
import { combatSkillPacketCues, skillCues } from '../ops/ro-stack/dashboard/odin-skill-cues.mjs';

// SkillEffect.js rows used below (skill id: row):
//   5 SM_BASH { hitEffectId: [0, 1] }                          13 MG_SOULSTRIKE { damageEffectIdOnCaster: 15, hitEffectId: 0, firstHitEffectId: 1 }
//   20 MG_LIGHTNINGBOLT { damageEffectIdOnTarget: 29, hitEffectId: 52 }   56 KN_PIERCE { effectIdOnCaster: 148, hitEffectId: 147 }
//   84 WZ_JUPITEL { effectId: 93, beforeHitEffectId: 94 }       86 WZ_WATERBALL { beforeHitEffectIdOnCaster: 116, hitEffectIdOnCaster: 117 }
//   137 AS_GRIMTOOTH { releaseEffectId: 123, hitEffectId: 132 }
const IDS = [0, 1, 15, 29, 52, 93, 94, 116, 117, 123, 132, 147, 148];
const DATA = customData(Object.fromEntries(IDS.map(id => [id, [sprite({ duration: 5000 })]])));
const SELF = 10, MOB = 20, AMO = 300;

function sceneOf() {
  return createOdinCombatView({
    timeline: { offset: () => 0, subscribe() { return () => {}; } },
    identity: () => ({ charId: 150160, heroId: SELF, session: 'k1' }),
    now: () => 0,
    hero: { draw() { return false; }, reset() {}, destroy() {} },
    loadMonsters: async () => ({ monsters: {} }),
    loadImage: async () => ({}),
  });
}

// app: true routes every timeline cue through the real app.js presentCombatCue only (the fixture's direct line is neutered).
// scene: null mounts no combat scene; a function wraps the real one (spies on the scene contract).
async function mount(t, { app = true, scene: wrap = value => value, webgl = true } = {}) {
  const saved = globalThis.roOdinEye;
  const scene = wrap === null ? null : wrap(sceneOf());
  globalThis.roOdinEye = { ...saved, mount: options => saved.mount(scene ? { ...options, scene } : options) };
  let h;
  try { h = mountFx({ data: DATA, preheat: [], webgl }); } finally { globalThis.roOdinEye = saved; }
  t.after(() => h.cleanup());
  const page = app ? attachOdinApp(h) : null;
  await settled();
  return { h, page };
}

const key = e => `${e.effectId}|${e.entity}|${e.start}`;
// One ZC_NOTIFY_SKILL as Native pushes it (ATTACK_ACT, source rathena.clif.skill_damage), then one frame: the motion cue (tick) is due.
// The packet keeps the live instances from before it, so placed() sees only what this packet (and later frames) added.
function packet(h, facts) {
  const t0 = h.now(), before = h.stats().effects.map(key);
  const event = h.attack({ s: SELF, t: MOB, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: AMO, dmo: 1, dmg: 120, div: 3, ty: 8, lv: 1, ...facts });
  h.step(1);
  return { t0, event, before };
}
// [entity, start - tick] of every live instance of one effect added since the packet, in start order.
function placed(h, id, p) {
  const left = new Map();
  for (const k of p.before) left.set(k, (left.get(k) ?? 0) + 1);
  const out = [];
  for (const e of h.stats().effects) {
    const k = key(e);
    if (left.get(k) > 0) { left.set(k, left.get(k) - 1); continue; }
    if (e.effectId === id) out.push([e.entity, e.start - p.t0]);
  }
  return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}
const added = (h, p) => IDS.flatMap(id => placed(h, id, p).map(row => [id, ...row]));

describe('K1 skill packet rows', { concurrency: false }, () => {
  test('K1-1b spamSkill: effectId on the target, effectIdOnCaster on the caster, at tick + attackMT (Entity.js:1734)', async t => {
    const { h, page } = await mount(t);
    const jupitel = packet(h, { skl: 84 });
    assert.ok(page.forwarded.some(cue => cue.kind === 'motion' && cue.eventId === jupitel.event.eventId), 'the cue came through app.js presentCombatCue');
    assert.deepEqual(placed(h, 93, jupitel), [[MOB, AMO]], 'WZ_JUPITEL effectId 93 on the target at tick + attackMT');
    const pierce = packet(h, { skl: 56 });
    assert.deepEqual(placed(h, 148, pierce), [[SELF, AMO]], 'KN_PIERCE effectIdOnCaster 148 on the caster at tick + attackMT');
    for (let n = 0; n < 7; n++) h.step(100);
    assert.deepEqual(placed(h, 147, pierce), [[MOB, AMO], [MOB, AMO + 200], [MOB, AMO + 400]], 'its hit rows stay one per hit (spamSkillHit, #621)');
    assert.deepEqual(placed(h, 148, pierce), [[SELF, AMO]], 'the table effect plays once per packet, not per hit');
  });

  test('K1-5 spamSkillBeforeHit: tick + C_MULTIHIT_DELAY * i for i < count (Entity.js:1714)', async t => {
    const { h } = await mount(t);
    const jupitel = packet(h, { skl: 84, div: 3 });
    assert.deepEqual(placed(h, 94, jupitel), [[MOB, 0], [MOB, 200], [MOB, 400]], 'beforeHitEffectId 94 on the target, three hits');
    const ball = packet(h, { skl: 86, div: 2 });
    assert.deepEqual(placed(h, 116, ball), [[SELF, 0], [SELF, 200]], 'beforeHitEffectIdOnCaster 116 on the caster, two hits');
    const one = packet(h, { skl: 84, div: 1 });
    assert.deepEqual(placed(h, 94, one), [[MOB, 0]], 'a one-hit packet: one before-hit');
  });

  test('K1-6 spamSkillDamage: once per packet at tick, whatever the count (Entity.js:1728)', async t => {
    const { h } = await mount(t);
    const soul = packet(h, { skl: 13, div: 3 });
    assert.deepEqual(placed(h, 15, soul), [[SELF, 0]], 'MG_SOULSTRIKE damageEffectIdOnCaster 15 on the caster');
    const bolt = packet(h, { skl: 20, div: 3 });
    assert.deepEqual(placed(h, 29, bolt), [[MOB, 0]], 'MG_LIGHTNINGBOLT damageEffectIdOnTarget 29 on the target');
    const miss = packet(h, { skl: 20, dmg: 0, div: 1 });
    assert.deepEqual(placed(h, 29, miss), [[MOB, 0]], 'a miss still plays the damage row (it sits outside the damage branch)');
  });

  test('K1-8 spamSkillRelease: at tick, also on a miss (Entity.js:1733)', async t => {
    const { h } = await mount(t);
    const grim = packet(h, { skl: 137, div: 1 });
    assert.deepEqual(placed(h, 123, grim), [[MOB, 0]], 'AS_GRIMTOOTH releaseEffectId 123 on the target');
    const miss = packet(h, { skl: 137, dmg: 0, div: 1 });
    assert.deepEqual(placed(h, 123, miss), [[MOB, 0]], 'a miss is released too');
  });

  test('K1 conditions: miss, splash, self skill, a target or caster out of sight (Entity.js:1671-1673, 1731)', async t => {
    const { h } = await mount(t);
    const miss = packet(h, { skl: 84, dmg: 0, div: 2 });
    assert.deepEqual(added(h, miss), [[93, MOB, AMO]], 'a miss: no before-hit, the table effect stays');
    const splash = packet(h, { skl: 84, ty: 5, div: 1 });
    assert.deepEqual(added(h, splash), [[94, MOB, 0]], 'splash: before-hit only, no table effect');
    const splashRelease = packet(h, { skl: 137, ty: 5, div: 1 });
    assert.deepEqual(added(h, splashRelease), [], 'splash has no release');
    const self = packet(h, { skl: 84, t: SELF, tk: 'pc', tc: 0, ty: 6, div: 1 });
    assert.deepEqual(added(h, self), [[93, SELF, AMO]], 'a self skill: no before-hit, the table effect on itself');
    const gone = packet(h, { skl: 84, t: 99, div: 2 });
    assert.deepEqual(added(h, gone), [], 'target 99 is not in sight: no before-hit, no table effect');
    const soul = packet(h, { skl: 13, t: 99, div: 1 });
    assert.deepEqual(added(h, soul), [[15, SELF, 0]], 'the caster\'s damage row needs only the caster');
    const away = packet(h, { skl: 84, s: 97, div: 1 });
    assert.deepEqual(added(h, away), [[94, MOB, 0]], 'caster 97 is not in sight: before-hit needs only the target, the table effect needs both');
    const awayRelease = packet(h, { skl: 137, s: 97, div: 1 });
    assert.deepEqual(added(h, awayRelease), [], 'no release without the caster');
  });

  // Run under two FX scopes: without effect 0 (main at 07e9c806b) and with it (G3 #633 adds 0, 26, 31), so this stays true when G3 merges.
  // READY "#621 後續": a skill hit never also takes the basic F11 (0) / F12 (1) path; with 0 in scope it plays once per hit, as Legacy spamSkillHit.
  for (const withZero of [false, true]) test(`K1 dedupe: one packet plays each row once; Bash and Soul Strike are not doubled by the basic-hit path (effect 0 ${withZero ? 'in' : 'out of'} scope)`, async t => {
    const pinned = globalThis.roOdinSkillTables;
    const scope = Array.from(pinned.fxScope, String).filter(id => id !== '0');
    globalThis.roOdinSkillTables = { ...pinned, fxScope: withZero ? [...scope, '0'] : scope };
    t.after(() => { globalThis.roOdinSkillTables = pinned; });
    const { h } = await mount(t);
    const zero = at => (withZero ? [[0, MOB, at]] : []);
    const bash = packet(h, { skl: 5, ty: 10, div: 1 });
    for (let n = 0; n < 4; n++) h.step(100);
    assert.deepEqual(added(h, bash), [...zero(AMO), [1, MOB, AMO]], 'SM_BASH hitEffectId [0, 1]: each once; the critical F11/F12 path adds nothing');
    const soul = packet(h, { skl: 13, div: 3 });
    for (let n = 0; n < 8; n++) h.step(100);
    assert.deepEqual(added(h, soul), [...zero(AMO), ...zero(AMO + 200), ...zero(AMO + 400), [1, MOB, AMO], [15, SELF, 0]],
      'MG_SOULSTRIKE: hitEffectId 0 once per hit, firstHitEffectId 1 on the first hit, damage row once');
  });

  test('K1 dedupe at the eye entry: the same motion cue twice, a missing event id, a table not loaded yet', async t => {
    const { h } = await mount(t, { app: false });
    const jupitel = packet(h, { skl: 84, div: 1 });
    const motion = h.cues.find(cue => cue.kind === 'motion' && cue.eventId === jupitel.event.eventId);
    const count = h.stats().active;
    h.eye.onCombatCue(motion);
    assert.equal(h.stats().active, count, 'a cue seen again plays nothing');
    h.eye.onCombatCue({ ...motion, eventId: undefined });
    h.eye.onCombatCue({ ...motion, eventId: null });
    assert.equal(h.stats().active, count, 'no event id, no rows');
    const tables = globalThis.roOdinSkillTables;
    delete globalThis.roOdinSkillTables;
    try { h.eye.onCombatCue({ ...motion, eventId: 'k1:late-table' }); } finally { globalThis.roOdinSkillTables = tables; }
    assert.equal(h.stats().active, count, 'no table, no rows');
    h.eye.onCombatCue({ ...motion, eventId: 'k1:late-table' });
    assert.equal(h.stats().active, count + 2, 'the packet was not remembered while the table was missing: 94 and 93 play now');
    h.eye.onCombatCue({ ...motion, eventId: 'k1:basic', facts: { ...motion.facts, skl: 0 } });
    assert.equal(h.stats().active, count + 2, 'a basic attack\'s motion cue has no skill rows');
  });

  test('K1 closed eye: the rows waiting for their tick go at close; a closing or closed eye takes no cue and does no frame work', async t => {
    const { h, page } = await mount(t);
    const jupitel = packet(h, { skl: 84, div: 3 });
    assert.deepEqual(added(h, jupitel), [[93, MOB, AMO], [94, MOB, 0], [94, MOB, 200], [94, MOB, 400]], 'rows placed ahead of their tick');
    h.eye.close();
    assert.equal(h.stats().active, 0, 'close releases the rows still waiting for their tick');
    const calls = h.gpu.calls.length, fxFrame = h.stats().frame;
    const closing = packet(h, { skl: 84, div: 3 });
    assert.ok(page.forwarded.some(cue => cue.kind === 'motion' && cue.eventId === closing.event.eventId), 'the page still forwards the cue');
    assert.equal(h.stats().active, 0, 'the closing eye takes no cue');
    for (let n = 0; n < 70; n++) h.step(16);
    const state = h.eye.state();
    assert.equal(state.phase, 'closed');
    assert.equal(state.running, false, 'the eye has no frame scheduled once closed');
    const closed = packet(h, { skl: 13, div: 3 });
    for (let n = 0; n < 10; n++) h.step(100);
    assert.ok(page.forwarded.some(cue => cue.kind === 'motion' && cue.eventId === closed.event.eventId));
    assert.equal(h.stats().active, 0, 'the closed eye takes no cue');
    assert.equal(h.eye.state().running, false, 'and schedules no frame');
    assert.equal(h.eye.state().frames, state.frames, 'no eye frame ran after close');
    assert.equal(h.stats().frame, fxFrame, 'no FX update ran after close');
    assert.equal(h.gpu.calls.length, calls, 'no GL call after close');
    assertBalanced(h);
  });

  test('K1 relatedToSelf follows either end being the player; a motion cue without t starts now', async t => {
    const { h } = await mount(t, { app: false });
    const related = (id, p) => h.stats().effects.filter(e => e.effectId === id && e.start >= p.t0).map(e => e.relatedToSelf);
    const mine = packet(h, { skl: 84, div: 1 });
    assert.deepEqual(related(94, mine), [true], 'caster 10 is the player');
    const other = packet(h, { skl: 84, s: 30, div: 1 });
    assert.deepEqual(placed(h, 94, other), [[MOB, 0]]);
    assert.ok(h.stats().effects.filter(e => e.effectId === 94 && e.start === other.t0).every(e => e.relatedToSelf === false), 'player 30 on monster 20: not the player\'s');
    const hitMe = packet(h, { skl: 84, s: 30, t: SELF, tk: 'pc', tc: 0, div: 1 });
    assert.ok(h.stats().effects.filter(e => e.effectId === 94 && e.start === hitMe.t0).map(e => e.relatedToSelf).includes(true), 'the player as target is the player\'s');
    const cue = h.cues.find(item => item.kind === 'motion' && item.eventId === mine.event.eventId);
    h.step(7);
    const now = h.now(), before = { t0: now, before: h.stats().effects.map(key) };
    h.eye.onCombatCue({ ...cue, eventId: 'k1:no-t', t: undefined });
    assert.deepEqual(placed(h, 94, before), [[MOB, 0]], 'no t: the rows start at the engine clock');
  });

  test('K1 scene contract: rows are asked for only for a skill packet on a running engine; a scene without them faults nothing', async t => {
    let asked = 0;
    const spy = scene => ({ ...scene, skillPacketCues: (...args) => { asked++; return scene.skillPacketCues(...args); } });
    const { h } = await mount(t, { app: false, scene: spy });
    h.attack({ skl: 0, ty: 0, amo: AMO });
    h.step(1);
    assert.equal(asked, 0, 'a basic attack\'s motion cue does not ask');
    packet(h, { skl: 84, div: 1 });
    assert.equal(asked, 1, 'a skill packet asks once');
    h.eye.onCombatCue({ kind: 'motion', t: h.now(), eventId: 'k1:no-facts', entity: SELF });
    assert.equal(asked, 1);
    assert.deepEqual(h.diagnoses.filter(row => row[0] === 'frame-error'), [], 'a motion cue without facts is no fault');

    let offAsked = 0;
    const { h: off } = await mount(t, { app: false, webgl: false, scene: scene => ({ ...scene, skillPacketCues: (...args) => { offAsked++; return scene.skillPacketCues(...args); } }) });
    packet(off, { skl: 84, div: 1 });
    assert.equal(offAsked, 0, 'an engine without WebGL does not work out rows');

    for (const [label, wrap] of [['no scene', null], ['scene without rows', scene => ({ ...scene, skillPacketCues: undefined })], ['rows not a function', scene => ({ ...scene, skillPacketCues: 5 })]]) {
      const { h: bare } = await mount(t, { app: false, scene: wrap });
      const p = packet(bare, { skl: 84, div: 1 });
      assert.deepEqual(added(bare, p), [], String(label) + ": no packet rows");
      assert.deepEqual(bare.diagnoses.filter(row => row[0] === 'frame-error'), [], String(label) + ": no fault");
    }
  });
});

// The scene's exported row function (odin-combat-view.mjs skillPacketCues), over the input range of M70.
describe('K1 combatSkillPacketCues inputs', { concurrency: false }, () => {
  const base = { s: SELF, t: MOB, amo: AMO, dmo: 1, dmg: 120, div: 2, ty: 8, lv: 1 };
  const both = id => id === SELF || id === MOB;
  const withTables = (patch, run) => {
    const pinned = globalThis.roOdinSkillTables;
    globalThis.roOdinSkillTables = patch(pinned);
    try { return run(); } finally { globalThis.roOdinSkillTables = pinned; }
  };

  test('K1 rows and timing per slot (SkillEffect.js rows 84, 86, 13, 137, 56)', () => {
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 84 }, both), [
      { effectId: 94, actor: MOB, on: 'target', slot: 'beforeHitEffectId', at: 0, step: 200, count: 2 },
      { effectId: 93, actor: MOB, on: 'target', slot: 'effectId', at: AMO, step: 0, count: 1 },
    ]);
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 86 }, both),
      [{ effectId: 116, actor: SELF, on: 'caster', slot: 'beforeHitEffectIdOnCaster', at: 0, step: 200, count: 2 }]);
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 13, div: 3 }, both),
      [{ effectId: 15, actor: SELF, on: 'caster', slot: 'damageEffectIdOnCaster', at: 0, step: 0, count: 1 }], 'no hitCount: only FUNC effects read it (#634 MINOR-3)');
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 137 }, both),
      [{ effectId: 123, actor: MOB, on: 'target', slot: 'releaseEffectId', at: 0, step: 0, count: 1 }]);
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 56 }, both),
      [{ effectId: 148, actor: SELF, on: 'caster', slot: 'effectIdOnCaster', at: AMO, step: 0, count: 1 }]);
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 5 }, both), [], 'SM_BASH has hit rows only');
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 47 }, both), [], 'string ids are not drawn');
    const scoped = ids => pinned => ({ ...pinned, fxScope: [...Array.from(pinned.fxScope, String).filter(id => id !== '26'), ...ids] });
    assert.deepEqual(withTables(scoped([]), () => combatSkillPacketCues({ ...base, skl: 14 }, both)), [], 'damageEffectIdOnTarget 26 outside the FX scope is not drawn');
    assert.deepEqual(withTables(scoped(['26']), () => combatSkillPacketCues({ ...base, skl: 14 }, both)),
      [{ effectId: 26, actor: MOB, on: 'target', slot: 'damageEffectIdOnTarget', at: 0, step: 0, count: 1 }], 'inside it (G3 #633 scope) it is');
  });

  test('K1 attackMT is capped to 1..9999 as Entity.js:1569-1570', () => {
    const at = amo => combatSkillPacketCues({ ...base, skl: 84, amo }, both).find(row => row.slot === 'effectId').at;
    assert.deepEqual([at(0), at(1), at(300), at(9999), at(20000)], [1, 1, 300, 9999, 9999]);
  });

  test('K1 facts: missing, null, undefined, 0, empty string, false and prototype keys give no rows', () => {
    for (const facts of [undefined, null, 0, '', false, {}, { skl: undefined }, { skl: null }, { skl: 0 }, { skl: '' }, { skl: false },
      { skl: -1 }, { skl: 'toString' }, { skl: '__proto__' }, { skl: 'constructor' }]) {
      assert.deepEqual(withTables(pinned => ({ ...pinned, effects: { ...pinned.effects, 0: { effectId: 93 }, '-1': { effectId: 93 } } }),
        () => combatSkillPacketCues(facts === undefined ? undefined : facts && typeof facts === 'object' ? { ...base, ...facts } : facts, both)), [], JSON.stringify(facts) ?? 'undefined');
    }
    for (const s of [undefined, null, 0, '', false, 'toString', '__proto__', 'constructor']) {
      assert.deepEqual(combatSkillPacketCues({ ...base, skl: 84, s }, both).map(row => row.slot), ['beforeHitEffectId'], `caster ${String(s)}: before-hit only`);
      assert.deepEqual(combatSkillPacketCues({ ...base, skl: 84, t: s }, both), [], `target ${String(s)}: nothing`);
    }
  });

  test('K1 table not loaded (undefined / null) is null, not empty', () => {
    assert.equal(withTables(() => undefined, () => combatSkillPacketCues({ ...base, skl: 84 }, both)), null);
    assert.equal(withTables(() => null, () => combatSkillPacketCues({ ...base, skl: 84 }, both)), null);
    assert.deepEqual(withTables(() => undefined, () => combatSkillPacketCues({ ...base, skl: 0 }, both)), [], 'a basic attack is no skill even without a table');
  });

  test('K1 present: anything but a function means nobody in sight', () => {
    for (const present of [undefined, null, 0, '', false, 'x', {}, { toString: () => 'y' }]) {
      assert.deepEqual(combatSkillPacketCues({ ...base, skl: 13, div: 1 }, present), [], `present ${String(present)}`);
    }
    assert.deepEqual(combatSkillPacketCues({ ...base, skl: 13, div: 1 }, id => id === SELF).map(row => row.effectId), [15]);
  });

  test('K1 damage list inside the row: one pick per list, entry.at(floor(random * length)) (EffectManager.js:1253-1257)', () => {
    const row = { damageEffectIdOnCaster: [[15, 16]], damageEffectIdOnTarget: [29, [93, 94, 1]] };
    const run = random => withTables(pinned => ({ ...pinned, effects: { ...pinned.effects, 90001: row } }),
      () => combatSkillPacketCues({ ...base, skl: 90001 }, both, random).map(item => [item.actor, item.effectId]));
    const sequence = values => { let n = 0; return () => values[n++ % values.length]; };
    assert.deepEqual(run(sequence([0, 0])), [[SELF, 15], [MOB, 29], [MOB, 93]]);
    assert.deepEqual(run(sequence([0.99, 0.5])), [[SELF, 16], [MOB, 29], [MOB, 94]]);
    assert.deepEqual(run(sequence([0.5, 0.99])), [[SELF, 16], [MOB, 29], [MOB, 1]]);
    const drawn = withTables(pinned => ({ ...pinned, effects: { ...pinned.effects, 90001: row } }),
      () => skillCues({ e: 'skl', s: SELF, t: MOB, sk: 90001, lv: 1, amo: AMO, dmo: 1, dmg: 0, div: 1, ty: 8 }, { entity: () => ({ kd: 'pc', action: 'idle' }) }));
    const picks = drawn.filter(cue => cue.slot === 'damageEffectIdOnCaster').map(cue => cue.effectId);
    assert.equal(picks.length, 1, 'no random given: Math.random, still one pick');
    assert.ok([15, 16].includes(picks[0]));
    const plain = combatSkillPacketCues({ ...base, skl: 13, div: 1 }, both, () => { throw new Error('a row without a list draws nothing'); });
    assert.deepEqual(plain.map(item => item.effectId), [15]);
  });
});

// ---------- R1 (#634 review) ----------
// MAJOR-1: Legacy onEntityVanish (Engine/MapEngine/Entity.js:328-353) falls from EXIT / TELEPORT into OUTOFSIGHT, whose
// EffectManager.remove(null, GID) (Renderer/EffectManager.js:1712-1716) ends every effect the entity owns, the ones spamEffect already listed with
// a startTick still ahead (beforeHit :1714, spamSkill :1734) among them. DEAD (why 1) and TRICKDEAD (4, no case) end none of them.
// Public route: the real sight lane (rift-core timeline + odin-sight-states, as odin-sight-link tick drives it) presents to the real mounted eye.
describe('K1 R1 an entity that leaves sight takes its packet rows with it', { concurrency: false }, () => {
  const JUPITEL_ROWS = [[93, MOB, AMO], [94, MOB, 0], [94, MOB, 200], [94, MOB, 400]];
  async function leaving(t, why) {
    const { h } = await mount(t);
    const sight = lane({ eye: h.eye });
    sight.base(); sight.ev(sight.unit(MOB, 'mob'));
    sight.tick();
    const jupitel = packet(h, { skl: 84, div: 3 });
    assert.deepEqual(added(h, jupitel), JUPITEL_ROWS, 'rows placed ahead of their tick');
    if (why !== null) { sight.ev({ e: 'out', id: MOB, why }); sight.tick(); } // before tick + 200: two before-hits and the spamSkill are still ahead
    await settled();
    const draws = h.gpu.draws.length;
    for (let n = 0; n < 8; n++) { h.step(100); await settled(); }
    return { left: added(h, jupitel), drawn: h.gpu.draws.length - draws, h };
  }
  for (const why of [0, 2, 3]) test(`K1 R1 out why ${why} (${['OUTOFSIGHT', '', 'EXIT', 'TELEPORT'][why]}) before attackMT: 93 / 94 are not drawn`, async t => {
    const { left, drawn, h } = await leaving(t, why);
    assert.deepEqual(left, [], 'every row of the target ended, the ones still ahead of their tick too');
    assert.equal(drawn, 0, 'nothing of it is drawn after the out');
    assert.deepEqual(h.diagnoses.filter(row => row[0] === 'frame-error'), []);
    assert.deepEqual([h.stats().active, h.stats().assetReferences], [0, 0], 'no instance left, every texture reference given back');
  });
  for (const why of [null, 1, 4]) test(`K1 R1 ${why === null ? 'no out' : `out why ${why} (${why === 1 ? 'DEAD' : 'TRICKDEAD'})`}: the rows play as before`, async t => {
    const { left, drawn } = await leaving(t, why);
    assert.deepEqual(left, JUPITEL_ROWS, 'Legacy keeps them');
    assert.ok(drawn > 0, `they are drawn (${drawn} draws)`);
  });
  test('K1 R1 another entity leaving ends nothing of the caster; the caster\'s own rows end with it', async t => {
    const { h } = await mount(t);
    const sight = lane({ eye: h.eye });
    sight.base(); sight.ev(sight.unit(MOB, 'mob'), sight.unit(30, 'pc'));
    sight.tick();
    const pierce = packet(h, { skl: 56, div: 1 });
    const ball = packet(h, { skl: 86, div: 2 });
    sight.ev({ e: 'out', id: 30, why: 0 }); sight.tick();
    h.step(1);
    assert.deepEqual(placed(h, 148, pierce), [[SELF, AMO]], 'player 30 leaving ends nothing of the caster');
    assert.deepEqual(placed(h, 116, ball), [[SELF, 0], [SELF, 200]]);
    h.eye.forget(SELF);
    h.step(1);
    assert.deepEqual([...placed(h, 148, pierce), ...placed(h, 116, ball)], [], 'the caster\'s own rows end');
    assert.deepEqual(placed(h, 94, packet(h, { skl: 84, div: 1 })), [[MOB, 0]], 'a later packet places again');
  });
  test('K1 R1 a page without the FX engine: a vanish and a direct forget fault nothing', async t => {
    const saved = globalThis.roOdinFxEngine;
    delete globalThis.roOdinFxEngine;
    let h;
    try { h = mountFx({ data: DATA, preheat: [] }); } finally { globalThis.roOdinFxEngine = saved; }
    t.after(() => h.cleanup());
    assert.equal(h.eye.isOpen(), true, 'the eye opens without the engine');
    const sight = lane({ eye: h.eye });
    sight.base(); sight.ev(sight.unit(MOB, 'mob'));
    sight.tick();
    for (const why of [0, 2, 3]) {
      sight.ev({ e: 'out', id: MOB, why });
      assert.doesNotThrow(() => sight.tick(), `out why ${why}`);
      sight.ev(sight.unit(MOB, 'mob')); sight.tick();
    }
    for (const id of [MOB, ...ODD]) assert.doesNotThrow(() => h.eye.forget(id), `forget(${String(id)})`);
    h.step(16);
    assert.equal(h.eye.isOpen(), true);
  });
});

// The engine's own entry (roOdinFxEngine.create), as the review's M70 probe drives it (g211-pr634-review/probe/engine-survivor-probe.mjs).
async function engine({ random = () => .5, project } = {}) {
  const gpu = typedGl();
  const fx = globalThis.roOdinFxEngine.create({ data: customData(Object.fromEntries([15, 16, 29, 93, 94, 123, 148].map(id => [id, [sprite({ duration: 5000 })]]))),
    now: () => 1000, random, requestIdle: () => {}, selfId: () => SELF, cell: 16,
    makeCanvas: () => ({ width: 100, height: 100, getContext: kind => kind === 'webgl2' ? gpu.gl : null }), loadImage: url => image(url),
    project: project ?? ((entity, offset, held, frame) => frame && held ? { x: 50, y: 50 } : [SELF, MOB].includes(entity) ? { x: 50, y: 50, held: { entity } } : null) });
  fx.preload(); await settled();
  return { fx, effects: () => fx.stats().effects.map(e => [e.effectId, e.entity, e.start]) };
}
const motionCue = (eventId, facts, t = 1000) => ({ kind: 'motion', t, eventId, facts: { s: SELF, t: MOB, skl: 84, lv: 1, amo: 300, dmo: 1, dmg: 50, div: 1, ty: 8, ...facts } });
const ODD = [undefined, null, 0, '', false, 'toString', '__proto__', 'constructor'];

describe('K1 R1 engine entry (review survivors R-E10 / R-E13 / R-E18 / R-E19, forget)', { concurrency: false }, () => {
  test('R-E10 a row function that answers undefined or null: no fault, the packet is not remembered, it plays once rows exist', async t => {
    const e = await engine();
    t.after(() => e.fx.destroy());
    e.fx.setSkillPacket(() => undefined);
    e.fx.onCue(motionCue('e10', {}));
    assert.deepEqual(e.effects(), []);
    e.fx.setSkillPacket(() => null);
    e.fx.onCue(motionCue('e10', {}));
    assert.deepEqual(e.effects(), []);
    e.fx.setSkillPacket(combatSkillPacketCues);
    e.fx.onCue(motionCue('e10', {}));
    assert.deepEqual(e.effects(), [[94, MOB, 1000], [93, MOB, 1300]]);
    e.fx.onCue(motionCue('e10', {}));
    assert.equal(e.effects().length, 2, 'then it is remembered');
  });
  test('R-E13 a cue.t that is not a finite number starts at the engine clock', async () => {
    const cases = { NaN: [NaN, 1000], "''": ['', 1000], null: [null, 1000], undefined: [undefined, 1000], Infinity: [Infinity, 1000], '-Infinity': [-Infinity, 1000],
      "'1000'": ['1000', 1000], "'500'": ['500', 1000], false: [false, 1000], true: [true, 1000], '{}': [{}, 1000], 0: [0, 0], 900: [900, 900] };
    for (const [label, [at, want]] of Object.entries(cases)) {
      const e = await engine();
      e.fx.setSkillPacket(combatSkillPacketCues);
      e.fx.onCue(motionCue('e13', {}, at));
      assert.deepEqual(e.effects(), [[94, MOB, want], [93, MOB, want + 300]], `cue.t=${label}`);
      e.fx.destroy();
    }
  });
  test('R-E18 a host answer that is not a point is an actor out of sight (spamSkill needs both ends)', async () => {
    const answers = { '{}': {}, '{x:NaN,y:1}': { x: NaN, y: 1 }, '{x:1}': { x: 1 }, '{y:1}': { y: 1 }, "{x:'1',y:'1'}": { x: '1', y: '1' },
      0: 0, "''": '', false: false, null: null, undefined: undefined };
    for (const [label, bad] of Object.entries(answers)) {
      const e = await engine({ project: (entity, offset, held, frame) => frame && held ? { x: 50, y: 50 } : entity === MOB ? { x: 50, y: 50, held: { entity } } : entity === SELF ? bad : null });
      e.fx.setSkillPacket(combatSkillPacketCues);
      e.fx.onCue(motionCue('e18', {}));
      assert.deepEqual(e.effects(), [[94, MOB, 1000]], `caster answered ${label}: before-hit only`);
      e.fx.destroy();
    }
  });
  test('R-E19 the engine\'s injected random draws the damage pick', async t => {
    const pinned = globalThis.roOdinSkillTables, SK = 90003, savedRandom = Math.random;
    globalThis.roOdinSkillTables = { ...pinned, fxScope: [...pinned.fxScope, '15', '16', '93', '94'],
      effects: { ...pinned.effects, [SK]: { damageEffectIdOnCaster: [[15, 16]], damageEffectIdOnTarget: [[93, 94]] } } };
    Math.random = () => 0;
    t.after(() => { Math.random = savedRandom; globalThis.roOdinSkillTables = pinned; });
    for (const [r, want] of [[0, [[15, SELF, 1000], [93, MOB, 1000]]], [0.99, [[16, SELF, 1000], [94, MOB, 1000]]]]) {
      const e = await engine({ random: () => r });
      e.fx.setSkillPacket(combatSkillPacketCues);
      e.fx.onCue(motionCue('e19', { skl: SK }));
      assert.deepEqual(e.effects(), want, `engine random ${String(r)}`);
      e.fx.destroy();
    }
  });
  test('forget: only the named owner, never an unowned (ground) effect; every odd input ends nothing; the next update retires', async t => {
    const e = await engine();
    t.after(() => e.fx.destroy());
    e.fx.spawn(93, SELF, 1000); e.fx.spawn(94, MOB, 1000);
    e.fx.spawn(15, null, 1000, false, { x: 50, y: 50, held: { cell: 1 } });
    e.fx.spawn(16, undefined, 1000, false, { x: 50, y: 50, held: { cell: 2 } });
    const all = [[93, SELF, 1000], [94, MOB, 1000], [15, null, 1000], [16, undefined, 1000]];
    assert.deepEqual(e.effects(), all);
    let tick = 1000;
    for (const odd of [...ODD, 99, '20', [MOB]]) { e.fx.forget(odd); e.fx.update(++tick, 100, 100); }
    e.fx.forget();
    e.fx.update(++tick, 100, 100);
    assert.deepEqual(e.effects(), all, 'missing / null / undefined / 0 / \'\' / false / prototype keys / an unknown id / a string id end nothing');
    e.fx.forget(MOB);
    assert.equal(e.fx.stats().active, 4, 'marked, retired by the next update');
    e.fx.update(++tick, 100, 100);
    assert.deepEqual(e.effects(), [[93, SELF, 1000], [15, null, 1000], [16, undefined, 1000]], 'the named owner\'s effect ended');
  });
});

// R-P05 / R-D01 (review M70 inputs): a one-entry list inside the row, and every odd context.random.
describe('K1 R1 damage list inputs (review survivors R-P05 / R-D01)', { concurrency: false }, () => {
  const base = { s: SELF, t: MOB, amo: AMO, dmo: 1, dmg: 120, div: 2, ty: 8, lv: 1 };
  const withRow = (row, run) => {
    const pinned = globalThis.roOdinSkillTables;
    globalThis.roOdinSkillTables = { ...pinned, effects: { ...pinned.effects, 90002: row } };
    try { return run(); } finally { globalThis.roOdinSkillTables = pinned; }
  };
  const slots = cues => cues.filter(cue => String(cue.slot).startsWith('damageEffectId')).map(cue => [cue.slot, cue.effectId, cue.draw]);
  test('R-P05 a list of one effect plays that effect (Legacy entry.at(0))', () => {
    const one = { damageEffectIdOnCaster: [[15]], damageEffectIdOnTarget: [[29]] };
    assert.deepEqual(withRow(one, () => combatSkillPacketCues({ ...base, skl: 90002 }, () => true).map(r => [r.slot, r.effectId, r.actor])),
      [['damageEffectIdOnCaster', 15, SELF], ['damageEffectIdOnTarget', 29, MOB]]);
    assert.deepEqual(withRow({ damageEffectIdOnCaster: [[15], 16, [29, 93]] }, () => combatSkillPacketCues({ ...base, skl: 90002 }, () => true, () => 0)
      .map(r => r.effectId)), [15, 16, 29]);
  });
  test('R-D01 a context.random that is not a function falls back to Math.random', () => {
    const savedRandom = Math.random, body = () => ({ kd: 'pc', action: 'idle' });
    const event = { e: 'skl', s: SELF, t: MOB, sk: 90002, lv: 1, amo: AMO, dmo: 1, dmg: 0, div: 1, ty: 8 };
    try {
      for (const [fallback, want] of [[0, 15], [0.99, 16]]) {
        Math.random = () => fallback;
        for (const random of [...ODD, {}, 1, () => 0.5]) {
          const context = random === undefined ? { entity: body } : { entity: body, random };
          const got = withRow({ damageEffectIdOnCaster: [[15, 16]], damageEffectIdOnTarget: [[29]] }, () => slots(skillCues(event, context)));
          const pick = typeof random === 'function' ? 16 : want;
          assert.deepEqual(got, [['damageEffectIdOnCaster', pick, true], ['damageEffectIdOnTarget', 29, true]],
            `random ${typeof random === 'function' ? 'fn' : JSON.stringify(random) ?? 'undefined'}, Math.random ${fallback}`);
        }
      }
    } finally { Math.random = savedRandom; }
  });
});

// MINOR-1: a frozen scope (the generated tables') becomes a Set once; any other list is read every call, so a change to it is seen.
describe('K1 R1 FX scope Set (review MINOR-1)', { concurrency: false }, () => {
  const event = { e: 'skl', s: SELF, t: MOB, sk: 84, lv: 1, amo: AMO, dmo: 1, dmg: 50, div: 1, ty: 8 };
  const context = scope => ({ entity: () => ({ kd: 'pc', action: 'idle' }), scope });
  const drawn = cues => cues.filter(cue => cue.draw && typeof cue.effectId === 'number').map(cue => cue.effectId).sort((a, b) => a - b);
  test('a frozen scope is read once; a mutable list, a string or a Set is read on every call', () => {
    let reads = 0;
    const frozen = Object.freeze({ *[Symbol.iterator]() { reads++; yield 93; yield '94'; } });
    assert.deepEqual(drawn(skillCues(event, context(frozen))), [93, 94]);
    assert.deepEqual(drawn(skillCues(event, context(frozen))), [93, 94]);
    assert.equal(reads, 1, 'one Set for a frozen list');
    const open = [93];
    assert.deepEqual(drawn(skillCues(event, context(open))), [93]);
    open.push(94);
    assert.deepEqual(drawn(skillCues(event, context(open))), [93, 94], 'a list that can change is read again');
    assert.deepEqual(drawn(skillCues(event, context('93'))), [], 'a string is its characters, as Array.from reads it');
    assert.deepEqual(drawn(skillCues(event, context('9'))), [], 'and is never kept');
    assert.deepEqual(drawn(skillCues(event, context(new Set([94])))), [94]);
  });
  test('the generated tables\' scope is frozen, so the page path builds its Set once', () => {
    assert.equal(Object.isFrozen(globalThis.roOdinSkillTables.fxScope), true);
    const rows = combatSkillPacketCues({ s: SELF, t: MOB, skl: 84, lv: 1, amo: AMO, dmo: 1, dmg: 50, div: 1, ty: 8 }, () => true);
    assert.deepEqual(rows.map(row => row.effectId), [94, 93]);
  });
});
