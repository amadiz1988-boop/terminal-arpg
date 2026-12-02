// G8L-211 odin K1 (M71): tick differential. The REAL Legacy onEntityUseSkillToAttack and EffectManager.spamSkill* (function text cut from
// roBrowserLegacy 00018f7 Engine/MapEngine/Entity.js and Renderer/EffectManager.js, real DB modules; only EffectManager.spam() and browser objects
// are stubbed) run for a grid of ZC_NOTIFY_SKILL packets. The product side is the page's own scheduling: combat-timeline attackActCues (motion
// cue = the packet's Renderer.tick, one hit cue per hit) -> combatSkillPacketCues at the motion cue and combatSkillHitCues at each hit cue,
// placed the way odin-fx-engine.mjs places them (tick = cue.t + at + step * n). Effect id, owner, start tick and count must agree.
// hitCount is not compared: Legacy hands it only to FUNC effects (EffectTable.js:1469,1585, SoulStrikeEffect.js:98), which the engine does not draw (#634 MINOR-3).
// Compared: numeric ids inside the approved FX scope, owners in sight (Legacy spam() draws nothing on an unknown owner without a position).
// Oracle: the in-repo 00018f7 oracle, scripts/lib/legacy-oracle.mjs (G4: a corrupt copy throws). ODIN_K1_LOG=<file> writes the per-skill table.
// Declared, not compared: sk 271 (function row) / 425 (hard-coded branch), as test-g211-odin-skill-legacy-diff.mjs; 8217 throws in Legacy itself;
// a hit row on the caster while the target is out of sight (Legacy has no hit without dstEntity, the hit cue does not know sight; only sk 86 has such a row).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LEGACY_SRC, legacyOracle } from './lib/legacy-oracle.mjs';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';
import { attackActCues } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { combatSkillHitCues, combatSkillPacketCues } from '../ops/ro-stack/dashboard/odin-skill-cues.mjs';

const src = LEGACY_SRC; // G4: the in-repo 00018f7 oracle (scripts/lib/legacy-oracle.mjs); a corrupt copy throws, it never skips
const hasLegacy = !legacyOracle();
const DECLARED = new Set([271, 425]);
const LEGACY_THROWS = new Set([8217]);
const RANDOM_SKILL = 90001; // synthetic row: damage lists with a list inside (EffectManager.js:1253-1257), none in the pinned table
const RANDOM_ROW = { damageEffectIdOnCaster: [[15, 16]], damageEffectIdOnTarget: [29, [93, 94, 1]], hitEffectId: 1 };
const SLOTS = ['beforeHitEffectId', 'beforeHitEffectIdOnCaster', 'damageEffectIdOnCaster', 'damageEffectIdOnTarget', 'releaseEffectId',
  'effectId', 'effectIdOnCaster', 'hitEffectId', 'firstHitEffectId', 'hitEffectIdOnCaster'];

if (!hasLegacy) console.log(`SKIP test-g211-odin-k1-legacy-ticks: Legacy snapshot not found at ${src} (scripts/lib/legacy-oracle.mjs)`);

