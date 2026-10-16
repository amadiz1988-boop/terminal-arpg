import {nativeTestRelay} from './g211-notify-fixtures.mjs';
// G8L-211: PA_RESULT_V1 is identity-free, so a bare wake() reaches only viewers whose character has an expectWake hint; the load queue must stay fair.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rig({ viewers, loadMs, stateOf, wakeLoadIntervalMs = 200 }) {
  const loads = new Map();
  const frames = new Map();
  const broker = new StateSseBroker({ relay: nativeTestRelay(),
    heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs, maximumConcurrentLoads: 8,
    loadState: async (viewer) => {
      loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1);
      await sleep(loadMs);
      return { status: 200, body: { character: { charId: viewer.characterId }, state: stateOf(viewer.characterId) } };
    },
    log: () => {},
  });
  for (let id = 1; id <= viewers; id += 1) {
    const response = { writeHead() {}, end() {}, once() {}, write(chunk) { if (String(chunk).includes('event: patch')) frames.set(id, [...(frames.get(id) ?? []), { at: Date.now(), body: String(chunk) }]); return true; } };
    broker.applySettings({delta: true}); broker.subscribe({ response, accountId: id, characterId: id, optIn: true, token: 'tok-' + id + '-aaaaaa' });
  }
  const close = () => { for (const viewer of [...broker.viewers]) broker.close(viewer); };
  return { broker, loads, frames, close };
}

test('41 viewers x 5 identity-free wakes/s: only the hinted (changing) viewer reloads, and it stays fast; the others get nothing', { timeout: 30_000 }, async () => {
  let version = 0;
  const bumpedAt = new Map();
  const { broker, loads, frames, close } = rig({ viewers: 41, loadMs: 10, stateOf: (id) => (id === 1 ? version : 0) });
  await sleep(300);
  const baseline = new Map(loads);
  const total = () => [...loads.values()].reduce((a, b) => a + b, 0) - [...baseline.values()].reduce((a, b) => a + b, 0);
  const start = Date.now();
  const SECONDS = 4;
  const bump = setInterval(() => { version += 1; bumpedAt.set(version, Date.now()); }, 250);
  const wakes = setInterval(() => { broker.expectWake(1, `action-${Date.now()}`); broker.wake(); }, 200); // bare UDP wake; only character 1's command is in flight
  await sleep(SECONDS * 1000);
  clearInterval(bump); clearInterval(wakes);
  const elapsed = (Date.now() - start) / 1000;
  const reloads = total();
  console.log('WAKE-BOUND', JSON.stringify({ elapsed, reloads, perSecond: Math.round(reloads / elapsed), viewer1: (loads.get(1) ?? 0) - (baseline.get(1) ?? 0) }));
  assert.ok(reloads / elapsed < 30, `reload rate ${reloads / elapsed}/s: only the hinted viewer reloads`);
  for (let id = 2; id <= 41; id += 1) {
    const n = (loads.get(id) ?? 0) - (baseline.get(id) ?? 0);
    assert.equal(n, 0, `unhinted viewer ${id} reloaded ${n} times in ${elapsed}s`);
  }
  // The changing viewer keeps getting frames within the budget after each change.
  const seen = frames.get(1) ?? [];
  let worst = 0, matched = 0;
  for (const [v, at] of bumpedAt) {
    if (v === version) continue;
    const frame = seen.find((f) => f.at >= at && f.body.includes(`"state":${v}}`));
    if (!frame) continue;
    matched += 1;
    worst = Math.max(worst, frame.at - at);
  }
  console.log('WAKE-BOUND changed viewer', JSON.stringify({ matched, worstMs: worst }));
  assert.ok(matched >= 5, `changed viewer matched ${matched} versions`);
  assert.ok(worst < 1000, `changed viewer worst ${worst} ms`);
  close();
});

test('more than 8 viewers under dense wakes: every viewer is served (waiting queue is drained before a finished viewer reloads)', { timeout: 30_000 }, async () => {
  let n = 0;
  const { broker, loads, close } = rig({ viewers: 12, loadMs: 300, stateOf: () => (n += 1) }); // every load changes state, so every viewer stays on the fast path
  await sleep(100);
  const baseline = new Map(loads);
  for (let id = 1; id <= 12; id += 1) broker.expectWake(id);
  const wakes = setInterval(() => { for (let id = 1; id <= 12; id += 1) broker.expectWake(id, `c${Date.now()}`); broker.wake(); }, 100); // each tick: new commands in flight (a reload that shows the change spends its hint)
  await sleep(3000);
  clearInterval(wakes);
  const counts = Array.from({ length: 12 }, (_, i) => (loads.get(i + 1) ?? 0) - (baseline.get(i + 1) ?? 0));
  console.log('FAIRNESS loads per viewer', JSON.stringify(counts));
  for (let i = 0; i < 12; i += 1) assert.ok(counts[i] >= 3, `viewer ${i + 1} reloaded ${counts[i]} times`);
  close();
});

test('41 viewers whose state changes on every load x 5 bare wakes/s without any hint: no reload at all', { timeout: 30_000 }, async () => {
  let n = 0;
  const { broker, loads, close } = rig({ viewers: 41, loadMs: 10, stateOf: () => (n += 1) });
  await sleep(300);
  const baseline = [...loads.values()].reduce((a, b) => a + b, 0);
  const wakes = setInterval(() => broker.wake(), 200);
  await sleep(3000);
  clearInterval(wakes);
  assert.equal([...loads.values()].reduce((a, b) => a + b, 0) - baseline, 0, 'an identity-less wake without an expectWake hint reloads nobody');
  close();
});
