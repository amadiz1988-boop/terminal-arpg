// W2 fix15 (整合預演 r3 §3): the other half of the hunt / rainbow-bridge refusal. The server now puts `admission: 'refused'` on the
// 409 (test-w2-fix15-reject-marks.mjs); this checks what the page does with exactly that wire body: the real rejectAppCommand
// from app.js hands a REJECTED row to the command bus with the reason code, the hunt wait ends with the plain reason, and the
// bridge reason maps to its plain text. The same 409 without the field stays 結果未定 (nothing is delivered).
// Real state-delta / command-tracking / state-delta-commands; no browser, runtime or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const dash = (name) => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout, AbortController, console };
context.globalThis = context;
loadDashboardCore({files: ['state-delta', 'state-delta-view', 'command-tracking', 'state-delta-commands'], autoRequires: false, context: context});
const app = playerPageSource().replaceAll('\r\n', '\n');
const a = app.indexOf('function rejectAppCommand('), b = app.indexOf('async function waitAppCommandAcrossPages(');
assert.ok(a >= 0 && b > a, 'production seam: rejectAppCommand');
const rejectAppCommand = runInNewContext(app.slice(a, b) + '\nrejectAppCommand', context);
const charId = 7;
// What api() builds from a non-ok response: message = body.error, code = body.code ?? body.error, payload = the body.
const pageError = (status, wire) => Object.assign(new Error(wire.error), { status, code: wire.code ?? wire.error, payload: wire });
const notice = () => ({ textContent: '', disabled: false });

test('hunt: the refused 409 ends the wait with 角色已在掛機中或正在進行其他動作 (the exact wire body the server sends)', async () => {
  const commandId = randomUUID();
  const wire = { code: 'task_already_active', error: '伺服器操作失敗', blocker: 'task_already_active', controller: { actions: {} }, admission: 'refused' };
  assert.equal(rejectAppCommand(pageError(409, wire), commandId, charId), true);
  const row = context.StateDelta.commands.latest(commandId, charId);
  assert.equal(row.status, 'REJECTED'); assert.equal(row.reasonCode, 'task_already_active');
  await assert.rejects(
    context.StateDelta.settleAutomationCommand({ commandId, charId }, { isCurrent: () => true, applyController() {}, sync() {}, query: notice }),
    (error) => error.message === '角色已在掛機中或正在進行其他動作' && error.status === 409);
});

test('rainbow bridge: the refused 409 becomes a REJECTED row whose reason maps to 傳送冷卻中，請稍候幾秒再重試。', () => {
  const commandId = randomUUID();
  const wire = { code: 'WORLD_MAP_TELEPORT_COOLDOWN', error: '伺服器操作失敗', admission: 'refused' };
  assert.equal(rejectAppCommand(pageError(409, wire), commandId, charId), true);
  const row = context.StateDelta.commands.latest(commandId, charId);
  assert.equal(row.status, 'REJECTED'); assert.equal(row.reasonCode, 'WORLD_MAP_TELEPORT_COOLDOWN');
  assert.equal(context.StateDelta.knownReasonText(row.reasonCode), '傳送冷卻中，請稍候幾秒再重試。');
});

test('the same 409 without the field (a refusal that follows a write, or a resend) delivers nothing: 結果未定 and the wait goes on', () => {
  for (const wire of [{ code: 'task_already_active', error: '伺服器操作失敗' }, { code: 'WORLD_MAP_TELEPORT_COOLDOWN', error: '伺服器操作失敗' }]) {
    const commandId = randomUUID();
    assert.equal(rejectAppCommand(pageError(409, wire), commandId, charId), false);
    assert.equal(context.StateDelta.commands.latest(commandId, charId) ?? null, null);
  }
});

test('a refusal that was a resend (acceptanceUnknown) is never closed, whatever the body says', () => {
  const commandId = randomUUID();
  const error = Object.assign(pageError(409, { code: 'task_already_active', error: 'x', admission: 'refused' }), { acceptanceUnknown: true });
  assert.equal(rejectAppCommand(error, commandId, charId), false);
});
