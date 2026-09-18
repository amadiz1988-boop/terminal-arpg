// AC2 Persistent Life State — deterministic Event -> Life State reducer.
//
// PART 7: factual event -> need delta -> relationship delta -> recent
// psychological state -> habit contribution. The reducer is replayable,
// deterministic, versioned and observable.
//
// PART 8: idempotent. An event already present in the character's application
// checkpoint is a no-op, so Trust +3 / SocialNeed -10 can never double-apply.

import { applyNeedEvent } from '../needs';
import { applyRelationshipEvent, createRelationship } from '../relationship';
import { pushRecentEvent } from '../recent-state';
import type { RecentEventType } from '../recent-state';
import type {
  HighLevelAction,
  NeedVector,
  RelationshipDimension,
  RelationshipState,
  SharedHistoryEventType,
} from '../types';
import { RELATIONSHIP_DIMENSIONS } from '../types';
import { reduceAffectEvent } from '../affect/affect-reducer';
import type { AffectDeltaRecord } from '../affect/types';
import type { LedgerEventRecord } from './ledger';
import type {
  EventApplicationCheckpoint,
  RelationshipRecord,
  LifeStateStore,
} from './store';
import type { LifeModelVersions } from './versions';
import { CURRENT_MODEL_VERSIONS } from './versions';

export interface LedgerEventSpec {
  /** Key into NEED_DYNAMICS_TABLE.events. */
  readonly needs?: string;
  readonly recent?: RecentEventType;
  readonly habitAction?: HighLevelAction;
  /** Relationship event applied actor -> target. */
  readonly actorRelationship?: SharedHistoryEventType;
  /** Relationship event applied target -> actor (asymmetric). */
  readonly targetRelationship?: SharedHistoryEventType;
  readonly important: boolean;
}

/**
 * Single canonical mapping table (GOV4 Rule 10). Unmapped event types are
 * ignored and marked applied so they never re-enter.
 */
export const LEDGER_EVENT_SPECS: Readonly<Record<string, LedgerEventSpec>> = {
  PARTY_JOINED: {
    needs: 'GROUP_SUCCESS', recent: 'SOCIAL_POSITIVE', habitAction: 'SEEK_PARTY',
    actorRelationship: 'PARTY_JOINED', targetRelationship: 'PARTY_JOINED', important: true,
  },
  PARTY_LEFT: {
    actorRelationship: 'PARTY_MEMBER_LEFT', targetRelationship: 'PARTY_MEMBER_LEFT', important: false,
  },
  HELP_RECEIVED: {
    needs: 'RESCUED', recent: 'SOCIAL_POSITIVE',
    actorRelationship: 'HEALED_BY', targetRelationship: 'HELPED_OTHER', important: true,
  },
  HELP_GIVEN: {
    needs: 'GROUP_SUCCESS', recent: 'SOCIAL_POSITIVE', habitAction: 'HELP_NEARBY',
    actorRelationship: 'HELPED_OTHER', targetRelationship: 'HEALED_BY', important: true,
  },
  PLAYER_REJECTED_INVITE: {
    needs: 'PARTY_REJECTED', recent: 'SOCIAL_NEGATIVE',
    actorRelationship: 'REJECTED_INVITATION', targetRelationship: 'REJECTED_INVITATION', important: true,
  },
  DEATH: { needs: 'DEATH', recent: 'SURVIVAL', important: true },
  QUEST_COMPLETED: {
    needs: 'QUEST_COMPLETED', recent: 'SUCCESS', habitAction: 'QUEST',
    actorRelationship: 'QUEST_COMPLETED_TOGETHER', important: true,
  },
  LEVEL_UP: { needs: 'LEVEL_UP', recent: 'SUCCESS', habitAction: 'QUEST', important: true },
  MAP_VISITED: { habitAction: 'EXPLORE', important: false },
  COMBAT_SUCCESS: { recent: 'SUCCESS', habitAction: 'SOLO_FARM', important: false },
  SOCIAL_INTERACTION: {
    needs: 'GROUP_SUCCESS', recent: 'SOCIAL_POSITIVE', habitAction: 'SOCIALIZE',
    actorRelationship: 'MEANINGFUL_CONVERSATION', targetRelationship: 'MEANINGFUL_CONVERSATION', important: true,
  },
  RECOVERY: { needs: 'RECOVERY', recent: 'SURVIVAL', important: true },
  RESCUED: { needs: 'RESCUED', recent: 'SURVIVAL', important: true },
  REPEATED_FAILURE: { needs: 'REPEATED_FAILURE', recent: 'FAILURE', important: true },
  REPETITIVE_FARM: { needs: 'REPETITIVE_FARM', habitAction: 'SOLO_FARM', important: false },
  RESOURCE_SHORTAGE: { needs: 'RESOURCE_SHORTAGE', important: true },
  GROUP_SUCCESS: { needs: 'GROUP_SUCCESS', recent: 'SOCIAL_POSITIVE', important: true },
  PARTY_REJECTED: {
    needs: 'PARTY_REJECTED', recent: 'SOCIAL_NEGATIVE',
    actorRelationship: 'REJECTED_INVITATION', targetRelationship: 'REJECTED_INVITATION', important: true,
  },
  LONELY: { needs: 'LONELY', recent: 'SOCIAL_NEGATIVE', important: false },
  // AC2A (GOV7 Part D) factual aliases.
  MONSTER_KILL: { recent: 'SUCCESS', habitAction: 'SOLO_FARM', important: false },
  ACTIVITY_SUCCESS: { recent: 'SUCCESS', important: false },
  ACTIVITY_FAILURE: { needs: 'REPEATED_FAILURE', recent: 'FAILURE', important: true },
  HEAL_RECEIVED: { needs: 'RECOVERY', recent: 'SURVIVAL', important: true },
  PARTY_SHARED: {
    needs: 'GROUP_SUCCESS', recent: 'SOCIAL_POSITIVE', habitAction: 'SEEK_PARTY',
    actorRelationship: 'PARTY_JOINED', targetRelationship: 'PARTY_JOINED', important: true,
  },
  MAP_DISCOVERED: { habitAction: 'EXPLORE', important: false },
  INVITE_ACCEPTED: {
    needs: 'GROUP_SUCCESS', recent: 'SOCIAL_POSITIVE', habitAction: 'SEEK_PARTY',
    actorRelationship: 'PARTY_JOINED', targetRelationship: 'PARTY_JOINED', important: true,
  },
  INVITE_REJECTED: {
    needs: 'PARTY_REJECTED', recent: 'SOCIAL_NEGATIVE',
    actorRelationship: 'REJECTED_INVITATION', targetRelationship: 'REJECTED_INVITATION', important: true,
  },
};

