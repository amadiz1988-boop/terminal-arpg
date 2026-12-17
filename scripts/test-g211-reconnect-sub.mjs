// Current Native ignores unknown commands, including RESUME. No production sockets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

function wire() {
  const sockets = [], commands = [], owners = new Map();
  let retry;
  const transport = new TcpHubTransport({ port: 1, pingMs: 600_000,
    setTimer: fn => (retry = { fn }), clearTimer() {},
    connect() {
      const socket = Object.assign(new EventEmitter(), {
        setEncoding() {}, setNoDelay() {},
        write(text) {
          commands.push(text.trim());
          const [verb, cid, token] = text.trim().split(' ');
          if (verb === 'SUB') owners.set(cid, token);
          if (verb === 'UNSUB' && owners.get(cid) === token) owners.delete(cid);
          // Other commands are dropped, just like the pinned Native parser.
          return true;
        },
        destroy() { if (!this.destroyed) { this.destroyed = true; owners.clear(); this.emit('close'); } },
      });
      sockets.push(socket); return socket;
    },
  });
  transport.start();
  return { transport, commands, owners, sockets, reconnect() { sockets.at(-1).destroy(); retry.fn(); sockets.at(-1).emit('connect'); } };
}

test('resume intent sends SUB without a seq to a Native-compatible unknown-command-dropping hub', () => {
  const h = wire();
  try {
    h.transport.subscribe(7, 'page.a', true, 42);
    h.sockets[0].emit('connect');
    assert.deepEqual(h.commands, ['SUB 7 page.a', 'CAPS'], 'PK-N5 1b: a viewer connection also asks CAPS (SVC)');
    assert.equal(h.owners.get('7'), 'page.a');
    h.transport.send('RESUME 8 ignored 1');
    assert.equal(h.owners.has('8'), false, 'fixture must not implement future Native RESUME');
  } finally { h.transport.stop(); }
});

test('TCP reconnect re-sends SUB for every entry, including full, gone and unconfirmed holders', () => {
  const h = wire();
  try {
    h.transport.subscribe(7, 'page.a'); h.sockets[0].emit('connect');
    h.transport.subscribe(8, 'page.b', true, 10); h.transport.subscribe(9, 'page.c');
    h.sockets[0].emit('data', JSON.stringify(full(11)) + '\n');
    h.sockets[0].emit('data', JSON.stringify({ v: 1, t: 'gone', cid: 8, epoch: 'e1', seq: 12 }) + '\n');
    const before = h.commands.length; h.reconnect();
    assert.deepEqual(h.commands.slice(before), ['SUB 7 page.a', 'SUB 8 page.b', 'SUB 9 page.c', 'CAPS']);
    assert.equal(h.owners.size, 3);
  } finally { h.transport.stop(); }
});

function brokerRig() {
  let now = 100_000, reads = 0;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport, clock: () => now });
  const broker = new StateSseBroker({ relay, clock: () => now, changeCheckMs: 600_000,
    heartbeatMs: 600_000, loadState: async () => { reads++; throw Error('no DB/API reads'); } });
  transport.up(); broker.applySettings({ delta: true });
  function open(extra = {}) {
    const r = Object.assign(new EventEmitter(), { writes: [], writeHead() {},
      write(frame) { this.writes.push(frame); return true; }, end() {} });
    broker.subscribe({ response: r, accountId: 1, characterId: 7, token: 'page.a', optIn: true, ...extra });
    return r;
  }
  return { transport, relay, broker, open, reads: () => reads,
    async advance(ms) { now += ms; await broker.tick(); },
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); } };
}

for (const [label, extra] of [
  ['forceFull', { resume: true, forceFull: true }],
  ['epoch mismatch', { resume: true, lastEventId: 'old:1' }],
  ['ring miss', { resume: true, lastEventId: 'e1:0' }],
]) test(`same-token replay-null on a held channel requests one SNAP and takes the Native answer: ${label}`, () => {
  const h = brokerRig();
  try {
    h.open(); h.transport.emit(full(10, { hp: [8, 10] }));
    const calls = h.transport.calls.length, snaps = h.transport.snapshots.length;
    const r = h.open(extra);
    const fulls = () => r.writes.filter(f => f.includes('event: full\n'));
    assert.equal(fulls().length, 0, 'no full put together by the web');
    assert.equal(h.transport.snapshots.length, snaps + 1, 'one SNAP asks Native for the baseline');
    h.transport.emit(full(11, { hp: [8, 10] }));
    const frames = fulls();
    assert.equal(frames.length, 1);
    assert.deepEqual(JSON.parse(frames[0].match(/^data: (.+)$/m)[1]).f.hp, [8, 10]);
    assert.equal(h.transport.calls.length, calls, 'same-token channel reused');
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});

test('replay-null + no mirror requests at most one snapshot per connect, never on ticks, deltas or drain', async () => {
  const h = brokerRig();
  try {
    const r = h.open({ resume: true, forceFull: true });
    assert.deepEqual(h.transport.snapshots, [7]);
    for (let seq = 1; seq <= 5; seq++) { await h.advance(2000); h.transport.emit(delta(seq)); }
    const v = [...h.broker.viewers][0];
    r.write = () => false; h.broker.write(v, ': congested\n\n'); r.write = () => true; r.emit('drain');
    await h.advance(30_000);
    assert.equal(h.transport.snapshots.length, 1);
    h.open({ resume: true, forceFull: true });
    assert.equal(h.transport.snapshots.length, 2, 'one fresh request at reconnect');
    for (let seq = 6; seq <= 8; seq++) { await h.advance(2000); h.transport.emit(delta(seq)); }
    assert.equal(h.transport.snapshots.length, 2);
    h.transport.emit(full(20)); h.transport.emit(delta(23));
    await h.advance(2000); h.transport.emit(delta(24));
    assert.equal(h.transport.snapshots.length, 2, 'gap recovery does not create a SNAP retry loop');
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});

test('same token + no mirror reconnects within 100ms each send exactly one SNAP, with none on ticks/gap/delta/drain', async () => {
  const h = brokerRig();
  try {
    h.open({ resume: true, forceFull: true });
    assert.deepEqual(h.transport.snapshots, [7]);
    for (let i = 1; i <= 4; i++) {
      await h.advance(25);
      const r = h.open({ resume: true, forceFull: true });
      assert.equal(h.transport.snapshots.length, i + 1, 'exactly one SNAP per rapid reconnect');
      const v = [...h.broker.viewers][0];
      h.transport.emit(delta(i)); await h.broker.tick();
      r.write = () => false; h.broker.write(v, ': congested\n\n');
      r.write = () => true; r.emit('drain');
      assert.equal(h.transport.snapshots.length, i + 1, 'no delta/tick/drain SNAP');
    }
    assert.equal(h.transport.calls.length, 1, 'same upstream token/channel reused');
    h.transport.emit(full(20)); h.transport.emit(delta(23));
    for (let i = 0; i < 10; i++) { await h.advance(3000); h.transport.emit(delta(24 + i)); }
    assert.equal(h.transport.snapshots.length, 5, 'no gap or timed SNAP retries');
    assert.equal(h.reads(), 0);
  } finally { h.close(); }
});
