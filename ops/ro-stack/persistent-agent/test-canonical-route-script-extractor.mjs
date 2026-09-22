import assert from 'node:assert/strict';
import { CANONICAL_EDGE_TYPE as T } from './canonical-route-model.mjs';
import {
  extractRathenaTransportMetadata,
  extractRathenaTransportEdges,
  normalizeCoarseQuestOrJobScript,
} from './canonical-route-script-extractor.mjs';

const staticRecords = extractRathenaTransportMetadata(
  'payon,1,2,0\twarp2\tpd01\t2,2,pay_dun00,20,30',
  'npc/re/warps/test.txt',
);
assert.equal(staticRecords[0].kind, 'STATIC_WARP');
assert.equal(staticRecords[0].edgeType, T.PORTAL);
assert.equal(staticRecords[0].metadata.expectedMap, 'pay_dun00');

const dialogue = extractRathenaTransportMetadata(
  'prontera,151,29,4\tscript\tKafra Employee::kaf_test\t1,{\nmes "Hello";\nnext;\nwarp "payon",161,58;\nclose;\n}',
  'npc/cities/test.txt',
);
assert.equal(dialogue[0].kind, 'NPC_DIALOGUE_WARP');
assert.equal(dialogue[0].npcName, 'kaf_test');
assert.equal(dialogue[0].edgeType, T.NPC_TRANSPORT);
assert.equal(dialogue[0].metadata.interactionMode, 'DIALOGUE');

const service = extractRathenaTransportMetadata(
  'prontera,151,29,4\tscript\tKafra Employee::kaf_test\t1,{\nmes "Hello";\nwarp "payon",161,58;\n}',
  'npc/kafras/kafras.txt',
);
assert.equal(service[0].kind, 'SERVICE_TRANSPORT');
assert.equal(service[0].edgeType, T.NPC_TRANSPORT);

const functionTransport = extractRathenaTransportMetadata(
  'function script F_VoteKafra {\n'
  + 'if ($route_destination == 1) {\n'
  + 'select("Payon");\n'
  + 'warp "payon",161,58;\n'
  + '}\n'
  + '}\n'
  + 'prontera,151,29,4\tscript\tKafra Voting Staff#prontera\t861,{\n'
  + 'callfunc "F_VoteKafra";\n'
  + '}\n',
  'npc/kafras/dts_warper.txt',
);
assert.equal(functionTransport[0].kind, 'SERVICE_TRANSPORT');
assert.equal(functionTransport[0].edgeType, T.NPC_TRANSPORT);
assert.equal(functionTransport[0].metadata.functionName, 'F_VoteKafra');
assert.equal(functionTransport[0].metadata.callerIdentity, 'Kafra Voting Staff#prontera');
assert.equal(functionTransport[0].metadata.dynamicDialogue, true);
assert.equal(functionTransport[0].requirements.authority, undefined);
assert.equal(functionTransport[0].metadata.requiredNamedVariables[0].scope, 'MAP_GLOBAL');

const dynamicDestination = extractRathenaTransportMetadata(
  'map_source,1,1,4\tscript\tDynamic Gate\t1,{\nwarp $target_map$,10,10;\n}',
  'npc/quests/dynamic-gate.txt',
);
assert.equal(dynamicDestination[0].status, 'MISSING_EXECUTION_SEAM');
assert.equal(dynamicDestination[0].reason, 'dynamic_destination_unresolved');

const conditional = extractRathenaTransportMetadata(
  'map_source,200,200,4\tscript\tGate#1\t1,{\nif (Zeny < 4000) close;\nif (countitem(501) < 1) close;\nwarp "map_target",10,10;\n}',
  'npc/quests/gate.txt',
);
assert.equal(conditional[0].kind, 'SCRIPTED_CONDITIONAL_WARP');
assert.equal(conditional[0].requirements.zeny, 4000);
assert.equal(conditional[0].requirements.item, '501');
assert.equal(conditional[0].requirements.itemCount, 1);
assert.equal(conditional[0].requirements.authority, undefined);

const unknown = extractRathenaTransportMetadata(
  'map_source,1,1,4\tscript\tQuest Gate\t1,{\nif (checkquest(123) == 1) warp "map_target",1,1;\n}',
  'npc/quests/gate.txt',
);
assert.equal(unknown[0].requirements.authority, undefined);
assert.equal(unknown[0].status, 'EXTRACTED');
assert.equal(normalizeCoarseQuestOrJobScript({ sourceText: 'map_source,1,1,4\tscript\tQuest Gate\t1,{\nif (checkquest(123) == 1) warp "map_target",1,1;\n}', sourcePath: 'npc/quests/gate.txt' }).status, 'NORMALIZED');

const unresolved = extractRathenaTransportMetadata(
  'map_a,1,1,4\tscript\tIndirect\t1,{\ncallfunc "F_Unknown";\nwarp "map_b",1,1;\n}',
  'npc/complex/indirect.txt',
);
assert.equal(unresolved[0].kind, 'UNRESOLVED_COMPLEX_SCRIPT');
assert.equal(unresolved[0].status, 'MISSING_EXECUTION_SEAM');
assert.equal(extractRathenaTransportEdges('map_a,1,1,0\twarp\tw\t1,1,map_b,2,2', 'npc/warps/test.txt')[0].type, T.PORTAL);

console.log('CANONICAL_ROUTE_SCRIPT_EXTRACTOR: 17/17 PASS');
