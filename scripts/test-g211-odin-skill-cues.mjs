// G8L-211 odin S15-A: sight skill events -> cue descriptions (data layer only; no DOM, engine or browser).
// Expected values are literals read from roBrowserLegacy 00018f7 (Legacy path:line beside each case), never computed by
// the product. Legacy root = src/ of E:/codex-task-data/upstream/roBrowserLegacy.
import assert from 'node:assert/strict';
import test from 'node:test';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import { skillCues } from '../ops/ro-stack/dashboard/odin-skill-cues.mjs';

const tables = globalThis.roOdinSkillTables;
// Skill ids: DB/Skills/SkillConst.js (name: id).
const SK = {
  NV_BASIC: 1, SM_ENDURE: 8, MG_FIREBALL: 17, MG_FIREBOLT: 19, MG_THUNDERSTORM: 21, AL_HEAL: 28, TF_HIDING: 51,
  KN_BRANDISHSPEAR: 57, KN_AUTOCOUNTER: 61, AS_CLOAKING: 135, BA_FROSTJOKE: 318, DC_SCREAM: 326, SM_BASH: 5,
  WL_SUMMON_ATK_GROUND: 2228, LG_OVERBRAND_BRANDISH: 2519, SM_PROVOKE: 6, MO_EXTREMITYFIST: 271,
};
const ALL = [93, 94, 116, 117, 123, 132, 143, 147, 148, 15, 29, 121, 0, 1, 11, 12, 16, 22, 24, 25, 28, 30, 31, 37, 49, 51, 54, 55, 56, 57, 58, 59, 60, 70, 83, 312, 315, 336, 454, 513, 261, 144, 149, 17, 67];
const world = {
  1: { kd: 'pc', action: 'idle', cls: 0 }, 2: { kd: 'pc', action: 'idle', cls: 0 }, 3: { kd: 'mob', action: 'idle', cls: 1002 },
  4: { kd: 'pc', action: 'die', cls: 0 }, 5: { kd: 'pc', action: 'sit', cls: 0 },
};
const context = (extra = {}) => ({ entity: id => world[id] ?? null, scope: ALL, ...extra });
const cues = (event, extra) => skillCues(event, context(extra));
const of = (list, kind) => list.filter(cue => cue.kind === kind);
const cast = (patch = {}) => ({ e: 'cast', at: 0, s: 1, t: 0, x: 0, y: 0, sk: SK.MG_FIREBOLT, ms: 800, el: 0, ...patch });

test('cast bar: 60x6 green bar of the packet delay (EntityCast.js:48-49,62; Entity.js:1776-1781)', () => {
  const [bar] = of(cues(cast()), 'castBar');
  assert.deepEqual(bar, { kind: 'castBar', actor: 1, ms: 800, color: '#00FF00', width: 60, height: 6, draw: true });
});

test('no delay -> no bar, no ring, no lock-on (Entity.js:1776 if (pkt.delayTime), :1904)', () => {
  const list = cues(cast({ ms: 0, t: 2, x: 5, y: 5 }));
  for (const kind of ['castBar', 'ring', 'lockon', 'groundSample']) assert.deepEqual(of(list, kind), [], kind);
});

test('hideCastBar skill keeps its table row but draws no bar (SkillEffect.js:186 KN_BRANDISHSPEAR; Entity.js:1778)', () => {
  const [bar] = of(cues(cast({ sk: SK.KN_BRANDISHSPEAR })), 'castBar');
  assert.equal(bar.draw, false);
  assert.equal(bar.reason, 'hideCastBar');
  assert.equal(of(cues(cast({ sk: SK.MG_FIREBOLT })), 'castBar')[0].draw, true);
});

test('KN_AUTOCOUNTER bar is always 1000 ms, with or without a delay (Entity.js:1808-1810)', () => {
  const none = of(cues(cast({ sk: SK.KN_AUTOCOUNTER, ms: 0 })), 'castBar');
  assert.deepEqual(none.map(bar => [bar.ms, bar.draw]), [[1000, true]]);
  const withDelay = of(cues(cast({ sk: SK.KN_AUTOCOUNTER, ms: 300 })), 'castBar');
  assert.equal(withDelay.at(-1).ms, 1000);
  assert.equal(of(cues(cast({ sk: SK.MG_FIREBOLT, ms: 0 })), 'castBar').length, 0);
});

