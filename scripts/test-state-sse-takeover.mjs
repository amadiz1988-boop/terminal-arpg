// G8L-211 review fixes: hub-down mirror, legacy fingerprint, per-viewer delta opt-in, congested/stale
// viewers, and the one-active-connection-per-character rule (taken / resume / cross-node via the hub).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker, mirrorFingerprint } from '../ops/ro-stack/state-sse.mjs';
import { FakeHub, FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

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
const frames = (response, event) => response.writes.filter((chunk) => chunk.includes(`event: ${event}\n`) && (event !== 'full' || !chunk.includes('\"reason\":\"refresh\"')));
const closeAll = (broker) => { for (const viewer of [...broker.viewers]) broker.close(viewer); };
const body = { character: { charId: 7 }, running: true };

function node({ hub = null, clock = Date.now, lingerMs = 60_000, flag = true, ...options } = {}) {
  const transport = hub ? hub.connect() : new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock, lingerMs });
  transport.up(true);
  const logs = [];
  let loads = 0;
  const broker = new StateSseBroker({
    relay, clock, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => { loads += 1; return { status: 200, body: { ...body } }; },
    log: (line) => logs.push(line),
    ...options,
  });
  if (flag) broker.applySettings({ delta: true, safetyNetMs: 5000 });
  let count = 0;
  const open = (extra = {}) => {
    const response = fakeResponse();
    const { legacy = false, accountId = 1, characterId = 7, lastEventId = null, ...rest } = extra;
    broker.subscribe({ response, accountId, characterId, lastEventId, optIn: !legacy, token: `tok-${(count += 1)}-aaaaaa`, ...rest });
    return response;
  };
  return { transport, relay, broker, open, logs, get loads() { return loads; } };
}

test('hub down: the mirror is untrusted, pushed viewers get no periodic reload / state frame (r14b) and no safety miss is counted', async () => {
  let now = 100_000;
  const fingerprint = { legacy: 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|m|1|2', full: 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|m|1|2|10|5|100|700' };
  const n = node({ clock: () => now, fullWaitMs: 20, checkChanges: async (ids) => new Map(ids.map((id) => [id, fingerprint])) });
  const response = n.open();
  n.transport.emit(full(1, { mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'm', supply: { item: 1, amount: 2 }, hp: [9, 10], sp: [5, 6], zeny: 100, weight: [700, 2000] }));
  await sleep(10);
  assert.ok(n.relay.position(7));
  assert.equal(frames(response, 'full').length, 1);
  n.transport.up(false);
  assert.equal(n.relay.position(7), null, 'untrusted the moment the hub drops');
  const loadsBefore = n.loads;
  now += 70_000;
  body.n = 1;
  await n.broker.tick();
  await n.broker.tick();
  await sleep(10);
  assert.equal(n.broker.metrics.safetyMisses, 0, 'no miss against a stale mirror');
  assert.deepEqual(n.logs, []);
  assert.equal(frames(response, 'state').length, 0, 'no reload and no state frame while the hub is down: the client locks / redirects instead');
  assert.equal(n.loads, loadsBefore, 'no /api/state read at all while the hub is down');
  assert.equal(frames(response, 'full').length, 1, 'no new full carrying the stale mirror');
  n.transport.up(true);
  assert.equal(n.relay.position(7), null, 'still untrusted until the hub answers the re-SUB');
  n.transport.emit(full(9, { hp: [8, 10] }));
  assert.equal(n.relay.position(7).seq, 9);
  closeAll(n.broker);
  delete body.n;
});

