import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {registerHooks} from 'node:module';
import {HANG_CEILING_MS} from '../../../scripts/lib/hang-ceiling.mjs';

// Exercise the public recovery entry unchanged, including its sealed-record checks.
// Mutants are loaded in memory, never written into the product tree.
const mutant=process.env.KRM_DELETE_RECOVERY_MUTANT;
if(mutant)registerHooks({load(url,context,next){
  const result=next(url,context);
  if(!url.endsWith('/krm-web-only-executor.mjs'))return result;
  const source=String(result.source),anchor=mutant==='inputs'?
    'const rows=m.promotion_mode===V2_MODE?mutationRows(m):m.files;':
    "observedFiles(c,[...m.files,...deleted].map(row=>({path:row.path,sha256:row.operation==='DELETE'?row.before_sha256:row.production_preimage==='ABSENT'?null:row.production_preimage_sha256})));";
  assert.ok(source.includes(anchor),'recovery mutation anchor: '+mutant);
  process.stderr.write('DELETE_RECOVERY_MUTANT_APPLIED '+mutant+'\n');
  return {...result,source:source.replace(anchor,mutant==='inputs'?
    "const rows=(m.promotion_mode===V2_MODE?mutationRows(m):m.files).filter(row=>row.operation!=='DELETE');":
    "observedFiles(c,m.files.map(row=>({path:row.path,sha256:row.production_preimage==='ABSENT'?null:row.production_preimage_sha256})));" )};
}});
const {executeG95,g95PayloadGate,webPayloadRecoveryInputs}=await import('../krm-web-only-executor.mjs');
const {KRM}=await import('../krm-release-identity.mjs');
const {krmSqlSchemas}=await import('../krm-authority-adapter.mjs');
const {KRM_LEASE,KRM_PENDING}=await import('../krm-successor-contract.mjs');
const {STATE,hash,reference}=await import('../krm-executor-contract.mjs');
const {bytesHash,dataHash,sealReleaseData,fixedExecutorIdentity,RELEASE_SCHEMA,EXECUTOR_SCHEMA,V2_MODE}=await import('../krm-release-data.mjs');
const {manifestDigest}=await import('../web-complete-manifest.mjs');
const {assertRetiredReceiptThroughApply}=await import('./fixtures/krm-retired-receipt.mjs');
const H=s=>bytesHash(Buffer.from(s));
const TX='DELETE_RECOVERY',OWNER='fixture-owner',PREFIX='.local/ro-stack/krm-transactions/'+TX;
const DELETED='ops/ro-stack/quest-runtime/runtime.mjs',REPLACED='ops/ro-stack/dashboard/app.js';
const ADDED='ops/ro-stack/dashboard/recovery-added.js',RETAINED='ops/ro-stack/dashboard/retained.js';

