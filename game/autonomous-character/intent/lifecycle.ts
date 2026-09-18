// AC3 — intent lifecycle state machine.
//
// PROPOSED -> ACCEPTED -> EXECUTING -> COMPLETED | FAILED | INTERRUPTED
//                                    \-> EXPIRED
//
// Safety and player authority may interrupt from ACCEPTED or EXECUTING. A
// terminal state is never reinterpreted by the Persistent Agent: the factual
// outcome is reported back and the Life Director reevaluates later.

import type { IntentLifecycleState, IntentReasonCode } from './contract';
import { TERMINAL_LIFECYCLE_STATES } from './contract';

export interface IntentTransition {
  readonly from: IntentLifecycleState;
  readonly to: IntentLifecycleState;
  readonly reasonCode: IntentReasonCode;
  readonly at: string;
  readonly detail?: string;
}

export interface IntentLifecycleRecord {
  readonly intentId: string;
  readonly characterId: string;
  state: IntentLifecycleState;
  reasonCode: IntentReasonCode;
  readonly createdAt: string;
  updatedAt: string;
  readonly transitions: IntentTransition[];
}

const ALLOWED_TRANSITIONS: Readonly<
  Record<IntentLifecycleState, readonly IntentLifecycleState[]>
> = {
  PROPOSED: ['ACCEPTED', 'EXPIRED', 'INTERRUPTED', 'FAILED'],
  ACCEPTED: ['EXECUTING', 'INTERRUPTED', 'FAILED', 'EXPIRED'],
  EXECUTING: ['COMPLETED', 'FAILED', 'INTERRUPTED', 'EXPIRED'],
  COMPLETED: [],
  FAILED: [],
  INTERRUPTED: [],
  EXPIRED: [],
};

export function isTerminalState(state: IntentLifecycleState): boolean {
  return TERMINAL_LIFECYCLE_STATES.includes(state);
}

export function canTransition(
  from: IntentLifecycleState,
  to: IntentLifecycleState,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export class IllegalIntentTransitionError extends Error {
  constructor(from: IntentLifecycleState, to: IntentLifecycleState) {
    super(`Illegal intent lifecycle transition: ${from} -> ${to}`);
    this.name = 'IllegalIntentTransitionError';
  }
}

export function createLifecycleRecord(input: {
  readonly intentId: string;
  readonly characterId: string;
  readonly at: string;
  readonly reasonCode?: IntentReasonCode;
}): IntentLifecycleRecord {
  return {
    intentId: input.intentId,
    characterId: input.characterId,
    state: 'PROPOSED',
    reasonCode: input.reasonCode ?? 'LIFE_DIRECTOR_SELECTED',
    createdAt: input.at,
    updatedAt: input.at,
    transitions: [],
  };
}

/**
 * Apply one transition in place. Illegal transitions throw rather than being
 * silently coerced, so a bug can never turn FAILED into COMPLETED.
 */
export function applyTransition(
  record: IntentLifecycleRecord,
  to: IntentLifecycleState,
  reasonCode: IntentReasonCode,
  at: string,
  detail?: string,
): IntentTransition {
  if (record.state === to) {
    throw new IllegalIntentTransitionError(record.state, to);
  }
  if (!canTransition(record.state, to)) {
    throw new IllegalIntentTransitionError(record.state, to);
  }
  const transition: IntentTransition = {
    from: record.state,
    to,
    reasonCode,
    at,
    ...(detail === undefined ? {} : { detail }),
  };
  record.state = to;
  record.reasonCode = reasonCode;
  record.updatedAt = at;
  record.transitions.push(transition);
  return transition;
}
