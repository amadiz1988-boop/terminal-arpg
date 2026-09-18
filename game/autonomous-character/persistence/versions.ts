// AC2 Persistent Life State — model and schema version constants.
//
// GOV4 Rule 11: every long-lived data model must be explicitly versioned and
// migratable. AC2 persists four independent model versions plus per-domain
// schema versions so a partially migrated dataset is self-describing.

export const PERSONALITY_MODEL_VERSION_V1 = 1;
export const PERSONALITY_MODEL_VERSION_V2 = 2;
export const NEED_MODEL_VERSION_V1 = 1;
export const RELATIONSHIP_MODEL_VERSION_V1 = 1;
export const BEHAVIOR_POLICY_VERSION_V1 = 1;

export const CHARACTER_KIND_SCHEMA_VERSION = 1;
export const AUTONOMY_SCHEMA_VERSION = 1;
export const LEDGER_SCHEMA_VERSION = 1;

/** The four independent long-lived model versions required by Part 9. */
export interface LifeModelVersions {
  readonly personalityModelVersion: number;
  readonly needModelVersion: number;
  readonly relationshipModelVersion: number;
  readonly behaviorPolicyVersion: number;
}

export const CURRENT_MODEL_VERSIONS: LifeModelVersions = {
  personalityModelVersion: PERSONALITY_MODEL_VERSION_V2,
  needModelVersion: NEED_MODEL_VERSION_V1,
  relationshipModelVersion: RELATIONSHIP_MODEL_VERSION_V1,
  behaviorPolicyVersion: BEHAVIOR_POLICY_VERSION_V1,
};

export function isSupportedNeedModelVersion(version: number): boolean {
  return version === NEED_MODEL_VERSION_V1;
}

export function isSupportedRelationshipModelVersion(version: number): boolean {
  return version === RELATIONSHIP_MODEL_VERSION_V1;
}

export function isSupportedPersonalityModelVersion(version: number): boolean {
  return version >= PERSONALITY_MODEL_VERSION_V1 && version <= PERSONALITY_MODEL_VERSION_V2;
}
