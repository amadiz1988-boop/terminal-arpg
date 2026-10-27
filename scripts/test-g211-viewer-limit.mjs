// G8L-211 P0 (W-P0a, X01): one byte cap per viewer. A frame that would take the viewer's unsent bytes past
// maximumViewerBufferBytes closes that viewer (log STATE_SSE_OVER_LIMIT, metrics.overLimitClosed); below the cap every frame is
// written in order, never dropped. A write that returns false only means "wait for drain": no full is re-sent on drain, the relay
// station retries nothing and the page reconnects itself (gated backoff, dashboard/state-delta.js) for one snapshot.
// Real http socket where the byte count matters (T-X01-1), scripted responses for the boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { encodeSseEvent } from '../ops/ro-stack/combat-sse.mjs';
import { COMBAT_FRAME_LIMITS } from '../ops/ro-stack/dashboard/combat-frame.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
import { base, events, item } from './fixtures/g285-combat-frame.mjs';

const CID = 7, LIMIT = 512 * 1024;
const stubRelay = (mirror, extra = {}) => ({ position: () => mirror && { epoch: mirror.epoch, seq: mirror.seq }, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {},
  requestSnapshot(cid) { if (mirror) this.publish?.({ type: 'full', cid, ...mirror }); return true; }, setCommandSource() {}, onEvent(listener) { this.publish = listener; }, replay: () => null, ...extra });
const parse = (text) => {
  const out = [];
  for (const block of text.split('\n\n')) {
    const event = block.match(/^event: (.+)$/m)?.[1], data = block.match(/^data: (.+)$/m)?.[1];
    if (event && data) out.push({ event, data: JSON.parse(data) });
  }
  return out;
};
// A scripted response: write() answers state.accept, the test sets writableLength and fires 'drain' itself.
function scripted() {
  const response = Object.assign(new EventEmitter(), { writes: [], accept: true, writableLength: 0, writableEnded: false,
    writeHead() {}, write(frame) { this.writes.push(String(frame)); return this.accept; }, end() { this.writableEnded = true; this.emit('close'); } });
  return response;
}

test('T-X01-1: a reader that stops reading is cut off once its unsent bytes pass the cap; what it got is in order with no gap, one full', async () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const logs = [];
  const broker = new StateSseBroker({ relay: stubRelay(mirror), live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log: (line) => logs.push(line) });
  broker.applySettings({ delta: true });
  let served = null;
  const web = http.createServer((request, response) => {
    served = response;
    assert.equal(broker.subscribe({ response, request, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const res = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: web.address().port, path: '/' }, resolve));
  res.pause(); // the reader stops reading: the kernel buffers fill, then Node's writable buffer grows
  res.setEncoding('utf8');
  let text = '';
  const ended = new Promise((resolve) => { res.on('data', (chunk) => { text += chunk; }); res.on('error', () => {}); res.on('close', resolve); });
  const pad = 'x'.repeat(1000);
  let seq = 100, published = 0;
  try {
    while (broker.metrics.overLimitClosed !== 1) {
      if (published > 64 * 1024 * 1024) assert.fail(`not closed after ${published} bytes published (overLimitClosed=${broker.metrics.overLimitClosed})`);
      for (let i = 0; i < 32 && broker.viewers.size; i += 1) {
        seq += 1; published += 1100;
        broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq, ts: 1, f: { pad } });
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(broker.viewers.size, 0, 'the viewer is released');
    assert.equal(broker.maximumViewerBufferBytes, LIMIT, 'default cap 512 KiB (PLAN §2)');
    assert.ok(logs.some((line) => /^STATE_SSE_OVER_LIMIT cid=7 pending=\d+ frame=\d+$/.test(line)), `traced: ${logs.join(' | ')}`);
    const line = logs.find((l) => l.startsWith('STATE_SSE_OVER_LIMIT'));
    const [pending, frame] = line.match(/pending=(\d+) frame=(\d+)/).slice(1).map(Number);
    assert.ok(pending + frame > LIMIT && pending <= LIMIT, `closed at the cap (pending ${pending} + frame ${frame})`);
    assert.equal(served.destroyed, true, 'cut off like rA set_eof: the queued bytes go with the socket');
    res.resume();
    await ended;
    const got = parse(text.slice(0, text.lastIndexOf('\n\n') + 2)); // complete frames only (the socket was cut mid-stream)
    assert.equal(got.filter((e) => e.event === 'full').length, 1, 'only the connect full: no drain full');
    assert.equal(broker.metrics.fulls, 1);
    const seqs = got.filter((e) => e.event === 'delta').map((e) => e.data.seq);
    assert.ok(seqs.length > 100, `the deltas the kernel already held arrive (${seqs.length})`);
    seqs.forEach((value, i) => assert.equal(value, 101 + i, 'in order, no gap: nothing was dropped while the stream was open'));
    assert.ok(seqs.at(-1) < seq, 'the frame that would pass the cap is never written');
  } finally {
    res.destroy();
    for (const v of [...broker.viewers]) broker.close(v);
    await new Promise((resolve) => web.close(resolve));
  }
});

test('T-X01-1b: the cap is inclusive: pending + frame == cap is written, one byte more closes', () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const logs = [];
  const broker = new StateSseBroker({ relay: stubRelay(mirror), live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log: (line) => logs.push(line), maximumViewerBufferBytes: 4096 });
  broker.applySettings({ delta: true });
  const response = scripted();
  broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
  const viewer = [...broker.viewers][0];
  const frame = ': x\n\n';
  response.writableLength = 4096 - Buffer.byteLength(frame);
  assert.equal(broker.write(viewer, frame), true, 'exactly at the cap: written');
  assert.equal(viewer.closed, false);
  response.writableLength += 1;
  assert.equal(broker.write(viewer, frame), false, 'one byte past the cap: closed');
  assert.equal(viewer.closed, true);
  assert.equal(broker.metrics.overLimitClosed, 1);
  assert.equal(response.writableEnded, true, 'the stream is ended');
  assert.deepEqual(logs.filter((l) => l.startsWith('STATE_SSE_OVER_LIMIT')), [`STATE_SSE_OVER_LIMIT cid=7 pending=${4096 - Buffer.byteLength(frame) + 1} frame=${Buffer.byteLength(frame)}`]);
});

