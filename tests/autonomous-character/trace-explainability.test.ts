import { describe, expect, it } from 'vitest';
import { runSimulation } from '../../game/autonomous-character/sim/simulation';
import { SIMULATION_POLICY } from '../../game/autonomous-character/config';
import { assertTraceComplete, formatTrace } from '../../game/autonomous-character/trace';
import { ARCHETYPE_FIXTURES } from '../../game/autonomous-character/fixtures/archetypes';
import { TARGETED_ACTIONS } from '../../game/autonomous-character/types';

describe('AC1R Review 10 — decision trace explainability', () => {
  const result = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
  const traceById = new Map(result.characters.map((c) => [c.id, result.traces.filter((t) => t.characterId === c.id)]));

  it('answers WHY_THIS_ACTION, WHY_NOT_ALTERNATIVE and WHAT_CHANGED for every archetype', () => {
    for (const fixture of ARCHETYPE_FIXTURES) {
      const traces = traceById.get(fixture.id) ?? [];
      expect(traces.length, fixture.id).toBeGreaterThan(0);
      for (const record of traces.slice(0, 120)) {
        expect(() => assertTraceComplete(record.trace)).not.toThrow();
        expect(record.trace.whyThisAction.length).toBeGreaterThan(0);
        expect(record.trace.sinceLastDecision.length).toBeGreaterThan(0);
        // Non-authority decisions must explain the runner-up gap.
        const override = record.trace.topFactors.includes('AUTHORITY_OVERRIDE');
        if (!override) {
          expect(record.trace.whyNotAlternatives.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('answers WHY_THIS_TARGET for targeted decisions', () => {
    let targeted = 0;
    for (const record of result.traces) {
      if (!TARGETED_ACTIONS.includes(record.trace.action)) continue;
      if (record.trace.topFactors.includes('AUTHORITY_OVERRIDE')) continue;
      if (!record.trace.targetId) continue;
      targeted += 1;
      expect(record.trace.whyThisTarget.length).toBeGreaterThan(0);
      expect(record.trace.whyThisTarget[0]).toContain('TARGET=');
      expect(record.trace.whyThisTarget.some((entry) => entry.startsWith('RelationshipPull=') || entry.startsWith('Proximity=') || entry.startsWith('ActionBonus=') || entry.startsWith('LoyaltyBonus=') || entry.startsWith('CuriosityBonus=') || entry.startsWith('Availability=') || entry.startsWith('CooldownPenalty='))).toBe(true);
    }
    expect(targeted).toBeGreaterThan(0);
  });

  it('describes real factor contributions, with no invented prose', () => {
    for (const record of result.traces.slice(0, 50)) {
      for (const entry of [...record.trace.whyThisAction, ...record.trace.whyNotAlternatives]) {
        expect(entry).toMatch(/[A-Za-z].*=/);
        expect(entry).not.toContain('NaN');
      }
    }
    const summary = formatTrace(result.traces[0].trace);
    expect(summary).toContain('WHY_THIS_ACTION');
    expect(summary).toContain('WHY_NOT_ALTERNATIVE');
    expect(summary).toContain('WHAT_CHANGED_SINCE_LAST_DECISION');
  });
});
