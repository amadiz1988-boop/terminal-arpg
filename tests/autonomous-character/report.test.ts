import { describe, expect, it } from 'vitest';
import { renderSimulationReport } from '../../game/autonomous-character/sim/run';
import { SIMULATION_POLICY } from '../../game/autonomous-character/config';

describe('Simulation report', () => {
  it('renders a diversity report and acceptance table', () => {
    const report = renderSimulationReport(SIMULATION_POLICY.defaultSeed);
    // eslint-disable-next-line no-console
    console.log(`\n===== AC1 SIMULATION REPORT =====\n${report.text}\n===== END AC1 SIMULATION REPORT =====`);
    expect(report.acceptancePass).toBe(true);
    expect(report.decisionHash).toMatch(/^[0-9a-f]{8}$/);
    expect(report.text).toContain('ACCEPTANCE_PASS = YES');
  });
});
