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
import { skipCombat, combatSkipFrames, holdCombat, heldCombatFrames, COMBAT_HOLD } from '../ops/ro-stack/combat-backpressure.mjs';
import { encodeSseEvent } from '../ops/ro-stack/combat-sse.mjs';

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
    run(h, 300);
    const response = h.responses.get(150001);
    assert.ok(response.drains >= 20, `congestion must really recur (drains=${response.drains})`);
    assert.equal(h.subs(), 1, `SUB only for the connect, got ${h.subs()} over ${response.drains} drains`);
  } finally { h.close(); }
});

test('after recovery the combat log has no duplicates, every cs is shown or explained, no client rebuild', () => {
  const h = rig([150001]);
  try {
    run(h, 200, { bursts: 2 }); // twice the frames the reader consumes: the hold overflows
    const response = h.responses.get(150001), frames = combatFrames(response);
    const client = clientLog(150001);
    client.feed(frames);
    const ids = client.rows.map(r => r.eventId ?? r.id ?? JSON.stringify(r));
    assert.equal(new Set(ids).size, ids.length, 'no combat row is rendered twice');
    assert.equal(client.rebuilds(), 0, 'skips are explained, the client does not reconnect for a base');
    const missing = client.markers.filter(m => m.kind === 'missing');
    assert.ok(missing.length > 0, 'the skipped part is shown as a marker');
    assert.ok(missing.every(m => m.unexplained === false && m.why.includes('SLOW_VIEWER')), JSON.stringify(missing.slice(0, 3)));
    // Every live cs after the base (its replay 8 is history, P-LOGVIEW) up to the last one Native sent is rendered
    // or covered by an explained marker (nothing silently lost).
    const shown = client.rows.length + missing.reduce((n, m) => n + m.count, 0);
    assert.equal(shown, h.hub.cs.get(150001) - 8);
    // State recovers through the mirror full on drain (no Native round trip): the last full is the mirror seq.
    const fulls = response.delivered.filter(f => f.includes('event: full\n')).map(frameData);
    assert.equal(fulls.at(-1).seq, h.relay.mirror(150001).seq);
  } finally { h.close(); }
});

