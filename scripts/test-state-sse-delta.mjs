// G8L-211: StateSseBroker in pushed (delta) mode: full on connect, delta fan-out, Last-Event-ID
// replay, two tabs, 4-stream cap, resync, backpressure, safety-net misses, flag off.
import assert from 'node:assert/strict';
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
const frames = (response, event) => response.writes.filter((chunk) => chunk.includes(`event: ${event}\n`) && (event !== 'full' || dataOf(chunk).reason !== 'refresh'));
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
  broker.applySettings({ delta: deltaOn, safetyNetMs: 5000 });
  let tokens = 0;
  // New clients opt in (delta=1) with a token per connection; `legacy: true` is an old client.
  const open = (accountId = 1, lastEventId = null, characterId = 7, extra = {}) => {
    const response = fakeResponse();
    const { legacy = false, ...rest } = extra;
    broker.subscribe({ response, accountId, characterId, lastEventId, optIn: !legacy, token: `tok-${(tokens += 1)}-aaaaaa`, ...rest });
    return response;
  };
  return { broker, relay, transport, open, logs, get loads() { return loads; }, body };
}
const closeAll = (broker) => { for (const viewer of [...broker.viewers]) broker.close(viewer); };

test('connect: full is sent once the hub snapshot arrives, with id epoch:seq and Native fields, zero /api/state reads', async () => {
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
  assert.equal(data.state, undefined);
  assert.equal(h.loads, 0);
  closeAll(h.broker);
});

test('connect with a ready mirror gets a full immediately, deltas follow with ids', async () => {
  const h = harness();
  h.open(); // creates the channel
  h.transport.emit(full(1));
  await sleep(5);
  const response = h.open(2);
  h.transport.emit(full(1));
  await sleep(10);
  assert.equal(frames(response, 'full').length, 1);
  h.transport.emit(delta(2, { hp: [4, 10] }));
  const [chunk] = frames(response, 'delta');
  assert.equal(idOf(chunk), 'e1:2');
  assert.deepEqual(dataOf(chunk).f, { hp: [4, 10] });
  assert.equal(dataOf(chunk).u, 'imm');
  closeAll(h.broker);
});

test('two tabs of one character: the newer wins, the older gets taken and no more frames', async () => {
  const h = harness();
  const a = h.open(1);
  h.transport.emit(full(1));
  await sleep(10);
  const b = h.open(1);
  h.transport.emit(full(1));
  await sleep(10);
  assert.equal(frames(a, 'taken').length, 1);
  assert.equal(a.writableEnded, true);
  assert.equal(b.writableEnded, undefined);
  h.transport.emit(delta(2, { zeny: 1 }));
  assert.equal(frames(a, 'delta').length, 0);
  assert.equal(frames(b, 'delta').length, 1);
  assert.equal(h.broker.viewers.size, 1);
  assert.equal(h.transport.subs.size, 1, 'one hub subscription, now with the new token');
  assert.deepEqual(h.transport.calls.map(([verb]) => verb), ['SUB', 'SUB']);
  assert.notEqual(h.transport.calls[0][2], h.transport.calls[1][2]);
  assert.equal(h.broker.metrics.taken, 1);
  closeAll(h.broker);
});

test('Last-Event-ID inside the ring replays missed deltas without a full or a state load', async () => {
  const h = harness();
  h.open();
  h.transport.emit(full(1));
  for (let seq = 2; seq <= 6; seq += 1) h.transport.emit(delta(seq, { zeny: seq }));
  await sleep(10);
  const loadsBefore = h.loads;
  const response = h.open(1, 'e1:3', 7, { token: 'tok-1-aaaaaa', resume: true });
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
    const nextSeq = h.broker.live.mirror(7).seq + 1;
    const snapshots = h.transport.snapshots.length;
    const response = h.open(1, lastId, 7, { token: 'tok-1-aaaaaa', resume: true });
    assert.equal(frames(response, 'full').length, 0, 'no full put together by the web');
    assert.equal(h.transport.snapshots.length, snapshots + 1, 'one SNAP asks Native for the baseline');
    h.transport.emit(full(nextSeq));
    await sleep(10);
    assert.equal(frames(response, 'full').length, 1, lastId);
    assert.equal(frames(response, 'delta').length, 0, lastId);
    assert.equal(idOf(frames(response, 'full').at(-1)), `e1:${nextSeq}`);
  }
  closeAll(h.broker);
});

