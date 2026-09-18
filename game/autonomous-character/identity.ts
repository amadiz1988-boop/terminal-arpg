// Module 1 — Character identity.
//
// CharacterKind is durable and is NEVER derived from a controller/process.
// Controller identity (ControlOwner) is a separate runtime dimension.

import type {
  AdminIdentityFilter,
  CharacterKind,
  CharacterRecord,
  ControllerRuntime,
  ControlOwner,
  RuntimeState,
} from './types';

export const CHARACTER_KINDS: readonly CharacterKind[] = [
  'HUMAN_PLAYER',
  'AUTONOMOUS_CHARACTER',
  'TEST_CHARACTER',
];

export const CONTROL_OWNERS: readonly ControlOwner[] = [
  'NONE',
  'PLAYER_CLIENT',
  'OPENKORE',
  'SERVER_AGENT',
];

export const RUNTIME_STATES: readonly RuntimeState[] = [
  'OFFLINE',
  'ONLINE',
  'IDLE',
  'ACTIVE',
  'DEAD',
  'QUARANTINED',
  'RESTARTING',
];

/** Admin UI future requirement, recorded and read-only in AC1. */
export const ADMIN_IDENTITY_FILTER: AdminIdentityFilter = {
  all: '全部',
  humanPlayer: '真人玩家',
  autonomousCharacter: '自主角色',
  testCharacter: '測試角色',
};

export const ADMIN_IDENTITY_FILTER_ORDER: readonly CharacterKind[] = [
  'HUMAN_PLAYER',
  'AUTONOMOUS_CHARACTER',
  'TEST_CHARACTER',
];

/**
 * Valid character-kind + controller combinations. Every listed combination is
 * a real, valid state. CharacterKind stays constant across all of them.
 */
export const VALID_KIND_CONTROLLER_PAIRS: readonly (readonly [CharacterKind, ControlOwner])[] = [
  ['HUMAN_PLAYER', 'PLAYER_CLIENT'],
  ['HUMAN_PLAYER', 'SERVER_AGENT'],
  ['AUTONOMOUS_CHARACTER', 'SERVER_AGENT'],
  ['TEST_CHARACTER', 'SERVER_AGENT'],
];

export function isCharacterKind(value: string): value is CharacterKind {
  return (CHARACTER_KINDS as readonly string[]).includes(value);
}

export function isValidKindControllerPair(kind: CharacterKind, owner: ControlOwner): boolean {
  return VALID_KIND_CONTROLLER_PAIRS.some(([k, o]) => k === kind && o === owner);
}

export interface CreateCharacterRecordInput {
  readonly characterId: string;
  readonly characterKind: CharacterKind;
  readonly displayName: string;
  readonly createdAtInGameDay?: number;
  readonly controlOwner?: ControlOwner;
  readonly runtimeState?: RuntimeState;
}

export function createCharacterRecord(input: CreateCharacterRecordInput): CharacterRecord {
  if (!input.characterId) throw new Error('characterId is required');
  if (!isCharacterKind(input.characterKind)) {
    throw new Error(`unknown CharacterKind: ${String(input.characterKind)}`);
  }
  return {
    identity: {
      characterId: input.characterId,
      characterKind: input.characterKind,
      displayName: input.displayName,
      createdAtInGameDay: input.createdAtInGameDay ?? 0,
    },
    runtime: {
      controlOwner: input.controlOwner ?? 'NONE',
      runtimeState: input.runtimeState ?? 'OFFLINE',
      automationEnabled: false,
      lastRevision: 0,
    },
  };
}

/**
 * Runtime-only transition. This deliberately cannot mutate characterKind.
 * CharacterKind is durable across login/logout, death, SERVER_AGENT
 * claim/release, automation start/stop, map change and runtime restart.
 */
export function applyRuntimeTransition(
  record: CharacterRecord,
  change: Partial<Omit<ControllerRuntime, 'lastRevision'>>,
): CharacterRecord {
  return {
    identity: record.identity,
    runtime: {
      ...record.runtime,
      ...change,
      lastRevision: record.runtime.lastRevision + 1,
    },
  };
}

export function matchesAdminFilter(record: CharacterRecord, filter: CharacterKind | 'ALL'): boolean {
  return filter === 'ALL' || record.identity.characterKind === filter;
}
