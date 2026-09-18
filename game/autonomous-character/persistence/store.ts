// AC2 Persistent Life State — durable life-state store.
//
// The store is a pure, in-process durable model. It is intentionally NOT wired
// to rAthena or MariaDB: AC3 owns the DB adapter. It exposes snapshot/restore so
// restart equivalence can be proven deterministically in the pure harness.
//
// PART 1: CharacterKind is durable and never derived from a controller.
// PART 2: Human autonomy level + explicit offline opt-in are persisted.
// PART 3: Personality is one row per (character, trait), not an opaque blob.
// PART 4: Needs are checkpointed, never written per second.
// PART 5: Relationships are asymmetric and bounded.

import type {
  CharacterKind,
  HighLevelAction,
  NeedName,
  NeedVector,
  RelationshipDimensions,
  SharedHistoryRef,
  TraitName,
  TraitVector,
} from '../types';
import {
  HIGH_LEVEL_ACTIONS,
  NEED_NAMES,
  RELATIONSHIP_DIMENSIONS,
  TRAIT_NAMES,
} from '../types';
import type { HumanAutonomyGrant, HumanAutonomyLevel } from '../autonomy';
import type { RecentEvent, RecentEventLog } from '../recent-state';
import { createRecentEventLog } from '../recent-state';
import { createNeeds } from '../needs';
import { neutralTraits } from '../personality';
import { relationshipKey } from '../relationship';
import {
  AUTONOMY_SCHEMA_VERSION,
  CHARACTER_KIND_SCHEMA_VERSION,
  CURRENT_MODEL_VERSIONS,
} from './versions';

/** Maximum bounded warm event references kept in a relationship direction. */
export const MAX_SHARED_HISTORY_REFS = 24;
/** Maximum per-character applied-event ids retained for idempotency. */
export const MAX_APPLIED_EVENT_IDS = 512;

// ---------------------------------------------------------------------------
// Records (durable shape; mirrors the future DB tables 1:1)
// ---------------------------------------------------------------------------

export interface CharacterKindRecord {
  readonly characterId: string;
  readonly characterKind: CharacterKind;
  readonly displayName: string;
  readonly createdAtInGameDay: number;
  readonly schemaVersion: number;
}

export interface AutonomyRecord {
  readonly characterId: string;
  readonly level: HumanAutonomyLevel;
  readonly grantedBy: HumanAutonomyGrant['grantedBy'];
  readonly offlineLifeOptIn: boolean;
  readonly grantedAtTick: number;
  readonly schemaVersion: number;
}

/** Canonical (V2) personality trait row. V1 rows migrate through migrations.ts. */
export interface PersonalityTraitRecord {
  readonly characterId: string;
  readonly traitName: TraitName;
  readonly modelVersion: number;
  readonly value: number;
  readonly lastUpdatedAt: string;
  readonly traitConfidence: number;
}

export interface NeedsRecord {
  readonly characterId: string;
  readonly values: NeedVector;
  readonly modelVersion: number;
  readonly lastEvaluatedAt: string;
  readonly lastEvaluatedTick: number;
}

export interface RelationshipRecord {
  readonly fromCharacterId: string;
  readonly toCharacterId: string;
  readonly dimensions: RelationshipDimensions;
  readonly sharedHistory: readonly SharedHistoryRef[];
  readonly modelVersion: number;
  readonly lastUpdatedAt: string;
  readonly lastUpdatedTick: number;
  readonly lastInteractionTick: number;
}

export interface EventApplicationCheckpoint {
  readonly characterId: string;
  readonly lastAppliedSequence: number;
  readonly appliedEventIds: readonly string[];
}

export type BackpressureTier = 0 | 1 | 2;

export interface DecisionScheduleRecord {
  readonly characterId: string;
  readonly nextDecisionAt: number;
  readonly cadenceSeconds: number;
  readonly backpressureTier: BackpressureTier;
  readonly paused: boolean;
  readonly lastDecisionAt: number;
}

export interface RecentStateRecord {
  readonly characterId: string;
  readonly log: RecentEventLog;
}

