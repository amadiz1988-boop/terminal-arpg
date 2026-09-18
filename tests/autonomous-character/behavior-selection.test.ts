import { describe, expect, it } from 'vitest';
import { selectBehavior } from '../../game/autonomous-character/behavior-selector';
import { selectTarget } from '../../game/autonomous-character/target-selection';
import { cooldownPenalty, scoreCandidate, validateWeightBounds } from '../../game/autonomous-character/scoring';
import { createTraits, neutralTraits } from '../../game/autonomous-character/personality';
import { createNeeds } from '../../game/autonomous-character/needs';
import { profileForKind } from '../../game/autonomous-character/permissions';
import { createRelationship, applyRelationshipEvent, relationshipKey } from '../../game/autonomous-character/relationship';
import { createRecentEventLog, deriveRecentState } from '../../game/autonomous-character/recent-state';
import { createCharacterRecord } from '../../game/autonomous-character/identity';
import { SeededRandom } from '../../game/autonomous-character/rng';
import { assertTraceComplete } from '../../game/autonomous-character/trace';
import {
  HIGH_LEVEL_ACTIONS,
  type AutonomousCharacterState,
  type HighLevelAction,
  type RelationshipState,
  type WorldOpportunityBaseline,
} from '../../game/autonomous-character/types';

function makeWorld(overrides: Partial<Record<HighLevelAction, { availability: number; value: number }>> = {}): WorldOpportunityBaseline {
  const opportunities = Object.fromEntries(
    HIGH_LEVEL_ACTIONS.map((action) => [
      action,
      { availability: 1, value: 50, ...overrides[action] },
    ]),
  ) as WorldOpportunityBaseline['opportunities'];
  return {
    tick: 0,
    opportunities,
    availablePartners: ['partner'],
    helpNeededBy: [],
    questAvailable: true,
    frontierRemaining: 1,
  };
}

function makeCharacter(overrides: Partial<AutonomousCharacterState> = {}): AutonomousCharacterState {
  const counts = Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
  return {
    identity: createCharacterRecord({ characterId: 'me', characterKind: 'AUTONOMOUS_CHARACTER', displayName: 'Me' }).identity,
    traits: neutralTraits(),
    needs: createNeeds({}),
    goals: { weights: {}, activeGoalIds: [] },
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
    habits: { counts },
    cooldowns: { readyAtTick: {} },
    recent: deriveRecentState(createRecentEventLog(24), 0),
    ...overrides,
  };
}

const noRelationships = new Map<string, RelationshipState>();

describe('Module 8 — behavior scoring decomposition', () => {
  it('emits every score component and an additive final score', () => {
    const scored = scoreCandidate({
      traits: neutralTraits(),
      needs: createNeeds({}),
      goals: { weights: {}, activeGoalIds: [] },
      habits: { counts: Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number> },
      cooldowns: { readyAtTick: {} },
      recent: deriveRecentState(createRecentEventLog(24), 0),
      world: makeWorld(),
      action: 'SOLO_FARM',
      currentAction: undefined,
      inertiaBonus: 8,
      tick: 0,
      randomness: 0,
    });
    const keys = Object.keys(scored.contributions);
    expect(keys).toEqual([
      'PersonalityFit', 'NeedPressure', 'RelationshipPull', 'GoalValue', 'WorldOpportunity',
      'Habit', 'CurrentActionInertia', 'RiskCost', 'CooldownPenalty', 'RecentFailurePenalty', 'Randomness',
      'AffectModulation',
    ]);
    const sum = scored.contributions.PersonalityFit +
      scored.contributions.NeedPressure +
      scored.contributions.RelationshipPull +
      scored.contributions.GoalValue +
      scored.contributions.WorldOpportunity +
      scored.contributions.Habit +
      scored.contributions.CurrentActionInertia -
      scored.contributions.RiskCost -
      scored.contributions.CooldownPenalty -
      scored.contributions.RecentFailurePenalty +
      scored.contributions.Randomness +
      scored.contributions.AffectModulation;
    expect(scored.finalScore).toBeCloseTo(sum, 5);
  });

  it('penalizes cooldowns without hiding the action', () => {
    const penalty = cooldownPenalty({ readyAtTick: { SOCIALIZE: 10 } }, 'SOCIALIZE', undefined, 0);
    expect(penalty).toBeGreaterThan(0);
    expect(penalty).toBeLessThanOrEqual(40);
    expect(cooldownPenalty({ readyAtTick: { SOCIALIZE: 10 } }, 'SOCIALIZE', undefined, 20)).toBe(0);
  });

  it('validates all policy weights stay bounded', () => {
    expect(() => validateWeightBounds()).not.toThrow();
  });
});

