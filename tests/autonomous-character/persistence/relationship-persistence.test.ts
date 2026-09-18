import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { LifeEventLedger } from '../../../game/autonomous-character/persistence/ledger';
import type { LedgerEventRecord } from '../../../game/autonomous-character/persistence/ledger';
import { reduceLedgerEvent } from '../../../game/autonomous-character/persistence/reducer';
import { compactStore } from '../../../game/autonomous-character/persistence/compaction';
import { LifeStateStore as Store } from '../../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import { RELATIONSHIP_POLICY } from '../../../game/autonomous-character/config';
import { createNeeds } from '../../../game/autonomous-character/needs';

const NOW = '2026-01-01T00:00:00.000Z';

function seedNeeds(store: Store, id: string): void {
  store.setNeeds({
    characterId: id,
    values: createNeeds(),
    modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
    lastEvaluatedAt: NOW,
    lastEvaluatedTick: 0,
  });
}

function event(
  id: string,
  actorId: string,
  targetIds: readonly string[],
  eventType: string,
  tick: number,
  sequence: number,
): LedgerEventRecord {
  return {
    eventId: id,
    sessionId: actorId,
    sequence,
    actorId,
    targetIds,
    eventType,
    occurredAt: NOW,
    inGameDay: Math.floor(tick / 96),
    tick,
    world: { map: 'test' },
    facts: {},
    importance: 1,
    source: 'TEST',
    schemaVersion: 1,
  };
}

function apply(store: Store, ledger: LifeEventLedger, record: LedgerEventRecord): void {
  const appended = ledger.append(record);
  reduceLedgerEvent(store, appended.record, CURRENT_MODEL_VERSIONS);
}

describe('AC2 Part 5 — relationship persistence', () => {
  it('creates relationships lazily, not by N^2 prepopulation', () => {
    const store = new LifeStateStore();
    expect(store.relationshipCount()).toBe(0);

    const ledger = new LifeEventLedger();
    seedNeeds(store, 'a');
    seedNeeds(store, 'b');
    apply(store, ledger, event('e1', 'a', ['b'], 'PARTY_JOINED', 1, 1));

    // actor->target and target->actor, nothing else.
    expect(store.relationshipCount()).toBe(2);
    expect(store.getRelationship('a', 'b')).toBeDefined();
    expect(store.getRelationship('b', 'a')).toBeDefined();
  });

  it('keeps relationships asymmetric', () => {
    const store = new LifeStateStore();
    const ledger = new LifeEventLedger();
    seedNeeds(store, 'a');
    seedNeeds(store, 'b');
    // HELP_GIVEN: actor helped other; target was healed by actor.
    apply(store, ledger, event('e1', 'a', ['b'], 'HELP_GIVEN', 1, 1));

    const ab = store.getRelationship('a', 'b')!;
    const ba = store.getRelationship('b', 'a')!;
    expect(ab.dimensions).not.toEqual(ba.dimensions);
  });

  it('bounds warm SharedHistory refs and never deletes durable facts', () => {
    const store = new LifeStateStore();
    const ledger = new LifeEventLedger();
    seedNeeds(store, 'a');
    seedNeeds(store, 'b');
    const overflow = RELATIONSHIP_POLICY.maxSharedHistory + 20;
    for (let i = 0; i < overflow; i += 1) {
      apply(store, ledger, event(`e${i}`, 'a', ['b'], 'SOCIAL_INTERACTION', i, i + 1));
    }
    const ab = store.getRelationship('a', 'b')!;
    expect(ab.sharedHistory.length).toBeLessThanOrEqual(RELATIONSHIP_POLICY.maxSharedHistory);
    expect(ledger.size).toBe(overflow);
    expect(ab.sharedHistory.length).toBeLessThan(ledger.size);
  });

  it('compaction preserves current derived dimensions', () => {
    const store = new LifeStateStore();
    const ledger = new LifeEventLedger();
    seedNeeds(store, 'a');
    seedNeeds(store, 'b');
    for (let i = 0; i < RELATIONSHIP_POLICY.maxSharedHistory + 10; i += 1) {
      apply(store, ledger, event(`e${i}`, 'a', ['b'], 'SOCIAL_INTERACTION', i, i + 1));
    }
    const before = { ...store.getRelationship('a', 'b')!.dimensions };
    const report = compactStore(store);
    const after = { ...store.getRelationship('a', 'b')!.dimensions };
    expect(report.derivedStateChanged).toBe(false);
    expect(after).toEqual(before);
    expect(store.getRelationship('a', 'b')!.sharedHistory.length).toBeLessThanOrEqual(
      report.relationshipsScanned >= 0 ? RELATIONSHIP_POLICY.maxSharedHistory : 0,
    );
  });

  it('keeps row count bounded for a large population (not O(N^2))', () => {
    const store = new LifeStateStore();
    const ledger = new LifeEventLedger();
    const population = 200;
    for (let i = 0; i < population; i += 1) seedNeeds(store, `c${i}`);
    for (let i = 0; i < population; i += 1) {
      const target = `c${(i + 1) % population}`;
      apply(store, ledger, event(`e${i}`, `c${i}`, [target], 'SOCIAL_INTERACTION', i, i + 1));
    }
    expect(store.relationshipCount()).toBeLessThanOrEqual(population * 2);
    expect(store.relationshipCount()).toBeLessThan(population * population);
  });
});
