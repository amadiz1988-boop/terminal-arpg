// G8L-211 r5: the screen is moved by push. The 5 s safety net compares and logs; on a real miss it logs and sends nothing (r11).
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const eventOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('event: '))?.slice(7);
const fulls = (response) => response.writes.filter((chunk) => eventOf(chunk) === 'full').map(dataOf);
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });

const DB = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
const MIRROR_FIELDS = { rev: 4, mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };

function pushedRig({ clock = Date.now, loadMs = 0, fingerprint = () => DB, characters = [7] } = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  const logs = [], loads = new Map();
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 60_000, changeCheckMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200,
    // Cold data (exp, levels, farm stats) differs on every read, so any reload would show up as a full.
    loadState: async (viewer) => { loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1); await sleep(loadMs); return { status: 200, body: { character: { charId: viewer.characterId }, n: Math.random() } }; },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, { full: fingerprint(id), version: { revision: '4' } }])), // PK-N5 2a: same revision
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

test('r11: over 70 s with nothing missed there are zero periodic reads, fulls or deltas', async () => {
  let now = 1_000_000;
  const rig = pushedRig({ clock: () => now });
  await sleep(30);
  now += 1500; await rig.broker.tick(); await sleep(30);
  const writes = rig.responses.get(7).writes.length, loads = rig.loads.get(7) ?? 0;
  for (let second = 1; second <= 70; second += 1) { now += 1000; await rig.broker.tick(); await sleep(2); }
  const added = rig.responses.get(7).writes.slice(writes).map(eventOf).filter(Boolean).filter((name) => name !== 'heartbeat');
  assert.deepEqual(added.filter((name) => name === 'full' || name === 'delta'), [], 'no periodic full or delta');
  assert.equal((rig.loads.get(7) ?? 0) - loads, 0, 'zero reads in 70 s');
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
  db = DB.replace('|prt_fild08|', '|moc_fild01|'); // map (a transition field) the push never reflected
  now += 6000;
  await rig.broker.tick();
  await sleep(1300);
  assert.equal(rig.logs.length, 1, 'the log line is written');
  const logged = JSON.parse(rig.logs[0]);
  assert.equal(logged.event, 'g211.safety_miss');
  assert.equal(logged.characterId, 7);
  assert.equal(logged.field, 'character.map');
  assert.equal(rig.broker.metrics.safetyMisses, 1);
  for (const cid of [7, 8]) assert.equal(raw(cid), base.get(cid), `viewer ${cid}: no full, delta, cold or any frame written`);
  assert.deepEqual([...rig.loads], [...loads], 'no /api/state reload either');
  assert.equal(rig.transport.snapshots.length, snaps, 'no snapshot request to the hub');
  now += 6000; await rig.broker.tick(); await sleep(50);
  assert.equal(rig.logs.length, 1, 'the same miss is logged once');
  rig.close();
});
// PK-W4: 'a result wake for character A ... does not reload B' and 'the real UDP PA_RESULT_V1 path ... < 1 s' removed: the
// result-wake /api/state read is retired. A wake reads nothing and A never gets B's frame: scripts/test-pk-w4-no-wake-reread.mjs.
