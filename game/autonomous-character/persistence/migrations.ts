// AC2 Persistent Life State — model version migration (Part 9).
//
// Migrations are forward-only, deterministic, idempotent and additive. AC2
// proves one synthetic V1 -> V2 migration even though V2 only adds/renames a
// harmless audit field. Personality values are preserved exactly and scoring is
// unchanged.

import type { TraitName } from '../types';
import {
  PERSONALITY_MODEL_VERSION_V1,
  PERSONALITY_MODEL_VERSION_V2,
} from './versions';
import type { LifeStateStore, PersonalityTraitRecord } from './store';

/** Original personality trait row (V1). */
export interface PersonalityTraitRecordV1 {
  readonly characterId: string;
  readonly traitName: TraitName;
  readonly modelVersion: typeof PERSONALITY_MODEL_VERSION_V1;
  readonly value: number;
  readonly updatedAt: string;
}

/** V2 adds traitConfidence (audit only) and renames updatedAt -> lastUpdatedAt. */
export function migratePersonalityTraitV1toV2(
  record: PersonalityTraitRecordV1,
): PersonalityTraitRecord {
  return {
    characterId: record.characterId,
    traitName: record.traitName,
    modelVersion: PERSONALITY_MODEL_VERSION_V2,
    value: record.value,
    lastUpdatedAt: record.updatedAt,
    traitConfidence: 100,
  };
}

/**
 * Migrate a personality row to the current model. Idempotent: a row already at
 * V2 (or later) is returned unchanged.
 */
export function migratePersonalityTrait(
  record: PersonalityTraitRecordV1 | PersonalityTraitRecord,
): PersonalityTraitRecord {
  if (record.modelVersion >= PERSONALITY_MODEL_VERSION_V2) {
    return record as PersonalityTraitRecord;
  }
  return migratePersonalityTraitV1toV2(record as PersonalityTraitRecordV1);
}

export interface MigrationReport {
  readonly scannedRows: number;
  readonly migratedRows: number;
  readonly finalModelVersion: number;
}

/**
 * Migrate every personality row in a store in place (transactionally in the
 * future DB adapter). Re-running is a no-op.
 */
export function migrateStorePersonality(store: LifeStateStore): MigrationReport {
  const rows = store.allPersonalityRows();
  let migrated = 0;
  for (const row of rows) {
    if (row.modelVersion < PERSONALITY_MODEL_VERSION_V2) {
      store.putPersonalityTrait(migratePersonalityTrait(row));
      migrated += 1;
    }
  }
  return {
    scannedRows: rows.length,
    migratedRows: migrated,
    finalModelVersion: PERSONALITY_MODEL_VERSION_V2,
  };
}

export { PERSONALITY_MODEL_VERSION_V1, PERSONALITY_MODEL_VERSION_V2 };
