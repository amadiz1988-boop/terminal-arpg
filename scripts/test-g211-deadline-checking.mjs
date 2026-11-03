// G8L-211 W2 fix4（中控決定，連線鐵律 8）：走結果推送的指令，期限到但沒收到結果時，不回滾、不判失敗；畫面改顯示白話
// 「結果確認中」並繼續等推送（UNCERTAIN／UNKNOWN_CLOSED 依合約 v0.4.1），收到 CONFIRMED／REJECTED 才更新。不新增輪詢、不 GET 整包。
// 改前：道具 7 秒到就回滾並顯示「伺服器尚未確認，道具狀態沒有變更」；掛機 60 秒到丟「指令狀態未定」錯誤；聊天／技能 15 秒、
// 重置 120 秒到就停止聽；卡普拉、精煉、卡片合成、轉職、世界樹服務、商人期限到就不再聽推送（只能手動核對）。
// 計時器全部用假的（不真的等 7～120 秒），期限到＝手動觸發那一個計時器。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as commandWait from '../ops/ro-stack/dashboard/command-wait.mjs';
import * as outcomeModule from '../ops/ro-stack/dashboard/command-outcome.mjs';
import { KafraController } from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import { kafraCommandPayload } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { snapshot, commandId as kafraId, syntheticTransfer } from './kafra-test-data.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const ctx = { setTimeout, clearTimeout, AbortController };
ctx.globalThis = ctx;
loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: ctx});
const D = ctx.StateDelta;
const app = read('app.js');
const CHECKING = '結果確認中';
const id = '823e4567-e89b-42d3-a456-426614174000';
const row = (status, reasonCode = null, action = 'equip_item') => ({ commandId: id, charId: 7, action, status, reasonCode, confirmedAt: 1 });
const flush = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const within = (promise, ms = 1000) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`等待超過 ${ms} ms 沒有結束`)), ms).unref())]);
// 假計時器：記下每個排程，fire() 觸發（＝期限到）。
function fakeTimers() {
  const timers = new Map(); let next = 1;
  return { timers, setTimer: (fn, ms) => { const t = next++; timers.set(t, { fn, ms }); return t; }, clearTimer: (t) => timers.delete(t),
    fire() { const all = [...timers]; timers.clear(); for (const [, { fn }] of all) fn(); return all.length; } };
}
const fakeBus = () => { const t = fakeTimers(); return { t, bus: D.createCommandBus({ setTimer: t.setTimer, clearTimer: t.clearTimer }) }; };
// 道具狀態推送的等待：第一次帶期限（7 秒），期限到回 null；之後再等時不帶期限（只靠推送）。
function pushedWait() {
  const calls = []; let release = null;
  const pushed = (signal, limitMs) => new Promise((resolve) => {
    calls.push(limitMs); release = resolve;
    signal?.addEventListener('abort', () => resolve(null), { once: true });
  });
  return { calls, pushed, deadline: () => release(null), hit: (value) => release(value) };
}

test('A0：「結果確認中」文字兩份一致（state-delta.js 與 command-outcome.mjs），不含英文代碼', () => {
  assert.equal(D.COMMAND_OUTCOME_TEXT.CHECKING, CHECKING);
  assert.equal(outcomeModule.COMMAND_OUTCOME_TEXT.CHECKING, CHECKING);
});

test('A1 道具：7 秒期限到、沒有結果 → 不結束等待、不判被拒，回報「確認中」；之後收到 CONFIRMED 才結束（confirmed）', async () => {
  const { bus } = fakeBus(); const w = pushedWait(); const status = [];
  let done = false;
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: w.pushed, onStatus: (s) => status.push(s) });
  void race.then(() => { done = true; });
  await flush();
  assert.equal(w.calls[0], 7000, '第一次等狀態推送帶 7 秒期限');
  w.deadline(); await flush();
  assert.equal(done, false, '期限到不結束（不回滾、不判失敗）');
  assert.deepEqual(status, ['CHECKING']);
  assert.equal(w.calls.length, 2, '期限到後繼續等狀態推送');
  assert.equal(w.calls[1], null, '期限後的等待不帶計時器（只靠推送）');
  bus.deliver({ command: row('CONFIRMED') });
  const result = await within(race);
  assert.equal(result.confirmed?.status, 'CONFIRMED');
  assert.equal(result.rejected, undefined);
  assert.equal(bus.pending().length, 0, '收尾：不留觀察者');
});

