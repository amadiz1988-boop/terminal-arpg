import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {GACHA_CLOSURE_PINS as P,GACHA_CLOSURE_SCHEMA,precheckGachaPredispatch,closeGachaPredispatch,gachaClosureContinuation,validateGachaClosureAuthority} from '../krm-gacha-predispatch-closure.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {STATE,hash,read,reference} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {krmSqlSchemas} from '../krm-authority-adapter.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket,consumedFailureCount} from '../krm-g95-failed-closure.mjs';
const json=v=>JSON.stringify(v,null,2)+'\n';
test('existing contract, release data and CLI import orders retain JSON output',()=>{
  for(const file of ['krm-executor-contract.mjs','krm-release-data.mjs']){
    const url=new URL('../'+file,import.meta.url).href;
    const r=spawnSync(process.execPath,['--input-type=module','--eval',`await import(${JSON.stringify(url)}); console.log(JSON.stringify({result:'PASS'}));`],{encoding:'utf8',windowsHide:true});
    assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).result,'PASS');
  }
});
function fixture(t,{sql_contract}={}){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'gacha-predispatch-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,v)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof v==='string'?v:json(v));return f;};
  const tx='.local/ro-stack/krm-transactions/'+P.transaction,txRoot=path.join(root,tx),native={};
  const snapshot={pass:true,counts:{login:1,char:1,map:1},pids:{login:101,char:102,map:103},processes:{},dashboard_pid:P.dashboardPid,database_pid:P.databasePid,
    openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},lifecycle_lock_present:false,launcher_pids:[]};
  for(const n of ['login','char','map']){const f=put('.local/ro-stack/rathena/'+n+'-server.exe',n+'\n');
    snapshot.processes[n]={pid:snapshot.pids[n],started_at:'2026-10-13T05:20:14.328Z',executable_path:f};native[n]={...snapshot.processes[n],sha256:hash(f)};}
  const productFile=put('.local/ro-stack/krm-transactions/'+P.product+'/final-receipt.json',{result:'PROMOTED'}),productRef=reference(root,productFile);
  put('.local/ro-stack/krm-transactions/'+P.product+'/journal.json',{status:'FINALIZED'});
  const old=put('ops/ro-stack/dashboard/app.js','original payload\n'),m={file_count:2,files:[{path:'ops/ro-stack/dashboard/app.js',production_preimage_sha256:hash(old)},
    {path:'public/ro/new.png',production_preimage:'ABSENT'}]};m.manifest_digest=manifestDigest(m);
  const mf=put(tx+'/manifest.json',m),sql=KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}));
  const state={production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING',deployment_lease:'ACTIVE',pending_krm_transaction:P.transaction,fencing_generation:42,
    current_web_git_sha:P.currentWeb,current_native_git_sha:P.native,current_deploy_id:P.product};
  const lease={lease_id:P.leaseId,owner_task_id:P.owner,transaction_id:P.transaction,status:'ACTIVE',fencing_generation:42};
  const a={eligible:true,transaction_id:P.transaction,owner_task_id:P.owner,manifest:{sha256:hash(mf)},manifest_digest:m.manifest_digest,
    source:{tooling:{sha:P.tooling},source:{sha:P.ui}},native_identity:native,baseline:{current_fence:41,product:{transaction_id:P.product,final_receipt:productRef},native:[],config:[],absent:[],sql,...(sql_contract?{sql_contract}:{})}};
  const af=put(tx+'/admission.json',a),plan=put(tx+'/web-only-plan.json',{lease,admission:{sha256:hash(af)},manifest:{sha256:hash(mf)}});
  put(tx+'/journal.json',{schema_version:'krm-release-data-v2',transaction_id:P.transaction,owner_task_id:P.owner,status:'READY',revision:1,stages:{},lease});
  put(STATE,state);put(KRM_LEASE,lease);put(KRM_PENDING,{...lease,status:'READY'});
  put(tx+'/web.intent.json',{transaction_id:P.transaction,run_root:'.local/ro-stack/dashboard/deploy-receipts/manifest-test',receipt_path:'.local/ro-stack/dashboard/deploy-receipts/manifest-test/deploy-receipt.json'});
  put(tx+'/web.attempt.json',{transaction_id:P.transaction,executor_pid:2147483646});
  const failure=put('failure.json',{result:'STOP_RECOVER'}),pins={productReceipt:productRef.sha256,failure:{path:failure,sha256:hash(failure)},
    ...Object.fromEntries([['admission',af],['plan',plan],['manifest',mf],['journal',path.join(txRoot,'journal.json')],['state',path.join(root,STATE)],
      ['lease',path.join(root,KRM_LEASE)],['pending',path.join(root,KRM_PENDING)],['intent',path.join(txRoot,'web.intent.json')],['attempt',path.join(txRoot,'web.attempt.json')]].map(([n,f])=>[n,hash(f)]))};
  const procs={actors:[],dashboard:[{ProcessId:P.dashboardPid,CreationDate:P.dashboardCreated}],mariadb:[{ProcessId:P.databasePid,CreationDate:P.databaseCreated}],openkore:[]};
  const schemas=krmSqlSchemas(KRM),adapter={snapshot:async()=>snapshot,processes:()=>procs,sql:async()=>KRM.sql.map((r,i)=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,
    table:schemas[i].table,reasons:[],information_schema:[],measured_at:'2026-10-14T02:00:00Z'}})),web:async()=>({ok:true})};
  const args={root,owner:P.owner,transactionId:P.transaction,testMode:true,pins,adapter,action:'close-predispatch',execute:true};
  return {root,txRoot,put,args,m,old,procs,snapshot,pins};
}
async function proof(f){const p=await precheckGachaPredispatch({...f.args,action:'predispatch-precheck'}),file=f.put('proof.json',p);return {...f.args,proofFile:file,proofSha256:hash(file)};}
function originalEvidence(f){return ['manifest.json','admission.json','web-only-plan.json','web.intent.json','web.attempt.json'].map(n=>hash(path.join(f.txRoot,n)));}
test('precheck is read-only; close preserves payload, attempts and consumes fence42; shared packet verifies',async t=>{
  const f=fixture(t),before=originalEvidence(f),args=await proof(f),r=await closeGachaPredispatch(args,{lock:lockExecutor});
  assert.equal(r.result,'FAILED_CLOSED');assert.deepEqual(originalEvidence(f),before);assert.equal(fs.readFileSync(f.old,'utf8'),'original payload\n');
  assert.equal(fs.existsSync(path.join(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(path.join(f.root,KRM_PENDING)),false);
  const j=read(path.join(f.txRoot,'journal.json')),s=read(path.join(f.root,STATE));assert.equal(j.revision,2);assert.equal(s.fencing_generation,42);assert.equal(s.production_drift,'CLOSED');
  const options={testMode:true,gachaPins:f.pins};assert.equal(verifyFailedClosureTerminal(f.root,f.txRoot,j,options).consumed_fence_count,1);
  const packet=failedClosurePacket(f.root,P.transaction,options);assert.equal(packet.length,11);assert.equal(consumedFailureCount(packet),1);
  assert.equal(verifyFailedClosurePacket(packet,r=>read(path.join(f.root,r.path)),options).fencing_generation,42);
  await assert.rejects(precheckGachaPredispatch(f.args));
  assert.equal((await closeGachaPredispatch(args,{lock:lockExecutor})).result,'ALREADY_FAILED_CLOSED');
});
for(const cut of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('same CAS prefix resumes after '+cut,async t=>{
  const f=fixture(t),args=await proof(f),before=originalEvidence(f);
  await assert.rejects(closeGachaPredispatch({...args,afterDurable:async x=>{if(x===cut)throw Error('CUT');}},{lock:lockExecutor}),/CUT/);
  const result=await closeGachaPredispatch(args,{lock:lockExecutor});assert.ok(['FAILED_CLOSED','ALREADY_FAILED_CLOSED'].includes(result.result));
  assert.deepEqual(originalEvidence(f),before);assert.equal(read(path.join(f.root,STATE)).fencing_generation,42);
});
const negatives={dispatch:f=>f.put(path.relative(f.root,f.txRoot)+'/web.dispatch.json',{}),runRoot:f=>fs.mkdirSync(path.join(f.root,read(path.join(f.txRoot,'web.intent.json')).run_root),{recursive:true}),
  livePid:f=>{const p='web.attempt.json';f.put(path.relative(f.root,f.txRoot)+'/'+p,{transaction_id:P.transaction,executor_pid:process.pid});f.pins.attempt=hash(path.join(f.txRoot,p));},
  hash:f=>fs.appendFileSync(path.join(f.txRoot,'manifest.json'),' '),preimage:f=>fs.appendFileSync(f.old,'changed'),absent:f=>f.put('public/ro/new.png','unexpected'),
  actor:f=>f.procs.actors.push({ProcessId:999}),dashboard:f=>f.procs.dashboard[0].ProcessId++,native:f=>f.snapshot.processes.map.pid++,
  receipt:f=>f.put('.local/ro-stack/dashboard/deploy-receipts/manifest-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/deploy-receipt.json',{transaction_id:P.transaction}),
  lock:f=>f.put('.local/ro-stack/dashboard-deploy.lock','foreign'),unknown:f=>f.put(path.relative(f.root,f.txRoot)+'/other.json',{})};
for(const [name,mutate]of Object.entries(negatives))test('stops without closure writes on '+name,async t=>{
  const f=fixture(t);mutate(f);await assert.rejects(precheckGachaPredispatch(f.args));assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);
  assert.equal(read(path.join(f.txRoot,'journal.json')).status,'READY');assert.equal(read(path.join(f.root,KRM_LEASE)).status,'ACTIVE');
});
test('execute, exact tuple and hash-bound proof are required',async t=>{
  const f=fixture(t),args=await proof(f);
  await assert.rejects(closeGachaPredispatch({...args,execute:false},{lock:lockExecutor}),/EXECUTE_REQUIRED/);
  await assert.rejects(precheckGachaPredispatch({...f.args,transactionId:'ANOTHER_TX'}),/EXACT_TRANSACTION/);
  await assert.rejects(closeGachaPredispatch({...args,proofSha256:'a'.repeat(64)},{lock:lockExecutor}),/PROOF_REQUIRED/);
  assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);
});
test('precheck honors the hash-bound SQL contract instead of silently using historical defaults',async t=>{
  const f=fixture(t,{sql_contract:{path:'missing-sealed-bundle.json',sha256:'a'.repeat(64)}});
  await assert.rejects(precheckGachaPredispatch(f.args),/KRM_EVIDENCE_HASH_CHANGED/);
  assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);
  assert.equal(read(path.join(f.txRoot,'journal.json')).status,'READY');
});
for(const pid of [2147483646,process.pid])test('precheck and close reject an existing executor lock without changing its bytes: '+pid,async t=>{
  const f=fixture(t),args=await proof(f),file=f.put(path.relative(f.root,f.txRoot)+'/executor.lock.json',{
    transaction_id:P.transaction,pid,token:'original-lock',started_at:'2026-10-14T02:00:00Z'}),before=fs.readFileSync(file);
  await assert.rejects(precheckGachaPredispatch(f.args),/^Error: KRM_EXECUTOR_BUSY$/);
  await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),pid===process.pid?/^Error: G95_CLOSURE_EXECUTOR_LOCK_PRESENT$/:/^Error: KRM_EXECUTOR_BUSY$/);
  assert.deepEqual(fs.readFileSync(file),before);
  assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);
  assert.equal(read(path.join(f.txRoot,'journal.json')).status,'READY');
});
test('authority admits only the two close actions on the exact reviewed verifier and original admission',t=>{
  const original=spawnSync('git',['show',P.authority+':docs/project-control/canonical-deployment-tooling-v2-authority.json'],{encoding:'utf8',windowsHide:true});
  if(original.status!==0){t.skip('Historical immutable authority object unavailable in shallow checkout');return;}
  const a=JSON.parse(original.stdout),sha='a'.repeat(40),fingerprint='b'.repeat(64),diff_sha256='c'.repeat(64),x=gachaClosureContinuation({sha,fingerprint,diff_sha256});
  a.release_admissions[P.transaction].recovery_continuation=x;
  const d={release_id:P.transaction,owner_task_id:P.owner,kind:'WEB_PRIVATE_ADD',digest:P.digest,cutover:{executor_exact_sha:P.tooling},sources:{web:{sha:P.ui}},executor:{schema_version:'krm-fixed-executor-v2',sha256:P.fingerprint},schema_version:'krm-release-data-v2'};
  const f={gacha_original_authority_bytes:original.stdout,repository:a.repository,head:sha,clean:true,gacha_verifier_remote_sha:sha,head_published:true,fingerprint,gacha_diff_sha256:diff_sha256};
  for(const action of ['predispatch-precheck','close-predispatch'])assert.equal(validateGachaClosureAuthority(d,a,f,action).executor_sha,sha);
  for(const action of ['apply','resume','rollback','finalize','close-failed'])assert.throws(()=>validateGachaClosureAuthority(d,a,f,action),/ACTION/);
  assert.throws(()=>validateGachaClosureAuthority(d,a,{...f,gacha_verifier_remote_sha:'d'.repeat(40)},'close-predispatch'),/VERIFIER/);
  assert.throws(()=>validateGachaClosureAuthority({...d,release_id:'OTHER'},a,f,'close-predispatch'),/PRODUCER/);
  const drift=structuredClone(a);drift.status='RETIRED';assert.throws(()=>validateGachaClosureAuthority(d,drift,f,'close-predispatch'),/CANONICAL_DRIFT/);
});