export interface RelationshipDeltaRecord {
  readonly fromCharacterId: string;
  readonly toCharacterId: string;
  readonly eventType: SharedHistoryEventType;
  readonly appliedDelta: Readonly<Record<RelationshipDimension, number>>;
}

export interface EventReductionResult {
  readonly eventId: string;
  readonly actorId: string;
  readonly applied: boolean;
  readonly reason: string;
  readonly needs?: NeedVector;
  readonly recentEvents: readonly RecentEventType[];
  readonly relationshipDeltas: readonly RelationshipDeltaRecord[];
  readonly habitContribution?: { readonly action: HighLevelAction; readonly amount: number };
  /** AC2A appraisal outcome when the event has a V1 appraisal template. */
  readonly affect?: AffectDeltaRecord;
  readonly checkpoint: EventApplicationCheckpoint;
}

function zeroDelta(): Record<RelationshipDimension, number> {
  return Object.fromEntries(RELATIONSHIP_DIMENSIONS.map((d) => [d, 0])) as Record<
    RelationshipDimension,
    number
  >;
}

function toRelationshipState(record: RelationshipRecord): RelationshipState {
  return {
    fromCharacterId: record.fromCharacterId,
    toCharacterId: record.toCharacterId,
    dimensions: record.dimensions,
    sharedHistory: record.sharedHistory,
    lastUpdatedTick: record.lastUpdatedTick,
    lastInteractionTick: record.lastInteractionTick,
  };
}

function relationshipStateFor(
  store: LifeStateStore,
  from: string,
  to: string,
): RelationshipState {
  const existing = store.getRelationship(from, to);
  return existing ? toRelationshipState(existing) : createRelationship(from, to);
}

/**
 * Apply one factual ledger event to the store.
 *
 * Deterministic: no clock read, no randomness. Same store + same event +
 * same model versions => same resulting state and same returned deltas.
 */
