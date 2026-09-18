// AC1R Review 7 — pure Life Director performance / scalability benchmark.
//
// This benchmark exercises the REAL decision core (`selectBehavior`) with:
//   - a bounded per-character target candidate list (O(K), never O(N)),
//   - realistic staggered scheduling (each character evaluates every
//     DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks ticks),
//   - bounded per-character relationship neighbourhoods (no N^2 hot store).
//
// It performs no I/O and no production integration. Run via:
//   npx tsx game/autonomous-character/sim/benchmark.ts

import { DECISION_SCHEDULING_POLICY, SIMULATION_POLICY, TARGET_SELECTION_POLICY } from '../config';
import { selectBehavior } from '../behavior-selector';
import { createTraits } from '../personality';
import { createNeeds } from '../needs';
import { profileForKind } from '../permissions';
import { createRelationship, recordInteraction, relationshipKey } from '../relationship';
import { createRecentEventLog, deriveRecentState } from '../recent-state';
import { SeededRandom, hashSeed } from '../rng';
import { HIGH_LEVEL_ACTIONS } from '../types';
import type {
  AutonomousCharacterState,
  HighLevelAction,
  RelationshipState,
  WorldOpportunityBaseline,
} from '../types';

export interface LatencyStats {
  readonly count: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
}

export interface PopulationBenchmark {
  readonly population: number;
  readonly ticks: number;
  readonly evaluations: number;
  readonly candidatesPerDecision: number;
  readonly latency: LatencyStats;
  readonly totalMs: number;
  /** Estimated ms to evaluate the full population once (one stagger round). */
  readonly fullRoundMs: number;
  /** Estimated decisions per in-game day at this population. */
  readonly decisionsPerGameDay: number;
  /** Estimated Life Director CPU ms per in-game day. */
  readonly cpuMsPerGameDay: number;
}

function actionCounts(): Record<HighLevelAction, number> {
  return Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
}

function syntheticCharacter(index: number, candidateIds: readonly string[]): {
  state: AutonomousCharacterState;
  relationships: Map<string, RelationshipState>;
  candidateIds: readonly string[];
} {
  const id = `syn-${index}`;
  const traits = createTraits({
    Sociability: (index * 37) % 100,
    Initiative: (index * 17) % 100,
    Independence: (index * 53) % 100,
    RiskTolerance: (index * 29) % 100,
    Discipline: (index * 71) % 100,
    Curiosity: (index * 11) % 100,
    Empathy: (index * 43) % 100,
    Ambition: (index * 61) % 100,
    Loyalty: (index * 23) % 100,
    Adaptability: (index * 83) % 100,
  });
  const needs = createNeeds({
    Safety: (index * 7) % 100,
    Social: (index * 13) % 100,
    Progress: (index * 19) % 100,
    Wealth: (index * 31) % 100,
    Novelty: (index * 47) % 100,
    Belonging: (index * 59) % 100,
  });
  const relationships = new Map<string, RelationshipState>();
  for (const candidate of candidateIds) {
    const base = createRelationship(id, candidate);
    relationships.set(
      relationshipKey(id, candidate),
      recordInteraction(base, -1),
    );
  }
  const state: AutonomousCharacterState = {
    identity: { characterId: id, characterKind: 'AUTONOMOUS_CHARACTER', displayName: id, createdAtInGameDay: 0 },
    traits,
    needs,
    goals: { weights: { SOLO_FARM: 0.5, EARN_MONEY: 0.5 }, activeGoalIds: ['bench'] },
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
    habits: { counts: actionCounts() },
    cooldowns: { readyAtTick: {} },
    socialGuard: { initiationsByDay: {}, initiationsByTargetByDay: {} },
    recent: deriveRecentState(createRecentEventLog(24), 0),
  };
  return { state, relationships, candidateIds };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export interface BenchmarkOptions {
  readonly ticks?: number;
  readonly seed?: number;
  readonly candidateCount?: number;
}

export function benchmarkPopulation(population: number, options: BenchmarkOptions = {}): PopulationBenchmark {
  const ticks = options.ticks ?? SIMULATION_POLICY.ticksPerDay * SIMULATION_POLICY.gameDays;
  const seed = options.seed ?? SIMULATION_POLICY.defaultSeed;
  const k = Math.min(
    options.candidateCount ?? TARGET_SELECTION_POLICY.maxCandidatesPerDecision,
    Math.max(1, population - 1),
  );

  const ids = Array.from({ length: population }, (_, i) => `syn-${i}`);
  const candidatesByIndex: string[][] = ids.map((_, i) => {
    const out: string[] = [];
    for (let offset = 1; out.length < k && offset <= population; offset += 1) {
      const candidate = ids[(i + offset * 7 + 3) % population];
      if (candidate !== ids[i] && !out.includes(candidate)) out.push(candidate);
    }
    return out;
  });

  const characters = ids.map((_, i) => syntheticCharacter(i, candidatesByIndex[i]));
  const candidatePartners: Record<string, readonly string[]> = {};
  for (let i = 0; i < population; i += 1) candidatePartners[ids[i]] = candidatesByIndex[i];

  const tickRng = new SeededRandom(hashSeed(seed, 'benchmark'));
  const durations: number[] = [];
  let evaluations = 0;

  for (let tick = 0; tick < ticks; tick += 1) {
    const opportunities = Object.fromEntries(
      HIGH_LEVEL_ACTIONS.map((a) => [a, { availability: 1, value: 50 }]),
    ) as WorldOpportunityBaseline['opportunities'];
    const world: WorldOpportunityBaseline = {
      tick,
      opportunities,
      // Deliberately small; the realtime path must never scan the population.
      availablePartners: candidatesByIndex[0],
      candidatePartners,
      helpNeededBy: [],
      questAvailable: true,
      frontierRemaining: 5,
    };

    for (let i = 0; i < population; i += 1) {
      if ((tick + i) % DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks !== 0) continue;
      const character = characters[i];
      const start = performance.now();
      selectBehavior({
        character: { ...character.state, currentAction: undefined },
        world,
        safety: { survivalEmergency: false, hpRatio: 0.9, supplyOk: true, dead: false },
        relationships: character.relationships,
        rng: tickRng,
      });
      durations.push(performance.now() - start);
      evaluations += 1;
    }
  }

  durations.sort((a, b) => a - b);
  const totalMs = durations.reduce((a, b) => a + b, 0);
  const meanMs = evaluations === 0 ? 0 : totalMs / evaluations;
  const decisionsPerGameDay = (population / DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks) * SIMULATION_POLICY.ticksPerDay;
  const cpuMsPerGameDay = decisionsPerGameDay * meanMs;

  return {
    population,
    ticks,
    evaluations,
    candidatesPerDecision: k,
    latency: {
      count: evaluations,
      medianMs: round4(percentile(durations, 0.5)),
      p95Ms: round4(percentile(durations, 0.95)),
      maxMs: round4(durations[durations.length - 1] ?? 0),
      meanMs: round4(meanMs),
    },
    totalMs: round4(totalMs),
    fullRoundMs: round4(meanMs * population),
    decisionsPerGameDay: Math.round(decisionsPerGameDay),
    cpuMsPerGameDay: round4(cpuMsPerGameDay),
  };
}

export function runBenchmark(
  populations: readonly number[] = [100, 500, 1000],
  options: BenchmarkOptions = {},
): readonly PopulationBenchmark[] {
  return populations.map((population) => benchmarkPopulation(population, options));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}
