import {nativeTestRelay} from './g211-notify-fixtures.mjs';
import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211: the state push must reach the browser in under 1 s. Budget (Web side): hub delta = Native's own
// coalescing (300 ms) + a few ms of hops; command-result wake = wakeLoadIntervalMs + one /api/state load + hops.
import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { setImmediate as nextTurn } from 'node:timers/promises';
import * as latency from './g211-latency-harness.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createLatencyRig, measure, sleep } from './g211-latency-harness.mjs';

const LOAD_MS = 300; // a heavy /api/state build
const NATIVE_COALESCE_MS = 300;
// CPU progress owns the normal bound: at most 14 improvements above 0.85, each extending 120 s.
// The 1 h framework cap is only a last resort for stuck listen/bind/close, beyond that finite wait.
// Individual frame arrivals retain their existing 5 s waitFor bound.

test('end-to-end budget < 1 s: hub delta and command-result wake reach the browser within the computed budget', { timeout: 3_600_000 }, async () => {
  const after = await measure({ loadMs: LOAD_MS, wakeLoadIntervalMs: 200 });
  console.log('LATENCY after', JSON.stringify(after));
  assert.ok(after.hubToDashboardMs.max < 50, 'hub -> dashboard hop');
  assert.ok(after.hubToBrowserMs.max < 100, 'hub -> browser hop');
  assert.ok(after.browserApplyMs.max < 20, 'browser apply');
  assert.ok(NATIVE_COALESCE_MS + after.hubToBrowserMs.max < 1000, 'hub delta end-to-end including Native coalescing');
  const budget = after.wakeLoadIntervalMs + LOAD_MS + 100;
  assert.ok(after.wakeIdleToBrowserMs.max <= budget, `idle wake ${after.wakeIdleToBrowserMs.max} <= ${budget}`);
  assert.ok(after.wakeBurstToBrowserMs.max <= budget, `burst wake ${after.wakeBurstToBrowserMs.max} <= ${budget}`);
  assert.ok(after.wakeBurstToBrowserMs.max < 1000 && after.wakeIdleToBrowserMs.max < 1000, 'wake end-to-end < 1 s');
});

test('the old 1 s throttle on wake loads exceeds the budget (the measured production cause)', { timeout: 3_600_000 }, async () => {
  const before = await measure({ loadMs: LOAD_MS, wakeLoadIntervalMs: 1000 });
  console.log('LATENCY before', JSON.stringify(before));
  assert.ok(before.wakeBurstToBrowserMs.max >= 1000, `burst wake ${before.wakeBurstToBrowserMs.max}`);
});

test('tracing is off by default and an unsubscribed broker does no work on a wake', async () => {
  let loads = 0;
  const broker = new StateSseBroker({ relay: nativeTestRelay(), loadState: async () => { loads += 1; return { status: 200, body: {} }; } });
  assert.equal(broker.trace, false);
  broker.wake();
  wakeForAction(broker, 7);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(loads, 0);
  assert.equal(broker.timer, null);
  assert.equal(broker.latency.size, 0);
});

test('a wake for one character only reloads that character\'s viewers at the fast interval', async () => {
  const starts = new Map();
  const broker = new StateSseBroker({ relay: nativeTestRelay(),
    heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 50,
    loadState: async (viewer) => { starts.set(viewer.characterId, (starts.get(viewer.characterId) ?? 0) + 1); return { status: 200, body: { character: { charId: viewer.characterId }, n: Math.random() } }; },
    log: () => {},
  });
  const ids = [1, 2, 3, 4, 5];
  const writes = new Map(ids.map((id) => [id, 0]));
  for (const id of ids) {
    const response = { writeHead() {}, end() {}, once() {}, write() { writes.set(id, writes.get(id) + 1); return true; } };
    broker.applySettings({delta: true}); broker.subscribe({ response, accountId: id, characterId: id, optIn: true, token: 'tok-' + id + '-aaaaaa' });
  }
  await sleep(150);
  const before = new Map(starts);
  wakeForAction(broker, 3);
  await sleep(150);
  const loadsOf = (id) => (starts.get(id) ?? 0) - (before.get(id) ?? 0);
  assert.equal(loadsOf(3), 1, 'the woken character reloads inside the fast interval');
  for (const id of [1, 2, 4, 5]) assert.equal(loadsOf(id), 0, `character ${id} keeps the normal interval`);
  // A bare (identity-free) wake reaches only the character with an expectWake hint.
  await sleep(1100);
  const mark = new Map(starts);
  const since = (id) => (starts.get(id) ?? 0) - (mark.get(id) ?? 0);
  broker.expectWake(5);
  broker.wake();
  await sleep(150);
  assert.equal(since(5), 1);
  for (const id of [1, 2, 3, 4]) assert.equal(since(id), 0, `character ${id} has no hint and is not reloaded`);
  for (const viewer of [...broker.viewers]) broker.close(viewer);
});