test('K1 Legacy tick differential: before-hit / damage / release / spamSkill / hit rows, ids, owners, ticks, counts (Entity.js:1547-1736)', { skip: !hasLegacy && `no Legacy snapshot at ${src}` }, async () => {
  const stub = {
    'Renderer/EntityManager.js': 'export default { get() { return null; } };',
    'DB/DBManager.js': 'export default { getAttackSlice() { return true; }, isDoram() { return false; }, isMonk() { return false; } };',
  };
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(stub, specifier)) return { url: `legacy-stub:///${specifier}`, shortCircuit: true };
      if (/^(DB|Renderer|Engine|Core)\//.test(specifier)) return { url: pathToFileURL(`${src}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('legacy-stub:///')) return { format: 'module', source: stub[url.slice('legacy-stub:///'.length)], shortCircuit: true };
      if (url.startsWith(pathToFileURL(src).href)) return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
      return next(url, context);
    },
  });
  const load = path => import(pathToFileURL(`${src}/${path}`).href);
  const { default: SkillId } = await load('DB/Skills/SkillConst.js');
  const { default: SkillEffect } = await load('DB/Skills/SkillEffect.js');
  const { default: SkillActionTable } = await load('DB/Skills/SkillAction.js');
  const { default: EffectConst } = await load('DB/Effects/EffectConst.js');
  const { motionEffectForPacket } = await load('DB/Skills/SkillMotionEffect.js');
  const pinned = globalThis.roOdinSkillTables;
  assert.equal(Object.hasOwn(SkillEffect, RANDOM_SKILL), false, 'the synthetic id is free in Legacy');
  assert.equal(Object.hasOwn(pinned.effects, RANDOM_SKILL), false, 'and in the generated table');
  SkillEffect[RANDOM_SKILL] = RANDOM_ROW;
  globalThis.roOdinSkillTables = { ...pinned, effects: { ...pinned.effects, [RANDOM_SKILL]: RANDOM_ROW } };
  try {
    const cut = (text, head) => {
      const from = text.indexOf(head);
      assert.ok(from >= 0, `Legacy source no longer has ${head}`);
      const open = text.indexOf(') {', from) + 2;
      let depth = 0;
      for (let at = open; at < text.length; at++) {
        if (text[at] === '{') depth++;
        else if (text[at] === '}' && --depth === 0) return text.slice(from, at + 1);
      }
      throw new Error(`unbalanced ${head}`);
    };
    const effectManagerText = readFileSync(`${src}/Renderer/EffectManager.js`, 'utf8');
    const entityText = readFileSync(`${src}/Engine/MapEngine/Entity.js`, 'utf8');
    const methodNames = ['spamSkill', 'spamSkillBeforeHit', 'spamSkillHit', 'spamSkillDamage', 'spamSkillMotion', 'spamSkillRelease'];
    const methods = methodNames.map(name => cut(effectManagerText, `static ${name}(`));
    const handler = cut(entityText, 'function onEntityUseSkillToAttack(pkt) {');

    let records = [];
    const noop = new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : noop), apply: () => noop });
    const world = new Map();
    let sequence = [], drawn = 0;
    const seeded = () => sequence[drawn++ % sequence.length];
    const scope = {
      SkillEffect, SkillActionTable, EffectConst, motionEffectForPacket, SkillId,
      Math: Object.assign(Object.create(Math), { random: seeded }),
      Preferences: { effect: true }, Renderer: { tick: 1000 },
      EntityManager: { get: id => world.get(id) ?? null },
      Entity: { TYPE_PC: 0, TYPE_DISGUISED: 11, TYPE_PET: 12, TYPE_HOM: 13, TYPE_MERC: 14, TYPE_ELEM: 15, TYPE_MOB: 5 },
      SkillNameDisplayExclude: [], SkillInfo: {}, SkillBlueCombo: [], C_MULTIHIT_DELAY: 200,
      DB: { isDoram: () => false, isMonk: () => false }, Session: { Entity: { GID: -1 }, pet: { friendly: 0 } },
      onEntityWillBeHitSub() {}, Damage: { add() {}, TYPE: {} },
    };
    const proxy = {
      has: (_, key) => typeof key === 'string' && key !== 'record',
      get: (target, key) => (key === Symbol.unscopables ? undefined : Object.hasOwn(target, key) ? target[key] : key in globalThis ? globalThis[key] : noop),
    };
    const body = `with (scope) {
      const EffectManager = class EffectManager {
        static spam(p) { record(p); }
        ${methods.join('\n')}
      };
      ${handler}
      return { EffectManager, onEntityUseSkillToAttack };
    }`;
    const phases = [];
    // The Legacy function text runs as is (M71 asks for the real functions); its free names resolve through the scope proxy.
    // oxlint-disable-next-line no-implied-eval
    const built = new Function('scope', 'record', body)(new Proxy(scope, proxy),
      p => records.push({ phase: phases.at(-1) ?? '', effectId: p.effectId, owner: p.ownerAID, tick: p.startTick }));
    scope.EffectManager = built.EffectManager;
    for (const name of methodNames) {
      const original = built.EffectManager[name];
      built.EffectManager[name] = function (...args) { phases.push(name); try { return original.apply(this, args); } finally { phases.pop(); } };
    }
    const entity = (gid, objecttype) => ({
      GID: gid, objecttype, job: 0, action: 'IDLE', position: [1, 1, 0],
      ACTION: new Proxy({}, { get: (_, name) => String(name) }),
      dialog: { set() {} }, setAction() {}, lookTo() {}, fastMoveTo() {},
    });
    world.set(1, entity(1, 0)); world.set(2, entity(2, 5));
    const kind = id => (id === 1 ? { k: 'pc', c: 0 } : { k: 'mob', c: 1002 });

    const scopeIds = new Set(Array.from(pinned.fxScope, String));
    const comparable = id => typeof id === 'number' && scopeIds.has(String(id));
    const row = item => `${item.owner}|${item.effectId}|${item.tick}`;
    const legacyRows = () => records.filter(item => item.phase !== 'spamSkillMotion' && comparable(item.effectId) && world.has(item.owner))
      .map(row).sort().join(',');
    const productRows = facts => {
      const event = { eventType: 'ATTACK_ACT', eventId: 'k1', source: 'rathena.clif.skill_damage', atMs: 0, occurredAt: '2026-11-13T00:00:00.000Z', facts };
      const built = attackActCues(event, 1000);
      assert.ok(built, `the timeline expands ${JSON.stringify(facts)}`);
      const out = [];
      let gap = 0;
      for (const cue of built.cues) {
        if (cue.kind === 'motion') {
          for (const r of combatSkillPacketCues(facts, id => world.has(id), seeded)) {
            for (let n = 0; n < r.count; n++) out.push({ owner: r.actor, effectId: r.effectId, tick: cue.t + r.at + r.step * n });
          }
        } else if (cue.kind === 'hit') {
          for (const r of combatSkillHitCues(facts, cue.damage, cue.segment)) {
            const owner = r.on === 'target' ? cue.entity : facts.s;
            if (r.on === 'caster' && !world.has(facts.t)) { gap++; continue; }
            for (let n = 0; n < r.count; n++) out.push({ owner, effectId: r.effectId, tick: cue.t });
          }
        }
      }
      return { rows: out.filter(item => world.has(item.owner)).map(row).sort().join(','), gap };
    };

    const skills = Object.keys(SkillEffect).map(Number).filter(sk => Number.isSafeInteger(sk) && sk > 0 && !DECLARED.has(sk) && !LEGACY_THROWS.has(sk))
      .filter(sk => SLOTS.some(slot => SkillEffect[sk] && SkillEffect[sk][slot] !== undefined)).sort((a, b) => a - b);
    const pairs = [[1, 2], [1, 1], [1, 99], [99, 2]];
    const types = [0, 5, 6, 8];
    const amos = [[100, true], [350, true], [0, false], [20000, false]]; // [amo, compared for an absent caster too]
    const per = new Map(), differences = [], gaps = new Map();
    let packets = 0;
    for (const sk of skills) for (const [s, t] of pairs) for (const ty of types) for (const dmg of [0, 40]) for (const div of [1, 3]) for (const [amo, anyCaster] of amos) {
      // Legacy caps attackMT only when the caster is known (Entity.js:1569-1570); the timeline always caps. Out-of-range speeds are compared with a known caster.
      if (!anyCaster && !world.has(s)) continue;
      sequence = [0.1, 0.55, 0.9, 0.3]; drawn = 0; records = [];
      built.onEntityUseSkillToAttack({ AID: s, targetID: t, SKID: sk, level: 1, attackMT: amo, attackedMT: 1, damage: dmg, count: div, action: ty });
      const legacy = legacyRows();
      sequence = [0.1, 0.55, 0.9, 0.3]; drawn = 0;
      const facts = { s, t, sk: kind(s).k, tk: kind(t).k, sc: kind(s).c, tc: kind(t).c, amo, dmo: 1, dmg, dmg2: 0, div, ty, skl: sk, lv: 1 };
      const product = productRows(facts);
      if (product.gap) gaps.set(sk, (gaps.get(sk) ?? 0) + product.gap);
      packets++;
      const stat = per.get(sk) ?? { packets: 0, rows: 0, multi: 0, slots: SLOTS.filter(slot => SkillEffect[sk][slot] !== undefined).join('+') };
      stat.packets++; stat.rows += legacy ? legacy.split(',').length : 0; if (div > 1 && legacy) stat.multi++;
      per.set(sk, stat);
      if (legacy !== product.rows && differences.length < 5) differences.push({ sk, s, t, ty, dmg, div, amo, legacy, product: product.rows });
    }
    const withRows = [...per].filter(([, stat]) => stat.rows > 0);
    const lines = withRows.map(([sk, stat]) => `sk ${sk}\tpackets ${stat.packets}\trows ${stat.rows}\tmulti-hit packets with rows ${stat.multi}\tslots ${stat.slots}`);
    const summary = `k1-legacy-ticks: ${packets} packets over ${skills.length} skill ids; ${withRows.length} ids with comparable rows; differences ${differences.length}; declared caster-hit gap ${JSON.stringify([...gaps])}`;
    if (process.env.ODIN_K1_LOG) writeFileSync(process.env.ODIN_K1_LOG, `${summary}\n${lines.join('\n')}\n`);
    console.log(summary);
    assert.deepEqual(differences, [], 'product rows differ from the real Legacy functions');
    assert.ok(withRows.length >= 30, `at least 30 skills compared with rows (${withRows.length})`);
    const has = slot => withRows.some(([sk]) => SkillEffect[sk][slot] !== undefined);
    for (const slot of ['beforeHitEffectId', 'beforeHitEffectIdOnCaster', 'damageEffectIdOnCaster', 'damageEffectIdOnTarget', 'releaseEffectId', 'effectId', 'effectIdOnCaster', 'hitEffectId', 'firstHitEffectId']) {
      assert.ok(has(slot), `a compared skill has ${slot}`);
    }
    assert.ok(withRows.some(([sk, stat]) => stat.multi > 0 && SkillEffect[sk].beforeHitEffectId === undefined), 'a multi-hit skill without before-hit');
    assert.ok(per.get(RANDOM_SKILL)?.rows > 0, 'the random damage row was compared');
    assert.deepEqual([...gaps.keys()], [86], 'the declared caster-hit gap is sk 86 only');
  } finally {
    delete SkillEffect[RANDOM_SKILL];
    globalThis.roOdinSkillTables = pinned;
  }
});
