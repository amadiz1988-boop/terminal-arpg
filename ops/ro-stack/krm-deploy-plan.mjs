// Read-only OFFLINE snapshot planner. It cannot admit, acquire a lease, execute
// remedies or mark a Browser/product PASS. Real KRM stages remain authoritative.
import path from 'node:path';
import {preflightRelease,dataHash,safePath,same,compositePredecessor,validateReleaseData} from './krm-release-data.mjs';
import {hash,read,sameHash} from './krm-executor-contract.mjs';
import {continuationDashboardOwnership} from './krm-post-reboot-reconciliation.mjs';
import {FAILURE_CATALOG_VERSION,failureSignature} from './krm-deployment-failures.mjs';

const sha=(s,n=64)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
const paths=rows=>{
  if(!Array.isArray(rows)||new Set(rows.map(r=>safePath(r.path).toLowerCase())).size!==rows.length)throw Error('PLAN_INVENTORY');
  for(const r of rows)if(!sha(r.sha256)||!['GIT_SOURCE','PRIVATE_ASSET_RELEASE','NATIVE_BINARY'].includes(r.source_class))throw Error('PLAN_SOURCE_CLASS');
  return new Map(rows.map(r=>[r.path,r]));
};
const inventoryHash=rows=>dataHash(rows.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path)));
export function validationReuse({current,receipts=[],tests=[],contract_change=false,authority_semantic_change=false,certification=false,graph_complete=false}){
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
  const errors=[],run=(transition,fn)=>{try{fn();}catch(e){errors.push({transition,error_code:e.message});}};
  let protectedPaths=[],conflicts=[],delta=[],stale=null,nextFence=null,reuse={REUSE:[],RERUN:[],FULL_REGRESSION_REQUIRED:true};
  run('RELEASE_DATA',()=>validateReleaseData(release));
  run('SEMANTIC_DELTA',()=>{
    if(planning?.schema_version!=='krm-deploy-planning-input-v1'||planning.source_sha!==release.sources.web.sha||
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
  run('CANONICAL_PREFLIGHT',()=>preflightRelease({release,authority,snapshot,candidateRoot,executorSha256}));
  run('PREDECESSOR_OVERLAY_FENCE',()=>{
    nextFence=compositePredecessor(release.predecessor).next_fence;
    const refs=planning.overlay_receipts;
    if(!Array.isArray(refs)||!same(refs.map(({transaction_id,sha256})=>({transaction_id,final_receipt_sha256:sha256})),release.cutover.web_overlay_chain)||
      !refs.every(r=>sameHash(hash(r.path),r.sha256)&&read(r.path).transaction_id===r.transaction_id))throw Error('PLAN_OVERLAY_BINDING');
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
  run('OAUTH_BINDING',()=>{
    const o=planning.oauth;
    if(!o||!sha(o.config_sha256)||!sameHash(hash(o.config_path),o.config_sha256)||
      !/^https:\/\//.test(o.accepted_callback||'')||o.callback!==o.accepted_callback)throw Error('PLAN_OAUTH_BINDING');
    const c=read(o.config_path);if(c.oauth_callback!==o.callback)throw Error('PLAN_OAUTH_CONFIG_READBACK');
  });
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
    if(!v.tests.every(t=>Array.isArray(t.files)&&t.files.length>0&&t.files.every(r=>
      release.inventory.some(row=>row.path===safePath(r.path)&&sameHash(row.sha256,r.sha256))&&
      sameHash(hash(path.resolve(candidateRoot,r.path)),r.sha256))))throw Error('PLAN_VALIDATION_FILE_BINDING');
    reuse=validationReuse(v);
  });
  const first=errors[0],rule=first?failureSignature(first.error_code):null;
  return {schema_version:'krm-deploy-plan-v1',result:first?'BLOCK':'PASS',
    FIRST_BROKEN_TRANSITION:first?.transition??'NONE',REMEDIATION_ID:rule?.remediation_id??'NONE',errors,
    TESTS_REQUIRED:[...new Set([...reuse.RERUN,...errors.flatMap(e=>failureSignature(e.error_code).required_tests)])],TESTS_REUSABLE:reuse.REUSE,
    validation:reuse,STALE_BASE:stale===null?'UNKNOWN':stale?'YES':'NO',CURRENT_PROTECTED_PATHS:protectedPaths,
    CANDIDATE_SEMANTIC_DELTA:delta,CONFLICT_PATHS:conflicts,REBASE_OR_CHERRYPICK_REQUIRED:stale===true,
    next_fence:nextFence,input_digest:dataHash({release,authority,snapshot,planning}),catalog_version:FAILURE_CATALOG_VERSION,
    production_touched:false,lease_acquired:false,network_used:false,production_admission:false,
    evidence_scope:'OFFLINE_HASH_BOUND_SNAPSHOT',browser_acceptance:'NOT_RUN'};
}
