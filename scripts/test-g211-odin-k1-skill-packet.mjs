// G8L-211 odin K1: a skill damage packet's own rows (spamSkillBeforeHit / spamSkillDamage / spamSkillRelease / spamSkill) reach the eye
// through the page entry: combat timeline -> real app.js presentCombatCue (odin-fx-app-fixture.mjs) -> eye.onCombatCue -> FX engine.
// Expected ids are the Legacy rows (roBrowserLegacy 00018f7 DB/Skills/SkillEffect.js), expected ticks Entity.js:1714,1728,1733-1734.
// The effect descriptors are fixture sprites (one instance per spawn, start = the spawn tick), so each instance's start is the tick Legacy hands spam().
import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { assertBalanced, customData, mountFx, settled, sprite } from './lib/odin-fx-fixture.mjs';
import { attachOdinApp } from './lib/odin-fx-app-fixture.mjs';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import '../ops/ro-stack/dashboard/odin-ground.js';
import { createOdinCombatView } from '../ops/ro-stack/dashboard/odin-combat-view.mjs';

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
async function mount(t, { app = true } = {}) {
  const saved = globalThis.roOdinEye;
  const scene = sceneOf();
  globalThis.roOdinEye = { ...saved, mount: options => saved.mount({ ...options, scene }) };
  let h;
  try { h = mountFx({ data: DATA, preheat: [] }); } finally { globalThis.roOdinEye = saved; }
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

  test('K1 dedupe: one packet plays each row once; Bash and Soul Strike hit rows are not doubled by the basic-hit path', async t => {
    const { h } = await mount(t);
    const bash = packet(h, { skl: 5, ty: 10, div: 1 });
    for (let n = 0; n < 4; n++) h.step(100);
    assert.deepEqual(added(h, bash), [[1, MOB, AMO]], 'SM_BASH: hitEffectId 1 once; 0 is outside the FX scope; the basic F11/F12 path adds nothing');
    const soul = packet(h, { skl: 13, div: 3 });
    for (let n = 0; n < 8; n++) h.step(100);
    assert.deepEqual(added(h, soul), [[1, MOB, AMO], [15, SELF, 0]], 'MG_SOULSTRIKE: damage row once, firstHitEffectId 1 on the first hit only, no F11');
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
});
