// G8L-211 odin S16-A: stateCues against the REAL Legacy packet handlers, event by event, on the same entities (lesson M71: the boundary of
// the comparison is Legacy's packet entry, not a helper of ours). Real: Engine/MapEngine/Entity.js onEntitySpam, onEntityOptionChange,
// onEntityStatusChange, processBlockStatus, addStateEffect, onEntityEmotion, onEntityAction (function text taken from the file),
// Renderer/Entity/Entity.js set(), EntityState.js setters, EntityAura.js, StatusEffects.js. Stubs are leaves only: sound, attachments, EffectManager, UI.
// Expected values come from those functions; a literal beside them is the Legacy result read from REVIEW r2-scenarios.
// Without the read-only Legacy snapshot (ODIN_LEGACY_ROOT, as the generator) every test here is skipped with the reason.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import '../ops/ro-stack/dashboard/odin-state-tables.generated.js';
import { initialState, stateCues } from '../ops/ro-stack/dashboard/odin-state-cues.mjs';

const src = `${(process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/')}/src`;
const missing = existsSync(`${src}/Engine/MapEngine/Entity.js`) ? false : `Legacy differential not run: ${src} is not on this machine`;
if (missing) console.log(`SKIP ${missing}`);
const SEQUENCES = Number(process.env.ODIN_STATE_FUZZ_SEQ || 400);
const EVENTS = 40;

const log = { sounds: [], actions: [], adds: [], rms: [], spams: [], removes: [] };
const clearLog = () => Object.values(log).forEach(list => { list.length = 0; });
const active = new Map(); // owner -> effect ids the EffectManager stub holds
const EffectManager = {
  spam(p) { log.spams.push(p); const set = active.get(p.ownerAID) ?? new Set(); set.add(p.effectId); active.set(p.ownerAID, set); },
  remove(_, owner, ids) {
    // EffectManager.js:331-341 clean(): no effect id (onEntityVanish OUTOFSIGHT passes null, Entity.js:353) ends every effect of the owner
    if (!ids) { log.removes.push([owner, null]); active.delete(owner); return; }
    for (const id of [ids].flat()) { log.removes.push([owner, id]); active.get(owner)?.delete(id); }
  },
  has(owner, id) { return active.get(owner)?.has(id) ?? false; },
};
const Session = { Entity: null, AdminList: [], mapState: {} };

async function loadLegacy() {
  console.error = () => {}; // Legacy logs unknown statuses (toggleOpt3) on purpose
  globalThis.__odinStateLegacy = { EffectManager, Session,
    Sound: { playPosition: file => log.sounds.push(file), play: file => log.sounds.push(file) },
    Configs: { getServer: () => null }, Map: { aura: 1 } };
  const stubs = {
    'Audio/SoundManager.js': 'export default globalThis.__odinStateLegacy.Sound;', 'Engine/SessionStorage.js': 'export default globalThis.__odinStateLegacy.Session;',
    'Renderer/EffectManager.js': 'export default globalThis.__odinStateLegacy.EffectManager;', 'Core/Configs.js': 'export default globalThis.__odinStateLegacy.Configs;',
    'Preferences/Map.js': 'export default globalThis.__odinStateLegacy.Map;',
  };
  const stubUrl = 'odin-state-legacy-stub:///';
  const srcUrl = pathToFileURL(src).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(stubs, specifier)) return { url: `${stubUrl}${specifier}`, shortCircuit: true };
      if (/^(DB|Renderer|Engine|Core|Preferences)\//.test(specifier)) return { url: pathToFileURL(`${src}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith(stubUrl)) return { format: 'module', source: stubs[url.slice(stubUrl.length)], shortCircuit: true };
      if (url.startsWith(srcUrl)) return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
      return next(url, context);
    },
  });
  const real = path => import(pathToFileURL(`${src}/${path}`).href);
  const [{ default: initState }, { default: initAura }, { updateStatusEffects }, { default: StatusConst }, { default: StatusState }, { default: EffectConst }, { default: Emotions }] = await Promise.all([
    real('Renderer/Entity/EntityState.js'), real('Renderer/Entity/EntityAura.js'), real('Engine/MapEngine/StatusEffects.js'), real('DB/Status/StatusConst.js'),
    real('DB/Status/StatusState.js'), real('DB/Effects/EffectConst.js'), real('DB/Emotions.js')]);
  const entityText = readFileSync(`${src}/Engine/MapEngine/Entity.js`, 'utf8').replaceAll('\r\n', '\n');
  const rendererText = readFileSync(`${src}/Renderer/Entity/Entity.js`, 'utf8').replaceAll('\r\n', '\n');
  const fnText = name => {
    const start = entityText.indexOf(`function ${name}(`);
    if (start < 0) throw new Error(`Legacy function not found: ${name}`);
    return entityText.slice(start, entityText.indexOf('\n}\n', start) + 2);
  };
  const setStart = rendererText.indexOf('\tset(unit) {');
  if (setStart < 0) throw new Error('Legacy Entity.set not found');
  const setBody = rendererText.slice(setStart + '\tset(unit) '.length, rendererText.indexOf('\n\t}\n', setStart) + 3);
  const declared = new Set([...rendererText.matchAll(/Entity\.prototype\.(\w+)\s*=/g)].map(match => match[1]));
  declared.add('level');

  const universal = new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : universal),
    apply: () => universal, construct: () => universal, has: () => false, set: () => true,
  });
  const hosts = new Map();
  const EntityManager = { get: id => hosts.get(id) ?? null, add: entity => { hosts.set(entity.GID, entity); }, remove() {}, forEach: fn => [...hosts.values()].forEach(fn), getLife: () => null, pendingTransformations: {}, storePendingTransform() {},
    removeGID: id => { hosts.delete(id); }, removeLife() {} }; // onEntityVanish (Entity.js:363,396): removeGID drops the lookup only
  const makeHost = (extra = {}) => {
    const target = { ACTION: new Proxy({}, { get: (_, name) => String(name) }), position: [0, 0, 0], _job: 0, costume: 0, head: 0, job: 0, _bodyState: 0, _healthState: 0, _effectState: 0, _virtue: 0,
      _allRidingState: 0, Camouflage: 0, Stealthfield: 0, Shadowform: 0, attack_speed: 300, clevel: 0, objecttype: 5, weapon: 0, shield: 0, GUID: 0, falcon: null, wug: null, cart: null, WarlockSpheres: false,
      RollCounter: 0, _guardStatuses: undefined, isGuard: false, animation: { play: true }, direction: 4, action: 'IDLE', ...extra };
    target.attached = new Set();
    target.attachments = { add: item => { if (item.uid) target.attached.add(item.uid); log.adds.push(item); }, remove: uid => { target.attached.delete(uid); log.rms.push(uid); } };
    target.setAction = option => { target.action = option.action; if ('play' in option) target.animation.play = option.play; log.actions.push(option); };
    const proxy = new Proxy(target, { get(object, key, receiver) { return key in object ? Reflect.get(object, key, receiver) : (typeof key === 'symbol' ? undefined : universal); } });
    initState.call(target);
    initAura.call(proxy);
    return proxy;
  };
  const scopeVars = { EntityManager, EffectManager, Session, StatusConst, StatusState, EffectConst, Emotions, updateStatusEffects,
    AVG_ATTACK_SPEED: 432, AVG_ATTACKED_SPEED: 288, MAX_ATTACKMT: 864, setTimeout: () => 0, clearTimeout: () => 0 };
  const scope = new Proxy({}, {
    has: () => true,
    get(_, key) { if (key === Symbol.unscopables) return undefined; if (key in scopeVars) return scopeVars[key]; if (key in globalThis && key !== 'name' && key !== 'status') return globalThis[key]; return universal; },
    set(_, key, value) { scopeVars[key] = value; return true; },
  });
  const bind = text => new Function('__scope', `with (__scope) { return (${text}); }`)(scope);
  const realSet = bind(`function (unit) ${setBody}`);
  const withSet = host => { host.set = realSet; return host; };
  scopeVars.Entity = function () { return withSet(makeHost()); };
  scopeVars.Entity.prototype = { hasOwnProperty: key => declared.has(key) };
  // Entity.VT (the vanish types) and Entity.TYPE_* from the Legacy class text itself (Renderer/Entity/Entity.js:102-134), for onEntityVanish
  const vtStart = rendererText.indexOf('static VT = {');
  if (vtStart < 0) throw new Error('Legacy Entity.VT not found');
  scopeVars.Entity.VT = Object.fromEntries([...rendererText.slice(vtStart, rendererText.indexOf('};', vtStart)).matchAll(/(\w+):\s*(\d+)/g)].map(match => [match[1], Number(match[2])]));
  for (const match of rendererText.matchAll(/static (TYPE_\w+) = (-?\d+);/g)) scopeVars.Entity[match[1]] = Number(match[2]);
  for (const name of ['processBlockStatus', 'addStateEffect', 'updateWarlockSpheres']) scopeVars[name] = bind(fnText(name));
  return { hosts, makeHost, withSet, initState, StatusState, onEntitySpam: bind(fnText('onEntitySpam')), onEntityOptionChange: bind(fnText('onEntityOptionChange')),
    onEntityStatusChange: bind(fnText('onEntityStatusChange')), onEntityEmotion: bind(fnText('onEntityEmotion')), onEntityAction: bind(fnText('onEntityAction')),
    onEntityVanish: bind(fnText('onEntityVanish')), Entity: scopeVars.Entity };
}

