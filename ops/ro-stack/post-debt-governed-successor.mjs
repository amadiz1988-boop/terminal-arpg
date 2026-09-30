#!/usr/bin/env node
// CI-824-TW one-generation fixture deployment. No generic post-debt updates.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { POST_DEBT as p, authorizePostDebtSuccessor, postDebtFinalState } from './post-debt-successor-gate.mjs';
import { boundedPath, digest, readJson, windowsPowerShellEnv } from './legacy-production-baseline.mjs';
import { admission, readManifest, receiptIdentity, verifyWebReceipt } from './web-complete-manifest.mjs';
import { runtimeAdapter } from './deploy-native-candidate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const production = 'C:\\Users\\Administrator\\ghost-island-production\\ro-stack';
const nativeRoot = 'C:\\Users\\Administrator\\source\\ghost-island-rathena-m1-ammo-safe-block-release-v1';
const owner = p.owner;
const nativeRef = 'refs/heads/codex/m1-world-map-teleport-contract-v1';
const nativeRemote = 'https://github.com/amadiz1988-boop/ghost-island-rathena.git';
const webRemote = 'https://github.com/amadiz1988-boop/terminal-arpg.git';
const mapHash = '07B0710C945937D68E0E2F058F59DF5E7B3B5E5572CDCAE3FC650C6E46EFC3E9';
const schemaHash = 'EF45DB505C9A253897EC6A2038F618E06CA9ABD1641AA8EC37B84427BF77BF98';
const diffAllowlist = [
  'conf/persistent_agent_commands.json', 'src/map/persistent_agent.cpp',
  'src/map/persistent_agent_state.cpp', 'src/map/persistent_agent_state.hpp',
  'src/map/persistent_agent_m1_health_fixture.hpp',
  'tools/pa-command-contract/Test-PaCommandContract.ps1',
  'tools/pa-command-contract/test-m1-schema-alignment.mjs',
  'tools/pa-command-contract/test-death-return-scope.mjs',
  'tools/pa-command-contract/test-m1-health-fixture-scope.mjs',
  'tools/pa-command-contract/test_pa_contract.cpp'
].sort();
const stateRel = '.local/ro-stack/production-deployment-state.json';
const leaseRel = '.local/ro-stack/production-deployment-lease/lease.json';
const pendingRel = '.local/ro-stack/post-debt-successor.pending.json';
const oldPendingRel = '.local/ro-stack/first-github-first-promotion.pending.json';
const txRel = '.local/ro-stack/post-debt-successor-transaction';
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const check = (ok, code) => { if (!ok) throw Error(code); };
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
const file = relative => boundedPath(production, relative);
const atomic = (target,value) => { const tmp = target + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value,null,2)+'\n', { flag:'wx' }); fs.renameSync(tmp,target); };
const writeNew = (target,value) => fs.writeFileSync(target, JSON.stringify(value,null,2)+'\n', { flag:'wx' });
function git(cwd,...args){ const r=spawnSync('git',args,{cwd,encoding:'utf8',windowsHide:true,timeout:30000});
  check(r.status===0 && !r.error,'GIT_PROVENANCE_FAILED:'+args[0]); return r.stdout.trim(); }
