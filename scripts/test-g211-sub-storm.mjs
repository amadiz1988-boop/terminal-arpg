// G8L-211 I-21: backpressure recovery must not ask Native to replay combat (SUB storm).
// A slow SSE reader (small buffer) against a Native-like hub that answers every SUB with
// full + combat base + 8 replayed combat events. SUBs may only follow real (re)connects.
// P0 W-P0a: the broker no longer holds or skips combat for a slow reader (combat-backpressure.mjs is gone): every frame is written
// in order, and a reader whose unsent bytes pass maximumViewerBufferBytes is closed (its page reconnects itself, no SUB from here).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { createCombatLog } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';
import { base, events, item, epoch } from './fixtures/g285-combat-frame.mjs';

// Native-like hub: every SUB is answered (on the next pump) with full + base + 8 replayed events, and
// combat cs restarts per subscription like the I-17 contract; live events continue from there.
class NativeHub extends FakeTransport {
  constructor() { super(); this.outbox = []; this.cs = new Map(); this.seq = new Map(); }
  subscribe(id, token = null) {
    super.subscribe(id, token);
    const seq = (this.seq.get(id) ?? 10) + 1;
    this.seq.set(id, seq);
    this.cs.set(id, 8);
    const replay = Array.from({ length: 8 }, (_, i) => item(i + 1, cursorPatch(id, i + 1, { replay: true })));
    this.outbox.push(full(seq, { hp: [10, 10] }, epoch, id), base({ cid: id, replay: 8, older: 40 }), events(replay, { cid: id }));
  }
  live(id, count = 1) {
    const from = (this.cs.get(id) ?? 0) + 1;
    this.cs.set(id, from + count - 1);
    this.emit(events(Array.from({ length: count }, (_, i) => item(from + i, cursorPatch(id, from + i))), { cid: id }));
  }
  pump() { const out = this.outbox; this.outbox = []; for (const event of out) this.emit(event); }
}
// One global cursor per real event so a replayed event keeps its eventId (dedup by the client).
const cursors = new Map();
function cursorPatch(id, cs, patch = {}) {
  const key = `${id}:${cs}:${patch.replay ? 'r' : 'l'}`;
  if (!cursors.has(key)) cursors.set(key, String(1000 + cursors.size));
  const cursor = patch.replay ? String(Number(cursors.get(key))) : cursors.get(key);
  return { cursor, producerSequence: cursor, eventId: `${epoch}:${cursor}`, ...patch };
}

// Node-like writable: write() returns false once `hwm` bytes are buffered, 'drain' fires when empty.
class SlowResponse extends EventEmitter {
  constructor(hwm) { super(); Object.assign(this, { hwm, buffered: 0, needDrain: false, queue: [], delivered: [], drains: 0, writableEnded: false }); }
  writeHead() {}
  get writableLength() { return this.buffered; } // like Node: bytes taken but not yet consumed
  write(frame) {
    this.queue.push(frame);
    this.buffered += Buffer.byteLength(frame);
    if (this.buffered < this.hwm) return true;
    this.needDrain = true;
    return false;
  }
  consume(bytes) {
    while (bytes > 0 && this.queue.length) {
      const frame = this.queue.shift();
      this.buffered -= Buffer.byteLength(frame); bytes -= Buffer.byteLength(frame);
      this.delivered.push(frame);
    }
    if (this.needDrain && this.buffered <= 0) { this.needDrain = false; this.drains += 1; this.emit('drain'); }
  }
  end() { this.writableEnded = true; }
}

function rig(characters, hwm = 900, options = {}) {
  const hub = new NativeHub(), relay = new PaNotifyRelay({ transport: hub });
  const broker = new StateSseBroker({ relay, changeCheckMs: 600000, heartbeatMs: 600000, maximumViewers: 100000, maximumViewersPerAccount: 4, ...options,
    loadState: async () => { throw Error('DB/API forbidden'); } });
  broker.applySettings({ delta: true });
  const responses = new Map();
  for (const cid of characters) {
    const response = new SlowResponse(hwm);
    broker.subscribe({ response, accountId: 3000000 + cid, characterId: cid, optIn: true, token: `page.${cid}`,
      request: { url: '/api/state-stream?combat=base' } });
    responses.set(cid, response);
  }
  return { hub, relay, broker, responses, subs: () => hub.calls.filter(c => c[0] === 'SUB').length,
    close() { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); } };
}

