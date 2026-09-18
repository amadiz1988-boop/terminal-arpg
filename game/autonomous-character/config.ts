// AC1 Autonomous Character Core — V1 policy / configuration.
//
// EVERY weight, rate, cap and coefficient used by the decision core lives here
// as explicit, inspectable data. No behavioral magic numbers are scattered
// through the implementation.
//
// These are V1 tunable POLICY values, not claimed psychological truths.
// See docs/autonomous-character/00-AUTONOMOUS_CHARACTER_V1_INDEX.md.

import type {
  HighLevelAction,
  NeedName,
  PermissionProfile,
  SharedHistoryEventType,
  TraitName,
} from './types';
import { HIGH_LEVEL_ACTIONS, NEED_NAMES, TRAIT_NAMES } from './types';

// ---------------------------------------------------------------------------
// Module 2 — Personality trait definitions + drift policy
// ---------------------------------------------------------------------------

export interface TraitDefinition {
  readonly name: TraitName;
  readonly meaning: string;
  readonly at0: string;
  readonly at50: string;
  readonly at100: string;
  readonly behaviorsAffected: readonly HighLevelAction[];
  readonly behaviorsNotAffected: readonly HighLevelAction[];
  readonly allowedNaturalDriftPerDay: number;
  readonly prohibitedInterpretation: string;
}

const ALL_ACTIONS = HIGH_LEVEL_ACTIONS;
const NONE_AFFECTED: readonly HighLevelAction[] = [];

/**
 * Trait semantics. Each trait is descriptive, never moral. No trait means
 * "good" or "bad"; high and low values are both ordinary.
 */
