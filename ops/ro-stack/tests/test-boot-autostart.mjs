import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const fixture = fileURLToPath(new URL('./boot-autostart-fixture.ps1', import.meta.url));
for (const name of ['parse', 'order', 'fail-database', 'fail-login', 'fail-group', 'fail-dashboard', 'hold', 'hold-after-login', 'audit-failure', 'db-timeout', 'db-hold', 'child-failure', 'child-missing', 'child-timeout', 'task-plan', 'entry', 'entry-login-fail', 'entry-group-fail', 'entry-dashboard-fail', 'entry-health-fail', 'entry-hold', 'entry-audit-fail', 'login-ready']) test(`boot ${name}`, {timeout: 30000}, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fixture, '-Case', name], {
    encoding: 'utf8', timeout: 25000, windowsHide: true,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${result.error ?? ''}`);
  assert.match(result.stdout, /BOOT_CASE_PASS/);
});

for (const [mutation, scenario, failure] of [
  ['order', 'order', 'ORDER:'],
  ['hold', 'hold', 'MISSING_ERROR:BOOT_HOLD'],
  ['failure', 'fail-login', 'MISSING_ERROR:STEP_FAILED'],
  ['audit', 'order', 'AUDIT:'],
  ['database', 'db-timeout', 'MISSING_ERROR:BOOT_DB_TIMEOUT'],
  ['db-hold', 'db-hold', 'BOOT_DB_TIMEOUT'],
  ['child-exit', 'child-failure', 'MISSING_ERROR:BOOT_CHILD_FAILED:7'],
  ['child-timeout', 'child-timeout', 'MISSING_TIMEOUT'],
]) test(`boot mutation killed: ${mutation}`, {timeout: 30000}, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fixture, '-Case', scenario, '-Mutation', mutation], {
    encoding: 'utf8', timeout: 25000, windowsHide: true,
  });
  assert.notEqual(result.status, 0, `SURVIVED: ${mutation}`);
  assert.equal(result.error, undefined, 'a killed/hung runner is not a killed mutation');
  const output = `${result.stdout}\n${result.stderr}`;
  assert.ok(output.includes(failure), output);
  assert.doesNotMatch(output, /MUTATION_TARGET_MISSING|ParserError|UNKNOWN_MUTATION/);
});