function provenance(cwd,remote,ref,sha){
  check(git(cwd,'remote','get-url','origin')===remote,'REMOTE_MISMATCH');
  check(git(cwd,'rev-parse','--verify',sha+'^{commit}')===sha,'SOURCE_COMMIT_ABSENT');
  const tip=git(cwd,'ls-remote','--exit-code','origin',ref).split(/\s/)[0];
  check(/^[a-f0-9]{40}$/.test(tip),'REMOTE_REF_ABSENT');
  git(cwd,'fetch','--no-tags','--no-write-fetch-head','origin',ref);
  git(cwd,'merge-base','--is-ancestor',sha,tip);
  return {remote,ref,sha,tip};
}
function nativeCandidate(){
  check(git(nativeRoot,'rev-parse','HEAD')===p.nativeAfter &&
    !git(nativeRoot,'status','--porcelain=v1','--untracked-files=no'),'NATIVE_SOURCE_NOT_CLEAN');
  check(git(nativeRoot,'rev-parse','HEAD^')===p.nativeBefore,'NATIVE_PARENT_MISMATCH');
  const changed=git(nativeRoot,'diff','--name-only',p.nativeBefore,p.nativeAfter).split(/\r?\n/).filter(Boolean).sort();
  check(same(changed,diffAllowlist),'NATIVE_FIXTURE_SCOPE_CHANGED');
  const schema=path.join(nativeRoot,'conf/persistent_agent_commands.json');
  check(hash(schema)===schemaHash,'NATIVE_SCHEMA_HASH_CHANGED');
  const binaries=['login-server.exe','char-server.exe','map-server.exe'].map(name=>({name,
    source:path.join(nativeRoot,name),target:file('.local/ro-stack/rathena/'+name),
    sha256:hash(path.join(nativeRoot,name))}));
  check(binaries[2].sha256===mapHash,'NATIVE_MAP_HASH_CHANGED');
  return {sourceSha:p.nativeAfter,tree:git(nativeRoot,'rev-parse','HEAD^{tree}'),
    provenance:provenance(nativeRoot,nativeRemote,nativeRef,p.nativeAfter),schema:{source:schema,
      target:file('.local/ro-stack/rathena/conf/persistent_agent_commands.json'),sha256:schemaHash},binaries};
}
function oldDebtBaseline(){
  const state=readJson(file(stateRel));
  check(state.last_deploy_receipt && state.first_promotion_closed_journal,'DEBT_RECEIPT_REFS_MISSING');
  const debtFile=file(state.last_deploy_receipt),closedFile=file(state.first_promotion_closed_journal);
  const debt=readJson(debtFile),closed=readJson(closedFile);
  const previousWeb={...receiptIdentity(readManifest(file(debt.web_build_manifest.path))),
    owner_task_id:debt.owner_task_id,lease_id:debt.lease_id,
    files:readManifest(file(debt.web_build_manifest.path)).files,
    web_deployment_receipt:debt.web_deployment_receipt};
  verifyWebReceipt(previousWeb,production);
  const nativeReceipt=file(debt.native_deployment_receipt.path);
  check(hash(nativeReceipt)===debt.native_deployment_receipt.sha256,'DEBT_NATIVE_RECEIPT_CHANGED');
  const oldNative=readJson(nativeReceipt);
  check(oldNative.native_git_sha===p.nativeBefore &&
    oldNative.artifacts?.length===3 &&
    oldNative.artifacts.every(x=>hash(file(x.path))===x.sha256),'DEBT_NATIVE_ARTIFACT_CHANGED');
  check(state.native_binaries?.length===3 && state.native_binaries.every(x=>hash(file(x.path))===x.sha256),
    'STATE_NATIVE_ARTIFACT_CHANGED');
  const configTarget=file('.local/ro-stack/rathena/conf/persistent_agent_commands.json');
  const oldConfigHash=hash(configTarget);
  check(oldNative.config_artifacts?.some(x=>x.path==='.local/ro-stack/rathena/conf/persistent_agent_commands.json' &&
    x.sha256===oldConfigHash),'DEBT_NATIVE_SCHEMA_CHANGED');
  const oldJournalHash=hash(closedFile);
  const evidence={closedJournalHashMatches:oldJournalHash===state.first_promotion_closed_journal_sha256,
    debtReceiptHashMatches:closed.receipt_sha256===hash(debtFile),
    productionHashesMatch:true,rollbackTupleReady:debt.rollback_ready===true &&
      !!debt.rollback?.native && !!debt.rollback?.web && fs.existsSync(file(debt.web_build_manifest.path)),
    otherActiveTransaction:fs.existsSync(file(oldPendingRel)) || fs.existsSync(file(txRel)) ||
      fs.existsSync(file('.local/ro-stack/native-deploy.lock')) ||
      fs.existsSync(file('.local/ro-stack/native-amendment-deploy.lock')) ||
      fs.existsSync(file('.local/ro-stack/dashboard-deploy.lock'))};
  return {state,debt,closed,evidence,oldConfigHash,oldJournalHash,debtHash:hash(debtFile),
    stateHash:hash(file(stateRel))};
}
export async function precheck({manifestPath}){
  check(path.resolve(production).toLowerCase()===fs.realpathSync.native(production).toLowerCase(),'PRODUCTION_ROOT_INVALID');
  const manifest=readManifest(manifestPath);
  check(manifest.promotion_mode===p.mode && manifest.candidate_native_commit===p.nativeAfter,
    'POST_DEBT_MANIFEST_MODE_INVALID');
  const admitted=admission(manifestPath,production);
  const webRoot=path.resolve(manifest.candidate_root);
  check(git(webRoot,'rev-parse','HEAD')===manifest.web_git_sha &&
    (admitted.eolProof?.proof_file_count===110 ||
      !git(webRoot,'status','--porcelain=v1','--untracked-files=all')),'WEB_CANDIDATE_NOT_CLEAN');
  const webProvenance=provenance(webRoot,webRemote,p.webReleaseRef,manifest.web_git_sha);
  check(webProvenance.tip===manifest.web_git_sha,'POST_DEBT_WEB_RELEASE_TIP_CHANGED');
  const changed=manifest.files.filter(x=>x.production_preimage==='ABSENT' ||
    x.sha256.toUpperCase()!==x.production_preimage_sha256?.toUpperCase()).map(x=>x.path).sort();
  check(same(changed,p.webChangedPaths),'WEB_FIXTURE_SCOPE_CHANGED');
  const native=nativeCandidate(),baseline=oldDebtBaseline();
  const runtime=await runtimeAdapter(production,owner,'PRECHECK')('snapshot');
  const result=authorizePostDebtSuccessor({state:baseline.state,debtReceipt:baseline.debt,
    closedJournal:baseline.closed,activeLease:fs.existsSync(file(leaseRel))?readJson(file(leaseRel)):null,
    pendingTransaction:fs.existsSync(file(pendingRel))?readJson(file(pendingRel)):null,
    evidence:{...baseline.evidence,runtimeHealthy:runtime.pass===true &&
      runtime.counts?.login===1 && runtime.counts?.char===1 && runtime.counts?.map===1 &&
      runtime.dashboard_pid>0 && runtime.database_pid>0 &&
      runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES',
      openkoreCount:runtime.openkore_runtime_count},
    candidate:{decision:p.decision,owner,workline:p.workline,mode:p.mode,nativeSha:p.nativeAfter,
      nativeParent:p.nativeBefore,nativeAncestor:true,fixtureOnly:true,nativeRemoteProvenance:true,
      nativeBuildPass:true,mapServerHash:native.binaries[2].sha256,schemaHash:native.schema.sha256,
      webSha:manifest.web_git_sha,webFixtureOnly:true,webRemoteProvenance:true,
      webManifestPass:admitted.PRESTAGE_COMPLETE===true}});
  check(result.eligible,result.errors.join(','));
  return {eligible:true,manifest,manifestPath,manifestHash:hash(manifestPath),webProvenance,
    webChangedPaths:changed,native,baseline,runtime,decision:result};
}