const legacy = missing ? null : await loadLegacy();
const shipped = globalThis.roOdinStateTables;
const tables = { ...shipped, fxScope: [...shipped.fxScope, '202', '200', '201', '33', '215', '426', '444'] };
const assets = new Set(['status-curse', 'status-sleep', 'status-stun', 'emotion', '\xbe\xf3\xc0\xbd\xb6\xaf', '\xbd\xba\xc5\xe9']);
const SELF = 9;
const ATTACKER = 1;

const near = (a, b) => a.every((value, index) => Math.abs(value - b[index]) < 1e-5);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const norm = list => list.map(item => JSON.stringify(Object.keys(item).sort().map(key => [key, item[key]]))).sort();
const persistentIds = new Set([22, 33, 200, 201, 202]);
const notPlumbing = new Set(['op', 'kind', 'actor', 'draw', 'reason', 'source']);
const addOf = cue => Object.fromEntries(Object.entries(cue).filter(([key]) => !notPlumbing.has(key)).map(([key, value]) => [key === 'key' ? 'uid' : key, value]));
const poseOf = option => [option.action, option.frame, option.repeat, option.play];

// One world: the same events go to the real Legacy handlers and to stateCues, everything observable is compared after each event.
function world() {
  const counts = {};
  const samples = {};
  const note = (kind, detail) => { counts[kind] = (counts[kind] ?? 0) + 1; (samples[kind] ??= []).length < 3 && samples[kind].push(detail); };
  const seen = { in: 0, opt: 0, sc: 0, act: 0, emo: 0, guardPlayed: 0, legacyThrewOnAct: 0 };
  const thrown = [];
  let states;
  let speeds;
  let productActive;
  let play;
  let productAttached;
  let intravision;

  const legacyRun = ev => {
    if (ev.e === 'in') {
      // same field order as the entry packet: bodyState, healthState, effectState ... state, clevel (0x9ff NOTIFY_STANDENTRY11, PacketStructure.js:12841-12843,12862,12868-12869)
      legacy.onEntitySpam({ GID: ev.id, ...(ev.body === undefined ? {} : { bodyState: ev.body }), ...(ev.health === undefined ? {} : { healthState: ev.health }), effectState: ev.opt, ...(ev.virtue === undefined ? {} : { virtue: ev.virtue }), ...(ev.st === undefined ? {} : { state: ev.st }), clevel: ev.lv });
    } else if (ev.e === 'opt') legacy.onEntityOptionChange({ AID: ev.id, bodyState: ev.body, healthState: ev.health, effectState: ev.effect, isPKModeON: 0 });
    else if (ev.e === 'sc') legacy.onEntityStatusChange({ AID: ev.id, index: ev.type, ...(ev.on === undefined ? {} : { state: ev.on }), val: [ev.v1 ?? 0, 0, 0], RemainMS: 0 });
    else if (ev.e === 'act') legacy.onEntityAction({ GID: ev.s, targetGID: ev.t, attackMT: ev.amo, attackedMT: ev.dmo, damage: ev.dmg, ...(ev.dmg2 === undefined ? {} : { leftDamage: ev.dmg2 }), action: ev.ty, count: ev.div });
    else if (ev.e === 'emo') legacy.onEntityEmotion({ GID: ev.id, type: ev.emo });
  };

  const reset = () => {
    legacy.hosts.clear(); active.clear();
    const self = legacy.withSet(legacy.makeHost({ GID: SELF, clevel: 50, intravision: 0 }));
    legacy.hosts.set(SELF, self); Session.Entity = self;
    states = new Map([[SELF, initialState()]]);
    speeds = new Map();
    productActive = new Map();
    play = new Map();
    productAttached = new Map();
    intravision = false;
    step({ e: 'in', id: ATTACKER, st: 0, opt: 0, lv: 1, body: 0, health: 0 });
  };

  function step(ev) {
    seen[ev.e] += 1;
    clearLog();
    // other Legacy paths (hit reactions, sc poses out of S16 scope) also call setAction: start each event from the Legacy play flag
    for (const [id, host] of legacy.hosts) play.set(id, host.animation.play);
    try { legacyRun(ev); } catch (error) {
      // an act whose target is not in the table throws after :630 wrote attack_speed; that part is compared below
      if (ev.e !== 'act') { thrown.push([ev, error.message]); return; }
      seen.legacyThrewOnAct += 1;
    }
    const owner = ev.e === 'act' ? ev.t : ev.id;
    const context = { tables, selfId: SELF, selfLv: 50, assets, intravision, known: id => states.has(id), attackSpeedOf: id => speeds.get(id) };
    const result = stateCues(ev, states.get(owner) ?? null, context);
    if (ev.e === 'in' || (states.has(owner) && result.state)) states.set(owner, result.state);
    if (result.attackSpeed) speeds.set(result.attackSpeed.id, result.attackSpeed.value);
    const cues = [...result.cues];
    const flip = cues.find(cue => cue.kind === 'intravision');
    if (flip) {
      intravision = flip.value;
      for (const [id, state] of [...states]) {
        const again = stateCues({ e: 'refresh', id }, state, { ...context, intravision });
        states.set(id, again.state);
        cues.push(...again.cues);
      }
    }

    const legacySounds = [...log.sounds].sort();
    const productSounds = cues.filter(cue => cue.kind === 'sound').map(cue => cue.file).sort();
    if (!eq(legacySounds, productSounds)) note(`sound:${ev.e}`, { ev, legacy: legacySounds, product: productSounds });

    const productAdds = cues.filter(cue => cue.kind === 'attachment' && cue.op === 'start').map(addOf);
    const legacyAdds = log.adds.filter(item => item.uid && item.uid !== 'lucky');
    if (!eq(norm(legacyAdds), norm(productAdds))) note(`attach-add:${ev.e}`, { ev, legacy: norm(legacyAdds), product: norm(productAdds) });
    for (const cue of cues.filter(item => item.kind === 'attachment')) {
      const set = productAttached.get(cue.actor) ?? new Set();
      if (cue.op === 'stop') set.delete(cue.key); else set.add(cue.key);
      productAttached.set(cue.actor, set);
    }

    if (ev.e === 'emo') {
      const real = log.adds.filter(item => !item.uid).map(item => [item.frame, item.file, item.head, item.depth]);
      const mine = cues.filter(cue => cue.kind === 'emotion' && cue.frame !== undefined).map(cue => [cue.frame, cue.file, cue.head, cue.depth]);
      if (!eq(real, mine)) note('emotion', { ev, real, mine });
    }

    // opt: the exact setAction list. in: entity.set ends on the last setAction, and that is the only pose the cue list may carry.
    const poses = cues.filter(cue => cue.kind === 'action');
    const animations = cues.filter(cue => cue.kind === 'animation');
    if (ev.e === 'opt' && !eq(log.actions.map(poseOf), poses.map(poseOf))) note('action:opt', { ev, legacy: log.actions.map(poseOf), product: poses.map(poseOf) });
    if (ev.e === 'in' && ev.st !== undefined) {
      const last = log.actions.at(-1);
      if (poses.length !== 1 || animations.length || !eq(poseOf(last), poseOf(poses[0]))) note('action:in', { ev, legacy: log.actions.map(poseOf), product: cues.filter(cue => cue.kind === 'action' || cue.kind === 'animation') });
    }
    if (ev.e !== 'in' && ev.e !== 'opt' && (poses.length || animations.length)) note(`pose-leak:${ev.e}`, { ev, cues: [...poses, ...animations] });
    for (const cue of cues) if ((cue.kind === 'action' || cue.kind === 'animation') && 'play' in cue) play.set(cue.actor, cue.play);
    if (ev.e === 'opt' || (ev.e === 'in' && ev.st !== undefined)) {
      const host = legacy.hosts.get(ev.id);
      if (host) {
        const mine = play.get(ev.id) ?? true;
        if (mine !== host.animation.play) { note(`animation:${ev.e}`, { ev, legacy: host.animation.play, product: mine }); play.set(ev.id, host.animation.play); }
      }
    }

    const legacySpam = log.spams.map(spam => spam.effectId);
    const productStart = cues.filter(cue => cue.kind === 'effect' && cue.op === 'start' && cue.effectId !== 22 && cue.effectId !== 33).map(cue => cue.effectId);
    const legacyCompare = (ev.e === 'act' ? legacySpam.filter(id => id === 336) : legacySpam.filter(id => id !== 22 && id !== 33)).map(String).sort();
    if (!eq(legacyCompare, productStart.map(String).sort())) note(`effect-start:${ev.e}`, { ev, legacy: legacyCompare, product: productStart });
    if (ev.e === 'act') {
      const real = log.spams.find(spam => spam.effectId === 336);
      const mine = cues.find(cue => cue.effectId === 336);
      if (real) seen.guardPlayed += 1;
      if (real && mine && +real.startTick !== mine.delayMs) note('guard-delay', { ev, legacy: +real.startTick, product: mine.delayMs });
      const attacker = legacy.hosts.get(ev.s);
      if (attacker && attacker.attack_speed !== (speeds.get(ev.s) ?? 300)) note('attack-speed', { ev, legacy: attacker.attack_speed, product: speeds.get(ev.s) ?? 300 });
    }
    for (const cue of cues.filter(item => item.kind === 'effect' && !item.oneShot)) {
      const set = productActive.get(cue.actor) ?? new Set();
      if (cue.op === 'stop') set.delete(cue.effectId); else set.add(cue.effectId);
      productActive.set(cue.actor, set);
    }

    for (const [id, host] of legacy.hosts) {
      if (typeof id !== 'number') continue; // falcon / wug helper entities
      host.attached.delete('lucky'); // the LUCKY hit text belongs to the hit layer, not S16
      const state = states.get(id);
      if (!state) { note('entity-table', { ev, id }); continue; }
      for (const [layer, color] of [['body', host._bodyStateColor], ['health', host._healthStateColor], ['effect', host._effectStateColor], ['virtue', host._virtueColor]]) {
        if (!near(state.layers[layer], [...color])) note(`color:${layer}:${ev.e}`, { ev, id, product: state.layers[layer], legacy: [...color] });
      }
      if (state.visible !== host.isVisible()) note(`visible:${ev.e}`, { ev, id, product: state.visible, legacy: host.isVisible() });
      const legacySet = [...host.attached].sort().join();
      const productSet = [...(productAttached.get(id) ?? [])].sort().join();
      if (legacySet !== productSet) { note(`attached-set:${ev.e}`, { ev, id, legacy: legacySet, product: productSet }); productAttached.set(id, new Set(host.attached)); }
      if ((host.isGuard === true) !== state.guards.length > 0) note(`guard-state:${ev.e}`, { ev, id, legacy: String(host.isGuard), product: state.guards });
      const ids = set => [...(set ?? [])].filter(item => (typeof item === 'string' ? /loop/.test(item) : persistentIds.has(item))).map(String).sort().join();
      const legacyActive = ids(active.get(id));
      const mineActive = ids(productActive.get(id));
      if (legacyActive !== mineActive) {
        // 22 / 33 differ by the declared deviation 3 (Sight / Ruwach only on a bit change)
        const strip = text => text.split(',').filter(item => item !== '22' && item !== '33').join();
        note(`${strip(legacyActive) === strip(mineActive) ? 'declared-sight-ruwach' : 'active-effects'}:${ev.e}`, { ev, id, legacy: legacyActive, product: mineActive });
        productActive.set(id, new Set(active.get(id) ?? []));
      }
      if ((host.aura.isLoaded === true) !== state.aura) note(`aura-flag:${ev.e}`, { ev, id, legacy: host.aura.isLoaded, product: state.aura });
    }
    return cues;
  }

  const differences = () => Object.fromEntries(Object.entries(counts).filter(([kind]) => !kind.startsWith('declared-')).map(([kind, count]) => [kind, { count, samples: samples[kind] }]));
  return { reset, step, counts, seen, thrown, differences, host: id => legacy.hosts.get(id), state: id => states.get(id) };
}

