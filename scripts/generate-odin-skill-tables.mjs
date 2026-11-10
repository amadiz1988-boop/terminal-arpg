// Generates ops/ro-stack/dashboard/odin-skill-tables.generated.js from roBrowserLegacy (never hand-copied).
// Usage:  node scripts/generate-odin-skill-tables.mjs --write   regenerate
//         node scripts/generate-odin-skill-tables.mjs --check   exit 1 when the committed file is stale
// Legacy root: ODIN_LEGACY_ROOT, default E:/codex-task-data/upstream/roBrowserLegacy (read-only snapshot, 00018f7).
// The DB tables are loaded as real modules (registerHooks maps Legacy's 'DB/...' specifiers, stubs EntityManager/DBManager);
// the hard-coded rules in Engine/MapEngine/Entity.js and Renderer/Entity/Entity{Cast,Dialog}.js are read from the source text.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const OUTPUT = 'ops/ro-stack/dashboard/odin-skill-tables.generated.js';
const NAMES = 'docs/ro-asset-index/skills.json';
const SCOPE = 'scripts/fixtures/odin-fx-scope.json';
const MOB_JOB = 1002;
const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
const SOURCES = ['DB/Skills/SkillEffect.js', 'DB/Skills/SkillAction.js', 'DB/Skills/CastAuraRule.js', 'DB/Skills/SkillConst.js',
  'DB/Skills/SkillUnit.js', 'DB/Skills/SkillUnitConst.js', 'DB/Effects/EffectConst.js', 'DB/Jobs/JobConst.js',
  'DB/Skills/SkillMotionEffect.js', 'Engine/MapEngine/Entity.js', 'Engine/MapEngine/Skill.js', 'Renderer/EffectManager.js',
  'Renderer/Entity/EntityCast.js', 'Renderer/Entity/EntityDialog.js'];
// The cue layer's rules also come from Renderer/EffectManager.js (spamSkill*) and every DB/Skills/Skill*.js: all are hashed, so a Legacy change there fails --check.
const skillDbFiles = () => readdirSync(`${src}/DB/Skills`).filter(name => /^Skill.*\.js$/.test(name)).sort().map(name => `DB/Skills/${name}`);
// Players never see English (work order rule 4). A bracketed note with Latin letters is dropped; these game-standard writings stay.
// Latin is judged after NFKC (full-width ＡＢＣ, Ⅱ become plain letters) by the Unicode Script=Latin property, not by ASCII [A-Za-z].
const LATIN_ALLOWED = ['HP', 'SP', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const LATIN = /\p{Script=Latin}+/gu;
const LATIN_NOTE = /\s*[(（][^()（）]*[)）]/g;
const dropLatinNote = text => text.replace(LATIN_NOTE, note => /\p{Script=Latin}/u.test(note.normalize('NFKC')) ? '' : note);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(`generate-odin-skill-tables: ${message}`); };

function loadLegacy() {
  const stub = {
    'Renderer/EntityManager.js': 'export default { get() { return null; } };',
    // A job of a monster has no attack slice (DBManager.js getAttackSlice lists players only); nameless callers keep the slice.
    'DB/DBManager.js': `export default { getAttackSlice(job) { return job !== ${MOB_JOB}; }, isDoram() { return false; }, isMonk() { return false; } };`,
  };
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(stub, specifier)) return { url: `legacy-stub:///${specifier}`, shortCircuit: true };
      if (/^(DB|Renderer|Engine|Core)\//.test(specifier)) return { url: pathToFileURL(`${src}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('legacy-stub:///')) return { format: 'module', source: stub[url.slice('legacy-stub:///'.length)], shortCircuit: true };
      if (url.startsWith(pathToFileURL(src).href)) {
        return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
      }
      return next(url, context);
    },
  });
  const load = async path => (await import(pathToFileURL(`${src}/${path}`).href));
  return load;
}

