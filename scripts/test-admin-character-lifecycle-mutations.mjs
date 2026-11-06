// In-memory load mutations; never rewrite the working tree or production files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { progressChild } from './lib/progress-child.mjs';
import { readFileSync } from 'node:fs';
import { ensureFreeMemory } from './lib/resource-wait.mjs';
import { fileURLToPath } from 'node:url';
import { mutationResult } from './lib/g211-tt/mutation-results.mjs';

const root = new URL('../', import.meta.url);
const TRANSPORT = 'ops/ro-stack/dashboard/admin-character-lifecycle.mjs', RESCUE = 'ops/ro-stack/dashboard/admin-rescue.mjs';
const specs = [
  ['no-account-compare', TRANSPORT, 'if (beforeState.accountId !== accountId)', 'if (false)', 'unload refused: account does not match'],
  ['no-backup-call', TRANSPORT, 'backupId = await backup({ charId, requestId, beforeState, tables: ADMIN_CHARACTER_BACKUP_TABLES });', 'backupId = requestId;', 'unload of a real resident character'],
  ['backup-failure-ignored', TRANSPORT, "catch { throw new AdminRecoveryError(503, 'BACKUP_FAILED'); }", 'catch { backupId = requestId; }', 'backup failure stops the unload'],
  ['backup-default-tables', TRANSPORT, ', tables: ADMIN_CHARACTER_BACKUP_TABLES }', ' }', 'unload of a real resident character'],
  ['backup-ignores-tables', RESCUE, 'for (const table of tableNames) {', "for (const table of ['char', 'persistent_agent_state', 'inventory', 'storage', 'persistent_agent_command']) {", 'unload of a real resident character'],
  ['operation-any-case', RESCUE, '([0-9a-fA-F-]{36}))$/);', '([0-9a-fA-F-]{36}))$/i);', 'an operation name in another case'],
  ['no-transport-context', TRANSPORT, "if (context.context !== 'ADMIN_TRANSPORT')", 'if (false)', 'unload refused: wrong transport context'],
  ['no-admin-check', TRANSPORT, 'const context = authorizeAdminRecovery(input);', 'const context = input.adminContext ?? {};', 'unload refused: origin refused'],
  ['unknown-field-accepted', TRANSPORT, "Object.keys(body).some(key => key !== 'accountId' && key !== 'requestId') ||", '', 'unload refused: unknown field'],
  ['no-resident-check', TRANSPORT, '!state.agentEnabled || !state.online || !state.resident)', '!state.agentEnabled || !state.online)', 'unload refused: not resident'],
  ['no-owner-check', TRANSPORT, "if (state.controlOwner !== SERVER_OWNED || state.ownershipState !== SERVER_OWNED || state.runtimeState !== 'ACTIVE' ||", "if (state.runtimeState !== 'ACTIVE' ||", 'unload refused: player owns it'],
  ['no-reload-state-check', TRANSPORT, 'else assertReloadable(beforeState);', '', 'reload refused: still online'],
  ['no-pending-check', TRANSPORT, 'if (beforeState.pendingCommands > 0)', 'if (false)', 'unload refused: command in flight'],
  ['no-viewer-check', TRANSPORT, 'assertNotWatched(charId);', '', 'unload refused: a player is watching'],
  ['hidden-tab-blocks', TRANSPORT, 'demand.visibleViewerCount > 0', 'demand.viewerCount > 0', 'a hidden tab is not a watcher'],
  ['no-replay-audit-call', TRANSPORT, "await record('REPLAY');", '', 'same request id replays the first outcome'],
  ['audit-no-before-state', TRANSPORT, 'commandId, action, beforeState, result, afterState, timestamp: Date.now()', 'commandId, action, result, afterState, timestamp: Date.now()', 'unload of a real resident character'],
  ['no-admission-audit', TRANSPORT, "await record('ADMITTED', { backupId });", '', 'audit failure stops the unload'],
  ['no-idempotency-conflict', TRANSPORT, "if (Number(priorCharId) !== charId || priorAction !== action) throw new AdminRecoveryError(409, 'idempotency_conflict');", '', 'same request id with another operation'],
  ['no-wake', TRANSPORT, 'wake(charId);', '', 'unload of a real resident character'],
  ['confirmed-is-enough', TRANSPORT, "commandStatus === 'CONFIRMED' && Boolean(row) && (operation === 'unload' ? unloaded : reloaded)", "commandStatus === 'CONFIRMED'", 'result after Native finishes'],
  ['source-without-actions', 'ops/ro-stack/command-gate.mjs', "source('admin.character', ['admin_character_unload', 'admin_character_reload'],", "source('admin.character', [],", 'unload of a real resident character'],
];
const data = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const hook = data(`import {registerHooks} from 'node:module';
const spec = JSON.parse(process.env.G211_ADMIN_CHARACTER_MUTATION);
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (url !== spec.url) return loaded;
  const source = String(loaded.source).replace(/\\r\\n/g, '\\n');
  if (source.split(spec.from).length !== 2) throw Error('MUTATION_ANCHOR');
  return {...loaded, source: source.replace(spec.from, spec.to)};
}});`);
const reporter = data(`import reporter from ${JSON.stringify(new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href)};
async function* assertions(source) {
  for await (const event of source) {
    if (event.type === 'test:fail') {
      let assertion = false;
      for (let error = event.data.details?.error; error; error = error.cause)
        if (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError') assertion = true;
      if (!assertion) continue;
    }
    yield event;
  }
}
export default source => reporter(assertions(source));`);
async function run(spec) {
  ensureFreeMemory(2 ** 30);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env.G211_ADMIN_CHARACTER_MUTATION;
  if (spec) env.G211_ADMIN_CHARACTER_MUTATION = JSON.stringify(spec);
  const result = await progressChild(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-concurrency=1', '--test-timeout=60000', '--test-reporter=' + reporter, 'scripts/test-admin-character-lifecycle.mjs'],
  { cwd: fileURLToPath(root), env, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 });
  return mutationResult(result, spec?.expect);
}
test('lifecycle control passes and every guard removed dies by its matching assertion', { timeout: 480000 }, async t => {
  const control = await run(); assert.equal(control.green, true, JSON.stringify(control));
  for (const [id, file, from, to, expect] of specs) await t.test(id, async () => {
    const url = new URL(file, root).href;
    const source = readFileSync(new URL(url), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(source.split(from).length, 2, `${id} has one exact anchor`);
    const result = await run({ url, from, to, expect });
    assert.equal(result.killed, true, JSON.stringify({ id, ...result }));
  });
});
