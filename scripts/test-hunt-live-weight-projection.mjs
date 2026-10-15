import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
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
if (process.argv.includes('--ammo')) {
  await ammoRegression();
} else {
let weight = 5490, maxWeight = 20300, age = 100, resident = 1, missing = false;
let checks = 0;
const test = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const context = vm.createContext({
  createLiveStatusView, LIVE_STATUS_SOURCE, LIVE_STATUS_MAX_AGE_MS: 15000, SERVER_AGENT_OWNER: 'SERVER_AGENT',
  runtimeMode: 'production',
  sql: async query => {
    assert.match(query, /,weight,max_weight,\(SELECT s\.target_rules [^]*?\) FROM persistent_agent_live_status WHERE char_id=150105 LIMIT 1;/);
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
}

async function ammoRegression() {
  const results = [];
  const firstFailedLayer = 'API';
  let currentTest = 'source setup';
  const deadline = setTimeout(() => {
    console.log(JSON.stringify({result:'FAIL',firstFailedLayer,currentTest,error:'source test timeout'}));
    process.exit(1);
  }, 5000);
  try {
    const catalog = source.match(/^const inventoryCatalog = \{[^]*?^};/m);
    assert.ok(catalog, 'missing real inventory catalog');
    const account = {accountId:2000102,characterId:150069};
    const commandId = '10600000-0000-4000-8000-000000000001';
    let row, revision, restriction, stored, status, resultRevision, writes;
    const reset = (changes = {}) => {
      row = {itemId:13200,inventoryIndex:7,inventoryGeneration:40,amount:500,
        equipMask:0,identified:true,refine:0,cardIds:[],...changes};
      revision=100; restriction=null; stored=null; status='QUEUED'; resultRevision=''; writes=0;
    };
    reset();
    // This double accepts only the real command enqueue/readback queries. It
    // never connects to SQL, starts Dashboard, or executes a Native command.
    const sql = async query => {
      if (query.startsWith('INSERT IGNORE INTO persistent_agent_command ')) {
        const m = query.match(/VALUES \('([^']+)',(\d+),'([^']+)','([^']+)','([^']+)',(\d+),'QUEUED',/);
        assert.ok(m, 'unexpected enqueue shape'); writes++;
        stored={commandId:m[1],charId:Number(m[2]),action:m[3],payload:JSON.parse(m[4]),hash:m[5],revision:Number(m[6])};
        return '';
      }
      if (query.startsWith('SELECT c.command_id,')) {
        assert.ok(stored); assert.match(query, /c.char_id=150069 AND s.account_id=2000102/);
        return [stored.commandId,stored.charId,stored.action,stored.revision,status,'',resultRevision,'',''].join('\t');
      }
      if (query.startsWith('SELECT payload_hash FROM persistent_agent_command ')) return stored.hash;
      assert.fail('unexpected query in source double');
    };
    const context = vm.createContext({
      createHash, sql, runtimeMode:'production', nativeSupplyPolicyCommandEnabled:false,
      farmOperations:{assertCurrent(){}}, ownershipActions:new Set(['equip_item','unequip_item']),
      rolloutGatedActions:new Set(), isKafraAction:()=>false, isGachaAction:()=>false,
      CHAT_ACTIONS:new Set(), EMOTION_ACTIONS:new Set(), AUCTION_ACTIONS:{},
      notifyPersistentAgentCommand(){}, worldTree:{ownsAction:()=>false},
      commandIdPattern:/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,
      escapeSql:value=>String(value).replaceAll("'", "''"),
      HttpError:class extends Error {constructor(status,code){super(code);this.status=status;}},
      equipmentCatalog:{}, indexedCatalogEntry:()=>null, resolveItemAsset:()=>null,
      localizedItemName:(_id,name)=>name, equipmentRestriction:()=>restriction,
      instanceId:()=> 'source-double',
      readAgentStateRow:async()=>revision===null?null:{revision},
      currentCharacterLiveSnapshot:async()=>({serverAgentReadModel:true,jobId:24,
        inventory:context.serverAgentInventoryItems({inventory:[row]},24)}),
    });
    vm.runInContext(catalog[0]+'\n'+['catalogEntry','serverAgentInventoryItems','findInventoryEntry',
      'parseOwnershipCommandRow','getOwnershipCommand','buildAgentCommandInsertSql','queueOwnershipCommand','queueItemAction']
      .map(actualFunction).join('\n'),context,{timeout:1000});
    const projection = () => context.serverAgentInventoryItems({inventory:[row]},24)[0];
    const equip = (input={}) => context.queueItemAction(account,{action:'equip',
      inventoryIndex:row.inventoryIndex,inventoryGeneration:row.inventoryGeneration,commandId,...input});
    const payload = expected => assert.deepEqual(JSON.parse(JSON.stringify(stored.payload)),expected);
    const test = async (name,fn) => {currentTest=name;reset();await fn();results.push(name);};
    await test('Bullet category permits normal equip with server-resolved identity',async()=>{
      assert.equal(projection().category,'equipment'); assert.equal(projection().equippable,true);
      const result=await equip({itemId:909,expectedRevision:9999,equipMask:32768});
      payload({itemId:13200,inventoryIndex:7,inventoryGeneration:40});
      assert.equal(stored.action,'equip_item'); assert.equal(stored.revision,100);
      assert.equal(result.status,'QUEUED'); assert.equal(result.resultingRevision,null);
      assert.equal(writes,1); assert.equal(projection().equipMask,0);
    });
    await test('next fresh snapshot supplies new index generation and state revision',async()=>{
      row.inventoryIndex=11;row.inventoryGeneration=41;revision=101;
      await equip();payload({itemId:13200,inventoryIndex:11,inventoryGeneration:41});
      assert.equal(stored.revision,101);
    });
    await test('ordinary etc item remains rejected before enqueue',async()=>{
      row.itemId=909;assert.equal(projection().category,'etc');assert.equal(projection().equippable,false);
      await assert.rejects(equip(),/此裝備目前無法穿上/);assert.equal(writes,0);
    });
    await test('caller-observed stale generation is retained for Native rejection',async()=>{
      row.inventoryGeneration=41;await equip({inventoryGeneration:40});
      payload({itemId:13200,inventoryIndex:7,inventoryGeneration:40});
    });
    await test('missing index and existing equip restrictions reject before enqueue',async()=>{
      await assert.rejects(equip({inventoryIndex:99}),/尚未同步此道具/);
      restriction='job restriction double';await assert.rejects(equip(),/job restriction double/);
      restriction=null;row.equipMask=32768;await assert.rejects(equip(),/目前無法穿上/);
      assert.equal(writes,0);
    });
    await test('missing or invalid authoritative state cannot enqueue',async()=>{
      revision=null;await assert.rejects(equip(),/SERVER_AGENT 狀態不可用/);
      revision=-1;await assert.rejects(equip(),/stale_revision/);assert.equal(writes,0);
    });
    await test('queued and final command projection stay separate',async()=>{
      const queued=await equip();assert.equal(queued.status,'QUEUED');
      status='CONFIRMED';resultRevision=102;
      const final=await context.getOwnershipCommand(account,150069,commandId);
      assert.equal(final.status,'CONFIRMED');assert.equal(final.resultingRevision,102);
      assert.equal(projection().equipMask,0); // The receipt double is not a Native equip proof.
    });
    console.log(JSON.stringify({result:'PASS',firstFailedLayer:null,checks:results.length,tests:results,
      layer:'SOURCE_ACTUAL_FUNCTIONS_WITH_DOUBLES',nativeExecuted:false,sqlExecuted:false,productionTouched:false}));
  } catch (error) {
    console.log(JSON.stringify({result:'FAIL',firstFailedLayer,currentTest,checks:results.length,error:error.message}));
    process.exitCode=1;
  } finally {clearTimeout(deadline);}
}