test('element ring table el 0..9 (Entity.js:1891-1921 + EffectConst.js:24,66-71,466)', () => {
  const expected = [12, 54, 57, 55, 56, 59, 58, 454, 58, 454];
  expected.forEach((effectId, el) => {
    const [ring] = of(cues(cast({ el })), 'ring');
    assert.deepEqual([ring.effectId, ring.draw, ring.ms, ring.source], [effectId, true, 800, 'element'], `el ${el}`);
  });
  assert.equal(of(cues(cast({ el: 10 })), 'ring')[0].effectId, 12, 'other values keep the :1885 default');
});

test('ring ids outside odin-fx-scope are not drawn and say why (scripts/fixtures/odin-fx-scope.json has 12, not 54)', () => {
  const real = { scope: undefined };
  assert.equal(of(cues(cast({ el: 0 }), real), 'ring')[0].draw, true);
  const [water] = of(cues(cast({ el: 1 }), real), 'ring');
  assert.deepEqual([water.effectId, water.draw, water.reason], [54, false, 'not-in-scope']);
});

test('hideCastAura skill draws no ring (SkillEffect.js KN_AUTOCOUNTER row; Entity.js:1878-1880)', () => {
  const [ring] = of(cues(cast({ sk: SK.KN_AUTOCOUNTER })), 'ring');
  assert.deepEqual([ring.draw, ring.reason], [false, 'hideCastAura']);
});

test("skill's own castAuraEffectId replaces the element ring, a list plays each (SkillEffect.js:260 id 5451 -> 12, [9,12] id 5459; Entity.js:1926-1930)", () => {
  const single = of(cues(cast({ sk: 5451, el: 3 })), 'ring');
  assert.deepEqual(single.map(ring => [ring.effectId, ring.source]), [[12, 'skill']]);
  const list = of(cues(cast({ sk: 5459, el: 3 })), 'ring');
  assert.deepEqual(list.map(ring => ring.effectId), [9, 12]);
});

test('4th-job ids 5401-5507 / 6001-6006 without their own aura show no element ring (CastAuraRule.js:21-28)', () => {
  assert.equal(of(cues(cast({ sk: 5507 })), 'ring')[0].reason, 'hideCastAura', '5507 has a row without castAuraEffectId');
  assert.equal(of(cues(cast({ sk: 5401 })), 'ring')[0].reason, 'hideCastAura', 'lower bound, no table row at all');
  assert.equal(of(cues(cast({ sk: 6006 })), 'ring')[0].reason, 'hideCastAura');
  assert.equal(of(cues(cast({ sk: 5400 })), 'ring')[0].draw, true, 'just below the range');
  assert.equal(of(cues(cast({ sk: 5508 })), 'ring')[0].draw, true, 'just above the range');
  assert.equal(of(cues(cast({ sk: 6007 })), 'ring')[0].draw, true);
  assert.equal(of(cues(cast({ sk: 6001 })), 'ring')[0].source, 'skill', '6001 has its own aura inside the range');
});

test('lock-on on a target other than the caster, ground sample at x,y otherwise (Entity.js:1848-1875)', () => {
  const [lock] = of(cues(cast({ t: 2, x: 9, y: 9 })), 'lockon');
  assert.deepEqual([lock.effectId, lock.actor, lock.ms, lock.draw], [60, 2, 800, true]);
  assert.deepEqual(of(cues(cast({ t: 2, x: 9, y: 9 })), 'groundSample'), []);
  assert.deepEqual(of(cues(cast({ t: 1 })), 'lockon'), [], 'self target is not a lock-on');
  const [sample] = of(cues(cast({ t: 0, x: 20, y: 30 })), 'groundSample');
  assert.deepEqual([sample.effectId, sample.x, sample.y, sample.ms, sample.draw], [513, 20, 30, 800, true]);
  assert.deepEqual(of(cues(cast({ t: 0, x: 20, y: 0 })), 'groundSample'), [], ':1860 needs both x and y');
  const real = { scope: undefined };
  assert.deepEqual(of(cues(cast({ t: 2 }), real), 'lockon').map(cue => [cue.draw, cue.reason]), [[false, 'not-in-scope']]);
  assert.deepEqual(of(cues(cast({ t: 0, x: 1, y: 1 }), real), 'groundSample').map(cue => [cue.draw, cue.reason]), [[false, 'not-in-scope']]);
});

test('beginCastEffectId plays on the caster (EffectManager.js:1469-1490; SkillEffect.js MO_EXTREMITYFIST row 271 -> 12)', () => {
  const [begin] = of(cues(cast({ sk: SK.MO_EXTREMITYFIST })), 'effect');
  assert.deepEqual([begin.slot, begin.on, begin.actor, begin.effectId, begin.draw], ['beginCastEffectId', 'caster', 1, 12, true]);
});

