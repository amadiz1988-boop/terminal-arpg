import { commandWriteGrant, enqueueCommand, registeredQueue } from './fixtures/command-gate-runtime.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {allocationPayload} from '../ops/ro-stack/command-admission.mjs';
import {ITEM_ACTIONS} from '../ops/ro-stack/command-table.mjs';
import {SERVER_AGENT_OWNER} from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import {createPushReadModel} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {projectLiveSnapshot} from '../ops/ro-stack/web-observation.mjs';
import {assertHandlerNativeWaitAllowed,withLegacyHandlerNativeWaitPermit} from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import {activeRequestIntent} from '../ops/ro-stack/command-request-intent.mjs';
import {buildCommandView, createCommandResultPush} from '../ops/ro-stack/command-result-push.mjs';

// Live weight: the real push read model projects an accepted Native frame. --ammo: the real
// Dashboard command functions run against SQL / broker doubles; neither starts a service.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + readFileSync(new URL('../ops/ro-stack/character-query.mjs', import.meta.url), 'utf8');
function actualFunction(name) {
  const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, `missing Dashboard function ${name}`);
  return match[0];
}
const actualLine = (prefix) => source.split(/\r?\n/).find((line) => line.startsWith(prefix)) ?? assert.fail(`missing Dashboard line ${prefix}`);
if (process.argv.includes('--ammo')) {
  await ammoRegression();
} else {
// G8L-211: the live snapshot is read only from the accepted Native frame (push read model); the
// persistent_agent_live_status SQL read this test used to drive no longer exists. Native weight
// is the frame's `weight: [current, max]` pair. There is no age-based staleness any more (no
// polling); a gone / released character or a down hub empties the relay mirror (covered by
// test-pa-notify-liveness.mjs), so here a missing mirror must simply yield no snapshot.
let weight = [5490, 20300], missing = false;
let checks = 0;
const test = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const account = {accountId: 2000163, characterId: 150105, characterName: 'Test player'};
const frame = () => ({epoch: 'e1', seq: 1, updatedAt: 1, sentAt: {},
  f: {rev: 1607, map: 'g8l_hub', x: 23, y: 18, phase: 'IDLE', zeny: 9925, ...(weight ? {weight} : {}), inv: {gen: 247, d: []}}});
const model = createPushReadModel({mirror: id => (missing || id !== 150105 ? null : frame())});
const snapshot = () => model.snapshot(account);
await test('Native frame weight reaches Player inventory projection without unit conversion', async () => {
  const result = projectLiveSnapshot(snapshot(), 'INVENTORY_PAGE');
  assert.equal(result.weight, 5490); assert.equal(result.maxWeight, 20300);
  assert.equal(result.domainRevisions.inventory, 247);
});
await test('authoritative zero weight remains zero with nonzero capacity', async () => {
  weight = [0, 20300]; const result = snapshot(); assert.equal(result.weight, 0); assert.equal(result.maxWeight, 20300);
});
await test('weight changes propagate from the next Native frame', async () => {
  weight = [18270, 21000]; const result = snapshot();
  assert.equal(result.weight, 18270); assert.equal(result.maxWeight, 21000);
});
await test('a frame without weight does not fabricate a zero capacity', async () => {
  weight = null; const result = snapshot();
  assert.equal('weight' in result, false); assert.equal('maxWeight' in result, false);
  weight = [5490, 20300];
});
await test('missing mirror does not produce a live snapshot', async () => {
  missing = true; assert.equal(snapshot(), null); missing = false;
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
        assert.ok(query.trimEnd().endsWith('SELECT ROW_COUNT(), LAST_INSERT_ID();'), 'one write that reports the affected rows and the new command_seq');
        stored={commandId:m[1],charId:Number(m[2]),action:m[3],payload:JSON.parse(m[4]),hash:m[5],revision:Number(m[6]),seq:writes};
        return '1	'+stored.seq;
      }
      if (query.startsWith('SELECT c.command_id,')) {
        assert.ok(stored);
        if (query.includes(',c.payload_hash,s.account_id')) {
          assert.ok(query.includes(`c.command_id IN ('${stored.commandId}')`), 'admission reads the stored id once, owner checked in code');
          return [stored.commandId,stored.charId,stored.action,stored.revision,status,'',resultRevision,'','',stored.seq,'',stored.hash,2000102].join('\t');
        }
        assert.match(query, /c.char_id=150069 AND s.account_id=2000102/);
        return [stored.commandId,stored.charId,stored.action,stored.revision,status,'',resultRevision,'','',stored.seq,''].join('\t');
      }
      assert.fail('unexpected query in source double');
    };
    const context = vm.createContext({
      // Real guard API (no HTTP scope here, so legal): the extracted Dashboard source calls it at wait entries.
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      ITEM_ACTIONS,
      createHash, sql, commandWriteGrant, enqueueCommand, allocationPayload, SERVER_AGENT_OWNER, runtimeMode:'production', nativeSupplyPolicyCommandEnabled:false,
      farmOperations:{assertCurrent(){}}, ownershipActions:new Set(['equip_item','unequip_item']),
      rolloutGatedActions:new Set(), isKafraAction:()=>false, isGachaAction:()=>false,
      CHAT_ACTIONS:new Set(), EMOTION_ACTIONS:new Set(), AUCTION_ACTIONS:{},
      notifyPersistentAgentCommand(){}, worldTree:{ownsAction:()=>false},
      // G8L-211: command wake hints go to the push broker; the double only records that they are legal calls.
      // G8L-211 P-ASYNC-Q: the authoritative revision is the Native one on the relay mirror (null = no mirror).
      stateSseBroker:{expectWake(){},clearWake(){},
        relay:{healthy:true,position:()=>revision===null?null:{epoch:'e1',f:{owner:'SERVER_AGENT',rev:revision}}},
        live:{mirror:()=>revision===null?null:{epoch:'e1',f:{owner:'SERVER_AGENT',rev:revision}}}},
      buildCommandView,
      // W2-A: the real in-flight registry and admission read, over the same SQL double and a broker without viewers.
      commandResultPush:createCommandResultPush({sql, broker:{settings:{commandSource:'web'}, byCharacter:new Map()},
        conflictError:() => Object.assign(new Error('idempotency_conflict'), {statusCode:409})}),
      // W2-A: queueOwnershipCommand asks the real request-intent registry for a held payload hash (none here, so the hash is computed).
      activeRequestIntent,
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
    vm.runInContext(catalog[0]+'\n'+actualLine('const STATE_REVISION = ')+'\n'+['catalogEntry','inventoryItemFacts','serverAgentInventoryItems','findInventoryEntry',
      'parseOwnershipCommandRow','readOwnershipCommand','ownershipCommandReadback','buildAgentCommandInsertSql','queueOwnershipCommand','queueItemAction']
      .map(actualFunction).join('\n'),context,{timeout:1000});
    context.queueOwnershipCommand = registeredQueue(context.queueOwnershipCommand);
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
      revision=null;await assert.rejects(equip(),/系統狀態暫時無法讀取/);
      revision=-1;await assert.rejects(equip(),/stale_revision/);assert.equal(writes,0);
    });
    await test('queued and final command projection stay separate',async()=>{
      const queued=await equip();assert.equal(queued.status,'QUEUED');
      status='CONFIRMED';resultRevision=102;
      const final=await context.readOwnershipCommand(account,150069,commandId);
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
