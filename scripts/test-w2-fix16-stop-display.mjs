// W2 fix16: the page half of 停止掛機 with nothing to stop. The server now refuses it before writing (test-w2-fix16-stop-nothing.mjs) and
// puts `admission: 'refused'` and code `nothing_to_stop` on the 409; the page must end the wait with 目前沒有進行中的掛機。 (main's text).
// The same 409 without the field stays 結果未定. Real state-delta / command-tracking / app.js seam; no browser, runtime or network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';

const dash = (name) => readFileSync(new URL(`../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const context = { setTimeout, clearTimeout, AbortController, console };
context.globalThis = context;
for (const file of ['state-delta.js', 'command-tracking.js', 'state-delta-commands.js']) runInNewContext(dash(file), context);
const app = dash('app.js').replaceAll('\r\n', '\n');
const a = app.indexOf('function rejectAppCommand('), b = app.indexOf('async function waitAppCommandAcrossPages(');
assert.ok(a >= 0 && b > a, 'production seam: rejectAppCommand');
const rejectAppCommand = runInNewContext(app.slice(a, b) + '\nrejectAppCommand', context);
const charId = 7;
const pageError = (status, wire) => Object.assign(new Error(wire.error), { status, code: wire.code ?? wire.error, payload: wire });
const notice = () => ({ textContent: '', disabled: false });

test('停止掛機 with nothing to stop: the refused 409 ends the wait with 目前沒有進行中的掛機。 (the exact wire body the server sends)', async () => {
  const commandId = randomUUID();
  const wire = { code: 'nothing_to_stop', error: '伺服器操作失敗', admission: 'refused' };
  assert.equal(rejectAppCommand(pageError(409, wire), commandId, charId), true);
  const row = context.StateDelta.commands.latest(commandId, charId);
  assert.equal(row.status, 'REJECTED'); assert.equal(row.reasonCode, 'nothing_to_stop');
  assert.equal(context.StateDelta.knownReasonText('nothing_to_stop'), '目前沒有進行中的掛機。');
  await assert.rejects(
    context.StateDelta.settleAutomationCommand({ commandId, charId }, { isCurrent: () => true, applyController() {}, sync() {}, query: notice }),
    (error) => error.message === '目前沒有進行中的掛機。' && error.status === 409);
});

test('the same 409 without the field delivers nothing: 結果未定 and the wait goes on', () => {
  const commandId = randomUUID();
  assert.equal(rejectAppCommand(pageError(409, { code: 'nothing_to_stop', error: '伺服器操作失敗' }), commandId, charId), false);
  assert.equal(context.StateDelta.commands.latest(commandId, charId) ?? null, null);
});