test('T-X01-1c: while a write waits for drain, later frames (delta, combat, command) are written in order, none dropped', () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const broker = new StateSseBroker({ relay: stubRelay(mirror), live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log() {} });
  broker.applySettings({ delta: true });
  const response = scripted();
  broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
  response.accept = false;
  broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 101, ts: 1, f: { hp: [2, 2] } });
  broker.publish({ type: 'combat', ...events([item(1)], { cid: CID }) });
  broker.publish({ type: 'command', v: 1, t: 'command', cid: CID, command: { commandId: 'c1', status: 'CONFIRMED' } });
  broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 102, ts: 1, f: { hp: [3, 3] } });
  const kinds = parse(response.writes.join('')).map((e) => e.event);
  assert.deepEqual(kinds, ['full', 'delta', 'combat', 'command', 'delta']);
  const count = response.writes.length;
  response.accept = true; response.emit('drain');
  assert.equal(response.writes.length, count, 'the drain re-sends nothing');
  assert.equal(broker.metrics.fulls, 1);
});

test('T-X01-3: the largest connect burst stays below half the cap (no close → reconnect → same burst loop)', () => {
  const broker = new StateSseBroker({ relay: stubRelay(null), live: { mirror: () => null, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log() {} });
  // 200 end-game gear slots (refine, four cards, five options each): the P01 full (22.6 KB).
  const bag = Array.from({ length: 200 }, (_, i) => ({ i, id: 1000 + i, n: 1, eq: 0, rf: 7, c: [4001, 4002, 4003, 4004], o: [[1, 5, 0], [2, 9, 0], [3, 4, 0], [4, 8, 0], [5, 2, 0]] }));
  const fullBytes = Buffer.byteLength(encodeSseEvent({ event: 'full', id: 'e1:100', data: { v: 1, t: 'full', cid: CID, epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d: bag } }, reason: 'connect' } }));
  // The relay ring (64 deltas of Native's 1200-byte frame cap) as replayed frames.
  const ringBytes = Array.from({ length: 64 }, (_, i) => broker.deltaFrame({ type: 'delta', cid: CID, epoch: 'e1', seq: 101 + i, ts: 1, u: 'imm', r: 'X', f: { pad: 'x'.repeat(1100) } }))
    .reduce((sum, frame) => sum + Buffer.byteLength(frame), 0);
  // Native's combat answer to a SUB: one base plus one replay (64 events in 8 frames, each at the 4 KiB frame cap).
  const combat = (event) => Buffer.byteLength(encodeSseEvent({ event: 'combat', data: { ...event, characterId: event.cid } }));
  const perFrame = COMBAT_FRAME_LIMITS.replay / COMBAT_FRAME_LIMITS.events;
  const combatBytes = combat(base({ cid: CID, replay: COMBAT_FRAME_LIMITS.replay })) + perFrame * (COMBAT_FRAME_LIMITS.bytes + 200);
  // #256 item facts (OPEN): at most 6 KB per event; 200 distinct items in at most 10 events.
  const itemFactsBytes = 10 * 6 * 1024;
  const burst = fullBytes + ringBytes + combatBytes + itemFactsBytes;
  assert.ok(fullBytes > 16 * 1024, `fixture: the full alone passes the 16 KB high-water mark (${fullBytes})`);
  assert.ok(burst < broker.maximumViewerBufferBytes / 2, `burst ${burst} B < cap/2 ${broker.maximumViewerBufferBytes / 2} B`);
});