const frameData = frame => JSON.parse(frame.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n'));
const combatFrames = response => response.delivered.filter(f => f.includes('event: combat\n')).map(frameData);

function clientLog(cid) {
  const rows = [], markers = []; let rebuilds = 0;
  const log = createCombatLog({ renderEvent: row => rows.push(row), renderMarker: entry => markers.push(entry), requestBase: () => { rebuilds += 1; } });
  return { rows, markers, rebuilds: () => rebuilds, feed(frames) { for (const frame of frames) log.handle(frame, { characterId: cid, generation: 1, taken: false }); } };
}

// Combat arrives faster than the reader consumes, so the stream congests and drains over and over.
function run(h, steps, { liveEvery = 1, bursts = 1, consumePerStep = 700 } = {}) {
  for (let step = 0; step < steps; step += 1) {
    h.hub.pump();
    if (step % liveEvery === 0) for (const cid of h.responses.keys()) for (let b = 0; b < bursts; b += 1) h.hub.live(cid, 3);
    for (const response of h.responses.values()) response.consume(consumePerStep);
  }
  h.hub.pump();
  for (const response of h.responses.values()) for (let i = 0; i < 50 && response.queue.length; i += 1) response.consume(1e9);
}

test('I-21 repro: a slow reader that congests and drains repeatedly causes no further SUB', () => {
  const h = rig([150001]);
  try {
    // P0: frames are no longer dropped for a congested reader, so a reader that is slower on average never drains; combat comes in
    // bursts slower than the reader on average (every 3rd step), so each burst congests (900 B mark) and drains again.
    run(h, 300, { liveEvery: 3 });
    const response = h.responses.get(150001);
    assert.ok(response.drains >= 20, `congestion must really recur (drains=${response.drains})`);
    assert.equal(h.subs(), 1, `SUB only for the connect, got ${h.subs()} over ${response.drains} drains`);
  } finally { h.close(); }
});

// P0: was "after recovery ... every cs is shown or explained (SLOW_VIEWER gap)". Nothing is held or skipped any more: the reader
// gets every frame in order until it falls maximumViewerBufferBytes behind, then only that viewer is closed.
test('a reader slower than the combat stream: everything written arrives in order, no duplicate or gap; past the cap only that viewer is closed, no SUB', () => {
  const logs = [];
  const h = rig([150001], 900, { maximumViewerBufferBytes: 64 * 1024, log: line => logs.push(line) });
  try {
    run(h, 200, { bursts: 2 }); // twice the frames the reader consumes
    const response = h.responses.get(150001), frames = combatFrames(response);
    assert.equal(h.broker.metrics.overLimitClosed, 1, 'the reader fell 64 KiB behind: closed');
    assert.ok(logs.some(line => line.startsWith('STATE_SSE_OVER_LIMIT cid=150001 ')));
    assert.equal(h.broker.viewers.size, 0);
    const client = clientLog(150001);
    client.feed(frames);
    const ids = client.rows.map(r => r.eventId ?? r.id ?? JSON.stringify(r));
    assert.equal(new Set(ids).size, ids.length, 'no combat row is rendered twice');
    assert.deepEqual(client.markers.filter(m => m.kind === 'missing'), [], 'nothing skipped before the close');
    assert.equal(client.rebuilds(), 0);
    const cs = frames.filter(f => f.k === 'ev').flatMap(f => f.ev.map(e => e.cs));
    assert.ok(cs.length > 40, `frames before the close are delivered (${cs.length})`);
    assert.deepEqual(cs, Array.from({ length: cs.length }, (_, i) => i + 1), 'in order, no gap');
    assert.equal(h.subs(), 1, 'no SUB: the page reconnects itself');
  } finally { h.close(); }
});

test('a base and replay that arrive while the stream waits for drain are written in order as they come, nothing skipped', () => {
  const h = rig([150001], 1e9);
  try {
    h.hub.pump();
    const response = h.responses.get(150001);
    response.consume(1e9);
    response.hwm = 1; // next write congests
    h.hub.live(150001, 1); // accepted, congests
    h.hub.emit(base({ replay: 2, older: 0 }));
    h.hub.emit(events([item(1, { replay: true }), item(2, { replay: true })]));
    h.hub.emit(events([item(3)]));
    response.hwm = 1e9;
    response.consume(1e9);
    response.consume(1e9);
    const frames = combatFrames(response).slice(-3);
    assert.deepEqual(frames.map(f => [f.k, f.ev?.map(e => e.cs)]), [['base', undefined], ['ev', [1, 2]], ['ev', [3]]]);
    assert.equal(h.subs(), 1);
  } finally { h.close(); }
});

// Native's answer to a connect (PR #248 review MAJOR-1): full + base(replay 64) + 8 ev frames of ~3.3 KB arrive in
// one socket read (fixture items are ~410 B, like the S1/S2 trace) and pass Node's 16 KiB high-water mark; the reader drains < 1 ms later. Nothing may be skipped.
class BurstHub extends FakeTransport {
  subscribe(id, token = null) {
    super.subscribe(id, token);
    this.answer = [full(11, { hp: [10, 10] }, epoch, id), base({ cid: id, replay: 64, older: 0 }),
      ...Array.from({ length: 8 }, (_, f) => events(Array.from({ length: 8 }, (_, i) => item(f * 8 + i + 1, { replay: true })), { cid: id }))];
  }
}
function burstRig(options = {}) {
  const hub = new BurstHub(), relay = new PaNotifyRelay({ transport: hub });
  const broker = new StateSseBroker({ relay, changeCheckMs: 600000, heartbeatMs: 600000, loadState: async () => { throw Error('DB/API forbidden'); }, ...options });
  broker.applySettings({ delta: true });
  const response = new SlowResponse(16384);
  broker.subscribe({ response, accountId: 3150001, characterId: 150001, optIn: true, token: 'page.a', request: { url: '/api/state-stream?combat=base' } });
  return { hub, relay, broker, response, close() { for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop(); } };
}

test('connect burst over a 16 KiB high-water mark: a reader that drains at once gets all 64 replayed events', () => {
  const h = burstRig();
  try {
    for (const frame of h.hub.answer) h.hub.emit(frame); // one synchronous socket read
    const evBytes = h.hub.answer.slice(2).map(frame => Buffer.byteLength(JSON.stringify(frame)));
    assert.ok(evBytes.every(n => n > 3000 && n < 4096), `frames are real-sized: ${evBytes}`);
    assert.ok(h.response.needDrain, 'the burst really congests the stream');
    for (let i = 0; i < 50 && h.response.queue.length; i += 1) h.response.consume(1e9); // drains at once
    const client = clientLog(150001);
    client.feed(combatFrames(h.response));
    assert.equal(client.rows.length, 64, JSON.stringify(client.markers.map(m => [m.line, m.from, m.to])));
    assert.deepEqual(client.markers.filter(m => m.kind === 'missing'), []);
    assert.equal(h.hub.calls.filter(c => c[0] === 'SUB').length, 1);
  } finally { h.close(); }
});

// P0: was "combat past the hold limit becomes one gap, and congestedClose still ends it".
test('a reader that does not drain: combat is written until the cap closes it; below the cap the 30 s stall rule ends it', () => {
  {
    let now = 0;
    const h = burstRig({ clock: () => now, congestedCloseMs: 30_000 });
    try {
      for (const frame of h.hub.answer) h.hub.emit(frame);
      for (let f = 0; f < 8; f += 1) h.hub.emit(events(Array.from({ length: 8 }, (_, i) => item(65 + f * 8 + i)), { cid: 150001 }));
      assert.equal(h.broker.metrics.overLimitClosed, 0, 'about 60 KB: below the 512 KiB cap');
      const written = h.response.queue.filter(f => f.includes('event: combat\n')).map(frameData).filter(f => f.k === 'ev').flatMap(f => f.ev.map(e => e.cs));
      assert.deepEqual(written, Array.from({ length: 128 }, (_, i) => i + 1), 'every frame is written, in order');
      now = 29_999; h.broker.sweepStale();
      assert.equal(h.broker.viewers.size, 1);
      now = 30_000; h.broker.sweepStale();
      assert.equal(h.broker.viewers.size, 0, 'a reader that never drains is closed after congestedCloseMs');
      assert.equal(h.broker.metrics.stalledClosed, 1);
    } finally { h.close(); }
  }
  {
    const h = burstRig({ maximumViewerBufferBytes: 48 * 1024 });
    try {
      for (const frame of h.hub.answer) h.hub.emit(frame);
      for (let f = 0; f < 8; f += 1) h.hub.emit(events(Array.from({ length: 8 }, (_, i) => item(65 + f * 8 + i)), { cid: 150001 }));
      assert.equal(h.broker.metrics.overLimitClosed, 1, 'past the cap: closed at once');
      assert.equal(h.broker.viewers.size, 0);
      assert.ok(h.response.buffered <= 48 * 1024, `never more than the cap unsent (${h.response.buffered})`);
      assert.equal(h.hub.calls.filter(c => c[0] === 'SUB').length, 1);
    } finally { h.close(); }
  }
});

// P0: was "a slow reader past the hold limit: held frames in order, then one gap over exactly the excess".
test('a slow reader below the cap: every frame in order, no gap', () => {
  const h = burstRig();
  try {
    for (const frame of h.hub.answer) h.hub.emit(frame);
    for (let f = 0; f < 8; f += 1) h.hub.emit(events(Array.from({ length: 8 }, (_, i) => item(65 + f * 8 + i)), { cid: 150001 }));
    for (let i = 0; i < 50 && h.response.queue.length; i += 1) h.response.consume(1e9);
    const frames = combatFrames(h.response);
    assert.deepEqual(frames.filter(f => f.k === 'gap'), []);
    assert.deepEqual(frames.filter(f => f.k === 'ev').flatMap(f => f.ev.map(e => e.cs)), Array.from({ length: 128 }, (_, i) => i + 1));
    assert.equal(h.hub.calls.filter(c => c[0] === 'SUB').length, 1);
  } finally { h.close(); }
});

test('N=500 slow viewers: SUB count equals connects, independent of drains', () => {
  const cids = Array.from({ length: 500 }, (_, i) => 200001 + i);
  const h = rig(cids);
  try {
    run(h, 40);
    const drains = [...h.responses.values()].reduce((n, r) => n + r.drains, 0);
    assert.ok(drains >= 500, `drains=${drains}`);
    assert.equal(h.subs(), 500);
  } finally { h.close(); }
});
