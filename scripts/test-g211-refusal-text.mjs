// G8L-211 W2 整合預演 A3（頁面端）：彩虹橋 409（WORLD_MAP_TELEPORT_COOLDOWN）、狩獵 409（task_already_active）只顯示通用
// 「伺服器操作失敗」。伺服器（W2-A）把已列入的原因碼放在 body.code；頁面用 error.code 對到白話中文，未知碼才用通用文字，
// 畫面不出現英文代碼。這裡用 dashboard.mjs 真的錯誤回應組法 → app.js 真的 api() 錯誤欄位規則 → 真的對照函式。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runInNewContext} from 'node:vm';
import {codedErrorBody} from '../ops/ro-stack/password-account-gate.mjs';
import {WEB_ADMISSION_REASON_TEXT} from '../ops/ro-stack/dashboard/standby-reason-text.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js'), dashboard = read('ops/ro-stack/dashboard.mjs');
const cut = (source, start, end) => { const a = source.indexOf(start), b = source.indexOf(end, a); assert.ok(a >= 0 && b > a, `找不到 ${start}`); return source.slice(a, b); };
const vm = {setTimeout, clearTimeout, AbortController, WebAdmissionReasonText: WEB_ADMISSION_REASON_TEXT};
vm.globalThis = vm;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) runInNewContext(read(`ops/ro-stack/dashboard/${file}`), vm);
const worldMap = runInNewContext(`${cut(app, 'const farmTargetRouteBlockerMessages = {', 'function renderMapInfo(')};
  ({text: typeof worldMapRefusalText === 'function' ? worldMapRefusalText : (error) => farmTargetBlockedMessage(error.message)})`, {StateDelta: vm.StateDelta});
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; this.publicCode = ''; } }
const publicErrorMessage = runInNewContext(`${cut(dashboard, 'function publicErrorMessage(error) {', 'const requestBodyCache')};publicErrorMessage`, {Error});
const refusal = runInNewContext(`${cut(dashboard, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};playerRefusalCode`, {Set});
// Server body (dashboard catch) -> the Error app.js api() throws (message = body.error, code = body.code ?? body.error).
function refused(reason, extra = {}) {
  const body = {...refusal(new HttpError(409, reason), 409), ...codedErrorBody(new HttpError(409, reason), 409, HttpError, publicErrorMessage), ...extra};
  return Object.assign(new Error(String(body.error)), {status: 409, code: body.code ?? body.error, payload: body});
}
const ASCII_CODE = /(?!Zeny(?![A-Za-z]))[A-Za-z_]{4,}/; // 貨幣名 Zeny 是畫面既有用字，不算代碼

test('A3 彩虹橋：冷卻 409 顯示「傳送冷卻中」，不是通用文字，也沒有英文代碼', () => {
  const text = worldMap.text(refused('WORLD_MAP_TELEPORT_COOLDOWN'));
  assert.equal(text, '傳送冷卻中，請稍候幾秒再重試。');
  assert.doesNotMatch(text, ASCII_CODE);
  assert.match(worldMap.text(refused('WORLD_MAP_BUSY')), /其他傳送或行動/);
  // W1 hotfix v2: the server no longer has farm_relocation_in_progress (a busy press is Native's refusal, e.g. WORLD_MAP_BUSY above)
});

test('A3 彩虹橋：未知碼只顯示通用文字；伺服器直接回原因碼當 error 時也不外露', () => {
  assert.equal(worldMap.text(refused('MANUAL_TRAVEL_REVISION_UNAVAILABLE')), '伺服器操作失敗');
  const direct = Object.assign(new Error('SERVER_AGENT_REQUIRED'), {status: 409, code: 'SERVER_AGENT_REQUIRED'});
  assert.doesNotMatch(worldMap.text(direct), ASCII_CODE);
  const unknownDirect = Object.assign(new Error('SOME_NEW_REASON'), {status: 409, code: 'SOME_NEW_REASON'});
  assert.equal(worldMap.text(unknownDirect), '伺服器操作失敗');
  assert.equal(worldMap.text(new Error('連線中斷，請等待重新連線')), '連線中斷，請等待重新連線');
});

