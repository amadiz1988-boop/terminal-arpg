// Windows lifecycle regression tests: inert files, mocked inventories and one self-owned PowerShell only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const suites = [
  'runtime-guard-fix1', 'runtime-guard-cli', 'runtime-process-lease',
  'runtime-guard-path', 'runtime-sentinel', 'single-runtime-guard',
  'restart-map', 'runtime-procdump-sidecar', 'native-runtime-adapter', 'procdump-process-identity',
];
for (const name of suites) {
  test(`runtime path safety: ${name}`, { timeout: 185000, skip: process.platform !== 'win32' }, () => {
    const script = fileURLToPath(new URL(`test-${name}.ps1`, import.meta.url));
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      encoding: 'utf8', windowsHide: true, timeout: 180000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}\n${result.stdout}\n${result.stderr}`);
    assert.doesNotMatch(result.stdout, /\bFAIL\b/);
  });
}
