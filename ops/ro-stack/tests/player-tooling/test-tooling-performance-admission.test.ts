import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

it('rejects low memory as INVALID without entering VM or Chrome', () => {
  const preload = `
    import os from 'node:os';
    import vm from 'node:vm';
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    os.freemem = () => 4.5 * 2 ** 30 - 1;
    vm.runInContext = () => { throw new Error('UNEXPECTED_VM_EXECUTION'); };
    childProcess.spawn = () => { throw new Error('UNEXPECTED_CHROME_EXECUTION'); };
    syncBuiltinESMExports();
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import',
    `data:text/javascript,${encodeURIComponent(preload)}`,
    path.resolve('scripts/test-player-tooling-performance.mjs')],
  { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  expect(result.error).toBeUndefined();
  expect(result.status).not.toBe(0);
  expect(result.stdout).toBe('');
  expect(result.stderr.trim()).toBe('PERF_LANE_INVALID:LOW_MEMORY');
});
