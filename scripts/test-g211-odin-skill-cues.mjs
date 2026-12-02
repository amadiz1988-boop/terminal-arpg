// G8L-211 odin S15-A: sight skill events -> cue descriptions (data layer only; no DOM, engine or browser).
// Expected values are literals read from roBrowserLegacy 00018f7 (Legacy path:line beside each case), never computed by
// the product. Legacy root = src/ of E:/codex-task-data/upstream/roBrowserLegacy.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LEGACY_SRC, legacyOracle } from './lib/legacy-oracle.mjs';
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

// G3 put the element rings 54-59 / 454 into scripts/fixtures/odin-fx-scope.json, so the gate is shown on the shipped scope with 54 taken out.
test('ring ids outside odin-fx-scope are not drawn and say why (the shipped scope has 12; 54 taken out of it)', () => {
  const real = { scope: tables.fxScope.filter(id => id !== '54') };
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

// Work order rule 4 + control ruling R2: no Latin letter reaches the player except these game-standard writings.
const LATIN_OK = ['HP', 'SP', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

test('S15-M3 every shouted name: Latin letters only from the allowed list, no bracketed English note', () => {
  assert.deepEqual([...tables.nameLatinAllowed], LATIN_OK, 'the generator allows exactly the ruled list');
  for (const [id, name] of Object.entries(tables.names)) {
    const words = name.normalize('NFKC').match(/\p{Script=Latin}+/gu) ?? [];
    for (const word of words) assert.ok(LATIN_OK.includes(word), `skill ${id} "${name}" has "${word}"`);
    assert.doesNotMatch(name, /[(（][^()（）]*[A-Za-z]/, `skill ${id} "${name}" keeps a bracketed English note`);
    assert.equal(name, name.trim(), `skill ${id} name is trimmed`);
  }
  assert.equal(tables.names[2535], '開設購買商店', 'the reviewer F6 case: 開設購買商店(BUYING STORE)');
  assert.equal(tables.names[144], '移動時恢復HP', 'HP is allowed');
  assert.equal(tables.names[2544], '改裝手推車II', 'a Roman numeral is allowed');
  for (const [sk, text] of [[2535, '開設購買商店 !!'], [144, '移動時恢復HP !!'], [2544, '改裝手推車II !!']]) {
    assert.equal(of(cues(cast({ sk })), 'speech')[0].text, text, `shout of ${sk}`);
  }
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
  assert.deepEqual(of(cues(use({ t: 99 })), 'effect'), [], 'target not in sight: Entity.js:1473 if (dstEntity) plays nothing');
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

test('an entity lookup returning undefined behaves like null (missing target: nothing, missing caster: reported, not drawn)', () => {
  const noTarget = { entity: id => (id === 1 ? world[1] : undefined), scope: ALL };
  assert.deepEqual(of(skillCues({ e: 'use', at: 0, s: 1, t: 2, sk: SK.KN_BRANDISHSPEAR, val: 0, ok: 0 }, noTarget), 'effect'), []);
  const noCaster = { entity: id => (id === 2 ? world[2] : undefined), scope: ALL };
  const [lost] = of(skillCues({ e: 'use', at: 0, s: 1, t: 2, sk: SK.KN_BRANDISHSPEAR, val: 0, ok: 0 }, noCaster), 'effect')
    .filter(cue => cue.on === 'caster');
  assert.deepEqual([lost.draw, lost.reason], [false, 'caster-missing']);
});

test('S15-M1 use: target not in sight -> no table effect on either end, speech and action stay (Entity.js:1436-1468 before :1473 if (dstEntity); :1511-1514 inside it)', () => {
  const use = patch => ({ e: 'use', at: 0, s: 1, t: 99, sk: SK.KN_BRANDISHSPEAR, val: 0, ok: 1, ...patch });
  assert.deepEqual(of(cues(use()), 'effect'), [], 'KN_BRANDISHSPEAR effectIdOnCaster 144 is not played without the target');
  assert.deepEqual(of(cues(use({ sk: SK.SM_ENDURE })), 'effect'), [], 'SM_ENDURE successEffectIdOnCaster 11 is not played without the target');
  assert.deepEqual(of(cues(use({ sk: 56 })), 'effect'), [], 'effectIdOnCaster 148 (the reviewer probe: sk 56 t 99)');
  const kept = cues(use({ sk: SK.MG_FIREBOLT }));
  assert.deepEqual(kept.map(cue => cue.kind), ['speech', 'action'], 'the caster still shouts and acts (:1436-1468 do not need dstEntity)');
  assert.equal(of(cues(use({ t: 2 })), 'effect').length, 2, 'with the target in sight both ends play');
  assert.equal(of(cues(use({ t: 2, sk: SK.SM_ENDURE })), 'effect').length, 1);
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

const sklPacket = patch => ({ e: 'skl', at: 0, s: 1, t: 3, sk: SK.SM_BASH, lv: 5, amo: 0, dmo: 0, dmg: 40, div: 1, ty: 6, ...patch });
const motion = (patch, extra) => of(cues(sklPacket(patch), extra), 'effect').filter(cue => cue.slot === 'motionEffect');

test('S15-M2 spamSkillMotion: the caster plays the motion effect of every damage packet (Entity.js:1729; EffectManager.js:1289-1297; SkillMotionEffect.js:384-422)', () => {
  const [bash] = motion({});
  assert.deepEqual([bash.effectId, bash.actor, bash.on, bash.draw], [16, 1, 'caster', true], 'SM_BASH ty 6: default EF_BASH 16 (:24, :405-422); reviewer probe motionEffectForPacket(5,6,5,true)=16');
  assert.deepEqual(motion({ sk: 84 }).map(cue => cue.effectId), [12], 'SKILL 84 sits in MOTION_EFFECT_RANGES 12 ([65,92], :322)');
  assert.deepEqual(motion({ sk: 1 }).map(cue => cue.effectId), [16], 'a skill without a SkillEffect row still has the default (:395-402)');
  assert.deepEqual(motion({ sk: 99999 }).map(cue => cue.effectId), [16], 'an id no table lists is default 16');
  for (const ty of [4, 6, 8, 9, 13]) assert.equal(motion({ ty }).length, 1, `ty ${ty} is a motion damage type (:27)`);
  for (const ty of [0, 1, 2, 3, 7, 10, 11, 12, 15]) assert.equal(motion({ ty }).length, 0, `ty ${ty} is not (:27)`);
});

test('S15-M2 motion: splash packets stop once the target is in sight unless the skill treats them as normal (SkillMotionEffect.js:30-39,410-415)', () => {
  assert.equal(motion({ ty: 5 }).length, 0, 'ty 5 + target found -> null (probe: motionEffectForPacket(5,5,5,true)=null)');
  assert.equal(motion({ ty: 14 }).length, 0, 'ty 14 is splash too (:30)');
  assert.deepEqual(motion({ ty: 5, t: 99 }).map(cue => cue.effectId), [16], 'ty 5 without a known target plays (probe: (5,5,5,false)=16)');
  assert.deepEqual(motion({ ty: 14, t: 99 }).map(cue => cue.effectId), [16]);
  assert.deepEqual(motion({ ty: 5, sk: 5026 }).map(cue => cue.effectId), [16], '5026 is in SPLASH_AS_NORMAL (:33-36): plays even with the target found');
  assert.deepEqual(motion({ ty: 14, sk: 5046 }).map(cue => cue.effectId), [16]);
  // 739/2450/2477/5030 are null for other reasons in the real data, so the stop-without-target branch is pinned with an injected row.
  const stop = { ...tables, motion: { ...tables.motion, SPLASH_STOP_WITHOUT_TARGET: { 5: [5] } } };
  assert.equal(motion({ ty: 5, t: 99 }, { tables: stop }).length, 0, ':411-413 SPLASH_STOP_WITHOUT_TARGET[5] has 5 -> stops without a target');
  assert.equal(motion({ ty: 14, t: 99 }, { tables: stop }).length, 1, 'only the listed damage types stop');
  assert.equal(motion({ ty: 6, t: 99 }, { tables: stop }).length, 1, 'a non-splash type is not stopped');
  assert.equal(motion({ ty: 5, t: 3 }, { tables: stop }).length, 0, 'target found: the first rule stops it anyway');
  const normalAndStop = { ...tables, motion: { ...tables.motion, SPLASH_AS_NORMAL: [5], SPLASH_STOP_WITHOUT_TARGET: { 5: [5] } } };
  assert.equal(motion({ ty: 5, t: 3 }, { tables: normalAndStop }).length, 1, 'splash-as-normal with the target found: the stop list only applies without a target (:411-413)');
  assert.equal(motion({ ty: 5, t: 99 }, { tables: normalAndStop }).length, 0, 'same skill without a target stops');
});

test('S15-M2 motion: the first listed range group wins when groups overlap (SkillMotionEffect.js:389-393 for...of Object.entries, return on first)', () => {
  const overlap = { ...tables, motion: { ...tables.motion, UNKNOWN_RANGES: [], NONE_RANGES: [], NO_MOTION_EFFECT_RANGES: [],
    MOTION_EFFECT_RANGES: { 7: [[5, 5]], 9: [[5, 5]] } } };
  assert.deepEqual(motion({}, { tables: overlap }).map(cue => cue.effectId), [7]);
});

test('S15-M2 motion: level -2, no-motion / unknown / none skill ranges and ids <= 0 play nothing (SkillMotionEffect.js:42,59,135,384-402,416-418)', () => {
  assert.equal(motion({ lv: -2 }).length, 0, 'packet level -2 (:416)');
  assert.equal(motion({ lv: -1 }).length, 1, 'only -2 is special');
  assert.equal(motion({ sk: 11 }).length, 0, 'NO_MOTION_EFFECT_RANGES [11,21]');
  assert.equal(motion({ sk: 27 }).length, 0, 'NO_MOTION_EFFECT_RANGES [27,27]');
  assert.equal(motion({ sk: 28 }).length, 0, 'NONE_RANGES [28,29]');
  assert.equal(motion({ sk: 275 }).length, 0, 'UNKNOWN_RANGES [275,275]');
  assert.equal(motion({ sk: 0 }).length, 0, 'skill id 0: !(skillId > 0)');
  assert.equal(motion({ sk: -3 }).length, 0, 'negative skill id');
  assert.equal(motion({ sk: 10 }).length, 1, 'just below NO_MOTION [11,21]');
  assert.equal(motion({ sk: 22 }).length, 1, 'just above NO_MOTION [11,21]');
});

test('S15-M2 motion: not replayed when the row\'s own damageEffectIdOnCaster has the same id (EffectManager.js:1294-1297)', () => {
  const twice = of(cues(sklPacket({ sk: 46 })), 'effect').filter(cue => cue.on === 'caster' && cue.actor === 1);
  assert.deepEqual(twice.map(cue => [cue.slot, cue.effectId]), [['damageEffectIdOnCaster', 16]], 'SKILL 46: own caster effect 16 == motion 16 -> one play (SkillEffect.js row 46)');
  assert.equal(motion({ sk: 148 }).length, 0, 'SKILL 148 likewise');
  const other = { ...tables, effects: { ...tables.effects, 5: { damageEffectIdOnCaster: [3, 16] } } };
  assert.equal(motion({}, { tables: other }).length, 0, 'a list containing the id counts (:1294 Array.isArray)');
  const different = { ...tables, effects: { ...tables.effects, 5: { damageEffectIdOnCaster: 3 } } };
  assert.equal(motion({}, { tables: different }).length, 1, 'a different own id leaves the motion effect to play');
  const noRow = { ...tables, effects: { ...tables.effects, 5: { hitEffectId: 0 } } };
  assert.equal(motion({}, { tables: noRow }).length, 1, 'a row without damageEffectIdOnCaster does not suppress it');
});

test('S15-M2 motion: caster must be a known actor id; unknown caster is reported, not drawn; scope-gated (EffectManager.js:1289-1292)', () => {
  const [lost] = motion({ s: 99 });
  assert.deepEqual([lost.draw, lost.reason, lost.effectId], [false, 'caster-missing', undefined]);
  assert.deepEqual(motion({ s: 0 }), [], 's 0: `!srcAID` returns before spam (:1291)');
  const [out] = motion({}, { scope: [12] });
  assert.deepEqual([out.draw, out.reason, out.effectId], [false, 'not-in-scope', 16]);
  const without = of(cues(sklPacket({ t: 99 })), 'effect').filter(cue => cue.slot === 'motionEffect');
  assert.deepEqual(without.map(cue => cue.effectId), [16], 'no target entity: Entity.js:1729 still runs (outside if (dstEntity))');
  assert.deepEqual(motion({ dmg: 0 }).map(cue => cue.effectId), [16], 'motion needs no damage');
});

test('S15-M2 motion order: damage rows, then motion, then release / table effects (Entity.js:1728-1735)', () => {
  const list = of(cues(sklPacket({ sk: 84, ty: 6 })), 'effect').map(cue => cue.slot);
  assert.deepEqual(list, ['beforeHitEffectId', 'motionEffect', 'effectId'], 'SKILL 84: before-hit, motion 12, then the :1733 table effect');
});

test('R2-m3 motion order with damage rows: damage caster, damage target, then motion, then release / table effects (Entity.js:1728-1729,1733)', () => {
  // Real row 8208 (SkillEffect.js): hit rows, damageEffectIdOnTarget, release; its motion is the default 16 (SkillMotionEffect.js:384).
  const real = of(cues(sklPacket({ sk: 8208, ty: 6 })), 'effect').map(cue => cue.slot);
  assert.deepEqual(real, ['hitEffectId', 'hitEffectId', 'damageEffectIdOnTarget', 'motionEffect', 'releaseEffectId']);
  // Injected damage rows on SKILL 84 (motion 12, a different id than the default): the order must not depend on the motion id.
  const injected = { ...tables, effects: { ...tables.effects, 84: { ...tables.effects[84], damageEffectIdOnCaster: 3, damageEffectIdOnTarget: 4 } } };
  const list = of(cues(sklPacket({ sk: 84, ty: 6 }), { tables: injected }), 'effect').map(cue => [cue.slot, cue.effectId]);
  assert.deepEqual(list.map(item => item[0]), ['beforeHitEffectId', 'damageEffectIdOnCaster', 'damageEffectIdOnTarget', 'motionEffect', 'effectId']);
  assert.equal(list.find(item => item[0] === 'motionEffect')[1], 12);
});

test('R2-M1 injected tables: inherited keys are not rows; a null / undefined row is the same for every event (EffectManager.js:1247 SkillEffect[skillId])', () => {
  const inherited = { tables: { ...tables, effects: Object.create({ 900: { hitEffectId: 1, effectId: 2, groundEffectIdByLevel: [3] } }) }, scope: [1, 2, 3] };
  const slotsOf = (event, extra) => of(cues(event, extra), 'effect').map(cue => cue.slot);
  assert.deepEqual(slotsOf(sklPacket({ sk: 900 }), inherited), ['motionEffect'], 'skl: no row -> only the motion effect of the packet');
  assert.deepEqual(slotsOf({ e: 'use', at: 0, s: 1, t: 2, sk: 900, val: 0, ok: 1 }, inherited), [], 'use: no row');
  assert.deepEqual(slotsOf({ e: 'gnd', at: 0, s: 1, sk: 900, lv: 1, x: 1, y: 1 }, inherited), [], 'gnd: no row');
  const inheritedCast = { tables: { ...tables, effects: Object.create({ 900: { hideCastBar: true, hideCastAura: true, castAuraEffectId: 5 } }) }, scope: [5, 12, 54] };
  const castList = cues(cast({ sk: 900, el: 1 }), inheritedCast);
  assert.deepEqual(of(castList, 'castBar').map(bar => bar.draw), [true], 'cast: an inherited row does not hide the bar');
  assert.deepEqual(of(castList, 'ring').map(ring => [ring.source, ring.effectId]), [['element', 54]], 'cast: an inherited row does not give the aura');
  // An own key holding null / undefined is a row that is not an object: use and gnd treat it as "no row" (`if (entry`, `if (!entry)`),
  // skl reads entry.hitEffectOnce on it and throws TypeError (the original code path; production tables never hold such a row, the Legacy undefined row 8217 is dropped by JSON).
  for (const row of [null, undefined]) {
    const injectedRow = { tables: { ...tables, effects: { 900: row } }, scope: [1, 2, 3] };
    assert.deepEqual(slotsOf({ e: 'use', at: 0, s: 1, t: 2, sk: 900, val: 0, ok: 1 }, injectedRow), [], `use ${row}`);
    assert.deepEqual(slotsOf({ e: 'gnd', at: 0, s: 1, sk: 900, lv: 1, x: 1, y: 1 }, injectedRow), [], `gnd ${row}`);
    assert.throws(() => cues(sklPacket({ sk: 900 }), injectedRow), TypeError, `skl ${row}`);
  }
});

test('S15-m1 damage test is truthy like Entity.js:1673 (a negative damage still hits; 0, undefined, NaN do not)', () => {
  const hit = patch => of(cues(sklPacket({ sk: SK.SM_BASH, ty: 0, ...patch })), 'effect').filter(cue => cue.slot === 'hitEffectId').length;
  assert.equal(hit({ dmg: 40 }), 2);
  assert.equal(hit({ dmg: -30000 }), 2, 'negative is truthy in Legacy');
  assert.equal(hit({ dmg: 0 }), 0);
  assert.equal(hit({ dmg: undefined }), 0);
  assert.equal(hit({ dmg: Number.NaN }), 0);
});

test('S15-m4 hitEffectOnce stops every hit row from the second hit, caster rows too (EffectManager.js:1321)', () => {
  const rows = (entry, patch) => of(cues(sklPacket({ sk: 900, ty: 0, div: 3, ...patch }), { tables: { ...tables, effects: { 900: entry } }, scope: [1, 2, 3] }), 'effect')
    .map(cue => [cue.slot, cue.count]);
  const once = rows({ hitEffectId: 1, hitEffectIdOnCaster: 2, firstHitEffectId: 3, beforeHitEffectId: 1, hitEffectOnce: true });
  assert.deepEqual(once, [['beforeHitEffectId', 3], ['hitEffectId', 1], ['firstHitEffectId', 1], ['hitEffectIdOnCaster', 1]], 'before-hit is a separate function and still runs per hit');
  const truthy = rows({ hitEffectId: 1, hitEffectIdOnCaster: 2, hitEffectOnce: 1 });
  assert.deepEqual(truthy, [['hitEffectId', 1], ['hitEffectIdOnCaster', 1]], 'Legacy tests the flag for truthiness, not === true');
  const many = rows({ hitEffectId: 1, hitEffectIdOnCaster: 2, hitEffectOnce: false });
  assert.deepEqual(many, [['hitEffectId', 3], ['hitEffectIdOnCaster', 3]]);
  const absent = rows({ hitEffectId: 1, hitEffectIdOnCaster: 2 });
  assert.deepEqual(absent, [['hitEffectId', 3], ['hitEffectIdOnCaster', 3]], 'the real MG_FIREBALL row has the flag; rows without it play per hit');
});

test('S15-m3 unit keeps lv / range / src for the renderer (EffectManager.js:931-932 skillLevel / unitRange; otherAID creator)', () => {
  const [up] = cues({ e: 'unit', at: 0, id: 500, x: 10, y: 11, kind: 126, src: 7, lv: 3, range: 5 });
  assert.deepEqual([up.src, up.level, up.range], [7, 3, 5]);
  const [plain] = cues({ e: 'unit', at: 0, id: 500, x: 10, y: 11, kind: 126, src: 7 });
  assert.deepEqual([plain.src, plain.level, plain.range], [7, undefined, undefined], 'N3 fields are optional on the wire');
  const [gone] = cues({ e: 'unit', at: 0, id: 501, x: 1, y: 1, kind: 999999, src: 8, lv: 2, range: 1 });
  assert.deepEqual([gone.reason, gone.src, gone.level, gone.range], ['unit-kind-unknown', 8, 2, 1]);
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

// Generator behaviour. G4: the generator reads <root>/src, so S15-M3 and R2-m2 run it on a scratch mirror of the in-repo 00018f7 oracle
// (scripts/lib/legacy-oracle.mjs; a corrupt copy throws, it never skips). S15-m5 still needs the machine snapshot (ODIN_LEGACY_ROOT, default
// below): its "an exact mirror is up to date" expectation is red on the true 00018f7 bytes, because the committed table header hashes a CRLF
// checkout; listed in docs/g211/legacy-parity.json knownOracleRed, not changed here.
const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const hasLegacy = existsSync(`${legacyRoot}/src/DB/Skills/SkillEffect.js`);
legacyOracle();
const oracleRoot = mkdtempSync(join(tmpdir(), 'odin-oracle-'));
cpSync(LEGACY_SRC, join(oracleRoot, 'src'), { recursive: true });
process.on('exit', () => rmSync(oracleRoot, { recursive: true, force: true }));
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const runGenerator = (cwd, mode, legacy = oracleRoot) => spawnSync(process.execPath, [join(cwd, 'scripts/generate-odin-skill-tables.mjs'), mode],
  { env: { ...process.env, ODIN_LEGACY_ROOT: legacy }, encoding: 'utf8', timeout: 60000 });

// A scratch copy of the generator with its repo inputs, so skill names can be changed without touching the repo.
function scratchRepo(patchNames) {
  const dir = mkdtempSync(join(tmpdir(), 'odin-gen-'));
  mkdirSync(join(dir, 'scripts/fixtures'), { recursive: true });
  mkdirSync(join(dir, 'docs/ro-asset-index'), { recursive: true });
  mkdirSync(join(dir, 'ops/ro-stack/dashboard'), { recursive: true });
  copyFileSync(join(repoRoot, 'scripts/generate-odin-skill-tables.mjs'), join(dir, 'scripts/generate-odin-skill-tables.mjs'));
  copyFileSync(join(repoRoot, 'scripts/fixtures/odin-fx-scope.json'), join(dir, 'scripts/fixtures/odin-fx-scope.json'));
  const skills = JSON.parse(readFileSync(join(repoRoot, 'docs/ro-asset-index/skills.json'), 'utf8'));
  patchNames(skills.entries);
  writeFileSync(join(dir, 'docs/ro-asset-index/skills.json'), JSON.stringify(skills));
  return dir;
}

test('S15-M3 generator: bracketed Latin note is dropped, HP / II pass, any other Latin letters stop the run', () => {
  const dir = scratchRepo(entries => {
    entries[0].zhHantName = '測試技能(TEST NOTE)';
    entries[1].zhHantName = '恢復HP與SP二階II';
    entries[2].zhHantName = '括號（中文）保留(English Note)';
  });
  try {
    const ok = runGenerator(dir, '--write');
    assert.equal(ok.status, 0, ok.stderr);
    globalThis.roOdinSkillTables = undefined;
    const text = readFileSync(join(dir, 'ops/ro-stack/dashboard/odin-skill-tables.generated.js'), 'utf8');
    const names = JSON.parse(/freeze\((\{[\s\S]*\})\);\n\}\)\(\);/.exec(text)[1]).names;
    const ids = JSON.parse(readFileSync(join(dir, 'docs/ro-asset-index/skills.json'), 'utf8')).entries.slice(0, 3).map(entry => entry.skillId);
    assert.deepEqual(ids.map(id => names[id]), ['測試技能', '恢復HP與SP二階II', '括號（中文）保留']);
    const bad = scratchRepo(entries => { entries[0].zhHantName = '測試技能 Foo'; });
    try {
      const run = runGenerator(bad, '--write');
      assert.notEqual(run.status, 0, 'a stray Latin word must stop the generator');
      assert.match(run.stderr, /Latin letters Foo/);
      assert.equal(existsSync(join(bad, 'ops/ro-stack/dashboard/odin-skill-tables.generated.js')), false, 'nothing is written on the way');
    } finally { rmSync(bad, { recursive: true, force: true }); }
    const lower = scratchRepo(entries => { entries[0].zhHantName = '測試HPx'; });
    try {
      assert.notEqual(runGenerator(lower, '--write').status, 0, 'HPx is not the allowed word HP');
    } finally { rmSync(lower, { recursive: true, force: true }); }
  } finally { globalThis.roOdinSkillTables = tables; rmSync(dir, { recursive: true, force: true }); }
});

test('R2-m2 generator: names are judged after NFKC by Script=Latin (full-width, accented, bracketed full-width stop; Roman numeral passes)', () => {
  const nameOf = (id, text) => {
    const dir = scratchRepo(entries => { entries[0].zhHantName = text; });
    try {
      const run = runGenerator(dir, '--write');
      const out = join(dir, 'ops/ro-stack/dashboard/odin-skill-tables.generated.js');
      if (run.status !== 0) return { rc: run.status, written: existsSync(out), stderr: run.stderr };
      return { rc: 0, name: JSON.parse(/freeze\((\{[\s\S]*\})\);\n\}\)\(\);/.exec(readFileSync(out, 'utf8'))[1]).names[id] };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const id = JSON.parse(readFileSync(join(repoRoot, 'docs/ro-asset-index/skills.json'), 'utf8')).entries[0].skillId;
  assert.deepEqual(nameOf(id, '測試（Ⓑ）'), { rc: 0, name: '測試' }, 'a circled letter is Common script but NFKC turns it into B: the note is dropped');
  for (const text of ['測試ＡＢＣ', '測試é', '測試Ｈ（Ｐ）', '測試Ｆｏｏ', '測試Ⓐ']) {
    const run = nameOf(id, text);
    assert.notEqual(run.rc, 0, `${text} must stop the generator`);
    assert.equal(run.written, false, `${text}: nothing written`);
  }
  assert.deepEqual(nameOf(id, '測試Ⅱ'), { rc: 0, name: '測試Ⅱ' }, 'a Roman numeral (NFKC -> II) is on the allowed list');
  assert.deepEqual(nameOf(id, '測試HP'), { rc: 0, name: '測試HP' });
  assert.deepEqual(nameOf(id, '測試（ＢＵＹＩＮＧ）'), { rc: 0, name: '測試' }, 'a full-width Latin note in full-width brackets is dropped like an ASCII one');
});

test('S15-m5 --check also fails when only EffectManager.js, Engine Skill.js or any DB/Skills/Skill*.js changes', { skip: !hasLegacy }, () => {
  const mirror = mkdtempSync(join(tmpdir(), 'odin-legacy-'));
  try {
    cpSync(`${legacyRoot}/src`, join(mirror, 'src'), { recursive: true });
    assert.equal(runGenerator(repoRoot, '--check', mirror).status, 0, 'a byte-identical mirror of Legacy is up to date');
    for (const file of ['Renderer/EffectManager.js', 'Engine/MapEngine/Skill.js', 'DB/Skills/SkillInfo.js', 'DB/Skills/SkillMotionEffect.js']) {
      const path = join(mirror, 'src', file);
      const original = readFileSync(path, 'utf8');
      writeFileSync(path, `${original}\n// changed\n`);
      const run = runGenerator(repoRoot, '--check', mirror);
      assert.equal(run.status, 1, `${file}: ${run.stderr}`);
      assert.match(run.stderr, /STALE/);
      writeFileSync(path, original);
    }
  } finally { rmSync(mirror, { recursive: true, force: true }); }
});

test('unrelated events and a missing table are inert / loud', () => {
  assert.deepEqual(cues({ e: 'hp', at: 0, id: 1, hp: 1, mhp: 2 }), []);
  globalThis.roOdinSkillTables = undefined;
  try { assert.throws(() => skillCues(cast(), { entity: () => null }), /not loaded/); } finally { globalThis.roOdinSkillTables = tables; }
});
