// AC2A — affect reduction (GOV7 Parts C, E, F, I, K, L).
//
// This is the ONLY layer that turns factual events into this character's
// psychological consequences. It runs inside the shared AC2 `reduceLedgerEvent`
// pipeline, so player-controlled (PLAYER_CLIENT), server-agent and autonomous
// events all flow through the exact same reducer and the same idempotency
// checkpoint. There is no controller-specific affect state.

import type { RelationshipState } from '../types';
import type { LedgerEventRecord } from '../persistence/ledger';
import type { AffectRecord, LifeStateStore } from '../persistence/store';
import type { LifeModelVersions } from '../persistence/versions';
import { CURRENT_MODEL_VERSIONS } from '../persistence/versions';
import { createRelationship } from '../relationship';
import { deriveRecentState } from '../recent-state';
import { admitControlSource } from './control-source';
import { appraiseEvent, type AppraisalInput } from './appraisal';
import { addAffectDelta, applyAffectElapsed } from './affect-vector';
import { AFFECT_POLICY, type AffectPolicy } from './config';
import type { AffectDeltaRecord, AffectVector, AppraisalResult, LifeControlSource } from './types';

export function controlSourceOf(event: LedgerEventRecord): LifeControlSource {
  return admitControlSource(event.controlSource ?? event.facts?.controlSource);
}

export function relationshipContext(
  store: LifeStateStore,
  event: LedgerEventRecord,
): RelationshipState | undefined {
  for (const targetId of event.targetIds) {
    if (targetId === event.actorId) continue;
    const record = store.getRelationship(event.actorId, targetId);
    if (record) {
      return {
        fromCharacterId: record.fromCharacterId,
        toCharacterId: record.toCharacterId,
        dimensions: record.dimensions,
        sharedHistory: record.sharedHistory,
        lastUpdatedTick: record.lastUpdatedTick,
        lastInteractionTick: record.lastInteractionTick,
      };
    }
    return createRelationship(event.actorId, targetId);
  }
  return undefined;
}

/**
 * Assemble the bounded appraisal context from the AC2 life-state layers.
 * `recentDeaths` and `recentSocialNegative` are counted from the bounded
 * factual history window, never from the full Event Ledger (no O(history)).
 */
export function buildAppraisalInput(store: LifeStateStore, event: LedgerEventRecord): AppraisalInput {
  const affect = store.ensureAffect(event.actorId, event.occurredAt, event.tick);
  return {
    eventType: event.eventType,
    traits: store.getTraits(event.actorId),
    needs: store.ensureNeeds(event.actorId, event.occurredAt, event.tick).values,
    affect: affect.values,
    recent: deriveRecentState(store.getRecentLog(event.actorId), event.tick),
    recentDeaths: store.countRecentAffectFacts(
      event.actorId,
      'DEATH',
      event.tick,
      AFFECT_POLICY.recentDeathWindowTicks,
    ),
    recentSocialNegative: store.countRecentAffectFacts(
      event.actorId,
      'SOCIAL_NEGATIVE',
      event.tick,
      AFFECT_POLICY.historyWindowTicks,
    ),
    relationship: relationshipContext(store, event),
  };
}

export interface AffectApplicationResult {
  readonly record: AffectDeltaRecord;
  readonly appraisal: AppraisalResult;
}

/**
 * Apply one factual event's appraisal to the store. Assumes the caller owns the
 * idempotency checkpoint (the shared AC2 reducer) so an event is applied once.
 * Returns `undefined` when the event has no appraisal template.
 */
export function reduceAffectEvent(
  store: LifeStateStore,
  event: LedgerEventRecord,
  _versions: LifeModelVersions = CURRENT_MODEL_VERSIONS,
  policy: AffectPolicy = AFFECT_POLICY,
): AffectApplicationResult | undefined {
  const affect = store.ensureAffect(event.actorId, event.occurredAt, event.tick);
  const input = buildAppraisalInput(store, event);
  const appraisal = appraiseEvent(input, policy);
  if (!appraisal) return undefined;

  const next = addAffectDelta(affect.values, appraisal.delta, policy);
  store.setAffect({
    ...affect,
    values: next,
    lastEvaluatedAt: event.occurredAt,
    lastEvaluatedTick: event.tick,
  });

  // Bounded recent-factual history for future appraisal (Part K).
  store.recordAffectFact(event.actorId, { eventType: event.eventType, tick: event.tick });
  if (appraisal.reasonCodes.includes('SOCIAL_REJECTION')) {
    store.recordAffectFact(event.actorId, { eventType: 'SOCIAL_NEGATIVE', tick: event.tick });
  }

  const record: AffectDeltaRecord = {
    eventId: event.eventId,
    actorId: event.actorId,
    eventType: event.eventType,
    controlSource: controlSourceOf(event),
    delta: appraisal.delta,
    next,
    reasonCodes: appraisal.reasonCodes,
    factors: appraisal.factors,
  };
  return { record, appraisal };
}

/**
 * Deterministic bounded affect decay/recovery. Mirrors AC2 `evaluateNeeds`:
 * elapsed passive change is DERIVED at the next out-of-band evaluation, so
 * there are no per-tick writes and restart replay is identical.
 */
export function evaluateAffect(
  record: AffectRecord,
  currentTick: number,
  currentAt: string,
  policy: AffectPolicy = AFFECT_POLICY,
): AffectRecord {
  const elapsed = currentTick - record.lastEvaluatedTick;
  const values: AffectVector = applyAffectElapsed(record.values, elapsed, policy);
  return {
    ...record,
    values,
    lastEvaluatedTick: currentTick,
    lastEvaluatedAt: currentAt,
  };
}

export function elapsedAffectTicks(record: AffectRecord, currentTick: number): number {
  return Math.max(0, currentTick - record.lastEvaluatedTick);
}

export { controlSourceOf as lifeControlSourceOf };
