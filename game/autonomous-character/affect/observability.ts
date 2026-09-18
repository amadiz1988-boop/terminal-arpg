// AC2A — GOV6 observability projections for affect.
//
// Three layers stay separated (GOV6 section 2.1):
//   EVENT_LEDGER      facts
//   DECISION_TRACE    admin/debug
//   CURRENT_THOUGHT   player-facing semantic projection
//
// Player-facing output is SEMANTIC REASON CODES grounded in real contributing
// state. Raw values (`Stress=87`) are NEVER emitted to normal players.

import type { NeedVector } from '../types';
import { AFFECT_REASON_THRESHOLDS } from './config';
import type { AffectReasonCode, AffectVector } from './types';

export interface AffectReasonInput {
  readonly affect: AffectVector | undefined;
  readonly needs?: NeedVector;
  readonly recentFailure?: number;
}

/**
 * Derive player-safe semantic reason codes from authoritative affect/need
 * state. These codes explain; they never gate behavior.
 */
export function affectReasonCodes(input: AffectReasonInput): readonly AffectReasonCode[] {
  const { affect, needs, recentFailure } = input;
  const t = AFFECT_REASON_THRESHOLDS;
  const codes: AffectReasonCode[] = [];
  if (!affect) return codes;

  if ((recentFailure ?? 0) >= 50) codes.push('RECENT_FAILURE');
  if (affect.Stress >= t.highStress) codes.push('HIGH_STRESS');
  if (affect.Frustration >= t.highFrustration) codes.push('HIGH_FRUSTRATION');
  if (affect.Confidence <= t.lowConfidence) codes.push('LOW_CONFIDENCE');
  if (affect.SocialSatisfaction <= t.lowSocialSatisfaction) codes.push('LOW_SOCIAL_SATISFACTION');
  if ((needs?.Safety ?? 0) >= 60) codes.push('LOW_SAFETY');
  if ((needs?.Social ?? 0) >= 60) codes.push('SOCIAL_NEED');
  if (affect.Mood >= t.positiveMood) codes.push('POSITIVE_MOOD');
  return codes;
}

/**
 * Player-facing projection: reason codes only, no raw scores. Returns an empty
 * array when nothing meaningful contributed, so the UI never fabricates mood.
 */
export function playerFacingAffectReasons(input: AffectReasonInput): readonly AffectReasonCode[] {
  return affectReasonCodes(input);
}

export interface AdminAffectView {
  readonly raw: AffectVector;
  readonly reasonCodes: readonly AffectReasonCode[];
}

/** Admin/debug-only projection; raw values are allowed here (GOV7 section 16). */
export function adminAffectView(input: AffectReasonInput & { affect: AffectVector }): AdminAffectView {
  return { raw: input.affect, reasonCodes: affectReasonCodes(input) };
}