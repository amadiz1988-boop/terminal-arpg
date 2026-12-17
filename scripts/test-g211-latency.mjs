import {nativeTestRelay} from './g211-notify-fixtures.mjs';
// G8L-211: verify scheduling budgets with virtual time, independently of host CPU/OS scheduling.
// Native coalescing is a simulated input; real-world latency belongs to g211-measure.
// PK-W4: the wake read (/api/state load after a result wake, its throttle and hint) is retired; a result reaches the browser only
// as Native's command frame, measured here end to end.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { measure, withVirtualLatencyTime } from './g211-latency-harness.mjs';

const NATIVE_COALESCE_MS = 300;

test('end-to-end budget < 1 s: hub delta and Native command frame reach the browser within the computed budget', { timeout: 60_000 }, async () => {
  const after = await measure();
  console.log('LATENCY after (virtual ms)', JSON.stringify(after));
  assert.ok(after.hubToDashboardMs.max < 50, 'hub -> dashboard hop');
  assert.ok(after.hubToBrowserMs.max < 100, 'hub -> browser hop');
  assert.ok(after.browserApplyMs.max < 20, 'browser apply');
  assert.ok(NATIVE_COALESCE_MS + after.hubToBrowserMs.max < 1000, 'hub delta end-to-end including Native coalescing');
  assert.equal(after.commandToBrowserMs.n, 6, 'every result frame arrives, none coalesced away');
  assert.ok(after.commandToBrowserMs.max < 100, `command frame hub -> browser ${after.commandToBrowserMs.max}`);
  assert.ok(NATIVE_COALESCE_MS + after.commandToBrowserMs.max < 1000, 'command result end-to-end < 1 s');
});

test('tracing is off by default and an unsubscribed broker starts no timer', { timeout: 60_000 }, async () => {
  await withVirtualLatencyTime(async (clock) => {
    const broker = new StateSseBroker({ relay: nativeTestRelay() });
    assert.equal(broker.trace, false);
    await clock.advance(20);
    assert.equal(broker.timer, null);
    assert.equal(broker.latency.size, 0);
  });
});
