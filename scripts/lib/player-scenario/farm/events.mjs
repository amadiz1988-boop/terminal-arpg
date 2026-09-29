// Native AUTO_FARM fact parsing and correlation.
//
// Source of truth is the map-server Persistent Agent output (one window = the
// bytes appended after the window opened) and, when populated, the combat
// outlet table. Every line is scoped to one cid, so evidence of two characters
// never mixes.

import { ModelTrace } from './state-model.mjs';

const LINE = /PersistentAgent: ([A-Z][A-Z0-9_]+)\b(.*)$/;
const PAIR = /([A-Za-z_]+)=(\([^)]*\)|\S+)/g;

function cleanValue(value) {
  return String(value).replace(/[.,]$/, '');
}

export function parseNativeLine(line, index = 0) {
  const match = String(line ?? '').match(LINE);
  if (!match) return null;
  const fields = {};
  for (const pair of match[2].matchAll(PAIR)) fields[pair[1]] = cleanValue(pair[2]);
  const event = { name: match[1], index, fields, line: String(line).slice(0, 260) };
  const arrow = (value) => {
    const parts = String(value ?? '').split('->');
    return parts.length === 2 ? parts.map(Number) : null;
  };
  if (fields.cid) event.cid = Number(fields.cid);
  if (fields.target) event.targetId = Number(fields.target);
  if (fields.reason) event.reason = fields.reason;
  if (fields.map) event.map = fields.map;
  if (fields.command) event.commandId = fields.command;
  if (fields.action) event.action = fields.action;
  const hp = arrow(fields.hp);
  if (hp && event.name !== 'RESPAWNED') [event.hpBefore, event.hpAfter] = hp;
  if (fields.damage) event.damage = Number(fields.damage);
  if (fields.kills) event.kills = Number(fields.kills);
  if (fields.floor_id) event.floorId = Number(fields.floor_id);
  if (fields.item) event.itemId = Number(fields.item);
  if (fields.amount) event.amount = Number(fields.amount);
  const inventory = arrow(fields.inventory_amount);
  if (inventory) [event.inventoryBefore, event.inventoryAfter] = inventory;
  if (fields.attempt) event.attempt = Number(fields.attempt);
  if (fields.mode) event.mode = fields.mode;
  return event;
}

export function nativeEventsForChar(lines = [], charId) {
  const id = Number(charId);
  return lines.map((line, index) => parseNativeLine(line, index))
    .filter((event) => event && event.cid === id);
}

// Model-state mapping for native facts. Unmapped names stay as evidence only.
const MODEL_STATE = Object.freeze({
  AUTO_FARM_STARTED: 'AUTO_FARM_ACTIVE',
  AUTO_FARM_RESTORED: 'RETURNING_TO_FARM',
  M1_FARM_SWITCH_CONFIRMED: 'RETURNING_TO_FARM',
  RELOCATION_SAFE_FARM_RESUMED: 'AUTO_FARM_ACTIVE',
  AUTO_FARM_TARGET: 'TARGET_ACQUIRED',
  AUTO_FARM_ATTACK: 'ENGAGING',
  AUTO_FARM_HIT: 'COMBAT',
  AUTO_FARM_KILL: 'MONSTER_KILLED',
  LOOT_PICKED: 'LOOTING',
  AUTO_FARM_TARGET_LOST: 'TARGET_LOST',
  AUTO_FARM_TARGET_INVALIDATED: 'TARGET_LOST',
  SUPPLY_STARTED: 'SUPPLY_PENDING',
  SUPPLY_COMPLETE: 'SUPPLY_SERVICE',
  SUPPLY_RETURN_TELEPORT_CONFIRMED: 'AUTO_FARM_ACTIVE',
  SUPPLY_BLOCKED: 'GOAL_BLOCKED',
  GOAL_BLOCKED: 'GOAL_BLOCKED',
  DEATH_RETURN_BLOCKED: 'GOAL_BLOCKED',
  DEAD_ENTER: 'DEAD',
  IDLE_DEATH_ENTER: 'DEAD',
  RESPAWNING: 'RESPAWNING',
  IDLE_RESPAWNING: 'RESPAWNING',
  RESPAWNED: 'RECOVERING',
  RECOVERING_ENTER: 'RECOVERING',
  POST_DEATH_RETURN_TO_FARM: 'RETURNING_TO_FARM',
  FARM_MAP_REACHED_AFTER_DEATH: 'AUTO_FARM_ACTIVE',
  DEATH_RETURN_ARRIVED: 'AUTO_FARM_ACTIVE',
  AUTO_FARM_STOPPED: 'PERSISTENT_IDLE',
});

