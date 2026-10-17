// G8L-211 I-21: backpressure recovery must not ask Native to replay combat (SUB storm).
// A slow SSE reader (small buffer) against a Native-like hub that answers every SUB with
// full + combat base + 8 replayed combat events. SUBs may only follow real (re)connects.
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

function rig(characters, hwm = 900) {
  const hub = new NativeHub(), relay = new PaNotifyRelay({ transport: hub });
  const broker = new StateSseBroker({ relay, changeCheckMs: 600000, heartbeatMs: 600000, maximumViewers: 100000, maximumViewersPerAccount: 4,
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
function run(h, steps, { liveEvery = 1, consumePerStep = 700 } = {}) {
  for (let step = 0; step < steps; step += 1) {
    h.hub.pump();
    if (step % liveEvery === 0) for (const cid of h.responses.keys()) h.hub.live(cid, 3);
    for (const response of h.responses.values()) response.consume(consumePerStep);
  }
  h.hub.pump();
  for (const response of h.responses.values()) for (let i = 0; i < 50 && response.queue.length; i += 1) response.consume(1e9);
}

test('I-21 repro: a slow reader that congests and drains repeatedly causes no further SUB', () => {
  const h = rig([150001]);
  try {
    run(h, 300);
    const response = h.responses.get(150001);
    assert.ok(response.drains >= 20, `congestion must really recur (drains=${response.drains})`);
    assert.equal(h.subs(), 1, `SUB only for the connect, got ${h.subs()} over ${response.drains} drains`);
  } finally { h.close(); }
});

test('after recovery the combat log has no duplicates, every cs is shown or explained, no client rebuild', () => {
  const h = rig([150001]);
  try {
    run(h, 200);
    const response = h.responses.get(150001), frames = combatFrames(response);
    const client = clientLog(150001);
    client.feed(frames);
    const ids = client.rows.map(r => r.eventId ?? r.id ?? JSON.stringify(r));
    assert.equal(new Set(ids).size, ids.length, 'no combat row is rendered twice');
    assert.equal(client.rebuilds(), 0, 'skips are explained, the client does not reconnect for a base');
    const missing = client.markers.filter(m => m.kind === 'missing');
    assert.ok(missing.length > 0, 'the skipped part is shown as a marker');
    assert.ok(missing.every(m => m.unexplained === false && m.why.includes('SLOW_VIEWER')), JSON.stringify(missing.slice(0, 3)));
    // Every cs up to the last one Native sent is rendered or covered by an explained marker (nothing silently lost).
    const shown = client.rows.length + missing.reduce((n, m) => n + m.count, 0);
    assert.equal(shown, h.hub.cs.get(150001));
    // State recovers through the mirror full on drain (no Native round trip): the last full is the mirror seq.
    const fulls = response.delivered.filter(f => f.includes('event: full\n')).map(frameData);
    assert.equal(fulls.at(-1).seq, h.relay.mirror(150001).seq);
  } finally { h.close(); }
});

test('a base skipped while congested is delivered on drain, followed by one explained gap', () => {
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
    const frames = combatFrames(response).slice(-2);
    assert.deepEqual(frames.map(f => f.k), ['base', 'gap']);
    assert.deepEqual([frames[1].from, frames[1].to, frames[1].dropped], [1, 3, 3]);
    assert.equal(h.subs(), 1);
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
