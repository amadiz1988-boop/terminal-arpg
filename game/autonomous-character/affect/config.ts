// AC2A — Affect / Appraisal V1 policy (GOV7).
//
// EVERY tunable number lives here so the model is auditable and config-driven
// (GOV4 Rule 10). Appraisal is NOT `EVENT -> fixed emotion delta`: each event
// declares a base reaction plus normalized context signals that only AMPLIFY or
// DAMPEN the reaction magnitude, so the same fact produces different affect for
// different characters and at different times.

import type { HighLevelAction } from '../types';
import type { AffectName, AffectVector, AffectReasonCode, AffectSignalName } from './types';
import { AFFECT_MODEL_VERSION_V1 } from '../persistence/versions';

export interface AffectPolicy {
  readonly modelVersion: number;
  readonly min: number;
  readonly max: number;
  /** Long-term resting point each dimension decays toward. */
  readonly baseline: AffectVector;
  /** Initial value for a newly observed character. */
  readonly initial: AffectVector;
  /** Hard cap on the absolute affect change from a single event. */
  readonly maxAbsDeltaPerEvent: AffectVector;
  /** Per-tick bounded decay toward `baseline`. */
  readonly decayPerTick: AffectVector;
  /** Bounded recent-factual window used by appraisal (GOV7 Part K). */
  readonly historyWindowTicks: number;
  readonly historyMaxEntries: number;
  /** Death-specific history window for "multiple recent deaths". */
  readonly recentDeathWindowTicks: number;
  /** Longest elapsed window applied in one affect catch-up (7 in-game days). */
  readonly catchupMaxTicks: number;
  /** Bounds on the combined context magnitude multiplier. */
  readonly magnitudeMultiplierMin: number;
  readonly magnitudeMultiplierMax: number;
  /** Behavior-score points per unit of normalized affect signal (Part M). */
  readonly decisionScale: number;
}

export const AFFECT_POLICY: AffectPolicy = {
  modelVersion: AFFECT_MODEL_VERSION_V1,
  min: 0,
  max: 100,
  baseline: {
    Mood: 50,
    Stress: 20,
    Confidence: 50,
    Frustration: 20,
    SocialSatisfaction: 50,
  },
  initial: {
    Mood: 50,
    Stress: 20,
    Confidence: 50,
    Frustration: 20,
    SocialSatisfaction: 50,
  },
  maxAbsDeltaPerEvent: {
    Mood: 20,
    Stress: 25,
    Confidence: 20,
    Frustration: 20,
    SocialSatisfaction: 25,
  },
  // ~15 minute ticks: Stress recovers ~4.8/day, Frustration ~3.8/day.
  decayPerTick: {
    Mood: 0.03,
    Stress: 0.05,
    Confidence: 0.02,
    Frustration: 0.04,
    SocialSatisfaction: 0.02,
  },
  historyWindowTicks: 96 * 3,
  historyMaxEntries: 48,
  recentDeathWindowTicks: 96 * 7,
  catchupMaxTicks: 96 * 7,
  magnitudeMultiplierMin: 0.25,
  magnitudeMultiplierMax: 3.0,
  decisionScale: 2.0,
};

export interface AffectModulationWeight {
  readonly signal: AffectSignalName;
  readonly weight: number;
}

export interface AppraisalTemplate {
  readonly eventType: string;
  /** Base signed reaction before bounded context modulation. */
  readonly base: Partial<Record<AffectName, number>>;
  /** Context signals that increase reaction magnitude. */
  readonly amplifiers: readonly AffectModulationWeight[];
  /** Context signals that decrease reaction magnitude. */
  readonly dampeners: readonly AffectModulationWeight[];
  readonly reasonCodes: readonly AffectReasonCode[];
  /**
   * Whether this event type is backed by a real factual Event Ledger signal in
   * the current AC2/PA ecosystem (GOV7 Part D).
   */
  readonly backedByFact: boolean;
}

const T = (template: AppraisalTemplate): AppraisalTemplate => template;

/**
 * Bounded V1 appraisal table. Only facts already present in the AC2 Event
 * Ledger allowlist (or factual aliases added for the same real signal) appear
 * here. Unmapped factual events are ignored by appraisal.
 */