// Functions cannot be serialized; the cue layer must not guess what they return.
const plain = value => typeof value === 'function' ? '<function>' :
  Array.isArray(value) ? value.map(plain) :
  value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, plain(child)])) : value;

function block(text, start, open, close, what) {
  const from = text.indexOf(start);
  if (from < 0) fail(`${what}: anchor not found: ${start}`);
  const to = text.indexOf(close, from + start.length);
  if (to < 0) fail(`${what}: end not found`);
  return text.slice(from + start.length, to);
}

function chainOf(fn) {
  const entity = { ACTION: new Proxy({}, { get: (_, name) => String(name) }) };
  const chain = [];
  for (let step = fn(entity, 0, {}); step && chain.length < 16; step = step.next) chain.push(step.action);
  return chain;
}

// What a monster's setAction chain leaves for calcAnimation (EntityAction.js:115-145): the action by name, as the view maps it for TYPE_MOB, and how it plays.
// hold is the delay of the step, the time from the skill until it may start: 'attackMT' is max(attackMT, 400) (SkillAction.js makeAttackSkillAction), a number is fixed, 0 has none.
function formOf(fn) {
  const TICK = 1e6;
  const entity = { ACTION: new Proxy({}, { get: (_, name) => String(name) }), _job: MOB_JOB, weapon: 0 };
  const walk = attackMT => {
    const steps = [];
    for (let step = fn(entity, TICK, { attackMT }); step && steps.length < 16; step = step.next) steps.push(step);
    return steps;
  };
  const [low, one, two] = [100, 1000, 2000].map(walk);
  return one.map((step, i) => {
    const delays = [low, one, two].map(steps => steps[i].delay ? steps[i].delay - TICK : 0);
    const hold = delays.join() === '400,1000,2000' ? 'attackMT' : delays[0] === delays[1] && delays[1] === delays[2] ? delays[0] : fail(`skill step delay ${delays}`);
    if (step.speed !== two[i].speed) fail('skill step speed depends on attackMT');
    return { action: step.action, repeat: step.repeat === true, play: step.play !== false, frame: step.frame || 0, length: step.length || 0, speed: step.speed || 0, hold };
  });
}

