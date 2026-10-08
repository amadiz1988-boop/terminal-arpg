import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {executeKrm} from '../../krm-release-executor.mjs';
import {precheckS16FailedClosure,verifyS16FailedClosureTerminal} from '../../krm-successor16-failed-closure.mjs';
import {S16_TRANSACTION,S16_LEASE} from '../../krm-successor16-recovery.mjs';
import {KRM} from '../../krm-release-identity.mjs';
import {krmSqlSchemas} from '../../krm-authority-adapter.mjs';
import {KRM_LEASE,KRM_PENDING} from '../../krm-successor-contract.mjs';
import {STATE,hash,at,read,reference,assertNoLiveTransaction} from '../../krm-executor-contract.mjs';
import {manifestDigest} from '../../web-complete-manifest.mjs';

const put=(f,v)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v,null,2)+'\n');return f;};
const byteHash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
export function failedClosureFixture(t) {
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
  const classifications=KRM.sql.map((r,i)=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,table:krmSqlSchemas(KRM)[i].table,
    reasons:[],information_schema:[],measured_at:'2026-09-30T00:00:00Z'}}));
  const adapter={snapshot:async()=>runtime,sql:async()=>classifications,web:async()=>({ok:true})};
  const args={root,transactionId:S16_TRANSACTION,owner:KRM.owner,testMode:true,closurePins:pins,closureAdapter:adapter};
  return {root,tx,dir,b,pins,runtime,classifications,args,adapter,precheck:()=>precheckS16FailedClosure({...args,pins,readonlyAdapter:adapter}),
    close:extra=>executeKrm({...args,action:'close-failed',...extra}),write};
}
