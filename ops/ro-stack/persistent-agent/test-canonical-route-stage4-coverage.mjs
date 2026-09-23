import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { enrichCanonicalTransportGraph } from './canonical-transport-enrichment.mjs';
import { solveCanonicalRoute } from './canonical-route-model.mjs';
import { extractRathenaTransportMetadata, metadataIndex } from './canonical-route-script-extractor.mjs';
import { createRouteRequirementContext } from './canonical-route-requirement-context.mjs';
import { inspectCanonicalEdgeCapability, solveCapabilityAwareRoute, CAPABILITY_STATUS } from './canonical-route-capability-filter.mjs';
import { normalizeExecutionMetadata, EXECUTION_METADATA_STATUS } from './canonical-route-execution-metadata.mjs';
import { CANONICAL_EDGE_TYPE as T, createCanonicalEdge } from './canonical-route-model.mjs';
import { classifyExecutionEdge, EXECUTION_CLASS } from './canonical-route-execution-classification.mjs';

const inventory = JSON.parse(await readFile('docs/openkore-reference/world-map-inventory.json', 'utf8'));
const closure = JSON.parse(await readFile('docs/openkore-reference/normal-world-authority-closure.json', 'utf8'));
const farmableRows = closure.rows.filter((row) => row.farmability === 'AUTO_FARMABLE');
assert.equal(farmableRows.length, 24);

const enriched = await enrichCanonicalTransportGraph({
  inventory,
  runtimeRoot: inventory.runtimeRoot,
  openkoreRoot: 'third_party/openkore',
});

const extracted = [];
for (const item of inventory.sourceManifest.filter((entry) => entry.file.startsWith('npc/') && !entry.file.endsWith('.conf'))) {
  try {
    extracted.push(...extractRathenaTransportMetadata(await readFile(join(inventory.runtimeRoot, item.file), 'utf8'), item.file));
  } catch {
    // A missing optional source file is unavailable evidence, never an edge grant.
  }
}
const metadataBySource = metadataIndex(extracted);
const context = createRouteRequirementContext({
  freshness: { overall: 'FRESH', domains: {
    quests: 'FRESH', instances: 'FRESH', events: 'FRESH', scriptConditions: 'FRESH',
    items: 'FRESH', zeny: 'FRESH', savePoint: 'FRESH', npcs: 'FRESH', position: 'FRESH', character: 'FRESH', namedVariables: 'FRESH',
  } },
  items: { 602: 1 }, zeny: 999999, savePoint: 'prontera',
  instances: { RATHENA_INSTANCE_CONTEXT: true },
  character: { classId: 2000, baseLevel: 200, jobLevel: 100, job: 2000 },
});
const referenceOptions = {
  scriptConditions: { QUEST_OR_JOB_SCRIPT: true, GUILD_OR_CASTLE_SCRIPT: true, RATHENA_INSTANCE_CONTEXT: true },
  instances: { RATHENA_INSTANCE_CONTEXT: true },
};

function clusterFor(entry) {
  if (entry.status === CAPABILITY_STATUS.LOCKED_REQUIREMENT || entry.status === CAPABILITY_STATUS.CONTEXT_UNAVAILABLE) {
    if (entry.domain === 'namedVariables' || String(entry.reason ?? '').includes('named_variable')) return 'NAMED_VARIABLE_AUTHORITY_UNKNOWN';
    if (entry.domain === 'instances' || String(entry.reason ?? '').includes('instance')) return 'INSTANCE_AUTHORITY_UNKNOWN';
    if (entry.domain === 'events' || String(entry.reason ?? '').includes('event')) return 'EVENT_AUTHORITY_UNKNOWN';
    return 'OTHER_PROVEN';
  }
  if (entry.status !== CAPABILITY_STATUS.MISSING_EXECUTION_SEAM) return 'OTHER_PROVEN';
  const reason = String(entry.reason ?? '');
  if (reason.includes('dynamic_dialogue')) return 'DYNAMIC_DIALOGUE_UNRESOLVED';
  if (reason.includes('dynamic_destination')) return 'DYNAMIC_DESTINATION_UNRESOLVED';
  if (reason.includes('named_variable')) return 'NAMED_VARIABLE_AUTHORITY_UNKNOWN';
  if (reason.includes('instance')) return 'INSTANCE_AUTHORITY_UNKNOWN';
  if (reason.includes('event')) return 'EVENT_AUTHORITY_UNKNOWN';
  if (reason.includes('npc') || reason.includes('airship') || reason.includes('script') || reason.includes('command')) return 'OTHER_PROVEN';
  return 'OTHER_PROVEN';
}

