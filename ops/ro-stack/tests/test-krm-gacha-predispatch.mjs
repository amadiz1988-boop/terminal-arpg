import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {GACHA_CLOSURE_PINS as P,GACHA_CLOSURE_SCHEMA,precheckGachaPredispatch,closeGachaPredispatch,gachaClosureContinuation,validateGachaClosureAuthority,writeGachaObservationFailure} from '../krm-gacha-predispatch-closure.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {EXECUTOR_ALLOCATION_TIMEOUT_MS} from '../krm-durable-record.mjs';
import {STATE,hash,read,reference,equal,writeNew} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {krmSqlSchemas} from '../krm-authority-adapter.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket,consumedFailureCount,processes,closureProcessIdentity,observeG95Closure} from '../krm-g95-failed-closure.mjs';
import {readFinalizedPredecessor,deriveWebRelease} from '../krm-web-only-inputs.mjs';
import {sealReleaseData,bytesHash,dataHash} from '../krm-release-data.mjs';
import {buildWebAuthorityProposal} from '../krm-web-authority-publication.mjs';
import {validateToolingAuthority,REPOSITORY} from '../krm-v2-authority.mjs';
const json=v=>JSON.stringify(v,null,2)+'\n';
test('existing contract, release data and CLI import orders retain JSON output',()=>{
  for(const file of ['krm-executor-contract.mjs','krm-release-data.mjs']){
    const url=new URL('../'+file,import.meta.url).href;
    const r=spawnSync(process.execPath,['--input-type=module','--eval',`await import(${JSON.stringify(url)}); console.log(JSON.stringify({result:'PASS'}));`],{encoding:'utf8',windowsHide:true});
    assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).result,'PASS');
  }
});
function fixture(t,{sql_contract,finalizedProduct=false}={}){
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
  if(finalizedProduct){
    const prefix='.local/ro-stack/krm-transactions/'+P.product,app='ops/ro-stack/dashboard/app.js',bytes=Buffer.from('original payload\n'),
      H=s=>bytesHash(Buffer.from(s)),asset='2'.repeat(40),release={web_sha:P.currentWeb,native_sha:P.native,asset_sha:asset},
      files=[{path:app,sha256:bytesHash(bytes),source_class:'GIT_SOURCE'}],
      rd=sealReleaseData({schema_version:'krm-release-data-v2',release_id:P.product,owner_task_id:P.owner,kind:'NATIVE_SUCCESSOR',
        executor:{schema_version:'krm-fixed-executor-v2',sha256:H('executor'),adapter:'canonical-krm-native'},
        sources:Object.fromEntries(Object.entries({web:P.currentWeb,native:P.native,assets:asset}).map(([k,sha])=>[k,{repository:REPOSITORY,ref:'refs/heads/fixture',sha}])),
        predecessor:{product:{deploy_id:'OLDER',fence:40,receipt_sha256:H('older'),inventory_sha256:H('inventory'),native_sha:P.native,asset_sha:asset},
          transaction:{transaction_id:'OLDER',fence:40,revision:3,status:'FINALIZED',receipt_sha256:H('older')}},
        inventory:[{...files[0],size:bytes.length}],changes:[{path:app,operation:'REPLACE',before_sha256:H('before'),after_sha256:files[0].sha256}],
        private_assets:{manifest_sha256:H('manifest'),package_sha256:H('package'),required_paths:[]},
        database:{policy:'RETAIN',schema_before:H('sql'),schema_after:H('sql'),old_code_compatible:true,automatic_destructive_rollback:false},
        acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
        cutover:{schema_version:'krm-canonical-cutover-v2',product_version:P.product,executor_exact_sha:'5'.repeat(40),sql_identity:dataHash([]),config_identity:dataHash([]),
          web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:H('bundle'),rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:H('preimages')}}}),
      manifest=put(prefix+'/bundle/manifest.json',{asset_release:'fixture',asset_manifest_sha256:H('manifest'),asset_package_sha256:H('package')}),
      bundle=put(prefix+'/bundle/bundle.json',{release,files,sql:[],config:[],native:[],manifest:{path:'manifest.json',sha256:hash(manifest)}});
    put(prefix+'/release-data.json',rd);
    put(prefix+'/final-receipt.json',{result:'PROMOTED',transaction_id:P.product,deploy_id:P.product,release,fencing_generation:41,
      bundle:reference(root,bundle),release_manifest_digest:rd.digest});productRef.sha256=hash(productFile);
    put(prefix+'/journal.json',{transaction_id:P.product,status:'FINALIZED',revision:13,bundle_sha256:hash(bundle),lease:{fencing_generation:41,status:'ACTIVE'},final_receipt:productRef});
    put(prefix+'/closed.json',{receipt:productRef});put(prefix+'/lease-released.json',{terminal_receipt:productRef});
  }
  const old=put('ops/ro-stack/dashboard/app.js','original payload\n'),m={file_count:2,files:[{path:'ops/ro-stack/dashboard/app.js',production_preimage_sha256:hash(old)},
    {path:'public/ro/new.png',production_preimage:'ABSENT'}]};m.manifest_digest=manifestDigest(m);
  const mf=put(tx+'/manifest.json',m),sql=KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}));
  const state={production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING',deployment_lease:'ACTIVE',pending_krm_transaction:P.transaction,fencing_generation:42,
    current_web_git_sha:P.currentWeb,current_native_git_sha:P.native,current_deploy_id:P.product,
    ...(finalizedProduct?{deployment_disposition:'PROMOTED',current_asset_git_sha:'2'.repeat(40),last_deploy_receipt:productRef.path,last_deploy_receipt_sha256:productRef.sha256}:{})};
  const lease={lease_id:P.leaseId,owner_task_id:P.owner,transaction_id:P.transaction,status:'ACTIVE',fencing_generation:42};
  const a={eligible:true,transaction_id:P.transaction,owner_task_id:P.owner,manifest:{sha256:hash(mf)},manifest_digest:m.manifest_digest,
    source:{tooling:{sha:P.tooling},source:{sha:P.ui}},native_identity:native,baseline:{current_fence:41,
      ...(finalizedProduct?{transaction:{transaction_id:P.product,fence:41,revision:13,status:'FINALIZED',receipt_sha256:productRef.sha256}}:{}),
      product:{transaction_id:P.product,final_receipt:productRef},native:[],config:[],absent:[],sql,...(sql_contract?{sql_contract}:{})}};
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
test('FINALIZED fence41 plus authentic FAILED_CLOSED fence42 derives forward admission for fence43',async t=>{
  const f=fixture(t,{finalizedProduct:true});await closeGachaPredispatch(await proof(f),{lock:lockExecutor});
  const before=txManifest(f.root),p=readFinalizedPredecessor(f.root,P.product,{closureOptions:{testMode:true,gachaPins:f.pins}}),
    control=read(path.join(f.txRoot,'journal.json'));
  assert.equal(p.product.fence,41);assert.deepEqual(p.transaction,{transaction_id:P.transaction,fence:42,revision:2,status:'FAILED_CLOSED',receipt_sha256:control.terminal_receipt.sha256});
  const source={sha:'6b18929200250339f9e32c60787006377b5fc0cb',paths:['ops/ro-stack/dashboard/app.js'],read:()=>Buffer.from('forward payload\n')},
    executor={sha:'6'.repeat(40),fingerprint:'7'.repeat(64)},transaction='PC10_G8L169_WEB6B18_FORWARD_20261014',
    d=deriveWebRelease({predecessor:p,source,webRef:'refs/heads/fixture',owner:P.owner,transaction,productVersion:transaction,executor}),
    authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
      tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',tooling_sha:'8'.repeat(40),executor_schema:'krm-fixed-executor-v2',release_manifest_schema:'krm-release-data-v2',
      release_admissions:{[P.transaction]:{status:'ACTIVE',historical:true}}},
    facts={repository:REPOSITORY,head:executor.sha,remote_tooling_sha:executor.sha,clean:true,fingerprint:executor.fingerprint},
    proposal=buildWebAuthorityProposal(authority,d,facts);
  assert.equal(validateToolingAuthority(d,proposal,facts).executor_sha,executor.sha);
  assert.deepEqual(proposal.release_admissions[P.transaction],authority.release_admissions[P.transaction]);
  assert.equal(d.predecessor.transaction.fence+1,43);assert.deepEqual(txManifest(f.root),before,'reader/derivation do not write fixture state');
  assert.throws(()=>deriveWebRelease({predecessor:p,source,webRef:'refs/heads/fixture',owner:P.owner,
    transaction:P.transaction,productVersion:P.transaction,executor}),/RELEASE_IDENTITY/,'closed transaction cannot be reused');
});
test('fence43 reader refuses a predecessor before closure',t=>{
  const f=fixture(t,{finalizedProduct:true}),before=txManifest(f.root);
  assert.throws(()=>readFinalizedPredecessor(f.root,P.product,{closureOptions:{testMode:true,gachaPins:f.pins}}),/ACTIVE_LEASE_OR_PENDING/);
  assert.deepEqual(txManifest(f.root),before);
});
for(const [name,mutate] of [
  ['ACTIVE shared lease',f=>f.put(KRM_LEASE,{status:'ACTIVE'})],
  ['pending transaction',f=>f.put(KRM_PENDING,{transaction_id:P.transaction})],
  ['ACTIVE control journal',f=>f.put(path.relative(f.root,f.txRoot)+'/journal.json',{...read(path.join(f.txRoot,'journal.json')),status:'ACTIVE'})],
  ['missing closure release',f=>fs.unlinkSync(path.join(f.txRoot,'failed-closure/lease-released.json'))],
  ['fence gap',f=>f.put(STATE,{...read(path.join(f.root,STATE)),fencing_generation:44})],
  ['fence reuse',f=>f.put(STATE,{...read(path.join(f.root,STATE)),fencing_generation:41})],
  ['terminal hash drift',f=>fs.appendFileSync(path.join(f.txRoot,'failed-closure/terminal.json'),' ')],
  ['latest control mismatch',f=>{const s=read(path.join(f.root,STATE));s.latest_deployment_transaction_state.revision++;f.put(STATE,s);}],
  ['foreign ACTIVE transaction',f=>f.put('.local/ro-stack/krm-transactions/FOREIGN/journal.json',{status:'ACTIVE'})],
])test('fence43 reader fails closed on '+name,async t=>{
  const f=fixture(t,{finalizedProduct:true});await closeGachaPredispatch(await proof(f),{lock:lockExecutor});mutate(f);
  const before=txManifest(f.root);
  assert.throws(()=>readFinalizedPredecessor(f.root,P.product,{closureOptions:{testMode:true,gachaPins:f.pins}}),
    e=>/^(KRM_|G95_|GACHA_)/.test(e.message)||e.code==='ENOENT');
  assert.deepEqual(txManifest(f.root),before,'rejection is read-only');
});
function originalEvidence(f){return ['manifest.json','admission.json','web-only-plan.json','web.intent.json','web.attempt.json'].map(n=>hash(path.join(f.txRoot,n)));}
function txManifest(root){
  const out={};const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else out[path.relative(root,file).replaceAll('\\','/')]=hash(file);
  }};walk(root);return out;
}
test('precheck is read-only; close preserves payload, attempts and consumes fence42; shared packet verifies',async t=>{
  const f=fixture(t),before=originalEvidence(f),args=await proof(f),r=await closeGachaPredispatch(args,{lock:lockExecutor});
  assert.equal(r.result,'FAILED_CLOSED');assert.deepEqual(originalEvidence(f),before);assert.equal(fs.readFileSync(f.old,'utf8'),'original payload\n');
  assert.equal(fs.existsSync(path.join(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(path.join(f.root,KRM_PENDING)),false);
  const j=read(path.join(f.txRoot,'journal.json')),s=read(path.join(f.root,STATE));assert.equal(j.revision,2);assert.equal(s.fencing_generation,42);assert.equal(s.production_drift,'CLOSED');
  const options={testMode:true,gachaPins:f.pins};assert.equal(verifyFailedClosureTerminal(f.root,f.txRoot,j,options).consumed_fence_count,1);
  const packet=failedClosurePacket(f.root,P.transaction,options);assert.equal(packet.length,11);assert.equal(consumedFailureCount(packet),1);
  assert.equal(verifyFailedClosurePacket(packet,r=>read(path.join(f.root,r.path)),options).fencing_generation,42);
  const closed=await precheckGachaPredispatch(f.args);assert.equal(closed.message,'already closed');assert.deepEqual(closed.packet,packet);
  assert.equal((await closeGachaPredispatch(args,{lock:lockExecutor})).result,'ALREADY_FAILED_CLOSED');
});
for(const cut of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('same CAS prefix resumes after '+cut,async t=>{
  const f=fixture(t),args=await proof(f),before=originalEvidence(f);
  await assert.rejects(closeGachaPredispatch({...args,afterDurable:async x=>{if(x===cut)throw Error('CUT');}},{lock:lockExecutor}),/CUT/);
  const result=await closeGachaPredispatch(args,{lock:lockExecutor});assert.ok(['FAILED_CLOSED','ALREADY_FAILED_CLOSED'].includes(result.result));
  assert.deepEqual(originalEvidence(f),before);assert.equal(read(path.join(f.root,STATE)).fencing_generation,42);
});
test('before/after transaction manifest allows only the defined closure files and journal CAS',async t=>{
  const f=fixture(t),args=await proof(f),before=txManifest(f.txRoot);
  await closeGachaPredispatch(args,{lock:lockExecutor});const after=txManifest(f.txRoot);
  assert.deepEqual(Object.keys(after).filter(n=>!Object.hasOwn(before,n)).sort(),['intent','lease-released','receipt','release-intent','terminal'].map(n=>'failed-closure/'+n+'.json').sort());
  assert.deepEqual(Object.keys(before).filter(n=>before[n]!==after[n]),['journal.json']);
});
test('terminal packet returns already closed after runtime changes without sampling or writes',async t=>{
  const f=fixture(t),args=await proof(f);await closeGachaPredispatch(args,{lock:lockExecutor});
  f.procs.dashboard[0].ProcessId++;f.args.adapter.snapshot=()=>{throw Error('MUST_NOT_SAMPLE');};
  const before=txManifest(f.txRoot);
  assert.equal((await precheckGachaPredispatch(f.args)).message,'already closed');
  assert.equal((await closeGachaPredispatch({...args,proofFile:undefined,proofSha256:undefined},{lock:lockExecutor})).message,'already closed');
  assert.deepEqual(txManifest(f.txRoot),before);
  fs.appendFileSync(path.join(f.txRoot,'failed-closure/receipt.json'),' ');
  await assert.rejects(precheckGachaPredispatch(f.args),/G95_CLOSURE_EVIDENCE_CHANGED/);
});
for(const resume of [false,true])test('real killed closure process '+(resume?'reclaims a later owned lock':'retains an initial ambiguous lock'),async t=>{
  const f=fixture(t),args=await proof(f);
  if(resume)await assert.rejects(closeGachaPredispatch({...args,afterDurable:phase=>{if(phase==='intent')throw Error('PREFIX');}},{lock:lockExecutor}),/PREFIX/);
  const signal=path.join(f.root,'kill-ready'),worker=f.put('kill-worker.json',{args,snapshot:f.snapshot,processes:f.procs,sql:await f.args.adapter.sql(),signal,cut:resume?'receipt':'intent'});
  const child=spawn(process.execPath,[fileURLToPath(new URL('./fixtures/gacha-closure-kill-worker.mjs',import.meta.url)),worker],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let stderr='';child.stderr.on('data',b=>{stderr+=b;});
  const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));let killed=false;
  try{
    const deadline=Date.now()+20000;while(!fs.existsSync(signal)&&Date.now()<deadline&&child.exitCode===null)await new Promise(r=>setTimeout(r,20));
    assert.ok(fs.existsSync(signal),'child did not reach durable cut: '+stderr);
    const file=path.join(f.txRoot,'executor.lock.json');
    child.kill('SIGKILL');killed=true;await exited;
    if(resume)fs.writeFileSync(file,JSON.stringify(read(file))+'\r\n');
    const raw=fs.readFileSync(file),before=txManifest(f.txRoot);
    if(!resume){
      await assert.rejects(precheckGachaPredispatch(f.args),/KRM_EXECUTOR_BUSY/);
      await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),/KRM_EXECUTOR_BUSY/);
      assert.deepEqual(txManifest(f.txRoot),before);return;
    }
    assert.equal((await precheckGachaPredispatch(f.args)).result,'PASS');assert.deepEqual(txManifest(f.txRoot),before);
    assert.equal((await closeGachaPredispatch(args,{lock:lockExecutor})).result,'FAILED_CLOSED');
    const abandoned=fs.readdirSync(f.txRoot).filter(n=>n.startsWith('abandoned-lock-'));
    assert.equal(abandoned.length,1);assert.deepEqual(fs.readFileSync(path.join(f.txRoot,abandoned[0])),raw);
    assert.equal(fs.existsSync(file),false);assert.deepEqual(originalEvidence(f),['manifest.json','admission.json','web-only-plan.json','web.intent.json','web.attempt.json'].map(n=>before[n]));
  }finally{if(!killed&&child.exitCode===null){child.kill('SIGKILL');await exited;}}
});
for(const [name,change] of Object.entries({live:c=>{c.pid=process.pid;},foreign:c=>{c.transaction_id='foreign';},
  earlier:(c,intent)=>{c.started_at=intent.created_at;},invalid:c=>{c.started_at='unknown';}}))
