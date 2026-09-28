import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KRM } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import { hash,writeNew,read,at,reference,identities,STATE } from '../krm-executor-contract.mjs';

export function fixture({realPayload=false}={}) {
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-executor-'))),root=path.join(base,'runtime'),bundleRoot=path.join(base,'admitted');
  fs.mkdirSync(root);fs.mkdirSync(bundleRoot);
  const put=(r,p,bytes)=>{const f=at(r,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);return hash(f);};
  const rows=[['ops/ro-stack/dashboard/app.js','GIT_SOURCE','web-old','web-new'],
    ['public/ro/fixture.png','PRIVATE_ASSET_RELEASE','image-old','image-new'],
    ['public/ro/created.png','PRIVATE_ASSET_RELEASE',null,'new-image']];
  const files=rows.map(([p,c,old,bytes])=>({path:p,source:'payload/'+p,source_class:c,
    preimage_sha256:old===null?null:put(root,p,old),sha256:put(bundleRoot,'payload/'+p,bytes)}));
  const native=['login-server.exe','char-server.exe','map-server.exe','conf/persistent_agent_commands.json'].map(p=>({
    path:'.local/ro-stack/rathena/'+p,source:'native/'+p,sha256:put(bundleRoot,'native/'+p,'new-'+p),
    preimage_sha256:put(root,'.local/ro-stack/rathena/'+p,'old-'+p)}));
  const sql=KRM.sql.map((r,i)=>({path:r.path,source:'sql/'+i+'.sql',sha256:put(bundleRoot,'sql/'+i+'.sql','-- fixture '+i)}));
  const manifest={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:'isolated-krm',
    candidate_root:bundleRoot,production_root:root,web_git_sha:KRM.web.accepted_source_sha,candidate_commit:KRM.web.accepted_source_sha,
    candidate_native_commit:KRM.native.accepted_source_sha,asset_git_sha:KRM.assets.git_sha,
    canonical_repository:KRM.web.repository,canonical_branch:KRM.web.release_ref.slice(11),
    asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256,
    generated_at:'isolated',file_count:files.length,total_payload_bytes:files.reduce((n,r)=>n+fs.statSync(at(bundleRoot,r.source)).size,0),
    removed_files:[],files:files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,
      source_class:r.source_class,size:fs.statSync(at(bundleRoot,r.source)).size,production_preimage:r.preimage_sha256===null?'ABSENT':'PRESENT',
      ...(r.preimage_sha256?{production_preimage_sha256:r.preimage_sha256}:{})}))};
  manifest.manifest_digest=manifestDigest(manifest);writeNew(at(bundleRoot,'manifest.json'),manifest);
  const state={baseline_mode:'GITHUB_FIRST',deployment_disposition:'PROMOTED',production_drift:'CLOSED',current_deploy_id:'previous',
    current_web_git_sha:KRM.baseline.web_sha,current_native_git_sha:KRM.baseline.native_sha,accepted_capabilities:['historical-capability'],
    last_deploy_receipt:KRM.baseline.receipt,failed_attempt_history:['preserved-failure'],first_promotion_phase:'HISTORICAL_KEEP'};
  writeNew(at(root,STATE),state);writeNew(at(bundleRoot,'baseline.json'),state);
  const rollback={schema_version:'krm-rollback-contract-v1',previous_web_sha:KRM.baseline.web_sha,previous_native_sha:KRM.baseline.native_sha,
    previous_receipt:{path:KRM.baseline.receipt,sha256:KRM.baseline.receipt_sha256},
    native_preimages:native.map(r=>({path:r.path,sha256:r.preimage_sha256})),
    web_preimages:files.map(r=>({path:r.path,sha256:r.preimage_sha256,action:r.preimage_sha256===null?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})),
    sql:KRM.rollback.sql,sql_paths:KRM.sql.map(r=>r.path),automatic_destructive_sql:false,lease_release:KRM.rollback.lease_release};
  const preflight={eligible:true,...identities(),admission_manifest_sha256:hash(at(bundleRoot,'manifest.json')),rollback_plan:rollback};
  writeNew(at(bundleRoot,'preflight.json'),preflight);
  const bundle={schema_version:'krm-admitted-bundle-v1',release:identities(),owner_task_id:KRM.owner,production_root:root,test_mode:true,
    preflight:reference(bundleRoot,at(bundleRoot,'preflight.json')),manifest:reference(bundleRoot,at(bundleRoot,'manifest.json')),
    baseline:reference(bundleRoot,at(bundleRoot,'baseline.json')),baseline_sha256:hash(at(root,STATE)),rollback,native,sql,files};
  writeNew(at(bundleRoot,'bundle.json'),bundle);
  const runtime={pass:true,counts:{login:1,char:1,map:1},pids:{login:11,char:12,map:13},dashboard_pid:9000,database_pid:20,
    openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}};
  const calls={sql:[0,0,0],native:0,assets:0,web:0,start:0,stop:0},sqlState=['BEFORE','BEFORE','BEFORE'];
  let failNative=false;
  const adapterFactory=ctx=>({
    snapshot:async()=>structuredClone(runtime),
    inspectSql:async i=>({state:sqlState[i],evidence:{schema:'isolated-'+i}}),
    applySql:async i=>{ctx.assertOwned();calls.sql[i]++;sqlState[i]='AFTER';},
    applyNative:async()=>{
      ctx.assertOwned();calls.native++;calls.stop++;runtime.counts={login:0,char:0,map:0};
      if(failNative)throw Error('ISOLATED_NATIVE_INTERRUPTION');
      for(const r of ctx.bundle.native)fs.copyFileSync(at(ctx.bundleRoot,r.source),at(root,r.path));
      calls.start++;runtime.counts={login:1,char:1,map:1};runtime.pids={login:21,char:22,map:23};
      return {result:'COMPLETE',runtime_after:structuredClone(runtime)};
    },
    verifyNative:async r=>{if(r.result!=='COMPLETE'||runtime.counts.map!==1)throw Error('ISOLATED_NATIVE_NOT_COMPLETE');return true;},
    ...(!realPayload?{applyPayload:async phase=>{
      ctx.assertOwned();calls[phase]++;
      const files=ctx.bundle.files.filter(r=>(phase==='assets')===(r.source_class==='PRIVATE_ASSET_RELEASE'));
      const receiptFile=at(ctx.txRoot,'payload/'+phase+'/deploy-receipt.json');
      const proof=files.map(r=>{
        let backup_path=null;if(r.preimage_sha256){const b=at(ctx.txRoot,'payload/'+phase+'/backup/'+r.path);
          fs.mkdirSync(path.dirname(b),{recursive:true});fs.copyFileSync(at(root,r.path),b);backup_path=path.relative(root,b).replaceAll('\\','/');}
        fs.mkdirSync(path.dirname(at(root,r.path)),{recursive:true});fs.copyFileSync(at(ctx.bundleRoot,r.source),at(root,r.path));
        return {path:r.path,sha256:r.sha256,preimage_sha256:r.preimage_sha256,backup_path};
      });
      runtime.dashboard_pid++;
      writeNew(receiptFile,{schema_version:'krm-payload-receipt-v1',phase,result:'COMPLETE',transaction_id:ctx.transactionId,
        lease_id:ctx.lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,files:proof});
      return {receipt:reference(root,receiptFile)};
    }}:{})
  });
  const opts={root,transactionId:'isolated-transaction',bundleFile:at(bundleRoot,'bundle.json'),bundleSha256:hash(at(bundleRoot,'bundle.json')),
    owner:KRM.owner,testMode:true,adapterFactory};
  const acceptance=()=>{
    const tx=at(root,'.local/ro-stack/krm-transactions/'+opts.transactionId),j=read(at(tx,'journal.json'));
    const dir=path.join(base,'acceptance');fs.mkdirSync(dir);
    const a={schema_version:'krm-acceptance-v1',transaction_id:opts.transactionId,lease_id:j.lease.lease_id,
      bundle_sha256:opts.bundleSha256,release:identities(),gates:{}};
    for(const key of ['functional','browser','user_visual']){const file=at(dir,key+'.json');writeNew(file,{pass:true,release:identities(),transaction_id:opts.transactionId});
      a.gates[key]={pass:true,evidence:reference(dir,file)};}
    writeNew(at(dir,'acceptance.json'),a);return {acceptanceFile:at(dir,'acceptance.json'),acceptanceSha256:hash(at(dir,'acceptance.json'))};
  };
  return {base,root,bundleRoot,bundle,opts,put,acceptance,calls,runtime,sqlState,set failNative(v){failNative=v;}};
}
