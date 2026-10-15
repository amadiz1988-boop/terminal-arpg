// G8L-211: the state push must reach the browser in under 1 s. Budget (Web side): hub delta = Native's own
// coalescing (300 ms) + a few ms of hops; command-result wake = wakeLoadIntervalMs + one /api/state load + hops.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { measure } from './g211-latency-harness.mjs';

const LOAD_MS = 300; // a heavy /api/state build
const NATIVE_COALESCE_MS = 300;

test('end-to-end budget < 1 s: hub delta and command-result wake reach the browser within the computed budget', { timeout: 60_000 }, async () => {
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

test('the old 1 s throttle on wake loads exceeds the budget (the measured production cause)', { timeout: 60_000 }, async () => {
  const before = await measure({ loadMs: LOAD_MS, wakeLoadIntervalMs: 1000 });
  console.log('LATENCY before', JSON.stringify(before));
  assert.ok(before.wakeBurstToBrowserMs.max >= 1000, `burst wake ${before.wakeBurstToBrowserMs.max}`);
});

test('tracing is off by default and an unsubscribed broker does no work on a wake', async () => {
  let loads = 0;
  const broker = new StateSseBroker({ loadState: async () => { loads += 1; return { status: 200, body: {} }; } });
  assert.equal(broker.trace, false);
  broker.wake();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(loads, 0);
  assert.equal(broker.timer, null);
  assert.equal(broker.latency.size, 0);
});