export function modelStateForNative(event) {
  return MODEL_STATE[event?.name] ?? null;
}

// Builds the model trace from Native facts. SCAN and RETARGETING are derived:
// SCAN is the active farm loop before a target is acquired; RETARGETING is a
// new acquisition that follows a kill, loot or loss.
export function nativeModelTrace(events = [], trace = new ModelTrace()) {
  for (const event of events) {
    const state = modelStateForNative(event);
    if (!state) continue;
    const current = trace.current;
    // Attack attempts between hits keep the engagement in COMBAT.
    if (state === 'ENGAGING' && current === 'COMBAT') continue;
    // A start or stop seen only in Native output implies its request edge.
    if (state === 'AUTO_FARM_ACTIVE' && ['PERSISTENT_IDLE', 'SAFE_IDLE'].includes(current))
      trace.visit('START_REQUESTED', 'derived:native farm start', event.index);
    if (state === 'PERSISTENT_IDLE' && !['STOP_REQUESTED', 'STOPPING', 'PERSISTENT_IDLE'].includes(current)) {
      trace.visit('STOP_REQUESTED', 'derived:native stop', event.index);
      trace.visit('PERSISTENT_IDLE', event.line, event.index);
      continue;
    }
    // Arrival after supply or death recovery closes the return leg.
    if (state === 'AUTO_FARM_ACTIVE' && ['SUPPLY_SERVICE', 'RECOVERING', 'GOAL_BLOCKED'].includes(current))
      trace.visit('RETURNING_TO_FARM', 'derived:return before arrival', event.index);
    if (state === 'TARGET_ACQUIRED' || (state === 'ENGAGING' && !['TARGET_ACQUIRED', 'NAVIGATING', 'ENGAGING', 'COMBAT'].includes(current))) {
      if (['AUTO_FARM_ACTIVE', 'RETURNING_TO_FARM'].includes(trace.current)) {
        if (trace.current === 'RETURNING_TO_FARM') trace.visit('AUTO_FARM_ACTIVE', 'derived:arrived', event.index);
        trace.visit('SCAN', 'derived:active loop before acquisition', event.index);
      }
      if (['MONSTER_KILLED', 'LOOTING', 'TARGET_LOST'].includes(trace.current))
        trace.visit('RETARGETING', 'derived:acquisition after ' + trace.current, event.index);
      trace.visit('TARGET_ACQUIRED', event.line, event.index);
      if (state === 'TARGET_ACQUIRED') continue;
    }
    if (state === 'COMBAT' && trace.current === 'TARGET_ACQUIRED')
      trace.visit('ENGAGING', 'derived:hit implies engagement', event.index);
    trace.visit(state, event.line, event.index);
  }
  return trace;
}

// Survival findings that explain a death loop: low-HP recovery was entered but
// Native reported no legal recovery action before the character died.
export function survivalFindings(events = []) {
  const findings = [];
  let recovering = null;
  for (const event of events) {
    if (event.name === 'RECOVERING_ENTER') recovering = { enteredIndex: event.index, blocked: [], line: event.line };
    else if (event.name === 'RECOVERY_BLOCKED' && recovering)
      recovering.blocked.push({ index: event.index, reason: event.reason ?? null, supply: event.fields?.supply ?? null });
    else if (event.name === 'RECOVERY_COMPLETE') recovering = null;
    else if (DEATH_START.has(event.name) && recovering) {
      findings.push({ code: 'DEATH_AFTER_BLOCKED_RECOVERY', deathIndex: event.index, recovery: recovering,
        reasons: [...new Set(recovering.blocked.map((entry) => entry.reason + '/' + entry.supply))] });
      recovering = null;
    }
  }
  return findings;
}

// POST_DEATH_* / POST_RELOCATION_* lines are markers emitted for the same
// attack or hit; they never count as an additional attack or hit.
const ATTACK_NAMES = new Set(['AUTO_FARM_ATTACK']);
const HIT_NAMES = new Set(['AUTO_FARM_HIT']);
const COMBAT_NAMES = new Set(['AUTO_FARM_ATTACK', 'AUTO_FARM_HIT', 'POST_DEATH_ATTACK', 'POST_DEATH_HIT',
  'POST_RELOCATION_ATTACK', 'POST_RELOCATION_HIT']);
