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
  assert.equal(h.parsed.includes(oversized), false, 'oversized complete line must not reach JSON.parse');
  assert.deepEqual(h.parsed, [good]);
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

function sizedLine(bytes, character = 'x') {
  const shell = '{"text":""}';
  const available = bytes - shell.length;
  const width = Buffer.byteLength(character);
  return '{"text":"' + character.repeat(Math.floor(available / width)) + 'x'.repeat(available % width) + '"}';
}

for (const { name, size, character, chunks, accepted } of [
  { name: 'exact cap LF', size: LINE_CAP, character: 'x', chunks: line => [line + '\n'], accepted: true },
  { name: 'exact cap CRLF', size: LINE_CAP, character: '界', chunks: line => [line + '\r\n'], accepted: true },
  { name: 'exact cap split CRLF', size: LINE_CAP, character: '😀', chunks: line => [line.slice(0, 9), line.slice(9), '\r', '\n'], accepted: true },
  { name: 'over cap ASCII CRLF', size: LINE_CAP + 1, character: 'x', chunks: line => [line + '\r\n'], accepted: false },
  { name: 'over cap multi-byte LF', size: LINE_CAP + 1, character: '界', chunks: line => [line + '\n'], accepted: false },
  { name: 'over cap multi-byte CRLF', size: LINE_CAP + 1, character: '😀', chunks: line => [line + '\r', '\n'], accepted: false },
  { name: 'CR inside payload counts', size: LINE_CAP + 1, character: 'x', chunks: line => [line.slice(0, -1), '\r', line.slice(-1) + '\n'], accepted: false },
]) {
  test(`byte boundary: ${name}`, (t) => {
    const h = harness(t);
    const line = sizedLine(size, character);
    for (const chunk of chunks(line)) h.feed(chunk);
    h.feed(good + '\n');
    assert.deepEqual(h.parsed, accepted ? [line, good] : [good]);
    assert.equal(h.events.length, accepted ? 2 : 1);
    assert.equal(h.transport.metrics.badLines, accepted ? 0 : 1);
  });
}

for (const tail of [good, 'TAKEN 7 page.a', 'REJECT 7 page.a', 'PONG']) {
  test(`discarded line cannot smuggle a tail: ${tail}`, (t) => {
    const h = harness(t), taken = [], rejected = [];
    h.transport.onTaken(event => taken.push(event));
    h.transport.onReject(event => rejected.push(event));
    h.feed('x'.repeat(LINE_CAP + 1));
    h.feed(tail + '\r');
    h.feed('\n' + good + '\n');
    assert.deepEqual(h.parsed, [good]);
    assert.deepEqual(h.events.map(event => event.seq), [1]);
    assert.deepEqual(taken, []);
    assert.deepEqual(rejected, []);
    assert.equal(h.transport.metrics.badLines, 1);
  });
}

test('multiple bad lines count independently; normal controls keep their existing path', (t) => {
  const h = harness(t), taken = [], rejected = [];
  h.transport.onTaken(event => taken.push(event));
  h.transport.onReject(event => rejected.push(event));
  const huge = sizedLine(LINE_CAP + 1);
  h.feed(huge + '\n' + huge + '\r\n\nPONG\r\nTAKEN 7 page.a\nREJECT 7 page.a\r\n' + good + '\n');
  assert.deepEqual(h.parsed, [good]);
  assert.deepEqual(h.events.map(event => event.seq), [1]);
  assert.deepEqual(taken, [{ cid: 7, token: 'page.a' }]);
  assert.deepEqual(rejected, [{ cid: 7, token: 'page.a' }]);
  assert.equal(h.transport.metrics.badLines, 2);
});

test('byte counting visits each newly received piece once, never an accumulated prefix', (t) => {
  const h = harness(t), counted = [];
  const byteLength = Buffer.byteLength;
  t.mock.method(Buffer, 'byteLength', (text, ...args) => {
    counted.push(text);
    return byteLength(text, ...args);
  });
  h.feed(good + '\n');
  const parts = [good.slice(0, 9), good.slice(9, 20), good.slice(20)];
  for (let index = 0; index < parts.length; index += 1) h.feed(parts[index] + (index === parts.length - 1 ? '\n' : ''));
  assert.deepEqual(counted, [good, ...parts]);
  assert.equal(h.events.length, 2);
});

for (const prefix of ['x'.repeat(LINE_CAP + 1), good.slice(0, 20)]) {
  test(`reconnect resets ${prefix.length > LINE_CAP ? 'discard' : 'partial byte count'} state`, (t) => {
    const h = harness(t);
    h.feed(prefix);
    h.sockets[0].emit('close');
    h.timers.shift()();
    h.sockets[1].emit('connect');
    h.feed(sizedLine(LINE_CAP) + '\n');
    assert.equal(h.parsed.length, 1);
    assert.equal(h.events.length, 1);
    assert.equal(h.transport.metrics.badLines, prefix.length > LINE_CAP ? 1 : 0);
  });
}
