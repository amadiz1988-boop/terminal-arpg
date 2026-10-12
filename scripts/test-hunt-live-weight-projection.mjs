import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createLiveStatusView, LIVE_STATUS_SOURCE} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {projectLiveSnapshot} from '../ops/ro-stack/web-observation.mjs';

// Execute the real Dashboard read/parser/snapshot functions without starting a
// service or connecting to SQL. The SQL double represents the Native read model.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
function actualFunction(name) {
  const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, `missing Dashboard function ${name}`);
  return match[0];
}
let weight = 5490, maxWeight = 20300, age = 100, resident = 1, missing = false;
let checks = 0;
const test = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const context = vm.createContext({
  createLiveStatusView, LIVE_STATUS_SOURCE, LIVE_STATUS_MAX_AGE_MS: 15000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
  runtimeMode: 'production',
  sql: async query => {
    assert.match(query, /,weight,max_weight FROM persistent_agent_live_status WHERE char_id=150105 LIMIT 1;/);
    if (missing) return '';
    return [150105,2000163,1607,resident,102,102,23,23,9925,'g8l_hub',23,18,'IDLE',501,0,
      'SERVER_AGENT','SERVER_AGENT','PERSISTENT_IDLE','IDLE','2026-10-09 04:00:00',age,weight,maxWeight].join('\t');
  },
  persistentAgentLiveStatusSchemaUnavailable: () => false,
  queryCharacter: async () => ({name:'Test player',classId:0,baseLevel:13,jobLevel:10}),
  readServerAgentReadModel: async () => ({character:{classId:0,inventoryGeneration:247},skills:[],entities:[],quests:[]}),
  readServerAgentDialog: async () => null,
  serverAgentInventoryItems: () => [], serverAgentNpcDialog: () => null,
});
vm.runInContext(['parsePersistentAgentLiveStatusRow','readPersistentAgentLiveStatusRow',
  'readPersistentAgentLiveStatusView','currentCharacterLiveSnapshot'].map(actualFunction).join('\n') +
  '\nasync function readCharacterControllerStatus() { return {available:true,controller:SERVER_AGENT_OWNER,liveStatus:await readPersistentAgentLiveStatusView(150105)}; }', context);
const snapshot = () => vm.runInContext('currentCharacterLiveSnapshot({accountId:2000163,characterId:150105}, "fixture",15000)',context);
await test('Native SQL columns reach Player inventory projection without unit conversion', async () => {
  const result = projectLiveSnapshot(await snapshot(),'INVENTORY_PAGE');
  assert.equal(result.weight,5490); assert.equal(result.maxWeight,20300);
  assert.equal(result.domainRevisions.inventory,247);
});
await test('authoritative zero weight remains zero with nonzero capacity', async () => {
  weight=0; const result=await snapshot(); assert.equal(result.weight,0); assert.equal(result.maxWeight,20300);
});
await test('weight changes propagate from the next Native row', async () => {
  weight=18270; maxWeight=21000; const result=await snapshot();
  assert.equal(result.weight,18270); assert.equal(result.maxWeight,21000);
});
await test('stale Native row does not produce a live snapshot',async()=>{
  age=15001; assert.equal(await snapshot(),null); age=100;
});
await test('nonresident Native row does not produce a live snapshot',async()=>{
  resident=0; assert.equal(await snapshot(),null); resident=1;
});
await test('missing Native row does not fabricate a zero capacity snapshot',async()=>{
  missing=true; assert.equal(await snapshot(),null); missing=false;
});
console.log(`HUNT_LIVE_WEIGHT_PROJECTION_PASS checks=${checks}`);
