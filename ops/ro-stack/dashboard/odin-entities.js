// Deterministic sight presentation state. G8L-211 P1 (PLAN g211-odin-port-design §0): every sight entity is one roBrowserLegacy Entity
// (vendor/robrowser-legacy, 00018f7): set / walkTo / walkProcess / setAction / lookTo / calcAnimation are Legacy's own code. This file only
// routes sight events to Legacy's handlers (PLAN §1.1) and keeps what Legacy keeps outside the entity (vanish timing, cues).
// Time is supplied by the caller; no DOM, SQL or timers.
import { expandAttackAct } from './combat-timeline.mjs';
import initWalk from './vendor/robrowser-legacy/Renderer/Entity/EntityWalk.js';
import initAction from './vendor/robrowser-legacy/Renderer/Entity/EntityAction.js';
import initAnimations from './vendor/robrowser-legacy/Renderer/Entity/EntityAnimations.js';
import { EntityStatics, set, lookTo, declareFields, calcAnimation, onPlayerMove, onEntitySpam, onEntityStopMove, onEntityJump,
  attackLook, attackAction, hurtAction } from './vendor/robrowser-legacy/excerpts.js';
import { bindEntity, withStore, withServerStart, setClock, setLocalClock, clockNow, Renderer, setActView, pathStats,
  NO_SOUND, NO_FILES } from './odin-rbl-adapter.mjs';

// Legacy Renderer/Entity/Entity.js:184-224 constructor, with the mixins this port has (PLAN §3.2): action, walk, animations. GL, UI and
// sound mixins are leaves (adapter NO_SOUND / NO_FILES, a life with no bar). set() and lookTo() are Legacy's (excerpts, V2).
export class OdinEntity extends EntityStatics {
  constructor() {
    super();
    this.position = new Float32Array(3); // vec3.create()
    this.sound = NO_SOUND;
    this.files = NO_FILES;
    this.life = { hp: -1, hp_max: -1 };
    initAction.call(this);
    initWalk.call(this);
    initAnimations.call(this);
  }
  // EntityView.js job setter: here only the value (bodies are this project's manifests).
  get job() { return this._job; }
  set job(value) { this._job = value; }
  // Compatibility name of the facing for the drawers that predate the port (odin-sight-view drawBody).
  get dir() { return this.direction; }
  // Legacy's attack on screen (MapEngine/Entity.js:695-700, :848-885) at the cue's local time t. A cue carries attackMT (until) and the
  // right hand's animSpeed (combat-timeline expandAttackAct); the left hand turns at attackMT + delayTime, which the cue has as one sum.
  odinAttack(target, cue) {
    setLocalClock(cue.t);
    // Legacy gets 0x88 STOPMOVE before 0x8a ACT, so lookTo sees the snapped cell. Sight's stop may reach us after this cue: keep the
    // facing from before the turn to redo it then (odinRelook).
    this.odinLook = { t: cue.t, target, direction: this.direction, headDir: this.headDir };
    attackLook(this, target);
    const left = cue.hand === 'left';
    attackAction(this, { leftDamage: left ? 1 : 0, attackMT: Number(cue.until) || 0 }, Number(cue.speed) || 0, 0);
  }
  // A stop that happened at or before the last attack's time came late (sight and combat are two pushes): Legacy turned from its cell, so
  // turn again from the old facing now that the entity stands on it. Only the same entity's last attack, and not once it has moved on.
  odinRelook(stopAt) {
    const look = this.odinLook;
    this.odinLook = null;
    if (!look || stopAt > look.t || !look.target || this.action === this.ACTION.WALK) return;
    this.direction = look.direction;
    this.headDir = look.headDir;
    attackLook(this, look.target);
  }
  // What DB.getWeaponAction / getAttackSlice answer for this entity (odin-rbl-adapter DB): its look's row of the generated WeaponAction /
  // AttackSlice tables, { attack: 0 | 1 | 2, slice: { frame, length } | null, skill: ACTION }. Legacy keeps the weapon view id there.
  armSwing(swing) { this.weapon = swing; }
  // Our skill cue is ZC_NOTIFY_SKILL, onEntityUseSkillToAttack:1547-1741, which does not turn the caster (the cast turn, onEntityCastSkill
  // :1848-1861, is S15-B / P3). Until P3 vendors DB/Skills/SkillAction.js, an armed
  // entity plays the default skill action as before the port (makeGenericSkillAction :39-57 via MapEngine/Entity.js:1600-1612: the look's
  // SKILL / Monk IDLE / Doram ATTACK2, IDLE after max(attackMT, 400), attackMT at most 9999), through Legacy's setAction.
  odinSkill(target, cue) {
    setLocalClock(cue.t);
    const action = this.weapon?.skill;
    if (action === undefined || this.action === this.ACTION.DIE || this.action === this.ACTION.SIT) return;
    const hold = Math.max(Math.min(9999, Number(cue.facts?.amo) || 0), 400);
    this.setAction({ action, frame: 0, repeat: false, play: true,
      next: { delay: Renderer.tick + hold, action: this.ACTION.IDLE, frame: 0, repeat: true, play: true, next: false } });
  }
  // onEntityWillBeHitSub impendingAttack (:2817-2834), at the hurt cue combat-timeline already placed; attackedMT is the cue's next.
  odinHurt(cue) {
    setLocalClock(cue.t);
    hurtAction(this, { attackedMT: Number(cue.next) || 0 });
  }
  // The frame of one layer (EntityRender.js:796-800 calcAnimation) for an asset that is not an ACT: its frame count and delay of this action.
  odinFrame(frames, delayMs, type, t) {
    setLocalClock(t);
    return calcAnimation(this, setActView(frames, delayMs), type, clockNow() - this.animation.tick);
  }
}
declareFields(OdinEntity);
OdinEntity.prototype.set = set;
OdinEntity.prototype.lookTo = lookTo;
bindEntity(OdinEntity, initAction);

