// G8L-211 I-60 hotfix: a full larger than the socket's writableHighWaterMark (16 KB) must not be re-sent forever on drain.
// Real http socket + real StateSseBroker (the client reads every frame like an EventSource); the relay is a stub holding one mirror.
// G8L-211 P0 W-P0a replaces the #288 drain recovery: nothing is dropped below the per-viewer cap, so a drain re-sends nothing;
// past the cap the viewer is closed (scripts/test-g211-viewer-limit.mjs) and the page reconnects itself (rules 7, 10).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const HWM = 16 * 1024, CID = 7;

// Bag of n Native slots with refine, four cards and five random options on every slot (an end-game gear bag).
const bag = (n) => Array.from({ length: n }, (_, i) => ({ i, id: 1000 + i, n: 1, eq: 0,
  rf: 7, c: [4001, 4002, 4003, 4004], o: [[1, 5, 0], [2, 9, 0], [3, 4, 0], [4, 8, 0], [5, 2, 0]] }));

function rig({ slots, brokerOptions = {} }) {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d: slots } } };
  const relay = { position: () => mirror && { epoch: mirror.epoch, seq: mirror.seq }, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot(cid) { if (mirror) this.publish?.({ type: 'full', cid, ...mirror }); return true; },
    setCommandSource() {}, onEvent(listener) { this.publish = listener; }, replay: () => null };
  const logs = [];
  const broker = new StateSseBroker({ relay, live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log: line => logs.push(line), ...brokerOptions });
  broker.applySettings({ delta: true });
  const received = []; // { event, bytes, data } per SSE frame the client read, in order
  let tail = '', onResponse = null, ended = false;
  // Node's default is 16 KB on Windows (the live machine) and 64 KB elsewhere: pin the live one, so the fixture's full overflows on every OS.
  const web = http.createServer({ highWaterMark: HWM }, (request, response) => {
    onResponse?.(response);
    assert.equal(broker.subscribe({ response, request, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true);
  });
  return {
    broker, logs, received, mirror, web,
    wire: (listen) => { onResponse = listen; },
    get ended() { return ended; },
    async open() {
      // Registered before listen, so an assertion that fails later still closes the server and the client socket.
      after(async () => { web.closeAllConnections?.(); await new Promise(resolve => web.close(resolve)); });
      await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
      return new Promise(resolve => http.get({ host: '127.0.0.1', port: web.address().port, path: '/api/state/stream' }, (res) => {
        after(() => res.destroy());
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          tail += chunk;
          let at;
          while ((at = tail.indexOf('\n\n')) >= 0) {
            const text = tail.slice(0, at + 2); tail = tail.slice(at + 2);
            const event = text.match(/^event: (.+)$/m)?.[1];
            if (event) received.push({ event, bytes: Buffer.byteLength(text), data: JSON.parse(text.match(/^data: (.+)$/m)[1]) });
          }
        });
        res.on('end', () => { ended = true; });
        resolve(res);
      }));
    },
    async close(res) { for (const v of [...broker.viewers]) broker.close(v); res.destroy(); await new Promise(resolve => web.close(resolve)); },
  };
}
const until = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) assert.fail('timed out'); await new Promise(resolve => setTimeout(resolve, 5)); }
};
const quiet = (ms = 400) => new Promise(resolve => setTimeout(resolve, ms)); // observation window for "no further frames"
const fulls = r => r.received.filter(e => e.event === 'full');
const isFull = frame => /(^|\n)event: full\n/.test(frame);
// A viewer on a scripted response: write() answers `accept`, the test fires 'drain' itself.
function unit({ brokerOptions = {} } = {}) {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const relay = { position: () => mirror && { epoch: mirror.epoch, seq: mirror.seq }, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot(cid) { if (mirror) this.publish?.({ type: 'full', cid, ...mirror }); return true; }, setCommandSource() {}, onEvent(listener) { this.publish = listener; }, replay: () => null };
  const writes = [], logs = [];
  const state = { accept: false, drain: null };
  const response = { writeHead() {}, write: (frame) => { writes.push(frame); return state.accept; }, once: (type, fn) => { if (type === 'drain') state.drain = fn; }, end() {}, writableEnded: false };
  const broker = new StateSseBroker({ relay, live: { mirror: () => mirror, released: () => null }, heartbeatMs: 600_000, changeCheckMs: 600_000, log: line => logs.push(line), ...brokerOptions });
  broker.applySettings({ delta: true });
  assert.equal(broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true); // connect full: write returns false
  const viewer = [...broker.viewers][0];
  const delta = (seq, hp = 1) => broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq, ts: 1, f: { hp: [hp, hp] } });
  return { broker, viewer, writes, logs, state, delta, mirror, fullWrites: () => writes.filter(isFull).length };
}

