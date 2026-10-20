// G8L-211 W2-A F9（指令結果推送合約 v0.4 §9.3）→ P0 W-P0a 改寫：轉接站不再「塞車丟 command／service frame、排空後的 full 帶 cr:1」。
// 等 drain 時每個 frame 照順序寫出、不丟；超過每觀看者上限（512 KiB）就只關那一條，頁面退避重連後由 C8「開串流後第一個 full
// 讀一次在途指令」補（前端仍接受 cr，見 test-command-bus-rank.mjs C8）。broker／relay 隔離測試，不讀 DB。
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
  const page = () => Object.assign(new EventEmitter(), {writes: [], ok: true, writableLength: 0, writeHead() {}, write(x) { this.writes.push(String(x)); return this.ok; }, end() { this.writableEnded = true; this.emit('close'); }});
  const response = page();
  broker.subscribe({response, accountId: 1, characterId: 7, optIn: true, token: 'page.7', sessionHash: 's'});
  const fulls = () => response.writes.map((b) => b.split('\n')).filter((l) => l.includes('event: full')).map((l) => JSON.parse(l.find((x) => x.startsWith('data: ')).slice(6)));
  let seq = 1;
  const congest = () => { response.ok = false; seq += 1; transport.emit(delta(seq, {hp: [seq, 10]})); response.ok = true; };
  const viewer = () => [...broker.viewers][0];
  const reopen = () => { const again = page(); broker.subscribe({response: again, accountId: 1, characterId: 7, optIn: true, token: 'page.7', resume: true, sessionHash: 's'}); return again; };
  return {transport, relay, broker, response, fulls, congest, viewer, reopen, reads: () => reads,
    close() { for (const v of [...broker.viewers]) broker.close(v); relay.stop(); }};
}
const command = {type: 'command', v: 1, t: 'command', cid: 7, command: {commandId: ID, charId: 7, status: 'CONFIRMED'}};

const parsed = (writes, type) => writes.filter((b) => b.includes(`event: ${type}\n`)).map((b) => JSON.parse(b.split('\n').find((x) => x.startsWith('data: ')).slice(6)));

test('F9（P0）：等 drain 時 command／service frame 照順序寫出、不丟；排空不補 full，full 也不帶 cr', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await sleep(5);
    h.congest();
    assert.notEqual(h.viewer().stalledAt, null, '寫入回 false：等 drain');
    h.broker.publish(command);
    h.broker.publish({type: 'service', v: 1, t: 'service', cid: 7, command: command.command});
    assert.equal(parsed(h.response.writes, 'command').length, 1, '等 drain 時照寫');
    assert.equal(parsed(h.response.writes, 'service').length, 1);
    const count = h.response.writes.length;
    h.response.emit('drain');
    assert.equal(h.response.writes.length, count, '排空不補送任何東西');
    h.transport.emit(full(4, {hp: [8, 10]}));
    assert.deepEqual(h.fulls().map((f) => 'cr' in f), [false, false], 'full 不再帶 cr');
    assert.equal(h.reads(), 0, 'broker 不讀 DB');
  } finally { h.close(); }
});

test('F9（P0）：超過上限只關這一條、不寫那個 command；同 token 重連拿到正好 1 個 full（無 cr），由前端 C8 讀一次', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await sleep(5);
    h.response.writableLength = 512 * 1024; // 讀端卡住：未送出的位元組已到上限
    h.broker.publish(command);
    assert.equal(h.broker.metrics.overLimitClosed, 1);
    assert.equal(h.response.writableEnded, true, '只關這一條');
    assert.equal(parsed(h.response.writes, 'command').length, 0, '超限的那個 frame 不寫出');
    const again = h.reopen();
    h.transport.emit(full(3));
    const fulls = parsed(again.writes, 'full');
    assert.equal(fulls.length, 1, '重連後正好 1 個 full');
    assert.equal('cr' in fulls[0], false, '不靠 cr：前端 C8 在開串流後第一個 full 讀一次在途指令');
    assert.equal(h.transport.calls.filter((c) => c[0] === 'SUB').length, 2, 'SUB：連線一次、重連一次');
    assert.equal(h.reads(), 0, 'broker 不讀 DB');
  } finally { h.close(); }
});

test('F9＋I-21（P0）：同一次等 drain 時 combat 與 command 都照順序寫出、排空不補、SUB 只有連線那一次', async () => {
  const h = rig();
  try {
    h.transport.emit(full(1));
    await sleep(5);
    h.congest();
    h.transport.emit(base({cid: 7, replay: 1}));
    h.broker.publish(command);
    h.transport.emit(events([item(1, {replay: true})], {cid: 7}));
    h.transport.emit(events([item(2)], {cid: 7}));
    const kinds = h.response.writes.map((b) => b.match(/^event: (.+)$/m)?.[1]).filter((k) => k === 'combat' || k === 'command');
    assert.deepEqual(kinds, ['combat', 'command', 'combat', 'combat'], '照到達順序寫出');
    const count = h.response.writes.length;
    h.response.emit('drain');
    assert.equal(h.response.writes.length, count);
    const combat = parsed(h.response.writes, 'combat');
    assert.deepEqual(combat.map((f) => [f.k, f.ev?.map((e) => e.cs)]), [['base', undefined], ['ev', [1]], ['ev', [2]]]);
    assert.deepEqual(h.fulls().map((f) => f.cr ?? 0), [0]);
    assert.equal(h.transport.calls.filter((c) => c[0] === 'SUB').length, 1, '不向 Native 重新 SUB');
  } finally { h.close(); }
});
