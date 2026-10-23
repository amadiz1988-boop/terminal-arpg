// G8L-211 P0 (W-P0b, F167): the relay does not retry a REJECT. Native answers a SUB with `REJECT <cid> <token>` when its owner
// table is full; before, pa-notify-relay re-sent that SUB every 5000 ms forever (no cap, no jitter) behind a stream that stayed
// open ("稍後自動重試"), 61 SUBs per character in 5 minutes (probe P04, g211-relay-audit/probes/p04-reject-retry.mjs). Now: the
// relay forgets the character, tells the broker once with a jittered retryMs (5000..10000), the broker writes the reject frame and
// closes that one stream, and the page's gated reconnect (Retry-After floor, backoff, drop cap, 30 s rule) is the only retry.
// ★ 轉接站目標原則 2: the relay does not retry, does not resend by itself.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { PaNotifyRelay, TcpHubTransport } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport } from './g211-notify-fixtures.mjs';

const D = vm.runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8') + '; StateDelta',
  { setTimeout, clearTimeout, AbortController, TextDecoder });
const settle = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
// A small seeded generator keeps the jitter-dependent assertions repeatable.
const seeded = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const eventData = (frame) => JSON.parse(frame.split('\n').find((line) => line.startsWith('data: ')).slice(6));

// One fake clock and timer queue shared by relay, page and broker. Counts what the relay itself schedules.
function clockwork() {
  let now = 0, serial = 0;
  const timers = new Map();
  const relayTimers = { scheduled: 0 };
  return {
    now: () => now,
    setTimer: (fn, ms) => { const id = ++serial; timers.set(id, { at: now + Math.max(0, ms), fn }); return id; },
    clearTimer: (id) => timers.delete(id),
    relaySetTimer: (fn, ms) => { relayTimers.scheduled += 1; const id = ++serial; timers.set(id, { at: now + Math.max(0, ms), fn }); return id; },
    relayTimers,
    size: () => timers.size,
    async run(horizonMs) {
      await settle();
      while (timers.size) {
        const [id, t] = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (t.at > horizonMs) break;
        timers.delete(id); now = Math.max(now, t.at); t.fn(); await settle();
      }
    },
  };
}

// Native as it behaves for a full owner table: it never takes the SUB, it answers REJECT; a line it does not know is dropped.
function rejectingHub(sockets = []) {
  const subLines = [];
  const connect = () => {
    const socket = Object.assign(new EventEmitter(), {
      setEncoding() {}, setNoDelay() {}, destroy() { this.destroyed = true; },
      write(chunk) {
        for (const line of String(chunk).split('\n').filter(Boolean)) {
          const [verb, cid, token] = line.split(' ');
          if (verb === 'PING') queueMicrotask(() => socket.emit('data', 'PONG\n'));
          else if (verb === 'SUB') { subLines.push({ cid: Number(cid), token }); queueMicrotask(() => socket.emit('data', `REJECT ${cid} ${token}\n`)); }
        }
        return true;
      },
    });
    sockets.push(socket);
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  };
  return { connect, subLines, sockets };
}

test('T-F167-1: a REJECT is reported once with 5000..10000 ms of jitter; the relay schedules nothing and sends no second SUB', async () => {
  const hub = rejectingHub();
  const clock = clockwork();
  const transport = new TcpHubTransport({ port: 1, connect: hub.connect, setTimer: clock.setTimer, clearTimer: clock.clearTimer, clock: clock.now, setTicker: () => ({}), clearTicker: () => {} });
  const relay = new PaNotifyRelay({ transport, clock: clock.now, setTimer: clock.relaySetTimer, clearTimer: clock.clearTimer, random: seeded(7) });
  const rejects = [];
  relay.onEvent((event) => { if (event.type === 'reject') rejects.push(event); });
  transport.start();
  for (let cid = 1; cid <= 50; cid += 1) relay.subscribe(cid, `page.${cid}`);
  await clock.run(300_000);
  assert.equal(hub.subLines.length, 50, 'one SUB per character in 5 minutes, none re-sent by the relay');
  assert.equal(clock.relayTimers.scheduled, 0, 'the relay scheduled no timer');
  assert.equal(rejects.length, 50, 'every character was told once');
  for (const event of rejects) {
    assert.ok(event.retryMs >= 5000 && event.retryMs <= 10_000, `retryMs ${event.retryMs} within 5000..10000`);
    assert.equal(event.token, `page.${event.cid}`);
  }
  assert.ok(new Set(rejects.map((event) => event.retryMs)).size >= 40, 'the retry hint is jittered, not one fixed value');
  assert.equal(relay.channels.size, 0, 'the relay forgot every rejected character');
  assert.equal(transport.subscriptions.size, 0, 'and so did the transport: a later reconnect to Native sends no SUB for it');
});