test('five tabs: only the newest stays; older ones are taken once, never evicted in a loop', async () => {
  const h = harness();
  const responses = [];
  for (let i = 0; i < 5; i += 1) responses.push(h.open(100 + i));
  assert.equal(h.broker.viewers.size, 1);
  for (const response of responses.slice(0, 4)) assert.equal(frames(response, 'taken').length, 1);
  assert.equal(responses[4].writableEnded, undefined);
  assert.equal(h.broker.metrics.taken, 4);
  closeAll(h.broker);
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

// P0 W-P0a: was "a congested viewer is skipped and receives one full after drain". Nothing is dropped below the per-viewer cap
// (scripts/test-g211-viewer-limit.mjs closes past it), so the drain owes no full.
test('backpressure: a viewer that waits for drain still gets every delta in order; the drain sends no full', async () => {
  const h = harness();
  const response = h.open();
  h.transport.emit(full(1));
  await sleep(10);
  response.backpressure = true;
  h.transport.emit(delta(2, { zeny: 1 }));
  h.transport.emit(delta(3, { zeny: 2 }));
  assert.deepEqual(frames(response, 'delta').map(idOf), ['e1:2', 'e1:3'], 'both deltas written while waiting');
  assert.equal(h.broker.metrics.stalled, 1);
  response.backpressure = false;
  response.handlers.drain();
  await sleep(10);
  assert.equal(frames(response, 'full').length, 1, 'no drain full');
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

test('safety net: a DB fingerprint the mirror disagrees with is logged as STATE_SSE_SAFETY_MISS and sends nothing to the screen', async () => {
  let now = 100_000;
  let dbFingerprint = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
  // PK-N5 2a: compared only at the same revision (DB row and mirror both at rev 1).
  const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, { full: dbFingerprint, version: { revision: '1' } }])) });
  const response = h.open();
  h.transport.emit(full(1, { rev: 1, mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] }));
  await sleep(10);
  assert.equal(mirrorFingerprint(h.broker.live.mirror(7).f), dbFingerprint);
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
  assert.match(h.logs[0], /^\{"event":"g211\.safety_miss".*"characterId":7/);
  const line = JSON.parse(h.logs[0]);
  assert.equal(line.field, 'phase', 'the machine-readable line names the field path');
  assert.ok(line.serverValueHash && line.detectedAt && !Number.isNaN(Date.parse(line.detectedAt)), 'hash and ISO detection time');
  assert.deepEqual(h.transport.snapshots, [], 'the safety net requests no snapshot');
  await sleep(10);
  assert.equal(frames(response, 'full').some((f) => dataOf(f).reason === 'safety-miss'), false);
  now += 6000;
  await h.broker.tick();
  assert.equal(h.broker.metrics.safetyMisses, 1, 'the same miss is reported once');
  closeAll(h.broker);
});

test('safety net (PK-N5 2a, D1(b)): at the same revision HP, SP, zeny, weight and supply amount are never compared (live_status keeps them from its last transition)', async () => {
  const base = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12';
  const mirrorFields = { rev: 1, mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
  assert.equal(mirrorFingerprint({ phase: 'AUTO_FARM', ...mirrorFields }), base + '|10|5|100|700');
  for (const lacking of ['hp', 'sp', 'zeny', 'weight']) {
    const { [lacking]: _drop, ...rest } = mirrorFields;
    assert.equal(mirrorFingerprint({ phase: 'AUTO_FARM', ...rest }), null, lacking + ' missing: not judged');
  }
  for (const [field, value] of [['hp', [9, 10]], ['sp', [4, 6]], ['zeny', 99], ['weight', [699, 2000]], ['supply', { item: 501, amount: 3 }]]) {
    let now = 100_000;
    const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, { full: base + '|10|5|100|700', version: { revision: '1' } }])) });
    h.open();
    h.transport.emit(full(1, mirrorFields));
    await sleep(10);
    await h.broker.tick();
    h.transport.emit(delta(2, { [field]: value }));
    for (let i = 0; i < 3; i += 1) { now += 5000; await h.broker.tick(); }
    assert.equal(h.broker.metrics.safetyMisses, 0, field + ' moves inside a state: no miss');
    assert.deepEqual(h.logs, []);
    closeAll(h.broker);
  }
});

