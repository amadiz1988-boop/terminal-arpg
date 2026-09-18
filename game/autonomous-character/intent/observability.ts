// AC3 — Part J player-observability projection.
//
// This is structured reason/event data for a future GOV6 observability surface.
// It is NOT a UI and invents no narrative: every field is a factual reference
// produced by the adapter.

import type { IntentLifecycleState, LifeIntent } from './contract';
import type { PersistentAgentOutcome, PersistentAgentObservation } from './port';

export interface IntentObservation {
  readonly characterId: string;
  readonly intentId: string;
  readonly intentType: LifeIntent['intentType'];
  readonly intentVersion: number;
  readonly lifecycle: IntentLifecycleState;
  /** PA-facing execution state, e.g. QUEUED/DISPATCHED/COMPLETED. */
  readonly executionState: string;
  readonly reasonCode: string;
  /** Ref to the AC1R DecisionTrace that produced this intent. */
  readonly decisionTraceRef: string;
  /** Ref to the factual Event Ledger row for the terminal outcome, when any. */
  readonly eventLedgerRef?: string;
  readonly logicalDestination?: string;
  readonly generation: number;
  readonly priority: number;
  readonly updatedAt: string;
  readonly sequence: number;
}

export interface ObservabilitySnapshot {
  readonly generatedAt: string;
  readonly intents: readonly IntentObservation[];
}

export function buildObservation(input: {
  readonly intent: LifeIntent;
  readonly lifecycle: IntentLifecycleState;
  readonly executionState: string;
  readonly reasonCode: string;
  readonly eventLedgerRef?: string;
  readonly updatedAt: string;
  readonly sequence: number;
}): IntentObservation {
  return {
    characterId: input.intent.characterId,
    intentId: input.intent.intentId,
    intentType: input.intent.intentType,
    intentVersion: input.intent.intentVersion,
    lifecycle: input.lifecycle,
    executionState: input.executionState,
    reasonCode: input.reasonCode,
    decisionTraceRef: input.intent.decisionTraceRef,
    ...(input.eventLedgerRef === undefined
      ? {}
      : { eventLedgerRef: input.eventLedgerRef }),
    ...(input.intent.logicalDestination === undefined
      ? {}
      : { logicalDestination: input.intent.logicalDestination }),
    generation: input.intent.generation,
    priority: input.intent.priority,
    updatedAt: input.updatedAt,
    sequence: input.sequence,
  };
}

export function formatIntentObservation(observation: IntentObservation): string {
  const parts = [
    `intent=${observation.intentId}`,
    `type=${observation.intentType}`,
    `state=${observation.lifecycle}`,
    `exec=${observation.executionState}`,
    `reason=${observation.reasonCode}`,
    `trace=${observation.decisionTraceRef}`,
  ];
  if (observation.eventLedgerRef) parts.push(`ledger=${observation.eventLedgerRef}`);
  return parts.join(' ');
}

export function pairObservationWithWorld(input: {
  readonly observation: IntentObservation;
  readonly world: PersistentAgentObservation | null;
  readonly outcome?: PersistentAgentOutcome;
}): string {
  const world = input.world
    ? `map=${input.world.map} hp=${input.world.hp}/${input.world.maxHp} mode=${input.world.agentMode}`
    : 'world=unavailable';
  const outcome = input.outcome
    ? `outcome=${input.outcome.status}:${input.outcome.reasonCode}`
    : 'outcome=pending';
  return `${formatIntentObservation(input.observation)} ${world} ${outcome}`;
}
