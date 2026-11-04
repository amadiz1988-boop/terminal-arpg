import {it, expect} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const runner = fileURLToPath(new URL('../../scripts/lib/item-display-check-runner.mjs', import.meta.url));
const run = (scenario: string, mutant?: string) => spawnSync(process.execPath,
  ['--max-old-space-size=1024', runner, scenario, ...(mutant ? [mutant] : [])],
  {encoding: 'utf8', timeout: 120000, windowsHide: true});

it('unknown equipment displays a Chinese id fallback and records the missing name', () => {
  const result = run('missing');
  expect(result.stdout + result.stderr).toContain('PASS item display missing normal');
  expect(result.status, result.stdout + result.stderr).toBe(0);
}, 130000);
