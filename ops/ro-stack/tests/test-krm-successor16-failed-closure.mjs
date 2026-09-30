import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {executeKrm} from '../krm-release-executor.mjs';
import {precheckS16FailedClosure,verifyS16FailedClosureTerminal} from '../krm-successor16-failed-closure.mjs';
import {S16_TRANSACTION,S16_LEASE} from '../krm-successor16-recovery.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
import {STATE,hash,at,read,reference,assertNoLiveTransaction} from '../krm-executor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';

const put=(f,v)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n');return f;};
const byteHash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
function fixture(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-s16-close-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const tx=at(root,'.local/ro-stack/krm-transactions/'+S16_TRANSACTION),dir=at(tx,'bundle');
  fs.mkdirSync(dir,{recursive:true});
  const write=(base,p,v)=>put(at(base,p),v);
  const refJson=(p,v)=>reference(dir,write(dir,p,v));
  const rows=[];
  const payload=(p,content,cls='GIT_SOURCE')=>{
    const bytes=Buffer.from(content),source='payload/'+p;
    for(const f of [at(root,p),at(dir,source)]){fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);}
    const r={path:p,source,sha256:byteHash(bytes),preimage_sha256:byteHash(bytes),source_class:cls};rows.push(r);return r;
  };
  const native=['login','char','map'].map(n=>payload('.local/ro-stack/rathena/'+n+'-server.exe','isolated-'+n));
  native.push(payload('.local/ro-stack/rathena/conf/persistent_agent_commands.json','{}'));
  payload('ops/ro-stack/dashboard/app.js','accepted S15 Web');
  payload('ops/ro-stack/dashboard/assets/retained.bin','\0asset','PRIVATE_ASSET_RELEASE');
  const config=[payload('config/stack.config.psd1','accepted config')];
  const sql=KRM.sql.map((r,i)=>({path:r.path,source:'sql/'+i+'.sql',sha256:r.git_blob_sha256}));
  // The production inspector pins canonical SQL digests. Tests use real fixture
  // bytes while its returned schema remains the canonical classification array.
  for(const r of sql){const f=at(dir,r.source);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,'SQL '+r.path);r.sha256=hash(f);}
  const m={file_count:rows.length,files:rows.map(r=>({path:r.path,sha256:r.sha256,size:fs.statSync(at(dir,r.source)).size}))};
  m.manifest_digest=manifestDigest(m);
  const jref=refJson('history/journal.json',{status:'FINALIZED'}),lref=refJson('history/lease.json',{status:'ACTIVE'});
  const pref=refJson('history/pending.json',{}),sref=refJson('history/state.json',{});
  const b={release:{web_sha:'w',native_sha:'n',asset_sha:'a'},manifest:refJson('manifest.json',m),files:rows,native,sql,config,
    config_mode:'ADOPT',sql_adoption_count:4,preflight:refJson('preflight.json',{}),baseline:refJson('baseline.json',{}),
    native_build:refJson('native-build.json',{}),predecessor:{journal:jref,lease:lref,pending:pref,state:sref,history:[]}};
  const bundleFile=write(dir,'bundle.json',b),bundle=hash(bundleFile);
  const binding={transaction_id:S16_TRANSACTION,lease_id:S16_LEASE,bundle_sha256:bundle,fencing_generation:13,owner_task_id:KRM.owner};
  const stages={};
  for(const stage of ['sql-0','sql-1','sql-2','sql-3','config']){
    const f=write(tx,'stages/'+stage+'.json',{...binding,stage,result:'COMPLETE',actual:{},recovery_decision:'ADOPT_VERIFIED_COMPLETE_NO_REPLAY'});
    stages[stage]=reference(root,f);
  }
  const originals={login:[13824,'2026-09-29T12:02:36.3700480Z'],char:[34348,'2026-09-29T12:02:38.4246990Z'],map:[24776,'2026-09-29T12:02:41.5983840Z']};
  const runtime={pass:true,counts:{login:1,char:1,map:1},pids:{login:13824,char:34348,map:24776},
    processes:Object.fromEntries(Object.entries(originals).map(([n,[pid,started_at]])=>[n,{pid,started_at,in_any_job:false,
      executable_path:at(root,'.local/ro-stack/rathena/'+n+'-server.exe')}])) ,
    native_port_owners:{login:[13824],char:[34348],map:[24776]},launcher_pids:[],lifecycle_lock_present:false,
    openkore_runtime_count:0,dashboard_pid:42040,database_pid:22792,
    procdump_receipt:{runtimeGenerationId:'ro-1790683361617',procdumpAttachStatus:'ATTACHED',mapPid:24776},
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES',target_pid:24776}};
  const intent=write(tx,'stages/native.intent.json',{...binding,expected:{files:native.map(r=>({path:r.path,sha256:r.sha256})),runtime:structuredClone(runtime)}});
  const staging=write(tx,'native-authority/preimages.json',{transaction_id:S16_TRANSACTION,artifacts:native.map((r,i)=>({path:r.path,sha256:r.sha256,backup:'preimages/'+i}))});
  for(const [i,r] of native.entries()){const f=at(tx,'native-authority/preimages/'+i);fs.mkdirSync(path.dirname(f),{recursive:true});fs.copyFileSync(at(root,r.path),f);}
  const failureNames=['failures/original.json','failures/reissue.json'];
  const failures=failureNames.map((p,i)=>{const f=write(tx,p,{...binding,stage:'native',result:'STOP_RECOVER',error:i?'NATIVE_RUNTIME_STOP_FAILED':'KRM_NATIVE_GATE_TIMEOUT'});return[p,hash(f)];});
  const admission=write(root,'evidence/admission.json',{pass:true});
  const attempt=write(tx,'recovery/s16-native-reissue-attempt.json',{...binding,max_attempts:1,journal_revision:6,
    original_intent:reference(root,intent),original_failure:reference(root,at(tx,failureNames[0])),staging:reference(root,staging),
    admission:{path:admission,sha256:hash(admission)},executor_claim:{pid:2147483647}});
  const history=Object.fromEntries(['rollback.json','handoff.intent.json','handoff.complete.json'].map(p=>[p,hash(write(tx,p,{...binding,path:p}))]));
  const lease={...binding,status:'ACTIVE'};
  write(tx,'journal.json',{...binding,status:'READY',revision:6,lease,stages});
  write(root,KRM_LEASE,lease);write(root,KRM_PENDING,binding);
  const productId='CI824_WEB_LOGIN_SELECT_20260930_15',productPath='.local/ro-stack/krm-transactions/'+productId+'/final-receipt.json';
  write(root,productPath,{result:'PROMOTED',web:'accepted S15',native:'retained'});
  write(root,STATE,{current_deploy_id:productId,last_deploy_receipt:productPath,
    fencing_generation:13,deployment_lease:'ACTIVE',pending_krm_transaction:S16_TRANSACTION,production_drift:'OPEN',
    drift_reason:'KRM_SUCCESSOR_PENDING',current_web_git_sha:'c8232daf',current_native_git_sha:'5b8c789e',unrelated:{preserve:true}});
  const pins={transaction:S16_TRANSACTION,bundle,leaseId:S16_LEASE,fence:13,release:b.release,productId,productReceipt:hash(at(root,productPath)),
    stages:Object.fromEntries(Object.entries(stages).map(([k,r])=>[k,r.sha256])),failures,history,intent:hash(intent),staging:hash(staging),attempt:hash(attempt),admission:hash(admission),
    journal:hash(at(tx,'journal.json')),lease:hash(at(root,KRM_LEASE)),pending:hash(at(root,KRM_PENDING)),state:hash(at(root,STATE))};
  const classifications=KRM.sql.map(r=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,table:'canonical_table',
    reasons:[],information_schema:[],measured_at:'2026-09-30T00:00:00Z'}}));
  const adapter={snapshot:async()=>runtime,sql:async()=>classifications,web:async()=>({ok:true})};
  const args={root,transactionId:S16_TRANSACTION,owner:KRM.owner,testMode:true,closurePins:pins,closureAdapter:adapter};
  return {root,tx,dir,b,pins,runtime,classifications,args,adapter,precheck:()=>precheckS16FailedClosure({...args,pins,readonlyAdapter:adapter}),
    close:extra=>executeKrm({...args,action:'close-failed',...extra}),write};
}

