import {it, expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

it('F018 live SSE presence behavioral contract', () => {
  const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--test', '--test-timeout=15000',
    fileURLToPath(new URL('../../scripts/test-f018-presence.mjs', import.meta.url)),
    fileURLToPath(new URL('../../scripts/test-f018-presence-mutations.mjs', import.meta.url))],
  {encoding: 'utf8', timeout: 70000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
  expect(child.error).toBeUndefined();
  expect(child.status, child.stdout + child.stderr).toBe(0);
}, 75000);
