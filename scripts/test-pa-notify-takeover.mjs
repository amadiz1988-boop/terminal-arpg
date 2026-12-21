// G8L-211: wire level of the one-active-connection rule: SUB/RESUME/UNSUB carry the session token and the
// hub's TAKEN line reaches the relay (TcpHubTransport), plus the relay's own token bookkeeping.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

function transportHarness() {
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
  const transport = new TcpHubTransport({ port: 1, connect, random: () => 1, baseDelayMs: 500, maxDelayMs: 4000, setTimer: (fn) => ({ fn }), clearTimer: () => {} });
  transport.start();
  return { transport, sockets };
}

test('SUB and UNSUB carry the token; resume intent sends SUB without last sequence', () => {
  const { transport, sockets } = transportHarness();
  transport.subscribe(7, 'tok-a-aaaaaa');
  sockets[0].emit('connect');
  assert.deepEqual(sockets[0].written, ['SUB 7 tok-a-aaaaaa\n', 'CAPS\n'], 'PK-N5 1b: a viewer connection also asks CAPS');
  transport.subscribe(8, 'tok-b-bbbbbb');
  assert.equal(sockets[0].written.at(-1), 'SUB 8 tok-b-bbbbbb\n');
  transport.subscribe(8, 'tok-c-cccccc', true, 10);
  assert.equal(sockets[0].written.at(-1), 'SUB 8 tok-c-cccccc\n');
  transport.unsubscribe(8, 'tok-c-cccccc');
  assert.equal(sockets[0].written.at(-1), 'UNSUB 8 tok-c-cccccc\n');
  sockets[0].emit('close');
});

test('TAKEN <cid> <token> lines are delivered; malformed TAKEN lines are bad lines', () => {
  const { transport, sockets } = transportHarness();
  const taken = [];
  transport.onTaken((entry) => taken.push(entry));
  transport.subscribe(7, 'tok-a-aaaaaa');
  sockets[0].emit('connect');
  sockets[0].emit('data', 'TAKEN 7 tok-a-aaaaaa\nTAKEN x y\nTAKEN 7 bad/token\n');
  assert.deepEqual(taken, [{ cid: 7, token: 'tok-a-aaaaaa' }]);
  assert.equal(transport.metrics.badLines, 2);
});

test('drop forgets a subscription without sending UNSUB and closes the socket when it was the last', () => {
  const { transport, sockets } = transportHarness();
  transport.subscribe(7, 'tok-a-aaaaaa');
  sockets[0].emit('connect');
  const writes = sockets[0].written.length;
  transport.drop(7);
  assert.equal(sockets[0].written.length, writes);
  assert.equal(sockets[0].destroyed, true);
});

test('relay: a new token on a live channel sends SUB (takeover), the same token does not; UNSUB names the holder token', () => {
  const transport = new FakeTransport();
  const timers = [];
  const relay = new PaNotifyRelay({ transport, setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: () => {} });
  relay.subscribe(7, 'tok-a-aaaaaa');
  relay.subscribe(7, 'tok-a-aaaaaa');
  assert.equal(transport.calls.length, 1);
  relay.unsubscribe(7);
  relay.unsubscribe(7);
  relay.subscribe(7, 'tok-b-bbbbbb', { resume: false });
  assert.deepEqual(transport.calls.map((call) => call.join(' ')), ['SUB 7 tok-a-aaaaaa', 'UNSUB 7 tok-a-aaaaaa', 'SUB 7 tok-b-bbbbbb']);
  relay.unsubscribe(7);
  assert.deepEqual(transport.calls.at(-1), ['UNSUB', 7, 'tok-b-bbbbbb']);
});

test('relay: TAKEN for the holder token drops the channel without UNSUB; TAKEN for an old token only notifies', () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  const notified = [];
  relay.onTaken((entry) => notified.push(entry));
  relay.subscribe(7, 'tok-b-bbbbbb');
  transport.emit(full(1));
  transport.taken(7, 'tok-a-aaaaaa'); // the previous holder's token
  assert.equal(relay.channels.size, 1);
  assert.deepEqual(notified, [{ cid: 7, token: 'tok-a-aaaaaa' }]);
  transport.taken(7, 'tok-b-bbbbbb');
  assert.equal(relay.channels.size, 0);
  assert.equal(transport.subs.size, 0);
  assert.equal(transport.calls.some(([verb]) => verb === 'UNSUB'), false);
});

test('relay: the mirror is untrusted as soon as the hub goes down', () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  relay.subscribe(7, 'tok-a-aaaaaa');
  transport.up(true);
  transport.emit(full(3));
  assert.equal(relay.position(7).seq, 3);
  transport.up(false);
  assert.equal(relay.position(7), null);
  assert.equal(relay.replay(7, 'e1', 3), null, 'no replay from an untrusted mirror');
});
