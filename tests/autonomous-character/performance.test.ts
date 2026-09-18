import { describe, expect, it } from 'vitest';
import { selectBehavior } from '../../game/autonomous-character/behavior-selector';
import { benchmarkPopulation } from '../../game/autonomous-character/sim/benchmark';
import {
  DECISION_SCHEDULING_POLICY,
  SIMULATION_POLICY,
  TARGET_SELECTION_POLICY,
} from '../../game/autonomous-character/config';
import { createTraits } from '../../game/autonomous-character/personality';
import { createNeeds } from '../../game/autonomous-character/needs';
import { profileForKind } from '../../game/autonomous-character/permissions';
import { createRecentEventLog, deriveRecentState } from '../../game/autonomous-character/recent-state';
import { SeededRandom } from '../../game/autonomous-character/rng';
import { HIGH_LEVEL_ACTIONS } from '../../game/autonomous-character/types';
import type {
  AutonomousCharacterState,
  HighLevelAction,
  RelationshipState,
  WorldOpportunityBaseline,
} from '../../game/autonomous-character/types';

function character(): AutonomousCharacterState {
  return {
    identity: { characterId: 'me', characterKind: 'AUTONOMOUS_CHARACTER', displayName: 'me', createdAtInGameDay: 0 },
    traits: createTraits({ Sociability: 80 }),
    needs: createNeeds({ Social: 80, Belonging: 80 }),
    goals: { weights: {}, activeGoalIds: [] },
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
    habits: { counts: Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number> },
    cooldowns: { readyAtTick: {} },
    recent: deriveRecentState(createRecentEventLog(24), 0),
  };
}

describe('AC1R Review 7 — performance / scalability', () => {
  it('never scans the full population when bounded candidates are supplied', () => {
    const exploding: string[] = new Proxy([] as string[], {
      get() {
        throw new Error('POPULATION_SCAN_DETECTED');
      },
    });
    const world: WorldOpportunityBaseline = {
      tick: 0,
      opportunities: Object.fromEntries(
        HIGH_LEVEL_ACTIONS.map((a) => [a, { availability: 1, value: 50 }]),
      ) as WorldOpportunityBaseline['opportunities'],
      availablePartners: exploding,
      candidatePartners: { me: ['a', 'b', 'c'] },
      helpNeededBy: [],
      questAvailable: true,
      frontierRemaining: 5,
    };
    const relationships = new Map<string, RelationshipState>();
    expect(() =>
      selectBehavior({
        character: character(),
        world,
        safety: { survivalEmergency: false, hpRatio: 0.9, supplyOk: true, dead: false },
        relationships,
        rng: new SeededRandom(1),
      }),
    ).not.toThrow();
  });

  it('bounds candidates per decision by policy', () => {
    expect(TARGET_SELECTION_POLICY.maxCandidatesPerDecision).toBeLessThanOrEqual(32);
    const bench = benchmarkPopulation(500, { ticks: 96 });
    expect(bench.candidatesPerDecision).toBeLessThanOrEqual(TARGET_SELECTION_POLICY.maxCandidatesPerDecision);
  });

  it('scales linearly with staggered scheduling and stays within a bounded CPU budget', () => {
    const ticks = SIMULATION_POLICY.ticksPerDay;
    const small = benchmarkPopulation(100, { ticks });
    const large = benchmarkPopulation(1000, { ticks });

    const expected = (population: number) =>
      Math.floor(ticks / DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks + 1) * population;
    expect(small.evaluations).toBeGreaterThan(0);
    expect(large.evaluations).toBeGreaterThan(small.evaluations * 8);
    expect(large.evaluations).toBeLessThanOrEqual(expected(1000));

    for (const bench of [small, large]) {
      expect(Number.isFinite(bench.latency.medianMs)).toBe(true);
      expect(bench.latency.p95Ms).toBeGreaterThanOrEqual(bench.latency.medianMs);
      expect(bench.latency.maxMs).toBeGreaterThanOrEqual(bench.latency.p95Ms);
      expect(bench.latency.medianMs).toBeLessThan(5);
      // Estimated CPU for one in-game day of the whole population.
      // 2400 staggered evaluations for 1000 characters at ~0.2ms each is
      // well inside a low-frequency Life Director budget.
      expect(bench.cpuMsPerGameDay).toBeLessThan(SIMULATION_POLICY.ticksPerDay * 25);
    }

    // Bounded candidates mean per-decision cost must not grow with population.
    expect(large.latency.medianMs).toBeLessThan(small.latency.medianMs * 10 + 0.5);
  });
});