test('T-F167-1b: the jitter spans the whole 5000..10000 range', () => {
  for (const [random, expected] of [[() => 0, 5000], [() => 0.5, 7500], [() => 0.9999, 9999]]) {
    const transport = new FakeTransport();
    const relay = new PaNotifyRelay({ transport, random });
    const seen = [];
    relay.onEvent((event) => seen.push(event));
    relay.subscribe(7, 'page.a');
    relay.handleReject({ cid: 7, token: 'page.a' });
    assert.equal(seen.find((event) => event.type === 'reject').retryMs, expected);
  }
});

test('T-F167-1c: a REJECT for a stale token or an unknown character changes nothing', () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  const seen = [];
  relay.onEvent((event) => seen.push(event));
  relay.subscribe(7, 'page.b');
  relay.handleReject({ cid: 7, token: 'page.a' });
  relay.handleReject({ cid: 8, token: 'page.b' });
  assert.equal(seen.length, 0);
  assert.ok(relay.channels.has(7));
});

test('T-F167-1d: the broker writes the reject frame with retryMs and closes that one stream; a neighbour stays open', async () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, random: () => 0 });
  transport.up();
  const broker = new StateSseBroker({ relay, changeCheckMs: 600_000, heartbeatMs: 600_000, loadState: async () => { throw Error('no reads'); } });
  broker.applySettings({ delta: true });
  const open = (cid) => {
    const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write(frame) { this.writes.push(frame); return true; }, end() { this.writableEnded = true; } });
    broker.subscribe({ response, accountId: cid, characterId: cid, token: `page.${cid}`, optIn: true });
    return response;
  };
  try {
    const rejected = open(7), neighbour = open(8);
    relay.handleReject({ cid: 7, token: 'page.7' });
    const frame = rejected.writes.find((text) => text.startsWith('event: reject\n'));
    assert.ok(frame, 'a reject frame was written');
    assert.equal(eventData(frame).retryMs, 5000);
    assert.equal(rejected.writableEnded, true, 'the rejected stream is closed right after (HTTP 503 + Retry-After, as an SSE frame)');
    assert.equal(neighbour.writableEnded, undefined, 'another character keeps its stream');
    assert.equal(broker.viewers.size, 1);
    assert.equal(relay.channels.has(7), false);
    assert.equal(transport.calls.filter(([verb]) => verb === 'UNSUB').length, 0, 'no UNSUB for a SUB the hub never took');
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); }
});

