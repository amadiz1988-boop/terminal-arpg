import { describe, expect, it } from 'vitest';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import {
  createClock,
  FakePersistentAgentPort,
  rejectionReason,
  makeContext,
  makeIntent,
  testCatalog,
  unsafeSafety,
} from './support/harness';

function build() {
  const clock = createClock();
  const port = new FakePersistentAgentPort();
  const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
  return { clock, port, adapter };
}

describe('AC3 Part D �?safety override', () => {
  it('refuses a new intent while survival is unsafe and reports SAFETY_OVERRIDE', () => {
    const { port, adapter } = build();
    const outcome = adapter.submit(
      makeIntent({ intentId: 'unsafe' }),
      makeContext({ safety: unsafeSafety() }),
    );
    expect(outcome.admitted).toBe(false);
    expect(rejectionReason(outcome)).toBe('SAFETY_OVERRIDE');
    expect(adapter.lifecycleOf('unsafe')?.state).toBe('INTERRUPTED');
    expect(port.dispatched).toHaveLength(0);
  });

  it('lets RETURN_TOWN through at low HP because it is the survival action', () => {
    const { adapter } = build();
    const outcome = adapter.submit(
      makeIntent({ intentId: 'return', intentType: 'RETURN_TOWN', logicalDestination: 'town:prontera' }),
      makeContext({
        safety: unsafeSafety({ survivalEmergency: false, supplyOk: true, hpRatio: 0.1 }),
      }),
    );
    expect(outcome.admitted).toBe(true);
  });

  it('interrupts an in-flight intent when survival becomes unsafe', async () => {
    const { clock, port, adapter } = build();
    adapter.submit(makeIntent({ intentId: 'inflight' }), makeContext());
    await adapter.drain(clock.nowMs());

    const result = await adapter.interruptForSafety('char-1', 'SUPPLY_FAILURE');
    expect(result.interrupted).toBe(true);
    expect(result.reasonCode).toBe('SAFETY_OVERRIDE');
    expect(adapter.lifecycleOf('inflight')?.state).toBe('INTERRUPTED');
    // Best-effort cancel was sent to PA; the decision itself is untouched.
    expect(port.dispatched.some((command) => command.action === 'cancel_task')).toBe(true);
  });

  it('maps a PA safety interruption to INTERRUPTED/SAFETY_OVERRIDE', async () => {
    const { clock, port, adapter } = build();
    adapter.submit(makeIntent({ intentId: 'pa-safety' }), makeContext());
    await adapter.drain(clock.nowMs());
    port.interrupt('pa-safety#step0', 'SAFETY_OVERRIDE');
    const report = await adapter.reconcile(clock.nowMs());
    expect(report.interrupted).toBe(1);
    expect(adapter.lifecycleOf('pa-safety')?.state).toBe('INTERRUPTED');
    expect(adapter.lifecycleOf('pa-safety')?.reasonCode).toBe('SAFETY_OVERRIDE');
  });
});
