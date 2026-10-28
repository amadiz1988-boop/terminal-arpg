import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('verifies Chrome exit, endpoint publication and bounded profile cleanup through the native lifecycle cases', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=10000',
    fileURLToPath(new URL('./chrome-cleanup-cases.mjs', import.meta.url))],
  { encoding: 'utf8', windowsHide: true, timeout: 12000 });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('pass 13');
}, 15000);