test('flag off: legacy viewers are rejected and fingerprint changes do no work', async () => {
  let now = 1_000_000;
  let fingerprint = { legacy: 'A|B|C|D|m|1|2', full: 'A|B|C|D|m|1|2|10|5|100|700' };
  const n = node({ flag: false, clock: () => now, refreshMs: 10_000_000, checkChanges: async (ids) => new Map(ids.map((id) => [id, fingerprint])) });
  const response = n.open({ legacy: true });
  await sleep(10);
  assert.equal(frames(response, 'state').length, 0);
  assert.equal(n.loads, 0); assert.equal(n.broker.viewers.size, 0);
  await n.broker.tick(); // baseline
  const loadsBefore = n.loads;
  for (const tail of ['|9|5|100|700', '|10|4|100|700', '|10|5|99|700', '|10|5|100|699']) {
    fingerprint = { ...fingerprint, full: `A|B|C|D|m|1|2${tail}` };
    now += 600;
    await n.broker.tick();
    await sleep(5);
  }
  assert.equal(n.loads, loadsBefore, 'hp/sp/zeny/weight movement reloads nobody');
  fingerprint = { legacy: 'A|B|C|D|m2|1|2', full: 'A|B|C|D|m2|1|2|10|5|100|700' };
  now += 600;
  await n.broker.tick();
  await sleep(10);
  assert.equal(n.loads, loadsBefore, 'original fields also never trigger timer reads');
  closeAll(n.broker);
});

test('flag off: plain-string fingerprint changes also never reload', async () => {
  let now = 1_000_000;
  let fingerprint = 'A|B|C|D|m|1|2';
  const n = node({ flag: false, clock: () => now, refreshMs: 10_000_000, checkChanges: async (ids) => new Map(ids.map((id) => [id, fingerprint])) });
  n.open({ legacy: true });
  await sleep(10);
  await n.broker.tick();
  const loadsBefore = n.loads;
  fingerprint = 'A|B|C|D|m2|1|2';
  now += 600;
  await n.broker.tick();
  await sleep(10);
  assert.equal(n.loads, loadsBefore);
  closeAll(n.broker);
});

test('delta is required: an old client is rejected while a new one receives Native pushes', async () => {
  const n = node();
  const old = n.open({ legacy: true });
  await sleep(10);
  assert.equal(frames(old, 'state').length, 0);
  assert.equal(old.writableEnded, true); assert.equal(n.loads, 0);
  assert.equal(n.transport.subs.size, 0, 'legacy viewer does not subscribe to the hub');
  const fresh = n.open({ accountId: 2 });
  n.transport.emit(full(1));
  await sleep(10);
  assert.equal(frames(fresh, 'full').length, 1);
  assert.equal(frames(fresh, 'state').length, 0);
  n.transport.emit(delta(2, { zeny: 1 }));
  assert.equal(frames(old, 'delta').length + frames(old, 'full').length, 0, 'old client never sees full/delta');
  assert.equal(frames(fresh, 'delta').length, 1);
  assert.equal(n.broker.viewers.size, 1, 'only the Native subscriber is admitted');
  closeAll(n.broker);
});

test('flag off rejects new clients and resumes without loading or attaching the hub', async () => {
  const n = node({flag: false});
  for (const options of [{}, {}, {token: 'tok-1-aaaaaa', resume: true}]) {
    const r = n.open(options);
    assert.equal(r.writableEnded, true);
    assert.equal(frames(r, 'state').length + frames(r, 'full').length + frames(r, 'taken').length, 0);
  }
  await sleep(10);
  assert.equal(n.loads, 0); assert.equal(n.broker.viewers.size, 0);
  assert.equal(n.transport.subs.size, 0); assert.equal(n.relay.channels.size, 0);
});

