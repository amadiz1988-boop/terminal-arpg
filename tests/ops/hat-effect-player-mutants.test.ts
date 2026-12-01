// G8L-211 W1: every in-memory mutant of the hat-effect player (anitype, delta, maxKey loop, blank reset, D3DBLEND, layout)
// must be killed by the structural comparison with roBrowserLegacy's StrEffect.
import { expect, it } from 'vitest';
import { runMutants } from '../../scripts/hat-effect-player-mutants.mjs';

it('0 surviving mutants, 0 tool errors', async () => {
  const report = await runMutants(4) as { total: number; survived: string[]; toolErrors: string[] };
  expect(report.total).toBeGreaterThan(20);
  expect(report.toolErrors).toEqual([]);
  expect(report.survived).toEqual([]);
}, 300_000);
