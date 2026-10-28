// W-LOOK L0 mutation runner is part of the existing Vitest entry, not a manual-only check.
import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

it('W-LOOK projection and drawing mutations have no survivors or tool errors', () => {
  const result = spawnSync(process.execPath, ['scripts/w-look-mutants.mjs'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8', windowsHide: true,
  });
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const report = JSON.parse(result.stdout.trim().split('\n').at(-1)!);
  expect(report.total).toBe(17);
  expect(report.killed).toBe(17);
  expect(report.survived).toEqual([]);
}, 60_000);
