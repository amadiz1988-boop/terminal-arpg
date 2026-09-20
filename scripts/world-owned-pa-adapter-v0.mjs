import { createHash } from 'node:crypto';

import {
  CONTROL_AUTHORITY,
  MacroGoal,
  applyLifeDirectorEvent,
} from './world-owned-life-director-v0.mjs';

export const ADAPTER_VERSION = 'WORLD_OWNED_PA_ADAPTER_V0';
export const ADAPTER_ORIGIN = 'LIFE_DIRECTOR';

export const PaCapability = Object.freeze({
  AUTO_FARM: 'AUTO_FARM',
  SUPPLY: 'SUPPLY',
  RECOVERING: 'RECOVERING',
  QUEST_RUNTIME: 'QUEST_RUNTIME',
  WAIT: 'WAIT',
});

export const PaExecutionMode = Object.freeze({
  PERSISTENT_AGENT_COMMAND: 'PERSISTENT_AGENT_COMMAND',
  PA_INTERNAL_SUBSTATE: 'PA_INTERNAL_SUBSTATE',
  PA_NATIVE_RECOVERY: 'PA_NATIVE_RECOVERY',
  NOOP: 'NOOP',
});

export const PaResultClass = Object.freeze({
  ACCEPTED: 'ACCEPTED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  REJECTED: 'REJECTED',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
});

export const IdempotencyState = Object.freeze({
  NEW: 'NEW',
  DUPLICATE: 'DUPLICATE',
  STALE: 'STALE',
});

export const LifeIntentType = Object.freeze({
  ...MacroGoal,
  CONTINUE_CURRENT_ACTIVITY: 'CONTINUE_CURRENT_ACTIVITY',
});

const goals = new Set(Object.values(MacroGoal));
const intentTypes = new Set(Object.values(LifeIntentType));
const resultClasses = new Set(Object.values(PaResultClass));
const playerOrigins = new Set(['PLAYER', 'PLAYER_WEB', 'WEB_PLAYER']);
const identifierPattern = /^[A-Za-z0-9_.:-]{1,96}$/;
const reasonCodePattern = /^[A-Z][A-Z0-9_]{0,63}$/;

const capabilityByGoal = Object.freeze({
  [MacroGoal.HUNT]: {
    capability: PaCapability.AUTO_FARM,
    action: 'start_farm',
    executionMode: PaExecutionMode.PERSISTENT_AGENT_COMMAND,
  },
  [MacroGoal.SUPPLY]: {
    capability: PaCapability.SUPPLY,
    action: null,
    executionMode: PaExecutionMode.PA_INTERNAL_SUBSTATE,
  },
  [MacroGoal.RECOVER]: {
    capability: PaCapability.RECOVERING,
    action: null,
    executionMode: PaExecutionMode.PA_NATIVE_RECOVERY,
  },
  [MacroGoal.QUEST]: {
    capability: PaCapability.QUEST_RUNTIME,
    action: 'start_quest',
    executionMode: PaExecutionMode.PERSISTENT_AGENT_COMMAND,
  },
  [MacroGoal.SOCIAL_BREAK]: {
    capability: PaCapability.WAIT,
    action: null,
    executionMode: PaExecutionMode.NOOP,
  },
  [MacroGoal.IDLE]: {
    capability: PaCapability.WAIT,
    action: null,
    executionMode: PaExecutionMode.NOOP,
  },
});

function clone(value) {
  return structuredClone(value);
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])]),
    );
  return value;
}

function stableJson(value) {
  return JSON.stringify(stableValue(value));
}

function deterministicRequestId(characterId, decisionId) {
  const hash = createHash('sha256')
    .update(`${ADAPTER_VERSION}:${characterId}:${decisionId}`)
    .digest('hex')
    .slice(0, 32)
    .split('');
  hash[12] = '5';
  hash[16] = '8';
  return `${hash.slice(0, 8).join('')}-${hash.slice(8, 12).join('')}-${hash.slice(12, 16).join('')}-${hash.slice(16, 20).join('')}-${hash.slice(20).join('')}`;
}