test('cast by an unknown caster draws nothing (Entity.js:1759 if (!srcEntity) return)', () => {
  assert.deepEqual(cues(cast({ s: 99 })), []);
});

test('speech: Chinese skill name + " !!" for 5 s, players only (Entity.js:1596,1838; EntityDialog.js:134-139)', () => {
  for (const event of [cast(), { e: 'use', at: 0, s: 1, t: 2, sk: SK.MG_FIREBOLT, val: 0, ok: 1 },
    { e: 'skl', at: 0, s: 1, t: 3, sk: SK.MG_FIREBOLT, lv: 5, amo: 0, dmo: 0, dmg: 10, div: 1, ty: 0 }]) {
    const [say] = of(cues(event), 'speech');
    assert.deepEqual([say.text, say.ms, say.actor, say.draw], ['火箭術 !!', 5000, 1, true], event.e);
  }
  assert.deepEqual(of(cues(cast({ s: 3 })), 'speech'), [], 'a monster does not shout');
});

test('speech names come from the repo skill table, never English; unknown id -> 未知技能 (PLAN Q-a; Entity.js:1596)', () => {
  assert.equal(of(cues(cast({ sk: SK.AL_HEAL })), 'speech')[0].text, '治癒術 !!');
  assert.equal(of(cues(cast({ sk: 99999 })), 'speech')[0].text, '未知技能 !!');
  for (const name of Object.values(tables.names)) assert.match(name, /\p{Script=Han}/u);
});

test('hiding / talking / 3rd-job extra skills never shout (Entity.js:60-89 exclusion list)', () => {
  const hiding = [SK.TF_HIDING, SK.AS_CLOAKING];
  const talking = [SK.BA_FROSTJOKE, SK.DC_SCREAM];
  const extra = [SK.LG_OVERBRAND_BRANDISH, SK.WL_SUMMON_ATK_GROUND];
  for (const sk of [...hiding, ...talking, ...extra]) {
    assert.deepEqual(of(cues(cast({ sk })), 'speech'), [], `cast ${sk}`);
    assert.deepEqual(of(cues({ e: 'use', at: 0, s: 1, t: 2, sk, val: 0, ok: 1 }), 'speech'), [], `use ${sk}`);
    assert.deepEqual(of(cues({ e: 'skl', at: 0, s: 1, t: 3, sk, lv: 1, amo: 0, dmo: 0, dmg: 5, div: 1, ty: 0 }), 'speech'), [], `skl ${sk}`);
  }
  assert.equal(tables.exclude.length, 23, 'Entity.js:60-89 lists 9 + 2 + 12 ids');
  assert.equal(of(cues(cast({ sk: SK.MG_FIREBALL })), 'speech').length, 1);
});

test('damage skill shouts only with level >= 0 and skill id >= 0 (Entity.js:1585-1595)', () => {
  const skl = patch => ({ e: 'skl', at: 0, s: 1, t: 3, sk: SK.MG_FIREBOLT, lv: 1, amo: 0, dmo: 0, dmg: 5, div: 1, ty: 0, ...patch });
  assert.equal(of(cues(skl({ lv: 0 })), 'speech').length, 1);
  assert.equal(of(cues(skl({ lv: -1 })), 'speech').length, 0);
  assert.equal(of(cues(skl({ sk: -1 })), 'speech').length, 0);
});

test('cancel clears the bar and the cast effects of that entity (Entity.js:1941-1949)', () => {
  const [clear] = cues({ e: 'cancel', at: 0, id: 1 });
  assert.deepEqual(clear, { kind: 'castClear', actor: 1, draw: true,
    effectIds: [12, 1709, 54, 55, 56, 57, 58, 59, 830, 2368, 454, 60, 513, 831, 840, 841, 842, 843, 845] });
  assert.deepEqual(cues({ e: 'cancel', at: 0, id: 99 }), [], 'unknown entity: nothing to clear (:1942 if (entity))');
});

