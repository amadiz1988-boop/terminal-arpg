// Generates ops/ro-stack/dashboard/odin-state-tables.generated.js from roBrowserLegacy (never hand-copied).
// Usage:  node scripts/generate-odin-state-tables.mjs --write   regenerate
//         node scripts/generate-odin-state-tables.mjs --check   exit 1 when the committed file is stale
// Legacy root: ODIN_LEGACY_ROOT, default E:/codex-task-data/upstream/roBrowserLegacy (read-only snapshot, 00018f7).
// Renderer/Entity/EntityState.js is loaded as a real module (registerHooks maps Legacy's bare specifiers, stubs Sound and
// Session) and its real updateBodyState / updateHealthState / updateEffectState / updateVirtue setters are driven on a
// recording host, so colors, sounds, attachments and actions are what Legacy does. Engine/MapEngine/Entity.js is too big to
// load; its hard-coded rules (status switch, guard list, Sight/Ruwach) are read from the source text and fail loudly when
// an anchor moves.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const OUTPUT = 'ops/ro-stack/dashboard/odin-state-tables.generated.js';
const SCOPE = 'scripts/fixtures/odin-fx-scope.json';
const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
const SOURCES = ['Renderer/Entity/EntityState.js', 'Renderer/Entity/EntityAura.js', 'Engine/MapEngine/Entity.js',
  'Engine/MapEngine/StatusEffects.js', 'DB/Status/StatusEffectTable.js', 'DB/Status/StatusState.js', 'DB/Status/StatusConst.js',
  'DB/Effects/EffectConst.js', 'DB/Emotions.js', 'Preferences/Map.js',
  // cue-layer rules that are not tables but follow these files: own level (Main.js:334-335), the attack_speed default
  // (Renderer/Entity/Entity.js:771) and loop de-duplication (EffectManager.has); a change in any of them must make --check exit 1
  'Renderer/Entity/Entity.js', 'Engine/MapEngine/Main.js', 'Renderer/EffectManager.js'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(`generate-odin-state-tables: ${message}`); };
const text = path => readFileSync(`${src}/${path}`, 'utf8').replaceAll('\r\n', '\n');
const round = value => Number(Number(value).toFixed(6));
const rgba = array => [...array].map(round);

// Recording stubs shared with the loaded Legacy module through globalThis.
function installStubs() {
  const log = [];
  const session = { Entity: null };
  globalThis.__odinLegacyStubs = {
    Sound: { playPosition: (file, position) => log.push({ op: 'sound', file, positional: Boolean(position) }),
      play: (file, position) => log.push({ op: 'sound', file, positional: Boolean(position) }) },
    Session: session,
  };
  const stubs = {
    'Audio/SoundManager.js': 'export default globalThis.__odinLegacyStubs.Sound;',
    'Engine/SessionStorage.js': 'export default globalThis.__odinLegacyStubs.Session;',
  };
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(stubs, specifier)) return { url: `legacy-stub:///${specifier}`, shortCircuit: true };
      if (/^(DB|Renderer|Engine|Core|Preferences)\//.test(specifier)) return { url: pathToFileURL(`${src}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('legacy-stub:///')) return { format: 'module', source: stubs[url.slice('legacy-stub:///'.length)], shortCircuit: true };
      if (url.startsWith(pathToFileURL(src).href)) return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
      return next(url, context);
    },
  });
  return { log, session };
}

// A host the EntityState mixin can be installed on; every side effect is recorded instead of drawn.
function makeHost(init, log, extra = {}) {
  const host = {
    ACTION: new Proxy({}, { get: (_, name) => String(name) }),
    position: [0, 0], _job: 0, costume: 0, head: 0, job: 0, ...extra,
    animation: { set play(value) { log.push({ op: 'animation', play: value }); } },
    attachments: { add: item => log.push({ op: 'attach', ...item }), remove: uid => log.push({ op: 'detach', uid }) },
    setAction: item => log.push({ op: 'action', ...item }),
  };
  init.call(host);
  return host;
}

