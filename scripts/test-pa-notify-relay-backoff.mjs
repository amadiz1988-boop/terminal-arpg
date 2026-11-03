// G8L-211 P0 (W-P0b, F166 relay side): the relay's reconnect to Native converges and its re-SUB is paced.
// Before: TcpHubTransport reset `attempt` to 0 at every TCP connect, so a hub that accepts and then drops the node again (what
// Native does on a node-buffer overflow) was retried at the first backoff step forever (probe P03, g211-relay-audit/probes/
// p03-relay-kick-reconnect.mjs: 39 connects and 7,800 SUB lines in 20 s, attempt 1 at the end), and every connect re-sent all
// SUBs at once (1000 characters = one 76 KB burst). Now: the backoff is forgotten only after a connection stayed up for stableMs
// (10 s), and the re-SUB goes out in a window of at most subWindow (256) unanswered lines, released by the answer (any frame or
// control line of that character), never by a timer; the existing 5 s PING ticker frees a line nobody answered after silenceMs.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import test from 'node:test';
import { TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';

const fullLine = (cid, seq = 1) => JSON.stringify({ v: 1, t: 'full', cid, epoch: 'e1', seq, f: { hp: [1, 1] } }) + '\n';

// Fake sockets and a fake clock/timer queue so connect, drop and wait are exact.
function harness(options = {}) {
  let now = 0;
  const sockets = [], reconnects = [], tickers = [];
  const connect = () => {
    const socket = Object.assign(new EventEmitter(), {
      written: [], setEncoding() {}, setNoDelay() {},
      write(chunk) { this.written.push(...String(chunk).split('\n').filter(Boolean)); return true; },
      destroy() { this.destroyed = true; },
    });
    sockets.push(socket);
    return socket;
  };
  const transport = new TcpHubTransport({
    port: 1, connect, random: () => 1, clock: () => now,
    setTimer: (fn, ms) => { const timer = { fn, ms, at: now + ms }; reconnects.push(timer); return timer; },
    clearTimer: (timer) => { timer.cleared = true; },
    setTicker: (fn, ms) => { const ticker = { fn, ms }; tickers.push(ticker); return ticker; },
    clearTicker: (ticker) => { ticker.cleared = true; },
    ...options,
  });
  const subs = (socket) => socket.written.filter((line) => line.startsWith('SUB '));
  // The hub drops the node `upMs` after the TCP connect, then the pending reconnect timer fires.
  const cycle = (upMs) => {
    const socket = sockets.at(-1);
    socket.emit('connect');
    now += upMs;
    socket.emit('close');
    const timer = reconnects.at(-1);
    now = timer.at; timer.fn();
    return timer.ms;
  };
  const tick = (ms) => { now += ms; const ticker = tickers.at(-1); if (ticker && !ticker.cleared) ticker.fn(); };
  return { transport, sockets, reconnects, tickers, subs, cycle, tick, advance: (ms) => { now += ms; }, now: () => now };
}

test('T-F166-1: a hub that accepts and drops again is retried with a growing delay (0.5 s doubling to 30 s), not at the first step', () => {
  const h = harness();
  h.transport.start();
  h.transport.subscribe(7, 'page.a');
  const delays = [];
  for (let i = 0; i < 9; i += 1) delays.push(h.cycle(100));
  assert.deepEqual(delays, [500, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
  assert.ok(h.transport.attempt >= 6, `attempt ${h.transport.attempt}`);
  // Within a minute of fake time the node connected at most 10 times (it was 120 times a minute).
  const fresh = harness();
  fresh.transport.start(); fresh.transport.subscribe(7, 'page.a');
  let connects = 1;
  while (fresh.now() < 60_000) { fresh.cycle(100); connects += 1; }
  assert.ok(connects <= 10, `${connects} connects in 60 s`);
});

test('T-F166-1b: a reconnect that never reaches TCP connect keeps backing off too (unchanged)', () => {
  const h = harness();
  h.transport.start();
  h.transport.subscribe(7, 'page.a');
  const delays = [];
  for (let i = 0; i < 4; i += 1) { const socket = h.sockets.at(-1); socket.emit('close'); const timer = h.reconnects.at(-1); delays.push(timer.ms); h.advance(timer.ms); timer.fn(); }
  assert.deepEqual(delays, [500, 1000, 2000, 4000]);
});

test('T-F166-2: a connection that stayed up for stableMs earns the first step again; one that did not, keeps the backoff', () => {
  for (const [upMs, expected] of [[9_999, 4000], [10_000, 500], [60_000, 500]]) {
    const h = harness();
    h.transport.start();
    h.transport.subscribe(7, 'page.a');
    for (let i = 0; i < 3; i += 1) h.cycle(100); // attempt 3: the next delay would be 4000
    assert.equal(h.cycle(upMs), expected, `up ${upMs} ms -> next delay ${expected}`);
  }
});

test('T-F166-2b: stableMs is configurable and defaults to 10 s', () => {
  assert.equal(harness().transport.stableMs, 10_000);
  const h = harness({ stableMs: 1000 });
  h.transport.start(); h.transport.subscribe(7, 'page.a');
  h.cycle(100); h.cycle(100);
  assert.equal(h.cycle(1000), 500);
});

test('T-F166-2c: when nobody wants the hub any more (last unsubscribe or drop) the backoff starts over for the next session', () => {
  for (const leave of [(t) => t.unsubscribe(7, 'page.a'), (t) => t.drop(7)]) {
    const h = harness();
    h.transport.start();
    h.transport.subscribe(7, 'page.a');
    for (let i = 0; i < 3; i += 1) h.cycle(100);
    leave(h.transport);
    h.transport.subscribe(8, 'page.b');
    assert.equal(h.cycle(100), 500);
  }
});

// Real TCP, scaled down (probe P03 with baseDelayMs 30, stableMs 1000): the fake Native accepts the node, answers every SUB with a
// full and drops it 20 ms later. The seventh connect cannot come sooner than the sum of the smallest waits of the doubling backoff
// (15 + 30 + 60 + 120 + 240 + 240 ms = 705 ms); the old relay got there in about 6 x (30 + 20) ms.
test('T-F166-1c: real TCP, hub kicks the node 20 ms after every connect: connects slow down', async (t) => {
  const connectTimes = [], sockets = new Set();
  let transport;
  const hub = net.createServer((socket) => {
    sockets.add(socket);
    connectTimes.push(Date.now());
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
        const match = /^SUB (\d+)/.exec(line);
        if (match) socket.write(fullLine(Number(match[1])));
      }
    });
    const kick = setTimeout(() => socket.destroy(), 20);
    socket.once('close', () => { clearTimeout(kick); sockets.delete(socket); });
  });
  t.after(async () => {
    try { transport?.stop(); }
    finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => hub.close(resolve));
    }
  });
  await new Promise((resolve) => hub.listen(0, '127.0.0.1', resolve));
  transport = new TcpHubTransport({ host: '127.0.0.1', port: hub.address().port, baseDelayMs: 30, maxDelayMs: 480, stableMs: 1000 });
  transport.start();
  for (let cid = 1; cid <= 20; cid += 1) transport.subscribe(cid, `page.${cid}`);
  const started = Date.now();
  let guard, poll;
  try {
    await new Promise((resolve, reject) => {
      guard = setTimeout(() => reject(new Error(`only ${connectTimes.length} connects in 8 s`)), 8000);
      poll = setInterval(() => { if (connectTimes.length >= 7) resolve(); }, 5);
    });
  } finally { clearTimeout(guard); clearInterval(poll); }
  const elapsed = connectTimes[6] - started;
  assert.ok(elapsed >= 705, `7th connect after ${elapsed} ms (>= 705 ms of backoff)`);
  assert.ok(transport.attempt >= 5, `attempt ${transport.attempt}`);
});

