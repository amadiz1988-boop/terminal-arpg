import { describe, expect, it } from 'vitest';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import {
  createClock,
  FakePersistentAgentPort,
  rejectionReason,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

describe('AC3 Part F �?failure isolation', () => {
  it('turns PA unavailability into a failed intent, not an exception', async () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    port.mode = 'UNAVAILABLE';
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });

    adapter.submit(makeIntent({ intentId: 'pa-down' }), makeContext());
    const report = await adapter.drain(clock.nowMs());
    expect(report.rejected).toBe(1);
    expect(adapter.lifecycleOf('pa-down')?.state).toBe('FAILED');
    expect(adapter.lifecycleOf('pa-down')?.reasonCode).toBe('PA_UNAVAILABLE');
    expect(adapter.activeCount()).toBe(0);
  });

  it('does not propagate a throwing transport', async () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    port.dispatch = async () => {
      throw new Error('transport exploded');
    };
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
    adapter.submit(makeIntent({ intentId: 'boom' }), makeContext());
    await expect(adapter.drain(clock.nowMs())).resolves.toBeDefined();
    expect(adapter.lifecycleOf('boom')?.reasonCode).toBe('PA_UNAVAILABLE');
  });

  it('stopping the adapter does not cancel an in-flight PA task', async () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
    adapter.submit(makeIntent({ intentId: 'running' }), makeContext());
    await adapter.drain(clock.nowMs());
    expect(port.dispatched).toHaveLength(1);

    adapter.stop();
    // New work is refused...
    const refused = adapter.submit(makeIntent({ intentId: 'refused' }), makeContext());
    expect(refused.admitted).toBe(false);
    expect(rejectionReason(refused)).toBe('ADAPTER_STOPPED');
    // ...but the already-running PA task is untouched: no cancel command.
    expect(port.dispatched.some((command) => command.action === 'cancel_task')).toBe(false);

    // The PA task still completes and reconciles.
    port.complete('running#step0');
    await adapter.reconcile(clock.nowMs());
    expect(adapter.lifecycleOf('running')?.state).toBe('COMPLETED');
  });

  it('drops only queued work when the adapter stops', () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
    adapter.submit(makeIntent({ intentId: 'queued' }), makeContext());
    adapter.stop();
    expect(adapter.lifecycleOf('queued')?.state).toBe('FAILED');
    expect(adapter.lifecycleOf('queued')?.reasonCode).toBe('ADAPTER_STOPPED');
    expect(adapter.activeCount()).toBe(0);
  });

  it('submit is synchronous: no rAthena/Life Director wait on the caller path', () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
    const result = adapter.submit(makeIntent({ intentId: 'sync' }), makeContext());
    expect(result).not.toBeInstanceOf(Promise);
    expect(result.intentId).toBe('sync');
  });
});
