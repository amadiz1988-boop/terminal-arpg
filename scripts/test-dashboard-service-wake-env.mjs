// G8L-211 P-WAKE: the Dashboard launcher must hand the command wake port to the Dashboard process.
// Without PERSISTENT_AGENT_WAKE_PORT, createCommandWakeNotifier() is a no-op and Native only notices a new
// command on its polling timer (~0.5 s) instead of the UDP wake.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ps1 = readFileSync(new URL('../ops/ro-stack/dashboard-service.ps1', import.meta.url), 'utf8');
const config = readFileSync(new URL('../ops/ro-stack/stack.config.psd1', import.meta.url), 'utf8');
const lines = ps1.split(/\r?\n/);
const find = re => lines.findIndex(line => re.test(line));

test('stack.config.psd1 defines a PersistentAgentWakePort distinct from the result wake port', () => {
  const wake = /^\s*PersistentAgentWakePort\s*=\s*(\d+)\s*$/m.exec(config);
  const result = /^\s*PersistentAgentResultWakePort\s*=\s*(\d+)\s*$/m.exec(config);
  assert.ok(wake && result);
  assert.notEqual(wake[1], result[1]);
});

test('dashboard-service.ps1 sets PERSISTENT_AGENT_WAKE_PORT from PersistentAgentWakePort before the child starts', () => {
  const set = find(/^\$env:PERSISTENT_AGENT_WAKE_PORT=.*\$stackConfig\.PersistentAgentWakePort/);
  const start = find(/\$process=Start-Process\b/);
  assert.ok(set >= 0, 'launcher never exports PERSISTENT_AGENT_WAKE_PORT');
  assert.ok(start > set, 'export must come before Start-Process');
});

test('dashboard-service.ps1 restores the previous PERSISTENT_AGENT_WAKE_PORT in finally', () => {
  const capture = find(/^\$previousCommandWake=\$env:PERSISTENT_AGENT_WAKE_PORT\s*$/);
  const restore = find(/^\s*if\(\$null -eq \$previousCommandWake\)\{Remove-Item Env:PERSISTENT_AGENT_WAKE_PORT -ErrorAction SilentlyContinue\}else\{\$env:PERSISTENT_AGENT_WAKE_PORT=\$previousCommandWake\}\s*$/);
  const set = find(/^\$env:PERSISTENT_AGENT_WAKE_PORT=/);
  assert.ok(capture >= 0 && capture < set, 'previous value must be captured before it is overwritten');
  assert.ok(restore > find(/\}catch\{Write-Audit 'start_failed'/), 'restore must be in the finally block');
});

test('the wake port and result wake port are not the same variable', () => {
  assert.ok(find(/^\$env:PERSISTENT_AGENT_RESULT_WAKE_PORT=.*PersistentAgentResultWakePort/) >= 0);
  assert.equal(lines.filter(line => /^\$env:PERSISTENT_AGENT_WAKE_PORT=/.test(line)).length, 1);
});
