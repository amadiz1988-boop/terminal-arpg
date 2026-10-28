import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {executeG95} from '../../krm-web-only-executor.mjs';
import {KRM} from '../../krm-release-identity.mjs';
import {krmSqlSchemas} from '../../krm-authority-adapter.mjs';
import {KRM_LEASE,KRM_PENDING} from '../../krm-successor-contract.mjs';
import {hash,STATE} from '../../krm-executor-contract.mjs';
import {sealReleaseData,fixedExecutorIdentity,assertReleaseScope} from '../../krm-release-data.mjs';
import {manifestDigest} from '../../web-complete-manifest.mjs';
import {releaseReceiptIdentity} from '../../krm-v2-authority.mjs';

// Replay a real PS receipt through the public apply entry in a separate temp tree.
// Only envelope identities are rebound; files/files_changed and their hashes are
// preserved verbatim, so extra retained rows cannot be hidden by the harness.
export async function assertRetiredReceiptThroughApply(t,input,receipt){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-retired-receipt-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put=(p,value)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});
    fs.writeFileSync(f,Buffer.isBuffer(value)?value:JSON.stringify(value));return f;};
  const fingerprint=fixedExecutorIdentity(fileURLToPath(new URL('../../../../',import.meta.url))).sha256;
  const d=sealReleaseData({...input.release_data,executor:{...input.release_data.executor,sha256:fingerprint}});
  const tx=d.release_id,owner=d.owner_task_id,prefix='.local/ro-stack/krm-transactions/'+tx;
  const m={...input,release_data:d,production_root:root,candidate_root:path.join(root,'candidate'),source_root:path.join(root,'source')};
  m.manifest_digest=manifestDigest(m);
  for(const row of m.files){const bytes=fs.readFileSync(path.join(input.candidate_root,row.path));put(row.path,bytes);put('candidate/'+row.path,bytes);}
  const manifestFile=put(prefix+'/manifest.json',m),manifest={path:manifestFile,sha256:hash(manifestFile)};
  const before=[...m.files.filter(r=>r.production_preimage!=='ABSENT').map(r=>({path:r.path,sha256:r.production_preimage_sha256,source_class:r.source_class})),
    ...m.removed_files.map(r=>({path:r.path,sha256:r.before_sha256,source_class:'GIT_SOURCE'}))];
  const predecessor=d.predecessor.product,current_fence=d.predecessor.transaction.fence;
  const product={transaction_id:predecessor.deploy_id,fence:predecessor.fence,final_receipt:{sha256:predecessor.receipt_sha256}};
  const baseline={product,current_fence,baseline:before,release:{native_sha:d.sources.native.sha,asset_sha:d.sources.assets.sha},
    history:[],native:[],config:[],absent:[],state:{current_deploy_id:product.transaction_id},sql:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}))};
  const scope=assertReleaseScope(m,{owner,product,current_fence,native_sha:d.sources.native.sha,asset_sha:d.sources.assets.sha,baseline:before});
  const pids={},processes={},native_port_owners={},native_identity={};
  for(const [i,n]of ['login','char','map'].entries()){
    const pid=11+i,started_at='2026-10-28T00:00:00Z';
    const executable_path=put('.local/ro-stack/rathena/'+n+'-server.exe',Buffer.from('isolated '+n));
    pids[n]=pid;native_port_owners[n]=[pid];processes[n]={pid,started_at,executable_path,in_any_job:false};
    native_identity[n]={pid,started_at,executable_path,sha256:hash(executable_path)};
  }
  const runtime={pass:true,counts:{login:1,char:1,map:1},pids,processes,native_port_owners,database_pid:14,dashboard_pid:15,openkore_runtime_count:0,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_receipt:{procdumpAttachStatus:'ATTACHED'},launcher_pids:[],lifecycle_lock_present:false};
  const source={source:{sha:d.sources.web.sha},tooling:{sha:'4'.repeat(40)}};
  const a={schema_version:'krm-v2-admission-v1',eligible:true,transaction_id:tx,owner_task_id:owner,test_mode:true,manifest,
    manifest_digest:m.manifest_digest,source,baseline,native_identity,scope};
  const admissionFile=put(prefix+'/admission.json',a),created_at='2026-10-28T00:00:00Z';
  const lease={lease_id:'fixture-lease',owner_task_id:owner,transaction_id:tx,status:'ACTIVE',promotion_mode:m.promotion_mode,fencing_generation:scope.next_fence,
    admission_manifest:manifest.path,admission_manifest_sha256:manifest.sha256,manifest_digest:m.manifest_digest,
    web_deploy_git_sha:d.sources.web.sha,native_deploy_git_sha:d.sources.native.sha,created_at,
    ...(d.cutover?releaseReceiptIdentity(d):{})};
  put(prefix+'/web-only-plan.json',{schema_version:'krm-v2-plan-v1',transaction_id:tx,owner_task_id:owner,
    admission:{path:admissionFile,sha256:hash(admissionFile)},manifest,lease,created_at});
  put(KRM_LEASE,lease);put(KRM_PENDING,{...lease,status:'READY'});
  put(STATE,{...baseline.state,production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING',deployment_lease:'ACTIVE',pending_krm_transaction:tx,fencing_generation:scope.next_fence,
    ...(lease.executor_sha?{last_successful_product_version:{deploy_id:product.transaction_id,fence:product.fence,receipt_sha256:product.final_receipt.sha256},
      latest_deployment_transaction_state:{transaction_id:tx,fence:lease.fencing_generation,journal_path:prefix+'/journal.json'}}:{})});
  put(prefix+'/journal.json',{status:'READY',revision:1,lease});
  const run='.local/ro-stack/dashboard/deploy-receipts/manifest-'+ 'b'.repeat(32),receipt_path=run+'/deploy-receipt.json';
  put(prefix+'/web.intent.json',{transaction_id:tx,manifest,run_root:run,receipt_path});
  put(receipt_path,{...receipt,test_mode:true,owner_task_id:owner,transaction_id:tx,lease_id:lease.lease_id,fencing_generation:lease.fencing_generation,
    manifest_sha256:manifest.sha256,candidate_commit:d.sources.web.sha,web_git_sha:d.sources.web.sha,native_git_sha:d.sources.native.sha});
  const result=await executeG95({root,transactionId:tx,owner,testMode:true,execute:true,action:'apply',
    releaseAuthority:{manifest_digest:d.digest,owner_task_id:owner,release_id:tx,sources:d.sources,
      task_status:'ACTIVE',clean:true,tracked:true,published:true,executor_sha256:fingerprint},
    adapter:{snapshot:async()=>runtime,web:async()=>({ok:true}),ownership:async()=>true,
      sql:async()=>KRM.sql.map((r,i)=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,table:krmSqlSchemas()[i].table,
        reasons:[],information_schema:[],measured_at:created_at}})),
      deploy:async()=>assert.fail('receipt consumption must not redispatch'),
    }});
  assert.equal(result.result,'APPLIED');return result;
}
