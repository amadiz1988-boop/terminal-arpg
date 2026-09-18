// AC2 Persistent Life State — factual Event Ledger adapter.
//
// GOV4 Rule 18 / Part 6: the ledger stores FACTS only. It never stores generated
// emotional interpretation. This in-memory adapter mirrors the incumbent
// `persistent_life_event` semantics (per-session monotonic sequence, idempotent
// append) so the AC3 DB adapter can implement the same contract.
//
// The adapter is deterministic: the authoritative timestamp is an input, never
// read from a clock inside the ledger.

import type { LifeControlSource } from '../affect/types';
import { LEDGER_SCHEMA_VERSION } from './versions';

/** Factual world/context identifiers attached to a ledger event. */
export interface WorldContext {
  readonly map?: string;
  readonly zone?: string;
  readonly instance?: string;
  readonly partyId?: string;
}

export interface LedgerEventInput {
  readonly eventId: string;
  readonly sessionId: string;
  readonly sequence: number;
  readonly actorId: string;
  readonly targetIds?: readonly string[];
  readonly eventType: string;
  /** Authoritative timestamp, ISO-8601. */
  readonly occurredAt: string;
  readonly inGameDay: number;
  readonly tick: number;
  readonly world?: WorldContext;
  readonly facts?: Readonly<Record<string, unknown>>;
  readonly importance?: number;
  readonly source?: string;
  /**
   * Who controlled the character when this fact occurred (GOV7 section 12).
   * Provenance only — it never changes psychological reduction.
   */
  readonly controlSource?: LifeControlSource;
}

export interface LedgerEventRecord extends LedgerEventInput {
  readonly targetIds: readonly string[];
  readonly world: WorldContext;
  readonly facts: Readonly<Record<string, unknown>>;
  readonly importance: number;
  readonly source: string;
  readonly schemaVersion: number;
}

/**
 * Facts-only allowlist. Any event type not listed here is rejected at the
 * ledger boundary so generated interpretation can never become world history.
 */
export const FACTUAL_EVENT_TYPES: readonly string[] = [
  'PARTY_JOINED',
  'PARTY_LEFT',
  'HELP_RECEIVED',
  'HELP_GIVEN',
  'PLAYER_REJECTED_INVITE',
  'DEATH',
  'QUEST_COMPLETED',
  'LEVEL_UP',
  'MAP_VISITED',
  'COMBAT_SUCCESS',
  'SOCIAL_INTERACTION',
  'RECOVERY',
  'RESCUED',
  'REPEATED_FAILURE',
  'REPETITIVE_FARM',
  'RESOURCE_SHORTAGE',
  'GROUP_SUCCESS',
  'PARTY_REJECTED',
  'LONELY',
  // AC2A (GOV7 Part D) factual aliases backed by the same real world signals.
  'MONSTER_KILL',
  'HEAL_RECEIVED',
  'PARTY_SHARED',
  'MAP_DISCOVERED',
  'INVITE_ACCEPTED',
  'INVITE_REJECTED',
  'ACTIVITY_SUCCESS',
  'ACTIVITY_FAILURE',
];

const FACTUAL_EVENT_TYPE_SET = new Set(FACTUAL_EVENT_TYPES);

export function isFactualEventType(eventType: string): boolean {
  return FACTUAL_EVENT_TYPE_SET.has(eventType);
}

export interface AppendResult {
  readonly inserted: boolean;
  readonly duplicate: boolean;
  readonly record: LedgerEventRecord;
}

export class NonFactualEventError extends Error {
  constructor(eventType: string) {
    super(`Non-factual event type rejected by Event Ledger: ${eventType}`);
    this.name = 'NonFactualEventError';
  }
}

function ledgerKey(sessionId: string, sequence: number): string {
  return `${sessionId}#${sequence}`;
}

export class LifeEventLedger {
  private readonly byKey = new Map<string, LedgerEventRecord>();
  private readonly byId = new Map<string, LedgerEventRecord>();

  get size(): number {
    return this.byId.size;
  }

  /**
   * Idempotent append. A duplicate (sessionId, sequence) or eventId returns
   * `{ inserted: false, duplicate: true }` and mutates nothing — the same
   * contract as `ON DUPLICATE KEY UPDATE event_id=event_id`.
   */
  append(input: LedgerEventInput): AppendResult {
    if (!isFactualEventType(input.eventType)) {
      throw new NonFactualEventError(input.eventType);
    }
    const key = ledgerKey(input.sessionId, input.sequence);
    const existing = this.byKey.get(key) ?? this.byId.get(input.eventId);
    if (existing) {
      return { inserted: false, duplicate: true, record: existing };
    }
    const record: LedgerEventRecord = {
      ...input,
      targetIds: input.targetIds ?? [],
      world: input.world ?? {},
      facts: input.facts ?? {},
      importance: input.importance ?? 0,
      source: input.source ?? 'AC2',
      schemaVersion: LEDGER_SCHEMA_VERSION,
    };
    this.byKey.set(key, record);
    this.byId.set(record.eventId, record);
    return { inserted: true, duplicate: false, record };
  }

  has(eventId: string): boolean {
    return this.byId.has(eventId);
  }

  get(eventId: string): LedgerEventRecord | undefined {
    return this.byId.get(eventId);
  }

  /** Highest stored sequence for a session, or 0. Mirrors resume_sequence. */
  maxSequence(sessionId: string): number {
    let max = 0;
    for (const record of this.byId.values()) {
      if (record.sessionId === sessionId && record.sequence > max) max = record.sequence;
    }
    return max;
  }

  /** Events where the character is actor or target, ordered by sequence. */
  forCharacter(characterId: string): LedgerEventRecord[] {
    const out: LedgerEventRecord[] = [];
    for (const record of this.byId.values()) {
      if (record.actorId === characterId || record.targetIds.includes(characterId)) {
        out.push(record);
      }
    }
    out.sort((a, b) => a.sequence - b.sequence || a.eventId.localeCompare(b.eventId));
    return out;
  }

  all(): LedgerEventRecord[] {
    return [...this.byId.values()].sort(
      (a, b) => a.sequence - b.sequence || a.eventId.localeCompare(b.eventId),
    );
  }

  /** Stable JSON snapshot for restart tests. */
  toJSON(): readonly LedgerEventRecord[] {
    return this.all();
  }

  static fromJSON(records: readonly LedgerEventRecord[]): LifeEventLedger {
    const ledger = new LifeEventLedger();
    for (const record of records) {
      ledger.append(record);
    }
    return ledger;
  }
}
