// Module 2 — Personality traits V1 + bounded personality drift.
//
// Reference: docs/autonomous-character/REFERENCES.md#the-sims-autonomy
// (descriptive amoral traits; independently reimplemented, no external code).

import {
  PERSONALITY_DRIFT_POLICY,
  TRAIT_MAX,
  TRAIT_MIN,
  TRAIT_NEUTRAL,
  type PersonalityDriftEventKind,
} from './config';
import { TRAIT_NAMES, type TraitName, type TraitVector } from './types';
import type { SeededRandom } from './rng';

export interface TraitDriftEvent {
  readonly kind: PersonalityDriftEventKind;
  /** Direction per trait, -1..+1. Unspecified traits drift 0. */
  readonly direction?: Partial<Record<TraitName, number>>;
}

export function clampTrait(value: number): number {
  if (Number.isNaN(value)) return TRAIT_NEUTRAL;
  return Math.min(TRAIT_MAX, Math.max(TRAIT_MIN, value));
}

export function clampNeed(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function neutralTraits(): TraitVector {
  const out = {} as Record<TraitName, number>;
  for (const name of TRAIT_NAMES) out[name] = TRAIT_NEUTRAL;
  return out;
}

export function createTraits(values: Partial<Record<TraitName, number>>): TraitVector {
  const out = {} as Record<TraitName, number>;
  for (const name of TRAIT_NAMES) {
    out[name] = clampTrait(values[name] ?? TRAIT_NEUTRAL);
  }
  return out;
}

/** Normalized trait in -1..+1 where 50 -> 0. */
export function normalizedTrait(value: number): number {
  return (clampTrait(value) - TRAIT_NEUTRAL) / TRAIT_NEUTRAL;
}

/**
 * Apply a bounded personality drift.
 *
 * - Normal day: random drift within `normalDailyDriftCap` per trait.
 * - Major event: bounded by `majorEventDriftCap` and the event weight.
 * - Total movement per day is clamped by `dailyTotalDriftCap` per trait.
 *
 * One death, one rejection or one rescue can never radically rewrite personality.
 */
export function applyPersonalityDrift(
  traits: TraitVector,
  event: TraitDriftEvent,
  rng: SeededRandom,
): TraitVector {
  const policy = PERSONALITY_DRIFT_POLICY;
  const out = {} as Record<TraitName, number>;
  const isNormalDay = event.kind === 'NORMAL_DAY';
  const weight = event.kind === 'NORMAL_DAY'
    ? 1
    : policy.majorEventWeights[event.kind] ?? 0;

  for (const name of TRAIT_NAMES) {
    const definitionCap = isNormalDay
      ? policy.normalDailyDriftCap
      : policy.majorEventDriftCap * weight;
    const perTraitCap = Math.min(definitionCap, policy.dailyTotalDriftCap);
    const direction = event.direction?.[name];
    let delta: number;
    if (direction !== undefined) {
      delta = Math.max(-1, Math.min(1, direction)) * perTraitCap;
    } else if (isNormalDay) {
      delta = rng.range(-perTraitCap, perTraitCap);
    } else {
      delta = 0;
    }
    out[name] = clampTrait(traits[name] + delta);
  }
  return out;
}
