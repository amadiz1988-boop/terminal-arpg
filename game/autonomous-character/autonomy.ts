// Module 5b — Human autonomy authority levels (AC1R Review 1).
//
// Product policy: HUMAN_PLAYER autonomy is GRANTED BY THE PLAYER. Autonomy is
// never inferred from connectivity, controller ownership or runtime state.
//
// Accepted architecture (see docs/autonomous-character/REFERENCES.md and
// 00-AUTONOMOUS_CHARACTER_V1_INDEX.md):
//   Life Director      = low-frequency high-level intent selection
//   Social Director    = later target / social-context selection
//   Persistent Agent   = execution
//   rAthena            = world authority
//   Event Ledger       = factual history
//   LLM                = later asynchronous interpretation / dialogue / diary
//
// The LLM never appears in the synchronous behavior-selection path.
//
// This module is pure domain policy. It is NOT wired to production.

import { HIGH_LEVEL_ACTIONS } from './types';
import type {
  CharacterKind,
  ControlOwner,
  HighLevelAction,
  RuntimeState,
} from './types';

// ---------------------------------------------------------------------------
// Level model
// ---------------------------------------------------------------------------

export const HUMAN_AUTONOMY_LEVEL_VALUES = [0, 1, 2, 3] as const;
export type HumanAutonomyLevelValue = (typeof HUMAN_AUTONOMY_LEVEL_VALUES)[number];

export const HUMAN_AUTONOMY_LEVELS = {
  LEVEL_0_MANUAL: 0,
  LEVEL_1_SAFETY_ASSIST: 1,
  LEVEL_2_FARM_AUTONOMY: 2,
  LEVEL_3_OFFLINE_LIFE_AUTONOMY: 3,
} as const;

export type HumanAutonomyLevel = keyof typeof HUMAN_AUTONOMY_LEVELS;

export const HUMAN_AUTONOMY_LEVEL_ORDER: readonly HumanAutonomyLevel[] = [
  'LEVEL_0_MANUAL',
  'LEVEL_1_SAFETY_ASSIST',
  'LEVEL_2_FARM_AUTONOMY',
  'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
];

export const HUMAN_AUTONOMY_LEVEL_MEANING: Readonly<Record<HumanAutonomyLevel, string>> = {
  LEVEL_0_MANUAL: 'Player owns every decision. Life Director has no authority.',
  LEVEL_1_SAFETY_ASSIST: 'Only bounded survival assistance while in danger.',
  LEVEL_2_FARM_AUTONOMY: 'Bounded farm/economy automation; no social or life-direction authority.',
  LEVEL_3_OFFLINE_LIFE_AUTONOMY: 'Explicit opt-in: Life Director may run the character while offline.',
};

/** Actions the Life Director may select at each level. Empty = no authority. */
export const AUTONOMY_LEVEL_ALLOWED_ACTIONS: Readonly<
  Record<HumanAutonomyLevel, readonly HighLevelAction[]>
> = {
  LEVEL_0_MANUAL: [],
  LEVEL_1_SAFETY_ASSIST: ['RETURN_TOWN', 'IDLE_PERSONAL_TIME'],
  LEVEL_2_FARM_AUTONOMY: ['SOLO_FARM', 'EARN_MONEY', 'RETURN_TOWN', 'IDLE_PERSONAL_TIME'],
  LEVEL_3_OFFLINE_LIFE_AUTONOMY: HIGH_LEVEL_ACTIONS,
};

export function autonomyLevelValue(level: HumanAutonomyLevel): HumanAutonomyLevelValue {
  return HUMAN_AUTONOMY_LEVELS[level];
}

export function actionAllowedAtAutonomyLevel(
  level: HumanAutonomyLevel,
  action: HighLevelAction,
): boolean {
  return AUTONOMY_LEVEL_ALLOWED_ACTIONS[level].includes(action);
}

/** Safe fallback when the Life Director intent is outside the granted level. */
export const AUTONOMY_FALLBACK_ACTION: HighLevelAction = 'IDLE_PERSONAL_TIME';

export interface AutonomyClampResult {
  readonly action: HighLevelAction;
  readonly requested: HighLevelAction;
  readonly clamped: boolean;
  readonly reason: string;
}

/**
 * Clamp a Life Director intent to the player-granted level. Clamping can only
 * narrow, never widen: a MANUAL player can never be automated by this call.
 */
export function clampToAutonomyLevel(
  level: HumanAutonomyLevel,
  requested: HighLevelAction,
): AutonomyClampResult {
  if (actionAllowedAtAutonomyLevel(level, requested)) {
    return { action: requested, requested, clamped: false, reason: 'AUTONOMY_LEVEL_ALLOWED' };
  }
  return {
    action: AUTONOMY_FALLBACK_ACTION,
    requested,
    clamped: true,
    reason: `AUTONOMY_LEVEL_CLAMPED:${level}:${requested}->${AUTONOMY_FALLBACK_ACTION}`,
  };
}

// ---------------------------------------------------------------------------
// Grant
// ---------------------------------------------------------------------------

