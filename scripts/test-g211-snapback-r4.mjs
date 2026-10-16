import {nativeTestRelay} from './g211-notify-fixtures.mjs';
import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211 snapback r4: Native send time vs relay receive time, client position watermark, wake received during a read.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, freshestPosition } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const context = { setTimeout, clearTimeout };
context.globalThis = context;
vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
const { createDeltaClient } = context.StateDelta;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a delayed Native full (sent at 1500, received at 2500) does not beat an API position updated at 2000', () => {
  const T = 1_800_000_000_000;
  let now = T + 2500;
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now });
  transport.up(true);
  relay.subscribe(7, 'tok-1-aaaaaa');
  transport.emit({ ...full(1, { map: 'field', x: 97, y: 174 }), ts: T + 1500 });
  const body = { character: { charId: 7, x: 120, y: 180 }, derived: { map: 'field', playerX: 120, playerY: 180, updatedAt: T + 2000 } };
  const picked = freshestPosition(relay.mirror(7), body);
  assert.deepEqual([picked.f.x, picked.f.y, picked.pt], [120, 180, T + 2000], 'the newer API sample wins over the late old full');
});

test('client: a stale live-position poll after a full with pt is rejected', () => {
  const shown = [];
  const client = createDeltaClient({
    getState: () => null,
    apply: () => {},
    fullState: (body) => shown.push(`${body.derived.playerX},${body.derived.playerY}`),
    reconnect: () => {},
  });
  const body = { character: { charId: 7, x: 120, y: 180 }, derived: { map: 'field', playerX: 120, playerY: 180, updatedAt: 2000 } };
  client.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, pt: 2000, f: { phase: 'AUTO_FARM', map: 'field', x: 120, y: 180, hp: [1, 1] }, state: body });
  assert.equal(client.acceptsPosition({ map: 'field', x: 97, y: 174, updatedAt: 1000 }), false, 'older sample is refused');
  assert.equal(client.acceptsPosition({ map: 'field', x: 121, y: 181, updatedAt: 2500 }), true, 'newer sample is accepted');
  assert.equal(client.acceptsPosition({ map: 'town', x: 5, y: 5, updatedAt: 1000 }), true, 'another map is not compared');
});

test('identified wake received while an unchanged read is in flight keeps a fast reload: worst latency < 1000 ms with 300 ms loads', { timeout: 15_000 }, async () => {
  let version = 0;
  const frames = [];
  const broker = new StateSseBroker({ relay: nativeTestRelay(),
    heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200,
    loadState: async () => { const snapshot = version; await sleep(300); return { status: 200, body: { character: { charId: 1 }, state: snapshot } }; },
    log: () => {},
  });
  const response = { writeHead() {}, end() {}, once() {}, write(chunk) { if (String(chunk).includes('event: patch')) frames.push({ at: Date.now(), body: String(chunk) }); return true; } };
  broker.applySettings({delta: true}); broker.subscribe({ response, accountId: 1, characterId: 1, optIn: true, token: 'tok-1-aaaaaa' });
  await sleep(1500);
  wakeForAction(broker, 1); // W1: the read starts and finds nothing new
  await sleep(150);
  version = 1; // the change lands after that read took its snapshot
  const changedAt = Date.now();
  wakeForAction(broker, 1); // W2 arrives during the in-flight read
  await sleep(1800);
  const frame = frames.find((f) => f.at >= changedAt && f.body.includes('"state":1}'));
  assert.ok(frame, 'the changed state was pushed');
  const latency = frame.at - changedAt;
  console.log('R4 wake-during-load latency', latency);
  assert.ok(latency < 1000, `latency ${latency} ms`);
  for (const viewer of [...broker.viewers]) broker.close(viewer);
});
