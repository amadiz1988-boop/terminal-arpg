// G8L-211 I-60 hotfix: a full larger than the socket's writableHighWaterMark (16 KB) must not be re-sent forever on drain.
// Real http socket + real StateSseBroker (the client reads every frame like an EventSource); the relay is a stub holding one mirror.
// A drain re-sends a full only when frames were really dropped; the re-send is bounded, backed off and traced (rules 7, 10).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const HWM = 16 * 1024, CID = 7, RUNAWAY = 400;

// Bag of n Native slots with refine, four cards and five random options on every slot (an end-game gear bag).
const bag = (n) => Array.from({ length: n }, (_, i) => ({ i, id: 1000 + i, n: 1, eq: 0,
  rf: 7, c: [4001, 4002, 4003, 4004], o: [[1, 5, 0], [2, 9, 0], [3, 4, 0], [4, 8, 0], [5, 2, 0]] }));

function rig({ slots, brokerOptions = {} }) {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1], inv: { gen: 1, d: slots } } };
  const relay = { mirror: () => mirror, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot() {},
    setCommandSource() {}, onEvent() {}, replay: () => null };
  const logs = [];
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log: line => logs.push(line), ...brokerOptions });
  broker.applySettings({ delta: true });
  const received = []; // { event, bytes, data } per SSE frame the client read, in order
  let tail = '', onResponse = null, ended = false;
  const web = http.createServer((request, response) => {
    onResponse?.(response);
    assert.equal(broker.subscribe({ response, request, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true);
  });
  return {
    broker, logs, received, mirror, web,
    wire: (listen) => { onResponse = listen; },
    get ended() { return ended; },
    async open() {
      await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
      return new Promise(resolve => http.get({ host: '127.0.0.1', port: web.address().port, path: '/api/state/stream' }, (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          tail += chunk;
          let at;
          while ((at = tail.indexOf('\n\n')) >= 0) {
            const text = tail.slice(0, at + 2); tail = tail.slice(at + 2);
            const event = text.match(/^event: (.+)$/m)?.[1];
            if (event) received.push({ event, bytes: Buffer.byteLength(text), data: JSON.parse(text.match(/^data: (.+)$/m)[1]) });
          }
          if (received.length >= RUNAWAY) res.destroy(); // a full storm must fail the assertions, not exhaust the test process's heap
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
  const state = { accept: false, drain: null, mirrorReads: 0, noMirror: false, terminal: null };
  const relay = { mirror: () => { state.mirrorReads += 1; return state.noMirror ? null : mirror; }, healthy: true, terminal: () => state.terminal, subscribe() {}, unsubscribe() {}, requestSnapshot() {}, setCommandSource() {}, onEvent() {}, replay: () => null };
  const writes = [], logs = [];
  const response = { writeHead() {}, write: (frame) => { writes.push(frame); return state.accept; }, once: (type, fn) => { if (type === 'drain') state.drain = fn; }, end() {}, writableEnded: false };
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, log: line => logs.push(line), ...brokerOptions });
  broker.applySettings({ delta: true });
  assert.equal(broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true); // connect full: write returns false
  const viewer = [...broker.viewers][0];
  const delta = (seq, hp = 1) => broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq, ts: 1, f: { hp: [hp, hp] } });
  return { broker, viewer, writes, logs, state, delta, mirror, fullWrites: () => writes.filter(isFull).length };
}

for (const slots of [150, 200]) {
  test(`a bag full over the 16 KB high-water mark (${slots} gear slots) reaches the client once, not in a loop`, async () => {
    const r = rig({ slots: bag(slots) });
    assert.ok(Buffer.byteLength(JSON.stringify(r.mirror.f)) > HWM, 'fixture: the Native full alone is over the high-water mark');
    const res = await r.open();
    try {
      await until(() => fulls(r).length >= 1);
      await quiet();
      assert.equal(fulls(r).length, 1, 'one full, no re-send on drain');
      assert.equal(fulls(r)[0].data.f.inv.d.length, slots, 'the full holds the whole bag');
      assert.equal(r.broker.metrics.fulls, 1);
    } finally { await r.close(res); }
  });
}

test('a drain after a really dropped frame still sends the one full that closes the gap', async () => {
  const r = rig({ slots: bag(200) });
  let seq = 100, injected = false;
  // Before the broker's own drain handler: a Native delta arrives while the viewer is still congested, so it is dropped.
  r.wire(response => response.on('drain', () => { if (injected) return; injected = true; r.broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, f: { hp: [2, 2] } }); }));
  const res = await r.open();
  try {
    await until(() => fulls(r).length >= 2);
    await quiet();
    assert.equal(fulls(r).length, 2, 'connect full + exactly one drain full for the one dropped delta');
    assert.equal(fulls(r)[1].data.reason, 'drain');
  } finally { await r.close(res); }
});