const entry = (id, body, st, extra = {}) => ({ e: 'in', id, st, opt: 0, lv: 1, body, health: 0, ...extra });
const finalPose = (w, id) => [w.host(id).action, w.host(id).animation.play];
const cuePose = cues => cues.filter(cue => cue.kind === 'action').map(cue => [cue.action, cue.play]);

const SCENARIOS = [
  // REVIEW R2-M1 S1～S8; the literal is what the real handlers end on (logs/r2-scenarios-534b121.log)
  ['S1 new entity frozen, standing', [entry(7, 2, 0)], ['IDLE', true]],
  ['S2 new entity stone, standing', [entry(7, 1, 0)], ['IDLE', true]],
  ['S3 frozen, in again thawed, standing', [entry(7, 2, 0), entry(7, 0, 0)], ['IDLE', true]],
  ['S4 frozen, in again thawed, dead', [entry(7, 2, 0), entry(7, 0, 1)], ['DIE', true]],
  ['S5 frozen, in again thawed, sitting', [entry(7, 2, 0), entry(7, 0, 2)], ['SIT', true]],
  ['S6 frozen, in again still frozen', [entry(7, 2, 0), entry(7, 2, 0)], ['IDLE', true]],
  ['S7 stone, in again still stone', [entry(7, 1, 0), entry(7, 1, 0)], ['IDLE', true]],
  ['S8 frozen, opt thaws', [entry(7, 2, 0), { e: 'opt', id: 7, body: 0, health: 0, effect: 0 }], ['READYFIGHT', true]],
];

