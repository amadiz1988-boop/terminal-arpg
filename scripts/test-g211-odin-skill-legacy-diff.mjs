// G8L-211 odin S15-A (M71): differential test. The REAL Legacy onEntityUseSkill / onEntityUseSkillToAttack and the real
// EffectManager.spamSkill* / spamSkillMotion (function text cut from Engine/MapEngine/Entity.js and Renderer/EffectManager.js, real DB modules;
// only EffectManager.spam() and browser objects are stubbed) run against skillCues for the same packets, and the effects, their order, the
// speech and the action must agree. Needs the read-only Legacy snapshot (ODIN_LEGACY_ROOT, default below): skipped, with the reason printed, when absent.
// Default is a sample (use: every id x 3 results x 9 pairs; skl: every id x 4 pairs x 4 types x 2 levels x 2 damages x 2 counts; motion: every id
// -3..11000). ODIN_DIFF_FULL=1 widens the packet grid to the full review grid (about 2 minutes).
// ODIN_CUES_MODULE overrides the module under test (negative control: an older skill-cues module must turn this test red).
// Known, declared gaps (REPORT "沒做的事"): sk 271 (function row) and sk 425 (TK_SEVENWIND hard-coded branch). Sk 8217 is a Legacy undefined row that throws in Legacy itself.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../ops/ro-stack/dashboard/odin-skill-tables.generated.js';

const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
const hasLegacy = existsSync(`${src}/DB/Skills/SkillEffect.js`);
const full = process.env.ODIN_DIFF_FULL === '1';
const DECLARED_SKILLS = new Set([271, 425]);
const LEGACY_THROWS = new Set([8217]);

if (!hasLegacy) console.log(`SKIP test-g211-odin-skill-legacy-diff: Legacy snapshot not found at ${src} (set ODIN_LEGACY_ROOT)`);

