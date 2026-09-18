// Module 4 — Relationship model V1.
//
// Relationship values are COMPRESSED STATE derived from real Event Ledger
// history. SharedHistory is a bounded list of factual event references, never
// a synthesized scalar and never fabricated.
//
// Relationships are directional (asymmetric): A may trust B more than B trusts A.

import { RELATIONSHIP_POLICY } from './config';
import { RELATIONSHIP_DIMENSIONS } from './types';
import type {
  RelationshipDeltaResult,
  RelationshipDimension,
  RelationshipDimensions,
  RelationshipEvent,
  RelationshipState,
  SharedHistoryRef,
} from './types';

function emptyDimensions(): Record<RelationshipDimension, number> {
  const out = {} as Record<RelationshipDimension, number>;
  for (const dim of RELATIONSHIP_DIMENSIONS) out[dim] = RELATIONSHIP_POLICY.initialDimensions[dim] ?? 0;
  return out;
}

export function createRelationship(
  fromCharacterId: string,
  toCharacterId: string,
  initial: Partial<Record<RelationshipDimension, number>> = {},
): RelationshipState {
  const dims = emptyDimensions();
  for (const dim of RELATIONSHIP_DIMENSIONS) {
    if (initial[dim] !== undefined) dims[dim] = clampDimension(dim, initial[dim] as number);
  }
  return {
    fromCharacterId,
    toCharacterId,
    dimensions: dims,
    sharedHistory: [],
    lastUpdatedTick: -1,
    lastInteractionTick: -1,
  };
}

export function clampDimension(dim: RelationshipDimension, value: number): number {
  const cap = RELATIONSHIP_POLICY.dimensionCaps[dim];
  return Math.min(cap.max, Math.max(cap.min, value));
}

export function relationshipKey(fromCharacterId: string, toCharacterId: string): string {
  return `${fromCharacterId}->${toCharacterId}`;
}

/**
 * Apply a factual relationship event to one direction of a pair.
 *
 * - deltas come from the policy table, not scattered conditionals
 * - positive / negative movement is rate limited per tick
 * - dimensions are capped
 * - SharedHistory keeps a bounded list of factual references
 */
export function applyRelationshipEvent(
  state: RelationshipState,
  event: RelationshipEvent,
): RelationshipDeltaResult {
  const rule = RELATIONSHIP_POLICY.eventDeltas[event.eventType];
  if (rule === undefined) {
    return { next: state, appliedDelta: zeroDelta(), rateLimited: false, cappedDimensions: [] };
  }

  const raw = zeroDelta();
  for (const dim of RELATIONSHIP_DIMENSIONS) raw[dim] = rule[dim] ?? 0;

  let positiveUsed = 0;
  let negativeUsed = 0;
  const applied = zeroDelta();
  const capped: RelationshipDimension[] = [];
  let rateLimited = false;

  const dims = { ...(state.dimensions as Record<RelationshipDimension, number>) };

  for (const dim of RELATIONSHIP_DIMENSIONS) {
    let delta = raw[dim];
    if (delta === 0) continue;

    if (delta > 0) {
      const remaining = RELATIONSHIP_POLICY.maxPositiveDeltaPerTick - positiveUsed;
      if (remaining <= 0) { rateLimited = true; continue; }
      if (delta > remaining) { delta = remaining; rateLimited = true; }
      positiveUsed += delta;
    } else {
      const remaining = RELATIONSHIP_POLICY.maxNegativeDeltaPerTick - negativeUsed;
      if (remaining <= 0) { rateLimited = true; continue; }
      if (-delta > remaining) { delta = -remaining; rateLimited = true; }
      negativeUsed += -delta;
    }

    const before = dims[dim];
    const after = clampDimension(dim, before + delta);
    if (after !== before + delta) capped.push(dim);
    dims[dim] = after;
    applied[dim] = after - before;
  }

  const ref: SharedHistoryRef = {
    eventId: event.eventId,
    eventType: event.eventType,
    inGameDay: event.inGameDay,
    tick: event.tick,
    factsRef: event.factsRef,
  };
  const history = [...state.sharedHistory, ref];
  while (history.length > RELATIONSHIP_POLICY.maxSharedHistory) history.shift();

  return {
    next: {
      ...state,
      dimensions: dims,
      sharedHistory: history,
      lastUpdatedTick: event.tick,
    },
    appliedDelta: applied,
    rateLimited,
    cappedDimensions: capped,
  };
}

/** Apply one in-game day of slow decay toward baseline. Conflict fades faster. */
export function applyDailyRelationshipDecay(state: RelationshipState): RelationshipState {
  const dims = { ...(state.dimensions as Record<RelationshipDimension, number>) };
  for (const dim of RELATIONSHIP_DIMENSIONS) {
    const decay = RELATIONSHIP_POLICY.decayPerDay[dim] ?? 0;
    if (decay <= 0) continue;
    const baseline = RELATIONSHIP_POLICY.initialDimensions[dim] ?? 0;
    const value = dims[dim];
    if (value > baseline) dims[dim] = Math.max(baseline, value - decay);
    else if (value < baseline) dims[dim] = Math.min(baseline, value + decay);
  }
  return { ...state, dimensions: dims };
}

export function recordInteraction(state: RelationshipState, tick: number): RelationshipState {
  return { ...state, lastInteractionTick: tick };
}

/**
 * RelationshipPull for scoring: a bounded, explainable scalar in roughly
 * -100..+100. It is intentionally multi-dimensional; no single "好感度".
 */
export function relationshipPull(state: RelationshipState | undefined, weights: Readonly<Record<string, number>>): number {
  if (!state) return 0;
  const d = state.dimensions;
  let pull = 0;
  pull += (weights.Familiarity ?? 0) * d.Familiarity;
  pull += (weights.Trust ?? 0) * d.Trust;
  pull += (weights.Respect ?? 0) * d.Respect;
  pull += (weights.Reliance ?? 0) * d.Reliance;
  pull += (weights.Affection ?? 0) * d.Affection;
  pull += (weights.Conflict ?? 0) * d.Conflict;
  pull += (weights.SharedHistory ?? 0) * Math.min(state.sharedHistory.length, 10) * 10;
  // Bounded pull: relationships are a modifier, never a dominant override.
  return Math.max(-1.2, Math.min(1.2, pull / 100));
}

function zeroDelta(): Record<RelationshipDimension, number> {
  const out = {} as Record<RelationshipDimension, number>;
  for (const dim of RELATIONSHIP_DIMENSIONS) out[dim] = 0;
  return out;
}

export function sharedHistoryEventCount(
  state: RelationshipState | undefined,
  type: SharedHistoryRef['eventType'],
): number {
  if (!state) return 0;
  return state.sharedHistory.filter((h) => h.eventType === type).length;
}

export function relationshipSnapshot(state: RelationshipState): RelationshipDimensions {
  return state.dimensions;
}