for (const [name, events, expected] of SCENARIOS) {
  test(`${name}: ends on ${expected[0]}, the same pose as the real entity.set / onEntityOptionChange`, { skip: missing }, () => {
    const w = world();
    w.reset();
    let cues = [];
    for (const event of events) cues = w.step(event);
    assert.deepEqual(finalPose(w, 7), expected, 'Legacy');
    assert.deepEqual(cuePose(cues), [expected], 'product');
    assert.deepEqual(w.differences(), {});
  });
}

// G8L-211 S16-B R2 (review f748ac7be MAJOR-R1-1, M71): what an out ends, against the REAL onEntityVanish (function text, as above). Chain:
// Native clif_clearunit_single / _area (clif.cpp:965-993) send ZC_NOTIFY_VANISH 0x80 <id>.L <type>.B, type = clr_type 0..4 (clif.hpp:356-363);
// clif_sight.inc:275-284 emits out { id, why = type } -> Legacy PacketRegister.js:34 0x80 NOTIFY_VANISH -> PacketStructure.js:4817-4821 (GID
// readULong, type readUChar) -> Entity.js:3014 hookPacket -> onEntityVanish (:293-409). Both sides: in (clevel 99, the aura), opt (the Sight
// bit), then the out; compared: which of the aura (EF_LEVEL99*) and Sight (EF_SIGHT 22) each ended. Ours: the S16-B lane (lib/odin-state-lane.mjs).
const AURA_IDS = new Set([200, 201, 202]);
const heldOf = set => [...([...(set ?? [])].some(id => AURA_IDS.has(id)) ? ['aura'] : []), ...(set?.has(22) ? ['sight'] : [])];
function legacyVanish(why, kd, self) {
  legacy.hosts.clear(); active.clear();
  const viewer = legacy.withSet(legacy.makeHost({ GID: SELF, clevel: 50, intravision: 0 }));
  legacy.hosts.set(SELF, viewer); Session.Entity = viewer;
  const id = self ? SELF : 20, objecttype = kd === 'pc' ? legacy.Entity.TYPE_PC : legacy.Entity.TYPE_MOB;
  legacy.onEntitySpam({ GID: id, objecttype, bodyState: 0, healthState: 0, effectState: 0, state: 0, clevel: 99 });
  legacy.onEntityOptionChange({ AID: id, bodyState: 0, healthState: 0, effectState: shipped.effect.bits.SIGHT, isPKModeON: 0 });
  assert.equal(legacy.hosts.get(id).objecttype, objecttype, `${kd}: the entity is what the packet said`);
  assert.deepEqual(heldOf(active.get(id)), ['aura', 'sight'], `Legacy ${why}/${kd}: aura and Sight on before the out`);
  legacy.onEntityVanish({ GID: id, type: why });
  return ['aura', 'sight'].filter(name => !heldOf(active.get(id)).includes(name));
}
test('out by every vanish reason x monster / player / own player: the aura and Sight it ends equal the real onEntityVanish (Entity.js:293-409); TRICKDEAD 4 is the declared deviation §3-8', { skip: missing }, async () => {
  const { endedByOut } = await import('./lib/odin-state-lane.mjs');
  assert.deepEqual(legacy.Entity.VT, { OUTOFSIGHT: 0, DEAD: 1, EXIT: 2, TELEPORT: 3, TRICKDEAD: 4 }, 'Entity.VT read from Legacy = Native clr_type 0..4');
  const rows = [];
  for (const why of [0, 1, 2, 3, 4, null, undefined, 5]) for (const [kd, self] of [['mob', false], ['pc', false], ['pc', true]]) {
    const real = legacyVanish(why, kd, self), ours = endedByOut(why, kd, self, shipped.effect.bits.SIGHT);
    rows.push(`${why}/${kd}/${self ? 'self' : 'other'} legacy=[${real}] ours=[${ours.ended}] entities=${ours.entities} held=${ours.held}`);
    if (why === 4) {
      // Declared deviation (REPORT §3-8, odin-sight-states.mjs vanish): Legacy has no TRICKDEAD case and ends nothing; ours ends the aura loop and
      // leaves the Sight run to its own end. Native sends 4 only from unit_refresh, right before clif_spawn of the same id (unit.cpp:3977-3982).
      assert.deepEqual([real, ours.ended], [[], ['aura']], `declared deviation: ${rows.at(-1)}`);
    } else if (typeof why === 'number' && why >= 0 && why <= 4) assert.deepEqual(ours.ended, real, rows.at(-1));
    // Outside clr_type 0..4 (Native never sends it): Legacy matches no case, ends nothing; the lane refuses the frame and drops its whole table.
    else assert.deepEqual([real, ours.entities, ours.held], [[], 0, 0], rows.at(-1));
  }
  console.log(`VANISH-LEGACY-DIFF ${rows.join(' | ')}`);
});

test('the entry packet carries state after bodyState, which is why the st pose wins; NEWENTRY / MOVEENTRY carry no state (PacketStructure.js:4660-4687,4692,4754)', { skip: missing }, () => {
  const text = readFileSync(`${src}/Network/PacketStructure.js`, 'utf8');
  const fields = name => {
    const start = text.indexOf(`PACKET.ZC.${name} = function`);
    assert.notEqual(start, -1, name);
    return [...text.slice(start, text.indexOf('\n};', start)).matchAll(/this\.(\w+) = fp/g)].map(match => match[1]);
  };
  const stand = fields('NOTIFY_STANDENTRY');
  assert.ok(stand.indexOf('bodyState') < stand.indexOf('healthState'));
  assert.ok(stand.indexOf('healthState') < stand.indexOf('effectState'));
  assert.ok(stand.indexOf('effectState') < stand.indexOf('virtue'));
  assert.ok(stand.indexOf('virtue') < stand.indexOf('state'));
  for (const name of ['NOTIFY_NEWENTRY', 'NOTIFY_MOVEENTRY']) assert.equal(fields(name).includes('state'), false, name);
});

test('in x all 81 body pairs x st 0, 1, 2, known and new: pose, play, sound, color, attachments equal the real onEntitySpam + entity.set', { skip: missing }, () => {
  const bodies = [0, ...Object.values(legacy.StatusState.BodyState)];
  const w = world();
  let cases = 0;
  for (const st of [0, 1, 2]) {
    for (const to of bodies) {
      w.reset();
      w.step(entry(7, to, st));
      cases += 1;
      for (const from of bodies) {
        w.reset();
        w.step(entry(7, from, 0));
        const cues = w.step(entry(7, to, st));
        assert.deepEqual(cuePose(cues), [[['IDLE', 'DIE', 'SIT'][st], true]], 'Entity.js:316');
        cases += 1;
      }
    }
  }
  assert.equal(cases, 3 * (9 + 81));
  assert.deepEqual(w.differences(), {});
  assert.deepEqual(w.thrown, []);
});

test('opt x all 81 body pairs: the setAction list, attachments, play and color equal the real onEntityOptionChange', { skip: missing }, () => {
  const bodies = [0, ...Object.values(legacy.StatusState.BodyState)];
  const w = world();
  for (const from of bodies) for (const to of bodies) {
    w.reset();
    w.step(entry(7, 0, 0));
    w.step({ e: 'opt', id: 7, body: from, health: 0, effect: 0 });
    w.step({ e: 'opt', id: 7, body: to, health: 0, effect: 0 });
  }
  assert.deepEqual(w.differences(), {});
  assert.deepEqual(w.thrown, []);
});

