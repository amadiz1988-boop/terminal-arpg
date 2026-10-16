import { wakeForAction } from './g211-notify-fixtures.mjs';
// G8L-211 r5: the screen is moved by push. The 5 s safety net compares and logs; on a real miss it logs and sends nothing (r11).
// A command-result wake reloads only the viewers of the character it names (or hints at); PA_RESULT_V1 itself names none.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import test from 'node:test';
import { createCommandResultWakeReceiver } from '../ops/ro-stack/persistent-agent/command-wakeup.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const fulls = (response) => response.writes.filter((chunk) => eventOf(chunk) === 'full').map(dataOf);
const wakes = (response) => response.writes.filter((chunk) => ['full', 'patch'].includes(eventOf(chunk))).map(dataOf); // a wake sends the changed fields (patch)
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });

const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR_FIELDS = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };

function pushedRig({ clock = Date.now, loadMs = 0, fingerprint = () => DB, characters = [7] } = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const logs = [], loads = new Map();
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 60_000, changeCheckMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200,
    // Cold data (exp, levels, farm stats) differs on every read, so any reload would show up as a full.
    loadState: async (viewer) => { loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1); await sleep(loadMs); return { status: 200, body: { character: { charId: viewer.characterId }, n: Math.random() } }; },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, fingerprint(id)])),
    log: (line) => logs.push(line),
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const responses = new Map();
  characters.forEach((cid, i) => {
    const response = fakeResponse();
    responses.set(cid, response);
    broker.subscribe({ response, accountId: i + 1, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
    transport.emit(full(1, MIRROR_FIELDS, 'e1', cid));
  });
  return { broker, transport, relay, logs, loads, responses, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

test('nothing missed: no full reaches the screen and nothing is reloaded over 12 s of safety-net ticks', async () => {
  let now = 1_000_000;
  const rig = pushedRig({ clock: () => now });
  await sleep(30);
  now += 1500; await rig.broker.tick(); await sleep(30); // the connect body follows the hot full (min load interval)
  const settledFulls = fulls(rig.responses.get(7)).length, settledLoads = rig.loads.get(7);
  assert.ok(settledFulls >= 1, 'the connect full arrived');
  for (let second = 1; second <= 12; second += 1) { now += 1000; await rig.broker.tick(); await sleep(5); }
  assert.deepEqual(fulls(rig.responses.get(7)).map((f) => [f.reason, f.seq]).slice(settledFulls), [], 'no periodic full');
  assert.equal(rig.loads.get(7), settledLoads, 'no periodic /api/state reload');
  assert.equal(rig.broker.metrics.checks >= 2, true, 'the safety net still compared');
  assert.deepEqual(rig.logs, []);
  rig.close();
});

test('r11: over 70 s with nothing missed there is no periodic full or delta, and the only periodic read is the 30 s cold reload', async () => {
  let now = 1_000_000;
  const rig = pushedRig({ clock: () => now });
  await sleep(30);
  now += 1500; await rig.broker.tick(); await sleep(30);
  const writes = rig.responses.get(7).writes.length, loads = rig.loads.get(7);
  for (let second = 1; second <= 70; second += 1) { now += 1000; await rig.broker.tick(); await sleep(2); }
  const added = rig.responses.get(7).writes.slice(writes).map(eventOf).filter(Boolean).filter((name) => name !== 'heartbeat');
  assert.deepEqual(added.filter((name) => name === 'full' || name === 'delta'), [], 'no periodic full or delta');
  assert.ok(rig.loads.get(7) - loads <= 3, `reads in 70 s: ${rig.loads.get(7) - loads} (30 s cold cadence at most)`);
  assert.deepEqual(rig.logs, []);
  rig.close();
});

test('a miss (mirror vs DB disagree past the grace) is logged and produces zero events to any viewer', async () => {
  let now = 1_000_000, db = DB;
  const rig = pushedRig({ clock: () => now, fingerprint: (id) => (id === 7 ? db : DB), characters: [7, 8] });
  await sleep(1200);
  now += 1500; await rig.broker.tick(); await sleep(1200); // settle the connect body reloads
  const raw = (cid) => rig.responses.get(cid).writes.length;
  const base = new Map([[7, raw(7)], [8, raw(8)]]);
  const loads = new Map(rig.loads);
  const snaps = rig.transport.snapshots.length;
  db = DB.replace('|10|5|100|700', '|10|5|100|650'); // weight the push never reflected
  now += 6000;
  await rig.broker.tick();
  await sleep(1300);
  assert.equal(rig.logs.length, 1, 'the log line is written');
  const logged = JSON.parse(rig.logs[0]);
  assert.equal(logged.event, 'g211.safety_miss');
  assert.equal(logged.characterId, 7);
  assert.equal(logged.field, 'character.weight');
  assert.equal(rig.broker.metrics.safetyMisses, 1);
  for (const cid of [7, 8]) assert.equal(raw(cid), base.get(cid), `viewer ${cid}: no full, delta, cold or any frame written`);
  assert.deepEqual([...rig.loads], [...loads], 'no /api/state reload either');
  assert.equal(rig.transport.snapshots.length, snaps, 'no snapshot request to the hub');
  now += 6000; await rig.broker.tick(); await sleep(50);
  assert.equal(rig.logs.length, 1, 'the same miss is logged once');
  rig.close();
});

test('a result wake for character A (identified, or hinted) does not reload character B\'s viewers', async () => {
  const rig = pushedRig({ characters: [7, 8] });
  await sleep(1200); // the body reload that follows each connect full (min load interval)
  const base = new Map(rig.loads);
  const since = (cid) => rig.loads.get(cid) - base.get(cid);
  await sleep(1100);
  wakeForAction(rig.broker, 7);
  await sleep(100);
  assert.equal(since(7), 1);
  assert.equal(since(8), 0, 'identified wake');
  await sleep(1100);
  rig.broker.wake(); // PA_RESULT_V1 without a hint reaches nobody
  await sleep(100);
  assert.equal(since(7), 1);
  assert.equal(since(8), 0, 'bare wake without a hint');
  rig.broker.expectWake(7);
  rig.broker.wake(); // the identity-less datagram, A's command is in flight
  await sleep(100);
  assert.equal(since(7), 2);
  assert.equal(since(8), 0, 'hinted bare wake');
  rig.close();
});

test('the real UDP PA_RESULT_V1 path: A\'s viewer sees the new state in < 1 s with a 300 ms load, B is untouched', { timeout: 15_000 }, async () => {
  const probe = createSocket('udp4');
  await new Promise((resolve) => probe.bind(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const receiver = createCommandResultWakeReceiver(port);
  const rig = pushedRig({ loadMs: 300, characters: [7, 8] });
  receiver.listen(() => rig.broker.wake());
  const udp = createSocket('udp4');
  try {
  await sleep(1500); // the connect body reload settles
  const base = new Map(rig.loads);
  const mark = wakes(rig.responses.get(7)).length;
  const t0 = Date.now();
  rig.broker.expectWake(7);
  udp.send('PA_RESULT_V1', port, '127.0.0.1');
  let hit;
  while (!hit && Date.now() - t0 < 3000) { hit = wakes(rig.responses.get(7)).slice(mark).find((f) => f.reason === 'wake'); await sleep(5); }
  const latency = Date.now() - t0;
  console.log('R5 wake latency', latency);
  assert.ok(hit, 'a wake full reached A');
  assert.ok(latency < 1000, `latency ${latency} ms`);
  assert.equal(rig.loads.get(8), base.get(8), 'B was not reloaded');
  } finally { rig.close(); receiver.close(); udp.close(); }
});