function rejection(reasonCode, idempotencyState = null) {
  return {
    accepted: false,
    resultClass: PaResultClass.REJECTED,
    reasonCode,
    idempotencyState,
    request: null,
  };
}

function assertGoal(value, field, { nullable = false } = {}) {
  if (nullable && value == null) return null;
  if (!goals.has(value)) throw new TypeError(`${field.toUpperCase()}_INVALID`);
  return value;
}

function normalizeIntent(input) {
  const characterId = Number(input.characterId);
  if (!Number.isSafeInteger(characterId) || characterId <= 0)
    throw new TypeError('CHARACTER_ID_INVALID');
  const decisionId = String(input.decisionId ?? '');
  if (!identifierPattern.test(decisionId)) throw new TypeError('DECISION_ID_INVALID');
  const macroGoal = assertGoal(input.macroGoal, 'macro_goal');
  const intentType = String(input.intentType ?? macroGoal);
  if (!intentTypes.has(intentType)) throw new TypeError('INTENT_TYPE_INVALID');
  const worldRevision = Number(input.worldRevision);
  if (!Number.isSafeInteger(worldRevision) || worldRevision < 0)
    throw new TypeError('WORLD_REVISION_INVALID');
  if (!Array.isArray(input.reasonCodes) || input.reasonCodes.length === 0)
    throw new TypeError('REASON_CODES_REQUIRED');
  const reasonCodes = [...new Set(input.reasonCodes.map((value) => String(value)))];
  if (reasonCodes.some((value) => !reasonCodePattern.test(value)))
    throw new TypeError('REASON_CODE_INVALID');
  const capabilityPayload = input.capabilityPayload ?? {};
  if (!capabilityPayload || typeof capabilityPayload !== 'object' || Array.isArray(capabilityPayload))
    throw new TypeError('CAPABILITY_PAYLOAD_INVALID');
  const interrupt = input.interrupt == null ? null : clone(input.interrupt);
  if (interrupt != null && (typeof interrupt !== 'object' || Array.isArray(interrupt)))
    throw new TypeError('INTERRUPT_INVALID');
  return {
    characterId,
    controlAuthority: input.controlAuthority,
    origin: String(input.origin ?? ADAPTER_ORIGIN).toUpperCase(),
    decisionId,
    macroGoal,
    intentType,
    reasonCodes,
    parentGoal: assertGoal(input.parentGoal, 'parent_goal', { nullable: true }),
    interrupt,
    resumeTarget: assertGoal(input.resumeTarget, 'resume_target', { nullable: true }),
    worldRevision,
    capabilityPayload: clone(capabilityPayload),
  };
}

function mappingFor(intent) {
  if (intent.intentType === LifeIntentType.CONTINUE_CURRENT_ACTIVITY)
    return {
      capability: capabilityByGoal[intent.macroGoal].capability,
      action: null,
      executionMode: PaExecutionMode.NOOP,
    };
  return capabilityByGoal[intent.macroGoal];
}

function createRequest(intent) {
  const mapping = mappingFor(intent);
  const requestId = deterministicRequestId(intent.characterId, intent.decisionId);
  return {
    adapterVersion: ADAPTER_VERSION,
    requestId,
    correlationId: requestId,
    characterId: intent.characterId,
    decisionId: intent.decisionId,
    controlAuthority: CONTROL_AUTHORITY,
    origin: ADAPTER_ORIGIN,
    capability: mapping.capability,
    action: mapping.action,
    executionMode: mapping.executionMode,
    payload: {
      macroGoal: intent.macroGoal,
      intentType: intent.intentType,
      parentGoal: intent.parentGoal,
      interrupt: intent.interrupt,
      resumeTarget: intent.resumeTarget,
      parameters: intent.capabilityPayload,
    },
    expectedRevision: intent.worldRevision,
    reasonCodes: [...intent.reasonCodes],
    localOnly: mapping.executionMode === PaExecutionMode.NOOP,
  };
}

