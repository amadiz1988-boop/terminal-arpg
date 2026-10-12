// Read-only OFFLINE snapshot planner. It cannot admit, acquire a lease, execute
// remedies or mark a Browser/product PASS. Real KRM stages remain authoritative.
import path from 'node:path';
import {existsSync as exists} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {preflightRelease,dataHash,bytesHash,safePath,same,compositePredecessor,validateReleaseData} from './krm-release-data.mjs';
import {hash,read,sameHash,verifyLiveAmendment} from './krm-executor-contract.mjs';
import {KRM} from './krm-release-identity.mjs';
import {continuationDashboardOwnership} from './krm-post-reboot-reconciliation.mjs';
import {FAILURE_CATALOG_VERSION,failureSignature} from './krm-deployment-failures.mjs';
import {incrementalValidation,validationDependencyClosure,validationFixtureSource} from './krm-accelerator-evidence.mjs';
import {AUTHORITY_PATH,AUTHORITY_REF,TOOLING_REF,TOOL_ROOT,REPOSITORY,G104_MONITOR_SCOPE} from './krm-v2-authority.mjs';

const sha=(s,n=64)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
// Arithmetic for a complete batch, including cumulative retry time and recovery.
// Inputs are upper-bound estimates; this result never certifies measurements or
// grants Production authority. UNKNOWN cannot be replaced by a fixture duration.
export function batchTimeBudget({elapsed_ms,remaining_normal_ms,recovery_ms}={}) {
  const values={elapsed_ms,remaining_normal_ms,recovery_ms},limit_ms=1800000,
    missing=Object.entries(values).filter(([,v])=>!Number.isSafeInteger(v)||v<0).map(([k])=>k);
  if(missing.length)return {result:'BUDGET_UNKNOWN',limit_ms,missing,budget_fits:false,production_admission:false};
  const required_ms=elapsed_ms+remaining_normal_ms+recovery_ms;
  if(!Number.isSafeInteger(required_ms))return {result:'BUDGET_UNKNOWN',limit_ms,missing:['sum_overflow'],budget_fits:false,production_admission:false};
  const deficit_ms=Math.max(0,required_ms-limit_ms);
  return {result:deficit_ms?'BUDGET_EXCEEDED':'ESTIMATE_FITS',limit_ms,required_ms,deficit_ms,
    remaining_ms:Math.max(0,limit_ms-required_ms),budget_fits:deficit_ms===0,production_admission:false};
}
const paths=rows=>{
  if(!Array.isArray(rows)||new Set(rows.map(r=>safePath(r.path).toLowerCase())).size!==rows.length)throw Error('PLAN_INVENTORY');
  for(const r of rows)if(!sha(r.sha256)||!['GIT_SOURCE','PRIVATE_ASSET_RELEASE','NATIVE_BINARY'].includes(r.source_class))throw Error('PLAN_SOURCE_CLASS');
  return new Map(rows.map(r=>[r.path,r]));
};
const inventoryHash=rows=>dataHash(rows.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path)));
const fixtureGit=args=>{
  const r=spawnSync('git',args,{cwd:TOOL_ROOT,windowsHide:true,timeout:30000,maxBuffer:8*1024*1024});
  if(r.error||r.status!==0)throw Error('PLAN_FIXTURE_SOURCE_GIT');return r.stdout;
};
const withoutCRLF=b=>Buffer.from([...b].filter((v,i)=>!(v===13&&b[i+1]===10)));
function verifyValidationFiles(v,candidateRoot,acceptedProductSha){
  for(const t of v.tests){
    for(const row of validationDependencyClosure(t,v.current)){
      const root=row.root==='PRODUCT_CANDIDATE'?candidateRoot:TOOL_ROOT;
      if(!sameHash(hash(path.resolve(root,row.path)),row.sha256))throw Error('PLAN_VALIDATION_FILE_BINDING');
    }
    const source=validationFixtureSource(t);if(!source)continue;
    if(!sha(acceptedProductSha,40)||source.source_sha!==acceptedProductSha.toLowerCase())throw Error('PLAN_FIXTURE_SOURCE_SHA');
    if(fixtureGit(['cat-file','-t',source.source_sha]).toString('utf8').trim()!=='commit')throw Error('PLAN_FIXTURE_SOURCE_COMMIT');
    for(const row of source.files){
      // Fixed canonical Git repository and checkout policy, never a caller directory.
      const attrs=fixtureGit(['check-attr','-a','--',row.path]).toString('utf8');
      if(attrs.split(/\r?\n/).some(s=>/: (filter|working-tree-encoding|ident): /.test(s)&&!/: (unset|unspecified)$/.test(s)))throw Error('PLAN_FIXTURE_SOURCE_TRANSFORM');
      const spec=source.source_sha+':'+row.path,blob=fixtureGit(['show',spec]),materialized=fixtureGit(['cat-file','--filters',spec]);
      if(!withoutCRLF(blob).equals(withoutCRLF(materialized)))throw Error('PLAN_FIXTURE_SOURCE_TRANSFORM');
      if(!sameHash(bytesHash(materialized),row.sha256))throw Error('PLAN_FIXTURE_SOURCE_HASH');
    }
  }
}
const gitSource=(commit,file)=>{
  const r=spawnSync('git',['show',commit+':'+file],{cwd:TOOL_ROOT,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024});
  if(r.error||r.status!==0)throw Error('PLAN_OAUTH_CAPABILITY_SOURCE');return r.stdout;
};
// Unknown capabilities retain the historical REQUIRED gate. Only the closed,
// admitted monitor scope can prove absence; process.env is never authority.
export function oauthBinding({release,planning,snapshot,readGit=gitSource}){
  let proof=null;
  try{
    const ref=planning.canonical_authority,source=release.sources.web,exact=[...G104_MONITOR_SCOPE.product_paths].sort();
    if(ref?.ref!==AUTHORITY_REF||!sha(ref.sha,40)||ref.sha!==snapshot.authority_sha||
      !sha(source?.sha,40)||source.repository!==REPOSITORY||release.kind!=='WEB_ONLY')throw Error('UNKNOWN_CAPABILITY');
    const a=JSON.parse(readGit(ref.sha,AUTHORITY_PATH)),entry=a.release_admissions?.[release.release_id];
    if(a.schema_version!=='canonical-deployment-authority-v2'||a.status!=='ACTIVE'||a.repository!==REPOSITORY||a.tooling_ref!==TOOLING_REF||
      entry?.status!=='ACTIVE'||entry.release_id!==release.release_id||entry.owner_task_id!==release.owner_task_id||
      entry.product_version!==release.cutover.product_version||entry.workline_id!==G104_MONITOR_SCOPE.workline_id||!same(entry.product_scope,G104_MONITOR_SCOPE)||
      !same(entry.sources?.web,source)||!same(entry.changed_paths?.slice().sort(),exact)||
      !same(release.changes.map(r=>r.path).sort(),exact)||release.changes.some(r=>!['ADD','REPLACE'].includes(r.operation))||
      !same(entry.mutation_scope,['WEB'])||!same(release.cutover.mutation_scope,['WEB']))throw Error('UNKNOWN_CAPABILITY');
    const markers=/DISCORD_REDIRECT_URI|createDiscordOAuth|discord-oauth|\/auth\/discord\/callback/i;
    for(const file of exact){const text=readGit(source.sha,file);if(typeof text!=='string'||markers.test(text))throw Error('OAUTH_OR_UNKNOWN_SOURCE');}
    proof={authority_sha:ref.sha,source_sha:source.sha,capability:G104_MONITOR_SCOPE.capability,product_paths:exact};
  }catch{} // An unproved absence requires OAuth evidence; it never waives the gate.
  if(proof)return {applicable:false,result:'NOT_APPLICABLE',proof};
  const o=planning.oauth;
  if(!o||typeof o.config_path!=='string'||!sha(o.config_sha256)||!sameHash(hash(o.config_path),o.config_sha256)||
    !/^https:\/\//.test(o.accepted_callback||'')||o.callback!==o.accepted_callback)throw Error('PLAN_OAUTH_BINDING');
  const c=read(o.config_path);if(c.oauth_callback!==o.callback)throw Error('PLAN_OAUTH_CONFIG_READBACK');
  return {applicable:true,result:'PASS',proof:null};
}
export function validationReuse({current,receipts=[],tests=[],contract_change=false,authority_semantic_change=false,certification=false,graph_complete=false}){
  if(current?.schema_version==='krm-validation-context-v2')return incrementalValidation({current,receipts,tests});
  const full=contract_change||authority_semantic_change||certification||!graph_complete;
  const valid=d=>d&&sha(d.source_sha,40)&&sha(d.executor_fingerprint)&&sha(d.authority_sha,40)&&
    typeof d.fixture_version==='string'&&d.fixture_version.length>0&&Array.isArray(d.files)&&d.files.length>0&&
    d.files.every(r=>sha(r.sha256))&&new Set(d.files.map(r=>safePath(r.path))).size===d.files.length;
  const reusable=[],rerun=[];
  for(const t of tests){const r=receipts.find(r=>r.test_id===t.test_id),now={...current,files:t.files};
    let bound=false;
    try{bound=sha(r?.evidence?.sha256)&&sameHash(hash(r.evidence.path),r.evidence.sha256)&&
      same(read(r.evidence.path),{test_id:r.test_id,result:r.result,dependencies:r.dependencies});}catch{}
    (full||!valid(now)||!bound||r?.result!=='PASS'||!valid(r.dependencies)||!same(r.dependencies,now)?rerun:reusable).push(t.test_id);}
  return {REUSE:reusable,RERUN:rerun,FULL_REGRESSION_REQUIRED:full,
    dependency_key_fields:['source_sha','executor_fingerprint','authority_sha','files','fixture_version']};
}
export function deployPlan({release,authority,snapshot,candidateRoot,executorSha256,planning}){
  if(planning?.mode==='TOOLING_CERTIFICATION')return certificationPlan({release,authority,snapshot,candidateRoot,executorSha256,planning});
  const errors=[],run=(transition,fn)=>{try{fn();}catch(e){errors.push({transition,error_code:e.message});}};
  let protectedPaths=[],conflicts=[],delta=[],stale=null,nextFence=null,reuse={REUSE:[],RERUN:[],FULL_REGRESSION_REQUIRED:true};
  let oauth={applicable:true,result:'BLOCK',proof:null};
  const hardened=planning?.schema_version==='krm-deploy-planning-input-v2';
  run('RELEASE_DATA',()=>validateReleaseData(release));
  run('SEMANTIC_DELTA',()=>{
    if(!['krm-deploy-planning-input-v1','krm-deploy-planning-input-v2'].includes(planning?.schema_version)||planning.source_sha!==release.sources.web.sha||
      !sha(planning.base?.web_sha,40)||!sha(planning.current?.web_sha,40))throw Error('PLAN_SOURCE_BINDING');
    const base=paths(planning.base.inventory),current=paths(planning.current.inventory);
    if(inventoryHash(planning.current.inventory)!==snapshot.product.inventory_sha256)throw Error('PLAN_CURRENT_INVENTORY_BINDING');
    protectedPaths=[...new Set([...base.keys(),...current.keys()])].filter(p=>
      !same(base.get(p)??null,current.get(p)??null)).sort();
    delta=release.changes.map(({path,operation,before_sha256,after_sha256})=>({path,operation,before_sha256,after_sha256}));
    conflicts=delta.filter(r=>protectedPaths.includes(r.path)&&r.after_sha256!==(current.get(r.path)?.sha256??null)).map(r=>r.path).sort();
    stale=planning.base.web_sha!==planning.current.web_sha;
    if(stale)throw Error('STALE_BRANCH_VS_CURRENT_PRODUCTION');
  });
  run('CURRENT_FINALIZED_PRODUCT',()=>{
    const ref=planning.current.final_receipt;
    if(!sha(ref?.sha256)||!sameHash(hash(ref.path),ref.sha256))throw Error('PLAN_FINAL_RECEIPT_HASH');
    const r=read(ref.path);
    if(r.result!=='PROMOTED'||r.transaction_id!==snapshot.product.deploy_id||r.web_git_sha!==planning.current.web_sha||
      ref.sha256!==snapshot.product.receipt_sha256)throw Error('PLAN_FINALIZED_PRODUCT');
  });
  if(hardened)run('CANONICAL_MATERIALIZATION',()=>{
    const m=planning.materialization_identity;
    if(m?.result!=='PASS'||m.source_sha!==planning.canonical_tooling.sha||m.clean_tree!==true||
      m.fingerprint!==executorSha256||m.checkout_filtered_match_count!==m.executor_file_count||m.errors?.length!==0||
      !sha(m.execution_identity)||!sameHash(hash(planning.materialization_evidence.path),planning.materialization_evidence.sha256)||
      !same(read(planning.materialization_evidence.path),m)||planning.canonical_authority.sha!==snapshot.authority_sha||
      planning.canonical_tooling.sha!==release.cutover.executor_exact_sha)throw Error('GIT_EOL_MATERIALIZATION_IDENTITY');
  });
  run('CANONICAL_PREFLIGHT',()=>preflightRelease({release,authority,snapshot,candidateRoot,executorSha256}));
  run('PREDECESSOR_OVERLAY_FENCE',()=>{
    nextFence=compositePredecessor(release.predecessor).next_fence;
    const refs=planning.overlay_receipts,rows=release.cutover.web_overlay_chain;
    const shape=(r,keys)=>r&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).every(k=>keys.includes(k));
    if(!Array.isArray(refs)||!Array.isArray(rows)||
      !refs.every(r=>shape(r,['transaction_id','path','sha256'])&&typeof r.transaction_id==='string'&&typeof r.path==='string'&&sha(r.sha256))||
      !rows.every(r=>shape(r,['transaction_id','final_receipt_sha256','live_amendment'])&&typeof r.transaction_id==='string'&&sha(r.final_receipt_sha256))||
      new Set(rows.map(r=>r.transaction_id)).size!==rows.length||
      !same(refs.map(({transaction_id,sha256})=>({transaction_id,final_receipt_sha256:sha256})),
        rows.map(({transaction_id,final_receipt_sha256})=>({transaction_id,final_receipt_sha256}))))throw Error('PLAN_OVERLAY_BINDING');
    const receipts=refs.map(r=>{
      if(!sameHash(hash(r.path),r.sha256))throw Error('PLAN_OVERLAY_BINDING');
      const receipt=read(r.path);if(receipt.transaction_id!==r.transaction_id)throw Error('PLAN_OVERLAY_BINDING');
      return receipt;
    });
    for(const [i,row] of rows.entries()){
      const amendment=row.live_amendment,pinned=KRM.rollover?.predecessor?.web_overlays?.find(r=>r.transaction_id===row.transaction_id);
      if(amendment!==undefined)verifyLiveAmendment(amendment,receipts[i].files||[],
        i===rows.length-1||receipts[i+1]?.consumed_failed_evidence?.length>0,row.transaction_id);
      // Use the existing authoritative amendment bytes. A symmetric identity
      // projection must not authorize omitted, altered or caller-added metadata.
      if(!same(amendment??null,pinned?.live_amendment??null))throw Error('KRM_WEB_OVERLAY_AMENDMENT_BINDING_INVALID');
    }
  });
  run('ROLLBACK_COVERAGE',()=>{
    if(dataHash(release.changes.map(({path,before_sha256})=>({path,before_sha256})))!==release.cutover.rollback.preimages_sha256)
      throw Error('PLAN_ROLLBACK_CONTRACT');
    const rows=planning.rollback;
    if(!Array.isArray(rows)||rows.length!==release.changes.length||new Set(rows.map(r=>r.path)).size!==rows.length||
      !release.changes.every(c=>rows.some(r=>r.path===c.path&&(c.before_sha256===null?r.before_absent===true:
        r.before_sha256===c.before_sha256&&sameHash(hash(r.backup_path),c.before_sha256)))))throw Error('PLAN_ROLLBACK_COVERAGE');
  });
  run('SECRET_PRESENCE',()=>{
    const s=planning.secret_presence;
    if(!s||!same(Object.keys(s).sort(),['observed_keys','required_keys'])||!Array.isArray(s.required_keys)||s.required_keys.length===0||
      !s.required_keys.every(k=>typeof k==='string'&&s.observed_keys?.includes(k)))throw Error('PLAN_SECRET_KEYS_REQUIRED');
  });
  run('OAUTH_BINDING',()=>{oauth=oauthBinding({release,planning,snapshot});});
  run('SCHEMA_MIGRATION',()=>{
    if(!same(planning.database,release.database)||snapshot.database_schema!==release.database.schema_before)throw Error('PLAN_SCHEMA_MIGRATION_CONTRACT');
  });
  run('SERVICE_OWNERSHIP',()=>{
    const r=planning.runtime,d=planning.dashboard_ownership,db=r?.services?.database,pin=snapshot.service_baselines?.database;
    if(r?.pass!==true||r.openkore_runtime_count!==0||r.lifecycle_lock_present!==false||r.launcher_pids?.length!==0||
      !['login','char','map','dashboard','database'].every(n=>r.counts?.[n]===1)||
      !['login','char','map'].every(n=>r.processes?.[n]?.in_any_job===false&&
        r.processes[n].pid===snapshot.native_identity[n].pid&&r.processes[n].started_at===snapshot.native_identity[n].started_at&&
        r.pids?.[n]===r.processes[n].pid&&path.resolve(r.processes[n].executable_path).toLowerCase()===path.resolve(snapshot.native_identity[n].executable_path).toLowerCase()&&
        sameHash(hash(r.processes[n].executable_path),snapshot.native_identity[n].sha256)&&
        same(r.native_port_owners?.[n],[snapshot.native_identity[n].pid]))||
      db?.in_any_job!==false||db.pid!==r.database_pid||!pin||!sha(pin.sha256)||db.account!==pin.account||
      typeof pin.account!=='string'||pin.account.length===0||
      path.resolve(db.executable_path).toLowerCase()!==path.resolve(pin.executable_path).toLowerCase()||
      !sameHash(db.sha256,pin.sha256)||!sameHash(hash(db.executable_path),pin.sha256)||
      r.dashboard_pid!==r.services?.dashboard?.pid)throw Error('PLAN_SINGLE_RUNTIME_OWNERSHIP');
    continuationDashboardOwnership(d.context,d.proof,r.services.dashboard);
  });
  run('BROWSER_REQUIREMENTS',()=>{
    const b=planning.browser;
    if(!same(b.required_gates,release.acceptance.required_gates)||!Array.isArray(b.controls)||b.controls.length===0||
      !b.controls.every(x=>typeof x==='string'&&x.length>0)||!Array.isArray(b.viewports)||
      !['desktop','mobile'].every(n=>b.viewports.some(v=>v.name===n&&Number.isSafeInteger(v.width)&&v.width>0&&Number.isSafeInteger(v.height)&&v.height>0)))
      throw Error('PLAN_BROWSER_REQUIREMENTS');
  });
  run('KNOWN_FAILURE_SIGNATURES',()=>{
    if(!Array.isArray(planning.failure_signatures))throw Error('PLAN_FAILURE_OBSERVATION_REQUIRED');
    for(const f of planning.failure_signatures){const rule=failureSignature(f.error_code);
      // A resolution must reference a dependency-bound PASS receipt, never a
      // caller's `resolved:true`. This prototype conservatively blocks failures.
      errors.push({transition:rule.first_broken_transition,error_code:f.error_code});}
  });
  run('VALIDATION_DEPENDENCIES',()=>{
    const v=planning.validation;
    if(!Array.isArray(v?.tests)||v.tests.length===0||!v.tests.every(t=>typeof t.test_id==='string'&&t.test_id.length>0)||
      new Set(v.tests.map(t=>t.test_id)).size!==v.tests.length)throw Error('PLAN_VALIDATION_TESTS_REQUIRED');
    if(v.current?.source_sha!==release.sources.web.sha||v.current?.executor_fingerprint!==executorSha256||
      !sha(snapshot.authority_sha,40)||v.current?.authority_sha!==snapshot.authority_sha)throw Error('PLAN_VALIDATION_KEY_BINDING');
    if(!hardened&&v.tests.some(t=>Object.hasOwn(t,'fixture_source')))throw Error('PLAN_FIXTURE_SOURCE_REQUIRES_V2');
    if(hardened){
      if(v.current.materialization_identity!==planning.materialization_identity.execution_identity)throw Error('PLAN_MATERIALIZATION_DEPENDENCY');
      verifyValidationFiles(v,candidateRoot,release.sources.web.sha);
    }else if(!v.tests.every(t=>Array.isArray(t.files)&&t.files.length>0&&t.files.every(r=>
      release.inventory.some(row=>row.path===safePath(r.path)&&sameHash(row.sha256,r.sha256))&&
      sameHash(hash(path.resolve(candidateRoot,r.path)),r.sha256))))throw Error('PLAN_VALIDATION_FILE_BINDING');
    reuse=validationReuse(v);
  });
  if(hardened)run('RESUME_CAPABILITY',()=>{
    const r=planning.resume_capability;
    if(r?.schema_version!=='krm-resume-capability-v1'||r.journal_authority!=='EXISTING_KRM'||
      !['immutable_phase_receipts','governed_stale_lock','immutable_terminal_plan','session_independent_runner'].every(k=>r[k]===true))throw Error('PLAN_RESUME_CAPABILITY');
    if(!Array.isArray(r.executor_sources)||r.executor_sources.length<3||!r.executor_sources.every(ref=>
      planning.materialization_identity.files?.some(f=>f.path===ref.path&&f.materialized_sha256===ref.sha256)))throw Error('PLAN_RESUME_SOURCE_BINDING');
    if(!r.test_evidence||!sameHash(hash(r.test_evidence.path),r.test_evidence.sha256)||
      read(r.test_evidence.path).result!=='PASS'||read(r.test_evidence.path).executor_fingerprint!==executorSha256)throw Error('PLAN_RESUME_TEST_BINDING');
  });
  const first=errors[0],rule=first?failureSignature(first.error_code):null;
  return {schema_version:hardened?'krm-deploy-plan-v2':'krm-deploy-plan-v1',result:first?'BLOCK':'PASS',
    FIRST_BROKEN_TRANSITION:first?.transition??'NONE',REMEDIATION_ID:rule?.remediation_id??'NONE',errors,
    TESTS_REQUIRED:[...new Set([...reuse.RERUN,...errors.flatMap(e=>failureSignature(e.error_code).required_tests)])],TESTS_REUSABLE:reuse.REUSE,
    REUSE_TESTS:reuse.REUSE,RERUN_TESTS:reuse.RERUN,INVALIDATED_RECEIPTS:reuse.INVALIDATED_RECEIPTS??[],
    ROLLBACK_COVERAGE:errors.some(e=>e.transition==='ROLLBACK_COVERAGE')?'BLOCK':'PASS',
    OAUTH_BINDING:oauth.result,OAUTH_APPLICABILITY:oauth.applicable?'REQUIRED':'NOT_APPLICABLE',OAUTH_CAPABILITY_BINDING:oauth.proof,
    CURRENT_PRODUCTION_BASE:planning?.current?.web_sha??null,CANDIDATE_BASE:planning?.base?.web_sha??null,
    OVERLAY_CHAIN:release.cutover.web_overlay_chain,CURRENT_CANONICAL_TOOLING:planning?.canonical_tooling??null,
    MATERIALIZATION_IDENTITY:planning?.materialization_identity?.execution_identity??'NOT_DECLARED_V1',
    validation:reuse,STALE_BASE:stale===null?'UNKNOWN':stale?'YES':'NO',CURRENT_PROTECTED_PATHS:protectedPaths,
    CANDIDATE_SEMANTIC_DELTA:delta,CONFLICT_PATHS:conflicts,REBASE_OR_CHERRYPICK_REQUIRED:stale===true,
    next_fence:nextFence,input_digest:dataHash({release,authority,snapshot,planning}),catalog_version:FAILURE_CATALOG_VERSION,
    production_touched:false,lease_acquired:false,network_used:false,production_admission:false,
    evidence_scope:'OFFLINE_HASH_BOUND_SNAPSHOT',browser_acceptance:'NOT_RUN'};
}

