// NON-PRODUCTION rehearsal. One pass over every KRM stage against temp-root
// fixtures: each stage is attempted, every failure is reported with a hint and
// per-stage timing. It refuses a production root and never touches a lease,
// state or receipt outside its own temp tree, which is removed at the end.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {sealReleaseData,validateReleaseData,assertReleaseScope,bytesHash,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from './krm-release-data.mjs';
import {validateToolingAuthority,validateCutover,TOOLING_REF,REPOSITORY} from './krm-v2-authority.mjs';
import {toolingContinuationFacts,headPublished,verifyToolingContinuationRecord} from './krm-tooling-continuation.mjs';
import {mainToolingPin} from './krm-hp60-authority-publication.mjs';
import {KRM} from './krm-release-identity.mjs';
import {hash,read,at,reference,STATE,BUNDLE_V2} from './krm-executor-contract.mjs';
import {KRM_LEASE} from './krm-successor-contract.mjs';
import {timedAsync} from './krm-timing.mjs';
import {withHint} from './krm-error-hints.mjs';

export const REHEARSAL_SCHEMA='krm-rehearsal-v1';
export const REHEARSAL_STAGES=Object.freeze(['pin','bind','authority','continuation','seal','precheck','admit','apply','health',
  'acceptance','browser','finalize','lease_release','drift_close','monitor','web_only']);
const NEEDS=Object.freeze({bind:['pin'],authority:['bind'],continuation:['authority'],precheck:['seal'],admit:['precheck'],apply:['admit'],
  health:['apply'],acceptance:['health'],browser:['acceptance'],finalize:['browser'],lease_release:['finalize'],drift_close:['finalize'],monitor:['finalize']});
const H=c=>c.repeat(64),check=(ok,code)=>{if(!ok)throw Error(code);};
const put=(root,rel,body)=>{const f=path.join(root,...rel.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});
  fs.writeFileSync(f,typeof body==='string'?body:JSON.stringify(body,null,2)+'\n');return f;};
function git(root,...args){
  const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
  check(r.status===0,'REHEARSAL_GIT_FAILED:'+args[0]);return r.stdout.trim();
}
function repo(dir){
  fs.mkdirSync(dir,{recursive:true});git(dir,'init','-q');git(dir,'config','core.autocrlf','false');
  git(dir,'config','user.email','rehearsal@example.invalid');git(dir,'config','user.name','rehearsal');
  const commit=(files,m)=>{for(const [p,b] of Object.entries(files))put(dir,p,b);git(dir,'add','-A');git(dir,'commit','-q','-m',m);return git(dir,'rev-parse','HEAD');};
  return {dir,commit};
}
function nativeRelease(pinned){
  const c=KRM,map='.local/ro-stack/rathena/map-server.exe';
  return sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'REHEARSAL_NATIVE',owner_task_id:'REHEARSAL',kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:H('7'),adapter:'canonical-krm-native'},
    sources:{web:{repository:c.web.repository,ref:c.web.release_ref,sha:c.web.accepted_source_sha},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/main',sha:'e'.repeat(40)},
      assets:{repository:'https://github.com/'+c.assets.repository+'.git',ref:c.assets.release_ref,sha:c.assets.git_sha}},
    predecessor:{product:{deploy_id:'PRODUCT',fence:39,receipt_sha256:H('3'),inventory_sha256:H('4'),native_sha:'f'.repeat(40),asset_sha:c.assets.git_sha},
      transaction:{transaction_id:'PRODUCT',fence:39,revision:12,status:'FINALIZED',receipt_sha256:H('3')}},
    inventory:[{path:'ops/ro-stack/dashboard/app.js',sha256:H('2'),size:10,source_class:'GIT_SOURCE'},{path:map,sha256:H('1'),size:10,source_class:'NATIVE_BINARY'}],
    changes:[{path:map,operation:'REPLACE',before_sha256:H('8'),after_sha256:H('1')}],
    private_assets:{manifest_sha256:c.assets.manifest_sha256,package_sha256:c.assets.package_sha256,required_paths:[]},
    database:{policy:'RETAIN',schema_before:H('9'),schema_after:H('9'),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'REHEARSAL_NATIVE',executor_exact_sha:pinned,
      sql_identity:H('a'),config_identity:H('b'),web_overlay_chain:[],mutation_scope:['NATIVE'],bundle_sha256:H('c'),
      rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',preimages_sha256:H('d'),automatic_destructive_sql:false}}});
}
const admitted=d=>({schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,tooling_ref:TOOLING_REF,
  executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:d.cutover.executor_exact_sha,executor_fingerprint:d.executor.sha256,
  release_admissions:{[d.release_id]:{status:'ACTIVE',owner_task_id:d.owner_task_id,manifest_digest:d.digest,product_version:d.cutover.product_version}}});
