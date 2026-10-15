// G8L-211: StateSseBroker in pushed (delta) mode: full on connect, delta fan-out, Last-Event-ID
// replay, two tabs, 4-stream cap, resync, backpressure, safety-net misses, flag off.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, StateSseRollout, mirrorFingerprint } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeResponse() {
  const response = {
    writes: [], backpressure: false, handlers: {},
    writeHead() {},
    write(chunk) { response.writes.push(String(chunk)); return !response.backpressure; },
    end() { response.writableEnded = true; },
    once(name, fn) { response.handlers[name] = fn; },
  };
  return response;
}
const frames = (response, event) => response.writes.filter((chunk) => chunk.includes(`event: ${event}\n`));
const dataOf = (chunk) => JSON.parse(chunk.split('\n').find((line) => line.startsWith('data: ')).slice(6));
const idOf = (chunk) => chunk.split('\n').find((line) => line.startsWith('id: '))?.slice(4);

function harness({ delta: deltaOn = true, fingerprints = null, clock = Date.now, ...options } = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock });
  transport.up(true);
  let loads = 0;
  const body = { character: { charId: 7 }, running: true, n: 0 };
  const logs = [];
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => { loads += 1; return { status: 200, body: { ...body } }; },
    checkChanges: fingerprints,
    log: (line) => logs.push(line),
    ...options,
  });
  if (deltaOn) broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const open = (accountId = 1, lastEventId = null, characterId = 7) => {
    const response = fakeResponse();
    broker.subscribe({ response, accountId, characterId, lastEventId });
    return response;
  };
  return { broker, relay, transport, open, logs, get loads() { return loads; }, body };
}
const closeAll = (broker) => { for (const viewer of [...broker.viewers]) broker.close(viewer); };

test('connect: full is sent once the hub snapshot arrives, with id epoch:seq, mirror fields and the /api/state body', async () => {
  const h = harness();
  const response = h.open();
  await sleep(10);
  assert.deepEqual(h.transport.snapshots, [7], 'no mirror yet: snapshot requested');
  assert.equal(frames(response, 'full').length, 0);
  assert.equal(frames(response, 'state').length, 0);
  h.transport.emit(full(40, { zeny: 5 }));
  await sleep(10);
  const [chunk] = frames(response, 'full');
  assert.equal(idOf(chunk), 'e1:40');
  const data = dataOf(chunk);
  assert.equal(data.t, 'full');
  assert.equal(data.reason, 'connect');
  assert.equal(data.f.zeny, 5);
  assert.equal(data.state.running, true);
  closeAll(h.broker);
});

test('connect with a ready mirror gets a full immediately, deltas follow with ids', async () => {
  const h = harness();
  h.open(); // creates the channel
  h.transport.emit(full(1));
  await sleep(5);
  const response = h.open(2);
  await sleep(10);
  assert.equal(frames(response, 'full').length, 1);
  h.transport.emit(delta(2, { hp: [4, 10] }));
  const [chunk] = frames(response, 'delta');
  assert.equal(idOf(chunk), 'e1:2');
  assert.deepEqual(dataOf(chunk).f, { hp: [4, 10] });
  assert.equal(dataOf(chunk).u, 'imm');
  closeAll(h.broker);
});

test('two tabs of one character each get the same delta frames', async () => {
  const h = harness();
  const a = h.open(1);
  const b = h.open(1);
  h.transport.emit(full(1));
  await sleep(10);
  h.transport.emit(delta(2, { zeny: 1 }));
  h.transport.emit(delta(3, { zeny: 2 }));
  assert.deepEqual(frames(a, 'delta'), frames(b, 'delta'));
  assert.equal(frames(a, 'delta').length, 2);
  assert.equal(h.transport.subs.size, 1, 'one hub subscription for both tabs');
  closeAll(h.broker);
});

test('Last-Event-ID inside the ring replays missed deltas without a full or a state load', async () => {
  const h = harness();
  h.open();
  h.transport.emit(full(1));
  for (let seq = 2; seq <= 6; seq += 1) h.transport.emit(delta(seq, { zeny: seq }));
  await sleep(10);
  const loadsBefore = h.loads;
  const response = h.open(1, 'e1:3');
  await sleep(10);
  assert.deepEqual(frames(response, 'delta').map(idOf), ['e1:4', 'e1:5', 'e1:6']);
  assert.equal(frames(response, 'full').length, 0);
  assert.equal(h.loads, loadsBefore);
  assert.equal(h.broker.metrics.replayed, 3);
  closeAll(h.broker);
});

test('Last-Event-ID the ring cannot bridge (other epoch / too old) falls back to a full', async () => {
  const h = harness();
  h.open();
  h.transport.emit(full(0));
  for (let seq = 1; seq <= 80; seq += 1) h.transport.emit(delta(seq, { zeny: seq }));
  await sleep(10);
  for (const lastId of ['e1:2', 'zz:80', 'garbage']) {
    const response = h.open(1, lastId);
    await sleep(10);
    assert.equal(frames(response, 'full').length, 1, lastId);
    assert.equal(frames(response, 'delta').length, 0, lastId);
    assert.equal(idOf(frames(response, 'full')[0]), 'e1:80');
  }
  closeAll(h.broker);
});

