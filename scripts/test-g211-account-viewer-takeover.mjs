// Q7 (DECISIONS.md:506): a newly admitted device replaces the account's observer, not its resident character.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

class Response extends EventEmitter {
  writes = []; writableEnded = false; destroyed = false;
  writeHead(status, headers) { this.status = status; this.headers = headers; }
  write(chunk) { this.writes.push(String(chunk)); return true; }
  end(chunk) { if (chunk) this.writes.push(String(chunk)); this.writableEnded = true; }
  destroy() { this.destroyed = true; }
}
const frames = (r, type) => r.writes.join('').split('\n\n').filter(f => f.includes(`event: ${type}\n`));
function harness(t, options = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  let loads = 0, serial = 0;
  const broker = new StateSseBroker({ relay, loadState: async () => { loads++; throw Error('unexpected read'); }, ...options });
  broker.applySettings({ delta: true });
  t.after(() => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); });
  const open = (extra = {}) => {
    const { response = new Response(), request = new EventEmitter() } = extra;
    const accepted = broker.subscribe({ response, request, accountId: 1, characterId: 7, optIn: true, token: `device-${++serial}`, ...extra });
    return { response, request, accepted };
  };
  return { broker, relay, transport, open, get loads() { return loads; } };
}

for (const characterId of [7, 8]) test(`Q7: same account new device wins (new cid ${characterId})`, t => {
  const h = harness(t);
  const old = h.open();
  h.transport.emit(full(1));
  const fresh = h.open({ characterId });
  assert.equal(fresh.accepted, true, 'new device is not rejected by an account cap1');
  assert.equal(old.response.writableEnded, true, 'old account observer ended');
  assert.equal(frames(old.response, 'taken').length, 1);
  assert.equal(h.broker.viewers.size, 1);
  assert.equal(h.relay.channels.size, 1);
  assert.equal(h.relay.channels.get(characterId).refs, 1);
  if (characterId !== 7) {
    assert.deepEqual(h.transport.calls.find(c => c[0] === 'UNSUB'), ['UNSUB', 7, 'device-1']);
    assert.deepEqual(h.transport.calls.filter(c => c[0] === 'SUB' && c[1] === characterId), [['SUB', characterId, 'device-2']], 'never lend an old token to a different cid');
  }
  else assert.equal(h.transport.calls.filter(c => c[0] === 'UNSUB').length, 0, 'same-cid handoff keeps its relay ref');
  const before = old.response.writes.length;
  old.response.emit('close'); old.response.emit('drain');
  h.transport.emit(full(2, { zeny: 91 }, 'new-epoch', characterId));
  h.transport.emit(delta(3, { zeny: 92 }, 'new-epoch', characterId));
  assert.equal(old.response.writes.length, before);
  assert.equal(frames(fresh.response, 'full').length, 1);
  assert.match(frames(fresh.response, 'delta')[0], /"seq":3/);
  assert.match(frames(fresh.response, 'delta')[0], /"epoch":"new-epoch"/);
  assert.equal(h.loads, 0, 'broker handoff performs no read');
  fresh.response.emit('close');
  assert.equal(h.relay.channels.size, 0);
  assert.equal(h.broker.viewers.size, 0);
  assert.equal(h.broker.timer, null);
  assert.equal(h.broker.heartbeatTimer, null);
});

for (const maximumViewers of [1, 2, 3]) test(`net admission at C=${maximumViewers}: reject new accounts, replace existing`, t => {
  const h = harness(t, { maximumViewers });
  const old = h.open();
  for (let id = 2; id <= maximumViewers; id++) h.open({ accountId: id, characterId: id + 10 });
  assert.equal(h.broker.viewers.size, maximumViewers);
  const calls = h.transport.calls.length;
  const rejected = h.open({ accountId: 99, characterId: 99 });
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.response.status, 429);
  assert.equal(rejected.response.headers['retry-after'], '30');
  assert.deepEqual(JSON.parse(rejected.response.writes[0]), { error: 'state_stream_global_limit' });
  assert.equal(h.transport.calls.length, calls, 'no additional watch for rejection');
  assert.equal(h.loads, 0);
  assert.equal(old.response.writableEnded, false, 'rejected input preserves every old viewer');
  const fresh = h.open({ characterId: 8 });
  assert.equal(fresh.accepted, true, 'full node permits a net-zero account replacement');
  assert.equal(old.response.writableEnded, true);
  assert.equal(h.broker.viewers.size, maximumViewers);
});