function fixture(t,{stageRetained=true,omitDeleteRestore=false}={}){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-delete-recovery-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,value)=>{const file=path.join(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value));return file;};
  const txRoot=path.join(root,PREFIX),run='.local/ro-stack/dashboard/deploy-receipts/manifest-'+ 'a'.repeat(32);
  const row=(p,s)=>({path:p,sha256:H(s),size:Buffer.byteLength(s),source_class:'GIT_SOURCE'});
  const before=[row(REPLACED,'old app'),row(RETAINED,'retained'),row(DELETED,'old retired')];
  const inventory=[row(REPLACED,'new app'),row(RETAINED,'retained'),row(ADDED,'new addition')];
  const sources=Object.fromEntries(['web','native','assets'].map((k,i)=>[k,{repository:'https://github.com/fixture/'+k+'.git',ref:'refs/heads/main',sha:String(i+1).repeat(40)}]));
  sources.assets.sha=KRM.assets.git_sha;
  const product={deploy_id:'PREVIOUS',fence:41,receipt_sha256:H('previous receipt'),
    inventory_sha256:dataHash(before.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
    native_sha:sources.native.sha,asset_sha:sources.assets.sha};
  const d=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:TX,owner_task_id:OWNER,kind:'WEB_ONLY',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:fixedExecutorIdentity(fileURLToPath(new URL('../../../',import.meta.url))).sha256,adapter:'canonical-dashboard'},
    sources,predecessor:{product,transaction:{transaction_id:'PREVIOUS',fence:41,revision:1,status:'FINALIZED',receipt_sha256:product.receipt_sha256}},
    inventory,changes:[{path:REPLACED,operation:'REPLACE',before_sha256:H('old app'),after_sha256:H('new app')},
      {path:ADDED,operation:'ADD',before_sha256:null,after_sha256:H('new addition')},
      {path:DELETED,operation:'DELETE',before_sha256:H('old retired'),after_sha256:null}],
    private_assets:{manifest_sha256:KRM.assets.manifest_sha256,package_sha256:KRM.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:H('sql'),schema_after:H('sql'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
  const m={schema_version:'web-complete-v1',promotion_mode:V2_MODE,candidate_id:TX,candidate_commit:sources.web.sha,web_git_sha:sources.web.sha,
    candidate_root:path.join(root,'candidate'),source_root:path.join(root,'source'),production_root:root,
    canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:'main',generated_at:'2026-10-28T00:00:00Z',
    asset_release:KRM.assets.release_tag,asset_manifest_sha256:KRM.assets.manifest_sha256,asset_package_sha256:KRM.assets.package_sha256,
    release_data:d,files:inventory.map(r=>({...r,relative_path:r.path,candidate_sha256:r.sha256,
      ...(r.path===ADDED?{production_preimage:'ABSENT'}:{production_preimage_sha256:before.find(b=>b.path===r.path).sha256})})),
    removed_files:d.changes.filter(r=>r.operation==='DELETE'),file_count:inventory.length,total_payload_bytes:inventory.reduce((n,r)=>n+r.size,0),
    web_only_governance:{owner_task_id:OWNER,transaction_id:TX,product_predecessor:'PREVIOUS',product_fence:41,current_fence:41,
      native_changed:false,native_restart:false,sql_changed:false,config_changed:false,assets_changed:false,native_sha:sources.native.sha,asset_sha:sources.assets.sha}};
  m.manifest_digest=manifestDigest(m);
  const manifestFile=put(PREFIX+'/manifest.json',m),manifest={path:manifestFile,sha256:hash(manifestFile)};
  const native_identity={},processes={},pids={},native_port_owners={};
  for(const [i,n]of ['login','char','map'].entries()){
    const executable_path=put('.local/ro-stack/rathena/'+n+'-server.exe','fixture '+n),pid=11+i,started_at='2026-10-28T00:00:00Z';
    native_identity[n]={pid,started_at,executable_path,sha256:hash(executable_path)};
    processes[n]={pid,started_at,executable_path,in_any_job:false};pids[n]=pid;native_port_owners[n]=[pid];
  }
  const runtime={pass:true,counts:{login:1,char:1,map:1,database:1,dashboard:1},pids,processes,native_port_owners,
    database_pid:14,dashboard_pid:15,services:{database:{pid:14},dashboard:{pid:15}},openkore_runtime_count:0,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_receipt:{procdumpAttachStatus:'ATTACHED'},launcher_pids:[],lifecycle_lock_present:false};
  const baseline={product:{transaction_id:'PREVIOUS',fence:41,final_receipt:{sha256:product.receipt_sha256}},current_fence:41,baseline:before,
    release:{native_sha:sources.native.sha,asset_sha:sources.assets.sha},history:[],native:[],config:[],absent:[],state:{current_deploy_id:'PREVIOUS'},
    sql:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}))};
  const source={source:{sha:sources.web.sha},tooling:{sha:'4'.repeat(40)}};
  const a={schema_version:'krm-v2-admission-v1',eligible:true,transaction_id:TX,owner_task_id:OWNER,test_mode:true,manifest,manifest_digest:m.manifest_digest,
    source,baseline,native_identity,scope:{next_fence:42}};
  const admissionFile=put(PREFIX+'/admission.json',a),created_at='2026-10-28T00:00:00Z';
  const lease={lease_id:'fixture-lease',owner_task_id:OWNER,transaction_id:TX,status:'ACTIVE',promotion_mode:V2_MODE,fencing_generation:42,
    admission_manifest:manifest.path,admission_manifest_sha256:manifest.sha256,manifest_digest:m.manifest_digest,
    web_deploy_git_sha:sources.web.sha,native_deploy_git_sha:sources.native.sha,created_at};
  const p={schema_version:'krm-v2-plan-v1',transaction_id:TX,owner_task_id:OWNER,admission:{path:admissionFile,sha256:hash(admissionFile)},manifest,lease,created_at};
  put(PREFIX+'/web-only-plan.json',p);put(KRM_LEASE,lease);put(KRM_PENDING,{...lease,status:'READY'});
  put(STATE,{...baseline.state,production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING',deployment_lease:'ACTIVE',pending_krm_transaction:TX,fencing_generation:42});
  put(PREFIX+'/journal.json',{status:'READY',revision:1,lease});
  const intent={transaction_id:TX,run_root:run,receipt_path:run+'/deploy-receipt.json',manifest};put(PREFIX+'/web.intent.json',intent);
  const attempt=put(PREFIX+'/web.attempt.json',{transaction_id:TX,executor_pid:2147483646,executor_token:'dead-original-claim'});
  put(PREFIX+'/web.dispatch.json',{transaction_id:TX,attempt:reference(root,attempt)});put(run+'/manifest.json',fs.readFileSync(manifestFile));
  for(const [p,s]of [[REPLACED,'new app'],[ADDED,'new addition'],[RETAINED,'retained']]){
    put('candidate/'+p,s);put(p,s);if(p!==RETAINED||stageRetained)put(run+'/staged/'+p,s);
  }
  put(run+'/backup/'+REPLACED,'old app');put(run+'/backup/'+DELETED,'old retired');
  if(stageRetained)put(run+'/backup/'+RETAINED,'retained');
  put(run+'/prechange.json',{schema_version:'g95-web-prechange-v1',transaction_id:TX,owner_task_id:OWNER,lease_id:lease.lease_id,fencing_generation:42,
    manifest_sha256:manifest.sha256,before:{NativePids:[11,12,13]},watchdog:{enabled:true},created_directories:[]});
  const c={root,txRoot,transactionId:TX,owner:OWNER},calls=[];
  const args={...c,testMode:true,execute:true,action:'recover-web-payload',releaseAuthority:{manifest_digest:d.digest,owner_task_id:OWNER,release_id:TX,
    sources:d.sources,task_status:'ACTIVE',clean:true,tracked:true,published:true,executor_sha256:d.executor.sha256},adapter:{
    sources:()=>source,snapshot:async()=>runtime,web:async()=>({ok:true}),
    sql:async()=>KRM.sql.map((r,i)=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,table:krmSqlSchemas()[i].table,
      reasons:[],information_schema:[],measured_at:created_at}})),
    deploy:async(_intent,rollback,action)=>{
      calls.push(action);assert.equal(rollback,true);assert.equal(action,'recover-web-payload');
      const gate=g95PayloadGate({...args,phase:'payload-recovery',manifestSha256:manifest.sha256});
      put(REPLACED,'old app');fs.rmSync(path.join(root,ADDED));if(!omitDeleteRestore)put(DELETED,'old retired');
      put(gate.payload_recovery.receipt_path,{result:'PREIMAGE_RESTORED',transaction_id:TX,owner_task_id:OWNER,lease_id:lease.lease_id,fencing_generation:42,
        manifest_sha256:manifest.sha256,recovery:{preimages:{pass:true},watchdog:{enabled:true}},payload_recovery:gate.payload_recovery});
    },
  }};
  return {root,txRoot,put,run,c,p,a,m,args,calls,recover:()=>executeG95(args),inputs:()=>webPayloadRecoveryInputs(c,p,a,m)};
}

