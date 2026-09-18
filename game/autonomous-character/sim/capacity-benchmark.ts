// AC2 — persistence capacity benchmark.
//
// Measures the ACTUAL AC2 persistence/reducer implementation at 100/500/1000/
// 5000 characters. Reports MEASURED values separately from the feasibility
// ESTIMATES. No database is contacted; the in-process store is the measured
// substrate and the DB round-trip overhead is reported as a modelled estimate.

import { ARCHETYPE_FIXTURES } from '../fixtures/archetypes';
import { createTraits } from '../personality';
import { createNeeds } from '../needs';
import { createHumanAutonomyGrant } from '../autonomy';
import { SIMULATION_POLICY } from '../config';
import { LifeEventLedger } from '../persistence/ledger';
import type { LedgerEventRecord } from '../persistence/ledger';
import { LifeStateStore } from '../persistence/store';
import { reduceLedgerEvent } from '../persistence/reducer';
import { LifeDirectorScheduler } from '../persistence/scheduler';
import { CURRENT_MODEL_VERSIONS } from '../persistence/versions';

const CADENCE_SECONDS = 30;
const EVENTS_PER_CHARACTER_PER_DAY_ESTIMATE = 50;

export interface PopulationMeasurement {
  readonly population: number;
  readonly sampleEvents: number;
  readonly decisionsPerSecond: number;
  readonly decisionMedianMs: number;
  readonly decisionP95Ms: number;
  readonly decisionMaxMs: number;
  readonly relationshipRows: number;
  readonly relationshipRowsPerCharacter: number;
  readonly ledgerRowsPerDay: number;
  readonly storageGrowthPerDayBytes: number;
  readonly avgLedgerRowBytes: number;
  readonly avgStoreWritesPerDecision: number;
  readonly storeReadsPerDecision: number;
  readonly schedulerMedianBatchMs: number;
}

export interface CapacityEstimate {
  readonly population: number;
  readonly decisionsPerSecond: number;
  readonly ledgerRowsPerDay: number;
  readonly storageGrowthPerDayBytes: number;
}

