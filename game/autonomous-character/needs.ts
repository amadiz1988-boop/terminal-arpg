// Module 3 — Dynamic needs V1.
//
// Reference: docs/autonomous-character/REFERENCES.md#the-sims-autonomy
// (motives rise when unmet; independently reimplemented).
//
// Needs are 0..100 where HIGH = STRONGER UNMET NEED (motivational pressure).
// Needs change quickly (minutes / hours scale) relative to personality.

import { NEED_DEFINITIONS, NEED_DYNAMICS_TABLE } from './config';
import { NEED_NAMES, type HighLevelAction, type NeedName, type NeedVector } from './types';
import { clampNeed } from './personality';

export function createNeeds(values: Partial<Record<NeedName, number>> = {}): NeedVector {
  const out = {} as Record<NeedName, number>;
  for (const name of NEED_NAMES) out[name] = clampNeed(values[name] ?? 0);
  return out;
}

function applyRule(
  needs: NeedVector,
  rule: Readonly<Record<NeedName, number>>,
): NeedVector {
  const out = {} as Record<NeedName, number>;
  for (const name of NEED_NAMES) {
    const maxDelta = NEED_DEFINITIONS[name].maxDeltaPerTick;
    const delta = Math.max(-maxDelta, Math.min(maxDelta, rule[name]));
    out[name] = clampNeed(needs[name] + delta);
  }
  return out;
}

/** Passive pressure accrual for one tick. */
export function tickPassiveNeeds(needs: NeedVector): NeedVector {
  return applyRule(needs, NEED_DYNAMICS_TABLE.passive);
}

/** Apply the outcome of a selected high-level action. */
export function applyActionToNeeds(needs: NeedVector, action: HighLevelAction): NeedVector {
  return applyRule(needs, NEED_DYNAMICS_TABLE.actions[action]);
}

export interface NamedNeedEvent {
  readonly type: string;
  /** Optional scalar multiplier for the rule (default 1). */
  readonly magnitude?: number;
}

/** Apply a named factual event (from the Event Ledger / simulation). */
export function applyNeedEvent(needs: NeedVector, event: NamedNeedEvent): NeedVector {
  const rule = NEED_DYNAMICS_TABLE.events[event.type];
  if (!rule) return needs;
  const magnitude = event.magnitude ?? 1;
  const scaled = {} as Record<NeedName, number>;
  for (const name of NEED_NAMES) scaled[name] = rule[name] * magnitude;
  return applyRule(needs, scaled);
}

export interface NeedStateSnapshot {
  readonly tick: number;
  readonly inGameDay: number;
  readonly needs: NeedVector;
}

/**
 * Deterministic V1 examples required by policy:
 * - social interaction satisfies Social
 * - repetitive farming raises Novelty pressure
 * - repeated failure / death raises Safety
 * - lack of progress raises Progress
 * - successful group activity satisfies Belonging
 * - resource shortage raises Wealth
 */
export const REQUIRED_NEED_EXAMPLES: readonly {
  readonly statement: string;
  readonly event: string;
  readonly expectation: readonly NeedName[];
}[] = [
  { statement: 'social interaction satisfies Social', event: 'SOCIALIZE', expectation: ['Social'] },
  { statement: 'repetitive farming raises Novelty', event: 'REPETITIVE_FARM', expectation: ['Novelty'] },
  { statement: 'repeated failure/death raises Safety', event: 'DEATH', expectation: ['Safety'] },
  { statement: 'lack of progress raises Progress', event: 'REPEATED_FAILURE', expectation: ['Progress'] },
  { statement: 'group success satisfies Belonging', event: 'GROUP_SUCCESS', expectation: ['Belonging'] },
  { statement: 'resource shortage raises Wealth', event: 'RESOURCE_SHORTAGE', expectation: ['Wealth'] },
];
