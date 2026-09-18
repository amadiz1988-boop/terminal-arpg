// AC3 — Part K adapter overhead + execution-load estimation.
//
// Two separate things are measured:
//   1. INTENT_ADAPTER_*_MS: pure adapter overhead (validate, gate, plan,
//      enqueue, drain) with a no-I/O port. This is adapter overhead, NOT the
//      Life Director decision cost and NOT rAthena execution cost.
//   2. EXECUTION LOAD: an analytical queue model for 100/500/1000/5000
//      characters. Execution load is not decision load; this must not be read
//      as an rAthena resident-capacity claim.
//
// Deterministic: no wall-clock waits, no network, no DB.

import { LifeIntentAdapter } from '../intent/adapter';
import type { LifeIntent } from '../intent/contract';
import type {
  PersistentAgentAdmission,
  PersistentAgentExecutionRequest,
  PersistentAgentLifeFact,
  PersistentAgentOutcome,
  PersistentAgentPort,
} from '../intent/port';
import { StaticDestinationCatalog } from '../intent/destinations';
import { BoundedIntentQueue, type QueueTier } from '../intent/queue';
import { createHumanAutonomyGrant } from '../autonomy';
import type { AdapterSubmitContext } from '../intent/adapter';

export interface LatencySummary {
  readonly samples: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
}

export function summarizeLatency(samples: readonly number[]): LatencySummary {
  if (samples.length === 0) {
    return { samples: 0, medianMs: 0, p95Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (quantile: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(quantile * sorted.length))];
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    samples: sorted.length,
    medianMs: at(0.5),
    p95Ms: at(0.95),
    maxMs: sorted[sorted.length - 1],
    meanMs: total / sorted.length,
  };
}

/** No-I/O port so the measurement isolates adapter overhead only. */
class NoopBenchmarkPort implements PersistentAgentPort {
  async dispatch(request: PersistentAgentExecutionRequest): Promise<PersistentAgentAdmission> {
    return {
      admitted: true,
      commandId: request.commandId,
      status: 'ACCEPTED',
      reasonCode: 'ACCEPTED',
    };
  }

  async pollOutcome(commandId: string): Promise<PersistentAgentOutcome> {
    return {
      commandId,
      characterId: 'bench',
      status: 'COMPLETED',
      reasonCode: 'PA_COMMAND_COMPLETED',
      observedAt: '2026-09-18T00:00:00.000Z',
    };
  }

  async observe(): Promise<null> {
    return null;
  }

  async readFacts(): Promise<readonly PersistentAgentLifeFact[]> {
    return [];
  }
}

const BENCH_CATALOG = new StaticDestinationCatalog({
  farmTargets: { 'zone:bench': { zoneId: 'zone:bench', targetMap: 'prt_fild08', mobId: 1002 } },
  towns: {
    'town:bench': {
      townId: 'town:bench',
      targetMap: 'prontera',
      route: [{ map: 'prt_fild08', x: 50, y: 50, portalTo: 'prontera' }],
    },
  },
});

const BENCH_OBSERVATION = {
  characterId: 'bench',
  resident: true,
  hp: 1000,
  maxHp: 1000,
  sp: 100,
  maxSp: 100,
  zeny: 1000,
  map: 'prt_fild08',
  x: 100,
  y: 100,
  controlOwner: 'SERVER_AGENT',
  ownershipState: 'SERVER_AGENT',
  runtimeState: 'ACTIVE',
  agentMode: 'PERSISTENT_IDLE',
};

const BENCH_GRANT = createHumanAutonomyGrant({
  characterId: 'bench',
  level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
  grantedBy: 'PLAYER',
  grantedAtTick: 0,
  offlineLifeOptIn: true,
});

function benchIntent(index: number): LifeIntent {
  const characterId = `char-${index}`;
  return {
    intentId: `bench-${index}`,
    characterId,
    intentType: 'SOLO_FARM',
    intentVersion: 1,
    createdAt: '2026-09-18T00:00:00.000Z',
    expiresAt: '2026-09-18T01:00:00.000Z',
    priority: 1,
    reasonCode: 'LIFE_DIRECTOR_SELECTED',
    logicalDestination: 'zone:bench',
    goalConstraints: {},
    permissionSnapshot: {
      autonomyLevel: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      offlineLifeOptIn: true,
      grantRevision: 1,
      allowedActions: ['SOLO_FARM'],
      capturedAtTick: 0,
    },
    decisionTraceRef: `trace:bench-${index}`,
    lifeStateVersion: 1,
    generation: 1,
    lifeStateRevision: 1,
  };
}

