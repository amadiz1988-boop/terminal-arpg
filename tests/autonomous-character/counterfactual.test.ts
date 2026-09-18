import { describe, expect, it } from 'vitest';
import { scoreCandidate } from '../../game/autonomous-character/scoring';
import { selectBehavior } from '../../game/autonomous-character/behavior-selector';
import { createTraits, neutralTraits } from '../../game/autonomous-character/personality';
import { createNeeds } from '../../game/autonomous-character/needs';
import { profileForKind } from '../../game/autonomous-character/permissions';
import { createCharacterRecord } from '../../game/autonomous-character/identity';
import { createRecentEventLog, deriveRecentState } from '../../game/autonomous-character/recent-state';
import { SeededRandom } from '../../game/autonomous-character/rng';
import {
  HIGH_LEVEL_ACTIONS,
  type AutonomousCharacterState,
  type HighLevelAction,
  type NeedVector,
  type RelationshipState,
  type TraitVector,
  type WorldOpportunityBaseline,
} from '../../game/autonomous-character/types';

function world(frontier = 1): WorldOpportunityBaseline {
  return {
    tick: 0,
    opportunities: Object.fromEntries(
      HIGH_LEVEL_ACTIONS.map((action) => [action, { availability: 1, value: 50 }]),
    ) as WorldOpportunityBaseline['opportunities'],
    availablePartners: [],
    helpNeededBy: [],
    questAvailable: true,
    frontierRemaining: frontier,
  };
}

function rank(traits: Partial<TraitVector>, needs: Partial<NeedVector>, goals: Partial<Record<HighLevelAction, number>>): { action: HighLevelAction; score: number }[] {
  const counts = Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
  return HIGH_LEVEL_ACTIONS.map((action) => ({
    action,
    score: scoreCandidate({
      traits: createTraits(traits),
      needs: createNeeds(needs),
      goals: { weights: goals, activeGoalIds: [] },
      habits: { counts },
      cooldowns: { readyAtTick: {} },
      recent: deriveRecentState(createRecentEventLog(24), 0),
      world: world(),
      action,
      currentAction: undefined,
      inertiaBonus: 0,
      tick: 0,
      randomness: 0,
    }).finalScore,
  })).sort((a, b) => b.score - a.score);
}

function makeCharacter(needs: Partial<NeedVector>, traits: Partial<TraitVector> = {}): AutonomousCharacterState {
  const counts = Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
  return {
    identity: createCharacterRecord({ characterId: 'me', characterKind: 'AUTONOMOUS_CHARACTER', displayName: 'Me' }).identity,
    traits: createTraits({ Sociability: 85, ...traits }),
    needs: createNeeds(needs),
    goals: { weights: {}, activeGoalIds: [] },
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
    habits: { counts },
    cooldowns: { readyAtTick: {} },
    recent: deriveRecentState(createRecentEventLog(24), 0),
  };
}

const noRelationships = new Map<string, RelationshipState>();

describe('AC1R Review 4 — counterfactual behavior tests', () => {
  it('SOLO_FARM is genuinely competitive for independent/disciplined traits', () => {
    const ranked = rank(
      { Independence: 95, Discipline: 85, Sociability: 10, RiskTolerance: 60, Ambition: 70, Initiative: 70 },
      { Safety: 10, Social: 5, Progress: 70, Wealth: 60, Novelty: 5, Belonging: 5 },
      { SOLO_FARM: 1 },
    );
    expect(ranked[0].action).toBe('SOLO_FARM');
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score + 5);
  });

  it('EXPLORE becomes dominant under high Novelty and Curiosity', () => {
    const ranked = rank(
      { Curiosity: 98, RiskTolerance: 85, Independence: 70, Sociability: 20, Discipline: 40 },
      { Safety: 5, Social: 5, Progress: 20, Wealth: 5, Novelty: 95, Belonging: 5 },
      { EXPLORE: 1 },
    );
    expect(ranked[0].action).toBe('EXPLORE');
  });

  it('RETURN_TOWN wins under a legitimate Safety condition', () => {
    const ranked = rank(
      { RiskTolerance: 20, Discipline: 50 },
      { Safety: 95, Social: 20, Progress: 20, Wealth: 20, Novelty: 20, Belonging: 20 },
      {},
    );
    expect(ranked[0].action).toBe('RETURN_TOWN');
  });

  it('IDLE_PERSONAL_TIME is reachable for low-drive, low-need characters', () => {
    const ranked = rank(
      { Ambition: 5, Initiative: 5, Discipline: 20, RiskTolerance: 20, Sociability: 40 },
      { Safety: 5, Social: 5, Progress: 5, Wealth: 5, Novelty: 5, Belonging: 5 },
      { IDLE_PERSONAL_TIME: 1 },
    );
    expect(ranked[0].action).toBe('IDLE_PERSONAL_TIME');
  });

  it('EARN_MONEY responds to WealthNeed', () => {
    const low = rank({ Ambition: 70, Discipline: 60 }, { Safety: 20, Social: 20, Progress: 30, Wealth: 5, Novelty: 20, Belonging: 20 }, {});
    const high = rank({ Ambition: 70, Discipline: 60 }, { Safety: 20, Social: 20, Progress: 30, Wealth: 95, Novelty: 20, Belonging: 20 }, {});
    const earnLow = low.find((r) => r.action === 'EARN_MONEY')!;
    const earnHigh = high.find((r) => r.action === 'EARN_MONEY')!;
    expect(earnHigh.score).toBeGreaterThan(earnLow.score);
    expect(high[0].action).toBe('EARN_MONEY');
  });

  it('same state, SocialNeed high -> low changes the behavior distribution predictably', () => {
    const worldBaseline: WorldOpportunityBaseline = {
      ...world(),
      availablePartners: ['a', 'b', 'c', 'd'],
      candidatePartners: { me: ['a', 'b', 'c', 'd'] },
    };
    const high = { Social: 95, Belonging: 75, Safety: 10, Progress: 10, Wealth: 10, Novelty: 10 };
    const low = { Social: 5, Belonging: 5, Safety: 10, Progress: 10, Wealth: 10, Novelty: 10 };
    const socialActions: HighLevelAction[] = ['SEEK_PARTY', 'JOIN_FRIEND', 'SOCIALIZE', 'HELP_NEARBY'];

    const run = (needs: Partial<NeedVector>) => {
      let social = 0;
      let total = 0;
      for (let seed = 0; seed < 200; seed += 1) {
        const result = selectBehavior({
          character: makeCharacter(needs),
          world: worldBaseline,
          safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
          relationships: noRelationships,
          rng: new SeededRandom(seed),
        });
        total += 1;
        if (socialActions.includes(result.action)) social += 1;
      }
      return social / total;
    };

    const highRate = run(high);
    const lowRate = run(low);
    expect(highRate).toBeGreaterThan(lowRate);
    // Predictable direction, not just noise: the drop should be substantial.
    expect(highRate - lowRate).toBeGreaterThan(0.2);
    void neutralTraits();
  });
});
