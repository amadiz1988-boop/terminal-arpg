import test from 'node:test';import assert from 'node:assert/strict';
import {readFile,mkdtemp} from 'node:fs/promises';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
import {captureCoherent,compareCoherent,LIVE_BINDING} from './lib/g95-coherent-snapshot.mjs';
import {G97_EXECUTOR_DIGEST} from './lib/g95-native-readback.mjs';
import {verifyFunctionalRoundtrip} from './lib/g95-functional-acceptance.mjs';
import {AcceptanceBarrier} from './lib/g95-acceptance-harness.mjs';
import {equipmentOfflinePlan} from './lib/g95-equipment-offline-plan.mjs';
const dir=process.env.G95_CPP_EVIDENCE;assert.ok(dir,'CPP_EVIDENCE_REQUIRED');
const bytes=await readFile(join(dir,'stdout.json'));const r=JSON.parse(await readFile(join(dir,'receipt.json'),'utf8'));
assert.equal(createHash('sha256').update(bytes).digest('hex'),r.snapshotSha256,'CPP_RECEIPT_BYTES');
assert.equal(r.layer,'ACTUAL_CPP_FUNCTIONS_OFFLINE_DOUBLES');assert.equal(r.result,'PASS');
const nativeRoot=process.env.G95_NATIVE_SOURCE_ROOT;assert.ok(nativeRoot,'EXACT_NATIVE_SOURCE_REQUIRED');
const sourceFiles=['src/map/persistent_agent.cpp','tools/pa-command-contract/test-g95-coherent-snapshot.py','tools/pa-command-contract/test-g95-coherent-snapshot.cpp'];
assert.deepEqual(Object.keys(r.files).map(x=>x.replaceAll('\\','/')).sort(),[...sourceFiles].sort(),'CPP_RECEIPT_FILE_SET');
for(const [file,digest]of Object.entries(r.files))assert.equal(createHash('sha256').update(await readFile(join(nativeRoot,file))).digest('hex'),digest,'CPP_SOURCE_HASH:'+file);
const p=JSON.parse(bytes);const expected={accountId:2000138,charId:150094,runtimeInstance:'OFFLINE_NATIVE_INSTANCE',mapSessionId:150094,epoch:4};
test('actual C++ producer captures lossless full raw and restores exact content',()=>{
 assert.equal(LIVE_BINDING,null);assert.deepEqual(captureCoherent(p.before,expected),p.before);
 assert.equal(p.before.inventory[0].itemIdentity.uniqueId,'18446744073709551615');
 assert.equal(compareCoherent(p.before,p.restored,expected).result,'PASS');
 assert.equal(compareCoherent(p.loaded,p.loaded,expected).storage,'UNCHANGED');
 assert.equal(compareCoherent(p.before,p.restored,expected).storage,'UNAVAILABLE_UNVERIFIED');
});
const variants={
 wrongTuple:s=>s.charId++,partial:s=>delete s.paConfig,incoherent:s=>s.observation.binding.revision++,
 partialSlots:s=>s.inventory.pop(),partialWeapon:s=>delete s.status.rhw.atk,partialStatus:s=>delete s.status.renewal,
 crossEpoch:s=>{s.epoch++;s.observation.binding.epoch++;},
 rounded64bit:s=>s.inventory[0].itemIdentity.uniqueId=18446744073709551615,
 missingMetadata:s=>delete s.inventory[0].itemIdentity.bound,
 hp:s=>{s.hp--;s.status.hp--;},sp:s=>{s.sp--;s.status.sp--;},
 status:s=>s.status.cri++,equipment:s=>s.equipment.push({inventoryIndex:0,slot:s.inventory[0]}),
 counterRollback:s=>{s.revision=9;s.observation.binding.revision=9;},
 wrongSession:s=>s.observation.binding.runtimeInstance='other',
 unknownStorageAsEmpty:s=>s.storage.slots=[],
 options:s=>s.inventory[0].itemIdentity.options.pop(),
 paIntent:s=>s.paState.targetMap='other',
 rawMetadata:s=>s.inventory[0].itemIdentity.favorite=1
};
for(const [name,change]of Object.entries(variants))test('reject '+name,()=>{const s=structuredClone(p.restored);change(s);assert.throws(()=>compareCoherent(p.before,s,expected));});
test('C++ snapshots drive offline normal inverse receipts and exact readback',async()=>{
 let phase='before',now=0;const calls=[];const ids=['123e4567-e89b-42d3-a456-426614174000','123e4567-e89b-42d3-a456-426614174001'];
 const action=(op,next,id)=>{const row=p[phase].inventory[0];calls.push(equipmentOfflinePlan(op,{...row.itemIdentity,uniqueId:row.itemIdentity.uniqueId,itemId:row.itemIdentity.itemId,inventoryIndex:0,inventoryGeneration:p[phase].inventoryGeneration,expiry:row.itemIdentity.expireTime,irreversibleEffects:false},p[phase].revision));phase=next;return{commandId:id,status:202};};
 const result=await verifyFunctionalRoundtrip({identity:{...expected,isTest:true,canLogin:true,groupId:0,onboarding:{complete:true},restorable:true},kind:'EQUIPMENT',contract:{pcAck:'OFFLINE_ONLY',restorationId:'SYNTHETIC_CPP_READBACK'},barrier:new AcceptanceBarrier({now:()=>now,wait:async ms=>now+=ms}),io:{
 readBaseline:async()=>captureCoherent(p[phase],expected),
 browserAction:async()=>action('equip','equipped',ids[0]),restore:async()=>action('unequip','restored',ids[1]),
 readCommand:async id=>({charId:expected.charId,commandId:id,status:'CONFIRMED',resultingRevision:p[phase].revision,receipt:{commandId:id,status:'CONFIRMED',synthetic:true}}),
 readAuthority:async()=>({charId:expected.charId,revision:p[phase].revision,verified:true}),
 assertDelta:async()=>assert.equal(p[phase].equipment.length,1),browserReadback:async()=>{},assertBaseline:async(b,a)=>compareCoherent(b,a,expected)}});
 assert.equal(result.pass,true);assert.ok(now>=8000);assert.deepEqual(calls.map(x=>x.nativeAction),['equip_item','unequip_item']);
});
test('unchanged G97 positive component receipt binds actual C++ evidence',async()=>{
 const root=process.env.G95_G97_ROOT;assert.ok(root);
 const imp=x=>import(pathToFileURL(join(root,x)));
 const {executeSpec,executorIdentity}=await imp('scripts/lib/unified-test/core.mjs');
 const {verifyTestReceipt}=await imp('scripts/lib/unified-test/receipt.mjs');
 assert.equal((await executorIdentity(root)).sha256,G97_EXECUTOR_DIGEST);
 const out=await mkdtemp(process.env.G95_POSITIVE_EVIDENCE+'-');
 const spec={SPEC_SCHEMA:'ghost-island.test-spec.v1',TEST_ID:'g95-positive-snapshot',FEATURE:'offline C++ coherent snapshot',PRECONDITIONS:[],TEST_IDENTITY:{role:'TOOL_FIXTURE',accountId:expected.accountId,charId:expected.charId},FIXTURE_PROFILE:null,START_STATE:{},ACTIONS:[{ID:'compare',ADAPTER:'G95_COMPONENT',OP:'compare',LAYER:'L2',INPUT:{}}],EXPECTED_TRANSITIONS:[],AUTHORITATIVE_ASSERTIONS:[],BROWSER_ASSERTIONS:[],VISUAL_ASSERTIONS:[],TIMEOUTS:{actionMs:2000,caseMs:5000},RETRY_POLICY:{maxAttempts:1,mutationRetry:false},CLEANUP:[],RESIDUAL_POLICY:'NO_MUTATION',REQUIRED_LAYERS:['L2'],EVIDENCE_REQUIRED:['CPP_PRODUCER'],MATRIX:{case:['positive']},PROFILE:'SMOKE'};
 const report=await executeSpec(spec,{root,outDir:out,mode:'EXECUTE',environment:{kind:'ISOLATED_SOURCE_TEST'},provenance:{productSha:'2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab'},createAdapters:async()=>({G95_COMPONENT:{layers:['L2'],operations:['compare'],mutates:()=>false,run:async()=>({value:compareCoherent(p.before,p.restored,expected),evidence:{CPP_PRODUCER:{...r,snapshots:p}}})}})});
 assert.equal(report.RESULT,'PASS');assert.equal(report.CASES[0].LAYERS.L5,'NOT_RUN');
 const v=await verifyTestReceipt(join(out,'test-receipt.json'),{root});assert.equal(v.receipt.DEPLOYMENT_AUTHORITY,false);
});