// Required final-packet fields: sight-contract §6.2. The relay remains opaque.
const fields = {
  in: ['id', 'cls', 'x', 'y', 'dir', 'st', 'spd', 'opt', 'lv'],
  out: ['id', 'why'], mv: ['id', 'fx', 'fy', 'tx', 'ty', 't0'], stop: ['id', 'x', 'y'], slide: ['id', 'x', 'y'],
  act: ['s', 't', 'amo', 'dmo', 'dmg', 'dmg2', 'div', 'ty'],
  skl: ['s', 't', 'sk', 'lv', 'amo', 'dmo', 'dmg', 'div', 'ty'],
  hp: ['id', 'hp', 'mhp'], look: ['id'], cast: ['s', 't', 'x', 'y', 'sk', 'ms', 'el'],
  cancel: ['id'], use: ['s', 't', 'sk', 'val', 'ok'], gnd: ['s', 'sk', 'lv', 'x', 'y'],
  unit: ['id', 'x', 'y', 'kind', 'src'], unitdel: ['id'], opt: ['id', 'body', 'health', 'effect'],
  sc: ['id', 'type', 'on'], fx: ['id', 'ef'], emo: ['id', 'emo'], rec: ['kind', 'amt'],
  misc: ['id', 'ty'], mvp: ['id'], hat: ['id', 'on'],
  item: ['id', 'nid', 'idf', 'x', 'y', 'sx', 'sy', 'n'], itemdel: ['id'], // G8L-211 H3 floor items
  petact: ['id', 'v'], petstate: ['id', 'ty', 'v'], // G8L-211 M1: ZC_PET_ACT, ZC_CHANGESTATE_PET (accessory 3 / performance 4)
  force: ['id', 'ms', 'x', 'y'], // 天氣把人推開、沖倒：只給畫面演（odin-nature-body.mjs），位置照 slide 走
};
// sight's in.kd (G8L-211 H4 npc, M1 the companions: display only).
const KINDS = ['pc', 'mob', 'npc', 'pet', 'hom', 'mer', 'elem'];
const tuple = value => Array.isArray(value) && value.length === 12 && value.every(Number.isSafeInteger);
function validate(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return 'invalid_event';
  if (typeof event.e !== 'string' || !Object.hasOwn(fields, event.e)) return 'unknown_event';
  if (!Number.isFinite(event.at) || !fields[event.e].every(key => Number.isSafeInteger(event[key]))) return 'invalid_fields';
  if (event.id !== undefined && event.id <= 0) return 'invalid_id';
  if (event.e === 'look' && !tuple(event.look)) return 'invalid_look';
  if (event.e === 'in') {
    if (!KINDS.includes(event.kd) || !['spawn', 'sight'].includes(event.src) ||
        event.spd < 0 || event.st < 0 || event.st > 2 || event.dir < 0 || event.dir > 7) return 'invalid_in';
    if ((event.look !== undefined && !tuple(event.look)) ||
        (event.nm !== undefined && typeof event.nm !== 'string') ||
        ['hp', 'mhp'].some(key => event[key] !== undefined && !Number.isSafeInteger(event[key]))) return 'invalid_in';
    if (event.w !== undefined && (!event.w || !['tx', 'ty', 't0'].every(key => Number.isFinite(event.w[key])))) return 'invalid_walk';
  }
  if (event.e === 'out' && (event.why < 0 || event.why > 4)) return 'invalid_out';
  // Native clif_sight.inc `hat`: on 0|1, ids = the 1..128 uint16 hat effect ids of one ZC_HAT_EFFECT (0x0A3B); the entity keeps nothing, Legacy holds the effects.
  if (event.e === 'hat' && (![0, 1].includes(event.on) || !Array.isArray(event.ids) || event.ids.length < 1 || event.ids.length > 128 ||
      !event.ids.every(id => Number.isSafeInteger(id) && id > 0 && id < 65536))) return 'invalid_hat';
  // G8L-211 H3: src fall (a landing, with its optional drop effect eff / mode) or sight (already on the ground), clif_sight.inc item_entry.
  if (event.e === 'item' && (!['fall', 'sight'].includes(event.src) ||
      ['eff', 'mode'].some(key => event[key] !== undefined && !Number.isSafeInteger(event[key])))) return 'invalid_item';
  if (event.e === 'sc' && (![0, 1].includes(event.on) || (event.ms !== undefined && !Number.isFinite(event.ms)))) return 'invalid_status';
  if (event.e === 'petstate' && ![3, 4].includes(event.ty)) return 'invalid_petstate'; // clif_sight.inc sends only the drawn kinds
  return null;
}
// rAthena clif.cpp:5244,6059: int16 div (positive maximum 32767), not a 32-hit cap.
// Web independently bounds allocations to 4096 cues, even for direct store users.
function cueBudget(event) {
  if (event.e !== 'act' && event.e !== 'skl') return 0;
  if (event.div < -32768 || event.div > 32767) return Infinity;
  if (event.e === 'skl') return 1 + 2 * Math.max(0, event.div);
  const hands = event.dmg2 ? 2 : 1;
  const hits = [0, 4, 10].includes(event.ty) ? hands : 3;
  return 1 + hands * Math.max(1, event.div) + hits;
}
const clamp = value => Math.max(0, Math.min(1, value));
// Entity.TYPE_* (Renderer/Entity/Entity.js:102-124) of sight's kinds (G8L-211 H4: npc; M1: pet 7, hom 8, mer 9, elem 10; display only).
const objecttype = kd => ({ pc: OdinEntity.TYPE_PC, npc: OdinEntity.TYPE_NPC, pet: OdinEntity.TYPE_PET, hom: OdinEntity.TYPE_HOM,
  mer: OdinEntity.TYPE_MERC, elem: OdinEntity.TYPE_ELEM })[kd] ?? OdinEntity.TYPE_MOB;