for (const refusal of ['disabled', 'optIn', 'taken', 'resume', 'aborted']) test(`refused ${refusal} does not evict a healthy account holder`, t => {
  const h = harness(t), old = h.open();
  h.transport.emit(full(1));
  const calls = h.transport.calls.length;
  if (refusal === 'disabled') h.broker.settings.enabled = false;
  if (refusal === 'taken') h.broker.rememberTaken(8, 'lost-device');
  const request = Object.assign(new EventEmitter(), { aborted: refusal === 'aborted' });
  const fresh = h.open({ request, characterId: refusal === 'resume' ? 7 : 8,
    token: refusal === 'taken' ? 'lost-device' : 'next-device', resume: refusal === 'resume', optIn: refusal !== 'optIn' });
  assert.equal(fresh.accepted, false);
  assert.equal(old.response.writableEnded, false);
  assert.equal(h.broker.viewers.size, 1);
  assert.equal(h.transport.calls.length, calls);
  assert.equal(h.loads, 0);
  if (['taken', 'resume'].includes(refusal)) {
    assert.equal(fresh.response.status, 200);
    assert.equal(frames(fresh.response, 'taken').length, 1);
    assert.equal(fresh.response.writableEnded, true);
  }
});

for (const failure of ['writeHead', 'initialWrite', 'attach', 'snapshot', 'close', 'aborted'])
  test(`handoff ${failure}: release temporary same-cid ref without restoring old SSE`, t => {
    const h = harness(t);
    const old = h.open(), other = h.open({ accountId: 2, characterId: 9 });
    const response = new Response(), request = new EventEmitter();
    if (failure === 'writeHead') response.writeHead = () => { throw Error('injected header'); };
    if (failure === 'initialWrite') response.write = () => { throw Error('injected write'); };
    if (failure === 'close') response.writeHead = () => response.emit('close');
    if (failure === 'aborted') response.writeHead = () => { request.aborted = true; request.emit('aborted'); };
    if (failure === 'attach') {
      const subscribe = h.transport.subscribe.bind(h.transport);
      h.transport.subscribe = (cid, token) => { subscribe(cid, token); if (token === 'new-device') throw Error('injected attach'); };
    }
    if (failure === 'snapshot') h.transport.requestSnapshot = () => { throw Error('injected snapshot'); };
    const subscribe = () => h.open({ response, request, token: 'new-device' });
    if (['writeHead', 'attach', 'snapshot'].includes(failure)) assert.throws(subscribe, /injected/);
    else assert.equal(subscribe().accepted, false);
    assert.equal(old.response.writableEnded, true);
    assert.equal(other.response.writableEnded, false);
    assert.equal(h.broker.viewers.size, 1);
    assert.equal(h.relay.channels.has(7), false, 'no temporary relay channel survives any sync exit');
    assert.equal(h.relay.channels.get(9).refs, 1);
    assert.equal(h.broker.byCharacter.has(7), false);
    assert.equal(response.listenerCount('close') + response.listenerCount('error') + response.listenerCount('drain'), 0);
    assert.equal(request.listenerCount('aborted'), 0);
  });

for (const stalled of [false, true]) test(`takeover cleans old listeners; stalled=${stalled} determines destroy`, t => {
  const h = harness(t), old = h.open();
  h.transport.emit(full(1));
  old.response.write = chunk => { old.response.writes.push(String(chunk)); return false; };
  h.transport.emit(delta(2, { zeny: 1 }));
  const late = ['close', 'error', 'drain'].flatMap(name => old.response.listeners(name));
  if (!stalled) {
    old.response.emit('drain');
    old.response.write = Response.prototype.write;
  }
  const fresh = h.open();
  assert.equal(old.response.destroyed, stalled);
  assert.equal(old.response.writableEnded, true);
  assert.equal(old.response.eventNames().length, 0);
  assert.equal(old.request.eventNames().length, 0);
  for (const callback of late) callback();
  h.transport.emit(full(3));
  h.transport.emit(delta(4, { zeny: 9 }));
  assert.equal(h.broker.viewers.size, 1);
  assert.equal(h.relay.channels.get(7).refs, 1);
  assert.equal(frames(fresh.response, 'delta').length, 1);
});

// D31 r3: unlike a successful terminal write, write(false) must wait for drain or bounded destroy.
for (const outcome of ['drain', 'deadline']) test(`takeover terminal backpressure cleans old listeners after ${outcome}`, t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t, { congestedCloseMs: 30_000 }), old = h.open();
  h.transport.emit(full(1));
  old.response.write = chunk => { old.response.writes.push(String(chunk)); return false; };
  h.transport.emit(delta(2, { zeny: 1 }));
  const late = ['close', 'error', 'drain'].flatMap(name => old.response.listeners(name));
  old.response.emit('drain');
  const fresh = h.open();
  assert.equal(frames(old.response, 'taken').length, 1);
  assert.equal(old.response.writableEnded, false, 'false terminal write must not end before drain');
  assert.equal(old.response.destroyed, false);
  assert.equal(old.request.eventNames().length, 0);
  for (const name of ['close', 'error', 'drain']) assert.equal(old.response.listenerCount(name), 1, 'only terminal cleanup remains');
  assert.equal(h.broker.viewers.size, 1, 'terminal wait is outside the viewer quota');
  assert.equal(h.relay.channels.get(7).refs, 1);
  t.mock.timers.tick(29_999);
  assert.equal(old.response.writableEnded, false);
  assert.equal(old.response.destroyed, false, 'deadline must not fire early');
  if (outcome === 'drain') old.response.emit('drain');
  else t.mock.timers.tick(1);
  assert.equal(old.response.writableEnded, outcome === 'drain');
  assert.equal(old.response.destroyed, outcome === 'deadline');
  assert.equal(old.response.eventNames().length, 0);
  assert.equal(old.request.eventNames().length, 0);
  t.mock.timers.tick(30_000);
  assert.equal(old.response.destroyed, outcome === 'deadline', 'drain cancels the terminal deadline');
  for (const callback of late) callback();
  h.transport.emit(full(3));
  h.transport.emit(delta(4, { zeny: 9 }));
  assert.equal(h.broker.viewers.size, 1);
  assert.equal(h.relay.channels.get(7).refs, 1);
  assert.equal(fresh.response.destroyed, false);
  assert.equal(frames(fresh.response, 'delta').length, 1);
});