test('opt x effect masks x camouflage / stealth / shadow x intravision (1,024 cases): sound, color, visibility, aura equal Legacy', { skip: missing }, () => {
  const { EffectState } = legacy.StatusState;
  const bits = ['SIGHT', 'HIDE', 'CLOAK', 'INVISIBLE', 'RUWACH', 'CHASEWALK'].map(name => EffectState[name]);
  const masks = Array.from({ length: 1 << bits.length }, (_, mask) => bits.reduce((sum, bit, index) => (mask & (1 << index) ? sum | bit : sum), 0));
  const w = world();
  let cases = 0;
  for (const mask of masks) for (let flags = 0; flags < 8; flags += 1) for (const seeing of [0, 1]) {
    cases += 1;
    w.reset();
    if (seeing) w.step({ e: 'sc', id: SELF, type: 184, on: 1 });
    w.step(entry(7, 0, 0, { lv: 99 }));
    [360, 379, 394].forEach((type, index) => { if (flags & (1 << index)) w.step({ e: 'sc', id: 7, type, on: 1, v1: 1 }); });
    w.step({ e: 'opt', id: 7, body: 0, health: 0, effect: mask });
  }
  assert.equal(cases, 1024);
  assert.deepEqual(w.differences(), {});
  assert.deepEqual(w.thrown, []);
});

test('sc state 0, 1, 2 and absent: guard, tint, status effects and intravision equal Legacy; state 2 counts as guarded (Entity.js:2971,2016; EntityState.js:91)', { skip: missing }, () => {
  const w = world();
  for (const type of [19, 58, 104, 86, 2, 31, 184, 722, 4, 133, 134, 95, 755, 360, 379, 394]) {
    for (const first of [0, 1, 2, undefined]) for (const second of [0, 1, 2, undefined]) {
      for (const id of [7, SELF]) {
        w.reset();
        w.step(entry(7, 0, 0));
        w.step({ e: 'sc', id, type, on: first, v1: 1 });
        w.step({ e: 'sc', id, type, on: second, v1: 1 });
      }
    }
  }
  assert.deepEqual(w.differences(), {});
  assert.deepEqual(w.thrown, []);
  w.reset();
  w.step(entry(7, 0, 0));
  w.step({ e: 'sc', id: 7, type: 19, on: 2 });
  assert.equal(w.host(7).isGuard, true, 'Legacy');
  assert.deepEqual(w.state(7).guards, [19], 'product');
});

test('act without dmg2 counts the left hand as 0 and plays the guard; amo 0 falls back to the attacker speed (Entity.js:620-627,706-709)', { skip: missing }, () => {
  const w = world();
  w.reset();
  w.step(entry(7, 0, 0));
  w.step({ e: 'sc', id: 7, type: 19, on: 1 });
  const hit = w.step({ e: 'act', s: ATTACKER, t: 7, amo: 500, dmo: 288, dmg: 0, div: 1, ty: 0 });
  assert.deepEqual(log.spams.filter(spam => spam.effectId === 336).length, 1, 'Legacy');
  assert.deepEqual(hit.filter(cue => cue.effectId === 336).map(cue => cue.delayMs), [500], 'product');
  w.step({ e: 'act', s: ATTACKER, t: 7, amo: 0, dmo: 288, dmg: 0, dmg2: 0, div: 1, ty: 0 });
  assert.equal(w.host(ATTACKER).attack_speed, 500, 'Legacy keeps the last value');
  assert.deepEqual(w.differences(), {});
});

// ---- the setters alone, every pair: what a transition does to the pose, in order, plus sounds, colors, attachments
const known = (extra = {}) => ({ ...initialState(), ...extra });
const of = (list, kind) => list.filter(cue => cue.kind === kind);
const run = (event, prev = known(), context = {}) => stateCues(event, prev, context);
const opt = (patch, prev, context) => run({ e: 'opt', at: 0, id: 7, body: 0, health: 0, effect: 0, ...patch }, prev, context);
const sc = (patch, prev, context) => run({ e: 'sc', at: 0, id: 7, type: 19, on: 1, ...patch }, prev, context);
const attachmentsAfter = (cues, before) => {
  const set = new Set(before);
  for (const cue of of(cues, 'attachment')) {
    if (cue.op === 'stop') set.delete(cue.key);
    else if (cue.draw) set.add(cue.key);
  }
  return set;
};
const legacyAssets = new Set(['status-curse', 'status-sleep', 'status-stun', 'emotion', '\xbe\xf3\xc0\xbd\xb6\xaf']);
const realSetters = () => {
  const poses = [];
  const attached = new Set();
  const host = { ACTION: new Proxy({}, { get: (_, name) => String(name) }), position: [0, 0], _job: 0, costume: 0, head: 0, job: 0,
    animation: { set play(value) { poses.push(['anim', value]); } },
    attachments: { add: item => { attached.add(item.uid); }, remove: uid => { attached.delete(uid); } },
    setAction: action => poses.push(['action', action.action, action.frame, action.repeat, action.play]) };
  legacy.initState.call(host);
  return { poses, Session, State: legacy.StatusState, attached, host, soundsOf: () => [...log.sounds].sort().join(), clear: () => { poses.length = 0; log.sounds.length = 0; },
    near: (a, b) => a.every((value, index) => Math.abs(value - b[index]) < 1e-5) };
};
const poseLog = cues => cues.flatMap(cue => (cue.kind === 'action' ? [['action', cue.action, cue.frame, cue.repeat, cue.play]] : cue.kind === 'animation' ? [['anim', cue.play]] : []));

test('opt.body / opt.health: all 72 body pairs and all 261,632 health pairs agree with the real Legacy setters (EntityState.js:193-363)', { skip: missing }, () => {
  const { poses, clear, State, attached, host, soundsOf, near } = realSetters();
  const assets = legacyAssets;
  const bad = { body: [], health: [] };
  const bodies = [0, ...Object.values(State.BodyState)];
  let bodyPairs = 0;
  for (const from of bodies) for (const to of bodies) {
    if (from === to) continue;
    bodyPairs += 1;
    host._bodyState = 0; attached.clear(); host.bodyState = from;
    const before = new Set(attached);
    clear();
    host.bodyState = to;
    const real = soundsOf();
    const realPose = [...poses];
    const first = opt({ body: from }, known(), { assets });
    const second = opt({ body: to }, first.state, { assets });
    if (!near(second.state.layers.body, [...host._bodyStateColor]) || of(second.cues, 'sound').map(cue => cue.file).sort().join() !== real
      || JSON.stringify(poseLog(second.cues)) !== JSON.stringify(realPose)
      || [...attachmentsAfter(second.cues, before)].sort().join() !== [...attached].sort().join()) bad.body.push([from, to]);
    // in runs the same setter inside entity.set: everything but the pose survives (Renderer/Entity/Entity.js:234,315-323)
    const viaIn = run({ e: 'in', id: 7, opt: 0, st: 0, body: to }, first.state, { assets });
    if (!near(viaIn.state.layers.body, [...host._bodyStateColor]) || of(viaIn.cues, 'sound').map(cue => cue.file).sort().join() !== real
      || [...attachmentsAfter(viaIn.cues, before)].sort().join() !== [...attached].sort().join()) bad.body.push(['in', from, to]);
  }
  const bits = Object.values(State.HealthState);
  const masks = Array.from({ length: 1 << bits.length }, (_, mask) => bits.reduce((sum, bit, index) => (mask & (1 << index) ? sum | bit : sum), 0));
  const attachedAt = value => new Set([value & State.HealthState.CURSE ? 'status-curse' : '', value & State.HealthState.SILENCE ? 'status-silence' : ''].filter(Boolean));
  let pairs = 0;
  for (const from of masks) {
    const start = opt({ health: from }, known(), { assets }).state;
    for (const to of masks) {
      if (from === to) continue;
      pairs += 1;
      host._healthState = from; attached.clear(); attachedAt(from).forEach(uid => attached.add(uid)); clear();
      host.healthState = to;
      const sounds = soundsOf();
      const after = [...attached].sort().join();
      for (const result of [opt({ health: to }, start, { assets }), run({ e: 'in', id: 7, opt: 0, st: 0, health: to }, start, { assets })]) {
        if (!near(result.state.layers.health, [...host._healthStateColor]) || of(result.cues, 'sound').map(cue => cue.file).sort().join() !== sounds
          || [...attachmentsAfter(result.cues, attachedAt(from))].sort().join() !== after) bad.health.push([from, to]);
      }
    }
  }
  assert.equal(bodyPairs, 72);
  assert.equal(pairs, 512 * 511);
  assert.deepEqual({ body: bad.body.slice(0, 5), health: bad.health.slice(0, 5) }, { body: [], health: [] });
});

