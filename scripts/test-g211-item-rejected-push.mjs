// G8L-211 W2 fix3（整合預演 r2 §3，鐵律 8）：已穿 20521 再穿 20516，Native 回 REJECTED slot_conflict（10/10），頁面卻先顯示
// 「指令已送出，伺服器確認中」，約 7.03 秒後才改成「伺服器尚未確認，道具狀態沒有變更」，沒有原因。app.js 的道具指令只看道具的
// 推送狀態加 7 秒期限，不看 W2 的結果推送。
// 修正：道具指令同時等結果推送：收到 REJECTED（或結案）就馬上停、回到原值並顯示白話原因；道具狀態推送照舊確認成功；
// 7 秒只是等狀態推送的期限，不再是判定被拒的方法。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const ctx = { setTimeout, clearTimeout, AbortController };
ctx.globalThis = ctx;
loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: ctx});
const D = ctx.StateDelta;
const app = read('app.js');
const id = '723e4567-e89b-42d3-a456-426614174000';
const row = (status, reasonCode) => ({ commandId: id, charId: 7, action: 'equip_item', status, reasonCode, confirmedAt: 1 });
const never = (signal) => new Promise((resolve) => signal?.addEventListener('abort', () => resolve(null), { once: true }));
const flush = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
// 每個等待都有上限：沒結束就算 FAIL，不讓測試卡住。
const within = (promise, ms = 1000) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`等待超過 ${ms} ms 沒有結束`)), ms).unref())]);

// Native persistent_agent.cpp equipment_outcome_reason / player_mutation_outcome_reason（ghost-island-rathena origin/main）。
const NATIVE_ITEM_REASONS = ['invalid_item', 'item_not_found', 'not_equippable', 'slot_conflict', 'class_restricted', 'already_equipped',
  'not_equipped', 'invalid_transition', 'stale_inventory', 'item_not_usable', 'card_not_card', 'target_not_cardable', 'target_not_identified',
  'target_equipped', 'no_free_card_slot', 'card_incompatible', 'native_rejected'];

test('r2 §3：同格衝突 REJECTED 經結果推送 15 ms 到 → 馬上結束等待（不等 7 秒），帶回那筆被拒的結果', async () => {
  assert.equal(typeof D.raceItemCommand, 'function', 'state-delta-commands.js 要提供 StateDelta.raceItemCommand');
  const bus = D.createCommandBus();
  const started = Date.now();
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: never });
  setTimeout(() => bus.deliver({ command: row('REJECTED', 'slot_conflict') }), 15);
  const result = await within(race);
  assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
  assert.equal(result.hit ?? null, null);
  assert.equal(result.rejected?.reasonCode, 'slot_conflict');
  assert.equal(bus.pending().length, 0, '收尾：不留觀察者');
});

test('r2 §3：道具狀態推送先到＝確認成功；CONFIRMED 本身不結束等待（等那格的狀態），之後的被拒不影響', async () => {
  const bus = D.createCommandBus();
  let release;
  const pushed = (signal) => new Promise((resolve) => { release = resolve; signal.addEventListener('abort', () => resolve(null), { once: true }); });
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed });
  bus.deliver({ command: row('CONFIRMED', null) });
  await flush();
  let done = false; void race.then(() => { done = true; });
  await flush();
  assert.equal(done, false, 'CONFIRMED 還要等那格的推送狀態');
  release({ entry: { equipped: true } });
  const result = await within(race);
  assert.deepEqual(result.hit, { entry: { equipped: true } });
  assert.equal(result.rejected, undefined);
  assert.equal(bus.pending().length, 0);
});

test('r2 §3：結案（UNKNOWN_CLOSED）也立刻結束；狀態推送的期限到（null）只回 hit=null，不算被拒', async () => {
  const bus = D.createCommandBus();
  const race = D.raceItemCommand({ commandId: id, charId: 7, bus, pushed: never });
  bus.deliver({ command: row('CANCELLED', 'AGENT_QUARANTINED_RESULT_UNKNOWN') });
  assert.equal((await within(race)).rejected?.status, 'CANCELLED');
  // W2 fix4（中控決定）：期限到不再結束等待（不回滾、不判失敗），只回報確認中；細節見 test-g211-deadline-checking.mjs。
  const status = [];
  let ended = false;
  void D.raceItemCommand({ commandId: id + 'x', charId: 7, bus: D.createCommandBus(), pushed: async () => null,
    onStatus: (s) => status.push(s) }).then(() => { ended = true; });
  await flush();
  assert.equal(ended, false);
  assert.deepEqual(status, ['CHECKING']);
  // 狀態推送先到、結果列還沒到：結束時要放掉結果觀察者（沒有收尾者的等待不留）。
  const quiet = D.createCommandBus();
  const first = await within(D.raceItemCommand({ commandId: id, charId: 7, bus: quiet, pushed: async () => ({ entry: 2 }) }));
  assert.deepEqual(first.hit, { entry: 2 });
  assert.equal(quiet.pending().length, 0, '結果觀察者已放掉');
  const noId = await D.raceItemCommand({ commandId: null, charId: 7, bus, pushed: async () => ({ entry: 1 }) });
  assert.deepEqual(noId.hit, { entry: 1 }, '沒有 commandId（舊路徑）照舊只等狀態');
});

test('r2 §3：被拒原因是白話中文：slot_conflict 說明同部位已有裝備；Native 道具原因碼都有對照；未知碼不顯示代碼', () => {
  assert.equal(typeof D.itemRefusalText, 'function');
  assert.match(D.itemRefusalText(row('REJECTED', 'slot_conflict')), /部位已穿著其他裝備/);
  for (const code of NATIVE_ITEM_REASONS) {
    const text = D.itemRefusalText(row('REJECTED', code));
    assert.ok(text && !/[A-Za-z_]{3,}/.test(text), `${code} → ${text}`);
  }
  assert.equal(D.itemRefusalText(row('REJECTED', 'SOMETHING_NEW')), '伺服器拒絕了這次道具操作');
  assert.equal(D.itemRefusalText(row('CANCELLED', 'AGENT_QUARANTINED_RESULT_UNKNOWN')), D.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED);
});

test('r2 §3：app.js 接線：道具指令帶 commandId 等結果推送、POST 回應的那筆先交給結果匯流排、被拒顯示原因', () => {
  // fix9: the command id and the observer exist before the POST; the POST answer is only one more input to the result bus.
  assert.match(app, /const itemCommand = characterCommandMeta\('inventory'\), scope = appCommandScope\(/);
  assert.match(app, /\.\.\.itemCommand,\n/);
  assert.match(app, /void api\('\/api\/item-action', \{/);
  assert.ok(app.indexOf('const waiting = confirmItemAction(') < app.indexOf("void api('/api/item-action'"), '先觀察、後送出');
  assert.match(app, /deliverAppCommand\(posted, itemCommand\.commandId, charId\);/);
  assert.match(app, /rejectAppCommand\(error, itemCommand\.commandId, charId\)/);
  assert.match(app, /confirmItemAction\(action, trackedIdentity, before, experience, pendingKey, itemCommand\.commandId\)/);
  assert.match(app, /const settled = await globalThis\.StateDelta\.raceItemCommand\(\{/);
  assert.match(app, /pushed: \(signal, limitMs\) => awaitPushed\(\(\) => \{/);
  assert.match(app, /refusal\s*\? globalThis\.StateDelta\.itemRefusalText\(refusal\)/);
  assert.match(app, /function awaitPushed\(check, timeoutMs, signal = null\)/);
});
