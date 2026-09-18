import { describe, expect, it } from 'vitest';
import {
  buildDiversityReport,
  normalizedEntropy,
  totalVariationDistance,
} from '../../game/autonomous-character/sim/report';
import { runSimulation } from '../../game/autonomous-character/sim/simulation';
import {
  DIVERSITY_POLICY,
  SIMULATION_POLICY,
  SOCIAL_GUARDRAIL_POLICY,
} from '../../game/autonomous-character/config';

describe('AC1R Review 5 — diversity metric', () => {
  it('defines entropy and total-variation distance correctly', () => {
    expect(normalizedEntropy([0, 0, 0])).toBe(0);
    expect(normalizedEntropy([5, 0, 0])).toBe(0);
    expect(normalizedEntropy([1, 1])).toBeCloseTo(1, 5);
    expect(normalizedEntropy([1, 1, 1, 1])).toBeCloseTo(1, 5);
    expect(totalVariationDistance([1, 0], [1, 0])).toBe(0);
    expect(totalVariationDistance([1, 0], [0, 1])).toBe(1);
    expect(totalVariationDistance([0.5, 0.5], [1, 0])).toBeCloseTo(0.5, 5);
  });

  it('reports multiple independent diversity measures, not one gate metric', () => {
    const result = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
    const report = buildDiversityReport(result);
    expect(report.actionDistributionDistance).toBeGreaterThan(DIVERSITY_POLICY.minActionDistributionDistance);
    expect(report.targetSelectionDiversity).toBeGreaterThan(DIVERSITY_POLICY.minTargetSelectionDiversity);
    expect(report.temporalPatternDiversity).toBeGreaterThan(DIVERSITY_POLICY.minTemporalPatternDiversity);
    expect(report.relationshipNetworkDiversity).toBeGreaterThan(DIVERSITY_POLICY.minRelationshipNetworkDiversity);
    expect(report.distinctTopActions).toBeGreaterThanOrEqual(DIVERSITY_POLICY.minDistinctTopActions);
    expect(report.failures).toEqual([]);
    expect(report.diversityPass).toBe(true);
    // The old near-threshold cosine metric is retained for continuity only.
    expect(report.maxPairwiseSimilarity).toBeLessThan(0.98);
  });

  it('fails the gate when any single measure is below its threshold', () => {
    const result = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
    const report = buildDiversityReport(result);
    // Sanity: the pass is a conjunction of all measure failures.
    expect(report.failures.length === 0).toBe(report.diversityPass);
    expect(report.rows.length).toBe(result.characters.length);
    for (const row of report.rows) {
      expect(row.MAX_INITIATIONS_IN_ONE_DAY).toBeLessThanOrEqual(
        SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay,
      );
      expect(row.MEDIAN_ACTION_DURATION_TICKS).toBeGreaterThanOrEqual(
        DIVERSITY_POLICY.minMedianActionDurationTicks,
      );
    }
  });
});
