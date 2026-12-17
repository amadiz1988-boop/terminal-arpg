// G8L-211 PK-N1: the UDP command wake is retired (the hub line `CMD <cid> <commandId>` is the only command wake), so the
// Dashboard launcher no longer hands a command wake port to the Dashboard process. The result wake (UDP 39111) stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ps1 = readFileSync(new URL('../ops/ro-stack/dashboard-service.ps1', import.meta.url), 'utf8');
const config = readFileSync(new URL('../ops/ro-stack/stack.config.psd1', import.meta.url), 'utf8');
const lines = ps1.split(/\r?\n/);
const find = re => lines.findIndex(line => re.test(line));

test('stack.config.psd1 has no command wake keys; the result wake port stays', () => {
  for (const key of ['PersistentAgentWakePort', 'PersistentAgentCmdHint', 'PersistentAgentWakeMode'])
    assert.doesNotMatch(config, new RegExp(`^\\s*${key}\\s*=`, 'm'), key);
  assert.match(config, /^\s*PersistentAgentResultWakePort\s*=\s*\d+\s*$/m);
});

test('dashboard-service.ps1 never sets or restores PERSISTENT_AGENT_WAKE_PORT', () => {
  assert.doesNotMatch(ps1, /PERSISTENT_AGENT_WAKE_PORT|PersistentAgentWakePort|previousCommandWake/);
});

test('dashboard-service.ps1 still exports the result wake port before Start-Process and restores it in finally', () => {
  const set = find(/^\$env:PERSISTENT_AGENT_RESULT_WAKE_PORT=.*\$stackConfig\.PersistentAgentResultWakePort/);
  const capture = find(/^\$previousResultWake=\$env:PERSISTENT_AGENT_RESULT_WAKE_PORT\s*$/);
  const restore = find(/^\s*if\(\$null -eq \$previousResultWake\)\{Remove-Item Env:PERSISTENT_AGENT_RESULT_WAKE_PORT/);
  assert.ok(capture >= 0 && capture < set, 'previous value must be captured before it is overwritten');
  assert.ok(set >= 0 && find(/\$process=Start-Process\b/) > set, 'export must come before Start-Process');
  assert.ok(restore > find(/\}catch\{Write-Audit 'start_failed'/), 'restore must be in the finally block');
});