test('a last id for another character is ignored and the connect gets a full', async () => {
  const n = node();
  n.open();
  n.transport.emit(full(0));
  for (let seq = 1; seq <= 5; seq += 1) n.transport.emit(delta(seq, { zeny: seq }));
  await sleep(10);
  const same = n.open({ lastEventId: 'e1:3', lastCid: '7', token: 'tok-1-aaaaaa', resume: true });
  await sleep(10);
  assert.equal(frames(same, 'full').length, 0, 'same character: replay');
  assert.equal(frames(same, 'delta').length, 2);
  const snapshots = n.transport.snapshots.length;
  const other = n.open({ lastEventId: 'e1:3', lastCid: '8', token: 'tok-1-aaaaaa', resume: true });
  assert.equal(frames(other, 'full').length, 0, 'no replay and no full put together by the web');
  assert.equal(n.transport.snapshots.length, snapshots + 1, 'one SNAP asks Native for the baseline');
  n.transport.emit(full(6));
  await sleep(10);
  assert.equal(frames(other, 'full').length, 1, 'the Native full is delivered');
  assert.equal(frames(other, 'delta').length, 0);
  closeAll(n.broker);
});

// P0 W-P0a X06 (T-X06-2): was "congested for more than congestedCloseMs". A write that returned false starts the wait (stalledAt);
// still waiting for drain after 30 s closes the viewer (stalledClosed, rA stall_time); a drain clears it, so a later wait starts afresh.
test('a viewer still waiting for drain after congestedCloseMs is closed and its subscription released; a drain restarts the wait', async () => {
  let now = 1_000_000;
  const n = node({ clock: () => now, congestedCloseMs: 30_000 });
  const response = n.open();
  n.transport.emit(full(1));
  await sleep(10);
  response.backpressure = true;
  n.transport.emit(delta(2, { zeny: 1 }));
  assert.equal(n.broker.metrics.stalled, 1);
  now += 20_000;
  response.backpressure = false;
  response.handlers.drain(); // drained after 20 s: the wait is over
  now += 5_000;
  response.backpressure = true;
  n.transport.emit(delta(3, { zeny: 2 })); // a new wait from here
  assert.equal(frames(response, 'delta').length, 2, 'both deltas written, none dropped');
  now += 29_900;
  await n.broker.tick();
  assert.equal(n.broker.viewers.size, 1, '29.9 s into the second wait: still open (the first wait does not count)');
  now += 100;
  await n.broker.tick();
  assert.equal(n.broker.viewers.size, 0, '30 s waiting for drain: closed');
  assert.equal(response.writableEnded, true);
  assert.equal(n.broker.metrics.stalledClosed, 1);
  assert.ok(n.logs.some((line) => line.startsWith('STATE_SSE_STALLED cid=7 ')), 'traced');
  assert.equal(n.relay.channels.has(7), false, 'subscription released immediately');
  n.relay.stop();
});

test('a viewer whose socket is gone is swept, and the hub gets UNSUB <cid> <token> once the holder is gone', async () => {
  const n = node({ lingerMs: 10 });
  const response = n.open({ token: 'tok-gone-aaaa' });
  n.transport.emit(full(1));
  await sleep(5);
  response.socket = { destroyed: true };
  await n.broker.tick();
  assert.equal(n.broker.viewers.size, 0);
  assert.equal(n.broker.metrics.staleClosed, 1);
  await sleep(40);
  assert.deepEqual(n.transport.calls.at(-1), ['UNSUB', 7, 'tok-gone-aaaa']);
  assert.equal(n.transport.subs.size, 0);
});

test('a heartbeat write that throws closes the viewer', async () => {
  const n = node({ heartbeatMs: 10, lingerMs: 5 });
  const response = n.open();
  n.transport.emit(full(1));
  await sleep(5);
  response.write = () => { throw new Error('EPIPE'); };
  await sleep(40);
  assert.equal(n.broker.viewers.size, 0);
  assert.equal(n.broker.metrics.staleClosed, 1);
});

