import { describe, expect, it } from 'vitest';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import { formatIntentObservation } from '../../../game/autonomous-character/intent/observability';
import {
  createClock,
  createLedgerRoundTrip,
  FakePersistentAgentPort,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

describe('AC3 Part J — player observability projection', () => {
  it('exposes current intent, execution state, reason, trace and ledger refs', async () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const roundTrip = createLedgerRoundTrip('char-1');
    const adapter = new LifeIntentAdapter({
      port,
      catalog: testCatalog(),
      factSink: roundTrip.sink,
      nowIso: clock.nowIso,
    });

    adapter.submit(makeIntent({ intentId: 'obs' }), makeContext());
    const queued = adapter.observationOf('obs');
    expect(queued?.lifecycle).toBe('ACCEPTED');
    expect(queued?.executionState).toBe('QUEUED');
    expect(queued?.decisionTraceRef).toBe('trace:obs');
    expect(queued?.logicalDestination).toBe('zone:poring');
    expect(queued?.intentVersion).toBe(1);

    await adapter.drain(clock.nowMs());
    const executing = adapter.observationOf('obs');
    expect(executing?.executionState).toBe('DISPATCHED');
    expect(executing?.reasonCode).toBe('EXECUTION_STARTED');

    port.addFact({ eventType: 'MONSTER_KILL', sequence: 1, map: 'prt_fild08' });
    port.complete('obs#step0');
    await adapter.reconcile(clock.nowMs());
    const done = adapter.observationOf('obs');
    expect(done?.lifecycle).toBe('COMPLETED');
    expect(done?.reasonCode).toBe('PA_COMMAND_COMPLETED');
    expect(done?.eventLedgerRef).toBeDefined();

    const text = formatIntentObservation(done as never);
    expect(text).toContain('trace=trace:obs');
    expect(text).toContain('ledger=');
  });

  it('contains no narrative field, only structured refs', () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
    adapter.submit(makeIntent({ intentId: 'obs2' }), makeContext());
    const observation = adapter.observationOf('obs2') as unknown as Record<string, unknown>;
    expect(Object.keys(observation)).not.toContain('narrative');
    expect(Object.keys(observation)).not.toContain('story');
    expect(observation.decisionTraceRef).toBe('trace:obs2');
  });
});