test('opt.effect and in.opt: 64 masks x camouflage / stealth / shadow x intravision agree with the real effectState setter (EntityState.js:375-478)', { skip: missing }, () => {
  const { clear, State, host, soundsOf, near } = realSetters();
  const bits = ['SIGHT', 'HIDE', 'CLOAK', 'INVISIBLE', 'RUWACH', 'CHASEWALK'].map(name => State.EffectState[name]);
  const masks = Array.from({ length: 1 << bits.length }, (_, mask) => bits.reduce((sum, bit, index) => (mask & (1 << index) ? sum | bit : sum), 0));
  const bad = [];
  let cases = 0;
  for (const mask of masks) for (let flags = 0; flags < 8; flags += 1) for (const intravision of [false, true]) {
    cases += 1;
    const entity = { Camouflage: flags & 1, Stealthfield: (flags >> 1) & 1, Shadowform: (flags >> 2) & 1 };
    Object.assign(host, entity);
    Session.Entity = { intravision };
    clear();
    host.effectState = mask;
    const real = soundsOf();
    const prev = known({ flags: entity });
    for (const result of [opt({ effect: mask }, prev, { intravision }), run({ e: 'in', id: 7, opt: mask }, prev, { intravision })]) {
      if (!near(result.state.layers.effect, [...host._effectStateColor]) || result.state.visible !== host.isVisible() || of(result.cues, 'sound').map(cue => cue.file).sort().join() !== real) bad.push([mask, flags, intravision]);
    }
  }
  assert.equal(cases, 1024);
  assert.deepEqual(bad.slice(0, 5), []);
});

test('sc tint: all 131,072 masks of the 17 opt3 bits the statuses write, on and off, agree with the real toggleOpt3 and virtue setter (EntityState.js:91-185)', { skip: missing }, () => {
  const { host, near } = realSetters();
  const bits = [...new Set(Object.values(tables.virtue.statuses).map(item => item.bit))];
  const size = 1 << bits.length;
  assert.equal(size, 131072);
  const types = tables.sc.tint;
  const bad = [];
  for (let index = 0; index < size; index += 1) {
    const mask = bits.reduce((sum, bit, position) => (index & (1 << position) ? sum | bit : sum), 0);
    const type = types[index % types.length];
    for (const on of [1, 0]) {
      host.virtue = mask;
      const before = [...host._virtueColor];
      host.toggleOpt3(type, on);
      const result = sc({ type, on }, known({ virtue: mask, layers: { ...initialState().layers, virtue: before } }));
      if (result.state.virtue !== host.virtue || !near(result.state.layers.virtue, [...host._virtueColor])) bad.push([mask, type, on]);
    }
  }
  assert.deepEqual(bad.slice(0, 5), []);
});

// Declared deviations (REPORT): real Legacy is run so a pinned difference cannot drift away from what Legacy does.
test('declared deviation 9 (N4): Native in has no virtue, so a tint in the Legacy entry packet is not seen; a new entity stays white, a known one keeps its tint', { skip: missing }, () => {
  const w = world();
  w.reset();
  const buff = legacy.StatusState.OPT3.EXPLOSIONSPIRITS;
  legacy.onEntitySpam({ GID: 7, bodyState: 0, healthState: 0, effectState: 0, virtue: buff, state: 0, clevel: 1 });
  assert.deepEqual([...w.host(7)._virtueColor], [1, 0.75, 0.75, 1], 'Legacy (Entity.js:756)');
  assert.deepEqual(stateCues(entry(7, 0, 0), null, { tables }).state.layers.virtue, [1, 1, 1, 1], 'product: nothing in the event to read');
  const tinted = stateCues({ e: 'sc', id: 7, type: 86, on: 1 }, initialState(), { tables }).state;
  legacy.onEntitySpam({ GID: 7, bodyState: 0, healthState: 0, effectState: 0, virtue: 0, state: 0, clevel: 1 });
  assert.deepEqual([...w.host(7)._virtueColor], [1, 1, 1, 1], 'Legacy');
  assert.deepEqual(stateCues(entry(7, 0, 0), tinted, { tables }).state.layers.virtue, [1, 0.75, 0.75, 1], 'product');
});

test('declared deviation 3: a Sight bit already set by in is replayed by Legacy on the next opt with the same bit; the product plays nothing', { skip: missing }, () => {
  const w = world();
  w.reset();
  const sight = legacy.StatusState.EffectState.SIGHT;
  w.step(entry(7, 0, 0, { opt: sight }));
  const cues = w.step({ e: 'opt', id: 7, body: 0, health: 0, effect: sight });
  assert.equal(log.spams.filter(spam => spam.effectId === 22).length, 1, 'Legacy (Entity.js:2527)');
  assert.deepEqual(cues.filter(cue => cue.kind === 'effect'), [], 'product');
  assert.deepEqual(Object.keys(w.counts), ['declared-sight-ruwach:opt']);
});

test('declared deviation 10: a frozen entity arriving as NEWENTRY / MOVEENTRY (no state field) stays FREEZE2 in Legacy; Native sends st 0 (clif_sight.inc:244,258) and the product goes by st', { skip: missing }, () => {
  const w = world();
  w.reset();
  legacy.onEntitySpam({ GID: 7, bodyState: 2, healthState: 0, effectState: 0, clevel: 1 });
  assert.deepEqual(finalPose(w, 7), ['FREEZE2', false], 'Legacy');
  assert.deepEqual(cuePose(stateCues(entry(7, 2, 0), null, { tables, assets }).cues), [['IDLE', true]], 'product');
});

test(`random sequences (${SEQUENCES} x ${EVENTS} events of in, opt, sc, act, emo): no difference from Legacy except the declared Sight / Ruwach replay`, { skip: missing, timeout: 300000 }, t => {
  let seed = 12345;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const pick = list => list[rnd(list.length)];
  const { BodyState, HealthState, EffectState } = legacy.StatusState;
  const healthBits = Object.values(HealthState);
  const effectBits = ['SIGHT', 'HIDE', 'CLOAK', 'INVISIBLE', 'RUWACH', 'CHASEWALK'].map(name => EffectState[name]);
  const bodyValues = [0, 0, 0, ...Object.values(BodyState)];
  const subset = (bits, percent) => bits.reduce((sum, bit) => (rnd(100) < percent ? sum | bit : sum), 0);
  const entities = [7, 8];
  const excluded = new Set(Object.keys(shipped.sc.needsVal).map(Number));
  const types = [...new Set([...Object.keys(shipped.sc.names), ...Object.keys(shipped.sc.effects), ...Object.keys(shipped.virtue.statuses)].map(Number))].filter(type => !excluded.has(type));
  const hot = [19, 58, 104, 4, 133, 134, 95, 184, 360, 379, 394, 755, 722, 86, 2, 31, 160];
  const nextEvent = () => {
    const id = pick([...entities, entities[0], SELF]);
    switch (pick(['in', 'opt', 'opt', 'sc', 'sc', 'sc', 'act', 'act', 'emo'])) {
      case 'in': return { e: 'in', id: pick(entities), st: pick([0, 0, 0, 1, 2]), opt: subset(effectBits, 15), lv: pick([1, 98, 99, 120]), body: pick(bodyValues), health: subset(healthBits, 15) };
      case 'opt': return { e: 'opt', id, body: pick(bodyValues), health: subset(healthBits, 15), effect: subset(effectBits, 15) };
      case 'sc': return { e: 'sc', id, type: rnd(3) ? pick(hot) : pick(types), on: pick([0, 0, 1, 1, 1, 2, undefined]), v1: 1 };
      case 'act': return { e: 'act', s: pick([ATTACKER, ATTACKER, 7, 5]), t: pick([7, 8, SELF, 6]), amo: pick([0, 1, 300, 500, 900, 2000]), dmo: pick([0, 288]), dmg: pick([0, 0, 0, 5]), dmg2: pick([0, 0, 0, undefined, 5]), div: 1, ty: pick([0, 0, 0, 1, 4, 5, 6, 8, 9, 10, 11, 13]) };
      default: return { e: 'emo', id, emo: pick([0, 1, 9, 50, 999]) };
    }
  };
  const w = world();
  for (let run = 0; run < SEQUENCES; run += 1) {
    w.reset();
    for (let index = 0; index < EVENTS; index += 1) w.step(nextEvent());
  }
  t.diagnostic(`events ${JSON.stringify(w.seen)} counts ${JSON.stringify(w.counts)}`);
  assert.deepEqual(w.differences(), {});
  assert.deepEqual(w.thrown, []);
  // the run would prove nothing if a path were never taken
  for (const kind of ['in', 'opt', 'sc', 'act', 'emo']) assert.ok(w.seen[kind] > SEQUENCES, kind);
  assert.ok(w.seen.guardPlayed > 0, 'the guard effect played');
});

