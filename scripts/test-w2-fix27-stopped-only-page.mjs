// W2 fix27 (整合預演 r6 M-A, DECISIONS 2026-10-19「r6 M-A」): the page half. A manual travel press whose stop was CONFIRMED but whose teleport could not be sent
// (supply still being cancelled, Native settles 0.7~1.2 s later) answers 409 { code: 'MANUAL_TRAVEL_STOPPED_ONLY', settled: 'stopped_only' }
// (test-w2-fix27-stopped-only.mjs, test-w2-fix17-manual-prefence.mjs). No row is ever pushed for that request id, so the page closes the wait itself:
// REJECTED with the plain sentence「已停止目前的行動，傳送尚未送出，請再按一次傳送。」 - the panel returns to idle and the button works again.
// Not 結果未定 (UNKNOWN_CLOSED), not 「傳送尚未確認完成，請稍後確認角色位置」. Real state-delta / command-tracking / app.js seam; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { refusedCodes } from './lib/w2-refused-codes.mjs';
import { WEB_ADMISSION_REASON_TEXT } from '../ops/ro-stack/dashboard/standby-reason-text.mjs';

const dash = (name) => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout, AbortController, console, WebAdmissionReasonText: WEB_ADMISSION_REASON_TEXT };
context.globalThis = context;
// STATE_DELTA=<copy of state-delta.js>: the mutation runner points the test at a mutant (the worktree stays untouched)
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) runInNewContext(file === 'state-delta.js' && process.env.STATE_DELTA ? readFileSync(process.env.STATE_DELTA, 'utf8') : dash(file), context);
const app = (process.env.APP ? readFileSync(process.env.APP, 'utf8') : dash('app.js')).replaceAll('\r\n', '\n');
function seam(start, end) {
  const a = app.indexOf(start), b = app.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return app.slice(a, b);
}
const rejectAppCommand = runInNewContext(seam('function rejectAppCommand(', 'async function waitAppCommandAcrossPages(') + '\nrejectAppCommand', context);
const worldMapText = runInNewContext(`${seam('const farmTargetRouteBlockerMessages = {', 'function renderMapInfo(')}\nworldMapRefusalText`, { StateDelta: context.StateDelta });
const charId = 7;
const SENTENCE = '已停止目前的行動，傳送尚未送出，請再按一次傳送。';
const pageError = (status, wire, extra = {}) => Object.assign(new Error(wire.error), { status, code: wire.code ?? wire.error, payload: wire, ...extra });
const stoppedOnly = (extra = {}) => pageError(409, { error: '伺服器操作失敗', code: 'MANUAL_TRAVEL_STOPPED_ONLY', settled: 'stopped_only', ...extra });
const latest = (commandId) => context.StateDelta.commands.latest(commandId, charId);

test('fix27：settled:stopped_only 的 409 → 頁面自己結案為 REJECTED（帶專屬碼），不是結果未定；等待的人被叫醒', async () => {
  const commandId = randomUUID();
  const wait = context.StateDelta.followResult(commandId, { charId, deadlineMs: null, isCurrent: () => true, until: (row) => context.StateDelta.commands.isTerminal(row) });
  assert.equal(rejectAppCommand(stoppedOnly(), commandId, charId), true);
  const row = latest(commandId);
  assert.equal(row.status, 'REJECTED', 'REJECTED: the world-map wait (REJECTED/FAILED/CANCELLED) ends and the panel/button recover');
  assert.equal(row.reasonCode, 'MANUAL_TRAVEL_STOPPED_ONLY');
  assert.equal(context.StateDelta.commands.outcome(row), 'REJECTED', 'not UNKNOWN_CLOSED (結果未定)');
  assert.equal((await wait)?.status, 'REJECTED', '正在等這個指令的人被叫醒');
});

test('fix27：白話就是「已停止目前的行動，傳送尚未送出，請再按一次傳送。」，世界地圖畫面也顯示這一句（不是通用字、沒有英文代碼）', () => {
  assert.equal(context.StateDelta.knownReasonText('MANUAL_TRAVEL_STOPPED_ONLY'), SENTENCE);
  assert.equal(worldMapText(new Error('MANUAL_TRAVEL_STOPPED_ONLY')), SENTENCE, 'the wait rejects with Error(reasonCode)');
  assert.equal(worldMapText(Object.assign(new Error('伺服器操作失敗'), { status: 409, code: 'MANUAL_TRAVEL_STOPPED_ONLY' })), SENTENCE, 'or the POST error carries body.code');
  assert.notEqual(SENTENCE, context.StateDelta.knownReasonText('MANUAL_TRAVEL_SETTLEMENT_TIMEOUT'));
  assert.doesNotMatch(SENTENCE, /[A-Za-z_]{4,}/);
});

test('fix27：伺服器沒帶 code 的 stopped_only 也用專屬碼結案（不落回「傳送尚未確認完成」）', () => {
  const commandId = randomUUID();
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', settled: 'stopped_only' }), commandId, charId), true);
  assert.equal(latest(commandId).reasonCode, 'MANUAL_TRAVEL_STOPPED_ONLY');
});

test('fix27：重送的回應（acceptanceUnknown）不結案；已有終態不被晚到的 stopped_only 蓋掉', () => {
  const unknown = randomUUID();
  assert.equal(rejectAppCommand(Object.assign(stoppedOnly(), { acceptanceUnknown: true }), unknown, charId), false);
  assert.equal(latest(unknown) ?? null, null);
  const done = randomUUID();
  context.StateDelta.commands.deliver({ command: { commandId: done, charId, status: 'CONFIRMED', action: 'world_map_teleport' } });
  assert.equal(rejectAppCommand(stoppedOnly(), done, charId), true);
  assert.equal(latest(done).status, 'CONFIRMED');
});

test('fix27：另外兩種結案不變（ended → 原因碼 REJECTED；closed → 結果未定已結案）', () => {
  const ended = randomUUID(), closed = randomUUID();
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', settled: 'ended' }), ended, charId), true);
  assert.equal(latest(ended).reasonCode, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'WORLD_MAP_BUSY', settled: 'closed' }), closed, charId), true);
  assert.equal(context.StateDelta.commands.outcome(latest(closed)), 'UNKNOWN_CLOSED');
});

test('fix27 白話掃描：伺服器會送的每個 refused／手動傳送碼（含新的 MANUAL_TRAVEL_STOPPED_ONLY）頁面都有中文白話，且不含英文碼', () => {
  const codes = refusedCodes().map(({ code }) => code);
  assert.ok(codes.includes('MANUAL_TRAVEL_STOPPED_ONLY'), 'the source scan sees the new code');
  const bad = codes.filter((code) => { const text = context.StateDelta.knownReasonText(code); return !(typeof text === 'string' && /[一-鿿]/.test(text) && !/[A-Z_]{6,}/.test(text)); });
  assert.deepEqual(bad, []);
});
