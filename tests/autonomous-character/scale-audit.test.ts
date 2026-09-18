import { describe, expect, it } from 'vitest';
import {
  dominanceAudit,
  goalValue,
  maxTheoreticalContributionByComponent,
} from '../../game/autonomous-character/scoring';
import {
  GOAL_WEIGHT_MAX,
  SCORE_COMPONENT_DECLARED_MAX_ABS,
  SCORE_COMPONENT_MAX_SHARE,
  SCORE_SCALES,
} from '../../game/autonomous-character/config';

describe('AC1R Review 2 — score scale audit', () => {
  const bounds = maxTheoreticalContributionByComponent();

  it('produces MAX_THEORETICAL_CONTRIBUTION_BY_COMPONENT for every component', () => {
    expect(bounds.map((b) => b.component).sort()).toEqual(
      [
        'AffectModulation',
        'CooldownPenalty', 'CurrentActionInertia', 'GoalValue', 'Habit', 'NeedPressure',
        'PersonalityFit', 'Randomness', 'RecentFailurePenalty', 'RelationshipPull',
        'RiskCost', 'WorldOpportunity',
      ].sort(),
    );
    for (const bound of bounds) {
      expect(Number.isFinite(bound.computedMaxAbs)).toBe(true);
      expect(bound.computedMaxAbs).toBeGreaterThan(0);
    }
  });

  it('keeps every computed ceiling within its declared bound', () => {
    for (const bound of bounds) {
      expect(bound.withinDeclared, `${bound.component} ${bound.computedMaxAbs} > ${bound.declaredMaxAbs}`).toBe(true);
      expect(bound.computedMaxAbs).toBeLessThanOrEqual(SCORE_COMPONENT_DECLARED_MAX_ABS[bound.component]);
    }
  });

  it('does not let any single positive component dominate the score', () => {
    const audit = dominanceAudit();
    expect(audit.withinShareLimit, `${audit.largestComponent} share=${audit.largestShare}`).toBe(true);
    expect(audit.largestShare).toBeLessThanOrEqual(SCORE_COMPONENT_MAX_SHARE);
  });

  it('bounds GoalValue so an oversized goal weight cannot dominate', () => {
    const capped = goalValue({ weights: { SOLO_FARM: 9999 }, activeGoalIds: [] }, 'SOLO_FARM');
    expect(capped).toBe(GOAL_WEIGHT_MAX * SCORE_SCALES.goalValue);
    const negative = goalValue({ weights: { SOLO_FARM: -9999 }, activeGoalIds: [] }, 'SOLO_FARM');
    expect(negative).toBe(-GOAL_WEIGHT_MAX * SCORE_SCALES.goalValue);
  });

  it('keeps the two intrinsic drivers the largest but comparable', () => {
    const byName = Object.fromEntries(bounds.map((b) => [b.component, b.computedMaxAbs]));
    expect(byName.PersonalityFit).toBe(54);
    expect(byName.NeedPressure).toBe(54);
    expect(byName.GoalValue).toBe(24);
    expect(byName.WorldOpportunity).toBe(12);
    // Goal/world signals must be large enough to actually steer behavior.
    expect(byName.GoalValue).toBeGreaterThanOrEqual(byName.NeedPressure * 0.25);
  });
});
