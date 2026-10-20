import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { nativeTestRelay, wakeForAction } from './g211-notify-fixtures.mjs';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const result = viewer => ({ status: 200, body: { character: { charId: viewer.characterId }, running: false } });
function harness(t, loadState, options = {}) {
  const broker = new StateSseBroker({ relay: nativeTestRelay(), loadState, minimumLoadIntervalMs: 0,
    heartbeatMs: 600_000, changeCheckMs: 600_000, loadTimeoutMs: 20, maximumFailures: 1000,
    maximumConcurrentLoads: 8, maximumConcurrentWakeLoads: 8, log() {}, ...options });
  broker.applySettings({ delta: true });
  t.after(() => { for (const viewer of [...broker.viewers]) broker.close(viewer); });
  const add = (id, ordinary = false) => {
    const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {},
      write(frame) { this.writes.push(frame); return true; }, end() { this.writableEnded = true; } });
    assert.equal(broker.subscribe({ response, request: { headers: {}, url: '/api/state-stream?delta=1' },
      accountId: id, characterId: id, optIn: true, token: `token-${id}` }), true);
    const viewer = [...broker.byCharacter.get(id)][0];
    if (ordinary) { viewer.wantFull = 'connect'; viewer.fullId = null; }
    return viewer;
  };
  return { broker, add };
}

for (const ordinary of [false, true]) {
  const path = ordinary ? 'recompute (P05)' : 'runWakeRead';
  test(`${path}: deadline aborts the real load and discards its late body`, { timeout: 2000 }, async t => {
    const aborted = deferred(), release = deferred();
    let signal;
    const { broker, add } = harness(t, async (viewer, options = {}) => {
      signal = options.signal;
      signal?.addEventListener('abort', () => aborted.resolve(), { once: true });
      await release.promise;
      return result(viewer);
    });
    const viewer = add(7, ordinary);
    const baseline = viewer.body;
    wakeForAction(broker, 7);
    // A bounded observation deadline fails on old code instead of hanging the suite.
    await Promise.race([aborted.promise, new Promise(resolve => setTimeout(resolve, 80))]);
    try {
      assert.ok(signal instanceof AbortSignal, 'loadState must receive an AbortSignal');
      assert.equal(signal.aborted, true, 'deadline cancels underlying work');
      assert.equal(broker.activeLoads + broker.activeWakeLoads, 1, 'uncancellable work retains its slot');
    } finally { release.resolve(); await turn(); }
    assert.equal(viewer.body, baseline, 'late timed-out state must not be installed');
    assert.equal(broker.activeLoads + broker.activeWakeLoads, 0);
  });

  test(`${path}: repeated action waves cannot exceed 8 real in-flight loads`, { timeout: 3000 }, async t => {
    const release = deferred();
    let active = 0, peak = 0, calls = 0;
    const { broker, add } = harness(t, async viewer => {
      calls++; active++; peak = Math.max(peak, active);
      await release.promise;
      active--;
      return result(viewer);
    });
    for (let id = 1; id <= 40; id++) add(id, ordinary);
    try {
      for (let wave = 0; wave < 4; wave++) {
        for (let id = 1; id <= 40; id++) wakeForAction(broker, id);
        await new Promise(resolve => setTimeout(resolve, 35));
      }
      console.log(JSON.stringify({ path, viewers: 40, waves: 4, calls, peak,
        activeCounter: broker.activeLoads + broker.activeWakeLoads, timeouts: broker.metrics.timeouts }));
      assert.equal(calls, 8, 'timeout must not admit replacements for still-running work');
      assert.equal(peak, 8);
      assert.equal(broker.activeLoads + broker.activeWakeLoads, active);
      assert.ok(broker.pendingLoads.size + broker.wakeQueue.size <= 40, 'queue bounded by admitted viewers');
    } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); release.resolve(); await turn(); }
    assert.equal(active, 0);
  });
}

test('wake and ordinary paths share one hard total cap and queued work drains', { timeout: 2000 }, async t => {
  const release = deferred(); let active = 0, peak = 0, calls = 0;
  const { broker, add } = harness(t, async viewer => {
    calls++; active++; peak = Math.max(peak, active);
    await release.promise; active--; return result(viewer);
  }, { loadTimeoutMs: 1000 });
  for (let id = 1; id <= 20; id++) { add(id, id % 2 === 0); wakeForAction(broker, id); }
  try { assert.equal(active, 8, 'independent pools must not double the hard cap'); }
  finally { release.resolve(); await turn(); }
  assert.equal(calls, 20, 'queued explicit reads finish without timer polling');
  assert.equal(peak, 8);
  assert.equal(broker.pendingLoads.size + broker.wakeQueue.size, 0);
});
