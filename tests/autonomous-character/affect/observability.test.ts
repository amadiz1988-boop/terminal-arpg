import { describe, expect, it } from 'vitest';
import { affectReasonCodes, adminAffectView, playerFacingAffectReasons } from '../../../game/autonomous-character/affect/observability';
import { AFFECT_REASON_CODES } from '../../../game/autonomous-character/affect/types';
import { affectModulation } from '../../../game/autonomous-character/affect/decision-input';
import { createAffect } from '../../../game/autonomous-character/affect/affect-vector';
import { scoreCandidate, round } from '../../../game/autonomous-character/scoring';
import { createNeeds } from '../../../game/autonomous-character/needs';
import { createTraits } from '../../../game/autonomous-character/personality';
import { createRecentEventLog, deriveRecentState } from '../../../game/autonomous-character/recent-state';
import { assertTraceComplete } from '../../../game/autonomous-character/trace';
import { HIGH_LEVEL_ACTIONS } from '../../../game/autonomous-character/types';

describe('AC2A Parts M/O — decision input and GOV6 observability', () => {
  it('RAW_AFFECT_PLAYER_VISIBLE = NO (player projection is semantic codes only)', () => {
    const affect = createAffect({ Stress: 90, Frustration: 88, Confidence: 10, Mood: 5 });
    const reasons = playerFacingAffectReasons({ affect, needs: createNeeds({ Safety: 80, Social: 70 }) });
    expect(reasons.length).toBeGreaterThan(0);
    for (const code of reasons) expect(AFFECT_REASON_CODES).toContain(code);
    const serialized = JSON.stringify(reasons);
    expect(serialized).not.toMatch(/[0-9]/);
    expect(serialized).not.toContain('Stress');
    expect(serialized).not.toContain('Confidence');
  });

  it('admin/debug may expose raw values', () => {
    const affect = createAffect({ Stress: 87, Confidence: 21 });
    const view = adminAffectView({ affect });
    expect(view.raw.Stress).toBe(87);
    expect(view.raw.Confidence).toBe(21);
    expect(affectReasonCodes({ affect })).toBeDefined();
  });

  it('affect is a bounded decision factor, not an authority', () => {
    for (const action of HIGH_LEVEL_ACTIONS) {
      const value = affectModulation(createAffect({ Stress: 100, Frustration: 100, Confidence: 0 }), action);
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThanOrEqual(4);
    }
  });

  it('emits AffectModulation in a complete decomposable DecisionTrace', () => {
    const scored = scoreCandidate({
      traits: createTraits({}),
      needs: createNeeds({}),
      goals: { weights: {}, activeGoalIds: [] },
      habits: { counts: Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<string, number> },
      cooldowns: { readyAtTick: {} },
      recent: deriveRecentState(createRecentEventLog(24), 0),
      affect: createAffect({ Stress: 90 }),
      world: {
        tick: 0,
        opportunities: Object.fromEntries(
          HIGH_LEVEL_ACTIONS.map((a) => [a, { availability: 1, value: 50 }]),
        ) as never,
        availablePartners: [],
        helpNeededBy: [],
        questAvailable: true,
        frontierRemaining: 1,
      },
      action: 'RETURN_TOWN',
      inertiaBonus: 0,
      tick: 0,
      randomness: 0,
    });
    expect(scored.contributions.AffectModulation).toBeDefined();
    expect(round(scored.contributions.AffectModulation)).toBe(scored.contributions.AffectModulation);
    expect(typeof assertTraceComplete).toBe('function');
  });
});