test('two tabs: the newer wins, the older gets taken and no more frames; five tabs leave only the newest', async () => {
  const n = node();
  const a = n.open();
  n.transport.emit(full(1));
  await sleep(10);
  const b = n.open();
  n.transport.emit(full(1));
  await sleep(10);
  assert.equal(frames(a, 'taken').length, 1);
  assert.equal(a.writableEnded, true);
  n.transport.emit(delta(2, { zeny: 1 }));
  assert.equal(frames(a, 'delta').length, 0);
  assert.equal(frames(b, 'delta').length, 1);
  assert.deepEqual(n.transport.calls.map(([verb]) => verb), ['SUB', 'SUB']);
  assert.notEqual(n.transport.calls[0][2], n.transport.calls[1][2]);
  const rest = [n.open(), n.open(), n.open()];
  assert.equal(n.broker.viewers.size, 1);
  assert.equal(frames(b, 'taken').length, 1);
  for (const response of rest.slice(0, 2)) assert.equal(frames(response, 'taken').length, 1);
  assert.equal(n.broker.metrics.taken, 4);
  closeAll(n.broker);
});

test('takeover button: after being taken, a fresh connection (new token) takes the character back', async () => {
  const n = node();
  const a = n.open({ token: 'tok-a-aaaaaa' });
  n.transport.emit(full(1));
  await sleep(10);
  const b = n.open({ token: 'tok-b-bbbbbb' });
  assert.equal(frames(a, 'taken').length, 1);
  const button = n.open({ token: 'tok-c-cccccc' });
  n.transport.emit(full(1));
  await sleep(10);
  assert.equal(frames(b, 'taken').length, 1, 'the connection that had won now loses');
  assert.equal(frames(button, 'taken').length, 0);
  assert.equal(n.broker.viewers.size, 1);
  assert.equal(frames(button, 'full').length, 1);
  closeAll(n.broker);
});

test('screen off/on: the same token resumes when nobody else took over, and is taken when somebody did', async () => {
  const n = node();
  const a = n.open({ token: 'tok-a-aaaaaa' });
  n.transport.emit(full(1));
  await sleep(10);
  a.handlers.close(); // phone sleeps: the connection drops
  assert.equal(n.broker.viewers.size, 0);
  const resumed = n.open({ token: 'tok-a-aaaaaa', resume: true });
  n.transport.emit(full(2));
  await sleep(10);
  assert.equal(frames(resumed, 'taken').length, 0, 'nobody took over: resume works');
  assert.equal(frames(resumed, 'full').length, 1);
  resumed.handlers.close();
  const other = n.open({ token: 'tok-b-bbbbbb' });
  await sleep(10);
  const late = n.open({ token: 'tok-a-aaaaaa', resume: true });
  assert.equal(frames(late, 'taken').length, 1, 'overlay instead of stealing the character back');
  assert.equal(frames(late, 'full').length, 0);
  assert.equal(late.writableEnded, true);
  assert.equal(n.broker.viewers.size, 1);
  assert.equal(other.writableEnded, undefined);
  closeAll(n.broker);
});

test('cross-node takeover through the hub: node B takes the character, node A closes its stream with taken and stays out', async () => {
  const hub = new FakeHub({ f: { phase: 'AUTO_FARM', hp: [10, 10] } });
  const A = node({ hub });
  const B = node({ hub });
  const a = A.open({ token: 'tok-a-aaaaaa' });
  await sleep(10);
  assert.equal(frames(a, 'full').length, 1);
  hub.push(7, { hp: [9, 10] });
  assert.equal(frames(a, 'delta').length, 1);
  const b = B.open({ token: 'tok-b-bbbbbb' });
  await sleep(10);
  assert.equal(frames(a, 'taken').length, 1, 'TAKEN from the hub reached node A');
  assert.equal(a.writableEnded, true);
  assert.equal(frames(b, 'taken').length, 0);
  assert.equal(frames(b, 'full').length, 1);
  assert.equal(A.relay.channels.size, 0, 'node A forgot the subscription');
  assert.equal(hub.holders.get(7).token, 'tok-b-bbbbbb');
  hub.push(7, { hp: [8, 10] });
  assert.equal(frames(a, 'delta').length, 1, 'node A gets nothing more');
  assert.equal(frames(b, 'delta').length, 1);
  const late = A.open({ token: 'tok-a-aaaaaa', resume: true });
  assert.equal(frames(late, 'taken').length, 1, 'the old tab wakes up: taken, not a steal-back');
  assert.equal(hub.holders.get(7).token, 'tok-b-bbbbbb');
  const button = A.open({ token: 'tok-a-newnewnew' });
  await sleep(10);
  assert.equal(frames(b, 'taken').length, 1, 'the button on node A takes it back; node B is told');
  assert.equal(frames(button, 'taken').length, 0);
  assert.equal(hub.holders.get(7).token, 'tok-a-newnewnew');
  for (const { broker, relay } of [A, B]) { closeAll(broker); relay.stop(); }
});

