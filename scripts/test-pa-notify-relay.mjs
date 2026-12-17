// G8L-211: PaNotifyRelay (epoch/seq mirror, ring, gap/resync) and TcpHubTransport (backoff, re-SUB).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { PaNotifyRelay, TcpHubTransport, createPaNotifyRelayFromEnv } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection, mergeFields } from '../ops/ro-stack/pa-live-projection.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

function relayHarness(options = {}) {
  const transport = new FakeTransport();
  let now = 1000;
  const timers = [];
  const relay = new PaNotifyRelay({
    transport, clock: () => now,
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimer: (timer) => { timer.cleared = true; },
    ...options,
  });
  const live = createLiveProjection({ relay, clock: () => now });
  const events = [];
  relay.onEvent((event) => events.push(event));
  return { relay, live, transport, events, timers, tick: (ms) => { now += ms; } };
}

test('combat-only legacy subscribe hints cannot issue another upstream SUB or SNAP', () => {
  const { relay, live, transport } = relayHarness();
  relay.subscribe(7, 'page.a');
  transport.emit(full(10));
  const mirror = live.mirror(7);
  relay.subscribe(7, 'page.a', { combatBase: true });
  assert.deepEqual(transport.calls, [['SUB', 7, 'page.a']], 'same owner attachment never requests combat history');
  assert.deepEqual(transport.snapshots, []);
  assert.deepEqual(live.mirror(7), mirror);
  relay.unsubscribe(7);
  assert.equal(transport.subs.size, 1, 'the remaining viewer keeps ownership');
  relay.unsubscribe(7);
  assert.equal(transport.subs.size, 0, 'last viewer still releases Native');
});

test('state stream ignores retired combat=base query while forwarding live combat and state resync', { timeout: 10_000 }, async () => {
  const { relay, transport } = relayHarness();
  transport.up(true);
  relay.subscribe(7, 'page.a');
  transport.emit(full(10));
  const writes = [];
  const response = { writeHead() {}, once() {}, end() {}, write(chunk) { writes.push(String(chunk)); return true; } };
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000,
    loadState: async () => { throw new Error('combat must never read state'); }, log() {} });
  broker.applySettings({ delta: true });
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'page.a', request: { url: '/api/state/stream?combat=base' } });
  try {
    assert.deepEqual(transport.calls, [['SUB', 7, 'page.a']], 'query cannot trigger combat-only resubscription');
    const combat = { v: 1, t: 'combat', cid: 7, aid: 1, epoch: 'e1', k: 'gap', cs: 12, from: 1, to: 11, reason: 'RING_EVICTED' };
    transport.emit(combat);
    assert.ok(writes.some(chunk => chunk.includes('event: combat')), 'combat gaps still reach the existing consumer');
    assert.deepEqual(transport.snapshots, [7], 'combat cannot request SNAP (the one SNAP is the late viewer connect)');
    assert.equal(transport.calls.length, 1, 'combat cannot request SUB');
    transport.emit(delta(13, { hp: [9, 10] }));
    assert.ok(writes.some(chunk => chunk.includes('event: resync')), 'state seq gaps retain resync');
    transport.emit(full(14));
    assert.equal(relay.position(7).seq, 14, 'state baseline still recovers');
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.unsubscribe(7); }
});

test('mergeFields merges objects one level and replaces arrays/scalars', () => {
  assert.deepEqual(mergeFields({ hp: [1, 2], supply: { item: 1, amount: 5 } }, { hp: [3, 2], supply: { amount: 4 } }), { hp: [3, 2], supply: { item: 1, amount: 4 } });
});

test('full then in-order deltas update the mirror and are published', () => {
  const { relay, live, transport, events } = relayHarness();
  relay.subscribe(7);
  assert.equal(relay.position(7), null, 'no mirror before the first full');
  transport.emit(full(10));
  transport.emit(delta(11, { hp: [5, 10] }));
  transport.emit(delta(12, { phase: 'SUPPLY' }));
  const mirror = live.mirror(7);
  assert.equal(mirror.seq, 12);
  assert.deepEqual(mirror.f.hp, [5, 10]);
  assert.equal(mirror.f.phase, 'SUPPLY');
  assert.deepEqual(events.map((event) => `${event.type}:${event.seq}`), ['full:10', 'delta:11', 'delta:12']);
  assert.equal(relay.metrics.events, 3);
});

