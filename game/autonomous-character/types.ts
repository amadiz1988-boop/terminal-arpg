// AC1 Autonomous Character Core — V1 type contract.
//
// This module is a PURE policy/domain module. It performs no network, database,
// browser, rAthena mutation, filesystem or LLM access. All input is plain
// structured state; all output is a selected intent plus an explainable trace.
//
// Character identity (CharacterKind) is durable and independent from the
// runtime controller that currently owns the character (ControlOwner).
// See docs/autonomous-character/01-IDENTITY_MODEL_FEASIBILITY.md.

// ---------------------------------------------------------------------------
// Module 1 — Character identity
// ---------------------------------------------------------------------------

/**
 * Durable character kind. Never inferred from a controller/process.
 *
 * - HUMAN_PLAYER: a real person owns this character.
 * - AUTONOMOUS_CHARACTER: a persistent character with its own life.
 * - TEST_CHARACTER: provisioned fixture character, excluded from public data.
 */
import type { AffectVector } from './affect/types';

export type CharacterKind = 'HUMAN_PLAYER' | 'AUTONOMOUS_CHARACTER' | 'TEST_CHARACTER';

/** Runtime control dimension, orthogonal to CharacterKind. */
export type ControlOwner =
  | 'NONE'
  | 'PLAYER_CLIENT'
  | 'OPENKORE'
  | 'SERVER_AGENT';

/** Runtime lifecycle dimension, orthogonal to CharacterKind and ControlOwner. */
export type RuntimeState =
  | 'OFFLINE'
  | 'ONLINE'
  | 'IDLE'
  | 'ACTIVE'
  | 'DEAD'
  | 'QUARANTINED'
  | 'RESTARTING';

/** Admin-facing filter groups. Recorded for future UI; not implemented in AC1. */
export interface AdminIdentityFilter {
  readonly all: '全部';
  readonly humanPlayer: '真人玩家';
  readonly autonomousCharacter: '自主角色';
  readonly testCharacter: '測試角色';
}

export interface CharacterIdentity {
  readonly characterId: string;
  readonly characterKind: CharacterKind;
  readonly displayName: string;
  readonly createdAtInGameDay: number;
}

export interface ControllerRuntime {
  readonly controlOwner: ControlOwner;
  readonly runtimeState: RuntimeState;
  /** Automation enabled flag is runtime, NOT identity. */
  readonly automationEnabled: boolean;
  readonly lastRevision: number;
}

/** Identity + current runtime, kept as separate records on purpose. */
export interface CharacterRecord {
  readonly identity: CharacterIdentity;
  readonly runtime: ControllerRuntime;
}

// ---------------------------------------------------------------------------
// Module 2 — Personality traits V1
// ---------------------------------------------------------------------------

export const TRAIT_NAMES = [
  'Sociability',
  'Initiative',
  'Independence',
  'RiskTolerance',
  'Discipline',
  'Curiosity',
  'Empathy',
  'Ambition',
  'Loyalty',
  'Adaptability',
] as const;

export type TraitName = (typeof TRAIT_NAMES)[number];

/** Values are integers 0..100. 50 is the neutral / ordinary baseline. */
export type TraitVector = Readonly<Record<TraitName, number>>;

// ---------------------------------------------------------------------------
// Module 3 — Dynamic needs V1
// ---------------------------------------------------------------------------

export const NEED_NAMES = [
  'Safety',
  'Social',
  'Progress',
  'Wealth',
  'Novelty',
  'Belonging',
] as const;

export type NeedName = (typeof NEED_NAMES)[number];

/** Values are 0..100. High = stronger UNMET need / motivational pressure. */
export type NeedVector = Readonly<Record<NeedName, number>>;

// ---------------------------------------------------------------------------
// Module 4 — Relationship model V1
// ---------------------------------------------------------------------------

export const RELATIONSHIP_DIMENSIONS = [
  'Familiarity',
  'Trust',
  'Respect',
  'Reliance',
  'Affection',
  'RomanticInterest',
  'Conflict',
] as const;

export type RelationshipDimension = (typeof RELATIONSHIP_DIMENSIONS)[number];

export type RelationshipDimensions = Readonly<Record<RelationshipDimension, number>>;

/**
 * Factual reference to a real Event Ledger / relationship event.
 * SharedHistory is a bounded list of these references, never a synthesized
 * scalar and never fabricated by the decision core.
 */
export interface SharedHistoryRef {
  readonly eventId: string;
  readonly eventType: SharedHistoryEventType;
  readonly inGameDay: number;
  readonly tick: number;
  /** Event-ledger facts payload reference, opaque to the decision core. */
  readonly factsRef?: string;
}

export type SharedHistoryEventType =
  | 'PARTY_JOINED'
  | 'PARTY_MEMBER_LEFT'
  | 'HUNTED_TOGETHER'
  | 'QUEST_COMPLETED_TOGETHER'
  | 'HEALED_BY'
  | 'RESCUED_BY'
  | 'HELPED_OTHER'
  | 'PROMISE_KEPT'
  | 'PROMISE_BROKEN'
  | 'SUDDEN_DEPARTURE'
  | 'DEATH_WITNESSED'
  | 'RECOVERY_WITNESSED'
  | 'MEANINGFUL_CONVERSATION'
  | 'REJECTED_INVITATION'
  | 'CONFLICT_EVENT';

