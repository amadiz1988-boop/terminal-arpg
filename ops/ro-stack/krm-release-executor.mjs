#!/usr/bin/env node
import {timedAsync} from './krm-timing.mjs';
import {sqlStateAllowed} from './krm-web-column.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fixedExecutorIdentity} from './krm-release-data.mjs';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { windowsPowerShellEnv,boundedPath } from './legacy-production-baseline.mjs';
import { KRM,krmDigest,krmAdditiveSqlRetention,loadKrmSealBinding,readKrmSealInput } from './krm-release-identity.mjs';
import { KRM_PENDING,KRM_LEASE,verifyKrmRollbackBackups,inspectKrmNativeBuild } from './krm-successor-contract.mjs';
import { sealKrmBundle,verifyBundle,copyVerified } from './krm-release-bundle.mjs';
import { STATE,STAGES,stagesFor,phaseRows,verifyAdoption,adoptsStage,check,equal,sameHash,hash,read,at,now,writeNew,atomic,reference,verifyReference,
  identities,transactionPath,assertRoot,assertFiles,actualFiles,assertRuntime,verifyKrmFinalReceipt,
  predecessorNativeRecovery,assertAdoptedNativeCurrent,verifyAcceptanceGates,REFINE_TECHNICAL_CLOSURE,assertRefineClosureBinding,G111_VISUAL_FOLLOWUP,G111B_TECHNICAL_CLOSURE,assertG111BClosureBinding,G112_TECHNICAL_CLOSURE,assertG112ClosureBinding,G106_TECHNICAL_CLOSURE,assertG106ClosureBinding,G105_TECHNICAL_CLOSURE,assertG105ClosureBinding,HUNT_TECHNICAL_CLOSURE,assertHuntClosureBinding,relocatedScreenshotReference,
  G108_HUB_RECONCILIATION,validateG108ReconciliationRuntime,verifyG108ReconciliationEvidence,
  G108_JOB_WEB,g108JobWebManifest,g108JobWebAmendment,g108JobEffectiveContract,validateG108JobWebRuntime,
  G108_HUB_CORRECTION,G108_HUB_RISK_ACCEPTANCE,validateG108QualifiedShutdown,assertG108HubCorrectionIdentity,g108HubEffectiveConfig,g108HubAmendment,validateG108HubLifecycle,
  isG108Sql4Recovery,applyG108Sql4Recovery,isG108ServiceNativeRecovery,claimG108ServiceNativeRecovery,adoptedWebOwnershipReference,
  isG111AssetsRecovery,claimG111AssetsReissue } from './krm-executor-contract.mjs';
import { rolloverBegin,applyRolloverConfig } from './krm-rollover.mjs';
import { RECOVERY_TRANSACTION,RECOVERY_BUNDLE,assertRecoveryVacant,assertRecoveryLive,assertGenerationCurrent } from './krm-runtime-recovery.mjs';

import {executeKrmAbort,precheckKrmAbort,abortNativeGate,reconcileKrmAbort,precheckKrmAbortReconcile} from './krm-abort.mjs';
import {precheckHuntAbortClosure,closeHuntAbort} from './krm-hunt-abort-closure.mjs';
import {WEB_RECOVERY_TRANSACTION,WEB_RECOVERY_BUNDLE,WEB_RECOVERY_DIR,inspectWebRecoveryHistory} from './krm-web-recovery.mjs';
import {verifyStartOwnership,verifyLiveDashboardOwnership,verifyDashboardCallerProof} from './krm-launch-ownership.mjs';
import {isSuccessor10Recovery,nativeNotStarted} from './krm-successor10-recovery.mjs';
import {isSuccessor16Recovery,verifyS16Continuity,assertS16NativeNotStarted,verifyS16Staging,
  claimS16NativeAttempt,claimS16NativeAction} from './krm-successor16-recovery.mjs';
import {isG108Recovery,claimG108NativeAttempt,claimG108NativeAction,verifyG108Staging,
  isG108AssetsRecovery,isG108AssetsContinuation,g108RetainedStaging,claimG108AssetsAttempt,g108DashboardProof,G108_PINS,G108_ASSETS_PINS,
  G108_DASHBOARD_PARENT,G108_DASHBOARD_RECOVERY,G108_DASHBOARD_CONTINUATION_PARENT,G108_DASHBOARD_CONTINUATION,G108_DASHBOARD_RECONCILE_PARENT,G108_DASHBOARD_RECONCILE,G108_DASHBOARD_RECONCILE_RETRY} from './krm-successor16-recovery.mjs';
import {precheckCompositePredecessor} from './krm-rollover-admission.mjs';
import {closeS16FailedTransaction,precheckS16FailedClosure} from './krm-successor16-failed-closure.mjs';

import {loadRelease,validateCutover,canonicalLiveAuthority,assertBundleRelease,releaseReceiptIdentity,assertV2TransactionAuthority,assertG111BClosureAction,
  assertAcceptanceContinuationState,acceptanceVerifierIdentity} from './krm-v2-authority.mjs';
import {profileValidation} from './krm-accelerator-evidence.mjs';
import {isHuntNativeRecovery,claimHuntNativeRecovery,claimHuntNativeAction,HUNT_BOOT_RECOVERY,huntBootClaim,assertHuntBootRuntime,assertHuntBootBudget,claimHuntBootRecovery,claimHuntBootAction,HUNT_POSTCOPY_RECOVERY,huntPostcopyClaim,claimHuntPostcopyRecovery,HUNT_RUNNING_RECOVERY,huntRunningClaim,assertHuntRunningGeneration,claimHuntRunningRecovery} from './krm-executor-contract.mjs';
const historicalKrm=KRM;
const here=path.dirname(fileURLToPath(import.meta.url));
const exists=fs.existsSync;
const otherLocks=['first-github-first-promotion.pending.json','post-debt-successor.pending.json',
  'native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock'];

function own(ctx,{allowClosed=false}={}) {
  const KRM=ctx.contract||historicalKrm;
  const {root,transactionId,bundleHash,lease}=ctx;
  const l=read(at(root,KRM_LEASE)),p=read(at(root,KRM_PENDING)),s=read(at(root,STATE));
  check(l.lease_id===lease.lease_id && l.owner_task_id===KRM.owner && l.status==='ACTIVE' &&
    l.promotion_mode===KRM.mode && l.transaction_id===transactionId && sameHash(l.bundle_sha256,bundleHash) &&
    l.native_deploy_git_sha===KRM.native.accepted_source_sha && l.web_deploy_git_sha===KRM.web.accepted_source_sha &&
    p.transaction_id===transactionId && p.lease_id===l.lease_id && p.owner_task_id===KRM.owner &&
    sameHash(p.bundle_sha256,bundleHash),'KRM_LEASE_NOT_OWNED');
  if(ctx.bundle.predecessor)check(Number.isSafeInteger(lease.fencing_generation) && lease.fencing_generation>0 &&
    l.fencing_generation===lease.fencing_generation && p.fencing_generation===lease.fencing_generation &&
    s.fencing_generation===lease.fencing_generation &&
    sameHash(l.config_identity_sha256,ctx.bundle.config_identity_sha256) &&
    sameHash(p.config_identity_sha256,ctx.bundle.config_identity_sha256) &&
    sameHash(s.config_identity_sha256,ctx.bundle.config_identity_sha256),'KRM_FENCE_NOT_OWNED');
  check((s.production_drift==='OPEN' && s.drift_reason==='KRM_SUCCESSOR_PENDING' && s.pending_krm_transaction===transactionId) ||
    (allowClosed && s.production_drift==='CLOSED' && s.current_deploy_id===transactionId),'KRM_EXPECTED_DEPLOYMENT_STATE_CHANGED');
  check(otherLocks.every(p=>!exists(at(root,'.local/ro-stack/'+p))),'KRM_CONCURRENT_TRANSACTION');
  return l;
}