export function reduceLedgerEvent(
  store: LifeStateStore,
  event: LedgerEventRecord,
  versions: LifeModelVersions = CURRENT_MODEL_VERSIONS,
): EventReductionResult {
  if (store.isEventApplied(event.actorId, event.eventId)) {
    return {
      eventId: event.eventId,
      actorId: event.actorId,
      applied: false,
      reason: 'ALREADY_APPLIED',
      recentEvents: [],
      relationshipDeltas: [],
      checkpoint: store.getCheckpoint(event.actorId),
    };
  }

  const spec = LEDGER_EVENT_SPECS[event.eventType];
  if (!spec) {
    const checkpoint = store.markEventApplied(event.actorId, event.sequence, event.eventId);
    return {
      eventId: event.eventId,
      actorId: event.actorId,
      applied: false,
      reason: 'UNMAPPED_EVENT_TYPE',
      recentEvents: [],
      relationshipDeltas: [],
      checkpoint,
    };
  }

  // AC2A appraisal runs BEFORE this event's need/recent/relationship deltas are
  // applied, so it appraises the character's state at the moment of the event.
  // It shares this reducer's single idempotency path (no second reducer, no
  // controller-specific affect state).
  const affect = reduceAffectEvent(store, event, versions)?.record;

  let needs: NeedVector | undefined;
  let checkpointNeeds = store.getNeeds(event.actorId);
  if (spec.needs && checkpointNeeds) {
    const next = applyNeedEvent(checkpointNeeds.values, { type: spec.needs, magnitude: 1 });
    checkpointNeeds = { ...checkpointNeeds, values: next, lastEvaluatedTick: event.tick };
    store.setNeeds(checkpointNeeds);
    needs = next;
  } else if (checkpointNeeds) {
    needs = checkpointNeeds.values;
  }

  const recentEvents: RecentEventType[] = [];
  if (spec.recent) {
    const log = store.getRecentLog(event.actorId);
    store.setRecentLog(
      event.actorId,
      pushRecentEvent(log, { type: spec.recent, tick: event.tick, weight: 1 }),
    );
    recentEvents.push(spec.recent);
  }

  const relationshipDeltas: RelationshipDeltaRecord[] = [];
  if (spec.actorRelationship || spec.targetRelationship) {
    for (const targetId of event.targetIds) {
      if (targetId === event.actorId) continue;
      if (spec.actorRelationship) {
        const applied = applyOneRelationship(
          store,
          event,
          event.actorId,
          targetId,
          spec.actorRelationship,
          versions,
        );
        relationshipDeltas.push(applied);
      }
      if (spec.targetRelationship) {
        const applied = applyOneRelationship(
          store,
          event,
          targetId,
          event.actorId,
          spec.targetRelationship,
          versions,
        );
        relationshipDeltas.push(applied);
      }
    }
  }

  let habitContribution: EventReductionResult['habitContribution'];
  if (spec.habitAction) {
    store.addHabitContribution(event.actorId, spec.habitAction, 1);
    habitContribution = { action: spec.habitAction, amount: 1 };
  }

  const checkpoint = store.markEventApplied(event.actorId, event.sequence, event.eventId);

  return {
    eventId: event.eventId,
    actorId: event.actorId,
    applied: true,
    reason: 'APPLIED',
    needs,
    recentEvents,
    relationshipDeltas,
    habitContribution,
    affect,
    checkpoint,
  };
}

function applyOneRelationship(
  store: LifeStateStore,
  event: LedgerEventRecord,
  from: string,
  to: string,
  eventType: SharedHistoryEventType,
  versions: LifeModelVersions,
): RelationshipDeltaRecord {
  const state = relationshipStateFor(store, from, to);
  const result = applyRelationshipEvent(state, {
    eventId: event.eventId,
    fromCharacterId: from,
    toCharacterId: to,
    eventType,
    inGameDay: event.inGameDay,
    tick: event.tick,
    factsRef: event.eventId,
  });
  store.upsertRelationship({
    fromCharacterId: from,
    toCharacterId: to,
    dimensions: result.next.dimensions,
    sharedHistory: result.next.sharedHistory,
    modelVersion: versions.relationshipModelVersion,
    lastUpdatedAt: event.occurredAt,
    lastUpdatedTick: event.tick,
    lastInteractionTick: result.next.lastInteractionTick,
  });
  return {
    fromCharacterId: from,
    toCharacterId: to,
    eventType,
    appliedDelta: result.appliedDelta as Record<RelationshipDimension, number>,
  };
}

export { zeroDelta };
