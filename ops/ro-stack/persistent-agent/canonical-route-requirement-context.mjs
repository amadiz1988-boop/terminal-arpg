// Stage 4 requirement context adapter.
//
// The adapter only normalizes authoritative observations. It never promotes
// missing, stale or unknown values to true. The weighted canonical solver is
// intentionally left unchanged; callers use evaluateRequirement before
// passing an edge to that solver.

export const ROUTE_REQUIREMENT_CONTEXT_SCHEMA_VERSION = 1;

export const REQUIREMENT_STATUS = Object.freeze({
  READY: 'READY',
  LOCKED_REQUIREMENT: 'LOCKED_REQUIREMENT',
  CONTEXT_UNAVAILABLE: 'CONTEXT_UNAVAILABLE',
});

const FRESHNESS = new Set(['FRESH', 'STALE', 'UNAVAILABLE', 'UNKNOWN']);
const DOMAIN_NAMES = Object.freeze([
  'quests', 'instances', 'events', 'scriptConditions', 'items', 'zeny',
  'savePoint', 'npcs', 'position', 'character',
]);

function text(value) {
  return String(value ?? '').trim();
}

function freshnessValue(value, fallback = 'UNKNOWN') {
  const normalized = text(value).toUpperCase();
  return FRESHNESS.has(normalized) ? normalized : fallback;
}

function normalizeFreshness(input) {
  if (typeof input === 'string') {
    const overall = freshnessValue(input);
    return {
      overall,
      domains: Object.fromEntries(DOMAIN_NAMES.map((name) => [name, overall])),
    };
  }
  const raw = input && typeof input === 'object' ? input : {};
  const overall = freshnessValue(raw.overall ?? raw.status);
  const domains = raw.domains && typeof raw.domains === 'object' ? raw.domains : {};
  return {
    overall,
    domains: Object.fromEntries(
      DOMAIN_NAMES.map((name) => [name, freshnessValue(domains[name], overall)]),
    ),
  };
}

function normalizeBooleanMap(value) {
  if (value instanceof Map) return Object.fromEntries(value.entries());
  if (Array.isArray(value)) {
    return Object.fromEntries(value.map((row) => [
      text(row?.id ?? row?.key ?? row?.name),
      row?.value ?? row?.state ?? row?.available,
    ]).filter(([key]) => key));
  }
  return value && typeof value === 'object' ? { ...value } : {};
}

function normalizeQuestMap(value) {
  if (Array.isArray(value)) {
    return Object.fromEntries(value.map((row) => {
      const key = row?.quest_id ?? row?.questId ?? row?.id;
      return [text(key), row?.state ?? row?.value ?? row?.status ?? row?.available];
    }).filter(([key]) => key));
  }
  return normalizeBooleanMap(value);
}

function normalizeItemMap(value) {
  if (Array.isArray(value)) {
    return Object.fromEntries(value.map((row) => {
      const key = row?.item_id ?? row?.itemId ?? row?.id;
      const amount = row?.amount ?? row?.quantity ?? row?.count;
      return [text(key), Number.isFinite(Number(amount)) ? Number(amount) : amount];
    }).filter(([key]) => key));
  }
  const normalized = normalizeBooleanMap(value);
  return Object.fromEntries(Object.entries(normalized).map(([key, amount]) => [
    key,
    Number.isFinite(Number(amount)) ? Number(amount) : amount,
  ]));
}

function normalizePosition(value) {
  if (!value || typeof value !== 'object') return null;
  const map = text(value.map ?? value.currentMap ?? value.mapId);
  const x = Number(value.x);
  const y = Number(value.y);
  if (!map) return null;
  return {
    map,
    ...(Number.isSafeInteger(x) ? { x } : {}),
    ...(Number.isSafeInteger(y) ? { y } : {}),
  };
}

function domainFreshness(context, domain) {
  return context?.freshness?.domains?.[domain] ?? 'UNKNOWN';
}

function valuePresent(value) {
  return value !== undefined && value !== null;
}

function requirementEntries(requirements) {
  if (!requirements || typeof requirements !== 'object') return [];
  return Object.entries(requirements).filter(([key, value]) => (
    value !== undefined && value !== null && key !== 'authority' && key !== 'normalizationStatus'
  ));
}