export interface RelationshipState {
  readonly fromCharacterId: string;
  readonly toCharacterId: string;
  readonly dimensions: RelationshipDimensions;
  /** Bounded recent factual history references (most recent last). */
  readonly sharedHistory: readonly SharedHistoryRef[];
  /** Last in-game tick at which any relationship delta was applied. */
  readonly lastUpdatedTick: number;
  /** Last tick this direction initiated an interaction toward `to`. */
  readonly lastInteractionTick: number;
}

export interface RelationshipEvent {
  readonly eventId: string;
  readonly fromCharacterId: string;
  readonly toCharacterId: string;
  readonly eventType: SharedHistoryEventType;
  readonly inGameDay: number;
  readonly tick: number;
  readonly factsRef?: string;
}

export interface RelationshipDeltaResult {
  readonly next: RelationshipState;
  readonly appliedDelta: RelationshipDimensions;
  readonly rateLimited: boolean;
  readonly cappedDimensions: readonly RelationshipDimension[];
}

// ---------------------------------------------------------------------------
// Module 5 — Autonomy permissions
// ---------------------------------------------------------------------------

export const PERMISSION_NAMES = [
  'CAN_SELECT_FARM_AREA',
  'CAN_SEEK_PARTY',
  'CAN_INVITE_PLAYER',
  'CAN_SOCIALIZE',
  'CAN_HELP_NEARBY',
  'CAN_EXPLORE',
  'CAN_ACCEPT_QUEST',
  'CAN_SPEND_ZENY_WITHIN_LIMIT',
  'CAN_CHANGE_PRIMARY_EQUIPMENT',
  'CAN_MANAGE_PLAYER_ASSETS',
] as const;

export type PermissionName = (typeof PERMISSION_NAMES)[number];

export type PermissionProfile = Readonly<Record<PermissionName, boolean>>;

// ---------------------------------------------------------------------------
// Module 6 — High-level behavior set V1
// ---------------------------------------------------------------------------

export const HIGH_LEVEL_ACTIONS = [
  'SOLO_FARM',
  'SEEK_PARTY',
  'JOIN_FRIEND',
  'HELP_NEARBY',
  'QUEST',
  'EXPLORE',
  'EARN_MONEY',
  'RETURN_TOWN',
  'SOCIALIZE',
  'IDLE_PERSONAL_TIME',
] as const;

export type HighLevelAction = (typeof HIGH_LEVEL_ACTIONS)[number];

/** Actions that may carry a person target chosen by target selection. */
export const TARGETED_ACTIONS: readonly HighLevelAction[] = [
  'SEEK_PARTY',
  'JOIN_FRIEND',
  'HELP_NEARBY',
  'SOCIALIZE',
];

// ---------------------------------------------------------------------------
// Module 12 — Recent psychological state (derived, not permanent traits)
// ---------------------------------------------------------------------------

export interface RecentPsychologicalState {
  readonly RecentSuccess: number;
  readonly RecentFailure: number;
  readonly SocialSatisfaction: number;
  readonly Frustration: number;
  readonly Confidence: number;
}

// ---------------------------------------------------------------------------
// World / goal input (plain structured state)
// ---------------------------------------------------------------------------

export interface WorldOpportunity {
  /** 0..1 availability of the action in the world right now. */
  readonly availability: number;
  /** 0..100 baseline world value/attractiveness of the action. */
  readonly value: number;
  /** Optional map/area hint for explainability. */
  readonly hint?: string;
}

export interface WorldOpportunityBaseline {
  readonly tick: number;
  readonly opportunities: Readonly<Record<HighLevelAction, WorldOpportunity>>;
  /** Candidate partners currently reachable. */
  readonly availablePartners: readonly string[];
  /**
   * Bounded per-character target candidates. When present the realtime path
   * uses only this subset (O(K)); it never scans `availablePartners`.
   */
  readonly candidatePartners?: Readonly<Record<string, readonly string[]>>;
  /** Characters currently needing help within reach. */
  readonly helpNeededBy: readonly string[];
  /** Whether a quest is currently available/acceptable. */
  readonly questAvailable: boolean;
  /** Whether exploration frontier remains. */
  readonly frontierRemaining: number;
}

export type GoalWeight = Partial<Record<HighLevelAction, number>>;

export interface CharacterGoals {
  readonly weights: GoalWeight;
  /** Goal ids for trace, e.g. "earn_supplies". */
  readonly activeGoalIds: readonly string[];
}

export interface HabitState {
  /** Decayed action counts used as a soft habit signal. */
  readonly counts: Record<HighLevelAction, number>;
}

export interface CooldownState {
  /** key = `${action}` or `${action}:${targetId}` -> tick when it becomes usable. */
  readonly readyAtTick: Record<string, number>;
}

/**
 * Bounded daily social-initiation budget state (AC1R Review 3). Kept separate
 * from cooldowns because it resets per in-game day and is reported as an
 * explicit acceptance guardrail.
 */