for (const slots of [150, 200]) {
  // T-X01-2 (P0): the #288 result stays — one full for a bag over the 16 KB high-water mark — and the 512 KiB cap does not close it.
  test(`a bag full over the 16 KB high-water mark (${slots} gear slots) reaches the client once, not in a loop, and is not closed`, async () => {
    const r = rig({ slots: bag(slots) });
    assert.ok(Buffer.byteLength(JSON.stringify(r.mirror.f)) > HWM, 'fixture: the Native full alone is over the high-water mark');
    const res = await r.open();
    await until(() => fulls(r).length >= 1);
    await quiet();
    assert.equal(fulls(r).length, 1, 'one full, no re-send on drain');
    assert.equal(fulls(r)[0].data.f.inv.d.length, slots, 'the full holds the whole bag');
    assert.equal(r.broker.metrics.fulls, 1);
    assert.equal(r.broker.metrics.overLimitClosed, 0, 'below the per-viewer cap');
    assert.equal(r.broker.viewers.size, 1, 'still open');
    await r.close(res);
  });
}

// P0 (replaces the #288 drain recovery): a frame that arrives while the socket asks to wait is written, so a drain never owes a full.
test('a delta that arrives while the 200-slot full waits for drain is written in order, and the drain sends no full', async () => {
  const r = rig({ slots: bag(200) });
  let injected = false;
  // Before the broker's own drain handler: a Native delta arrives while the viewer still waits for drain (the #288 "dropped" case).
  r.wire(response => response.on('drain', () => { if (injected) return; injected = true; r.broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: 101, ts: 1, f: { hp: [2, 2] } }); }));
  const res = await r.open();
  await until(() => r.received.some(e => e.event === 'delta'));
  await quiet();
  assert.equal(fulls(r).length, 1, 'connect full only: nothing was lost, so nothing is re-sent');
  assert.deepEqual(r.received.filter(e => e.event === 'delta').map(e => e.data.seq), [101]);
  assert.equal(r.broker.metrics.overLimitClosed, 0);
  assert.ok(!r.logs.some(line => line.includes('STATE_SSE_FULL_STORM')), 'no storm path left');
  await r.close(res);
});

test('a delta published on every drain: every delta arrives, one full, never released below the cap', async () => {
  const r = rig({ slots: bag(200) });
  let seq = 100;
  r.wire(response => response.on('drain', () => r.broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, f: { hp: [1, 1] } })));
  const res = await r.open();
  await until(() => r.received.some(e => e.event === 'delta'));
  await quiet();
  assert.equal(fulls(r).length, 1);
  const seqs = r.received.filter(e => e.event === 'delta').map(e => e.data.seq);
  assert.deepEqual(seqs, Array.from({ length: seq - 100 }, (_, i) => 101 + i), 'all deltas, in order');
  assert.equal(r.broker.viewers.size, 1, 'not released');
  assert.equal(r.ended, false);
  await r.close(res);
});

test('a drain sends nothing; the viewer just stops waiting', () => {
  const u = unit();
  assert.notEqual(u.viewer.stalledAt, null, 'the connect full filled the buffer: waiting for drain');
  const count = u.writes.length;
  u.state.accept = true; u.state.drain();
  assert.equal(u.writes.length, count, 'no full on drain');
  assert.equal(u.viewer.stalledAt, null);
  assert.equal(u.broker.metrics.fulls, 1);
});

test('a Native full that arrives while the viewer waits for drain is written at once, not skipped and re-sent later', () => {
  const u = unit();
  u.broker.publish({ type: 'full', cid: CID, epoch: 'e2', seq: 5, f: { hp: [9, 9] }, reason: 'map' }); // teleport baseline
  assert.equal(u.fullWrites(), 2, 'connect full + the teleport full, written in order');
  assert.match(u.writes.at(-1), /"epoch":"e2"/);
  u.state.accept = true; u.state.drain();
  assert.equal(u.fullWrites(), 2, 'no drain full');
});

test('big fulls that each fill the socket buffer again: never backed off or released while below the cap', () => {
  const u = unit();
  for (let n = 0; n < 10; n += 1) {
    u.state.accept = true; u.state.drain();
    u.state.accept = false;
    u.broker.hotFull(u.viewer, u.mirror, 'test'); // a big full that fills the buffer by itself
    assert.notEqual(u.viewer.stalledAt, null);
    u.delta(101 + n);
  }
  assert.equal(u.viewer.closed, false, 'not released');
  assert.equal(u.broker.metrics.overLimitClosed, 0);
  assert.equal(u.viewer.backoff, undefined, 'no backoff timer exists');
  assert.equal(u.writes.filter(w => w.includes('event: delta\n')).length, 10, 'every delta written');
});