// A dead executor can be reclaimed only under the same lease. Stage intents
// survive reclaim and still prohibit replay of any ambiguous side effect.
const heldSealClaims=new Map();
export function hasHeldSealExecutor(root,data){
  const file=at(transactionPath(root,data.release_id),'executor.lock.json'),held=heldSealClaims.get(file);
  return !!held&&held.root===path.resolve(root)&&held.owner===data.owner_task_id&&held.releaseId===data.release_id&&
    held.digest===data.digest&&held.claim.transaction_id===data.release_id&&held.claim.pid===process.pid&&
    exists(file)&&equal(read(file),held.claim);
}
export function lockExecutor(ctx,{reclaimStale=true}={}) {
  const file=at(ctx.txRoot,'executor.lock.json');
  if(exists(file)) {
    check(reclaimStale,'KRM_EXECUTOR_BUSY');
    const old=read(file);check(old.transaction_id===ctx.transactionId,'KRM_EXECUTOR_LOCK_INVALID');
    let alive=true;try{process.kill(old.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
    check(!alive,'KRM_EXECUTOR_BUSY');
    fs.renameSync(file,at(ctx.txRoot,'abandoned-lock-'+randomUUID()+'.json'));
  }
  const token=randomUUID(),claim=Object.freeze({pid:process.pid,token,transaction_id:ctx.transactionId,started_at:now()});
  writeNew(file,claim);
  const held=ctx.action==='seal'&&ctx.releaseData&&ctx.root?Object.freeze({claim,root:path.resolve(ctx.root),
    owner:ctx.owner,releaseId:ctx.releaseData.release_id,digest:ctx.releaseData.digest}):null;
  if(held&&path.resolve(ctx.txRoot)===transactionPath(held.root,ctx.transactionId))heldSealClaims.set(file,held);
  const release=()=>{try{if(exists(file) && read(file).token===token)fs.unlinkSync(file);}
    finally{if(heldSealClaims.get(file)===held)heldSealClaims.delete(file);}};
  Object.defineProperty(release,'claim',{value:claim});
  return release;
}
const lock=lockExecutor;
function journal(ctx){return read(at(ctx.txRoot,'journal.json'));}
function save(ctx,j){atomic(at(ctx.txRoot,'journal.json'),{...j,revision:j.revision+1,updated_at:now()});}
function stagePath(ctx,s){return at(ctx.txRoot,'stages/'+s+'.json');}
function intentPath(ctx,s){return at(ctx.txRoot,'stages/'+s+'.intent.json');}
function recoveryAttemptPath(ctx){return at(ctx.txRoot,'operational-recovery/attempt.json');}
function recoveryResultPath(ctx){return at(ctx.txRoot,'operational-recovery/result.json');}
function recoveryGeneration(ctx) {
  const hub=g108HubAmendment(ctx);
  if(hub)return {generation:hub.generation,reference:hub.generationReference};
  if(!exists(recoveryAttemptPath(ctx)))return null;
  check(exists(recoveryResultPath(ctx)),'KRM_RECOVERY_ATTEMPT_UNRESOLVED_NO_RETRY');
  const result=read(recoveryResultPath(ctx)),attempt=verifyReference(ctx.root,result.attempt),g=verifyReference(ctx.root,result.generation);
  check(result.schema_version==='krm-operational-recovery-result-v1' &&
    result.attempt.path===reference(ctx.root,recoveryAttemptPath(ctx)).path &&
    result.generation.path===at(ctx.txRoot,'operational-recovery/generation.json').slice(ctx.root.length+1).replaceAll('\\','/') &&
    result.transaction_id===ctx.transactionId && result.lease_id===ctx.lease.lease_id &&
    sameHash(result.bundle_sha256,ctx.bundleHash) && result.fencing_generation===ctx.lease.fencing_generation &&
    attempt.schema_version==='krm-operational-recovery-attempt-v1' &&
    attempt.transaction_id===ctx.transactionId && attempt.lease_id===ctx.lease.lease_id &&
    attempt.fencing_generation===ctx.lease.fencing_generation && attempt.journal_revision===10 &&
    /^[a-f0-9-]{36}$/i.test(attempt.runtime_generation_id||'') &&
    equal(attempt.stages,journal(ctx).stages) &&
    g.schema_version==='krm-runtime-generation-v1' && g.runtime_generation_id===result.runtime_generation_id &&
    g.runtime_generation_id===attempt.runtime_generation_id &&
    g.transaction_id===ctx.transactionId && g.lease_id===ctx.lease.lease_id &&
    g.fencing_generation===ctx.lease.fencing_generation && sameHash(g.bundle_sha256,ctx.bundleHash) &&
    equal(g.original_native_stage,journal(ctx).stages.native) &&
    equal(g.stale_state,attempt.stale_state),'KRM_RUNTIME_GENERATION_INVALID');
  return {generation:g,reference:result.generation};
}
function failure(ctx,stage,error,actual=null) {
  writeNew(at(ctx.txRoot,'failures/'+now().replaceAll(':','-')+'-'+randomUUID()+'.json'),{
    transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,bundle_sha256:ctx.bundleHash,
    stage,result:'STOP_RECOVER',error:error.message,actual,rollback_contract:journal(ctx).rollback||null,
    recovery_decision:'RETAIN_LEASE_AND_DRIFT; VERIFY_DURABLE_RECEIPT_OR_EXPLICIT_RECOVERY',at:now()});
}
function fence(ctx){return ctx.bundle.predecessor?{fencing_generation:ctx.lease.fencing_generation,
  config_identity_sha256:ctx.bundle.config_identity_sha256}:{};}
function bind(ctx,value){const KRM=ctx.contract||historicalKrm;return {...value,transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,
  owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,...fence(ctx)};}
function verifyStageIdentity(ctx,s,r) {
  const KRM=ctx.contract||historicalKrm;
  check(r.result==='COMPLETE' && r.stage===s && r.transaction_id===ctx.transactionId &&
    r.lease_id===ctx.lease.lease_id && r.owner_task_id===KRM.owner && sameHash(r.bundle_sha256,ctx.bundleHash),
    'KRM_STAGE_RECEIPT_IDENTITY_CHANGED');
  if(ctx.bundle.predecessor)check(r.fencing_generation===ctx.lease.fencing_generation &&
    sameHash(r.config_identity_sha256,ctx.bundle.config_identity_sha256),'KRM_STAGE_FENCE_CHANGED');
}
async function authority(ctx,injected) {
  if(injected){check(ctx.testMode,'KRM_ADAPTER_INJECTION_TEST_ONLY');return injected(ctx);}
  check(!ctx.testMode,'KRM_ISOLATED_AUTHORITY_ADAPTER_REQUIRED');
  return (await import('./krm-authority-adapter.mjs')).createKrmAuthorityAdapter(ctx);
}
function context(root,transactionId,testMode,verification) {
  root=assertRoot(root,testMode);
  const txRoot=transactionPath(root,transactionId),j=read(at(txRoot,'journal.json'));
  const file=at(txRoot,'bundle/bundle.json'),opened=verifyBundle(file,j.bundle_sha256,root,testMode,undefined,verification),KRM=opened.contract||historicalKrm;
  check(j.transaction_id===transactionId && j.owner_task_id===KRM.owner,'KRM_JOURNAL_IDENTITY_INVALID');
  if(opened.bundle.predecessor)check(exists(at(txRoot,'handoff.complete.json')) && j.status!=='HANDOFF',
    'KRM_HANDOFF_INCOMPLETE');
  if(opened.bundle.predecessor) {
    const intent=verifyReference(root,j.handoff),complete=read(at(txRoot,'handoff.complete.json'));
    check(equal(complete.intent,j.handoff) && complete.transaction_id===transactionId &&
      complete.lease_id===j.lease.lease_id && sameHash(complete.bundle_sha256,j.bundle_sha256) &&
      complete.fencing_generation===j.lease.fencing_generation && equal(intent.next.lease,j.lease) &&
      sameHash(complete.config_identity_sha256,opened.bundle.config_identity_sha256),'KRM_HANDOFF_BINDING_CHANGED');
  }
  const ctx={root,txRoot,transactionId,testMode,bundleHash:j.bundle_sha256,...opened,lease:j.lease};
  if(testMode&&exists(at(txRoot,'isolated-authority-facts.json'))){
    const fixture=read(at(txRoot,'isolated-authority-facts.json')).g108;
    if(fixture){ctx.g108TestPins=fixture.pins;ctx.g108RecoveryTooling=fixture.tooling;ctx.g108TestAssets=fixture.assets;}
  }
  if(!testMode||exists(at(txRoot,'release-data.json'))){
    const d=validateCutover(read(at(txRoot,'release-data.json')));if(!testMode)ctx.executionAuthority=canonicalLiveAuthority(d);
    assertBundleRelease(d,opened.bundle,j.bundle_sha256,opened.manifest,opened.bundleRoot,opened.binding);
    check(d.release_id===transactionId&&d.owner_task_id===j.owner_task_id&&
      j.lease.release_manifest_digest===d.digest&&j.lease.executor_sha===d.cutover.executor_exact_sha,'V2_SEALED_IDENTITY_CHANGED');
    ctx.v2ReleaseData=d;
  }
  ctx.assertOwned=()=>own(ctx);
  ctx.assertReadOwned=()=>{
    const current=journal(ctx),state=read(at(root,STATE));
    if(current.status==='PREPARING') {
      check(equal(read(at(root,KRM_LEASE)),ctx.lease) &&
        (sameHash(hash(at(root,STATE)),ctx.bundle.baseline_sha256)||state.pending_krm_transaction===transactionId),
        'KRM_PREPARE_READ_NOT_OWNED');return;
    }
    if(exists(at(ctx.txRoot,'final-receipt.json')) && state.current_deploy_id===transactionId && state.production_drift==='CLOSED') {
      check(sameHash(hash(at(ctx.txRoot,'final-receipt.json')),state.last_deploy_receipt_sha256),'KRM_FINAL_READ_NOT_OWNED');
      if(exists(at(root,KRM_LEASE)))check(equal(read(at(root,KRM_LEASE)),ctx.lease),'KRM_FOREIGN_LEASE');
      else check(exists(at(ctx.txRoot,'lease-released.json')),'KRM_LEASE_MISSING_WITHOUT_RELEASE_RECEIPT');
      return;
    }
    own(ctx);
  };
  return ctx;
}
function verifyRollback(ctx) {
  const KRM=ctx.contract||historicalKrm;
  const rollback=verifyReference(ctx.root,journal(ctx).rollback);
  verifyKrmRollbackBackups(ctx.root,rollback,ctx.manifest,KRM);return rollback;
}
async function prepare(ctx,a) {
  const j=journal(ctx);if(j.status!=='PREPARING')return;
  const {root,bundle,txRoot}=ctx,l=read(at(root,KRM_LEASE));
  check(equal(l,ctx.lease),'KRM_PREPARE_LEASE_CHANGED');
  const state=read(at(root,STATE)),alreadyOpen=state.pending_krm_transaction===ctx.transactionId && state.production_drift==='OPEN';
  check(alreadyOpen || sameHash(hash(at(root,STATE)),bundle.baseline_sha256),'KRM_BASELINE_STATE_CHANGED');
  assertFiles(root,[...bundle.native,...bundle.files],'preimage_sha256');assertRuntime(await a.snapshot());
  for(let i=0;i<bundle.sql.length;i++)check((await a.inspectSql(i)).state==='BEFORE','KRM_SQL_PRECONDITION_CHANGED');
  const rollback=structuredClone(bundle.rollback);
  for(const row of [...rollback.native_preimages,...rollback.web_preimages.filter(r=>r.sha256!==null)]) {
    const backup=at(txRoot,'rollback/'+row.path);
    copyVerified(at(root,row.path),backup,row.sha256);row.backup_path=path.relative(root,backup).replaceAll('\\','/');
  }
  verifyKrmRollbackBackups(root,rollback,ctx.manifest);
  const backupFile=at(txRoot,'rollback.json');
  if(exists(backupFile))check(equal(read(backupFile),rollback),'KRM_ROLLBACK_CHANGED');else writeNew(backupFile,rollback);
  const pending=bind(ctx,{schema_version:'krm-successor-pending-v1',release:identities()});
  if(exists(at(root,KRM_PENDING)))check(equal(read(at(root,KRM_PENDING)),pending),'KRM_PENDING_CHANGED');
  else writeNew(at(root,KRM_PENDING),pending);
  if(!alreadyOpen)atomic(at(root,STATE),{...state,production_drift:'OPEN',drift_reason:'KRM_SUCCESSOR_PENDING',
    deployment_lease:'ACTIVE',pending_krm_transaction:ctx.transactionId});
  save(ctx,{...j,status:'READY',rollback:reference(root,backupFile)});ctx.assertOwned();
}

async function begin({root,transactionId,bundleFile,bundleSha256,testMode,afterDurable,v2ReleaseData},adapterFactory) {
  root=assertRoot(root,testMode);const txRoot=transactionPath(root,transactionId);
  const initFile=at(txRoot,'initialization.json'),existing=exists(initFile)?read(initFile):null;
  if(existing) {
    check(existing.transaction_id===transactionId && existing.owner_task_id===KRM.owner &&
      (!bundleSha256||sameHash(existing.bundle_sha256,bundleSha256)),'KRM_INITIALIZATION_IDENTITY_CHANGED');
    bundleSha256=existing.bundle_sha256;
    bundleFile=exists(at(txRoot,'bundle/bundle.json'))?at(txRoot,'bundle/bundle.json'):existing.bundle_file;
  } else check(!exists(txRoot),'KRM_INITIALIZATION_AMBIGUOUS_STOP_RECOVER');
  const opened=verifyBundle(bundleFile,bundleSha256,root,testMode,undefined,{forceFull:true}),{bundle}=opened;
  check(!bundle.predecessor,'KRM_ROLLOVER_ACTION_REQUIRED');
  check((existing||!exists(path.dirname(at(root,KRM_LEASE)))) && !exists(at(root,KRM_PENDING)) &&
    otherLocks.every(p=>!exists(at(root,'.local/ro-stack/'+p))),'KRM_ACTIVE_DEPLOYMENT_TRANSACTION');
  check(sameHash(hash(at(root,STATE)),bundle.baseline_sha256),'KRM_PREFLIGHT_STATE_STALE');
  assertFiles(root,[...bundle.native,...bundle.files],'preimage_sha256');
  const lease=existing?.lease || {schema_version:'krm-successor-lease-v1',lease_id:randomUUID(),transaction_id:transactionId,
    owner_task_id:KRM.owner,owner_window:KRM.owner,status:'ACTIVE',promotion_mode:KRM.mode,
    generation:'KRM_SUCCESSOR',bundle_sha256:bundleSha256,web_deploy_git_sha:bundle.release.web_sha,
    native_deploy_git_sha:bundle.release.native_sha,asset_git_sha:bundle.release.asset_sha,
    admission_manifest_sha256:bundle.manifest.sha256,manifest_digest:opened.manifest.manifest_digest,acquired_at:now(),
    ...(v2ReleaseData?releaseReceiptIdentity(v2ReleaseData):{})};
  const temporary={root,txRoot,transactionId,testMode,preflightOnly:true,bundleHash:bundleSha256,...opened,lease};
  temporary.assertOwned=()=>{throw Error('KRM_PREFLIGHT_IS_READ_ONLY');};
  temporary.assertReadOwned=()=>check(sameHash(hash(at(root,STATE)),bundle.baseline_sha256) &&
    (!exists(path.dirname(at(root,KRM_LEASE))) || (exists(at(root,KRM_LEASE)) && equal(read(at(root,KRM_LEASE)),lease))) &&
    !exists(at(root,KRM_PENDING)),'KRM_PREFLIGHT_CHANGED');
  const a=await authority(temporary,adapterFactory);
  assertRuntime(await a.snapshot());for(let i=0;i<bundle.sql.length;i++)check((await a.inspectSql(i)).state==='BEFORE','KRM_SQL_PREFLIGHT_STALE');
  if(!existing) {
    fs.mkdirSync(txRoot,{recursive:true});
    writeNew(initFile,{schema_version:'krm-initialization-v1',transaction_id:transactionId,owner_task_id:KRM.owner,
      bundle_file:path.resolve(bundleFile),bundle_sha256:bundleSha256,lease,expected_baseline_sha256:bundle.baseline_sha256,
      ...(v2ReleaseData?{release_data:v2ReleaseData}:{})});
  }
  const release=lock(temporary);
  try {
    if(afterDurable)await afterDurable('init-record',temporary);
    temporary.assertReadOwned();
    if(!exists(at(root,KRM_LEASE))) {
      const leaseDir=path.dirname(at(root,KRM_LEASE)),claim=at(txRoot,'lease-claim');
      check(!exists(leaseDir),'KRM_LEASE_DIRECTORY_AMBIGUOUS');
      if(!exists(at(claim,'lease.json')))writeNew(at(claim,'lease.json'),lease);
      check(equal(read(at(claim,'lease.json')),lease),'KRM_LEASE_CLAIM_CHANGED');
      // Retain interrupted publication fragments outside the global lease.
      // The published lease directory must contain exactly lease.json so its
      // eventual release cannot be blocked by non-authoritative temp files.
      for(const name of fs.readdirSync(claim))if(name!=='lease.json') {
        check(/^lease\.json\.[a-f0-9-]{36}\.partial$/.test(name),'KRM_LEASE_CLAIM_UNEXPECTED_FILE');
        const source=at(claim,name);check(fs.lstatSync(source).isFile(),'KRM_LEASE_CLAIM_INVALID_FRAGMENT');
        const dest=at(txRoot,'initialization-evidence/'+randomUUID()+'-'+name);
        fs.mkdirSync(path.dirname(dest),{recursive:true});fs.renameSync(source,dest);
      }
      // Windows directory rename atomically publishes the populated canonical
      // lease directory and fails if another owner already created that path.
      check(process.platform==='win32'||testMode,'KRM_WINDOWS_LEASE_REQUIRED');
      fs.renameSync(claim,leaseDir);
    }
    check(equal(read(at(root,KRM_LEASE)),lease),'KRM_INITIALIZATION_LEASE_NOT_OWNED');
    if(afterDurable)await afterDurable('lease-acquired',temporary);
    // Resume copies only incomplete immutable staging files, never source.
    for(const r of [bundle.preflight,bundle.manifest,bundle.baseline,...(bundle.native_build?[bundle.native_build]:[])])
      copyVerified(at(opened.bundleRoot,r.path),at(txRoot,'bundle/'+r.path),r.sha256);
    let index=0;
    for(const r of [...bundle.native,...bundle.sql,...bundle.files]) {
      copyVerified(at(opened.bundleRoot,r.source),at(txRoot,'bundle/'+r.source),r.sha256);
      if(afterDurable)await afterDurable('bundle-file:'+index++,temporary);
    }
    copyVerified(bundleFile,at(txRoot,'bundle/bundle.json'),bundleSha256);
    if(v2ReleaseData){const vf=at(txRoot,'release-data.json');if(exists(vf))check(equal(read(vf),v2ReleaseData),'V2_RELEASE_CHANGED');else writeNew(vf,v2ReleaseData);}
    if(afterDurable)await afterDurable('bundle-copied',temporary);
    writeNew(at(txRoot,'journal.json'),{schema_version:'krm-executor-journal-v1',transaction_id:transactionId,
      owner_task_id:KRM.owner,bundle_sha256:bundleSha256,lease,status:'PREPARING',revision:0,stages:{},created_at:now()});
    if(afterDurable)await afterDurable('initial-journal',temporary);
    return context(root,transactionId,testMode);
  } catch(error) {
    writeNew(at(txRoot,'failures/initialization-'+randomUUID()+'.json'),{transaction_id:transactionId,lease_id:lease.lease_id,
      error:error.message,stage:'INITIALIZATION',expected:'PINNED_BUNDLE_READY',actual:'INCOMPLETE',
      recovery_decision:'RESUME_IMMUTABLE_STAGING_UNDER_SAME_LEASE',at:now()});throw error;
  } finally {release();}
}

function adoption(ctx,s) {
  const p=ctx.bundle.predecessor,j=verifyReference(ctx.bundleRoot,p.journal);
  const actual={reused_from:{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,receipt:j.stages[s]}};
  if(s==='native') {
    const {attempt,result,generation}=predecessorNativeRecovery(ctx.bundle,ctx.bundleRoot);
    actual.recovery={attempt,result,generation};
  }
  return actual;
}

async function observe(ctx,a,s) {
  if(s.startsWith('sql-'))return a.inspectSql(Number(s.slice(4)));
  return {files:actualFiles(ctx.root,phaseRows(ctx.bundle,s)),runtime:await a.snapshot()};
}
async function verifyCompleted(ctx,a,s,r) {
  verifyStageIdentity(ctx,s,r);
  if(s==='web' && r.actual?.recovery_attempt){
    check(equal(r.actual.recovery_attempt,reference(ctx.root,webAttemptFile(ctx))),'KRM_WEB_RECOVERY_REFERENCE_CHANGED');
    verifyWebAttempt(ctx);
  }
  check(!!r.actual?.reused_from===adoptsStage(ctx.bundle,s),'KRM_STAGE_ADOPTION_MODE_CHANGED');
  const inherited=r.actual?.reused_from?verifyAdoption(ctx.bundle,ctx.bundleRoot,s,r.actual,ctx.contract||historicalKrm):null;
  if(s.startsWith('sql-')) {
    if(!r.actual.reused_from)check(r.actual.state==='AFTER' && (ctx.testMode ||
      sameHash(r.actual.evidence?.sha256,ctx.bundle.sql[Number(s.slice(4))].sha256)),'KRM_SQL_RECEIPT_INVALID');
    if(Number(s.slice(4))>=3 && !r.actual.reused_from)check(equal(r.actual.additive_sql_retention,krmAdditiveSqlRetention(ctx.contract||historicalKrm,Number(s.slice(4)))) &&
      r.actual.before?.state==='BEFORE' && r.actual.automatic_destructive_sql===false,'KRM_SCHEMA_RETAINED_RECEIPT_REQUIRED');
    check((await a.inspectSql(Number(s.slice(4)))).state==='AFTER','KRM_COMPLETED_SQL_DRIFT');
  }
  else if(s==='config') {
    assertFiles(ctx.root,g108HubAmendment(ctx)?.config||ctx.bundle.config);
    if(!r.actual.reused_from)check(sameHash(r.actual.config_identity_sha256,ctx.bundle.config_identity_sha256) &&
      equal(r.actual.files,ctx.bundle.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
      'KRM_CONFIG_RECEIPT_INVALID');
  }
  else if(s==='native'){
    assertFiles(ctx.root,ctx.bundle.native);
    if(r.actual?.reused_from) {
      const recovery=predecessorNativeRecovery(ctx.bundle,ctx.bundleRoot);
      assertAdoptedNativeCurrent(await a.snapshot(),recovery.value,ctx.root,ctx.bundle);
      return;
    }
    const generation=recoveryGeneration(ctx)?.generation;
    if(generation){
      const job=g108JobWebAmendment(ctx),effective=job?{...generation,runtime:{...generation.runtime,
        dashboard_pid:job.result.runtime_after.dashboard_pid}}:generation;
      assertGenerationCurrent(await a.snapshot(),effective,ctx.root,ctx.bundle);
    }
    await a.verifyNative(r.actual,generation);
  }
  else {
    if(s==='assets' && ctx.bundle.asset_delta) {
      verifyAdoption(ctx.bundle,ctx.bundleRoot,s,r.actual.adoption,ctx.contract||historicalKrm);assertFiles(ctx.root,ctx.bundle.asset_delta.adopted);
    }
    const job=s==='web'?g108JobWebAmendment(ctx):null;
    assertFiles(ctx.root,job?phaseRows({...ctx.bundle,files:job.files},s):phaseRows(ctx.bundle,s));
    if(!r.actual.reused_from)verifyPayloadReceipt(ctx,s,verifyReference(ctx.root,r.actual.receipt));
    const runtime=await a.snapshot();if(s==='assets'&&huntBootClaim(ctx)&&runtime.dashboard_pid===0)assertHuntBootRuntime(runtime,'native');else assertRuntime(runtime);
    if(s==='web' && inherited && !ctx.testMode) {
      check(inherited.web_ownership,'KRM_ADOPTED_WEB_OWNERSHIP_REQUIRED');
      verifyLiveDashboardOwnership(ctx,adoptedWebOwnershipReference(ctx.root,inherited.web_ownership),runtime);
    }
    if(job&&!ctx.testMode)verifyLiveDashboardOwnership(ctx,job.payload.job_independence,runtime);
    if(s==='web' && ctx.webRecoveryTooling && !ctx.testMode){
      const payload=verifyReference(ctx.root,r.actual.receipt);verifyLiveDashboardOwnership(ctx,payload.job_independence,runtime);
    }
  }
}
function verifyPayloadReceipt(ctx,s,p) {
  const KRM=ctx.contract||historicalKrm;
  if(s==='web')verifyStartOwnership(ctx,p.job_independence,'dashboard',p.runtime_after);
  if(s==='assets'&&isG108AssetsContinuation(ctx)){
    check(p.job_independence?.path===path.relative(ctx.root,at(ctx.txRoot,'payload/assets/dashboard-start-ownership.json')).replaceAll('\\','/'),'KRM_G108_ASSETS_CALLER_PATH');
    const owner=verifyReference(ctx.root,p.job_independence);
    check(owner.schema_version==='krm-dashboard-caller-ownership-v2'&&owner.role==='dashboard'&&owner.transaction_id===ctx.transactionId&&
      owner.lease_id===ctx.lease.lease_id&&owner.fencing_generation===ctx.lease.fencing_generation&&sameHash(owner.bundle_sha256,ctx.bundleHash),'KRM_G108_ASSETS_CALLER_BINDING');
    // Assets precede Web: this caller ran the exact old service, not the candidate service.
    const service=ctx.bundle.files.find(f=>f.path===G108_DASHBOARD_RECOVERY.service.path);
    check(sameHash(service?.preimage_sha256,G108_DASHBOARD_RECOVERY.service.sha256),'KRM_G108_ASSETS_SERVICE_CHANGED');
    verifyDashboardCallerProof({...ctx,bundle:{...ctx.bundle,files:ctx.bundle.files.map(f=>f===service?{...f,sha256:service.preimage_sha256}:f)}},owner,p.runtime_after);
  }
  const rows=ctx.g108JobWebCorrection?[G108_JOB_WEB.row]:phaseRows(ctx.bundle,s);
  check(p.schema_version==='krm-payload-receipt-v1' && p.result==='COMPLETE' && p.phase===s &&
    p.transaction_id===ctx.transactionId && p.lease_id===ctx.lease.lease_id &&
    p.owner_task_id===KRM.owner && sameHash(p.bundle_sha256,ctx.bundleHash) && p.files?.length===rows.length &&
    new Set(p.files.map(x=>x.path)).size===rows.length && rows.every(r=>p.files.some(x=>x.path===r.path &&
      (r.sha256===null?x.sha256===null:sameHash(x.sha256,r.sha256)) && (r.preimage_sha256===null?x.preimage_sha256===null:sameHash(x.preimage_sha256,r.preimage_sha256)))),
    'KRM_PAYLOAD_RECEIPT_INVALID');
  if(ctx.bundle.predecessor)check(p.fencing_generation===ctx.lease.fencing_generation &&
    sameHash(p.config_identity_sha256,ctx.bundle.config_identity_sha256),'KRM_PAYLOAD_RECEIPT_FENCE_CHANGED');
  for(const r of p.files)if(r.preimage_sha256!==null)
    check(r.backup_path && sameHash(hash(at(ctx.root,r.backup_path)),r.preimage_sha256),'KRM_PAYLOAD_BACKUP_CHANGED');
}
function runPayload(ctx,s,webRecovery=false,reverse=false) {
  const KRM=ctx.contract||historicalKrm;
  const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(here,'deploy-dashboard-manifest.ps1'),
    '-Deploy','-KrmPhase',s,'-KrmTransaction',ctx.transactionId,'-ProductionRoot',ctx.root,'-OwnerTaskId',KRM.owner];
  // Preserve the actual 30-minute outer timeout; reserve one minute for return
  // and durable failure handling outside the bounded payload child.
  args.push('-PayloadBudgetMilliseconds','1740000');
  if(webRecovery||ctx.g108JobWebCorrection)args.push('-KrmWebRecovery');
  if(reverse){args.splice(args.indexOf('-Deploy'),1,'-Rollback');}
  if(ctx.testMode)args.push('-TestMode');
  // File handles avoid waiting for inherited pipe EOF from the service child.
  // Exit status plus the canonical durable receipt remain mandatory.
  const relative=reverse?'abort/payload':(ctx.g108JobWebCorrection?G108_JOB_WEB.directory+'/':webRecovery?WEB_RECOVERY_DIR+'/':'')+'payload/'+s;
  const logs=at(ctx.txRoot,relative);fs.mkdirSync(logs,{recursive:true});
  const out=fs.openSync(at(logs,'executor.stdout.log'),'wx'),err=fs.openSync(at(logs,'executor.stderr.log'),'wx');
  let r;try {r=spawnSync('powershell.exe',args,{stdio:['ignore',out,err],windowsHide:true,
    env:isG108AssetsContinuation(ctx)?g108DashboardEnvironment():windowsPowerShellEnv(),timeout:1800000});} finally {fs.fsyncSync(out);fs.fsyncSync(err);fs.closeSync(out);fs.closeSync(err);}
  check(r.status===0 && !r.error,'KRM_PAYLOAD_EXECUTOR_FAILED');
  const receipt=at(ctx.txRoot,relative+'/deploy-receipt.json');
  if(reverse){const r=read(receipt);check(r.result==='RESTORED'&&r.transaction_id===ctx.transactionId&&r.owner_task_id===KRM.owner&&
    r.lease_id===ctx.lease.lease_id&&r.fencing_generation===ctx.lease.fencing_generation&&sameHash(r.bundle_sha256,ctx.bundleHash)&&
    equal(r.files,ctx.restorePayload),'KRM_ABORT_PAYLOAD_RECEIPT');assertFiles(ctx.root,ctx.restorePayload);}
  else verifyPayloadReceipt(ctx,s,read(receipt));return {receipt:reference(ctx.root,receipt)};
}

export function verifyG108JobSource() {
  const p=G108_JOB_WEB,git=(...args)=>{
    const r=spawnSync('git',args,{cwd:p.source_root,windowsHide:true,encoding:'utf8',timeout:30000});
    check(r.status===0&&!r.error,'KRM_G108_JOB_SOURCE_GIT');return r.stdout.trim();
  };
  check(git('status','--porcelain=v1','--untracked-files=all')===''&&git('rev-parse','HEAD')===p.web_sha&&
    git('rev-parse','HEAD^')===p.web_parent&&git('symbolic-ref','HEAD')===p.web_ref&&
    git('remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git'&&
    git('ls-remote','--refs','origin',p.web_ref)===p.web_sha+'\t'+p.web_ref&&
    equal(git('diff','--name-only',p.web_parent,p.web_sha).split(/\r?\n/).sort(),
      ['ops/ro-stack/dashboard.mjs','scripts/test-job-change-service.mjs']),'KRM_G108_JOB_SOURCE_SCOPE');
  const source=at(p.source_root,p.row.path);
  check(sameHash(hash(source),p.row.sha256)&&fs.statSync(source).size===p.row.size,'KRM_G108_JOB_SOURCE_BYTES');return source;
}
function jobWebIntent(ctx,live,claim,{unclaimed=false}={}) {
  const p=G108_JOB_WEB,h=assertG108HubCorrectionIdentity(ctx),dir=at(ctx.txRoot,p.directory),j=journal(ctx);
  ctx.assertOwned();check(j.status==='APPLIED'&&j.revision===10&&sameHash(hash(at(ctx.txRoot,'journal.json')),h.journal_sha256)&&
    !exists(at(dir,'failure.json'))&&!exists(at(dir,'result.json'))&&!exists(at(ctx.txRoot,'final-receipt.json')),'KRM_G108_JOB_ATTEMPT_USED');
  const intent=read(at(dir,'intent.json'));
  check(equal(intent.source_authority,live)&&equal(live.g108_amendment?.amendment?.job_web,p)&&equal(intent.executor_claim,claim)&&
    equal(verifyReference(ctx.root,intent.manifest),g108JobWebManifest())&&sameHash(intent.hub_result?.sha256,p.hub_result_sha256)&&
    equal(intent.hub_result,g108HubAmendment(ctx)?.reference)&&equal(intent.original_web_stage,j.stages.web),
    'KRM_G108_JOB_INTENT_CHANGED');
  check(claim.transaction_id===ctx.transactionId&&Number.isSafeInteger(claim.pid),'KRM_G108_JOB_OWNER');
  try{process.kill(claim.pid,0);}catch{throw Error('KRM_G108_JOB_OWNER_NOT_ACTIVE');}
  if(unclaimed)check(!exists(at(dir,'payload-claim.json'))&&!exists(at(dir,'payload/web/deploy-intent.json')),'KRM_G108_JOB_ALREADY_CLAIMED');
  return intent;
}
export async function correctG108JobWeb(ctx,a,{admissionFile,admissionSha256}) {
  const p=G108_JOB_WEB,h=assertG108HubCorrectionIdentity(ctx),dir=at(ctx.txRoot,p.directory),j=journal(ctx);
  ctx.assertOwned();check(!exists(dir)&&!exists(at(ctx.txRoot,'final-receipt.json'))&&j.status==='APPLIED'&&j.revision===10&&
    sameHash(hash(at(ctx.txRoot,'journal.json')),h.journal_sha256),'KRM_G108_JOB_ATTEMPT_USED');
  check(admissionFile&&sameHash(hash(admissionFile),admissionSha256)&&equal(read(admissionFile),g108JobWebManifest()),'KRM_G108_JOB_MANIFEST');
  const hub=g108HubAmendment(ctx);check(sameHash(hub?.reference.sha256,p.hub_result_sha256),'KRM_G108_JOB_HUB_RESULT');
  const live=canonicalLiveAuthority(read(at(ctx.txRoot,'release-data.json')));
  check(equal(live.g108_amendment?.amendment?.job_web,p),'KRM_G108_JOB_AUTHORITY');
  verifyG108JobSource();assertFiles(ctx.root,[p.row],'preimage_sha256');
  for(const [stage,sha]of Object.entries(h.stages))check(sameHash(j.stages[stage]?.sha256,sha)&&
    sameHash(hash(at(ctx.root,j.stages[stage].path)),sha),'KRM_G108_JOB_HISTORY');
  const before=validateG108JobWebRuntime(await a.snapshot(),{before:true});
  const original=verifyReference(ctx.root,verifyReference(ctx.root,j.stages.web).actual.receipt);
  verifyStartOwnership(ctx,original.job_independence,'dashboard',original.runtime_after);
  verifyLiveDashboardOwnership(ctx,original.job_independence,before);
  const owner=verifyReference(ctx.root,original.job_independence),state=owner.dashboard_state;
  check(state?.path==='.local/ro-stack/dashboard/state.json'&&verifyReference(ctx.root,state).pid===before.dashboard_pid,'KRM_G108_JOB_DASHBOARD_STATE');
  const manifest=at(dir,'manifest.json');copyVerified(admissionFile,manifest,admissionSha256);
  const intent=bind(ctx,{schema_version:p.schema_version,manifest:reference(ctx.root,manifest),hub_result:hub.reference,
    original_web_stage:j.stages.web,source_authority:live,executor_claim:read(at(ctx.txRoot,'executor.lock.json')),runtime_before:before,
    dashboard:{transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,
      bundle_sha256:ctx.bundleHash,phase:'web',identity:owner.services.dashboard,state,
      refs:[j.stages.web,original.job_independence,state],watchdog_prior_intent:'UNKNOWN',watchdog_desired_enabled:false}});
  writeNew(at(dir,'intent.json'),intent);
  try{
    const applied=runPayload({...ctx,g108JobWebCorrection:true},'web');
    const after=validateG108JobWebRuntime(await a.snapshot());await a.recoveryProbe({fullHealth:true});ctx.assertOwned();
    const fresh=validateG108JobWebRuntime(await a.snapshot());
    check(after.dashboard_pid===fresh.dashboard_pid,'KRM_G108_JOB_DASHBOARD_CHANGED');
    const payload=verifyReference(ctx.root,applied.receipt);verifyLiveDashboardOwnership(ctx,payload.job_independence,fresh);
    assertFiles(ctx.root,[p.row]);
    writeNew(at(dir,'result.json'),bind(ctx,{schema_version:p.schema_version,result:'COMPLETE',web_sha:p.web_sha,
      manifest:intent.manifest,intent:reference(ctx.root,at(dir,'intent.json')),receipt:applied.receipt,runtime_after:fresh,
      health_confirmed:true,native_lifecycle_actions:0,sql_mutations:0,completed_at:now()}));
    g108JobWebAmendment(ctx);return {result:'G108_JOB_WEB_CORRECTED',receipt:reference(ctx.root,at(dir,'result.json')),product_promoted:false};
  }catch(e){writeNew(at(dir,'failure.json'),bind(ctx,{result:'STOP_RECOVER',error:e.message,no_blind_retry:true,at:now()}));throw e;}
}

async function reconcileG108Hub(ctx,a,j) {
  const p=G108_HUB_CORRECTION,dir=at(ctx.txRoot,p.directory);ctx.assertOwned();
  check(['result.json','generation.json','reconciliation.json'].every(f=>!exists(at(dir,f)))&&
    !exists(at(ctx.txRoot,'final-receipt.json')),'KRM_G108_HUB_ATTEMPT_USED');
  const intent=verifyG108ReconciliationEvidence(ctx),live=canonicalLiveAuthority(read(at(ctx.txRoot,'release-data.json')));
  check(equal(live.g108_amendment?.amendment?.reconciliation,G108_HUB_RECONCILIATION),'KRM_G108_RECONCILIATION_AUTHORITY');
  for(const [s,h]of Object.entries(p.stages))check(sameHash(j.stages[s]?.sha256,h),'KRM_G108_HUB_STAGE_CHANGED');
  check(equal(j.stages,intent.stages),'KRM_G108_HUB_HISTORY_CHANGED');
  for(const s of stagesFor(ctx.bundle))verifyStageIdentity(ctx,s,verifyReference(ctx.root,j.stages[s]));
  verifyRollback(ctx);
  const config=g108HubEffectiveConfig(ctx.bundle,p.rows),identity=krmDigest(JSON.stringify(config));
  assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.files,...config]);
  const after=validateG108ReconciliationRuntime(await a.snapshot());
  await a.recoveryProbe({fullHealth:true});ctx.assertOwned();
  const fresh=validateG108ReconciliationRuntime(await a.snapshot());
  const ownership=reference(ctx.root,at(dir,'native-start-ownership.json'));
  verifyStartOwnership({...ctx,g108HubCorrection:{intent,effective_config_identity:identity}},ownership,'native',fresh);
  verifyG108ReconciliationEvidence(ctx);assertFiles(ctx.root,[...ctx.bundle.native,...config]);
  const generation=bind(ctx,{schema_version:'krm-runtime-generation-v1',runtime_generation_id:randomUUID(),
    original_native_stage:j.stages.native,effective_config_identity:identity,job_independence:ownership,runtime:fresh,
    services:Object.fromEntries(['login','char','map'].map(n=>[n,{pid:fresh.pids[n],start_time:fresh.processes[n].started_at,
      exe_path:fresh.processes[n].executable_path,exe_hash:ctx.bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe')).sha256,
      config_identity:ctx.bundle.config_identity_sha256}]))});
  ctx.assertOwned();writeNew(at(dir,'reconciliation.json'),bind(ctx,{profile:G108_HUB_RECONCILIATION,
    result:'RECONCILED_SAME_GENERATION',source_authority:live,runtime:fresh,health_confirmed:true,
    lifecycle_actions:0,config_writes:0,observed_at:now()}));
  writeNew(at(dir,'generation.json'),generation);
  writeNew(at(dir,'result.json'),bind(ctx,{schema_version:p.schema_version,result:'COMPLETE',rows:p.rows,
    risk_acceptance:intent.risk_acceptance,persistence_status:'UNPROVEN',
    intent:reference(ctx.root,at(dir,'intent.json')),generation:reference(ctx.root,at(dir,'generation.json')),
    saved:reference(ctx.root,at(dir,'saved.json')),reconciliation:reference(ctx.root,at(dir,'reconciliation.json')),
    effective_config_identity:identity,completed_at:now()}));
  g108HubAmendment(ctx);return {result:'G108_HUB_CONFIG_RECONCILED',receipt:reference(ctx.root,at(dir,'result.json')),product_promoted:false};
}
async function correctG108Hub(ctx,a,{admissionFile,admissionSha256}) {
  const p=assertG108HubCorrectionIdentity(ctx),dir=at(ctx.txRoot,p.directory),j=journal(ctx);
  ctx.assertOwned();check(j.status==='APPLIED'&&j.revision===10&&sameHash(hash(at(ctx.txRoot,'journal.json')),p.journal_sha256),
    'KRM_G108_HUB_JOURNAL');
  if(exists(dir))return reconcileG108Hub(ctx,a,j);
  check(!exists(dir)&&!exists(at(ctx.txRoot,'final-receipt.json')),'KRM_G108_HUB_ATTEMPT_USED');
  for(const [s,h] of Object.entries(p.stages))check(sameHash(j.stages[s]?.sha256,h),'KRM_G108_HUB_STAGE_CHANGED');
  for(const s of stagesFor(ctx.bundle))await verifyCompleted(ctx,a,s,verifyReference(ctx.root,j.stages[s]));
  verifyRollback(ctx);assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.config]);
  check(admissionFile&&sameHash(hash(admissionFile),admissionSha256),'KRM_G108_HUB_INPUT_HASH');
  const plan=read(admissionFile);
  check(plan.schema_version==='g108-hub-config-source-v1'&&plan.native_sha===p.native_sha&&
    plan.transaction_id===p.transaction_id&&plan.lease_id===p.lease_id&&plan.fencing_generation===p.fence&&
    plan.rows?.length===2&&plan.rows.every((r,i)=>r.path===p.rows[i].path&&sameHash(r.sha256,p.rows[i].after)&&
      sameHash(r.preimage_sha256,p.rows[i].before)&&r.bytes_length===p.rows[i].size), 'KRM_G108_HUB_INPUT_ROWS');
  const live=canonicalLiveAuthority(read(at(ctx.txRoot,'release-data.json')));
  check(live.g108_amendment?.amendment?.schema_version===p.schema_version,'KRM_G108_HUB_EXECUTION_AUTHORITY');
  check(equal(live.g108_amendment.amendment.risk_acceptance,G108_HUB_RISK_ACCEPTANCE),'KRM_G108_HUB_RISK_AUTHORIZATION');
  const before=assertRuntime(await a.snapshot());await a.recoveryProbe({fullHealth:true});ctx.assertOwned();
  fs.mkdirSync(dir);fs.mkdirSync(at(dir,'before'));fs.mkdirSync(at(dir,'after'));
  copyVerified(at(ctx.txRoot,'journal.json'),at(dir,'applied-journal.json'),p.journal_sha256);
  for(const [i,row] of p.rows.entries()){
    copyVerified(at(ctx.root,row.path),at(dir,'before/'+i),row.before);
    copyVerified(at(path.dirname(admissionFile),plan.rows[i].payload),at(dir,'after/'+i),row.after);
    check(fs.statSync(at(dir,'after/'+i)).size===row.size,'KRM_G108_HUB_PAYLOAD_SIZE');
  }
  const intent=bind(ctx,{schema_version:p.schema_version,rows:p.rows,native_sha:p.native_sha,
    risk_acceptance:live.g108_amendment.amendment.risk_acceptance,
    journal:reference(ctx.root,at(dir,'applied-journal.json')),stages:j.stages,source_authority:live,
    native_files:ctx.bundle.native.map(({path,sha256})=>({path,sha256})),runtime_before:before,
    max_sequences:1,executor_claim:read(at(ctx.txRoot,'executor.lock.json')),created_at:now()});
  writeNew(at(dir,'intent.json'),intent);
  try {
    const saved=await a.hubStopAndSave();ctx.assertOwned();
    validateG108QualifiedShutdown(saved,intent.risk_acceptance);
    writeNew(at(dir,'saved.json'),saved);
    assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.config]);
    for(const [i,row] of p.rows.entries()){
      ctx.assertOwned();const target=at(ctx.root,row.path),temp=target+'.g108-hub-v1.tmp';
      check(!exists(temp)&&sameHash(hash(target),row.before),'KRM_G108_HUB_PREIMAGE_CHANGED');
      copyVerified(at(dir,'after/'+i),temp,row.after);fs.renameSync(temp,target);
      writeNew(at(dir,'file-'+i+'.json'),{path:row.path,sha256:hash(target),applied_at:now()});
    }
    const config=g108HubEffectiveConfig(ctx.bundle,p.rows),identity=krmDigest(JSON.stringify(config));
    assertFiles(ctx.root,config);ctx.assertOwned();const after=assertRuntime(await a.hubStart());
    check(after.database_pid===before.database_pid&&after.dashboard_pid===before.dashboard_pid&&
      ['login','char','map'].every(n=>after.processes[n].started_at!==before.processes[n].started_at),
      'KRM_G108_HUB_GENERATION_CHANGED');
    await a.recoveryProbe({fullHealth:true});assertFiles(ctx.root,[...ctx.bundle.native,...config]);
    const ownership=reference(ctx.root,at(dir,'native-start-ownership.json'));
    verifyStartOwnership({...ctx,g108HubCorrection:{intent,effective_config_identity:identity}},ownership,'native',after);
    const generation=bind(ctx,{schema_version:'krm-runtime-generation-v1',runtime_generation_id:randomUUID(),
      original_native_stage:j.stages.native,effective_config_identity:identity,job_independence:ownership,runtime:after,
      services:Object.fromEntries(['login','char','map'].map(n=>[n,{pid:after.pids[n],start_time:after.processes[n].started_at,
        exe_path:after.processes[n].executable_path,exe_hash:ctx.bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe')).sha256,
        config_identity:ctx.bundle.config_identity_sha256}]))});
    writeNew(at(dir,'generation.json'),generation);
    writeNew(at(dir,'result.json'),bind(ctx,{schema_version:p.schema_version,result:'COMPLETE',rows:p.rows,
      risk_acceptance:intent.risk_acceptance,persistence_status:'UNPROVEN',
      intent:reference(ctx.root,at(dir,'intent.json')),generation:reference(ctx.root,at(dir,'generation.json')),
      saved:reference(ctx.root,at(dir,'saved.json')),effective_config_identity:identity,completed_at:now()}));
    g108HubAmendment(ctx);return {result:'G108_HUB_CONFIG_CORRECTED',receipt:reference(ctx.root,at(dir,'result.json')),product_promoted:false};
  }catch(error){
    writeNew(at(dir,'failure.json'),{result:'STOP_RECOVER',error:error.message,at:now(),
      policy:'RETAIN_EXACT_TWO_BACKUPS_AND_PROGRESS; NO_BLIND_START_OR_REPLAY'});throw error;
  }
}
async function recoverOperationalRuntime(ctx,a,afterDurable) {
  check(ctx.testMode || ctx.transactionId===RECOVERY_TRANSACTION && ctx.bundleHash.toUpperCase()===RECOVERY_BUNDLE,
    'KRM_RECOVERY_TRANSACTION_NOT_AUTHORIZED');
  ctx.assertOwned();const j=journal(ctx);
  check(j.status==='APPLIED' && j.revision===10 && stagesFor(ctx.bundle).every(s=>j.stages[s]),
    'KRM_RECOVERY_APPLIED_REVISION_REQUIRED');
  for(const s of stagesFor(ctx.bundle))verifyStageIdentity(ctx,s,verifyReference(ctx.root,j.stages[s]));
  verifyRollback(ctx);assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.files,...(ctx.bundle.config||[])]);
  const existing=recoveryGeneration(ctx);
  if(existing) {
    const current=assertGenerationCurrent(await a.snapshot(),existing.generation,ctx.root,ctx.bundle);
    await a.recoveryProbe({fullHealth:true});
    return {result:'ALREADY_RECOVERED',transaction_id:ctx.transactionId,
      runtime_generation_id:existing.generation.runtime_generation_id,runtime:current,mutated:false};
  }
  check(!exists(recoveryAttemptPath(ctx)),'KRM_RECOVERY_ATTEMPT_EXISTS_NO_RETRY');
  check(!exists(at(ctx.txRoot,'final-receipt.json')),'KRM_RECOVERY_AFTER_FINALIZE_FORBIDDEN');
  const before=assertRecoveryVacant(await a.snapshot());await a.recoveryProbe();ctx.assertOwned();
  const stale=at(ctx.root,'.local/ro-stack/state.json');let staleRef=null;
  if(exists(stale)) {
    const archived=at(ctx.txRoot,'operational-recovery/stale-state.json');
    copyVerified(stale,archived,hash(stale));staleRef=reference(ctx.root,archived);
    check(sameHash(hash(stale),staleRef.sha256),'KRM_RECOVERY_STALE_STATE_CHANGED');
  }
  assertRecoveryVacant(await a.snapshot());ctx.assertOwned();
  const executorClaim=read(at(ctx.txRoot,'executor.lock.json'));
  check(executorClaim.pid===process.pid && executorClaim.transaction_id===ctx.transactionId,
    'KRM_RECOVERY_EXECUTOR_CLAIM_CHANGED');
  const attempt=bind(ctx,{schema_version:'krm-operational-recovery-attempt-v1',journal_revision:j.revision,
    stages:structuredClone(j.stages),stale_state:staleRef,pre_runtime:before,
    executor_claim:{pid:executorClaim.pid,token:executorClaim.token},
    runtime_generation_id:randomUUID(),
    reserved_at:now(),max_sequences:1,launcher:'SEALED_PRODUCTION_RO_STACK_RESTART'});
  writeNew(recoveryAttemptPath(ctx),attempt);
  if(afterDurable)await afterDurable('recovery-attempt',ctx);
  try {
    ctx.assertOwned();await a.recoverRuntime();
    let after;
    for(let i=0;i<30;i++) {
      after=await a.snapshot();
      check(['login','char','map'].every(n=>after.counts?.[n]===1 &&
        after.native_port_owners?.[n]?.length===1 && after.native_port_owners[n][0]===after.pids?.[n]),
        'KRM_RECOVERY_PARTIAL_OR_COLLIDING_RUNTIME');
      if(after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES')break;
      if(i<29)await new Promise(resolve=>setTimeout(resolve,1000));
    }
    assertRecoveryLive(after,ctx.root,ctx.bundle);
    check(after.database_pid===before.database_pid && after.dashboard_pid===before.dashboard_pid,
      'KRM_RECOVERY_DEPENDENCY_CHANGED');
    check(['login','char','map'].every(n=>after.pids[n]!==before.pids?.[n]),'KRM_RECOVERY_OLD_PID_REUSED');
    await a.recoveryProbe({fullHealth:true});ctx.assertOwned();
    assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.files,...(ctx.bundle.config||[])]);
    const services=Object.fromEntries(['login','char','map'].map(n=>{
      const p=after.processes[n],row=ctx.bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
      return [n,{pid:p.pid,start_time:p.started_at,exe_path:p.executable_path,
        exe_hash:row.sha256,config_identity:ctx.bundle.config_identity_sha256}];
    }));
    const generation=bind(ctx,{schema_version:'krm-runtime-generation-v1',runtime_generation_id:attempt.runtime_generation_id,
      timestamp:now(),original_native_stage:j.stages.native,stale_state:staleRef,services,runtime:after});
    const generationFile=at(ctx.txRoot,'operational-recovery/generation.json');writeNew(generationFile,generation);
    if(afterDurable)await afterDurable('recovery-generation',ctx);
    writeNew(recoveryResultPath(ctx),bind(ctx,{schema_version:'krm-operational-recovery-result-v1',
      attempt:reference(ctx.root,recoveryAttemptPath(ctx)),generation:reference(ctx.root,generationFile),
      runtime_generation_id:generation.runtime_generation_id,completed_at:now()}));
    return {result:'RECOVERED',transaction_id:ctx.transactionId,
      runtime_generation_id:generation.runtime_generation_id,runtime:after,mutated:true};
  } catch(error) {
    const logRoot=at(ctx.txRoot,'native-lifecycle-logs');
    const logs=exists(logRoot)?fs.readdirSync(logRoot).filter(x=>x.includes('recover')).map(x=>reference(ctx.root,path.join(logRoot,x))):[];
    const output=logs.filter(x=>x.path.endsWith('.out.log')).map(x=>fs.readFileSync(at(ctx.root,x.path),'utf8')).join('\n');
    let partial=null;try{partial=await a.snapshot();}catch{}
    if(!exists(at(ctx.txRoot,'operational-recovery/failure.json')))
      writeNew(at(ctx.txRoot,'operational-recovery/failure.json'),bind(ctx,{schema_version:'krm-operational-recovery-failure-v1',
        attempt:reference(ctx.root,recoveryAttemptPath(ctx)),error:error.message,
        exit_code:output.match(/KRM_RECOVERY_LAUNCH_EXIT_CODE=(\d+)/)?.[1]===undefined?null:
          Number(output.match(/KRM_RECOVERY_LAUNCH_EXIT_CODE=(\d+)/)[1]),
        launcher_stdout:output.match(/KRM_RECOVERY_LAUNCH_STDOUT=([^\r\n]+)/)?.[1]||null,
        launcher_stderr:output.match(/KRM_RECOVERY_LAUNCH_STDERR=([^\r\n]+)/)?.[1]||null,
        logs,partial_generation:{runtime_generation_id:attempt.runtime_generation_id,
          result:'PARTIAL_UNVERIFIED',observed_at:now(),runtime:partial},
        partial_runtime:partial,failed_at:now(),retry_permitted:false}));
    throw error;
  }
}


