import assert from 'node:assert/strict';
import { CANONICAL_EDGE_TYPE as T, createCanonicalEdge } from './canonical-route-model.mjs';
import { normalizeExecutionMetadata, confirmAuthoritativeExecutionResult, EXECUTION_METADATA_STATUS } from './canonical-route-execution-metadata.mjs';
import { createRouteRequirementContext } from './canonical-route-requirement-context.mjs';

const edge = (input) => createCanonicalEdge({ from: 'prontera', to: 'payon', ...input });

assert.equal(normalizeExecutionMetadata(edge({ type: T.PORTAL, metadata: { x: 1, y: 2, toX: 3, toY: 4 } })).status, EXECUTION_METADATA_STATUS.READY);
const kafra = normalizeExecutionMetadata(edge({ type: T.KAFRA_TRANSPORT, metadata: { hubId: 'prontera', destinationCity: 'payon' } }));
assert.equal(kafra.status, EXECUTION_METADATA_STATUS.READY);
assert.equal(kafra.metadata.npc.name, 'kaf_prontera2');
assert.equal(kafra.metadata.dialogue.cityMenuIndex, 3);
assert.equal(normalizeExecutionMetadata(edge({ type: T.NPC_TRANSPORT })).status, EXECUTION_METADATA_STATUS.MISSING_EXECUTION_SEAM);
const npc = normalizeExecutionMetadata(edge({ type: T.NPC_TRANSPORT, metadata: { npcName: 'Warper#1', npcMap: 'prontera', interactionMode: 'DIALOGUE' } }));
assert.equal(npc.status, EXECUTION_METADATA_STATUS.READY);
const dynamicEdge = edge({ type: T.NPC_TRANSPORT, metadata: {
  npcName: 'Kafra Voting Staff#prontera', npcMap: 'prontera', interactionMode: 'DIALOGUE',
  dynamicDialogue: true, functionName: 'F_VoteKafra', requiredNamedVariables: [{ scope: 'MAP_GLOBAL', key: 'route_destination' }],
} });
assert.equal(normalizeExecutionMetadata(dynamicEdge).reason, 'dynamic_dialogue_unresolved');
const dynamicContext = createRouteRequirementContext({
  freshness: { overall: 'FRESH', domains: { namedVariables: 'FRESH' } },
  namedVariables: [{ scope: 'MAP_GLOBAL', key: 'route_destination', value: 1, authority: 'rAthena:mapreg_readreg', freshness: 'FRESH' }],
});
assert.equal(normalizeExecutionMetadata(dynamicEdge, { context: dynamicContext }).status, EXECUTION_METADATA_STATUS.READY);
const butterfly = normalizeExecutionMetadata(edge({ type: T.ITEM_WARP, metadata: { itemId: 602, saveMap: 'prontera' } }));
assert.equal(butterfly.status, EXECUTION_METADATA_STATUS.READY);
assert.equal(butterfly.metadata.item.quantityConsumed, false);
assert.equal(normalizeExecutionMetadata(edge({ type: T.ITEM_WARP, metadata: { itemId: 601 } })).reason, 'fly_wing_is_local_hunting_only');
assert.equal(normalizeExecutionMetadata(edge({ type: T.SCRIPTED_TRANSFER, metadata: { serverCommand: 'warp_to_map', arguments: 'payon' } })).status, EXECUTION_METADATA_STATUS.READY);
assert.equal(normalizeExecutionMetadata(edge({ type: T.SCRIPTED_TRANSFER })).reason, 'server_command_execution_seam');
assert.equal(normalizeExecutionMetadata(edge({ type: T.AIRSHIP })).reason, 'airship_identity_or_command_missing');
assert.equal(normalizeExecutionMetadata(edge({ type: T.AIRSHIP, metadata: { npcName: 'Airship Captain', npcMap: 'izlude' } })).status, EXECUTION_METADATA_STATUS.READY);

const confirmed = confirmAuthoritativeExecutionResult(npc.metadata, { currentMap: 'payon', interactionAccepted: true });
assert.equal(confirmed.status, 'CONFIRMED');
assert.equal(confirmAuthoritativeExecutionResult(npc.metadata, { currentMap: 'prontera', interactionAccepted: true }).reason, 'arrival_map_mismatch');

console.log('CANONICAL_ROUTE_EXECUTION_METADATA: 12/12 PASS');
