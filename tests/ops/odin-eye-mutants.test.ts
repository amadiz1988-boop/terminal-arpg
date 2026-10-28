// G8L-211 奧丁之眼 MVP: every in-memory mutant of odin-eye.js must be killed by odin-eye.test.ts.
import { expect, it } from 'vitest';
import { runMutants } from '../../scripts/odin-eye-mutants.mjs';

it('0 surviving mutants, 0 tool errors', async () => {
  const report = await runMutants(4) as { total: number; survived: string[]; toolErrors: string[] };
  expect(report.total).toBeGreaterThan(20);
  expect(report.toolErrors).toEqual([]);
  expect(report.survived).toEqual([]);
}, 300_000);
