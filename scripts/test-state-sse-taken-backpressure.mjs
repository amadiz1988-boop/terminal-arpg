import assert from 'node:assert/strict';
import {Writable} from 'node:stream';
import test from 'node:test';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {FakeTransport} from './g211-notify-fixtures.mjs';

// Real Writable buffering: only the final taken chunk is held across highWaterMark.
class Response extends Writable {
  constructor() {
    super({highWaterMark: 16});
    this.chunks = [];
    this.results = [];
  }
  writeHead() {}
  write(chunk, ...args) {
    const accepted = super.write(chunk, ...args);
    this.results.push(accepted);
    return accepted;
  }
  _write(chunk, encoding, callback) {
    this.chunks.push(String(chunk));
    if (String(chunk).includes('event: taken\n')) this.release = callback;
    else callback();
  }
}

function setup(t) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({transport, lingerMs: 0});
  transport.up(true);
  const broker = new StateSseBroker({relay, congestedCloseMs: 30_000,
    loadState: () => { throw new Error('taken must not load state'); }});
  broker.applySettings({delta: true});
  const responses = [];
  t.after(() => {
    for (const viewer of [...broker.viewers]) broker.close(viewer);
    for (const response of responses) response.destroy();
    relay.stop();
  });
  const open = (token) => {
    const response = new Response();
    responses.push(response);
    const accepted = broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token});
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
