import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('lists only the owned browser tree and survives non-UTF-8 console code pages in the real Windows inventory', () => {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=60000',
    fileURLToPath(new URL('./chrome-process-inventory-cases.mjs', import.meta.url))],
  { encoding: 'utf8', windowsHide: true, timeout: 180000 });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain('pass 8');
}, 190000);
