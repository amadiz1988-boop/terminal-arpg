// AC3 — Phase B versioned high-level intent contract.
//
// Boundary rule (GOV4 Rule 2/3): the Life Director decides WHAT, the Persistent
// Agent decides HOW. This contract therefore carries NO low-level route steps,
// NO waypoints, NO mob ids, NO raw utility score. It carries a logical
// destination at most; the adapter (not the Life Director) resolves that into
// PA command arguments.
//
// This module is PURE. It performs no network, DB, rAthena or LLM access.

import { HIGH_LEVEL_ACTIONS } from '../types';
import type { HighLevelAction } from '../types';
import type { HumanAutonomyLevel } from '../autonomy';

export const INTENT_CONTRACT_VERSION = 1;

export const HIGH_LEVEL_ACTION_SET: ReadonlySet<string> = new Set(HIGH_LEVEL_ACTIONS);

export type IntentLifecycleState =
  | 'PROPOSED'
  | 'ACCEPTED'
  | 'EXECUTING'
  | 'COMPLETED'
  | 'FAILED'
  | 'INTERRUPTED'
  | 'EXPIRED';

export const INTENT_LIFECYCLE_STATES: readonly IntentLifecycleState[] = [
  'PROPOSED',
  'ACCEPTED',
  'EXECUTING',
  'COMPLETED',
  'FAILED',
  'INTERRUPTED',
  'EXPIRED',
];

export const TERMINAL_LIFECYCLE_STATES: readonly IntentLifecycleState[] = [
  'COMPLETED',
  'FAILED',
  'INTERRUPTED',
  'EXPIRED',
];

export type IntentReasonCode =
  | 'LIFE_DIRECTOR_SELECTED'
  | 'INVALID_INTENT'
  | 'CAPABILITY_NOT_PASS'
  | 'CAPABILITY_BLOCKED'
  | 'DUPLICATE_INTENT'
  | 'STALE_LIFE_STATE'
  | 'STALE_GENERATION'
  | 'SUPERSEDED_INTENT'
  | 'INTENT_EXPIRED'
  | 'PLAYER_TAKEOVER'
  | 'AUTHORITY_LEVEL_0'
  | 'AUTHORITY_CLAMPED'
  | 'SAFETY_OVERRIDE'
  | 'PA_UNAVAILABLE'
  | 'PA_REJECTED'
  | 'EXECUTION_STARTED'
  | 'PA_COMMAND_COMPLETED'
  | 'PA_COMMAND_FAILED'
  | 'DESTINATION_UNRESOLVED'
  | 'QUEUE_BACKPRESSURE'
  | 'ADAPTER_STOPPED'
  | 'EXECUTION_TIMEOUT';

export const TERMINAL_REASON_CODES: readonly IntentReasonCode[] = [
  'INVALID_INTENT',
  'CAPABILITY_NOT_PASS',
  'CAPABILITY_BLOCKED',
  'DUPLICATE_INTENT',
  'STALE_LIFE_STATE',
  'STALE_GENERATION',
  'SUPERSEDED_INTENT',
  'INTENT_EXPIRED',
  'PLAYER_TAKEOVER',
  'AUTHORITY_LEVEL_0',
  'SAFETY_OVERRIDE',
  'PA_UNAVAILABLE',
  'PA_REJECTED',
  'PA_COMMAND_COMPLETED',
  'PA_COMMAND_FAILED',
  'DESTINATION_UNRESOLVED',
  'QUEUE_BACKPRESSURE',
  'ADAPTER_STOPPED',
  'EXECUTION_TIMEOUT',
];

export interface IntentGoalConstraints {
  /** Hard wall-clock limit for the whole intent. */
  readonly maxDurationMs?: number;
  /** Minimum supply ratio required before execution is allowed. */
  readonly minSupplyRatio?: number;
  /** Do not enter these maps. */
  readonly avoidMaps?: readonly string[];
  /** Whether the character may die as part of the intent. */
  readonly allowDeath?: boolean;
  /** Upper bound on zeny the intent may spend. */
  readonly maxSpendZeny?: number;
}

/**
 * Immutable snapshot of the permission state the Life Director saw when it
 * produced the intent. The adapter re-checks the LIVE authority before
 * execution: a snapshot never grants authority on its own.
 */
export interface IntentPermissionSnapshot {
  readonly autonomyLevel: HumanAutonomyLevel;
  readonly offlineLifeOptIn: boolean;
  readonly grantRevision: number;
  readonly allowedActions: readonly HighLevelAction[];
  readonly capturedAtTick: number;
}

/**
 * A high-level Life Director intent. No route steps, no utility score.
 *
 * `generation` and `lifeStateRevision` implement Part E version/generation
 * semantics; `intentVersion` versions the contract shape itself.
 */