function groupBy(entries) {
  return entries.reduce((out, entry) => { (out[entry.op] ??= []).push(entry); return out; }, {});
}

// log entries -> { sounds, attachments, actions, animationPlay }
function shape(log) {
  const sounds = log.filter(entry => entry.op === 'sound').map(({ file, positional }) => ({ file, positional }));
  const attachments = log.filter(entry => entry.op === 'attach' || entry.op === 'detach').map(({ op, ...rest }) =>
    op === 'detach' ? { op: 'remove', uid: rest.uid } : { op: 'add', ...rest });
  const actions = log.filter(entry => entry.op === 'action').map(({ op, ...rest }) => rest);
  const animation = log.filter(entry => entry.op === 'animation');
  return { sounds, attachments, actions, animationPlay: animation.length ? animation.at(-1).play : null };
}

function block(source, start, end, what) {
  const from = source.indexOf(start);
  if (from < 0) fail(`${what}: anchor not found: ${start}`);
  const to = source.indexOf(end, from + start.length);
  if (to < 0) fail(`${what}: end not found: ${end}`);
  return source.slice(from, to);
}

// Entity.js onEntityStatusChange switch -> groups of fall-through case labels with their body.
function statusCases(entityText) {
  const fn = block(entityText, 'function onEntityStatusChange(pkt) {', '\n\t}\n\n\t// MSG_STATE_CHANGE3', 'status switch');
  const groups = [];
  let current = null;
  for (const line of fn.slice(fn.indexOf('\tswitch (pkt.index) {')).split('\n')) {
    const label = /^\t\tcase StatusConst\.(\w+):/.exec(line);
    if (label) {
      if (!current || current.body.replace(/\/\/.*|\s+/g, '') !== '') { current = { names: [], body: '' }; groups.push(current); }
      current.names.push(label[1]);
      if (!/^\t\tcase StatusConst\.\w+:\s*(\/\/.*)?$/.test(line)) current.body += `${line.slice(line.indexOf(':') + 1)}\n`;
      continue;
    }
    if (current) current.body += `${line}\n`;
  }
  if (groups.length < 30) fail(`status switch parsed ${groups.length} groups`);
  return groups;
}

