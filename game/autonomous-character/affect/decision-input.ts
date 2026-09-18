// AC2A — bounded Life Director decision input (GOV7 Part M).
//
// Affect is ONE bounded factor in the existing decomposable behavior score. It
// is never a hard gate: there is no `Stress > X => RETURN_TOWN`. Every
// contribution is emitted in the DecisionTrace and is capped by policy.

import type { HighLevelAction } from '../types';
import { AFFECT_DECISION_WEIGHTS, AFFECT_POLICY } from './config';
import type { AffectName, AffectVector } from './types';
import { AFFECT_NAMES } from './types';

/**
 * Normalized affect signal in -1..+1. Stress/Frustration are negative feelings
 * (higher = worse) so they are inverted for scoring: a high-stress character
 * receives positive pull for restorative actions such as RETURN_TOWN.
 */
function normalizedAffect(name: AffectName, affect: AffectVector): number {
  const value = affect[name];
  switch (name) {
    case 'Stress':
    case 'Frustration':
      return 1 - value / 50;
    default:
      return (value - 50) / 50;
  }
}

/** Bounded behavior-score contribution from affect for one action. */
export function affectModulation(
  affect: AffectVector | undefined,
  action: HighLevelAction,
): number {
  if (!affect) return 0;
  const weights = AFFECT_DECISION_WEIGHTS[action];
  let sum = 0;
  for (const name of AFFECT_NAMES) {
    const weight = weights[name];
    if (weight === undefined) continue;
    sum += normalizedAffect(name, affect) * weight;
  }
  return sum * AFFECT_POLICY.decisionScale;
}