export const APPRAISAL_TEMPLATES: Readonly<Record<string, AppraisalTemplate>> = {
  DEATH: T({
    eventType: 'DEATH',
    base: { Mood: -4, Stress: 6, Confidence: -3, Frustration: 3 },
    amplifiers: [
      { signal: 'SAFETY_NEED', weight: 1.2 },
      { signal: 'RECENT_FAILURE', weight: 1.0 },
      { signal: 'RECENT_DEATHS', weight: 1.5 },
    ],
    dampeners: [
      { signal: 'RISK_TOLERANCE', weight: 0.8 },
      { signal: 'ADAPTABILITY', weight: 0.7 },
    ],
    reasonCodes: ['RECENT_DEATH', 'LOW_SAFETY'],
    backedByFact: true,
  }),
  RECOVERY: T({
    eventType: 'RECOVERY',
    base: { Mood: 3, Stress: -4, Confidence: 1, Frustration: -2 },
    amplifiers: [{ signal: 'CURRENT_STRESS', weight: 1.0 }],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.4 }],
    reasonCodes: ['SAFE_PERIOD'],
    backedByFact: true,
  }),
  RESCUED: T({
    eventType: 'RESCUED',
    base: { Mood: 4, Stress: -5, Confidence: 1, Frustration: -2, SocialSatisfaction: 3 },
    amplifiers: [{ signal: 'CURRENT_STRESS', weight: 1.0 }],
    dampeners: [{ signal: 'RELATIONSHIP_TRUST', weight: 0.5 }],
    reasonCodes: ['POSITIVE_SOCIAL', 'SAFE_PERIOD'],
    backedByFact: true,
  }),
  REPEATED_FAILURE: T({
    eventType: 'REPEATED_FAILURE',
    base: { Mood: -3, Stress: 3, Confidence: -4, Frustration: 5 },
    amplifiers: [
      { signal: 'RECENT_FAILURE', weight: 1.4 },
      { signal: 'CURRENT_FRUSTRATION', weight: 0.8 },
      { signal: 'PROGRESS_NEED', weight: 0.6 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.5 }],
    reasonCodes: ['RECENT_FAILURE', 'HIGH_FRUSTRATION', 'LOW_CONFIDENCE'],
    backedByFact: true,
  }),
  REPETITIVE_FARM: T({
    eventType: 'REPETITIVE_FARM',
    base: { Mood: -1, Frustration: 2 },
    amplifiers: [
      { signal: 'NOVELTY_NEED', weight: 1.0 },
      { signal: 'CURRENT_FRUSTRATION', weight: 0.5 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.3 }],
    reasonCodes: ['HIGH_FRUSTRATION'],
    backedByFact: true,
  }),
  RESOURCE_SHORTAGE: T({
    eventType: 'RESOURCE_SHORTAGE',
    base: { Mood: -2, Stress: 3, Frustration: 3 },
    amplifiers: [
      { signal: 'WEALTH_NEED', weight: 1.0 },
      { signal: 'CURRENT_STRESS', weight: 0.5 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.4 }],
    reasonCodes: ['HIGH_STRESS', 'HIGH_FRUSTRATION'],
    backedByFact: true,
  }),
  GROUP_SUCCESS: T({
    eventType: 'GROUP_SUCCESS',
    base: { Mood: 4, Stress: -2, Confidence: 3, Frustration: -3, SocialSatisfaction: 5 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 0.8 },
      { signal: 'BELONGING_NEED', weight: 0.8 },
      { signal: 'RELATIONSHIP_TRUST', weight: 0.5 },
    ],
    dampeners: [{ signal: 'RECENT_FAILURE', weight: 0.4 }],
    reasonCodes: ['RECENT_SUCCESS', 'POSITIVE_SOCIAL'],
    backedByFact: true,
  }),
  QUEST_COMPLETED: T({
    eventType: 'QUEST_COMPLETED',
    base: { Mood: 3, Stress: -2, Confidence: 4, Frustration: -4 },
    amplifiers: [
      { signal: 'PROGRESS_NEED', weight: 0.8 },
      { signal: 'RECENT_FAILURE', weight: 0.5 },
    ],
    dampeners: [{ signal: 'CURRENT_CONFIDENCE', weight: 0.3 }],
    reasonCodes: ['RECENT_SUCCESS'],
    backedByFact: true,
  }),
  LEVEL_UP: T({
    eventType: 'LEVEL_UP',
    base: { Mood: 4, Stress: -2, Confidence: 5, Frustration: -3 },
    amplifiers: [{ signal: 'PROGRESS_NEED', weight: 0.7 }],
    dampeners: [{ signal: 'CURRENT_CONFIDENCE', weight: 0.3 }],
    reasonCodes: ['RECENT_SUCCESS'],
    backedByFact: true,
  }),
  COMBAT_SUCCESS: T({
    eventType: 'COMBAT_SUCCESS',
    base: { Mood: 2, Stress: -1, Confidence: 3, Frustration: -2 },
    amplifiers: [{ signal: 'RECENT_FAILURE', weight: 0.6 }],
    dampeners: [{ signal: 'CURRENT_CONFIDENCE', weight: 0.3 }],
    reasonCodes: ['RECENT_SUCCESS'],
    backedByFact: true,
  }),
  // Factual alias for a real rAthena mob kill attribution (Part S).
  MONSTER_KILL: T({
    eventType: 'MONSTER_KILL',
    base: { Mood: 2, Stress: -1, Confidence: 3, Frustration: -2 },
    amplifiers: [{ signal: 'RECENT_FAILURE', weight: 0.6 }],
    dampeners: [{ signal: 'CURRENT_CONFIDENCE', weight: 0.3 }],
    reasonCodes: ['RECENT_SUCCESS'],
    backedByFact: true,
  }),
  HELP_GIVEN: T({
    eventType: 'HELP_GIVEN',
    base: { Mood: 3, Stress: -1, Confidence: 2, SocialSatisfaction: 4 },
    amplifiers: [{ signal: 'BELONGING_NEED', weight: 0.7 }],
    dampeners: [{ signal: 'CURRENT_STRESS', weight: 0.3 }],
    reasonCodes: ['POSITIVE_SOCIAL'],
    backedByFact: true,
  }),
  HELP_RECEIVED: T({
    eventType: 'HELP_RECEIVED',
    base: { Mood: 3, Stress: -3, Confidence: 1, SocialSatisfaction: 4 },
    amplifiers: [
      { signal: 'RELATIONSHIP_TRUST', weight: 0.6 },
      { signal: 'CURRENT_STRESS', weight: 0.5 },
    ],
    dampeners: [{ signal: 'RELATIONSHIP_CONFLICT', weight: 0.5 }],
    reasonCodes: ['POSITIVE_SOCIAL', 'SAFE_PERIOD'],
    backedByFact: true,
  }),
  // Factual alias for an explicit heal attribution.
  HEAL_RECEIVED: T({
    eventType: 'HEAL_RECEIVED',
    base: { Mood: 2, Stress: -2, SocialSatisfaction: 2 },
    amplifiers: [{ signal: 'CURRENT_STRESS', weight: 0.6 }],
    dampeners: [{ signal: 'RELATIONSHIP_CONFLICT', weight: 0.4 }],
    reasonCodes: ['POSITIVE_SOCIAL', 'SAFE_PERIOD'],
    backedByFact: true,
  }),
  SOCIAL_INTERACTION: T({
    eventType: 'SOCIAL_INTERACTION',
    base: { Mood: 3, Stress: -1, SocialSatisfaction: 4 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 0.9 },
      { signal: 'BELONGING_NEED', weight: 0.6 },
      { signal: 'RELATIONSHIP_TRUST', weight: 0.5 },
    ],
    dampeners: [{ signal: 'RELATIONSHIP_CONFLICT', weight: 0.6 }],
    reasonCodes: ['SOCIAL_NEED', 'POSITIVE_SOCIAL'],
    backedByFact: true,
  }),
  PARTY_JOINED: T({
    eventType: 'PARTY_JOINED',
    base: { Mood: 3, Stress: -1, SocialSatisfaction: 4 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 0.8 },
      { signal: 'BELONGING_NEED', weight: 0.8 },
    ],
    dampeners: [{ signal: 'RELATIONSHIP_CONFLICT', weight: 0.5 }],
    reasonCodes: ['POSITIVE_SOCIAL'],
    backedByFact: true,
  }),
  // Factual alias for shared party activity.
  PARTY_SHARED: T({
    eventType: 'PARTY_SHARED',
    base: { Mood: 2, Stress: -1, SocialSatisfaction: 3, Confidence: 1 },
    amplifiers: [
      { signal: 'BELONGING_NEED', weight: 0.7 },
      { signal: 'RELATIONSHIP_TRUST', weight: 0.5 },
    ],
    dampeners: [{ signal: 'RELATIONSHIP_CONFLICT', weight: 0.5 }],
    reasonCodes: ['POSITIVE_SOCIAL'],
    backedByFact: true,
  }),
  PARTY_LEFT: T({
    eventType: 'PARTY_LEFT',
    base: { Mood: -1, SocialSatisfaction: -2 },
    amplifiers: [{ signal: 'BELONGING_NEED', weight: 0.7 }],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.4 }],
    reasonCodes: ['LOW_SOCIAL_SATISFACTION'],
    backedByFact: true,
  }),
  PLAYER_REJECTED_INVITE: T({
    eventType: 'PLAYER_REJECTED_INVITE',
    base: { Mood: -2, Stress: 1, Confidence: -2, Frustration: 4, SocialSatisfaction: -4 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 0.9 },
      { signal: 'BELONGING_NEED', weight: 1.0 },
      { signal: 'RELATIONSHIP_FAMILIARITY', weight: 0.8 },
      { signal: 'RELATIONSHIP_CONFLICT', weight: 0.6 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.5 }],
    reasonCodes: ['SOCIAL_REJECTION', 'HIGH_FRUSTRATION', 'LOW_SOCIAL_SATISFACTION'],
    backedByFact: true,
  }),
  // Factual alias for an explicit invite rejection.
  INVITE_REJECTED: T({
    eventType: 'INVITE_REJECTED',
    base: { Mood: -2, Stress: 1, Confidence: -2, Frustration: 4, SocialSatisfaction: -4 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 0.9 },
      { signal: 'RELATIONSHIP_FAMILIARITY', weight: 0.8 },
      { signal: 'RELATIONSHIP_CONFLICT', weight: 0.6 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.5 }],
    reasonCodes: ['SOCIAL_REJECTION', 'HIGH_FRUSTRATION'],
    backedByFact: true,
  }),
  INVITE_ACCEPTED: T({
    eventType: 'INVITE_ACCEPTED',
    base: { Mood: 2, SocialSatisfaction: 3, Confidence: 1 },
    amplifiers: [{ signal: 'SOCIAL_NEED', weight: 0.8 }],
    dampeners: [{ signal: 'RELATIONSHIP_CONFLICT', weight: 0.4 }],
    reasonCodes: ['POSITIVE_SOCIAL'],
    backedByFact: true,
  }),
  PARTY_REJECTED: T({
    eventType: 'PARTY_REJECTED',
    base: { Mood: -2, Stress: 1, Confidence: -2, Frustration: 3, SocialSatisfaction: -3 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 0.8 },
      { signal: 'BELONGING_NEED', weight: 0.9 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.5 }],
    reasonCodes: ['SOCIAL_REJECTION', 'LOW_SOCIAL_SATISFACTION'],
    backedByFact: true,
  }),
  LONELY: T({
    eventType: 'LONELY',
    base: { Mood: -1, SocialSatisfaction: -4 },
    amplifiers: [
      { signal: 'SOCIAL_NEED', weight: 1.0 },
      { signal: 'BELONGING_NEED', weight: 1.0 },
    ],
    dampeners: [{ signal: 'ADAPTABILITY', weight: 0.4 }],
    reasonCodes: ['SOCIAL_NEED', 'LOW_SOCIAL_SATISFACTION'],
    backedByFact: true,
  }),
  MAP_VISITED: T({
    eventType: 'MAP_VISITED',
    base: { Mood: 1, Frustration: -1 },
    amplifiers: [{ signal: 'NOVELTY_NEED', weight: 0.8 }],
    dampeners: [{ signal: 'CURRENT_FRUSTRATION', weight: 0.3 }],
    reasonCodes: ['POSITIVE_MOOD'],
    backedByFact: true,
  }),
  // Factual alias for a first-time map discovery.
  MAP_DISCOVERED: T({
    eventType: 'MAP_DISCOVERED',
    base: { Mood: 2, Frustration: -1, Confidence: 1 },
    amplifiers: [{ signal: 'NOVELTY_NEED', weight: 1.0 }],
    dampeners: [{ signal: 'CURRENT_FRUSTRATION', weight: 0.3 }],
    reasonCodes: ['POSITIVE_MOOD', 'RECENT_SUCCESS'],
    backedByFact: true,
  }),
};

