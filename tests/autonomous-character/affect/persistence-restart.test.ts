import { describe, expect, it } from 'vitest';
import { MAX_AFFECT_HISTORY_ENTRIES, LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../../../game/autonomous-character/persistence/versions';
import {
  migrateAffectRecord,
  migrateStoreAffect,
  UnsupportedAffectModelVersionError,
} from '../../../game/autonomous-character/persistence/migrations';
import { createAffect } from '../../../game/autonomous-character/affect/affect-vector';
import { PersistentLifeRuntime } from '../../../game/autonomous-character/sim/persistent-runtime';
import { ARCHETYPE_FIXTURES } from '../../../game/autonomous-character/fixtures/archetypes';
import { seedCharacter, makeEvent, processEvent, affectOf, NOW } from './support/harness';

describe('AC2A Parts J/Q — persistence, restart replay and idempotency', () => {
  it('DUPLICATE_EVENT_DOUBLE_APPLY = NO (same event_id twice)', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    const event = makeEvent('a', 'DEATH', { tick: 5 });
    const first = processEvent(store, event);
    const afterFirst = { ...affectOf(store, 'a') };
    const second = processEvent(store, event);
    expect(first.affect).toBeDefined();
    expect(second.applied).toBe(false);
    expect(second.reason).toBe('ALREADY_APPLIED');
    expect(second.affect).toBeUndefined();
    expect(affectOf(store, 'a')).toEqual(afterFirst);
  });

  it('restart from checkpoint then continue equals uninterrupted execution', () => {
    const seed = 0xac2a_2026;
    const uninterrupted = new PersistentLifeRuntime({ seed }).run(10, []);
    const restarted = new PersistentLifeRuntime({ seed }).run(10, [3, 6, 9]);
    expect(restarted.decisionHash).toBe(uninterrupted.decisionHash);
    expect(restarted.store.toJSON()).toBe(uninterrupted.store.toJSON());
    for (const fixture of ARCHETYPE_FIXTURES) {
      expect(restarted.store.getAffect(fixture.id)).toEqual(uninterrupted.store.getAffect(fixture.id));
    }
  });

  it('keeps affect history bounded (no unbounded history growth)', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    for (let i = 1; i <= MAX_AFFECT_HISTORY_ENTRIES * 2; i += 1) {
      processEvent(store, makeEvent('a', 'MONSTER_KILL', { tick: i, sequence: i }));
    }
    expect(store.getAffectHistory('a').length).toBeLessThanOrEqual(MAX_AFFECT_HISTORY_ENTRIES);
  });

  it('migrates affect model versions idempotently and rejects unknown versions', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    const record = store.getAffect('a')!;
    expect(migrateAffectRecord(record)).toBe(record);
    const report = migrateStoreAffect(store);
    expect(report.scannedRows).toBe(1);
    expect(report.migratedRows).toBe(0);
    expect(() =>
      migrateAffectRecord({ ...record, values: createAffect(), modelVersion: 99 }),
    ).toThrow(UnsupportedAffectModelVersionError);
  });

  it('persists the affect model version', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    expect(store.getAffect('a')!.modelVersion).toBe(CURRENT_MODEL_VERSIONS.affectModelVersion);
    expect(store.getAffect('a')!.lastEvaluatedAt).toBe(NOW);
  });
});