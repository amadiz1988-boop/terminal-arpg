import { describe, expect, it } from 'vitest';
import {
  AUTONOMY_LEVEL_ALLOWED_ACTIONS,
  HUMAN_AUTONOMY_LEVEL_MEANING,
  HUMAN_AUTONOMY_LEVEL_ORDER,
  actionAllowedAtAutonomyLevel,
  clampToAutonomyLevel,
  createHumanAutonomyGrant,
  humanMayUseServerAgentExecution,
  lifeDirectorAuthority,
} from '../../game/autonomous-character/autonomy';
import type { LifeDirectorAuthorityContext } from '../../game/autonomous-character/autonomy';
import { HIGH_LEVEL_ACTIONS, type CharacterKind } from '../../game/autonomous-character/types';

const disconnected: LifeDirectorAuthorityContext = {
  runtime: { controlOwner: 'NONE', runtimeState: 'OFFLINE' },
  playerConnected: false,
};

describe('AC1R Review 1 — human autonomy authority model', () => {
  it('defines LEVEL 0..3 explicitly and in order', () => {
    expect(HUMAN_AUTONOMY_LEVEL_ORDER).toEqual([
      'LEVEL_0_MANUAL',
      'LEVEL_1_SAFETY_ASSIST',
      'LEVEL_2_FARM_AUTONOMY',
      'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
    ]);
    for (const level of HUMAN_AUTONOMY_LEVEL_ORDER) {
      expect(HUMAN_AUTONOMY_LEVEL_MEANING[level].length).toBeGreaterThan(0);
    }
  });

  it('LEVEL 0 MANUAL grants no Life Director authority at all', () => {
    expect(AUTONOMY_LEVEL_ALLOWED_ACTIONS.LEVEL_0_MANUAL).toHaveLength(0);
    for (const action of HIGH_LEVEL_ACTIONS) {
      expect(actionAllowedAtAutonomyLevel('LEVEL_0_MANUAL', action)).toBe(false);
    }
  });

  it('LEVEL 2 FARM_AUTONOMY cannot select social or life-direction actions', () => {
    expect(actionAllowedAtAutonomyLevel('LEVEL_2_FARM_AUTONOMY', 'SOLO_FARM')).toBe(true);
    expect(actionAllowedAtAutonomyLevel('LEVEL_2_FARM_AUTONOMY', 'EARN_MONEY')).toBe(true);
    expect(actionAllowedAtAutonomyLevel('LEVEL_2_FARM_AUTONOMY', 'SEEK_PARTY')).toBe(false);
    expect(actionAllowedAtAutonomyLevel('LEVEL_2_FARM_AUTONOMY', 'SOCIALIZE')).toBe(false);
    expect(actionAllowedAtAutonomyLevel('LEVEL_2_FARM_AUTONOMY', 'QUEST')).toBe(false);
  });

  it('LEVEL 3 OFFLINE_LIFE_AUTONOMY allows the full action set only with opt-in', () => {
    const granted = createHumanAutonomyGrant({
      characterId: 'h1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: true,
    });
    expect(granted.level).toBe('LEVEL_3_OFFLINE_LIFE_AUTONOMY');
    expect(granted.offlineLifeOptIn).toBe(true);
    expect(AUTONOMY_LEVEL_ALLOWED_ACTIONS.LEVEL_3_OFFLINE_LIFE_AUTONOMY).toEqual([...HIGH_LEVEL_ACTIONS]);
  });

  it('downgrades LEVEL 3 without opt-in instead of silently granting it', () => {
    const grant = createHumanAutonomyGrant({
      characterId: 'h1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: false,
    });
    expect(grant.level).toBe('LEVEL_2_FARM_AUTONOMY');
    expect(grant.offlineLifeOptIn).toBe(false);
  });

  it('a human is never automated merely because they disconnected', () => {
    // Farm autonomy while offline: still no Life Director authority.
    const farmGrant = createHumanAutonomyGrant({
      characterId: 'h1',
      level: 'LEVEL_2_FARM_AUTONOMY',
      grantedBy: 'PLAYER',
    });
    const authority = lifeDirectorAuthority('HUMAN_PLAYER', farmGrant, disconnected);
    expect(authority.allowed).toBe(false);
    expect(authority.reason).toContain('NO_LIFE_DIRECTOR');
  });

  it('human Life Director authority exists only with an explicit offline-life grant', () => {
    const grant = createHumanAutonomyGrant({
      characterId: 'h1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: true,
    });
    const offline = lifeDirectorAuthority('HUMAN_PLAYER', grant, disconnected);
    expect(offline.allowed).toBe(true);
    expect(offline.reason).toBe('HUMAN_GRANTED_OFFLINE_LIFE_AUTONOMY');
  });

  it('player manual control always overrides the Life Director', () => {
    const grant = createHumanAutonomyGrant({
      characterId: 'h1',
      level: 'LEVEL_3_OFFLINE_LIFE_AUTONOMY',
      grantedBy: 'PLAYER',
      offlineLifeOptIn: true,
    });
    const online = lifeDirectorAuthority('HUMAN_PLAYER', grant, {
      runtime: { controlOwner: 'PLAYER_CLIENT', runtimeState: 'ONLINE' },
      playerConnected: true,
    });
    expect(online.allowed).toBe(false);
    expect(online.reason).toBe('PLAYER_CLIENT_HAS_CONTROL');
  });

  it('clamping an intent can only narrow, never widen', () => {
    const clamped = clampToAutonomyLevel('LEVEL_0_MANUAL', 'SOCIALIZE');
    expect(clamped.clamped).toBe(true);
    expect(clamped.action).toBe('IDLE_PERSONAL_TIME');
    expect(clamped.reason).toContain('AUTONOMY_LEVEL_CLAMPED');

    const allowed = clampToAutonomyLevel('LEVEL_2_FARM_AUTONOMY', 'SOLO_FARM');
    expect(allowed.clamped).toBe(false);
    expect(allowed.action).toBe('SOLO_FARM');
  });

  it('keeps AUTONOMOUS_CHARACTER intrinsic authority and TEST_CHARACTER separate', () => {
    const defaultGrant = createHumanAutonomyGrant({ characterId: 'x' });
    const auto = lifeDirectorAuthority('AUTONOMOUS_CHARACTER', defaultGrant, disconnected);
    expect(auto.allowed).toBe(true);
    expect(auto.reason).toBe('AUTONOMOUS_CHARACTER_INTRINSIC');
    const test = lifeDirectorAuthority('TEST_CHARACTER', defaultGrant, disconnected);
    expect(test.allowed).toBe(true);
    expect(test.reason).toBe('TEST_CHARACTER_INTRINSIC');
    const quarantined = lifeDirectorAuthority('AUTONOMOUS_CHARACTER', defaultGrant, {
      runtime: { controlOwner: 'NONE', runtimeState: 'QUARANTINED' },
      playerConnected: false,
    });
    expect(quarantined.allowed).toBe(false);
  });

  it('allows HUMAN_PLAYER to use SERVER_AGENT execution without changing kind', () => {
    const kinds: CharacterKind[] = ['HUMAN_PLAYER', 'AUTONOMOUS_CHARACTER', 'TEST_CHARACTER'];
    expect(humanMayUseServerAgentExecution('HUMAN_PLAYER')).toBe(true);
    expect(kinds).toContain('HUMAN_PLAYER');
  });
});
