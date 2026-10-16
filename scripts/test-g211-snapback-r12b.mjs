// G8L-211 r12b: PA_RESULT_V2 <char_id> wakes only that character's viewers; PA_RESULT_V1 keeps the hint-targeted fallback.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const { createCommandResultWakeReceiver } = await import(process.env.G211_COMMAND_WAKEUP ?? '../ops/ro-stack/persistent-agent/command-wakeup.mjs');
const { StateSseBroker } = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const dashboardSource = readFileSync(process.env.G211_DASHBOARD ?? new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakeResponse = () => ({ writes: [], writeHead() {}, write(chunk) { this.writes.push(String(chunk)); return true; }, end() { this.writableEnded = true; }, once() {} });
const MIRROR = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };

// The exact listener statement dashboard.mjs registers, run against the real broker.
function dashboardListener(broker) {
  const start = dashboardSource.indexOf('persistentAgentResultWake.listen(');
  const line = dashboardSource.slice(start, dashboardSource.indexOf('let rathenaMapCachePromise', start)).trim();
  assert.ok(line, 'dashboard.mjs registers the result-wake listener');
  const body = line.replace(/^persistentAgentResultWake\.listen\(/, '(').replace(/\);\s*$/, ')');
  return new Function('stateSseBroker', `return ${body};`)(broker);
}

async function rig(characters) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  const loads = new Map();
  const broker = new StateSseBroker({
    relay, heartbeatMs: 60_000, changeCheckMs: 60_000, minimumLoadIntervalMs: 1000, wakeLoadIntervalMs: 200,
    loadState: async (viewer) => { loads.set(viewer.characterId, (loads.get(viewer.characterId) ?? 0) + 1); return { status: 200, body: { character: { charId: viewer.characterId }, n: Math.random() } }; },
    checkChanges: async (ids) => new Map(ids.map((id) => [id, 'x'])),
    log: () => {},
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  characters.forEach((cid, i) => {
    broker.subscribe({ response: fakeResponse(), accountId: i + 1, characterId: cid, optIn: true, token: `tok-${cid}-aaaaaa` });
    transport.emit(full(1, MIRROR, 'e1', cid));
  });
  await sleep(1300); // the connect body reload settles
  return { broker, loads, close: () => { for (const viewer of [...broker.viewers]) broker.close(viewer); } };
}

async function udpPort() {
  const probe = createSocket('udp4');
  await new Promise((resolve) => probe.bind(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

test('V2 <char_id> over real UDP wakes only that character, even when another character is hinted; no cid-less wake', async () => {
  const port = await udpPort();
  const receiver = createCommandResultWakeReceiver(port);
  const r = await rig([7, 8, 9]);
  const bare = [];
  const realWake = r.broker.wake.bind(r.broker);
  r.broker.wake = (arg) => { if (!arg || arg.characterId == null) bare.push(arg); return realWake(arg); };
  receiver.listen(dashboardListener(r.broker));
  const udp = createSocket('udp4');
  try {
    const base = new Map(r.loads);
    const since = (cid) => (r.loads.get(cid) ?? 0) - (base.get(cid) ?? 0);
    r.broker.expectWake(7, 'explicit-action');
    r.broker.expectWake(8); // the datagram names 7, never 8
    udp.send('PA_RESULT_V2 7', port, '127.0.0.1');
    await sleep(400);
    assert.equal(since(7), 1, 'the named character reloaded');
    assert.equal(since(8), 0, 'a hinted other character was not touched');
    assert.equal(since(9), 0);
    assert.deepEqual(bare, [], 'no cid-less wake on the V2 path');
  } finally { r.close(); receiver.close(); udp.close(); }
});

test('V1 over real UDP keeps the hint-targeted fallback: only hinted characters wake', async () => {
  const port = await udpPort();
  const receiver = createCommandResultWakeReceiver(port);
  const r = await rig([7, 8, 9]);
  receiver.listen(dashboardListener(r.broker));
  const udp = createSocket('udp4');
  try {
    const base = new Map(r.loads);
    const since = (cid) => (r.loads.get(cid) ?? 0) - (base.get(cid) ?? 0);
    udp.send('PA_RESULT_V1', port, '127.0.0.1');
    await sleep(300);
    assert.deepEqual([7, 8, 9].map(since), [0, 0, 0], 'V1 without a hint reaches nobody');
    r.broker.expectWake(8);
    await sleep(1100);
    udp.send('PA_RESULT_V1', port, '127.0.0.1');
    await sleep(400);
    assert.equal(since(8), 1, 'the hinted character woke');
    assert.equal(since(7), 0);
    assert.equal(since(9), 0);
  } finally { r.close(); receiver.close(); udp.close(); }
});

test('a V2 datagram naming a character without viewers or hints touches nobody', async () => {
  const port = await udpPort();
  const receiver = createCommandResultWakeReceiver(port);
  const r = await rig([7, 8]);
  receiver.listen(dashboardListener(r.broker));
  const udp = createSocket('udp4');
  try {
    const base = new Map(r.loads);
    udp.send('PA_RESULT_V2 99', port, '127.0.0.1');
    await sleep(300);
    assert.equal(r.loads.get(7), base.get(7));
    assert.equal(r.loads.get(8), base.get(8));
  } finally { r.close(); receiver.close(); udp.close(); }
});