export interface LifeIntent {
  readonly intentId: string;
  readonly characterId: string;
  readonly intentType: HighLevelAction;
  readonly intentVersion: number;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly priority: number;
  readonly reasonCode: IntentReasonCode;
  readonly targetCharacterId?: string;
  readonly logicalDestination?: string;
  readonly targetMap?: string;
  readonly goalConstraints: IntentGoalConstraints;
  readonly permissionSnapshot: IntentPermissionSnapshot;
  readonly decisionTraceRef: string;
  readonly lifeStateVersion: number;
  /** Monotonic Life Director generation that produced this intent. */
  readonly generation: number;
  /** Life state revision (CAS) at production time. */
  readonly lifeStateRevision: number;
}

export interface IntentValidationIssue {
  readonly field: string;
  readonly detail: string;
}

export interface IntentValidationResult {
  readonly valid: boolean;
  readonly issues: readonly IntentValidationIssue[];
}

export class IntentValidationError extends Error {
  readonly issues: readonly IntentValidationIssue[];

  constructor(issues: readonly IntentValidationIssue[]) {
    super(`Invalid LifeIntent: ${issues.map((issue) => `${issue.field} ${issue.detail}`).join('; ')}`);
    this.name = 'IntentValidationError';
    this.issues = issues;
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIsoTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value));
}

/** Fields that must never appear on a Life Intent (low-level execution leak). */
const FORBIDDEN_KEYS: readonly string[] = [
  'route',
  'routeSteps',
  'path',
  'waypoints',
  'portalTo',
  'mobId',
  'skillId',
  'npcName',
  'utilityScore',
  'score',
  'rawScore',
];

export function validateIntent(intent: LifeIntent): IntentValidationResult {
  const issues: IntentValidationIssue[] = [];
  const raw = intent as unknown as Record<string, unknown>;

  if (!isNonEmptyString(intent.intentId)) issues.push({ field: 'intentId', detail: 'required' });
  if (!isNonEmptyString(intent.characterId))
    issues.push({ field: 'characterId', detail: 'required' });
  if (!HIGH_LEVEL_ACTION_SET.has(intent.intentType))
    issues.push({ field: 'intentType', detail: `unknown action ${String(intent.intentType)}` });
  if (intent.intentVersion !== INTENT_CONTRACT_VERSION)
    issues.push({
      field: 'intentVersion',
      detail: `expected ${INTENT_CONTRACT_VERSION}, got ${String(intent.intentVersion)}`,
    });
  if (!isIsoTimestamp(intent.createdAt)) issues.push({ field: 'createdAt', detail: 'invalid ISO' });
  if (!isIsoTimestamp(intent.expiresAt)) issues.push({ field: 'expiresAt', detail: 'invalid ISO' });
  if (isIsoTimestamp(intent.createdAt) && isIsoTimestamp(intent.expiresAt)) {
    if (Date.parse(intent.expiresAt) <= Date.parse(intent.createdAt))
      issues.push({ field: 'expiresAt', detail: 'must be after createdAt' });
  }
  if (!isFiniteNumber(intent.priority)) issues.push({ field: 'priority', detail: 'required' });
  if (!isNonEmptyString(intent.reasonCode)) issues.push({ field: 'reasonCode', detail: 'required' });
  if (!isNonEmptyString(intent.decisionTraceRef))
    issues.push({ field: 'decisionTraceRef', detail: 'required' });
  if (!isFiniteNumber(intent.lifeStateVersion))
    issues.push({ field: 'lifeStateVersion', detail: 'required' });
  if (!isFiniteNumber(intent.generation)) issues.push({ field: 'generation', detail: 'required' });
  if (!isFiniteNumber(intent.lifeStateRevision))
    issues.push({ field: 'lifeStateRevision', detail: 'required' });
  if (intent.goalConstraints === null || typeof intent.goalConstraints !== 'object')
    issues.push({ field: 'goalConstraints', detail: 'required object' });
  if (intent.permissionSnapshot === null || typeof intent.permissionSnapshot !== 'object') {
    issues.push({ field: 'permissionSnapshot', detail: 'required object' });
  } else {
    if (!isNonEmptyString(intent.permissionSnapshot.autonomyLevel))
      issues.push({ field: 'permissionSnapshot.autonomyLevel', detail: 'required' });
    if (!Array.isArray(intent.permissionSnapshot.allowedActions))
      issues.push({ field: 'permissionSnapshot.allowedActions', detail: 'required array' });
    if (!isFiniteNumber(intent.permissionSnapshot.grantRevision))
      issues.push({ field: 'permissionSnapshot.grantRevision', detail: 'required' });
  }

  for (const key of FORBIDDEN_KEYS) {
    if (key in raw && raw[key] !== undefined) {
      issues.push({
        field: key,
        detail: 'low-level execution detail is forbidden on a Life Intent',
      });
    }
  }

  return { valid: issues.length === 0, issues };
}

export function assertValidIntent(intent: LifeIntent): void {
  const result = validateIntent(intent);
  if (!result.valid) throw new IntentValidationError(result.issues);
}
