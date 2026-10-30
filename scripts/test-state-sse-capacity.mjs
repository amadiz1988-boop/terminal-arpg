// S2c acceptance is OFFLINE: real broker + relay; no HTTP listener, TCP, Native or DB.
import assert from 'node:assert/strict';
import test from 'node:test';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {harness} from './lib/sse-capacity-fixture.mjs';

for (const assembled of [false, true]) test(`offline capacity C-1/C/C+1 (${assembled ? 'Dashboard assembly' : 'broker option'})`, t => {
  const h = harness(t, {capacity: '3', assembled});
  h.env.STATE_SSE_MAXIMUM_VIEWERS = '9'; // Configuration is captured once, not read per subscription.
  assert.equal(h.open(1).accepted, true);
  assert.equal(h.open(2).accepted, true); // C-1
  assert.equal(h.broker.stats().viewers, 2);
  assert.equal(h.open(3).accepted, true); // C
  const calls = h.transport.calls.length;
  const over = h.open(4); // C+1
  assert.equal(over.accepted, false);
  assert.equal(over.response.status, 429);
  assert.equal(over.response.headers['retry-after'], '30');
  assert.deepEqual(JSON.parse(over.response.writes[0]), {error: 'state_stream_global_limit'});
  assert.equal(h.broker.stats().viewers, 3);
  assert.equal(h.transport.calls.length, calls, 'rejection never subscribes');
  assert.equal(over.response.eventNames().length + over.request.eventNames().length, 0);
  const replacement = h.open(5, 1);
  assert.equal(replacement.accepted, true, 'net-zero account replacement still fits C');
  assert.equal(h.broker.stats().viewers, 3);
});

test('offline: missing capacity still admits exactly 512, including real Dashboard assembly', t => {
  const h = harness(t, {assembled: true});
  for (let id = 1; id <= 512; id++) assert.equal(h.open(id).accepted, true);
  assert.equal(h.open(513).accepted, false);
});

for (const capacity of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, true, '', ' ', '1.5', 'Infinity', '1e3', '1000junk']) {
  test(`offline: invalid capacity ${String(capacity)} fails closed at construction`, () => {
    assert.throws(() => new StateSseBroker({maximumViewers: capacity}), {name: 'RangeError'});
  });
}
