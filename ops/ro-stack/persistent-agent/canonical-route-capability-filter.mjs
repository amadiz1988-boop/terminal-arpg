// Capability-aware edge admission and bounded canonical replan.
//
// This module filters edges before the existing weighted solver and never
// implements a second planner. Runtime failures suppress only the observed
// source edge, then ask the same canonical solver for a bounded replan.

import { buildCanonicalGraph, createCanonicalEdge, solveCanonicalRoute } from './canonical-route-model.mjs';
import {
  evaluateRequirement,
  normalizeRequirementPredicates,
  solverOptionsFromContext,
  REQUIREMENT_STATUS,
} from './canonical-route-requirement-context.mjs';
import { normalizeExecutionMetadata, EXECUTION_METADATA_STATUS } from './canonical-route-execution-metadata.mjs';

export const CAPABILITY_STATUS = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  LOCKED_REQUIREMENT: 'LOCKED_REQUIREMENT',
  CONTEXT_UNAVAILABLE: 'CONTEXT_UNAVAILABLE',
  MISSING_EXECUTION_SEAM: 'MISSING_EXECUTION_SEAM',
  SUPPRESSED: 'SUPPRESSED',
});

export const NAVIGATION_ROUTE_ENGINE_COUNT = 1;

function text(value) {
  return String(value ?? '').trim();
}

function edgeKey(edge) {
  return [edge?.from, edge?.to, edge?.type, edge?.source ?? 'unknown'].map(text).join('|');
}

function sourceSuppressed(edge, suppressedSources) {
  const key = edgeKey(edge);
  const source = text(edge?.source);
  return suppressedSources?.has?.(key) || suppressedSources?.has?.(source);
}

function enrichedEdge(edge, metadata) {
  if (!metadata || typeof metadata !== 'object') return edge;
  const { requirements, ...edgeMetadata } = metadata;
  const normalizedRequirements = requirements && Object.keys(requirements).length
    ? requirements
    : edge.requirements;
  return createCanonicalEdge({
    ...edge,
    ...(normalizedRequirements ? { requirements: normalizedRequirements } : {}),
    metadata: { ...(edge.metadata ?? {}), ...edgeMetadata },
  });
}

export function inspectCanonicalEdgeCapability(edge, {
  context,
  suppressedSources = new Set(),
  metadataBySource = new Map(),
} = {}) {
  if (sourceSuppressed(edge, suppressedSources)) {
    return { status: CAPABILITY_STATUS.SUPPRESSED, reason: 'source_temporarily_suppressed', edge };
  }
  const candidate = enrichedEdge(edge, metadataBySource?.get?.(edge.source));
  const requirements = normalizeRequirementPredicates(candidate.requirements);
  const requirement = evaluateRequirement(requirements, context);
  if (requirement.status === REQUIREMENT_STATUS.CONTEXT_UNAVAILABLE) {
    return { status: CAPABILITY_STATUS.CONTEXT_UNAVAILABLE, reason: requirement.reason, domain: requirement.domain, edge: candidate };
  }
  if (requirement.status === REQUIREMENT_STATUS.LOCKED_REQUIREMENT) {
    return { status: CAPABILITY_STATUS.LOCKED_REQUIREMENT, reason: requirement.reason, domain: requirement.domain, edge: candidate };
  }
  const execution = normalizeExecutionMetadata(candidate, { context });
  if (execution.status !== EXECUTION_METADATA_STATUS.READY) {
    return { status: CAPABILITY_STATUS.MISSING_EXECUTION_SEAM, reason: execution.reason, edge: candidate, execution };
  }
  return { status: CAPABILITY_STATUS.AVAILABLE, reason: null, edge: candidate, requirement, execution };
}

export function filterCanonicalEdges(graph, options = {}) {
  const included = [];
  const excluded = [];
  for (const edge of graph?.edges ?? []) {
    const inspection = inspectCanonicalEdgeCapability(edge, options);
    (inspection.status === CAPABILITY_STATUS.AVAILABLE ? included : excluded).push(inspection);
  }
  const filteredGraph = buildCanonicalGraph({
    edges: included.map((entry) => entry.edge),
    mapMetadata: graph?.mapMetadata ?? {},
  });
  const byStatus = Object.fromEntries(Object.values(CAPABILITY_STATUS).map((status) => [status, 0]));
  for (const entry of excluded) byStatus[entry.status] = (byStatus[entry.status] ?? 0) + 1;
  byStatus[CAPABILITY_STATUS.AVAILABLE] = included.length;
  return { graph: filteredGraph, included, excluded, counts: byStatus };
}

export function solveCapabilityAwareRoute(graph, source, target, {
  context,
  suppressedSources = new Set(),
  metadataBySource = new Map(),
} = {}) {
  const filtered = filterCanonicalEdges(graph, { context, suppressedSources, metadataBySource });
  const result = solveCanonicalRoute(filtered.graph, source, target, solverOptionsFromContext(context));
  return {
    ...result,
    capabilityFilter: filtered,
    legacyFallbackInvocations: 0,
  };
}

export function createBoundedCanonicalReplan({ maxAttempts = 3 } = {}) {
  const attemptLimit = Math.max(1, Math.min(3, Number(maxAttempts) || 3));
  const suppressedSources = new Set();
  let attempts = 0;
  let legacyFallbackInvocations = 0;

  const observeFailure = ({ edge, reason = 'execution_failure' } = {}) => {
    if (attempts >= attemptLimit) {
      return {
        status: 'BOUNDED_REPLAN_EXHAUSTED',
        reason: 'bounded_attempt_limit_reached',
        attempts,
        legacyFallbackInvocations,
      };
    }
    attempts += 1;
    if (edge) suppressedSources.add(edgeKey(edge));
    return {
      status: 'REPLAN_REQUIRED',
      reason,
      attempts,
      suppressedSource: edge ? edgeKey(edge) : null,
      legacyFallbackInvocations,
    };
  };

  const replan = ({ graph, source, target, context, metadataBySource = new Map(), failure } = {}) => {
    const observation = observeFailure(failure ?? {});
    if (observation.status !== 'REPLAN_REQUIRED') return observation;
    const route = solveCapabilityAwareRoute(graph, source, target, { context, suppressedSources, metadataBySource });
    return {
      ...observation,
      route,
      solver: 'canonical-weighted-solver',
      legacyFallbackInvocations,
    };
  };

  return {
    observeFailure,
    replan,
    suppressedSources,
    get attempts() { return attempts; },
    get legacyFallbackInvocations() { return legacyFallbackInvocations; },
  };
}

export function boundedCanonicalReplan(input = {}) {
  return createBoundedCanonicalReplan(input.options).replan(input);
}
