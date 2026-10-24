import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const fixture = fileURLToPath(new URL('./boot-autostart-fixture.ps1', import.meta.url));
test('boot restores DB -> login -> char/map -> Dashboard, with lifecycle audit', {timeout: 30000}, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fixture, '-Case', 'order'], {
    encoding: 'utf8', timeout: 25000, windowsHide: true,
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${result.error ?? ''}`);
  assert.match(result.stdout, /BOOT_CASE_PASS/);
});
