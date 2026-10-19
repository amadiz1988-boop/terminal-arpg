// G8L-211 W2-A F9（指令結果推送合約 v0.4 §9.3）：viewer 塞車時被丟掉的 command／service frame，排空後的那一個 full
// 帶 cr:1 正好一次（前端 C8 用它讀一次）；沒有丟過就不帶。broker／relay 隔離測試，不讀 DB。
import assert from 'node:assert/strict';
import test from 'node:test';
import {EventEmitter} from 'node:events';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full, delta} from './g211-notify-fixtures.mjs';
import {base, events, item} from './fixtures/g285-combat-frame.mjs';
const {StateSseBroker} = await import(process.env.G211_STATE_SSE ?? '../ops/ro-stack/state-sse.mjs');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ID = '00000000-0000-4000-8000-000000000001';

function rig() {
  let reads = 0;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport});
  transport.up();
  const broker = new StateSseBroker({relay, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => { reads += 1; return {status: 200, body: {character: {charId: 7}}}; }, log() {}});
  broker.applySettings({delta: true, safetyNetMs: 5000});
  const response = Object.assign(new EventEmitter(), {writes: [], ok: true, writeHead() {}, write(x) { this.writes.push(String(x)); return this.ok; }, end() { this.writableEnded = true; }});
  broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token: 'page.7', sessionHash: 's'});
  const fulls = () => response.writes.map((b) => b.split('\n')).filter((l) => l.includes('event: full')).map((l) => JSON.parse(l.find((x) => x.startsWith('data: ')).slice(6)));
  let seq = 1;
  const congest = () => { response.ok = false; seq += 1; transport.emit(delta(seq, {hp: [seq, 10]})); response.ok = true; };
  const viewer = () => [...broker.viewers][0];
  return {transport, relay, broker, response, fulls, congest, viewer, reads: () => reads,
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); }};
}
const command = {type: 'command', v: 1, t: 'command', cid: 7, command: {commandId: ID, charId: 7, status: 'CONFIRMED'}};

test('F9: 塞車中丟掉 command frame，排空後的 full 帶 cr:1 正好一次', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await sleep(5);
    assert.equal(h.fulls().length, 1);
    assert.equal('cr' in h.fulls()[0], false);
    h.congest();
    assert.equal(h.viewer().congested, true);
    h.broker.publish(command);
    assert.equal(h.response.writes.filter((b) => b.includes('event: command')).length, 0, '塞車時被丟掉');
    h.response.emit('drain');
    const after = h.fulls();
    assert.equal(after.length, 2);
    assert.equal(after[1].cr, 1);
    assert.equal(after[1].reason, 'drain');
    h.transport.emit(full(4, {hp: [8, 10]}));
    assert.deepEqual(h.fulls().map((f) => f.cr ?? 0), [0, 1, 0], '記號只帶一次');
    assert.equal(h.reads(), 0, 'broker 不讀 DB');
  } finally { h.close(); }
});

test('F9: 塞車但沒有丟任何幀 → 排空後不送 full（也就沒有 cr）；丟了 service frame → 排空的 full 帶 cr', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    h.congest();
    h.response.emit('drain');
    // Nothing was dropped (the socket took every frame and only asked to wait): no full at all, so no cr either.
    assert.deepEqual(h.fulls().map((f) => f.cr ?? 0), [0]);
    h.congest();
    h.broker.publish({type: 'service', v: 1, t: 'service', cid: 7, command: command.command});
    h.response.emit('drain');
    assert.deepEqual(h.fulls().map((f) => f.cr ?? 0), [0, 1]);
  } finally { h.close(); }
});

test('F9: 排空時沒有 mirror，記號保留到之後的 Native full', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    h.congest();
    h.broker.publish(command);
    h.transport.up(false); // hub down: mirror untrusted
    h.response.emit('drain');
    assert.equal(h.fulls().length, 1, '沒有 mirror 就先不送 full');
    assert.equal(h.viewer().wantFull, 'drain');
    h.transport.up(true);
    h.transport.emit(full(5));
    const last = h.fulls().at(-1);
    assert.equal(last.cr, 1);
    assert.equal(last.reason, 'drain');
    h.transport.emit(full(6, {hp: [7, 10]}));
    assert.equal('cr' in h.fulls().at(-1), false);
  } finally { h.close(); }
});

test('F9＋I-21：同一次塞車同時丟 combat 與 command，排空後 combat 依序補出、command 由 cr:1 補、SUB 只有連線那一次', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await sleep(5);
    h.congest();
    h.transport.emit(base({cid: 7, replay: 1}));
    h.broker.publish(command);
    h.transport.emit(events([item(1, {replay: true})], {cid: 7}));
    h.transport.emit(events([item(2)], {cid: 7}));
    assert.equal(h.response.writes.filter((b) => b.includes('event: combat') || b.includes('event: command')).length, 0, '塞車時都沒寫出');
    h.response.emit('drain');
    const combat = h.response.writes.filter((b) => b.includes('event: combat')).map((b) => JSON.parse(b.split('\n').find((x) => x.startsWith('data: ')).slice(6)));
    assert.deepEqual(combat.map((f) => [f.k, f.ev?.map((e) => e.cs)]), [['base', undefined], ['ev', [1]], ['ev', [2]]], 'combat 依序補出');
    assert.equal(h.response.writes.filter((b) => b.includes('event: command')).length, 0, 'command 不重送，由 full 的 cr 補');
    assert.deepEqual(h.fulls().map((f) => f.cr ?? 0), [0, 1]);
    assert.equal(h.transport.calls.filter((c) => c[0] === 'SUB').length, 1, '不向 Native 重新 SUB');
  } finally { h.close(); }
});