test('duplicate and stale deltas are dropped without a resync', () => {
  const { relay, live, transport, events } = relayHarness();
  relay.subscribe(7);
  transport.emit(full(10));
  transport.emit(delta(11, { zeny: 5 }));
  transport.emit(delta(11, { zeny: 99 }));
  transport.emit(delta(9, { zeny: 99 }));
  assert.equal(live.mirror(7).f.zeny, 5);
  assert.equal(relay.metrics.dropped, 2);
  assert.equal(relay.metrics.gaps, 0);
  assert.equal(events.length, 2);
});

test('a gap emits resync and drops deltas until the next full, without snapshot retries', () => {
  const { relay, live, transport, events, tick } = relayHarness();
  relay.subscribe(7);
  transport.emit(full(10));
  transport.emit(delta(13, { zeny: 1 }));
  assert.equal(relay.metrics.gaps, 1);
  assert.deepEqual(events.at(-1), { type: 'resync', cid: 7, epoch: 'e1', expected: 11, got: 13, reason: 'gap' });
  assert.deepEqual(transport.snapshots, []);
  assert.equal(relay.position(7), null, 'mirror untrusted while awaiting the full');
  transport.emit(delta(14, { zeny: 2 }));
  assert.equal(transport.snapshots.length, 0, 'no SNAP outside connect');
  tick(1500);
  transport.emit(delta(15, { zeny: 3 }));
  assert.equal(transport.snapshots.length, 0, 'no retry after the old retry window');
  transport.emit(full(16, { zeny: 9 }));
  assert.equal(relay.position(7).seq, 16);
  transport.emit(delta(17, { zeny: 10 }));
  assert.equal(live.mirror(7).f.zeny, 10);
});

test('an epoch change resets the mirror, resyncs, and accepts the new epoch full', () => {
  const { relay, transport, events } = relayHarness();
  relay.subscribe(7);
  transport.emit(full(500));
  transport.emit(delta(1, { zeny: 1 }, 'e2'));
  assert.equal(events.at(-1).reason, 'epoch');
  assert.equal(relay.position(7), null);
  assert.equal(relay.metrics.resets, 1);
  transport.emit(full(1, {}, 'e2'));
  assert.equal(relay.position(7).epoch, 'e2');
  assert.equal(relay.position(7).seq, 1);
});

test('events for unsubscribed characters or malformed events are dropped', () => {
  const { relay, transport, events } = relayHarness();
  relay.subscribe(7);
  transport.emit(full(1, {}, 'e1', 8));
  transport.emit({ v: 2, t: 'full', cid: 7, epoch: 'e', seq: 1, f: {} });
  transport.emit({ v: 1, t: 'delta', cid: 7, epoch: 'e', seq: 'x', f: {} });
  transport.emit(null);
  assert.equal(relay.metrics.dropped, 4);
  assert.equal(events.length, 0);
  transport.emit(delta(1, {}));
  assert.equal(relay.metrics.dropped, 5, 'delta before any full is dropped');
});

test('ring keeps 64 events: replay bridges inside it and refuses outside it', () => {
  const { relay, transport } = relayHarness();
  relay.subscribe(7);
  transport.emit(full(0));
  for (let seq = 1; seq <= 70; seq += 1) transport.emit(delta(seq, { zeny: seq }));
  assert.equal(relay.replay(7, 'e1', 70).length, 0);
  assert.deepEqual(relay.replay(7, 'e1', 66).map((event) => event.seq), [67, 68, 69, 70]);
  assert.equal(relay.replay(7, 'e1', 6).length, 64);
  assert.equal(relay.replay(7, 'e1', 5), null, 'older than the ring');
  assert.equal(relay.replay(7, 'other', 70), null);
  assert.equal(relay.replay(7, 'e1', 71), null, 'client ahead of the mirror');
});

test('hub reconnect marks mirrors untrusted until the re-SUB full arrives', () => {
  const { relay, transport } = relayHarness();
  relay.subscribe(7);
  transport.up(true);
  transport.emit(full(3));
  assert.equal(relay.healthy, true);
  transport.up(false);
  assert.equal(relay.healthy, false);
  transport.up(true);
  assert.equal(relay.position(7), null);
  transport.emit(full(9));
  assert.equal(relay.position(7).seq, 9);
});