export async function webGate({manifestPath,mode,requestOwner}){
  check(['precheck','deploy'].includes(mode) && requestOwner===owner,'POST_DEBT_WEB_GATE_ARGUMENTS');
  const manifest=readManifest(manifestPath),state=readJson(file(stateRel)),
    lease=readJson(file(leaseRel)),pending=readJson(file(pendingRel));
  check(manifest.promotion_mode===p.mode && manifest.candidate_native_commit===p.nativeAfter &&
    manifest.web_git_sha===lease.web_deploy_git_sha && lease.native_deploy_git_sha===p.nativeAfter &&
    lease.generation==='POST_DEBT_SUCCESSOR' && lease.promotion_mode===p.mode &&
    lease.owner_task_id===owner && lease.status==='ACTIVE' &&
    lease.admission_manifest_sha256===hash(manifestPath) && lease.manifest_digest===manifest.manifest_digest &&
    pending.lease_id===lease.lease_id && pending.owner_task_id===owner &&
    pending.native_stage==='COMPLETE' && pending.web_stage==='PENDING' &&
    pending.project_control_decision_id===p.decision,'POST_DEBT_WEB_LEASE_INVALID');
  check(state.deployment_disposition==='PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' &&
    state.production_drift==='OPEN' && state.drift_reason==='POST_DEBT_SUCCESSOR_PENDING' &&
    state.current_native_git_sha===p.nativeAfter && state.current_web_git_sha===p.webBefore &&
    same(state.open_acceptance_debts,p.debts) && state.live_acceptance_results?.pass===false &&
    state.m1_local_hunting_done===false,'POST_DEBT_WEB_STATE_INVALID');
  check(hash(file(state.first_promotion_closed_journal))===pending.old_journal_sha256 &&
    hash(file(pending.previous_debt_receipt))===pending.previous_debt_receipt_sha256,
  'OLD_DEBT_BASELINE_CHANGED');
  const nativeReceiptPath=file(pending.native_receipt);
  check(hash(nativeReceiptPath)===pending.native_receipt_sha256,'POST_DEBT_NATIVE_RECEIPT_CHANGED');
  const nativeReceipt=readJson(nativeReceiptPath);
  check(nativeReceipt.native_git_sha===p.nativeAfter && nativeReceipt.lease_id===lease.lease_id &&
    nativeReceipt.artifacts.every(x=>hash(file(x.path))===x.sha256) &&
    hash(file(nativeReceipt.config_artifact.path))===nativeReceipt.config_artifact.sha256,
  'POST_DEBT_NATIVE_STAGE_INVALID');
  const admitted=admission(manifestPath,production),runtime=await runtimeAdapter(production,owner,lease.lease_id)('snapshot');
  check(admitted.PRESTAGE_COMPLETE===true && runtime.pass===true &&
    runtime.counts?.login===1 && runtime.counts?.char===1 && runtime.counts?.map===1 &&
    runtime.openkore_runtime_count===0 && runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES',
  'POST_DEBT_WEB_RUNTIME_UNHEALTHY');
  return {eligible:true,admission_manifest_sha256:hash(manifestPath),manifest_digest:manifest.manifest_digest,
    candidate_native_sha:p.nativeAfter,candidate_web_sha:manifest.web_git_sha,lease_id:lease.lease_id,
    production_artifact_receipt_match:true};
}