test('A2 道具：期限到之後才收到 REJECTED → 結束並帶回被拒的那筆（呼叫端才回滾、顯示原因）', async () => {
  const { bus } = fakeBus(); const w = pushedWait();
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: w.pushed, onStatus: () => {} });
  await flush(); w.deadline(); await flush();
  bus.deliver({ command: row('REJECTED', 'slot_conflict') });
  const result = await within(race);
  assert.equal(result.rejected?.reasonCode, 'slot_conflict');
  assert.equal(bus.pending().length, 0);
});

test('A3 道具：期限到之後那格的狀態推送才到 → 結束（hit），不需要 CONFIRMED 列', async () => {
  const { bus } = fakeBus(); const w = pushedWait();
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: w.pushed, onStatus: () => {} });
  await flush(); w.deadline(); await flush();
  w.hit({ entry: { equipped: true } });
  const result = await within(race);
  assert.deepEqual(result.hit, { entry: { equipped: true } });
  assert.equal(bus.pending().length, 0);
});

test('A4 道具：UNCERTAIN 先到 → 回報結果未定、不結束；之後期限到不改回「確認中」；UNKNOWN_CLOSED 結束', async () => {
  const { bus } = fakeBus(); const w = pushedWait(); const status = [];
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: w.pushed, onStatus: (s) => status.push(s) });
  await flush();
  bus.deliver({ command: row('ACCEPTED', 'AGENT_QUARANTINED_RESULT_UNKNOWN') }); await flush();
  assert.deepEqual(status, ['UNCERTAIN']);
  w.deadline(); await flush();
  assert.deepEqual(status, ['UNCERTAIN'], '已是結果未定，期限到不再蓋成確認中');
  bus.deliver({ command: row('CANCELLED', 'AGENT_QUARANTINED_RESULT_UNKNOWN') });
  const result = await within(race);
  assert.equal(D.commandOutcome(result.rejected), 'UNKNOWN_CLOSED');
});

test('A5 followResult：期限到 → onDeadline 一次，繼續等（不再排計時器），之後的終態照常回來', async () => {
  const { t, bus } = fakeBus(); let deadlines = 0;
  const final = D.followResult(id, { bus, charId: 7, deadlineMs: 15_000, onDeadline: () => { deadlines += 1; } });
  await flush();
  assert.equal(t.fire(), 1, '只有一個期限計時器');
  await flush();
  assert.equal(deadlines, 1);
  assert.equal(t.timers.size, 0, '期限後不再排計時器（不是輪詢）');
  bus.deliver({ command: row('REJECTED', 'MESSAGE_REJECTED_BY_NATIVE_POLICY', 'chat') });
  assert.equal((await within(final))?.status, 'REJECTED');
  assert.equal(bus.pending().length, 0);
});

test('A6 掛機／停止：60 秒期限到 → 顯示「結果確認中」不丟失敗；之後 CONFIRMED → 回 true 並顯示已確認', async () => {
  const { t, bus } = fakeBus(); const saved = D.commands; D.commands = bus;
  try {
    const notice = { textContent: '' };
    let syncs = 0;
    const settled = D.settleAutomationCommand(row('QUEUED', null, 'start_farm'), { isCurrent: () => true, applyController() {},
      sync: () => { syncs += 1; }, query: () => notice });
    await flush();
    t.fire(); await flush();
    assert.equal(notice.textContent, CHECKING);
    let outcome = 'pending'; void settled.then((v) => { outcome = v; }, (e) => { outcome = e; });
    await flush();
    assert.equal(outcome, 'pending', '期限到不結束、不丟錯誤');
    bus.deliver({ command: row('CONFIRMED', null, 'start_farm') });
    assert.equal(await within(settled), true);
    assert.equal(notice.textContent, '遊戲伺服器已確認掛機指令');
    assert.ok(syncs >= 1);
  } finally { D.commands = saved; }
});

test('A7 換角色／頁面被接手後期限才到：不再繼續等（不留觀察者、不顯示），晚到的結果不產生副作用', async () => {
  const { t, bus } = fakeBus(); let deadlines = 0, current = true;
  const followed = D.followResult(id, { bus, charId: 7, deadlineMs: 15_000, isCurrent: () => current, onDeadline: () => { deadlines += 1; } });
  await flush(); assert.equal(bus.pending().length, 1); current = false; t.fire();
  assert.equal(await within(followed), null);
  assert.equal(deadlines, 0); assert.equal(bus.pending().length, 0);
  const item = fakeBus(); const w = pushedWait(); const status = [];
  current = true;
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus: item.bus, pushed: w.pushed, isCurrent: () => current, onStatus: (s) => status.push(s) });
  await flush(); assert.equal(w.calls.length, 1); current = false; w.deadline();
  assert.equal(JSON.stringify(await within(race)), '{}');
  assert.deepEqual(status, []); assert.equal(item.bus.pending().length, 0);
});

