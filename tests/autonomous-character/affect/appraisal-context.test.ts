import { describe, expect, it } from 'vitest';
import { appraiseEvent } from '../../../game/autonomous-character/affect/appraisal';
import { createAffect } from '../../../game/autonomous-character/affect/affect-vector';
import { createNeeds } from '../../../game/autonomous-character/needs';
import { createTraits } from '../../../game/autonomous-character/personality';
import type { RecentPsychologicalState, RelationshipState } from '../../../game/autonomous-character/types';

const NEUTRAL_RECENT: RecentPsychologicalState = {
  RecentSuccess: 0,
  RecentFailure: 0,
  SocialSatisfaction: 50,
  Frustration: 0,
  Confidence: 50,
};

function relationship(overrides: Partial<RelationshipState['dimensions']>): RelationshipState {
  return {
    fromCharacterId: 'a',
    toCharacterId: 'b',
    dimensions: {
      Familiarity: 0,
      Trust: 0,
      Respect: 0,
      Reliance: 0,
      Affection: 0,
      RomanticInterest: 0,
      Conflict: 0,
      ...overrides,
    },
    sharedHistory: [],
    lastUpdatedTick: 0,
    lastInteractionTick: 0,
  };
}

describe('AC2A Part C — appraisal is context-dependent, not a fixed delta', () => {
  it('SAME_EVENT_DIFFERENT_PERSONALITY_CAN_PRODUCE_DIFFERENT_AFFECT', () => {
    const base = {
      eventType: 'DEATH',
      needs: createNeeds({ Safety: 10 }),
      affect: createAffect(),
      recent: NEUTRAL_RECENT,
      recentDeaths: 0,
      recentSocialNegative: 0,
    };
    const resilient = appraiseEvent({
      ...base,
      traits: createTraits({ RiskTolerance: 85, Adaptability: 80 }),
    });
    const fragile = appraiseEvent({
      ...base,
      traits: createTraits({ RiskTolerance: 15, Adaptability: 20 }),
      needs: createNeeds({ Safety: 90 }),
      recent: { ...NEUTRAL_RECENT, RecentFailure: 90 },
      recentDeaths: 4,
    });
    expect(resilient).toBeDefined();
    expect(fragile).toBeDefined();
    expect(fragile!.delta.Stress).toBeGreaterThan(resilient!.delta.Stress + 5);
    expect(fragile!.delta.Frustration).toBeGreaterThan(resilient!.delta.Frustration + 3);
    expect(fragile!.delta.Confidence).toBeLessThan(resilient!.delta.Confidence - 3);
  });

  it('amplifies a death after multiple recent deaths', () => {
    const base = {
      eventType: 'DEATH',
      traits: createTraits({ RiskTolerance: 50, Adaptability: 50 }),
      needs: createNeeds({ Safety: 50 }),
      affect: createAffect(),
      recent: NEUTRAL_RECENT,
      recentSocialNegative: 0,
    };
    const single = appraiseEvent({ ...base, recentDeaths: 0 })!;
    const repeated = appraiseEvent({ ...base, recentDeaths: 4 })!;
    expect(repeated.delta.Stress).toBeGreaterThan(single.delta.Stress);
    expect(repeated.factors.magnitudeMultiplier).toBeGreaterThan(single.factors.magnitudeMultiplier);
  });

  it('uses relationship context for social events (Part L)', () => {
    const base = {
      eventType: 'INVITE_REJECTED',
      traits: createTraits({ Adaptability: 50 }),
      needs: createNeeds({ Social: 70, Belonging: 70 }),
      affect: createAffect(),
      recent: NEUTRAL_RECENT,
      recentDeaths: 0,
      recentSocialNegative: 0,
    };
    const stranger = appraiseEvent(base)!;
    const trustedFriend = appraiseEvent({
      ...base,
      relationship: relationship({ Familiarity: 90, Trust: 80, Conflict: 70 }),
    })!;
    expect(trustedFriend.delta.Frustration).toBeGreaterThan(stranger.delta.Frustration);
    expect(trustedFriend.delta.SocialSatisfaction).toBeLessThan(stranger.delta.SocialSatisfaction);
  });

  it('does not return one identical delta for every death context', () => {
    const deltas = [
      { RiskTolerance: 90, Adaptability: 90, Safety: 5, deaths: 0 },
      { RiskTolerance: 50, Adaptability: 50, Safety: 50, deaths: 0 },
      { RiskTolerance: 10, Adaptability: 10, Safety: 95, deaths: 3 },
    ].map((c) =>
      appraiseEvent({
        eventType: 'DEATH',
        traits: createTraits({ RiskTolerance: c.RiskTolerance, Adaptability: c.Adaptability }),
        needs: createNeeds({ Safety: c.Safety }),
        affect: createAffect(),
        recent: NEUTRAL_RECENT,
        recentDeaths: c.deaths,
        recentSocialNegative: 0,
      })!.delta.Stress,
    );
    expect(new Set(deltas).size).toBe(3);
  });
});