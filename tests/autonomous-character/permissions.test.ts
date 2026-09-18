import { describe, expect, it } from 'vitest';
import {
  assertCompleteProfile,
  canChangePrimaryEquipment,
  checkActionPermission,
  createPermissionProfile,
  profileForKind,
} from '../../game/autonomous-character/permissions';
import { PERMISSION_NAMES } from '../../game/autonomous-character/types';

describe('Module 5 — autonomy permissions', () => {
  it('defines all ten capability bounds for every profile', () => {
    for (const kind of ['HUMAN_PLAYER', 'AUTONOMOUS_CHARACTER', 'TEST_CHARACTER'] as const) {
      const profile = profileForKind(kind);
      expect(Object.keys(profile).sort()).toEqual([...PERMISSION_NAMES].sort());
      assertCompleteProfile(profile);
    }
  });

  it('defaults HUMAN_PLAYER equipment authority to false', () => {
    const profile = profileForKind('HUMAN_PLAYER');
    expect(profile.CAN_CHANGE_PRIMARY_EQUIPMENT).toBe(false);
    expect(canChangePrimaryEquipment('HUMAN_PLAYER', profile).allowed).toBe(false);
    expect(canChangePrimaryEquipment('HUMAN_PLAYER', profile).reason).toBe('HUMAN_PLAYER_EQUIPMENT_AUTHORITY');
  });

  it('allows autonomous characters a different permission profile', () => {
    const profile = profileForKind('AUTONOMOUS_CHARACTER');
    expect(profile.CAN_CHANGE_PRIMARY_EQUIPMENT).toBe(true);
    expect(profile.CAN_MANAGE_PLAYER_ASSETS).toBe(false);
  });

  it('enforces permissions per action', () => {
    const blocked = createPermissionProfile({ CAN_SEEK_PARTY: false }, 'AUTONOMOUS_CHARACTER');
    expect(checkActionPermission('SEEK_PARTY', blocked).allowed).toBe(false);
    expect(checkActionPermission('SEEK_PARTY', blocked).missing).toContain('CAN_SEEK_PARTY');
    expect(checkActionPermission('SOLO_FARM', blocked).allowed).toBe(true);
  });

  it('does not let personality bypass permissions (permissions are data, not traits)', () => {
    const profile = createPermissionProfile({ CAN_HELP_NEARBY: false }, 'AUTONOMOUS_CHARACTER');
    // Empathy is irrelevant: the capability bound is absolute.
    expect(checkActionPermission('HELP_NEARBY', profile).allowed).toBe(false);
    // Human equipment authority remains false regardless of any trait.
    expect(profileForKind('HUMAN_PLAYER').CAN_CHANGE_PRIMARY_EQUIPMENT).toBe(false);
  });
});
