import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('keeps creation-time and root checks in the real Windows handle-based reaper', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=25000',
    fileURLToPath(new URL('./chrome-process-identity-cases.mjs', import.meta.url))],
  { encoding: 'utf8', windowsHide: true, timeout: 55000 });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('pass 2');
}, 60000);