describe('Module 9/11 — selection, inertia, randomness, safety', () => {
  it('emits a complete explainable trace for every decision', () => {
    const result = selectBehavior({
      character: makeCharacter(),
      world: makeWorld(),
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
      relationships: noRelationships,
      rng: new SeededRandom(7),
    });
    expect(() => assertTraceComplete(result.trace)).not.toThrow();
    expect(result.trace.alternatives.length).toBeLessThanOrEqual(3);
    expect(result.trace.finalScore).toBeGreaterThan(-1e9);
  });

  it('keeps the current activity when nothing clearly beats it (anti-thrash)', () => {
    const character = makeCharacter({ currentAction: 'IDLE_PERSONAL_TIME', currentActionStartedTick: 0 });
    const result = selectBehavior({
      character,
      world: makeWorld(),
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
      relationships: noRelationships,
      rng: new SeededRandom(11),
    });
    expect(result.action).toBe('IDLE_PERSONAL_TIME');
    expect(result.trace.inertiaApplied).toBe(true);
  });

  it('switches when the current activity is impossible', () => {
    const character = makeCharacter({ currentAction: 'IDLE_PERSONAL_TIME', currentActionStartedTick: 0 });
    const result = selectBehavior({
      character,
      world: makeWorld({ IDLE_PERSONAL_TIME: { availability: 0, value: 0 } }),
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
      relationships: noRelationships,
      rng: new SeededRandom(3),
    });
    expect(result.action).not.toBe('IDLE_PERSONAL_TIME');
  });

  it('never selects an illegal or unavailable action', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const result = selectBehavior({
        character: makeCharacter(),
        world: makeWorld({ EXPLORE: { availability: 0, value: 0 } }),
        safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
        relationships: noRelationships,
        rng: new SeededRandom(seed),
      });
      expect(result.action).not.toBe('EXPLORE');
      expect(HIGH_LEVEL_ACTIONS).toContain(result.action);
    }
  });

  it('respects survival authority: personality can never override safety', () => {
    const reckless = makeCharacter({
      traits: createTraits({ RiskTolerance: 100, Ambition: 100, Initiative: 100, Independence: 100 }),
      currentAction: 'SOLO_FARM',
      currentActionStartedTick: 0,
    });
    const result = selectBehavior({
      character: reckless,
      world: makeWorld(),
      safety: { survivalEmergency: true, hpRatio: 0.1, supplyOk: true, dead: false },
      relationships: noRelationships,
      rng: new SeededRandom(1),
    });
    expect(['RETURN_TOWN', 'IDLE_PERSONAL_TIME']).toContain(result.action);
    expect(result.trace.authorityNotes.some((n) => n === 'AUTHORITY:SAFETY_SURVIVAL_AUTHORITY')).toBe(true);
  });

  it('blocks active actions while dead', () => {
    const character = makeCharacter({ currentAction: 'SOLO_FARM', currentActionStartedTick: 0 });
    const result = selectBehavior({
      character,
      world: makeWorld(),
      safety: { survivalEmergency: false, hpRatio: 0.1, supplyOk: true, dead: true },
      relationships: noRelationships,
      rng: new SeededRandom(5),
    });
    expect(['RETURN_TOWN', 'IDLE_PERSONAL_TIME']).toContain(result.action);
  });

  it('honors a hard player/operator command', () => {
    const result = selectBehavior({
      character: makeCharacter(),
      world: makeWorld(),
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false, hardCommand: 'RETURN_TOWN' },
      relationships: noRelationships,
      rng: new SeededRandom(9),
    });
    expect(result.action).toBe('RETURN_TOWN');
  });
});

describe('Target selection — separate from behavior selection', () => {
  it('selects the more trusted target using multidimensional relationships', () => {
    let aToB = createRelationship('me', 'trusted');
    aToB = applyRelationshipEvent(aToB, {
      eventId: 'e1', fromCharacterId: 'me', toCharacterId: 'trusted', eventType: 'RESCUED_BY', inGameDay: 0, tick: 1,
    }).next;
    let aToC = createRelationship('me', 'stranger');
    aToC = applyRelationshipEvent(aToC, {
      eventId: 'e2', fromCharacterId: 'me', toCharacterId: 'stranger', eventType: 'CONFLICT_EVENT', inGameDay: 0, tick: 1,
    }).next;
    const relationships = new Map<string, RelationshipState>([
      [relationshipKey('me', 'trusted'), aToB],
      [relationshipKey('me', 'stranger'), aToC],
    ]);
    const result = selectTarget({
      action: 'SOCIALIZE',
      tick: 10,
      traits: neutralTraits(),
      candidates: [
        { characterId: 'trusted', availability: 1, proximity: 70 },
        { characterId: 'stranger', availability: 1, proximity: 70 },
      ],
      relationships,
      fromCharacterId: 'me',
      interactionCooldownTicks: 18,
    });
    expect(result.targetId).toBe('trusted');
    expect(result.ranked[0].contributions.RelationshipPull).toBeGreaterThan(result.ranked[1].contributions.RelationshipPull);
  });
});
