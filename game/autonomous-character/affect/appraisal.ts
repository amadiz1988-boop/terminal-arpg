// AC2A — Deterministic appraisal (GOV7 Part C / section 6).
//
//   EVENT + Personality + Current Needs + Relationship Context + Recent History
//         -> Appraisal -> Affect Delta
//
// The appraisal is a pure function of its inputs: no clock, no randomness, no
// LLM. The same fact produces materially different deltas for different
// characters because normalized context signals amplify or dampen the base
// reaction.

import { normalizedTrait } from '../personality';
import type { NeedVector, RecentPsychologicalState, RelationshipState, TraitVector } from '../types';
import { clampAffect } from './affect-vector';
import { APPRAISAL_TEMPLATES, AFFECT_POLICY } from './config';
import type { AffectPolicy, AppraisalTemplate } from './config';
import type {
  AffectName,
  AffectSignal,
  AffectSignalName,
  AffectVector,
  AppraisalResult,
} from './types';
import { AFFECT_NAMES } from './types';

export interface AppraisalInput {
  readonly eventType: string;
  readonly traits: TraitVector;
  readonly needs: NeedVector;
  readonly affect: AffectVector;
  readonly recent: RecentPsychologicalState;
  readonly recentDeaths: number;
  readonly recentSocialNegative: number;
  readonly relationship?: RelationshipState;
}

function signal(name: AffectSignalName, value: number, raw: number): AffectSignal {
  return { name, value, raw };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Normalize raw life-state inputs into bounded context signals. Trait signals
 * are `-1..+1` (50 -> 0); need/affect/recent signals are `0..1`.
 */
export function buildAffectSignals(input: AppraisalInput): readonly AffectSignal[] {
  const { traits, needs, affect, recent, relationship } = input;
  const rel = relationship?.dimensions;
  return [
    signal('RISK_TOLERANCE', normalizedTrait(traits.RiskTolerance), traits.RiskTolerance),
    signal('ADAPTABILITY', normalizedTrait(traits.Adaptability), traits.Adaptability),
    signal('SAFETY_NEED', clamp01(needs.Safety / 100), needs.Safety),
    signal('SOCIAL_NEED', clamp01(needs.Social / 100), needs.Social),
    signal('BELONGING_NEED', clamp01(needs.Belonging / 100), needs.Belonging),
    signal('PROGRESS_NEED', clamp01(needs.Progress / 100), needs.Progress),
    signal('WEALTH_NEED', clamp01(needs.Wealth / 100), needs.Wealth),
    signal('NOVELTY_NEED', clamp01(needs.Novelty / 100), needs.Novelty),
    signal('RECENT_FAILURE', clamp01(recent.RecentFailure / 100), recent.RecentFailure),
    signal('RECENT_SUCCESS', clamp01(recent.RecentSuccess / 100), recent.RecentSuccess),
    signal('RECENT_DEATHS', clamp01(input.recentDeaths / 4), input.recentDeaths),
    signal('RECENT_SOCIAL_NEGATIVE', clamp01(input.recentSocialNegative / 4), input.recentSocialNegative),
    signal('CURRENT_STRESS', clamp01(affect.Stress / 100), affect.Stress),
    signal('CURRENT_CONFIDENCE', clamp01(affect.Confidence / 100), affect.Confidence),
    signal('CURRENT_FRUSTRATION', clamp01(affect.Frustration / 100), affect.Frustration),
    signal('RELATIONSHIP_TRUST', rel ? clamp01(rel.Trust / 100) : 0, rel?.Trust ?? 0),
    signal('RELATIONSHIP_CONFLICT', rel ? clamp01(rel.Conflict / 100) : 0, rel?.Conflict ?? 0),
    signal('RELATIONSHIP_FAMILIARITY', rel ? clamp01(rel.Familiarity / 100) : 0, rel?.Familiarity ?? 0),
  ];
}

function zeroDelta(): AffectVector {
  return Object.fromEntries(AFFECT_NAMES.map((n) => [n, 0])) as Record<AffectName, number>;
}

/**
 * Bounded magnitude multiplier: `1 + SUM(amplifier*value) - SUM(dampener*value)`,
 * clamped to the configured range so no context can explode the reaction.
 */
export function appraisalMagnitudeMultiplier(
  template: AppraisalTemplate,
  signals: readonly AffectSignal[],
  policy: AffectPolicy = AFFECT_POLICY,
): number {
  const byName = new Map(signals.map((s) => [s.name, s.value]));
  let multiplier = 1;
  for (const amp of template.amplifiers) {
    multiplier += (byName.get(amp.signal) ?? 0) * amp.weight;
  }
  for (const damp of template.dampeners) {
    multiplier -= (byName.get(damp.signal) ?? 0) * damp.weight;
  }
  return Math.max(policy.magnitudeMultiplierMin, Math.min(policy.magnitudeMultiplierMax, multiplier));
}

/**
 * Deterministic appraisal. Returns a bounded signed affect delta plus the
 * normalized context signals and multiplier that produced it (admin/debug trace
 * only; never surfaced as raw numbers to normal players).
 */
export function appraiseEvent(
  input: AppraisalInput,
  policy: AffectPolicy = AFFECT_POLICY,
): AppraisalResult | undefined {
  const template = APPRAISAL_TEMPLATES[input.eventType];
  if (!template) return undefined;

  const signals = buildAffectSignals(input);
  const magnitudeMultiplier = appraisalMagnitudeMultiplier(template, signals, policy);
  const delta = zeroDelta() as Record<AffectName, number>;

  for (const name of AFFECT_NAMES) {
    const base = template.base[name] ?? 0;
    if (base === 0) continue;
    const scaled = base * magnitudeMultiplier;
    const cap = policy.maxAbsDeltaPerEvent[name];
    delta[name] = Math.max(-cap, Math.min(cap, scaled));
  }

  return {
    eventType: input.eventType,
    delta: clampDelta(delta, policy),
    factors: {
      eventType: input.eventType,
      signals,
      magnitudeMultiplier: Math.round(magnitudeMultiplier * 1000) / 1000,
      applied: true,
    },
    reasonCodes: template.reasonCodes,
  };
}

function clampDelta(delta: Record<AffectName, number>, policy: AffectPolicy): AffectVector {
  const out = {} as Record<AffectName, number>;
  for (const name of AFFECT_NAMES) {
    const cap = policy.maxAbsDeltaPerEvent[name];
    out[name] = Math.max(-cap, Math.min(cap, delta[name]));
  }
  return out;
}

/** Convenience: does an event type have a V1 appraisal template? */
export function hasAppraisalTemplate(eventType: string): boolean {
  return APPRAISAL_TEMPLATES[eventType] !== undefined;
}

export { clampAffect };
export type { NeedVector, TraitVector };