// ---- SUB window -------------------------------------------------------------------------------------------------------------

function windowed(count, options = {}) {
  const h = harness(options);
  h.transport.start();
  for (let cid = 1; cid <= count; cid += 1) h.transport.subscribe(cid, `page.${cid}`);
  const socket = h.sockets[0];
  socket.emit('connect');
  const sent = () => new Set(h.subs(socket).map((line) => Number(line.split(' ')[1])));
  const answer = (cid) => socket.emit('data', fullLine(cid));
  return { ...h, socket, sent, answer };
}

test('T-F166-3: 1000 characters reconnect through a window of 256 unanswered SUBs; every answer releases the next', () => {
  const w = windowed(1000);
  assert.equal(w.sent().size, 256, 'the first burst is the window');
  for (let cid = 1; cid <= 1000; cid += 1) {
    const answered = cid - 1;
    assert.equal(w.sent().size, Math.min(1000, 256 + answered), `after ${answered} answers`);
    assert.ok(w.sent().size - answered <= 256, `${w.sent().size - answered} unanswered lines (<= 256)`);
    w.answer(cid);
  }
  assert.equal(w.sent().size, 1000, 'every character was sent');
  assert.equal(w.subs(w.socket).length, 1000, 'and exactly once');
});

test('T-F166-3b: REJECT, TAKEN and gone also release a slot (the character was answered)', () => {
  const w = windowed(300);
  assert.equal(w.sent().size, 256);
  w.socket.emit('data', 'REJECT 1 page.1\n');
  assert.equal(w.sent().size, 257);
  w.socket.emit('data', 'TAKEN 2 page.2\n');
  assert.equal(w.sent().size, 258);
  w.socket.emit('data', JSON.stringify({ v: 1, t: 'gone', cid: 3, epoch: 'e1', seq: 1, r: 'NOT_RESIDENT' }) + '\n');
  assert.equal(w.sent().size, 259);
  w.socket.emit('data', JSON.stringify({ v: 1, t: 'delta', cid: 4, epoch: 'e1', seq: 2, f: { hp: [1, 1] } }) + '\n');
  assert.equal(w.sent().size, 260, 'any frame of that character counts');
});

