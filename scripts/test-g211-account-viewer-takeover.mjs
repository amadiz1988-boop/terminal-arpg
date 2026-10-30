// Q7 (DECISIONS.md:506): a newly admitted device replaces the account's observer, not its resident character.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

class Response extends EventEmitter {
  writes = []; writableEnded = false; destroyed = false;
  writeHead(status, headers) { this.status = status; this.headers = headers; }
  write(chunk) { this.writes.push(String(chunk)); return true; }
  end(chunk) { if (chunk) this.writes.push(String(chunk)); this.writableEnded = true; }
  destroy() { this.destroyed = true; }
}
const frames = (r, type) => r.writes.join('').split('\n\n').filter(f => f.includes(`event: ${type}\n`));
function harness(t, options = {}) {
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport });
  transport.up(true);
  let loads = 0, serial = 0;
  const broker = new StateSseBroker({ relay, loadState: async () => { loads++; throw Error('unexpected read'); }, ...options });
  broker.applySettings({ delta: true });
  t.after(() => { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); });
  const open = (extra = {}) => {
    const response = new Response(), request = new EventEmitter();
    const accepted = broker.subscribe({ response, request, accountId: 1, characterId: 7, optIn: true, token: `device-${++serial}`, ...extra });
    return { response, request, accepted };
  };
  return { broker, relay, transport, open, get loads() { return loads; } };
}

for (const characterId of [7, 8]) test(`Q7: same account new device wins (new cid ${characterId})`, t => {
  const h = harness(t);
  const old = h.open();
  h.transport.emit(full(1));
  const fresh = h.open({ characterId });
  assert.equal(fresh.accepted, true, 'new device is not rejected by an account cap1');
  assert.equal(old.response.writableEnded, true, 'old account observer ended');
  assert.equal(frames(old.response, 'taken').length, 1);
  assert.equal(h.broker.viewers.size, 1);
  assert.equal(h.relay.channels.size, 1);
  assert.equal(h.relay.channels.get(characterId).refs, 1);
  if (characterId !== 7) assert.deepEqual(h.transport.calls.find(c => c[0] === 'UNSUB'), ['UNSUB', 7, 'device-1']);
  else assert.equal(h.transport.calls.filter(c => c[0] === 'UNSUB').length, 0, 'same-cid handoff keeps its relay ref');
  const before = old.response.writes.length;
  old.response.emit('close'); old.response.emit('drain');
  h.transport.emit(full(2, { zeny: 91 }, 'new-epoch', characterId));
  h.transport.emit(delta(3, { zeny: 92 }, 'new-epoch', characterId));
  assert.equal(old.response.writes.length, before);
  assert.equal(frames(fresh.response, 'full').length, 1);
  assert.match(frames(fresh.response, 'delta')[0], /"seq":3/);
  assert.match(frames(fresh.response, 'delta')[0], /"epoch":"new-epoch"/);
  assert.equal(h.loads, 0, 'broker handoff performs no read');
  fresh.response.emit('close');
  assert.equal(h.relay.channels.size, 0);
  assert.equal(h.broker.viewers.size, 0);
  assert.equal(h.broker.timer, null);
  assert.equal(h.broker.heartbeatTimer, null);
});