test('use: target effect, caster effect, success only when ok === 1 (Entity.js:1512-1514; EffectManager.js:968-1036,1038-1060)', () => {
  const use = patch => ({ e: 'use', at: 0, s: 1, t: 2, sk: SK.SM_PROVOKE, val: 0, ok: 1, ...patch });
  const [win] = of(cues(use()), 'effect');
  assert.deepEqual([win.slot, win.on, win.actor, win.effectId, win.draw], ['successEffectId', 'target', 2, 67, true]);
  assert.deepEqual(of(cues(use({ ok: 0 })), 'effect'), []);
  const [self] = of(cues(use({ sk: SK.SM_ENDURE, t: 1 })), 'effect');
  assert.deepEqual([self.slot, self.on, self.actor, self.effectId], ['successEffectIdOnCaster', 'caster', 1, 11]);
  const [heal] = of(cues(use({ sk: SK.AL_HEAL })), 'effect');
  assert.deepEqual([heal.slot, heal.effectId, heal.draw, heal.reason], ['effectId', 312, true, undefined]);
  const [lost] = of(cues(use({ t: 99 })), 'effect');
  assert.deepEqual([lost.draw, lost.reason], [false, 'target-missing']);
});

test('effect ids never guessed: unknown scope id, string file name, function row (odin-fx-scope.json; SkillEffect.js:271 row)', () => {
  const real = { scope: undefined };
  const healUse = { e: 'use', at: 0, s: 1, t: 2, sk: SK.AL_HEAL, val: 5, ok: 1 };
  const heal = of(cues(healUse, { scope: [] }), 'effect')[0];
  assert.deepEqual([heal.effectId, heal.draw, heal.reason], [312, false, 'not-in-scope']);
  assert.equal(of(cues(healUse, real), 'effect')[0].draw, true, '312 is in the real scope file');
  const named = of(cues({ e: 'use', at: 0, s: 1, t: 2, sk: 5459 + 1, val: 0, ok: 1 }, real), 'effect');
  assert.ok(named.every(cue => cue.draw === false));
  const fn = of(cues({ e: 'use', at: 0, s: 1, t: 2, sk: SK.MO_EXTREMITYFIST, val: 0, ok: 1 }), 'effect')[0];
  assert.deepEqual([fn.draw, fn.reason], [false, 'dynamic-effect']);
  const str = of(cues({ e: 'use', at: 0, s: 1, t: 2, sk: 5451, val: 0, ok: 1 }), 'effect');
  assert.deepEqual(str.map(cue => [cue.effectId, cue.draw, cue.reason]), [['ef_hn_doublebowlingbash', false, 'non-numeric-effect']]);
});

test('skl: hit effects need damage; hitEffectOnce plays once; splash packets skip release (Entity.js:1671-1684,1728-1735; EffectManager.js:1313-1385)', () => {
  const skl = patch => ({ e: 'skl', at: 0, s: 1, t: 3, sk: SK.MG_FIREBALL, lv: 5, amo: 0, dmo: 0, dmg: 40, div: 3, ty: 8, ...patch });
  const hits = list => of(list, 'effect').filter(cue => cue.slot === 'hitEffectId');
  const fireball = hits(cues(skl()));
  assert.deepEqual(fireball.map(cue => [cue.effectId, cue.count, cue.actor]), [[49, 1, 3], [1, 1, 3]], 'hitEffectOnce: [49,1], count 1');
  assert.deepEqual(hits(cues(skl({ dmg: 0 }))), [], 'no damage, no hit effect');
  const bash = cues(skl({ sk: SK.SM_BASH }));
  assert.deepEqual(hits(bash).map(cue => [cue.effectId, cue.count]), [[0, 3], [1, 3]], 'SM_BASH hitEffectId [0,1] once per hit');
  const caster = of(cues(skl({ dmg: 0 })), 'effect').filter(cue => cue.slot === 'damageEffectIdOnCaster');
  assert.deepEqual(caster.map(cue => [cue.actor, cue.effectId]), [[1, 24]], 'MG_FIREBALL damageEffectIdOnCaster 24 on every packet');
  assert.deepEqual(hits(cues(skl({ s: 1, t: 1, ty: 6 }))), [], 'self skill packet (:1673)');
  const grenade = skl({ sk: SK.MO_EXTREMITYFIST, ty: 5 });
  assert.equal(of(cues(grenade), 'effect').filter(cue => cue.slot === 'effectId').length, 0, 'ty 5 = SPLASH skips spamSkill');
  assert.equal(of(cues({ ...grenade, ty: 0 }), 'effect').filter(cue => cue.slot === 'effectId').length, 1);
});

