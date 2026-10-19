// G8L-211 P-INVHYDRATE review gap (REVIEW.md MINOR-2, mutant X4): the overflow count of a viewer goes back to zero as soon as a full fits
// the socket buffer again, also when it was the backed-off full. Otherwise a long-lived healthy connection adds up old big fulls until a
// single later drop is backed off or the connection is released. Same scripted-response rig as test-g211-full-storm.mjs (unit).
import test from 'node:test';
import assert from 'node:assert/strict';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

const CID = 7;
const isFull = frame => /(^|\n)event: full\n/.test(frame);

function unit() {
  const mirror = { epoch: 'e1', seq: 100, f: { hp: [1, 1] } };
  const relay = { mirror: () => mirror, healthy: true, terminal: () => null, subscribe() {}, unsubscribe() {}, requestSnapshot() {}, setCommandSource() {}, onEvent() {}, replay: () => null };
  const writes = [], logs = [], state = { accept: false, drain: null };
  const response = { writeHead() {}, write: (frame) => { writes.push(frame); return state.accept; }, once: (type, fn) => { if (type === 'drain') state.drain = fn; }, end() {}, writableEnded: false };
  const broker = new StateSseBroker({ relay, heartbeatMs: 600_000, changeCheckMs: 600_000, fullBackoffMs: 5, log: line => logs.push(line) });
  broker.applySettings({ delta: true });
  assert.equal(broker.subscribe({ response, accountId: 1, characterId: CID, optIn: true, token: 'tok' }), true); // connect full: write returns false
  const viewer = [...broker.viewers][0];
  const delta = (seq) => broker.publish({ type: 'delta', cid: CID, epoch: 'e1', seq, ts: 1, f: { hp: [seq, seq] } });
  return { broker, viewer, writes, logs, state, delta };
}
const until = async (check, ms = 2000) => {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) assert.fail('timed out'); await new Promise(resolve => setTimeout(resolve, 2)); }
};

test('the backed-off full that fits the buffer resets the overflow count: a later single drop is answered promptly', async () => {
  const u = unit();
  assert.equal(u.viewer.fullOverflows, 1, 'the connect full filled the buffer');
  u.delta(101); // dropped
  u.state.drain(); // still full: the drain full overflows again
  assert.equal(u.viewer.fullOverflows, 2);
  u.delta(102); // dropped
  assert.equal(u.viewer.lost, true);
  u.state.accept = true; u.state.drain(); // lost with two overflows: backed off
  assert.equal(u.broker.metrics.fullBackoffs, 1);
  await until(() => !u.viewer.backoff);
  assert.equal(isFull(u.writes.at(-1)), true, 'the backed-off full went out and fit');
  assert.equal(u.viewer.fullOverflows, 0, 'back to zero');
  u.state.accept = false;
  u.delta(103); // accepted, congests
  u.delta(104); // dropped
  u.state.accept = true; u.state.drain();
  assert.equal(u.broker.metrics.fullBackoffs, 1, 'no second backoff');
  assert.equal(u.broker.metrics.fullStormClosed, 0);
  assert.equal(isFull(u.writes.at(-1)), true, 'one prompt full');
});