function startTransaction(plan){
  const stateFile=file(stateRel),leaseFile=file(leaseRel),pendingFile=file(pendingRel),
    leaseDir=path.dirname(leaseFile),transaction=file(txRel);
  check(hash(stateFile)===plan.baseline.stateHash && !fs.existsSync(leaseDir) &&
    !fs.existsSync(pendingFile) && !fs.existsSync(transaction),'POST_DEBT_PREMUTATION_CHANGED');
  const leaseId=randomUUID(),lease={schema_version:'post-debt-successor-lease-v1',lease_id:leaseId,
    owner_task_id:owner,owner_window:owner,generation:'POST_DEBT_SUCCESSOR',status:'ACTIVE',
    promotion_mode:p.mode,project_control_decision_id:p.decision,workline:p.workline,
    previous_native_git_sha:p.nativeBefore,previous_web_git_sha:p.webBefore,
    native_deploy_git_sha:p.nativeAfter,web_deploy_git_sha:plan.manifest.web_git_sha,
    admission_manifest:plan.manifestPath,admission_manifest_sha256:plan.manifestHash,
    manifest_digest:plan.manifest.manifest_digest,acquired_at:new Date().toISOString()};
  fs.mkdirSync(leaseDir); writeNew(leaseFile,lease);
  fs.mkdirSync(transaction);
  const backup=path.join(transaction,'native-preimage');fs.mkdirSync(backup);
  const backupRows=[...plan.native.binaries.map(x=>({name:x.name,target:x.target})),
    {name:'persistent_agent_commands.json',target:plan.native.schema.target}].map(x=>{
      const dest=path.join(backup,x.name),sha256=hash(x.target);
      fs.copyFileSync(x.target,dest,fs.constants.COPYFILE_EXCL);
      check(hash(dest)===sha256,'POST_DEBT_BACKUP_FAILED');
      return {path:path.relative(production,x.target).replaceAll('\\','/'),
        backup:path.relative(production,dest).replaceAll('\\','/'),sha256};
    });
  const pending={schema_version:'post-debt-successor-pending-v1',lease_id:leaseId,
    owner_task_id:owner,project_control_decision_id:p.decision,
    previous_native_sha:p.nativeBefore,previous_web_sha:p.webBefore,
    target_native_sha:p.nativeAfter,target_web_sha:plan.manifest.web_git_sha,
    previous_debt_receipt:plan.baseline.state.last_deploy_receipt,
    previous_debt_receipt_sha256:plan.baseline.debtHash,
    old_journal_sha256:plan.baseline.oldJournalHash,
    rollback_native:backupRows,rollback_web:plan.baseline.debt.web_deployment_receipt,
    native_stage:'PENDING',web_stage:'PENDING',started_at:new Date().toISOString()};
  writeNew(path.join(transaction,'candidate.json'),{lease,manifest_hash:plan.manifestHash,
    native_source_sha:p.nativeAfter,native_tree:plan.native.tree,
    native_binaries:plan.native.binaries.map(x=>({name:x.name,sha256:x.sha256})),
    schema_sha256:plan.native.schema.sha256,rollback_native:backupRows});
  writeNew(pendingFile,pending);
  atomic(stateFile,{...plan.baseline.state,production_drift:'OPEN',
    drift_reason:'POST_DEBT_SUCCESSOR_PENDING',deployment_lease:'ACTIVE'});
  return {lease,pending,transaction};
}