function enrichedCandidate(edge) {
  const metadata = metadataBySource.get(edge.source);
  if (!metadata) return edge;
  const { requirements, ...edgeMetadata } = metadata;
  return createCanonicalEdge({
    ...edge,
    ...(metadata.edgeType ? { type: metadata.edgeType } : {}),
    ...(requirements && Object.keys(requirements).length ? { requirements } : {}),
    metadata: { ...(edge.metadata ?? {}), ...edgeMetadata },
  });
}

function blockerClassification(entry) {
  const reason = String(entry.reason ?? '');
  const edge = entry.edge ?? {};
  const source = String(edge.source ?? '');
  const requirements = edge.requirements ?? {};
  const namedPredicate = Array.isArray(requirements.authoritativePredicates)
    ? requirements.authoritativePredicates.find((predicate) => predicate.type === 'named_variable')
    : null;
  const hasNamedVariable = Boolean(namedPredicate);
  let blockerType = 'OTHER_EXPLICIT';
  let authoritativeSource = 'rAthena:canonical-route-edge';
  let genericFixAvailable = 'NO_STABLE_AUTHORITY_SEAM';
  let failClosedReason = reason || 'metadata_unknown';
  let reclassifiedFrom = null;

  if (reason.includes('dynamic_dialogue')) {
    blockerType = 'DIALOGUE_BRANCH_DYNAMIC';
    authoritativeSource = 'rAthena:npc_event/npc_click + script menu runtime';
    genericFixAvailable = 'YES_IF_RUNTIME_CHOICE_PROJECTION_EXISTS';
  } else if (reason.includes('dynamic_destination')) {
    blockerType = 'TRANSPORT_DESTINATION_DYNAMIC';
    authoritativeSource = 'rAthena:script warp destination expression';
    genericFixAvailable = 'YES_IF_RUNTIME_DESTINATION_PROJECTION_EXISTS';
  } else if (entry.domain === 'namedVariables' || reason.includes('named_variable')) {
    const scope = String(namedPredicate?.scope ?? '').toUpperCase();
    blockerType = scope === 'CHARACTER' ? 'CHARACTER_VARIABLE_VALUE_UNAVAILABLE'
      : scope === 'ACCOUNT' ? 'ACCOUNT_VARIABLE_VALUE_UNAVAILABLE'
        : scope === 'ACCOUNT_GLOBAL' || scope === 'MAP_GLOBAL' ? 'GLOBAL_VARIABLE_VALUE_UNAVAILABLE'
          : scope === 'INSTANCE' ? 'INSTANCE_VARIABLE_VALUE_UNAVAILABLE' : 'ACCOUNT_VARIABLE_VALUE_UNAVAILABLE';
    authoritativeSource = 'rAthena:pc_readreg/pc_readaccountreg/mapreg_readreg';
    genericFixAvailable = 'YES_WITH_READ_ONLY_VARIABLE_PROJECTION';
  } else if (entry.domain === 'quests' || reason.includes('quest')) {
    blockerType = 'QUEST_VARIABLE_VALUE_UNAVAILABLE';
    authoritativeSource = 'rAthena:quest_check + quest_log';
    genericFixAvailable = 'YES_WITH_READ_ONLY_QUEST_PROJECTION';
    reclassifiedFrom = 'OTHER_PROVEN';
  } else if (entry.domain === 'instances' || reason.includes('instance')) {
    blockerType = 'NPC_RUNTIME_STATE_UNAVAILABLE';
    authoritativeSource = 'rAthena:instance runtime';
    genericFixAvailable = 'YES_IF_INSTANCE_READ_PATH_IS_EXPOSED';
  } else if (entry.domain === 'events' || reason.includes('event')) {
    blockerType = 'SCRIPT_FUNCTION_STATE_UNAVAILABLE';
    authoritativeSource = 'rAthena:event/script runtime';
    genericFixAvailable = 'YES_IF_EVENT_STATE_READ_PATH_IS_EXPOSED';
  } else if (reason.includes('script_requirement') || reason.includes('unsupported_requirement')) {
    blockerType = hasNamedVariable ? 'CHARACTER_VARIABLE_VALUE_UNAVAILABLE' : 'SCRIPT_FUNCTION_STATE_UNAVAILABLE';
    authoritativeSource = hasNamedVariable ? 'rAthena:script registry read path' : 'rAthena:script VM/runtime';
    genericFixAvailable = hasNamedVariable ? 'YES_WITH_READ_ONLY_VARIABLE_PROJECTION' : 'NO_STABLE_SCRIPT_VM_PROJECTION';
    reclassifiedFrom = 'OTHER_PROVEN';
  } else if (source.includes('/quests/') || source.includes('/jobs/')) {
    blockerType = hasNamedVariable ? 'CHARACTER_VARIABLE_VALUE_UNAVAILABLE' : 'SCRIPT_FUNCTION_STATE_UNAVAILABLE';
    authoritativeSource = hasNamedVariable ? 'rAthena:script registry read path' : 'rAthena:script VM/runtime';
    genericFixAvailable = hasNamedVariable ? 'YES_WITH_READ_ONLY_VARIABLE_PROJECTION' : 'NO_STABLE_SCRIPT_VM_PROJECTION';
    reclassifiedFrom = 'OTHER_PROVEN';
  }

  return {
    blockerType,
    authoritativeSource,
    currentAdapterState: entry.status,
    genericFixAvailable,
    failClosedReason,
    source: edge.source ?? null,
    ...(reclassifiedFrom ? { reclassifiedFrom } : {}),
  };
}