for(const [name,change,error]of [
  ['missing DELETE backup',f=>fs.unlinkSync(path.join(f.root,f.run+'/backup/'+DELETED)),/ENOENT|BACKUP_CHANGED/],
  ['corrupt DELETE backup',f=>f.put(f.run+'/backup/'+DELETED,'corrupt'),/BACKUP_CHANGED/],
  ['DELETE current drift',f=>f.put(DELETED,'unowned bytes'),/CURRENT_DRIFT/],
  ['retained inventory drift',f=>f.put(RETAINED,'unowned retained bytes'),/CURRENT_DRIFT/],
])test('formal recovery refuses '+name,{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t);change(f);await assert.rejects(f.recover,error);assert.deepEqual(f.calls,[]);
  assert.equal(fs.existsSync(path.join(f.txRoot,'payload-recovery')),false,'no recovery attempt before complete input validation');
});

test('DELETE allows absent or exact preimage, never requires a staged DELETE file',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t);assert.equal(f.inputs().evidence.length,4);f.put(DELETED,'old retired');assert.equal(f.inputs().evidence.length,4);
  const result=await f.recover();assert.equal(result.result,'PREIMAGE_RESTORED');assert.equal(result.product_promoted,false);
  assert.equal(fs.readFileSync(path.join(f.root,DELETED),'utf8'),'old retired');assert.deepEqual(f.calls,['recover-web-payload']);
  assert.equal(fs.existsSync(path.join(f.root,f.run+'/staged/'+DELETED)),false);
});