export async function build() {
  const { log, session } = installStubs();
  const load = path => import(pathToFileURL(`${src}/${path}`).href);
  const [{ default: init }, { default: State }, { default: SC }, { default: EC }, { default: Emotions }, { default: EffectTable }] = await Promise.all([
    load('Renderer/Entity/EntityState.js'), load('DB/Status/StatusState.js'), load('DB/Status/StatusConst.js'),
    load('DB/Effects/EffectConst.js'), load('DB/Emotions.js'), load('DB/Status/StatusEffectTable.js')]);
  const statusId = name => Object.hasOwn(SC, name) ? SC[name] : fail(`unknown StatusConst.${name}`);
  const effectId = name => Object.hasOwn(EC, name) ? EC[name] : fail(`unknown EffectConst.${name}`);
  const entityText = text('Engine/MapEngine/Entity.js');
  const stateText = text('Renderer/Entity/EntityState.js');
  const auraText = text('Renderer/Entity/EntityAura.js');
  const realError = console.error;

  // ---- body (EntityState.js:193 updateBodyState): enum, one state at a time -----------------------------------------
  const body = { enum: State.BodyState, enter: {}, leave: {} };
  for (const value of Object.values(State.BodyState)) {
    const enter = makeHost(init, log); enter._bodyState = 0; log.length = 0;
    enter.bodyState = value;
    body.enter[value] = { color: rgba(enter._bodyStateColor), ...shape(log) };
    const leave = makeHost(init, log); leave._bodyState = value; log.length = 0;
    leave.bodyState = 0;
    body.leave[value] = { color: rgba(leave._bodyStateColor), ...shape(log) };
  }

  // ---- health (:300 updateHealthState): bitmask; factors multiply, sounds only on a newly set bit -------------------
  const health = { bits: State.HealthState, enter: {}, leave: {}, factors: {} };
  const healthColor = value => { const host = makeHost(init, log); host._healthState = 0; log.length = 0; host.healthState = value; return [...host._healthStateColor]; };
  const allHealth = Object.values(State.HealthState).reduce((sum, bit) => sum | bit, 0);
  for (const [name, bit] of Object.entries(State.HealthState)) {
    const enter = makeHost(init, log); enter._healthState = 0; log.length = 0;
    enter.healthState = bit;
    health.enter[name] = shape(log);
    health.factors[name] = rgba(enter._healthStateColor);
    // Leaving one bit: the real setter goes from every bit set to every bit but this one, so only the removes that belong to
    // this bit show up (EntityState.js:311,327-328,349,362-363 remove an attachment only when the new value lacks its bit).
    const leave = makeHost(init, log); leave._healthState = allHealth; log.length = 0;
    leave.healthState = allHealth & ~bit;
    health.leave[name] = shape(log);
  }
  // The cue layer multiplies single-bit factors; prove the real function agrees for every combination.
  const healthNames = Object.keys(State.HealthState);
  for (let mask = 0; mask < (1 << healthNames.length); mask += 1) {
    const value = healthNames.reduce((sum, name, index) => mask & (1 << index) ? sum | State.HealthState[name] : sum, 0);
    const product = healthNames.reduce((color, name, index) => mask & (1 << index) ? color.map((c, i) => c * health.factors[name][i]) : color, [1, 1, 1, 1]);
    const real = healthColor(value);
    if (product.some((c, i) => Math.abs(c - real[i]) > 1e-5)) fail(`health color for ${value} is not the product of its bits`);
  }

  // ---- effect state (:375 updateEffectState): visibility combinations through the real function ----------------------
  const hideNames = (/else if \(\s*value &\s*\(([^)]*)\)/.exec(stateText) ?? fail('hide mask'))[1].match(/EffectState\.(\w+)/g).map(name => name.slice(12));
  if (!hideNames.length) fail('hide mask empty');
  const effect = { bits: State.EffectState, invisibleBit: 'INVISIBLE', hideBits: hideNames, visibility: {} };
  for (let key = 0; key < 32; key += 1) {
    const flags = { invisible: Boolean(key & 1), hide: Boolean(key & 2), camouflage: Boolean(key & 4), shadow: Boolean(key & 8), intravision: Boolean(key & 16) };
    session.Entity = { intravision: flags.intravision };
    const host = makeHost(init, log, { Camouflage: flags.camouflage ? 1 : 0, Stealthfield: 0, Shadowform: flags.shadow ? 1 : 0 });
    host._effectState = 0; log.length = 0;
    const value = (flags.invisible ? State.EffectState.INVISIBLE : 0) | (flags.hide ? State.EffectState[hideNames[0]] : 0);
    host.effectState = value;
    effect.visibility[key] = { color: rgba(host._effectStateColor), visible: host.isVisible(), sounds: shape(log).sounds };
  }
  session.Entity = null;
  // the hide mask must be what the real function treats as hidden: every listed bit alone gives the same row
  for (const name of hideNames) {
    const host = makeHost(init, log); host._effectState = 0; host.effectState = State.EffectState[name];
    if (host.isVisible() || host._effectStateColor[3] !== 0) fail(`EffectState.${name} is not a hide bit`);
  }

  // ---- Sight / Ruwach (Entity.js onEntityOptionChange addStateEffect calls) -----------------------------------------
  const optionFn = block(entityText, 'function onEntityOptionChange(pkt) {', 'entity.bodyState = pkt.bodyState;', 'option change');
  const onBits = [...optionFn.matchAll(/addStateEffect\(\s*pkt\.AID,\s*entity\._effectState,\s*pkt\.effectState,\s*StatusState\.EffectState\.(\w+),\s*EffectConst\.(\w+)\s*\)/g)]
    .map(match => ({ bit: match[1], mask: State.EffectState[match[1]] ?? fail(`EffectState.${match[1]}`), effectName: match[2], effectId: effectId(match[2]) }));
  if (onBits.length !== 2) fail(`expected Sight and Ruwach addStateEffect calls, got ${onBits.length}`);
  effect.onBits = onBits;

  // ---- virtue / opt3 tint (:91 toggleOpt3, :124 updateVirtue) -------------------------------------------------------
  const virtueFn = block(stateText, 'function updateVirtue(value) {', 'recalculateBlendingColor.call(this);\n\tthis._virtue = value;', 'updateVirtue');
  const groups = [...virtueFn.matchAll(/if \(([^)]*OPT3[^)]*)\) \{/g)].map(match => [...match[1].matchAll(/OPT3\.(\w+)/g)].map(name => name[1]));
  if (groups.length < 8) fail(`updateVirtue parsed ${groups.length} conditions`);
  const virtueRun = value => { const host = makeHost(init, log); host._virtue = 0; host.virtue = value; return rgba(host._virtueColor); };
  const virtue = { bits: State.OPT3, order: [], statuses: {} };
  for (const names of groups) {
    const writes = [];
    const base = virtueRun(0);
    const first = virtueRun(State.OPT3[names[0]]);
    first.forEach((value, index) => { if (value !== base[index]) writes.push([index, value]); });
    // channels the Legacy branch writes with the default 1.0 cannot be told from "not written"; recover them from source
    const branch = virtueFn.slice(virtueFn.indexOf(names[0])).split('\n\t}\n')[0];
    for (const write of branch.matchAll(/_virtueColor\[(\d)\] = ([\d.]+);/g)) {
      const entry = [Number(write[1]), Number(write[2])];
      if (!writes.some(item => item[0] === entry[0])) writes.push(entry);
    }
    for (const name of names) if (JSON.stringify(virtueRun(State.OPT3[name])) !== JSON.stringify(first)) fail(`OPT3 ${name} differs from ${names[0]}`);
    writes.sort((a, b) => a[0] - b[0]);
    virtue.order.push({ names, masks: names.map(name => State.OPT3[name]), writes });
  }
  console.error = () => {};
  for (const [name, type] of Object.entries(SC)) {
    const host = makeHost(init, log); host._virtue = 0;
    host.toggleOpt3(type, true);
    if (host.virtue) virtue.statuses[type] = { name, bit: host.virtue };
  }
  console.error = realError;

  // ---- sc status switch (Entity.js:1978 onEntityStatusChange) -------------------------------------------------------
  const cases = statusCases(entityText);
  const sc = { names: {}, spawn: {}, attachments: {}, needsVal: {}, truthOnly: {}, effects: {}, unresolved: [] };
  const TRUTH_ONLY = new Set(['Camouflage', 'Stealthfield', 'Shadowform']); // PLAN 1.9: val is only read as true/false
  for (const { names, body: caseBody } of cases) {
    for (const name of names) {
      // Legacy still lists names StatusConst lacks (WEREWOLF, WERERAPTOR): the case value is undefined in JS and never matches.
      if (!Object.hasOwn(SC, name)) { sc.unresolved.push(name); continue; }
      const type = SC[name];
      sc.names[type] = name;
      const spawn = /EffectManager\.spam\(EF_Init_Par\)/.test(caseBody);
      if (spawn) {
        const base = /effectId:\s*(?:EffectConst\.(\w+)|'(\w+)')/.exec(caseBody) ?? fail(`${name}: spawn effect`);
        const onOverride = /if \(pkt\.state == 1\) \{\s*EF_Init_Par\.effectId = (?:EffectConst\.(\w+)|'(\w+)');/.exec(caseBody);
        const onlyOn = /^\s*\{?\s*if \(pkt\.state == 1\) \{\s*const EF_Init_Par/.test(caseBody);
        const pick = (named, quoted) => named ? effectId(named) : quoted;
        sc.spawn[type] = onOverride
          ? { on: pick(onOverride[1], onOverride[2]), off: pick(base[1], base[2]) }
          : onlyOn ? { on: pick(base[1], base[2]), off: null } : { on: pick(base[1], base[2]), off: pick(base[1], base[2]) };
      }
      const attach = /attachments\.add\(\{\s*repeat: true,\s*uid: '([\w-]+)',\s*file: '([^']*)'/.exec(caseBody);
      if (attach) sc.attachments[type] = { uid: attach[1], file: attach[2].replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), repeat: true };
      const field = /if \(pkt\.state == 1\) \{\s*entity\.(\w+) = pkt\.val\[0\];/.exec(caseBody);
      if (field) (TRUTH_ONLY.has(field[1]) ? sc.truthOnly : sc.needsVal)[type] = field[1];
      else if (/const monsterId = pkt\.val \? pkt\.val\[0\] : 0;/.test(caseBody)) sc.needsVal[type] = 'monster_transform';
    }
  }
  if (Object.keys(sc.needsVal).length !== 8 || Object.keys(sc.truthOnly).length !== 3) {
    fail(`val-dependent statuses: ${Object.keys(sc.needsVal).length} need val (8 expected), ${Object.keys(sc.truthOnly).length} truth-only (3 expected)`);
  }
  // StatusEffectTable (start / loop effect names), keyed by status id
  for (const [type, row] of Object.entries(EffectTable)) sc.effects[type] = { start: row.start ?? [], loop: row.loop ?? [] };
  // sc types that tint through toggleOpt3 are those both in the Entity.js toggle group and mapped in EntityState.js
  const toggleGroup = cases.find(group => /entity\.toggleOpt3\(pkt\.index, pkt\.state\)/.test(group.body)) ?? fail('toggleOpt3 group');
  sc.tint = toggleGroup.names.map(statusId).filter(type => Object.hasOwn(virtue.statuses, type));
  sc.unmappedTint = toggleGroup.names.map(statusId).filter(type => !Object.hasOwn(virtue.statuses, type));

  // ---- guard (Entity.js:706-709 and :2966-2967) ---------------------------------------------------------------------
  const guardList = (/const guardStatuses = \[([^\]]*)\]/.exec(entityText) ?? fail('guardStatuses'))[1].match(/StatusConst\.(\w+)/g).map(name => statusId(name.slice(12)));
  const guardSite = /if \(pkt\.action == 0 && pkt\.damage == 0 && pkt\.leftDamage == 0 && dstEntity\.isGuard\) \{[\s\S]*?effectId: EffectConst\.(\w+),[\s\S]*?startTick: Renderer\.tick \+ pkt\.attackMT/.exec(entityText) ?? fail('guard site');
  const attackMtMax = Number(/const AVG_ATTACK_SPEED = (\d+);/.exec(entityText)?.[1]) * Number(/const MAX_ATTACKMT = AVG_ATTACK_SPEED \* (\d+);/.exec(entityText)?.[1]);
  if (!attackMtMax) fail('MAX_ATTACKMT');
  const avgAttackSpeed = Number(/const AVG_ATTACK_SPEED = (\d+);/.exec(entityText)?.[1]);
  // Entity.js:593-602 case labels in front of `const attackMT`: the actions that read and write the attacker's attack_speed (:620-630)
  const attackActions = [...block(entityText, 'switch (pkt.action) {', 'const attackMT', 'attack actions').matchAll(/^\t\tcase (\d+):/gm)].map(match => Number(match[1]));
  if (!attackActions.length) fail('attack actions');
  const defaultAttackSpeed = Number(/Entity\.prototype\.attack_speed = (\d+);/.exec(text('Renderer/Entity/Entity.js'))?.[1] ?? fail('attack_speed default'));
  const guard = { avgAttackSpeed, defaultAttackSpeed, attackActions, statuses: guardList, effectId: effectId(guardSite[1]), action: 0, damage: 0, leftDamage: 0, maxAttackMt: attackMtMax };

  // ---- emotion (Entity.js:535 onEntityEmotion) ----------------------------------------------------------------------
  const emotionFn = block(entityText, 'function onEntityEmotion(pkt) {', '\n}\n', 'emotion');
  const emotionAttach = /attachments\.add\(\{\s*frame: Emotions\.indexes\[pkt\.type\],\s*file: '(\w+)',\s*play: true,\s*head: true,\s*depth: ([\d.]+)/.exec(emotionFn) ?? fail('emotion attachment');
  const emotions = { file: emotionAttach[1], depth: Number(emotionAttach[2]), head: true, indexes: { ...Emotions.indexes } };

  // ---- 99 aura (EntityAura.js:28,38,66; Preferences/Map.js:66) -----------------------------------------------------
  const listOf = name => (new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(auraText) ?? fail(name))[1].match(/EffectConst\.(\w+)/g).map(item => effectId(item.slice(12)));
  const mapText = text('Preferences/Map.js');
  const aura = {
    defaultLv: Number(/defaultLv: (\d+)/.exec(auraText)?.[1]) || fail('defaultLv'),
    preference: Number(/\n\t\taura: (\d),/.exec(mapText)?.[1] ?? fail('aura preference')),
    simpleEffects: listOf('simpleEffects'), normalEffects: listOf('normalEffects'),
    simpleBelow: Number(/MapPreferences\.aura < (\d) \? simpleEffects : normalEffects/.exec(auraText)?.[1] ?? fail('aura select')),
  };

  const fxScope = JSON.parse(readFileSync(join(repo, SCOPE), 'utf8')).effectIds.map(String).sort((a, b) => a - b);

  return {
    schema: 'odin-state-tables/1',
    body, health, effect, virtue, sc, guard, emotions, aura, fxScope,
    counts: { body: Object.keys(body.enter).length, health: healthNames.length, visibility: 32, virtueGroups: virtue.order.length,
      virtueStatuses: Object.keys(virtue.statuses).length, scNames: Object.keys(sc.names).length, scEffects: Object.keys(sc.effects).length,
      scSpawn: Object.keys(sc.spawn).length, scAttachments: Object.keys(sc.attachments).length, needsVal: Object.keys(sc.needsVal).length,
      truthOnly: Object.keys(sc.truthOnly).length, guardStatuses: guard.statuses.length, emotions: Object.keys(emotions.indexes).length, fxScope: fxScope.length },
  };
}

export function render(tables, hashes) {
  // Legacy keeps EUC-KR file names as latin1 strings; keep the output ASCII so no tool re-encodes it.
  const body = JSON.stringify(tables, null, 1).replaceAll('<', '\\u003c').replace(/[^\x20-\x7e\n]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `// GENERATED by scripts/generate-odin-state-tables.mjs --write. Do not edit.
// Source: roBrowserLegacy 00018f7 (ODIN_LEGACY_ROOT), scope scripts/fixtures/odin-fx-scope.json: Renderer/Entity/EntityState.js, EntityAura.js, Engine/MapEngine/Entity.js,
// StatusEffects.js, DB/Status/*, DB/Emotions.js, Preferences/Map.js.
// Regenerate: node scripts/generate-odin-state-tables.mjs --write   (stale check: --check)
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
  globalThis.roOdinStateTables = freeze(${body});
})();
`;
}

async function main(argv) {
  const mode = argv.includes('--write') ? 'write' : argv.includes('--check') ? 'check' : null;
  if (!mode) { console.error('usage: generate-odin-state-tables.mjs --write | --check'); return 2; }
  if (!existsSync(`${src}/Renderer/Entity/EntityState.js`)) { console.error(`Legacy source missing: ${src} (set ODIN_LEGACY_ROOT)`); return 2; }
  const inputs = [...SOURCES.map(path => [path, readFileSync(`${src}/${path}`)]), [SCOPE, readFileSync(join(repo, SCOPE))]];
  const output = render(await build(), inputs.map(([path, bytes]) => [path, sha(bytes)]));
  const target = join(repo, OUTPUT);
  if (mode === 'write') { writeFileSync(target, output); console.log(`wrote ${OUTPUT}`); return 0; }
  if (!existsSync(target) || readFileSync(target, 'utf8') !== output) { console.error(`STALE: ${OUTPUT}; run node scripts/generate-odin-state-tables.mjs --write`); return 1; }
  console.log('odin-state-tables up to date');
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exitCode = await main(process.argv.slice(2));