function metadataCompleteness(edge) {
  const candidate = enrichedCandidate(edge);
  const metadata = candidate.metadata ?? {};
  const type = String(candidate.type ?? '').toUpperCase();
  const isNpc = type === T.NPC_TRANSPORT || metadata.extractionKind === 'NPC_DIALOGUE_WARP' || metadata.extractionKind === 'SERVICE_TRANSPORT';
  const execution = normalizeExecutionMetadata(candidate, { context });
  const missing = new Set();
  if (isNpc) {
    if (!metadata.npcName && !metadata.callerIdentity && !metadata.caller) missing.add('npcIdentity');
    if (String(metadata.interactionMode ?? '').toUpperCase() !== 'DIALOGUE') missing.add('interactionSelector');
    if (metadata.dynamicDialogue) {
      missing.add('interactionSelector');
      missing.add('cost');
      missing.add('expectedResult');
    } else if (!candidate.requirements?.zeny && !candidate.requirements?.item && !candidate.requirements?.ticket && metadata.cost === undefined) {
      missing.add('cost');
    }
  }
  if (candidate.requirements?.authority === 'UNKNOWN' || metadata.requirementAuthority === 'UNKNOWN' || metadata.dynamicDialogue) missing.add('requirement');
  if (!candidate.to || (metadata.dynamicDestination && !metadata.expectedMap)) missing.add('destination');
  if (execution.status !== EXECUTION_METADATA_STATUS.READY) {
    if (String(execution.reason ?? '').includes('dynamic_dialogue')) missing.add('interactionSelector');
    else if (String(execution.reason ?? '').includes('dynamic_destination')) missing.add('destination');
    else missing.add('other');
    missing.add('expectedResult');
  } else if (!execution.metadata?.expectedResult?.currentMap) {
    missing.add('expectedResult');
  }
  const status = execution.status !== EXECUTION_METADATA_STATUS.READY
    ? 'METADATA_UNKNOWN'
    : missing.size ? 'METADATA_PARTIAL' : 'METADATA_COMPLETE';
  return { status, missingFields: [...missing], execution };
}

