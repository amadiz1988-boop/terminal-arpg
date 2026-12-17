// W2 fix19: the page half of 停止掛機 with nothing to stop. The server now always runs the original stop (cancel marker included) and, when
// its fresh read inside cancel proves nothing is farming, answers 202 { settled: 'noop', reason: 'nothing_to_stop', message } with NO command
// (test-w2-fix16-stop-nothing.mjs). No command means no pushed terminal row, so the page must end the wait itself and show the plain reason
// (not 結果未定). The same words arriving as an unmarked 409 stay 結果未定. Real state-delta / command-tracking / app.js seam; no browser,
// runtime or network.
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
const app = (process.env.APP ? readFileSync(process.env.APP, 'utf8') : playerPageSource()).replaceAll('\r\n', '\n');
function seam(start, end) {
  const a = app.indexOf(start), b = app.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return app.slice(a, b);
}
const rejectAppCommand = runInNewContext(seam('function rejectAppCommand(', 'async function waitAppCommandAcrossPages(') + '\nrejectAppCommand', context);
const charId = 7;
const pageError = (status, wire) => Object.assign(new Error(wire.error), { status, code: wire.code ?? wire.error, payload: wire });
const notice = () => ({ textContent: '', disabled: false });
const settle = (commandId) => context.StateDelta.settleAutomationCommand({ commandId, charId },
  { isCurrent: () => true, applyController() {}, sync() {}, query: notice });
// what dashboard.mjs sends for a stop that found nothing (queueCanaryAutomation, test-w2-fix16-stop-nothing.mjs)
const noopBody = () => ({ executor: 'SERVER_AGENT', settled: 'noop', reason: 'nothing_to_stop', message: '目前沒有進行中的掛機。', ownership: {}, controller: { agentMode: 'PERSISTENT_IDLE' } });

test('停止掛機 with nothing to stop: the settled:noop answer ends the wait with 目前沒有進行中的掛機。 (the exact wire body the server sends)', async () => {
  const settleNoopAppCommand = runInNewContext(seam('function settleNoopAppCommand(', 'function rejectAppCommand(') + '\nsettleNoopAppCommand', context);
  const commandId = randomUUID();
  assert.equal(settleNoopAppCommand(noopBody(), commandId, charId), true);
  const row = context.StateDelta.commands.latest(commandId, charId);
  assert.equal(row.status, 'REJECTED'); assert.equal(row.reasonCode, 'nothing_to_stop');
  assert.equal(context.StateDelta.knownReasonText('nothing_to_stop'), '目前沒有進行中的掛機。');
  await assert.rejects(settle(commandId), (error) => error.message === '目前沒有進行中的掛機。' && error.status === 409);
});

test('only settled:noop settles: PENDING_FARM_CANCELLED, a command answer and odd shapes deliver nothing', () => {
  const settleNoopAppCommand = runInNewContext(seam('function settleNoopAppCommand(', 'function rejectAppCommand(') + '\nsettleNoopAppCommand', context);
  for (const body of [{ executor: 'SERVER_AGENT', reason: 'PENDING_FARM_CANCELLED', ownership: {}, controller: {} },
    { executor: 'SERVER_AGENT', command: { commandId: 'x', status: 'QUEUED' } }, { settled: 'later' }, { settled: true }, {}, null, undefined, 'noop']) {
    const commandId = randomUUID();
    assert.equal(settleNoopAppCommand(body, commandId, charId), false, JSON.stringify(body));
    assert.equal(context.StateDelta.commands.latest(commandId, charId) ?? null, null);
  }
});

test('a noop that arrives after the command already has a terminal row changes nothing (late answers are dropped)', () => {
  const settleNoopAppCommand = runInNewContext(seam('function settleNoopAppCommand(', 'function rejectAppCommand(') + '\nsettleNoopAppCommand', context);
  const commandId = randomUUID();
  context.StateDelta.commands.deliver({ command: { commandId, charId, status: 'CONFIRMED', action: 'stop_farm' } });
  assert.equal(settleNoopAppCommand(noopBody(), commandId, charId), false);
  assert.equal(context.StateDelta.commands.latest(commandId, charId).status, 'CONFIRMED');
});

test('a reason the server did not send as text falls back to nothing_to_stop; the server\'s own words are carried', () => {
  const settleNoopAppCommand = runInNewContext(seam('function settleNoopAppCommand(', 'function rejectAppCommand(') + '\nsettleNoopAppCommand', context);
  const commandId = randomUUID();
  assert.equal(settleNoopAppCommand({ settled: 'noop', reason: 42, message: 7 }, commandId, charId), true);
  const row = context.StateDelta.commands.latest(commandId, charId);
  assert.equal(row.reasonCode, 'nothing_to_stop');
});

test('the same nothing_to_stop 409 WITHOUT the refused field delivers nothing: 結果未定 and the wait goes on', () => {
  const commandId = randomUUID();
  assert.equal(rejectAppCommand(pageError(409, { code: 'nothing_to_stop', error: '伺服器操作失敗' }), commandId, charId), false);
  assert.equal(context.StateDelta.commands.latest(commandId, charId) ?? null, null);
});

test('wiring: act() hands the automation answer to settleNoopAppCommand before waiting on a pushed row', () => {
  const act = seam('async function act(action) {', "$('#discordLoginButton')");
  assert.match(act, /settleNoopAppCommand\(result, commandId, Number\(characterId\)\)/);
  assert.ok(act.indexOf('settleNoopAppCommand(') > act.indexOf("api('/api/automation'"), 'on the answer of /api/automation');
});
