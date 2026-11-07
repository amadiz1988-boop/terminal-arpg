// Deterministic sight presentation state. RBL b6ee6af5 Entity.js:111-141,283-395;
// Entity/Entity.js:458-497. Time is supplied by the caller; no DOM, SQL or timers.
import { expandAttackAct } from './combat-timeline.mjs';

// Required final-packet fields: sight-contract §6.2. The relay remains opaque.
const fields = {
  in: ['id', 'cls', 'x', 'y', 'dir', 'st', 'spd', 'opt', 'lv'],
  out: ['id', 'why'], mv: ['id', 'fx', 'fy', 'tx', 'ty', 't0'], stop: ['id', 'x', 'y'],
  act: ['s', 't', 'amo', 'dmo', 'dmg', 'dmg2', 'div', 'ty'],
  skl: ['s', 't', 'sk', 'lv', 'amo', 'dmo', 'dmg', 'div', 'ty'],
  hp: ['id', 'hp', 'mhp'], look: ['id'], cast: ['s', 't', 'x', 'y', 'sk', 'ms', 'el'],
  cancel: ['id'], use: ['s', 't', 'sk', 'val', 'ok'], gnd: ['s', 'sk', 'lv', 'x', 'y'],
  unit: ['id', 'x', 'y', 'kind', 'src'], unitdel: ['id'], opt: ['id', 'body', 'health', 'effect'],
  sc: ['id', 'type', 'on'], fx: ['id', 'ef'], emo: ['id', 'emo'], rec: ['kind', 'amt'],
};
const tuple = value => Array.isArray(value) && value.length === 12 && value.every(Number.isSafeInteger);
function validate(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return 'invalid_event';
  if (typeof event.e !== 'string' || !Object.hasOwn(fields, event.e)) return 'unknown_event';
  if (!Number.isFinite(event.at) || !fields[event.e].every(key => Number.isSafeInteger(event[key]))) return 'invalid_fields';
  if (event.id !== undefined && event.id <= 0) return 'invalid_id';
  if (event.e === 'look' && !tuple(event.look)) return 'invalid_look';
  if (event.e === 'in') {
    if (!['pc', 'mob'].includes(event.kd) || !['spawn', 'sight'].includes(event.src) ||
        event.spd < 0 || event.st < 0 || event.st > 2 || event.dir < 0 || event.dir > 7) return 'invalid_in';
    if ((event.look !== undefined && !tuple(event.look)) ||
        (event.nm !== undefined && typeof event.nm !== 'string') ||
        ['hp', 'mhp'].some(key => event[key] !== undefined && !Number.isSafeInteger(event[key]))) return 'invalid_in';
    if (event.w !== undefined && (!event.w || !['tx', 'ty', 't0'].every(key => Number.isFinite(event.w[key])))) return 'invalid_walk';
  }
  if (event.e === 'mv' && event.spd !== undefined && (!Number.isSafeInteger(event.spd) || event.spd < 0)) return 'invalid_fields';
  if (event.e === 'out' && (event.why < 0 || event.why > 4)) return 'invalid_out';
  if (event.e === 'sc' && (![0, 1].includes(event.on) || (event.ms !== undefined && !Number.isFinite(event.ms)))) return 'invalid_status';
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
// RBL EntityWalk.js:145-166 offsetToFloatDir + quantizeDir: 0 south, 2 west, 4 north, 6 east.
const walkDirection = (dx, dy) => Math.round(((-Math.atan2(dy, dx) / (Math.PI / 4) + 6) % 8 + 8) % 8) % 8;
// RBL EntityWalk.js:777-800: the first waypoint is faced from where the entity is, within 0.001 of it the cell's direction takes over; each later cell has its own.
function walkFacing(w, elapsed) {
  if (elapsed >= w.turnAt) return w.lastDir;
  const left = 1 - clamp(elapsed / w.firstEnd);
  return Math.abs(w.firstX * left) < 0.001 && Math.abs(w.firstY * left) < 0.001 ? w.cellDir : w.firstDir;
}
function position(entity, at) {
  const w = entity.walk;
  if (!w) return { x: entity.x, y: entity.y, walking: false };
  const dx = w.tx - w.fx, dy = w.ty - w.fy;
  const elapsed = at - w.t0;
  // RBL EntityWalk.js:407-422: the first waypoint has a time of its own, the cells after it share the rest.
  const k = elapsed >= w.duration ? 1 : elapsed < w.firstMs ? clamp(elapsed / w.firstMs) * w.firstK :
    w.firstK + (elapsed - w.firstMs) / (w.duration - w.firstMs) * (1 - w.firstK);
  // Past the end, however late, k stays 1: the walk is over at its destination (D3; EntityWalk.js:101 guards a replay we do not have).
  // Like walkProcess, the frame moves the direction on; one someone turned to during the walk (lookTo) stays.
  if (entity.dir === w.dir) entity.dir = w.dir = walkFacing(w, elapsed);
  return { x: w.fx + dx * k, y: w.fy + dy * k, dir: entity.dir, walking: k < 1 };
}
// RBL Renderer/Entity/Entity.js:634-697 as is: the body may stay one octant behind the head.
export function lookTo(entity, toX, toY, fromX, fromY) {
  const x = Math.round(toX - fromX), y = Math.round(toY - fromY);
  const dir = x >= 1 ? (y >= 1 ? 5 : y === 0 ? 6 : 7) : x === 0 ? (y >= 1 ? 4 : 0) : (y >= 1 ? 3 : y === 0 ? 2 : 1);
  const head = entity.headDir;
  if (entity.dir === dir) { entity.headDir = 0; return; }
  const turn = ((entity.dir - dir + 8) % 8) - 4;
  if ((turn === -3 && head === 2) || (turn === 3 && head === 1)) { entity.dir = dir; entity.headDir = 0; }
  else if (turn >= -3 && turn <= -1) { entity.dir = (dir + 9) % 8; entity.headDir = 2; }
  else if (turn >= 1 && turn <= 3) { entity.dir = (dir + 7) % 8; entity.headDir = 1; }
  else if (head === 2) entity.dir = (dir + 9) % 8;
  else if (head === 1) entity.dir = (dir + 7) % 8;
  else { entity.dir = dir; entity.headDir = 0; }
}
// RBL Renderer/Entity/Entity.js:372-375: someone else's walking packet first puts an unset entity, or one beyond 16 cells by its real position, on the server's start.
const snaps = (cur, fx, fy) => (cur.x === 0 && cur.y === 0) || Math.hypot(cur.x - fx, cur.y - fy) > 16;
// RBL EntityWalk.js:337-345: a walk goes on from where the entity is shown, unless that is unset or beyond 16 cells of the server's start. Our own walk comes straight here (Main.js:45).
export function walkStart(cur, fx, fy, own) {
  if (own ? cur.x === 0 && cur.y === 0 : snaps(cur, fx, fy)) return 'server';
  return Math.hypot(Math.round(cur.x) - fx, Math.round(cur.y) - fy) <= 16 ? 'display' : 'server';
}
// RBL EntityWalk.js:374-466 on open ground: PathFinding.js searchLong takes the diagonal cells first, so counting cells needs no search.
export function walkTiming({ from, to, server, spd, t0, at, kd }) {
  const cellX = Math.round(from.x), cellY = Math.round(from.y);
  const cellsX = Math.abs(to.x - cellX), cellsY = Math.abs(to.y - cellY);
  const cells = Math.max(cellsX, cellsY), diagonal = Math.min(cellsX, cellsY);
  // Already on the end's cell, the path is that one cell: RBL EntityWalk.js:589 finishWalk lands on it at once.
  if (cells === 0) {
    const dir = walkDirection(to.x - from.x, to.y - from.y);
    return { start: at, duration: 0, firstMs: 0, firstK: 1, firstEnd: 0, turnAt: 0, firstX: 0, firstY: 0, firstDir: dir, cellDir: dir, lastDir: dir };
  }
  const stepX = Math.sign(to.x - cellX), stepY = Math.sign(to.y - cellY);
  const firstX = cellX + Math.sign(to.x - cellX) - from.x, firstY = cellY + Math.sign(to.y - cellY) - from.y;
  const firstCells = Math.hypot(firstX, firstY);
  const diagonals = Math.max(0, diagonal - 1), straights = cells - diagonal - (diagonal > 0 ? 0 : 1);
  // RBL EntityWalk.js:24-25: server diagonal duration uses 1.414, not sqrt(2).
  const clientDuration = (firstCells + diagonals * 1.414 + straights) * spd;
  const serverCellsX = Math.abs(server.tx - server.fx), serverCellsY = Math.abs(server.ty - server.fy);
  const serverDuration = (Math.max(serverCellsX, serverCellsY) + Math.min(serverCellsX, serverCellsY) * 0.414) * spd;
  // RBL EntityWalk.js:457-466 FixPathTime: arrive on the server's time; the gap, at most 2500 ms, is shared by the cells, each kept to 10 ms or more.
  const share = Math.max(-2500, Math.min(2500, serverDuration - clientDuration)) / cells;
  // Speed 0 has no server time to fix to: RBL EntityWalk.js:578-584 gives each cell 1 ms.
  const fixed = ms => serverDuration > 0 ? Math.max(10, ms + share) : 1;
  const firstMs = fixed(firstCells * spd);
  // RBL EntityWalk.js:92-96,:449-455: a mob fast-forwards at most one cell, a player the whole path, and a walk from the future starts now.
  const reach = kd === 'mob' ? Math.min(clientDuration, spd) : clientDuration;
  // RBL EntityWalk.js:90: t0 = 0 is no time at all, and the walk starts now.
  const start = !t0 ? at : Math.min(at, Math.max(t0, at - reach));
  const turnAt = firstMs + diagonals * fixed(spd * 1.414);
  const duration = turnAt + straights * fixed(spd);
  // searchLong's cells: the diagonal ones first, then the straight ones. RBL EntityWalk.js:471-474,:777-800 face each in turn.
  const cellDir = walkDirection(stepX, stepY);
  const lastDir = cellsX === cellsY ? cellDir : cellsX > cellsY ? walkDirection(stepX, 0) : walkDirection(0, stepY);
  const facing = { firstEnd: firstMs, turnAt, firstX, firstY, firstDir: walkDirection(firstX, firstY), cellDir, lastDir };
  // With no path, a walk whose first waypoint is off the straight line has no first segment to show: it is even, start to end on the same time.
  if (Math.abs(firstX * (to.y - from.y) - firstY * (to.x - from.x)) > 1e-9) return { start, duration, firstMs: 0, firstK: 0, ...facing };
  return { start, duration, firstMs, firstK: firstCells / (firstCells + diagonals * Math.SQRT2 + straights), ...facing };
}
// RBL PathFinding.js:23,:235; on open ground a path is as many cells as the longer side, beyond the limit the A* search finds none either.
const MAX_WALKPATH = 32;
const pathCells = (from, tx, ty) => Math.max(Math.abs(tx - Math.round(from.x)), Math.abs(ty - Math.round(from.y)));

export function createEntityStore() {
  const active = new Map(), retired = new Set(), units = new Map();
  const diagnostics = { rejected: 0, lastReason: null };
  function reject(reason) { diagnostics.rejected++; diagnostics.lastReason = reason; }
  let map = null, selfId = null, recovery = null;
  function reset() {
    active.clear(); retired.clear(); units.clear();
    map = null; selfId = null; recovery = null;
  }
  // The walk is over where it is. RBL Entity.js:233-239: someone else's packet turns it to 4 first, and with no walk to follow it stays so.
  function halt(entity, place, own) {
    entity.x = place.x; entity.y = place.y; entity.walk = null;
    if (!own) entity.dir = 4;
  }
  // Someone else's walking packet: RBL Engine/MapEngine/Entity.js:3010,:116 onEntitySpam -> Renderer/Entity/Entity.js:229 set -> :371-391 walkTo. Our own: Main.js:45 onPlayerMove -> walkTo.
  function walk(entity, fx, fy, tx, ty, t0, at) {
    const own = entity.id === selfId, server = { x: fx, y: fy };
    const cur = position(entity, at);
    // RBL EntityWalk.js:333-335: a walk to its own cell changes nothing there; what set did before it stands (Entity.js:233-239,:375).
    if (tx !== fx || ty !== fy) {
      const shown = walkStart(cur, fx, fy, own) === 'display';
      // RBL EntityWalk.js:374-390: no path from the shown cell falls back to one from the server's start, and with neither the entity stays.
      const from = shown && pathCells(cur, tx, ty) <= MAX_WALKPATH ? cur : server;
      if (pathCells(from, tx, ty) > MAX_WALKPATH) { halt(entity, shown ? cur : server, own); return; }
      const { start, ...timing } = walkTiming({ from, to: { x: tx, y: ty }, server: { fx, fy, tx, ty }, spd: entity.spd, t0, at, kd: entity.kd });
      entity.walk = { fx: from.x, fy: from.y, tx, ty, t0: start, ...timing, dir: timing.firstDir };
      // RBL EntityWalk.js:470-476: it starts facing the first waypoint, and straightens the head.
      entity.dir = timing.firstDir; entity.headDir = 0;
      return;
    }
    if (!own) halt(entity, snaps(cur, fx, fy) ? server : cur, own);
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
    const reason = validate({ ...frame?.self, e: 'in', at: frame?.ts });
    if (reason) { reject(reason); return false; }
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
    const required = cueBudget(event);
    if (required > 4096) { reject(Number.isFinite(required) ? 'expansion_budget' : 'attack_div'); return []; }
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
    const reason = validate(event);
    if (reason) { reject(reason); return []; }
    if (event.e === 'in') { enter(event); return []; }
    if (event.e === 'unit') { units.set(event.id, { ...event }); return []; }
    if (event.e === 'unitdel') { units.delete(event.id); return []; }
    if (event.e === 'rec') { recovery = { ...event }; return []; }
    if (event.e === 'act' || event.e === 'skl') return combat(event);
    const entity = active.get(event.id ?? (event.e === 'use' ? event.t : event.s)) ?? active.get(event.s);
    if (!entity) return [];
    // RBL Entity.js:338: the packet's speed comes before its MoveData, so this walk already goes at it.
    if (event.e === 'mv' && event.spd !== undefined) entity.spd = event.spd;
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
  return { apply, base, reset, validate, cueBudget, reject, diagnostics, get: id => active.get(id), values, units,
    get map() { return map; }, get selfId() { return selfId; }, get recovery() { return recovery; } };
}