test('a base held while congested is written on drain in order, its replay never (P-LOGVIEW)', () => {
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
    assert.deepEqual(frames.map(f => [f.k, f.ev?.map(e => e.cs)]), [['base', undefined], ['ev', [3]]]);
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

// P-LOGVIEW: the relay no longer forwards the replay, so the same Native answer no longer congests the reader.
test('connect burst: Native base + 64 replayed events (~26 KiB) reach the reader as the base alone, no congestion', () => {
  const h = burstRig();
  try {
    for (const frame of h.hub.answer) h.hub.emit(frame); // one synchronous socket read
    const evBytes = h.hub.answer.slice(2).map(frame => Buffer.byteLength(JSON.stringify(frame)));
    assert.ok(evBytes.every(n => n > 3000 && n < 4096), `frames are real-sized: ${evBytes}`);
    assert.ok(!h.response.needDrain, 'the replay no longer congests the stream');
    for (let i = 0; i < 50 && h.response.queue.length; i += 1) h.response.consume(1e9);
    assert.deepEqual(combatFrames(h.response).map(f => f.k), ['base']);
    h.hub.emit(events([item(65)], { cid: 150001 }));
    h.response.consume(1e9);
    const client = clientLog(150001);
    client.feed(combatFrames(h.response));
    assert.deepEqual(client.rows.map(r => r.cursor), ['65']);
    assert.deepEqual(client.markers.filter(m => m.kind === 'missing'), []);
    assert.equal(h.hub.calls.filter(c => c[0] === 'SUB').length, 1);
  } finally { h.close(); }
});

test('a reader that does not drain: combat past the hold limit becomes one gap, and congestedClose still ends it', () => {
  let now = 0;
  const h = burstRig({ clock: () => now, congestedCloseMs: 30_000 });
  try {
    for (const frame of h.hub.answer) h.hub.emit(frame);
    // Live combat keeps coming while the reader sits on its buffer: 8 more frames (cs 65..128).
    for (let f = 0; f < 8; f += 1) h.hub.emit(events(Array.from({ length: 8 }, (_, i) => item(65 + f * 8 + i)), { cid: 150001 }));
    now = 29_999; h.broker.sweepStale();
    assert.equal(h.broker.viewers.size, 1);
    now = 30_000; h.broker.sweepStale();
    assert.equal(h.broker.viewers.size, 0, 'a reader that never drains is closed after congestedCloseMs');
    assert.equal(h.broker.metrics.congestedClosed, 1);
  } finally { h.close(); }
});

// D-1 (live only): past the limit the oldest held combat is dropped, never the newest.
test('a slow reader past the hold limit: one gap over the oldest excess, then the newest 64 events in order', () => {
  const h = burstRig();
  try {
    for (const frame of h.hub.answer) h.hub.emit(frame);
    // The replay is not forwarded (P-LOGVIEW), so live combat alone congests: 16 frames, cs 65..192.
    for (let f = 0; f < 16; f += 1) h.hub.emit(events(Array.from({ length: 8 }, (_, i) => item(65 + f * 8 + i)), { cid: 150001 }));
    for (let i = 0; i < 50 && h.response.queue.length; i += 1) h.response.consume(1e9);
    const frames = combatFrames(h.response);
    const gaps = frames.filter(f => f.k === 'gap');
    assert.equal(gaps.length, 1, JSON.stringify(gaps));
    const at = frames.indexOf(gaps[0]);
    const before = frames.slice(0, at).filter(f => f.k === 'ev').flatMap(f => f.ev.map(e => e.cs));
    const after = frames.slice(at + 1).filter(f => f.k === 'ev').flatMap(f => f.ev.map(e => e.cs));
    assert.deepEqual(before, Array.from({ length: gaps[0].from - 65 }, (_, i) => i + 65), 'written before the congestion, in order');
    assert.deepEqual(after, Array.from({ length: 64 }, (_, i) => 129 + i), 'the newest 64 are kept and follow the gap');
    assert.deepEqual([gaps[0].to, gaps[0].why], [128, 'SLOW_VIEWER']);
    const client = clientLog(150001);
    client.feed(frames);
    assert.equal(client.rows.at(-1).cursor, '192', 'the newest live event is the last row');
    assert.deepEqual(client.markers.map(m => [m.kind, m.unexplained, m.from, m.to]), [['missing', false, gaps[0].from, 128]]);
    assert.equal(h.hub.calls.filter(c => c[0] === 'SUB').length, 1);
  } finally { h.close(); }
});

test('epoch change while skipping: the gap covers only the new epoch, the client continues live without a base', () => {
  const other = '87654321-4321-4321-4321-cba987654321';
  const skip = skipCombat(skipCombat(null, events([item(5), item(6), item(7)])),
    events([item(1, { eventId: `${other}:1` }), item(2, { eventId: `${other}:2` })], { epoch: other }));
  const frames = combatSkipFrames(skip);
  assert.deepEqual(frames.map(f => [f.k, f.epoch, f.from, f.to]), [['gap', other, 1, 2]]);
  const client = clientLog(150001);
  client.feed([base({ replay: 0 }), events([item(1), item(2), item(3), item(4)]), ...frames, ...frames]);
  assert.equal(client.rows.length, 4);
  client.feed([events([item(3, { eventId: `${other}:3`, cursor: '903' })], { epoch: other })]);
  assert.equal(client.rows.length, 5, 'the new epoch starts at its first live event');
  assert.equal(client.rebuilds(), 0, 'live only: never a base request (P-LOGVIEW)');
});

test('hold limit: 64 events or 8 full SSE frames, whichever comes first; past it the oldest go into one gap ahead of the newest', () => {
  assert.deepEqual({ ...COMBAT_HOLD }, { events: 64, bytes: 8 * (4096 + 128) });
  const frame = (from, count) => events(Array.from({ length: count }, (_, i) => item(from + i)));
  const shape = hold => heldCombatFrames(hold).map(f => f.k === 'gap' ? `gap ${f.from}-${f.to}` : f.k === 'base' ? 'base' : f.ev.map(e => e.cs).join(','));
  // Bytes: nine 1-event frames of 4000 B pass the limit at the ninth; the first one is dropped.
  let hold = null;
  for (let cs = 1; cs <= 9; cs += 1) hold = holdCombat(hold, frame(cs, 1), 4000);
  assert.deepEqual(shape(hold), ['gap 1-1', '2', '3', '4', '5', '6', '7', '8', '9']);
  // Events: 61 held, 8 more push the oldest frame out, 3 more still fit.
  hold = null;
  for (let cs = 1; cs <= 56; cs += 8) hold = holdCombat(hold, frame(cs, 8), 100);
  hold = holdCombat(hold, frame(57, 5), 100);
  hold = holdCombat(hold, frame(62, 8), 100);
  hold = holdCombat(hold, frame(70, 3), 100);
  assert.deepEqual(shape(hold), ['gap 1-8', '9,10,11,12,13,14,15,16', '17,18,19,20,21,22,23,24', '25,26,27,28,29,30,31,32',
    '33,34,35,36,37,38,39,40', '41,42,43,44,45,46,47,48', '49,50,51,52,53,54,55,56', '57,58,59,60,61', '62,63,64,65,66,67,68,69', '70,71,72']);
  assert.equal(heldCombatFrames(hold).filter(f => f.k === 'ev').flatMap(f => f.ev).length, 64);
  // Later overflow widens the same gap; the newest frame is always kept.
  for (let cs = 73; cs <= 96; cs += 8) hold = holdCombat(hold, frame(cs, 8), 100);
  assert.deepEqual(shape(hold).slice(0, 2), ['gap 1-32', '33,34,35,36,37,38,39,40']);
  assert.equal(shape(hold).at(-1), '89,90,91,92,93,94,95,96');
  // The hold never goes past either limit after any push: 64 small frames, then big ones that each evict several.
  hold = null;
  for (let cs = 1; cs <= 64; cs += 1) hold = holdCombat(hold, frame(cs, 1), 100);
  for (let cs = 65; cs <= 65 + 8 * 4; cs += 8) {
    hold = holdCombat(hold, frame(cs, 8), 100);
    assert.ok(hold.events <= COMBAT_HOLD.events, `hold.events=${hold.events}`);
    assert.ok(hold.bytes <= COMBAT_HOLD.bytes, `hold.bytes=${hold.bytes}`);
    assert.equal(heldCombatFrames(hold).filter(f => f.k === 'ev').flatMap(f => f.ev).length, hold.events);
  }
  assert.equal(shape(hold).at(-1), '97,98,99,100,101,102,103,104');
  for (let cs = 1; cs <= 12; cs += 1) {
    hold = holdCombat(hold, frame(200 + cs, 1), 4000);
    assert.ok(hold.bytes <= COMBAT_HOLD.bytes, `hold.bytes=${hold.bytes}`);
  }
  // The newest base restarts the hold and stays first: base, gap, newest.
  hold = holdCombat(hold, base({ replay: 1 }), 100);
  hold = holdCombat(hold, events([item(1, { replay: true })]), 100);
  assert.deepEqual(heldCombatFrames(hold).map(f => f.k), ['base', 'ev']);
  for (let cs = 2; cs <= 72; cs += 8) hold = holdCombat(hold, frame(cs, 8), 100);
  assert.deepEqual(shape(hold).slice(0, 3), ['base', 'gap 1-9', '10,11,12,13,14,15,16,17']);
  assert.equal(shape(hold).at(-1), '66,67,68,69,70,71,72,73');
});

// rv-248-r2 MINOR: the bytes limit is compared with the SSE-encoded size, so it must leave room for the encoding.
test('hold bytes: 8 frames at the Native wire limit, SSE-encoded with characterId, are all held', () => {
  const wire = events(Array.from({ length: 8 }, (_, i) => item(i + 1)), { cid: 4294967295 });
  const overhead = Buffer.byteLength(encodeSseEvent({ event: 'combat', data: { ...wire, characterId: wire.cid } })) - Buffer.byteLength(JSON.stringify(wire));
  assert.ok(overhead > 0 && overhead <= 128, `SSE encoding adds ${overhead} B per frame`);
  let hold = null;
  for (let f = 0; f < 8; f += 1) hold = holdCombat(hold, events(Array.from({ length: 8 }, (_, i) => item(f * 8 + i + 1))), 4096 + overhead);
  assert.deepEqual(heldCombatFrames(hold).map(f => f.k), Array(8).fill('ev'), 'no frame at the wire limit is dropped');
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
