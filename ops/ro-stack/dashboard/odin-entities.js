// Deterministic sight presentation state. RBL b6ee6af5 Entity.js:111-141,283-395;
// Entity/Entity.js:458-497. Time is supplied by the caller; no DOM, SQL or timers.
import { expandAttackAct } from './combat-timeline.mjs';

const clamp = value => Math.max(0, Math.min(1, value));
function position(entity, at) {
  const w = entity.walk;
  if (!w) return { x: entity.x, y: entity.y };
  const dx = w.tx - w.fx, dy = w.ty - w.fy;
  const diagonal = Math.min(Math.abs(dx), Math.abs(dy));
  // RBL EntityWalk.js:24-25: server diagonal duration uses 1.414, not sqrt(2).
  const duration = (Math.max(Math.abs(dx), Math.abs(dy)) + diagonal * 0.414) * entity.spd;
  const k = duration > 0 ? clamp((at - w.t0) / duration) : 1;
  return { x: w.fx + dx * k, y: w.fy + dy * k };
}
function walk(entity, fx, fy, tx, ty, t0, at) {
  entity.x = fx; entity.y = fy;
  // RBL EntityWalk.js:449-462: mobs fast-forward at most one cell on entry.
  const start = entity.kd === 'mob' ? Math.max(t0, at - entity.spd) : t0;
  entity.walk = { fx, fy, tx, ty, t0: start };
}

export function createEntityStore() {
  const active = new Map(), retired = new Set(), units = new Map();
  let map = null, selfId = null, recovery = null;
  function reset() {
    active.clear(); retired.clear(); units.clear();
    map = null; selfId = null; recovery = null;
  }
  function enter(event) {
    let entity = active.get(event.id);
    if (entity && (entity.kd !== event.kd || entity.cls !== event.cls)) {
      active.delete(event.id);
      entity = null;
    }
    if (!entity) {
      // A resurrected/reappearing PC must not leave an immortal old corpse.
      for (const old of retired) if (old.id === event.id && old.kd === 'pc') retired.delete(old);
      entity = { statuses: new Map(), action: 'idle' };
      active.set(event.id, entity);
    }
    Object.assign(entity, event);
    entity.look = event.look ? [...event.look] : entity.look;
    entity.action = event.st === 1 ? 'die' : event.st === 2 ? 'sit' : 'idle';
    entity.walk = null;
    if (event.w) walk(entity, event.x, event.y, event.w.tx, event.w.ty, event.w.t0, event.at);
    return entity;
  }
  function base(frame) {
    reset();
    map = frame.map; selfId = frame.self.id;
    enter({ ...frame.self, at: frame.ts });
  }
  function vanish(entity, event) {
    const p = position(entity, event.at);
    Object.assign(entity, p);
    entity.walk = null;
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
    const source = active.get(event.s), target = active.get(event.t);
    if (!source) return [];
    const plan = expandAttackAct({ ...event, sk: source.kd, tk: target?.kd,
      skl: event.e === 'skl' ? event.sk : 0, dmg2: event.dmg2 ?? 0 }, { lastAttackSpeed: source.attackSpeed ?? 0 });
    if (!plan) return [];
    source.attackSpeed = plan.attackMT;
    source.motion = { ...plan.motion, at: event.at, until: event.at + (plan.motion.until ?? plan.attackMT) };
    if (target && plan.lastHitDelay !== null)
      target.deathSyncAt = Math.max(target.deathSyncAt ?? 0, event.at + plan.lastHitDelay);
    const cue = (kind, relative) => ({ ...relative, kind, t: event.at + relative.at, source, target });
    return [cue('motion', plan.motion), ...plan.hits.map(hit => cue('hit', hit)),
      ...plan.hurts.map(hurt => cue('hurt', hurt))];
  }
  function apply(event) {
    if (event.e === 'in') { enter(event); return []; }
    if (event.e === 'unit') { units.set(event.id, { ...event }); return []; }
    if (event.e === 'unitdel') { units.delete(event.id); return []; }
    if (event.e === 'rec') { recovery = { ...event }; return []; }
    if (event.e === 'act' || event.e === 'skl') return combat(event);
    const entity = active.get(event.id ?? (event.e === 'use' ? event.t : event.s)) ?? active.get(event.s);
    if (!entity) return [];
    switch (event.e) {
      case 'out': vanish(entity, event); break;
      case 'mv': walk(entity, event.fx, event.fy, event.tx, event.ty, event.t0, event.at); break;
      case 'stop': entity.x = event.x; entity.y = event.y; entity.walk = null; break;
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
  function values(at) {
    for (const entity of retired) if (entity.removeAt <= at) {
      // An old corpse may share a reused GID with a different live object.
      if (active.get(entity.id) === entity) active.delete(entity.id);
      retired.delete(entity);
    }
    return [...active.values(), ...retired].map(entity => ({ ...entity, ...position(entity, at),
      identity: entity,
      action: entity.deathAt !== undefined && at >= entity.deathAt ? 'die' :
        entity.motion && at < entity.motion.until ? entity.motion.action : entity.action,
      opacity: entity.out === 0 ? clamp((entity.removeAt - at) / 1000) : 1 }));
  }
  return { apply, base, reset, get: id => active.get(id), values, units,
    get map() { return map; }, get selfId() { return selfId; }, get recovery() { return recovery; } };
}
