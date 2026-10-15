// G8L-211: PA_RESULT_V1 is identity-free, so wake() must not multiply the state-load rate, and the load queue must stay fair.
import assert from 'node:assert/strict';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function rig({ viewers, loadMs, stateOf, wakeLoadIntervalMs = 200, fastReloadsPerSecond }) {
  const loads = new Map();
  const frames = new Map();
  const broker = new StateSseBroker({
    heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs, maximumConcurrentLoads: 8, ...(fastReloadsPerSecond ? { fastReloadsPerSecond } : {}),
    loadState: async (viewer) => {
      loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1);
      await sleep(loadMs);
      return { status: 200, body: { character: { charId: viewer.characterId }, state: stateOf(viewer.characterId) } };
    },
    log: () => {},
  });
  for (let id = 1; id <= viewers; id += 1) {
    const response = { writeHead() {}, end() {}, once() {}, write(chunk) { if (String(chunk).includes('event: state')) frames.set(id, [...(frames.get(id) ?? []), { at: Date.now(), body: String(chunk) }]); return true; } };
    broker.subscribe({ response, accountId: id, characterId: id, optIn: false, token: 'tok-' + id + '-aaaaaa' });
  }
  const close = () => { for (const viewer of [...broker.viewers]) broker.close(viewer); };
  return { broker, loads, frames, close };
}

test('41 viewers x 5 identity-free wakes/s: unchanged viewers stay near the 1000 ms baseline, the changing one stays fast', { timeout: 30_000 }, async () => {
  let version = 0;
  const bumpedAt = new Map();
  const { broker, loads, frames, close } = rig({ viewers: 41, loadMs: 10, stateOf: (id) => (id === 1 ? version : 0) });
  await sleep(300);
  const baseline = new Map(loads);
  const total = () => [...loads.values()].reduce((a, b) => a + b, 0) - [...baseline.values()].reduce((a, b) => a + b, 0);
  const start = Date.now();
  const SECONDS = 4;
  const bump = setInterval(() => { version += 1; bumpedAt.set(version, Date.now()); }, 250);
  const wakes = setInterval(() => broker.wake(), 200); // no characterId, no expectWake: the production hint
  await sleep(SECONDS * 1000);
  clearInterval(bump); clearInterval(wakes);
  const elapsed = (Date.now() - start) / 1000;
  const reloads = total();
  console.log('WAKE-BOUND', JSON.stringify({ elapsed, reloads, perSecond: Math.round(reloads / elapsed), viewer1: (loads.get(1) ?? 0) - (baseline.get(1) ?? 0) }));
  assert.ok(reloads / elapsed < 205 / 3, `reload rate ${reloads / elapsed}/s far below the 205/s unbounded case`);
  for (let id = 2; id <= 41; id += 1) {
    const n = (loads.get(id) ?? 0) - (baseline.get(id) ?? 0);
    assert.ok(n <= Math.ceil(elapsed) + 2, `unchanged viewer ${id} reloaded ${n} times in ${elapsed}s`);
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
  const wakes = setInterval(() => broker.wake(), 100);
  await sleep(3000);
  clearInterval(wakes);
  const counts = Array.from({ length: 12 }, (_, i) => (loads.get(i + 1) ?? 0) - (baseline.get(i + 1) ?? 0));
  console.log('FAIRNESS loads per viewer', JSON.stringify(counts));
  for (let i = 0; i < 12; i += 1) assert.ok(counts[i] >= 3, `viewer ${i + 1} reloaded ${counts[i]} times`);
  close();
});

test('41 viewers whose state changes on every load x 5 identity-free wakes/s: total reload rate stays near baseline + the fast budget', { timeout: 30_000 }, async () => {
  let n = 0;
  const { broker, loads, close } = rig({ viewers: 41, loadMs: 10, stateOf: () => (n += 1) });
  await sleep(300);
  const baseline = new Map(loads);
  const total = () => [...loads.values()].reduce((a, b) => a + b, 0) - [...baseline.values()].reduce((a, b) => a + b, 0);
  const start = Date.now();
  const wakes = setInterval(() => broker.wake(), 200);
  await sleep(4000);
  clearInterval(wakes);
  const elapsed = (Date.now() - start) / 1000;
  const perSecond = total() / elapsed;
  console.log('WAKE-BOUND all-changing', JSON.stringify({ elapsed, perSecond: Math.round(perSecond) }));
  assert.ok(perSecond < 60, `reload rate ${perSecond}/s must stay near 41/s baseline + 10/s budget`);
  close();
});