test('only V2 mutation rows require staging and backup, retained inventory stays untouched',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{stageRetained:false});const result=await f.recover();assert.equal(result.result,'PREIMAGE_RESTORED');
  assert.equal(fs.readFileSync(path.join(f.root,RETAINED),'utf8'),'retained');assert.deepEqual(f.calls,['recover-web-payload']);
});

test('a success receipt cannot hide an unrestored DELETE preimage',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{omitDeleteRestore:true});await assert.rejects(f.recover,/KRM_FILE_STATE_CHANGED:ops\/ro-stack\/quest-runtime\/runtime.mjs/);
  assert.deepEqual(f.calls,['recover-web-payload']);
});

for(const [name,change]of [
  ['file loss',f=>fs.unlinkSync(path.join(f.root,DELETED))],
  ['file corruption',f=>f.put(DELETED,'changed after recovery')],
])test('completed recovery replay rejects DELETE '+name+' without redispatch',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t);assert.equal((await f.recover()).result,'PREIMAGE_RESTORED');
  const receipt=path.join(f.root,f.run+'/payload-recovery-1.receipt.json'),sealed=hash(receipt);
  assert.equal((await f.recover()).result,'PREIMAGE_RESTORED');change(f);
  await assert.rejects(f.recover,/KRM_FILE_STATE_CHANGED:ops\/ro-stack\/quest-runtime\/runtime.mjs|CURRENT_DRIFT/);
  assert.equal(hash(receipt),sealed);assert.deepEqual(f.calls,['recover-web-payload']);
  assert.equal(fs.existsSync(path.join(f.txRoot,'payload-recovery/attempt-2.attempt.json')),false);
});

test('public apply consumes exact mutation receipt rows and rejects old extra inventory rows',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t),changes=f.m.release_data.changes;
  const receipt={mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',health_after:true,rollback_performed:false,
    native_pids_before:[11,12,13],native_pids_after:[11,12,13],files_changed:changes.map(r=>r.path),
    files:changes.map(r=>({path:r.path,candidate_sha256:r.after_sha256,production_preimage_sha256:r.before_sha256??'ABSENT'}))};
  assert.equal((await assertRetiredReceiptThroughApply(t,f.m,receipt)).result,'APPLIED');
  const old={...receipt,files_changed:[...receipt.files_changed,RETAINED],files:[...receipt.files,
    {path:RETAINED,candidate_sha256:H('retained'),production_preimage_sha256:H('retained')}]};
  await assert.rejects(()=>assertRetiredReceiptThroughApply(t,f.m,old),/G95_DEPLOY_RECEIPT_INVALID/);
});

if(!mutant)for(const kind of ['inputs','result'])test('recovery behavior kills omitted DELETE '+kind+' validation',{timeout:120000},()=>{
  const env={...process.env,KRM_DELETE_RECOVERY_MUTANT:kind};delete env.NODE_TEST_CONTEXT;
  const r=spawnSync(process.execPath,['--max-old-space-size=2048','--test','--test-timeout=120000',fileURLToPath(import.meta.url)],{
    env,encoding:'utf8',windowsHide:true,timeout:110000,maxBuffer:4*1024*1024});
  assert.equal(r.signal,null);assert.equal(r.status,1,r.stdout+r.stderr);
  assert.match(r.stdout+r.stderr,/DELETE_RECOVERY_MUTANT_APPLIED/);assert.match(r.stdout,/ERR_ASSERTION/);
  assert.match(r.stdout,kind==='inputs'?/Missing expected rejection/:/success receipt cannot hide an unrestored DELETE preimage/);
});