export async function build() {
  const load = loadLegacy();
  const [{ default: SK }, { default: SkillEffect }, { default: SkillAction }, aura, { default: EC }, unitModule, { default: SU }] = await Promise.all([
    load('DB/Skills/SkillConst.js'), load('DB/Skills/SkillEffect.js'), load('DB/Skills/SkillAction.js'),
    load('DB/Skills/CastAuraRule.js'), load('DB/Effects/EffectConst.js'), load('DB/Skills/SkillUnit.js'), load('DB/Skills/SkillUnitConst.js'),
  ]);
  const motionModule = await load('DB/Skills/SkillMotionEffect.js');
  const entityText = readFileSync(`${src}/Engine/MapEngine/Entity.js`, 'utf8');
  const castText = readFileSync(`${src}/Renderer/Entity/EntityCast.js`, 'utf8');
  const dialogText = readFileSync(`${src}/Renderer/Entity/EntityDialog.js`, 'utf8');
  const skillId = name => Object.hasOwn(SK, name) ? SK[name] : fail(`unknown SkillId.${name}`);
  const effectId = name => Object.hasOwn(EC, name) ? EC[name] : fail(`unknown EffectConst.${name}`);

  // Entity.js:60-89 exclusion list.
  const exclude = [...block(entityText, 'const SkillNameDisplayExclude = [', '[', '];', 'exclude').matchAll(/SkillId\.(\w+)/g)]
    .map(match => skillId(match[1])).sort((a, b) => a - b);

  // Entity.js onEntityCastSkill: element -> aura effect switch and the hard-coded Auto Counter bar.
  const cast = block(entityText, 'function onEntityCastSkill(pkt) {', '{', '\nfunction onEntityCastCancel', 'cast');
  const ringDefault = /effectId: EffectConst\.(EF_\w+), \/\/ Default/.exec(cast) ?? fail('ring default');
  const ringSwitch = block(cast, 'switch (pkt.property) {', '{', '\n\t\t}', 'ring switch');
  const elements = Object.fromEntries([...ringSwitch.matchAll(/case (\d+):\s*EF_Init_Par\.effectId = EffectConst\.(EF_\w+);/g)]
    .map(match => [match[1], effectId(match[2])]));
  if (Object.keys(elements).length !== 10) fail(`element switch parsed ${Object.keys(elements).length} cases, expected 10`);
  const counter = /pkt\.SKID == SkillId\.(\w+)\) \{\s*srcEntity\.cast\.set\((\d+)\)/.exec(cast) ?? fail('auto counter');
  const lockon = /effectId: EffectConst\.(EF_LOCKON),/.exec(cast) ?? fail('lockon');
  const sample = /effectId: EffectConst\.(EF_GROUNDSAMPLE),/.exec(cast) ?? fail('ground sample');
  const cancel = /function onEntityCastCancel[\s\S]*?\[([\d, ]+)\]/.exec(entityText) ?? fail('cancel list');
  const bar = { width: Number(/canvas\.width = (\d+);/.exec(castText)?.[1]), height: Number(/canvas\.height = (\d+);/.exec(castText)?.[1]),
    color: /this\.color = color \|\| '(#[0-9A-Fa-f]{6})'/.exec(castText)?.[1] };
  if (!bar.width || !bar.height || !bar.color) fail('cast bar constants');
  const dialogMs = Number(/Remove next[\s\S]*?\}\.bind\(this\),\s*(\d+)/.exec(dialogText)?.[1]) || fail('dialog ms');

  const effects = {};
  for (const [id, entry] of Object.entries(SkillEffect)) effects[id] = plain(entry);
  const actions = {};
  const actionDefaults = {};
  for (const [key, fn] of Object.entries(SkillAction)) {
    const value = fn === false ? false : chainOf(fn);
    // Legacy writes SkillAction[SK.<missing>] for a few ids; JS turns that into the key "undefined" - not a skill, dropped.
    if (/^\d+$/.test(key)) actions[key] = value; else if (/^DEFAULT/.test(key)) actionDefaults[key] = value;
    else if (key !== 'undefined') fail(`unexpected SkillAction key ${key}`);
  }
  // One copy of each shape: 205 skills have 16. A skill with no action (false) has null, Entity.js:1602-1604 does nothing for it.
  const actionForms = [], formIndex = new Map(), actionFormOf = {};
  const formAt = fn => {
    const form = formOf(fn), text = JSON.stringify(form);
    if (!formIndex.has(text)) { formIndex.set(text, actionForms.length); actionForms.push(form); }
    return formIndex.get(text);
  };
  for (const key of Object.keys(actions)) actionFormOf[key] = SkillAction[key] === false ? null : formAt(SkillAction[key]);
  const actionFormDefault = formAt(SkillAction.DEFAULT);
  const units = {};
  for (const [kind, value] of Object.entries(unitModule.default)) units[kind] = [value].flat();
  const unitFallback = {};
  for (const [kind, value] of Object.entries(unitModule.SkillUnitFallback)) unitFallback[kind] = [value].flat();

  const skills = JSON.parse(readFileSync(join(repo, NAMES), 'utf8')).entries;
  const names = {};
  for (const entry of skills) {
    const name = dropLatinNote(entry.zhHantName ?? '').trim();
    if (!/\p{Script=Han}/u.test(name)) fail(`skill ${entry.skillId} has no Chinese name`);
    const stray = (name.normalize('NFKC').match(LATIN) ?? []).filter(word => !LATIN_ALLOWED.includes(word));
    if (stray.length > 0) fail(`skill ${entry.skillId} name "${name}" has Latin letters ${stray.join(',')} outside the allowed list ${LATIN_ALLOWED.join(' ')}`);
    names[entry.skillId] = name;
  }
  const scope = JSON.parse(readFileSync(join(repo, SCOPE), 'utf8')).effectIds.map(String).sort((a, b) => a - b);

  return {
    schema: 'odin-skill-tables/1',
    constants: {
      castBar: { ...bar, autoCounter: { skillId: skillId(counter[1]), ms: Number(counter[2]) } },
      dialogMs,
      lockOnEffectId: effectId(lockon[1]), groundSampleEffectId: effectId(sample[1]),
      ringDefaultEffectId: effectId(ringDefault[1]),
      noElementAuraRanges: aura.NO_ELEMENT_AURA_RANGES,
      castCancelEffectIds: cancel[1].split(',').map(Number),
    },
    // DB/Skills/SkillMotionEffect.js exports, as the real module has them (Entity.js:1729 spamSkillMotion).
    motion: Object.fromEntries(['DEFAULT_MOTION_EFFECT', 'MOTION_DAMAGE_TYPES', 'SPLASH_DAMAGE_TYPES', 'SPLASH_AS_NORMAL', 'SPLASH_STOP_WITHOUT_TARGET',
      'NO_MOTION_EFFECT_RANGES', 'UNKNOWN_RANGES', 'NONE_RANGES', 'MOTION_EFFECT_RANGES']
      .map(name => [name, Object.hasOwn(motionModule, name) ? motionModule[name] : fail(`SkillMotionEffect.js has no export ${name}`)])),
    nameLatinAllowed: LATIN_ALLOWED,
    elements, exclude, effects, actions, actionDefaults, actionForms, actionFormOf, actionFormDefault, units, unitFallback, names, fxScope: scope,
    counts: { effects: Object.keys(effects).length, actions: Object.keys(actions).length, exclude: exclude.length,
      units: Object.keys(units).length, names: Object.keys(names).length, fxScope: scope.length },
  };
}