function lifeEventFor(request, result) {
  if (result.resultClass === PaResultClass.BLOCKED)
    return { type: 'GOAL_BLOCKED', cause: result.reasonCode ?? 'PA_CAPABILITY_BLOCKED' };
  if (result.resultClass !== PaResultClass.COMPLETED) return null;
  if (request.payload.macroGoal === MacroGoal.SUPPLY)
    return { type: 'SUPPLY_COMPLETE', cause: result.reasonCode ?? 'PA_SUPPLY_COMPLETED' };
  if (request.payload.macroGoal === MacroGoal.RECOVER)
    return { type: 'RECOVER_COMPLETE', cause: result.reasonCode ?? 'PA_RECOVERY_COMPLETED' };
  if (request.payload.macroGoal === MacroGoal.QUEST)
    return { type: 'QUEST_SESSION_COMPLETE', cause: result.reasonCode ?? 'PA_QUEST_COMPLETED' };
  return null;
}

export function capabilityMappingForGoal(goal) {
  assertGoal(goal, 'macro_goal');
  return clone(capabilityByGoal[goal]);
}

export class WorldOwnedPaAdapterV0 {
  constructor() {
    this.decisions = new Map();
    this.latestRevisionByCharacter = new Map();
  }

  translate(input = {}) {
    if (input.controlAuthority !== CONTROL_AUTHORITY)
      return rejection('WORLD_OWNED_AUTHORITY_REQUIRED');
    const origin = String(input.origin ?? ADAPTER_ORIGIN).toUpperCase();
    if (playerOrigins.has(origin)) return rejection('PLAYER_ORIGIN_FORBIDDEN');

    const intent = normalizeIntent(input);
    const decisionKey = `${intent.characterId}:${intent.decisionId}`;
    const signature = stableJson(intent);
    const existing = this.decisions.get(decisionKey);
    if (existing) {
      if (existing.signature !== signature)
        return rejection('IDEMPOTENCY_CONFLICT', IdempotencyState.DUPLICATE);
      return {
        accepted: true,
        resultClass: PaResultClass.ACCEPTED,
        reasonCode: 'IDEMPOTENT_REPLAY',
        idempotencyState: IdempotencyState.DUPLICATE,
        request: clone(existing.request),
      };
    }

    const latestRevision = this.latestRevisionByCharacter.get(intent.characterId);
    if (latestRevision != null && intent.worldRevision < latestRevision)
      return rejection('STALE_REVISION', IdempotencyState.STALE);

    const request = createRequest(intent);
    this.decisions.set(decisionKey, { signature, request: clone(request) });
    this.latestRevisionByCharacter.set(
      intent.characterId,
      Math.max(latestRevision ?? 0, intent.worldRevision),
    );
    return {
      accepted: true,
      resultClass: PaResultClass.ACCEPTED,
      reasonCode: 'PA_CAPABILITY_REQUEST_CREATED',
      idempotencyState: IdempotencyState.NEW,
      request,
    };
  }

  applySimulatedResult(state, request, result = {}) {
    if (state?.CONTROL_AUTHORITY !== CONTROL_AUTHORITY)
      throw new Error('WORLD_OWNED_AUTHORITY_REQUIRED');
    if (!request || request.controlAuthority !== CONTROL_AUTHORITY)
      throw new Error('PA_REQUEST_AUTHORITY_INVALID');
    const resultClass = String(result.resultClass ?? '');
    if (!resultClasses.has(resultClass)) throw new TypeError('PA_RESULT_CLASS_INVALID');
    if (
      result.requestId != null &&
      String(result.requestId) !== String(request.requestId)
    )
      throw new Error('PA_RESULT_CORRELATION_MISMATCH');

    const normalizedResult = {
      requestId: request.requestId,
      correlationId: request.correlationId,
      resultClass,
      reasonCode: result.reasonCode == null ? null : String(result.reasonCode),
      resultingRevision:
        result.resultingRevision == null ? null : Number(result.resultingRevision),
    };
    const lifeEvent = lifeEventFor(request, normalizedResult);
    if (!lifeEvent)
      return { state, request: clone(request), result: normalizedResult, lifeEvent: null, transition: null };
    const transition = applyLifeDirectorEvent(state, lifeEvent);
    return {
      state: transition.state,
      request: clone(request),
      result: normalizedResult,
      lifeEvent,
      transition,
    };
  }
}

