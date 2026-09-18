import { describe, expect, it } from 'vitest';
import { BoundedIntentQueue } from '../../../game/autonomous-character/intent/queue';
import type { QueueEntry } from '../../../game/autonomous-character/intent/queue';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import {
  createClock,
  FakePersistentAgentPort,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

function entry(id: string, priority: number, expiresInMs = 1000, characterId = id): QueueEntry<string> {
  return {
    id,
    characterId,
    priority,
    enqueuedAtMs: 0,
    expiresAtMs: expiresInMs,
    payload: id,
  };
}

describe('AC3 Part G — bounded queue', () => {
  it('expires stale entries and never returns them', () => {
    const queue = new BoundedIntentQueue<string>({ capacity: 8 });
    queue.enqueue(entry('a', 1, 100), 0);
    queue.enqueue(entry('b', 1, 50), 0);
    expect(queue.size).toBe(2);
    expect(queue.dequeueBatch(60).map((item) => item.id)).toEqual(['a']);
    expect(queue.size).toBe(0);
  });

  it('caps a drain pass at maxDispatchPerDrain', () => {
    const queue = new BoundedIntentQueue<string>({ capacity: 16, maxDispatchPerDrain: 2 });
    for (let index = 0; index < 5; index += 1) queue.enqueue(entry(`e${index}`, 1), 0);
    expect(queue.dequeueBatch(0)).toHaveLength(2);
    expect(queue.size).toBe(3);
  });

  it('applies high/low watermark backpressure', () => {
    const queue = new BoundedIntentQueue<string>({
      capacity: 16,
      highWatermark: 2,
      lowWatermark: 1,
      degradedMinPriority: 5,
    });
    queue.enqueue(entry('a', 10), 0);
    queue.enqueue(entry('b', 10), 0);
    queue.enqueue(entry('c', 10), 0);
    expect(queue.tier).toBe(2);
    const rejected = queue.enqueue(entry('d', 0), 0);
    expect(rejected.outcome).toBe('REJECTED_BACKPRESSURE');
  });

  it('evicts the lowest-priority entry when full rather than silently dropping', () => {
    const queue = new BoundedIntentQueue<string>({ capacity: 2 });
    queue.enqueue(entry('low', 1), 0);
    queue.enqueue(entry('mid', 2), 0);
    const result = queue.enqueue(entry('high', 3), 0);
    expect(result.outcome).toBe('EVICTED_BY_PRIORITY');
    expect(queue.has('low')).toBe(false);
    expect(queue.has('high')).toBe(true);
  });
});

describe('AC3 Part G — adapter queue integration', () => {
  it('bounds dispatch per drain pass', async () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({
      port,
      catalog: testCatalog(),
      queuePolicy: { maxDispatchPerDrain: 2 },
      nowIso: clock.nowIso,
    });
    for (let index = 0; index < 5; index += 1) {
      adapter.submit(
        makeIntent({ intentId: `q${index}`, characterId: `char-${index}` }),
        makeContext(),
      );
    }
    const report = await adapter.drain(clock.nowMs());
    expect(report.dispatched).toBe(2);
    expect(adapter.activeCount()).toBe(5);
  });

  it('interrupts a displaced intent when a higher-priority one is admitted', () => {
    const clock = createClock();
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({
      port,
      catalog: testCatalog(),
      queuePolicy: { capacity: 2 },
      nowIso: clock.nowIso,
    });
    adapter.submit(
      makeIntent({ intentId: 'p1', characterId: 'char-a', priority: 1 }),
      makeContext(),
    );
    adapter.submit(
      makeIntent({ intentId: 'p2', characterId: 'char-b', priority: 2 }),
      makeContext(),
    );
    const high = adapter.submit(
      makeIntent({ intentId: 'p3', characterId: 'char-c', priority: 3 }),
      makeContext(),
    );
    expect(high.admitted).toBe(true);
    expect(adapter.lifecycleOf('p1')?.state).toBe('INTERRUPTED');
    expect(adapter.lifecycleOf('p1')?.reasonCode).toBe('QUEUE_BACKPRESSURE');
    expect(adapter.lifecycleOf('p3')?.state).toBe('ACCEPTED');
  });
});