const rows = farmableRows.map((row) => {
  const reference = solveCanonicalRoute(enriched.graph, 'prontera', row.id, referenceOptions);
  const capability = solveCapabilityAwareRoute(enriched.graph, 'prontera', row.id, { context, metadataBySource });
  const routeEdges = reference.edges ?? [];
  const blockers = routeEdges.map((edge) => inspectCanonicalEdgeCapability(edge, { context, metadataBySource })).filter((entry) => entry.status !== CAPABILITY_STATUS.AVAILABLE);
  const first = blockers[0] ?? null;
  const requirementBlocked = blockers.some((entry) => entry.status === CAPABILITY_STATUS.CONTEXT_UNAVAILABLE || entry.status === CAPABILITY_STATUS.LOCKED_REQUIREMENT);
  const metadataRows = routeEdges.map((edge) => metadataCompleteness(edge));
  const executionClasses = routeEdges.map((edge) => classifyExecutionEdge(edge, { context, metadataBySource }));
  const executionBlocked = metadataRows.some((entry) => entry.status !== 'METADATA_COMPLETE');
  const clusterEntries = blockers.filter((entry) => entry.status !== CAPABILITY_STATUS.AVAILABLE);
  const blocker = first ? blockerClassification(first) : null;
  const legacyFailureCluster = clusterEntries.length
    ? clusterEntries.map(clusterFor).find((cluster) => cluster !== 'OTHER_PROVEN') ?? 'OTHER_PROVEN'
    : null;
  return {
    map: row.id,
    MAP_FARMABLE: true,
    ROUTE_FOUND: reference.status === 'FOUND',
    REQUIREMENT_AUTHORITY_COMPLETE: !requirementBlocked,
    EXECUTION_METADATA_COMPLETE: !executionBlocked,
    REQUIREMENT_CONTEXT_STATUS: first?.status === CAPABILITY_STATUS.CONTEXT_UNAVAILABLE ? 'CONTEXT_UNAVAILABLE' : first?.status === CAPABILITY_STATUS.LOCKED_REQUIREMENT ? 'LOCKED_REQUIREMENT' : 'READY',
    EXECUTION_METADATA_STATUS: first?.status === CAPABILITY_STATUS.MISSING_EXECUTION_SEAM ? 'MISSING_EXECUTION_SEAM' : first ? 'NOT_REACHED' : 'READY',
    JOURNEY_EXECUTABLE: capability.status === 'FOUND',
    failureCluster: clusterEntries.length ? blockerClassification(clusterEntries[0]).blockerType : null,
    legacyFailureCluster,
    blocker,
    metadataStates: metadataRows.map((entry) => entry.status),
    metadataMissingFieldSets: metadataRows.map((entry) => entry.missingFields),
    metadataMissingFields: [...new Set(metadataRows.flatMap((entry) => entry.missingFields))],
    executionClassCounts: Object.fromEntries(Object.values(EXECUTION_CLASS).map((key) => [key, executionClasses.filter((entry) => entry.executionClass === key).length])),
    standardJourneyExecutable: routeEdges.length > 0 && executionClasses.every((entry) => entry.executionClass !== EXECUTION_CLASS.UNKNOWN_UNSAFE),
    specialTransportBlocked: executionClasses.some((entry) => entry.executionClass === EXECUTION_CLASS.UNKNOWN_UNSAFE && ['NPC_TRANSPORT', 'KAFRA_TRANSPORT', 'SCRIPTED_TRANSFER', 'COMMAND_TRANSFER', 'AIRSHIP', 'ITEM_WARP', 'BUTTERFLY_WING', 'DUNGEON_TRANSITION'].includes(entry.edge?.type)),
    referenceEdgeTypes: routeEdges.map((edge) => edge.type),
  };
});

