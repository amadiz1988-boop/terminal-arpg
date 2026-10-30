import assert from 'node:assert/strict';
import {Writable} from 'node:stream';
import {once} from 'node:events';
import test from 'node:test';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {FakeTransport} from './g211-notify-fixtures.mjs';

// Real Writable buffering: only the final taken chunk is held across highWaterMark.
class Response extends Writable {
  constructor({holdTaken = true, throwTaken = false} = {}) {
    super({highWaterMark: 16, autoDestroy: false});
    this.holdTaken = holdTaken;
    this.throwTaken = throwTaken;
    this.chunks = [];
    this.results = [];
    this.destroyCalls = 0;
  }
  writeHead() {}
  destroy(error) { this.destroyCalls += 1; return super.destroy(error); }
  write(chunk, ...args) {
    if (this.throwTaken && String(chunk).includes('event: taken\n')) throw new Error('EPIPE');
    const accepted = super.write(chunk, ...args);
    this.results.push(accepted);
    return accepted;
  }
  _write(chunk, encoding, callback) {
    this.chunks.push(String(chunk));
    if ((this.holdTaken && String(chunk).includes('event: taken\n')) ||
        (this.holdCombat && String(chunk).includes('event: combat\n'))) this.release = callback;
    else callback();
  }
}

function setup(t, options = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({transport, lingerMs: 0});
  transport.up(true);
  const broker = new StateSseBroker({relay, congestedCloseMs: 30_000,
    loadState: () => { throw new Error('taken must not load state'); }, ...options});
  broker.applySettings({delta: true});
  const responses = [];
  t.after(() => {
    for (const viewer of [...broker.viewers]) broker.close(viewer);
    for (const response of responses) response.destroy();
    relay.stop();
  });
  const open = (token, responseOptions = {}, extra = {}) => {
    const response = new Response(responseOptions);
    responses.push(response);
    const accepted = broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token, ...extra});
    return {response, accepted};
  };
  return {broker, transport, open};
}

// Independent contract: nodejs.org/api/stream.html, write(false) may never drain;
// prompt.txt requires drain or a bounded destroy, not end() with a pending chunk.
test('takeover destroys a final taken write that never drains, outside the viewer quota', {timeout: 10_000}, (t) => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {broker, open} = setup(t);
  const {response: old} = open('old-token');
  const {response: winner} = open('new-token');
  assert.equal(old.results.at(-1), false, 'the taken write itself crosses highWaterMark');
  assert.equal(broker.stats().viewers, 1, 'only the new holder counts');
  t.mock.timers.tick(30_000);
  assert.equal(old.destroyed, true, 'undrained taken socket must be destroyed at its deadline');
  assert.equal(winner.destroyed, false);
});

test('a previously stalled holder is destroyed without appending another chunk', {timeout: 10_000}, (t) => {
  const n = setup(t);
  const {response} = n.open('old-token');
  response.holdCombat = true;
  n.broker.publish({type: 'combat', cid: 7, epoch: 'e1', seq: 1, f: {zeny: 8}});
  assert.equal(response.results.at(-1), false);
  const writes = response.results.length;
  n.open('new-token');
  assert.equal(response.destroyed, true);
  assert.equal(response.results.length, writes, 'write(false) forbids even a further taken write');
  assert.equal(n.broker.stats().viewers, 1);
});

for (const cause of ['drain', 'timeout', 'disconnect', 'error']) {
  test(`quota one: old ${cause} cannot release the winner's relay subscription`, {timeout: 10_000}, async (t) => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const n = setup(t, {maximumViewers: 1, maximumViewersPerAccount: 1});
    const {response: old} = n.open('old-token');
    const {response: winner, accepted} = n.open('new-token', {}, {sessionHash: 'winner-session'});
    assert.equal(accepted, true);
    const closed = new Promise(resolve => old.once('close', resolve));
    if (cause === 'drain') {
      const finished = once(old, 'finish');
      old.release();
      await new Promise(setImmediate);
      assert.equal(old.writableEnded, true);
      await finished;
      old.destroy();
    } else if (cause === 'timeout') {
      t.mock.timers.tick(30_000);
      assert.equal(old.destroyed, true);
    } else old.destroy(cause === 'error' ? new Error('EPIPE') : undefined);
    await closed;
    assert.equal(n.broker.stats().viewers, 1);
    assert.equal(winner.destroyed, false);
    assert.equal(n.transport.calls.filter(([verb]) => verb === 'UNSUB').length, 0);
    assert.equal(n.transport.subs.has(7), true);
    const count = winner.chunks.length;
    n.broker.publish({type: 'combat', cid: 7, epoch: 'e1', seq: 1, f: {}});
    assert.equal(winner.chunks.length, count + 1, 'winner keeps receiving push');
    n.broker.closeSession('winner-session');
    assert.equal(n.broker.stats().viewers, 0);
    assert.deepEqual(n.transport.calls.filter(([verb]) => verb === 'UNSUB'), [['UNSUB', 7, 'new-token']]);
  });
}

