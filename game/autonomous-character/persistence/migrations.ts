// AC2 Persistent Life State — model version migration (Part 9).
//
// Migrations are forward-only, deterministic, idempotent and additive. AC2
// proves one synthetic V1 -> V2 migration even though V2 only adds/renames a
// harmless audit field. Personality values are preserved exactly and scoring is
// unchanged.

import type { TraitName } from '../types';
import {
  CURRENT_MODEL_VERSIONS,
  PERSONALITY_MODEL_VERSION_V1,
  PERSONALITY_MODEL_VERSION_V2,
} from './versions';
import type { AffectRecord, LifeStateStore, PersonalityTraitRecord } from './store';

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

// ---------------------------------------------------------------------------
// AC2A — affect model migration (GOV7 Part J).
//
// Affect ships at model_version 1. The migration path is defined now so a
// future V2 can be applied deterministically and idempotently through the same
// forward-only discipline as personality. Until V2 exists this is a validated
// no-op that rejects unknown/unsupported versions rather than silently coercing.
// ---------------------------------------------------------------------------

export class UnsupportedAffectModelVersionError extends Error {
  constructor(version: number) {
    super(`Unsupported affect model version: ${version}`);
    this.name = 'UnsupportedAffectModelVersionError';
  }
}

export function migrateAffectRecord(
  record: AffectRecord,
  targetVersion: number = CURRENT_MODEL_VERSIONS.affectModelVersion,
): AffectRecord {
  if (record.modelVersion === targetVersion) return record;
  if (record.modelVersion < targetVersion) {
    // V1 -> V1 (or a future forward step) preserves all values exactly.
    return { ...record, modelVersion: targetVersion };
  }
  throw new UnsupportedAffectModelVersionError(record.modelVersion);
}

export interface AffectMigrationReport {
  readonly scannedRows: number;
  readonly migratedRows: number;
  readonly finalModelVersion: number;
}

export function migrateStoreAffect(store: LifeStateStore): AffectMigrationReport {
  const rows = store.allAffectRows();
  let migrated = 0;
  for (const row of rows) {
    const next = migrateAffectRecord(row);
    if (next !== row) {
      store.setAffect(next);
      migrated += 1;
    }
  }
  return {
    scannedRows: rows.length,
    migratedRows: migrated,
    finalModelVersion: CURRENT_MODEL_VERSIONS.affectModelVersion,
  };
}

export { PERSONALITY_MODEL_VERSION_V1, PERSONALITY_MODEL_VERSION_V2 };
