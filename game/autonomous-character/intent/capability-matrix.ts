// AC3 — Phase A capability matrix (PRE-IMPLEMENTATION REUSE GATE evidence).
//
// Maps every AC1R high-level action to what the CURRENT accepted Persistent
// Agent (PA) can actually execute. This is a DATA table plus a pure gate
// function; it is deliberately conservative. A row is PASS only when the PA
// command contract already exposes every required capability AND the missing
// world/social data has a declared, non-invented source.
//
// PA source of truth (read-only provenance, no PA code is copied or imported):
//   worktree: .tmp-pa-gate3-live-status-integration-v1
//   branch:   canonical/persistent-agent-gate3-v1
//   head:     ba0e4433b310e6932464700d93bd37175d71077b
//   contract: conf/persistent_agent_commands.json (contractVersion 1)
//   admitted actions: claim_agent, release_agent, start_farm,
//     start_navigation, talk_to_npc, dialog_next, dialog_select, dialog_close,
//     service_shop_buy, service_shop_sell, service_storage_deposit,
//     service_storage_withdraw, service_save_point, service_transport,
//     start_quest, start_quest_sequence, cancel_task, stop, stop_farm
//
// This module is PURE. It performs no network, DB, rAthena, filesystem or LLM
// access.

import { HIGH_LEVEL_ACTIONS } from '../types';
import type { HighLevelAction } from '../types';

export const PA_CANONICAL_HEAD = 'ba0e4433b310e6932464700d93bd37175d71077b';
export const PA_COMMAND_CONTRACT_VERSION = 1;

/** Every action admitted by the current PA command contract. */
export const PA_ADMITTED_ACTIONS = [
  'claim_agent',
  'release_agent',
  'start_farm',
  'start_navigation',
  'talk_to_npc',
  'dialog_next',
  'dialog_select',
  'dialog_close',
  'service_shop_buy',
  'service_shop_sell',
  'service_storage_deposit',
  'service_storage_withdraw',
  'service_save_point',
  'service_transport',
  'start_quest',
  'start_quest_sequence',
  'cancel_task',
  'stop',
  'stop_farm',
] as const;

export type PaCommandAction = (typeof PA_ADMITTED_ACTIONS)[number];

export const PA_ADMITTED_ACTION_SET: ReadonlySet<string> = new Set(PA_ADMITTED_ACTIONS);

export type FeasibilityDecision = 'PASS' | 'DEFER' | 'BLOCKED';

export interface ActionCapability {
  readonly action: HighLevelAction;
  /** PA commands this action must drive. */
  readonly requiredPaCapabilities: readonly PaCommandAction[];
  /** Subset of required PA commands present in the accepted contract. */
  readonly currentCapabilities: readonly PaCommandAction[];
  /** Required PA commands not present in the accepted contract. */
  readonly missingPaCapabilities: readonly string[];
  /** Non-PA world data the adapter must resolve before dispatch. */
  readonly worldDataRequired: readonly string[];
  /** Social/party data the adapter must resolve before dispatch. */
  readonly socialDataRequired: readonly string[];
  readonly safeToImplementNow: boolean;
  readonly feasibility: FeasibilityDecision;
  readonly notes: string;
}

function row(
  action: HighLevelAction,
  required: readonly PaCommandAction[],
  worldDataRequired: readonly string[],
  socialDataRequired: readonly string[],
  feasibility: FeasibilityDecision,
  notes: string,
): ActionCapability {
  const current = required.filter((command) => PA_ADMITTED_ACTION_SET.has(command));
  const missing = required.filter((command) => !PA_ADMITTED_ACTION_SET.has(command));
  return {
    action,
    requiredPaCapabilities: required,
    currentCapabilities: current,
    missingPaCapabilities: missing,
    worldDataRequired,
    socialDataRequired,
    safeToImplementNow: feasibility === 'PASS',
    feasibility,
    notes,
  };
}

/**
 * Phase A matrix. Order follows the AC3 objective.
 *
 * PASS  = PA execution exists AND every non-PA input has a declared provider.
 * DEFER = PA execution may exist but an input policy/data source is not yet
 *         authoritative in this lineage; do not fake it.
 * BLOCKED = the PA command contract has no capability at all for the action.
 */
