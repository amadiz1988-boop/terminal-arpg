import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
import {createG95ReadbackAdapter,inspectProjection,G97_EXECUTOR_DIGEST} from './lib/g95-native-readback.mjs';
import {equipmentOfflinePlan} from './lib/g95-equipment-offline-plan.mjs';
import {verifyFunctionalRoundtrip} from './lib/g95-functional-acceptance.mjs';
import {AcceptanceBarrier} from './lib/g95-acceptance-harness.mjs';
import {compareRestoration} from './lib/g95-restoration-contract.mjs';
const root=process.env.G95_G97_ROOT;assert.ok(root,'PINNED_G97_ROOT_REQUIRED');
const imp=p=>import(pathToFileURL(join(root,p)));
const {executeSpec,executorIdentity}=await imp('scripts/lib/unified-test/core.mjs');
const {Blocked}=await imp('scripts/lib/unified-test/contracts.mjs');
const {verifyTestReceipt}=await imp('scripts/lib/unified-test/receipt.mjs');
assert.equal((await executorIdentity(root)).sha256,G97_EXECUTOR_DIGEST,'G97_EXACT_CLOSURE_REQUIRED');
const g97={root,Blocked,verifyTestReceipt};const identity={accountId:2000138,charId:150094};
const dir=await mkdtemp(join(tmpdir(),'g95-readonly-'));
const digest=b=>createHash('sha256').update(b).digest('hex');
const bytes=Buffer.from(JSON.stringify({pcAck:'yes',fixtureAdmission:'yes',exactRestore:'yes',approved:true}));await writeFile(join(dir,'untrusted.json'),bytes);
const ref={path:'untrusted.json',sha256:digest(bytes),...identity,owner:'G8L-95'};
const refs=()=>Object.fromEntries(['owner','auth','graduation','restore'].map(k=>[k,{...ref}]));
const adapter=createG95ReadbackAdapter({g97,evidenceRoot:dir,identity});
const ctx={identity};
test('offline normal-player equipment inverse uses fresh generation and exact content',async()=>{
 const item={instanceId:'18446744073709551615',uniqueId:'18446744073709551615',itemId:1201,amount:1,inventoryIndex:0,inventoryGeneration:10,equipMask:0,refine:0,cards:[0,0,0,0],bound:0,expiry:0,options:[],grade:0,equipSwitch:0,metadata:{raw:true},irreversibleEffects:false};
 const before={authority:'RATHENA',complete:true,...identity,content:{equipment:[],inventory:[item],storage:[],zeny:10,map:{name:'fixture',x:1,y:1},paState:{mode:'IDLE'},hp:100,sp:20,status:[]},counters:{revision:10,inventoryGeneration:10,epoch:1}};
 let state=structuredClone(before),now=0;const plans=[];
 const ids=['123e4567-e89b-42d3-a456-426614174000','123e4567-e89b-42d3-a456-426614174001'];
 const act=(action,id)=>{plans.push(equipmentOfflinePlan(action,{...item,inventoryGeneration:state.counters.inventoryGeneration},state.counters.revision));state.content.equipment=action==='equip'?[structuredClone(item)]:[];state.counters.revision++;state.counters.inventoryGeneration++;return{status:202,commandId:id};};
 const result=await verifyFunctionalRoundtrip({identity:{...identity,isTest:true,canLogin:true,groupId:0,onboarding:{complete:true},restorable:true},kind:'EQUIPMENT',contract:{pcAck:'OFFLINE_SYNTHETIC_ONLY',restorationId:'NO_LIVE_GRANT'},barrier:new AcceptanceBarrier({now:()=>now,wait:async ms=>now+=ms}),io:{
 readBaseline:async()=>structuredClone(state),browserAction:async()=>act('equip',ids[0]),restore:async()=>act('unequip',ids[1]),
 readCommand:async id=>({charId:identity.charId,commandId:id,status:'CONFIRMED',resultingRevision:state.counters.revision,receipt:{commandId:id,status:'CONFIRMED',synthetic:true}}),
 readAuthority:async()=>({charId:identity.charId,revision:state.counters.revision,verified:true}),assertDelta:async()=>assert.equal(state.content.equipment.length,1),browserReadback:async()=>{},assertBaseline:async()=>compareRestoration(before,state)}});
 assert.equal(result.pass,true);assert.deepEqual(plans.map(p=>p.nativeAction),['equip_item','unequip_item']);assert.deepEqual(plans.map(p=>p.item.inventoryGeneration),[10,11]);assert.ok(now>=8000);
 const residual=structuredClone(state);residual.content.hp--;assert.throws(()=>compareRestoration(before,residual),/CONTENT_RESIDUAL/);
 for(const delta of [{expiry:1},{irreversibleEffects:true}])assert.throws(()=>equipmentOfflinePlan('equip',{...item,...delta},10));
});
for(const key of ['owner','auth','graduation','restore'])test('missing '+key+' blocks before read',async()=>{const references=refs();delete references[key];await assert.rejects(()=>adapter.run('read',{references},ctx),new RegExp('MISSING_'+key.toUpperCase()));});
test('wrong account/char context rejects',async()=>{await assert.rejects(()=>adapter.run('read',{references:refs()},{identity:{...identity,charId:150035}}),/IDENTITY_BINDING/);});
test('wrong referenced owner or identity rejects',async()=>{for(const delta of [{owner:'G8L-91'},{charId:150035},{accountId:2000035}]){const references=refs();Object.assign(references.owner,delta);await assert.rejects(()=>adapter.run('read',{references},ctx),/REFERENCE_IDENTITY_OWNER/);}});
test('raw evidence tamper rejects',async()=>{const references=refs();references.owner.sha256='0'.repeat(64);await assert.rejects(()=>adapter.run('read',{references},ctx),/HASH_MISMATCH/);});
test('caller booleans and nonempty ACK strings never grant authority',async()=>{await assert.rejects(()=>adapter.run('read',{references:refs(),approved:true},ctx),/CANONICAL_G95_AUTHORITY_READER_UNAVAILABLE/);});
test('missing or escaped reference rejected',async()=>{for(const path of ['missing.json','../outside.json']){const references=refs();references.owner.path=path;await assert.rejects(()=>adapter.run('read',{references},ctx),/EVIDENCE_MISSING|OUTSIDE/);}});
test('write operation unavailable',async()=>{assert.equal(adapter.mutates('read'),false);assert.deepEqual(adapter.operations,['inspect','read']);await assert.rejects(()=>adapter.run('restore',{},ctx),/READ_ONLY/);});
const projection=()=>({account:{accountId:identity.accountId},character:{charId:identity.charId},inventory:[{inventoryIndex:0,inventoryGeneration:10,itemId:1201,amount:1,equipMask:2,identified:true,refine:0,cardIds:[0,0,0,0]}]});
test('malformed inventory remains blocked without synthesized rows',()=>{for(const inventory of [{},null,[null]]){const p={...projection(),inventory};const r=inspectProjection(p,identity);assert.equal(r.status,'BLOCKED');assert.deepEqual(r.raw,p);}});
test('apparently matching counters never substitute coherent producer evidence',()=>{for(const generation of [10,11]){const p={...projection(),revision:10,inventoryGeneration:generation,epoch:1};assert.equal(inspectProjection(p,identity).baseline,null);}});
test('existing Native inventory projection is not complete baseline',()=>{const p=projection(),r=inspectProjection(p,identity);assert.equal(r.status,'BLOCKED');assert.equal(r.baseline,null);assert.ok(r.gaps.includes('inventory[0].bound:MISSING'));assert.ok(r.gaps.includes('COHERENT_FULL_NATIVE_PRODUCER_NOT_AVAILABLE'));assert.deepEqual(r.raw,p);});
test('64bit strings and every unknown metadata field preserved without filling',()=>{const p=projection();p.inventory[0].uniqueId='18446744073709551615';p.inventory[0].extra={value:'raw'};const r=inspectProjection(p,identity);assert.deepEqual(r.raw,p);assert.equal(r.raw.inventory[0].uniqueId,'18446744073709551615');assert.ok(!Object.hasOwn(r.raw.inventory[0],'bound'));});
test('numeric unique identity and mismatched character rejected',()=>{const p=projection();p.inventory[0].uniqueId=9007199254740992;p.character.charId=150035;const r=inspectProjection(p,identity);assert.ok(r.gaps.some(x=>x.includes('LOSSLESS_STRING')));assert.ok(r.gaps.includes('WRONG_OR_MISSING_CHAR'));});
test('no fetch, SQL, secret or transport in adapter',async()=>{const source=await readFile(new URL('./lib/g95-native-readback.mjs',import.meta.url),'utf8');assert.doesNotMatch(source,/\bfetch\s*\(|spawnSync|createSqlReader|MYSQL_PWD|secrets\.json/);});
test('real unchanged G97 executor records BLOCKED and emits verifiable source-only receipt',async()=>{
 const out=await mkdtemp((process.env.G95_READBACK_EVIDENCE??join(dir,'g97'))+'-');
 const spec={SPEC_SCHEMA:'ghost-island.test-spec.v1',TEST_ID:'g95-readback-source',FEATURE:'G95 source-only authority rejection',PRECONDITIONS:[],TEST_IDENTITY:{role:'TOOL_FIXTURE',...identity},FIXTURE_PROFILE:null,START_STATE:{},ACTIONS:[{ID:'readback',ADAPTER:'G95_READBACK',OP:'read',LAYER:'L2',INPUT:{references:{}}}],EXPECTED_TRANSITIONS:[],AUTHORITATIVE_ASSERTIONS:[],BROWSER_ASSERTIONS:[],VISUAL_ASSERTIONS:[],TIMEOUTS:{actionMs:2000,caseMs:5000},RETRY_POLICY:{maxAttempts:1,mutationRetry:false},CLEANUP:[],RESIDUAL_POLICY:'NO_MUTATION',REQUIRED_LAYERS:['L2'],EVIDENCE_REQUIRED:['G95_PROJECTION_AUDIT'],MATRIX:{case:['missing-authority']},PROFILE:'SMOKE'};
 const report=await executeSpec(spec,{root,createAdapters:async()=>({G95_READBACK:adapter}),environment:{kind:'ISOLATED_SOURCE_TEST'},outDir:out,mode:'EXECUTE',provenance:{productSha:'2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab'}});
 assert.equal(report.RESULT,'BLOCKED');assert.equal(report.CASES[0].FAILURE_CODE,'MISSING_OWNER_AUTHORITY');assert.equal(report.CASES[0].LAYERS.L5,'NOT_RUN');
 const receiptPath=join(out,'test-receipt.json');const verified=await verifyTestReceipt(receiptPath,{root});assert.equal(verified.receipt.DEPLOYMENT_AUTHORITY,false);
 const b=await readFile(receiptPath);const references=refs();references.owner={...ref,path:'test-receipt.json',sha256:digest(b)};
 const receiptAdapter=createG95ReadbackAdapter({g97,evidenceRoot:out,identity});
 await assert.rejects(()=>receiptAdapter.run('read',{references},ctx),/G97_TEST_RECEIPT_IS_NOT_IDENTITY_AUTHORITY/);
});
