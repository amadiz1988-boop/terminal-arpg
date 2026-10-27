import {nativeTestRelay} from './g211-notify-fixtures.mjs';
// G8L-211 review2 fixes: PING/PONG + 15 s downlink watchdog, `gone`, limit-before-takeover, client cid guard.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createLiveProjection } from '../ops/ro-stack/pa-live-projection.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

function liveHarness() {
  const sockets = [];
  const tickers = [];
  let now = 0;
  const connect = () => {
    const socket = Object.assign(new EventEmitter(), {
      written: [], setEncoding() {}, setNoDelay() {},
      write(chunk) { this.written.push(chunk); return true; },
      destroy() { this.destroyed = true; },
    });
    sockets.push(socket);
    return socket;
  };
  const transport = new TcpHubTransport({
    port: 1, connect, random: () => 1, setTimer: (fn) => ({ fn }), clearTimer: () => {},
    clock: () => now,
    setTicker: (fn, ms) => { const ticker = { fn, ms }; tickers.push(ticker); return ticker; },
    clearTicker: (ticker) => { ticker.cleared = true; },
  });
  // Advance the fake clock in 5 s steps, firing the live ticker like setInterval would.
  const advance = (ms) => {
    for (let left = ms; left > 0; left -= 5000) {
      now += Math.min(5000, left);
      const ticker = tickers.at(-1);
      if (ticker && !ticker.cleared) ticker.fn();
    }
  };
  return { transport, sockets, tickers, advance };
}

test('PING goes out every 5 s while connected; PONG is accepted and is not a bad line', () => {
  const { transport, sockets, tickers, advance } = liveHarness();
  transport.start();
  transport.subscribe(7, 'tok-aaaaaaaa');
  assert.equal(tickers.length, 0, 'no ticker before the connection is up');
  sockets[0].emit('connect');
  assert.equal(tickers.length, 1);
  assert.equal(tickers[0].ms, 5000);
  advance(5000);
  assert.equal(sockets[0].written.at(-1), 'PING\n');
  sockets[0].emit('data', 'PONG\n');
  advance(5000);
  assert.equal(sockets[0].written.filter((line) => line === 'PING\n').length, 2);
  assert.equal(transport.metrics.badLines, 0);
});

test('15 s without any downlink destroys the socket, reports hub down and reconnects with SUB', () => {
  const { transport, sockets, tickers, advance } = liveHarness();
  const states = [];
  transport.onState((up) => states.push(up));
  transport.start();
  transport.subscribe(7, 'tok-aaaaaaaa');
  sockets[0].emit('connect');
  sockets[0].emit('data', JSON.stringify(full(5)) + '\n');
  advance(10_000);
  sockets[0].emit('data', 'PONG\n'); // activity at t=10 s resets the window
  advance(10_000); // t=20 s: 10 s of silence, still fine
  assert.equal(sockets[0].destroyed, undefined);
  advance(10_000); // t=30 s: 20 s of silence > 15 s
  assert.equal(sockets[0].destroyed, true);
  assert.deepEqual(states, [true, false]);
  assert.equal(transport.metrics.silenceResets, 1);
  assert.equal(tickers.at(-1).cleared, true, 'ticker cleared with the socket');
  assert.notEqual(transport.timer, null, 'backoff reconnect scheduled');
  transport.timer.fn();
  assert.equal(sockets.length, 2);
  sockets[1].emit('connect');
  assert.equal(sockets[1].written[0], 'SUB 7 tok-aaaaaaaa\n');
  assert.deepEqual(states, [true, false, true]);
});

test('stop() and the last unsubscribe clear the ping ticker', () => {
  const a = liveHarness();
  a.transport.start();
  a.transport.subscribe(7);
  a.sockets[0].emit('connect');
  a.transport.stop();
  assert.equal(a.tickers[0].cleared, true);
  const b = liveHarness();
  b.transport.start();
  b.transport.subscribe(7);
  b.sockets[0].emit('connect');
  b.transport.unsubscribe(7);
  assert.equal(b.tickers[0].cleared, true);
});

