// G8L-211 P1 test oracle: roBrowserLegacy 00018f7's REAL entity code, run from the pinned verbatim fixture (scripts/fixtures/rbl-entity-00018f7,
// every blob checked), never from the vendor copy under test. Whole files (EntityWalk, EntityAction, EntityAnimations, PathFinding) run as
// modules with their imports bound; Entity.set / lookTo / the prototype fields, EntityRender calcAnimation and the MapEngine handlers
// (onEntitySpam, onEntityStopMove, onEntityAction, onEntityWillBeHitSub, onEntityUseSkill, onEntityUseSkillToAttack, Main.js onPlayerMove) are their function text
// taken from the file, as scripts/test-g211-odin-state-cues-legacy.mjs:31-117 does. Stubs are leaves only (GL, UI, sound, effects).
// Lesson M71: the comparison starts at Legacy's packet handler, not at a helper of ours.
import { compileFunction } from 'node:vm';
import { readFixture } from '../gen-rbl-entity-vendor.mjs';

const ORIGIN = performance.timeOrigin;
const IMPORT = /^import\s+(\w+)\s+from\s+'[^']+';?\s*$/gm;
function moduleOf(text, bindings) {
  const body = text.replace(IMPORT, '').replace(/^export default\s+/m, 'return ');
  const keys = Object.keys(bindings);
  return compileFunction(body, keys)(...keys.map(key => bindings[key]));
}
const fnText = (text, name) => {
  const start = text.indexOf(`\nfunction ${name}(`);
  if (start < 0) throw new Error(`Legacy function not found: ${name}`);
  return text.slice(start + 1, text.indexOf('\n}\n', start) + 2);
};
const methodText = (text, header) => {
  const start = text.indexOf(`\n\t${header} {`);
  if (start < 0) throw new Error(`Legacy method not found: ${header}`);
  return text.slice(start + header.length + 2, text.indexOf('\n\t}\n', start) + 3);
};