test('gnd: table effect at x,y; groundEffectIdByLevel picks level-1, past the end the last (Skill.js:136-142; EffectManager.js:979-1000)', () => {
  const gnd = patch => ({ e: 'gnd', at: 0, s: 1, sk: SK.MG_THUNDERSTORM, lv: 3, x: 40, y: 41, ...patch });
  const [by] = of(cues(gnd()), 'effect');
  assert.deepEqual([by.slot, by.effectId, by.x, by.y, by.level, by.draw], ['groundEffectIdByLevel', 30, 40, 41, 3, true], 'MG_THUNDERSTORM [30]');
  assert.equal(of(cues(gnd({ lv: 9 }), { scope: [] }), 'effect')[0].draw, false, 'out of scope -> not drawn');
  assert.equal(of(cues(gnd({ lv: 9 })), 'effect')[0].effectId, 30, 'a level past the end plays the last file');
  assert.deepEqual(of(cues(gnd({ lv: 0 })), 'effect'), [], 'level 0 plays no by-level file');
  const [lone] = of(cues(gnd({ sk: 70 })), 'effect');
  assert.deepEqual([lone.slot, lone.on, lone.effectId, lone.draw, lone.x], ['effectId', 'ground', 83, true, 40]);
  assert.deepEqual(cues(gnd({ sk: 99999 })), []);
});

test('unit / unitdel: persistent effect by unit kind until removal (Entity.js:1524-1535; EffectManager.js:877-940)', () => {
  const [up] = cues({ e: 'unit', at: 0, id: 500, x: 10, y: 11, kind: 126, src: 1 });
  assert.deepEqual([up.kind, up.actor, up.effectId, up.persistent, up.draw, up.x, up.y], ['groundUnit', 500, 315, true, true, 10, 11]);
  assert.deepEqual(cues({ e: 'unitdel', at: 0, id: 500 }), [{ kind: 'groundUnitEnd', actor: 500, draw: true }]);
  const [gone] = cues({ e: 'unit', at: 0, id: 501, x: 1, y: 1, kind: 999999, src: 1 });
  assert.deepEqual([gone.draw, gone.reason], [false, 'unit-kind-unknown']);
  const [out] = cues({ e: 'unit', at: 0, id: 502, x: 1, y: 1, kind: 126, src: 1 }, { scope: [] });
  assert.deepEqual([out.draw, out.reason], [false, 'not-in-scope']);
  const fallback = cues({ e: 'unit', at: 0, id: 503, x: 1, y: 1, kind: 292, src: 1 });
  assert.ok(fallback.every(cue => cue.draw === false), 'string-named unit effects are not drawn');
});

test('fx: direct effect id on the entity, scope-gated (Entity.js special effect, EffectManager.spam)', () => {
  const [ok] = cues({ e: 'fx', at: 0, id: 1, ef: 22 });
  assert.deepEqual([ok.effectId, ok.actor, ok.draw], [22, 1, true]);
  assert.deepEqual(cues({ e: 'fx', at: 0, id: 1, ef: 987654 }).map(cue => cue.reason), ['not-in-scope']);
  assert.deepEqual(cues({ e: 'fx', at: 0, id: 99, ef: 22 }).map(cue => cue.reason), ['target-missing']);
});

test('action: table chain, per-job default, nothing while dead or sitting (Entity.js:1454-1468; SkillAction.js:92-98)', () => {
  const use = patch => ({ e: 'use', at: 0, s: 1, t: 2, sk: SK.MG_FIREBOLT, val: 0, ok: 1, ...patch });
  const [table] = of(cues(use({ sk: SK.SM_BASH })), 'action');
  assert.deepEqual([table.chain, table.source], [['ATTACK', 'READYFIGHT'], 'table']);
  assert.deepEqual(of(cues(use()), 'action').map(cue => [cue.chain, cue.source]), [[['SKILL', 'IDLE'], 'DEFAULT']]);
  const job = cls => (cls === 4 ? 'monk' : cls === 4218 ? 'doram' : undefined);
  world[6] = { kd: 'pc', action: 'idle', cls: 4 }; world[7] = { kd: 'pc', action: 'idle', cls: 4218 };
  assert.equal(of(cues(use({ s: 6 }), { jobKind: job }), 'action')[0].source, 'DEFAULT_MONK');
  assert.deepEqual(of(cues(use({ s: 7 }), { jobKind: job }), 'action')[0].chain, ['ATTACK2', 'IDLE']);
  assert.deepEqual(of(cues(use({ s: 4 })), 'action'), [], 'dead caster');
  assert.deepEqual(of(cues(use({ s: 5 })), 'action'), [], 'sitting caster');
  assert.deepEqual(of(cues(use({ sk: SK.NV_BASIC })), 'action'), [], 'SkillAction false = prevent default');
});