function assertWebRecoveryAuthorized(ctx) {
  check(ctx.testMode || ctx.transactionId===WEB_RECOVERY_TRANSACTION &&
    sameHash(ctx.bundleHash,WEB_RECOVERY_BUNDLE) && !!ctx.webRecoveryTooling,'KRM_WEB_RECOVERY_NOT_AUTHORIZED');
}
function webAttemptFile(ctx){return at(ctx.txRoot,WEB_RECOVERY_DIR+'/attempt.json');}
function verifyWebAttempt(ctx) {
  assertWebRecoveryAuthorized(ctx);
  const attempt=read(webAttemptFile(ctx)),j=journal(ctx);
  check(attempt.schema_version==='krm-web-recovery-attempt-v1' && attempt.max_attempts===1 &&
    attempt.transaction_id===ctx.transactionId && attempt.lease_id===ctx.lease.lease_id &&
    attempt.fencing_generation===ctx.lease.fencing_generation && sameHash(attempt.bundle_sha256,ctx.bundleHash) &&
    equal(attempt.tooling,ctx.webRecoveryTooling||null),'KRM_WEB_RECOVERY_ATTEMPT_CHANGED');
  for(const [stage,ref] of Object.entries(attempt.history.stages)) {
    check(equal(j.stages[stage],ref),'KRM_WEB_RECOVERY_PRIOR_STAGE_CHANGED');verifyReference(ctx.root,ref);
  }
  check(Object.keys(attempt.history.stages).length===7,'KRM_WEB_RECOVERY_HISTORY_INCOMPLETE');
  for(const ref of attempt.history.originals)verifyReference(ctx.root,ref);
  const admitted=verifyReference(ctx.root,attempt.admission);
  check(admitted.schema_version==='krm-web-recovery-admission-v1' && admitted.eligible===true &&
    admitted.production_mutated===false && equal(admitted.history,attempt.history) &&
    admitted.transaction_id===ctx.transactionId && sameHash(admitted.bundle_sha256,ctx.bundleHash) &&
    equal(admitted.tooling,attempt.tooling),'KRM_WEB_RECOVERY_ADMISSION_CHANGED');
  return attempt;
}
function verifyWebProofEvidence(ctx,file,sha256) {
  if(ctx.testMode)return null;
  check(file && sameHash(hash(file),sha256),'KRM_WEB_RECOVERY_TEST_EVIDENCE_REQUIRED');
  const evidence=read(file);
  check(evidence.schema_version==='krm-web-recovery-tests-v1' && evidence.pass===true &&
    evidence.tooling_sha===ctx.webRecoveryTooling.git_sha,'KRM_WEB_RECOVERY_TEST_IDENTITY');
  const proof=verifyReference(path.dirname(file),evidence.isolated_proof);
  const helper=ctx.webRecoveryTooling.files.find(r=>r.path==='ops/ro-stack/dashboard-caller-job.ps1');
  check(proof.pass===true && proof.production_touched===false && sameHash(proof.helper_sha256,helper?.sha256) &&
    sameHash(proof.service_sha256,ctx.bundle.files.find(r=>r.path==='ops/ro-stack/dashboard-service.ps1')?.sha256) &&
    proof.checks?.length>=57 && proof.checks.every(r=>r.pass===true),'KRM_WEB_RECOVERY_ISOLATED_PROOF_FAILED');
  for(const name of ['initial_exact_caller_job_exclusion','after_child_exact_caller_job_exclusion',
    'same_node_survives_caller_termination','known_caller_child_rejected','unknown_membership_rejected',
    'duplicate_start_single_instance','canonical_stop_pass','restart_new_process_identity','failure_cleanup_exact_identity'])
    check(proof.checks.some(r=>r.name===name && r.pass===true),'KRM_WEB_RECOVERY_ISOLATED_PROOF_MISSING:'+name);
  const regression=verifyReference(path.dirname(file),evidence.regressions);
  check(regression.pass===true && regression.tooling_sha===ctx.webRecoveryTooling.git_sha &&
    regression.suites?.length>0 && regression.suites.every(r=>r.exit_code===0 && r.tests>0),
    'KRM_WEB_RECOVERY_REGRESSIONS_FAILED');
  return {path:path.resolve(file),sha256:hash(file),value:evidence};
}
async function webRecoveryReadiness(ctx,a) {
  assertWebRecoveryAuthorized(ctx);ctx.assertOwned();
  const history=inspectWebRecoveryHistory(ctx,journal(ctx));
  verifyRollback(ctx);
  for(const [stage,ref] of Object.entries(history.stages))await verifyCompleted(ctx,a,stage,verifyReference(ctx.root,ref));
  const runtime=await a.snapshot();assertRuntime(runtime);
  if(!ctx.testMode)await a.recoveryProbe({fullHealth:true});
  ctx.assertOwned();check(equal(history,inspectWebRecoveryHistory(ctx,journal(ctx))),'KRM_WEB_RECOVERY_CHANGED_DURING_READ');
  return {history,runtime};
}
export async function admitWebRecovery({root,transactionId,owner=KRM.owner,testMode=false,adapterFactory,
  testsFile,testsSha256,buildReceipt}={}) {
  check(owner===KRM.owner,'KRM_OWNER_MISMATCH');
  const ctx=context(root,transactionId,testMode);assertWebRecoveryAuthorized(ctx);
  check(!exists(webAttemptFile(ctx)) && !exists(at(ctx.txRoot,'executor.lock.json')),'KRM_WEB_RECOVERY_COMPETING_ACTOR');
  const evidence=verifyWebProofEvidence(ctx,testsFile,testsSha256);
  let build=null;
  if(!ctx.testMode){
    check(buildReceipt && sameHash(hash(buildReceipt),ctx.bundle.native_build.sha256),'KRM_WEB_RECOVERY_BUILD_RECEIPT_CHANGED');
    const original=read(buildReceipt);
    inspectKrmNativeBuild(buildReceipt,original.source_root);
    build={path:path.resolve(buildReceipt),sha256:hash(buildReceipt),source_sha:original.native_git_sha,tooling:original.build_tooling};
  }
  const {history,runtime}=await webRecoveryReadiness(ctx,await authority(ctx,adapterFactory));
  return bind(ctx,{schema_version:'krm-web-recovery-admission-v1',eligible:true,production_mutated:false,
    tooling:ctx.webRecoveryTooling||null,history,runtime,tests:evidence,
    original_build_receipt:ctx.bundle.native_build||null,build_verification:build,build_receipt_reused:true,admitted_at:now()});
}
export async function admitS16NativeNotStarted({root,transactionId,owner=KRM.owner,testsFile,testsSha256}={}) {
  check(owner===KRM.owner,'KRM_OWNER_MISMATCH');
  const ctx=context(root,transactionId,false),intent=verifyS16Continuity(ctx);
  check(testsFile && sameHash(hash(testsFile),testsSha256),'KRM_S16_TEST_EVIDENCE_REQUIRED');
  const tests=read(testsFile),source=at(path.resolve(here,'../..'),'ops/ro-stack/tests/test-krm-successor16-recovery.mjs');
  check(tests.schema_version==='krm-s16-native-not-started-tests-v1' && tests.pass===true &&
    tests.tooling_sha===ctx.s16RecoveryTooling.git_sha && tests.tooling_ref===ctx.s16RecoveryTooling.ref &&
    sameHash(tests.test_source_sha256,hash(source)) && tests.suites?.length>0 &&
    tests.suites.every(r=>r.exit_code===0 && r.tests>0) && tests.builder_inputs_unchanged===true,
    'KRM_S16_TEST_IDENTITY_CHANGED');
  for(const suite of tests.suites)verifyReference(path.dirname(testsFile),suite.log);
  const rollback=verifyRollback(ctx),a=await authority(ctx);
  for(const s of ['sql-0','sql-1','sql-2','sql-3','config'])
    await verifyCompleted(ctx,a,s,verifyReference(ctx.root,journal(ctx).stages[s]));
  const observed=await observe(ctx,a,'native');assertRuntime(observed.runtime);
  assertS16NativeNotStarted(ctx.root,intent.expected,observed);
  const staging=verifyS16Staging(ctx,intent);
  await a.recoveryProbe({fullHealth:true});verifyS16Continuity(ctx);
  return bind(ctx,{schema_version:'krm-s16-native-not-started-admission-v1',pass:true,production_mutated:false,
    journal_revision:6,tooling:ctx.s16RecoveryTooling,
    original_intent:reference(ctx.root,intentPath(ctx,'native')),
    original_failure:reference(ctx.root,at(ctx.txRoot,'failures/2026-09-30T02-26-23.156Z-7561f1b6-5765-4856-b683-bdc4787cb3ce.json')),
    tests:{path:path.basename(testsFile),sha256:hash(testsFile)},observed,staging,
    completed_stages:journal(ctx).stages,rollback,admitted_at:now()});
}
export function g108DashboardEnvironment(base=process.env) {
  const p=G108_DASHBOARD_RECOVERY;
  for(const r of [p.shell,p.node,G108_DASHBOARD_CONTINUATION.parent_shell])check(sameHash(hash(r.path),r.sha256),'KRM_G108_EXECUTABLE_CHANGED');
  const env=windowsPowerShellEnv(base),key=Object.keys(env).find(k=>k.toUpperCase()==='PATH')||'PATH';
  env[key]=[path.dirname(path.resolve(p.shell.path)),path.dirname(path.resolve(p.node.path)),env[key]||''].join(path.delimiter);
  return env;
}
export function inspectG108DashboardRecovery(ctx,runtime) {
  const p=ctx.testMode?ctx.g108TestPins:G108_PINS,
    ap=ctx.testMode?ctx.g108TestAssets:G108_ASSETS_PINS,
    r=ctx.testMode?ctx.g108TestDashboard:G108_DASHBOARD_RECOVERY,
    next=ctx.testMode?ctx.g108TestDashboardContinuation:G108_DASHBOARD_CONTINUATION;
  ctx.assertOwned();
  check(isG108AssetsRecovery(ctx)&&ctx.g108RecoveryTooling.dashboard_parent===G108_DASHBOARD_PARENT&&
    ctx.g108RecoveryTooling.dashboard_continuation_parent===G108_DASHBOARD_CONTINUATION_PARENT&&
    ctx.lease.lease_id===p.lease_id&&ctx.lease.fencing_generation===p.fence&&ctx.lease.owner_task_id===p.owner,
    'KRM_G108_DASHBOARD_NOT_ADMITTED');
  const j=journal(ctx),lock=read(at(ctx.txRoot,'executor.lock.json'));
  check(j.status==='READY'&&j.revision===7&&lock.pid===process.pid&&lock.transaction_id===ctx.transactionId,
    'KRM_G108_DASHBOARD_CONTINUITY');
  check(!exists(at(ctx.txRoot,next.directory))&&['stages/assets.json','stages/web.intent.json','stages/web.json',
    'payload/assets/deploy-receipt.json','abort/intent.json'].every(f=>!exists(at(ctx.txRoot,f))),'KRM_G108_DASHBOARD_ATTEMPT_USED');
  const controls=[],absent=[r.directory+'/launch-claim.json',r.directory+'/result.json'];
  check(absent.every(f=>!exists(at(ctx.txRoot,f))),'KRM_G108_PREVIOUS_START_NOT_ABSENT');
  for(const [f,h] of Object.entries({...p.history,...ap.history,[r.failure]:r.failure_sha256,...next.history})){
    const file=f.startsWith('payload/assets/')&&f!==r.failure?f.replace('payload/assets/','payload/assets.superseded-g108-1/'):f;
    const ref=reference(ctx.root,at(ctx.txRoot,file));check(sameHash(ref.sha256,h),'KRM_G108_DASHBOARD_HISTORY');controls.push(ref);
  }
  const previous_run_files=Object.entries(next.run_files).map(([file,sha256])=>({path:at(next.run_root,file),sha256}));
  for(const ref of previous_run_files)check(sameHash(hash(ref.path),ref.sha256),'KRM_G108_PREVIOUS_RUN_CHANGED');
  const ended=read(at(next.run_root,'result.json')),failedStart=read(at(ctx.txRoot,r.directory+'/failure.json'));
  check(ended.status==='EXITED'&&ended.exit_code===1&&ended.product_success===false&&
    failedStart.error==='REAUTH_NODE_IDENTITY_UNKNOWN'&&failedStart.reauth_old_start_gate.passed===false&&
    failedStart.reauth_old_start_gate.start_attempted===false,'KRM_G108_PREVIOUS_RESULT_CHANGED');
  const failed=read(at(ctx.txRoot,r.failure)),n=read(at(ctx.txRoot,'stages/native.json'));
  check(failed.result==='FAILED'&&failed.failure_phase==='DASHBOARD_START'&&failed.phase==='assets'&&
    failed.transaction_id===ctx.transactionId&&sameHash(failed.bundle_sha256,ctx.bundleHash)&&
    failed.recovery_required===true&&failed.automatic_rollback_attempted===true&&
    failed.files.length===r.file_count&&new Set(failed.files.map(f=>f.path)).size===r.file_count&&
    equal([...failed.files_mutated].sort(),failed.files.map(f=>f.path).sort())&&
    equal([...failed.files_restored].sort(),[...failed.files_mutated].sort()),'KRM_G108_DASHBOARD_FAILURE');
  const used=read(at(ctx.txRoot,assetsAttemptFile));
  check(used.max_attempts===1&&used.admitted_tooling.git_sha===G108_DASHBOARD_PARENT&&
    used.transaction_id===ctx.transactionId&&used.lease_id===p.lease_id&&used.fencing_generation===p.fence&&
    sameHash(used.bundle_sha256,ctx.bundleHash),'KRM_G108_ASSETS_CLAIM_CHANGED');
  controls.push(reference(ctx.root,at(ctx.txRoot,assetsAttemptFile)));
  const old=n.actual.runtime_after;
  check(runtime.dashboard_pid===0&&runtime.counts.dashboard===0&&runtime.openkore_runtime_count===0&&
    !runtime.lifecycle_lock_present&&runtime.launcher_pids?.length===0&&runtime.database_pid===old.database_pid&&
    equal(runtime.services.database,old.services.database)&&['login','char','map'].every(k=>runtime.counts[k]===1&&
      runtime.pids[k]===old.pids[k]&&equal(runtime.processes[k],old.processes[k])), 'KRM_G108_DASHBOARD_RUNTIME');
  for(const f of failed.files){
    const target=boundedPath(ctx.root,f.path);
    check(f.preimage_sha256===null?!exists(target)&&f.backup_path===null:
      exists(target)&&sameHash(hash(target),f.preimage_sha256)&&sameHash(hash(boundedPath(ctx.root,f.backup_path)),f.preimage_sha256),
      'KRM_G108_DASHBOARD_PREIMAGE');
  }
  assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.config]);
  check(sameHash(hash(boundedPath(ctx.root,r.service.path)),r.service.sha256)&&
    sameHash(hash(at(ctx.root,'.local/ro-stack/dashboard/state.json')),ap.state_sha256),'KRM_G108_DASHBOARD_SERVICE_CHANGED');
  controls.push({path:r.service.path,sha256:r.service.sha256});
  return {failure:reference(ctx.root,at(ctx.txRoot,r.failure)),control_files:controls,
    stale_dashboard_state:{path:'.local/ro-stack/dashboard/state.json',sha256:ap.state_sha256},
    protected_files:[...ctx.bundle.native,...ctx.bundle.config].map(({path,sha256})=>({path,sha256})),
    runtime_before:runtime,prior_pids:[...r.prior_pids,...next.prior_pids],previous_run_files,
    absent_files:absent.map(f=>path.relative(ctx.root,at(ctx.txRoot,f)).replaceAll('\\','/')),
    dependencies:{shell:r.shell,node:r.node,parent_shell:next.parent_shell},
    ...bind(ctx,{manifest_sha256:ctx.bundle.manifest.sha256,predeploy_baseline:failed.predeploy_baseline})};
}
const assetsAttemptFile='recovery/g108-assets-reissue-attempt.json';
export function inspectG108DashboardReconciliation(ctx,runtime) {
  ctx.assertOwned();const r=ctx.testMode?ctx.g108TestReconcile:G108_DASHBOARD_RECONCILE_RETRY;
  check(isG108AssetsRecovery(ctx)&&ctx.g108RecoveryTooling.dashboard_reconcile_parent===G108_DASHBOARD_RECONCILE_PARENT,'KRM_G108_RECONCILE_NOT_ADMITTED');
  const j=journal(ctx),claim=read(at(ctx.txRoot,'executor.lock.json'));
  check(j.status==='READY'&&j.revision===7&&claim.pid===process.pid&&claim.transaction_id===ctx.transactionId,'KRM_G108_RECONCILE_OWNER');
  check(!exists(at(ctx.txRoot,r.directory)),'KRM_G108_RECONCILE_USED');
  const refs=Object.entries(r.history).map(([file,sha256])=>({path:file,sha256}));
  for(const ref of refs)check(sameHash(hash(boundedPath(ctx.root,ref.path)),ref.sha256),'KRM_G108_RECONCILE_HISTORY');
  for(const ref of r.external)check(sameHash(hash(ref.path),ref.sha256),'KRM_G108_RECONCILE_RUN');
  if(r.previous_reconciliation_failure){
    const prior=read(boundedPath(ctx.root,r.previous_reconciliation_failure));
    check(prior.result==='RECONCILE_BLOCKED_SERVICE_PRESERVED'&&prior.error==='G108_PRIOR_PRODUCER_ACTIVE'&&prior.no_lifecycle_action===true,'KRM_G108_PRIOR_RECONCILE_CHANGED');
  }
  const previous=read(boundedPath(ctx.root,r.source_admission)),failed=read(boundedPath(ctx.root,r.failure)),request=read(boundedPath(ctx.root,r.request)),
    launch=read(boundedPath(ctx.root,r.launcher)),done=read(boundedPath(ctx.root,r.done));
  check(previous.transaction_id===ctx.transactionId&&previous.lease_id===ctx.lease.lease_id&&previous.fencing_generation===ctx.lease.fencing_generation&&
    sameHash(previous.bundle_sha256,ctx.bundleHash)&&failed.error==='CALLER_START_FAILED:DASHBOARD_START_NOT_NEW'&&
    failed.reauth_old_start_gate.passed===true&&failed.reauth_old_start_gate.start_attempted===true,'KRM_G108_RECONCILE_INCIDENT');
  check(request.token===r.caller_token&&launch.token===done.token&&done.exit_code===0&&
    launch.child.pid===r.generation.parent_pid&&launch.child.executable_sha256===G108_DASHBOARD_RECOVERY.shell.sha256&&
    Date.parse(r.generation.started_at)>=Date.parse(request.started_at)&&
    path.resolve(request.node).toLowerCase()===path.resolve(r.generation.executable_path).toLowerCase()&&
    path.resolve(request.script)===at(ctx.root,'ops/ro-stack/dashboard.mjs'),'KRM_G108_RECONCILE_PROVENANCE');
  const old=previous.runtime_before;
  check(runtime.dashboard_pid===r.generation.pid&&runtime.counts.dashboard===1&&
    Object.entries(r.generation).every(([k,v])=>runtime.services.dashboard?.[k]===v)&&
    runtime.openkore_runtime_count===0&&!runtime.lifecycle_lock_present&&runtime.launcher_pids?.length===0&&
    runtime.database_pid===old.database_pid&&equal(runtime.services.database,old.services.database)&&
    ['login','char','map'].every(k=>runtime.counts[k]===1&&equal(runtime.processes[k],old.processes[k])),'KRM_G108_RECONCILE_GENERATION');
  check(sameHash(hash(at(ctx.root,'.local/ro-stack/dashboard/state.json')),r.state_sha256),'KRM_G108_RECONCILE_STATE');
  for(const ref of previous.control_files)check(sameHash(hash(boundedPath(ctx.root,ref.path)),ref.sha256),'KRM_G108_RECONCILE_CONTROL');
  assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.config]);
  return {...previous,schema_version:'krm-g108-postlaunch-reconciliation-admission-v1',
    control_files:[...previous.control_files,...refs,{path:'.local/ro-stack/dashboard/state.json',sha256:r.state_sha256}],
    previous_run_files:[...previous.previous_run_files,...r.external],prior_pids:[...previous.prior_pids,...r.prior_pids],
    executor_claim:claim,reconciliation:r,admitted_tooling:ctx.g108RecoveryTooling};
}
export async function reconcileG108Dashboard(ctx,a) {
  const env=ctx.testMode?{}:g108DashboardEnvironment(),r=ctx.testMode?ctx.g108TestReconcile:G108_DASHBOARD_RECONCILE_RETRY;
  const gate=inspectG108DashboardReconciliation(ctx,await a.snapshot());ctx.assertOwned();
  const dir=at(ctx.txRoot,r.directory),file=at(dir,'admission.json');writeNew(file,{...gate,admitted_at:now()});
  if(ctx.testMode){check(typeof a.reconcileDashboard==='function','KRM_G108_TEST_ADAPTER_REQUIRED');await a.reconcileDashboard(file);}
  else {
    const out=fs.openSync(at(dir,'stdout.log'),'wx'),err=fs.openSync(at(dir,'stderr.log'),'wx');let result;
    try{result=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-NonInteractive','-File',
      at(here,'deploy-dashboard-manifest.ps1'),'-G108DashboardReconcile','-KrmTransaction',ctx.transactionId,
      '-ProductionRoot',ctx.root,'-OwnerTaskId',ctx.contract.owner,'-RecoveryAdmissionSha256',hash(file)],
      {cwd:path.resolve(here,'../..'),env,windowsHide:true,timeout:1800000,stdio:['ignore',out,err]});}
    finally{fs.closeSync(out);fs.closeSync(err);}
    check(!result.error&&result.status===0,'KRM_G108_RECONCILE_FAILED');
  }
  ctx.assertOwned();const result=read(at(dir,'result.json'));
  check(result.result==='CURRENT_CALLER_JOB_ABSENT_AND_GENERATION_SURVIVES'&&sameHash(result.admission_sha256,hash(file))&&
    result.transaction_id===ctx.transactionId&&result.lease_id===ctx.lease.lease_id&&result.fencing_generation===ctx.lease.fencing_generation&&
    sameHash(result.bundle_sha256,ctx.bundleHash)&&equal(result.generation,r.generation)&&result.formal_caller_proof==='UNPROVEN','KRM_G108_RECONCILE_RESULT');
  return {result:'DASHBOARD_LIVE_RECONCILED_RELEASE_INCOMPLETE',receipt:reference(ctx.root,at(dir,'result.json')),journal_revision:7,assets_complete:false,lease_released:false};
}
export async function recoverG108Dashboard(ctx,a) {
  if(ctx.g108RecoveryTooling.dashboard_reconcile_parent)return reconcileG108Dashboard(ctx,a);
  const env=ctx.testMode?{}:g108DashboardEnvironment();
  const gate=inspectG108DashboardRecovery(ctx,await a.snapshot());ctx.assertOwned();
  const next=ctx.testMode?ctx.g108TestDashboardContinuation:G108_DASHBOARD_CONTINUATION;
  const dir=at(ctx.txRoot,next.directory),file=at(dir,'admission.json');
  writeNew(file,{schema_version:'krm-g108-dashboard-recovery-admission-v1',...gate,
    executor_claim:read(at(ctx.txRoot,'executor.lock.json')),admitted_tooling:ctx.g108RecoveryTooling,admitted_at:now()});
  if(ctx.testMode){check(typeof a.recoverDashboard==='function','KRM_G108_TEST_ADAPTER_REQUIRED');await a.recoverDashboard(file);}
  else {
    const out=fs.openSync(at(dir,'stdout.log'),'wx'),err=fs.openSync(at(dir,'stderr.log'),'wx');let result;
    try{result=spawnSync(G108_DASHBOARD_CONTINUATION.parent_shell.path,['-NoProfile','-NonInteractive','-File',
      at(here,'deploy-dashboard-manifest.ps1'),'-G108DashboardRecovery','-KrmTransaction',ctx.transactionId,
      '-ProductionRoot',ctx.root,'-OwnerTaskId',ctx.contract.owner,'-RecoveryAdmissionSha256',hash(file)],
      {cwd:path.resolve(here,'../..'),env,windowsHide:true,timeout:1800000,stdio:['ignore',out,err]});}
    finally{fs.closeSync(out);fs.closeSync(err);}
    check(!result.error&&result.status===0,'KRM_G108_DASHBOARD_START_FAILED');
  }
  ctx.assertOwned();const result=read(at(dir,'result.json'));
  check(result.result==='DASHBOARD_RESTORED'&&sameHash(result.admission_sha256,hash(file))&&
    result.transaction_id===ctx.transactionId&&result.lease_id===ctx.lease.lease_id&&result.fencing_generation===ctx.lease.fencing_generation&&
    sameHash(result.bundle_sha256,ctx.bundleHash),'KRM_G108_DASHBOARD_RESULT');
  return {result:'DASHBOARD_RESTORED_RELEASE_INCOMPLETE',receipt:reference(ctx.root,at(dir,'result.json')),
    journal_revision:7,assets_complete:false,lease_released:false};
}