export const TRAIT_DEFINITIONS: Readonly<Record<TraitName, TraitDefinition>> = {
  Sociability: {
    name: 'Sociability',
    meaning: 'Tendency to seek and enjoy the company of others.',
    at0: 'Strongly prefers solitude; social contact is draining.',
    at50: 'Comfortable alone or in company.',
    at100: 'Strongly drawn to company; seeks social contact.',
    behaviorsAffected: ['SEEK_PARTY', 'JOIN_FRIEND', 'SOCIALIZE', 'HELP_NEARBY', 'SOLO_FARM'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.15,
    prohibitedInterpretation: 'Not a measure of kindness, worth or mental health.',
  },
  Initiative: {
    name: 'Initiative',
    meaning: 'Tendency to start activities rather than wait.',
    at0: 'Reactive; waits for external prompting.',
    at50: 'Balanced between acting and waiting.',
    at100: 'Proactively starts activities and goals.',
    behaviorsAffected: ['QUEST', 'EXPLORE', 'SEEK_PARTY', 'EARN_MONEY', 'IDLE_PERSONAL_TIME'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.15,
    prohibitedInterpretation: 'Not productivity or moral diligence.',
  },
  Independence: {
    name: 'Independence',
    meaning: 'Preference for self-directed activity without relying on others.',
    at0: 'Prefers to rely on and act with others.',
    at50: 'Flexible about acting alone or together.',
    at100: 'Prefers to operate alone and self-direct.',
    behaviorsAffected: ['SOLO_FARM', 'EXPLORE', 'SEEK_PARTY', 'JOIN_FRIEND', 'SOCIALIZE'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.12,
    prohibitedInterpretation: 'Not antisociality or refusal to cooperate when needed.',
  },
  RiskTolerance: {
    name: 'RiskTolerance',
    meaning: 'Willingness to accept danger or loss for potential gain.',
    at0: 'Avoids danger; strongly prefers safe options.',
    at50: 'Accepts ordinary risk.',
    at100: 'Seeks high-risk, high-reward activity.',
    behaviorsAffected: ['SOLO_FARM', 'EXPLORE', 'QUEST', 'EARN_MONEY', 'RETURN_TOWN'],
    behaviorsNotAffected: NONE_AFFECTED,
    allowedNaturalDriftPerDay: 0.18,
    prohibitedInterpretation:
      'Never overrides authoritative survival/death/supply constraints or safety authority.',
  },
  Discipline: {
    name: 'Discipline',
    meaning: 'Tendency to sustain structured, repeated effort.',
    at0: 'Spontaneous; easily leaves routine.',
    at50: 'Moderate routine tolerance.',
    at100: 'Sustains structured routine and long grinds.',
    behaviorsAffected: ['SOLO_FARM', 'EARN_MONEY', 'QUEST', 'IDLE_PERSONAL_TIME'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.12,
    prohibitedInterpretation: 'Not obedience or moral virtue.',
  },
  Curiosity: {
    name: 'Curiosity',
    meaning: 'Tendency to seek novelty, discovery and new information.',
    at0: 'Prefers the familiar and predictable.',
    at50: 'Open to occasional novelty.',
    at100: 'Actively seeks unexplored places and new experiences.',
    behaviorsAffected: ['EXPLORE', 'QUEST', 'SOCIALIZE', 'SEEK_PARTY'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.2,
    prohibitedInterpretation: 'Not intelligence or competence.',
  },
  Empathy: {
    name: 'Empathy',
    meaning: 'Tendency to notice and respond to others\u2019 circumstances.',
    at0: 'Rarely oriented toward others\u2019 states.',
    at50: 'Attentive to others when it is relevant.',
    at100: 'Strongly oriented toward helping and understanding others.',
    behaviorsAffected: ['HELP_NEARBY', 'JOIN_FRIEND', 'SOCIALIZE', 'SEEK_PARTY'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.12,
    prohibitedInterpretation: 'Not self-sacrifice, subservience or romantic interest.',
  },
  Ambition: {
    name: 'Ambition',
    meaning: 'Tendency to pursue advancement, status and wealth.',
    at0: 'Content with the present; little drive to advance.',
    at50: 'Ordinary drive to improve.',
    at100: 'Strongly driven to advance and accumulate.',
    behaviorsAffected: ['EARN_MONEY', 'QUEST', 'SOLO_FARM', 'IDLE_PERSONAL_TIME'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.18,
    prohibitedInterpretation: 'Not greed as a moral judgment; not permission to exploit players.',
  },
  Loyalty: {
    name: 'Loyalty',
    meaning: 'Tendency to prioritize known companions and prior commitments.',
    at0: 'Weak attachment to prior companions or commitments.',
    at50: 'Honors commitments when convenient.',
    at100: 'Strongly prioritizes known companions and commitments.',
    behaviorsAffected: ['JOIN_FRIEND', 'HELP_NEARBY', 'SEEK_PARTY', 'SOCIALIZE'],
    behaviorsNotAffected: ['RETURN_TOWN'],
    allowedNaturalDriftPerDay: 0.12,
    prohibitedInterpretation:
      'Not ownership of another character; never obligates another character to respond.',
  },
  Adaptability: {
    name: 'Adaptability',
    meaning: 'Tendency to adjust plans when conditions change.',
    at0: 'Prefers to persist with an existing plan.',
    at50: 'Adjusts when change is clearly better.',
    at100: 'Readily changes plans to fit conditions.',
    behaviorsAffected: ALL_ACTIONS,
    behaviorsNotAffected: NONE_AFFECTED,
    allowedNaturalDriftPerDay: 0.15,
    prohibitedInterpretation: 'Not indecisiveness or lack of character.',
  },
};

/** Major events that may produce bounded personality drift. */
export type PersonalityDriftEventKind =
  | 'NORMAL_DAY'
  | 'DEATH'
  | 'RESCUED'
  | 'REJECTED_INVITATION'
  | 'QUEST_COMPLETED_TOGETHER'
  | 'PROMISE_BROKEN'
  | 'BETRAYAL'
  | 'LONG_ABSENCE';

export interface PersonalityDriftPolicy {
  /** Max absolute change per trait from ordinary daily drift. */
  readonly normalDailyDriftCap: number;
  /** Max absolute change from a single major event before daily cap. */
  readonly majorEventDriftCap: number;
  /** Max absolute change per trait per in-game day, whatever the cause. */
  readonly dailyTotalDriftCap: number;
  /** Major events that may produce bounded drift and their per-event cap. */
  readonly majorEventWeights: Readonly<Record<Exclude<PersonalityDriftEventKind, 'NORMAL_DAY'>, number>>;
}

export const PERSONALITY_DRIFT_POLICY: PersonalityDriftPolicy = {
  normalDailyDriftCap: 0.25,
  majorEventDriftCap: 2.0,
  dailyTotalDriftCap: 3.0,
  majorEventWeights: {
    DEATH: 1.0,
    RESCUED: 0.6,
    REJECTED_INVITATION: 0.4,
    QUEST_COMPLETED_TOGETHER: 0.5,
    PROMISE_BROKEN: 0.8,
    BETRAYAL: 1.0,
    LONG_ABSENCE: 0.5,
  },
};

// ---------------------------------------------------------------------------
// Module 7 — Personality / action weight matrix
//
// Rows: trait. Columns: high-level action. Values are bounded -3..+3.
// -3 strong inhibition, 0 neutral, +3 strong promotion.
// ---------------------------------------------------------------------------

export type TraitActionMatrix = Readonly<
  Record<TraitName, Readonly<Record<HighLevelAction, number>>>
>;

export const PERSONALITY_ACTION_WEIGHT_MATRIX: TraitActionMatrix = {
  Sociability: {
    SOLO_FARM: -3, SEEK_PARTY: 3, JOIN_FRIEND: 3, HELP_NEARBY: 2, QUEST: 0,
    EXPLORE: 1, EARN_MONEY: -1, RETURN_TOWN: 1, SOCIALIZE: 3, IDLE_PERSONAL_TIME: -1,
  },
  Initiative: {
    SOLO_FARM: 1, SEEK_PARTY: 2, JOIN_FRIEND: 1, HELP_NEARBY: 1, QUEST: 2,
    EXPLORE: 2, EARN_MONEY: 1, RETURN_TOWN: 0, SOCIALIZE: 1, IDLE_PERSONAL_TIME: -3,
  },
  Independence: {
    SOLO_FARM: 3, SEEK_PARTY: -2, JOIN_FRIEND: -1, HELP_NEARBY: 0, QUEST: 1,
    EXPLORE: 2, EARN_MONEY: 1, RETURN_TOWN: 1, SOCIALIZE: -1, IDLE_PERSONAL_TIME: 1,
  },
  RiskTolerance: {
    SOLO_FARM: 2, SEEK_PARTY: 0, JOIN_FRIEND: 0, HELP_NEARBY: 1, QUEST: 1,
    EXPLORE: 2, EARN_MONEY: 1, RETURN_TOWN: -1, SOCIALIZE: 0, IDLE_PERSONAL_TIME: -1,
  },
  Discipline: {
    SOLO_FARM: 2, SEEK_PARTY: 1, JOIN_FRIEND: 0, HELP_NEARBY: 1, QUEST: 3,
    EXPLORE: -1, EARN_MONEY: 2, RETURN_TOWN: 1, SOCIALIZE: 0, IDLE_PERSONAL_TIME: -2,
  },
  Curiosity: {
    SOLO_FARM: -1, SEEK_PARTY: 1, JOIN_FRIEND: 1, HELP_NEARBY: 0, QUEST: 2,
    EXPLORE: 3, EARN_MONEY: 0, RETURN_TOWN: -1, SOCIALIZE: 1, IDLE_PERSONAL_TIME: 1,
  },
  Empathy: {
    SOLO_FARM: -1, SEEK_PARTY: 1, JOIN_FRIEND: 2, HELP_NEARBY: 3, QUEST: 0,
    EXPLORE: 0, EARN_MONEY: -1, RETURN_TOWN: 1, SOCIALIZE: 2, IDLE_PERSONAL_TIME: 0,
  },
  Ambition: {
    SOLO_FARM: 2, SEEK_PARTY: 1, JOIN_FRIEND: 0, HELP_NEARBY: -1, QUEST: 2,
    EXPLORE: 1, EARN_MONEY: 3, RETURN_TOWN: 0, SOCIALIZE: -1, IDLE_PERSONAL_TIME: -3,
  },
  Loyalty: {
    SOLO_FARM: 0, SEEK_PARTY: 1, JOIN_FRIEND: 3, HELP_NEARBY: 3, QUEST: 1,
    EXPLORE: 0, EARN_MONEY: 0, RETURN_TOWN: 1, SOCIALIZE: 1, IDLE_PERSONAL_TIME: -1,
  },
  Adaptability: {
    SOLO_FARM: 1, SEEK_PARTY: 1, JOIN_FRIEND: 1, HELP_NEARBY: 1, QUEST: 1,
    EXPLORE: 1, EARN_MONEY: 1, RETURN_TOWN: 1, SOCIALIZE: 1, IDLE_PERSONAL_TIME: 1,
  },
};

// ---------------------------------------------------------------------------
// Module 3 — Need dynamics table
// ---------------------------------------------------------------------------

export interface NeedDefinition {
  readonly name: NeedName;
  readonly meaning: string;
  readonly highMeans: string;
  /** Passive pressure change per tick when no relevant event occurs. */
  readonly passivePerTick: number;
  /** Max absolute need change from a single tick/event. */
  readonly maxDeltaPerTick: number;
}

export const NEED_DEFINITIONS: Readonly<Record<NeedName, NeedDefinition>> = {
  Safety: {
    name: 'Safety',
    meaning: 'Perceived unmet need for survival and security.',
    highMeans: 'Feels exposed/damaged; seeks safe recovery.',
    passivePerTick: 0.02,
    maxDeltaPerTick: 12,
  },
  Social: {
    name: 'Social',
    meaning: 'Unmet need for social contact.',
    highMeans: 'Wants to interact with others.',
    passivePerTick: 0.06,
    maxDeltaPerTick: 12,
  },
  Progress: {
    name: 'Progress',
    meaning: 'Unmet need for advancement and achievement.',
    highMeans: 'Feels stagnant; wants meaningful progress.',
    passivePerTick: 0.05,
    maxDeltaPerTick: 12,
  },
  Wealth: {
    name: 'Wealth',
    meaning: 'Unmet need for resources and Zeny.',
    highMeans: 'Resource shortage pressure.',
    passivePerTick: 0.03,
    maxDeltaPerTick: 12,
  },
  Novelty: {
    name: 'Novelty',
    meaning: 'Unmet need for new experience; rises under repetition.',
    highMeans: 'Bored with routine; seeks new activity.',
    passivePerTick: 0.04,
    maxDeltaPerTick: 12,
  },
  Belonging: {
    name: 'Belonging',
    meaning: 'Unmet need to be part of a group or bond.',
    highMeans: 'Wants group membership and shared activity.',
    passivePerTick: 0.04,
    maxDeltaPerTick: 12,
  },
};

/** Deterministic need update rules: event -> per-need delta. */
export type NeedDynamicsRule = Readonly<Record<NeedName, number>>;

export interface NeedDynamicsTable {
  readonly passive: Readonly<Record<NeedName, number>>;
  readonly actions: Readonly<Record<HighLevelAction, NeedDynamicsRule>>;
  readonly events: Readonly<Record<string, NeedDynamicsRule>>;
}

const RULE = (safety = 0, social = 0, progress = 0, wealth = 0, novelty = 0, belonging = 0): NeedDynamicsRule => ({
  Safety: safety, Social: social, Progress: progress, Wealth: wealth, Novelty: novelty, Belonging: belonging,
});

/**
 * NEED_DYNAMICS_TABLE.
 * Positive values raise unmet-need pressure; negative values satisfy/reduce it.
 * All coefficients are policy, not hidden magic numbers.
 */
export const NEED_DYNAMICS_TABLE: NeedDynamicsTable = {
  passive: {
    Safety: NEED_DEFINITIONS.Safety.passivePerTick,
    Social: NEED_DEFINITIONS.Social.passivePerTick,
    Progress: NEED_DEFINITIONS.Progress.passivePerTick,
    Wealth: NEED_DEFINITIONS.Wealth.passivePerTick,
    Novelty: NEED_DEFINITIONS.Novelty.passivePerTick,
    Belonging: NEED_DEFINITIONS.Belonging.passivePerTick,
  },
  actions: {
    SOLO_FARM: RULE(-1.5, 1.5, -3.0, -1.5, 1.8, 1.4),
    SEEK_PARTY: RULE(-0.5, -3.0, -0.5, 0, -1.0, -3.5),
    JOIN_FRIEND: RULE(-0.5, -3.0, -0.8, 0, -1.5, -3.5),
    HELP_NEARBY: RULE(-0.5, -2.0, -0.5, -0.5, 0, -2.0),
    QUEST: RULE(0.3, 0.8, -3.5, -0.8, -2.5, 0.4),
    EXPLORE: RULE(1.0, 0.8, -1.5, -0.3, -4.0, 0.8),
    EARN_MONEY: RULE(-0.3, 1.0, -0.8, -4.0, 1.2, 0.8),
    RETURN_TOWN: RULE(-6.0, 0.4, 0.5, -0.2, 0.6, 0.3),
    SOCIALIZE: RULE(-0.5, -3.5, 0, 0, -1.0, -2.5),
    IDLE_PERSONAL_TIME: RULE(-1.0, 1.2, 1.5, 0.5, -0.5, 1.5),
  },
  events: {
    DEATH: RULE(10.0, 0, -1.0, -0.5, 0, 0),
    RECOVERY: RULE(-8.0, 0, 0, 0, 0, 0),
    RESCUED: RULE(-4.0, -1.0, 0, -0.5, 0, -1.0),
    REPEATED_FAILURE: RULE(4.0, 0, 2.5, 0, 0, 0),
    REPETITIVE_FARM: RULE(0, 0, -0.5, -0.5, 5.0, 0.5),
    RESOURCE_SHORTAGE: RULE(0, 0, 0, 8.0, 0, 0),
    GROUP_SUCCESS: RULE(0, -2.0, -1.0, -0.5, -1.0, -5.0),
    QUEST_COMPLETED: RULE(0, 0, -5.0, -1.0, -2.0, -0.5),
    LEVEL_UP: RULE(0, 0, -4.5, 0, -1.0, -0.5),
    PARTY_REJECTED: RULE(0, 1.5, 1.0, 0, 0, 4.0),
    LONELY: RULE(0, 3.0, 0, 0, 0, 3.0),
  },
};

// ---------------------------------------------------------------------------
// Module 9 — Behavior inertia / switching
// ---------------------------------------------------------------------------

export interface InertiaPolicy {
  /** Flat bonus added to the currently-running action. */
  readonly inertiaBonus: number;
  /** A new ordinary action must beat current + threshold to replace it. */
  readonly switchThreshold: number;
  /** Inertia decays per tick after long tenure, never below floor. */
  readonly inertiaDecayPerTick: number;
  readonly inertiaFloor: number;
  /**
   * Minimum ticks an ordinary action is held before it may be replaced, even
   * when a rival clearly outscores it. Safety/authority/hard-command and
   * unavailable-current cases bypass this. Units: ticks (1 tick = 15 in-game
   * minutes, see TICK_DURATION_MODEL). Reason: prevents sub-15-minute
   * "life direction" flipping that reads as thrashing.
   */
  readonly minActionTenureTicks: number;
}

export const INERTIA_POLICY: InertiaPolicy = {
  inertiaBonus: 8,
  switchThreshold: 3,
  inertiaDecayPerTick: 0.15,
  inertiaFloor: 2,
  minActionTenureTicks: 8,
};

/** Events that may override inertia immediately. */
export const INERTIA_INTERRUPT_EVENTS: readonly string[] = [
  'DEATH',
  'SURVIVAL_EMERGENCY',
  'SUPPLY_FAILURE',
  'QUEST_COMPLETED',
  'PARTY_REQUEST',
  'TRUSTED_FRIEND_EMERGENCY',
  'DIRECT_COMMAND',
];

// ---------------------------------------------------------------------------
// Module 10 — Cooldowns
// ---------------------------------------------------------------------------

export interface CooldownPolicy {
  /** action -> base cooldown ticks. */
  readonly actionCooldowns: Readonly<Partial<Record<HighLevelAction, number>>>;
  /** target-scoped social cooldowns (ticks). */
  readonly socialTargetCooldowns: Readonly<Partial<Record<HighLevelAction, number>>>;
  /** Extra cooldown ticks added after a rejection. */
  readonly rejectionExtra: number;
  /** Hard cap on any accumulated cooldown. */
  readonly maxCooldown: number;
  /** Score penalty per remaining cooldown tick. */
  readonly penaltyPerTick: number;
  /** Maximum score penalty from cooldown. */
  readonly maxPenalty: number;
}

export const COOLDOWN_POLICY: CooldownPolicy = {
  actionCooldowns: {
    SOLO_FARM: 0,
    SEEK_PARTY: 6,
    HELP_NEARBY: 6,
    SOCIALIZE: 14,
    JOIN_FRIEND: 10,
    EARN_MONEY: 6,
  },
  socialTargetCooldowns: {
    SEEK_PARTY: 36,
    JOIN_FRIEND: 36,
    SOCIALIZE: 36,
    HELP_NEARBY: 24,
  },
  rejectionExtra: 48,
  maxCooldown: 96,
  penaltyPerTick: 2.5,
  maxPenalty: 40,
};

// ---------------------------------------------------------------------------
// Module 11 — Randomness / selection
// ---------------------------------------------------------------------------

export interface RandomnessPolicy {
  readonly topN: number;
  /** Softmax temperature applied to (score - bestScore). */
  readonly temperature: number;
  /** Bounded additive noise applied per candidate. */
  readonly noiseAmplitude: number;
  /** Hard guard: never let noise make an unsafe low-rank action win. */
  readonly maxNoiseShareOfGap: number;
}

export const RANDOMNESS_POLICY: RandomnessPolicy = {
  topN: 3,
  temperature: 6,
  noiseAmplitude: 2.5,
  maxNoiseShareOfGap: 0.5,
};

// ---------------------------------------------------------------------------
// Module 3/7/8 — Component scales for BehaviorScore
// ---------------------------------------------------------------------------

export interface ScoreScales {
  readonly personality: number;
  readonly needPressure: number;
  readonly relationshipPull: number;
  readonly goalValue: number;
  readonly worldOpportunity: number;
  readonly habit: number;
  readonly risk: number;
  readonly recentFailure: number;
  readonly successBias: number;
}

/**
 * AC1R Review 2 rebalance. GoalValue/WorldOpportunity were ~10x smaller than
 * NeedPressure, so explicit goals and world opportunity could not steer
 * behavior (e.g. a merchant with EXPLORE/EARN goals lived in SEEK_PARTY).
 * Scales are chosen so the two intrinsic drivers (PersonalityFit, NeedPressure)
 * remain the largest but no single ceiling exceeds SCORE_COMPONENT_MAX_SHARE.
 */
export const SCORE_SCALES: ScoreScales = {
  personality: 2.0,
  needPressure: 3.0,
  relationshipPull: 4.0,
  goalValue: 12.0,
  worldOpportunity: 12.0,
  habit: 2.0,
  risk: 8.0,
  recentFailure: 10.0,
  successBias: 4.0,
};

/** Per-action intrinsic risk 0..1 before RiskTolerance modulation. */
export const ACTION_BASE_RISK: Readonly<Record<HighLevelAction, number>> = {
  SOLO_FARM: 0.55,
  SEEK_PARTY: 0.2,
  JOIN_FRIEND: 0.25,
  HELP_NEARBY: 0.4,
  QUEST: 0.45,
  EXPLORE: 0.6,
  EARN_MONEY: 0.35,
  RETURN_TOWN: 0.02,
  SOCIALIZE: 0.05,
  IDLE_PERSONAL_TIME: 0.0,
};

/** Per-need pressure weight per action (0..3). */
export type NeedActionPressure = Readonly<
  Record<NeedName, Readonly<Record<HighLevelAction, number>>>
>;

export const NEED_ACTION_PRESSURE: NeedActionPressure = {
  Safety: {
    SOLO_FARM: -2, SEEK_PARTY: 0, JOIN_FRIEND: 0, HELP_NEARBY: 0, QUEST: -1,
    EXPLORE: -1, EARN_MONEY: -1, RETURN_TOWN: 3, SOCIALIZE: 0, IDLE_PERSONAL_TIME: 1,
  },
  Social: {
    SOLO_FARM: -1, SEEK_PARTY: 2, JOIN_FRIEND: 2, HELP_NEARBY: 1, QUEST: 0,
    EXPLORE: 0, EARN_MONEY: 0, RETURN_TOWN: 0, SOCIALIZE: 3, IDLE_PERSONAL_TIME: -1,
  },
  Progress: {
    SOLO_FARM: 2, SEEK_PARTY: 0, JOIN_FRIEND: 0, HELP_NEARBY: 1, QUEST: 3,
    EXPLORE: 1, EARN_MONEY: 1, RETURN_TOWN: 0, SOCIALIZE: 0, IDLE_PERSONAL_TIME: -2,
  },
  Wealth: {
    SOLO_FARM: 1, SEEK_PARTY: 0, JOIN_FRIEND: 0, HELP_NEARBY: 0, QUEST: 1,
    EXPLORE: 0, EARN_MONEY: 3, RETURN_TOWN: 0, SOCIALIZE: 0, IDLE_PERSONAL_TIME: -1,
  },
  Novelty: {
    SOLO_FARM: -2, SEEK_PARTY: 1, JOIN_FRIEND: 1, HELP_NEARBY: 0, QUEST: 2,
    EXPLORE: 3, EARN_MONEY: -1, RETURN_TOWN: -1, SOCIALIZE: 0, IDLE_PERSONAL_TIME: 0,
  },
  Belonging: {
    SOLO_FARM: -2, SEEK_PARTY: 3, JOIN_FRIEND: 3, HELP_NEARBY: 1, QUEST: 0,
    EXPLORE: 0, EARN_MONEY: 0, RETURN_TOWN: 0, SOCIALIZE: 2, IDLE_PERSONAL_TIME: -1,
  },
};

/** Habit decay per tick (counts decay toward zero). */
export const HABIT_DECAY_PER_TICK = 0.985;

// ---------------------------------------------------------------------------
// Module 4 — Relationship rules
// ---------------------------------------------------------------------------

export interface RelationshipPolicy {
  readonly initialDimensions: Record<string, number>;
  readonly dimensionCaps: Readonly<Record<string, { min: number; max: number }>>;
  /** Rate limit: max total positive delta applied in one tick per pair. */
  readonly maxPositiveDeltaPerTick: number;
  readonly maxNegativeDeltaPerTick: number;
  /** Per-day decay toward baseline for slowly-fading dimensions. */
  readonly decayPerDay: Readonly<Record<string, number>>;
  readonly eventDeltas: Readonly<Record<SharedHistoryEventType, Readonly<Record<string, number>>>>;
  readonly maxSharedHistory: number;
}

export const RELATIONSHIP_POLICY: RelationshipPolicy = {
  initialDimensions: {
    Familiarity: 0, Trust: 0, Respect: 0, Reliance: 0,
    Affection: 0, RomanticInterest: 0, Conflict: 0,
  },
  dimensionCaps: {
    Familiarity: { min: 0, max: 100 },
    Trust: { min: 0, max: 100 },
    Respect: { min: 0, max: 100 },
    Reliance: { min: 0, max: 100 },
    Affection: { min: 0, max: 100 },
    RomanticInterest: { min: 0, max: 100 },
    Conflict: { min: 0, max: 100 },
  },
  maxPositiveDeltaPerTick: 6,
  maxNegativeDeltaPerTick: 6,
  decayPerDay: {
    Familiarity: 0.5,
    Trust: 0.2,
    Respect: 0.2,
    Reliance: 0.4,
    Affection: 0.3,
    Conflict: 1.0,
    RomanticInterest: 0.1,
  },
  eventDeltas: {
    PARTY_JOINED: { Familiarity: 3, Trust: 1, Reliance: 1 },
    PARTY_MEMBER_LEFT: { Reliance: -2, Affection: -1 },
    HUNTED_TOGETHER: { Familiarity: 2, Trust: 1, Affection: 1 },
    QUEST_COMPLETED_TOGETHER: { Familiarity: 3, Trust: 3, Respect: 3, Affection: 2 },
    HEALED_BY: { Trust: 3, Reliance: 4, Affection: 2 },
    RESCUED_BY: { Trust: 5, Reliance: 6, Affection: 4, Respect: 2 },
    HELPED_OTHER: { Respect: 2, Trust: 2, Affection: 1 },
    PROMISE_KEPT: { Trust: 4, Respect: 2 },
    PROMISE_BROKEN: { Trust: -6, Conflict: 4 },
    SUDDEN_DEPARTURE: { Reliance: -4, Trust: -2, Conflict: 2 },
    DEATH_WITNESSED: { Familiarity: 1, Affection: 1 },
    RECOVERY_WITNESSED: { Familiarity: 1, Trust: 1 },
    MEANINGFUL_CONVERSATION: { Familiarity: 2, Trust: 2, Affection: 2 },
    REJECTED_INVITATION: { Conflict: 3, Affection: -1 },
    CONFLICT_EVENT: { Conflict: 6, Trust: -4, Affection: -3 },
  },
  maxSharedHistory: 24,
};

/** RelationshipPull weights used by target/action scoring. */
export const RELATIONSHIP_PULL_WEIGHTS: Readonly<Record<string, number>> = {
  Familiarity: 0.6,
  Trust: 0.9,
  Respect: 0.5,
  Reliance: 0.7,
  Affection: 0.8,
  Conflict: -1.0,
  SharedHistory: 0.4,
};

// ---------------------------------------------------------------------------
// Module 5 — Permission profiles
// ---------------------------------------------------------------------------

export const PERMISSION_PROFILES: Readonly<Record<string, PermissionProfile>> = {
  HUMAN_PLAYER: {
    CAN_SELECT_FARM_AREA: true,
    CAN_SEEK_PARTY: true,
    CAN_INVITE_PLAYER: true,
    CAN_SOCIALIZE: true,
    CAN_HELP_NEARBY: true,
    CAN_EXPLORE: true,
    CAN_ACCEPT_QUEST: true,
    CAN_SPEND_ZENY_WITHIN_LIMIT: true,
    // Human gear authority is never silently overridden by psychology.
    CAN_CHANGE_PRIMARY_EQUIPMENT: false,
    CAN_MANAGE_PLAYER_ASSETS: false,
  },
  AUTONOMOUS_CHARACTER: {
    CAN_SELECT_FARM_AREA: true,
    CAN_SEEK_PARTY: true,
    CAN_INVITE_PLAYER: true,
    CAN_SOCIALIZE: true,
    CAN_HELP_NEARBY: true,
    CAN_EXPLORE: true,
    CAN_ACCEPT_QUEST: true,
    CAN_SPEND_ZENY_WITHIN_LIMIT: true,
    CAN_CHANGE_PRIMARY_EQUIPMENT: true,
    CAN_MANAGE_PLAYER_ASSETS: false,
  },
  TEST_CHARACTER: {
    CAN_SELECT_FARM_AREA: true,
    CAN_SEEK_PARTY: true,
    CAN_INVITE_PLAYER: false,
    CAN_SOCIALIZE: false,
    CAN_HELP_NEARBY: true,
    CAN_EXPLORE: true,
    CAN_ACCEPT_QUEST: true,
    CAN_SPEND_ZENY_WITHIN_LIMIT: true,
    CAN_CHANGE_PRIMARY_EQUIPMENT: true,
    CAN_MANAGE_PLAYER_ASSETS: false,
  },
};

/** Action -> required permission. Actions absent here are always permitted. */
export const ACTION_PERMISSION_REQUIREMENTS: Readonly<
  Partial<Record<HighLevelAction, (keyof PermissionProfile)[]>>
> = {
  SOLO_FARM: ['CAN_SELECT_FARM_AREA'],
  SEEK_PARTY: ['CAN_SEEK_PARTY'],
  JOIN_FRIEND: ['CAN_SEEK_PARTY'],
  HELP_NEARBY: ['CAN_HELP_NEARBY'],
  QUEST: ['CAN_ACCEPT_QUEST'],
  EXPLORE: ['CAN_EXPLORE'],
  EARN_MONEY: ['CAN_SELECT_FARM_AREA'],
  SOCIALIZE: ['CAN_SOCIALIZE'],
};

/** Actions that need an explicit person target. */
export const ACTION_TARGET_REQUIREMENTS: Readonly<
  Partial<Record<HighLevelAction, 'friend' | 'any' | 'helpNeeded'>>
> = {
  SEEK_PARTY: 'any',
  JOIN_FRIEND: 'friend',
  HELP_NEARBY: 'helpNeeded',
  SOCIALIZE: 'any',
};

// ---------------------------------------------------------------------------
// Safety / authority
// ---------------------------------------------------------------------------

export interface SafetyPolicy {
  /** hpRatio at/below which survival authority forces safe behavior. */
  readonly emergencyHpRatio: number;
  /** Actions allowed while a survival emergency is active. */
  readonly emergencyAllowedActions: readonly HighLevelAction[];
  /** Actions never selectable while dead. */
  readonly deadBlockedActions: readonly HighLevelAction[];
}

export const SAFETY_POLICY: SafetyPolicy = {
  emergencyHpRatio: 0.25,
  emergencyAllowedActions: ['RETURN_TOWN', 'IDLE_PERSONAL_TIME'],
  deadBlockedActions: [
    'SOLO_FARM', 'SEEK_PARTY', 'JOIN_FRIEND', 'HELP_NEARBY', 'QUEST',
    'EXPLORE', 'EARN_MONEY', 'SOCIALIZE',
  ],
};

/** Authority priority, highest first. Documented for auditability. */
export const AUTHORITY_PRIORITY = [
  'PLAYER_OR_ADMIN_HARD_COMMAND',
  'SAFETY_SURVIVAL_AUTHORITY',
  'WORLD_RATHENA_LEGALITY',
  'AUTONOMY_PERMISSIONS',
  'HIGH_LEVEL_BEHAVIOR_POLICY',
  'LLM_NARRATION',
] as const;

// ---------------------------------------------------------------------------
// Simulation policy
// ---------------------------------------------------------------------------

export interface SimulationPolicy {
  readonly ticksPerDay: number;
  readonly characterCount: number;
  readonly gameDays: number;
  readonly defaultSeed: number;
  readonly switchCountWindowTicks: number;
  /** An action "attempted but impossible" this many times is suppressed. */
  readonly opportunityFailureSuppression: number;
}

export const SIMULATION_POLICY: SimulationPolicy = {
  ticksPerDay: 96,
  characterCount: 8,
  gameDays: 7,
  defaultSeed: 0xac1_2026,
  switchCountWindowTicks: 8,
  opportunityFailureSuppression: 3,
};

export const TRAIT_NEUTRAL = 50;
export const NEED_MIN = 0;
export const NEED_MAX = 100;
export const TRAIT_MIN = 0;
export const TRAIT_MAX = 100;

// Compile-time completeness guards: every trait/action appears in the matrix.
for (const trait of TRAIT_NAMES) {
  const row = PERSONALITY_ACTION_WEIGHT_MATRIX[trait];
  for (const action of ALL_ACTIONS) {
    if (typeof row[action] !== 'number') {
      throw new Error(`PERSONALITY_ACTION_WEIGHT_MATRIX missing ${trait}/${action}`);
    }
  }
}
for (const need of NEED_NAMES) {
  for (const action of ALL_ACTIONS) {
    if (typeof NEED_ACTION_PRESSURE[need][action] !== 'number') {
      throw new Error(`NEED_ACTION_PRESSURE missing ${need}/${action}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Score bounds — scale audit (AC1R Review 2)
// ---------------------------------------------------------------------------

/**
 * Hard cap on a single goal weight before goalValue scaling. Goal weights are
 * PARTIAL (a missing action means weight 0) so, without a cap, one fixture
 * could assign an arbitrarily large weight and silently dominate every other
 * score component. Goals express priorities, not unbounded multipliers.
 */
export const GOAL_WEIGHT_MAX = 2;

/**
 * Declared ceiling on the absolute contribution of each score component.
 * `maxTheoreticalContributionByComponent()` (scoring.ts) recomputes these from
 * the policy tables; the scale-audit test asserts the computed values never
 * exceed these declared bounds. Units: behavior-score points.
 */
export const SCORE_COMPONENT_DECLARED_MAX_ABS: Readonly<Record<string, number>> = {
  PersonalityFit: 60,
  NeedPressure: 54,
  RelationshipPull: 6,
  GoalValue: 24,
  WorldOpportunity: 12,
  Habit: 2,
  CurrentActionInertia: 8,
  RiskCost: 8,
  CooldownPenalty: 40,
  RecentFailurePenalty: 10,
  Randomness: 2.5,
  AffectModulation: 8,
};

/**
 * Dominance guard: no single positive component may make up more than this
 * share of the sum of all positive component ceilings. Prevents one family of
 * actions from dominating purely through an incompatible numeric range.
 */
export const SCORE_COMPONENT_MAX_SHARE = 0.5;

// ---------------------------------------------------------------------------
// Recent-failure bias (moved out of scoring.ts implementation)
// ---------------------------------------------------------------------------

/** Per-action multiplier applied to RecentFailure pressure. Units: ratio 0..1. */
export const RECENT_FAILURE_BIAS: Readonly<Partial<Record<HighLevelAction, number>>> = {
  SOLO_FARM: 1.0,
  QUEST: 0.9,
  EXPLORE: 0.7,
  SEEK_PARTY: 0.6,
  JOIN_FRIEND: 0.4,
  HELP_NEARBY: 0.3,
  EARN_MONEY: 0.5,
  RETURN_TOWN: 0,
  SOCIALIZE: 0.3,
  IDLE_PERSONAL_TIME: 0,
};

/** Actions that receive a small positive bias from recent success. */
export const RECENT_SUCCESS_ACTIONS: readonly HighLevelAction[] = [
  'SOLO_FARM', 'QUEST', 'EXPLORE', 'EARN_MONEY', 'SEEK_PARTY',
];

// ---------------------------------------------------------------------------
// Target selection policy (AC1R Review 7 — bounded candidate selection)
//
// All numbers previously hardcoded in target-selection.ts live here so the
// operator can audit units and reasons. Units are behavior-score points except
// where noted.
// ---------------------------------------------------------------------------

export interface TargetSelectionPolicy {
  /** Hard bound on candidate partners examined per decision (O(K), not O(N)). */
  readonly maxCandidatesPerDecision: number;
  /** Ticks before a pair may be re-targeted by a social action. */
  readonly interactionCooldownTicks: number;
  /** Weight of bounded RelationshipPull in target score. */
  readonly scaleRelationshipPull: number;
  /** Availability (0..1) -> points. */
  readonly scaleAvailability: number;
  /** Proximity (0..100) -> points. */
  readonly scaleProximity: number;
  /** Default proximity for a generic partner (0..100). */
  readonly proximityDefault: number;
  /** Proximity for a known friend (0..100). */
  readonly proximityFriend: number;
  /** Proximity for a helper in need (0..100). */
  readonly proximityHelper: number;
  /** Loyalty bonus per unit of Familiarity (0..1). */
  readonly loyaltyFamiliarityWeight: number;
  /** Loyalty bonus per unit of Trust (0..1). */
  readonly loyaltyTrustWeight: number;
  /** Curiosity bonus for unfamiliar partners. */
  readonly curiosityNoveltyWeight: number;
  /** Bonus when HELP_NEARBY target genuinely needs help. */
  readonly helpNeededBonus: number;
  /** Penalty when HELP_NEARBY target does not need help. */
  readonly helpNotNeededPenalty: number;
  /** Bonus when JOIN_FRIEND target is a known friend. */
  readonly friendBonus: number;
  /** Penalty when JOIN_FRIEND target is not a known friend. */
  readonly nonFriendPenalty: number;
  /** Availability bonus for open social actions. */
  readonly openSocialAvailabilityBonus: number;
  /** Cooldown penalty per remaining tick. */
  readonly cooldownPenaltyPerTick: number;
  /** Hard cap on the cooldown penalty. */
  readonly cooldownPenaltyCap: number;
}

export const TARGET_SELECTION_POLICY: TargetSelectionPolicy = {
  maxCandidatesPerDecision: 12,
  interactionCooldownTicks: 18,
  scaleRelationshipPull: 40,
  scaleAvailability: 30,
  scaleProximity: 20,
  proximityDefault: 60,
  proximityFriend: 60,
  proximityHelper: 70,
  loyaltyFamiliarityWeight: 12,
  loyaltyTrustWeight: 8,
  curiosityNoveltyWeight: 10,
  helpNeededBonus: 25,
  helpNotNeededPenalty: -40,
  friendBonus: 30,
  nonFriendPenalty: -60,
  openSocialAvailabilityBonus: 10,
  cooldownPenaltyPerTick: 1.2,
  cooldownPenaltyCap: 60,
};

// ---------------------------------------------------------------------------
// Social guardrails (AC1R Review 3 — social spam)
//
// Generic, archetype-agnostic limits. Combined with hard action/target
// cooldowns this guarantees REPEAT_INVITE_WITHIN_COOLDOWN = 0.
// ---------------------------------------------------------------------------

export interface SocialGuardrailPolicy {
  /** Actions counted against the daily initiation budget. */
  readonly invitationActions: readonly HighLevelAction[];
  /** Actions suppressed by a very recent interaction with the same target. */
  readonly suppressionActions: readonly HighLevelAction[];
  /** Max social initiations (SEEK_PARTY + JOIN_FRIEND) per in-game day. */
  readonly maxInitiationsPerDay: number;
  /** Max initiations toward one target per in-game day. */
  readonly maxInitiationsPerTargetPerDay: number;
  /** Minimum ticks between ANY two initiations by one character. */
  readonly minTicksBetweenInitiations: number;
  /** Must remain false: re-inviting inside a cooldown window is not allowed. */
  readonly repeatInviteWithinCooldownAllowed: boolean;
}

export const SOCIAL_GUARDRAIL_POLICY: SocialGuardrailPolicy = {
  invitationActions: ['SEEK_PARTY', 'JOIN_FRIEND'],
  suppressionActions: ['SEEK_PARTY', 'JOIN_FRIEND', 'SOCIALIZE', 'HELP_NEARBY'],
  maxInitiationsPerDay: 6,
  maxInitiationsPerTargetPerDay: 2,
  minTicksBetweenInitiations: 6,
  repeatInviteWithinCooldownAllowed: false,
};

// ---------------------------------------------------------------------------
// Relationship storage model (AC1R Review 8)
//
// Hot state is per-direction compressed dimensions + a bounded recent window.
// Durable references live in the Event Ledger, never in this in-memory record.
// ---------------------------------------------------------------------------

export interface RelationshipStoragePolicy {
  /** Max tracked relationship neighbors per character (bounded hot set). */
  readonly maxTrackedNeighborsPerCharacter: number;
  /** SharedHistory references kept per direction (hot window). */
  readonly maxSharedHistory: number;
  /** Recent-event window used by target selection suppression, in ticks. */
  readonly recentEventWindowTicks: number;
  /** Human-readable boundary between hot state and durable ledger refs. */
  readonly compactionBoundary: string;
}

export const RELATIONSHIP_STORAGE_POLICY: RelationshipStoragePolicy = {
  maxTrackedNeighborsPerCharacter: 24,
  maxSharedHistory: RELATIONSHIP_POLICY.maxSharedHistory,
  recentEventWindowTicks: TARGET_SELECTION_POLICY.interactionCooldownTicks,
  compactionBoundary:
    'hot=dimensions(maxSharedHistory refs); durable=Event Ledger factsRef; compaction=drop oldest refs beyond maxSharedHistory',
};

// ---------------------------------------------------------------------------
// Decision scheduling + tick duration model (AC1R Review 6/7)
// ---------------------------------------------------------------------------

export interface DecisionSchedulingPolicy {
  /** Ticks between ordinary Life Director evaluations for one character. */
  readonly lifeDirectorEvaluationIntervalTicks: number;
  /** Bounded reevaluation window after an important event. */
  readonly eventReevaluationWindowTicks: number;
  /** Bounded number of extra evaluations per important event. */
  readonly maxReevaluationPerEvent: number;
}

export const DECISION_SCHEDULING_POLICY: DecisionSchedulingPolicy = {
  lifeDirectorEvaluationIntervalTicks: 40,
  eventReevaluationWindowTicks: 4,
  maxReevaluationPerEvent: 1,
};

/** One simulation tick = 15 in-game minutes (96 ticks per 24h in-game day). */
export const TICK_DURATION_MODEL = {
  ticksPerDay: SIMULATION_POLICY.ticksPerDay,
  inGameMinutesPerTick: 1440 / SIMULATION_POLICY.ticksPerDay,
  label: `1 tick = ${1440 / SIMULATION_POLICY.ticksPerDay} in-game minutes`,
} as const;

// ---------------------------------------------------------------------------
// World response policy (AC1R Review 4)
// ---------------------------------------------------------------------------

/**
 * REPETITIVE_FARM fires once per this many consecutive SOLO_FARM ticks rather
 * than every tick. Firing every tick saturated Novelty immediately and made
 * SOLO_FARM structurally uncompetitive. Units: ticks.
 */
export const REPETITIVE_FARM_STRIDE = 8;

// ---------------------------------------------------------------------------
// Diversity / anti-thrash acceptance policy (AC1R Review 5/6)
// ---------------------------------------------------------------------------

/**
 * Multi-measure diversity gates. Deliberately not a single near-threshold
 * metric: a distribution-distance gate alone can hide target/temporal collapse.
 */
export interface DiversityPolicy {
  readonly minActionDistributionDistance: number;
  readonly minDistinctTopActions: number;
  readonly minTargetSelectionDiversity: number;
  readonly minTemporalPatternDiversity: number;
  readonly minRelationshipNetworkDiversity: number;
  readonly minMedianActionDurationTicks: number;
}

export const DIVERSITY_POLICY: DiversityPolicy = {
  minActionDistributionDistance: 0.2,
  minDistinctTopActions: 3,
  minTargetSelectionDiversity: 0.2,
  minTemporalPatternDiversity: 0.3,
  minRelationshipNetworkDiversity: 0.2,
  minMedianActionDurationTicks: 2,
};

// ---------------------------------------------------------------------------
// Config-relevant constant: hard cap for any accumulated cooldown is in
// COOLDOWN_POLICY; social guardrail budgets above are the explicit limits.
// ---------------------------------------------------------------------------
