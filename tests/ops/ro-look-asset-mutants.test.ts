// G8L-211 L1: every in-memory mutant of the look queries must be killed by ro-look-asset.test.ts.
import { expect, it } from 'vitest';
import { runMutants } from '../../scripts/ro-look-asset-mutants.mjs';

it('0 surviving mutants, 0 tool errors', async () => {
  const report = await runMutants(4) as { total: number; survived: string[]; toolErrors: string[] };
  expect(report.total).toBeGreaterThan(50);
  expect(report.toolErrors).toEqual([]);
  expect(report.survived).toEqual([]);
}, 300_000);