function benchContext(index: number): AdapterSubmitContext {
  return {
    nowMs: 0,
    nowIso: '2026-09-18T00:00:00.000Z',
    characterKind: 'AUTONOMOUS_CHARACTER',
    autonomyGrant: BENCH_GRANT,
    runtime: { controlOwner: 'SERVER_AGENT', runtimeState: 'ONLINE' },
    playerConnected: false,
    currentLifeStateRevision: 1,
    currentLifeDirectorGeneration: 1,
    safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
    observation: { ...BENCH_OBSERVATION, characterId: `char-${index}` },
  };
}

export interface AdapterBenchmarkResult {
  readonly submit: LatencySummary;
  readonly drain: LatencySummary;
  readonly reconcile: LatencySummary;
}

export interface AdapterBenchmarkOptions {
  readonly samples?: number;
  readonly maxDispatchPerDrain?: number;
}

/**
 * Measure pure adapter overhead. Submit is synchronous; drain/reconcile are
 * awaited with a no-I/O port so the result is adapter cost only.
 */
export async function runAdapterBenchmark(
  options: AdapterBenchmarkOptions = {},
): Promise<AdapterBenchmarkResult> {
  const samples = options.samples ?? 2000;
  const port = new NoopBenchmarkPort();
  const adapter = new LifeIntentAdapter({
    port,
    catalog: BENCH_CATALOG,
    queuePolicy: { maxDispatchPerDrain: options.maxDispatchPerDrain ?? 256 },
    nowIso: () => '2026-09-18T00:00:00.000Z',
  });

  const submitSamples: number[] = [];
  const drainSamples: number[] = [];
  const reconcileSamples: number[] = [];

  for (let index = 0; index < samples; index += 1) {
    const startedSubmit = performance.now();
    adapter.submit(benchIntent(index), benchContext(index));
    submitSamples.push(performance.now() - startedSubmit);

    const startedDrain = performance.now();
    await adapter.drain(0);
    drainSamples.push(performance.now() - startedDrain);

    const startedReconcile = performance.now();
    await adapter.reconcile(0);
    reconcileSamples.push(performance.now() - startedReconcile);
  }

  return {
    submit: summarizeLatency(submitSamples),
    drain: summarizeLatency(drainSamples),
    reconcile: summarizeLatency(reconcileSamples),
  };
}

// ---------------------------------------------------------------------------
// Execution-load model (NOT a decision benchmark and NOT a capacity claim)
// ---------------------------------------------------------------------------

export interface ExecutionLoadModel {
  /** Average Life Director cadence per character, seconds. */
  readonly cadenceSeconds: number;
  /** Mean wall-clock seconds an accepted farm intent stays active. */
  readonly farmDurationSeconds: number;
  /** Mean wall-clock seconds a navigation intent stays active. */
  readonly navigationDurationSeconds: number;
  /** Mean wall-clock seconds a return-to-town intent stays active. */
  readonly townDurationSeconds: number;
  /** Share of intents that are SOLO_FARM. */
  readonly farmShare: number;
  /** Share of intents that require navigation. */
  readonly navigationShare: number;
  /** Share of intents that are RETURN_TOWN. */
  readonly townShare: number;
  /** Share of characters idle at any time. */
  readonly idleShare: number;
  readonly queueCapacity: number;
  readonly maxDispatchPerDrain: number;
  /** Seconds between adapter scheduler passes. */
  readonly schedulerPassSeconds: number;
}

export const DEFAULT_EXECUTION_LOAD_MODEL: ExecutionLoadModel = {
  cadenceSeconds: 30,
  farmDurationSeconds: 120,
  navigationDurationSeconds: 45,
  townDurationSeconds: 30,
  farmShare: 0.6,
  navigationShare: 0.25,
  townShare: 0.15,
  idleShare: 0.1,
  queueCapacity: 4096,
  maxDispatchPerDrain: 64,
  schedulerPassSeconds: 5,
};