// The page side as app.js wires it (connectionDropped: lock.lost() then resubscriber.start(retryMs)); the real broker, relay and
// transport sit behind it, Native is the rejecting hub above.
test('T-F167-2: 50 characters against a hub that always rejects: each sends at most 7 SUBs in 5 minutes, then leaves for the login page', async () => {
  const hub = rejectingHub();
  const clock = clockwork();
  const random = seeded(11);
  const transport = new TcpHubTransport({ port: 1, connect: hub.connect, setTimer: clock.setTimer, clearTimer: clock.clearTimer, clock: clock.now, setTicker: () => ({}), clearTicker: () => {}, random });
  const relay = new PaNotifyRelay({ transport, clock: clock.now, setTimer: clock.relaySetTimer, clearTimer: clock.clearTimer, random });
  const broker = new StateSseBroker({ relay, clock: clock.now, changeCheckMs: 600_000, heartbeatMs: 600_000, loadState: async () => { throw Error('no reads'); } });
  broker.applySettings({ delta: true });
  transport.start();
  const pages = [];
  for (let cid = 1; cid <= 50; cid += 1) {
    const page = { cid, opens: [], redirects: [], left: false };
    const lock = D.createConnectionLock({ setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now, deadlineMs: 30_000, isVisible: () => true, onTimeout: () => { page.redirects.push(clock.now()); page.left = true; } });
    const resub = D.createResubscriber({ reopen: () => open(), isVisible: () => true, setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now, random });
    const dropped = (retryMs) => { if (page.left || lock.isExpired()) return; lock.lost(); if (lock.isExpired()) return; resub.start(retryMs); };
    function open() {
      if (page.left) return;
      page.opens.push(clock.now());
      const response = Object.assign(new EventEmitter(), {
        writeHead() {}, end() { this.writableEnded = true; },
        write(frame) { if (frame.startsWith('event: reject\n')) { const { retryMs } = eventData(frame); queueMicrotask(() => dropped(retryMs)); } return true; },
      });
      broker.subscribe({ response, accountId: cid, characterId: cid, token: `page.${cid}`, optIn: true, forceFull: true });
    }
    pages.push(page);
    open();
  }
  await clock.run(300_000);
  try {
    for (const page of pages) {
      const subs = hub.subLines.filter((line) => line.cid === page.cid).length;
      assert.ok(subs <= 7, `character ${page.cid}: ${subs} SUB lines (<= 7)`);
      assert.equal(page.redirects.length, 1, `character ${page.cid} left for the login page once`);
    }
    assert.equal(clock.relayTimers.scheduled, 0, 'the relay never scheduled a retry');
    assert.equal(broker.viewers.size, 0, 'every rejected stream was closed');
    const total = hub.subLines.length;
    await clock.run(600_000);
    assert.equal(hub.subLines.length, total, 'nothing is sent after the pages gave up');
    // The retries of 50 pages are spread, not one 50-wide pulse every 5 s (the old relay timer).
    const times = pages.flatMap((page) => page.opens.slice(1));
    const perSecond = new Map();
    for (const at of times) perSecond.set(Math.floor(at / 1000), (perSecond.get(Math.floor(at / 1000)) ?? 0) + 1);
    assert.ok(Math.max(...perSecond.values()) <= 15, `retries spread over time (busiest second ${Math.max(...perSecond.values())})`);
  } finally { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); }
});

// ---- the pages ----------------------------------------------------------------------------------------------------------------

test('T-F167-3: a service page that gets a reject frame closes its stream and reopens no sooner than retryMs', async () => {
  const { connectServicePush } = await import('../ops/ro-stack/dashboard/service-push.mjs');
  let now = 0, serial = 0;
  const timers = new Map(), streams = [], handlers = {};
  const setTimer = (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; };
  const clearTimer = (id) => timers.delete(id);
  const run = (until) => { for (;;) { const next = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]; if (!next) break; now = next[1].at; timers.delete(next[0]); next[1].fn(); } now = until; };
  const documentImpl = { hidden: false, addEventListener(type, fn) { handlers[type] = fn; }, removeEventListener() {} };
  const stateDelta = { ...D, commands: D.createCommandBus({ setTimer, clearTimer }) };
  const control = connectServicePush({ characterId: 7, documentImpl, windowImpl: { addEventListener() {}, removeEventListener() {} }, stateDelta, setTimer, clearTimer, now: () => now,
    newToken: () => 'service-7', onTimeout: () => {}, readCommand: async () => null,
    EventSourceImpl: class { constructor(url) { this.url = url; this.handlers = {}; streams.push(this); } addEventListener(k, f) { this.handlers[k] = f; } close() { this.closed = true; } } });
  try {
    const count = streams.length;
    streams.at(-1).handlers.reject({ data: JSON.stringify({ v: 1, t: 'reject', cid: 7, retryMs: 8000 }) });
    assert.equal(streams[count - 1].closed, true, 'the rejected stream is closed by the page');
    run(now + 7_999);
    assert.equal(streams.length, count, 'no reconnect before retryMs');
    run(now + 12_001); // retryMs plus at most 50 % jitter
    assert.equal(streams.length, count + 1, 'one reconnect after it');
  } finally { control.stop(); }
});
