import {beginTiming} from './krm-timing.mjs';
import fs from 'node:fs';
import {isScopedProfile,scopedCoverage,assertScopedBaseline} from './krm-scoped-native-build.mjs';
import {sqlSourceRoot,sqlStateAllowed} from './krm-web-column.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KRM, G112_NATIVE_SHA, krmDigest,krmSqlSourceSha,assertKrmSealBinding,assertKrmSealExecutor } from './krm-release-identity.mjs';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { admission, git } from './web-complete-manifest.mjs';
import { runtimeAdapter } from './deploy-native-candidate.mjs';
import { evaluateKrmSuccessor, inspectKrmBaseline, inspectKrmNativeBuild,
  verifyKrmSource, KRM_PENDING, KRM_LEASE, G112_BUILD_EVIDENCE } from './krm-successor-contract.mjs';
import { groups, shutdownContract } from './native-promotion-contract.mjs';
import { inspectRolloverPredecessor,prepareRolloverConfig,rolloverRollback,verifyKrmCompositeAssetExtension } from './krm-rollover-admission.mjs';
import { inspectKrmAppliedSql } from './krm-authority-adapter.mjs';
import { assertRoot,assertAdoptedNativeCurrent,predecessorNativeRecovery,unchangedWebMatches } from './krm-executor-contract.mjs';
import {verifyKrmInheritedRetirementSources} from './krm-private-asset-gate.mjs';