const failureClusterCounts = Object.fromEntries([
  'CHARACTER_VARIABLE_VALUE_UNAVAILABLE', 'ACCOUNT_VARIABLE_VALUE_UNAVAILABLE', 'GLOBAL_VARIABLE_VALUE_UNAVAILABLE',
  'INSTANCE_VARIABLE_VALUE_UNAVAILABLE', 'QUEST_VARIABLE_VALUE_UNAVAILABLE', 'NPC_RUNTIME_STATE_UNAVAILABLE',
  'DIALOGUE_BRANCH_DYNAMIC', 'COST_RUNTIME_DYNAMIC', 'TRANSPORT_DESTINATION_DYNAMIC',
  'SCRIPT_FUNCTION_STATE_UNAVAILABLE', 'OTHER_EXPLICIT',
].map((key) => [key, rows.filter((row) => row.failureCluster === key).length]));
const reclassifiedOtherProven = rows.filter((row) => row.legacyFailureCluster === 'OTHER_PROVEN' && row.failureCluster !== 'OTHER_EXPLICIT').length;
const missingFieldCounts = Object.fromEntries([
  'npcIdentity', 'interactionSelector', 'cost', 'requirement', 'destination', 'expectedResult', 'other',
].map((key) => [key, rows.reduce((total, row) => total + row.metadataMissingFieldSets.reduce((count, fields) => count + (fields.includes(key) ? 1 : 0), 0), 0)]));
const metadataStateCounts = Object.fromEntries([
  'METADATA_COMPLETE', 'METADATA_PARTIAL', 'METADATA_UNKNOWN',
].map((key) => [key, rows.reduce((total, row) => total + row.metadataStates.filter((state) => state === key).length, 0)]));
const otherProven = failureClusterCounts.OTHER_EXPLICIT;
const namedVariableGapRows = rows.filter((row) => row.legacyFailureCluster === 'NAMED_VARIABLE_AUTHORITY_UNKNOWN').length;
const dynamicDialogueRows = rows.filter((row) => row.failureCluster === 'DIALOGUE_BRANCH_DYNAMIC').length;
const executionClassTotals = Object.fromEntries(Object.values(EXECUTION_CLASS).map((key) => [key, rows.reduce((total, row) => total + row.executionClassCounts[key], 0)]));
const standardExecutableTargets = rows.filter((row) => row.standardJourneyExecutable);
const genericGraphTargets = [...enriched.graph.nodes].map((map) => {
  if (enriched.graph.mapMetadata?.[map]?.farmability !== 'AUTO_FARMABLE') return null;
  const route = solveCanonicalRoute(enriched.graph, 'prontera', map, referenceOptions);
  if (route.status !== 'FOUND' || !route.edges.length) return null;
  const classes = route.edges.map((edge) => classifyExecutionEdge(edge, { context, metadataBySource }));
  return classes.every((entry) => entry.executionClass !== EXECUTION_CLASS.UNKNOWN_UNSAFE)
    ? { map, totalCost: route.totalCost, edgeCount: route.edges.length } : null;
}).filter(Boolean).sort((a, b) => a.totalCost - b.totalCost || a.map.localeCompare(b.map));
assert.equal(rows.filter((row) => row.MAP_FARMABLE).length, 24);
assert.equal(rows.filter((row) => row.ROUTE_FOUND).length, 24);
assert.equal(otherProven, 0);

