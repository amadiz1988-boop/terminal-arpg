// S2c acceptance is OFFLINE: real broker + relay; no HTTP listener, TCP, Native or DB.
import assert from 'node:assert/strict';
import test from 'node:test';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {setImmediate as turn} from 'node:timers/promises';
import {full} from './g211-notify-fixtures.mjs';
import {harness, frames, census} from './lib/sse-capacity-fixture.mjs';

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

test('offline N=1000: every real broker viewer gets full; close/error/abort return all resources to baseline', {timeout: 10000}, async t => {
  const h = harness(t, {capacity: 1000, assembled: true});
  const before = census(h), rssBefore = process.memoryUsage().rss;
  for (let id = 1; id <= 1000; id++) {
    const connection = h.open(id);
    assert.equal(connection.accepted, true);
    h.transport.emit(full(1, {}, 'capacity', id));
    assert.equal(frames(connection.response, 'full').length, 1);
  }
  const rssConnected = process.memoryUsage().rss, connected = census(h);
  assert.equal(h.broker.stats().viewers, 1000, '1000 accepted, not 512 accepted plus 488 refused');
  assert.equal(h.open(1001).accepted, false);
  for (const [index, connection] of h.connections.slice(0, 1000).entries()) {
    if (index % 3 === 0) connection.response.emit('close');
    else if (index % 3 === 1) connection.response.emit('error', Error('offline disconnect'));
    else connection.request.emit('aborted');
    assert.equal(h.broker.live.mirror(index + 1), null);
  }
  await turn();
  const after = census(h), rssAfter = process.memoryUsage().rss;
  console.log(JSON.stringify({label: 'OFFLINE_S2C_N1000', before, connected, after,
    rssBytes: {before: rssBefore, connected: rssConnected, after: rssAfter}, realTcpSocketsOpened: 0,
    osSocketCensus: 'NOT_MEASURED', nativeHub: 'NOT_MEASURED',
    sql: {dbConnectionsOpened: 0, fullHttpRoute: 'NOT_MEASURED'}}));
  assert.deepEqual(after, before, 'every broker map/set, viewer listener, relay ref and timer returns to baseline');
});

for (const capacity of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, null, true, '', ' ', '1.5', 'Infinity', '1e3', '1000junk']) {
  test(`offline: invalid capacity ${String(capacity)} fails closed at construction`, () => {
    assert.throws(() => new StateSseBroker({maximumViewers: capacity}), {name: 'RangeError'});
  });
}