test('last viewer immediately unsubscribes without a linger timer', () => {
  const { relay, transport, timers } = relayHarness();
  relay.subscribe(7); relay.subscribe(7); relay.unsubscribe(7);
  assert.equal(transport.subs.size, 1);
  relay.unsubscribe(7); assert.equal(transport.subs.size, 0); assert.equal(relay.channels.size, 0); assert.equal(timers.length, 0);
  relay.subscribe(7); assert.equal(transport.subs.size, 1); relay.unsubscribe(7);
  assert.equal(transport.subs.size, 0); relay.stop();
});

function fakeConnector() {
  const sockets = [];
  const connect = () => {
    const socket = Object.assign(new EventEmitter(), {
      written: [], setEncoding() {}, setNoDelay() {},
      write(chunk) { this.written.push(chunk); return true; },
      destroy() { this.destroyed = true; },
    });
    sockets.push(socket);
    return socket;
  };
  return { sockets, connect };
}

function transportHarness(extra = {}) {
  const { sockets, connect } = fakeConnector();
  const delays = [];
  const timers = [];
  const transport = new TcpHubTransport({
    port: 1, connect, random: () => 1, baseDelayMs: 500, maxDelayMs: 4000,
    setTimer: (fn, ms) => { delays.push(ms); const timer = { fn }; timers.push(timer); return timer; },
    clearTimer: (timer) => { timer.cleared = true; },
    ...extra,
  });
  return { transport, sockets, delays, timers };
}

test('transport opens nothing until the first subscription (idle cost zero)', () => {
  const { transport, sockets, timers } = transportHarness();
  transport.start();
  assert.equal(sockets.length, 0);
  assert.equal(timers.length, 0);
  transport.subscribe(7);
  assert.equal(sockets.length, 1);
});

test('transport re-SUBs everything on connect, parses JSON lines, ignores noise', () => {
  const { transport, sockets } = transportHarness();
  const seen = [];
  transport.onEvent((event) => seen.push(event));
  transport.start();
  transport.subscribe(7);
  transport.subscribe(8);
  sockets[0].emit('connect');
  // PK-N5 1b: every connection asks CAPS (SVC) after its SUBs.
  assert.deepEqual(sockets[0].written, ['SUB 7\n', 'SUB 8\n', 'CAPS\n']);
  transport.subscribe(9);
  assert.equal(sockets[0].written.at(-1), 'SUB 9\n');
  const line = `${JSON.stringify(delta(1, { zeny: 1 }))}\n`;
  sockets[0].emit('data', line.slice(0, 20));
  sockets[0].emit('data', line.slice(20) + 'garbage\n{bad\n' + line);
  assert.equal(seen.length, 2);
  assert.equal(transport.metrics.badLines, 2);
  transport.requestSnapshot(7);
  assert.equal(sockets[0].written.at(-1), 'SNAP 7\n');
  transport.unsubscribe(9);
  assert.equal(sockets[0].written.at(-1), 'UNSUB 9\n');
});

test('transport rejects the retired wire prefix without consuming the next JSON frame', () => {
  const { transport, sockets } = transportHarness();
  const seen = [], event = delta(1, { zeny: 1 });
  transport.onEvent(value => seen.push(value));
  transport.start(); transport.subscribe(7); sockets[0].emit('connect');
  sockets[0].emit('data', `PA_EVT_V1 ${JSON.stringify(event)}\n${JSON.stringify(event)}\n`);
  assert.deepEqual(seen, [event]);
  assert.equal(transport.metrics.badLines, 1);
  transport.stop();
});

test('retired auxiliary reset does not emit or change the current state mirror', () => {
  const { relay, live, transport, events } = relayHarness();
  relay.subscribe(7);
  transport.emit(full(10));
  const before = live.mirror(7);
  transport.emit({ v: 1, t: 'reset', cid: 7, epoch: 'e1', info: { stat: { remainingSeconds: 80 } } });
  assert.deepEqual(events.map(event => event.type), ['full']);
  assert.deepEqual(live.mirror(7), before);
  assert.equal(relay.metrics.dropped, 1);
});

