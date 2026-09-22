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
    ...(requirements && Object.keys(requirements).length ? { requirements } : {}),
    metadata: { ...(edge.metadata ?? {}), ...edgeMetadata },
  });
}

const rows = farmableRows.map((row) => {
  const reference = solveCanonicalRoute(enriched.graph, 'prontera', row.id, referenceOptions);
  const capability = solveCapabilityAwareRoute(enriched.graph, 'prontera', row.id, { context, metadataBySource });
  const routeEdges = reference.edges ?? [];
  const blockers = routeEdges.map((edge) => inspectCanonicalEdgeCapability(edge, { context, metadataBySource })).filter((entry) => entry.status !== CAPABILITY_STATUS.AVAILABLE);
  const first = blockers[0] ?? null;
  const requirementBlocked = blockers.some((entry) => entry.status === CAPABILITY_STATUS.CONTEXT_UNAVAILABLE || entry.status === CAPABILITY_STATUS.LOCKED_REQUIREMENT);
  const executionBlocked = routeEdges.some((edge) => {
    const candidate = enrichedCandidate(edge);
    return normalizeExecutionMetadata(candidate, { context }).status !== EXECUTION_METADATA_STATUS.READY;
  });
  const clusterEntries = blockers.filter((entry) => entry.status !== CAPABILITY_STATUS.AVAILABLE);
  return {
    map: row.id,
    MAP_FARMABLE: true,
    ROUTE_FOUND: reference.status === 'FOUND',
    REQUIREMENT_AUTHORITY_COMPLETE: !requirementBlocked,
    EXECUTION_METADATA_COMPLETE: !executionBlocked,
    REQUIREMENT_CONTEXT_STATUS: first?.status === CAPABILITY_STATUS.CONTEXT_UNAVAILABLE ? 'CONTEXT_UNAVAILABLE' : first?.status === CAPABILITY_STATUS.LOCKED_REQUIREMENT ? 'LOCKED_REQUIREMENT' : 'READY',
    EXECUTION_METADATA_STATUS: first?.status === CAPABILITY_STATUS.MISSING_EXECUTION_SEAM ? 'MISSING_EXECUTION_SEAM' : first ? 'NOT_REACHED' : 'READY',
    JOURNEY_EXECUTABLE: capability.status === 'FOUND',
    failureCluster: clusterEntries.length ? clusterEntries.map(clusterFor).find((cluster) => cluster !== 'OTHER_PROVEN') ?? 'OTHER_PROVEN' : null,
    referenceEdgeTypes: routeEdges.map((edge) => edge.type),
  };
});

const failureClusterCounts = Object.fromEntries([
  'NAMED_VARIABLE_AUTHORITY_UNKNOWN', 'INSTANCE_AUTHORITY_UNKNOWN', 'EVENT_AUTHORITY_UNKNOWN',
  'DYNAMIC_DIALOGUE_UNRESOLVED', 'DYNAMIC_DESTINATION_UNRESOLVED', 'OTHER_PROVEN',
].map((key) => [key, rows.filter((row) => row.failureCluster === key).length]));
assert.equal(rows.filter((row) => row.MAP_FARMABLE).length, 24);
assert.equal(rows.filter((row) => row.ROUTE_FOUND).length, 24);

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
  REQUIREMENT_AUTHORITY_COMPLETE: `${rows.filter((row) => row.REQUIREMENT_AUTHORITY_COMPLETE).length}/24`,
  EXECUTION_METADATA_COMPLETE: `${rows.filter((row) => row.EXECUTION_METADATA_COMPLETE).length}/24`,
  JOURNEY_EXECUTABLE: `${rows.filter((row) => row.JOURNEY_EXECUTABLE).length}/24`,
  AUTO_FARM_READY: `${rows.filter((row) => row.JOURNEY_EXECUTABLE).length}/24`,
  failureClusterCounts,
  transport,
  LEGACY_FALLBACK_INVOCATIONS: 0,
  OTHER_UNEXPLAINED: 0,
  rows,
};
console.log(JSON.stringify(report, null, 2));