const KILL_COUNTER_RESET = new Set(['AUTO_FARM_STARTED', 'AUTO_FARM_RESTORED', 'M1_FARM_SWITCH_CONFIRMED',
  'RELOCATION_SAFE_FARM_RESUMED']);
const DEATH_START = new Set(['DEAD_ENTER', 'IDLE_DEATH_ENTER']);
const DEATH_END = new Set(['RESPAWNED', 'IDLE_RESPAWNED', 'IDLE_DEATH_RESURRECTED', 'RECOVERING_ENTER']);

// Correlates engagements: TARGET -> ATTACK -> HIT(s) -> KILL | LOST | DEATH | STOP.
// AUTO_FARM_KILL carries no target id; it closes the engaged target. rAthena
// reuses a spawn's entity id after respawn, so one entity id may legally be
// killed in several engagements. A duplicate kill is a second kill inside one
// engagement (no new target acquisition in between).
export function correlateTargets(events = []) {
  const engagements = [];
  const kills = [];
  const anomalies = [];
  let engaged = null;
  let lastKillCounter = null;
  let lastKillIndex = null;
  const close = (end, reason, index) => {
    if (!engaged) return;
    engaged.end = end;
    engaged.endReason = reason;
    engaged.endIndex = index;
    engaged = null;
  };
  const open = (targetId, index, acquiredBy) => {
    if (engaged && engaged.targetId === targetId) return engaged;
    if (engaged) {
      anomalies.push({ kind: 'RETARGET_WITHOUT_END', from: engaged.targetId, to: targetId, index });
      close('SWITCHED', 'RETARGET_WITHOUT_END', index);
    }
    engaged = { targetId, startIndex: index, acquiredBy, attacks: 0, hits: 0, damage: 0, hpTrail: [],
      kills: 0, end: null, endReason: null, endIndex: null };
    engagements.push(engaged);
    return engaged;
  };
  for (const event of events) {
    if (KILL_COUNTER_RESET.has(event.name)) {
      if (engaged) close('RESET', event.name, event.index);
      lastKillCounter = null;
      continue;
    }
    if (DEATH_START.has(event.name)) {
      close('CHARACTER_DIED', event.name, event.index);
      continue;
    }
    if (event.name === 'AUTO_FARM_STOPPED') {
      close('STOPPED', event.name, event.index);
      continue;
    }
    if (event.name === 'AUTO_FARM_TARGET' || COMBAT_NAMES.has(event.name)) {
      if (!Number.isSafeInteger(event.targetId) || event.targetId <= 0) {
        anomalies.push({ kind: 'TARGET_WITHOUT_IDENTITY', event });
        continue;
      }
      const row = open(event.targetId, event.index, event.name);
      if (ATTACK_NAMES.has(event.name)) row.attacks += 1;
      else if (HIT_NAMES.has(event.name)) {
        row.hits += 1;
        row.damage += Number(event.damage ?? 0);
        row.hpTrail.push([event.hpBefore, event.hpAfter]);
        if (!(event.hpAfter < event.hpBefore)) anomalies.push({ kind: 'HIT_WITHOUT_HP_DECREASE', event });
      }
      continue;
    }
    if (event.name === 'AUTO_FARM_TARGET_LOST' || event.name === 'AUTO_FARM_TARGET_INVALIDATED') {
      if (!Number.isSafeInteger(event.targetId) || event.targetId <= 0) {
        anomalies.push({ kind: 'TARGET_WITHOUT_IDENTITY', event });
        continue;
      }
      const row = open(event.targetId, event.index, event.name);
      row.lostReason = event.reason ?? null;
      close(event.name === 'AUTO_FARM_TARGET_LOST' ? 'LOST' : 'INVALIDATED', event.reason ?? null, event.index);
      continue;
    }
    if (event.name === 'AUTO_FARM_KILL') {
      const kill = { index: event.index, targetId: engaged?.targetId ?? null, counter: event.kills ?? null };
      if (!engaged) {
        anomalies.push({ kind: lastKillIndex !== null ? 'DUPLICATE_MONSTER_KILL' : 'KILL_WITHOUT_ENGAGED_TARGET', event });
      } else {
        engaged.kills += 1;
        close('KILLED', 'KILLED', event.index);
      }
      if (lastKillCounter !== null && kill.counter !== null && kill.counter <= lastKillCounter)
        anomalies.push({ kind: 'KILL_COUNTER_NOT_INCREASING', event, previous: lastKillCounter });
      if (kill.counter !== null) lastKillCounter = kill.counter;
      lastKillIndex = event.index;
      kills.push(kill);
      continue;
    }
    if (event.name !== 'LOOT_TARGET' && event.name !== 'LOOT_PICKED') lastKillIndex = null;
  }
  const perEntity = new Map();
  for (const row of engagements) perEntity.set(row.targetId, (perEntity.get(row.targetId) ?? 0) + row.kills);
  return {
    engagements,
    kills,
    anomalies,
    duplicateKills: anomalies.filter((entry) => entry.kind === 'DUPLICATE_MONSTER_KILL').length,
    killsWithoutTarget: anomalies.filter((entry) => entry.kind === 'KILL_WITHOUT_ENGAGED_TARGET').length,
    distinctTargets: perEntity.size,
    entityKillCounts: Object.fromEntries(perEntity),
    endReasons: engagements.reduce((map, row) => ((map[row.end ?? 'OPEN'] = (map[row.end ?? 'OPEN'] ?? 0) + 1), map), {}),
  };
}