test('events dropped around every drain re-send the full a bounded number of times, back off, trace and then release the viewer', async () => {
  const r = rig({ slots: bag(200), brokerOptions: { fullBackoffMs: 5 } });
  let seq = 100;
  r.wire(response => response.on('drain', () => r.broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq: ++seq, ts: 1, f: { hp: [1, 1] } })));
  const res = await r.open();
  try {
    await until(() => r.ended, 6000);
    assert.ok(fulls(r).length >= 2 && fulls(r).length <= 8, `bounded full re-sends (got ${fulls(r).length})`);
    assert.equal(r.broker.metrics.fullStormClosed, 1, 'degraded: the viewer was released');
    assert.ok(r.broker.metrics.fullBackoffs >= 1, 'the retries were backed off');
    assert.ok(r.logs.some(line => line.includes('STATE_SSE_FULL_STORM') && line.includes(`cid=${CID}`)), 'traced');
    assert.equal(r.broker.viewers.size, 0);
  } finally { await r.close(res); }
});

test('a drain with nothing dropped sends no full', () => {
  const u = unit();
  assert.equal(u.viewer.congested, true);
  const count = u.writes.length;
  u.state.accept = true; u.state.drain();
  assert.equal(u.writes.length, count, 'no full: nothing was dropped');
  assert.equal(u.viewer.congested, false);
  assert.equal(u.broker.metrics.fulls, 1);
});

test('a Native full that arrives while the viewer is congested is skipped but counts as dropped: the drain sends a full', () => {
  const u = unit();
  u.broker.publish({ type: 'full', cid: CID, epoch: 'e2', seq: 5, f: { hp: [9, 9] }, reason: 'map' }); // teleport baseline, skipped
  assert.equal(u.viewer.lost, true);
  u.mirror.epoch = 'e2'; u.mirror.seq = 5; u.mirror.f = { hp: [9, 9] };
  u.state.accept = true; u.state.drain();
  assert.equal(u.fullWrites(), 2, 'connect full + drain full');
  assert.match(u.writes.at(-1), /"epoch":"e2"/);
});

// Reviewer minors (X4/X5/X6): the overflow count resets and the backoff really holds, so a healthy long-lived viewer is not mistaken for a storm.
test('overflows reset on a drain without drops: a healthy viewer is never released however many big fulls filled its buffer', () => {
  const u = unit({ brokerOptions: { fullBackoffMs: 5 } });
  for (let n = 0; n < 10; n += 1) {
    u.state.accept = true; u.state.drain(); // drained with nothing lost: count back to zero
    assert.equal(u.viewer.fullOverflows, 0, `round ${n}`);
    u.state.accept = false;
    u.broker.hotFull(u.viewer, u.mirror, 'test'); // a big full that again fills the buffer by itself
    assert.equal(u.viewer.congested, true);
    assert.equal(u.viewer.fullOverflows, 1);
  }
  u.delta(101); // now one really dropped frame
  u.state.accept = true; u.state.drain();
  assert.equal(u.broker.metrics.fullStormClosed, 0, 'not released');
  assert.equal(u.viewer.closed, false);
  assert.equal(u.broker.metrics.fullBackoffs, 0, 'and not backed off either: one drop, one prompt full');
  assert.equal(isFull(u.writes.at(-1)), true);
});