async function recoverWebStage(ctx,a,{admissionFile,admissionSha256,afterDurable}={}) {
  assertWebRecoveryAuthorized(ctx);ctx.assertOwned();
  const attemptFile=webAttemptFile(ctx),child=at(ctx.txRoot,WEB_RECOVERY_DIR+'/payload/web/deploy-receipt.json');
  if(exists(stagePath(ctx,'web'))) {
    check(exists(attemptFile),'KRM_WEB_RECOVERY_UNEXPECTED_WEB_RECEIPT');verifyWebAttempt(ctx);
    await verifyCompleted(ctx,a,'web',read(stagePath(ctx,'web')));
    const j=journal(ctx);if(!j.stages.web)save(ctx,{...j,stages:{...j.stages,web:reference(ctx.root,stagePath(ctx,'web'))}});
  } else {
    if(exists(attemptFile)) {
      verifyWebAttempt(ctx);check(exists(child),'KRM_WEB_RECOVERY_ATTEMPT_USED_NO_RETRY');
    } else {
      check(admissionFile && sameHash(hash(admissionFile),admissionSha256),'KRM_WEB_RECOVERY_ADMISSION_REQUIRED');
      const admission=read(admissionFile),ready=await webRecoveryReadiness(ctx,a);
      check(admission.schema_version==='krm-web-recovery-admission-v1' && admission.eligible===true &&
        admission.production_mutated===false && admission.transaction_id===ctx.transactionId &&
        admission.lease_id===ctx.lease.lease_id && admission.fencing_generation===ctx.lease.fencing_generation &&
        sameHash(admission.bundle_sha256,ctx.bundleHash) && equal(admission.tooling,ctx.webRecoveryTooling||null) &&
        equal(admission.history,ready.history) &&
        equal(admission.runtime.pids,ready.runtime.pids) && admission.runtime.database_pid===ready.runtime.database_pid &&
        admission.runtime.dashboard_pid===ready.runtime.dashboard_pid,'KRM_WEB_RECOVERY_ADMISSION_STALE');
      if(!ctx.testMode){
        verifyWebProofEvidence(ctx,admission.tests.path,admission.tests.sha256);
        check(admission.build_verification && sameHash(hash(admission.build_verification.path),ctx.bundle.native_build.sha256) &&
          sameHash(admission.build_verification.sha256,ctx.bundle.native_build.sha256),'KRM_WEB_RECOVERY_BUILD_RECEIPT_CHANGED');
      }
      const admissionRelative=path.relative(ctx.root,at(ctx.txRoot,WEB_RECOVERY_DIR+'/admission.json')).replaceAll('\\','/');
      ctx.assertOwned();writeNew(attemptFile,bind(ctx,{schema_version:'krm-web-recovery-attempt-v1',
        max_attempts:1,tooling:ctx.webRecoveryTooling||null,history:ready.history,runtime_before:ready.runtime,
        executor_claim:read(at(ctx.txRoot,'executor.lock.json')),
        admission:{path:admissionRelative,sha256:admissionSha256},started_at:now(),
        recovery_decision:'ONE_WEB_ATTEMPT_ONLY;KEEP_ALL_PRIOR_RECEIPTS;STOP_IF_NO_DURABLE_COMPLETION'}));
      copyVerified(admissionFile,at(ctx.root,admissionRelative),admissionSha256);
      if(afterDurable)await afterDurable('web-recovery:intent',ctx);
      if(a.applyWebRecovery)await a.applyWebRecovery();else runPayload(ctx,'web',true);
      if(afterDurable)await afterDurable('web-recovery:child',ctx);
    }
    const attempt=verifyWebAttempt(ctx);
    const r=bind(ctx,{stage:'web',result:'COMPLETE',expected:read(intentPath(ctx,'web')).expected,
      actual:{receipt:reference(ctx.root,child),recovery_attempt:reference(ctx.root,attemptFile)},
      recovery_decision:'WEB_RECOVERY_COMPLETE_PRIOR_STAGES_NOT_REPLAYED',completed_at:now()});
    await verifyCompleted(ctx,a,'web',r);ctx.assertOwned();writeNew(stagePath(ctx,'web'),r);
    if(afterDurable)await afterDurable('web-recovery:receipt',ctx);
    const j=journal(ctx);save(ctx,{...j,stages:{...j.stages,web:reference(ctx.root,stagePath(ctx,'web'))}});
  }
  const j=journal(ctx);if(j.status!=='APPLIED')save(ctx,{...j,status:'APPLIED'});
  return {result:'APPLIED_AWAITING_ACCEPTANCE',transaction_id:ctx.transactionId,web_recovery_attempt:1,
    prior_stages_replayed:false,lease_released:false,production_drift:'OPEN',...fence(ctx)};
}

