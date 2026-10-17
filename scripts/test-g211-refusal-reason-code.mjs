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

test('A3：dashboard 的錯誤回應真的接上 playerRefusalCode（在 codedErrorBody 前面），清單含狩獵與彩虹橋的原因碼', () => {
  assert.ok(/\.\.\.playerRefusalCode\(error, status\),\s*\.\.\.codedErrorBody\(error, status, HttpError, publicErrorMessage\),/.test(source),
    'catch 要先展開 playerRefusalCode 再展開 codedErrorBody');
  const codes = runInNewContext(`${section('const PLAYER_REFUSAL_CODES', '// END PLAYER_REFUSAL_CODES')};PLAYER_REFUSAL_CODES`, {Set});
  for (const code of ['WORLD_MAP_TELEPORT_COOLDOWN', 'WORLD_MAP_BUSY', 'task_already_active']) assert.ok(codes.has(code), code);
});
