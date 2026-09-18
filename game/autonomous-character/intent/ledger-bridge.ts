// AC3 — REAL Persistent Agent life facts -> AC2 Event Ledger bridge.
//
// GOV4 Rule 18: the ledger stores facts, not generated memory. A PA command
// status of CONFIRMED only means "the directive was installed"; it is NOT a
// world outcome and must NEVER be turned into COMBAT_SUCCESS/MAP_VISITED.
//
// Instead, the adapter ingests the authoritative facts PA already writes into
// its own Event Ledger (`persistent_life_event`) and maps only those event
// types that also exist in the AC2 factual allowlist. The mapping is lossy on
// purpose: a PA fact with no AC2 equivalent is skipped, never invented.
//
// This module is PURE. Timestamps are inputs.

import type { PersistentAgentLifeFact } from './port';

export interface IntentFactInput {
  readonly characterId: string;
  readonly intentId: string;
  readonly eventType: string;
  readonly occurredAt: string;
  readonly importance: number;
  readonly facts: Readonly<Record<string, unknown>>;
  readonly map?: string;
}

export interface IntentFactSink {
  /** Returns the factual Event Ledger event id, or undefined if not recorded. */
  emit(input: IntentFactInput): string | undefined;
}

const NOOP_SINK: IntentFactSink = {
  emit: () => undefined,
};

export function noopFactSink(): IntentFactSink {
  return NOOP_SINK;
}

export interface PaFactMapping {
  /** Existing AC2 `FACTUAL_EVENT_TYPES` member, or null to skip. */
  readonly ac2EventType: string | null;
  readonly importance: number;
}

/**
 * PA `persistent_life_event.event_type` -> AC2 factual event type.
 *
 * Only types with a genuine AC2 equivalent are mapped. `LOOT_ACQUIRED`,
 * `SESSION_STARTED`, `SESSION_ENDED` and `NPC_INTERACTION` have no AC2 life
 * event and are intentionally skipped rather than coerced.
 */
export const PA_FACT_TO_AC2: Readonly<Record<string, PaFactMapping>> = {
  MONSTER_KILL: { ac2EventType: 'COMBAT_SUCCESS', importance: 1 },
  MAP_CHANGED: { ac2EventType: 'MAP_VISITED', importance: 1 },
  LOOT_ACQUIRED: { ac2EventType: null, importance: 0 },
  NPC_INTERACTION: { ac2EventType: null, importance: 0 },
  SESSION_STARTED: { ac2EventType: null, importance: 0 },
  SESSION_ENDED: { ac2EventType: null, importance: 0 },
};

export function mapPaFactToAc2(eventType: string): PaFactMapping {
  return PA_FACT_TO_AC2[eventType] ?? { ac2EventType: null, importance: 0 };
}

/**
 * Emit one REAL PA fact. `intentId` is the intent active when the fact was
 * observed; it is a correlation label only, never a fabricated outcome.
 */
export function emitPaFact(
  sink: IntentFactSink,
  characterId: string,
  intentId: string,
  fact: PersistentAgentLifeFact,
): string | undefined {
  const mapping = mapPaFactToAc2(fact.eventType);
  if (!mapping.ac2EventType) return undefined;
  return sink.emit({
    characterId,
    intentId,
    eventType: mapping.ac2EventType,
    occurredAt: fact.occurredAt,
    importance: mapping.importance,
    facts: {
      paEventId: fact.eventId,
      paEventType: fact.eventType,
      paSequence: fact.sequence,
      ...fact.facts,
    },
    ...(fact.map === undefined ? {} : { map: fact.map }),
  });
}
