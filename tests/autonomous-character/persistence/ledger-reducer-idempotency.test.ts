import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import {
  LifeEventLedger,
  NonFactualEventError,
} from '../../../game/autonomous-character/persistence/ledger';
import type { LedgerEventRecord } from '../../../game/autonomous-character/persistence/ledger';
import { reduceLedgerEvent } from '../../../game/autonomous-character/persistence/reducer';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import { createNeeds } from '../../../game/autonomous-character/needs';

const NOW = '2026-01-01T00:00:00.000Z';

function seed(store: LifeStateStore, id: string): void {
  store.setNeeds({
    characterId: id,
    values: createNeeds({ Social: 50 }),
    modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
    lastEvaluatedAt: NOW,
    lastEvaluatedTick: 0,
  });
}

function record(eventId: string, eventType: string, sequence = 1): LedgerEventRecord {
  return {
    eventId,
    sessionId: 'a',
    sequence,
    actorId: 'a',
    targetIds: ['b'],
    eventType,
    occurredAt: NOW,
    inGameDay: 0,
    tick: 1,
    world: { map: 'test' },
    facts: {},
    importance: 1,
    source: 'TEST',
    schemaVersion: 1,
  };
}

describe('AC2 Part 6 — Event Ledger is factual and idempotent', () => {
  it('rejects non-factual event types at the boundary', () => {
    const ledger = new LifeEventLedger();
    expect(() =>
      ledger.append({ ...record('x', 'FEELING_BETRAYED'), }),
    ).toThrow(NonFactualEventError);
  });

  it('de-duplicates the same (session, sequence)', () => {
    const ledger = new LifeEventLedger();
    const first = ledger.append(record('ev-1', 'PARTY_JOINED', 1));
    const second = ledger.append(record('ev-1b', 'PARTY_JOINED', 1));
    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(ledger.size).toBe(1);
  });

  it('de-duplicates the same event id across sequences', () => {
    const ledger = new LifeEventLedger();
    ledger.append(record('ev-1', 'PARTY_JOINED', 1));
    const again = ledger.append(record('ev-1', 'PARTY_JOINED', 2));
    expect(again.duplicate).toBe(true);
    expect(ledger.size).toBe(1);
  });
});

describe('AC2 Part 8 — reducer idempotency', () => {
  it('never double-applies a Trust/Social delta for the same event', () => {
    const once = new LifeStateStore();
    const twice = new LifeStateStore();
    seed(once, 'a');
    seed(once, 'b');
    seed(twice, 'a');
    seed(twice, 'b');

    const ev = record('ev-1', 'HELP_GIVEN');

    const singleLedger = new LifeEventLedger();
    const appendedSingle = singleLedger.append(ev);
    reduceLedgerEvent(once, appendedSingle.record, CURRENT_MODEL_VERSIONS);

    const doubleLedger = new LifeEventLedger();
    const appendedDouble = doubleLedger.append(ev);
    reduceLedgerEvent(twice, appendedDouble.record, CURRENT_MODEL_VERSIONS);
    const second = reduceLedgerEvent(twice, appendedDouble.record, CURRENT_MODEL_VERSIONS);

    expect(second.applied).toBe(false);
    expect(second.reason).toBe('ALREADY_APPLIED');
    expect(twice.getNeeds('a')!.values).toEqual(once.getNeeds('a')!.values);
    expect(twice.getRelationship('a', 'b')!.dimensions).toEqual(
      once.getRelationship('a', 'b')!.dimensions,
    );
  });

  it('marks unmapped factual types so they cannot re-enter', () => {
    const store = new LifeStateStore();
    seed(store, 'a');
    const ev = record('ev-x', 'MAP_VISITED');
    const first = reduceLedgerEvent(store, ev, CURRENT_MODEL_VERSIONS);
    const second = reduceLedgerEvent(store, ev, CURRENT_MODEL_VERSIONS);
    expect(first.applied).toBe(true);
    expect(second.applied).toBe(false);
  });
});