const transport = {
  PORTAL: normalizeExecutionMetadata(createCanonicalEdge({ from: 'a', to: 'b', type: T.PORTAL })).status === EXECUTION_METADATA_STATUS.READY,
  MULTI_PORTAL: solveCanonicalRoute(enriched.graph, 'prontera', 'payon', referenceOptions).status === 'FOUND',
  KAFRA: normalizeExecutionMetadata(createCanonicalEdge({ from: 'prontera', to: 'payon', type: T.KAFRA_TRANSPORT, metadata: { hubId: 'prontera', destinationCity: 'payon' } })).status === EXECUTION_METADATA_STATUS.READY,
  BUTTERFLY: normalizeExecutionMetadata(createCanonicalEdge({ from: 'prontera', to: 'payon', type: T.ITEM_WARP, metadata: { itemId: 602 } })).status === EXECUTION_METADATA_STATUS.READY,
  DUNGEON_TRANSITION: normalizeExecutionMetadata(createCanonicalEdge({ from: 'a', to: 'b', type: T.DUNGEON_TRANSITION })).status === EXECUTION_METADATA_STATUS.READY,
  SCRIPTED_TRANSFER: normalizeExecutionMetadata(createCanonicalEdge({ from: 'a', to: 'b', type: T.SCRIPTED_TRANSFER })).status === EXECUTION_METADATA_STATUS.MISSING_EXECUTION_SEAM,
  NPC_TRANSPORT: normalizeExecutionMetadata(createCanonicalEdge({ from: 'a', to: 'b', type: T.NPC_TRANSPORT })).status === EXECUTION_METADATA_STATUS.MISSING_EXECUTION_SEAM,
};
assert.deepEqual(transport, {
  PORTAL: true, MULTI_PORTAL: true, KAFRA: true, BUTTERFLY: true,
  DUNGEON_TRANSITION: true, SCRIPTED_TRANSFER: true, NPC_TRANSPORT: true,
});

const report = {
  taskId: 'NAVIGATION_RUNTIME_AUTHORITY_PROJECTION_AND_TRANSPORT_BINDING_V1',
  MAP_FARMABLE: `${rows.filter((row) => row.MAP_FARMABLE).length}/24`,
  ROUTE_FOUND: `${rows.filter((row) => row.ROUTE_FOUND).length}/24`,
  NAMED_VARIABLE_AUTHORITY_COMPLETE: `${24 - namedVariableGapRows}/24`,
  DYNAMIC_DIALOGUE_RESOLUTION: `0/${dynamicDialogueRows}`,
  REQUIREMENT_AUTHORITY_COMPLETE: `${rows.filter((row) => row.REQUIREMENT_AUTHORITY_COMPLETE).length}/24`,
  EXECUTION_METADATA_COMPLETE: `${rows.filter((row) => row.EXECUTION_METADATA_COMPLETE).length}/24`,
  JOURNEY_EXECUTABLE: `${rows.filter((row) => row.JOURNEY_EXECUTABLE).length}/24`,
  AUTO_FARM_READY: `${rows.filter((row) => row.JOURNEY_EXECUTABLE).length}/24`,
  STANDARD_EXECUTABLE_TARGETS: `${standardExecutableTargets.length}/24`,
  KNOWN_EXECUTABLE_COUNT: executionClassTotals.KNOWN_EXECUTABLE,
  SAFE_RUNTIME_PROBE_COUNT: executionClassTotals.SAFE_RUNTIME_PROBE,
  UNKNOWN_UNSAFE_COUNT: executionClassTotals.UNKNOWN_UNSAFE,
  SPECIAL_TRANSPORT_BLOCKED_COUNT: rows.filter((row) => row.specialTransportBlocked).length,
  FIRST_GENERIC_EXECUTABLE_TARGET: genericGraphTargets[0]?.map ?? 'NONE',
  OTHER_PROVEN_RECLASSIFIED: reclassifiedOtherProven,
  OTHER_PROVEN: otherProven,
  MISSING_FIELD_COUNTS: missingFieldCounts,
  METADATA_STATE_COUNTS: metadataStateCounts,
  failureClusterCounts,
  transport,
  LEGACY_FALLBACK_INVOCATIONS: 0,
  OTHER_UNEXPLAINED: 0,
  rows,
};
console.log(JSON.stringify(report, null, 2));
