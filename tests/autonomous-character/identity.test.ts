import { describe, expect, it } from 'vitest';
import {
  ADMIN_IDENTITY_FILTER,
  ADMIN_IDENTITY_FILTER_ORDER,
  CHARACTER_KINDS,
  applyRuntimeTransition,
  createCharacterRecord,
  isValidKindControllerPair,
  matchesAdminFilter,
} from '../../game/autonomous-character/identity';
import type { ControlOwner, RuntimeState } from '../../game/autonomous-character/types';

describe('Module 1 — character identity', () => {
  it('defines exactly the three durable character kinds', () => {
    expect(CHARACTER_KINDS).toEqual(['HUMAN_PLAYER', 'AUTONOMOUS_CHARACTER', 'TEST_CHARACTER']);
  });

  it('records the admin UI filter and its order', () => {
    expect(ADMIN_IDENTITY_FILTER).toEqual({
      all: '全部', humanPlayer: '真人玩家', autonomousCharacter: '自主角色', testCharacter: '測試角色',
    });
    expect(ADMIN_IDENTITY_FILTER_ORDER).toEqual(CHARACTER_KINDS);
  });

  it('does not derive CharacterKind from the controller', () => {
    // Every valid combination keeps an independent kind + controller.
    const combos: Array<[string, ControlOwner]> = [
      ['HUMAN_PLAYER', 'PLAYER_CLIENT'],
      ['HUMAN_PLAYER', 'SERVER_AGENT'],
      ['AUTONOMOUS_CHARACTER', 'SERVER_AGENT'],
      ['TEST_CHARACTER', 'SERVER_AGENT'],
    ];
    for (const [kind, owner] of combos) {
      expect(isValidKindControllerPair(kind as never, owner)).toBe(true);
    }
    // A server agent can control a human player, so identity is not inferable.
    expect(isValidKindControllerPair('HUMAN_PLAYER', 'SERVER_AGENT')).toBe(true);
  });

  it('keeps kind durable across login/logout, death, claim/release, restart', () => {
    let record = createCharacterRecord({
      characterId: 'c1', characterKind: 'HUMAN_PLAYER', displayName: 'Alice',
    });
    const transitions: Array<Partial<{ controlOwner: ControlOwner; runtimeState: RuntimeState; automationEnabled: boolean }>> = [
      { controlOwner: 'PLAYER_CLIENT', runtimeState: 'ONLINE' },
      { controlOwner: 'NONE', runtimeState: 'OFFLINE' },
      { controlOwner: 'SERVER_AGENT', runtimeState: 'ACTIVE' },
      { runtimeState: 'DEAD' },
      { controlOwner: 'NONE', runtimeState: 'RESTARTING' },
      { controlOwner: 'SERVER_AGENT', runtimeState: 'ONLINE', automationEnabled: true },
    ];
    for (const change of transitions) {
      record = applyRuntimeTransition(record, change);
      expect(record.identity.characterKind).toBe('HUMAN_PLAYER');
      expect(record.identity.characterId).toBe('c1');
    }
    expect(record.runtime.lastRevision).toBe(transitions.length);
  });

  it('filters by admin identity groups', () => {
    const human = createCharacterRecord({ characterId: 'h', characterKind: 'HUMAN_PLAYER', displayName: 'H' });
    const auto = createCharacterRecord({ characterId: 'a', characterKind: 'AUTONOMOUS_CHARACTER', displayName: 'A' });
    expect(matchesAdminFilter(human, 'ALL')).toBe(true);
    expect(matchesAdminFilter(human, 'AUTONOMOUS_CHARACTER')).toBe(false);
    expect(matchesAdminFilter(auto, 'AUTONOMOUS_CHARACTER')).toBe(true);
  });
});