test('cast action: players only, held on the first frame while the bar runs (Entity.js:1787-1799)', () => {
  const [held] = of(cues(cast()), 'action');
  assert.deepEqual([held.chain, held.hold], [['SKILL'], true]);
  assert.equal(of(cues(cast({ ms: 0 })), 'action')[0].hold, false);
  assert.deepEqual(of(cues(cast({ s: 3 })), 'action'), [], 'monsters do not use ACTION.SKILL (:1786)');
});

test('use: effectId lands on the target and effectIdOnCaster on the caster, success caster row on the caster (SkillEffect.js KN_BRANDISHSPEAR 70/144, SM_ENDURE 11; EffectManager.js:968-1036)', () => {
  const use = patch => ({ e: 'use', at: 0, s: 1, t: 2, sk: SK.KN_BRANDISHSPEAR, val: 0, ok: 0, ...patch });
  const rows = of(cues(use()), 'effect').map(cue => [cue.slot, cue.actor, cue.on, cue.effectId]);
  assert.deepEqual(rows, [['effectId', 2, 'target', 70], ['effectIdOnCaster', 1, 'caster', 144]]);
  const [win] = of(cues(use({ sk: SK.SM_ENDURE, ok: 1 })), 'effect');
  assert.deepEqual([win.slot, win.actor, win.on, win.effectId], ['successEffectIdOnCaster', 1, 'caster', 11]);
  const prove = of(cues(use({ sk: SK.SM_PROVOKE, ok: 1 })), 'effect');
  assert.deepEqual(prove.map(cue => [cue.slot, cue.actor]), [['successEffectId', 2]], 'success row on the target');
});

test('use by a caster the sight table does not know still draws the target side (Entity.js:1436-1454 only guards srcEntity)', () => {
  const [lost, ...rest] = cues({ e: 'use', at: 0, s: 99, t: 2, sk: SK.KN_BRANDISHSPEAR, val: 0, ok: 0 });
  assert.equal(rest.length, 1);
  assert.deepEqual([lost.slot, lost.actor, lost.draw], ['effectId', 2, true]);
  assert.deepEqual([rest[0].slot, rest[0].draw, rest[0].reason], ['effectIdOnCaster', false, 'caster-missing']);
  assert.deepEqual(of(cues({ e: 'use', at: 0, s: 99, t: 2, sk: SK.MG_FIREBOLT, val: 0, ok: 1 }), 'speech'), []);
  const none = cues({ e: 'skl', at: 0, s: 99, t: 3, sk: SK.MG_FIREBOLT, lv: 1, amo: 0, dmo: 0, dmg: 5, div: 1, ty: 0 });
  assert.deepEqual(of(none, 'speech').concat(of(none, 'action')), []);
  assert.ok(of(none, 'effect').length > 0, 'target-side effects of a damage skill remain');
});

test('an entity lookup returning undefined behaves like null (missing owner is reported, not drawn)', () => {
  const [lost] = of(skillCues({ e: 'use', at: 0, s: 1, t: 2, sk: SK.KN_BRANDISHSPEAR, val: 0, ok: 0 },
    { entity: id => (id === 1 ? world[1] : undefined), scope: ALL }), 'effect');
  assert.deepEqual([lost.draw, lost.reason], [false, 'target-missing']);
});

test('skl: before-hit, first-hit, hit-on-caster, damage-on-target, release and effectIdOnCaster rows (EffectManager.js:1313-1470; SkillEffect.js)', () => {
  const skl = patch => ({ e: 'skl', at: 0, s: 1, t: 3, sk: SK.MG_FIREBOLT, lv: 5, amo: 0, dmo: 0, dmg: 40, div: 2, ty: 0, ...patch });
  const rows = (patch) => of(cues(skl(patch)), 'effect').map(cue => [cue.slot, cue.actor, cue.effectId, cue.count]);
  assert.deepEqual(rows({ sk: 84 }), [['beforeHitEffectId', 3, 94, 2], ['effectId', 3, 93, undefined]], '84 beforeHitEffectId 94, effectId 93');
  assert.deepEqual(rows({ sk: 86 }), [['beforeHitEffectIdOnCaster', 1, 116, 2], ['hitEffectIdOnCaster', 1, 117, 2]], '86 water ball');
  assert.deepEqual(rows({ sk: 13 }), [['hitEffectId', 3, 0, 2], ['firstHitEffectId', 3, 1, 1], ['damageEffectIdOnCaster', 1, 15, undefined]], '13 first hit once');
  const bolt = rows({ sk: SK.MG_FIREBOLT }).map(row => row.slice(0, 3));
  assert.deepEqual(bolt, [['hitEffectId', 3, 49], ['damageEffectIdOnTarget', 3, 31]]);
  assert.deepEqual(rows({ sk: 137 }), [['hitEffectId', 3, 132, 2], ['releaseEffectId', 3, 123, undefined]], '137 release 123');
  assert.deepEqual(rows({ sk: 56 }).map(row => row.slice(0, 3)), [['hitEffectId', 3, 147], ['effectIdOnCaster', 1, 148]]);
});