export interface HabitRecord {
  readonly characterId: string;
  readonly counts: Readonly<Record<HighLevelAction, number>>;
}

export interface LifeStateSnapshot {
  readonly characters: readonly CharacterKindRecord[];
  readonly autonomy: readonly AutonomyRecord[];
  readonly personality: readonly PersonalityTraitRecord[];
  readonly needs: readonly NeedsRecord[];
  readonly relationships: readonly RelationshipRecord[];
  readonly checkpoints: readonly EventApplicationCheckpoint[];
  readonly schedule: readonly DecisionScheduleRecord[];
  readonly recent: readonly RecentStateRecord[];
  readonly habits: readonly HabitRecord[];
}

function emptyActionCounts(): Record<HighLevelAction, number> {
  return Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
}

function traitVectorFrom(records: ReadonlyMap<TraitName, PersonalityTraitRecord> | undefined): TraitVector {
  const out = neutralTraits() as Record<TraitName, number>;
  if (records) {
    for (const name of TRAIT_NAMES) {
      const row = records.get(name);
      if (row) out[name] = row.value;
    }
  }
  return out;
}

function relationshipKeyOf(from: string, to: string): string {
  return relationshipKey(from, to);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export class LifeStateStore {
  private readonly characters = new Map<string, CharacterKindRecord>();
  private readonly autonomy = new Map<string, AutonomyRecord>();
  private readonly personality = new Map<string, Map<TraitName, PersonalityTraitRecord>>();
  private readonly needs = new Map<string, NeedsRecord>();
  private readonly relationships = new Map<string, RelationshipRecord>();
  private readonly checkpoints = new Map<string, EventApplicationCheckpoint>();
  private readonly schedule = new Map<string, DecisionScheduleRecord>();
  private readonly recent = new Map<string, RecentEventLog>();
  private readonly habits = new Map<string, Record<HighLevelAction, number>>();

  // --- identity -----------------------------------------------------------

  putCharacterKind(record: Omit<CharacterKindRecord, 'schemaVersion'>): void {
    this.characters.set(record.characterId, {
      ...record,
      schemaVersion: CHARACTER_KIND_SCHEMA_VERSION,
    });
  }

  getCharacterKind(characterId: string): CharacterKindRecord | undefined {
    return this.characters.get(characterId);
  }

  // --- autonomy -----------------------------------------------------------

  setAutonomy(grant: HumanAutonomyGrant): void {
    this.autonomy.set(grant.characterId, {
      characterId: grant.characterId,
      level: grant.level,
      grantedBy: grant.grantedBy,
      offlineLifeOptIn: grant.offlineLifeOptIn,
      grantedAtTick: grant.grantedAtTick,
      schemaVersion: AUTONOMY_SCHEMA_VERSION,
    });
  }

  putAutonomy(record: AutonomyRecord): void {
    this.autonomy.set(record.characterId, record);
  }

  getAutonomy(characterId: string): AutonomyRecord | undefined {
    return this.autonomy.get(characterId);
  }

  // --- personality --------------------------------------------------------

  setPersonality(
    characterId: string,
    traits: TraitVector,
    modelVersion: number,
    lastUpdatedAt: string,
    traitConfidence = 100,
  ): void {
    const rows = this.personality.get(characterId) ?? new Map<TraitName, PersonalityTraitRecord>();
    for (const name of TRAIT_NAMES) {
      rows.set(name, {
        characterId,
        traitName: name,
        modelVersion,
        value: traits[name],
        lastUpdatedAt,
        traitConfidence,
      });
    }
    this.personality.set(characterId, rows);
  }

  putPersonalityTrait(record: PersonalityTraitRecord): void {
    const rows = this.personality.get(record.characterId) ?? new Map<TraitName, PersonalityTraitRecord>();
    rows.set(record.traitName, record);
    this.personality.set(record.characterId, rows);
  }

  getTraits(characterId: string): TraitVector {
    return traitVectorFrom(this.personality.get(characterId));
  }

  getPersonalityTrait(characterId: string, traitName: TraitName): PersonalityTraitRecord | undefined {
    return this.personality.get(characterId)?.get(traitName);
  }

  personalityRows(characterId: string): readonly PersonalityTraitRecord[] {
    const rows = this.personality.get(characterId);
    if (!rows) return [];
    return TRAIT_NAMES.map((name) => rows.get(name)).filter(
      (row): row is PersonalityTraitRecord => row !== undefined,
    );
  }

  /** Every personality row across all characters (migration scan). */
  allPersonalityRows(): readonly PersonalityTraitRecord[] {
    const out: PersonalityTraitRecord[] = [];
    for (const rows of this.personality.values()) {
      for (const row of rows.values()) out.push(row);
    }
    return out.sort((a, b) =>
      a.characterId.localeCompare(b.characterId) || a.traitName.localeCompare(b.traitName),
    );
  }

  // --- needs --------------------------------------------------------------

  setNeeds(record: NeedsRecord): void {
    this.needs.set(record.characterId, record);
  }

  getNeeds(characterId: string): NeedsRecord | undefined {
    return this.needs.get(characterId);
  }

  ensureNeeds(characterId: string, now: string, tick: number): NeedsRecord {
    const existing = this.needs.get(characterId);
    if (existing) return existing;
    const created: NeedsRecord = {
      characterId,
      values: createNeeds(),
      modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
      lastEvaluatedAt: now,
      lastEvaluatedTick: tick,
    };
    this.needs.set(characterId, created);
    return created;
  }

  // --- relationships ------------------------------------------------------

  upsertRelationship(record: RelationshipRecord): void {
    const bounded: RelationshipRecord = {
      ...record,
      sharedHistory: record.sharedHistory.slice(-MAX_SHARED_HISTORY_REFS),
    };
    this.relationships.set(relationshipKeyOf(record.fromCharacterId, record.toCharacterId), bounded);
  }

  getRelationship(from: string, to: string): RelationshipRecord | undefined {
    return this.relationships.get(relationshipKeyOf(from, to));
  }

  relationshipsFrom(characterId: string): readonly RelationshipRecord[] {
    const out: RelationshipRecord[] = [];
    for (const record of this.relationships.values()) {
      if (record.fromCharacterId === characterId) out.push(record);
    }
    out.sort((a, b) => a.toCharacterId.localeCompare(b.toCharacterId));
    return out;
  }

  relationshipCount(): number {
    return this.relationships.size;
  }

  allRelationships(): readonly RelationshipRecord[] {
    return [...this.relationships.values()].sort((a, b) =>
      relationshipKeyOf(a.fromCharacterId, a.toCharacterId).localeCompare(
        relationshipKeyOf(b.fromCharacterId, b.toCharacterId),
      ),
    );
  }

  // --- checkpoints (Part 8 idempotency) -----------------------------------

  getCheckpoint(characterId: string): EventApplicationCheckpoint {
    return (
      this.checkpoints.get(characterId) ?? {
        characterId,
        lastAppliedSequence: 0,
        appliedEventIds: [],
      }
    );
  }

  isEventApplied(characterId: string, eventId: string): boolean {
    return this.checkpoints.get(characterId)?.appliedEventIds.includes(eventId) ?? false;
  }

  allCheckpoints(): readonly EventApplicationCheckpoint[] {
    return [...this.checkpoints.values()].sort((a, b) => a.characterId.localeCompare(b.characterId));
  }

  putCheckpoint(record: EventApplicationCheckpoint): void {
    this.checkpoints.set(record.characterId, record);
  }

  markEventApplied(characterId: string, sequence: number, eventId: string): EventApplicationCheckpoint {
    const prior = this.getCheckpoint(characterId);
    const ids = prior.appliedEventIds.includes(eventId)
      ? prior.appliedEventIds
      : [...prior.appliedEventIds, eventId].slice(-MAX_APPLIED_EVENT_IDS);
    const next: EventApplicationCheckpoint = {
      characterId,
      lastAppliedSequence: Math.max(prior.lastAppliedSequence, sequence),
      appliedEventIds: ids,
    };
    this.checkpoints.set(characterId, next);
    return next;
  }

  // --- scheduler ----------------------------------------------------------

  setSchedule(record: DecisionScheduleRecord): void {
    this.schedule.set(record.characterId, record);
  }

  getSchedule(characterId: string): DecisionScheduleRecord | undefined {
    return this.schedule.get(characterId);
  }

  scheduleRecords(): readonly DecisionScheduleRecord[] {
    return [...this.schedule.values()].sort((a, b) =>
      a.nextDecisionAt - b.nextDecisionAt || a.characterId.localeCompare(b.characterId),
    );
  }

  // --- recent psychological state / habits --------------------------------

  getRecentLog(characterId: string): RecentEventLog {
    return this.recent.get(characterId) ?? createRecentEventLog(24);
  }

  setRecentLog(characterId: string, log: RecentEventLog): void {
    this.recent.set(characterId, log);
  }

  getHabits(characterId: string): Record<HighLevelAction, number> {
    return this.habits.get(characterId) ?? emptyActionCounts();
  }

  addHabitContribution(characterId: string, action: HighLevelAction, amount: number): void {
    const counts = { ...this.getHabits(characterId) };
    counts[action] = (counts[action] ?? 0) + amount;
    this.habits.set(characterId, counts);
  }

  // --- snapshot / restore -------------------------------------------------

  snapshot(): LifeStateSnapshot {
    return {
      characters: [...this.characters.values()].sort((a, b) =>
        a.characterId.localeCompare(b.characterId),
      ),
      autonomy: [...this.autonomy.values()].sort((a, b) =>
        a.characterId.localeCompare(b.characterId),
      ),
      personality: [...this.personality.values()]
        .flatMap((rows) => [...rows.values()])
        .sort((a, b) =>
          a.characterId.localeCompare(b.characterId) || a.traitName.localeCompare(b.traitName),
        ),
      needs: [...this.needs.values()].sort((a, b) => a.characterId.localeCompare(b.characterId)),
      relationships: [...this.relationships.values()].sort((a, b) =>
        relationshipKeyOf(a.fromCharacterId, a.toCharacterId).localeCompare(
          relationshipKeyOf(b.fromCharacterId, b.toCharacterId),
        ),
      ),
      checkpoints: [...this.checkpoints.values()].sort((a, b) =>
        a.characterId.localeCompare(b.characterId),
      ),
      schedule: [...this.schedule.values()].sort((a, b) =>
        a.characterId.localeCompare(b.characterId),
      ),
      recent: [...this.recent.entries()]
        .map(([characterId, log]) => ({ characterId, log }))
        .sort((a, b) => a.characterId.localeCompare(b.characterId)),
      habits: [...this.habits.entries()]
        .map(([characterId, counts]) => ({ characterId, counts }))
        .sort((a, b) => a.characterId.localeCompare(b.characterId)),
    };
  }

  toJSON(): string {
    return JSON.stringify(this.snapshot());
  }

  static fromSnapshot(snapshot: LifeStateSnapshot): LifeStateStore {
    const store = new LifeStateStore();
    for (const record of snapshot.characters) store.putCharacterKind(record);
    for (const record of snapshot.autonomy) store.putAutonomy(record);
    for (const record of snapshot.personality) store.putPersonalityTrait(record);
    for (const record of snapshot.needs) store.setNeeds(record);
    for (const record of snapshot.relationships) store.upsertRelationship(record);
    for (const record of snapshot.checkpoints) {
      store.checkpoints.set(record.characterId, record);
    }
    for (const record of snapshot.schedule) store.setSchedule(record);
    for (const record of snapshot.recent) store.setRecentLog(record.characterId, record.log);
    for (const record of snapshot.habits) store.habits.set(record.characterId, { ...record.counts });
    return store;
  }

  static fromJSON(json: string): LifeStateStore {
    return LifeStateStore.fromSnapshot(JSON.parse(json) as LifeStateSnapshot);
  }
}

export { NEED_NAMES, RELATIONSHIP_DIMENSIONS, TRAIT_NAMES };
export type { NeedName, RecentEvent };