const entries = [
  ['new token', (n, options) => {
    const {response} = n.open('old-token', options);
    n.open('new-token');
    return response;
  }, 1],
  ['same token', (n, options) => {
    const {response} = n.open('same-token', options);
    n.open('same-token');
    assert.equal(n.broker.canWrite(7, 'same-token'), true);
    return response;
  }, 1],
  ['hub TAKEN', (n, options) => {
    const {response} = n.open('old-token', options);
    n.transport.taken(7, 'old-token');
    assert.equal(n.broker.canWrite(7, 'old-token'), false);
    assert.equal(n.broker.relay.channels.size, 0, 'last relay reference released');
    return response;
  }, 0],
  ['rejected resume', (n, options) => {
    n.open('old-token', {holdTaken: false});
    n.open('new-token');
    const {response, accepted} = n.open('old-token', options, {resume: true});
    assert.equal(accepted, false);
    return response;
  }, 1],
];

for (const [name, take, viewers] of entries) {
  test(`${name}: final backpressure waits for drain, then ends once without a late destroy`, {timeout: 10_000}, async (t) => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const n = setup(t);
    const response = take(n, {});
    assert.equal(response.results.at(-1), false);
    assert.equal(response.writableEnded, false, 'end before drain can strand the last chunk');
    assert.equal(n.broker.stats().viewers, viewers);
    const count = response.chunks.length;
    n.broker.publish({type: 'delta', cid: 7, epoch: 'e1', seq: 2, f: {zeny: 9}});
    assert.equal(response.chunks.length, count, 'detached response receives no later push');
    const finished = once(response, 'finish');
    response.release();
    await new Promise(setImmediate);
    assert.equal(response.writableEnded, true, 'drain must end the terminal response');
    await finished;
    assert.equal(response.writableEnded, true);
    assert.equal(response.listenerCount('drain'), 0);
    t.mock.timers.tick(30_000);
    assert.equal(response.destroyCalls, 0, 'drain cancels the deadline');
  });

  test(`${name}: no drain destroys exactly at the bounded deadline`, {timeout: 10_000}, (t) => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const n = setup(t);
    const response = take(n, {});
    assert.equal(response.results.at(-1), false);
    assert.equal(n.broker.stats().viewers, viewers);
    t.mock.timers.tick(29_999);
    assert.equal(response.destroyed, false);
    assert.equal(response.writableEnded, false);
    t.mock.timers.tick(1);
    assert.equal(response.destroyed, true);
    assert.equal(response.listenerCount('drain'), 0);
    assert.equal(response.listenerCount('error'), 0, 'S1 removes the old viewer listener; the terminal deadline removes its own');
  });

  test(`${name}: a successful last write ends normally`, {timeout: 10_000}, async (t) => {
    const n = setup(t);
    const response = take(n, {holdTaken: false});
    if (!response.writableFinished) await once(response, 'finish');
    assert.equal(response.results.at(-1), true);
    assert.equal(response.writableEnded, true);
    assert.equal(response.destroyCalls, 0);
    assert.equal(response.chunks.filter(chunk => chunk.includes('event: taken\n')).length, 1);
    assert.equal(n.broker.stats().viewers, viewers);
  });

  test(`${name}: a thrown terminal write destroys the transport`, {timeout: 10_000}, (t) => {
    const n = setup(t);
    const response = take(n, {throwTaken: true});
    assert.equal(response.destroyed, true);
    assert.equal(n.broker.stats().viewers, viewers);
  });

  test(`${name}: the final frame cannot exceed the viewer byte cap`, {timeout: 10_000}, (t) => {
    // S1 also caps the initial connected frame (25 bytes). Admit it, but not
    // the 36-byte taken frame (48 bytes with the rejected-resume retry prefix).
    const n = setup(t, {maximumViewerBufferBytes: 32, log: () => {}});
    const response = take(n, {});
    if (name !== 'rejected resume') assert.equal(response.chunks[0], 'retry: 5000\n: connected\n\n', 'reach takeover after a real admitted connection');
    assert.equal(response.destroyed, true);
    assert.equal(response.chunks.some(chunk => chunk.includes('event: taken\n')), false);
    assert.equal(n.broker.stats().overLimitClosed, name === 'rejected resume' ? 2 : 1,
      'resume includes the earlier holder takeover and the rejected response');
  });

  for (const event of ['close', 'error']) {
    test(`${name}: ${event} cancels the terminal wait and removes listeners`, {timeout: 10_000}, (t) => {
      t.mock.timers.enable({apis: ['setTimeout']});
      const n = setup(t);
      const response = take(n, {});
      if (event === 'close') response.emit('close');
      else response.emit('error', new Error('EPIPE'));
      assert.equal(response.listenerCount('drain'), 0);
      const calls = response.destroyCalls;
      t.mock.timers.tick(30_000);
      assert.equal(response.destroyCalls, calls, 'closed response retains no deadline');
      assert.equal(response.writableEnded, false);
      if (event === 'error') assert.equal(response.destroyed, true);
    });
  }
}