test('A8 起初就已離開畫面：followResult立即null、道具立即空結果，不建立推送等待或副作用', async () => {
  const { t, bus } = fakeBus(); const w = pushedWait(); const status = [];
  const followed = D.followResult(id, { bus, charId: 7, isCurrent: () => false, onDeadline: () => status.push('deadline') });
  assert.equal(await within(followed), null);
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: w.pushed, isCurrent: () => false, onStatus: s => status.push(s) });
  assert.equal(JSON.stringify(await within(race)), '{}');
  assert.equal(w.calls.length, 0); assert.equal(t.timers.size, 0); assert.equal(bus.pending().length, 0); assert.deepEqual(status, []);
});

test('B1 followCommand：有 onDeadline 時期限到不回 timeout，繼續聽推送，之後的列照常交給 decide', async () => {
  const { t, bus } = fakeBus(); let deadlines = 0;
  const followed = commandWait.followCommand({ first: row('QUEUED', null, 'service_refine_item'), results: bus, commandId: id, timeoutMs: 15_000,
    read: async () => { throw new Error('不得讀'); }, onDeadline: () => { deadlines += 1; },
    decide: (c) => (c.status === 'CONFIRMED' ? 'done' : 'wait') });
  await flush(); t.fire(); await flush();
  assert.equal(deadlines, 1);
  bus.deliver({ command: row('CONFIRMED', null, 'service_refine_item') });
  assert.deepEqual((await within(followed)).verdict, 'done');
  assert.equal(t.timers.size, 0);
});

test('B2 waitPastDeadline：期限到 → onDeadline，然後不帶計時器繼續等', async () => {
  const { t, bus } = fakeBus(); let deadlines = 0;
  assert.equal(typeof commandWait.waitPastDeadline, 'function');
  const waiting = commandWait.waitPastDeadline(bus, id, { timeoutMs: 20_000, charId: 7, onDeadline: () => { deadlines += 1; } });
  await flush(); t.fire(); await flush();
  assert.equal(deadlines, 1); assert.equal(t.timers.size, 0);
  bus.deliver({ command: row('CONFIRMED', null, 'service_shop_buy') });
  assert.equal((await within(waiting))?.status, 'CONFIRMED');
});

test('B3 卡普拉：12 秒期限到 → 狀態 CHECKING（不是結果待確認、不停聽）；之後 CONFIRMED 推送 → CONFIRMED，/api/kafra 1 次', async () => {
  const { t, bus } = fakeBus();
  const before = snapshot();
  const intent = kafraCommandPayload(before, before.inventory[1], 'DEPOSIT', 2, kafraId);
  const { after, receipt } = syntheticTransfer(before, intent);
  let current = before, kafraReads = 0, commandGets = 0;
  const store = new Map();
  const request = async (path, options) => {
    if (path === '/api/kafra') { kafraReads += 1; return structuredClone(current); }
    if (options?.method === 'POST') return { command: { commandId: intent.commandId, charId: intent.charId, action: intent.action, status: 'QUEUED', reasonCode: null } };
    commandGets += 1; throw new Error('不得讀指令');
  };
  const c = new KafraController({ request, results: bus, storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k) }, newId: () => kafraId, update: () => {} });
  c.snapshot = before;
  const submitted = c.submit(before.inventory[1], 'DEPOSIT', 2);
  await flush();
  t.fire(); await flush();
  assert.equal(c.state, 'CHECKING', '期限到顯示確認中');
  assert.ok(c.pending, '不回滾：待確認交易仍保留');
  current = after;
  const OMIT = ['inventoryBefore', 'inventoryAfter', 'storageBefore', 'storageAfter', 'reconciliation'];
  bus.deliver({ command: { commandId: intent.commandId, charId: intent.charId, action: intent.action, status: 'CONFIRMED', reasonCode: null,
    resultingRevision: receipt.resultingRevision, confirmedAt: 1,
    receipt: Object.fromEntries(Object.entries(receipt).filter(([k]) => !OMIT.includes(k))), rx: OMIT } });
  await within(submitted);
  assert.equal(c.state, 'CONFIRMED');
  assert.equal(kafraReads, 1); assert.equal(commandGets, 0);
});