test('skl: target-less packets skip target rows, a source-less one skips the caster row, zero hits play no hit effects (Entity.js:1668,1673,1713,1732)', () => {
  const skl = patch => ({ e: 'skl', at: 0, s: 1, t: 3, sk: 56, lv: 5, amo: 0, dmo: 0, dmg: 40, div: 2, ty: 0, ...patch });
  const slots = patch => of(cues(skl(patch)), 'effect').map(cue => `${cue.slot}:${cue.draw}`);
  assert.deepEqual(slots({}), ['hitEffectId:true', 'effectIdOnCaster:true']);
  assert.deepEqual(slots({ t: 99 }), [], 'no target entity: no hit rows and no release block');
  assert.deepEqual(slots({ s: 99 }), ['hitEffectId:true']);
  assert.deepEqual(slots({ div: 0 }), ['effectIdOnCaster:true']);
  assert.deepEqual(slots({ dmg: 0 }), ['effectIdOnCaster:true']);
});

test('skl: self-targeted skill packet plays no hit rows but the damage rows still play (Entity.js:1673)', () => {
  const self = { e: 'skl', at: 0, s: 1, t: 1, sk: SK.MG_FIREBALL, lv: 5, amo: 0, dmo: 0, dmg: 40, div: 1, ty: 6 };
  assert.deepEqual(of(cues(self), 'effect').map(cue => cue.slot), ['damageEffectIdOnCaster']);
  const other = of(cues({ ...self, ty: 0 }), 'effect').map(cue => cue.slot);
  assert.deepEqual(other, ['hitEffectId', 'hitEffectId', 'damageEffectIdOnCaster']);
  const diff = of(cues({ ...self, t: 3, ty: 6 }), 'effect').map(cue => cue.slot);
  assert.ok(diff.includes('hitEffectId'), 'a skill packet type on another target still hits');
  const sameNormal = of(cues({ ...self, ty: 0 }), 'effect').map(cue => cue.slot);
  assert.ok(sameNormal.includes('hitEffectId'), 'same entity but not type SKILL still hits');
});

test('skl: damage packet with skill id 0 still shouts (Entity.js:1595 only rejects SKID < 0)', () => {
  const skl = { e: 'skl', at: 0, s: 1, t: 3, sk: 0, lv: 1, amo: 0, dmo: 0, dmg: 5, div: 1, ty: 0 };
  assert.equal(of(cues(skl), 'speech')[0].text, '未知技能 !!', 'id 0 is not in the skill name table');
});

test('gnd: caster row on the caster, level rule and ground x,y gate (Skill.js:142; EffectManager.js:979-1000,1015-1035)', () => {
  const gnd = patch => ({ e: 'gnd', at: 0, s: 1, sk: 56, lv: 1, x: 7, y: 8, ...patch });
  const [onCaster] = of(cues(gnd()), 'effect');
  assert.deepEqual([onCaster.slot, onCaster.on, onCaster.actor, onCaster.effectId, onCaster.draw], ['effectIdOnCaster', 'caster', 1, 148, true]);
  const [missing] = of(cues(gnd({ s: 99 })), 'effect');
  assert.deepEqual([missing.draw, missing.reason], [false, 'caster-missing']);
  assert.equal(of(cues(gnd({ sk: SK.MG_THUNDERSTORM, lv: 1 })), 'effect')[0].effectId, 30, 'lv 1 -> index 0');
  assert.equal(of(cues(gnd({ sk: SK.MG_THUNDERSTORM, lv: 0 })), 'effect').length, 0);
  assert.equal(of(cues(gnd({ sk: SK.MG_THUNDERSTORM, lv: -1 })), 'effect').length, 0);
  assert.equal(of(cues(gnd({ sk: 70, lv: 4 })), 'effect').every(cue => cue.slot !== 'groundEffectIdByLevel'), true, 'skill without a level table');
});

test('cast with x set but y 0 draws no ground sample (Entity.js:1860 needs both)', () => {
  assert.deepEqual(of(cues(cast({ t: 0, x: 0, y: 30 })), 'groundSample'), []);
});

