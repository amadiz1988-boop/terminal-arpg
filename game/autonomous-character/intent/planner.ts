// AC3 — intent -> Persistent Agent command plan.
//
// The adapter is an adapter, not a second executor: a plan is a short ordered
// list of PA command-contract actions. The adapter never pathfinds, fights,
// buys, opens dialogs or mutates quest state itself.
//
// This module is PURE.

import type { IntentReasonCode, LifeIntent } from './contract';
import type { PaCommandAction } from './capability-matrix';
import type { PersistentAgentObservation } from './port';
import {
  isAtMap,
  resolveFarmIntentDestination,
  resolveTownIntentDestination,
  type DestinationCatalog,
  type RouteStep,
} from './destinations';

export interface PlannedCommand {
  readonly action: PaCommandAction;
  readonly payload: Readonly<Record<string, unknown>>;
  /** When false the step completes as soon as PA admits it. */
  readonly waitForCompletion: boolean;
  /** A PA rejection that only means "already in the desired state". */
  readonly tolerateRejection?: boolean;
  /**
   * Standing directive: once admitted it keeps running. When the intent
   * declares `maxDurationMs` the adapter holds it for that duration, then stops
   * it and reports COMPLETED with the real facts collected meanwhile.
   */
  readonly standing?: boolean;
}

export interface ExecutionPlan {
  readonly steps: readonly PlannedCommand[];
}

export type PlanOutcome =
  | { readonly kind: 'PLAN'; readonly plan: ExecutionPlan }
  | { readonly kind: 'NOOP'; readonly reasonCode: IntentReasonCode; readonly detail: string }
  | {
      readonly kind: 'DEFER';
      readonly reasonCode: IntentReasonCode;
      readonly detail: string;
    };

export interface PlanContext {
  readonly catalog: DestinationCatalog;
  readonly observation?: PersistentAgentObservation | null;
  readonly survivalEnabled?: boolean;
  readonly deathRecoveryEnabled?: boolean;
  readonly lootEnabled?: boolean;
  readonly skillEnabled?: boolean;
  /** Required by PA when skillEnabled is true (contract rule). */
  readonly skillId?: number;
}

function farmPayload(
  intent: LifeIntent,
  targetMap: string,
  mobId: number,
  ctx: PlanContext,
): Readonly<Record<string, unknown>> {
  // Conservative executable defaults matching the accepted PA contract:
  // skillEnabled requires a skillId in the skill allowlist, and
  // deathRecoveryEnabled requires a configured death route. Neither is assumed.
  const skillEnabled = ctx.skillEnabled ?? false;
  const skillId = ctx.skillId ?? 0;
  return {
    targetMap,
    mobId,
    lootEnabled: ctx.lootEnabled ?? true,
    skillEnabled,
    skillId,
    survivalEnabled: ctx.survivalEnabled ?? true,
    deathRecoveryEnabled: ctx.deathRecoveryEnabled ?? false,
  };
}

function navigationPayload(
  route: readonly RouteStep[],
  resumeMode?: string,
): Readonly<Record<string, unknown>> {
  return {
    route: route.map((step) => ({
      map: step.map,
      x: step.x,
      y: step.y,
      ...(step.portalTo === undefined ? {} : { portalTo: step.portalTo }),
    })),
    ...(resumeMode === undefined ? {} : { _resumeMode: resumeMode }),
  };
}

/**
 * Build the PA command plan for one intent. Any unresolved world data becomes
 * DEFER, never a guessed map/route.
 */
export function planIntent(intent: LifeIntent, ctx: PlanContext): PlanOutcome {
  switch (intent.intentType) {
    case 'SOLO_FARM': {
      const resolved = resolveFarmIntentDestination(ctx.catalog, intent.logicalDestination);
      if (resolved.kind !== 'FARM') {
        return {
          kind: 'DEFER',
          reasonCode: 'DESTINATION_UNRESOLVED',
          detail: resolved.reason,
        };
      }
      const { target } = resolved;
      const alreadyThere = isAtMap(ctx.observation, target.targetMap);
      if (alreadyThere) {
        return {
          kind: 'PLAN',
          plan: {
            steps: [
              {
                action: 'start_farm',
                payload: farmPayload(intent, target.targetMap, target.mobId, ctx),
                waitForCompletion: true,
                standing: true,
              },
            ],
          },
        };
      }
      if (!target.route || target.route.length === 0) {
        return {
          kind: 'DEFER',
          reasonCode: 'DESTINATION_UNRESOLVED',
          detail: `NO_ROUTE_TO:${target.targetMap}`,
        };
      }
      return {
        kind: 'PLAN',
        plan: {
          steps: [
            {
              action: 'start_navigation',
              payload: navigationPayload(target.route, 'PERSISTENT_IDLE'),
              waitForCompletion: true,
            },
            {
              action: 'start_farm',
              payload: farmPayload(intent, target.targetMap, target.mobId, ctx),
              waitForCompletion: true,
              standing: true,
            },
          ],
        },
      };
    }

    case 'RETURN_TOWN': {
      const resolved = resolveTownIntentDestination(ctx.catalog, intent.logicalDestination);
      if (resolved.kind !== 'TOWN') {
        return {
          kind: 'DEFER',
          reasonCode: 'DESTINATION_UNRESOLVED',
          detail: resolved.reason,
        };
      }
      const { destination } = resolved;
      if (isAtMap(ctx.observation, destination.targetMap)) {
        return {
          kind: 'NOOP',
          reasonCode: 'PA_COMMAND_COMPLETED',
          detail: `ALREADY_AT:${destination.targetMap}`,
        };
      }
      return {
        kind: 'PLAN',
        plan: {
          steps: [
            {
              action: 'start_navigation',
              payload: navigationPayload(destination.route, 'PERSISTENT_IDLE'),
              waitForCompletion: true,
            },
          ],
        },
      };
    }

    case 'IDLE_PERSONAL_TIME': {
      if (ctx.observation?.agentMode === 'PERSISTENT_IDLE') {
        return {
          kind: 'NOOP',
          reasonCode: 'PA_COMMAND_COMPLETED',
          detail: 'ALREADY_IDLE',
        };
      }
      // `stop` is valid for any active/failed task mode; if PA is already idle
      // the rejection is tolerated as an already-satisfied intent.
      return {
        kind: 'PLAN',
        plan: {
          steps: [
            {
              action: 'stop',
              payload: {},
              waitForCompletion: true,
              tolerateRejection: true,
            },
          ],
        },
      };
    }

    default:
      return {
        kind: 'DEFER',
        reasonCode: 'CAPABILITY_NOT_PASS',
        detail: `NO_PLAN_FOR_${intent.intentType}`,
      };
  }
}
