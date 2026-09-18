import { describe, expect, it } from 'vitest';
import { socialGuardCheck } from '../../game/autonomous-character/behavior-selector';
import { runSimulation } from '../../game/autonomous-character/sim/simulation';
import { SIMULATION_POLICY, SOCIAL_GUARDRAIL_POLICY } from '../../game/autonomous-character/config';
import { selectTarget } from '../../game/autonomous-character/target-selection';
import { createRelationship, relationshipKey, recordInteraction } from '../../game/autonomous-character/relationship';
import { neutralTraits } from '../../game/autonomous-character/personality';
import {
  HIGH_LEVEL_ACTIONS,
  type AutonomousCharacterState,
  type HighLevelAction,
  type RelationshipState,
  type SelectionInput,
  type WorldOpportunityBaseline,
} from '../../game/autonomous-character/types';
import { createPermissionProfile } from '../../game/autonomous-character/permissions';
import { createCharacterRecord } from '../../game/autonomous-character/identity';
import { createNeeds } from '../../game/autonomous-character/needs';
import { createRecentEventLog, deriveRecentState } from '../../game/autonomous-character/recent-state';
import { SeededRandom } from '../../game/autonomous-character/rng';
import { createRelationship as rel } from '../../game/autonomous-character/relationship';

function makeWorld(): WorldOpportunityBaseline {
  return {
    tick: 0,
    opportunities: Object.fromEntries(
      HIGH_LEVEL_ACTIONS.map((action) => [action, { availability: 1, value: 50 }]),
    ) as WorldOpportunityBaseline['opportunities'],
    availablePartners: [],
    helpNeededBy: [],
    questAvailable: true,
    frontierRemaining: 1,
  };
}

function makeInput(socialGuard: AutonomousCharacterState['socialGuard']): SelectionInput {
  const character: AutonomousCharacterState = {
    identity: createCharacterRecord({ characterId: 'me', characterKind: 'AUTONOMOUS_CHARACTER', displayName: 'Me' }).identity,
    traits: neutralTraits(),
    needs: createNeeds({}),
    goals: { weights: {}, activeGoalIds: [] },
    permissions: createPermissionProfile({}),
    habits: { counts: Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number> },
    cooldowns: { readyAtTick: {} },
    socialGuard,
    recent: deriveRecentState(createRecentEventLog(24), 0),
  };
  return {
    character,
    world: makeWorld(),
    safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
    relationships: new Map(),
    rng: new SeededRandom(1),
  };
}

describe('AC1R Review 3 — social spam guardrails', () => {
  it('uses generic invitation limits, never archetype-specific ones', () => {
    expect(SOCIAL_GUARDRAIL_POLICY.invitationActions).toEqual(['SEEK_PARTY', 'JOIN_FRIEND']);
    expect(SOCIAL_GUARDRAIL_POLICY.repeatInviteWithinCooldownAllowed).toBe(false);
    expect(SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay).toBeGreaterThan(0);
    expect(SOCIAL_GUARDRAIL_POLICY.minTicksBetweenInitiations).toBeGreaterThan(0);
  });

  it('blocks further initiations once the daily budget is used', () => {
    const input = makeInput({
      initiationsByDay: { '0': SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay },
      initiationsByTargetByDay: {},
    });
    const check = socialGuardCheck(input, 'SEEK_PARTY', 'bob', 0);
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain('DAILY_BUDGET');
  });

  it('blocks a target once its per-target daily budget is used', () => {
    const input = makeInput({
      initiationsByDay: { '0': 1 },
      initiationsByTargetByDay: { '0:bob': SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerTargetPerDay },
    });
    const check = socialGuardCheck(input, 'JOIN_FRIEND', 'bob', 0);
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain('TARGET_DAILY_BUDGET');
  });

  it('does not apply the budget to non-invitation actions', () => {
    const input = makeInput({
      initiationsByDay: { '0': 99 },
      initiationsByTargetByDay: {},
    });
    expect(socialGuardCheck(input, 'SOCIALIZE', 'bob', 0).allowed).toBe(true);
    expect(socialGuardCheck(input, 'SOLO_FARM', undefined, 0).allowed).toBe(true);
  });

  it('suppresses a target that was interacted with inside the cooldown window', () => {
    const aToB = recordInteraction(createRelationship('me', 'bob'), 100);
    const relationships = new Map<string, RelationshipState>([[relationshipKey('me', 'bob'), aToB]]);
    const result = selectTarget({
      action: 'SOCIALIZE',
      tick: 101,
      traits: neutralTraits(),
      candidates: [
        { characterId: 'bob', availability: 1, proximity: 70, lastInteractionTick: 100 },
        { characterId: 'cara', availability: 1, proximity: 70, lastInteractionTick: -1 },
      ],
      relationships,
      fromCharacterId: 'me',
      interactionCooldownTicks: 18,
    });
    expect(result.targetId).toBe('cara');
  });

  it('holds every archetype to REPEAT_INVITE_WITHIN_COOLDOWN = 0 and the daily budget', () => {
    const result = runSimulation({ seed: SIMULATION_POLICY.defaultSeed });
    for (const character of result.characters) {
      expect(character.metrics.repeatInviteWithinCooldown).toBe(0);
      expect(character.metrics.maxInitiationsInOneDay).toBeLessThanOrEqual(
        SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay,
      );
      for (const count of Object.values(character.metrics.initiationsByTarget)) {
        expect(character.metrics.activeInvitations).toBeGreaterThanOrEqual(count);
      }
      // No character is a runaway inviter.
      expect(character.metrics.activeInvitations).toBeLessThanOrEqual(
        SOCIAL_GUARDRAIL_POLICY.maxInitiationsPerDay * result.gameDays,
      );
    }
    const anySuppression = result.characters.some((c) => c.metrics.suppressedInvites > 0);
    expect(anySuppression).toBe(true);
    void rel;
  });
});
