import { describe, expect, it } from 'vitest';
import { AFFECT_BENCHMARK_SIZES, runAffectBenchmark } from '../../../game/autonomous-character/sim/affect-benchmark';

describe('AC2A Part R — reducer/appraisal benchmark', () => {
  const samples = runAffectBenchmark(AFFECT_BENCHMARK_SIZES);

  it('measures 100/500/1000/5000 with finite median/p95/max', () => {
    expect(samples.map((s) => s.population)).toEqual([...AFFECT_BENCHMARK_SIZES]);
    for (const sample of samples) {
      expect(sample.appraiseMedianMs).toBeGreaterThanOrEqual(0);
      expect(sample.reduceMedianMs).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(sample.appraiseP95Ms)).toBe(true);
      expect(Number.isFinite(sample.reduceP95Ms)).toBe(true);
      expect(Number.isFinite(sample.appraiseMaxMs)).toBe(true);
      expect(Number.isFinite(sample.reduceMaxMs)).toBe(true);
      expect(sample.writesPerEvent).toBeGreaterThan(0);
      expect(sample.events).toBe(sample.population);
    }
  });

  it('does not exhibit O(N^2) growth in per-event cost', () => {
    const small = samples[0];
    const large = samples[samples.length - 1];
    expect(large.reduceP95Ms).toBeLessThanOrEqual(Math.max(0.5, small.reduceP95Ms * 8));
  });

  it('reports bounded per-event persistence write pressure', () => {
    for (const sample of samples) {
      expect(sample.writesPerEvent).toBeLessThanOrEqual(4);
      expect(sample.projectedWritesPerCharacterPerDay).toBeLessThanOrEqual(200);
    }
  });
});