// One Legacy world: its own clock, EntityManager, Session and timers. gat: what PathFinding.setGat takes (all walkable 512x512 by default).
export function createLegacyWorld({ gat = null } = {}) {
  const { text } = readFixture();
  const clock = { local: ORIGIN, server: 0 };
  class LegacyDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.local])); }
    static now() { return clock.local; }
  }
  const Renderer = { get tick() { return clock.local; } };
  const Session = { get serverTick() { return clock.server; }, Entity: null, AdminList: [], pet: { friendly: 0 } }; // no pet: Entity.js:1617-1631 pet talk is a leaf
  const TYPE = { NONE: 1, WALKABLE: 2, WATER: 4, SNIPABLE: 8 };
  const Altitude = { TYPE, getCellHeight: () => 0 };
  const StatusState = { EffectState: {} };
  const PathFinding = moduleOf(text['Utils/PathFinding.js'], {});
  PathFinding.setGat(gat ?? { width: 512, height: 512, cells: new Uint8Array(512 * 512).fill(TYPE.WALKABLE | TYPE.SNIPABLE), types: TYPE });
  const dbKnown = { getWeaponAction: () => 0, getAttackSlice: () => null, getWeaponSound: () => null, isDualWeapon: () => false,
    getPCAttackMotion: () => 6, isBow: () => false, getWeaponType: () => 0, isHunter: () => false };
  // Anything else DBManager answers (messages, names) is a leaf.
  const DB = new Proxy(dbKnown, { get: (known, key) => key in known ? known[key] : () => universalRef.value });
  const universalRef = { value: null };
  const initWalk = moduleOf(text['Renderer/Entity/EntityWalk.js'], { PathFinding, Altitude, Session, StatusState, Date: LegacyDate });
  const initAction = moduleOf(text['Renderer/Entity/EntityAction.js'], { DB, Date: LegacyDate });
  const initAnimations = moduleOf(text['Renderer/Entity/EntityAnimations.js'], { Renderer });

  const universal = new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : universal),
    apply: () => universal, construct: () => universal, has: () => false, set: () => true,
  });
  universalRef.value = universal;
  const hosts = new Map(), timers = [];
  const EntityManager = { get: id => hosts.get(id) ?? null, add: entity => { hosts.set(entity.GID, entity); }, remove() {}, getLife: () => null,
    pendingTransformations: {}, getFocusEntity: () => null, removeGID: id => { hosts.delete(id); } };
  const scopeVars = { EntityManager, Session, Renderer, Altitude, StatusState, DB, Date: LegacyDate, Client: { loadFile() {} },
    JobId: { KAGEROU: 4211, OBORO: 4212, KAGEROU_B: 4223, OBORO_B: 4224 },
    // Core/Events.js setTimeout: kept, run by the test at Renderer.tick + delay.
    Events: { setTimeout: (fn, delay) => { timers.push({ at: clock.local + delay, fn }); return timers.length; }, clearTimeout() {} },
    setTimeout: () => 0, clearTimeout: () => 0, console: { warn() {}, trace() {}, log() {}, error() {} } };
  const scope = new Proxy({}, {
    has: () => true,
    get(_, key) { if (key === Symbol.unscopables) return undefined; if (key in scopeVars) return scopeVars[key]; if (key in globalThis && key !== 'name' && key !== 'status') return globalThis[key]; return universal; },
    set(_, key, value) { scopeVars[key] = value; return true; },
  });
  const bind = fn => new Function('__scope', `with (__scope) { return (${fn}); }`)(scope);
  const engine = text['Engine/MapEngine/Entity.js'], render = text['Renderer/Entity/EntityRender.js'], entityText = text['Renderer/Entity/Entity.js'];
  for (const line of engine.split('\n').filter(line => /^const (C_MULTIHIT_DELAY|C_DEATH_SYNC_OFFSET|AVG_ATTACK_SPEED|AVG_ATTACKED_SPEED|MAX_ATTACKMT) =/.test(line))) {
    const [, name, expr] = /^const (\w+) = ([^;]+);/.exec(line);
    scopeVars[name] = bind(expr);
  }
  for (const line of render.split('\n').filter(line => /^const WALK_(STEP_SIZE|DIST_TO_MOTION) =/.test(line))) {
    const [, name, expr] = /^const (\w+) = ([^;]+);/.exec(line);
    scopeVars[name] = bind(expr);
  }

  function LegacyEntity() {
    this.position = new Float32Array(3);
    this.sound = { free() {}, freeOnAnimationEnd() {} };
    this.files = { shadow: { spr: null, act: null } };
    this.life = { hp: -1, hp_max: -1, update() {}, clean() {} };
    for (const mixin of ['display', 'attachments', 'cast', 'emblem', 'dialog', 'room', 'aura', 'dropEffect']) this[mixin] = universal; // GL / UI mixins: leaves
    initAction.call(this);
    initWalk.call(this);
    initAnimations.call(this);
  }
  for (const match of entityText.matchAll(/static (TYPE_\w+) = (-?\d+);/g)) LegacyEntity[match[1]] = Number(match[2]);
  const vtStart = entityText.indexOf('static VT = {');
  LegacyEntity.VT = Object.fromEntries([...entityText.slice(vtStart, entityText.indexOf('};', vtStart)).matchAll(/(\w+):\s*(\d+)/g)].map(m => [m[1], Number(m[2])]));
  scopeVars.Entity = LegacyEntity;
  scopeVars.entityAction = initAction;
  const fields = entityText.slice(entityText.indexOf('Entity.prototype.objecttype = '), entityText.indexOf('/**\n * Export'));
  bind(`function () {\n${fields}\n}`)();
  Object.defineProperty(LegacyEntity.prototype, 'job', { get() { return this._job; }, set(value) { this._job = value; }, configurable: true });
  LegacyEntity.prototype.set = bind(`function (unit) ${methodText(entityText, 'set(unit)')}`);
  LegacyEntity.prototype.lookTo = bind(`function (to_x, to_y) ${methodText(entityText, 'lookTo(to_x, to_y)')}`);
  for (const name of ['getAnimationDelay', 'calcAnimation']) scopeVars[name] = bind(fnText(render, name));
  for (const name of ['bowAttackTiming', 'onEntityWillBeHitSub']) if (engine.includes(`\nfunction ${name}(`)) scopeVars[name] = bind(fnText(engine, name));
  const handlers = Object.fromEntries(['onEntitySpam', 'onEntityStopMove', 'onEntityJump', 'onEntityAction', 'onEntityUseSkill', 'onEntityUseSkillToAttack'].map(name => [name, bind(fnText(engine, name))]));
  handlers.onPlayerMove = bind(fnText(text['Engine/MapEngine/Main.js'], 'onPlayerMove'));

  return {
    Entity: LegacyEntity, EntityManager, Session, PathFinding, handlers, calcAnimation: scopeVars.calcAnimation, hosts,
    // Legacy's local clock as this project's page clock t (epoch = timeOrigin + t), and serverTick.
    setClock(local, server) { clock.local = ORIGIN + local; if (Number.isFinite(server)) clock.server = server; },
    now: () => clock.local,
    // Events.setTimeout callbacks due by the current clock, in order (the hurt of onEntityWillBeHitSub).
    runTimers() { timers.sort((a, b) => a.at - b.at); while (timers.length && timers[0].at <= clock.local) timers.shift().fn(); },
    timers,
    // EntityRender.js:117,120,350-352: one frame of one entity.
    frame(entity) {
      entity.animations.process();
      entity.walkProcess();
      if (entity.animation.save && entity.animation.delay < clock.local) entity.setAction(entity.animation.save);
    },
    act: (frames, delay) => ({ animations: { length: frames }, delay }),
  };
}
