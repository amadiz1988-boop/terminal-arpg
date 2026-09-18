import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import type { PersonalityTraitRecord } from '../../../game/autonomous-character/persistence/store';
import {
  migratePersonalityTrait,
  migratePersonalityTraitV1toV2,
  migrateStorePersonality,
} from '../../../game/autonomous-character/persistence/migrations';
import type { PersonalityTraitRecordV1 } from '../../../game/autonomous-character/persistence/migrations';
import {
  PERSONALITY_MODEL_VERSION_V1,
  PERSONALITY_MODEL_VERSION_V2,
} from '../../../game/autonomous-character/persistence/versions';
import { TRAIT_NAMES } from '../../../game/autonomous-character/types';

const NOW = '2026-01-01T00:00:00.000Z';

function v1Row(traitName: (typeof TRAIT_NAMES)[number], value: number): PersonalityTraitRecordV1 {
  return {
    characterId: 'c1',
    traitName,
    modelVersion: PERSONALITY_MODEL_VERSION_V1,
    value,
    updatedAt: NOW,
  };
}

describe('AC2 Part 9 — model version migration', () => {
  it('V1 -> V2 preserves every trait value exactly', () => {
    for (let i = 0; i < TRAIT_NAMES.length; i += 1) {
      const value = 20 + i * 5;
      const migrated = migratePersonalityTraitV1toV2(v1Row(TRAIT_NAMES[i], value));
      expect(migrated.value).toBe(value);
      expect(migrated.lastUpdatedAt).toBe(NOW);
      expect(migrated.traitConfidence).toBe(100);
      expect(migrated.modelVersion).toBe(PERSONALITY_MODEL_VERSION_V2);
    }
  });

  it('migration is idempotent', () => {
    const migrated = migratePersonalityTraitV1toV2(v1Row('Sociability', 63));
    const again = migratePersonalityTrait(migrated);
    expect(again).toBe(migrated);
    expect(again.value).toBe(63);
  });

  it('migrates a whole store once and is a no-op on rerun', () => {
    const store = new LifeStateStore();
    TRAIT_NAMES.forEach((name, i) => {
      // Simulate a V1 dataset loaded into the store.
      store.putPersonalityTrait(v1Row(name, 10 + i) as unknown as PersonalityTraitRecord);
    });

    const report = migrateStorePersonality(store);
    expect(report.scannedRows).toBe(TRAIT_NAMES.length);
    expect(report.migratedRows).toBe(TRAIT_NAMES.length);
    TRAIT_NAMES.forEach((name, i) => {
      const row = store.getPersonalityTrait('c1', name)!;
      expect(row.modelVersion).toBe(PERSONALITY_MODEL_VERSION_V2);
      expect(row.value).toBe(10 + i);
    });

    const rerun = migrateStorePersonality(store);
    expect(rerun.migratedRows).toBe(0);
  });

  it('does not change the current derived trait vector', () => {
    const store = new LifeStateStore();
    TRAIT_NAMES.forEach((name, i) => {
      store.putPersonalityTrait(v1Row(name, 10 + i) as unknown as PersonalityTraitRecord);
    });
    const before = { ...store.getTraits('c1') };
    migrateStorePersonality(store);
    expect(store.getTraits('c1')).toEqual(before);
  });
});