test('old in-flight result retains its slot until completion and never installs in the new viewer', { timeout: 3000 }, async t => {
  const release = Promise.withResolvers(), started = Promise.withResolvers();
  let signal;
  const h = harness(t, { maximumConcurrentLoads: 1, minimumLoadIntervalMs: 0,
    loadState: async (viewer, options) => {
      signal = options.signal; started.resolve(); await release.promise;
      return { status: 200, body: { character: { charId: viewer.characterId }, obsolete: true } };
    } });
  const old = h.open();
  h.transport.emit(full(1));
  h.broker.expectWake(7, 'accepted-command'); h.broker.wake({ characterId: 7 });
  await started.promise;
  const fresh = h.open();
  h.transport.emit(full(2));
  const writes = fresh.response.writes.length;
  assert.equal(old.response.writableEnded, true);
  assert.equal(signal.aborted, true);
  assert.equal(h.broker.activeWakeLoads + h.broker.activeLoads, 1, 'cannot cancel real SQL early');
  assert.equal(h.broker.expectedWakes.get(7).ids.has('accepted-command'), true, 'watcher loss is not command cancellation');
  release.resolve(); await turn();
  assert.equal(h.broker.activeWakeLoads + h.broker.activeLoads, 0);
  assert.equal(fresh.response.writes.length, writes);
  assert.equal([...h.broker.viewers][0].body.obsolete, undefined);
  fresh.response.emit('close'); fresh.response.emit('close');
  assert.equal(h.broker.pendingLoads.size + h.broker.wakeQueue.size + h.broker.wakeReads.size, 0);
  assert.equal(h.relay.channels.size, 0);
});

test('hub REJECT before baseline cleans the replacement and does not touch other accounts', t => {
  const h = harness(t), old = h.open(), other = h.open({ accountId: 2, characterId: 9 });
  const fresh = h.open({ token: 'rejected-device' });
  h.relay.handleReject({ cid: 7, token: 'rejected-device' });
  assert.equal(old.response.writableEnded, true);
  assert.equal(fresh.response.writableEnded, true);
  assert.equal(frames(fresh.response, 'reject').length, 1);
  assert.equal(h.relay.channels.has(7), false);
  assert.equal(h.broker.viewers.size, 1);
  h.transport.emit(full(1, {}, 'e1', 9));
  assert.equal(frames(other.response, 'full').length, 1);
  assert.equal(h.loads, 0);
});

test('hub EOF before baseline keeps the existing caller lock/reconnect contract, without a readback', t => {
  const h = harness(t), fresh = h.open();
  h.transport.up(false);
  assert.equal(h.relay.position(7), null);
  assert.equal(frames(fresh.response, 'full').length, 0);
  assert.equal(h.loads, 0);
  fresh.response.emit('close');
  assert.equal(h.relay.channels.size, 0);
  assert.equal(h.broker.viewers.size, 0);
});

test('bounded distinct accounts stay isolated and final closes release every channel', t => {
  const h = harness(t), connections = [];
  for (let id = 1; id <= 32; id++) connections.push(h.open({ accountId: id, characterId: id }));
  for (let id = 1; id <= 32; id++) h.transport.emit(full(1, { zeny: id }, 'distinct', id));
  for (let id = 1; id <= 32; id++) {
    const connection = connections[id - 1];
    assert.equal(frames(connection.response, 'full').length, 1);
    assert.match(frames(connection.response, 'full')[0], new RegExp(`"zeny":${id}[,}]`));
    connection.response.emit('close');
  }
  assert.equal(h.broker.viewers.size + h.relay.channels.size + h.broker.byCharacter.size, 0);
  assert.equal(h.broker.pendingLoads.size + h.broker.wakeQueue.size, 0);
  assert.equal(h.broker.timer, null);
  assert.equal(h.broker.heartbeatTimer, null);
});