// Copy-mode seal over the applied fixture predecessor, as constructKrmBundle does.
async function sealCopyMode(s){
  const {rolloverFixture}=await import('./tests/krm-executor-fixture.mjs');
  const {krmCopyPlanSink,sealPredecessorObjects,writeCopySeal}=await import('./krm-release-bundle.mjs');
  const {inspectAppliedRolloverHistory}=await import('./krm-rollover-admission.mjs');
  const f=s.f=await rolloverFixture(),b=f.successorBundle,dir=f.successorRoot,proof=read(at(dir,'preflight.json'));
  const closure='CURRENT_BASELINE_V1',limits={objects:8192,references:8192,physical_bytes:1073741824};
  KRM.rollover={...KRM.rollover,evidence_closure:closure,archive_limits:limits,predecessor:{...KRM.rollover.predecessor,journal_revision:f.oldJournal.revision}};
  const j=f.oldJournal,history=[reference(f.root,at(f.oldTx,'journal.json')),reference(f.root,at(f.oldTx,'bundle/bundle.json')),
    ...inspectAppliedRolloverHistory(f.root,read(at(f.oldTx,'bundle/bundle.json')),j,j.lease,f.oldOpts.bundleSha256,
      f.oldOpts.transactionId,{testMode:true,objectFormat:true,evidenceClosure:closure,contract:KRM}),j.rollback];
  const predecessor={...proof.predecessor,history,evidence_closure:closure},seal=krmCopyPlanSink(null,false,true,closure,limits);
  seal.value('preflight.json',{...proof,predecessor});
  for(const name of ['manifest.json','baseline.json'])seal.source(name,at(dir,name),hash(at(dir,name)));
  for(const r of [...b.native,...b.sql,...b.files,...b.config])seal.source(r.source,at(dir,r.source),r.sha256);
  const output=path.join(f.base,'sealed-copy'),sealed=sealPredecessorObjects({productionRoot:f.root,output,predecessor,testMode:true,archive:seal});
  const bundle={...b,schema_version:BUNDLE_V2,preflight:seal.reference('preflight.json'),manifest:seal.reference('manifest.json'),baseline:seal.reference('baseline.json'),...sealed};
  writeCopySeal(seal,bundle,limits,output);
  Object.assign(f.opts,{bundleFile:at(output,'bundle.json'),bundleSha256:hash(at(output,'bundle.json'))});
}
// WEB_ONLY derivation and admission scope over a finalized fixture predecessor.
async function webOnly(base){
  const {readFinalizedPredecessor,deriveWebRelease,gitSourceTree}=await import('./krm-web-only-inputs.mjs');
  const files={'ops/ro-stack/dashboard/app.js':'old app\n','ops/ro-stack/dashboard.mjs':'same\n'},sha=b=>bytesHash(Buffer.from(b));
  const prod=path.join(base,'web-production'),pred='REHEARSAL_WEB_PREDECESSOR',tx='.local/ro-stack/krm-transactions/'+pred,native='1'.repeat(40),asset='2'.repeat(40);
  for(const [p,b] of Object.entries(files))put(prod,p,b);
  const rd=sealReleaseData({...nativeRelease('4'.repeat(40)),release_id:pred,
    inventory:[...Object.entries(files).map(([p,b])=>({path:p,sha256:sha(b),size:Buffer.byteLength(b),source_class:'GIT_SOURCE'})),
      {path:'.local/ro-stack/rathena/map-server.exe',sha256:H('C'),size:3,source_class:'NATIVE_BINARY'}],
    changes:[{path:'.local/ro-stack/rathena/map-server.exe',operation:'REPLACE',before_sha256:H('B'),after_sha256:H('C')}],
    sources:{web:{repository:REPOSITORY,ref:'refs/heads/fixture-web',sha:'3'.repeat(40)},
      native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/fixture-native',sha:native},
      assets:{repository:'https://github.com/amadiz1988-boop/ghost-island-assets.git',ref:'refs/heads/fixture-assets',sha:asset}},
    private_assets:{manifest_sha256:H('a'),package_sha256:H('b'),required_paths:[]},
    predecessor:{product:{deploy_id:'OLDER',fence:38,receipt_sha256:H('E'),inventory_sha256:H('F'),native_sha:native,asset_sha:asset},
      transaction:{transaction_id:'OLDER',fence:40,revision:13,status:'FINALIZED',receipt_sha256:H('E')}},
    cutover:{...nativeRelease('4'.repeat(40)).cutover,product_version:pred}});
  const release={web_sha:rd.sources.web.sha,native_sha:native,asset_sha:asset};
  const manifest=put(prod,tx+'/bundle/manifest.json',{asset_release:'fixture-tag',asset_manifest_sha256:H('a'),asset_package_sha256:H('b')});
  const b=put(prod,tx+'/bundle/bundle.json',{release,files:Object.entries(files).map(([p,x])=>({path:p,sha256:sha(x),source_class:'GIT_SOURCE',preimage_sha256:sha(x)})),
    sql:[{path:'sql/a.sql',sha256:H('1')}],config:[{path:'ops/ro-stack/stack.config.psd1',sha256:H('2')}],native:[],manifest:{path:'manifest.json',sha256:hash(manifest)}});
  put(prod,tx+'/release-data.json',rd);
  const fr=put(prod,tx+'/final-receipt.json',{schema_version:'krm-deployment-receipt-v1',deploy_id:pred,transaction_id:pred,result:'PROMOTED',
    release,bundle:{path:tx+'/bundle/bundle.json',sha256:hash(b)},fencing_generation:41,release_manifest_digest:rd.digest});
  const finalRef={path:tx+'/final-receipt.json',sha256:hash(fr)};
  put(prod,tx+'/journal.json',{transaction_id:pred,status:'FINALIZED',revision:13,bundle_sha256:hash(b),lease:{fencing_generation:41,status:'ACTIVE'},final_receipt:finalRef});
  put(prod,tx+'/closed.json',{receipt:finalRef,transaction_id:pred});put(prod,tx+'/lease-released.json',{terminal_receipt:finalRef,transaction_id:pred});
  put(prod,STATE,{current_deploy_id:pred,fencing_generation:41,deployment_lease:'RELEASED',pending_krm_transaction:null,last_failed_transaction_closure:{fencing_generation:36},
    latest_deployment_transaction_state:{transaction_id:pred,status:'FINALIZED',fence:41,revision:13,receipt_sha256:finalRef.sha256}});
  const src=repo(path.join(base,'web-source')),head=src.commit({'ops/ro-stack/dashboard/app.js':'new app\n','ops/ro-stack/dashboard.mjs':'same\n'},'web');
  const p=readFinalizedPredecessor(prod,pred),d=deriveWebRelease({predecessor:p,source:gitSourceTree(src.dir,head),webRef:'refs/heads/rehearsal-web',
    owner:'REHEARSAL',transaction:'REHEARSAL_WEB',productVersion:'REHEARSAL_WEB',executor:{sha:'5'.repeat(40),fingerprint:H('A')}});
  validateReleaseData(d);check(validateCutover(d).kind==='WEB_ONLY','REHEARSAL_WEB_ONLY_KIND');
  assertReleaseScope({release_data:d,candidate_commit:head,web_git_sha:head,canonical_branch:'rehearsal-web',files:d.inventory.map(r=>({...r})),
    removed_files:d.changes.filter(x=>x.operation==='DELETE'),web_only_governance:{owner_task_id:'REHEARSAL',transaction_id:'REHEARSAL_WEB',product_predecessor:pred,
      product_fence:41,current_fence:41,native_changed:false,native_restart:false,sql_changed:false,config_changed:false,assets_changed:false,native_sha:native,asset_sha:asset}},
  {owner:'REHEARSAL',product:{transaction_id:pred,fence:41},current_fence:41,native_sha:native,asset_sha:asset,baseline:p.files});
  return {changes:d.changes.length};
}
function stageTable(s){
  const exec=async(action,extra={})=>{const {executeKrm}=await import('./krm-release-executor.mjs');return executeKrm({...s.f.opts,action,...extra});};
  const tx=()=>at(s.f.root,'.local/ro-stack/krm-transactions/'+s.f.opts.transactionId);
  return {
    pin:()=>{s.repo=repo(path.join(s.base,'tooling'));s.pinned=s.repo.commit({'ops/ro-stack/krm-release-executor.mjs':'v1\n','.local/ro-stack/rathena/map-server.exe':'n\n'},'pin');
      s.main=s.repo.commit({'docs/notes.md':'main moved\n'},'main moved');check(headPublished(s.repo.dir,s.pinned,s.main),'REHEARSAL_PIN_UNPUBLISHED');
      return mainToolingPin({repository:REPOSITORY,clean:true,head:s.pinned,remote_tooling_sha:s.main,head_published:true,fingerprint:H('7')});},
    bind:()=>{s.d=nativeRelease(s.pinned);validateReleaseData(s.d);validateCutover(s.d);return {digest:s.d.digest};},
    authority:()=>validateToolingAuthority(s.d,admitted(s.d),{repository:REPOSITORY,clean:true,head:s.pinned,remote_tooling_sha:s.main,head_published:true,fingerprint:H('7')}).executor_sha,
    continuation:()=>{const head=s.repo.commit({'ops/ro-stack/krm-release-executor.mjs':'v2\n'},'tooling only');
      const x=validateToolingAuthority(s.d,admitted(s.d),{repository:REPOSITORY,clean:true,head,remote_tooling_sha:head,fingerprint:H('6'),
        tooling_continuation:toolingContinuationFacts(s.repo.dir,s.pinned,head)}).tooling_continuation;
      check(x&&verifyToolingContinuationRecord(x,s.d,s.repo.dir),'REHEARSAL_CONTINUATION');return {changed_paths:x.changed_paths};},
    seal:()=>sealCopyMode(s),
    precheck:async()=>{const {verifyBundle}=await import('./krm-release-bundle.mjs');verifyBundle(s.f.opts.bundleFile,s.f.opts.bundleSha256,s.f.root,true,undefined,{forceFull:true});},
    admit:async()=>{const {verifyBundle}=await import('./krm-release-bundle.mjs');
      check(hash(at(s.f.root,STATE))===verifyBundle(s.f.opts.bundleFile,s.f.opts.bundleSha256,s.f.root,true).bundle.baseline_sha256,'REHEARSAL_BASELINE_CHANGED');},
    apply:async()=>{const r=await exec('rollover');check(r.result==='APPLIED_AWAITING_ACCEPTANCE','REHEARSAL_APPLY:'+r.result);},
    health:async()=>{check((await exec('health')).result==='HEALTH_PASS','REHEARSAL_HEALTH');},
    acceptance:async()=>{s.acceptance=s.f.acceptance();check((await exec('acceptance',s.acceptance)).result==='ACCEPTANCE_VERIFIED','REHEARSAL_ACCEPTANCE');},
    browser:()=>{const a=read(s.acceptance.acceptanceFile);
      for(const g of ['browser','user_visual'])check(a.gates[g]?.pass===true&&hash(path.join(path.dirname(s.acceptance.acceptanceFile),a.gates[g].evidence.path))===a.gates[g].evidence.sha256,'REHEARSAL_BROWSER_GATE:'+g);},
    finalize:async()=>{const r=await exec('finalize',s.acceptance);check(r.result==='FINALIZED','REHEARSAL_FINALIZE');
      check(read(at(tx(),'final-receipt.json')).bundle.sha256.toUpperCase()===s.f.opts.bundleSha256.toUpperCase(),'REHEARSAL_FINAL_RECEIPT_BUNDLE');},
    lease_release:()=>{check(fs.existsSync(at(tx(),'lease-released.json'))&&!fs.existsSync(at(s.f.root,KRM_LEASE)),'REHEARSAL_LEASE_NOT_RELEASED');},
    drift_close:()=>{check(read(at(s.f.root,STATE)).production_drift==='CLOSED','REHEARSAL_DRIFT_OPEN');},
    monitor:async()=>{const {deploymentMonitor}=await import('./dashboard/deployment-status-read-model.mjs');
      const m=deploymentMonitor(s.f.root,{runnerRoot:path.join(s.base,'no-runs')});
      if(m.transaction.status!=='FINALIZED'||m.transaction.terminal_prefix!==7||m.errors.length){
        const e=Error('REHEARSAL_MONITOR_STATUS:'+m.transaction.status);e.details={errors:m.errors,terminal_prefix:m.transaction.terminal_prefix};throw e;}
      return {product_success:m.product_success};},
    web_only:()=>webOnly(s.base),
  };
}
export async function runRehearsal({stages=REHEARSAL_STAGES,faults={},keep=false}={}){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-rehearsal-')));
  check(!base.toLowerCase().includes('ghost-island-production'),'REHEARSAL_PRODUCTION_ROOT');
  const s={base},table=stageTable(s),status=new Map(),results=[],failures=[],started=performance.now();
  try{
    for(const id of stages){
      const blocked=(NEEDS[id]??[]).find(n=>stages.includes(n)&&status.get(n)!=='PASS');
      if(blocked){status.set(id,'BLOCKED');results.push({stage:id,status:'BLOCKED',blocked_by:blocked,duration_ms:0});continue;}
      const t=performance.now();
      try{
        const detail=await timedAsync('rehearsal.'+id,async()=>{if(faults[id])await faults[id](s);return table[id]();});
        status.set(id,'PASS');results.push({stage:id,status:'PASS',duration_ms:+(performance.now()-t).toFixed(3),...(detail!==undefined?{detail}:{})});
      }catch(e){
        status.set(id,'FAIL');results.push({stage:id,status:'FAIL',duration_ms:+(performance.now()-t).toFixed(3)});
        failures.push(withHint({stage:id,error_code:e?.message??String(e),...(e?.details?{details:e.details}:{})}));
      }
    }
  }finally{s.f?.restoreSpec?.();if(!keep){fs.rmSync(base,{recursive:true,force:true});if(s.f?.base)fs.rmSync(s.f.base,{recursive:true,force:true});}}
  return {schema_version:REHEARSAL_SCHEMA,mode:'NON_PRODUCTION_REHEARSAL',result:failures.length||results.some(r=>r.status!=='PASS')?'BLOCK':'PASS',
    stages:results,failures,total_ms:+(performance.now()-started).toFixed(3),production_touched:false,lease_acquired:false,network_used:false};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  runRehearsal().then(r=>{console.log(JSON.stringify(r,null,2));process.exitCode=r.result==='PASS'?0:2;});
}
