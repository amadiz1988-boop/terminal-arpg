// G8L-211 W2 fix3（整合預演 r2 §3，鐵律 8）：已穿 20521 再穿 20516，Native 回 REJECTED slot_conflict（10/10），頁面卻先顯示
// 「指令已送出，伺服器確認中」，約 7.03 秒後才改成「伺服器尚未確認，道具狀態沒有變更」，沒有原因。app.js 的道具指令只看道具的
// 推送狀態加 7 秒期限，不看 W2 的結果推送。
// 修正：道具指令同時等結果推送：收到 REJECTED（或結案）就馬上停、回到原值並顯示白話原因；道具狀態推送照舊確認成功；
// 7 秒只是等狀態推送的期限，不再是判定被拒的方法。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dash), 'utf8');
const ctx = { setTimeout, clearTimeout, AbortController };
ctx.globalThis = ctx;
loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: ctx});
const D = ctx.StateDelta;
const app = playerPageSource();
const id = '723e4567-e89b-42d3-a456-426614174000';
const row = (status, reasonCode) => ({ commandId: id, charId: 7, action: 'equip_item', status, reasonCode, confirmedAt: 1 });

// Native persistent_agent.cpp equipment_outcome_reason / player_mutation_outcome_reason（ghost-island-rathena origin/main）。
const NATIVE_ITEM_REASONS = ['invalid_item', 'item_not_found', 'not_equippable', 'slot_conflict', 'class_restricted', 'already_equipped',
  'not_equipped', 'invalid_transition', 'stale_inventory', 'item_not_usable', 'card_not_card', 'target_not_cardable', 'target_not_identified',
  'target_equipped', 'no_free_card_slot', 'card_incompatible', 'native_rejected'];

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
  assert.match(app, /const settled = await globalThis\.StateDelta\.settleItemCommand\(\{/);
  assert.doesNotMatch(app, /awaitPushed/, 'R3：道具指令只等本 commandId 的 Native 結果，不等背包推送');
  assert.match(app, /refusal\s*\? globalThis\.StateDelta\.itemRefusalText\(refusal\)/);
});