test('at most 4 streams per character: the oldest is closed, not the new tab', async () => {
  const h = harness();
  const responses = [];
  for (let i = 0; i < 5; i += 1) responses.push(h.open(100 + i));
  assert.equal(h.broker.viewers.size, 4);
  assert.equal(responses[0].writableEnded, true);
  assert.equal(responses[4].writableEnded, undefined);
  assert.equal(h.broker.metrics.evicted, 1);
  // same account: the account cap evicts too
  const h2 = harness();
  const mine = [];
  for (let i = 0; i < 5; i += 1) mine.push(h2.open(1));
  assert.equal(h2.broker.viewers.size, 4);
  assert.equal(mine[0].writableEnded, true);
  closeAll(h.broker);
  closeAll(h2.broker);
});

test('a gap emits resync to viewers and a fresh full once the hub snapshot lands', async () => {
  const h = harness();
  const response = h.open();
  h.transport.emit(full(1));
  await sleep(10);
  h.transport.emit(delta(3, { zeny: 1 }));
  assert.equal(frames(response, 'resync').length, 1);
  assert.equal(dataOf(frames(response, 'resync')[0]).reason, 'gap');
  assert.equal(frames(response, 'full').length, 1, 'no full until the hub answers');
  h.transport.emit(full(5, { zeny: 9 }));
  await sleep(10);
  const fulls = frames(response, 'full');
  assert.equal(fulls.length, 2);
  assert.equal(idOf(fulls[1]), 'e1:5');
  closeAll(h.broker);
});

test('backpressure: a congested viewer is skipped and receives one full after drain', async () => {
  const h = harness();
  const response = h.open();
  h.transport.emit(full(1));
  await sleep(10);
  response.backpressure = true;
  h.transport.emit(delta(2, { zeny: 1 }));
  h.transport.emit(delta(3, { zeny: 2 }));
  assert.equal(frames(response, 'delta').length, 1, 'second delta not written while congested');
  assert.equal(h.broker.metrics.congested, 1);
  assert.equal(h.broker.metrics.droppedWrites, 1);
  response.backpressure = false;
  response.handlers.drain();
  await sleep(10);
  const fulls = frames(response, 'full');
  assert.equal(fulls.length, 2);
  assert.equal(idOf(fulls[1]), 'e1:3');
  assert.equal(dataOf(fulls[1]).reason, 'drain');
  closeAll(h.broker);
});

test('heartbeat carries epoch and seq for pushed viewers', async () => {
  const h = harness({ heartbeatMs: 20 });
  const response = h.open();
  h.transport.emit(full(7));
  await sleep(60);
  const beat = dataOf(frames(response, 'heartbeat').at(-1));
  assert.equal(beat.epoch, 'e1');
  assert.equal(beat.seq, 7);
  closeAll(h.broker);
});

test('safety net: a DB fingerprint the mirror disagrees with is logged as STATE_SSE_SAFETY_MISS and answered with a full', async () => {
  let now = 100_000;
  let dbFingerprint = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
  const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, dbFingerprint])) });
  const response = h.open();
  h.transport.emit(full(1, { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] }));
  await sleep(10);
  assert.equal(mirrorFingerprint(h.relay.mirror(7).f), dbFingerprint);
  await h.broker.tick();
  assert.equal(h.broker.metrics.safetyMisses, 0, 'agreement is not a miss');
  now += 5000;
  h.transport.emit(delta(2, { phase: 'SUPPLY' }));
  await h.broker.tick();
  assert.equal(h.broker.metrics.safetyMisses, 0, 'inside the grace window the DB may simply trail the push');
  dbFingerprint = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
  now += 5000;
  h.transport.snapshots.length = 0;
  await h.broker.tick();
  assert.equal(h.broker.metrics.safetyMisses, 1);
  assert.match(h.logs[0], /^STATE_SSE_SAFETY_MISS \{.*"characterId":7/);
  assert.deepEqual(h.transport.snapshots, [7]);
  await sleep(10);
  const fulls = frames(response, 'full');
  assert.equal(dataOf(fulls.at(-1)).reason, 'safety-miss');
  now += 6000;
  await h.broker.tick();
  assert.equal(h.broker.metrics.safetyMisses, 1, 'the same miss is reported once');
  closeAll(h.broker);
});