test('A3 狩獵：連按第二次 409 task_already_active 顯示白話原因；未知碼才用通用文字；頁面端錯誤照原文', () => {
  const t = vm.StateDelta.automationReasonText;
  const hunt = refused('task_already_active', {code: 'task_already_active', blocker: 'task_already_active'});
  const text = t(hunt.code, hunt.message);
  assert.notEqual(text, '伺服器操作失敗');
  assert.match(text, /掛機/);
  assert.doesNotMatch(text, ASCII_CODE);
  assert.equal(t('SOME_NEW_CODE', '伺服器操作失敗'), '伺服器操作失敗');
  assert.equal(t(undefined, '連線中斷，請等待重新連線'), '連線中斷，請等待重新連線');
  assert.equal(t('nothing_to_stop'), '目前沒有進行中的掛機。'); // the single-argument callers keep their behaviour
});

// 審查 MINOR（預演 A3 之後）：彩虹橋／世界地圖與狩獵其餘會被拒的原因碼，也要對到白話中文，不再落到通用文字。
// 世界地圖與狩獵共用 state-delta.js 的同一張對照表（單一來源）。
test('A3 補：彩虹橋其餘被拒原因都顯示白話原因，沒有英文代碼', () => {
  for (const reason of ['LEVEL_TOO_LOW', 'INSUFFICIENT_ZENY required=500 current=20', 'PLAYER_STATE_UNAVAILABLE', 'ALREADY_ON_TARGET_MAP',
    'FARM_MAP_NOT_ELIGIBLE', 'MANUAL_TRAVEL_STOP_UNCONFIRMED', 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', 'stale_revision']) {
    const text = worldMap.text(refused(reason));
    assert.notEqual(text, '伺服器操作失敗', reason);
    assert.doesNotMatch(text, ASCII_CODE, reason);
    assert.doesNotMatch(text, /required|current|[0-9]{3}/, `${reason}：金額不上畫面`);
  }
});

test('A3 補：伺服器會送 task_already_active／agent_quarantined／not_resident，世界地圖也要有白話原因；狩獵的自動任務開放碼也是', () => {
  for (const reason of ['task_already_active', 'agent_quarantined', 'not_resident']) {
    const text = worldMap.text(refused(reason));
    assert.notEqual(text, '伺服器操作失敗', reason);
    assert.doesNotMatch(text, ASCII_CODE, reason);
  }
  for (const code of ['rollout_disabled', 'rollout_not_allowlisted', 'rollout_schema_unavailable', 'rollout_identity_invalid']) {
    const text = vm.StateDelta.automationReasonText(code, code);
    assert.notEqual(text, '這次操作沒有完成，請稍後再試', code);
    assert.doesNotMatch(text, ASCII_CODE, code);
  }
});

test('A3 補：伺服器清單的每一個原因碼，頁面都有白話中文（之後新增碼漏掉對照會在這裡失敗）', () => {
  const codes = runInNewContext(`${cut(dashboard, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};[...PLAYER_REFUSAL_CODES]`, {Set});
  assert.ok(codes.length >= 16, '清單不該被清空');
  for (const code of codes) {
    const text = worldMap.text(refused(code));
    assert.notEqual(text, '伺服器操作失敗', code);
    assert.doesNotMatch(text, ASCII_CODE, code);
  }
});

test('A3 接線：狩獵與兩個世界地圖傳送的 catch 都改用原因碼對照', () => {
  assert.ok(app.includes("$('#automationNotice').textContent = StateDelta.automationReasonText(error.code, error.message);"), '狩獵 catch');
  assert.equal(app.split('showWorldMapNotice(worldMapRefusalText(error));').length - 1, 2, '前往城鎮／前往掛機地圖兩個 catch');
  assert.ok(!app.includes('showWorldMapNotice(farmTargetBlockedMessage(error.message));'));
});