// Canonical cleanup for a rollover that wrote only its handoff intent and then
// died: no journal, no committed shared cut, and a dead executor claim. The
// intent and claim are preserved under cancelled/ with a durable receipt; the
// transaction can never resume. Production state, lease and pending are read only.
const CANCEL_PROGRESS=['journal.json','handoff.complete.json','initialization.json','rollback.json',
  'final-receipt.json','closed.json','lease-released.json'];
export function cancelAbandonedHandoff({root,transactionId,owner=KRM.owner,testMode=false,execute=false}) {
  if(execute)assertV2TransactionAuthority({root,transactionId,owner,testMode});
  root=assertRoot(root,testMode);check(owner===KRM.owner,'KRM_EXECUTOR_ARGUMENTS');
  const txRoot=transactionPath(root,transactionId),receiptFile=at(txRoot,'cancelled.json');
  const moved={intent:['handoff.intent.json','cancelled/handoff.intent.json'],claim:['executor.lock.json','cancelled/executor.lock.json']};
  if(exists(receiptFile)) {
    // Resume an interrupted cancellation: only the recorded moves may finish.
    const r=read(receiptFile);
    check(r.schema_version==='krm-handoff-cancel-v1' && r.transaction_id===transactionId,'KRM_CANCEL_RECEIPT_INVALID');
    if(!execute)return {result:'ALREADY_CANCELLED',receipt:reference(root,receiptFile)};
    for(const [key,[from,to]] of Object.entries(moved)) {
      const ref=r[key];if(!ref)continue;
      if(exists(at(txRoot,from))){check(sameHash(hash(at(txRoot,from)),ref.sha256),'KRM_CANCEL_EVIDENCE_CHANGED');
        fs.mkdirSync(at(txRoot,'cancelled'),{recursive:true});fs.renameSync(at(txRoot,from),at(txRoot,to));}
      check(sameHash(hash(at(txRoot,to)),ref.sha256),'KRM_CANCEL_EVIDENCE_CHANGED');
    }
    return {result:'ALREADY_CANCELLED',receipt:reference(root,receiptFile),production_touched:false};
  }
  const intentFile=at(txRoot,moved.intent[0]),lockFile=at(txRoot,moved.claim[0]);
  check(exists(intentFile),'KRM_CANCEL_NO_HANDOFF_INTENT');
  for(const name of CANCEL_PROGRESS)check(!exists(at(txRoot,name)),'KRM_CANCEL_TRANSACTION_PROGRESSED:'+name);
  const intent=read(intentFile);
  check(intent.schema_version==='krm-rollover-handoff-v1' && intent.transaction_id===transactionId &&
    intent.owner_task_id===KRM.owner && intent.next?.lease,'KRM_CANCEL_INTENT_INVALID');
  let claim=null;
  if(exists(lockFile)) {
    claim=read(lockFile);check(claim.transaction_id===transactionId,'KRM_EXECUTOR_LOCK_INVALID');
    let alive=true;try{process.kill(claim.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
    check(!alive,'KRM_EXECUTOR_BUSY');
  }
  // Not one of the intent's durable cuts may be visible in shared records.
  const lease=exists(at(root,KRM_LEASE))?read(at(root,KRM_LEASE)):null,pending=exists(at(root,KRM_PENDING))?read(at(root,KRM_PENDING)):null;
  const state=read(at(root,STATE));
  check(lease?.transaction_id!==transactionId && pending?.transaction_id!==transactionId && !equal(lease,intent.next.lease) &&
    state.pending_krm_transaction!==transactionId && state.current_deploy_id!==transactionId &&
    !String(state.last_deploy_receipt||'').includes('/'+transactionId+'/'),'KRM_CANCEL_HANDOFF_COMMITTED');
  const receipt={schema_version:'krm-handoff-cancel-v1',transaction_id:transactionId,owner_task_id:KRM.owner,
    disposition:'CANCELLED_ABANDONED_HANDOFF',intent:reference(root,intentFile),claim:claim?reference(root,lockFile):null,
    claim_pid_alive:false,committed_cuts:0,shared_state:reference(root,at(root,STATE)),
    shared_lease_transaction:lease?.transaction_id??null,shared_pending_transaction:pending?.transaction_id??null,
    production_touched:false,evidence_moved_to:'cancelled/',cancelled_at:now()};
  if(!execute)return {result:'CANCEL_ELIGIBLE',...receipt};
  writeNew(receiptFile,receipt);
  fs.mkdirSync(at(txRoot,'cancelled'),{recursive:true});
  for(const [key,[from,to]] of Object.entries(moved))if(receipt[key])fs.renameSync(at(txRoot,from),at(txRoot,to));
  return {result:'CANCELLED',receipt:reference(root,receiptFile),production_touched:false};
}

export async function executeKrm(options){return timedAsync(options.action==='health'?'health':options.action==='apply'||options.action==='rollover'?'apply':'executor.'+options.action,()=>executeKrmMeasured(options));}
async function executeKrmMeasured({action,root,transactionId,bundleFile,bundleSha256,owner=KRM.owner,
  testMode=false,adapterFactory,afterDurable,acceptanceFile,acceptanceSha256,admissionFile,admissionSha256,expectedRevision,leaseId,fence:expectedFence,proofFile,proofSha256,
  failureSha256,readiness,closurePins,closureAdapter,releaseFile,releaseSha256}={}) {
  check(testMode||!closurePins&&!closureAdapter&&!afterDurable&&!adapterFactory,'KRM_INJECTION_TEST_ONLY');
  const executionStartedAt=Date.now();
  let v2ReleaseData=null,KRM=historicalKrm,executionAuthority=null;
  if(!testMode||releaseFile){
    root=assertRoot(root,testMode);
    const tx=transactionPath(root,transactionId),vf=at(tx,'release-data.json');
    check(releaseFile||exists(vf),'V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
    v2ReleaseData=releaseFile?loadRelease(releaseFile,releaseSha256):validateCutover(read(vf));
    if(!testMode){executionAuthority=canonicalLiveAuthority(v2ReleaseData);assertG111BClosureAction(executionAuthority,action);}
    check(v2ReleaseData.release_id===transactionId&&v2ReleaseData.owner_task_id===owner,'V2_RELEASE_OWNER');
    const bf=bundleFile||at(tx,'bundle/bundle.json'),bh=bundleSha256||hash(bf);
    const opened=verifyBundle(bf,bh,root,testMode);KRM=opened.contract||historicalKrm;
    assertBundleRelease(v2ReleaseData,opened.bundle,bh,opened.manifest,opened.bundleRoot,opened.binding);
    const st=read(at(root,STATE));
    check(['postapply-precheck','close-failed'].includes(action)||st.fencing_generation===v2ReleaseData.predecessor.transaction.fence||
      st.pending_krm_transaction===transactionId&&st.fencing_generation===v2ReleaseData.predecessor.transaction.fence+1||
      st.current_deploy_id===transactionId&&st.fencing_generation===v2ReleaseData.predecessor.transaction.fence+1,'V2_DURABLE_FENCE_CHANGED');
  }
  if(v2ReleaseData&&['postapply-precheck','close-failed'].includes(action)){
    const args={root,transactionId,owner,testMode,adapterFactory,afterDurable,proofFile,proofSha256,execute:true};
    return action==='postapply-precheck'?precheckHuntAbortClosure(args):closeHuntAbort(args,{lock});
  }
  if(action==='close-failed')return closeS16FailedTransaction({root,transactionId,owner,testMode,
    proofFile,proofSha256,pins:closurePins,readonlyAdapter:closureAdapter,afterDurable},{lock});
  if(action==='abort')return executeKrmAbort({root,transactionId,owner,testMode,adapterFactory,expectedRevision,leaseId,fence:expectedFence,proofFile,proofSha256,readiness},{lock,restorePayload:c=>runPayload(c,'web',false,true)});
  if(action==='abort-reconcile')return reconcileKrmAbort({root,transactionId,owner,testMode,adapterFactory,expectedRevision,leaseId,
    fence:expectedFence,proofFile,proofSha256,failureSha256,readiness},{lock});
  if(action==='cancel-handoff')return cancelAbandonedHandoff({root,transactionId,owner,testMode,execute:true});
  check(['apply','upgrade','rollover','resume','finalize','health','acceptance','recover-runtime','recover-web','g108-dashboard-recover','g108-hub-correct','g108-job-web-correct'].includes(action) && owner===KRM.owner,'KRM_EXECUTOR_ARGUMENTS');
  check(!afterDurable || testMode,'KRM_FAULT_INJECTION_TEST_ONLY');
  const txRoot=transactionPath(assertRoot(root,testMode),transactionId);
  check(!exists(at(txRoot,'cancelled.json')),'KRM_TRANSACTION_CANCELLED');
  // Apply/resume must revalidate referenced bytes even after a same-process precheck.
  const executionContext=(...args)=>context(...args,{forceFull:['apply','upgrade','rollover','resume'].includes(action)});
  let ctx;
  if(action==='rollover' || exists(at(txRoot,'handoff.intent.json')) &&
    (!exists(at(txRoot,'journal.json')) || read(at(txRoot,'journal.json')).status==='HANDOFF')) {
    if(exists(at(txRoot,'journal.json')) && read(at(txRoot,'journal.json')).status!=='HANDOFF')ctx=executionContext(root,transactionId,testMode);
    else ctx=await rolloverBegin({root:assertRoot(root,testMode),transactionId,bundleFile,bundleSha256,testMode,afterDurable,adapterFactory,v2ReleaseData,closureOptions:testMode?{testMode,pins:closurePins,postPins:closureAdapter?.postPins}:{}},
      {lock,authority,context:executionContext,otherLocks});
  }
  else if(exists(at(txRoot,'journal.json')))ctx=executionContext(root,transactionId,testMode);
  else {check(['apply','upgrade'].includes(action)||exists(at(txRoot,'initialization.json')),'KRM_TRANSACTION_NOT_INITIALIZED');
    check((bundleFile && bundleSha256)||exists(at(txRoot,'initialization.json')),'KRM_ADMITTED_BUNDLE_REQUIRED');
    ctx=await begin({root,transactionId,bundleFile,bundleSha256,testMode,afterDurable,v2ReleaseData},adapterFactory);}
  if(bundleSha256)check(sameHash(bundleSha256,ctx.bundleHash),'KRM_TRANSACTION_BUNDLE_CHANGED');ctx.closureOptions=testMode?{testMode,pins:closurePins,postPins:closureAdapter?.postPins}:undefined;
  const release=isHuntNativeRecovery(ctx)?lockExecutor(ctx,{reclaimStale:false}):lock(ctx);let stage='prepare';
  try {
    assertG111BClosureAction(ctx.executionAuthority,action);
    assertAcceptanceContinuationState(ctx,ctx.executionAuthority);
    const terminal=at(ctx.txRoot,'closed.json');
    if(exists(terminal)) {
      const ref=read(terminal).receipt,receipt=verifyReference(ctx.root,ref);verifyKrmFinalReceipt(receipt,ctx.root,{currentBytes:false,contract:ctx.contract,closureOptions:ctx.closureOptions});
      return {result:'ALREADY_FINALIZED',transaction_id:transactionId,receipt:ref,mutated:false};
    }
    const released=at(ctx.txRoot,'lease-released.json'),liveLease=at(ctx.root,KRM_LEASE);
    if(exists(released) && (!exists(liveLease)||read(liveLease).lease_id!==ctx.lease.lease_id)) {
      const releaseProof=read(released),ref=releaseProof.terminal_receipt;
      check(releaseProof.transaction_id===transactionId && releaseProof.lease_id===ctx.lease.lease_id &&
        sameHash(releaseProof.bundle_sha256,ctx.bundleHash),'KRM_RELEASE_PROOF_INVALID');
      verifyKrmFinalReceipt(verifyReference(ctx.root,ref),ctx.root,{currentBytes:false,contract:ctx.contract,closureOptions:ctx.closureOptions});
      check(!exists(at(ctx.root,KRM_PENDING))||read(at(ctx.root,KRM_PENDING)).transaction_id!==transactionId,
        'KRM_PENDING_NOT_CLOSED');
      // The lease already left this owner; only finish its private journal.
      save(ctx,{...journal(ctx),status:'FINALIZED',final_receipt:ref});
      writeNew(terminal,bind(ctx,{receipt:ref,closed_at:now()}));
      return {result:'FINALIZED',transaction_id:transactionId,receipt:ref,lease_released:true,
        terminal_drift:'CLOSED',production_drift:read(at(ctx.root,STATE)).production_drift};
    }
    const a=await authority(ctx,adapterFactory);
    if(action==='g108-job-web-correct'){
      stage='g108-job-web-correction';
      check(leaseId===ctx.lease.lease_id&&expectedFence===18&&expectedRevision===10,'KRM_G108_JOB_ARGUMENTS');
      return await correctG108JobWeb(ctx,a,{admissionFile,admissionSha256});
    }
    if(action==='g108-hub-correct'){
      stage='g108-hub-correction';
      check(leaseId===ctx.lease.lease_id&&expectedFence===18&&expectedRevision===10,'KRM_G108_HUB_ARGUMENTS');
      return await correctG108Hub(ctx,a,{admissionFile,admissionSha256});
    }
    if(action==='g108-dashboard-recover'){
      stage='g108-dashboard-recovery';
      check(leaseId===ctx.lease.lease_id&&expectedFence===ctx.lease.fencing_generation&&expectedRevision===7,'KRM_G108_DASHBOARD_ARGUMENTS');
      return await recoverG108Dashboard(ctx,a);
    }
    if(action==='health'||action==='acceptance'){
      ctx.assertOwned();const j=journal(ctx);check(j.status==='APPLIED','KRM_APPLY_INCOMPLETE');
      assertRuntime(await a.snapshot());for(const s of stagesFor(ctx.bundle))await verifyCompleted(ctx,a,s,verifyReference(ctx.root,j.stages[s]));
      return action==='health'?{result:'HEALTH_PASS',product_promoted:false}:{result:'ACCEPTANCE_VERIFIED',acceptance:acceptance(ctx,acceptanceFile,acceptanceSha256),product_promoted:false};
    }
    if(action==='recover-runtime'){stage='operational-recovery';return await recoverOperationalRuntime(ctx,a,afterDurable);}
    if(action==='recover-web' || action==='resume' && exists(webAttemptFile(ctx)) && !exists(stagePath(ctx,'web'))) {
      stage='web-recovery';return await recoverWebStage(ctx,a,{admissionFile,admissionSha256,afterDurable});
    }
    if(action==='apply'&&isHuntNativeRecovery(ctx)&&sameHash(proofSha256,HUNT_BOOT_RECOVERY.proof_sha256)){
      check(expectedRevision===8&&expectedFence===32&&leaseId===ctx.lease.lease_id,'KRM_HUNT_BOOT_ARGUMENTS');
      claimHuntBootRecovery(ctx,await a.snapshot(),{proofFile,proofSha256,authority:executionAuthority,startedAt:executionStartedAt});
      await a.bootstrapDatabase();
    }
    if(action==='apply'&&isHuntNativeRecovery(ctx)&&sameHash(proofSha256,HUNT_POSTCOPY_RECOVERY.proof_sha256)){
      check(expectedRevision===8&&expectedFence===32&&leaseId===ctx.lease.lease_id,'KRM_HUNT_POSTCOPY_ARGUMENTS');
      claimHuntPostcopyRecovery(ctx,await a.snapshot(),{proofFile,proofSha256,authority:executionAuthority,startedAt:executionStartedAt});
    }
    if(action==='apply'&&isHuntNativeRecovery(ctx)&&sameHash(proofSha256,HUNT_RUNNING_RECOVERY.proof_sha256)){
      check(expectedRevision===8&&expectedFence===32&&leaseId===ctx.lease.lease_id,'KRM_HUNT_RUNNING_ARGUMENTS');
      const opts={proofFile,proofSha256,authority:executionAuthority,startedAt:executionStartedAt};
      const attach=claimHuntRunningRecovery(ctx,await a.snapshot(),{...opts,prepareAttach:true});
      for(let i=0;i<ctx.bundle.sql.length;i++)check((await a.inspectSql(i)).state==='AFTER','KRM_HUNT_ATTACH_SQL_NOT_AFTER');
      const toolRoot=path.resolve(here,'../..'),fp=fixedExecutorIdentity(toolRoot);
      check(sameHash(fp.sha256,executionAuthority.hunt_repair_continuation.fingerprint),'KRM_HUNT_ATTACH_SOURCE');
      const refs=[...Object.keys(HUNT_RUNNING_RECOVERY.retained).map(f=>reference(ctx.root,at(ctx.txRoot,f))),
        reference(ctx.root,at(ctx.root,KRM_LEASE)),reference(ctx.root,at(ctx.txRoot,'executor.lock.json')),
        ...ctx.bundle.native.map(r=>reference(ctx.root,at(ctx.root,r.path))),...ctx.bundle.config.map(r=>reference(ctx.root,at(ctx.root,r.path)))];
      const predecessor={
        'hunt-attach-intent.json':'7111B1806372C8BFAF55558E7574353E07A59408C806C064F4F0A7695E593B68',
        'hunt-attach-task-claim.json':'6762BC5A94EACF505C3F1D69D7C607043913556195A7DE3BC1A786984911D1CD',
        'hunt-attach-transport-failed.json':'E5125259AC8AA92C53FB4A46AFF33F9B68133EC688A3DB0235B396A6E7BB0034'};
      for(const [leaf,digest] of Object.entries(predecessor)) {
        const file=at(ctx.txRoot,'recovery/'+leaf);
        check(sameHash(hash(file),digest),'KRM_HUNT_ATTACH_PREDECESSOR_CHANGED');refs.push(reference(ctx.root,file));
      }
      for(const leaf of ['hunt-attach-task-started.json','hunt-attach-start.json','hunt-attach-result.json','hunt-attach-failed.json'])
        check(!exists(at(ctx.txRoot,'recovery/'+leaf)),'KRM_HUNT_ATTACH_PREDECESSOR_RAN');
      writeNew(at(ctx.txRoot,'recovery/hunt-attach-successor-v1/hunt-attach-intent.json'),{...attach,refs,
        source_files:fp.files.map(r=>({path:at(toolRoot,r.path),sha256:r.sha256})),
        sentinel_source:{path:at(ctx.root,'ops/ro-stack/runtime-procdump-sidecar.lib.ps1'),sha256:'F94E908F236B9D896E41CCE76C22D0B444C669381C9EF5AAF0563F37F13A46AD'}});
      await a.attachProcDump();
      claimHuntRunningRecovery(ctx,await a.snapshot(),opts);
    }
    await prepare(ctx,a);
    if(action==='finalize' || exists(at(ctx.txRoot,'final-receipt.json')))
      return await finalize(ctx,a,{acceptanceFile,acceptanceSha256,afterDurable});
    ctx.assertOwned();verifyRollback(ctx);
    for(const s of stagesFor(ctx.bundle)) {
      stage=s;ctx.assertOwned();if(huntBootClaim(ctx))assertHuntBootBudget(ctx);
      const j=journal(ctx),receiptFile=stagePath(ctx,s);
      if(exists(receiptFile)) {
        if(j.stages[s])verifyReference(ctx.root,j.stages[s]);
        const r=read(receiptFile);await verifyCompleted(ctx,a,s,r);
        if(!j.stages[s])save(ctx,{...j,stages:{...j.stages,[s]:reference(ctx.root,receiptFile)}});
        continue;
      }
      check(!j.stages[s],'KRM_COMPLETED_RECEIPT_MISSING');
      if(adoptsStage(ctx.bundle,s)) {
        check(!exists(intentPath(ctx,s)),'KRM_ADOPTION_INTENT_CONFLICT');
        const r=bind(ctx,{stage:s,result:'COMPLETE',actual:adoption(ctx,s),
          recovery_decision:'ADOPT_VERIFIED_COMPLETE_NO_REPLAY',completed_at:now()});
        await verifyCompleted(ctx,a,s,r);ctx.assertOwned();writeNew(receiptFile,r);
        if(afterDurable)await afterDurable('receipt:'+s,ctx);
        save(ctx,{...j,stages:{...j.stages,[s]:reference(ctx.root,receiptFile)}});
        if(afterDurable)await afterDurable('stage:'+s,ctx);
        continue;
      }
      let reissued=null,sql4Recovery=null;
      if(exists(intentPath(ctx,s))) {
        // A durable child completion is sufficient to reconcile a crashed
        // parent without calling the mutation entry again.
        const child=at(ctx.txRoot,(s==='assets'||s==='web')?'payload/'+s+'/deploy-receipt.json':'authority/'+s+'.json');
        if(exists(child)) {
          const raw=read(child),actual=(s==='assets'||s==='web')?{receipt:reference(ctx.root,child)}:raw.actual;
          if(s==='assets' && ctx.bundle.asset_delta)actual.adoption=adoption(ctx,s);
          if(s!=='assets'&&s!=='web') {
            // Native adapter v1 binds lease/tx/bundle but predates numerical
            // fences. Validate its identity explicitly; the parent receipt
            // gains the live generation only under current ownership.
            check(raw.stage===s && raw.result==='COMPLETE' && raw.transaction_id===ctx.transactionId &&
              raw.lease_id===ctx.lease.lease_id && raw.owner_task_id===KRM.owner && sameHash(raw.bundle_sha256,ctx.bundleHash),
              'KRM_STAGE_RECEIPT_IDENTITY_CHANGED');
          }
          const r=bind(ctx,{stage:s,result:'COMPLETE',expected:read(intentPath(ctx,s)).expected,actual,
            recovery_decision:'RECONCILED_DURABLE_CHILD_RECEIPT_NO_REPLAY',completed_at:now()});
          await verifyCompleted(ctx,a,s,r);writeNew(receiptFile,r);
          save(ctx,{...j,stages:{...j.stages,[s]:reference(ctx.root,receiptFile)}});continue;
        }
        if(s==='assets'&&isG108AssetsRecovery(ctx)){
          check(action==='resume','KRM_G108_RESUME_ONLY');
          reissued=claimG108AssetsAttempt(ctx,await observe(ctx,a,s),phaseRows(ctx.bundle,s));
        }else if(s==='assets'&&isG111AssetsRecovery(ctx)){
          check(action==='resume','KRM_G111_RESUME_ONLY');
          reissued=claimG111AssetsReissue(ctx,{assets:await observe(ctx,a,s),web:actualFiles(ctx.root,phaseRows(ctx.bundle,'web'))});
        }else if(s==='sql-4'&&isG108Sql4Recovery(ctx)){
          check(action==='apply'||action==='resume','KRM_G108_SQL4_RECOVERY_ACTION');
          sql4Recovery=await applyG108Sql4Recovery(ctx,a,{intentFile:intentPath(ctx,s),
            beforeApply:async()=>{assertRuntime(await a.snapshot());verifyRollback(ctx);}});
          reissued={expected:sql4Recovery.before};
        }else{
        if(!(s==='native' && (isSuccessor10Recovery(ctx)||isSuccessor16Recovery(ctx)||isG108Recovery(ctx)||isG108ServiceNativeRecovery(ctx)||isHuntNativeRecovery(ctx))))throw Error('KRM_AMBIGUOUS_STAGE_STOP_RECOVER:'+s);
        // G8L-86: reissue only when the durable intent proves nothing started.
        const intent=read(intentPath(ctx,s)),observed=await observe(ctx,a,s);
        check(intent.stage===s && intent.transaction_id===ctx.transactionId && sameHash(intent.bundle_sha256,ctx.bundleHash) &&
          (huntRunningClaim(ctx)?(assertHuntRunningGeneration(ctx,observed.runtime),true):huntBootClaim(ctx)?(assertHuntBootRuntime(observed.runtime,'database'),true):nativeNotStarted(intent.expected,observed)),'KRM_AMBIGUOUS_STAGE_STOP_RECOVER:'+s);
        if(isHuntNativeRecovery(ctx)&&!huntBootClaim(ctx)) {
          check(action==='apply'&&expectedRevision===8&&expectedFence===32&&leaseId===ctx.lease.lease_id,'KRM_HUNT_NATIVE_ARGUMENTS');
          claimHuntNativeRecovery(ctx,observed,{proofFile,proofSha256,authority:executionAuthority});
        }
        if(isSuccessor16Recovery(ctx)) {
          check(action==='resume','KRM_S16_RESUME_ONLY');
          claimS16NativeAttempt(ctx,{admissionFile,admissionSha256,observed});
        }
        if(isG108Recovery(ctx)){
          check(action==='resume','KRM_G108_RESUME_ONLY');
          claimG108NativeAttempt(ctx,observed);
        }
        if(isG108ServiceNativeRecovery(ctx)){
          check(action==='apply'||action==='resume','KRM_G108_SERVICE_NATIVE_RECOVERY_ACTION');
          claimG108ServiceNativeRecovery(ctx,observed);
        }
        if(!huntPostcopyClaim(ctx)){
        // The first attempt may have staged copies only. Keep them as evidence
        // after proving every backup still equals the untouched Production byte.
        const staging=at(ctx.txRoot,'native-authority');let superseded=null;
        if(exists(staging)) {
          const pre=read(at(staging,'preimages.json'));
          if(isG108Recovery(ctx))verifyG108Staging(ctx,intent);
          else check(pre.transaction_id===ctx.transactionId && Array.isArray(pre.artifacts) && pre.artifacts.length>0 &&
            pre.artifacts.every(x=>intent.expected.files.some(f=>f.path===x.path && sameHash(f.sha256,x.sha256)) &&
              sameHash(hash(at(staging,x.backup)),x.sha256)),'KRM_AMBIGUOUS_STAGE_STOP_RECOVER:'+s);
          superseded='native-authority.superseded-'+randomUUID();fs.renameSync(staging,at(ctx.txRoot,superseded));
        }
        writeNew(at(ctx.txRoot,'recovery/native-not-started-'+randomUUID()+'.json'),bind(ctx,{stage:s,result:huntBootClaim(ctx)?'REBOOT_STOPPED_VERIFIED':'NOT_STARTED_VERIFIED',
          intent:reference(ctx.root,intentPath(ctx,s)),observed,superseded_staging:superseded,
          recovery_decision:'REISSUE_NATIVE_WITH_ORIGINAL_INTENT',at:now()}));
        }
        reissued=intent;
        }
      }
      const bootState=await a.snapshot();if(huntBootClaim(ctx)&&bootState.dashboard_pid===0)assertHuntBootRuntime(bootState,s==='native'&&!huntRunningClaim(ctx)?'database':'native');else assertRuntime(bootState);verifyRollback(ctx);
      const expected=reissued?reissued.expected:await observe(ctx,a,s);
      if(s.startsWith('sql-'))check(sqlStateAllowed(ctx.contract||historicalKrm,Number(s.slice(4)),expected.state,0),'KRM_SQL_EXPECTED_BEFORE');
      else assertFiles(ctx.root,phaseRows(ctx.bundle,s),s==='native'&&huntPostcopyClaim(ctx)?'sha256':'preimage_sha256');
      if(!reissued)writeNew(intentPath(ctx,s),bind(ctx,{stage:s,expected,started_at:now(),
        recovery_decision:'STOP_IF_NO_AUTHORITATIVE_COMPLETION',rollback_contract:j.rollback}));
      if(afterDurable)await afterDurable('intent:'+s,ctx);
      ctx.assertOwned();let actual;
      if(s.startsWith('sql-')) {
        const applied=sql4Recovery?sql4Recovery.applied:await a.applySql(Number(s.slice(4)));actual=await a.inspectSql(Number(s.slice(4)));
        actual={...actual,before:expected,rollback:KRM.rollback.sql,automatic_destructive_sql:false,
          ...(sql4Recovery?{one_shot_recovery:sql4Recovery.claim}:{}),
          ...(Number(s.slice(4))>=3?{additive_sql_retention:krmAdditiveSqlRetention(ctx.contract||historicalKrm,Number(s.slice(4)))}:{}),
          ...(applied?.sha256?{path:applied.path,sha256:applied.sha256}:{})};
        check(actual.state==='AFTER','KRM_SQL_POSTCONDITION_FAILED');
      } else if(s==='config')actual=await applyRolloverConfig(ctx,afterDurable);
      else if(s==='native') {if(ctx.bundle.config)assertFiles(ctx.root,ctx.bundle.config);actual=await a.applyNative();}
      else {
        if(s==='assets' && ctx.bundle.asset_delta) {verifyAdoption(ctx.bundle,ctx.bundleRoot,s,adoption(ctx,s),ctx.contract||historicalKrm);assertFiles(ctx.root,ctx.bundle.asset_delta.adopted);}
        actual=a.applyPayload?await a.applyPayload(s):runPayload(ctx,s);
        if(s==='assets' && ctx.bundle.asset_delta)actual.adoption=adoption(ctx,s);
      }
      const r=bind(ctx,{stage:s,result:'COMPLETE',expected,actual,
        recovery_decision:'SKIP_CONFIRMED_STAGE_ON_RESUME',completed_at:now()});
      await verifyCompleted(ctx,a,s,r);
      // The side-effect receipt precedes the journal update. Resume imports it
      // if the parent died in this exact durability gap.
      writeNew(receiptFile,r);
      if(afterDurable)await afterDurable('receipt:'+s,ctx);
      save(ctx,{...j,stages:{...j.stages,[s]:reference(ctx.root,receiptFile)}});
      if(afterDurable)await afterDurable('stage:'+s,ctx);
    }
    const j=journal(ctx);if(j.status!=='APPLIED')save(ctx,{...j,status:'APPLIED'});
    return {result:'APPLIED_AWAITING_ACCEPTANCE',transaction_id:transactionId,lease_id:ctx.lease.lease_id,
      bundle_sha256:ctx.bundleHash,stages:stagesFor(ctx.bundle),...fence(ctx),lease_released:false,production_drift:'OPEN'};
  } catch(error) {
    let actual=null;try{actual={files:actualFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.files,...(ctx.bundle.config||[])])};}catch{}
    failure(ctx,stage,error,actual);throw error;
  } finally {release();}
}

function acceptance(ctx,file,sha256) {
  const KRM=g108JobEffectiveContract(ctx.contract||historicalKrm,g108JobWebAmendment(ctx));
  check(file && sha256 && sameHash(hash(file),sha256),'KRM_ACCEPTANCE_REQUIRED');
  const a=read(file);
  check(a.schema_version==='krm-acceptance-v1' && a.transaction_id===ctx.transactionId &&
    a.lease_id===ctx.lease.lease_id && sameHash(a.bundle_sha256,ctx.bundleHash) && equal(a.release,identities(KRM)),'KRM_ACCEPTANCE_IDENTITY_INVALID');
  // The G111 follow-up disposition is valid only under the live fence it was granted for.
  if(a.gates?.user_visual?.pass===false&&a.transaction_id===G111_VISUAL_FOLLOWUP.transaction_id)
    check(ctx.lease.fencing_generation===G111_VISUAL_FOLLOWUP.fencing_generation,'KRM_G111_VISUAL_FOLLOWUP_FENCE');
  if(a.transaction_id===G111B_TECHNICAL_CLOSURE.transaction_id)
    assertG111BClosureBinding(a,{transaction_id:ctx.transactionId,owner_task_id:ctx.bundle.owner_task_id,
      lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,
      release_digest:ctx.v2ReleaseData?.digest});
  if(a.transaction_id===G112_TECHNICAL_CLOSURE.transaction_id)
    assertG112ClosureBinding(a,{transaction_id:ctx.transactionId,owner_task_id:ctx.bundle.owner_task_id,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,release_digest:ctx.v2ReleaseData?.digest});
  if(a.transaction_id===G106_TECHNICAL_CLOSURE.transaction_id)
    assertG106ClosureBinding(a,{transaction_id:ctx.transactionId,owner_task_id:ctx.bundle.owner_task_id,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,release_digest:ctx.v2ReleaseData?.digest});
  if(a.transaction_id===G105_TECHNICAL_CLOSURE.transaction_id)
    assertG105ClosureBinding(a,{transaction_id:ctx.transactionId,owner_task_id:ctx.bundle.owner_task_id,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,release_digest:ctx.v2ReleaseData?.digest});
  if(a.transaction_id===HUNT_TECHNICAL_CLOSURE.transaction_id)
    assertHuntClosureBinding(a,{transaction_id:ctx.transactionId,owner_task_id:ctx.bundle.owner_task_id,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,release_digest:ctx.v2ReleaseData?.digest});
  if(a.transaction_id===REFINE_TECHNICAL_CLOSURE.transaction_id)
    assertRefineClosureBinding(a,{transaction_id:ctx.transactionId,owner_task_id:ctx.bundle.owner_task_id,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,release_digest:ctx.v2ReleaseData?.digest});
  verifyAcceptanceGates(a,path.dirname(file),KRM);
  return a;
}
// Used by finalize after authority/acceptance checks; exact refine NOT_RUN evidence has no screenshots.
export function sealAcceptanceEvidence(ctx,accepted,acceptanceFile){
  const refineNotRun=accepted.transaction_id===REFINE_TECHNICAL_CLOSURE.transaction_id;
  if(refineNotRun)verifyAcceptanceGates(accepted,path.dirname(acceptanceFile),ctx.contract);
    const sealed=at(ctx.txRoot,'acceptance.json');
    // Copy supporting facts too, so terminal verification never depends on an
    // external mutable acceptance directory.
    const copied=structuredClone(accepted);
    for(const key of Object.keys(copied.gates)) {
      const ref=copied.gates[key].evidence,dest=at(ctx.txRoot,'acceptance/'+key+'.json');
      if(key==='browser'&&!refineNotRun&&copied.gates.user_visual.pass===false&&copied.transaction_id!==G112_TECHNICAL_CLOSURE.transaction_id){
        const browser=verifyReference(path.dirname(acceptanceFile),ref);
        for(const viewport of ['desktop','mobile']){
          const screenshot=browser[viewport].screenshot,target=at(ctx.txRoot,'acceptance/'+viewport+
            ([G111B_TECHNICAL_CLOSURE.transaction_id,G106_TECHNICAL_CLOSURE.transaction_id,G105_TECHNICAL_CLOSURE.transaction_id,HUNT_TECHNICAL_CLOSURE.transaction_id].includes(accepted.transaction_id)?'.jpg':'.png'));
          copyVerified(at(path.dirname(at(path.dirname(acceptanceFile),ref.path)),screenshot.path),target,screenshot.sha256);
          browser[viewport].screenshot=relocatedScreenshotReference(accepted.transaction_id,screenshot,reference(path.dirname(dest),target));
        }
        if(exists(dest))check(equal(read(dest),browser),'KRM_ACCEPTANCE_CHANGED');else writeNew(dest,browser);
      }else copyVerified(at(path.dirname(acceptanceFile),ref.path),dest,ref.sha256);
      copied.gates[key].evidence=reference(ctx.txRoot,dest);
    }
    if(exists(sealed))check(equal(read(sealed),copied),'KRM_ACCEPTANCE_CHANGED');else writeNew(sealed,copied);
  return {sealed,copied};
}
async function finalize(ctx,a,{acceptanceFile,acceptanceSha256,afterDurable}) {
  const KRM=ctx.contract||historicalKrm;
  const finalPath=at(ctx.txRoot,'final-receipt.json'),j=journal(ctx);
  if(!exists(finalPath)) {
    ctx.assertOwned();check(j.status==='APPLIED' && stagesFor(ctx.bundle).every(s=>j.stages[s]),'KRM_APPLY_INCOMPLETE');
    for(const s of stagesFor(ctx.bundle))await verifyCompleted(ctx,a,s,verifyReference(ctx.root,j.stages[s]));
    const health=assertRuntime(await a.snapshot());verifyRollback(ctx);
    const accepted=acceptance(ctx,acceptanceFile,acceptanceSha256);
    const {sealed,copied}=sealAcceptanceEvidence(ctx,accepted,acceptanceFile);
    const hub=g108HubAmendment(ctx),job=g108JobWebAmendment(ctx),effective=g108JobEffectiveContract(KRM,job);
    const acceptedResults=verifyAcceptanceGates(copied,ctx.txRoot,effective);
    const receipt=bind(ctx,{schema_version:'krm-deployment-receipt-v1',deploy_id:ctx.transactionId,result:'PROMOTED',
      ...(hub?{config_amendment:hub.reference,effective_config_identity:hub.identity,
        risk_acceptance:hub.risk_acceptance,persistence_status:hub.persistence_status}:{}),
      ...(job?{web_amendment:job.reference,effective_release:identities(effective)}:{}),
      release:identities(KRM),web_git_sha:effective.web.accepted_source_sha,native_git_sha:KRM.native.accepted_source_sha,
      asset_git_sha:KRM.assets.git_sha,bundle:reference(ctx.root,at(ctx.txRoot,'bundle/bundle.json')),
      rollback_contract:j.rollback,stages:j.stages,acceptance:reference(ctx.root,sealed),
      ...(ctx.bundle.native_mode==='ADOPT'?{runtime_generation:reference(ctx.root,at(ctx.bundleRoot,
        predecessorNativeRecovery(ctx.bundle,ctx.bundleRoot).generation.path))}:
        recoveryGeneration(ctx)?{runtime_generation:recoveryGeneration(ctx).reference}:{}),
      ...(ctx.bundle.predecessor?{handoff:reference(ctx.root,at(ctx.txRoot,'handoff.complete.json'))}:{}),
      live_acceptance_results:acceptedResults,runtime:health,openkore_runtime_count:0,
      previous_receipt:ctx.bundle.rollback.previous_receipt,accepted_capabilities:ctx.baseline.accepted_capabilities,
      history_preserved:true,deployed_at:now(),...(ctx.v2ReleaseData?releaseReceiptIdentity(ctx.v2ReleaseData):{}),
      ...acceptanceVerifierIdentity(ctx.executionAuthority?.acceptance_continuation||acceptedResults.user_visual?.disposition==='NOTIFICATION_ONLY'
        ?ctx.executionAuthority:null)});
    writeNew(finalPath,receipt);if(afterDurable)await afterDurable('final-receipt',ctx);
  }
  const receipt=read(finalPath);verifyKrmFinalReceipt(receipt,ctx.root,{contract:ctx.contract,closureOptions:ctx.closureOptions});
  // Re-prove health even after a final receipt / state-write interruption.
  assertRuntime(await a.snapshot());for(const s of stagesFor(ctx.bundle))await verifyCompleted(ctx,a,s,verifyReference(ctx.root,receipt.stages[s]));
  const state=read(at(ctx.root,STATE)),ref=reference(ctx.root,finalPath);
  if(state.current_deploy_id!==ctx.transactionId) {
    own(ctx);check(state.current_deploy_id===ctx.baseline.current_deploy_id,'KRM_FINAL_STATE_CONFLICT');
    const map=ctx.bundle.native.find(r=>r.path.endsWith('/map-server.exe'));
    atomic(at(ctx.root,STATE),{...state,current_deploy_id:ctx.transactionId,current_web_git_sha:receipt.web_git_sha,
      current_native_git_sha:receipt.native_git_sha,current_asset_git_sha:receipt.asset_git_sha,
      ...(receipt.web_amendment?{web_amendment:receipt.web_amendment,effective_release:receipt.effective_release}:{}),
      current_native_binary_sha256:map.sha256,native_binaries:ctx.bundle.native.filter(r=>r.path.endsWith('.exe')).map(({path,sha256})=>({path,sha256})),
      ...(receipt.config_amendment?{config_amendment:receipt.config_amendment,effective_config_identity:receipt.effective_config_identity,
        risk_acceptance:receipt.risk_acceptance,persistence_status:receipt.persistence_status}:{}),
      last_deploy_receipt:ref.path,last_deploy_receipt_sha256:ref.sha256,deployment_disposition:'PROMOTED',
      production_drift:'CLOSED',drift_reason:null,pending_krm_transaction:null,deployment_lease:'RELEASE_PENDING',
      live_acceptance_results:receipt.live_acceptance_results,runtime_snapshot:receipt.runtime,
      ...(ctx.v2ReleaseData?{last_successful_product_version:{product_version:ctx.v2ReleaseData.cutover.product_version,deploy_id:ctx.transactionId,fence:ctx.lease.fencing_generation,receipt_sha256:ref.sha256,manifest_digest:ctx.v2ReleaseData.digest},
        latest_deployment_transaction_state:{transaction_id:ctx.transactionId,status:'FINALIZED',fence:ctx.lease.fencing_generation,revision:j.revision+1,receipt_sha256:ref.sha256}}:{})});
    if(afterDurable)await afterDurable('final-state',ctx);
  } else check(state.last_deploy_receipt===ref.path && sameHash(state.last_deploy_receipt_sha256,ref.sha256) &&
    state.production_drift==='CLOSED','KRM_TERMINAL_STATE_CHANGED');
  // All shared-state writes finish while the exact deployment lease is still
  // held. Once the lease directory disappears, only this transaction's own
  // immutable history may be completed; a successor owns shared state then.
  const closingState=read(at(ctx.root,STATE));
  if(closingState.deployment_lease!=='RELEASED') {
    check(equal(read(at(ctx.root,KRM_LEASE)),ctx.lease) && closingState.current_deploy_id===ctx.transactionId &&
      sameHash(closingState.last_deploy_receipt_sha256,ref.sha256),'KRM_FINAL_STATE_CONFLICT');
    atomic(at(ctx.root,STATE),{...closingState,deployment_lease:'RELEASED'});
  }
  if(afterDurable)await afterDurable('released-state',ctx);
  const pending=at(ctx.root,KRM_PENDING);
  if(exists(pending)) {
    const p=read(pending);check(p.transaction_id===ctx.transactionId && p.lease_id===ctx.lease.lease_id,'KRM_PENDING_NOT_OWNED');
    fs.unlinkSync(pending);
  }
  if(afterDurable)await afterDurable('pending-closed',ctx);
  const leaseFile=at(ctx.root,KRM_LEASE),leaseDir=path.dirname(leaseFile);
  if(exists(leaseFile)) {
    const l=read(leaseFile);check(l.lease_id===ctx.lease.lease_id && l.transaction_id===ctx.transactionId,'KRM_RELEASE_LEASE_NOT_OWNED');
    // A release receipt must exist before the exclusive lease disappears.
    const releaseFile=at(ctx.txRoot,'lease-released.json');
    if(!exists(releaseFile))writeNew(releaseFile,bind(ctx,{terminal_receipt:ref,released_at:now()}));
    fs.unlinkSync(leaseFile);
  } else check(exists(at(ctx.txRoot,'lease-released.json')),'KRM_LEASE_MISSING_WITHOUT_RELEASE_RECEIPT');
  if(exists(leaseDir)){check(fs.readdirSync(leaseDir).length===0,'KRM_LEASE_DIRECTORY_NOT_EMPTY');fs.rmdirSync(leaseDir);}
  if(afterDurable)await afterDurable('lease-released',ctx);
  save(ctx,{...journal(ctx),status:'FINALIZED',final_receipt:ref});
  writeNew(at(ctx.txRoot,'closed.json'),bind(ctx,{receipt:ref,closed_at:now()}));
  return {result:'FINALIZED',transaction_id:ctx.transactionId,receipt:ref,lease_released:true,
    ...(receipt.live_acceptance_results?.product_pass===false?{technical_only:true,product_pass:false,
      disposition:receipt.live_acceptance_results.disposition}:{}),
    terminal_drift:'CLOSED',production_drift:read(at(ctx.root,STATE)).production_drift};
}

// Payload and original Native gates are read-only. The operational recovery
// gate consumes one durable launch claim under the same executor and lease.
export function executorGate({root,transactionId,phase,owner,leaseId,nativeAction,webRecovery=false,testMode=false}) {
  const liveAuthority=assertV2TransactionAuthority({root,transactionId,owner,testMode});
  if(fs.existsSync(at(transactionPath(root,transactionId),'abort/intent.json')))
    return abortNativeGate({root,transactionId,owner,leaseId,nativeAction,phase,testMode});
  const ctx=context(root,transactionId,testMode);check(owner===ctx.bundle.owner_task_id,'KRM_OWNER_MISMATCH');ctx.assertOwned();verifyRollback(ctx);
  const stages=stagesFor(ctx.bundle),s=phase||'native';check(stages.includes(s),'KRM_GATE_PHASE_INVALID');
  const j=journal(ctx),index=stages.indexOf(s);
  if(phase==='web'&&webRecovery&&transactionId===G108_HUB_CORRECTION.transaction_id){
    const p=G108_JOB_WEB,dir=at(ctx.txRoot,p.directory),claim=read(at(ctx.txRoot,'executor.lock.json'));
    const intent=jobWebIntent(ctx,liveAuthority,claim,{unclaimed:true});
    const source=verifyG108JobSource();assertFiles(ctx.root,[p.row],'preimage_sha256');
    writeNew(at(dir,'payload-claim.json'),bind(ctx,{intent:reference(ctx.root,at(dir,'intent.json')),executor_claim:claim,at:now()}));
    return {eligible:true,transaction_id:transactionId,lease_id:ctx.lease.lease_id,owner_task_id:owner,
      bundle_sha256:ctx.bundleHash,manifest_sha256:ctx.bundle.manifest.sha256,phase,...fence(ctx),
      g108_dashboard:intent.dashboard,web_recovery:p.directory,g108_job_web:p,amendment_manifest:intent.manifest,
      admitted_tooling_sha:liveAuthority.g108_amendment.executor_sha,
      control_files:[reference(ctx.root,at(dir,'intent.json')),intent.manifest,reference(ctx.root,at(dir,'payload-claim.json'))],
      receipt_path:at(dir,'payload/web/deploy-receipt.json'),predeploy_baseline:ctx.baseline.current_deploy_id,files:[{...p.row,source}]};
  }
  const hubIntent=at(ctx.txRoot,G108_HUB_CORRECTION.directory+'/intent.json');
  if(!phase&&exists(hubIntent)){
    const p=assertG108HubCorrectionIdentity(ctx),dir=path.dirname(hubIntent),intent=read(hubIntent);
    check(equal(liveAuthority,intent.source_authority),'KRM_G108_HUB_AUTHORITY_CHANGED');
    check(leaseId===p.lease_id,'KRM_G108_HUB_GATE_OWNER');
    const claim=read(at(ctx.txRoot,'executor.lock.json'));
    validateG108HubLifecycle({ctx,journal:j,journalHash:hash(at(ctx.txRoot,'journal.json')),intent,claim,action:nativeAction,
      claimed:exists(at(dir,nativeAction+'-claim.json')),completed:exists(at(dir,'result.json')),failed:exists(at(dir,'failure.json')),
      saved:exists(at(dir,'saved.json'))?read(at(dir,'saved.json')):null});
    try{process.kill(claim.pid,0);}catch{throw Error('KRM_G108_HUB_EXECUTOR_NOT_ACTIVE');}
    assertFiles(ctx.root,ctx.bundle.native);
    const config=nativeAction==='stop'?ctx.bundle.config:g108HubEffectiveConfig(ctx.bundle,p.rows);
    assertFiles(ctx.root,config);
    if(nativeAction==='start')check(validateG108QualifiedShutdown(verifyReference(ctx.root,reference(ctx.root,at(dir,'saved.json'))),intent.risk_acceptance)&&
      p.rows.every((r,i)=>sameHash(read(at(dir,'file-'+i+'.json')).sha256,r.after)),'KRM_G108_HUB_SAVE_REQUIRED');
    const claimed=at(dir,nativeAction+'-claim.json');
    check(!exists(claimed),'KRM_G108_HUB_LIFECYCLE_ALREADY_CLAIMED');
    writeNew(claimed,{intent:reference(ctx.root,hubIntent),executor_claim:claim,action:nativeAction,claimed_at:now()});
    return {eligible:true,transaction_id:ctx.transactionId,lease_id:leaseId,...fence(ctx),
      g108_original_runtime:nativeAction==='stop'?intent.runtime_before:undefined,
      g108_hub_correction:{directory:p.directory,effective_config_identity:krmDigest(JSON.stringify(g108HubEffectiveConfig(ctx.bundle,p.rows)))}};
  }
  const recoveryNative=!phase && nativeAction==='recover';
  if(recoveryNative) {
    check(exists(at(ctx.txRoot,'executor.lock.json')),'KRM_RECOVERY_EXECUTOR_NOT_ACTIVE');
    const claim=read(at(ctx.txRoot,'executor.lock.json'));
    check(claim.transaction_id===ctx.transactionId,'KRM_RECOVERY_EXECUTOR_CLAIM_INVALID');
    try{process.kill(claim.pid,0);}catch{throw Error('KRM_RECOVERY_EXECUTOR_NOT_ACTIVE');}
    check(s==='native' && leaseId===ctx.lease.lease_id && j.status==='APPLIED' && j.revision===10 &&
      stages.every(x=>j.stages[x] && exists(stagePath(ctx,x))) && exists(recoveryAttemptPath(ctx)) &&
      !exists(recoveryResultPath(ctx)) && !exists(at(ctx.txRoot,'operational-recovery/failure.json')),
      'KRM_RECOVERY_GATE_NOT_AUTHORIZED');
    const attempt=read(recoveryAttemptPath(ctx));
    check(attempt.transaction_id===ctx.transactionId && attempt.lease_id===ctx.lease.lease_id &&
      attempt.fencing_generation===ctx.lease.fencing_generation && equal(attempt.stages,j.stages) &&
      attempt.max_sequences===1 && /^[a-f0-9-]{36}$/i.test(attempt.runtime_generation_id||'') &&
      attempt.executor_claim?.pid===claim.pid &&
      attempt.executor_claim?.token===claim.token && !exists(at(ctx.txRoot,'operational-recovery/launch-claim.json')),
      'KRM_RECOVERY_GATE_ATTEMPT_CHANGED');
    assertFiles(ctx.root,[...ctx.bundle.native,...ctx.bundle.files,...(ctx.bundle.config||[])]);
    writeNew(at(ctx.txRoot,'operational-recovery/launch-claim.json'),bind(ctx,{
      schema_version:'krm-operational-recovery-launch-claim-v1',
      attempt:reference(ctx.root,recoveryAttemptPath(ctx)),executor_claim:attempt.executor_claim,
      runtime_generation_id:attempt.runtime_generation_id,claimed_at:now()}));
    return {eligible:true,transaction_id:transactionId,lease_id:leaseId,...fence(ctx),recovery_attempt:reference(ctx.root,recoveryAttemptPath(ctx))};
  }
  check(stages.slice(0,index).every(x=>j.stages[x] && exists(stagePath(ctx,x))) &&
    !j.stages[s] && !exists(stagePath(ctx,s)) && exists(intentPath(ctx,s)),'KRM_STAGE_NOT_AUTHORIZED');
  const intent=read(intentPath(ctx,s));check(intent.lease_id===ctx.lease.lease_id && sameHash(intent.bundle_sha256,ctx.bundleHash),'KRM_INTENT_CHANGED');
  if(ctx.bundle.predecessor)check(intent.fencing_generation===ctx.lease.fencing_generation &&
    sameHash(intent.config_identity_sha256,ctx.bundle.config_identity_sha256),'KRM_INTENT_FENCE_CHANGED');
  check(exists(at(ctx.txRoot,'executor.lock.json')),'KRM_EXECUTOR_NOT_ACTIVE');
  const claim=read(at(ctx.txRoot,'executor.lock.json'));check(claim.transaction_id===ctx.transactionId,'KRM_EXECUTOR_CLAIM_INVALID');
  try{process.kill(claim.pid,0);}catch{throw Error('KRM_EXECUTOR_NOT_ACTIVE');}
  if(!phase&&nativeAction==='attach-procdump') {
    const f=at(ctx.txRoot,'recovery/hunt-attach-successor-v1/hunt-attach-intent.json'),intent=read(f);
    check(isHuntNativeRecovery(ctx)&&leaseId===ctx.lease.lease_id&&equal(intent.source_authority,liveAuthority)&&
      equal(intent.executor_claim,claim)&&Date.now()<=intent.deadline_ms&&!exists(at(ctx.txRoot,'recovery/hunt-attach-successor-v1/hunt-attach-start.json')),
      'KRM_HUNT_ATTACH_INTENT_CHANGED');
    for(const r of intent.refs)check(sameHash(hash(at(ctx.root,r.path)),r.sha256),'KRM_HUNT_ATTACH_RETAINED_CHANGED');
    for(const r of intent.source_files)check(sameHash(hash(r.path),r.sha256),'KRM_HUNT_ATTACH_SOURCE');
    return {eligible:true,hunt_attach:{path:f,sha256:hash(f)}};
  }
  if(phase) {
    check(['assets','web'].includes(phase),'KRM_PAYLOAD_PHASE_INVALID');
    if(phase==='assets' && ctx.bundle.asset_delta) {verifyAdoption(ctx.bundle,ctx.bundleRoot,phase,adoption(ctx,phase),ctx.contract||historicalKrm);assertFiles(ctx.root,ctx.bundle.asset_delta.adopted);}
    if(webRecovery){
      check(phase==='web','KRM_WEB_RECOVERY_WEB_ONLY');
      const attempt=verifyWebAttempt(ctx);
      check(j.status==='READY' && j.revision===8 && equal(attempt.executor_claim,claim) &&
        !exists(at(ctx.txRoot,WEB_RECOVERY_DIR+'/payload/web/deploy-intent.json')),
        'KRM_WEB_RECOVERY_GATE_ATTEMPT_CHANGED');
      check(equal(inspectWebRecoveryHistory(ctx,j),attempt.history),'KRM_WEB_RECOVERY_GATE_HISTORY_CHANGED');
    }
    const boot=huntBootClaim(ctx)?claimHuntBootAction(ctx,claim,phase,liveAuthority):null;
    const rows=phaseRows(ctx.bundle,phase);assertFiles(ctx.root,rows,'preimage_sha256');
    return {eligible:true,transaction_id:transactionId,lease_id:ctx.lease.lease_id,owner_task_id:owner,
      bundle_sha256:ctx.bundleHash,manifest_sha256:ctx.bundle.manifest.sha256,phase,...fence(ctx),
      ...(boot?{hunt_boot:{...boot.authorization,deadline_ms:boot.deadline_ms}}:{}),
      ...(isG108AssetsRecovery(ctx)?{g108_dashboard:g108DashboardProof(ctx,phase,true)}:{}),
      ...(phase==='assets'&&isG108AssetsContinuation(ctx)?{g108_staging_root:g108RetainedStaging(ctx)}:{}),
      ...(webRecovery?{web_recovery:WEB_RECOVERY_DIR,admitted_tooling_sha:ctx.webRecoveryTooling?.git_sha||'isolated'}:{}),
      receipt_path:at(ctx.txRoot,(webRecovery?WEB_RECOVERY_DIR+'/':'')+'payload/'+phase+'/deploy-receipt.json'),predeploy_baseline:ctx.baseline.current_deploy_id,
      files:rows.map(r=>({...r,source:r.sha256===null?null:at(ctx.bundleRoot,r.source)}))};
  }
  check(leaseId===ctx.lease.lease_id && ['start','stop','database-bootstrap'].includes(nativeAction),'KRM_NATIVE_GATE_ARGUMENTS');
  check(ctx.bundle.native_mode!=='ADOPT','KRM_ADOPTED_NATIVE_MUTATION_FORBIDDEN');
  if(ctx.bundle.config)assertFiles(ctx.root,ctx.bundle.config);
  assertFiles(ctx.root,ctx.bundle.native,nativeAction==='start'?'sha256':'preimage_sha256');
  if(isSuccessor16Recovery(ctx))claimS16NativeAction(ctx,claim,nativeAction);
  if(isG108Recovery(ctx))claimG108NativeAction(ctx,claim,nativeAction);
  const boot=huntBootClaim(ctx)?claimHuntBootAction(ctx,claim,nativeAction,liveAuthority):null;
  if(!boot&&isHuntNativeRecovery(ctx))claimHuntNativeAction(ctx,claim,nativeAction,liveAuthority);
  return {eligible:true,transaction_id:transactionId,lease_id:leaseId,...fence(ctx),...(boot?{hunt_boot:{...boot.authorization,deadline_ms:boot.deadline_ms}}:{}),
    ...((isG108Recovery(ctx)||isHuntNativeRecovery(ctx))&&nativeAction==='stop'?{g108_original_runtime:intent.expected.runtime}:{})};
}

async function main(validationProfile) {
  const args=Object.fromEntries(process.argv.slice(2).flatMap((x,i,a)=>x.startsWith('--')?[[x.slice(2),a[i+1]]]:[]));
  const common={root:args['production-root'],transactionId:args.transaction,owner:args.owner,testMode:args['test-mode']==='true',profileRequested:args['validation-profile']==='true'};
  if(args.action==='v2-materialize'){
    check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
    const binding=loadKrmSealBinding({contractFile:args['seal-contract'],contractSha256:args['seal-contract-sha256'],
      releaseFile:args.release,releaseSha256:args['release-sha256'],manifestPath:args.manifest,manifestSha256:args['manifest-sha256'],
      buildReceipt:args['build-receipt'],buildSha256:args['build-receipt-sha256'],owner:common.owner});
    check(common.transactionId===binding.release.release_id,'V2_RELEASE_OWNER');
    if(args.execute!=='true')return {result:'KRM_SEAL_INPUTS_VALIDATED',release_manifest_digest:binding.release.digest,
      producer_contract_sha256:binding.inputs.contractSha256,precheck_executed:false,bundle_created:false,production_touched:false,lease_acquired:false};
    // Capacity is necessary and grants no operation/admission/lease authority.
    const plan=readKrmSealInput(args['capacity-plan'],args['capacity-plan-sha256']),capacity=readKrmSealInput(args['capacity-result'],args['capacity-result-sha256']);
    check(plan.schema==='storage-plan-v1' && plan.operation==='seal' && plan.scope==='NON_PRODUCTION' &&
      plan.owner===binding.inputs.owner && path.resolve(plan.outputRoot)===path.resolve(args.output) &&
      capacity.plan_sha256===args['capacity-plan-sha256'] && capacity.result==='PASS' && capacity.errors?.length===0 &&
      capacity.authority==='CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT','KRM_SEAL_CAPACITY_REQUIRED');
    return sealKrmBundle({manifestPath:args.manifest,nativeRoot:args['native-root'],buildReceipt:args['build-receipt'],
      productionRoot:common.root,owner:common.owner,output:args.output,rollover:true,binding});
  }
  if(args.action==='accelerator-certification'){
    const delay=Number(args['delay-ms']);check(Number.isInteger(delay)&&delay>=0&&delay<=30000,'RUNNER_CERTIFICATION_BOUND');
    await new Promise(resolve=>setTimeout(resolve,delay));
    return {result:'HARMLESS_CERTIFICATION_COMPLETE',production_touched:false,lease_acquired:false,product_success:false};
  }
  if(args.action==='accelerator-runner-worker'){
    const {sessionRunnerWorker}=await import('./krm-session-runner.mjs');
    return sessionRunnerWorker({descriptor:args.descriptor,descriptorSha256:args['descriptor-sha256']});
  }
  if(args.action==='accelerator-runner-status'){
    const {runnerStatus}=await import('./krm-session-runner.mjs');return runnerStatus(args['run-directory']);
  }
  if(args.action==='accelerator-collect'){
    check(args.execute!=='true'&&!common.testMode,'COLLECTOR_READ_ONLY');
    const {collectDeploymentState}=await import('./krm-live-state-collector.mjs');return collectDeploymentState({root:common.root});
  }
  if(args.action==='g95-stale-lock-recovery'){
    check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
    const releaseData=loadRelease(args.release,args['release-sha256']);
    check(common.transactionId===releaseData.release_id&&common.owner===releaseData.owner_task_id,'V2_RELEASE_OWNER');
    const tooling=canonicalLiveAuthority(releaseData,{continuationAction:'finalize'});
    const {recoverG95StaleExecutorLock,liveStaleLockContract}=await import('./krm-g95-stale-lock-recovery.mjs');
    return recoverG95StaleExecutorLock({...common,root:assertRoot(common.root,false),contract:liveStaleLockContract(tooling.authority_sha),
      adoption:tooling.adoption,execute:args.execute==='true',otherLocks,tooling});
  }
  if(args.action==='g95-terminal-resume-lock-recovery'){
    check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
    const releaseData=loadRelease(args.release,args['release-sha256']);
    check(common.transactionId===releaseData.release_id&&common.owner===releaseData.owner_task_id,'V2_RELEASE_OWNER');
    const tooling=canonicalLiveAuthority(releaseData,{continuationAction:'finalize'}),x=tooling.terminal_resume;
    check(x,'G95_TERMINAL_RESUME_NOT_AUTHORIZED');
    const {recoverG95StaleExecutorLock}=await import('./krm-g95-stale-lock-recovery.mjs');
    const {TERMINAL_RESUME_LOCK_RECEIPT}=await import('./krm-g95-terminal-resume.mjs');
    return recoverG95StaleExecutorLock({...common,root:assertRoot(common.root,false),
      contract:{tuple:x.tuple,stale_lock:x.stale_lock,allowed_next_action:x.allowed_action},adoption:tooling.adoption,
      execute:args.execute==='true',otherLocks,tooling,receiptName:TERMINAL_RESUME_LOCK_RECEIPT,
      exactPrefix:{'acceptance.json':x.acceptance_sha256,'terminal.intent.json':x.terminal_intent_sha256}});
  }
  if(['g95-failed-closure-precheck','g95-close-failed'].includes(args.action)){
    check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
    const {precheckG95FailedClosure,closeG95FailedTransaction}=await import('./krm-g95-failed-closure.mjs');
    const input={...common,execute:args.execute==='true',proofFile:args.proof,proofSha256:args['proof-sha256']};
    return args.action==='g95-failed-closure-precheck'?precheckG95FailedClosure(input):closeG95FailedTransaction(input,{lock:lockExecutor});
  }
  if(['v2-preflight','v2-deploy-plan'].includes(args.action)) {
    const {preflightRelease,fixedExecutorIdentity}=await import('./krm-release-data.mjs');
    const input=key=>{check(args[key]&&sameHash(hash(args[key]),args[key+'-sha256']),'V2_INPUT_HASH_CHANGED');return read(args[key]);};
    if(args.action==='v2-deploy-plan'){
      const {deployPlan}=await import('./krm-deploy-plan.mjs');
      return deployPlan({release:input('release'),authority:input('authority'),snapshot:input('snapshot'),planning:input('planning'),
        candidateRoot:args['candidate-root'],executorSha256:fixedExecutorIdentity(path.resolve(here,'../..')).sha256});
    }
    return {...preflightRelease({release:input('release'),authority:input('authority'),snapshot:input('snapshot'),
      candidateRoot:args['candidate-root'],executorSha256:fixedExecutorIdentity(path.resolve(here,'../..')).sha256}),
      evidence_scope:'OFFLINE_HASH_BOUND_SNAPSHOT',production_adoption:false};
  }
  if(args.action?.startsWith('v2-')) {
    check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
    const releaseData=validationProfile.phaseSync('release_load',()=>loadRelease(args.release,args['release-sha256']));
    const postRebootContinuation=args['post-reboot-continuation']==='true';
    validationProfile.phaseSync('entry_authority',()=>{
      const identity=canonicalLiveAuthority(releaseData,{continuationAction:postRebootContinuation?args.action.slice(3):undefined,recoveryAction:args.action.slice(3)});
      assertG111BClosureAction(identity,args.action.slice(3));
      return identity;
    });
    check(common.transactionId===releaseData.release_id&&common.owner===releaseData.owner_task_id,'V2_RELEASE_OWNER');
    const action=args.action.slice(3);
    if(['WEB_ONLY','WEB_PRIVATE_ADD'].includes(releaseData.kind)&&['postapply-precheck','close-failed'].includes(action)){
      const {precheckPostapplyClosure,closePostapply}=await import('./krm-g95-postapply-closure.mjs');
      const input={...common,action,execute:args.execute==='true',proofFile:args.proof,proofSha256:args['proof-sha256']};
      return action==='postapply-precheck'?precheckPostapplyClosure(input):closePostapply(input,{lock:lockExecutor});
    }
    if(['WEB_ONLY','WEB_PRIVATE_ADD'].includes(releaseData.kind)){
      const {executeG95}=await import('./krm-web-only-executor.mjs');
      return executeG95({...common,validationProfile,releaseData,action,postRebootContinuation,execute:args.execute==='true',manifestFile:args.manifest,
        manifestSha256:args['manifest-sha256'],sourceRoot:args['source-root'],privateRoot:args['private-root'],privateReadContract:args['private-read-contract'],candidateRoot:args['candidate-root'],output:args.output,
        testsFile:args.tests,testsSha256:args['tests-sha256'],admissionFile:args.admission,admissionSha256:args['admission-sha256'],
        acceptanceFile:args.acceptance,acceptanceSha256:args['acceptance-sha256']});
    }
    if(['precheck','admit','seal'].includes(action)){
      const bundle=verifyBundle(args.bundle,args['bundle-sha256'],assertRoot(common.root,false),false);
      assertBundleRelease(releaseData,bundle.bundle,args['bundle-sha256'],bundle.manifest,bundle.bundleRoot,bundle.binding);
      check(sameHash(hash(at(common.root,STATE)),bundle.bundle.baseline_sha256)&&read(at(common.root,STATE)).fencing_generation===releaseData.predecessor.transaction.fence,'V2_PREFLIGHT_STATE_STALE');
      return {eligible:true,result:action==='seal'?'SEALED_BUNDLE_VERIFIED':'V2_ADMITTED_BUNDLE_VERIFIED',
        ...releaseReceiptIdentity(releaseData),production_touched:false,lease_acquired:false};
    }
    check(action==='postapply-precheck'||args.execute==='true','KRM_EXPLICIT_EXECUTE_REQUIRED');
    const tx=transactionPath(assertRoot(common.root,false),common.transactionId);
    const mapped=action==='apply'&&!exists(at(tx,'journal.json'))?'rollover':action;
    return executeKrm({...common,action:mapped,bundleFile:args.bundle,bundleSha256:args['bundle-sha256'],
      releaseFile:args.release,releaseSha256:args['release-sha256'],acceptanceFile:args.acceptance,
      acceptanceSha256:args['acceptance-sha256'],admissionFile:args.admission,admissionSha256:args['admission-sha256'],
      expectedRevision:Number(args.revision),leaseId:args['lease-id'],fence:Number(args.fence),proofFile:args.proof,proofSha256:args['proof-sha256']});
  }
  check(['payload-gate','native-gate','composite-precheck','failed-closure-precheck','abort-precheck','abort-reconcile-precheck','cancel-handoff-precheck'].includes(args.action),'V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
  if(args.action?.startsWith('g95-')) {
    check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
    const {executeG95}=await import('./krm-web-only-executor.mjs');
    return executeG95({...common,action:args.action.slice(4),execute:args.execute==='true',
      manifestFile:args.manifest,manifestSha256:args['manifest-sha256'],sourceRoot:args['source-root'],
      candidateRoot:args['candidate-root'],overlaysFile:args.overlays,output:args.output,
      testsFile:args.tests,testsSha256:args['tests-sha256'],admissionFile:args.admission,
      admissionSha256:args['admission-sha256'],acceptanceFile:args.acceptance,
      acceptanceSha256:args['acceptance-sha256']});
  }
  if(args.action==='payload-gate'||args.action==='native-gate')return executorGate({...common,
    phase:args.phase,leaseId:args['lease-id'],nativeAction:args['native-action'],webRecovery:args['web-recovery']==='true'});
  check(!common.testMode,'KRM_TEST_EXECUTION_PROGRAMMATIC_ONLY');
  if(args.action==='failed-closure-precheck')return precheckS16FailedClosure({...common,
    proofFile:args.proof,proofSha256:args['proof-sha256']});
  if(args.action==='seal')return sealKrmBundle({manifestPath:args.manifest,nativeRoot:args['native-root'],
    buildReceipt:args['build-receipt'],productionRoot:common.root,owner:common.owner,output:args.output,rollover:args.rollover==='true'});
  if(args.action==='admit-web-recovery')return admitWebRecovery({...common,testsFile:args.tests,testsSha256:args['tests-sha256'],buildReceipt:args['build-receipt']});
  if(args.action==='admit-native-not-started')return admitS16NativeNotStarted({...common,testsFile:args.tests,testsSha256:args['tests-sha256']});
  if(args.action==='abort-precheck')return precheckKrmAbort({...common,expectedRevision:Number(args.revision),leaseId:args['lease-id'],fence:Number(args.fence)});
  if(args.action==='abort-reconcile-precheck')return precheckKrmAbortReconcile({...common,expectedRevision:Number(args.revision),
    leaseId:args['lease-id'],fence:Number(args.fence),failureSha256:args['failure-sha256']});
  if(args.action==='cancel-handoff-precheck')return cancelAbandonedHandoff({...common,execute:false});
  if(args.action==='composite-precheck')return precheckCompositePredecessor(assertRoot(common.root,common.testMode),
    JSON.parse(fs.readFileSync(args.overlays,'utf8')).web_overlays);
  check(args.execute==='true','KRM_EXPLICIT_EXECUTE_REQUIRED');
  return executeKrm({...common,action:args.action,bundleFile:args.bundle,bundleSha256:args['bundle-sha256'],
    acceptanceFile:args.acceptance,acceptanceSha256:args['acceptance-sha256'],admissionFile:args.admission,admissionSha256:args['admission-sha256'],
    expectedRevision:Number(args.revision),leaseId:args['lease-id'],fence:Number(args.fence),proofFile:args.proof,proofSha256:args['proof-sha256'],
    failureSha256:args['failure-sha256']});
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const profile=profileValidation({phaseEvidence:process.argv.some((v,i,a)=>v==='--phase-evidence'&&a[i+1]==='true')});
  profile.phase('entry',()=>main(profile)).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.log(JSON.stringify({result:'STOP_RECOVER',error:e.message}));process.exitCode=1;});
}
