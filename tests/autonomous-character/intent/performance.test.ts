import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EXECUTION_LOAD_MODEL,
  estimateExecutionLoad,
  QUEUE_SCALE_POPULATIONS,
  runAdapterBenchmark,
  runQueueScaleReport,
  summarizeLatency,
} from '../../../game/autonomous-character/sim/intent-benchmark';

describe('AC3 Part K — adapter overhead benchmark', () => {
  it('summarizes latency deterministically', () => {
    const summary = summarizeLatency([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(summary.medianMs).toBe(6);
    expect(summary.maxMs).toBe(10);
    expect(summary.p95Ms).toBe(10);
  });

  it('measures submit/drain/reconcile overhead separately from decisions', async () => {
    const result = await runAdapterBenchmark({ samples: 200 });
    for (const summary of [result.submit, result.drain, result.reconcile]) {
      expect(summary.samples).toBe(200);
      expect(Number.isFinite(summary.medianMs)).toBe(true);
      expect(Number.isFinite(summary.p95Ms)).toBe(true);
      expect(Number.isFinite(summary.maxMs)).toBe(true);
      expect(summary.maxMs).toBeGreaterThanOrEqual(summary.medianMs);
    }
  });

  it('keeps adapter overhead bounded well under a map-server tick', async () => {
    const result = await runAdapterBenchmark({ samples: 500 });
    // A map-server tick is 1000ms; adapter overhead must be orders of magnitude
    // smaller. This bound is intentionally loose to avoid CI flakiness.
    expect(result.submit.p95Ms).toBeLessThan(5);
    expect(result.drain.p95Ms).toBeLessThan(5);
  });
});

describe('AC3 Part K — queue scale estimate', () => {
  it('reports 100/500/1000/5000 and grows monotonically', () => {
    const report = runQueueScaleReport();
    expect(report.estimates.map((estimate) => estimate.population)).toEqual([
      ...QUEUE_SCALE_POPULATIONS,
    ]);
    for (let index = 1; index < report.estimates.length; index += 1) {
      expect(report.estimates[index].concurrentActiveIntents).toBeGreaterThanOrEqual(
        report.estimates[index - 1].concurrentActiveIntents,
      );
    }
  });

  it('never claims more active intents than characters', () => {
    for (const population of QUEUE_SCALE_POPULATIONS) {
      const estimate = estimateExecutionLoad(population);
      expect(estimate.concurrentActiveIntents).toBeLessThanOrEqual(population);
      expect(estimate.queuedIntents).toBeLessThanOrEqual(DEFAULT_EXECUTION_LOAD_MODEL.queueCapacity);
    }
  });

  it('separates execution load from decision load with an explicit saturation flag', () => {
    const saturating = estimateExecutionLoad(5000);
    expect(saturating.saturated).toBe(true);
    const light = estimateExecutionLoad(100);
    expect(light.saturated).toBe(false);
    expect(light.dispatchPerSecond).toBeLessThanOrEqual(
      DEFAULT_EXECUTION_LOAD_MODEL.maxDispatchPerDrain /
        DEFAULT_EXECUTION_LOAD_MODEL.schedulerPassSeconds,
    );
  });
});