/**
 * Life Director modulation (Part M). Affect is ONE bounded factor, never a hard
 * gate: `Stress > X => RETURN_TOWN` is forbidden. Weights are behavior-score
 * points per unit of normalized affect signal.
 */
export const AFFECT_DECISION_WEIGHTS: Readonly<
  Record<HighLevelAction, Partial<Record<AffectName, number>>>
> = {
  SOLO_FARM: { Confidence: 0.5, Stress: -0.4 },
  SEEK_PARTY: { SocialSatisfaction: 0.4, Confidence: 0.2 },
  JOIN_FRIEND: { SocialSatisfaction: 0.4 },
  HELP_NEARBY: { SocialSatisfaction: 0.3, Mood: 0.1 },
  QUEST: { Confidence: 0.4, Stress: -0.3 },
  EXPLORE: { Mood: 0.3, Frustration: 0.3, Stress: -0.2 },
  EARN_MONEY: { Confidence: 0.3 },
  RETURN_TOWN: { Stress: 0.5, Frustration: 0.3 },
  SOCIALIZE: { SocialSatisfaction: 0.5, Mood: 0.2 },
  IDLE_PERSONAL_TIME: { Stress: 0.4, Frustration: 0.2 },
};

/**
 * Reason-code thresholds are for EXPLANATION only. They never gate behavior.
 */
export const AFFECT_REASON_THRESHOLDS = {
  highStress: 65,
  lowConfidence: 35,
  highFrustration: 65,
  lowSocialSatisfaction: 35,
  lowSafetyNeedInverted: 60,
  positiveMood: 60,
} as const;
