import { describe, expect, it } from 'vitest';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import {
  createClock,
  createLedgerRoundTrip,
  FakePersistentAgentPort,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

function build() {
  const clock = createClock();
  const port = new FakePersistentAgentPort();
  const roundTrip = createLedgerRoundTrip('char-1');
  const adapter = new LifeIntentAdapter({
    port,
    catalog: testCatalog(),
    factSink: roundTrip.sink,
    nowIso: clock.nowIso,
  });
  return { clock, port, adapter, roundTrip };
}

describe('AC3 — standing SOLO_FARM directive', () => {
  it('stays EXECUTING for the declared duration, then stops and completes', async () => {
    const { clock, port, adapter } = build();
    const intent = makeIntent({
      intentId: 'stand',
      goalConstraints: { maxDurationMs: 20_000 },
    });
    adapter.submit(intent, makeContext({ nowMs: clock.nowMs(), nowIso: clock.nowIso() }));
    await adapter.drain(clock.nowMs());
    expect(adapter.lifecycleOf('stand')?.state).toBe('EXECUTING');

    // PA confirms the directive immediately; that is NOT completion.
    port.complete('stand#step0');
    await adapter.reconcile(clock.nowMs() + 1_000);
    expect(adapter.lifecycleOf('stand')?.state).toBe('EXECUTING');

    // Real combat facts arrive while the directive is held.
    port.addFact({ eventType: 'MONSTER_KILL', sequence: 1, map: 'prt_fild08' });
    await adapter.reconcile(clock.nowMs() + 5_000);
    expect(adapter.eventLedgerRef('stand')).toBeDefined();

    // Hold window elapses -> adapter stops the directive and reports COMPLETED.
    await adapter.reconcile(clock.nowMs() + 20_001);
    expect(adapter.lifecycleOf('stand')?.state).toBe('COMPLETED');
    expect(port.dispatched.some((command) => command.action === 'stop')).toBe(true);
  });

  it('completes immediately when no duration is declared (admission semantics)', async () => {
    const { clock, port, adapter } = build();
    adapter.submit(makeIntent({ intentId: 'adhoc' }), makeContext());
    await adapter.drain(clock.nowMs());
    port.complete('adhoc#step0');
    await adapter.reconcile(clock.nowMs());
    expect(adapter.lifecycleOf('adhoc')?.state).toBe('COMPLETED');
  });

  it('fails the standing directive if PA rejects the start_farm directive', async () => {
    const { clock, port, adapter } = build();
    adapter.submit(
      makeIntent({ intentId: 'rej', goalConstraints: { maxDurationMs: 20_000 } }),
      makeContext({ nowMs: clock.nowMs(), nowIso: clock.nowIso() }),
    );
    await adapter.drain(clock.nowMs());
    port.fail('rej#step0', 'PA_COMMAND_FAILED', 'farm_map_not_allowed');
    await adapter.reconcile(clock.nowMs() + 1_000);
    expect(adapter.lifecycleOf('rej')?.state).toBe('FAILED');
  });
});