test('T-F166-3c: a character that is never answered is released by the existing PING ticker after silenceMs and counted', () => {
  const w = windowed(260);
  assert.equal(w.sent().size, 256);
  assert.equal(w.tickers.length, 1, 'one ticker: the PING one');
  w.advance(10_000); w.socket.emit('data', 'PONG\n'); // the hub is alive, only these characters are silent
  w.tick(4_999);
  assert.equal(w.sent().size, 256, 'not released before silenceMs');
  w.tick(1); // 15 s after the lines were sent
  assert.equal(w.transport.metrics.subTimeouts, 256);
  assert.equal(w.sent().size, 260, 'the waiting characters are sent once the stuck ones are freed');
  assert.equal(w.tickers.length, 1, 'still the one ticker');
});

test('T-F166-3d: a SUB the user just made goes out at once, even with the window full', () => {
  const w = windowed(400);
  w.transport.subscribe(9999, 'page.9999');
  assert.ok(w.sent().has(9999), 'sent at once');
  assert.equal(w.sent().size, 257);
});

test('T-F166-3e: a character that leaves while queued is never sent; unsubscribing a sent one frees its slot', () => {
  const w = windowed(300);
  w.transport.unsubscribe(300, 'page.300');
  w.transport.drop(299);
  w.transport.unsubscribe(1, 'page.1');
  assert.equal(w.sent().has(300), false);
  assert.equal(w.sent().has(299), false);
  assert.equal(w.sent().size, 257, 'the freed slot let the next queued character (257) go; 299 and 300 were skipped');
  assert.ok(w.sent().has(257));
  w.transport.drop(2); // the hub moved on (TAKEN) before answering: its slot is free too
  assert.equal(w.sent().size, 258);
  assert.ok(w.sent().has(258));
});

test('T-F166-3f: a reconnect starts over; lines of the lost connection do not hold slots', () => {
  const w = windowed(300);
  w.socket.emit('close');
  const timer = w.reconnects.at(-1); w.advance(timer.ms); timer.fn();
  const second = w.sockets[1];
  second.emit('connect');
  assert.equal(w.subs(second).length, 256, 'a fresh window on the new connection');
  assert.equal(new Set(w.subs(second)).size, 256);
});

test('T-F166-3g: up to subWindow characters go out at once (nothing is held back below the window)', () => {
  const w = windowed(256);
  assert.equal(w.sent().size, 256);
  const small = windowed(5);
  assert.equal(small.sent().size, 5);
});
