// G8L-211 W2 整合預演 A3：彩虹橋（冷卻中再按「前往城鎮」）409 只回 {"error":"伺服器操作失敗"}，頁面拿不到原因。
// 修正（伺服器端）：已列入的 4xx 拒絕原因碼放在 body.code，error 仍是通用文字；沒列入的原因碼不送 code，頁面只顯示通用文字。
// 頁面把 code 對到白話中文在 W2-B（app.js／state-delta.js）。不連 DB、不啟動 dashboard。
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {codedErrorBody} from '../ops/ro-stack/password-account-gate.mjs';

const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const section = (start, end) => { const a = source.indexOf(start), b = source.indexOf(end, a); assert.ok(a >= 0 && b > a, `找不到 ${start}`); return source.slice(a, b); };
class HttpError extends Error { constructor(statusCode, message, retryAfter = 0, publicCode = '') { super(message); Object.assign(this, {statusCode, retryAfter, publicCode}); } }
const publicErrorMessage = runInNewContext(`${section('function publicErrorMessage(error) {', 'const requestBodyCache')};publicErrorMessage`, {Error});
// The dashboard catch body: the same spreads, in the same order, as handleDashboardRequest's catch.
function body(error, status) {
  const has = source.includes('function playerRefusalCode(');
  const refusal = has ? runInNewContext(`${section('const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};playerRefusalCode`, {Set}) : () => ({});
  return {...refusal(error, status), ...codedErrorBody(error, status, HttpError, publicErrorMessage)};
}

test('W3-HF3: start busy refusal exposes its public reason code', () => {
  assert.deepEqual(body(new HttpError(409, 'FARM_START_REQUIRES_STOP'), 409),
    { error: '伺服器操作失敗', code: 'FARM_START_REQUIRES_STOP' });
});

test('A3：彩虹橋冷卻 409 帶 code=WORLD_MAP_TELEPORT_COOLDOWN，error 仍是通用文字', () => {
  assert.deepEqual(body(new HttpError(409, 'WORLD_MAP_TELEPORT_COOLDOWN'), 409), {error: '伺服器操作失敗', code: 'WORLD_MAP_TELEPORT_COOLDOWN'});
  assert.deepEqual(body(new HttpError(409, 'WORLD_MAP_BUSY'), 409), {error: '伺服器操作失敗', code: 'WORLD_MAP_BUSY'});
});

test('A3：沒列入的原因碼、5xx、非 HttpError 都不送 code；publicCode 照舊優先', () => {
  assert.deepEqual(body(new HttpError(409, 'AUCTION_SOMETHING_NEW'), 409), {error: '伺服器操作失敗'});
  assert.deepEqual(body(new HttpError(503, 'WORLD_MAP_TELEPORT_COOLDOWN'), 503), {error: '伺服器操作失敗'});
  assert.deepEqual(body(new Error('WORLD_MAP_TELEPORT_COOLDOWN'), 500), {error: '伺服器操作失敗'});
  assert.deepEqual(body(new HttpError(409, '說明', 0, 'WORLD_MAP_BUSY_X'), 409), {error: '說明', code: 'WORLD_MAP_BUSY_X'});
});

// 審查 MINOR（預演 A3 之後）：彩虹橋／世界地圖其餘會被拒的原因碼也要帶 code，頁面才能對到白話中文。
// INSUFFICIENT_ZENY 的 message 後面帶金額（`INSUFFICIENT_ZENY required=… current=…`），code 只取第一個詞，error 仍是通用文字。
test('A3 補：彩虹橋其餘的 4xx 拒絕原因碼都帶 code，error 仍是通用文字', () => {
  for (const code of ['LEVEL_TOO_LOW', 'PLAYER_STATE_UNAVAILABLE', 'ALREADY_ON_TARGET_MAP', 'FARM_MAP_NOT_ELIGIBLE',
    'MANUAL_TRAVEL_STOP_UNCONFIRMED', 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT'])
    assert.deepEqual(body(new HttpError(409, code), 409), {error: '伺服器操作失敗', code}, code);
  assert.deepEqual(body(new HttpError(409, 'INSUFFICIENT_ZENY required=500 current=20'), 409), {error: '伺服器操作失敗', code: 'INSUFFICIENT_ZENY'});
});

test('A3 補：code 只取第一個詞且要完全相符；沒列入、前綴相像、5xx 都不送', () => {
  assert.deepEqual(body(new HttpError(409, 'UNLISTED_REASON required=5'), 409), {error: '伺服器操作失敗'});
  assert.deepEqual(body(new HttpError(409, 'LEVEL_TOO_LOW_EXTRA'), 409), {error: '伺服器操作失敗'});
  assert.deepEqual(body(new HttpError(503, 'MANUAL_TRAVEL_REVISION_UNAVAILABLE'), 503), {error: '伺服器操作失敗'});
  assert.deepEqual(body(new HttpError(503, 'INSUFFICIENT_ZENY required=5 current=1'), 503), {error: '伺服器操作失敗'});
});

test('A3：dashboard 的錯誤回應真的接上 playerRefusalCode（在 codedErrorBody 前面），清單含狩獵與彩虹橋的原因碼', () => {
  assert.ok(/\.\.\.playerRefusalCode\(error, status\),\s*\.\.\.codedErrorBody\(error, status, HttpError, publicErrorMessage\),/.test(source),
    'catch 要先展開 playerRefusalCode 再展開 codedErrorBody');
  const codes = runInNewContext(`${section('const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};PLAYER_REFUSAL_CODES`, {Set});
  for (const code of ['WORLD_MAP_TELEPORT_COOLDOWN', 'WORLD_MAP_BUSY', 'task_already_active']) assert.ok(codes.has(code), code);
});
