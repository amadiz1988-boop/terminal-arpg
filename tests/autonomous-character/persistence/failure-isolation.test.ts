import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { LifeEventLedger } from '../../../game/autonomous-character/persistence/ledger';
import type { LedgerEventRecord } from '../../../game/autonomous-character/persistence/ledger';
import { reduceLedgerEvent } from '../../../game/autonomous-character/persistence/reducer';
import { LifeDirectorScheduler } from '../../../game/autonomous-character/persistence/scheduler';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import { createNeeds } from '../../../game/autonomous-character/needs';

const NOW = '2026-01-01T00:00:00.000Z';

function bootstrap(count: number): {
  store: LifeStateStore;
  ledger: LifeEventLedger;
  scheduler: LifeDirectorScheduler;
  events: LedgerEventRecord[];
} {
  const store = new LifeStateStore();
  const ledger = new LifeEventLedger();
  const scheduler = new LifeDirectorScheduler(store, { staggerSeed: 3 });
  const events: LedgerEventRecord[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `c${i}`;
    store.setNeeds({
      characterId: id,
      values: createNeeds({ Social: 60 }),
      modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
      lastEvaluatedAt: NOW,
      lastEvaluatedTick: 0,
    });
    scheduler.enroll(id, 0);
    events.push({
      eventId: `ev-${i}`,
      sessionId: id,
      sequence: 1,
      actorId: id,
      targetIds: [],
      eventType: 'COMBAT_SUCCESS',
      occurredAt: NOW,
      inGameDay: 0,
      tick: 1,
      world: { map: 'test' },
      facts: {},
      importance: 1,
      source: 'TEST',
      schemaVersion: 1,
    });
  }
  return { store, ledger, scheduler, events };
}

describe('AC2 Part 11 — failure isolation', () => {
  it('stopping the scheduler leaves the store and ledger fully functional', () => {
    const { store, ledger, scheduler, events } = bootstrap(10);
    scheduler.pause(); // Life Director is "down"

    // Other components must keep working with no dependency on the scheduler.
    for (const event of events) {
      const appended = ledger.append(event);
      expect(appended.inserted).toBe(true);
      reduceLedgerEvent(store, appended.record, CURRENT_MODEL_VERSIONS);
    }

    expect(ledger.size).toBe(10);
    expect(store.getNeeds('c0')!.values.Social).toBeLessThanOrEqual(60);
    expect(scheduler.dueBatch(1_000_000)).toHaveLength(0);
  });

  it('resumes from persisted state and does not stall or duplicate', () => {
    const { store, scheduler } = bootstrap(10);
    // Simulate a restart: rebuild the scheduler over the persisted store.
    const restored = LifeStateStore.fromJSON(store.toJSON());
    const resumed = new LifeDirectorScheduler(restored, { staggerSeed: 3 });
    const batch = resumed.dueBatch(1_000_000);
    expect(batch.length).toBeGreaterThan(0);
    expect(batch.length).toBeLessThanOrEqual(10);
    expect(new Set(batch).size).toBe(batch.length);
    // Original scheduler object is untouched and independent.
    expect(scheduler.paused).toBe(false);
  });
});