test('Legacy differential: use / skl / motion cues equal the real Legacy functions (Entity.js:1436-1514,1585-1734; EffectManager.js:1289-1297)', { skip: !hasLegacy && `no Legacy snapshot at ${src}` }, async () => {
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
  const { skillCues } = await import(process.env.ODIN_CUES_MODULE ? pathToFileURL(process.env.ODIN_CUES_MODULE).href
    : new URL('../ops/ro-stack/dashboard/odin-skill-cues.mjs', import.meta.url).href);
  const tables = globalThis.roOdinSkillTables;

  // The text of a Legacy function, from its head to the matching close brace.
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
  const methodNames = ['spamSkill', 'spamSkillSuccess', 'spamSkillBeforeHit', 'spamSkillHit', 'spamSkillDamage', 'spamSkillMotion', 'spamSkillRelease'];
  const methods = methodNames.map(name => cut(effectManagerText, `static ${name}(`));
  const functions = ['onEntityUseSkill', 'onEntityUseSkillToAttack'].map(name => cut(entityText, `function ${name}(pkt) {`));

  let log = [];
  const phases = [];
  const noop = new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : noop), apply: () => noop });
  const world = new Map();
  const speech = { n: 0 };
  const acts = { n: 0 };
  const scope = {
    SkillEffect, SkillActionTable, EffectConst, motionEffectForPacket, SkillId,
    Preferences: { effect: true }, Renderer: { tick: 1000 },
    EntityManager: { get: id => world.get(id) ?? null },
    Entity: { TYPE_PC: 0, TYPE_DISGUISED: 11, TYPE_PET: 12, TYPE_HOM: 13, TYPE_MERC: 14, TYPE_ELEM: 15, TYPE_MOB: 5 },
    SkillNameDisplayExclude: [...tables.exclude], SkillInfo: {}, SkillBlueCombo: [], C_MULTIHIT_DELAY: 200,
    DB: { isDoram: () => false, isMonk: () => false }, Session: { Entity: { GID: -1 }, pet: { friendly: 0 } },
    onEntityWillBeHitSub() {},
  };
  const handler = {
    has: (_, key) => typeof key === 'string' && key !== 'record',
    get: (target, key) => (key === Symbol.unscopables ? undefined : Object.hasOwn(target, key) ? target[key] : key in globalThis ? globalThis[key] : noop),
  };
  const body = `with (scope) {
    const EffectManager = class EffectManager {
      static spam(p) { record(p); }
      ${methods.join('\n')}
    };
    ${functions.join('\n')}
    return { EffectManager, onEntityUseSkill, onEntityUseSkillToAttack };
  }`;
  const built = new Function('scope', 'record', body)(new Proxy(scope, handler),
    p => log.push({ phase: phases.at(-1) ?? '', effectId: p.effectId, owner: p.ownerAID, hasPos: Boolean(p.position) }));
  scope.EffectManager = built.EffectManager;
  for (const name of methodNames) {
    const original = built.EffectManager[name];
    built.EffectManager[name] = function (...args) { phases.push(name); try { return original.apply(this, args); } finally { phases.pop(); } };
  }

  const entity = (gid, objecttype, action = 'IDLE') => ({
    GID: gid, objecttype, job: 0, action, position: [1, 1, 0],
    ACTION: new Proxy({}, { get: (_, name) => String(name) }),
    dialog: { set() { speech.n++; } }, setAction() { acts.n++; }, lookTo() {}, fastMoveTo() {},
  });
  const product = { 1: { kd: 'pc', action: 'idle', cls: 0 }, 2: { kd: 'mob', action: 'idle', cls: 1002 }, 3: { kd: 'pc', action: 'die', cls: 0 }, 4: { kd: 'pc', action: 'sit', cls: 0 } };
  world.set(1, entity(1, 0)); world.set(2, entity(2, 5)); world.set(3, entity(3, 0, 'DIE')); world.set(4, entity(4, 0, 'SIT'));
  const context = { entity: id => product[id] ?? null };

  const key = (owner, effectId) => `${owner}|${effectId}`;
  const visible = list => list.filter(item => item.hasPos || world.has(item.owner));
  const effectsOf = list => list.map(item => key(item.owner, item.effectId)).sort().join(',');
  const hitSlot = /^(beforeHit|hit|firstHit)/;
  const productEffects = list => {
    const out = [];
    for (const cue of list) {
      if (cue.kind !== 'effect' || (cue.reason && /-missing$/.test(cue.reason))) continue;
      for (let i = 0; i < (cue.count ?? 1); i++) out.push({ owner: cue.actor, effectId: cue.effectId, slot: cue.slot });
    }
    return out;
  };

  const differences = { effects: new Map(), order: [], speech: [], action: [], motion: [] };
  let compared = { use: 0, skl: 0, motion: 0 };
  const note = (map, sk, sample) => { if (!map.has(sk)) map.set(sk, sample); };
  function compare(label, event, run) {
    log = []; speech.n = 0; acts.n = 0;
    try { run(); } catch (error) {
      assert.ok(LEGACY_THROWS.has(event.sk), `Legacy itself threw for sk ${event.sk}: ${error.message}`);
      phases.length = 0;
      return;
    }
    compared[label]++;
    const legacy = visible(log);
    const cues = skillCues(event, context);
    const mine = productEffects(cues);
    if (effectsOf(legacy) !== effectsOf(mine)) note(differences.effects, event.sk, { event, legacy: effectsOf(legacy), product: effectsOf(mine) });
    const legacyOrder = legacy.filter(item => !['spamSkillBeforeHit', 'spamSkillHit'].includes(item.phase)).map(item => key(item.owner, item.effectId)).join(',');
    const mineOrder = mine.filter(item => !hitSlot.test(item.slot)).map(item => key(item.owner, item.effectId)).join(',');
    if (effectsOf(legacy) === effectsOf(mine) && legacyOrder !== mineOrder) differences.order.push({ event, legacy: legacyOrder, product: mineOrder });
    const said = cues.filter(cue => cue.kind === 'speech').length;
    const acted = cues.filter(cue => cue.kind === 'action').length;
    if (said !== speech.n) differences.speech.push({ event, legacy: speech.n, product: said });
    if (acted !== acts.n) differences.action.push({ event, legacy: acts.n, product: acted });
  }

  const ids = new Set(Object.keys(SkillEffect).map(Number));
  const addRange = range => { for (const value of [range[0] - 1, range[0], range[1], range[1] + 1]) ids.add(value); };
  Object.values(tables.motion.MOTION_EFFECT_RANGES).flat().forEach(addRange);
  [tables.motion.UNKNOWN_RANGES, tables.motion.NONE_RANGES, tables.motion.NO_MOTION_EFFECT_RANGES].flat().forEach(addRange);
  for (const extra of [0, -3, 1, 5, 99999, ...tables.exclude, ...tables.motion.SPLASH_AS_NORMAL, ...Object.keys(tables.motion.SPLASH_STOP_WITHOUT_TARGET).map(Number)]) ids.add(extra);
  const skills = [...ids].filter(Number.isFinite).sort((a, b) => a - b);

  const usePairs = [[1, 2], [1, 1], [1, 99], [99, 2], [99, 99], [0, 2], [2, 1], [3, 2], [4, 2]];
  for (const sk of skills) for (const [s, t] of usePairs) for (const ok of [0, 1, 2]) {
    compare('use', { e: 'use', at: 0, s, t, sk, val: 3, ok }, () => built.onEntityUseSkill({ srcAID: s, targetAID: t, SKID: sk, level: 3, result: ok }));
  }
  const sklPairs = full ? usePairs : [[1, 2], [1, 1], [1, 99], [99, 2]];
  const sklTypes = full ? [0, 4, 5, 6, 8, 9, 13, 14] : [0, 5, 6, 14];
  const dmgs = full ? [0, 40, -30000] : [0, 40];
  const counts = full ? [0, 1, 3] : [0, 3];
  for (const sk of skills) for (const [s, t] of sklPairs) for (const ty of sklTypes) for (const lv of [-2, 1]) for (const dmg of dmgs) for (const div of counts) {
    compare('skl', { e: 'skl', at: 0, s, t, sk, lv, amo: 100, dmo: 100, dmg, div, ty },
      () => built.onEntityUseSkillToAttack({ AID: s, targetID: t, SKID: sk, level: lv, attackMT: 100, damage: dmg, count: div, action: ty }));
  }

  // The real spamSkillMotion alone against the motionEffect cue over a wide id range.
  const everyType = Array.from({ length: 18 }, (_, i) => i - 1);
  for (let sk = -3; sk <= 11000; sk++) for (const ty of (ids.has(sk) ? everyType : [5, 14])) for (const lv of full ? [-2, -1, 1] : [-2, 1]) for (const t of [2, 99]) {
    log = [];
    built.EffectManager.spamSkillMotion(sk, 1, t, 1000, ty, lv, world.has(t));
    const legacy = log.map(item => item.effectId).join(',');
    const mine = skillCues({ e: 'skl', at: 0, s: 1, t, sk, lv, amo: 0, dmo: 0, dmg: 0, div: 0, ty }, context)
      .filter(cue => cue.slot === 'motionEffect').map(cue => cue.effectId).join(',');
    compared.motion++;
    if (legacy !== mine) differences.motion.push({ sk, ty, lv, t, legacy, product: mine });
  }

  console.log(`legacy-diff: compared ${JSON.stringify(compared)} over ${skills.length} skill ids (${full ? 'full' : 'sample'} grid)`);
  const undeclared = [...differences.effects].filter(([sk]) => !DECLARED_SKILLS.has(sk));
  assert.deepEqual(undeclared.map(([sk, sample]) => ({ sk, ...sample })).slice(0, 3), [], 'effect differences outside the declared skills');
  assert.deepEqual(differences.order.slice(0, 3), [], 'effect order differs from Legacy');
  assert.deepEqual(differences.speech.slice(0, 3), [], 'speech presence differs from Legacy');
  assert.deepEqual(differences.action.slice(0, 3), [], 'action presence differs from Legacy');
  assert.deepEqual(differences.motion.slice(0, 3), [], 'motion effect differs from the real spamSkillMotion');
  // The harness has teeth: the two declared gaps really differ, so a silent no-op comparison could not pass.
  assert.deepEqual([...differences.effects.keys()].sort((a, b) => a - b), [271, 425], 'the declared gaps are the only differences, and both are visible');
  assert.ok(compared.use > 10000 && compared.skl > 100000 && compared.motion > 100000, 'the grid was actually walked');
});