// Combat-outlet rows (persistent_agent_combat_event) keyed by entityId.
export function correlateOutletRows(rows = []) {
  const byEntity = new Map();
  const anomalies = [];
  const seenEventIds = new Set();
  for (const row of rows) {
    if (seenEventIds.has(row.eventId)) {
      anomalies.push({ kind: 'DUPLICATE_EVENT_ID', eventId: row.eventId });
      continue;
    }
    seenEventIds.add(row.eventId);
    const entityId = Number(row.facts?.entityId);
    if (row.type === 'LOOT_ACQUIRED') {
      if (!row.facts?.itemId || !row.facts?.amount || !row.facts?.floorId)
        anomalies.push({ kind: 'ORPHAN_LOOT_EVENT', eventId: row.eventId });
      continue;
    }
    if (!Number.isSafeInteger(entityId) || entityId <= 0) {
      anomalies.push({ kind: 'TARGET_WITHOUT_IDENTITY', eventId: row.eventId });
      continue;
    }
    if (!byEntity.has(entityId)) byEntity.set(entityId, { entityId, mobId: row.facts?.mobId ?? null, hits: 0, kills: 0 });
    const entry = byEntity.get(entityId);
    if (row.type === 'COMBAT_HIT') entry.hits += 1;
    if (row.type === 'MONSTER_KILL') {
      entry.kills += 1;
      if (row.facts?.attribution !== 'RATHENA_FINAL_KILL_CREDIT' || row.facts?.evidenceKind !== 'MOB_DEAD_FINAL')
        anomalies.push({ kind: 'FALSE_MONSTER_KILL', eventId: row.eventId });
    }
  }
  const entities = [...byEntity.values()];
  return {
    entities,
    anomalies,
    duplicateKills: entities.filter((entry) => entry.kills > 1).map((entry) => entry.entityId),
  };
}

// Loot: every LOOT_PICKED must show the inventory grow by at least its amount;
// the readback delta per item must cover what Native says was picked unless a
// sale/storage/consumption of that item happened in the same window.
export function verifyLoot(events = [], readbackDelta = new Map(), exemptItemIds = new Set()) {
  const picked = new Map();
  const orphan = [];
  for (const event of events) {
    if (event.name !== 'LOOT_PICKED') continue;
    if (!event.itemId || !event.amount || !event.floorId) {
      orphan.push({ reason: 'MISSING_IDENTITY', event });
      continue;
    }
    if (Number.isFinite(event.inventoryBefore) && Number.isFinite(event.inventoryAfter) &&
        event.inventoryAfter < event.inventoryBefore + event.amount)
      orphan.push({ reason: 'INVENTORY_DID_NOT_GROW', event });
    picked.set(event.itemId, (picked.get(event.itemId) ?? 0) + event.amount);
  }
  const mismatches = [];
  for (const [itemId, amount] of picked) {
    if (exemptItemIds.has(itemId)) continue;
    const delta = readbackDelta.get(itemId) ?? 0;
    if (delta < amount) mismatches.push({ itemId, picked: amount, readbackDelta: delta, code: 'LOOT_READBACK_MISMATCH' });
  }
  return { picked: Object.fromEntries(picked), orphan, mismatches };
}

