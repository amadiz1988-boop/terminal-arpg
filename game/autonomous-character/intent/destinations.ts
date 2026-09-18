// AC3 — logical destination resolution.
//
// The Life Intent carries only a LOGICAL destination. Turning that into PA
// command arguments (targetMap/mobId or an explicit route) is world data, and
// world data is injected here rather than invented by the adapter.
//
// This is the single declared world-data dependency of the PASS actions. If a
// logical destination is not in the catalog the adapter DEFERS the intent
// (`DESTINATION_UNRESOLVED`) instead of guessing a map.
//
// This module is PURE and config-driven (GOV4 Rule 10).

export interface RouteStep {
  readonly map: string;
  readonly x: number;
  readonly y: number;
  readonly portalTo?: string;
}

export interface FarmTarget {
  readonly zoneId: string;
  readonly targetMap: string;
  readonly mobId: number;
  /** Optional explicit route from the character's current map to `targetMap`. */
  readonly route?: readonly RouteStep[];
}

export interface TownDestination {
  readonly townId: string;
  readonly targetMap: string;
  /** Explicit route consumed verbatim by PA `start_navigation`. */
  readonly route: readonly RouteStep[];
}

/**
 * World-data provider. A real deployment backs this with canonical rAthena
 * map/cache data and the PA farm allowlist. It performs no mutation.
 */
export interface DestinationCatalog {
  resolveFarmTarget(logicalDestination: string): FarmTarget | undefined;
  resolveTown(logicalDestination: string): TownDestination | undefined;
}

export interface DestinationCatalogConfig {
  readonly farmTargets: Readonly<Record<string, FarmTarget>>;
  readonly towns: Readonly<Record<string, TownDestination>>;
}

/**
 * Default policy is intentionally EMPTY. AC3 must not fabricate RO map/mob/route
 * data. A runtime must inject a catalog populated from canonical content before
 * any live rollout; until then PASS actions defer at the destination step.
 */
export const DEFAULT_DESTINATION_CATALOG: DestinationCatalogConfig = {
  farmTargets: {},
  towns: {},
};

export class StaticDestinationCatalog implements DestinationCatalog {
  private readonly config: DestinationCatalogConfig;

  constructor(config: DestinationCatalogConfig = DEFAULT_DESTINATION_CATALOG) {
    this.config = config;
  }

  resolveFarmTarget(logicalDestination: string): FarmTarget | undefined {
    return this.config.farmTargets[logicalDestination];
  }

  resolveTown(logicalDestination: string): TownDestination | undefined {
    return this.config.towns[logicalDestination];
  }
}

export type DestinationResolution =
  | { readonly kind: 'FARM'; readonly target: FarmTarget }
  | { readonly kind: 'TOWN'; readonly destination: TownDestination }
  | { readonly kind: 'NONE'; readonly reason: string };

export type FarmResolution =
  | { readonly kind: 'FARM'; readonly target: FarmTarget }
  | { readonly kind: 'NONE'; readonly reason: string };

export type TownResolution =
  | { readonly kind: 'TOWN'; readonly destination: TownDestination }
  | { readonly kind: 'NONE'; readonly reason: string };

export function resolveFarmIntentDestination(
  catalog: DestinationCatalog,
  logicalDestination: string | undefined,
): FarmResolution {
  if (!logicalDestination) {
    return { kind: 'NONE', reason: 'MISSING_LOGICAL_DESTINATION' };
  }
  const target = catalog.resolveFarmTarget(logicalDestination);
  if (!target) return { kind: 'NONE', reason: `UNKNOWN_FARM_ZONE:${logicalDestination}` };
  return { kind: 'FARM', target };
}

export function resolveTownIntentDestination(
  catalog: DestinationCatalog,
  logicalDestination: string | undefined,
): TownResolution {
  if (!logicalDestination) {
    return { kind: 'NONE', reason: 'MISSING_LOGICAL_DESTINATION' };
  }
  const destination = catalog.resolveTown(logicalDestination);
  if (!destination) return { kind: 'NONE', reason: `UNKNOWN_TOWN:${logicalDestination}` };
  return { kind: 'TOWN', destination };
}

/** Compare a live observation map against a target map. */
export function isAtMap(
  observation: { readonly map: string } | null | undefined,
  targetMap: string,
): boolean {
  return observation?.map === targetMap;
}

/** Command-id namespace so a plan step can be replayed idempotently. */
export function planCommandId(intentId: string, step: number): string {
  return `${intentId}#step${step}`;
}
