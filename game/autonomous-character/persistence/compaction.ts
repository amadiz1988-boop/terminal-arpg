// AC2 Persistent Life State — retention / compaction (Part 13).
//
// HOT  : identity, autonomy, personality, needs, relationship dimensions,
//        scheduler next_decision_at
// WARM : bounded recent Event Ledger references (relationship sharedHistory)
// COLD : durable factual Event Ledger rows (never deleted by compaction)
//
// Compaction must never change current derived state.

import { MAX_APPLIED_EVENT_IDS, MAX_SHARED_HISTORY_REFS } from './store';
import type { LifeStateStore } from './store';

export interface RetentionPolicy {
  /** Bounded warm Event Ledger refs kept per relationship direction. */
  readonly warmRefMax: number;
  /** Bounded applied-event ids kept per character checkpoint. */
  readonly checkpointEventIdsMax: number;
}

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  warmRefMax: MAX_SHARED_HISTORY_REFS,
  checkpointEventIdsMax: MAX_APPLIED_EVENT_IDS,
};

export interface CompactionReport {
  readonly trimmedRefs: number;
  readonly trimmedCheckpointIds: number;
  readonly relationshipsScanned: number;
  readonly derivedStateChanged: boolean;
}

export function compactStore(
  store: LifeStateStore,
  policy: RetentionPolicy = DEFAULT_RETENTION_POLICY,
): CompactionReport {
  let trimmedRefs = 0;
  let derivedStateChanged = false;
  const relationships = store.allRelationships();
  for (const record of relationships) {
    if (record.sharedHistory.length > policy.warmRefMax) {
      trimmedRefs += record.sharedHistory.length - policy.warmRefMax;
      store.upsertRelationship({
        ...record,
        sharedHistory: record.sharedHistory.slice(-policy.warmRefMax),
      });
    }
    // The hot dimensions are already the compacted truth; verify no mutation.
    const after = store.getRelationship(record.fromCharacterId, record.toCharacterId);
    if (
      !after ||
      after.dimensions.Familiarity !== record.dimensions.Familiarity ||
      after.dimensions.Trust !== record.dimensions.Trust ||
      after.dimensions.Respect !== record.dimensions.Respect ||
      after.dimensions.Reliance !== record.dimensions.Reliance ||
      after.dimensions.Affection !== record.dimensions.Affection ||
      after.dimensions.RomanticInterest !== record.dimensions.RomanticInterest ||
      after.dimensions.Conflict !== record.dimensions.Conflict
    ) {
      derivedStateChanged = true;
    }
  }

  let trimmedCheckpointIds = 0;
  for (const checkpoint of store.allCheckpoints()) {
    if (checkpoint.appliedEventIds.length > policy.checkpointEventIdsMax) {
      trimmedCheckpointIds += checkpoint.appliedEventIds.length - policy.checkpointEventIdsMax;
      store.putCheckpoint({
        ...checkpoint,
        appliedEventIds: checkpoint.appliedEventIds.slice(-policy.checkpointEventIdsMax),
      });
    }
  }

  return {
    trimmedRefs,
    trimmedCheckpointIds,
    relationshipsScanned: relationships.length,
    derivedStateChanged,
  };
}