test('T-X01-4: a viewer closed over the cap reconnects with the same token: replay while the ring covers it, else exactly one full', async () => {
  // (a) the ring still bridges Last-Event-ID (a relay that kept the channel): replay only, no full.
  {
    const mirror = { epoch: 'e1', seq: 105, f: { hp: [5, 5] } };
    const ring = [102, 103, 104, 105].map((seq) => ({ type: 'delta', cid: CID, epoch: 'e1', seq, ts: 1, u: 'imm', r: 'X', f: { hp: [seq, seq] } }));
    const broker = new StateSseBroker({ live: { mirror: () => mirror, released: () => null }, relay: stubRelay(mirror, { replay: (cid, epoch, last) => ring.filter((e) => e.seq > last) }), heartbeatMs: 600_000, changeCheckMs: 600_000, log() {}, maximumViewerBufferBytes: 2048 });
    broker.applySettings({ delta: true });
    const first = scripted();
    broker.subscribe({ response: first, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
    first.writableLength = 4096;
    broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 102, ts: 1, f: { hp: [2, 2] } });
    assert.equal(broker.metrics.overLimitClosed, 1, 'closed over the cap');
    assert.equal(broker.viewers.size, 0);
    const again = scripted();
    assert.equal(broker.subscribe({ response: again, accountId: 1, characterId: CID, optIn: true, token: 'tok', resume: true, lastEventId: 'e1:101' }), true, 'same token is not taken');
    const got = parse(again.writes.join(''));
    assert.deepEqual(got.filter((e) => e.event === 'delta').map((e) => e.data.seq), [102, 103, 104, 105]);
    assert.equal(got.filter((e) => e.event === 'full').length, 0, 'no full while the ring covers it');
    for (const v of [...broker.viewers]) broker.close(v);
  }
  // (b) the real relay releases the channel with its last viewer: the re-SUB is answered with one full, forwarded once.
  {
    const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport });
    transport.up();
    const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log() {}, maximumViewerBufferBytes: 2048 });
    broker.applySettings({ delta: true });
    const first = scripted();
    broker.subscribe({ response: first, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
    transport.emit(full(1));
    transport.emit(delta(2, { hp: [2, 10] }));
    first.writableLength = 4096;
    transport.emit(delta(3, { hp: [3, 10] }));
    assert.equal(broker.metrics.overLimitClosed, 1);
    assert.deepEqual(transport.calls.map((c) => c[0]), ['SUB', 'UNSUB'], 'the last viewer leaving releases upstream');
    assert.equal(transport.snapshots.length, 1);
    const again = scripted();
    broker.subscribe({ response: again, accountId: 1, characterId: CID, optIn: true, token: 'tok', resume: true, lastEventId: 'e1:2' });
    assert.deepEqual(transport.calls.map((c) => c[0]), ['SUB', 'UNSUB', 'SUB'], 'one re-SUB, from the reconnect');
    transport.emit(full(3, { hp: [3, 10] }));
    transport.emit(delta(4, { hp: [4, 10] }));
    const got = parse(again.writes.join(''));
    assert.equal(got.filter((e) => e.event === 'full').length, 1, 'exactly one full after the reconnect');
    assert.deepEqual(got.filter((e) => e.event === 'delta').map((e) => e.data.seq), [4]);
    assert.equal(transport.snapshots.length, 2, 'one SNAP per connect without a mirror (existing rule), none from the close');
    for (const v of [...broker.viewers]) broker.close(v);
    relay.stop();
  }
});

