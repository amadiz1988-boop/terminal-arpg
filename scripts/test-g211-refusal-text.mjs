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

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8');
const app = read('ops/ro-stack/dashboard/app.js'), dashboard = read('ops/ro-stack/dashboard.mjs');
const cut = (source, start, end) => { const a = source.indexOf(start), b = source.indexOf(end, a); assert.ok(a >= 0 && b > a, `找不到 ${start}`); return source.slice(a, b); };
const vm = {setTimeout, clearTimeout};
vm.globalThis = vm;
for (const file of ['state-delta.js', 'state-delta-commands.js']) runInNewContext(read(`ops/ro-stack/dashboard/${file}`), vm);
const worldMap = runInNewContext(`${cut(app, 'const farmTargetRouteBlockerMessages = {', 'function renderMapInfo(')};
  ({text: typeof worldMapRefusalText === 'function' ? worldMapRefusalText : (error) => farmTargetBlockedMessage(error.message)})`, {});
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; this.publicCode = ''; } }
const publicErrorMessage = runInNewContext(`${cut(dashboard, 'function publicErrorMessage(error) {', 'const requestBodyCache')};publicErrorMessage`, {Error});
const refusal = runInNewContext(`${cut(dashboard, 'const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};playerRefusalCode`, {Set});
// Server body (dashboard catch) -> the Error app.js api() throws (message = body.error, code = body.code ?? body.error).
function refused(reason, extra = {}) {
  const body = {...refusal(new HttpError(409, reason), 409), ...codedErrorBody(new HttpError(409, reason), 409, HttpError, publicErrorMessage), ...extra};
  return Object.assign(new Error(String(body.error)), {status: 409, code: body.code ?? body.error, payload: body});
}
const ASCII_CODE = /[A-Za-z_]{4,}/;

test('A3 彩虹橋：冷卻 409 顯示「傳送冷卻中」，不是通用文字，也沒有英文代碼', () => {
  const text = worldMap.text(refused('WORLD_MAP_TELEPORT_COOLDOWN'));
  assert.equal(text, '傳送冷卻中，請稍候幾秒再重試。');
  assert.doesNotMatch(text, ASCII_CODE);
  assert.match(worldMap.text(refused('WORLD_MAP_BUSY')), /其他傳送或行動/);
  assert.match(worldMap.text(refused('farm_relocation_in_progress')), /傳送仍在處理中/); // existing farm table still wins
});

test('A3 彩虹橋：未知碼只顯示通用文字；伺服器直接回原因碼當 error 時也不外露', () => {
  assert.equal(worldMap.text(refused('MANUAL_TRAVEL_SETTLEMENT_TIMEOUT')), '伺服器操作失敗');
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

test('A3 接線：狩獵與兩個世界地圖傳送的 catch 都改用原因碼對照', () => {
  assert.ok(app.includes("$('#automationNotice').textContent = StateDelta.automationReasonText(error.code, error.message);"), '狩獵 catch');
  assert.equal(app.split('showWorldMapNotice(worldMapRefusalText(error));').length - 1, 2, '前往城鎮／前往掛機地圖兩個 catch');
  assert.ok(!app.includes('showWorldMapNotice(farmTargetBlockedMessage(error.message));'));
});
