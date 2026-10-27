import {nativeTestRelay} from './g211-notify-fixtures.mjs';
import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211: verify scheduling budgets with virtual time, independently of host CPU/OS scheduling.
// Native coalescing and the API load are simulated inputs; real-world latency belongs to g211-measure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createVirtualLatencyRig, measure, withVirtualLatencyTime } from './g211-latency-harness.mjs';

const LOAD_MS = 300; // a heavy /api/state build
const NATIVE_COALESCE_MS = 300;

test('end-to-end budget < 1 s: hub delta and command-result wake reach the browser within the computed budget', { timeout: 60_000 }, async () => {
  const after = await measure({ loadMs: LOAD_MS, wakeLoadIntervalMs: 200 });
  console.log('LATENCY after (virtual ms)', JSON.stringify(after));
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
  console.log('LATENCY before (virtual ms)', JSON.stringify(before));
  assert.ok(before.wakeBurstToBrowserMs.max >= 1000, `burst wake ${before.wakeBurstToBrowserMs.max}`);
});

test('tracing is off by default and an unsubscribed broker does no work on a wake', { timeout: 60_000 }, async () => {
  await withVirtualLatencyTime(async (clock) => {
    let loads = 0;
    const broker = new StateSseBroker({ relay: nativeTestRelay(), loadState: async () => { loads += 1; return { status: 200, body: {} }; } });
    assert.equal(broker.trace, false);
    broker.wake();
    wakeForAction(broker, 7);
    await clock.advance(20);
    assert.equal(loads, 0);
    assert.equal(broker.timer, null);
    assert.equal(broker.latency.size, 0);
  });
});

test('a wake for one character only reloads that character\'s viewers at the fast interval', { timeout: 60_000 }, async () => {
  await withVirtualLatencyTime(async (clock) => {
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
    await clock.advance(150);
    const before = new Map(starts);
    wakeForAction(broker, 3);
    await clock.advance(150);
    const loadsOf = (id) => (starts.get(id) ?? 0) - (before.get(id) ?? 0);
    assert.equal(loadsOf(3), 1, 'the woken character reloads inside the fast interval');
    for (const id of [1, 2, 4, 5]) assert.equal(loadsOf(id), 0, `character ${id} keeps the normal interval`);
    // A bare (identity-free) wake reaches only the character with an expectWake hint.
    await clock.advance(1100);
    const mark = new Map(starts);
    const since = (id) => (starts.get(id) ?? 0) - (mark.get(id) ?? 0);
    broker.expectWake(5);
    broker.wake();
    await clock.advance(150);
    assert.equal(since(5), 1);
    for (const id of [1, 2, 3, 4]) assert.equal(since(id), 0, `character ${id} has no hint and is not reloaded`);
    for (const viewer of [...broker.viewers]) broker.close(viewer);
  });
});

test('identified wake end to end (characterId, with expectWake hint) reaches the browser in < 1 s', { timeout: 60_000 }, async () => {
  await withVirtualLatencyTime(async (clock) => {
    const rig = await createVirtualLatencyRig(clock, { loadMs: 300, wakeLoadIntervalMs: 200 });
    try {
      const idle = [], burst = [];
      for (let i = 0; i < 3; i += 1) { await clock.advance(1050); idle.push(await clock.until(rig.wake({ characterId: 7 }))); }
      for (let i = 0; i < 3; i += 1) {
        await clock.advance(1050);
        const first = rig.wake({ characterId: 7 });
        await clock.advance(100);
        burst.push(await clock.until(rig.wake({ characterId: 7 })));
        await clock.until(first);
      }
      console.log('LATENCY identified (virtual ms)', JSON.stringify({ idle, burst }));
      assert.ok(Math.max(...idle, ...burst) < 1000, `identified wake ${Math.max(...idle, ...burst)}`);
    } finally { rig.close(); }
  });
});

test('an identified wake (characterId) without an expectWake hint reloads nothing; the same wake with the hint does', { timeout: 60_000 }, async () => {
  await withVirtualLatencyTime(async (clock) => {
    let loads = 0;
    const broker = new StateSseBroker({ relay: nativeTestRelay(),
      heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 50,
      loadState: async () => { loads += 1; return { status: 200, body: { character: { charId: 7 }, n: loads } }; },
      log: () => {},
    });
    const response = { writeHead() {}, end() {}, once() {}, write() { return true; } };
    broker.applySettings({ delta: true }); broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-7-aaaaaa' });
    await clock.advance(1500);
    const settled = loads;
    broker.wake({ characterId: 7 });
    await clock.advance(5000);
    assert.equal(loads, settled, 'no hint: the identified wake is not a read trigger');
    broker.expectWake(7, 'hint-control');
    broker.wake({ characterId: 7 });
    await clock.advance(1000);
    assert.equal(loads, settled + 1, 'with the hint: the same wake reloads once');
    for (const viewer of [...broker.viewers]) broker.close(viewer);
  });
});
