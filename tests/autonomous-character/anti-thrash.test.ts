import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../game/autonomous-character/sim/simulation';
import { buildDiversityReport } from '../../game/autonomous-character/sim/report';
import { INERTIA_POLICY, SIMULATION_POLICY, TICK_DURATION_MODEL } from '../../game/autonomous-character/config';

describe('AC1R Review 6 — anti-thrash / action duration model', () => {
  const result = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
  const report = buildDiversityReport(result);

  it('documents the tick duration model', () => {
    expect(TICK_DURATION_MODEL.ticksPerDay).toBe(96);
    expect(TICK_DURATION_MODEL.inGameMinutesPerTick).toBe(15);
    expect(TICK_DURATION_MODEL.label).toContain('15 in-game minutes');
  });

  it('keeps switches below the allocated cap AND above a believable tenure', () => {
    for (const character of result.characters) {
      expect(character.metrics.actionSwitchCount).toBeLessThanOrEqual(SIMULATION_POLICY.ticksPerDay);
      // A life direction should last at least minActionTenureTicks.
      const runs = character.metrics.actionRunLengths;
      const median = [...runs].sort((a, b) => a - b)[Math.floor(runs.length * 0.5)];
      const mean = runs.reduce((a, b) => a + b, 0) / runs.length;
      expect(median).toBeGreaterThanOrEqual(INERTIA_POLICY.minActionTenureTicks);
      expect(mean).toBeGreaterThanOrEqual(INERTIA_POLICY.minActionTenureTicks * 0.75);
    }
  });

  it('reports average, median and P95 action duration per character', () => {
    for (const row of report.rows) {
      expect(row.AVG_ACTION_DURATION_TICKS).toBeGreaterThan(0);
      expect(row.MEDIAN_ACTION_DURATION_TICKS).toBeGreaterThanOrEqual(INERTIA_POLICY.minActionTenureTicks);
      expect(row.P95_ACTION_DURATION_TICKS).toBeGreaterThanOrEqual(row.MEDIAN_ACTION_DURATION_TICKS);
      // Median 8+ ticks = 2+ in-game hours of sustained direction.
      expect(row.MEDIAN_ACTION_DURATION_TICKS * TICK_DURATION_MODEL.inGameMinutesPerTick).toBeGreaterThanOrEqual(120);
    }
  });

  it('is not merely under threshold: median action duration is well above 1 tick', () => {
    const allRuns = result.characters.flatMap((c) => c.metrics.actionRunLengths).sort((a, b) => a - b);
    const median = allRuns[Math.floor(allRuns.length * 0.5)];
    expect(median).toBeGreaterThan(4);
  });
});
