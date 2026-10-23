// G8L-211: completion, not elapsed wall time, proves that deferred result reads drain.
import assert from 'node:assert/strict';
import test from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {nativeTestRelay, wakeForAction} from './g211-notify-fixtures.mjs';

for (const [maximumConcurrentLoads, maximumConcurrentWakeLoads, limit] of [[8, 3, 3], [2, 3, 2]]) {
  test(`M1 completion: shared cap ${maximumConcurrentLoads}, wake cap ${maximumConcurrentWakeLoads} drains all ten explicit results`, async (t) => {
    t.mock.timers.enable({apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000});
    const starts = Array.from({length: 10}, () => Promise.withResolvers());
    const results = Array.from({length: 10}, () => Promise.withResolvers());
    const patches = Array.from({length: 10}, () => Promise.withResolvers());
    const started = [], completed = [], received = [];
    let active = 0, peak = 0;
    const broker = new StateSseBroker({
      relay: nativeTestRelay(), minimumLoadIntervalMs: 0,
      maximumConcurrentLoads, maximumConcurrentWakeLoads,
      refreshMs: 60_000, heartbeatMs: 60_000,
      loadState: async (viewer) => {
        const id = viewer.characterId;
        started.push(id);
        active += 1;
        peak = Math.max(peak, active);
        starts[id - 1].resolve();
        await results[id - 1].promise;
        active -= 1;
        completed.push(id);
        return {status: 200, body: {character: {charId: id}, probe: id}};
      },
    });
    t.after(() => { for (const viewer of [...broker.viewers]) broker.close(viewer); });
    broker.applySettings({delta: true});
    for (let id = 1; id <= 10; id += 1) {
      const response = {
        writeHead() {}, once() {}, end() {},
        write(chunk) {
          if (String(chunk).includes('event: patch\n')) {
            const frame = JSON.parse(String(chunk).split('\n').find(line => line.startsWith('data: ')).slice(6));
            assert.equal(frame.s.probe, id, 'the result reaches its own viewer');
            received.push(id);
            patches[id - 1].resolve();
          }
          return true;
        },
      };
      assert.equal(broker.subscribe({response, accountId: id, characterId: id, optIn: true}), true);
    }
    assert.deepEqual(started, [], 'Native connect never loads state');
    for (let id = 1; id <= 10; id += 1) wakeForAction(broker, id);
    assert.deepEqual(started, Array.from({length: limit}, (_, i) => i + 1));
    assert.equal(broker.wakeQueue.size, 10 - limit);

    // Cross the old 100 + 500 ms assumption with all actual loaders still pending.
    // Advancing time is not permission to start an eleventh read or to lose the tenth.
    t.mock.timers.tick(601);
    assert.equal(active, limit);
    assert.equal(peak, limit);
    assert.deepEqual(completed, []);
    assert.equal(broker.wakeQueue.size, 10 - limit);
    for (let id = 1; id <= 10; id += 1) {
      await starts[id - 1].promise;
      results[id - 1].resolve();
      await patches[id - 1].promise;
      if (id + limit <= 10) {
        await setImmediate();
        assert.equal(started.at(-1), id + limit, 'completion immediately admits the next FIFO waiter');
      }
    }
    // Yield one event-loop turn after the last write so the real broker's finally releases its slot.
    await setImmediate();
    const all = Array.from({length: 10}, (_, i) => i + 1);
    assert.deepEqual(started, all, 'FIFO and exactly one load per explicit action');
    assert.deepEqual(completed, all, 'all ten loaders completed');
    assert.deepEqual(received, all, 'all ten viewers received their results');
    assert.equal(peak, limit, 'both concurrency limits are enforced');
    assert.equal(active, 0);
    assert.equal(broker.activeWakeLoads, 0);
    assert.equal(broker.activeLoads, 0);
    assert.equal(broker.wakeQueue.size, 0);
    assert.equal(broker.pendingLoads.size, 0);
    assert.equal(broker.metrics.wakeReads, 10);
    assert.equal(broker.metrics.timeouts, 0);
    assert.equal(broker.metrics.errors, 0);
  });
}
