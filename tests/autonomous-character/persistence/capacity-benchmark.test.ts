import { describe, expect, it } from 'vitest';
import { runCapacityBenchmark } from '../../../game/autonomous-character/sim/capacity-benchmark';

const report = runCapacityBenchmark([100, 500, 1000, 5000]);

describe('AC2 Part 12 — measured capacity (not just estimates)', () => {
  it('reports both ESTIMATED and MEASURED values for every population', () => {
    expect(report.estimated.map((e) => e.population)).toEqual([100, 500, 1000, 5000]);
    expect(report.measured.map((m) => m.population)).toEqual([100, 500, 1000, 5000]);
  });

  it('measures a real decision latency for each population', () => {
    for (const m of report.measured) {
      expect(m.sampleEvents).toBeGreaterThan(0);
      expect(m.decisionMedianMs).toBeGreaterThanOrEqual(0);
      expect(m.decisionP95Ms).toBeGreaterThanOrEqual(m.decisionMedianMs);
      expect(m.avgStoreWritesPerDecision).toBeGreaterThan(0);
    }
  });

  it('keeps relationship rows O(N*K), never O(N^2)', () => {
    const at5000 = report.measured.find((m) => m.population === 5000)!;
    // 12 bounded neighbors/character, both directions => <= 2 * N * K.
    expect(at5000.relationshipRows).toBeLessThanOrEqual(5000 * 12 * 2);
    expect(at5000.relationshipRows).toBeLessThan(5000 * 5000);
  });

  it('reports ledger rows/day and storage growth at 1000 and 5000', () => {
    const at1000 = report.measured.find((m) => m.population === 1000)!;
    const at5000 = report.measured.find((m) => m.population === 5000)!;
    expect(at1000.ledgerRowsPerDay).toBe(50_000);
    expect(at5000.ledgerRowsPerDay).toBe(250_000);
    expect(at5000.storageGrowthPerDayBytes).toBeGreaterThan(at1000.storageGrowthPerDayBytes);
  });

  it('estimated 1000-character storage is reported separately from measured', () => {
    const estimate1000 = report.estimated.find((e) => e.population === 1000)!;
    expect(estimate1000.decisionsPerSecond).toBeCloseTo(33.3, 1);
    expect(estimate1000.ledgerRowsPerDay).toBe(50_000);
  });
});