async function deployNative(plan,transaction){
  const {lease}=transaction,adapter=runtimeAdapter(production,owner,lease.lease_id);
  const before=await adapter('snapshot');
  check(before.pass===true && before.pids?.map===plan.runtime.pids?.map &&
    before.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES','NATIVE_PRESTOP_RUNTIME_CHANGED');
  check(readJson(file(leaseRel)).lease_id===lease.lease_id &&
    readJson(file(pendingRel)).native_stage==='PENDING','POST_DEBT_LEASE_CHANGED');
  await adapter('stop');
  const stopped=await adapter('snapshot');
  check(['login','char','map'].every(x=>stopped.counts?.[x]===0),'NATIVE_OLD_RUNTIME_STILL_RUNNING');
  for(const item of [...plan.native.binaries,plan.native.schema]){
    const old=transaction.pending.rollback_native.find(x=>x.path===path.relative(production,item.target).replaceAll('\\','/'));
    check(old && hash(item.target)===old.sha256 && hash(file(old.backup))===old.sha256,
      'NATIVE_PREIMAGE_CHANGED');
    const temporary=item.target+'.post-debt-'+lease.lease_id;
    fs.copyFileSync(item.source,temporary,fs.constants.COPYFILE_EXCL);
    check(hash(temporary)===item.sha256,'NATIVE_STAGED_HASH_CHANGED');
    fs.renameSync(temporary,item.target);
  }
  await adapter('start');
  let after;
  for(let i=0;i<60;i++){
    after=await adapter('snapshot');
    if(after.pass && after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' &&
      after.pids?.map!==before.pids?.map)break;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  check(after.pass && after.dashboard_pid===before.dashboard_pid &&
    after.database_pid===before.database_pid && after.openkore_runtime_count===0 &&
    after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' &&
    after.pids.map!==before.pids.map,'NATIVE_POSTDEPLOY_HEALTH_FAILED');
  const artifacts=plan.native.binaries.map(x=>({path:path.relative(production,x.target).replaceAll('\\','/'),
    sha256:x.sha256}));
  check(artifacts.every(x=>hash(file(x.path))===x.sha256) &&
    hash(plan.native.schema.target)===plan.native.schema.sha256,'NATIVE_POSTDEPLOY_HASH_CHANGED');
  const receiptRel=`.local/ro-stack/post-debt-native-${lease.lease_id}.json`;
  const receipt={schema_version:'post-debt-native-v1',lease_id:lease.lease_id,
    owner_task_id:owner,native_git_sha:p.nativeAfter,native_source_tree:plan.native.tree,
    previous_native_git_sha:p.nativeBefore,source_provenance:plan.native.provenance,
    artifacts,config_artifact:{path:path.relative(production,plan.native.schema.target).replaceAll('\\','/'),
      sha256:plan.native.schema.sha256},before_pids:before.pids,after_pids:after.pids,
    runtime_health:after,openkore_runtime_count:0,
    rollback_native:transaction.pending.rollback_native,deployed_at:new Date().toISOString()};
  writeNew(file(receiptRel),receipt);
  const pending={...readJson(file(pendingRel)),native_stage:'COMPLETE',native_receipt:receiptRel,
    native_receipt_sha256:hash(file(receiptRel))};
  atomic(file(pendingRel),pending);
  const state=readJson(file(stateRel));
  atomic(file(stateRel),{...state,current_native_git_sha:p.nativeAfter,
    current_native_binary_sha256:mapHash,native_binaries:artifacts,runtime_snapshot:after});
  return {receipt,receiptRel,after};
}

function runWebDeploy(manifestPath){
  const ps=path.join(here,'deploy-dashboard-manifest.ps1');
  const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',ps,'-Deploy',
    '-Manifest',manifestPath,'-ProductionRoot',production,'-OwnerTaskId',owner];
  const r=spawnSync('powershell.exe',args,{encoding:'utf8',windowsHide:true,env:windowsPowerShellEnv(),
    timeout:1800000,maxBuffer:32*1024*1024});
  check(r.status===0 && !r.error,'POST_DEBT_WEB_DEPLOY_FAILED:'+(r.stdout||r.stderr||'').slice(-1500));
  const result=JSON.parse(r.stdout);
  check(result.result==='DEPLOY_PASS' && path.isAbsolute(result.receipt),'POST_DEBT_WEB_RECEIPT_MISSING');
  return result;
}

function failedAttemptRecovery(lease,pending){
  const receiptRel=`.local/ro-stack/post-debt-failed-attempt-recovery-${lease.lease_id}.json`;
  const recovery=readJson(file(receiptRel));
  check(recovery.state==='RECOVERABLE_AFTER_FAILED_ATTEMPT_NO_WEB_FILE_MUTATION' &&
    recovery.transaction_id===pending.lease_id && recovery.lease_id===lease.lease_id &&
    recovery.lease_owner===owner && recovery.attempt_1?.web_file_mutation_count===0 &&
    recovery.attempt_1?.rollback_result==='FAILED' &&
    recovery.baseline_verification?.web_file_hash_matches===5747 &&
    recovery.baseline_verification?.web_file_count===5747 &&
    recovery.baseline_verification?.current_web_git_sha===p.webBefore &&
    recovery.baseline_verification?.current_native_git_sha===p.nativeAfter &&
    hash(file(recovery.attempt_1.failure_receipt))===recovery.attempt_1.failure_receipt_sha256,
  'POST_DEBT_FAILED_ATTEMPT_RECOVERY_INVALID');
  return {path:receiptRel,sha256:hash(file(receiptRel)),attempt:recovery.attempt_1};
}

export function resumeWebContext({manifest,lease,pending,nativeReceipt,webProvenance}){
  check(lease.status==='ACTIVE' && lease.owner_task_id===owner &&
    lease.generation==='POST_DEBT_SUCCESSOR' && pending.lease_id===lease.lease_id &&
    pending.native_stage==='COMPLETE' && pending.web_stage==='PENDING' &&
    pending.native_receipt && nativeReceipt.lease_id===lease.lease_id &&
    nativeReceipt.native_git_sha===p.nativeAfter &&
    manifest.web_git_sha===lease.web_deploy_git_sha &&
    webProvenance.sha===manifest.web_git_sha && webProvenance.tip===manifest.web_git_sha &&
    same(nativeReceipt.after_pids,nativeReceipt.runtime_health?.pids),
  'POST_DEBT_RESUME_IDENTITY_INVALID');
  return {plan:{manifest,native:{tree:nativeReceipt.native_source_tree,
    provenance:nativeReceipt.source_provenance},webProvenance,
    runtime:{pids:nativeReceipt.before_pids,source:'native_receipt_before_pids'}},
    transaction:{lease},nativeResult:{receiptRel:pending.native_receipt,
      after:nativeReceipt.runtime_health}};
}

async function finalize(plan,transaction,nativeResult,webResult,recovery=null){
  const lease=readJson(file(leaseRel)),pending=readJson(file(pendingRel)),state=readJson(file(stateRel));
  check(lease.lease_id===transaction.lease.lease_id && lease.status==='ACTIVE' &&
    pending.native_stage==='COMPLETE' && pending.web_stage==='PENDING' &&
    state.current_native_git_sha===p.nativeAfter && state.current_web_git_sha===p.webBefore,
  'POST_DEBT_FINALIZE_IDENTITY_CHANGED');
  const webReceiptPath=path.resolve(webResult.receipt);
  check(webReceiptPath.toLowerCase().startsWith(file('.local/ro-stack/dashboard/deploy-receipts').toLowerCase()+path.sep),
    'WEB_RECEIPT_PATH_INVALID');
  const webReceiptRel=path.relative(production,webReceiptPath).replaceAll('\\','/');
  const webReference={...receiptIdentity(plan.manifest),owner_task_id:owner,lease_id:lease.lease_id,
    files:plan.manifest.files,web_deployment_receipt:{path:webReceiptRel,sha256:hash(webReceiptPath)}};
  verifyWebReceipt(webReference,production,lease);
  const after=await runtimeAdapter(production,owner,lease.lease_id)('snapshot');
  check(after.pass===true && after.counts?.login===1 && after.counts?.char===1 &&
    after.counts?.map===1 && after.openkore_runtime_count===0 &&
    after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' &&
    after.pids?.map===nativeResult.after.pids?.map && after.dashboard_pid!==nativeResult.after.dashboard_pid,
    'POST_DEBT_FINAL_HEALTH_FAILED');
  check(hash(file(state.first_promotion_closed_journal))===pending.old_journal_sha256 &&
    hash(file(pending.previous_debt_receipt))===pending.previous_debt_receipt_sha256,
    'OLD_FIRST_PROMOTION_JOURNAL_CHANGED');
  const receiptRel=`.local/ro-stack/deployment-receipts/ci824-post-debt-${lease.lease_id}.json`;
  const receipt={schema_version:'ci824-post-debt-successor-v1',result:'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',
    project_control_decision_id:p.decision,workline:p.workline,owner_task_id:owner,
    lease_id:lease.lease_id,generation:'POST_DEBT_SUCCESSOR',
    previous_native_git_sha:p.nativeBefore,previous_web_git_sha:p.webBefore,
    native_git_sha:p.nativeAfter,web_git_sha:plan.manifest.web_git_sha,
    native_source_tree:plan.native.tree,native_provenance:plan.native.provenance,
    web_provenance:plan.webProvenance,native_deployment_receipt:{path:nativeResult.receiptRel,
      sha256:hash(file(nativeResult.receiptRel))},
    web_deployment_receipt:webReference.web_deployment_receipt,
    ...(recovery ? {failed_attempt_recovery:{path:recovery.path,sha256:recovery.sha256},
      web_stage_attempts:[{ordinal:1,...recovery.attempt},
        {ordinal:2,result:'SUCCESS',web_deployment_receipt:webReference.web_deployment_receipt}]} : {}),
    web_build_manifest:{path:path.relative(production,path.join(path.dirname(webReceiptPath),'manifest.json')).replaceAll('\\','/'),
      sha256:hash(path.join(path.dirname(webReceiptPath),'manifest.json'))},
    rollback:{native:pending.rollback_native,web:webReceiptRel,
      previous_debt_receipt:pending.previous_debt_receipt,
      previous_debt_receipt_sha256:pending.previous_debt_receipt_sha256,
      native_sha:p.nativeBefore,web_sha:p.webBefore},
    health:{before:plan.runtime,after},openkore_runtime_count:0,
    open_acceptance_debts:[...p.debts],open_acceptance_debt_count:2,
    live_acceptance_results:{pass:false},m1_local_hunting_done:false,
    deployed_at:new Date().toISOString()};
  writeNew(file(receiptRel),receipt);
  const closedRel=`.local/ro-stack/post-debt-successor.closed-${lease.lease_id}.json`;
  writeNew(file(closedRel),{...pending,web_stage:'COMPLETE',status:'CLOSED',
    receipt:receiptRel,receipt_sha256:hash(file(receiptRel)),closed_at:new Date().toISOString()});
  const next={...postDebtFinalState(state,receipt,closedRel,hash(file(closedRel))),
    current_deploy_id:`CI824_POST_DEBT_${lease.lease_id}`,
    last_deploy_receipt:receiptRel,
    rollback_metadata:{...state.rollback_metadata,
      post_debt_successor:receipt.rollback}};
  atomic(file(stateRel),next);
  fs.unlinkSync(file(pendingRel));
  fs.unlinkSync(file(leaseRel));fs.rmdirSync(path.dirname(file(leaseRel)));
  return {result:receipt.result,receipt:receiptRel,lease_released:true,
    native_sha:p.nativeAfter,web_sha:plan.manifest.web_git_sha,
    debts:[...p.debts],runtime:after.pids};
}

export async function execute({manifestPath}){
  throw Error('V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
  const plan=await precheck({manifestPath});
  const transaction=startTransaction(plan);
  const nativeResult=await deployNative(plan,transaction);
  const webResult=runWebDeploy(manifestPath);
  return finalize(plan,transaction,nativeResult,webResult);
}

async function resumeWebPlan({manifestPath}){
  await webGate({manifestPath,mode:'precheck',requestOwner:owner});
  const manifest=readManifest(manifestPath),lease=readJson(file(leaseRel)),
    pending=readJson(file(pendingRel)),nativeReceipt=readJson(file(pending.native_receipt));
  const webProvenance=provenance(path.resolve(manifest.candidate_root),webRemote,
    p.webReleaseRef,manifest.web_git_sha);
  const context=resumeWebContext({manifest,lease,pending,nativeReceipt,webProvenance});
  const recovery=failedAttemptRecovery(lease,pending);
  return {context,recovery,leaseId:lease.lease_id};
}

export async function resumeWeb({manifestPath}){
  throw Error('V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
  const {context,recovery}=await resumeWebPlan({manifestPath});
  const webResult=runWebDeploy(manifestPath);
  return finalize(context.plan,context.transaction,context.nativeResult,webResult,recovery);
}

async function appliedWebPlan({manifestPath,webReceiptPath}){
  const manifest=readManifest(manifestPath),lease=readJson(file(leaseRel)),
    pending=readJson(file(pendingRel)),state=readJson(file(stateRel));
  check(lease.lease_id==='fd20349c-fb13-47c8-91cd-7de82675d602' &&
    lease.status==='ACTIVE' && lease.owner_task_id===owner &&
    lease.admission_manifest_sha256===hash(manifestPath) &&
    path.resolve(lease.admission_manifest).toLowerCase()===path.resolve(manifestPath).toLowerCase() &&
    lease.manifest_digest===manifest.manifest_digest &&
    manifest.file_count===5747 && manifest.web_git_sha===lease.web_deploy_git_sha &&
    manifest.candidate_native_commit===p.nativeAfter &&
    state.current_native_git_sha===p.nativeAfter && state.current_web_git_sha===p.webBefore &&
    state.production_drift==='OPEN' && state.drift_reason==='POST_DEBT_SUCCESSOR_PENDING' &&
    same(state.open_acceptance_debts,p.debts) && state.live_acceptance_results?.pass===false &&
    state.m1_local_hunting_done===false && pending.lease_id===lease.lease_id &&
    pending.native_stage==='COMPLETE' && pending.web_stage==='PENDING',
  'RECEIPT_RECONCILIATION_IDENTITY_INVALID');
  check(hash(file(pending.native_receipt))===pending.native_receipt_sha256,
    'RECEIPT_RECONCILIATION_NATIVE_RECEIPT_CHANGED');
  const nativeReceipt=readJson(file(pending.native_receipt));
  check(nativeReceipt.artifacts?.every(x=>hash(file(x.path))===x.sha256) &&
    hash(file(nativeReceipt.config_artifact.path))===nativeReceipt.config_artifact.sha256,
  'RECEIPT_RECONCILIATION_NATIVE_ARTIFACT_CHANGED');
  const webProvenance=provenance(path.resolve(manifest.candidate_root),webRemote,
    p.webReleaseRef,manifest.web_git_sha);
  const context=resumeWebContext({manifest,lease,pending,nativeReceipt,webProvenance});
  const recovery=failedAttemptRecovery(lease,pending);
  const receiptPath=path.resolve(webReceiptPath);
  const receiptRoot=file('.local/ro-stack/dashboard/deploy-receipts')+path.sep;
  check(receiptPath.toLowerCase().startsWith(receiptRoot.toLowerCase()) &&
    path.basename(receiptPath)==='deploy-receipt.json',
  'RECEIPT_RECONCILIATION_WEB_RECEIPT_PATH_INVALID');
  const receiptRel=path.relative(production,receiptPath).replaceAll('\\','/');
  const webReference={...receiptIdentity(manifest),owner_task_id:owner,lease_id:lease.lease_id,
    files:manifest.files,web_deployment_receipt:{path:receiptRel,sha256:hash(receiptPath)}};
  verifyWebReceipt(webReference,production,lease);
  const runtime=await runtimeAdapter(production,owner,lease.lease_id)('snapshot');
  check(runtime.pass===true && runtime.counts?.login===1 && runtime.counts?.char===1 &&
    runtime.counts?.map===1 && runtime.dashboard_pid>0 && runtime.database_pid>0 &&
    runtime.openkore_runtime_count===0 &&
    runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' &&
    runtime.pids?.map===nativeReceipt.runtime_health?.pids?.map &&
    runtime.dashboard_pid!==nativeReceipt.runtime_health?.dashboard_pid,
  'RECEIPT_RECONCILIATION_RUNTIME_INVALID');
  return {context,recovery,receiptPath,webReference,runtime};
}

export async function reconcileAppliedWeb({manifestPath,webReceiptPath}){
  throw Error('V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
  const result=await appliedWebPlan({manifestPath,webReceiptPath});
  return finalize(result.context.plan,result.context.transaction,result.context.nativeResult,
    {receipt:result.receiptPath},result.recovery);
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const a=Object.fromEntries(process.argv.slice(2).flatMap((x,i,all)=>x.startsWith('--')?[[x.slice(2),all[i+1]]]:[]));
  try{
    check(['precheck','resume-web-precheck','reconcile-applied-web-precheck'].includes(a.action),'V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
    check(a.manifest && path.isAbsolute(a.manifest),'ARGUMENTS_REQUIRED');
    if(a.action==='web-gate'){
      check(a['production-root'] && path.resolve(a['production-root']).toLowerCase()===production.toLowerCase(),
        'PRODUCTION_ROOT_INVALID');
      console.log(JSON.stringify(await webGate({manifestPath:a.manifest,mode:a.mode,requestOwner:a.owner})));
    }else if(a.action==='precheck'){
      const r=await precheck({manifestPath:a.manifest});
      console.log(JSON.stringify({eligible:true,decision:p.decision,manifest_sha256:r.manifestHash,
        previous_native_sha:p.nativeBefore,target_native_sha:p.nativeAfter,
        previous_web_sha:p.webBefore,target_web_sha:r.manifest.web_git_sha,
        web_changed_paths:r.webChangedPaths,rollback:r.decision.rollback,
        runtime:r.runtime.pids,production_touched:false}));
    }else if(a.action==='execute' && a.execute==='true'){
      console.log(JSON.stringify(await execute({manifestPath:a.manifest})));
    }else if(a.action==='resume-web-precheck'){
      const r=await resumeWebPlan({manifestPath:a.manifest});
      console.log(JSON.stringify({eligible:true,lease_id:r.leaseId,recovery_receipt_sha256:r.recovery.sha256,
        web_stage_attempt:2,production_touched:false}));
    }else if(a.action==='resume-web' && a.execute==='true'){
      console.log(JSON.stringify(await resumeWeb({manifestPath:a.manifest})));
    }else if(a.action==='reconcile-applied-web-precheck'){
      check(a['web-receipt'] && path.isAbsolute(a['web-receipt']),'WEB_RECEIPT_REQUIRED');
      const r=await appliedWebPlan({manifestPath:a.manifest,webReceiptPath:a['web-receipt']});
      console.log(JSON.stringify({eligible:true,lease_id:r.context.transaction.lease.lease_id,
        web_sha:r.context.plan.manifest.web_git_sha,web_receipt_sha256:r.webReference.web_deployment_receipt.sha256,
        file_count:r.context.plan.manifest.file_count,runtime:r.runtime.pids,production_touched:false}));
    }else if(a.action==='reconcile-applied-web' && a.execute==='true'){
      check(a['web-receipt'] && path.isAbsolute(a['web-receipt']),'WEB_RECEIPT_REQUIRED');
      console.log(JSON.stringify(await reconcileAppliedWeb({manifestPath:a.manifest,
        webReceiptPath:a['web-receipt']})));
    }else throw Error('ARGUMENTS_REQUIRED');
  }catch(error){console.log(JSON.stringify({eligible:false,error:error.message}));process.exitCode=1;}
}