export interface SocialGuardState {
  /** `${inGameDay}` -> initiations used that day. */
  readonly initiationsByDay: Readonly<Record<string, number>>;
  /** `${inGameDay}:${targetId}` -> initiations toward that target that day. */
  readonly initiationsByTargetByDay: Readonly<Record<string, number>>;
}

export interface CandidateContext {
  readonly action: HighLevelAction;
  readonly targetId?: string;
  readonly targetRelationship?: RelationshipState;
}

export interface ActionCandidate {
  readonly action: HighLevelAction;
  readonly targetId?: string;
  readonly legal: boolean;
  /** Reason the candidate was filtered out, when illegal. */
  readonly blockedReason?: string;
}

// ---------------------------------------------------------------------------
// Module 8/9/11 — Scoring, inertia, selection
// ---------------------------------------------------------------------------

export interface ScoreContribution {
  readonly PersonalityFit: number;
  readonly NeedPressure: number;
  readonly RelationshipPull: number;
  readonly GoalValue: number;
  readonly WorldOpportunity: number;
  readonly Habit: number;
  readonly CurrentActionInertia: number;
  readonly RiskCost: number;
  readonly CooldownPenalty: number;
  readonly RecentFailurePenalty: number;
  readonly Randomness: number;
  /** AC2A bounded affect modulation (GOV7 Part M). */
  readonly AffectModulation: number;
}

export interface ScoredCandidate {
  readonly action: HighLevelAction;
  readonly targetId?: string;
  readonly contributions: ScoreContribution;
  readonly finalScore: number;
}

export interface DecisionTrace {
  readonly tick: number;
  readonly inGameDay: number;
  readonly characterId: string;
  readonly action: HighLevelAction;
  readonly targetId?: string;
  readonly finalScore: number;
  readonly contributions: ScoreContribution;
  readonly alternatives: readonly ScoredCandidate[];
  readonly topFactors: readonly string[];
  readonly currentAction?: HighLevelAction;
  readonly currentActionScore?: number;
  readonly switchThreshold: number;
  readonly inertiaApplied: boolean;
  /** Non-personality authority that constrained the decision. */
  readonly authorityNotes: readonly string[];
  // --- AC1R Review 10: operator explainability, from real contributions only ---
  /** WHY_THIS_ACTION: top signed factor contributions for the chosen action. */
  readonly whyThisAction: readonly string[];
  /** WHY_NOT_ALTERNATIVE: each rival's score, gap to chosen, and top factor. */
  readonly whyNotAlternatives: readonly string[];
  /** WHY_THIS_TARGET: ranked target contributions for the chosen target. */
  readonly whyThisTarget: readonly string[];
  /** WHAT_CHANGED_SINCE_LAST_DECISION: real deltas vs the previous decision. */
  readonly sinceLastDecision: readonly string[];
  readonly previousAction?: HighLevelAction;
  /** GOV6 semantic affect reason codes (never raw values). */
  readonly affectReasonCodes: readonly string[];
}

export interface DecisionResult {
  readonly action: HighLevelAction;
  readonly targetId?: string;
  readonly trace: DecisionTrace;
}

// ---------------------------------------------------------------------------
// Character aggregate input to the decision core
// ---------------------------------------------------------------------------

export interface AutonomousCharacterState {
  readonly identity: CharacterIdentity;
  readonly traits: TraitVector;
  readonly needs: NeedVector;
  readonly goals: CharacterGoals;
  readonly permissions: PermissionProfile;
  readonly habits: HabitState;
  readonly cooldowns: CooldownState;
  /**
   * Optional bounded daily social-initiation budget. When present the
   * social-guardrail policy is enforced by candidate filtering; when absent
   * only hard action/target cooldowns apply.
   */
  readonly socialGuard?: SocialGuardState;
  readonly recent: RecentPsychologicalState;
  /** AC2A bounded affect input (GOV7 Part M). Optional for pure callers. */
  readonly affect?: AffectVector;
  readonly currentAction?: HighLevelAction;
  readonly currentActionTargetId?: string;
  readonly currentActionStartedTick?: number;
  /**
   * Tick when the current ACTION began, excluding target changes and
   * interrupt re-stamps. Used by minimum-tenure anti-thrash.
   */
  readonly currentActionRunStartTick?: number;
}

export interface WorldSafetyContext {
  /** Authoritative survival constraints. Personality can never override these. */
  readonly survivalEmergency: boolean;
  readonly hpRatio: number;
  readonly supplyOk: boolean;
  readonly dead: boolean;
  /** Hard operator/player command that overrides all psychology. */
  readonly hardCommand?: HighLevelAction;
}

export interface SelectionInput {
  readonly character: AutonomousCharacterState;
  readonly world: WorldOpportunityBaseline;
  readonly safety: WorldSafetyContext;
  readonly relationships: ReadonlyMap<string, RelationshipState>;
  readonly rng: SeededRandomSource;
}

/** Minimal deterministic random source contract. */
export interface SeededRandomSource {
  next(): number;
  fork(label: string): SeededRandomSource;
  readonly seed: number;
}