test('identified wake end to end (characterId, no expectWake) reaches the browser in < 1 s', { timeout: 3_600_000 }, async () => {
  const { idle, burst } = await latency.withValidLatencySample(async () => {
    const rig = await createLatencyRig({ loadMs: 300, wakeLoadIntervalMs: 200 });
    try {
      const idle = [], burst = [];
      for (let i = 0; i < 3; i += 1) { await sleep(1050); idle.push(await rig.wake({ hint: false, characterId: 7 })); }
      for (let i = 0; i < 3; i += 1) {
        await sleep(1050);
        const first = rig.wake({ hint: false, characterId: 7 });
        await sleep(100);
        burst.push(await rig.wake({ hint: false, characterId: 7 }));
        await first;
      }
      return { idle, burst };
    } finally { await rig.close(); }
  });
  console.log('LATENCY identified', JSON.stringify({ idle, burst }));
  assert.ok(Math.max(...idle, ...burst) < 1000, `identified wake ${Math.max(...idle, ...burst)}`);
});

// Control-plane tests use the public sampling wrapper; the end-to-end tests above keep real CPU/network.
for (const scenario of ['quiet', 'boundary', 'admission recovers', 'late busy', 'busy improves', 'exact progress', 'busy stalls', 'path error', 'CPU unavailable', 'measurement CPU unavailable', 'path and CPU error']) {
  test(`CPU sample validity: ${scenario}`, { timeout: 10_000 }, async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
    const start = Date.now();
    let previous = start, idle = 0, runs = 0;
    const cpuMock = t.mock.method(os, 'cpus', () => {
      if (scenario === 'CPU unavailable' || (runs > 0 && ['measurement CPU unavailable', 'path and CPU error'].includes(scenario))) return [];
      const elapsed = Date.now() - start;
      const cpu = scenario === 'boundary' ? 0.85
        : scenario === 'exact progress' && elapsed < 180_000 ? (elapsed < 110_000 ? 0.94 : 0.93)
        : scenario === 'busy stalls' ? 0.95
        : scenario === 'busy improves' && elapsed < 180_000 ? 0.99 - Math.floor(elapsed / 60_000) * 0.02
        : scenario === 'admission recovers' && elapsed < 2000 ? 0.95
        : scenario === 'late busy' && runs === 1 && elapsed < 2000 ? 0.95 : 0.1;
      idle += (Date.now() - previous) * (1 - cpu);
      previous = Date.now();
      return [{ times: { idle, user: Date.now() - start - idle, sys: 0, nice: 0, irq: 0 } }];
    });
    syncBuiltinESMExports();
    let settled = false, result, failure;
    try {
      const pending = Promise.resolve().then(() => latency.withValidLatencySample(async () => {
        runs += 1;
        await sleep(scenario.includes('CPU error') || scenario === 'measurement CPU unavailable' ? 1200 : 200);
        if (scenario === 'path error' || scenario === 'path and CPU error') throw new Error('transport broken');
        return { value: runs };
      })).then((value) => { result = value; }, (error) => { failure = error; }).finally(() => { settled = true; });
      for (let i = 0; !settled && i < 1500; i += 1) {
        t.mock.timers.tick(200);
        await nextTurn();
      }
      assert.ok(settled, 'sampling must finish on recovery or a no-progress outcome');
      await pending;
      if (scenario === 'busy stalls') {
        assert.equal(runs, 0, 'busy admission never measures');
        assert.equal(failure?.code, 'LATENCY_INCONCLUSIVE');
        assert.match(failure.message, /INCONCLUSIVE.*主機持續忙碌/);
        assert.ok(failure.cpuCurve.samples.length > 0);
        assert.ok(failure.cpuCurve.samples.length <= 600);
        assert.ok(Date.now() - start >= 120_000);
      } else if (scenario === 'path error' || scenario === 'path and CPU error') {
        assert.equal(failure?.message, 'transport broken');
        assert.equal(runs, 1, 'path failures are never retried');
      } else if (scenario === 'CPU unavailable' || scenario === 'measurement CPU unavailable') {
        assert.equal(failure?.code, 'LATENCY_CPU_UNAVAILABLE');
        assert.equal(runs, scenario === 'CPU unavailable' ? 0 : 1);
      } else {
        assert.ifError(failure);
        assert.equal(runs, scenario === 'late busy' ? 2 : 1);
        assert.equal(result.value, runs, 'discarded sample cannot escape');
        assert.ok(result.preflightCpu.cpu <= 0.85);
        assert.ok(result.hostCpu.max <= 0.85);
        if (scenario === 'admission recovers') assert.ok(Date.now() - start >= 2000);
        if (scenario === 'busy improves' || scenario === 'exact progress') assert.ok(Date.now() - start >= 180_000, 'CPU progress outlives fixed deadlines');
        if (scenario === 'boundary') assert.equal(result.hostCpu.max, 0.85);
      }
    } finally {
      cpuMock.mock.restore();
      syncBuiltinESMExports();
      t.mock.timers.reset();
    }
  });
}
