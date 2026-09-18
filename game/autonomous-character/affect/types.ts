// AC2A — Affect / Appraisal V1 type contract (GOV7).
//
// Affect is a SHORT/MEDIUM-TERM psychological response layer. It is NOT
// personality, NOT needs, NOT relationship and NOT the Event Ledger. It is a
// derived, bounded, versioned life-state layer consumed by the Life Director.
//
// This module is pure: no network, no database, no rAthena mutation, no LLM.

import type { NeedVector, RelationshipState, TraitVector } from '../types';
import type { RecentEventLog } from '../recent-state';

/**
 * AC2A V1 affect dimensions (GOV7 section 5). Values are bounded 0..100.
 *
 * - `Mood`/`Valence`: overall recent positive/negative emotional tone.
 * - `Stress`: accumulated pressure / strain from recent life events.
 * - `Confidence`: felt capability after recent success/failure.
 * - `Frustration`: accumulated blocked-goal / repeated-failure tension.
 * - `SocialSatisfaction`: how well recent social life meets social needs.
 */
export const AFFECT_NAMES = [
  'Mood',
  'Stress',
  'Confidence',
  'Frustration',
  'SocialSatisfaction',
] as const;

export type AffectName = (typeof AFFECT_NAMES)[number];

export type AffectVector = Readonly<Record<AffectName, number>>;

/**
 * Control provenance recorded on factual events (GOV7 section 12). It is
 * provenance only: it never changes psychological eligibility and never defines
 * character identity.
 */
export type LifeControlSource =
  | 'PLAYER_CLIENT'
  | 'SERVER_AGENT'
  | 'AUTONOMOUS_LIFE';

export const LIFE_CONTROL_SOURCES: readonly LifeControlSource[] = [
  'PLAYER_CLIENT',
  'SERVER_AGENT',
  'AUTONOMOUS_LIFE',
];

/** Context signals fed into appraisal (GOV7 section 6). */
export type AffectSignalName =
  | 'RISK_TOLERANCE'
  | 'ADAPTABILITY'
  | 'SAFETY_NEED'
  | 'SOCIAL_NEED'
  | 'BELONGING_NEED'
  | 'PROGRESS_NEED'
  | 'WEALTH_NEED'
  | 'NOVELTY_NEED'
  | 'RECENT_FAILURE'
  | 'RECENT_SUCCESS'
  | 'RECENT_DEATHS'
  | 'RECENT_SOCIAL_NEGATIVE'
  | 'CURRENT_STRESS'
  | 'CURRENT_CONFIDENCE'
  | 'CURRENT_FRUSTRATION'
  | 'RELATIONSHIP_TRUST'
  | 'RELATIONSHIP_CONFLICT'
  | 'RELATIONSHIP_FAMILIARITY';

/**
 * A single named, normalized context signal. `value` is the normalized value
 * actually used by appraisal (documented per signal); `raw` keeps the source
 * value for admin/debug traceability.
 */
export interface AffectSignal {
  readonly name: AffectSignalName;
  readonly value: number;
  readonly raw: number;
}

export interface AppraisalFactors {
  readonly eventType: string;
  readonly signals: readonly AffectSignal[];
  /** Combined multiplier applied to the base reaction (bounded by policy). */
  readonly magnitudeMultiplier: number;
  readonly applied: boolean;
}

/** GOV6-grounded semantic reason codes. Never raw scores. */
export const AFFECT_REASON_CODES = [
  'RECENT_FAILURE',
  'RECENT_DEATH',
  'LOW_SAFETY',
  'SOCIAL_NEED',
  'SOCIAL_REJECTION',
  'RECENT_SUCCESS',
  'LOW_CONFIDENCE',
  'HIGH_STRESS',
  'HIGH_FRUSTRATION',
  'LOW_SOCIAL_SATISFACTION',
  'POSITIVE_SOCIAL',
  'POSITIVE_MOOD',
  'SAFE_PERIOD',
] as const;

export type AffectReasonCode = (typeof AFFECT_REASON_CODES)[number];

export interface AppraisalResult {
  readonly eventType: string;
  /** Bounded per-event affect delta, signed. */
  readonly delta: AffectVector;
  readonly factors: AppraisalFactors;
  readonly reasonCodes: readonly AffectReasonCode[];
}

export interface AffectDeltaRecord {
  readonly eventId: string;
  readonly actorId: string;
  readonly eventType: string;
  readonly controlSource: LifeControlSource;
  readonly delta: AffectVector;
  readonly next: AffectVector;
  readonly reasonCodes: readonly AffectReasonCode[];
  readonly factors: AppraisalFactors;
}

/** Read-only appraisal context assembled from the AC2 life-state layers. */
export interface AppraisalContext {
  readonly eventType: string;
  readonly traits: TraitVector;
  readonly needs: NeedVector;
  readonly affect: AffectVector;
  readonly recent: RecentEventLog;
  readonly recentDeaths: number;
  readonly recentSocialNegative: number;
  readonly tick: number;
  readonly relationship?: RelationshipState;
}
