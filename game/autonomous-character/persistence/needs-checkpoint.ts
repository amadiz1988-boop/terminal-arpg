// AC2 Persistent Life State — checkpointed need derivation (Part 4).
//
// Needs are never written per second. A checkpoint stores the need vector and
// the authoritative evaluation time; elapsed passive change is DERIVED when the
// next evaluation happens. The catch-up is bounded so a long offline gap cannot
// saturate a need and restart equivalence stays deterministic.

import { NEED_DEFINITIONS } from '../config';
import { clampNeed } from '../personality';
import { NEED_NAMES } from '../types';
import type { NeedVector } from '../types';
import { NEED_MODEL_VERSION_V1 } from './versions';
import type { NeedsRecord } from './store';

/** Longest elapsed window applied in one catch-up (7 in-game days). */
export const NEED_CATCHUP_MAX_TICKS = 96 * 7;

export class UnsupportedNeedModelVersionError extends Error {
  constructor(version: number) {
    super(`Unsupported need model version: ${version}`);
    this.name = 'UnsupportedNeedModelVersionError';
  }
}

/**
 * Deterministic elapsed passive update.
 *
 * delta[i] = clamp(passivePerTick[i] * elapsedTicks,
 *                  -maxDeltaPerTick[i], +maxDeltaPerTick[i])
 */
export function applyElapsedPassive(
  needs: NeedVector,
  elapsedTicks: number,
  modelVersion: number = NEED_MODEL_VERSION_V1,
): NeedVector {
  if (modelVersion !== NEED_MODEL_VERSION_V1) {
    throw new UnsupportedNeedModelVersionError(modelVersion);
  }
  const boundedTicks = Math.max(0, Math.min(NEED_CATCHUP_MAX_TICKS, Math.floor(elapsedTicks)));
  const out = {} as Record<(typeof NEED_NAMES)[number], number>;
  for (const name of NEED_NAMES) {
    const definition = NEED_DEFINITIONS[name];
    const raw = definition.passivePerTick * boundedTicks;
    const delta = Math.max(-definition.maxDeltaPerTick, Math.min(definition.maxDeltaPerTick, raw));
    out[name] = clampNeed(needs[name] + delta);
  }
  return out;
}

/**
 * Advance a checkpointed need record to `currentTick`. Idempotent when called
 * twice for the same tick (elapsed becomes 0).
 */
export function evaluateNeeds(
  record: NeedsRecord,
  currentTick: number,
  currentAt: string,
): NeedsRecord {
  const elapsed = currentTick - record.lastEvaluatedTick;
  return {
    ...record,
    values: applyElapsedPassive(record.values, elapsed, record.modelVersion),
    lastEvaluatedTick: currentTick,
    lastEvaluatedAt: currentAt,
  };
}

export function elapsedTicks(record: NeedsRecord, currentTick: number): number {
  return Math.max(0, currentTick - record.lastEvaluatedTick);
}