test('stale reclaim refuses '+name+' claim and leaves the transaction manifest unchanged',async t=>{
  const f=fixture(t),args=await proof(f);
  await assert.rejects(closeGachaPredispatch({...args,afterDurable:phase=>{if(phase==='intent')throw Error('PREFIX');}},{lock:lockExecutor}),/PREFIX/);
  const intent=read(path.join(f.txRoot,'failed-closure/intent.json'));
  const claim={transaction_id:P.transaction,pid:2147483646,token:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',started_at:new Date(Date.parse(intent.created_at)+1000).toISOString()};
  change(claim,intent);f.put(path.relative(f.root,f.txRoot)+'/executor.lock.json',claim);
  const before=txManifest(f.txRoot);
  await assert.rejects(precheckGachaPredispatch(f.args),/KRM_EXECUTOR_BUSY/);
  await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),/KRM_EXECUTOR_BUSY/);
  assert.deepEqual(txManifest(f.txRoot),before);
});
test('exclusive write collision and serialization failure clean their own partials',t=>{
  const f=fixture(t),file=f.put('durable.json',{original:true}),raw=fs.readFileSync(file);
  assert.throws(()=>writeNew(file,{replacement:true}),{code:'EEXIST'});assert.deepEqual(fs.readFileSync(file),raw);
  const value={};value.circular=value;assert.throws(()=>writeNew(path.join(f.root,'circular.json'),value),/circular/i);
  assert.equal(fs.readdirSync(f.root).some(n=>n.endsWith('.partial')),false);
});
test('cleanup failure preserves the original exclusive-write error',t=>{
  const f=fixture(t),file=f.put('durable.json',{original:true});const unlink=fs.unlinkSync;
  t.mock.method(fs,'unlinkSync',p=>{if(p.endsWith('.partial'))throw Error('CLEANUP_FAILED');return unlink(p);});
  assert.throws(()=>writeNew(file,{}),e=>e.code==='EEXIST'&&e.cleanup_error==='CLEANUP_FAILED');
});
test('shared allocation gate closes the stale-lock double-close window',async t=>{
  const f=fixture(t),args=await proof(f);
  await assert.rejects(closeGachaPredispatch({...args,afterDurable:phase=>{if(phase==='intent')throw Error('PREFIX');}},{lock:lockExecutor}),/PREFIX/);
  const intent=read(path.join(f.txRoot,'failed-closure/intent.json')),file=f.put(path.relative(f.root,f.txRoot)+'/executor.lock.json',{
    transaction_id:P.transaction,pid:2147483646,token:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',started_at:new Date(Date.parse(intent.created_at)+1000).toISOString()});
  const unlink=fs.unlinkSync;let contenders=0;
  t.mock.method(fs,'unlinkSync',p=>{if(p===file&&read(file).pid!==process.pid){
    contenders++;assert.throws(()=>lockExecutor({txRoot:f.txRoot,transactionId:P.transaction}),/KRM_EXECUTOR_BUSY/);
  }return unlink(p);});
  assert.equal((await closeGachaPredispatch(args,{lock:lockExecutor})).result,'FAILED_CLOSED');
  assert.equal(contenders,1);assert.equal(fs.readdirSync(f.txRoot).some(n=>n.startsWith('.executor-lock-allocation')),false);
});
test('a really killed allocation holder is retained until timeout then safely reclaimed',async t=>{
  const f=fixture(t),args=await proof(f),signal=path.join(f.root,'allocation-ready');
  const worker=f.put('allocation-worker.json',{args,snapshot:f.snapshot,processes:f.procs,sql:await f.args.adapter.sql(),signal,cut:'allocation'});
  const child=spawn(process.execPath,[fileURLToPath(new URL('./fixtures/gacha-closure-kill-worker.mjs',import.meta.url)),worker],{windowsHide:true,stdio:'ignore'});
  const exited=new Promise(resolve=>child.once('exit',resolve));
  try{
    const deadline=Date.now()+20000;while(!fs.existsSync(signal)&&Date.now()<deadline&&child.exitCode===null)await new Promise(r=>setTimeout(r,20));
    assert.ok(fs.existsSync(signal));const names=fs.readdirSync(f.txRoot).filter(n=>n.startsWith('.executor-lock-allocation-'));
    assert.equal(names.length,1);const gate=path.join(f.txRoot,names[0]);
    child.kill('SIGKILL');await exited;
    await assert.rejects(precheckGachaPredispatch(f.args),/KRM_EXECUTOR_BUSY/);assert.equal(fs.existsSync(gate),true);
    // Only the fixture's clock state is accelerated; the killed PID is real.
    const old=new Date(Date.now()-EXECUTOR_ALLOCATION_TIMEOUT_MS-1000);fs.utimesSync(gate,old,old);
    assert.equal((await precheckGachaPredispatch(f.args)).result,'PASS');assert.equal(fs.existsSync(gate),true);
    assert.equal((await closeGachaPredispatch(args,{lock:lockExecutor})).result,'FAILED_CLOSED');assert.equal(fs.existsSync(gate),false);
  }finally{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}}
});
test('a live allocation holder remains BUSY even after timeout',async t=>{
  const f=fixture(t),args=await proof(f),gate=path.join(f.txRoot,'.executor-lock-allocation-'+process.pid+'-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
  fs.mkdirSync(gate);const old=new Date(Date.now()-EXECUTOR_ALLOCATION_TIMEOUT_MS-1000);fs.utimesSync(gate,old,old);
  await assert.rejects(precheckGachaPredispatch(f.args),/KRM_EXECUTOR_BUSY/);
  await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),/KRM_EXECUTOR_BUSY/);assert.equal(fs.existsSync(gate),true);
});
test('non-Error observation failures preserve a diagnostic record',async t=>{
  const f=fixture(t);f.args.adapter.sql=()=>{throw null;};
  await assert.rejects(precheckGachaPredispatch(f.args),/null; evidence=/);
  assert.equal(read(diagnostics(f)[0]).error.message,'null');
});
test('G95 production observer accepts legacy pinned identities and rejects real comparison drift',async t=>{
  const f=fixture(t),admission=read(path.join(f.txRoot,'admission.json'));
  for(const role of ['dashboard','mariadb'])Object.assign(f.procs[role][0],{ExecutablePath:'C:/fixture/'+role,ParentProcessId:7,Name:role,CommandLine:'secret'});
  const health=f.put('g95-health.json',{processes:closureProcessIdentity(f.procs)});
  const c={root:f.root,pins:{...f.pins,health:{path:health,sha256:hash(health)}},testMode:false};
  const transport={...f.args.adapter,sql:async()=>f.args.adapter.sql()};
  // The observer executes the production predicates, including the pinned health file.
  const result=await observeG95Closure(c,admission,transport);assert.deepEqual(result.processes,closureProcessIdentity(f.procs));
  f.procs.dashboard[0].CreationDate='changed';await assert.rejects(observeG95Closure(c,admission,transport),/G95_CLOSURE_RUNTIME_IDENTITY_DRIFT/);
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
  await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),/^Error: KRM_EXECUTOR_BUSY$/);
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