test('safety net: HP, SP, zeny and weight are part of the fingerprint, so a push the DB export never reflects is a miss', async () => {
  const base = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12';
  const mirrorFields = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
  assert.equal(mirrorFingerprint({ phase: 'AUTO_FARM', ...mirrorFields }), base + '|10|5|100|700');
  for (const lacking of ['hp', 'sp', 'zeny', 'weight']) {
    const { [lacking]: _drop, ...rest } = mirrorFields;
    assert.equal(mirrorFingerprint({ phase: 'AUTO_FARM', ...rest }), null, lacking + ' missing: not judged');
  }
  for (const [field, value, db] of [['hp', [9, 10], '|10|5|100|700'], ['sp', [4, 6], '|10|5|100|700'], ['zeny', 99, '|10|5|100|700'], ['weight', [699, 2000], '|10|5|100|700']]) {
    let now = 100_000;
    const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, base + db])) });
    h.open();
    h.transport.emit(full(1, mirrorFields));
    await sleep(10);
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0);
    h.transport.emit(delta(2, { [field]: value }));
    now += 5000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1, field + ' mismatch is a safety miss');
    closeAll(h.broker);
  }
});

test('safety net cadence: fingerprint checks run at safetyNetMs, not every tick, while all viewers are pushed', async () => {
  let now = 1_000_000;
  let checks = 0;
  const h = harness({ clock: () => now, fingerprints: async () => { checks += 1; return new Map(); } });
  h.open();
  h.transport.emit(full(1));
  await h.broker.tick();
  assert.equal(checks, 1);
  for (let i = 0; i < 5; i += 1) { now += 600; await h.broker.tick(); }
  assert.equal(checks, 1);
  now += 5000;
  await h.broker.tick();
  assert.equal(checks, 2);
  closeAll(h.broker);
});

test('flag off: no relay subscription, legacy state frames, ids and Last-Event-ID ignored', async () => {
  const h = harness({ delta: false });
  const response = h.open(1, 'e1:2');
  await sleep(10);
  assert.equal(h.transport.subs.size, 0);
  assert.equal(h.relay.channels.size, 0);
  assert.equal(frames(response, 'state').length, 1);
  assert.equal(frames(response, 'full').length, 0);
  assert.equal(idOf(frames(response, 'state')[0]), undefined);
  closeAll(h.broker);
});

test('switching the flag off at runtime moves pushed viewers back to the state path', async () => {
  const h = harness();
  const response = h.open();
  h.transport.emit(full(1));
  await sleep(10);
  h.body.n = 1;
  h.broker.applySettings({ delta: false, safetyNetMs: 500 });
  await sleep(10);
  assert.equal(frames(response, 'state').length, 1);
  assert.equal(h.transport.subs.size, 1, 'mirror lingers; the viewer detached');
  h.transport.emit(delta(2, { zeny: 1 }));
  assert.equal(frames(response, 'delta').length, 0);
  closeAll(h.broker);
});

test('hub never answers: the viewer still gets a legacy state frame after the full wait', async () => {
  const h = harness({ fullWaitMs: 20, changeCheckMs: 10 });
  const response = h.open();
  await sleep(120);
  assert.equal(frames(response, 'full').length, 0);
  assert.equal(frames(response, 'state').length, 1);
  closeAll(h.broker);
});

test('rollout settings: delta defaults off and safetyNetMs clamps to 5000-10000 only when delta is on', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'g211-rollout-'));
  try {
    const path = join(dir, 'r.json');
    const rollout = (file) => new StateSseRollout({ configPath: file, cacheMs: 0 });
    assert.deepEqual(await rollout(path).settings(), { enabled: true, delta: false, safetyNetMs: 500 });
    await writeFile(path, JSON.stringify({ delta: true, safetyNetMs: 100 }));
    assert.deepEqual(await rollout(path).settings(), { enabled: true, delta: true, safetyNetMs: 5000 });
    await writeFile(path, JSON.stringify({ delta: true, safetyNetMs: 99_000 }));
    assert.equal((await rollout(path).settings()).safetyNetMs, 10_000);
    await writeFile(path, JSON.stringify({ delta: false, safetyNetMs: 8000 }));
    assert.equal((await rollout(path).settings()).safetyNetMs, 500);
    await writeFile(path, JSON.stringify({ enabled: false }));
    assert.equal(await rollout(path).enabled(), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('state-sse-rollout.json absent (production): enabled defaults on but delta stays off, and so does an unreadable file', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'g211-rollout-absent-'));
  try {
    const missing = new StateSseRollout({ configPath: join(dir, 'nope', 'state-sse-rollout.json'), cacheMs: 0 });
    assert.deepEqual(await missing.settings(), { enabled: true, delta: false, safetyNetMs: 500 });
    assert.equal(await missing.enabled(), true);
    const broken = join(dir, 'broken.json');
    await writeFile(broken, '{not json');
    assert.deepEqual(await new StateSseRollout({ configPath: broken, cacheMs: 0 }).settings(), { enabled: false, delta: false, safetyNetMs: 500 });
    // With a relay present and the file absent, a viewer still takes the legacy path.
    const h = harness({ delta: false });
    h.broker.applySettings(await missing.settings());
    const response = h.open();
    await sleep(10);
    assert.equal(h.transport.subs.size, 0);
    assert.equal(frames(response, 'state').length, 1);
    closeAll(h.broker);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the DB fingerprint query ends with hp, sp, zeny, weight in the order mirrorFingerprint joins them', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes("supply_item_id,supply_item_amount,hp,sp,zeny,weight) `"));
});