// rAthena's speed (Native in.spd / mv.spd): a walking packet writes walk.speed before MoveData (Entity.js:338-341, PacketStructure.js:12753);
// one that is not a positive integer is left out, so the speed so far stays (declared deviation N5-a).
const speedOf = spd => Number.isSafeInteger(spd) && spd > 0 ? spd : undefined;
// The packet Legacy's onEntitySpam reads, keys in PacketStructure.js:12749-12877 order (set() runs them in Object.keys order: objecttype
// before everything, speed before MoveData). Native pushes no headDir: the key is absent. speed: in.spd as it is, an mv.spd through speedOf.
function spamPacket(kd, cls, event, speed, walking, fx, fy, tx, ty, t0) {
  const pkt = { objecttype: objecttype(kd), GID: event.id };
  if (speed !== undefined) pkt.speed = speed;
  pkt.job = cls;
  if (walking) { pkt.moveStartTime = t0; pkt.MoveData = [fx, fy, tx, ty]; }
  else { pkt.PosDir = [event.x, event.y, event.dir]; pkt.state = event.st; }
  return pkt;
}
// A walk packet is applied from the server's start (withServerStart): Native already walked from there. Plain functions: no closure per walk.
const ownWalk = pkt => withServerStart(pkt.MoveData[0], pkt.MoveData[1], onPlayerMove, pkt);
const otherWalk = pkt => withServerStart(pkt.MoveData[0], pkt.MoveData[1], onEntitySpam, pkt);

