// AC2 — persistence-backed deterministic runtime.
//
// Extends the pure AC harness with durable life state. No LLM, no network, no
// production runtime, no real clock waits. The runtime can serialize and restore
// its entire state at arbitrary tick boundaries, which is how Part 14 restart
// equivalence is proven.

import { selectBehavior } from '../behavior-selector';
import { applyPersonalityDrift } from '../personality';
import { applyDailyRelationshipDecay } from '../relationship';
import { createHumanAutonomyGrant } from '../autonomy';
import { SeededRandom, hashSeed } from '../rng';
import { SIMULATION_POLICY } from '../config';
import { ARCHETYPE_FIXTURES } from '../fixtures/archetypes';
import type { ArchetypeFixture } from '../fixtures/archetypes';
import { createCharacterRecord } from '../identity';
import { deriveRecentState } from '../recent-state';
import { evaluateAffect } from '../affect/affect-reducer';
import type {
  AutonomousCharacterState,
  HighLevelAction,
  RelationshipState,
} from '../types';
import { relationshipKey } from '../relationship';
import { LifeEventLedger } from '../persistence/ledger';
import type { LedgerEventRecord } from '../persistence/ledger';
import { LifeStateStore } from '../persistence/store';
import type { LifeStateSnapshot } from '../persistence/store';
import { reduceLedgerEvent } from '../persistence/reducer';
import { applyElapsedPassive } from '../persistence/needs-checkpoint';
import { CURRENT_MODEL_VERSIONS } from '../persistence/versions';
import {
  advanceWorld,
  buildWorldBaseline,
  createInitialWorld,
  type WorldState,
} from './world';

const TICKS_PER_DAY = SIMULATION_POLICY.ticksPerDay;
const EPOCH_MS = Date.UTC(2026, 0, 1);
const MS_PER_TICK = 15 * 60 * 1000;

export interface RuntimeSnapshot {
  readonly store: LifeStateSnapshot;
  readonly ledger: readonly LedgerEventRecord[];
  readonly sequences: Readonly<Record<string, number>>;
  readonly tick: number;
  readonly decisionSequence: readonly string[];
}

export interface PersistentRuntimeOptions {
  readonly seed?: number;
  readonly fixtures?: readonly ArchetypeFixture[];
}

export interface PersistentRunResult {
  readonly decisionSequence: readonly string[];
  readonly decisionHash: string;
  readonly store: LifeStateStore;
  readonly ledger: LifeEventLedger;
  readonly ticks: number;
}