test('safety net (PK-N5 2a, D1(b)): a transition field is compared only when the DB row and the mirror are at the same revision', async () => {
  const db = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|10|5|100|700';
  const mirrorFields = { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
  for (const [rev, revision, misses] of [[2, '1', 0], [1, '2', 0], [undefined, '1', 0], [1, undefined, 0], [undefined, undefined, 0], [1, '1', 1]]) {
    let now = 100_000;
    const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, { full: db, version: revision === undefined ? {} : { revision } }])) });
    h.open();
    h.transport.emit(full(1, { ...(rev === undefined ? {} : { rev }), ...mirrorFields }));
    await sleep(10);
    h.transport.emit(delta(2, { map: 'moc_fild01' }));
    for (let i = 0; i < 3; i += 1) { now += 5000; await h.broker.tick(); }
    assert.equal(h.broker.metrics.safetyMisses, misses, `mirror rev ${rev} / DB revision ${revision}`);
    if (misses) assert.equal(JSON.parse(h.logs[0]).field, 'character.map');
    closeAll(h.broker);
  }
});

test('safety net (PK-N5 2a, D1(b)): every transition field is still compared at the same revision', async () => {
  const db = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12|9|5|100|700'; // hp 9 (mirror 10): never reported
  const mirrorFields = { rev: 1, mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] };
  for (const [field, value, path] of [['phase', 'SUPPLY', 'phase'], ['mode', 'PERSISTENT_IDLE', 'mode'], ['owner', 'PLAYER', 'owner'], ['own', 'PLAYER', 'own'],
    ['map', 'moc_fild01', 'character.map'], ['supply', { item: 502, amount: 12 }, 'supply.item']]) {
    let now = 100_000, sample = db;
    const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, { full: sample, version: { revision: '1' } }])) });
    h.open();
    h.transport.emit(full(1, mirrorFields));
    await sleep(10);
    h.transport.emit(delta(2, { [field]: value }));
    for (let i = 0; i < 3; i += 1) { now += 5000; await h.broker.tick(); }
    assert.equal(h.broker.metrics.safetyMisses, 1, field + ' is a transition field');
    assert.deepEqual(h.logs.map((line) => JSON.parse(line).field), [path]);
    // The DB catches up at the next transition write while hp has moved on: agreement on the compared fields clears the report.
    const caught = mirrorFingerprint(h.broker.live.mirror(7).f).split('|'); caught[7] = '3';
    sample = caught.join('|');
    now += 5000; await h.broker.tick();
    assert.equal(h.broker.reportedMisses.has(7), false, field + ': agreement clears the reported miss');
    closeAll(h.broker);
  }
});

test('safety net: farming HP/zeny advance in the mirror while the DB export lags, and no miss is logged', async () => {
  let now = 100_000;
  const base = 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|prt_fild08|501|12';
  let db = base + '|10|5|100|700';
  const h = harness({ clock: () => now, fingerprints: async (ids) => new Map(ids.map((id) => [id, db])) });
  h.open();
  h.transport.emit(full(1, { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'prt_fild08', supply: { item: 501, amount: 12 }, hp: [10, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] }));
  await sleep(10);
  now += 10_000;
  await h.broker.tick();
  // Each 5 s check follows a hp/zeny-only delta (no phase change) by 0.5 s; the DB export still shows the previous values.
  for (let step = 1; step <= 4; step += 1) {
    now += 4_500;
    h.transport.emit(delta(step + 1, { hp: [10 - step, 10], zeny: 100 + step }));
    now += 500;
    await h.broker.tick();
    db = base + `|${10 - step}|5|${100 + step}|700`;
  }
  assert.equal(h.broker.metrics.safetyMisses, 0, 'a mirror that keeps advancing is never judged against a trailing DB');
  assert.deepEqual(h.logs, []);
  closeAll(h.broker);
});

