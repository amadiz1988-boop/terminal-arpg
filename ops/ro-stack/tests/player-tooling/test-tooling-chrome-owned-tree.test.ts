import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('verifies bounded, profile-owned Windows tree recovery under OS failures', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=60000',
    fileURLToPath(new URL('./chrome-owned-tree-cases.mjs', import.meta.url))],
  { encoding: 'utf8', windowsHide: true, timeout: 90000 });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 100000);