export interface ExecutionLoadEstimate {
  readonly population: number;
  /** Intents produced per second across the population. */
  readonly intentArrivalPerSecond: number;
  /** Mean active-intent fraction of the population. */
  readonly activeFraction: number;
  readonly concurrentActiveIntents: number;
  readonly navigationResidents: number;
  readonly combatResidents: number;
  readonly townResidents: number;
  readonly queuedIntents: number;
  readonly dispatchPerSecond: number;
  readonly queueTier: QueueTier;
  /** True when the bounded dispatch capacity cannot keep up. */
  readonly saturated: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function estimateExecutionLoad(
  population: number,
  model: ExecutionLoadModel = DEFAULT_EXECUTION_LOAD_MODEL,
): ExecutionLoadEstimate {
  const activeShare = clamp(1 - model.idleShare, 0, 1);
  const weightedDuration =
    model.farmShare * model.farmDurationSeconds +
    model.navigationShare * model.navigationDurationSeconds +
    model.townShare * model.townDurationSeconds;
  const activeFraction = clamp(weightedDuration / model.cadenceSeconds, 0, 1);
  const concurrentActiveIntents = population * activeShare * activeFraction;
  const intentArrivalPerSecond = (population * activeShare) / model.cadenceSeconds;

  const dispatchCapacityPerSecond = model.maxDispatchPerDrain / model.schedulerPassSeconds;
  const dispatchPerSecond = Math.min(intentArrivalPerSecond, dispatchCapacityPerSecond);
  const backlogPerSecond = intentArrivalPerSecond - dispatchPerSecond;
  const queuedIntents = clamp(
    backlogPerSecond * model.navigationDurationSeconds,
    0,
    model.queueCapacity,
  );

  const combatResidents =
    population * activeShare * model.farmShare * clamp(model.farmDurationSeconds / model.cadenceSeconds, 0, 1);
  const navigationResidents =
    population *
    activeShare *
    model.navigationShare *
    clamp(model.navigationDurationSeconds / model.cadenceSeconds, 0, 1);
  const townResidents =
    population *
    activeShare *
    model.townShare *
    clamp(model.townDurationSeconds / model.cadenceSeconds, 0, 1);

  const queue = new BoundedIntentQueue<null>({
    capacity: model.queueCapacity,
    highWatermark: model.queueCapacity / 2,
    lowWatermark: model.queueCapacity / 8,
    maxDispatchPerDrain: model.maxDispatchPerDrain,
  });
  for (let index = 0; index < Math.floor(queuedIntents); index += 1) {
    queue.enqueue(
      {
        id: `q${index}`,
        characterId: `char-${index}`,
        priority: 1,
        enqueuedAtMs: 0,
        expiresAtMs: 1_000_000,
        payload: null,
      },
      0,
    );
  }

  return {
    population,
    intentArrivalPerSecond,
    activeFraction,
    concurrentActiveIntents,
    navigationResidents,
    combatResidents,
    townResidents,
    queuedIntents,
    dispatchPerSecond,
    queueTier: queue.tier,
    saturated: backlogPerSecond > 0,
  };
}

export interface QueueScaleReport {
  readonly model: ExecutionLoadModel;
  readonly estimates: readonly ExecutionLoadEstimate[];
}

export const QUEUE_SCALE_POPULATIONS: readonly number[] = [100, 500, 1000, 5000];

export function runQueueScaleReport(
  model: ExecutionLoadModel = DEFAULT_EXECUTION_LOAD_MODEL,
): QueueScaleReport {
  return {
    model,
    estimates: QUEUE_SCALE_POPULATIONS.map((population) =>
      estimateExecutionLoad(population, model),
    ),
  };
}

export function formatAdapterBenchmark(result: AdapterBenchmarkResult): string {
  const line = (label: string, summary: LatencySummary): string =>
    `${label}: median=${summary.medianMs.toFixed(4)}ms p95=${summary.p95Ms.toFixed(4)}ms max=${summary.maxMs.toFixed(4)}ms`;
  return [
    'AC3 intent adapter overhead (no I/O)',
    line('SUBMIT', result.submit),
    line('DRAIN', result.drain),
    line('RECONCILE', result.reconcile),
  ].join('\n');
}

export function formatQueueScaleReport(report: QueueScaleReport): string {
  const rows = report.estimates.map(
    (estimate) =>
      [
        `N=${estimate.population}`,
        `active=${estimate.concurrentActiveIntents.toFixed(1)}`,
        `combat=${estimate.combatResidents.toFixed(1)}`,
        `nav=${estimate.navigationResidents.toFixed(1)}`,
        `town=${estimate.townResidents.toFixed(1)}`,
        `queued=${estimate.queuedIntents.toFixed(1)}`,
        `tier=${estimate.queueTier}`,
        `saturated=${estimate.saturated}`,
      ].join(' '),
  );
  return ['AC3 execution-load estimate (analytical, not a capacity claim)', ...rows].join('\n');
}