test('gone empties the mirror, clears the ring, resyncs viewers; the next full restores it', () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  const live = createLiveProjection({ relay });
  const events = [];
  relay.onEvent((event) => events.push(event));
  relay.subscribe(7);
  transport.emit(full(10));
  transport.emit(delta(11, { zeny: 5 }));
  assert.ok(relay.position(7));
  transport.emit({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 12, ts: 1, r: 'logout' });
  assert.equal(relay.position(7), null);
  assert.equal(relay.replay(7, 'e1', 10), null);
  assert.equal(events.at(-1).type, 'gone');
  assert.equal(events.at(-1).seq, 12);
  assert.equal(relay.metrics.dropped, 0);
  transport.emit(delta(13, { zeny: 6 }));
  assert.equal(relay.position(7), null, 'deltas are not trusted until a full');
  transport.emit(full(14, { zeny: 9 }));
  assert.equal(live.mirror(7).f.zeny, 9);
});

const fakeResponse = () => {
  const response = { writes: [], status: null, writeHead(code) { response.status = code; }, write(chunk) { response.writes.push(String(chunk)); return true; }, end() { response.writableEnded = true; }, once() {} };
  return response;
};

test('a 429 does not take the character from the old window; a replacing window is not counted against the limit', () => {
  const broker = new StateSseBroker({
    relay: nativeTestRelay(), heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, maximumViewersPerAccount: 1,
    loadState: async () => ({ status: 200, body: {} }),
  });
  broker.applySettings({delta: true});
  const first = fakeResponse();
  assert.equal(broker.subscribe({ response: first, accountId: 1, characterId: 7, optIn: true, token: 'tok-1-aaaaaa' }), true);
  const other = fakeResponse();
  assert.equal(broker.subscribe({ response: other, accountId: 1, characterId: 8, optIn: true, token: 'tok-2-aaaaaa' }), false);
  assert.equal(other.status, 429);
  assert.equal(first.writableEnded, undefined, 'old window untouched by the rejected request');
  assert.equal(broker.metrics.taken, 0);
  const again = fakeResponse();
  assert.equal(broker.subscribe({ response: again, accountId: 1, characterId: 7, optIn: true, token: 'tok-3-aaaaaa' }), true, 'same character replaces, so the limit allows it');
  assert.equal(first.writableEnded, true);
  assert.equal(broker.metrics.taken, 1);
  for (const viewer of [...broker.viewers]) broker.close(viewer);
});

test('the taken map is capped over all characters', () => {
  const broker = new StateSseBroker({ relay: null, loadState: async () => ({ status: 200, body: {} }) });
  for (let id = 1; id <= 700; id += 1) broker.rememberTaken(id, `tok-${id}-aaaaaa`);
  assert.ok(broker.taken.size <= 512);
  assert.equal(broker.isTaken(700, 'tok-700-aaaaaa'), true);
});

test('heartbeat carries no seq while a full is pending for the viewer', async () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  const broker = new StateSseBroker({
    relay, heartbeatMs: 20, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }),
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = fakeResponse();
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-1-aaaaaa' });
  transport.emit(full(5));
  await new Promise((resolve) => setTimeout(resolve, 5));
  const viewer = [...broker.viewers][0];
  viewer.lastSuccessAt = Date.now();
  viewer.wantFull = 'native';
  response.writes.length = 0;
  await new Promise((resolve) => setTimeout(resolve, 40));
  const beats = response.writes.filter((chunk) => chunk.includes('event: heartbeat'));
  assert.ok(beats.length >= 1);
  assert.ok(beats.every((chunk) => !chunk.includes('"seq"')), 'no seq while wantFull');
  for (const v of [...broker.viewers]) broker.close(v);
});

test('client ignores a delta whose cid differs from the stored one', () => {
  const context = { setTimeout, clearTimeout };
  context.globalThis = context;
  vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
  const client = context.StateDelta.createDeltaClient({ getState: () => null, apply() {}, fullState() {}, reconnect() {}, flashSupply() {} });
  client.handle('full', { v: 1, t: 'full', cid: 7, epoch: 'e1', seq: 1, f: { phase: 'AUTO_FARM' } });
  assert.equal(client.handle('delta', { v: 1, t: 'delta', cid: 8, epoch: 'e1', seq: 2, f: { zeny: 1 } }), 'ignored');
  assert.equal(client.handle('delta', { v: 1, t: 'delta', cid: 7, epoch: 'e1', seq: 2, f: { zeny: 1 } }), 'applied');
});