test('fulls that fit in the buffer (map changes, resyncs) never count as overflows: a later single drop is answered promptly, not backed off or released', () => {
  const u = unit({ brokerOptions: { fullBackoffMs: 5 } });
  u.state.accept = true; u.state.drain(); // connect full drained
  for (let n = 0; n < 10; n += 1) {
    u.broker.hotFull(u.viewer, u.mirror, 'map'); // a full the socket took without filling its buffer
    assert.equal(u.viewer.congested, false);
    assert.equal(u.viewer.fullOverflows, 0, `full ${n}`);
  }
  u.state.accept = false;
  u.delta(101); // accepted, congests
  u.delta(102); // dropped
  assert.equal(u.viewer.lost, true);
  u.state.accept = true; u.state.drain();
  assert.equal(u.broker.metrics.fullStormClosed, 0);
  assert.equal(u.broker.metrics.fullBackoffs, 0);
  assert.equal(isFull(u.writes.at(-1)), true, 'one prompt full');
});

test('during the backoff the viewer stays congested: writes are dropped and marked lost, and the backed-off full carries them', async () => {
  const u = unit({ brokerOptions: { fullBackoffMs: 20 } });
  u.viewer.fullOverflows = 2; u.viewer.lost = true; // a full that keeps filling the buffer while frames are lost
  u.state.drain();
  assert.equal(u.broker.metrics.fullBackoffs, 1);
  assert.equal(u.viewer.congested, true, 'held during the backoff');
  const count = u.writes.length;
  u.delta(101, 3); // dropped during the wait
  assert.equal(u.writes.length, count, 'nothing written during the backoff');
  assert.equal(u.viewer.lost, true, 'and the drop is remembered');
  u.state.accept = true;
  await until(() => u.fullWrites() >= 2, 2000);
  assert.equal(u.viewer.congested, false);
  assert.equal(u.viewer.lost, false, 'the backed-off full is the new baseline');
  u.broker.close(u.viewer);
});

test('a viewer closed during the backoff gets no late full', async () => {
  const u = unit({ brokerOptions: { fullBackoffMs: 20 } });
  u.viewer.fullOverflows = 2; u.viewer.lost = true;
  u.state.drain();
  assert.ok(u.viewer.backoff, 'a backoff timer is pending');
  u.broker.close(u.viewer);
  u.state.accept = true;
  const reads = u.state.mirrorReads;
  await quiet(120);
  assert.equal(u.fullWrites(), 1, 'only the connect full');
  assert.equal(u.state.mirrorReads, reads, 'and the timer did not even run: the close cleared it');
});

test('a full sent for another reason (map change) is the baseline for earlier drops: the next drain owes nothing', () => {
  const u = unit();
  u.viewer.lost = true; u.viewer.congested = false; // a drop recorded earlier, the socket is writable again
  u.state.accept = true;
  u.broker.hotFull(u.viewer, u.mirror, 'map');
  assert.equal(u.viewer.lost, false, 'the full carried everything dropped before it');
});

test('a gone viewer that lost frames gets the terminal frame on drain, not a full', () => {
  const u = unit();
  u.viewer.gone = true; u.state.noMirror = true;
  u.state.terminal = { type: 'gone', cid: CID, epoch: 'e1', seq: 101, ts: 1, reason: 'logout' };
  u.delta(101); // dropped while congested
  u.state.accept = true; u.state.drain();
  assert.equal(u.fullWrites(), 1, 'no new full');
  assert.equal(/event: gone/.test(u.writes.at(-1)), true, 'the terminal gone frame');
});