// N4 / N5 (G8L-211 odin-n45-web, M71 chain). Native in.virtue (clif_sight.inc:151) and mv.spd (:255) come from the original entry / unit_walking
// packets; at PACKETVER 20211103 those are 0x9fd / 0x9fe / 0x9ff (Native packets_struct.hpp:108,730-734; Legacy PacketRegister.js:746-748
// NOTIFY_MOVEENTRY11 / NEWENTRY11 / STANDENTRY11), read in PacketStructure.js:12749-12877 (speed :12753,12797,12840 readShort; virtue
// :12776,12819,12862 readLong; MOVEENTRY11 then moveStartTime :12766 and MoveData :12779) and both go through onEntitySpam
// (Engine/MapEngine/Entity.js:116-120; the v11 NEWENTRY11 / MOVEENTRY11 / STANDENTRY11 hooks :3009-3011) -> Entity.set: 'speed' :338-339 writes walk.speed,
// virtue falls to the declared-field write and the setter EntityState.js:597-601. sc goes through onEntityStatusChange -> toggleOpt3 (:2132; :91-105).
// Our side: odin-entities store (spd) and stateCues (virtue), fed the very same events. A host is created before its first in (same set() call
// as Legacy's new Entity() path, with EntityWalk.js:128's walk.speed 150): in always carries spd, so that default is never what is compared.
const OPT3_BITS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144];
function n45World(createEntityStore) {
  const store = createEntityStore();
  const states = new Map();
  const host = id => legacy.hosts.get(id);
  const kd = id => (id === 2 ? 'pc' : 'mob');
  legacy.hosts.clear(); active.clear();
  Session.Entity = null;
  const mismatches = [];
  // Legacy's walk.speed under declared deviation N5-a (a mv speed that is not a positive integer is not written here); Legacy itself must
  // still equal it until such a mv, and equal any speed it was just given.
  const speed = new Map(), deviated = new Set();
  const step = ev => {
    if (!host(ev.id) && ev.e !== 'in') {
      // Before the first in. Native never sends mv for an entity out of view (clif_sight.inc:253-258 makes it an in with w), and for Legacy
      // a MOVEENTRY of an unknown GID is itself the entry, so mv is not fed to Legacy: ours ignores it. sc: Legacy's onEntityStatusChange
      // finds no entity and returns; ours: the store ignores it and the stateCues caller drops an unknown id (as world() does).
      if (ev.e === 'sc') legacy.onEntityStatusChange({ AID: ev.id, index: ev.type, state: ev.on, val: [0, 0, 0], RemainMS: 0 });
      const cues = store.apply(ev);
      if (host(ev.id) || store.get(ev.id) || cues.length) mismatches.push({ ev, before: 'in', legacy: Boolean(host(ev.id)), ours: store.get(ev.id) ?? null });
      return { legacy: null, ours: null };
    }
    if (ev.e === 'in' || (ev.e === 'mv' && Number.isSafeInteger(ev.spd) && ev.spd > 0)) { speed.set(ev.id, ev.spd); deviated.delete(ev.id); }
    else if (ev.e === 'mv' && ev.spd !== undefined) deviated.add(ev.id);
    if (ev.e === 'in') {
      if (!host(ev.id)) legacy.hosts.set(ev.id, legacy.withSet(legacy.makeHost({ GID: ev.id, walk: { speed: 150 } })));
      legacy.onEntitySpam({ GID: ev.id, speed: ev.spd, effectState: ev.opt, ...(ev.virtue === undefined ? {} : { virtue: ev.virtue }), state: ev.st, clevel: ev.lv });
      store.apply({ e: 'in', at: ev.at, id: ev.id, kd: kd(ev.id), cls: kd(ev.id) === 'pc' ? 0 : 1002, x: 0, y: 0, dir: 0, st: ev.st, spd: ev.spd, opt: ev.opt, lv: ev.lv, src: 'sight', ...(ev.virtue === undefined ? {} : { virtue: ev.virtue }) });
      states.set(ev.id, stateCues(ev, states.get(ev.id) ?? null, { tables }).state);
    } else if (ev.e === 'mv') {
      legacy.onEntitySpam({ GID: ev.id, ...(ev.spd === undefined ? {} : { speed: ev.spd }), moveStartTime: ev.t0, MoveData: [ev.fx, ev.fy, ev.tx, ev.ty] });
      store.apply(ev);
    } else {
      legacy.onEntityStatusChange({ AID: ev.id, index: ev.type, state: ev.on, val: [0, 0, 0], RemainMS: 0 });
      store.apply(ev);
      states.set(ev.id, stateCues(ev, states.get(ev.id), { tables }).state);
    }
    const id = ev.id, legacyRow = [host(id).walk.speed, host(id).virtue, [...host(id)._virtueColor]];
    const ourRow = [store.get(id).spd, states.get(id).virtue, states.get(id).layers.virtue];
    const expected = [deviated.has(id) ? speed.get(id) : legacyRow[0], legacyRow[1], legacyRow[2]];
    if (!deviated.has(id) && legacyRow[0] !== speed.get(id)) mismatches.push({ ev, legacy: legacyRow, written: speed.get(id) });
    if (expected[0] !== ourRow[0] || expected[1] !== ourRow[1] || !near(expected[2], ourRow[2])) mismatches.push({ ev, legacy: legacyRow, ours: ourRow });
    return { legacy: legacyRow, ours: ourRow };
  };
  return { step, mismatches, host, store, states, deviated };
}