function unknownScriptRequirement(requirement) {
  const predicate = requirement?.authoritativePredicate ?? requirement?.scriptPredicate;
  if (!predicate || typeof predicate !== 'object') {
    return { ...requirement, scriptCondition: 'QUEST_OR_JOB_SCRIPT', authority: 'UNKNOWN' };
  }
  const kind = text(predicate.type ?? predicate.kind).toLowerCase();
  if (kind === 'quest' && valuePresent(predicate.id ?? predicate.questId)) {
    const normalized = {
      quest: text(predicate.id ?? predicate.questId),
    };
    if (valuePresent(predicate.state)) normalized.questState = predicate.state;
    return normalized;
  }
  if (kind === 'job' && valuePresent(predicate.id ?? predicate.jobId)) {
    return { job: text(predicate.id ?? predicate.jobId) };
  }
  if (kind === 'item' && valuePresent(predicate.id ?? predicate.itemId)) {
    return {
      item: text(predicate.id ?? predicate.itemId),
      itemCount: Number(predicate.count ?? predicate.amount ?? 1),
    };
  }
  if (kind === 'zeny' && valuePresent(predicate.minimum ?? predicate.amount)) {
    return { zeny: Number(predicate.minimum ?? predicate.amount) };
  }
  return { ...requirement, scriptCondition: 'QUEST_OR_JOB_SCRIPT', authority: 'UNKNOWN' };
}

export function normalizeRequirementPredicates(requirements = {}) {
  if (!requirements || typeof requirements !== 'object') return {};
  if (requirements.scriptCondition === 'QUEST_OR_JOB_SCRIPT') {
    return unknownScriptRequirement(requirements);
  }
  return { ...requirements };
}

export function createRouteRequirementContext(input = {}) {
  const freshness = normalizeFreshness(input.freshness);
  const context = {
    schemaVersion: ROUTE_REQUIREMENT_CONTEXT_SCHEMA_VERSION,
    characterId: input.characterId ?? null,
    revision: input.revision ?? null,
    observedAt: input.observedAt ?? null,
    freshness,
    quests: normalizeQuestMap(input.quests),
    instances: normalizeBooleanMap(input.instances),
    events: normalizeBooleanMap(input.events),
    scriptConditions: normalizeBooleanMap(input.scriptConditions),
    items: normalizeItemMap(input.items),
    zeny: Number.isFinite(Number(input.zeny)) ? Number(input.zeny) : null,
    savePoint: text(input.savePoint) || null,
    npcs: normalizeBooleanMap(input.npcs),
    position: normalizePosition(input.position),
    character: input.character && typeof input.character === 'object' ? { ...input.character } : {},
  };
  return Object.freeze(context);
}

export function createRouteRequirementContextFromReadModel({
  characterId,
  revision,
  observedAt,
  freshness,
  liveStatus,
  liveCharacter,
  liveInventory,
  liveQuest,
  savePoint,
  npcs,
  instances,
  events,
  scriptConditions,
} = {}) {
  const status = liveStatus && typeof liveStatus === 'object' ? liveStatus : {};
  const character = liveCharacter && typeof liveCharacter === 'object' ? liveCharacter : {};
  const inventoryRows = Array.isArray(liveInventory)
    ? liveInventory
    : (liveInventory?.items ?? liveInventory?.rows ?? []);
  const questRows = Array.isArray(liveQuest)
    ? liveQuest
    : (liveQuest?.quests ?? liveQuest?.rows ?? []);
  return createRouteRequirementContext({
    characterId: characterId ?? status.characterId ?? character.characterId,
    revision: revision ?? status.revision ?? character.revision,
    observedAt: observedAt ?? status.observedAt ?? character.observedAt,
    freshness,
    quests: questRows,
    instances,
    events,
    scriptConditions,
    items: inventoryRows,
    zeny: status.zeny ?? character.zeny,
    savePoint: savePoint ?? status.savePoint ?? character.savePoint,
    npcs,
    position: {
      map: status.map ?? status.currentMap ?? character.map,
      x: status.x ?? character.x,
      y: status.y ?? character.y,
    },
    character: {
      level: character.level ?? character.baseLevel,
      jobLevel: character.jobLevel,
      job: character.job ?? character.classId,
    },
  });
}

function unavailable(domain, reason = 'authoritative_context_not_fresh') {
  return {
    status: REQUIREMENT_STATUS.CONTEXT_UNAVAILABLE,
    reason,
    domain,
    authority: 'UNKNOWN',
  };
}

function locked(reason, domain, authority = 'UNKNOWN') {
  return { status: REQUIREMENT_STATUS.LOCKED_REQUIREMENT, reason, domain, authority };
}

function checkBooleanDomain(context, domain, key) {
  if (domainFreshness(context, domain) !== 'FRESH') return unavailable(domain);
  const value = context?.[domain]?.[key];
  if (value === true || value === 1 || value === '1' || value === 'ACTIVE' || value === 'COMPLETE') return null;
  if (value === false || value === 0 || value === '0' || value === 'INACTIVE' || value === 'LOCKED') {
    return locked(`${domain}_predicate_false`, domain, 'AUTHORITATIVE');
  }
  return locked(`${domain}_predicate_unproven`, domain);
}