test('clean closure preserves product, adopted receipts, failure history and fence; duplicate safe',async t=>{
  const f=fixture(t),tracked=[...f.b.files.map(r=>at(f.root,r.path)),...f.pins.failures.map(([p])=>at(f.tx,p)),
    ...Object.keys(f.pins.stages).map(k=>at(f.tx,'stages/'+k+'.json')),at(f.tx,'stages/native.intent.json')];
  const before=tracked.map(hash),state=read(at(f.root,STATE));
  assert.equal((await f.precheck()).result,'PASS');assert.equal(hash(at(f.root,STATE)),f.pins.state);
  const r=await f.close();assert.equal(r.result,'FAILED_CLOSED');assert.equal(r.lease,'RELEASED');assert.equal(r.pending,null);
  assert.deepEqual(tracked.map(hash),before);assert.equal(read(at(f.tx,'journal.json')).revision,7);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,state.current_deploy_id);assert.deepEqual(read(at(f.root,STATE)).unrelated,state.unrelated);
  assert.equal(read(at(f.root,STATE)).fencing_generation,13);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);assert.equal(fs.existsSync(at(f.tx,'executor.lock.json')),false);
  assert.equal((await f.close()).result,'ALREADY_FAILED_CLOSED');
  assert.equal(verifyS16FailedClosureTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),{testMode:true,pins:f.pins}).result,'FAILED_NOT_APPLIED');
});
for(const cut of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('durable interruption/resume at '+cut,async t=>{
  const f=fixture(t);await assert.rejects(f.close({afterDurable:async s=>{if(s===cut)throw Error('interrupted');}}),/interrupted/);
  assert.equal(fs.existsSync(at(f.tx,'executor.lock.json')),false);
  assert.match((await f.close()).result,/FAILED_CLOSED$/);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
const rejections={
  'wrong transaction':f=>{f.args.transactionId='foreign';},
  'wrong owner':f=>{f.args.owner='foreign';},
  'lease drift':f=>f.write(f.root,KRM_LEASE,{...read(at(f.root,KRM_LEASE)),lease_id:'foreign'}),
  'fence drift':f=>f.write(f.root,STATE,{...read(at(f.root,STATE)),fencing_generation:14}),
  'journal revision drift':f=>f.write(f.tx,'journal.json',{...read(at(f.tx,'journal.json')),revision:8}),
  'pending drift':f=>f.write(f.root,KRM_PENDING,{...read(at(f.root,KRM_PENDING)),transaction_id:'foreign'}),
  'sealed bundle hash changed':f=>fs.appendFileSync(at(f.tx,'bundle/bundle.json'),' '),
  'payload source hash changed':f=>fs.appendFileSync(at(f.dir,f.b.files[0].source),'!'),
  'Production Native byte drift':f=>fs.appendFileSync(at(f.root,f.b.native[0].path),'!'),
  'Production Web byte drift':f=>fs.appendFileSync(at(f.root,'ops/ro-stack/dashboard/app.js'),'!'),
  'Production assets byte drift':f=>fs.appendFileSync(at(f.root,'ops/ro-stack/dashboard/assets/retained.bin'),'!'),
  'config drift':f=>fs.appendFileSync(at(f.root,f.b.config[0].path),'!'),
  'stage receipt changed':f=>fs.appendFileSync(at(f.tx,'stages/sql-0.json'),' '),
  'failure receipt changed':f=>fs.appendFileSync(at(f.tx,f.pins.failures[0][0]),' '),
  'staging backup changed':f=>fs.appendFileSync(at(f.tx,'native-authority/preimages/0'),'!'),
  'Native child COMPLETE':f=>f.write(f.tx,'stages/native.json',{result:'COMPLETE'}),
  'Native authority claim':f=>f.write(f.tx,'authority/native.json',{}),
  'assets child COMPLETE':f=>f.write(f.tx,'stages/assets.json',{}),
  'Web child COMPLETE':f=>f.write(f.tx,'stages/web.json',{}),
  'active executor':f=>f.write(f.tx,'executor.lock.json',{transaction_id:S16_TRANSACTION,pid:process.pid,token:'foreign'}),
  'launcher/lifecycle lock':f=>f.write(f.root,'.local/ro-stack/rathena/native-lifecycle.lock.json',{}),
  'competing transaction':f=>f.write(f.root,'.local/ro-stack/krm-transactions/foreign/journal.json',{status:'READY'}),
  'unknown failed terminal cannot become a predecessor':f=>f.write(f.root,'.local/ro-stack/krm-transactions/foreign/journal.json',{status:'FAILED_CLOSED'}),
  'wrong original PID':f=>{f.runtime.processes.map.pid=1;},
  'wrong original start identity':f=>{f.runtime.processes.map.started_at='2026-09-30T00:00:00Z';},
  'wrong executable path':f=>{f.runtime.processes.map.executable_path='foreign.exe';},
  'Native caller Job member':f=>{f.runtime.processes.map.in_any_job=true;},
  'Native duplicate runtime':f=>{f.runtime.counts.map=2;},
  'wrong generation':f=>{f.runtime.procdump_receipt.runtimeGenerationId='foreign';},
  'wrong port owner':f=>{f.runtime.native_port_owners.map=[1];},
  'launcher still alive':f=>{f.runtime.launcher_pids=[1];},
  'runtime unhealthy':f=>{f.runtime.pass=false;},
  'Dashboard unhealthy':f=>{f.adapter.web=async()=>({ok:false});},
  'SQL classification failure':f=>{f.classifications[0].state='BEFORE';},
  'SQL classification unknown':f=>{delete f.classifications[0].state;},
  'SQL missing classification':f=>{f.classifications.pop();},
  'SQL simplified test-double schema rejected':f=>{f.adapter.sql=async()=>({pass:true});},
  'SQL wrong artifact identity':f=>{f.classifications[0].evidence.sha256='0'.repeat(64);},
  'SQL nonempty reasons':f=>{f.classifications[0].evidence.reasons=['unknown'];}
};
for(const [name,mutate] of Object.entries(rejections))test('fail closed: '+name,async t=>{
  const f=fixture(t);assert.equal((await f.precheck()).result,'PASS');mutate(f);
  await assert.rejects(f.close(),e=>{
    assert.doesNotMatch(e.message,/KRM_ROOT_REPARSE_FORBIDDEN|KRM_TEST_TEMP_ROOT_REQUIRED/);
    return true;
  });
  assert.equal(fs.existsSync(at(f.tx,'failed-closure/receipt.json')),false);assert.equal(fs.existsSync(at(f.tx,'failed-closure/lease-released.json')),false);
});
for(const k of ['lease','pending'])test('early missing '+k+' cannot be adopted as closure progress',async t=>{
  const f=fixture(t);await assert.rejects(f.close({afterDurable:async s=>{if(s==='intent')throw Error('interrupted');}}));
  fs.unlinkSync(at(f.root,k==='lease'?KRM_LEASE:KRM_PENDING));await assert.rejects(f.close(),/NONCANONICAL_PROGRESS/);
});
test('forged intent target fails closed',async t=>{
  const f=fixture(t);await assert.rejects(f.close({afterDurable:async s=>{if(s==='intent')throw Error('interrupted');}}));
  const p=read(at(f.tx,'failed-closure/intent.json'));p.targets.state.current_web_git_sha='forged';f.write(f.tx,'failed-closure/intent.json',p);
  await assert.rejects(f.close(),/PLAN_CHANGED/);
});
test('terminal receipt tamper and forged original bytes fail closed',async t=>{
  const f=fixture(t);await f.close();const p=read(at(f.tx,'failed-closure/intent.json'));p.originals.state.raw_base64=Buffer.from('{}').toString('base64');
  f.write(f.tx,'failed-closure/intent.json',p);await assert.rejects(f.close(),/ORIGINAL_BYTES_CHANGED/);
});
test('terminal classification accepted only for exact authorized S16 receipt chain',t=>{
  const f=fixture(t);f.write(f.root,'.local/ro-stack/krm-transactions/foreign/journal.json',{status:'FAILED_CLOSED'});
  assert.throws(()=>assertNoLiveTransaction(f.root,S16_TRANSACTION));
});
test('test-only pins and adapters cannot be supplied to a live route',async t=>{
  const f=fixture(t);await assert.rejects(executeKrm({...f.args,testMode:false,action:'close-failed'}),/TEST_ONLY/);
});

test('existing S16 recovery can be imported before closure without an initialization cycle',()=>{
  const url=new URL('../krm-successor16-recovery.mjs',import.meta.url).href;
  const r=spawnSync(process.execPath,['--input-type=module','-e',`await import(${JSON.stringify(url)});`],
    {encoding:'utf8',windowsHide:true,timeout:10000});
  assert.equal(r.status,0,r.stderr);
});
