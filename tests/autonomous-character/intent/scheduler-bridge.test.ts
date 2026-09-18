import { describe, expect, it } from 'vitest';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { LifeDirectorScheduler } from '../../../game/autonomous-character/persistence/scheduler';
import { LifeIntentAdapter } from '../../../game/autonomous-character/intent/adapter';
import { SchedulerIntentBridge } from '../../../game/autonomous-character/intent/scheduler-bridge';
import type { LifeIntent } from '../../../game/autonomous-character/intent/contract';
import {
  BASE_MS,
  createClock,
  FakePersistentAgentPort,
  makeContext,
  makeIntent,
  testCatalog,
} from './support/harness';

describe('AC3 Part G �?AC2 scheduler bridge', () => {
  it('consumes a bounded due batch asynchronously', () => {
    const clock = createClock(BASE_MS);
    const store = new LifeStateStore();
    const scheduler = new LifeDirectorScheduler(store, { policy: { normalCadenceSeconds: 30 } });
    const characters = ['char-a', 'char-b', 'char-c'];
    for (const characterId of characters) scheduler.enroll(characterId, 0, 30);

    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });

    const produced = new Map<string, LifeIntent>();
    const bridge = new SchedulerIntentBridge({
      scheduler,
      adapter,
      producer: {
        produce: (characterId) => {
          const intent = makeIntent({
            intentId: `from-${characterId}`,
            characterId,
            priority: 1,
          });
          produced.set(characterId, intent);
          return intent;
        },
      },
      contextFor: (_characterId) => makeContext(),
      maxPerPass: 2,
    });

    const report = bridge.consumeDue(BASE_MS + 120_000, clock.nowIso());
    expect(report.due).toBe(2);
    expect(report.admitted).toBe(2);
    expect(produced.size).toBe(2);
    expect(adapter.activeCount()).toBe(2);
  });

  it('does not produce when nothing is due', () => {
    const clock = createClock(BASE_MS);
    const store = new LifeStateStore();
    const scheduler = new LifeDirectorScheduler(store);
    scheduler.enroll('char-a', BASE_MS, 30);
    const port = new FakePersistentAgentPort();
    const adapter = new LifeIntentAdapter({ port, catalog: testCatalog(), nowIso: clock.nowIso });
    let calls = 0;
    const bridge = new SchedulerIntentBridge({
      scheduler,
      adapter,
      producer: {
        produce: () => {
          calls += 1;
          return null;
        },
      },
      contextFor: () => makeContext(),
    });
    const report = bridge.consumeDue(BASE_MS - 1, clock.nowIso());
    expect(report.due).toBe(0);
    expect(calls).toBe(0);
  });
});