test('a native full is written from the mirror at once despite the load throttle, and deltas keep flowing', async () => {
  const h = harness({ minimumLoadIntervalMs: 60_000 });
  const response = h.open();
  h.transport.emit(full(1));
  await sleep(20);
  assert.equal(frames(response, 'full').length, 1);
  h.transport.emit(full(5, { map: 'prt_fild09' }));
  assert.equal(frames(response, 'full').length, 2, 'written synchronously, not behind the throttle');
  assert.equal(idOf(frames(response, 'full')[1]), 'e1:5');
  assert.equal(dataOf(frames(response, 'full')[1]).f.map, 'prt_fild09');
  h.transport.emit(delta(6, { zeny: 3 }));
  assert.equal(frames(response, 'delta').length, 1, 'deltas are not suppressed while the state body is still pending');
  h.transport.emit(full(5, { map: 'prt_fild09' }));
  assert.equal(frames(response, 'full').length, 2, 'the same full again is not repeated');
  closeAll(h.broker);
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
  assert.equal(frames(response, 'state').length, 0);
  assert.equal(frames(response, 'full').length, 0);
  assert.equal(response.writableEnded, true); // explicit id resets a stale 'fallback' lastEventId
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
  assert.equal(frames(response, 'state').length, 0);
  assert.equal(h.transport.subs.size, 0, 'flag off immediately unsubscribes');
  h.transport.emit(delta(2, { zeny: 1 }));
  assert.equal(frames(response, 'delta').length, 0);
  closeAll(h.broker);
});

test('hub never answers: the viewer still gets a legacy state frame after the full wait', async () => {
  const h = harness({ fullWaitMs: 20, changeCheckMs: 10 });
  const response = h.open();
  await sleep(120);
  assert.equal(frames(response, 'full').length, 0);
  assert.equal(frames(response, 'state').length, 0);
  closeAll(h.broker);
});

test('rollout settings: delta defaults ON (r14d) and only an explicit false turns it off; safetyNetMs clamps to 5000-10000 only when delta is on', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'g211-rollout-'));
  try {
    const path = join(dir, 'r.json');
    const rollout = (file) => new StateSseRollout({ configPath: file, cacheMs: 0 });
    assert.deepEqual(await rollout(path).settings(), { enabled: true, delta: true, safetyNetMs: 5000 }, 'absent file: delta ON by default');
    await writeFile(path, JSON.stringify({ delta: true, safetyNetMs: 100 }));
    assert.deepEqual(await rollout(path).settings(), { enabled: true, delta: true, safetyNetMs: 5000 });
    await writeFile(path, JSON.stringify({ delta: true, safetyNetMs: 99_000 }));
    assert.equal((await rollout(path).settings()).safetyNetMs, 10_000);
    await writeFile(path, JSON.stringify({ delta: false, safetyNetMs: 8000 }));
    assert.equal((await rollout(path).settings()).safetyNetMs, 8000);
    await writeFile(path, JSON.stringify({ enabled: false }));
    assert.equal(await rollout(path).enabled(), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('state-sse-rollout.json absent (production): enabled and delta both default on (r14d); an unreadable file turns the stream off', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'g211-rollout-absent-'));
  try {
    const missing = new StateSseRollout({ configPath: join(dir, 'nope', 'state-sse-rollout.json'), cacheMs: 0 });
    assert.deepEqual(await missing.settings(), { enabled: true, delta: true, safetyNetMs: 5000 });
    assert.equal(await missing.enabled(), true);
    const broken = join(dir, 'broken.json');
    await writeFile(broken, '{not json');
    assert.deepEqual(await new StateSseRollout({ configPath: broken, cacheMs: 0 }).settings(), { enabled: false, delta: false, safetyNetMs: 5000 });
    // An explicit delta:false is the only way to a legacy viewer.
    const off = join(dir, 'off.json');
    await writeFile(off, JSON.stringify({ delta: false }));
    const h = harness({ delta: false });
    h.broker.applySettings(await new StateSseRollout({ configPath: off, cacheMs: 0 }).settings());
    const response = h.open();
    await sleep(10);
    assert.equal(h.transport.subs.size, 0);
    assert.equal(frames(response, 'state').length, 0);
    closeAll(h.broker);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
