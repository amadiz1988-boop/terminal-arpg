// AC2A — bounded affect vector arithmetic and deterministic decay.
//
// GOV7 Part I: decay / recovery is bounded, config-driven, restart-safe and
// deterministic. `applyAffectElapsed` is a pure function of (vector, elapsed,
// policy), so a restart replay produces the same state.

import { AFFECT_POLICY, type AffectPolicy } from './config';
import type { AffectName, AffectVector } from './types';
import { AFFECT_NAMES } from './types';

export function clampAffectValue(value: number, policy: AffectPolicy = AFFECT_POLICY): number {
  if (!Number.isFinite(value)) return policy.initial.Mood;
  return Math.min(policy.max, Math.max(policy.min, value));
}

export function clampAffect(
  affect: AffectVector,
  policy: AffectPolicy = AFFECT_POLICY,
): AffectVector {
  const out = {} as Record<AffectName, number>;
  for (const name of AFFECT_NAMES) out[name] = clampAffectValue(affect[name], policy);
  return out;
}

/** Initial bounded affect for a newly observed character. */
export function createAffect(
  values: Partial<Record<AffectName, number>> = {},
  policy: AffectPolicy = AFFECT_POLICY,
): AffectVector {
  const out = {} as Record<AffectName, number>;
  for (const name of AFFECT_NAMES) {
    out[name] = clampAffectValue(values[name] ?? policy.initial[name], policy);
  }
  return out;
}

export function addAffectDelta(
  affect: AffectVector,
  delta: AffectVector,
  policy: AffectPolicy = AFFECT_POLICY,
): AffectVector {
  const out = {} as Record<AffectName, number>;
  for (const name of AFFECT_NAMES) {
    out[name] = clampAffectValue(affect[name] + delta[name], policy);
  }
  return out;
}

/**
 * Deterministic bounded decay toward baseline.
 *
 * delta = clamp(decayPerTick * elapsedTicks, -catchup, +catchup)
 * then move each dimension toward its baseline by at most |delta|.
 */
export function applyAffectElapsed(
  affect: AffectVector,
  elapsedTicks: number,
  policy: AffectPolicy = AFFECT_POLICY,
): AffectVector {
  const bounded = Math.max(0, Math.min(policy.catchupMaxTicks, Math.floor(elapsedTicks)));
  const out = {} as Record<AffectName, number>;
  for (const name of AFFECT_NAMES) {
    const current = affect[name];
    const baseline = policy.baseline[name];
    const maxStep = policy.decayPerTick[name] * bounded;
    const gap = baseline - current;
    const step = Math.max(-maxStep, Math.min(maxStep, gap));
    out[name] = clampAffectValue(current + step, policy);
  }
  return out;
}

/** True when the vector is within the bounded range (invariant check). */
export function isBounded(
  affect: AffectVector,
  policy: AffectPolicy = AFFECT_POLICY,
): boolean {
  return AFFECT_NAMES.every(
    (name) => affect[name] >= policy.min && affect[name] <= policy.max && Number.isFinite(affect[name]),
  );
}