// cells (optional, 中控補充 A): the map-cells loader (odin-map-cells.mjs createOdinMapCells) the open eye owns; without it every cell walks.
export function createEntityStore({ cells = null } = {}) {
  // active is also Legacy's EntityManager for the vendor code (onEntitySpam get / add, onEntityStopMove get).
  const active = new Map(), retired = new Set(), units = new Map();
  const diagnostics = { rejected: 0, lastReason: null };
  function reject(reason) { diagnostics.rejected++; diagnostics.lastReason = reason; }
  let map = null, selfId = null, recovery = null;
  // local - server: the caller's frame clock against sight's at (rift-core advance). A store on its own runs both on at.
  let offset = 0, steppedAt = null;
  // The at of the frame being played (setTime): its events are applied before it is drawn, so it is ahead of steppedAt, the last one drawn.
  let frameAt = -Infinity;
  const gat = cells ? () => cells.gat() : null;
  const legacy = (fn, pkt) => withStore(active, active.get(selfId) ?? null, gat, fn, pkt);
  function reset() {
    active.clear(); retired.clear(); units.clear();
    map = null; selfId = null; recovery = null; steppedAt = null; list = [];
    frameAt = -Infinity; // the cleared picture's frame is not one a passed mv arrives at; setTime names the next
  }
  const at2local = at => at + offset;
  // An event plays at its own at: Legacy's packet arrives at Date.now() with serverTick at that moment (computeWalkStartTick).
  const playAt = at => setClock(at2local(at), at);
  function enter(event) {
    let entity = active.get(event.id);
    // A new kind or class on the same id is a new body (this project's identity rule: the drawers key their state on the object).
    if (entity && (entity.kd !== event.kd || entity.cls !== event.cls)) active.delete(event.id);
    // A resurrected/reappearing PC must not leave an immortal old corpse.
    if (!active.has(event.id)) for (const old of retired) if (old.id === event.id && old.kd === 'pc') retired.delete(old);
    playAt(event.at);
    const pkt = event.w ? spamPacket(event.kd, event.cls, event, event.spd, true, event.x, event.y, event.w.tx, event.w.ty, event.w.t0) :
      spamPacket(event.kd, event.cls, event, event.spd, false);
    legacy(event.w ? otherWalk : onEntitySpam, pkt);
    entity = active.get(event.id);
    entity.statuses ??= new Map();
    // The in's own record (sight-contract §6.2: id, kd, cls, st, spd, opt, lv, src, at; nm, hp, mhp when sent), each by name: no other key
    // of the event reaches the entity (not __proto__, not constructor), and a store by name keeps it a fast object as Legacy's is.
    entity.id = event.id; entity.kd = event.kd; entity.cls = event.cls; entity.st = event.st; entity.spd = event.spd; entity.opt = event.opt;
    entity.lv = event.lv; entity.src = event.src; entity.at = event.at;
    if (event.nm !== undefined) entity.nm = event.nm;
    if (event.hp !== undefined) entity.hp = event.hp;
    if (event.mhp !== undefined) entity.mhp = event.mhp;
    entity.look = event.look ? [...event.look] : entity.look;
    entity.walkFrom = event.w ? event.at : null;
    return entity;
  }
  function base(frame) {
    const reason = validate({ ...frame?.self, e: 'in', at: frame?.ts });
    if (reason) { reject(reason); return false; }
    reset();
    map = frame.map; selfId = frame.self.id;
    enter({ ...frame.self, at: frame.ts });
  }
  // Own walk: 0x87 NOTIFY_PLAYERMOVE -> Main.js:44-54 onPlayerMove; Native's mv.spd is the SPEED status Main.js:227-228 writes.
  // Another's: 0x9fd MOVEENTRY11 -> onEntitySpam -> set() (PacketRegister.js:746, PLAN §1.1).
  function move(entity, event) {
    playAt(event.at);
    entity.walkFrom = event.at;
    const speed = speedOf(event.spd);
    if (speed !== undefined) entity.spd = speed; // the sight record's speed is the one walk.speed now has
    // A mv the picture has already passed (its at is before the last drawn frame) is Legacy's late packet, on a route or standing: it
    // arrives now, at this frame's clocks, not back at its own at. walkTo then goes on from the last drawn position
    // (EntityWalk.js:337-338) and its own fast-forward cap holds (computeWalkStartTick :89-110 on serverTick - moveStartTime,
    // maxFastForward :445-449).
    if (steppedAt !== null && event.at < steppedAt) playAt(Math.max(steppedAt, frameAt));
    if (entity.id === selfId) {
      if (speed !== undefined) entity.walk.speed = speed;
      legacy(ownWalk, { MoveData: [event.fx, event.fy, event.tx, event.ty], moveStartTime: event.t0 });
    } else legacy(otherWalk, spamPacket(entity.kd, entity.cls, event, speed, true, event.fx, event.fy, event.tx, event.ty, event.t0));
  }
  function vanish(entity, event) {
    active.delete(event.id);
    if (event.why > 1) return;
    entity.out = event.why;
    if (event.why === 0) {
      entity.fadeAt = event.at;
      entity.removeAt = event.at + 1000;
    } else {
      // RBL delays only non-PC deaths with a future damaging last-hit tick.
      entity.deathAt = entity.kd !== 'pc' && entity.deathSyncAt > event.at ? entity.deathSyncAt + 200 : event.at;
      entity.removeAt = entity.kd === 'pc' ? Infinity : entity.deathAt + 5000;
    }
    retired.add(entity);
  }
  function combat(event) {
    const required = cueBudget(event);
    if (required > 4096) { reject(Number.isFinite(required) ? 'expansion_budget' : 'attack_div'); return []; }
    const source = active.get(event.s), target = active.get(event.t);
    if (!source) return [];
    const plan = expandAttackAct({ ...event, sk: source.kd, tk: target?.kd,
      skl: event.e === 'skl' ? event.sk : 0, dmg2: event.dmg2 ?? 0 }, { lastAttackSpeed: source.attackSpeed ?? 0 });
    if (!plan) return [];
    source.attackSpeed = plan.attackMT;
    if (target && plan.lastHitDelay !== null)
      target.deathSyncAt = Math.max(target.deathSyncAt ?? 0, event.at + plan.lastHitDelay);
    const cue = (kind, relative) => ({ ...relative, kind, t: event.at + relative.at, source, target });
    return [cue('motion', plan.motion), ...plan.hits.map(hit => cue('hit', hit)),
      ...plan.hurts.map(hurt => cue('hurt', hurt))];
  }
  function apply(event) {
    const reason = validate(event);
    if (reason) { reject(reason); return []; }
    if (event.e === 'in') { enter(event); return []; }
    if (event.e === 'unit') { units.set(event.id, { ...event }); return []; }
    if (event.e === 'unitdel') { units.delete(event.id); return []; }
    if (event.e === 'item' || event.e === 'itemdel') return []; // floor items are Legacy's (ItemObject), not entities
    if (event.e === 'rec') { recovery = { ...event }; return []; }
    if (event.e === 'act' || event.e === 'skl') return combat(event);
    const entity = active.get(event.id ?? (event.e === 'use' ? event.t : event.s)) ?? active.get(event.s);
    if (!entity) return [];
    switch (event.e) {
      case 'out': vanish(entity, event); break;
      case 'mv': move(entity, event); break;
      // 0x1ff HIGHJUMP -> MapEngine/Entity.js:455-468 onEntityJump (a knockback's slide): route reset and the cell, the action is left as it is.
      case 'slide':
        playAt(event.at);
        entity.walkFrom = null;
        legacy(onEntityJump, { AID: entity.id, xPos: event.x, yPos: event.y });
        break;
      // 0x88 STOPMOVE -> MapEngine/Entity.js:436-454 onEntityStopMove.
      case 'stop':
        playAt(event.at);
        entity.walkFrom = null;
        legacy(onEntityStopMove, { AID: entity.id, xPos: event.x, yPos: event.y });
        entity.odinRelook(at2local(event.at));
        break;
      case 'hp': entity.hp = event.hp; entity.mhp = event.mhp; break;
      case 'look': entity.look = [...event.look]; break;
      case 'cast': entity.cast = { ...event }; break;
      case 'cancel': entity.cast = null; break;
      case 'use': {
        const recipient = active.get(event.t);
        if (recipient) recipient.use = { ...event }; break;
      }
      case 'gnd': entity.gnd = { ...event }; break;
      case 'opt': entity.options = { body: event.body, health: event.health, effect: event.effect }; break;
      case 'sc':
        if (event.on) entity.statuses.set(event.type, { ...event });
        else entity.statuses.delete(event.type);
        break;
      case 'fx': entity.fx = { ...event }; break;
      case 'emo': entity.emo = { ...event }; break;
    }
    return [];
  }
  // rift-core: the frame's local clock against sight's at, before this frame's events and values.
  function setTime(localTime, at) {
    if (Number.isFinite(localTime) && Number.isFinite(at)) offset = localTime - at;
    if (Number.isFinite(localTime) && Number.isFinite(at)) frameAt = at;
  }
  // One frame of every entity, Legacy's call order (EntityRender.js:117 animations.process, :120 walkProcess, :350-352 a saved action
  // whose delay passed). Once per at: walkProcess keeps state, and a frame's view may be asked for more than once.
  function step(at) {
    if (steppedAt === at) return;
    steppedAt = at;
    setClock(at2local(at), at);
    const self = selfId === null ? null : active.get(selfId);
    if (cells && self && map) cells.focus(map, self.position[0], self.position[1]);
    legacy(frameAll);
  }
  // Map / Set forEach with these fixed callbacks: a frame builds no iterator and no closure (Legacy walks its own list, EntityManager.js).
  function frameAll() {
    active.forEach(frame);
    retired.forEach(frame);
  }
  function frame(entity) {
    entity.animations.process();
    entity.walkProcess();
    const animation = entity.animation;
    if (animation.save && animation.delay < clockNow()) entity.setAction(animation.save);
  }
  // The view's action name: a death (st, out) or a sit; everything else stands (the drawers read the entity's own action).
  function actionName(entity, at) {
    if (entity.deathAt !== undefined && at >= entity.deathAt) return 'die';
    return entity.action === entity.ACTION.DIE ? 'die' : entity.action === entity.ACTION.SIT ? 'sit' : 'idle';
  }
  // A frame's row of an entity. Legacy's renderer reads the entity itself every frame and builds nothing (EntityRender.js:147-151): here
  // each entity has one row, made once and refreshed in place each frame: the entity's own fields (as main's { ...entity } had them),
  // then what the frame computes. A plain object, not one whose prototype is its entity: rows of a kind share one shape, so a reader's
  // x / y load stays monomorphic (a megamorphic load of a double field boxes it: FX hook heap probe, host sight, 62-481 B a frame).
  const rows = new WeakMap();
  // values(at)'s frame, read by the callbacks below: at, the local clock, the next place in the list and whether the list still holds.
  let rowAt = 0, rowNow = 0, rowIndex = 0, rowSame = true;
  function rowOf(entity) {
    let row = rows.get(entity);
    if (row === undefined) { row = {}; rows.set(entity, row); }
    Object.assign(row, entity);
    row.identity = entity;
    row.x = entity.position[0]; row.y = entity.position[1];
    row.walking = entity.action === entity.ACTION.WALK; row.walked = entity.walk.dist;
    row.standAt = rowAt - (rowNow - entity.animation.tick);
    row.action = actionName(entity, rowAt);
    row.opacity = entity.out === 0 ? clamp((entity.removeAt - rowAt) / 1000) : 1;
    if (row !== list[rowIndex++]) rowSame = false;
  }
  function expire(entity) {
    if (entity.removeAt > rowAt) return;
    // An old corpse may share a reused GID with a different live object.
    if (active.get(entity.id) === entity) active.delete(entity.id);
    retired.delete(entity);
  }
  function listed(entity) { list.push(rows.get(entity)); }
  // The frame's list: the last one while the same rows are in it, in the same order (nothing to build); a new one only when anyone came
  // or went, so a list a caller kept still holds the frame it was.
  let list = [];
  function values(at) {
    rowAt = at;
    retired.forEach(expire);
    step(at);
    rowNow = clockNow(); rowIndex = 0; rowSame = list.length === active.size + retired.size;
    active.forEach(rowOf);
    retired.forEach(rowOf);
    if (rowSame) return list;
    list = [];
    active.forEach(listed);
    retired.forEach(listed);
    return list;
  }
  return { apply, base, reset, validate, cueBudget, reject, diagnostics, get: id => active.get(id), values, units, setTime, step,
    paths: pathStats,
    get map() { return map; }, get selfId() { return selfId; }, get recovery() { return recovery; } };
}