test('T-X01-5: while waiting for drain no heartbeat is written; on drain a dirty viewer is flushed once', async () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  let loads = 0;
  const broker = new StateSseBroker({ relay: stubRelay(mirror), live: { mirror: () => mirror, released: () => null }, heartbeatMs: 20, changeCheckMs: 600_000, minimumLoadIntervalMs: 0, log() {},
    loadState: async () => { loads += 1; return { status: 200, body: { character: { charId: CID, hp: 9 } } }; } });
  broker.applySettings({ delta: true });
  const response = scripted();
  broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
  try {
    await new Promise((resolve) => setTimeout(resolve, 10));
    loads = 0;
    response.accept = false;
    broker.write([...broker.viewers][0], ': probe\n\n'); // the socket asks to wait
    const before = response.writes.length;
    broker.expectWake(CID, 'cmd-1');
    broker.wake({ characterId: CID }); // a command result while waiting: marks the viewer dirty, no read yet
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(response.writes.slice(before).filter((w) => w.includes('event: heartbeat')).length, 0, 'no heartbeat while waiting for drain');
    assert.equal(loads, 0, 'no read while waiting for drain');
    response.accept = true; response.emit('drain');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(loads, 1, 'the drain flushes the dirty viewer once');
    response.emit('drain');
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(loads, 1, 'a second drain does not read again');
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.ok(response.writes.some((w) => w.includes('event: heartbeat')), 'heartbeats resume after drain');
  } finally { for (const v of [...broker.viewers]) broker.close(v); }
});

// Review r1 MAJOR: every close of a reader that still waits for drain (takeover, logout, stream off, load failure ...) cuts its
// socket too; otherwise the ended response keeps its queued bytes outside every viewer limit. A reader that drained is only ended.
test('T-X01-6: any close of a viewer that waits for drain destroys its socket; a drained viewer is only ended', () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const broker = new StateSseBroker({ relay: stubRelay(mirror), live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log() {} });
  broker.applySettings({ delta: true });
  const open = (token) => { const response = scripted(); response.destroyed = 0; response.destroy = function () { this.destroyed += 1; }; broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token, sessionHash: 'sess' }); return response; };
  try {
    const stuck = open('tok-a');
    stuck.accept = false;
    broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 101, ts: 1, f: { hp: [2, 2] } }); // waits for drain
    const next = open('tok-b'); // same character: takes the stuck one over
    assert.equal(stuck.writableEnded, true);
    assert.equal(stuck.destroyed, 1, 'the taken-over reader that waits for drain is cut off');
    broker.closeSession('sess'); // logout closes the new one, which drained (never waited)
    assert.equal(next.writableEnded, true);
    assert.equal(next.destroyed, 0, 'a reader that is not waiting is ended gracefully');
  } finally { for (const v of [...broker.viewers]) broker.close(v); }
});

// Review r1 MINOR: a wake read in flight when the viewer starts waiting for drain must not lose its patch: the viewer is marked
// dirty and the drain reads once more.
test('T-X01-5b: a viewer that starts waiting for drain during a wake read gets that change after the drain', async () => {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  let loads = 0, release;
  const broker = new StateSseBroker({ relay: stubRelay(mirror), live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, minimumLoadIntervalMs: 0, wakeLoadIntervalMs: 0, log() {},
    loadState: () => { loads += 1; return loads === 1 ? new Promise((resolve) => { release = resolve; }) : Promise.resolve({ status: 200, body: { character: { charId: CID, hp: 9 } } }); } });
  broker.applySettings({ delta: true });
  const response = scripted();
  broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' });
  try {
    const viewer = [...broker.viewers][0];
    viewer.fullId = 'e1:100'; viewer.body = { character: { charId: CID, hp: 1 } }; // a viewer that holds a full and a body
    broker.expectWake(CID, 'cmd-1');
    broker.wake({ characterId: CID }); // one shared wake read starts
    assert.equal(loads, 1);
    response.accept = false;
    broker.write(viewer, ': probe\n\n'); // the socket asks to wait while the read is out
    release({ status: 200, body: { character: { charId: CID, hp: 9 } } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(response.writes.filter((w) => w.includes('event: patch')).length, 0, 'no patch while waiting for drain');
    assert.equal(viewer.dirty, true, 'the change is owed');
    response.accept = true; response.emit('drain');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(loads, 2, 'one read on drain');
    const patches = response.writes.filter((w) => w.includes('event: patch'));
    assert.equal(patches.length, 1);
    assert.match(patches[0], /"hp":9/);
  } finally { for (const v of [...broker.viewers]) broker.close(v); }
});
