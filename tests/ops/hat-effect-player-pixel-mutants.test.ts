// G8L-211 W1: every pixel mutant of the hat-effect player (pure black discard, additive and normal blend factors,
// premultiplied canvas, shader angle) must break the `unsaturated` pixel bound against roBrowserLegacy's StrEffect,
// while the unmutated module (control) stays within it.
import { expect, it } from 'vitest';
import { runPixelMutants } from '../../scripts/hat-effect-player-mutants.mjs';

it('0 surviving pixel mutants, control within bound, 0 tool errors', async () => {
  const report = await runPixelMutants() as { total: number; control: { killed: boolean }; survived: string[]; toolErrors: string[] };
  expect(report.toolErrors).toEqual([]);
  expect(report.control.killed).toBe(false);
  expect(report.total).toBe(6);
  expect(report.survived).toEqual([]);
}, 240_000);
