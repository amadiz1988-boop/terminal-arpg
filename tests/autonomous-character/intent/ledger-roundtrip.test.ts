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

describe('AC3 Part I — REAL PA fact -> Event Ledger -> AC2 reducer', () => {
  it('records COMBAT_SUCCESS from an authoritative MONSTER_KILL and mutates AC2 state', async () => {
    const { clock, port, adapter, roundTrip } = build();
    adapter.submit(makeIntent({ intentId: 'farm-rt' }), makeContext());
    await adapter.drain(clock.nowMs());

    // The map-server writes a real kill fact into its own ledger.
    port.addFact({ eventType: 'MONSTER_KILL', sequence: 1, map: 'prt_fild08' });
    port.complete('farm-rt#step0');
    await adapter.reconcile(clock.nowMs());

    const ref = adapter.eventLedgerRef('farm-rt');
    expect(ref).toBeDefined();
    expect(roundTrip.ledger.has(ref as string)).toBe(true);
    expect(roundTrip.ledger.all().some((event) => event.eventType === 'COMBAT_SUCCESS')).toBe(true);
    expect(roundTrip.reducedEventIds.length).toBeGreaterThan(0);
    expect(roundTrip.store.getHabits('char-1').SOLO_FARM).toBe(1);
    expect(adapter.observationOf('farm-rt')?.eventLedgerRef).toBe(ref);
  });

  it('records MAP_VISITED from an authoritative MAP_CHANGED', async () => {
    const { clock, port, adapter, roundTrip } = build();
    adapter.submit(
      makeIntent({
        intentId: 'town-rt',
        intentType: 'RETURN_TOWN',
        logicalDestination: 'town:prontera',
      }),
      makeContext(),
    );
    await adapter.drain(clock.nowMs());
    port.addFact({ eventType: 'MAP_CHANGED', sequence: 1, map: 'prontera' });
    port.complete('town-rt#step0', { world: { map: 'prontera' } });
    await adapter.reconcile(clock.nowMs());
    expect(roundTrip.ledger.all().some((event) => event.eventType === 'MAP_VISITED')).toBe(true);
  });

  it('never invents a world fact from a completed command alone', async () => {
    const { clock, port, adapter, roundTrip } = build();
    adapter.submit(makeIntent({ intentId: 'no-fact' }), makeContext());
    await adapter.drain(clock.nowMs());
    port.complete('no-fact#step0');
    await adapter.reconcile(clock.nowMs());

    expect(adapter.lifecycleOf('no-fact')?.state).toBe('COMPLETED');
    expect(roundTrip.ledger.size).toBe(0);
    expect(adapter.eventLedgerRef('no-fact')).toBeUndefined();
  });

  it('does not fabricate a failure fact from a PA command rejection', async () => {
    const { clock, port, adapter, roundTrip } = build();
    adapter.submit(makeIntent({ intentId: 'fail-rt' }), makeContext());
    await adapter.drain(clock.nowMs());
    port.fail('fail-rt#step0', 'PA_COMMAND_FAILED', 'invalid_transition');
    await adapter.reconcile(clock.nowMs());
    expect(adapter.lifecycleOf('fail-rt')?.state).toBe('FAILED');
    expect(roundTrip.ledger.size).toBe(0);
  });

  it('skips PA facts without an AC2 equivalent instead of coercing them', async () => {
    const { clock, port, adapter, roundTrip } = build();
    adapter.submit(makeIntent({ intentId: 'skip' }), makeContext());
    await adapter.drain(clock.nowMs());
    port.addFact({ eventType: 'LOOT_ACQUIRED', sequence: 1 });
    port.addFact({ eventType: 'SESSION_STARTED', sequence: 2 });
    await adapter.collectFacts('char-1');
    expect(roundTrip.ledger.size).toBe(0);
  });

  it('is idempotent across repeated fact collection', async () => {
    const { clock, port, adapter, roundTrip } = build();
    adapter.submit(makeIntent({ intentId: 'idem' }), makeContext());
    await adapter.drain(clock.nowMs());
    port.addFact({ eventType: 'MONSTER_KILL', sequence: 7 });
    await adapter.collectFacts('char-1');
    await adapter.collectFacts('char-1');
    expect(roundTrip.ledger.size).toBe(1);
  });
});
