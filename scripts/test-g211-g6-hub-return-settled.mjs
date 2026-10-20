// G8L-211 G6 (hunt-loop 稽核): 回世界樹的 POST /api/world-map-teleport 答 409 settled:'stopped_only'|'ended'|'closed' 時，
// 這個 requestId 永遠不會有推送的指令列（伺服器已用 body 結案）。以前 postServiceCommand 把它當「結果未定」回去等不存在的推送：
// 遮罩停在「結果確認中」、鎖與按鈕永不放。現在三種終態都要收尾：遮罩收起、鎖放掉、按鈕可再按、白話原因（無英文代碼）。
// 錯誤形狀＝dashboard.mjs 12560-12568 的 body（error 是通用中文句、code 是原因碼）經 service-entry-session.mjs serviceRequest 丟出的 Error。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHubReturn, HUB_RETURN_MESSAGES, hubReturnPendingKey } from '../ops/ro-stack/dashboard/world-tree-return.mjs';
import { postServiceCommand } from '../ops/ro-stack/dashboard/service-entry-session.mjs';
import { settledTravelRow } from '../ops/ro-stack/dashboard/manual-travel-settled.mjs';
import { commandOutcome } from '../ops/ro-stack/dashboard/command-outcome.mjs';

const vmContext = { setTimeout, clearTimeout };
vmContext.globalThis = vmContext;
runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), vmContext);
const ids = ['323e4567-e89b-42d3-a456-426614174000', '423e4567-e89b-42d3-a456-426614174001', '523e4567-e89b-42d3-a456-426614174002'];
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const TIMEOUT_MS = 400; // stands in for the 75 s deadline: a regression that waits for a push that never comes still fails fast
const ASCII_CODE = /[A-Za-z_]{4,}/;
// What serviceRequest throws for the 409 body of a settled manual-travel press.
const settledError = (settled, code) => Object.assign(Error('這次操作沒有完成'), { status: 409, code,
  payload: { error: '這次操作沒有完成', code, settled }, data: { error: '這次操作沒有完成', code, settled }, acceptanceUnknown: false });
const STOPPED_ONLY = '已停止目前的行動，傳送尚未送出，請再按一次回世界樹。';

function harness({ answers, withBus = true } = {}) {
  const bus = vmContext.StateDelta.createCommandBus();
  globalThis.StateDelta = { commands: bus };
  const calls = [], texts = [], notes = [], released = [];
  const overlay = { shown: 0, hidden: 0, show(text) { this.shown += 1; texts.push(text); }, hide() { this.hidden += 1; } };
  const lock = { held: false, claim() { this.held = true; return { signal: new AbortController().signal }; }, owns() { return this.held; },
    release() { this.held = false; released.push(true); } };
  let post = 0, idIndex = 0;
  const request = async (path, options) => {
    calls.push(path);
    if (path === '/api/ro/agents/7/controller') return { liveStatus: { fresh: true, map: 'prt_fild08' }, agentMode: 'AUTO_FARM' };
    if (path === '/api/world-map-teleport' && options?.method === 'POST') {
      const answer = answers[Math.min(post, answers.length - 1)]; post += 1;
      if (typeof answer === 'function') return answer(options);
      throw answer;
    }
    throw new Error(`unexpected read ${path}`);
  };
  const storage = memory();
  const hub = createHubReturn({ request, overlay, notify: (text, kind) => notes.push([text, kind]), timeoutMs: TIMEOUT_MS,
    newId: () => ids[idIndex++], storage, lock, ...(withBus ? {} : { results: { /* no waitJoin: a build without the push channel */ } }) });
  bus.observe(7, 'full', { map: 'prt_fild08', mode: 'AUTO_FARM', rev: 40 });
  return { bus, hub, calls, overlay, texts, notes, lock, storage, released };
}
// Settles within a bound that is far below the 75 s deadline; hanging is the bug.
const settles = (run, ms = 1500) => Promise.race([run, new Promise((resolve) => setTimeout(() => resolve({ status: 'HUNG' }), ms))]);
const noEnglish = (text) => assert.doesNotMatch(text, ASCII_CODE, `畫面出現英文代碼：${text}`);