export function hashSequence(sequence: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const line of sequence) {
    for (let i = 0; i < line.length; i += 1) {
      h ^= line.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function timestampForTick(tick: number): string {
  return new Date(EPOCH_MS + tick * MS_PER_TICK).toISOString();
}

/**
 * Persistent life runtime. All mutable state lives in `store`/`ledger` so a
 * serialize/restore cycle is a true process restart.
 */
export class PersistentLifeRuntime {
  readonly seed: number;
  private readonly fixtures: readonly ArchetypeFixture[];
  private store: LifeStateStore;
  private ledger: LifeEventLedger;
  private sequences: Record<string, number>;
  private tick: number;
  private sequence: string[];

  constructor(options: PersistentRuntimeOptions = {}) {
    this.seed = options.seed ?? SIMULATION_POLICY.defaultSeed;
    this.fixtures = options.fixtures ?? ARCHETYPE_FIXTURES;
    this.store = new LifeStateStore();
    this.ledger = new LifeEventLedger();
    this.sequences = {};
    this.tick = 0;
    this.sequence = [];
    this.seedCharacters();
  }

  get currentTick(): number {
    return this.tick;
  }

  get currentStore(): LifeStateStore {
    return this.store;
  }

  get currentLedger(): LifeEventLedger {
    return this.ledger;
  }

  private characterIds(): readonly string[] {
    return this.fixtures.map((fixture) => fixture.id);
  }

  private seedCharacters(): void {
    const now = timestampForTick(0);
    for (const fixture of this.fixtures) {
      this.store.putCharacterKind({
        characterId: fixture.id,
        characterKind: 'AUTONOMOUS_CHARACTER',
        displayName: fixture.name,
        createdAtInGameDay: 0,
      });
      this.store.setAutonomy(
        createHumanAutonomyGrant({ characterId: fixture.id, grantedAtTick: 0 }),
      );
      this.store.setPersonality(
        fixture.id,
        fixture.traits,
        CURRENT_MODEL_VERSIONS.personalityModelVersion,
        now,
      );
      this.store.setNeeds({
        characterId: fixture.id,
        values: fixture.needs,
        modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
        lastEvaluatedAt: now,
        lastEvaluatedTick: 0,
      });
      this.sequences[fixture.id] = 0;
    }
  }

  serialize(): string {
    const snapshot: RuntimeSnapshot = {
      store: this.store.snapshot(),
      ledger: this.ledger.toJSON(),
      sequences: { ...this.sequences },
      tick: this.tick,
      decisionSequence: [...this.sequence],
    };
    return JSON.stringify(snapshot);
  }

  static restore(json: string, options: PersistentRuntimeOptions = {}): PersistentLifeRuntime {
    const snapshot = JSON.parse(json) as RuntimeSnapshot;
    const runtime = new PersistentLifeRuntime(options);
    runtime.store = LifeStateStore.fromSnapshot(snapshot.store);
    runtime.ledger = LifeEventLedger.fromJSON(snapshot.ledger);
    runtime.sequences = { ...snapshot.sequences };
    runtime.tick = snapshot.tick;
    runtime.sequence = [...snapshot.decisionSequence];
    return runtime;
  }

  /** Advance the runtime by `days` in-game days. */
  run(days: number, restartAtDays: readonly number[] = []): PersistentRunResult {
    const restartSet = new Set(restartAtDays);
    const startDay = Math.floor(this.tick / TICKS_PER_DAY);

    for (let day = startDay; day < days; day += 1) {
      if (day > startDay && restartSet.has(day)) {
        this.restart();
      }
      for (let t = day * TICKS_PER_DAY; t < (day + 1) * TICKS_PER_DAY; t += 1) {
        this.step(t);
      }
      this.endOfDay(day);
    }

    return {
      decisionSequence: [...this.sequence],
      decisionHash: hashSequence(this.sequence),
      store: this.store,
      ledger: this.ledger,
      ticks: this.tick,
    };
  }

  private restart(): void {
    const snapshot = JSON.parse(this.serialize()) as RuntimeSnapshot;
    this.store = LifeStateStore.fromSnapshot(snapshot.store);
    this.ledger = LifeEventLedger.fromJSON(snapshot.ledger);
    this.sequences = { ...snapshot.sequences };
    this.tick = snapshot.tick;
    this.sequence = [...snapshot.decisionSequence];
  }

  private worldAt(tick: number): WorldState {
    let world = createInitialWorld(this.characterIds());
    for (let t = 0; t < tick; t += 1) {
      world = advanceWorld(world, t + 1);
    }
    return { ...world, tick, helpNeededBy: this.helpNeedsAt(tick) };
  }

  private helpNeedsAt(tick: number): string[] {
    const rng = new SeededRandom(hashSeed(this.seed, `help:${tick}`));
    const needed: string[] = [];
    for (const id of this.characterIds()) {
      if (rng.next() < 0.12) needed.push(id);
    }
    return needed;
  }

  private relationshipsMap(): ReadonlyMap<string, RelationshipState> {
    const map = new Map<string, RelationshipState>();
    for (const record of this.store.allRelationships()) {
      map.set(relationshipKey(record.fromCharacterId, record.toCharacterId), {
        fromCharacterId: record.fromCharacterId,
        toCharacterId: record.toCharacterId,
        dimensions: record.dimensions,
        sharedHistory: record.sharedHistory,
        lastUpdatedTick: record.lastUpdatedTick,
        lastInteractionTick: record.lastInteractionTick,
      });
    }
    return map;
  }

  private step(tick: number): void {
    const world = this.worldAt(tick);
    const baseline = buildWorldBaseline(world);
    const relationships = this.relationshipsMap();
    const now = timestampForTick(tick);

    for (const fixture of this.fixtures) {
      const id = fixture.id;
      const needsRecord = this.store.ensureNeeds(id, now, tick);
      const state: AutonomousCharacterState = {
        identity: createCharacterRecord({
          characterId: id,
          characterKind: 'AUTONOMOUS_CHARACTER',
          displayName: fixture.name,
        }).identity,
        traits: this.store.getTraits(id),
        needs: needsRecord.values,
        goals: fixture.goals,
        permissions: fixture.permissions,
        habits: { counts: this.store.getHabits(id) },
        cooldowns: { readyAtTick: {} },
        recent: deriveRecentState(this.store.getRecentLog(id), tick),
        affect: this.store.getAffect(id)?.values,
      };

      const rng = new SeededRandom(hashSeed(this.seed, `char:${id}:tick:${tick}`));
      const result = selectBehavior({
        character: state,
        world: baseline,
        safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
        relationships,
        rng,
      });

      this.sequence.push(
        `${id}|${tick}|${result.action}|${result.targetId ?? '-'}|${result.trace.finalScore.toFixed(3)}`,
      );

      for (const event of this.eventsForAction(id, result.action, result.targetId, tick, rng)) {
        const appended = this.ledger.append(event);
        if (appended.inserted) {
          reduceLedgerEvent(this.store, appended.record, CURRENT_MODEL_VERSIONS);
        }
      }

      // Per-tick passive need accrual, applied once and checkpointed.
      const current = this.store.getNeeds(id);
      if (current) {
        this.store.setNeeds({
          ...current,
          values: applyElapsedPassive(current.values, 1, current.modelVersion),
          lastEvaluatedAt: now,
          lastEvaluatedTick: tick,
        });
      }

      // AC2A bounded affect decay/recovery, checkpointed (no per-tick DB write).
      const affectRecord = this.store.getAffect(id);
      if (affectRecord) {
        this.store.setAffect(evaluateAffect(affectRecord, tick, now));
      }
    }
    this.tick = tick + 1;
  }

  private endOfDay(day: number): void {
    const now = timestampForTick((day + 1) * TICKS_PER_DAY);
    for (const fixture of this.fixtures) {
      const id = fixture.id;
      for (const record of this.store.relationshipsFrom(id)) {
        const decayed = applyDailyRelationshipDecay({
          fromCharacterId: record.fromCharacterId,
          toCharacterId: record.toCharacterId,
          dimensions: record.dimensions,
          sharedHistory: record.sharedHistory,
          lastUpdatedTick: record.lastUpdatedTick,
          lastInteractionTick: record.lastInteractionTick,
        });
        this.store.upsertRelationship({
          ...record,
          dimensions: decayed.dimensions,
          lastUpdatedAt: now,
        });
      }
      this.store.setPersonality(
        id,
        applyPersonalityDrift(
          this.store.getTraits(id),
          { kind: 'NORMAL_DAY' },
          new SeededRandom(hashSeed(this.seed, `drift:${id}:day:${day}`)),
        ),
        CURRENT_MODEL_VERSIONS.personalityModelVersion,
        now,
      );
    }
  }

  private nextEventId(actorId: string, eventType: string, tick: number): { eventId: string; sequence: number } {
    const next = (this.sequences[actorId] ?? 0) + 1;
    this.sequences[actorId] = next;
    return { eventId: `${actorId}:${eventType}:${tick}:${next}`, sequence: next };
  }

  private eventsForAction(
    actorId: string,
    action: HighLevelAction,
    targetId: string | undefined,
    tick: number,
    rng: SeededRandom,
  ): LedgerEventRecord[] {
    const inGameDay = Math.floor(tick / TICKS_PER_DAY);
    const make = (
      eventType: string,
      targetIds: readonly string[],
      importance: number,
      facts: Readonly<Record<string, unknown>> = {},
    ): LedgerEventRecord => {
      const { eventId, sequence } = this.nextEventId(actorId, eventType, tick);
      return {
        eventId,
        sessionId: actorId,
        sequence,
        actorId,
        targetIds,
        eventType,
        occurredAt: timestampForTick(tick),
        inGameDay,
        tick,
        world: { map: 'ac2_sim' },
        facts,
        importance,
        source: 'AC2_SIM',
        schemaVersion: 1,
      };
    };

    switch (action) {
      case 'SOLO_FARM':
        return rng.next() < 0.85
          ? [make('COMBAT_SUCCESS', [], 1, { map: 'solo_field' })]
          : [make('REPEATED_FAILURE', [], 2, { action })];
      case 'EARN_MONEY':
        return [make('COMBAT_SUCCESS', [], 1, { map: 'market' })];
      case 'SEEK_PARTY':
      case 'JOIN_FRIEND':
        if (!targetId) return [];
        return rng.next() < 0.6
          ? [make('PARTY_JOINED', [targetId], 2, { partyId: `p-${actorId}-${targetId}` })]
          : [make('PLAYER_REJECTED_INVITE', [targetId], 2, {})];
      case 'HELP_NEARBY':
        return targetId ? [make('HELP_GIVEN', [targetId], 4, {})] : [];
      case 'QUEST':
        return rng.next() < 0.7
          ? [make('QUEST_COMPLETED', [], 3, {})]
          : [make('REPEATED_FAILURE', [], 2, { action })];
      case 'EXPLORE':
        return [make('MAP_VISITED', [], 1, { map: `field_${tick % 5}` })];
      case 'RETURN_TOWN':
        return [make('RECOVERY', [], 2, {})];
      case 'SOCIALIZE':
        return targetId ? [make('SOCIAL_INTERACTION', [targetId], 3, {})] : [];
      case 'IDLE_PERSONAL_TIME':
        return [];
      default:
        return [];
    }
  }
}
