import { describe, expect, it } from 'vitest';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import {
  BASE_MS,
  createClock,
  FakePersistentAgentPort,
  rejectionReason,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

function build() {
  const clock = createClock();
  const port = new FakePersistentAgentPort();
  const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
  return { clock, port, adapter };
}

describe('AC3 Part E �?idempotency and stale intents', () => {
  it('never executes the same intent_id twice', async () => {
    const { clock, port, adapter } = build();
    const intent = makeIntent({ intentId: 'once' });
    const first = adapter.submit(intent, makeContext());
    expect(first.admitted).toBe(true);
    await adapter.drain(clock.nowMs());

    const duplicate = adapter.submit(intent, makeContext());
    expect(duplicate.admitted).toBe(false);
    expect(rejectionReason(duplicate)).toBe('DUPLICATE_INTENT');
    await adapter.drain(clock.nowMs());

    expect(port.dispatched).toHaveLength(1);
    expect(adapter.lifecycleOf('once')?.state).toBe('EXECUTING');
  });

  it('rejects an older Life Director generation', () => {
    const { adapter } = build();
    adapter.submit(makeIntent({ intentId: 'newer', generation: 2 }), makeContext());
    const stale = adapter.submit(
      makeIntent({ intentId: 'older', generation: 1 }),
      makeContext(),
    );
    expect(stale.admitted).toBe(false);
    expect(rejectionReason(stale)).toBe('STALE_GENERATION');
  });

  it('rejects an older life-state revision at the same generation', () => {
    const { adapter } = build();
    adapter.submit(
      makeIntent({ intentId: 'rev2', generation: 1, lifeStateRevision: 2 }),
      makeContext(),
    );
    const stale = adapter.submit(
      makeIntent({ intentId: 'rev1', generation: 1, lifeStateRevision: 1 }),
      makeContext(),
    );
    expect(stale.admitted).toBe(false);
    expect(rejectionReason(stale)).toBe('STALE_LIFE_STATE');
  });

  it('supersedes the current intent when a newer generation arrives', () => {
    const { adapter } = build();
    adapter.submit(makeIntent({ intentId: 'old', generation: 1 }), makeContext());
    const next = adapter.submit(
      makeIntent({ intentId: 'new', generation: 2 }),
      makeContext(),
    );
    expect(next.admitted).toBe(true);
    const old = adapter.lifecycleOf('old');
    expect(old?.state).toBe('INTERRUPTED');
    expect(old?.reasonCode).toBe('SUPERSEDED_INTENT');
    expect(adapter.activeIntentId('char-1')).toBe('new');
  });

  it('rejects a same-generation lower-priority intent', () => {
    const { adapter } = build();
    adapter.submit(makeIntent({ intentId: 'winner', priority: 5 }), makeContext());
    const loser = adapter.submit(
      makeIntent({ intentId: 'loser', priority: 1 }),
      makeContext(),
    );
    expect(loser.admitted).toBe(false);
    expect(rejectionReason(loser)).toBe('SUPERSEDED_INTENT');
    expect(adapter.activeIntentId('char-1')).toBe('winner');
  });

  it('expires an already-expired intent without dispatching', () => {
    const { port, adapter } = build();
    const expired = makeIntent({
      intentId: 'expired',
      createdAt: new Date(BASE_MS - 3_600_000).toISOString(),
      expiresAt: new Date(BASE_MS).toISOString(),
    });
    const outcome = adapter.submit(expired, makeContext());
    expect(outcome.admitted).toBe(false);
    expect(rejectionReason(outcome)).toBe('INTENT_EXPIRED');
    expect(adapter.lifecycleOf('expired')?.state).toBe('EXPIRED');
    expect(port.dispatched).toHaveLength(0);
  });
});
