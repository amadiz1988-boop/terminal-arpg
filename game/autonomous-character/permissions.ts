// Module 5 — Autonomy permissions.
//
// Permissions are NOT personality. Personality scoring may never bypass a
// permission. A permission profile describes what a character is ALLOWED to
// do; personality describes what it PREFERS to do.

import { ACTION_PERMISSION_REQUIREMENTS, PERMISSION_PROFILES } from './config';
import { PERMISSION_NAMES } from './types';
import type {
  CharacterKind,
  HighLevelAction,
  PermissionName,
  PermissionProfile,
} from './types';

export function profileForKind(
  kind: CharacterKind,
  overrides: Partial<Record<PermissionName, boolean>> = {},
): PermissionProfile {
  const base = PERMISSION_PROFILES[kind];
  if (!base) throw new Error(`no permission profile for ${kind}`);
  return { ...base, ...overrides };
}

export function createPermissionProfile(
  values: Partial<Record<PermissionName, boolean>>,
  baseKind: CharacterKind = 'AUTONOMOUS_CHARACTER',
): PermissionProfile {
  return profileForKind(baseKind, values);
}

/**
 * Human equipment authority: psychology can never silently override a human
 * player's selected gear. Returns the effective value and why.
 */
export function canChangePrimaryEquipment(
  kind: CharacterKind,
  profile: PermissionProfile,
): { allowed: boolean; reason: string } {
  if (kind === 'HUMAN_PLAYER' && !profile.CAN_CHANGE_PRIMARY_EQUIPMENT) {
    return { allowed: false, reason: 'HUMAN_PLAYER_EQUIPMENT_AUTHORITY' };
  }
  return {
    allowed: profile.CAN_CHANGE_PRIMARY_EQUIPMENT,
    reason: profile.CAN_CHANGE_PRIMARY_EQUIPMENT ? 'PERMITTED' : 'PERMISSION_DENIED',
  };
}

export interface PermissionCheck {
  readonly allowed: boolean;
  readonly missing: readonly PermissionName[];
}

export function checkActionPermission(
  action: HighLevelAction,
  profile: PermissionProfile,
): PermissionCheck {
  const required = ACTION_PERMISSION_REQUIREMENTS[action] ?? [];
  const missing = required.filter((name) => !profile[name]);
  return { allowed: missing.length === 0, missing };
}

/** Assert a profile is fully specified. Used by config validation tests. */
export function assertCompleteProfile(profile: PermissionProfile): void {
  for (const name of PERMISSION_NAMES) {
    if (typeof profile[name] !== 'boolean') {
      throw new Error(`permission profile missing ${name}`);
    }
  }
}

export function describeProfile(profile: PermissionProfile): string {
  return PERMISSION_NAMES.filter((n) => profile[n]).join(',');
}
