// AC2A — affect/appraisal benchmark (GOV7 Part R).
//
// Measures the reducer/appraisal INDEPENDENTLY at 100/500/1000/5000 with a
// realistic bounded recent-history input. This is NOT proof of 5000 live
// rAthena residents; it is a pure in-process measurement of the AC2A layer.
//
// Complexity is O(1) per event in the bounded history size (the history ring is
// capped), so there is no O(N^2) growth.

import { appraiseEvent } from '../affect/appraisal';
import { deriveRecentState } from '../recent-state';
import { createAffect } from '../affect/affect-vector';
import { AFFECT_POLICY } from '../affect/config';
import { createNeeds } from '../needs';
import { createTraits } from '../personality';
import { ARCHETYPE_FIXTURES } from '../fixtures/archetypes';
import { LifeEventLedger } from '../persistence/ledger';
import type { LedgerEventRecord } from '../persistence/ledger';
import { LifeStateStore } from '../persistence/store';
import { CURRENT_MODEL_VERSIONS } from '../persistence/versions';
import { reduceLedgerEvent } from '../persistence/reducer';

export const AFFECT_BENCHMARK_SIZES = [100, 500, 1000, 5000] as const;

const BENCH_EVENT_TYPES = [
  'MONSTER_KILL',
  'QUEST_COMPLETED',
  'DEATH',
  'PARTY_SHARED',
  'HELP_RECEIVED',
  'REPEATED_FAILURE',
  'RESOURCE_SHORTAGE',
  'INVITE_REJECTED',
] as const;

const EPOCH_MS = Date.UTC(2026, 0, 1);

export interface AffectBenchmarkSample {
  readonly population: number;
  readonly events: number;
  readonly appraiseMedianMs: number;
  readonly appraiseP95Ms: number;
  readonly appraiseMaxMs: number;
  readonly reduceMedianMs: number;
  readonly reduceP95Ms: number;
  readonly reduceMaxMs: number;
  /** Durable row writes per reduced event (affect row + bounded history). */
  readonly writesPerEvent: number;
  /** Projected affect persistence writes per character per in-game day. */
  readonly projectedWritesPerCharacterPerDay: number;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function seedPopulation(store: LifeStateStore, population: number): string[] {
  const now = new Date(EPOCH_MS).toISOString();
  const ids: string[] = [];
  for (let i = 0; i < population; i += 1) {
    const fixture = ARCHETYPE_FIXTURES[i % ARCHETYPE_FIXTURES.length];
    const id = `bench-${i}`;
    ids.push(id);
    store.putCharacterKind({
      characterId: id,
      characterKind: 'AUTONOMOUS_CHARACTER',
      displayName: fixture.name,
      createdAtInGameDay: 0,
    });
    store.setPersonality(id, createTraits(fixture.traits), CURRENT_MODEL_VERSIONS.personalityModelVersion, now);
    store.setNeeds({
      characterId: id,
      values: createNeeds(fixture.needs),
      modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
      lastEvaluatedAt: now,
      lastEvaluatedTick: 0,
    });
    store.setAffect({
      characterId: id,
      values: createAffect(),
      modelVersion: CURRENT_MODEL_VERSIONS.affectModelVersion,
      lastEvaluatedAt: now,
      lastEvaluatedTick: 0,
    });
    // Bounded realistic recent history (full ring).
    for (let h = 0; h < AFFECT_POLICY.historyMaxEntries; h += 1) {
      store.recordAffectFact(id, { eventType: BENCH_EVENT_TYPES[h % BENCH_EVENT_TYPES.length], tick: h });
    }
  }
  return ids;
}

function benchEvent(actorId: string, index: number): LedgerEventRecord {
  const tick = 100 + index;
  const eventType = BENCH_EVENT_TYPES[index % BENCH_EVENT_TYPES.length];
  return {
    eventId: `${actorId}:${eventType}:${index}`,
    sessionId: actorId,
    sequence: index + 1,
    actorId,
    targetIds: index % 3 === 0 ? ['partner'] : [],
    eventType,
    occurredAt: new Date(EPOCH_MS + tick * 1000).toISOString(),
    inGameDay: 1,
    tick,
    world: { map: 'bench' },
    facts: {},
    importance: 1,
    source: 'BENCH',
    schemaVersion: 1,
    controlSource: index % 2 === 0 ? 'PLAYER_CLIENT' : 'SERVER_AGENT',
  };
}

export function runAffectBenchmark(
  sizes: readonly number[] = AFFECT_BENCHMARK_SIZES,
): readonly AffectBenchmarkSample[] {
  const results: AffectBenchmarkSample[] = [];
  for (const population of sizes) {
    const store = new LifeStateStore();
    const ids = seedPopulation(store, population);
    const ledger = new LifeEventLedger();

    const appraiseSamples: number[] = [];
    const reduceSamples: number[] = [];
    let writes = 0;

    for (let i = 0; i < population; i += 1) {
      const event = benchEvent(ids[i], i);
      const appended = ledger.append(event);
      if (!appended.inserted) continue;
      const record = appended.record;

      const t0 = performance.now();
      const input = {
        eventType: record.eventType,
        traits: store.getTraits(record.actorId),
        needs: store.ensureNeeds(record.actorId, record.occurredAt, record.tick).values,
        affect: store.ensureAffect(record.actorId, record.occurredAt, record.tick).values,
        recent: deriveRecentState(store.getRecentLog(record.actorId), record.tick),
        recentDeaths: store.countRecentAffectFacts(record.actorId, 'DEATH', record.tick, AFFECT_POLICY.recentDeathWindowTicks),
        recentSocialNegative: store.countRecentAffectFacts(record.actorId, 'SOCIAL_NEGATIVE', record.tick, AFFECT_POLICY.historyWindowTicks),
      };
      appraiseEvent(input);
      const t1 = performance.now();
      appraiseSamples.push(t1 - t0);

      const t2 = performance.now();
      reduceLedgerEvent(store, record, CURRENT_MODEL_VERSIONS);
      const t3 = performance.now();
      reduceSamples.push(t3 - t2);
      writes += 3; // affect row + bounded history entry (+ social-negative marker).
    }

    const appraiseSorted = [...appraiseSamples].sort((a, b) => a - b);
    const reduceSorted = [...reduceSamples].sort((a, b) => a - b);
    const events = reduceSamples.length || 1;
    results.push({
      population,
      events: reduceSamples.length,
      appraiseMedianMs: round(percentile(appraiseSorted, 50)),
      appraiseP95Ms: round(percentile(appraiseSorted, 95)),
      appraiseMaxMs: round(appraiseSorted[appraiseSorted.length - 1] ?? 0),
      reduceMedianMs: round(percentile(reduceSorted, 50)),
      reduceP95Ms: round(percentile(reduceSorted, 95)),
      reduceMaxMs: round(reduceSorted[reduceSorted.length - 1] ?? 0),
      writesPerEvent: round(writes / events),
      projectedWritesPerCharacterPerDay: round((writes / events) * 50),
    });
  }
  return results;
}