const runtimeDrifts={actors:p=>p.actors.push({ProcessId:99,CreationDate:'child-created',ParentProcessId:process.pid,Name:'powershell.exe'}),
  openkore:p=>p.openkore.push({ProcessId:98,CreationDate:'kore-created'}),
  dashboardMissing:p=>p.dashboard.splice(0),dashboardDuplicate:p=>p.dashboard.push({...p.dashboard[0],ProcessId:97}),
  dashboardPid:p=>p.dashboard[0].ProcessId++,dashboardCreated:p=>p.dashboard[0].CreationDate='changed',
  databaseMissing:p=>p.mariadb.splice(0),databaseDuplicate:p=>p.mariadb.push({...p.mariadb[0],ProcessId:96}),
  databasePid:p=>p.mariadb[0].ProcessId++,databaseCreated:p=>p.mariadb[0].CreationDate='changed'};
function diagnostics(f){const dir=path.join(f.root,'.local/ro-stack/krm-closure-diagnostics',P.transaction);return fs.readdirSync(dir).map(n=>path.join(dir,n));}
for(const [name,change] of Object.entries(runtimeDrifts))test('precheck and in-lock rejection preserve exact sample and comparisons: '+name,async t=>{
  const f=fixture(t),args=await proof(f),before=originalEvidence(f);
  f.procs.all=[{ProcessId:77,ParentProcessId:process.pid,Name:'node.exe',CreationDate:'all-created',CommandLine:'unrelated child --token secret-all'}];
  f.procs.sampling={collector_pid:76,executor_pid:process.pid,excluded_pids:[76,process.pid]};change(f.procs);
  const sampled=structuredClone(f.procs);let calls=0;f.args.adapter.processes=()=>{calls++;return f.procs;};
  await assert.rejects(precheckGachaPredispatch(f.args),/GACHA_CLOSURE_RUNTIME_DRIFT; evidence=/);
  const first=diagnostics(f)[0],firstBytes=fs.readFileSync(first);
  await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),/GACHA_CLOSURE_RUNTIME_DRIFT; evidence=/);
  assert.equal(calls,2,'one identical sample per observed rejection');assert.equal(diagnostics(f).length,2);
  assert.deepEqual(fs.readFileSync(first),firstBytes);
  const records=diagnostics(f).map(read);assert.deepEqual(records.map(r=>r.executor_lock_present).sort(),[false,true]);
  for(const r of records){assert.equal(r.transaction_id,P.transaction);
    assert.deepEqual(r.observation.processes.sampling,sampled.sampling);
    assert.deepEqual(r.observation.processes.all,[{...sampled.all[0],CommandLine:'[REDACTED]',command_scripts:[]}]);
    assert.ok(!JSON.stringify(r).includes('secret-all'));
    for(const role of ['actors','openkore','dashboard','mariadb']){
      assert.equal(r.comparisons[role].actual.count,sampled[role].length);
      assert.deepEqual(r.comparisons[role].actual.pids,sampled[role].map(p=>p.ProcessId));
      assert.deepEqual(r.comparisons[role].actual.creation_dates,sampled[role].map(p=>p.CreationDate??null));
    }
    assert.deepEqual(r.comparisons.dashboard.expected,{count:1,pids:[P.dashboardPid],creation_dates:[P.dashboardCreated]});
    assert.deepEqual(r.comparisons.mariadb.expected,{count:1,pids:[P.databasePid],creation_dates:[P.databaseCreated]});
  }
  assert.deepEqual(originalEvidence(f),before);assert.equal(read(path.join(f.txRoot,'journal.json')).status,'READY');
  assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);assert.equal(fs.existsSync(path.join(f.txRoot,'executor.lock.json')),false);
});
test('failure evidence refuses an existing filename without replacing its bytes',t=>{
  const f=fixture(t),file=f.put('diagnostic.json','original evidence\n'),before=fs.readFileSync(file);
  assert.throws(()=>writeGachaObservationFailure(file,{...f.args,txRoot:f.txRoot,pins:{...P,...f.pins}},
    read(path.join(f.txRoot,'admission.json')),{processes:f.procs},Error('rejected')),e=>e.code==='EEXIST');
  assert.deepEqual(fs.readFileSync(file),before);
});
for(const phase of ['native','sql','health','audit'])test('observed rejection retains diagnostics on '+phase+' failure',async t=>{
  const f=fixture(t);
  if(phase==='native')f.snapshot.counts.map=2;
  if(phase==='sql')f.args.adapter.sql=async()=>{throw Error('SQL_FAILED');};
  if(phase==='health')f.args.adapter.web=async()=>({ok:false});
  if(phase==='audit')f.args.adapter.processes=()=>{throw Error('PROCESS_AUDIT_FAILED');};
  await assert.rejects(precheckGachaPredispatch(f.args),/; evidence=/);
  const r=read(diagnostics(f)[0]);
  if(phase==='audit'){assert.equal(r.observation.process_audit_error,'PROCESS_AUDIT_FAILED');assert.equal(r.comparisons.dashboard.actual.count,null);}
  else for(const role of ['actors','openkore','dashboard','mariadb'])assert.deepEqual(r.observation.processes[role].map(x=>x.ProcessId),f.procs[role].map(x=>x.ProcessId));
  assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);
});
test('Windows collector retains full rows and excludes its probe, executor and ancestors from actors',{skip:process.platform!=='win32'},()=>{
  const p=processes({diagnostics:true});assert.ok(p.all.some(row=>row.ProcessId===process.pid));
  assert.equal(p.sampling.executor_pid,process.pid);
  assert.ok(p.sampling.excluded_pids.includes(p.sampling.collector_pid));
  assert.ok(p.sampling.excluded_pids.includes(process.pid));
  for(const row of p.all)for(const field of ['ProcessId','ParentProcessId','Name','ExecutablePath','CreationDate','CommandLine'])assert.ok(Object.hasOwn(row,field));
  for(const role of ['actors','dashboard','mariadb','openkore'])for(const row of p[role])assert.deepEqual(row,p.all.find(x=>x.ProcessId===row.ProcessId));
  for(const row of p.actors)assert.ok(!p.sampling.excluded_pids.includes(row.ProcessId));
  const legacy=processes();assert.deepEqual(Object.keys(legacy).sort(),['actors','dashboard','mariadb','openkore']);
  for(const role of ['dashboard','mariadb'])for(const row of legacy[role])assert.deepEqual(Object.keys(row).sort(),['CreationDate','ExecutablePath','ProcessId']);
});
test('legacy G95 pinned process identities retain exact equality with expanded diagnostic rows',()=>{
  const pinned={actors:[],openkore:[],dashboard:[{ProcessId:P.dashboardPid,ExecutablePath:'node.exe',CreationDate:P.dashboardCreated}],
    mariadb:[{ProcessId:P.databasePid,ExecutablePath:'mariadbd.exe',CreationDate:P.databaseCreated}]};
  const expanded={...pinned,all:[{ProcessId:123}],sampling:{executor_pid:123},
    dashboard:pinned.dashboard.map(row=>({...row,ParentProcessId:123,Name:'node.exe',CommandLine:'dashboard.mjs --token secret'})),
    mariadb:pinned.mariadb.map(row=>({...row,ParentProcessId:123,Name:'mariadbd.exe',CommandLine:'-psecret'}))};
  assert.deepEqual(closureProcessIdentity(expanded),pinned);
  for(const role of ['dashboard','mariadb'])assert.equal(equal(closureProcessIdentity(expanded)[role],pinned[role]),true);
});
test('successful precheck proof and durable closure omit all process command lines and full machine list',async t=>{
  const f=fixture(t);f.procs.all=[{ProcessId:99,CommandLine:'--token secret-all'}];f.procs.sampling={excluded_pids:[99]};
  for(const role of ['dashboard','mariadb'])Object.assign(f.procs[role][0],{CommandLine:'--password secret-service',ParentProcessId:99,Name:role});
  const args=await proof(f),p=read(args.proofFile);
  assert.deepEqual(Object.keys(p.health.processes).sort(),['actors','dashboard','mariadb','openkore']);
  await closeGachaPredispatch(args,{lock:lockExecutor});
  for(const file of [args.proofFile,path.join(f.txRoot,'failed-closure/intent.json'),path.join(f.txRoot,'failed-closure/receipt.json')]){
    const content=fs.readFileSync(file,'utf8');assert.ok(!/CommandLine|secret-all|secret-service|excluded_pids/.test(content));
  }
});
test('diagnostic publication failure preserves original rejection and existing evidence bytes',async t=>{
  const f=fixture(t),args=await proof(f);f.procs.dashboard[0].ProcessId++;
  const link=fs.linkSync;let evidence;
  t.mock.method(fs,'linkSync',(partial,file)=>{
    if(file.includes('krm-closure-diagnostics')){evidence=file;fs.writeFileSync(file,'retained original\n',{flag:'wx'});}
    return link(partial,file);
  });
  await assert.rejects(closeGachaPredispatch(args,{lock:lockExecutor}),e=>e.message.startsWith('GACHA_CLOSURE_RUNTIME_DRIFT; evidence_write_failed=')&&e.message.endsWith(':EEXIST'));
  assert.equal(fs.readFileSync(evidence,'utf8'),'retained original\n');
  assert.equal(read(path.join(f.txRoot,'journal.json')).status,'READY');assert.equal(fs.existsSync(path.join(f.txRoot,'failed-closure')),false);
  assert.equal(fs.existsSync(path.join(f.txRoot,'executor.lock.json')),false);
});
