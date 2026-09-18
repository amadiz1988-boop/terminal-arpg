import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import {
  DEFAULT_SCHEDULER_POLICY,
  LifeDirectorScheduler,
} from '../../../game/autonomous-character/persistence/scheduler';

function enrollMany(count: number, nowMs = 0): { store: LifeStateStore; scheduler: LifeDirectorScheduler } {
  const store = new LifeStateStore();
  const scheduler = new LifeDirectorScheduler(store, { staggerSeed: 42 });
  for (let i = 0; i < count; i += 1) scheduler.enroll(`c${i}`, nowMs);
  return { store, scheduler };
}

describe('AC2 Part 10 — scheduler', () => {
  it('staggers enrollment so decisions are not synchronized', () => {
    const { store } = enrollMany(200);
    const offsets = store.scheduleRecords().map((r) => r.nextDecisionAt);
    expect(Math.min(...offsets)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...offsets)).toBeLessThan(DEFAULT_SCHEDULER_POLICY.normalCadenceSeconds * 1000);
    expect(new Set(offsets).size).toBeGreaterThan(1);
  });

  it('bounds each batch and degrades under backpressure', () => {
    const { scheduler } = enrollMany(500);
    const first = scheduler.dueBatch(1_000_000);
    expect(first).toHaveLength(DEFAULT_SCHEDULER_POLICY.maxBatchPerTick);
    expect(scheduler.tier).toBe(2);

    // Draining reduces backlog and eventually relaxes the tier.
    let guard = 0;
    while (scheduler.backlog(1_000_000) > 0 && guard < 50) {
      scheduler.dueBatch(1_000_000);
      guard += 1;
    }
    expect(scheduler.backlog(1_000_000)).toBe(0);
    // One more pass observes the empty backlog and relaxes the tier.
    scheduler.dueBatch(1_000_000);
    expect(scheduler.tier).toBe(0);
  });

  it('pauses and resumes from persisted next_decision_at', () => {
    const { store, scheduler } = enrollMany(5, 0);
    scheduler.pause();
    expect(scheduler.paused).toBe(true);
    expect(scheduler.dueBatch(1_000_000)).toHaveLength(0);

    scheduler.resume();
    expect(scheduler.paused).toBe(false);
    const restored = LifeStateStore.fromJSON(store.toJSON());
    const resumed = new LifeDirectorScheduler(restored, { staggerSeed: 42 });
    expect(resumed.dueBatch(1_000_000).length).toBeGreaterThan(0);
  });

  it('event-triggered reevaluation is bounded and idempotent', () => {
    const { scheduler } = enrollMany(1, 10_000);
    expect(scheduler.triggerEvent('c0', 'ev-1', 10_000)).toBe(true);
    expect(scheduler.triggerEvent('c0', 'ev-1', 10_000)).toBe(false);
    expect(scheduler.triggerEvent('c0', 'ev-2', 10_000)).toBe(true);
  });
});
