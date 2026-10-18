// W2 fix21 M2-3 (整合預演 r4 §2 M2, DECISIONS「結果未定一定要有收尾者」): the page half. A manual travel press that failed before its teleport
// could be queued and cannot be called refused answers { code, settled: 'ended' } (test-w2-fix17-manual-prefence.mjs). No row is ever pushed
// for that request id, so the page ends the wait itself with the plain reason. Real state-delta / command-tracking / app.js seam; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';

const dash = (name) => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout, AbortController, console };
context.globalThis = context;
for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js']) runInNewContext(dash(file), context);
const app = (process.env.APP ? readFileSync(process.env.APP, 'utf8') : dash('app.js')).replaceAll('\r\n', '\n');
function seam(start, end) {
  const a = app.indexOf(start), b = app.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return app.slice(a, b);
}
const rejectAppCommand = runInNewContext(seam('function rejectAppCommand(', 'async function waitAppCommandAcrossPages(') + '\nrejectAppCommand', context);
const charId = 7;
const pageError = (status, wire, extra = {}) => Object.assign(new Error(wire.error), { status, code: wire.code ?? wire.error, payload: wire, ...extra });
const latest = (commandId) => context.StateDelta.commands.latest(commandId, charId);

test('fix21 M2-3：settled:ended 的 409 → 頁面自己結案（REJECTED），帶原因碼，等待的人拿到白話原因', async () => {
  const commandId = randomUUID();
  const wait = context.StateDelta.followResult(commandId, { charId, deadlineMs: null, isCurrent: () => true, until: (row) => context.StateDelta.commands.isTerminal(row) });
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', settled: 'ended' }), commandId, charId), true);
  const row = latest(commandId);
  assert.equal(row.status, 'REJECTED'); assert.equal(row.reasonCode, 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT');
  assert.equal((await wait)?.status, 'REJECTED', '正在等這個指令的人被叫醒');
  assert.equal(context.StateDelta.knownReasonText(row.reasonCode), '傳送尚未確認完成，請稍後確認角色位置');
});

test('fix21 M2-3：沒帶原因碼的結案（5xx 通用字）也結案，原因落在「傳送尚未確認完成」', () => {
  const commandId = randomUUID();
  assert.equal(rejectAppCommand(pageError(503, { error: '伺服器操作失敗', settled: 'ended' }), commandId, charId), true);
  assert.equal(latest(commandId).status, 'REJECTED');
  assert.ok(context.StateDelta.knownReasonText(latest(commandId).reasonCode), latest(commandId).reasonCode);
});

test('fix21 M2-3：同樣的 409 沒有 settled:ended → 仍是結果未定（不結案）', () => {
  const commandId = randomUUID();
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT' }), commandId, charId), false);
  assert.equal(latest(commandId) ?? null, null);
});

test('fix21 M2-3：重送的回應（acceptanceUnknown）即使帶 settled:ended 也不結案 — 第一份是否已受理未知', () => {
  const commandId = randomUUID();
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', settled: 'ended' }, { acceptanceUnknown: true }), commandId, charId), false);
  assert.equal(latest(commandId) ?? null, null);
});

test('fix21 M2-3：已經有終態的指令不被晚到的 settled:ended 蓋掉（狀態只往前走）', () => {
  const commandId = randomUUID();
  context.StateDelta.commands.deliver({ command: { commandId, charId, status: 'CONFIRMED', action: 'world_map_teleport' } });
  assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT', settled: 'ended' }), commandId, charId), true);
  assert.equal(latest(commandId).status, 'CONFIRMED');
});

test('fix21 M2-3：settled 是別的值或型別不對 → 不結案', () => {
  for (const settled of ['later', true, 1, null, '']) {
    const commandId = randomUUID();
    assert.equal(rejectAppCommand(pageError(409, { error: '伺服器操作失敗', code: 'WORLD_MAP_BUSY', settled }), commandId, charId), false, String(settled));
    assert.equal(latest(commandId) ?? null, null);
  }
});