test('N4/N5 differential, table: every step of in / mv / sc leaves walk.speed and virtue (mask and tint) equal to the real Legacy handlers', { skip: missing }, async () => {
  const { createEntityStore } = await import('../ops/ro-stack/dashboard/odin-entities.js');
  const w = n45World(createEntityStore);
  const O = legacy.StatusState.OPT3;
  const rows = [ // [event, walk.speed, virtue] after the event: what Entity.js:337-339 and EntityState.js:91-105 do, as literals
    [{ e: 'in', at: 1000, id: 7, st: 0, spd: 200, opt: 0, lv: 1, virtue: O.EXPLOSIONSPIRITS | O.STEELBODY }, 200, 24],
    [{ e: 'mv', at: 1100, id: 7, fx: 0, fy: 0, tx: 3, ty: 0, t0: 1100, spd: 400 }, 400, 24],
    [{ e: 'mv', at: 1200, id: 7, fx: 1, fy: 0, tx: 3, ty: 0, t0: 1200 }, 400, 24],
    [{ e: 'sc', at: 1300, id: 7, type: 86, on: 0 }, 400, 16],
    [{ e: 'sc', at: 1300, id: 7, type: 107, on: 1 }, 400, 144],
    [{ e: 'mv', at: 1400, id: 7, fx: 3, fy: 0, tx: 0, ty: 0, t0: 1400, spd: 150 }, 150, 144],
    [{ e: 'in', at: 1500, id: 7, st: 0, spd: 150, opt: 0, lv: 1 }, 150, 144],
    [{ e: 'in', at: 1600, id: 7, st: 0, spd: 100, opt: 0, lv: 1, virtue: 0 }, 100, 0],
    [{ e: 'sc', at: 1700, id: 7, type: 87, on: 1 }, 100, 16],
    [{ e: 'sc', at: 1700, id: 7, type: 87, on: 0 }, 100, 0],
  ];
  for (const [ev, speed, virtue] of rows) {
    const { legacy: real, ours } = w.step(ev);
    assert.deepEqual([real[0], real[1]], [speed, virtue], `Legacy ${JSON.stringify(ev)}`);
    assert.deepEqual([ours[0], ours[1]], [speed, virtue], `ours ${JSON.stringify(ev)}`);
  }
  assert.deepEqual(w.mismatches, []);
});

test('N4/N5 differential, random: 400 sequences of in (virtue 0 / every bit / some / none, spd 0 too) / mv (spd 0, negative, 1.5, 1, valid or none) / sc, also before the first in, agree with Legacy at every step', { skip: missing, timeout: 300000 }, async t => {
  const { createEntityStore } = await import('../ops/ro-stack/dashboard/odin-entities.js');
  let seed = 4545;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const pick = list => list[rnd(list.length)];
  const tintTypes = Object.keys(shipped.virtue.statuses).map(Number);
  const others = [19, 4, 95, 160, 184, 360];
  const ALL = OPT3_BITS.reduce((sum, bit) => sum | bit, 0);
  const seen = { inVirtue: 0, inVirtueZero: 0, inVirtueAll: 0, inNoVirtue: 0, inSpdZero: 0, mvSpd: 0, mvSpdOne: 0, mvSpdZero: 0, mvSpdNegative: 0,
    mvSpdFraction: 0, mvNoSpd: 0, scTint: 0, scOther: 0, mvBeforeIn: 0, scBeforeIn: 0, speedChanged: 0, virtueChanged: 0 };
  const mvSpd = () => {
    const kind = pick(['mvNoSpd', 'mvSpdZero', 'mvSpdNegative', 'mvSpdFraction', 'mvSpdOne', 'mvSpd', 'mvSpd', 'mvSpd']);
    seen[kind]++;
    return { mvNoSpd: undefined, mvSpdZero: 0, mvSpdNegative: pick([-1, -32768]), mvSpdFraction: 1.5, mvSpdOne: 1, mvSpd: pick([60, 100, 133, 150, 200, 400, 800]) }[kind];
  };
  const mv = (id, at) => { const spd = mvSpd(); return { e: 'mv', at, id, fx: rnd(5), fy: rnd(5), tx: rnd(5), ty: rnd(5), t0: at, ...(spd === undefined ? {} : { spd }) }; };
  const sc = (id, at) => { const tint = rnd(4) !== 0; seen[tint ? 'scTint' : 'scOther']++; return { e: 'sc', at, id, type: tint ? pick(tintTypes) : pick(others), on: pick([0, 1]) }; };
  let mismatches = 0, steps = 0;
  for (let run = 0; run < 400; run++) {
    const w = n45World(createEntityStore);
    const entered = [];
    for (let index = 0, at = 1000; index < 40; index++, at += 50) {
      const id = pick([2, 7, 8]);
      let ev;
      if (!entered.includes(id) && rnd(4) === 0) {
        ev = rnd(10) < 5 ? mv(id, at) : sc(id, at);
        seen[ev.e === 'mv' ? 'mvBeforeIn' : 'scBeforeIn']++;
      } else if (!entered.includes(id) || rnd(5) === 0) {
        const kind = pick(['inNoVirtue', 'inVirtueZero', 'inVirtueAll', 'inVirtue', 'inVirtue', 'inVirtue']);
        seen[kind]++;
        const virtue = { inNoVirtue: undefined, inVirtueZero: 0, inVirtueAll: ALL }[kind] ?? OPT3_BITS.reduce((sum, bit) => (rnd(8) === 0 ? sum | bit : sum), 0);
        const spd = pick([0, 1, 75, 100, 150, 200, 400, 1000]);
        if (spd === 0) seen.inSpdZero++;
        ev = { e: 'in', at, id, st: pick([0, 0, 1, 2]), spd, opt: 0, lv: 1, ...(virtue === undefined ? {} : { virtue }) };
        if (!entered.includes(id)) entered.push(id);
      } else ev = rnd(2) ? mv(id, at) : sc(id, at);
      const before = w.host(id) ? [w.host(id).walk.speed, w.host(id).virtue] : null;
      const { legacy: real } = w.step(ev);
      if (before && before[0] !== real[0]) seen.speedChanged++;
      if (before && before[1] !== real[1]) seen.virtueChanged++;
      steps++;
    }
    mismatches += w.mismatches.length;
    if (w.mismatches.length) t.diagnostic(`run ${run}: ${JSON.stringify(w.mismatches.slice(0, 2))}`);
  }
  t.diagnostic(`N45 steps ${steps} seen ${JSON.stringify(seen)}`);
  assert.equal(mismatches, 0);
  for (const [kind, count] of Object.entries(seen)) assert.ok(count > 100, `${kind} ${count}`);
});

test('N4 differential through the full S16 world: random in carrying virtue plus sc, every layer, sound, attachment and pose still equals Legacy', { skip: missing, timeout: 300000 }, () => {
  let seed = 271;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const pick = list => list[rnd(list.length)];
  const tintTypes = Object.keys(shipped.virtue.statuses).map(Number);
  const w = world();
  let withVirtue = 0;
  for (let run = 0; run < 150; run++) {
    w.reset();
    for (let index = 0; index < 30; index++) {
      if (rnd(3) === 0) {
        const virtue = rnd(5) === 0 ? undefined : OPT3_BITS.reduce((sum, bit) => (rnd(6) === 0 ? sum | bit : sum), 0);
        if (virtue !== undefined) withVirtue++;
        w.step({ e: 'in', id: pick([7, 8]), st: pick([0, 0, 1, 2]), opt: 0, lv: pick([1, 99]), body: 0, health: 0, ...(virtue === undefined ? {} : { virtue }) });
      } else w.step({ e: 'sc', id: pick([7, 8, SELF]), type: pick(tintTypes), on: pick([0, 1, 1]) });
    }
  }
  assert.ok(withVirtue > 500, String(withVirtue));
  assert.deepEqual(w.differences(), {});
  assert.deepEqual(w.thrown, []);
});

test('declared deviation N5-a: a mv speed that is not a positive integer is ignored here (stricter than in, which rejects only a negative spd); Legacy writes whatever the short says', { skip: missing }, async () => {
  const { createEntityStore } = await import('../ops/ro-stack/dashboard/odin-entities.js');
  for (const spd of [0, -1, -32768]) {
    const w = n45World(createEntityStore);
    w.step({ e: 'in', at: 1000, id: 7, st: 0, spd: 200, opt: 0, lv: 1 });
    const { legacy: real, ours } = w.step({ e: 'mv', at: 1100, id: 7, fx: 0, fy: 0, tx: 3, ty: 0, t0: 1100, spd });
    assert.deepEqual([real[0], ours[0]], [spd, 200], String(spd));
  }
});