test('injected tables: level pick uses the table, fallback unit effects play once, null / missing slots draw nothing, inherited keys are not rows', () => {
  const tiny = {
    ...tables,
    effects: { 900: { effectId: null, groundEffectIdByLevel: [11, 12, 13], hitEffectId: [] }, 901: { castAuraEffectId: 0 },
      902: { groundEffectIdByLevel: [0, 12] } },
    units: { 7: [999] }, unitFallback: { 7: [12], 8: [12] }, names: {}, actions: {}, exclude: [],
  };
  const withTiny = { tables: tiny, scope: [11, 12, 13, 999] };
  const gnd = lv => ({ e: 'gnd', at: 0, s: 1, sk: 900, lv, x: 1, y: 2 });
  assert.deepEqual(of(cues(gnd(2), withTiny), 'effect').map(cue => cue.effectId), [12], 'level 2 -> second file, null effectId row ignored');
  assert.deepEqual(of(cues(gnd(1), withTiny), 'effect').map(cue => cue.effectId), [11]);
  assert.deepEqual(of(cues(gnd(3), withTiny), 'effect').map(cue => cue.effectId), [13]);
  const falsy = lv => of(cues({ ...gnd(lv), sk: 902 }, withTiny), 'effect').map(cue => cue.effectId);
  assert.deepEqual([falsy(1), falsy(2), falsy(9)], [[], [12], [12]], 'a falsy file id is skipped (EffectManager.js:998)');
  const [primary, older] = cues({ e: 'unit', at: 0, id: 5, x: 1, y: 1, kind: 7, src: 1 }, { tables: tiny, scope: [12] });
  assert.deepEqual([primary.draw, primary.persistent, older.draw, older.persistent, older.effectId], [false, true, true, false, 12]);
  const only = cues({ e: 'unit', at: 0, id: 6, x: 1, y: 1, kind: 8, src: 1 }, { tables: tiny, scope: [12] });
  assert.deepEqual(only.map(cue => [cue.effectId, cue.persistent, cue.draw]), [[12, false, true]]);
  const live = cues({ e: 'unit', at: 0, id: 6, x: 1, y: 1, kind: 7, src: 1 }, { tables: tiny, scope: [999, 12] });
  assert.deepEqual(live.map(cue => [cue.effectId, cue.persistent, cue.draw]), [[999, true, true]], 'a drawable unit effect suppresses the fallback');
  assert.equal(cues({ e: 'use', at: 0, s: 1, t: 2, sk: 900, val: 0, ok: 1 }, withTiny).filter(cue => cue.kind === 'effect').length, 0);
  assert.deepEqual(of(cues(cast({ sk: 901, el: 1 }), withTiny), 'ring').map(cue => cue.source), ['element'], 'a falsy own aura falls back to the element ring');
});

test('table lookups ignore inherited object keys (constructor / toString are not skills, kinds or elements)', () => {
  assert.equal(of(cues(cast({ sk: 'constructor' })), 'speech')[0].text, '未知技能 !!');
  assert.deepEqual(of(cues(cast({ sk: 'constructor', ms: 100 })), 'ring').map(cue => cue.effectId), [12]);
  assert.deepEqual(of(cues(cast({ el: 'constructor' })), 'ring').map(cue => cue.effectId), [12]);
  assert.deepEqual(cues({ e: 'use', at: 0, s: 1, t: 2, sk: 'toString', val: 0, ok: 1 }).map(cue => cue.kind), ['speech', 'action']);
  assert.deepEqual(cues({ e: 'gnd', at: 0, s: 1, sk: 'constructor', lv: 1, x: 1, y: 1 }), []);
  assert.deepEqual(cues({ e: 'unit', at: 0, id: 1, x: 1, y: 1, kind: 'constructor', src: 1 }).map(cue => cue.reason), ['unit-kind-unknown']);
  assert.deepEqual(cues({ e: 'unit', at: 0, id: 1, x: 1, y: 1, kind: 'toString', src: 1 }).map(cue => cue.reason), ['unit-kind-unknown']);
  const act = cues({ e: 'use', at: 0, s: 1, t: 2, sk: 'constructor', val: 0, ok: 1 }).find(cue => cue.kind === 'action');
  assert.equal(act.source, 'DEFAULT');
});

test('unrelated events and a missing table are inert / loud', () => {
  assert.deepEqual(cues({ e: 'hp', at: 0, id: 1, hp: 1, mhp: 2 }), []);
  globalThis.roOdinSkillTables = undefined;
  try { assert.throws(() => skillCues(cast(), { entity: () => null }), /not loaded/); } finally { globalThis.roOdinSkillTables = tables; }
});
