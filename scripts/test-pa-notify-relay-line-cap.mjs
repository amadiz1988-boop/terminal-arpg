// Wire contract: notify-wire-protocol.md, Connection (UTF-8, 64 KiB, LF/CRLF).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';

const LINE_CAP = 64 * 1024;
const good = '{"v":1,"t":"full","cid":7,"epoch":"e1","seq":1,"f":{}}';

function harness(t) {
  const sockets = [], events = [], parsed = [], timers = [];
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (line, ...args) => { parsed.push(line); return parse(line, ...args); });
  const transport = new TcpHubTransport({
    port: 1, setTicker: () => ({}), clearTicker() {},
    setTimer: (fn) => { timers.push(fn); return {}; }, clearTimer() {},
    connect() {
      const socket = new EventEmitter();
      socket.write = () => true;
      socket.destroy = () => { socket.destroyed = true; };
      socket.setEncoding = () => {};
      sockets.push(socket);
      return socket;
    },
  });
  transport.onEvent((event) => events.push(event));
  transport.subscribe(7, 'page.a');
  transport.start();
  sockets[0].emit('connect');
  t.after(() => transport.stop());
  return { transport, sockets, events, parsed, timers, feed: (text) => sockets.at(-1).emit('data', text) };
}

test('one chunk: oversized complete JSON is rejected before parsing or dispatch', (t) => {
  const h = harness(t);
  const oversized = JSON.stringify({ v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 90, f: { text: 'x'.repeat(LINE_CAP) } });
  h.feed(oversized + '\n' + good + '\n');
  assert.deepEqual(h.parsed, [good], 'oversized complete line must not reach JSON.parse');
  assert.deepEqual(h.events.map(event => event.seq), [1], 'oversized line must not dispatch or acknowledge ownership');
  assert.equal(h.transport.metrics.badLines, 1);
  assert.equal(h.sockets[0].destroyed, undefined, 'discarding a bad line must not disconnect the shared hub');
});

test('across chunks: unfinished UTF-8 line is rejected as soon as bytes exceed the cap', (t) => {
  const h = harness(t);
  const prefix = '{"text":"' + '界'.repeat(22_000);
  assert.ok(prefix.length < LINE_CAP, 'fixture stays under the old UTF-16 limit');
  assert.ok(Buffer.byteLength(prefix) > LINE_CAP, 'fixture exceeds the wire byte limit');
  h.feed(prefix.slice(0, 10_000));
  assert.equal(h.transport.metrics.badLines, 0);
  h.feed(prefix.slice(10_000));
  assert.equal(h.transport.metrics.badLines, 1, 'unfinished multi-byte line must be counted before its newline arrives');
  h.feed('x'.repeat(LINE_CAP));
  h.feed(good + '\n' + good + '\n');
  assert.deepEqual(h.parsed, [good], 'discard through the first newline, not just the overflowing prefix');
  assert.deepEqual(h.events.map(event => event.seq), [1]);
  assert.equal(h.transport.metrics.badLines, 1, 'one bad line is counted once across any number of chunks');
});