test('G6: settled:stopped_only ends the press as FAILED with the plain sentence; overlay, lock and button recover', async (t) => {
  const h = harness({ answers: [settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY')] }); t.after(() => h.hub.detach());
  const result = await settles(h.hub.run(7));
  assert.equal(result.status, 'FAILED');
  assert.equal(result.reason, 'MANUAL_TRAVEL_STOPPED_ONLY');
  assert.equal(h.notes.at(-1)[0], STOPPED_ONLY);
  assert.equal(h.notes.at(-1)[1], 'error');
  noEnglish(h.notes.at(-1)[0]);
  assert.equal(h.overlay.hidden, 1, 'overlay must close');
  assert.equal(h.hub.busy, false, 'button lock must be released');
  assert.equal(h.lock.held, false, 'World Tree lock must be released');
  assert.equal(h.storage.getItem(hubReturnPendingKey(7)), null, 'the request id is spent: the next press is a new one');
  assert.deepEqual(h.calls, ['/api/ro/agents/7/controller', '/api/world-map-teleport'], 'no GET and no resend after the 409');
});

test('G6: the 409 never flashes 結果確認中 (the stop result is known, nothing is being checked)', async (t) => {
  const h = harness({ answers: [settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY')] }); t.after(() => h.hub.detach());
  await settles(h.hub.run(7));
  assert.ok(!h.texts.includes('結果確認中'), `overlay texts: ${JSON.stringify(h.texts)}`);
});

test('G6: pressing again after stopped_only sends a NEW request id and can arrive', async (t) => {
  const arrive = () => ({ reason: 'WORLD_MAP_TELEPORT_QUEUED', command: { commandId: ids[1], charId: 7, action: 'world_map_teleport', status: 'QUEUED' } });
  const h = harness({ answers: [settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY'), arrive] }); t.after(() => h.hub.detach());
  assert.equal((await settles(h.hub.run(7))).status, 'FAILED');
  const second = h.hub.run(7); await flush();
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 41 });
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 42 });
  assert.equal((await settles(second)).status, 'ARRIVED');
  assert.equal(h.hub.busy, false);
  assert.equal(h.lock.held, false);
});

test('G6: a late pushed frame for the settled id changes nothing (no second notice, no state change)', async (t) => {
  const h = harness({ answers: [settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY')] }); t.after(() => h.hub.detach());
  await settles(h.hub.run(7));
  const noticesBefore = h.notes.length, hiddenBefore = h.overlay.hidden;
  h.bus.deliver({ command: { commandId: ids[0], charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', resultingRevision: 50 } });
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 51 });
  await flush();
  assert.equal(h.notes.length, noticesBefore);
  assert.equal(h.overlay.hidden, hiddenBefore);
});

test('G6: settled:ended ends with the body reason code\'s sentence, or the timeout sentence when the body has none', async (t) => {
  const busy = harness({ answers: [settledError('ended', 'WORLD_MAP_BUSY')] }); t.after(() => busy.hub.detach());
  const a = await settles(busy.hub.run(7));
  assert.equal(a.status, 'FAILED');
  assert.equal(a.reason, 'WORLD_MAP_BUSY');
  assert.equal(busy.notes.at(-1)[0], HUB_RETURN_MESSAGES.WORLD_MAP_BUSY);
  assert.equal(busy.overlay.hidden, 1); assert.equal(busy.hub.busy, false); assert.equal(busy.lock.held, false);

  const bare = harness({ answers: [settledError('ended', undefined)] }); t.after(() => bare.hub.detach());
  const b = await settles(bare.hub.run(7));
  assert.equal(b.status, 'FAILED');
  assert.equal(b.reason, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal(bare.notes.at(-1)[0], '傳送尚未確認完成，請稍後確認角色位置');
  noEnglish(bare.notes.at(-1)[0]);
  assert.equal(bare.overlay.hidden, 1); assert.equal(bare.hub.busy, false);
  assert.equal(bare.storage.getItem(hubReturnPendingKey(7)), null);
});

test('G6: settled:closed ends as closed-unknown (stop result unknown) with the travel sentence, not the bag/zeny sentence', async (t) => {
  const h = harness({ answers: [settledError('closed', 'MANUAL_TRAVEL_RESULT_UNKNOWN')] }); t.after(() => h.hub.detach());
  const result = await settles(h.hub.run(7));
  assert.equal(result.status, 'FAILED');
  assert.equal(result.reason, 'MANUAL_TRAVEL_RESULT_UNKNOWN');
  assert.equal(h.notes.at(-1)[0], '傳送沒有完成；掛機是否已停止尚未確認，請確認角色狀態後再試');
  noEnglish(h.notes.at(-1)[0]);
  assert.doesNotMatch(h.notes.at(-1)[0], /背包|倉庫|金錢/);
  assert.equal(h.overlay.hidden, 1); assert.equal(h.hub.busy, false); assert.equal(h.lock.held, false);
  assert.equal(h.storage.getItem(hubReturnPendingKey(7)), null);
});

test('G6: without a push channel the same three 409 bodies still end the press (no wait for a push that cannot come)', async (t) => {
  for (const [settled, code, reason] of [['stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY', 'MANUAL_TRAVEL_STOPPED_ONLY'],
    ['ended', 'WORLD_MAP_BUSY', 'WORLD_MAP_BUSY'], ['closed', 'MANUAL_TRAVEL_RESULT_UNKNOWN', 'MANUAL_TRAVEL_RESULT_UNKNOWN']]) {
    const h = harness({ answers: [settledError(settled, code)], withBus: false }); t.after(() => h.hub.detach());
    const result = await settles(h.hub.run(7));
    assert.equal(result.status, 'FAILED', settled);
    assert.equal(result.reason, reason, settled);
    assert.equal(h.hub.busy, false, settled); assert.equal(h.lock.held, false, settled);
    assert.equal(h.storage.getItem(hubReturnPendingKey(7)), null, settled);
  }
});

test('G6: postServiceCommand itself closes the join with a terminal row for a settled 409 (shared by every caller of the helper)', async () => {
  const bus = vmContext.StateDelta.createCommandBus(); globalThis.StateDelta = { commands: bus };
  const until = (command) => command?.commandId === ids[0] && ['REJECTED', 'CANCELLED'].includes(command.status);
  const request = async () => { throw settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY'); };
  const result = await settles(postServiceCommand(request, '/api/world-map-teleport', { method: 'POST', body: '{}' },
    { charId: 7, commandId: ids[0], results: bus, timeoutMs: TIMEOUT_MS, until }));
  assert.equal(result?.command?.status, 'REJECTED');
  assert.equal(result.command.reasonCode, 'MANUAL_TRAVEL_STOPPED_ONLY');
});

test('G6: a refused-for-good plain 4xx and a transport loss keep today\'s behaviour (the fix is not a catch-all)', async (t) => {
  // transport loss (no body): the id stays for an explicit retry and the wait is still the unknown-outcome wait
  const lost = harness({ answers: [Object.assign(Error('Failed to fetch'), { acceptanceUnknown: true })] }); t.after(() => lost.hub.detach());
  const run = lost.hub.run(7); let done = false; void run.then(() => { done = true; });
  await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS + 150));
  assert.equal(done, false, 'an unknown acceptance is not a settled result');
  assert.ok(lost.storage.getItem(hubReturnPendingKey(7)), 'request id kept for the explicit retry');
  lost.hub.detach();
});

test('G6: a settled body on a RESEND (acceptanceUnknown) decides nothing: the first POST may have been accepted, the wait goes on', async (t) => {
  const resend = Object.assign(settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY'), { acceptanceUnknown: true });
  const h = harness({ answers: [resend] }); t.after(() => h.hub.detach());
  const run = h.hub.run(7); let done = false; void run.then(() => { done = true; });
  await new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS + 150));
  assert.equal(done, false);
  assert.ok(h.storage.getItem(hubReturnPendingKey(7)), 'request id kept');
  // the pushed arrival still ends it (the original POST was accepted and ran)
  h.bus.observe(7, 'delta', { mode: 'PERSISTENT_IDLE', rev: 41 });
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 42 });
  assert.equal((await settles(run)).status, 'ARRIVED');
});

test('G6: a terminal result that was already pushed wins over the settled 409 (state only moves forward)', async (t) => {
  const h = harness({ answers: [async () => { throw settledError('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY'); }] }); t.after(() => h.hub.detach());
  // the arrival and its CONFIRMED row are pushed while the 409 is still on the wire
  h.bus.deliver({ command: { commandId: ids[0], charId: 7, action: 'world_map_teleport', status: 'CONFIRMED', reasonCode: null, resultingRevision: 42 } });
  h.bus.observe(7, 'full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 42 });
  const result = await settles(h.hub.run(7));
  assert.equal(result.status, 'ARRIVED', JSON.stringify(result));
});

test('G6: the three settled bodies classify as REJECTED / UNKNOWN_CLOSED / REJECTED on the command bus (closed must not roll the screen back)', () => {
  const outcome = (settled, code) => commandOutcome(settledTravelRow(settledError(settled, code), ids[0], 7));
  assert.equal(outcome('stopped_only', 'MANUAL_TRAVEL_STOPPED_ONLY'), 'REJECTED');
  assert.equal(outcome('closed', 'MANUAL_TRAVEL_RESULT_UNKNOWN'), 'UNKNOWN_CLOSED');
  assert.equal(outcome('ended', 'WORLD_MAP_BUSY'), 'REJECTED');
  assert.equal(settledTravelRow(settledError(undefined, 'WORLD_MAP_BUSY'), ids[0], 7), null, 'a plain 409 is not a settled press');
  assert.equal(settledTravelRow(settledError('other', 'X_Y'), ids[0], 7), null);
  assert.equal(settledTravelRow(null, ids[0], 7), null);
});