export const ACTION_CAPABILITY_MATRIX: readonly ActionCapability[] = [
  row(
    'SOLO_FARM',
    ['start_navigation', 'start_farm', 'cancel_task'],
    [
      'farm zone catalog: logical destination -> {targetMap, mobId}',
      'PA farm map/mob allowlist membership',
      'route to target map when character is elsewhere',
    ],
    [],
    'PASS',
    'PA owns combat, loot, supply, survival and death recovery once start_farm is active. Adapter only resolves the logical destination into PA command arguments and never pathfinds or fights.',
  ),
  row(
    'SEEK_PARTY',
    [],
    [],
    ['party roster / nearby-partner candidates', 'party formation capability'],
    'BLOCKED',
    'PA command contract has no party formation, invite or party-state command. Requires the future Social Director plus a PA party capability.',
  ),
  row(
    'JOIN_FRIEND',
    [],
    [],
    ['friend list', 'friend location / reachability', 'party join capability'],
    'BLOCKED',
    'No friend graph and no PA party-join capability. Requires Social Director.',
  ),
  row(
    'HELP_NEARBY',
    [],
    [],
    ['nearby ally distress signal', 'assist/party capability'],
    'BLOCKED',
    'No bounded nearby-ally feed and no PA assist capability. Requires Social Director and a PA party/assist contract.',
  ),
  row(
    'QUEST',
    ['start_quest', 'start_quest_sequence', 'talk_to_npc', 'start_navigation', 'cancel_task'],
    [
      'quest selection policy (which quest, objective, reward)',
      'quest profile / prerequisite data snapshot',
    ],
    [],
    'DEFER',
    'PA start_quest is genuinely authoritative (native dialog + quest row checkpoint + reward delta verification). Deferred because the AC-side quest selection/objective policy is not defined here and the OpenKore Exit quest migration is not accepted complete.',
  ),
  row(
    'EXPLORE',
    ['start_navigation', 'cancel_task'],
    [
      'world-map graph / frontier knowledge',
      'safe destination selection policy',
      'route from current map to destination',
    ],
    [],
    'DEFER',
    'Would otherwise become random map wandering. The server-side PA route planner does not exist and the AC-side world route planner is a separate, unmerged lineage; safe destination policy is not authoritative here.',
  ),
  row(
    'EARN_MONEY',
    ['service_shop_sell', 'start_farm', 'cancel_task'],
    [],
    [],
    'DEFER',
    'PA can sell to an NPC and farm, but EARN_MONEY is not generic farming. Deferred until an explicit economic strategy (what to farm/sell, price floors, inventory policy) is defined.',
  ),
  row(
    'RETURN_TOWN',
    ['start_navigation', 'service_transport', 'cancel_task'],
    [
      'logical town -> explicit route catalog (map,x,y,portalTo steps)',
      'town/service NPC destination coordinates',
    ],
    [],
    'PASS',
    'PA start_navigation consumes exactly this route shape (the PA supply/death loops already use configured routes of the same shape). Adapter supplies the route; PA owns movement and arrival authority.',
  ),
  row(
    'SOCIALIZE',
    [],
    [],
    ['conversation / emote capability', 'party or local chat transport'],
    'BLOCKED',
    'No live autonomous chat (explicitly prohibited in AC3) and no PA social command. Requires Social Director plus a separately authorized chat transport.',
  ),
  row(
    'IDLE_PERSONAL_TIME',
    ['stop', 'cancel_task'],
    [],
    [],
    'PASS',
    'Adapter drives PA back to PERSISTENT_IDLE via stop/cancel_task when a task is active; otherwise the intent completes without any PA mutation.',
  ),
];

const MATRIX_BY_ACTION: ReadonlyMap<HighLevelAction, ActionCapability> = new Map(
  ACTION_CAPABILITY_MATRIX.map((entry) => [entry.action, entry]),
);

export function capabilityFor(action: HighLevelAction): ActionCapability | undefined {
  return MATRIX_BY_ACTION.get(action);
}

export function feasibilityOf(action: HighLevelAction): FeasibilityDecision | 'UNKNOWN' {
  return MATRIX_BY_ACTION.get(action)?.feasibility ?? 'UNKNOWN';
}

/** True only for actions whose full capability row is PASS. */
export function isImplementedAction(action: HighLevelAction): boolean {
  return MATRIX_BY_ACTION.get(action)?.feasibility === 'PASS';
}

export const IMPLEMENTED_ACTIONS: readonly HighLevelAction[] = ACTION_CAPABILITY_MATRIX.filter(
  (entry) => entry.feasibility === 'PASS',
).map((entry) => entry.action);

export const DEFERRED_ACTIONS: readonly HighLevelAction[] = ACTION_CAPABILITY_MATRIX.filter(
  (entry) => entry.feasibility === 'DEFER',
).map((entry) => entry.action);

export const BLOCKED_ACTIONS: readonly HighLevelAction[] = ACTION_CAPABILITY_MATRIX.filter(
  (entry) => entry.feasibility === 'BLOCKED',
).map((entry) => entry.action);

/** Guard: the matrix must cover the accepted AC1R action set exactly. */
export const MATRIX_COVERS_ALL_ACTIONS: boolean =
  HIGH_LEVEL_ACTIONS.every((action) => MATRIX_BY_ACTION.has(action)) &&
  ACTION_CAPABILITY_MATRIX.length === HIGH_LEVEL_ACTIONS.length;