test('B4 靜態：所有 followCommand 呼叫都帶 onDeadline（有推送通道就不會回 timeout，見 B1）；商人期限到改確認中並繼續等', () => {
  const files = ['kafra-ui.mjs', 'refine-session.mjs', 'card-synthesis-session.mjs', 'job-change-session.mjs', 'world-tree/core.mjs'];
  for (const file of files) {
    const source = read(file);
    const calls = source.split('followCommand(').slice(1);
    assert.ok(calls.length >= 1, file);
    for (const call of calls) assert.match(call.slice(0, 900), /onDeadline\s*:/, `${file}：followCommand 要帶 onDeadline`);
  }
  const merchant = read('merchant-ui.mjs');
  assert.match(merchant, /followCommand\(\{first, results: this\.results, commandId, timeoutMs: 20_000/);
  // fix9: the deadline still only shows 結果確認中 (CHECKING); it also releases the busy flag of an owner that is still current.
  assert.match(merchant, /onDeadline:\s*\(\)\s*=>\s*\{[^}]*this\.emit\('CHECKING'/);
  assert.doesNotMatch(merchant.slice(merchant.indexOf('onDeadline:'), merchant.indexOf('onDeadline:') + 160), /REJECTED|rollback|refresh/i);
  // 每個畫面都把 CHECKING 顯示成「結果確認中」。
  for (const file of ['kafra-surface.mjs', 'refine-frozen-ui.mjs', 'card-synthesis-ui.mjs', 'job-change-ui.mjs', 'world-tree/ui.mjs', 'merchant-frozen-ui.mjs'])
    assert.match(read(file), /CHECKING/, `${file}：要顯示確認中`);
});

test('C1 app.js：道具期限到不回滾、顯示「結果確認中」；聊天／技能／重置期限到改確認中並繼續等', () => {
  assert.ok(!/伺服器尚未確認，道具狀態沒有變更/.test(app), '伺服器尚未確認，道具狀態沒有變更');
  assert.ok(!/伺服器未消耗道具，角色目前無法使用/.test(app), '伺服器未消耗道具，角色目前無法使用');
  assert.ok(/onStatus: \(status\) =>/.test(app), 'onStatus: \(status\) =>');
  assert.ok(/if \(confirmed === false\) withdraw\(\);/.test(app), '只有被拒才撤銷（fix5：只撤銷那一筆，見 test-g211-deadline-checking-fix5 M2）');
  const item = app.slice(app.indexOf('async function confirmItemAction('), app.indexOf("document.addEventListener('dblclick'", app.indexOf('async function confirmItemAction(')));
  assert.doesNotMatch(item, /refresh\s*\(/, '早到與晚到道具終態皆只用推送，不整包補讀');
  assert.match(item, /settled\.cancelled\s*\|\|\s*!scope\.isCurrent\(\)/, '取消與真正離開scope都不得被當成拒絕');
  assert.ok(!/訊息狀態未定/.test(app), '訊息狀態未定');
  assert.ok(!/伺服器尚未確認技能配點/.test(app), '伺服器尚未確認技能配點');
  assert.ok(/StateDelta\.followResult\(commandId,/.test(app), '聊天');
  const skill = app.slice(app.indexOf("$('#skillList').onclick ="), app.indexOf("$('#firstJobChoices').onclick ="));
  assert.match(skill, /StateDelta\.followResult\(commandId,/, '技能：追蹤原指令識別');
  assert.ok(skill.indexOf('StateDelta.followResult(commandId,') < skill.indexOf("api('/api/skill-point'"), '技能：POST 回應遺失前就已觀察，不依賴 posted.commandId');
  const reset = app.slice(app.indexOf('async function submitCharacterReset('), app.indexOf("$('#resetStats').onclick"));
  assert.match(reset, /StateDelta\.followResult\(commandId,/, '重置：用送出前產生的原指令識別續等');
  assert.ok(reset.indexOf('followResult(commandId,') < reset.indexOf("api('/api/character-reset'"), '重置：POST 回應遺失前就已觀察');
  assert.ok(!/commands\.wait\(characterResetPendingCommandId, \{ timeoutMs: 120_000 \}\)/.test(app), 'commands\.wait\(characterResetPendingCommandId, \{ timeoutMs: 120_000 \}\)');
});