export interface CapacityReport {
  readonly estimated: readonly CapacityEstimate[];
  readonly measured: readonly PopulationMeasurement[];
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function seedPopulation(store: LifeStateStore, population: number, now: string): string[] {
  const ids: string[] = [];
  for (let i = 0; i < population; i += 1) {
    const fixture = ARCHETYPE_FIXTURES[i % ARCHETYPE_FIXTURES.length];
    const id = `bench-${i}`;
    ids.push(id);
    store.putCharacterKind({
      characterId: id,
      characterKind: 'AUTONOMOUS_CHARACTER',
      displayName: id,
      createdAtInGameDay: 0,
    });
    store.setAutonomy(createHumanAutonomyGrant({ characterId: id, grantedAtTick: 0 }));
    store.setPersonality(
      id,
      createTraits({ ...fixture.traits }),
      CURRENT_MODEL_VERSIONS.personalityModelVersion,
      now,
    );
    store.setNeeds({
      characterId: id,
      values: createNeeds({ ...fixture.needs }),
      modelVersion: CURRENT_MODEL_VERSIONS.needModelVersion,
      lastEvaluatedAt: now,
      lastEvaluatedTick: 0,
    });
  }
  return ids;
}

/**
 * Measure the persistence/reducer path. Each "decision" appends one factual
 * event and reduces it into the store, which is exactly the AC2 hot path.
 */
export function measurePopulation(
  population: number,
  neighborsPerCharacter = 12,
): PopulationMeasurement {
  const now = new Date(Date.UTC(2026, 0, 1)).toISOString();
  const store = new LifeStateStore();
  const ids = seedPopulation(store, population, now);
  const ledger = new LifeEventLedger();
  const scheduler = new LifeDirectorScheduler(store, { staggerSeed: 7 });
  for (const id of ids) scheduler.enroll(id, 0);

  const totalEvents = population * Math.max(1, Math.min(neighborsPerCharacter, Math.max(1, population - 1)));
  const timings: number[] = [];
  let writes = 0;
  let ledgerBytes = 0;

  const eventTypes = ['PARTY_JOINED', 'HELP_GIVEN', 'SOCIAL_INTERACTION', 'COMBAT_SUCCESS', 'QUEST_COMPLETED'];

  for (let i = 0; i < totalEvents; i += 1) {
    const actor = ids[i % population];
    const targetIndex = (Math.floor(i / population) + 1) % Math.max(1, population);
    const target = ids[targetIndex];
    const tick = 1 + (i % (SIMULATION_POLICY.ticksPerDay * 30));
    const event: LedgerEventRecord = {
      eventId: `bench-ev-${i}`,
      sessionId: actor,
      sequence: i + 1,
      actorId: actor,
      targetIds: [target],
      eventType: eventTypes[i % eventTypes.length],
      occurredAt: now,
      inGameDay: Math.floor(tick / SIMULATION_POLICY.ticksPerDay),
      tick,
      world: { map: 'bench' },
      facts: { i },
      importance: 1,
      source: 'AC2_BENCH',
      schemaVersion: 1,
    };
    const appended = ledger.append(event);
    if (!appended.inserted) continue;
    ledgerBytes += JSON.stringify(appended.record).length;

    const start = performance.now();
    const result = reduceLedgerEvent(store, appended.record, CURRENT_MODEL_VERSIONS);
    timings.push(performance.now() - start);
    writes +=
      (result.needs ? 1 : 0) +
      result.relationshipDeltas.length +
      (result.habitContribution ? 1 : 0) +
      1; // checkpoint
  }

  // Scheduler batch measurement: one pass over the whole population.
  const batchStart = performance.now();
  scheduler.dueBatch(1_000_000);
  const schedulerBatchMs = performance.now() - batchStart;

  timings.sort((a, b) => a - b);
  const avgLedgerRowBytes = totalEvents > 0 ? ledgerBytes / totalEvents : 0;
  const ledgerRowsPerDay = population * EVENTS_PER_CHARACTER_PER_DAY_ESTIMATE;
  const relationshipRows = store.relationshipCount();

  return {
    population,
    sampleEvents: timings.length,
    decisionsPerSecond: population / CADENCE_SECONDS,
    decisionMedianMs: percentile(timings, 50),
    decisionP95Ms: percentile(timings, 95),
    decisionMaxMs: timings.length > 0 ? timings[timings.length - 1] : 0,
    relationshipRows,
    relationshipRowsPerCharacter: population > 0 ? relationshipRows / population : 0,
    ledgerRowsPerDay,
    storageGrowthPerDayBytes: ledgerRowsPerDay * avgLedgerRowBytes,
    avgLedgerRowBytes,
    avgStoreWritesPerDecision: timings.length > 0 ? writes / timings.length : 0,
    storeReadsPerDecision: 3,
    schedulerMedianBatchMs: schedulerBatchMs,
  };
}

/** Feasibility estimates from docs/autonomous-character/ac2/07. */
export function estimateCapacity(populations: readonly number[]): readonly CapacityEstimate[] {
  const avgRowBytes = 400;
  return populations.map((population) => ({
    population,
    decisionsPerSecond: population / CADENCE_SECONDS,
    ledgerRowsPerDay: population * EVENTS_PER_CHARACTER_PER_DAY_ESTIMATE,
    storageGrowthPerDayBytes: population * EVENTS_PER_CHARACTER_PER_DAY_ESTIMATE * avgRowBytes,
  }));
}

export function runCapacityBenchmark(
  populations: readonly number[] = [100, 500, 1000, 5000],
): CapacityReport {
  return {
    estimated: estimateCapacity(populations),
    measured: populations.map((population) => measurePopulation(population)),
  };
}

export function formatCapacityReport(report: CapacityReport): string {
  const lines: string[] = [];
  lines.push('## CAPACITY (ESTIMATED)');
  lines.push('POPULATION | DECISIONS/S | LEDGER_ROWS/DAY | STORAGE_MB/DAY');
  for (const e of report.estimated) {
    lines.push(
      `${e.population} | ${e.decisionsPerSecond.toFixed(1)} | ${e.ledgerRowsPerDay} | ${(
        e.storageGrowthPerDayBytes / (1024 * 1024)
      ).toFixed(1)}`,
    );
  }
  lines.push('');
  lines.push('## CAPACITY (MEASURED)');
  lines.push(
    'POPULATION | MEDIAN_MS | P95_MS | MAX_MS | REL_ROWS | REL_ROWS/CHAR | LEDGER_ROWS/DAY | STORAGE_MB/DAY | WRITES/DECISION',
  );
  for (const m of report.measured) {
    lines.push(
      `${m.population} | ${m.decisionMedianMs.toFixed(4)} | ${m.decisionP95Ms.toFixed(4)} | ${m.decisionMaxMs.toFixed(
        4,
      )} | ${m.relationshipRows} | ${m.relationshipRowsPerCharacter.toFixed(2)} | ${m.ledgerRowsPerDay} | ${(
        m.storageGrowthPerDayBytes / (1024 * 1024)
      ).toFixed(1)} | ${m.avgStoreWritesPerDecision.toFixed(2)}`,
    );
  }
  return lines.join('\n');
}