// Certification is an observation of a finalized product, never a release or
// admission. The historical product executor and candidate tool stay separate.
function certificationPlan({release,authority,snapshot,candidateRoot,executorSha256,planning:p}){
  const errors=[],run=(transition,fn)=>{try{fn();}catch(e){errors.push({transition,error_code:e.message});}};
  let reuse={REUSE:[],RERUN:[],INVALIDATED_RECEIPTS:[]},nextFence=null,productSourceSha=null;
  run('CURRENT_FINALIZED_PRODUCT',()=>{
    if(p.schema_version!=='krm-deploy-planning-input-v2'||release?.schema_version!=='krm-tooling-certification-scope-v1')throw Error('PLAN_CERTIFICATION_SCOPE');
    const ref=p.collector_evidence;
    if(!sameHash(hash(ref.path),ref.sha256)||!same(read(ref.path),snapshot)||snapshot.result!=='PASS'||snapshot.production_mutated!==false||snapshot.payload_unchanged!==true)throw Error('PLAN_COLLECTOR_EVIDENCE');
    const m=snapshot.monitor;
    if(!m.last_successful_product.verified||m.last_successful_product.id!==release.product_id||
      m.last_successful_product.receipt.sha256!==release.product_receipt_sha256||m.transaction.status!=='FINALIZED'||
      m.transaction.lease_present||m.transaction.pending_present||m.transaction.executor_lock.present||m.product_drift!=='CLOSED')throw Error('PLAN_FINALIZED_PRODUCT');
    if(!Number.isSafeInteger(m.transaction.fence)||m.transaction.fence<1)throw Error('PLAN_CONTROL_FENCE');
    nextFence=m.transaction.fence+1;
    for(const a of Object.values(m.anchors))if(a.path){const absolute=path.resolve(p.production_root,safePath(a.path));
      if(a.present?!sameHash(hash(absolute),a.sha256):exists(absolute))throw Error('PLAN_STATE_ANCHOR_CHANGED');}
    for(const row of snapshot.payload.inventory){const absolute=path.resolve(p.production_root,safePath(row.path));
      if(row.sha256===null?exists(absolute):!sameHash(hash(absolute),row.sha256))throw Error('PLAN_PRODUCT_BYTES_CHANGED');}
    const receiptPath=path.resolve(p.production_root,safePath(m.last_successful_product.receipt.path));
    if(!sameHash(hash(receiptPath),release.product_receipt_sha256))throw Error('PLAN_FINAL_RECEIPT_HASH');
    productSourceSha=read(receiptPath).web_git_sha;
  });
  run('CANONICAL_MATERIALIZATION',()=>{
    const m=p.materialization_identity;
    if(m?.result!=='PASS'||m.clean_tree!==true||m.source_sha!==p.candidate_tooling.sha||m.fingerprint!==executorSha256||
      !sha(m.execution_identity)||!sha(p.candidate_tooling.sha,40)||m.executor_file_count<1||m.files?.length!==m.executor_file_count||m.checkout_filtered_match_count!==m.executor_file_count||m.errors?.length!==0||
      !sameHash(hash(p.materialization_evidence.path),p.materialization_evidence.sha256)||!same(read(p.materialization_evidence.path),m))throw Error('GIT_EOL_MATERIALIZATION_IDENTITY');
    for(const f of m.files)if(!sameHash(hash(path.resolve(candidateRoot,safePath(f.path))),f.materialized_sha256))throw Error('PLAN_EXECUTOR_BYTES_CHANGED');
    if(!sha(p.canonical_tooling.sha,40)||!sha(p.canonical_authority.sha,40)||authority.source_sha!==p.canonical_authority.sha||
      authority.value.status!=='ACTIVE'||authority.value.tooling_sha!==p.canonical_tooling.sha||
      !sameHash(hash(authority.evidence.path),authority.evidence.sha256)||!same(read(authority.evidence.path),authority.value))throw Error('PLAN_CURRENT_AUTHORITY');
  });
  run('SERVICE_OWNERSHIP',()=>{
    if(snapshot.openkore_runtime_count!==0||!snapshot.dashboard_ownership||!['login','char','map','dashboard','database'].every(n=>snapshot.counts?.[n]===1))throw Error('PLAN_SINGLE_RUNTIME_OWNERSHIP');
    for(const [n,i] of Object.entries(snapshot.identities??{})){
      if(n!=='dashboard'&&i.in_any_job!==false)throw Error('PLAN_JOB_GATE');
      if(!sameHash(hash(i.executable_path),i.sha256))throw Error('PLAN_RUNTIME_EXECUTABLE_CHANGED');
    }
  });
  run('VALIDATION_DEPENDENCIES',()=>{
    const v=p.validation;
    if(v.current.schema_version!=='krm-validation-context-v2'||v.current.source_sha!==p.candidate_tooling.sha||v.current.executor_fingerprint!==executorSha256||
      v.current.materialization_identity!==p.materialization_identity.execution_identity||v.current.authority_sha!==p.canonical_authority.sha||v.current.authority_semantic_identity!==dataHash(authority.value)||!v.tests.length)throw Error('PLAN_VALIDATION_KEY_BINDING');
    verifyValidationFiles(v,candidateRoot,productSourceSha);
    reuse=validationReuse(v);if(reuse.RERUN.length)throw Error('PLAN_CERTIFICATION_TESTS_NOT_CURRENT');
  });
  run('RESUME_CAPABILITY',()=>{
    const r=p.resume_capability;
    if(r.schema_version!=='krm-resume-capability-v1'||r.journal_authority!=='EXISTING_KRM'||!['immutable_phase_receipts','governed_stale_lock','immutable_terminal_plan','session_independent_runner'].every(k=>r[k]===true)||
      !sameHash(hash(r.test_evidence.path),r.test_evidence.sha256)||read(r.test_evidence.path).result!=='PASS'||read(r.test_evidence.path).executor_fingerprint!==executorSha256)throw Error('PLAN_RESUME_TEST_BINDING');
    if(!Array.isArray(r.executor_sources)||r.executor_sources.length<3||!r.executor_sources.every(ref=>p.materialization_identity.files.some(f=>f.path===ref.path&&f.materialized_sha256===ref.sha256)))throw Error('PLAN_RESUME_SOURCE_BINDING');
  });
  run('KNOWN_FAILURE_SIGNATURES',()=>{if(!Array.isArray(p.failure_signatures)||p.failure_signatures.length)throw Error('PLAN_FAILURE_OBSERVATION_REQUIRED');});
  const first=errors[0];return {schema_version:'krm-deploy-plan-v2',mode:'TOOLING_CERTIFICATION',result:first?'BLOCK':'PASS',errors,
    FIRST_BROKEN_TRANSITION:first?.transition??'NONE',REMEDIATION_ID:first?failureSignature(first.error_code).remediation_id:'NONE',
    REUSE_TESTS:reuse.REUSE,RERUN_TESTS:reuse.RERUN,INVALIDATED_RECEIPTS:reuse.INVALIDATED_RECEIPTS,
    CURRENT_PRODUCTION_BASE:release.product_id,CANDIDATE_BASE:release.product_id,SEMANTIC_DELTA:[],PROTECTED_PATHS:snapshot.payload?.inventory?.map(r=>r.path)??[],
    CURRENT_CANONICAL_TOOLING:p.canonical_tooling,CURRENT_CANONICAL_AUTHORITY:p.canonical_authority,CANDIDATE_TOOLING:p.candidate_tooling,
    HISTORICAL_PRODUCT_EXECUTOR:snapshot.payload?.receipt?.tooling_adoption??null,MATERIALIZATION_IDENTITY:p.materialization_identity?.execution_identity,
    OVERLAY_CHAIN:'FINALIZED_PRODUCT_UNCHANGED',ROLLBACK_COVERAGE:'NO_PRODUCT_MUTATION',next_fence:nextFence,
    input_digest:dataHash({release,authority,snapshot,planning:p}),production_touched:false,lease_acquired:false,production_admission:false,
    evidence_scope:'HASH_BOUND_READ_ONLY_CERTIFICATION',browser_acceptance:'FIXTURE_ONLY',canonical_adoption:'NOT_RUN'};
}
