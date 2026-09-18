import { describe, expect, it } from 'vitest';
import { decisionSequenceHash, runSimulation } from '../../game/autonomous-character/sim/simulation';
import { SIMULATION_POLICY } from '../../game/autonomous-character/config';

describe('Reproducibility — same state + seed => byte-equivalent decision sequence', () => {
  it('reproduces the exact decision sequence for the canonical seed', () => {
    const first = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
    const second = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
    expect(decisionSequenceHash(second.decisionSequence)).toBe(
      decisionSequenceHash(first.decisionSequence),
    );
    expect(second.decisionSequence).toEqual(first.decisionSequence);
  });

  it('produces a different decision sequence for a different seed', () => {
    const a = runSimulation({ seed: 1 });
    const b = runSimulation({ seed: 2 });
    expect(decisionSequenceHash(a.decisionSequence)).not.toBe(
      decisionSequenceHash(b.decisionSequence),
    );
  });
});
