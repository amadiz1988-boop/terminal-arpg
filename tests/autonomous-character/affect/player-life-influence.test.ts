import { describe, expect, it } from 'vitest';
import { selectBehavior, buildLegalCandidates } from '../../../game/autonomous-character/behavior-selector';
import { createAffect } from '../../../game/autonomous-character/affect/affect-vector';
import { createNeeds } from '../../../game/autonomous-character/needs';
import { createTraits } from '../../../game/autonomous-character/personality';
import { createCharacterRecord } from '../../../game/autonomous-character/identity';
import { profileForKind } from '../../../game/autonomous-character/permissions';
import { deriveRecentState, createRecentEventLog } from '../../../game/autonomous-character/recent-state';
import { SeededRandom } from '../../../game/autonomous-character/rng';
import { LifeStateStore } from '../../../game/autonomous-character/persistence/store';
import {
  HIGH_LEVEL_ACTIONS,
  type AutonomousCharacterState,
  type HighLevelAction,
  type RelationshipState,
  type WorldOpportunityBaseline,
} from '../../../game/autonomous-character/types';
import { seedCharacter, makeEvent, processEvent, affectOf } from './support/harness';

function makeWorld(): WorldOpportunityBaseline {
  const opportunities = Object.fromEntries(
    HIGH_LEVEL_ACTIONS.map((action) => [action, { availability: 1, value: 50 }]),
  ) as WorldOpportunityBaseline['opportunities'];
  return {
    tick: 0,
    opportunities,
    availablePartners: [],
    helpNeededBy: [],
    questAvailable: true,
    frontierRemaining: 1,
  };
}

function makeCharacter(overrides: Partial<AutonomousCharacterState> = {}): AutonomousCharacterState {
  const counts = Object.fromEntries(HIGH_LEVEL_ACTIONS.map((a) => [a, 0])) as Record<HighLevelAction, number>;
  return {
    identity: createCharacterRecord({
      characterId: 'me',
      characterKind: 'AUTONOMOUS_CHARACTER',
      displayName: 'Me',
    }).identity,
    traits: createTraits({}),
    needs: createNeeds({}),
    goals: { weights: {}, activeGoalIds: [] },
    permissions: profileForKind('AUTONOMOUS_CHARACTER'),
    habits: { counts },
    cooldowns: { readyAtTick: {} },
    recent: deriveRecentState(createRecentEventLog(24), 0),
    ...overrides,
  };
}

describe('AC2A Parts B/E/F/G/H — player life influence and control handoff', () => {
  it('PLAYER_MANUAL_EVENT_UPDATES_LIFE_STATE', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    const before = affectOf(store, 'a').Stress;
    const result = processEvent(store, makeEvent('a', 'DEATH', { controlSource: 'PLAYER_CLIENT' }));
    expect(result.applied).toBe(true);
    expect(result.affect).toBeDefined();
    expect(result.affect!.controlSource).toBe('PLAYER_CLIENT');
    expect(affectOf(store, 'a').Stress).toBeGreaterThan(before);
  });

  it('AUTONOMOUS_EVENT_UPDATES_LIFE_STATE through the same reducer', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    const before = affectOf(store, 'a').Confidence;
    const result = processEvent(store, makeEvent('a', 'QUEST_COMPLETED', { controlSource: 'SERVER_AGENT' }));
    expect(result.applied).toBe(true);
    expect(result.affect).toBeDefined();
    expect(affectOf(store, 'a').Confidence).toBeGreaterThan(before);
  });

  it('control source does not change the psychological delta', () => {
    const playerStore = new LifeStateStore();
    const autoStore = new LifeStateStore();
    seedCharacter(playerStore, 'a');
    seedCharacter(autoStore, 'a');
    const player = processEvent(playerStore, makeEvent('a', 'DEATH', { controlSource: 'PLAYER_CLIENT' }))!;
    const auto = processEvent(autoStore, makeEvent('a', 'DEATH', { controlSource: 'AUTONOMOUS_LIFE' }))!;
    expect(player.affect!.delta).toEqual(auto.affect!.delta);
  });

  it('CONTROL_HANDOFF_PRESERVES_LIFE_STATE', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    processEvent(store, makeEvent('a', 'DEATH', { tick: 1, controlSource: 'PLAYER_CLIENT' }));
    processEvent(store, makeEvent('a', 'DEATH', { tick: 2, controlSource: 'PLAYER_CLIENT' }));
    const afterPlayer = { ...affectOf(store, 'a') };
    // Handoff: Life Director / SERVER_AGENT resumes on the SAME state.
    processEvent(store, makeEvent('a', 'QUEST_COMPLETED', { tick: 3, controlSource: 'SERVER_AGENT' }));
    const afterAgent = affectOf(store, 'a');
    expect(afterAgent).not.toEqual(afterPlayer);
    expect(afterAgent.Stress).toBeGreaterThanOrEqual(0);
    expect(afterAgent.Confidence).toBeGreaterThan(afterPlayer.Confidence);
  });

  it('PLAYER_RECONNECT_PRESERVES_AFFECT', () => {
    const store = new LifeStateStore();
    seedCharacter(store, 'a');
    processEvent(store, makeEvent('a', 'DEATH', { controlSource: 'SERVER_AGENT' }));
    const persisted = store.toJSON();
    const reconnected = LifeStateStore.fromJSON(persisted);
    expect(affectOf(reconnected, 'a')).toEqual(affectOf(store, 'a'));
  });

  it('PLAYER_MANUAL_AUTHORITY_BLOCKED_BY_EMOTION = NO', () => {
    const distressed = makeCharacter({
      affect: createAffect({ Stress: 100, Frustration: 100, Confidence: 0, Mood: 0 }),
    });
    const world = makeWorld();
    const relationships = new Map<string, RelationshipState>();
    const result = selectBehavior({
      character: distressed,
      world,
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false, hardCommand: 'SOLO_FARM' },
      relationships,
      rng: new SeededRandom(1),
    });
    expect(result.action).toBe('SOLO_FARM');
    expect(result.trace.topFactors).toContain('AUTHORITY_OVERRIDE');
    // Affect can never filter candidates out of direct control.
    const neutral = buildLegalCandidates({
      character: makeCharacter(),
      world,
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
      relationships,
      rng: new SeededRandom(1),
    });
    const extreme = buildLegalCandidates({
      character: distressed,
      world,
      safety: { survivalEmergency: false, hpRatio: 1, supplyOk: true, dead: false },
      relationships,
      rng: new SeededRandom(1),
    });
    expect(extreme.map((c) => c.candidate.legal)).toEqual(neutral.map((c) => c.candidate.legal));
  });
});