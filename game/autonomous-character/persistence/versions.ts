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
/** AC2A Govern7 V1 affect/appraisal model version. */
export const AFFECT_MODEL_VERSION_V1 = 1;

export const CHARACTER_KIND_SCHEMA_VERSION = 1;
export const AUTONOMY_SCHEMA_VERSION = 1;
export const LEDGER_SCHEMA_VERSION = 1;
export const AFFECT_SCHEMA_VERSION = 1;

/** The independent long-lived model versions required by AC2 Part 9 + AC2A. */
export interface LifeModelVersions {
  readonly personalityModelVersion: number;
  readonly needModelVersion: number;
  readonly relationshipModelVersion: number;
  readonly behaviorPolicyVersion: number;
  /** AC2A affect/appraisal model version (GOV7 section 5). */
  readonly affectModelVersion: number;
}

export const CURRENT_MODEL_VERSIONS: LifeModelVersions = {
  personalityModelVersion: PERSONALITY_MODEL_VERSION_V2,
  needModelVersion: NEED_MODEL_VERSION_V1,
  relationshipModelVersion: RELATIONSHIP_MODEL_VERSION_V1,
  behaviorPolicyVersion: BEHAVIOR_POLICY_VERSION_V1,
  affectModelVersion: AFFECT_MODEL_VERSION_V1,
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

export function isSupportedAffectModelVersion(version: number): boolean {
  return version === AFFECT_MODEL_VERSION_V1;
}
