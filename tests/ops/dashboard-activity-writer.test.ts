import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The existing Vitest include collects this entry; keep node:test's native ESM
// execution so the same behavior cases also run under registerHooks mutations.
it('runs the activity writer behavior cases through the automatic npm test entry', () => {
  const child = spawnSync(process.execPath, [
    '--max-old-space-size=512', '--test', '--test-timeout=10000',
    'scripts/test-dashboard-activity-writer.mjs',
  ], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  expect(child.error, child.stderr).toBeUndefined();
  expect(child.status, child.stdout + child.stderr).toBe(0);
}, 35000);