export function render(tables, hashes) {
  const body = JSON.stringify(tables, null, 1).replaceAll('<', '\\u003c');
  return `// GENERATED by scripts/generate-odin-skill-tables.mjs --write. Do not edit.
// Source: roBrowserLegacy 00018f7 (ODIN_LEGACY_ROOT), names docs/ro-asset-index/skills.json, scope scripts/fixtures/odin-fx-scope.json.
// Regenerate: node scripts/generate-odin-skill-tables.mjs --write   (stale check: --check)
// Source sha256: ${hashes.map(([path, hash]) => `${path}=${hash.slice(0, 16)}`).join(' ')}
(() => {
  'use strict';
  const freeze = value => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  };
  globalThis.roOdinSkillTables = freeze(${body});
})();
`;
}

async function main(argv) {
  const mode = argv.includes('--write') ? 'write' : argv.includes('--check') ? 'check' : null;
  if (!mode) { console.error('usage: generate-odin-skill-tables.mjs --write | --check'); return 2; }
  if (!existsSync(`${src}/DB/Skills/SkillEffect.js`)) { console.error(`Legacy source missing: ${src} (set ODIN_LEGACY_ROOT)`); return 2; }
  const inputs = [...[...SOURCES, ...skillDbFiles().filter(path => !SOURCES.includes(path))].map(path => [path, readFileSync(`${src}/${path}`)]), [NAMES, readFileSync(join(repo, NAMES))], [SCOPE, readFileSync(join(repo, SCOPE))]];
  const text = render(await build(), inputs.map(([path, bytes]) => [path, sha(bytes)]));
  const target = join(repo, OUTPUT);
  if (mode === 'write') { writeFileSync(target, text); console.log(`wrote ${OUTPUT}`); return 0; }
  if (!existsSync(target) || readFileSync(target, 'utf8') !== text) { console.error(`STALE: ${OUTPUT}; run node scripts/generate-odin-skill-tables.mjs --write`); return 1; }
  console.log('odin-skill-tables up to date');
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exitCode = await main(process.argv.slice(2));