export interface HumanAutonomyGrant {
  readonly characterId: string;
  readonly level: HumanAutonomyLevel;
  /** Who granted the level. Only a player/admin grant is authoritative. */
  readonly grantedBy: 'PLAYER' | 'ADMIN' | 'SYSTEM_DEFAULT';
  readonly grantedAtTick: number;
  /** OFFLINE_LIFE_AUTONOMY additionally requires an explicit opt-in. */
  readonly offlineLifeOptIn: boolean;
}

export const DEFAULT_HUMAN_AUTONOMY_GRANT: Omit<HumanAutonomyGrant, 'characterId' | 'grantedAtTick'> = {
  level: 'LEVEL_0_MANUAL',
  grantedBy: 'SYSTEM_DEFAULT',
  offlineLifeOptIn: false,
};

export interface CreateAutonomyGrantInput {
  readonly characterId: string;
  readonly level?: HumanAutonomyLevel;
  readonly grantedBy?: HumanAutonomyGrant['grantedBy'];
  readonly grantedAtTick?: number;
  readonly offlineLifeOptIn?: boolean;
}

export function createHumanAutonomyGrant(input: CreateAutonomyGrantInput): HumanAutonomyGrant {
  if (!input.characterId) throw new Error('characterId is required');
  const level = input.level ?? DEFAULT_HUMAN_AUTONOMY_GRANT.level;
  const grantedBy = input.grantedBy ?? DEFAULT_HUMAN_AUTONOMY_GRANT.grantedBy;
  const offlineLifeOptIn = input.offlineLifeOptIn ?? false;
  // LEVEL_3 without an explicit opt-in is downgraded, never upgraded silently.
  const effective =
    level === 'LEVEL_3_OFFLINE_LIFE_AUTONOMY' && !offlineLifeOptIn
      ? 'LEVEL_2_FARM_AUTONOMY'
      : level;
  return {
    characterId: input.characterId,
    level: effective,
    grantedBy,
    grantedAtTick: input.grantedAtTick ?? 0,
    offlineLifeOptIn: effective === 'LEVEL_3_OFFLINE_LIFE_AUTONOMY' ? true : false,
  };
}

// ---------------------------------------------------------------------------
// Life Director authority
// ---------------------------------------------------------------------------

export interface LifeDirectorRuntimeView {
  readonly controlOwner: ControlOwner;
  readonly runtimeState: RuntimeState;
}

export interface LifeDirectorAuthorityContext {
  readonly runtime: LifeDirectorRuntimeView;
  /** True only when a real player client is currently connected. */
  readonly playerConnected: boolean;
}

export interface LifeDirectorAuthority {
  readonly allowed: boolean;
  readonly reason: string;
}

/**
 * Decide whether the Life Director may select intent for this character.
 *
 * Key product rule: a HUMAN_PLAYER is never automated merely because they
 * disconnected. Life Director authority for a human exists only when the
 * player explicitly granted LEVEL_3_OFFLINE_LIFE_AUTONOMY and opted in.
 */
export function lifeDirectorAuthority(
  kind: CharacterKind,
  grant: HumanAutonomyGrant,
  ctx: LifeDirectorAuthorityContext,
): LifeDirectorAuthority {
  if (kind === 'AUTONOMOUS_CHARACTER') {
    if (ctx.runtime.runtimeState === 'QUARANTINED') {
      return { allowed: false, reason: 'AUTONOMOUS_CHARACTER_QUARANTINED' };
    }
    return { allowed: true, reason: 'AUTONOMOUS_CHARACTER_INTRINSIC' };
  }

  // TEST_CHARACTER is intentionally separate from both human and autonomous.
  if (kind === 'TEST_CHARACTER') {
    return { allowed: true, reason: 'TEST_CHARACTER_INTRINSIC' };
  }

  // HUMAN_PLAYER
  if (ctx.playerConnected) {
    return { allowed: false, reason: 'PLAYER_CLIENT_HAS_CONTROL' };
  }
  if (ctx.runtime.controlOwner === 'PLAYER_CLIENT') {
    return { allowed: false, reason: 'PLAYER_CLIENT_HAS_CONTROL' };
  }
  if (ctx.runtime.controlOwner === 'OPENKORE') {
    return { allowed: false, reason: 'NON_CANONICAL_CONTROLLER' };
  }
  if (grant.level !== 'LEVEL_3_OFFLINE_LIFE_AUTONOMY') {
    return { allowed: false, reason: `HUMAN_AUTONOMY_LEVEL_${grant.level}_NO_LIFE_DIRECTOR` };
  }
  if (!grant.offlineLifeOptIn) {
    return { allowed: false, reason: 'OFFLINE_LIFE_AUTONOMY_NOT_OPTED_IN' };
  }
  if (ctx.runtime.controlOwner !== 'NONE' && ctx.runtime.controlOwner !== 'SERVER_AGENT') {
    return { allowed: false, reason: 'NO_ELIGIBLE_OFFLINE_CONTROLLER' };
  }
  return { allowed: true, reason: 'HUMAN_GRANTED_OFFLINE_LIFE_AUTONOMY' };
}

/**
 * Whether a HUMAN_PLAYER may use SERVER_AGENT execution without becoming an
 * AUTONOMOUS_CHARACTER. Identity is durable; execution ownership is runtime.
 */
export function humanMayUseServerAgentExecution(kind: CharacterKind): boolean {
  return kind === 'HUMAN_PLAYER';
}