test('transport reconnects with exponential jittered backoff and re-SUBs', () => {
  let now = 0;
  const { transport, sockets, delays, timers } = transportHarness({ clock: () => now });
  const states = [];
  transport.onState((up) => states.push(up));
  transport.start();
  transport.subscribe(7);
  sockets[0].emit('connect');
  sockets[0].emit('close');
  assert.deepEqual(states, [true, false]);
  assert.deepEqual(delays, [500]);
  timers[0].fn();
  assert.equal(transport.metrics.reconnects, 1);
  assert.equal(sockets.length, 2);
  sockets[1].emit('close'); // refused: never connected
  sockets[1].emit('error', new Error('refused'));
  assert.deepEqual(delays, [500, 1000]);
  timers[1].fn();
  sockets[2].emit('close');
  timers[2].fn();
  sockets[3].emit('close');
  assert.deepEqual(delays, [500, 1000, 2000, 4000]);
  timers[3].fn();
  sockets[4].emit('close');
  assert.equal(delays.at(-1), 4000, 'capped');
  timers[4].fn();
  sockets[5].emit('connect');
  assert.deepEqual(sockets[5].written, ['SUB 7\n', 'CAPS\n'], 're-SUB (and CAPS, PK-N5 1b) after reconnect');
  sockets[5].emit('close');
  // G8L-211 P0 F166 (was: `500, 'backoff resets after a successful connect'`): a connect that is dropped at once is not stable.
  assert.equal(delays.at(-1), 4000, 'a connection that dropped at once does not reset the backoff');
  timers[5].fn();
  sockets[6].emit('connect');
  now += 10_000;
  sockets[6].emit('close');
  assert.equal(delays.at(-1), 500, 'backoff resets after a connection that stayed up for stableMs');
});

test('backoff jitter stays within [delay/2, delay]', () => {
  const lows = transportHarness({ random: () => 0 });
  lows.transport.start();
  lows.transport.subscribe(7);
  lows.sockets[0].emit('close');
  assert.equal(lows.delays[0], 250);
});

test('last unsubscribe tears the socket and any pending reconnect down', () => {
  const { transport, sockets, timers } = transportHarness();
  transport.start();
  transport.subscribe(7);
  sockets[0].emit('connect');
  transport.unsubscribe(7);
  assert.equal(sockets[0].destroyed, true);
  transport.subscribe(7);
  sockets[1].emit('close');
  assert.equal(timers.length, 1);
  transport.unsubscribe(7);
  assert.equal(timers[0].cleared, true);
});

test('relay is absent without PERSISTENT_AGENT_EVENT_PORT and never connects with the flag off', () => {
  assert.equal(createPaNotifyRelayFromEnv({}), null);
  assert.equal(createPaNotifyRelayFromEnv({ PERSISTENT_AGENT_EVENT_PORT: 'x' }), null);
  const { sockets, connect } = fakeConnector();
  const relay = createPaNotifyRelayFromEnv({ PERSISTENT_AGENT_EVENT_PORT: '45000' }, { connect });
  assert.ok(relay);
  assert.equal(sockets.length, 0, 'constructing the relay opens no connection');
  relay.stop();
});

test('hub port never collides with the wake channels: 39110/39111 and the configured result wake port are refused, 39112 works', () => {
  const warnings = [];
  const options = (extra) => ({ warn: (line) => warnings.push(line), ...extra });
  for (const env of [
    { PERSISTENT_AGENT_EVENT_PORT: '39110' },
    { PERSISTENT_AGENT_EVENT_PORT: '39111' },
    { PERSISTENT_AGENT_EVENT_PORT: '40002', PERSISTENT_AGENT_RESULT_WAKE_PORT: '40002' },
  ]) {
    const { sockets, connect } = fakeConnector();
    assert.equal(createPaNotifyRelayFromEnv(env, options({ connect })), null);
    assert.equal(sockets.length, 0);
  }
  assert.equal(warnings.length, 3);
  // G8L-211 PK-N1: the UDP command wake is retired, so the old PERSISTENT_AGENT_WAKE_PORT no longer reserves a port.
  const retired = createPaNotifyRelayFromEnv({ PERSISTENT_AGENT_EVENT_PORT: '40001', PERSISTENT_AGENT_WAKE_PORT: '40001' }, options(fakeConnector()));
  assert.ok(retired);
  retired.stop();
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /PA_NOTIFY_PORT_COLLISION/);
  const { connect } = fakeConnector();
  const relay = createPaNotifyRelayFromEnv({ PERSISTENT_AGENT_EVENT_PORT: '39112', PERSISTENT_AGENT_WAKE_PORT: '39110', PERSISTENT_AGENT_RESULT_WAKE_PORT: '39111' }, options({ connect }));
  assert.ok(relay);
  relay.stop();
  assert.equal(createPaNotifyRelayFromEnv({}, options({})), null, 'no default port: absent unless configured');
});
