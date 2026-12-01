import test from 'node:test';
import assert from 'node:assert/strict';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';
import { EventEmitter } from 'node:events';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { encodeSseEvent } from '../ops/ro-stack/combat-sse.mjs';

// E0 wire examples are independent of state seq; a relay must not interpret sight events.
const frame = (k, extra = {}) => ({ v: 1, t: 'sight', cid: 7, aid: 2000001,
  epoch: 'sight-epoch', k, ts: 1792068036976, ss: 0, ...extra });

test('sight base/ev/end pass unchanged before full, during resync and after gone, never enter state replay', () => {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  const received = [];
  relay.onEvent(event => received.push(event));
  relay.subscribe(7, 'sight-owner');
  transport.up();
  try {
    for (const prepare of [() => {}, () => {
      transport.emit(full(10));
      transport.emit(delta(12)); // gap: sight must not trigger or wait for a state SNAP
    }, () => transport.emit({ v: 1, t: 'gone', cid: 7, epoch: 'e1', seq: 20, r: 'FORGET' })]) {
      prepare();
      const position = relay.position(7);
      const snapshots = [...transport.snapshots];
      const examples = [frame('base', { why: 'OPEN', map: 'prontera', self: { id: 7, kd: 'pc', x: 1, y: 2 } }),
        frame('ev', { ss: 8, ev: [{ e: 'act', s: 7, t: 1001, at: 1792068036900,
          amo: 432, dmo: 288, dmg: 37, dmg2: 0, div: 1, ty: 0 }], future: { opaque: ['中', null, 9] } }),
        frame('end', { ss: 9, why: 'CLOSE' })];
      const before = received.length;
      for (const example of examples) {
        const saved = structuredClone(example);
        transport.emit(example);
        assert.deepEqual(example, saved, 'the input object is not mutated');
      }
      assert.deepEqual(received.slice(before), examples.map(example => ({ ...example, type: 'sight' })));
      assert.deepEqual(relay.position(7), position, 'sight never advances state seq/epoch');
      assert.deepEqual(transport.snapshots, snapshots, 'sight never requests a snapshot');
      assert.equal(relay.replay(7, 'e1', 0), null, 'no sight history in the state ring');
    }
    const before = received.length;
    transport.emit(frame('ev', { cid: 8 }));
    transport.emit(frame('ev', { v: 2 }));
    assert.equal(received.length, before, 'only v1 frames of a subscribed character pass');
    transport.emit(full(21));
    transport.emit(delta(22));
    assert.equal(relay.position(7).seq, 22, 'the existing state lane still works');
    assert.deepEqual(relay.replay(7, 'e1', 21).map(event => event.seq), [22]);
  } finally { relay.stop(); }
});

function response() {
  return Object.assign(new EventEmitter(), { writes: [], writableLength: 0, writableEnded: false, accept: true,
    writeHead() {}, write(text) { this.writes.push(String(text)); return this.accept; },
    end() { this.writableEnded = true; this.emit('close'); } });
}

function setup() {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  const logs = [];
  const broker = new StateSseBroker({ relay, heartbeatMs: 600000, changeCheckMs: 600000,
    log: line => logs.push(line) });
  broker.applySettings({ delta: true });
  transport.up();
  const open = cid => {
    const res = response();
    assert.equal(broker.subscribe({ response: res, accountId: cid, characterId: cid, optIn: true, token: `sight-${cid}` }), true);
    return res;
  };
  return { transport, relay, broker, logs, open, close() {
    for (const viewer of broker.viewers) broker.close(viewer);
    relay.stop();
  } };
}

test('SSE sight uses the same character stream without id, replay, drain resend or a new read', () => {
  const n = setup();
  try {
    const target = n.open(7), other = n.open(8);
    const snapshots = [...n.transport.snapshots];
    target.writes.length = 0; other.writes.length = 0;
    target.accept = false;
    const examples = [frame('base', { why: 'OPEN', map: 'prontera', self: { id: 7 } }),
      frame('ev', { ss: 1, ev: [{ e: 'mv', id: 7, fx: 1, fy: 2, tx: 3, ty: 4, at: 1792068036900, t0: 1792068036800 }] }),
      frame('end', { ss: 2, why: 'CLOSE' })];
    for (const example of examples) n.transport.emit(example);
    assert.deepEqual(target.writes, examples.map(example => encodeSseEvent({ event: 'sight',
      data: { ...example, type: 'sight', characterId: 7 } })));
    assert.deepEqual(other.writes, [], 'no cross-character fanout');
    assert.ok(target.writes.every(text => !/^id:/m.test(text)), 'sight does not change EventSource Last-Event-ID');
    const count = target.writes.length;
    target.accept = true; target.emit('drain');
    assert.equal(target.writes.length, count, 'drain does not replay sight');
    assert.deepEqual(n.transport.snapshots, snapshots, 'no sight snapshot request');
    assert.equal(n.broker.metrics.fulls, 0, 'no synthetic state full');
    assert.equal(n.broker.metrics.stalled, 1);
  } finally { n.close(); }
});

test('sight shares the unchanged inclusive 512 KiB cap: exact fit writes, one byte over closes only that viewer', () => {
  const n = setup();
  try {
    const slow = n.open(7), other = n.open(8);
    slow.writes.length = 0; other.writes.length = 0;
    const event = frame('ev', { ss: 1, ev: [{ e: 'hp', id: 1001, hp: 2, mhp: 10, at: 1792068036900 }] });
    const wire = encodeSseEvent({ event: 'sight', data: { ...event, type: 'sight', characterId: 7 } });
    assert.equal(n.broker.maximumViewerBufferBytes, 512 * 1024);
    slow.writableLength = 512 * 1024 - Buffer.byteLength(wire);
    slow.accept = false;
    n.transport.emit(event);
    assert.deepEqual(slow.writes, [wire], 'exact fit is accepted even when write returns false');
    assert.equal(slow.writableEnded, false);
    slow.writableLength += 1;
    n.transport.emit(event);
    assert.deepEqual(slow.writes, [wire], 'the over-cap frame is not written');
    assert.equal(slow.writableEnded, true);
    assert.equal(other.writableEnded, false);
    assert.equal(n.broker.viewers.size, 1);
    assert.equal(n.broker.metrics.overLimitClosed, 1);
    assert.deepEqual(n.logs, [`STATE_SSE_OVER_LIMIT cid=7 pending=${slow.writableLength} frame=${Buffer.byteLength(wire)}`]);
    assert.deepEqual(n.transport.calls.filter(call => call[0] === 'UNSUB'), [['UNSUB', 7, 'sight-7']]);
    const surviving = frame('end', { cid: 8, why: 'CLOSE' });
    n.transport.emit(surviving);
    assert.deepEqual(other.writes, [encodeSseEvent({ event: 'sight', data: { ...surviving, type: 'sight', characterId: 8 } })]);
  } finally { n.close(); }
});