// Returns events that break the stop boundary. The boundary is the Native line
// that confirmed the stop command; anything combat-related after it is new.
export function eventsAfterStop(events = [], stopCommandId = null) {
  const boundary = events.find((event) => event.name === 'OWNERSHIP_CONFIRMED' &&
    (stopCommandId ? event.commandId === stopCommandId : /stop/i.test(event.action ?? '')));
  const stopped = boundary ?? events.find((event) => event.name === 'AUTO_FARM_STOPPED');
  if (!stopped) return { boundaryFound: false, violations: [] };
  const violations = events.filter((event) => event.index > stopped.index &&
    (ATTACK_NAMES.has(event.name) || HIT_NAMES.has(event.name) || event.name === 'AUTO_FARM_KILL' ||
     event.name === 'LOOT_PICKED') &&
    !events.some((restart) => restart.name === 'AUTO_FARM_STARTED' && restart.index > stopped.index && restart.index < event.index));
  return { boundaryFound: true, boundaryIndex: stopped.index, boundaryName: stopped.name, violations };
}

// Attacks or hits while the character is dead (between death start and end).
export function attacksWhileDead(events = []) {
  const violations = [];
  let deadSince = null;
  for (const event of events) {
    if (DEATH_START.has(event.name)) deadSince = event.index;
    else if (DEATH_END.has(event.name)) deadSince = null;
    else if (deadSince !== null && (ATTACK_NAMES.has(event.name) || HIT_NAMES.has(event.name)))
      violations.push(event);
  }
  return violations;
}

export function deathCycles(events = []) {
  const cycles = [];
  let current = null;
  for (const event of events) {
    if (DEATH_START.has(event.name)) {
      current = { deadIndex: event.index, respawnAttempts: 0, respawned: null, recovered: null,
        returned: null, postDeathHit: null, blocked: null };
      cycles.push(current);
      continue;
    }
    if (!current) continue;
    if (event.name === 'RESPAWNING' || event.name === 'IDLE_RESPAWNING') current.respawnAttempts += 1;
    if (DEATH_END.has(event.name) && current.respawned === null) current.respawned = event.index;
    if (event.name === 'RECOVERY_COMPLETE') current.recovered = event.index;
    if (event.name === 'POST_DEATH_RETURN_TO_FARM' || event.name === 'FARM_MAP_REACHED_AFTER_DEATH' ||
        event.name === 'DEATH_RETURN_ARRIVED') current.returned ??= event.index;
    if (event.name === 'POST_DEATH_HIT' || (current.returned !== null && event.name === 'AUTO_FARM_HIT'))
      current.postDeathHit ??= event.index;
    if (event.name === 'DEATH_RETURN_BLOCKED' || event.name === 'RECOVERY_BLOCKED') current.blocked = event.index;
  }
  return cycles;
}

export function supplyCycles(events = []) {
  const cycles = [];
  let current = null;
  for (const event of events) {
    if (event.name === 'SUPPLY_STARTED') {
      current = { startIndex: event.index, completed: null, blocked: null, returned: null, resumedHit: null };
      cycles.push(current);
      continue;
    }
    if (!current) continue;
    if (event.name === 'SUPPLY_COMPLETE') current.completed ??= event.index;
    if (event.name === 'SUPPLY_BLOCKED') current.blocked ??= event.index;
    if (event.name === 'SUPPLY_RETURN_TELEPORT_CONFIRMED') current.returned ??= event.index;
    if (current.completed !== null && HIT_NAMES.has(event.name)) current.resumedHit ??= event.index;
  }
  return cycles;
}

// Meaningful progress for soak health: authoritative HP decrease on a monster,
// a kill, a loot pickup, supply completion, map arrival. Regen, UI refresh and
// retried attack attempts do not count.
export function isMeaningfulProgress(event) {
  return HIT_NAMES.has(event.name) || event.name === 'AUTO_FARM_KILL' || event.name === 'LOOT_PICKED' ||
    event.name === 'SUPPLY_COMPLETE' || event.name === 'FARM_MAP_REACHED_AFTER_DEATH' ||
    event.name === 'SUPPLY_RETURN_TELEPORT_CONFIRMED';
}

// Web /api/events cursor window: only lines after the baseline cursor count.
export function webLinesAfterCursor(baselineCursor, body = {}) {
  if (baselineCursor === null || baselineCursor === undefined) return [];
  if (body?.reset === true) return [];
  return Array.isArray(body?.lines) ? body.lines.map(String) : [];
}