test('resume against a node that never saw the takeover sends SUB and takes the current holder over', async () => {
  const hub = new FakeHub();
  const A = node({ hub, lingerMs: 5 });
  const B = node({ hub, lingerMs: 5 });
  const a = A.open({ token: 'tok-a-aaaaaa' });
  await sleep(10);
  a.handlers.close(); // phone off
  await sleep(30); // linger over: node A sent UNSUB, the hub holds nobody
  assert.equal(hub.holders.has(7), false);
  const b = B.open({ token: 'tok-b-bbbbbb' });
  await sleep(10);
  const late = A.open({ token: 'tok-a-aaaaaa', resume: true });
  await sleep(10);
  assert.equal(frames(late, 'taken').length, 0);
  assert.equal(frames(late, 'full').length, 1);
  assert.equal(hub.holders.get(7).token, 'tok-a-aaaaaa');
  assert.equal(frames(b, 'taken').length, 1);
  for (const { broker, relay } of [A, B]) { closeAll(broker); relay.stop(); }
});

test('resume with nobody holding: the hub grants it', async () => {
  const hub = new FakeHub();
  const A = node({ hub, lingerMs: 5 });
  const a = A.open({ token: 'tok-a-aaaaaa' });
  await sleep(10);
  a.handlers.close();
  await sleep(30);
  const back = A.open({ token: 'tok-a-aaaaaa', resume: true });
  await sleep(10);
  assert.equal(frames(back, 'taken').length, 0);
  assert.equal(frames(back, 'full').length, 1);
  assert.equal(hub.holders.get(7).token, 'tok-a-aaaaaa');
  closeAll(A.broker);
  A.relay.stop();
});

test('hub reconnect re-sends SUB for the holder and receives a new full', async () => {
  const hub = new FakeHub();
  const A = node({ hub });
  const a = A.open({ token: 'tok-a-aaaaaa' });
  await sleep(10);
  A.transport.disconnect();
  assert.equal(A.relay.position(7), null);
  hub.holders.set(7, { token: 'tok-other-xxxx', conn: hub.connect() }); // another node took it while we were away
  A.transport.reconnect();
  await sleep(10);
  assert.equal(A.transport.calls.at(-1)[0], 'SUB');
  assert.equal(frames(a, 'taken').length, 0);
  assert.equal(hub.holders.get(7).token, 'tok-a-aaaaaa');
  assert.equal(A.relay.position(7).seq, 2);
  closeAll(A.broker);
  A.relay.stop();
});

test('the safety query has only the extended expression in mirrorFingerprint order', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.ok(!source.includes("COALESCE(map,''),supply_item_id,supply_item_amount),"), 'legacy expression removed');
  assert.ok(source.includes("COALESCE(supply_item_id,''),COALESCE(supply_item_amount,''),"));
  assert.ok(source.includes("COALESCE(hp,''),COALESCE(sp,''),COALESCE(zeny,''),COALESCE(weight,''),"));
  const fields = { phase: 'AUTO_FARM', mode: 'AUTO_FARM', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'm', supply: {}, hp: [1, 2], sp: [3, 4], zeny: 5, weight: [6, 7] };
  assert.equal(mirrorFingerprint(fields), 'AUTO_FARM|AUTO_FARM|SERVER_AGENT|SERVER_AGENT|m|||1|3|5|6');
});