const historicalKrm=KRM;
const toolingRoot = fileURLToPath(new URL('../../',import.meta.url));
export const KRM_PRODUCTION = 'C:/Users/Administrator/ghost-island-production/ro-stack';
const check = (ok,code) => { if (!ok) throw Error(code); };
const sameHash = (a,b) => /^[a-f0-9]{64}$/i.test(a||'') && a.toLowerCase()===String(b).toLowerCase();
const equalPath = (a,b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
export function assertKrmBoundPredecessorState(predecessor,state) {
  const p=predecessor,s=state;
  check(s && s.current_deploy_id===p.product.deploy_id && s.fencing_generation===p.transaction.fence &&
    s.current_native_git_sha===p.product.native_sha && s.current_asset_git_sha===p.product.asset_sha &&
    sameHash(s.last_deploy_receipt_sha256,p.product.receipt_sha256),'KRM_SEAL_BINDING_PREDECESSOR_STATE_CHANGED');
  if(p.transaction.status==='FAILED_CLOSED') {
    const marker=s.last_failed_transaction_closure,latest=s.latest_deployment_transaction_state,t=p.transaction;
    check(s.production_drift==='CLOSED' && s.deployment_lease==='RELEASED' && s.pending_krm_transaction===null &&
      marker?.transaction_id===t.transaction_id && marker.fencing_generation===t.fence &&
      sameHash(marker.terminal_receipt?.sha256,t.receipt_sha256) &&
      latest?.transaction_id===t.transaction_id && latest.status===t.status &&
      latest.fence===t.fence && latest.revision===t.revision && sameHash(latest.receipt_sha256,t.receipt_sha256),
      'KRM_SEAL_BINDING_FAILED_CONTROL_CHANGED');
  }
  if(p.transaction.status==='APPLIED')check(s.production_drift==='OPEN' && s.deployment_lease==='ACTIVE' &&
    s.pending_krm_transaction===p.transaction.transaction_id && s.drift_reason==='KRM_SUCCESSOR_PENDING',
    'KRM_SEAL_BINDING_APPLIED_CONTROL_CHANGED');
  return true;
}

// Diagnostic wall time only. Rows never carry error text or payload data, and
// they never influence eligibility; the original value is returned or rethrown.
export async function measureKrmReleasePhase(rows,phase,fn) {
  const finishTiming=beginTiming(phase,phase==='SEAL_TOTAL');
  const started_at=new Date().toISOString(),start=performance.now();let status='FAILED';
  try { const value=await fn();status='COMPLETED';return value; }
  finally { finishTiming(status);rows.push({phase,status,started_at,ended_at:new Date().toISOString(),duration_ms:performance.now()-start}); }
}

export function attachKrmPhaseTimings(error,key,rows) {
  if(error && typeof error==='object' && Object.isExtensible(error) && !Object.hasOwn(error,key))
    Object.defineProperty(error,key,{value:rows.map(r=>({...r})),enumerable:false,configurable:true});
  return error;
}

// Tracked tooling files read later by precheck. Sparse or partial checkouts can
// omit them while git status stays clean, so existence is checked before WEB.
export const KRM_PRECHECK_TOOLING_DEPENDENCIES=Object.freeze(['docs/project-control/production-capabilities.json']);
export function assertKrmToolingDependencies(root,paths) {
  const missing=paths.filter(p=>{ try { return !fs.statSync(path.join(root,p)).isFile(); } catch { return true; } });
  check(missing.length===0,'KRM_TOOLING_DEPENDENCY_MISSING:'+missing.join(','));
  return true;
}

// build is returned by the complete receipt inspector before this source gate.
// A test-only descendant never replaces the product release identity.
export function verifyKrmNativeSource(root,authority,build,payloadPaths=[]) {
  const t=build?.test_source_identity;
  if(!t)return verifyKrmSource(root,authority);
  check(build.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1' &&
    build.native_git_sha===authority.accepted_source_sha &&
    t.product_source_sha===authority.accepted_source_sha &&
    t.ref==='refs/heads/codex/g108-native-offline-harness-closure-20261005',
    'KRM_NATIVE_TEST_PRODUCT_IDENTITY');
  check(git(root,'merge-base',authority.accepted_source_sha,t.source_sha)===authority.accepted_source_sha,
    'KRM_NATIVE_TEST_ANCESTRY');
  const tests=['tools/pa-command-contract/build-and-test-pa-contract.ps1',
    'tools/pa-command-contract/refine-source-harness.mjs','tools/pa-command-contract/test-merchant-native.cpp',
    'tools/shared-service-hub/run_cpp_contract_test.py','tools/shared-service-hub/test_hub_package.py'];
  const diff=git(root,'diff','--name-status','--no-renames',authority.accepted_source_sha,t.source_sha).split(/\r?\n/);
  check(diff.length===tests.length && tests.every(p=>diff.includes('M\t'+p)) &&
    !payloadPaths.some(p=>tests.includes(p)),'KRM_NATIVE_TEST_PAYLOAD_CHANGED');
  check(git(root,'ls-remote','--exit-code','origin',authority.release_ref).split(/\s/)[0]===
    authority.accepted_source_sha,'KRM_RELEASE_REF_CHANGED');
  return verifyKrmSource(root,{...authority,accepted_source_sha:t.source_sha,release_ref:t.ref});
}

export function inspectKrmSqlAdmission(productionRoot,nativeRoot) {
  const migrations = KRM.sql.map(row => {
    const result = spawnSync('git',['show',krmSqlSourceSha(row,KRM)+':'+row.path],
      {cwd:nativeRoot,windowsHide:true,timeout:30000});
    check(result.status===0 && krmDigest(result.stdout)===row.git_blob_sha256,'KRM_SQL_SOURCE_CHANGED');
    return {path:row.path,sha256:row.git_blob_sha256};
  });
  const client = fs.readdirSync('C:/Program Files').filter(x=>/^MariaDB [0-9]/.test(x)).sort().reverse()
    .map(x=>path.join('C:/Program Files',x,'bin/mariadb.exe')).find(fs.existsSync);
  const password = readJson(boundedPath(productionRoot,'.local/ro-stack/secrets.json')).databasePassword;
  check(client && password,'KRM_SQL_READ_UNAVAILABLE');
  const run = statement => {
    check(statement.startsWith('SELECT '),'KRM_SQL_READ_ONLY_REQUIRED');
    const r = spawnSync(client,['--ssl=OFF','--protocol=tcp','-h','127.0.0.1','-P','3307',
      '-u','rathena_local','-D','ragnarok','--batch','--raw','--skip-column-names','-e',statement],
      {env:{...process.env,MYSQL_PWD:password},encoding:'utf8',windowsHide:true,timeout:5000});
    check(r.status===0,'KRM_SQL_READ_FAILED');
    return r.stdout.trim().split(/\r?\n/).filter(Boolean).map(x=>x.split('\t'));
  };
  const tables = run("SELECT TABLE_NAME,ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN ('persistent_agent_command','persistent_agent_live_inventory','persistent_agent_live_shop','persistent_agent_live_refine','persistent_agent_live_storage')");
  const columns = run("SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='ragnarok' AND ((TABLE_NAME='persistent_agent_command' AND COLUMN_NAME='result_json') OR (TABLE_NAME='persistent_agent_live_inventory' AND COLUMN_NAME='identity_json'))");
  const base = ['persistent_agent_command','persistent_agent_live_inventory'];
  check(base.every(x=>tables.some(row=>row[0]===x && row[1]==='InnoDB')),'KRM_SQL_BASE_TABLE_REQUIRED');
  check(tables.length===2 && columns.length===0,'KRM_SQL_EXISTING_SCHEMA_RECONCILIATION_REQUIRED');
  return {pass:true,scope:'READ_ONLY_ADMISSION',migrations,applied:false,
    rollback:KRM.rollback.sql,measured_at:new Date().toISOString()};
}

export async function precheckKrmRelease(options) {
  const timings=[];
  try {
    const result=await measureKrmReleasePhase(timings,'PRECHECK_TOTAL',()=>precheckKrmReleaseMeasured(options,timings));
    return {...result,phase_timings:timings.map(r=>({...r}))};
  } catch(error) { throw attachKrmPhaseTimings(error,'phase_timings',timings); }
}

// The inspector has already verified the raw evidence and current source bytes.
// A retained current baseline is not a claim that its suites ran on G112 again.
export function verifyKrmBuildTestCoverage(result) {
  if(isScopedProfile(result.native_build?.profile))return scopedCoverage(result);
  if(result.native_build?.profile==='G112_RETAINED_BUILD_V1') {
    const retained=result.test_applicability?.[0],suite=result.tests_run?.[0];
    check(result.native_git_sha===G112_NATIVE_SHA && result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1' &&
      result.tests_result==='PASS' && result.tests_run.length===1 && suite.test_suite==='G112_SUPPLY_HUB' &&
      suite.result==='PASS' && suite.checks===144 && suite.layer==='EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES' &&
      retained?.disposition==='REUSE_ACCEPTED_UNCHANGED_BASELINE' &&
      sameHash(retained.receipt?.sha256,G112_BUILD_EVIDENCE.baseline) &&
      Object.entries(G112_BUILD_EVIDENCE).every(([k,v])=>sameHash(result.original_build?.references?.[k]?.sha256,v)),
      'KRM_G112_RETAINED_COVERAGE');return true;
  }
  const ids=new Set(result.tests_run.map(x=>x.test_suite));
  if(result.test_contract?.identity==='krm-restart-restore-2b2c6c7' && ids.has(result.test_contract.tooling_path))
    ids.add('tools/pa-restart-restore/Test-PaRestartRestore.ps1');
  check(Object.values(groups).every(x=>ids.has(x)),'KRM_NATIVE_BASELINE_REGRESSION_REQUIRED');
  check(['merchant-source-harness.mjs','refine-source-harness.mjs','kafra-source-harness.mjs',
    'test-merchant-command-cas.mjs','test-merchant-native.cpp','test-refine-native.cpp','test-kafra-native.cpp']
    .every(x=>ids.has('tools/pa-command-contract/'+x)),'KRM_NATIVE_DOMAIN_REGRESSION_REQUIRED');return true;
}

async function precheckKrmReleaseMeasured({manifestPath,productionRoot,nativeRoot,buildReceipt,owner,rollover=false,binding,testMode=false,testAdapters={},callContext},timings) {
  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,productionRoot,nativeRoot,buildReceipt,owner,rollover},callContext):historicalKrm;
  check(testMode || Object.keys(testAdapters).length===0,'KRM_TEST_ADAPTER_FORBIDDEN');
  if(binding && !testMode)assertKrmSealExecutor(binding,toolingRoot);
  if(testMode)assertRoot(productionRoot,true);
  const run=(name,fn)=>testAdapters[name]?testAdapters[name]():fn();
  check(testMode || equalPath(productionRoot,KRM_PRODUCTION),'CANONICAL_PRODUCTION_REQUIRED');
  check(owner===KRM.owner,'KRM_OWNER_MISMATCH');
  await measureKrmReleasePhase(timings,'TOOLING_DEPENDENCIES',
    ()=>run('toolingDependencies',()=>assertKrmToolingDependencies(toolingRoot,KRM_PRECHECK_TOOLING_DEPENDENCIES)));
  const errors = [],attempt = async (label,fn) => {
    try { return await measureKrmReleasePhase(timings,label,fn); } catch(error) { errors.push(label+':'+error.message); return null; }
  };
  const manifest = readJson(manifestPath),inputHash = digest(manifestPath);
  const web = await attempt('WEB',()=>run('web',()=>admission(manifestPath,productionRoot,{contract:KRM,releaseData:binding?.release})));
  const baseline = await attempt('BASELINE',()=>run('baseline',()=>rollover?inspectRolloverPredecessor(productionRoot,manifest,KRM,binding?.release):inspectKrmBaseline(productionRoot,manifest)));
  if(binding){
    check(baseline,errors.find(e=>e.startsWith('BASELINE:'))||'KRM_SEAL_BINDING_PREDECESSOR_UNAVAILABLE');
    const p=binding.release.predecessor,s=baseline.state;
    assertKrmBoundPredecessorState(p,s);
    const inventory=p.transaction.status==='APPLIED'?baseline.product_inventory_sha256:baseline.effective_inventory_sha256;
    check(!rollover || inventory===p.product.inventory_sha256,
      'KRM_SEAL_BINDING_PREDECESSOR_INVENTORY_CHANGED:'+JSON.stringify({
        expected:p.product.inventory_sha256,actual:inventory??null}));
  }
  const config=rollover?await attempt('CONFIG',()=>prepareRolloverConfig(productionRoot,manifest.candidate_root,manifest,baseline,KRM)):null;
  const webAdoption=rollover && baseline?.effective_web && config &&
    (testMode || baseline.bundle.launch_ownership==='krm-start-ownership-v1') &&
    unchangedWebMatches({predecessor:baseline.predecessor,release:{web_sha:KRM.web.accepted_source_sha},
      files:manifest.files.map(r=>({...r,preimage_sha256:r.production_preimage_sha256})),
      config:config.rows,asset_delta:baseline.assetDelta,removed_files:manifest.removed_files},baseline.effective_web)
    ? {pass:true,mode:'ADOPT',replay:false}:null;
  const assetComponent=baseline?.assetDelta?await attempt('ASSET_COMPONENT',()=>{
    const refs=KRM.rollover.assets;
    check(refs?.previous && refs?.candidate,'KRM_ASSET_COMPONENT_REQUIRED');
    for(const ref of Object.values(refs))check(path.isAbsolute(ref.path) &&
      !path.resolve(ref.path).toLowerCase().startsWith(path.resolve(productionRoot).toLowerCase()+path.sep) &&
      digest(ref.path).toLowerCase()===ref.sha256.toLowerCase(),'KRM_ASSET_COMPONENT_CHANGED');
    const oldManifest=readJson(path.join(productionRoot,'.local/ro-stack/krm-transactions',baseline.predecessor.transaction_id,
      'bundle',baseline.bundle.manifest.path));
    const inheritedRetirements=verifyKrmInheritedRetirementSources(manifest,productionRoot,KRM)
      .map(r=>({path:r.relative_path,before_sha256:r.sha256}));
    check(refs.previous.sha256.toLowerCase()===oldManifest.asset_manifest_sha256.toLowerCase() &&
      refs.candidate.sha256.toLowerCase()===KRM.assets.manifest_sha256.toLowerCase() &&
      JSON.stringify(verifyKrmCompositeAssetExtension(readJson(refs.previous.path),readJson(refs.candidate.path),KRM,
        [...manifest.removed_files,...inheritedRetirements]))===JSON.stringify(baseline.assetDelta),
      'KRM_ASSET_COMPONENT_BINDING_INVALID');
    return refs;
  }):null;
  if(rollover && baseline && config)baseline.rollback=rolloverRollback(baseline,manifest,config,KRM,productionRoot);
  const build = await attempt('NATIVE_BUILD',()=>run('build',()=>{
    const result=inspectKrmNativeBuild(buildReceipt,nativeRoot,KRM);
    verifyKrmBuildTestCoverage(result);
    assertScopedBaseline(result,baseline?.bundle,KRM);
    if(result.derived_source)verifyKrmSource(result.derived_source.root,result.derived_source.authority);
    check(shutdownContract(nativeRoot),'KRM_NATIVE_BASELINE_REGRESSION_REQUIRED');
    return result;
  }));
  const nativeProvenance = await attempt('NATIVE_SOURCE',()=>run('nativeSource',()=>verifyKrmNativeSource(nativeRoot,KRM.native,build,
    [...manifest.files.map(r=>r.path),...(build?.config_artifacts||[]).map(r=>r.source_path),...KRM.sql.map(r=>r.path)])));
  const tooling = await attempt('TOOLING',()=>run('tooling',()=>{
    const sha=git(toolingRoot,'rev-parse','HEAD');
    verifyKrmSource(toolingRoot,{repository:KRM.web.repository,release_ref:KRM.tooling_ref,accepted_source_sha:sha});
    return {git_sha:sha,ref:KRM.tooling_ref};
  }));
  const capabilities=await attempt('CAPABILITIES',()=>run('capabilities',()=>{
    check(baseline && web && nativeProvenance,'KRM_CAPABILITY_INPUTS_REQUIRED');
    const registry=readJson(path.join(toolingRoot,'docs/project-control/production-capabilities.json')).capabilities;
    const candidatePaths=new Set(manifest.files.map(x=>x.path));
    const missing=baseline.state.accepted_capabilities.filter(id=>{
      const row=registry.find(x=>x.id===id);
      return !row?.source_paths?.length || !row.source_paths.every(p=>row.scope==='NATIVE'
        ? !!git(nativeRoot,'ls-tree','--name-only',KRM.native.accepted_source_sha,'--',p)
        : candidatePaths.has(p));
    });
    check(missing.length===0,'KRM_CAPABILITY_MISSING:'+missing.join(','));
    return {pass:true,count:baseline.state.accepted_capabilities.length};
  }));
  const sql=await attempt('SQL',()=>run('sql',async()=>{
    if(!rollover)return inspectKrmSqlAdmission(productionRoot,nativeRoot);
    check(baseline,'KRM_PREDECESSOR_REQUIRED');
    for(const row of KRM.sql) {
      const r=spawnSync('git',['show',krmSqlSourceSha(row,KRM)+':'+row.path],{cwd:sqlSourceRoot(row,KRM,nativeRoot,manifest.candidate_root),windowsHide:true,timeout:30000});
      check(r.status===0 && krmDigest(r.stdout)===row.git_blob_sha256,'KRM_SQL_SOURCE_CHANGED');
    }
    const readback=await inspectKrmAppliedSql(productionRoot,KRM);
    const adopted=baseline.bundle.sql.length;
    check(readback.length===KRM.sql.length && readback.every((r,i)=>sqlStateAllowed(KRM,i,r.state,adopted)),'KRM_COMPLETED_SQL_DRIFT');
    return {pass:true,scope:'READ_ONLY_PREDECESSOR_RECEIPT_REUSE_WITH_ADDITIVE_SUPERSET',adopted_count:adopted,replay:false,readback,
      migrations:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}))};
  }));
  const runtime=await attempt('RUNTIME',()=>run('runtime',()=>runtimeAdapter(productionRoot,owner,'PRECHECK')('snapshot')));
  const nativeAdoption=rollover && KRM.rollover?.native_mode==='ADOPT'?await attempt('NATIVE_ADOPTION',()=>{
    check(baseline?.bundle && runtime,'KRM_NATIVE_ADOPTION_INPUT_REQUIRED');
    const old=baseline.bundle,tx=baseline.predecessor.transaction_id;
    check(old.release.native_sha===KRM.native.accepted_source_sha &&
      baseline.bundle.native.every(r=>sameHash(digest(path.join(productionRoot,r.path)),r.sha256)) &&
      config?.mode==='ADOPT','KRM_NATIVE_ADOPTION_IDENTITY_CHANGED');
    if(baseline.predecessor.terminal || baseline.predecessor.evidence_closure==='CURRENT_BASELINE_V1') {
      const p=baseline.predecessor,original=r=>r?{...r,original_path:r.path}:null;
      const predecessor={...p,journal:original(p.journal),state:original(p.state),history:p.history.map(original)};
      const adopted={release:old.release,config_mode:'ADOPT',config_identity_sha256:old.config_identity_sha256,native_mode:'ADOPT',predecessor,native:old.native.map(r=>({...r,preimage_sha256:r.sha256}))};
      const recovery=predecessorNativeRecovery(adopted,productionRoot);
      assertAdoptedNativeCurrent(runtime,recovery.value,productionRoot,adopted);
      return {pass:true,result:recovery.result,generation:recovery.generation,
        ...(recovery.value.runtime_generation_id?{runtime_generation_id:recovery.value.runtime_generation_id}:{})};
    }
    const result=baseline.predecessor.history.find(r=>r.path===`.local/ro-stack/krm-transactions/${tx}/operational-recovery/result.json`);
    check(result && sameHash(digest(path.join(productionRoot,result.path)),result.sha256),
      'KRM_NATIVE_RECOVERY_RESULT_REQUIRED');
    const recovery=readJson(path.join(productionRoot,result.path));
    for(const [name,ref] of [['attempt.json',recovery.attempt],['generation.json',recovery.generation]]) {
      const expected=baseline.predecessor.history.find(r=>r.path===
        `.local/ro-stack/krm-transactions/${tx}/operational-recovery/${name}`);
      check(expected && ref?.path===expected.path && sameHash(ref.sha256,expected.sha256) &&
        sameHash(digest(path.join(productionRoot,expected.path)),expected.sha256),
        'KRM_NATIVE_RECOVERY_EVIDENCE_CHANGED');
    }
    const generation=readJson(path.join(productionRoot,recovery.generation.path));
    check(recovery.runtime_generation_id===generation.runtime_generation_id &&
      recovery.transaction_id===tx && generation.transaction_id===tx,
      'KRM_NATIVE_RECOVERY_IDENTITY_CHANGED');
    assertAdoptedNativeCurrent(runtime,generation,productionRoot,old);
    return {pass:true,result,generation:recovery.generation,runtime_generation_id:generation.runtime_generation_id};
  }):null;
  const file=p=>boundedPath(productionRoot,p);
  const activeLease=fs.existsSync(path.dirname(file(KRM_LEASE)))?{}:null;
  const pending=fs.existsSync(file(KRM_PENDING))?{}:null;
  const otherTransactionAbsent=['.local/ro-stack/first-github-first-promotion.pending.json',
    '.local/ro-stack/post-debt-successor.pending.json','.local/ro-stack/native-deploy.lock',
    '.local/ro-stack/native-amendment-deploy.lock','.local/ro-stack/dashboard-deploy.lock']
    .every(p=>!fs.existsSync(file(p)));
  const evidence={
    productionHashesMatch:!!baseline,rollbackReady:!!baseline?.rollback,otherTransactionAbsent,
    webAdmission:web?.PRESTAGE_COMPLETE===true,nativeProvenance:!!nativeProvenance,nativeBuild:!!build,
    toolingProvenance:!!tooling,capabilitySuperset:capabilities?.pass===true,sqlAdmission:sql?.pass===true,
    nativeAdoption:!rollover || KRM.rollover?.native_mode!=='ADOPT' || nativeAdoption?.pass===true,
    runtimeHealthy:runtime?.pass===true && ['login','char','map'].every(x=>runtime.counts?.[x]===1) &&
      runtime.dashboard_pid>0 && runtime.database_pid>0 &&
      runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES',
    openkoreCount:runtime?.openkore_runtime_count};
  const decision=rollover?{
    eligible:!!baseline?.predecessor && !!config && Object.entries(evidence).every(([k,v])=>k==='openkoreCount'?v===0:v===true),
    errors:Object.entries(evidence).filter(([k,v])=>k==='openkoreCount'?v!==0:v!==true).map(([k])=>'KRM_ROLLOVER_GATE:'+k),
    mode:KRM.mode,entry:'GOVERNED_PREDECESSOR_ROLLOVER',production_touched:false
  }:evaluateKrmSuccessor({state:baseline?.state,manifest,activeLease,pending,evidence});
  check(digest(manifestPath)===inputHash,'KRM_ADMISSION_MANIFEST_CHANGED');
  if(baseline)check(digest(file('.local/ro-stack/production-deployment-state.json'))===baseline.stateHash,
    'KRM_PRECHECK_BASELINE_CHANGED');
  return {...decision,eligible:decision.eligible && errors.length===0,
    errors:[...new Set([...decision.errors,...errors])],tooling,web_sha:KRM.web.accepted_source_sha,
    native_sha:KRM.native.accepted_source_sha,asset_sha:KRM.assets.git_sha,
    web_admission:web?.PRESTAGE_COMPLETE===true,baseline_verified:!!baseline,
    native_source_verified:!!nativeProvenance,native_build_verified:!!build,
    sql_admission:sql,capabilities,runtime,rollback_plan:baseline?.rollback,
    ...(rollover?{predecessor:baseline?.predecessor,config_admission:config?.evidence,
      ...(nativeAdoption?{native_adoption:nativeAdoption}:{}),
      ...(webAdoption?{web_adoption:webAdoption}:{}),
      ...(baseline?.assetDelta?{asset_delta:baseline.assetDelta,asset_component:assetComponent}:{})}:{}),
    ...(binding?{producer_binding_sha256:binding.inputs.contractSha256,producer_release_digest:binding.release.digest}:{}),
    rollback_backups_created:false,admission_manifest_sha256:inputHash};
}