export function evaluateRequirement(requirements, context) {
  const normalized = normalizeRequirementPredicates(requirements);
  const entries = requirementEntries(normalized);
  if (!entries.length) return { status: REQUIREMENT_STATUS.READY, reason: null, authority: 'NONE' };

  if (normalized.scriptCondition === 'QUEST_OR_JOB_SCRIPT' || normalized.authority === 'UNKNOWN') {
    return locked('script_requirement_authority_unknown', 'scriptConditions');
  }
  if (normalized.quest !== undefined) {
    const key = text(typeof normalized.quest === 'object' ? normalized.quest.id : normalized.quest);
    const failure = checkBooleanDomain(context, 'quests', key);
    if (failure) return failure;
    const expected = normalized.questState ?? (typeof normalized.quest === 'object' ? normalized.quest.state : undefined);
    if (expected !== undefined && context.quests[key] !== expected) {
      return locked('quest_state_mismatch', 'quests', 'AUTHORITATIVE');
    }
  }
  if (normalized.instance !== undefined) {
    const failure = checkBooleanDomain(context, 'instances', text(normalized.instance));
    if (failure) return failure;
  }
  if (normalized.event !== undefined) {
    const failure = checkBooleanDomain(context, 'events', text(normalized.event));
    if (failure) return failure;
  }
  if (normalized.scriptCondition !== undefined) {
    const failure = checkBooleanDomain(context, 'scriptConditions', text(normalized.scriptCondition));
    if (failure) return failure;
  }
  if (normalized.npcAvailable === false) return locked('npc_unavailable', 'npcs', 'AUTHORITATIVE');
  if (normalized.npc !== undefined) {
    const failure = checkBooleanDomain(context, 'npcs', text(normalized.npc));
    if (failure) return failure;
  }
  if (normalized.savePoint !== undefined) {
    if (domainFreshness(context, 'savePoint') !== 'FRESH') return unavailable('savePoint');
    if (context.savePoint !== text(normalized.savePoint)) return locked('savepoint_mismatch', 'savePoint', 'AUTHORITATIVE');
  }
  if (normalized.item !== undefined) {
    if (domainFreshness(context, 'items') !== 'FRESH') return unavailable('items');
    const required = Number(normalized.itemCount ?? 1);
    const actual = Number(context.items?.[text(normalized.item)] ?? 0);
    if (!Number.isFinite(actual) || actual < required) return locked('item_required', 'items', 'AUTHORITATIVE');
  }
  if (normalized.zeny !== undefined) {
    if (domainFreshness(context, 'zeny') !== 'FRESH') return unavailable('zeny');
    if (!Number.isFinite(context.zeny) || context.zeny < Number(normalized.zeny)) return locked('zeny_required', 'zeny', 'AUTHORITATIVE');
  }
  if (normalized.ticket !== undefined) {
    const ticketId = typeof normalized.ticket === 'string' ? normalized.ticket : normalized.ticketId;
    if (!ticketId) return locked('ticket_identity_unknown', 'items');
    if (domainFreshness(context, 'items') !== 'FRESH') return unavailable('items');
    if (Number(context.items?.[text(ticketId)] ?? 0) < Number(normalized.ticketCount ?? 1)) {
      return locked('ticket_required', 'items', 'AUTHORITATIVE');
    }
  }
  if (normalized.level !== undefined || normalized.jobLevel !== undefined || normalized.job !== undefined) {
    if (domainFreshness(context, 'character') !== 'FRESH') return unavailable('character');
    if (normalized.level !== undefined && Number(context.character?.level) < Number(normalized.level)) return locked('base_level_required', 'character', 'AUTHORITATIVE');
    if (normalized.jobLevel !== undefined && Number(context.character?.jobLevel) < Number(normalized.jobLevel)) return locked('job_level_required', 'character', 'AUTHORITATIVE');
    if (normalized.job !== undefined && text(context.character?.job) !== text(normalized.job)) return locked('job_required', 'character', 'AUTHORITATIVE');
  }
  const supported = new Set([
    'quest', 'questState', 'instance', 'event', 'scriptCondition', 'npcAvailable', 'npc',
    'savePoint', 'item', 'itemCount', 'zeny', 'ticket', 'ticketId', 'ticketCount',
    'level', 'jobLevel', 'job', 'authority', 'normalizationStatus',
  ]);
  const unknownKey = entries.find(([key]) => !supported.has(key));
  if (unknownKey) return locked(`unsupported_requirement:${unknownKey[0]}`, 'scriptConditions');
  return { status: REQUIREMENT_STATUS.READY, reason: null, authority: 'AUTHORITATIVE' };
}

export function contextStatus(context) {
  return context?.freshness?.overall === 'FRESH'
    ? 'FRESH'
    : 'CONTEXT_UNAVAILABLE';
}

export function solverOptionsFromContext(context) {
  return {
    quests: context?.quests ?? {},
    instances: context?.instances ?? {},
    events: context?.events ?? {},
    scriptConditions: context?.scriptConditions ?? {},
    items: context?.items ?? {},
    zeny: context?.zeny ?? 0,
    savePoint: context?.savePoint ?? null,
    npcs: context?.npcs ?? {},
  };
}
