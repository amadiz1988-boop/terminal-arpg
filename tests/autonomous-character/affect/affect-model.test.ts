import { describe, expect, it } from 'vitest';
import { AFFECT_NAMES } from '../../../game/autonomous-character/affect/types';
import { AFFECT_POLICY } from '../../../game/autonomous-character/affect/config';
import {
  addAffectDelta,
  applyAffectElapsed,
  createAffect,
  isBounded,
} from '../../../game/autonomous-character/affect/affect-vector';
import { appraiseEvent } from '../../../game/autonomous-character/affect/appraisal';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import { createNeeds } from '../../../game/autonomous-character/needs';
import { createTraits } from '../../../game/autonomous-character/personality';
import { seedCharacter, makeEvent, processEvent, affectOf } from './support/harness';

const NEUTRAL_RECENT = {
  RecentSuccess: 0,
  RecentFailure: 0,
  SocialSatisfaction: 50,
  Frustration: 0,
  Confidence: 50,
};

describe('AC2A Part A — bounded affect V1 model', () => {
  it('defines exactly the GOV7 V1 dimensions', () => {
    expect(AFFECT_NAMES).toEqual(['Mood', 'Stress', 'Confidence', 'Frustration', 'SocialSatisfaction']);
  });

  it('is bounded to the configured range', () => {
    const pushed = addAffectDelta(createAffect({ Stress: 95 }), { ...createAffect(), Stress: 50 });
    expect(pushed.Stress).toBe(AFFECT_POLICY.max);
    const dropped = addAffectDelta(createAffect({ Stress: 5 }), { ...createAffect(), Stress: -50 });
    expect(dropped.Stress).toBe(AFFECT_POLICY.min);
    expect(isBounded(pushed)).toBe(true);
    expect(isBounded(dropped)).toBe(true);
  });

  it('keeps affect separate from personality and needs', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a', { traits: { RiskTolerance: 80 }, needs: { Safety: 10 }, affect: { Stress: 30 } });
    const traitsBefore = store.getTraits('a');
    const needsBefore = store.getNeeds('a')!.values;
    const result = processEvent(store, makeEvent('a', 'DEATH'));
    expect(result.affect).toBeDefined();
    expect(store.getTraits('a')).toEqual(traitsBefore);
    expect(store.getNeeds('a')!.values).not.toEqual(needsBefore);
    expect(affectOf(store, 'a').Stress).toBeGreaterThan(30);
    // Snapshot keeps affect as its own layer, not merged into needs.
    const snapshot = store.snapshot();
    expect(snapshot.affect).toHaveLength(1);
    expect((needsBefore as Record<string, number>).Stress).toBeUndefined();
  });

  it('is deterministic for identical input', () => {
    const input = {
      eventType: 'DEATH',
      traits: createTraits({ RiskTolerance: 30, Adaptability: 40 }),
      needs: createNeeds({ Safety: 70 }),
      affect: createAffect({ Stress: 40 }),
      recent: NEUTRAL_RECENT,
      recentDeaths: 1,
      recentSocialNegative: 0,
    };
    const first = appraiseEvent(input);
    const second = appraiseEvent(input);
    expect(first?.delta).toEqual(second?.delta);
    expect(first?.factors.magnitudeMultiplier).toBe(second?.factors.magnitudeMultiplier);
  });

  it('is serializable and restart-safe through the AC2 store', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    processEvent(store, makeEvent('a', 'DEATH'));
    const restored = LifeStateStore.fromJSON(store.toJSON());
    expect(affectOf(restored, 'a')).toEqual(affectOf(store, 'a'));
    expect(restored.getAffectHistory('a')).toEqual(store.getAffectHistory('a'));
  });

  it('decays toward baseline and never past it', () => {
    const stressed = createAffect({ Stress: 90 });
    const decayed = applyAffectElapsed(stressed, 96 * 7);
    expect(decayed.Stress).toBeLessThan(90);
    expect(decayed.Stress).toBeGreaterThanOrEqual(AFFECT_POLICY.baseline.Stress);
    const overDecayed = applyAffectElapsed(createAffect({ Stress: 5 }), 96 * 30);
    expect(overDecayed.Stress).toBe(AFFECT_POLICY.baseline.Stress);
  });
});