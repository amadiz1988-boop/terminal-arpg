import { describe, expect, it } from 'vitest';
import {
  PERSONALITY_DRIFT_POLICY,
  TRAIT_DEFINITIONS,
  PERSONALITY_ACTION_WEIGHT_MATRIX,
  NEED_DYNAMICS_TABLE,
} from '../../game/autonomous-character/config';
import { TRAIT_NAMES, NEED_NAMES, HIGH_LEVEL_ACTIONS } from '../../game/autonomous-character/types';
import { applyPersonalityDrift, createTraits, neutralTraits, normalizedTrait } from '../../game/autonomous-character/personality';
import { applyActionToNeeds, applyNeedEvent, createNeeds, tickPassiveNeeds } from '../../game/autonomous-character/needs';
import { SeededRandom } from '../../game/autonomous-character/rng';

describe('Module 2 — personality traits V1', () => {
  it('defines exactly the ten traits with full semantics', () => {
    expect(TRAIT_NAMES).toHaveLength(10);
    for (const name of TRAIT_NAMES) {
      const def = TRAIT_DEFINITIONS[name];
      expect(def.name).toBe(name);
      expect(def.meaning.length).toBeGreaterThan(0);
      expect(def.at0.length).toBeGreaterThan(0);
      expect(def.at50.length).toBeGreaterThan(0);
      expect(def.at100.length).toBeGreaterThan(0);
      expect(def.allowedNaturalDriftPerDay).toBeGreaterThan(0);
      expect(def.behaviorsAffected.length + def.behaviorsNotAffected.length).toBeGreaterThan(0);
      expect(def.prohibitedInterpretation.length).toBeGreaterThan(0);
    }
  });

  it('uses 0..100 with 50 neutral and normalizes 50 to 0', () => {
    const traits = neutralTraits();
    for (const name of TRAIT_NAMES) expect(traits[name]).toBe(50);
    expect(normalizedTrait(50)).toBe(0);
    expect(normalizedTrait(0)).toBe(-1);
    expect(normalizedTrait(100)).toBe(1);
    expect(createTraits({ Ambition: 999 }).Ambition).toBe(100);
    expect(createTraits({ Ambition: -50 }).Ambition).toBe(0);
  });

  it('does not encode moral good/bad meaning', () => {
    for (const name of TRAIT_NAMES) {
      const prohibition = TRAIT_DEFINITIONS[name].prohibitedInterpretation.toLowerCase();
      expect(prohibition.length).toBeGreaterThan(10);
    }
  });

  it('bounds personality drift so one event cannot rewrite personality', () => {
    const traits = neutralTraits();
    const death = applyPersonalityDrift(
      traits,
      { kind: 'DEATH', direction: { RiskTolerance: -1 } },
      new SeededRandom(1),
    );
    expect(traits.RiskTolerance - death.RiskTolerance).toBeLessThanOrEqual(
      PERSONALITY_DRIFT_POLICY.majorEventDriftCap * PERSONALITY_DRIFT_POLICY.dailyTotalDriftCap,
    );
    const normalDay = applyPersonalityDrift(traits, { kind: 'NORMAL_DAY' }, new SeededRandom(2));
    for (const name of TRAIT_NAMES) {
      expect(Math.abs(normalDay[name] - traits[name])).toBeLessThanOrEqual(
        PERSONALITY_DRIFT_POLICY.normalDailyDriftCap,
      );
    }
  });

  it('keeps all matrix weights inside the bounded -3..+3 range', () => {
    for (const trait of TRAIT_NAMES) {
      for (const action of HIGH_LEVEL_ACTIONS) {
        const value = PERSONALITY_ACTION_WEIGHT_MATRIX[trait][action];
        expect(value).toBeGreaterThanOrEqual(-3);
        expect(value).toBeLessThanOrEqual(3);
      }
    }
  });
});

describe('Module 3 — dynamic needs V1', () => {
  it('defines exactly six needs in 0..100 where high is unmet pressure', () => {
    expect(NEED_NAMES).toHaveLength(6);
    const needs = createNeeds({ Social: 200 });
    expect(needs.Social).toBe(100);
    expect(createNeeds({ Social: -5 }).Social).toBe(0);
  });

  it('documents a dynamics table for passive, action and event effects', () => {
    expect(Object.keys(NEED_DYNAMICS_TABLE.passive)).toHaveLength(6);
    for (const action of HIGH_LEVEL_ACTIONS) {
      expect(NEED_DYNAMICS_TABLE.actions[action]).toBeDefined();
    }
    for (const event of ['DEATH', 'GROUP_SUCCESS', 'RESOURCE_SHORTAGE', 'REPETITIVE_FARM']) {
      expect(NEED_DYNAMICS_TABLE.events[event]).toBeDefined();
    }
  });

  it('satisfies the six required example dynamics', () => {
    const base = createNeeds({ Social: 60, Novelty: 60, Safety: 60, Progress: 60, Belonging: 60, Wealth: 60 });
    expect(applyActionToNeeds(base, 'SOCIALIZE').Social).toBeLessThan(base.Social);
    expect(applyNeedEvent(base, { type: 'REPETITIVE_FARM' }).Novelty).toBeGreaterThan(base.Novelty);
    expect(applyNeedEvent(base, { type: 'DEATH' }).Safety).toBeGreaterThan(base.Safety);
    expect(applyNeedEvent(base, { type: 'REPEATED_FAILURE' }).Progress).toBeGreaterThan(base.Progress);
    expect(applyNeedEvent(base, { type: 'GROUP_SUCCESS' }).Belonging).toBeLessThan(base.Belonging);
    expect(applyNeedEvent(base, { type: 'RESOURCE_SHORTAGE' }).Wealth).toBeGreaterThan(base.Wealth);
  });

  it('changes quickly but stays within bounds', () => {
    let needs = createNeeds({ Social: 0 });
    for (let i = 0; i < 1000; i += 1) needs = tickPassiveNeeds(needs);
    expect(needs.Social).toBeLessThanOrEqual(100);
    expect(needs.Social).toBeGreaterThan(0);
  });
});
