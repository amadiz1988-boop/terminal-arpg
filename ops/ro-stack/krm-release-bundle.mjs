import {assertDeployablePath} from './local-ingest-policy.mjs';
import {timedSync} from './krm-timing.mjs';
import {createBundleVerificationCache,freezeVerifiedBundle} from './krm-bundle-verification-cache.mjs';
import {registerVerifiedScope,verifiedDigest} from './krm-verified-digest-cache.mjs';
import {FiniteArchiveSeal,finiteBaselineRefs,verifyFiniteArchive,archiveLimits,copySealPlan} from './krm-finite-archive.mjs';
import {auctionWebSchema} from './krm-auction-web-schema.mjs';
import { ACCEPTED_BASELINE_CLOSURE,verifyAcceptedBaseline } from './krm-executor-contract.mjs';
import fs from 'node:fs';
import {enumAppend,withoutEnumAppend} from './krm-enum-append.mjs';
import {isScopedProfile} from './krm-scoped-native-build.mjs';
import {webColumn,sqlSourceRoot} from './krm-web-column.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { KRM, assertKrmTuple,krmSqlSourceSha, krmDigest,krmAdditiveSqlRetention,krmServiceHistoryIndex,krmAuctionSchema,assertKrmSealBinding,assertKrmSealExecutor,restoreKrmSealBinding,krmNativeConfigPaths,withKrmSealCall } from './krm-release-identity.mjs';
import { validateHeader,git } from './web-complete-manifest.mjs';
import { precheckKrmRelease,measureKrmReleasePhase,attachKrmPhaseTimings,KRM_PRODUCTION } from './krm-release-precheck.mjs';
import { inspectExistingNativeBuild } from './krm-successor-contract.mjs';
import { STATE,check,equal,sameHash,hash,read,at,now,writeNew,reference,verifyReference,verifyHistoryReference,identities,assertRoot,predecessorEvidence,predecessorNativeRecovery,
  TERMINAL_KEYS,predecessorLease,predecessorJournalStatus,webOverlays,WEB_OVERLAY_KEYS,effectivePredecessor,
  assertCompositeState,adoptedConfigMatches,configPreimages,verifiedPredecessorOwner,unchangedWebMatches,verifyAdoption } from './krm-executor-contract.mjs';
import {BUNDLE_V2,PREDECESSOR_OBJECTS_V2,predecessorObjectPath,evidenceAlias,
  verifyPredecessorObjects,predecessorReferenceBase,resolveEvidenceFile,indexPredecessorHistory} from './krm-executor-contract.mjs';
import { HUB_FILES,verifyAuctionHubUpdate,isHuntSafetyHubUpdate,verifyHuntSafetyHubUpdate,prepareRolloverConfig,inspectRolloverAssetDelta,verifyKrmCompositeAssetExtension,krmRetirementRows,CURRENT_BASELINE_CLOSURE } from './krm-rollover-admission.mjs';
import { RECOVERY_TRANSACTION,RECOVERY_BUNDLE,verifyRecoveryToolingAmendment } from './krm-runtime-recovery.mjs';

import {WEB_RECOVERY_TRANSACTION,WEB_RECOVERY_BUNDLE,verifyWebRecoveryTooling} from './krm-web-recovery.mjs';
import {S10_TRANSACTION,S10_BUNDLE,verifySuccessor10Amendment} from './krm-successor10-recovery.mjs';
import {S16_TRANSACTION,S16_BUNDLE,verifySuccessor16Amendment} from './krm-successor16-recovery.mjs';
import {G108_PINS,verifyG108Amendment} from './krm-successor16-recovery.mjs';

import {verifyAbortedLineage} from './krm-abort-lineage.mjs';
import {HUNT_REPAIR_CONTINUATION,verifyHuntRepairTooling,verifyAcceptanceContinuationTooling} from './krm-v2-authority.mjs';
import {CF970,verifyCF970Tooling} from './krm-hunt-cf970-continuation.mjs';
import {REFINE_CLOSURE_CONTINUATION,verifyRefineClosureTooling,HUNT_CLOSURE_CONTINUATION,verifyHuntClosureTooling,G105_UNSTARTED_CONTINUATION,verifyG105ContinuationTooling,G108_SERVICE_ROLLBACK,verifyG108ServiceRollbackTooling,G111_ASSETS_CONTINUATION,G111B_CLOSURE_CONTINUATION,G112_CLOSURE_CONTINUATION,G106_CLOSURE_CONTINUATION,verifyG111AssetsContinuationTooling} from './krm-v2-authority.mjs';

const historicalKrm=KRM;
const toolingRoot=fileURLToPath(new URL('../../',import.meta.url));
export function verifyKrmSqlSuperset(bundle,previous,contract=historicalKrm) {
  if(enumAppend(contract)){
    const base=withoutEnumAppend(contract),length=base.sql.length;
    check(bundle.sql.length===contract.sql.length&&previous.sql.length>=3&&previous.sql.length<=length+1&&
      bundle.sql_adoption_count===previous.sql.length&&previous.sql.every((r,i)=>equal(r,bundle.sql[i]))&&
      bundle.sql.every((r,i)=>r.path===contract.sql[i].path&&r.source===`sql/${i}.sql`&&sameHash(r.sha256,contract.sql[i].git_blob_sha256)), 'KRM_SQL_SUPERSET_INVALID');
    return verifyKrmSqlSuperset({...bundle,sql:bundle.sql.slice(0,-1),sql_adoption_count:Math.min(length,previous.sql.length)},
      {...previous,sql:previous.sql.slice(0,length)},base);
  }
  if(bundle.sql.length===8){
    check(auctionWebSchema(contract)&&[6,7,8].includes(previous.sql.length)&&bundle.sql_adoption_count===previous.sql.length&&
      previous.sql.every((r,i)=>equal(r,bundle.sql[i]))&&bundle.sql.every((r,i)=>r.path===contract.sql[i].path&&r.source===`sql/${i}.sql`&&sameHash(r.sha256,contract.sql[i].git_blob_sha256)),
      'KRM_SQL_SUPERSET_INVALID');
    return verifyKrmSqlSuperset({...bundle,sql:bundle.sql.slice(0,7),sql_adoption_count:Math.min(7,previous.sql.length)},
      {...previous,sql:previous.sql.slice(0,7)},{...contract,sql:contract.sql.slice(0,7)});
  }
  if(bundle.sql.length===7){
    check(krmAuctionSchema(contract) && [6,7].includes(previous.sql.length) &&
      bundle.sql_adoption_count===previous.sql.length && previous.sql.every((r,i)=>equal(r,bundle.sql[i])) &&
      bundle.sql.every((r,i)=>r.path===contract.sql[i].path && r.source===`sql/${i}.sql` &&
        sameHash(r.sha256,contract.sql[i].git_blob_sha256)),'KRM_SQL_SUPERSET_INVALID');
    return verifyKrmSqlSuperset({...bundle,sql:bundle.sql.slice(0,6),sql_adoption_count:6},
      {...previous,sql:previous.sql.slice(0,6)},{...contract,sql:contract.sql.slice(0,6)});
  }
  const retainedSix=previous.sql.length===6 && bundle.sql.length===6 && contract.sql?.length===6 &&
    bundle.sql.every((r,i)=>r.path===contract.sql[i].path && r.source===`sql/${i}.sql` && sameHash(r.sha256,contract.sql[i].git_blob_sha256));
  check((bundle.sql_adoption_count??3)===previous.sql.length&&previous.sql.every((r,i)=>equal(r,bundle.sql[i]))&&
    bundle.sql.length>=previous.sql.length&&(bundle.sql.length<=4||krmServiceHistoryIndex(contract)&&
      (bundle.sql.length===5||bundle.sql.length===6&&webColumn(contract)&&(previous.sql.length===5||retainedSix)&&bundle.sql[5].path===contract.sql[5].path&&sameHash(bundle.sql[5].sha256,contract.sql[5].git_blob_sha256))&&
      bundle.sql[4].path===contract.sql[4].path&&sameHash(bundle.sql[4].sha256,contract.sql[4].git_blob_sha256)),
    'KRM_SQL_SUPERSET_INVALID');return true;
}
const executorFiles=['job-breakaway-launch.ps1','krm-launch-ownership.mjs','krm-release-executor.mjs','krm-executor-contract.mjs','krm-release-bundle.mjs',
  'krm-authority-adapter.mjs','krm-dashboard-phase.ps1','deploy-dashboard-manifest.ps1','native-runtime-adapter.ps1',
  'runtime-guard.lib.ps1','runtime-identity.cs',
  'deploy-native-candidate.mjs','krm-successor-contract.mjs','krm-release-identity.mjs',
  'legacy-production-baseline.mjs','local-ingest-policy.mjs','governance-json.ps1','procdump-process-identity.ps1',
  'krm-rollover-admission.mjs','krm-release-precheck.mjs','krm-rollover.mjs']
  .map(p=>'ops/ro-stack/'+p);

export function copyVerified(source,target,sha256) {
  assertDeployablePath(source); assertDeployablePath(target);
  check(sameHash(hash(source),sha256),'KRM_BUNDLE_SOURCE_CHANGED');
  fs.mkdirSync(path.dirname(target),{recursive:true});
  if(!fs.existsSync(target)) {
    const temporary=target+'.'+randomUUID()+'.partial';
    fs.copyFileSync(source,temporary,fs.constants.COPYFILE_EXCL);
    check(sameHash(hash(temporary),sha256),'KRM_BUNDLE_COPY_CHANGED');
    const fd=fs.openSync(temporary,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    fs.linkSync(temporary,target);fs.unlinkSync(temporary);
  }
  check(sameHash(hash(target),sha256),'KRM_BUNDLE_COPY_CHANGED');
  const fd=fs.openSync(target,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}

// Existing v2 sources can address immutable predecessor objects. Reuse those
// exact bytes for unchanged payloads instead of packaging a second copy. The
// planner and producer share this selection; no size discount or external link.
export function krmPayloadSources(manifest,predecessor,launcherPath) {
  const refs=predecessor?[...predecessor.history,
    ...['journal','lease','pending','state'].map(k=>predecessor[k]),
    ...Object.values(predecessor.terminal||{})].filter(Boolean):[];
  const objects=new Set(refs.map(r=>{check(sameHash(r.sha256,r.sha256),'KRM_EVIDENCE_OBJECT_ID_INVALID');return r.sha256.toUpperCase();}));
  return manifest.files.map(r=>({path:r.path,sha256:r.sha256,
    source:r.path!==launcherPath && objects.has(r.sha256.toUpperCase())
      ?predecessorObjectPath(r.sha256):'payload/'+r.path}));
}

// New output only. Historical JSON and every ordered history row remain exact.
// The aliases are logical source names, never a search/fallback into live state.
export function sealPredecessorObjects({productionRoot,output,predecessor:p,testMode=false,archive}) {
  check(p.evidence_closure===undefined || p.evidence_closure===CURRENT_BASELINE_CLOSURE || p.evidence_closure===ACCEPTED_BASELINE_CLOSURE,'KRM_EVIDENCE_CLOSURE_INVALID');
  assertRoot(productionRoot,testMode);
  check((archive || fs.existsSync(output)) && !path.resolve(output).toLowerCase().startsWith(
    path.resolve(productionRoot).toLowerCase()+path.sep),'KRM_SEAL_OUTSIDE_PRODUCTION_REQUIRED');
  check(p && Array.isArray(p.history),'KRM_EVIDENCE_TABLE_INVALID');
  const objects=new Map(),aliases=new Map(),folded=new Map();
  const sealRef=ref=>{
    const logical=evidenceAlias(output,ref.path),sha=String(ref.sha256).toUpperCase(),
      source=resolveEvidenceFile(productionRoot,ref),destination=predecessorObjectPath(sha);
    check(fs.existsSync(source) && fs.lstatSync(source).isFile() && sameHash(hash(source),sha),
      'KRM_BUNDLE_SOURCE_CHANGED');
    const prior=folded.get(logical.toLowerCase());
    check(!prior || prior.path===logical && sameHash(prior.sha256,sha),'KRM_EVIDENCE_ALIAS_CONFLICT');
    const bytes=fs.statSync(source).size;
    if(!objects.has(sha)) {
      if(archive)archive.source(destination,source,sha);else copyVerified(source,at(output,destination),sha);
      objects.set(sha,{path:destination,sha256:sha,bytes});
    } else check(objects.get(sha).bytes===bytes,'KRM_EVIDENCE_OBJECT_SIZE_CHANGED');
    if(!prior) {
      const row={path:logical,sha256:sha};aliases.set(logical,row);folded.set(logical.toLowerCase(),row);
    }
    return {path:destination,sha256:sha,original_path:logical};
  };
  const history=timedSync('history.map(sealRef)',()=>p.history.map(sealRef)),controls=Object.fromEntries(
    ['journal','lease','pending','state'].map(k=>[k,p[k]?sealRef(p[k]):null]));
  const historyIndex=indexPredecessorHistory(history);
  const sealedOverlay=ref=>{
    const match=historyIndex.find(ref);
    check(match,'KRM_WEB_OVERLAY_NOT_SEALED');return match;
  };
  const predecessor={transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,...controls,history,
    ...(p.evidence_closure?{evidence_closure:p.evidence_closure}:{}),
    ...(p.terminal?{terminal:Object.fromEntries(TERMINAL_KEYS.map(k=>[k,sealRef(p.terminal[k])]))}:{}),
    ...(p.web_overlays?{web_overlays:p.web_overlays.map(o=>({transaction_id:o.transaction_id,
      ...Object.fromEntries(WEB_OVERLAY_KEYS.map(k=>[k,sealedOverlay(o[k])])),
      ...(o.consumed_failed_evidence?{consumed_failed_evidence:o.consumed_failed_evidence.map(sealedOverlay)}:{}),
      ...(o.complete_manifest?{complete_manifest:sealedOverlay(o.complete_manifest)}:{}),
      ...(o.live_amendment?{live_amendment:o.live_amendment}:{})}))}:{}),
    ...(p.aborted_lineage?{aborted_lineage:p.aborted_lineage}:{})};
   if(p.source_config_amendment)predecessor.source_config_amendment=p.source_config_amendment;
  const predecessor_evidence={schema_version:PREDECESSOR_OBJECTS_V2,objects:[...objects.values()],aliases:[...aliases.values()]};
  if(!archive)verifyPredecessorObjects({schema_version:BUNDLE_V2,predecessor,predecessor_evidence},output);
  return {predecessor,predecessor_evidence};
}

export function sealRolloverConfigPayloads(output,config,plan) {
  const payloads=config.payloads||[{source:config.rows[0].source,bytes:config.bytes}];
  check(payloads.length===config.rows.length-1 && config.rows[1].source.startsWith('payload/'),
    'KRM_CONFIG_PAYLOAD_COVERAGE_INVALID');
  if(config.mode==='ADOPT')check(
    new Set(payloads.map(p=>p.source.toLowerCase())).size===payloads.length &&
    payloads.every(p=>config.rows.some((r,i)=>i!==1 && r.source===p.source &&
      p.size===p.bytes.length && sameHash(krmDigest(p.bytes),r.sha256))),
    'KRM_CONFIG_ADOPTED_COVERAGE_INVALID');
  for(const payload of payloads) {
    const row=config.rows.find(x=>x.source===payload.source);
    check(row && !fs.existsSync(at(output,payload.source)) && sameHash(krmDigest(payload.bytes),row.sha256),
      'KRM_CONFIG_SEAL_COLLISION');
    if(plan){plan.bytes(payload.source,payload.bytes);continue;}
    const file=at(output,payload.source);fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,payload.bytes,{flag:'wx'});
    check(sameHash(hash(file),row.sha256),'KRM_CONFIG_SEAL_CHANGED');
  }
}

export function verifyKrmConfigSourcePaths(rows,hub,KRM=historicalKrm) {
  check(rows?.[0]?.source==='config/stack.config.psd1' &&
    rows[1]?.source==='payload/'+KRM.rollover.config.launcher_path &&
    (!hub || rows.slice(2).every(r=>r.source==='config/'+r.path)) &&
    new Set(rows.map(r=>r.source.toLowerCase())).size===rows.length,
    'KRM_CONFIG_SOURCE_PATH_INVALID');
  return true;
}

export function verifyKrmHubSealedPackage(dir,sealed,spec) {
  check(sealed?.schema_version==='krm-hub-package-seal-v1' &&
    sealed.manifest?.path==='hub-package/manifest.json' &&
    sameHash(sealed.manifest.sha256,spec.manifest_sha256) &&
    sameHash(hash(at(dir,sealed.manifest.path)),spec.manifest_sha256),
    'KRM_HUB_SEALED_MANIFEST_INVALID');
  const manifest=read(at(dir,sealed.manifest.path));
  check(manifest.mode==='ISOLATED_SOURCE_PACKAGE' && manifest.productionAdmission===false &&
    manifest.map==='g8l_hub' && manifest.mapIndex===1990 &&
    equal(manifest.files?.map(x=>x.path).sort(),[...HUB_FILES].sort()) &&
    sealed.files?.length===HUB_FILES.length && manifest.files.every((r,i)=>
      sealed.files[i]?.path==='hub-package/'+r.path &&
      sameHash(sealed.files[i].sha256,r.sha256) &&
      sameHash(hash(at(dir,sealed.files[i].path)),r.sha256)),
    'KRM_HUB_SEALED_SOURCE_CHANGED');
  return true;
}

// Admission is the only source-discovery boundary. APPLY/RESUME consume the
// content-addressed output and never fetch Git or recalculate a release list.
export async function sealKrmBundle(options) {
  const timings=[];
  try {
    const result=await measureKrmReleasePhase(timings,'SEAL_TOTAL',()=>withKrmSealCall(options,callContext=>sealKrmBundleMeasured({...options,callContext},timings)));
    return {...result,phase_timings:timings.map(r=>({...r}))};
  } catch(error) { throw attachKrmPhaseTimings(error,'seal_phase_timings',timings); }
}

// R1: a new seal over a FINALIZED predecessor binds the accepted terminal
// baseline, so its work follows this release instead of every ancestor.
// CURRENT_BASELINE_V1 and the legacy closure stay readable for existing seals;
// an APPLIED predecessor has no terminal receipt and keeps its existing mode.
export function assertNewSealEvidenceClosure(KRM,rollover) {
  if(rollover && KRM.rollover?.predecessor?.terminal==='FINALIZED')
    check(KRM.rollover.evidence_closure===ACCEPTED_BASELINE_CLOSURE,'KRM_NEW_SEAL_ACCEPTED_BASELINE_REQUIRED');
}

async function sealKrmBundleMeasured({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover=false,binding,testMode=false,testAdapters={},callContext,archivePlanOnly=false},timings) {
  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover},callContext):historicalKrm;
  check(testMode || Object.keys(testAdapters).length===0,'KRM_TEST_ADAPTER_FORBIDDEN');
  // Canonical new seals reject the closure before the remote/executor source gate.
  assertNewSealEvidenceClosure(KRM,rollover && !testMode && path.resolve(productionRoot).toLowerCase()===path.resolve(KRM_PRODUCTION).toLowerCase());
  if(!archivePlanOnly && rollover && !testMode && KRM.rollover?.predecessor?.terminal==='FINALIZED')archiveLimits(KRM.rollover.archive_limits);
  if(binding && !testMode)assertKrmSealExecutor(binding,toolingRoot);
  assertRoot(productionRoot,testMode);
  check(owner===KRM.owner && !fs.existsSync(output),'KRM_SEAL_ARGUMENTS_INVALID');
  check(!path.resolve(output).toLowerCase().startsWith(path.resolve(productionRoot).toLowerCase()+path.sep),'KRM_SEAL_OUTSIDE_PRODUCTION_REQUIRED');
  // Before precheck: a wrong closure fails before any history is read. Every
  // non-test seal targets canonical Production (assertRoot); temp-root fixtures
  // may still build CURRENT/legacy seals to cover the existing-seal readers.
  const proof=await measureKrmReleasePhase(timings,'PRECHECK',async()=>{
    const result=await precheckKrmRelease({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover,binding,testMode,testAdapters,callContext});
    check(result.eligible,'KRM_ADMISSION_FAILED:'+result.errors.join(','));
    return result;
  });
  return measureKrmReleasePhase(timings,'CONSTRUCT',
    ()=>constructKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover,proof,binding,testMode,callContext,archivePlanOnly}));
}

export function verifyKrmHubConfigMode(bundle,previous,KRM=historicalKrm,binding) {
  const hub=KRM.rollover?.hub_package;
  if(isHuntSafetyHubUpdate(KRM)) {
    const c=KRM.rollover.config;
    if(c.mode==='ADOPT'){
      const own=binding && assertKrmSealBinding(binding,{...binding.inputs,rollover:true})===KRM &&
        bundle.tooling?.git_sha===binding.release.cutover?.executor_exact_sha &&
        sameHash(bundle.producer_binding?.release?.sha256,binding.inputs.releaseSha256);
      check(bundle.config_mode==='ADOPT' && bundle.owner_task_id===HUNT_REPAIR_CONTINUATION.owner &&
        (own || !binding && bundle.tooling?.git_sha===HUNT_REPAIR_CONTINUATION.producer &&
        sameHash(bundle.producer_binding?.release?.sha256,HUNT_REPAIR_CONTINUATION.producer_release_sha256)) &&
        c.value===true && c.path==='ops/ro-stack/stack.config.psd1' && c.launcher_path==='ops/ro-stack/ro-stack.ps1' &&
        bundle.config_launcher_update===undefined && bundle.config?.length===10 && hub.targets?.length===8 &&
        sameHash(bundle.config_identity_sha256,krmDigest(JSON.stringify(bundle.config))) &&
        sameHash(previous?.config_identity_sha256,krmDigest(JSON.stringify(previous?.config))) &&
        adoptedConfigMatches(bundle,previous,KRM) && bundle.config[0].path===c.path &&
        sameHash(bundle.config[0].sha256,c.sha256) && sameHash(c.sha256,c.preimage_sha256) &&
        bundle.config[1].path===c.launcher_path && sameHash(bundle.config[1].sha256,c.launcher_sha256) &&
        verifyKrmHubTargetAdmission(bundle.config.slice(2),hub,'ADOPT'),'KRM_HUNT_HUB_ADOPTION_CHANGED');
    }else{
      check(bundle.config_mode==='APPLY','KRM_HUNT_HUB_CONFIG_MODE');
      verifyHuntSafetyHubUpdate(bundle.config,previous,KRM);
    }
  }
  if(KRM.rollover?.auction_script_update){
    check(bundle.config_mode==='APPLY','KRM_AUCTION_HUB_CONFIG_MODE');
    verifyAuctionHubUpdate(bundle.config,previous,KRM);
  }
  check(!hub || bundle.config_mode==='APPLY' ||
    bundle.config_mode==='ADOPT' && KRM.rollover?.config?.mode==='ADOPT' &&
    adoptedConfigMatches(bundle,previous,KRM),
  'KRM_HUB_CONFIG_APPLY_REQUIRED');
  return true;
}

export function verifyKrmHubTargetAdmission(rows,hub,mode) {
  return Array.isArray(rows) && rows.length===hub.targets?.length && rows.every((r,i)=>
    r.path===hub.targets[i]?.path && sameHash(r.sha256,hub.targets[i].sha256) &&
    (mode==='ADOPT'?sameHash(r.sha256,hub.targets[i].preimage_sha256):
      r.preimage_sha256===null?hub.targets[i].preimage_sha256===null:
        sameHash(r.preimage_sha256,hub.targets[i].preimage_sha256)));
}

// Copy-mode sink. ACCEPTED_BASELINE_V1 keeps its finite archive. CURRENT_BASELINE_V1
// records the copy-mode write set (every source byte hashed) for plan-only runs and
// for every seal whose contract pins archive_limits; that seal embeds copy_plan.
export function krmCopyPlanSink(archive,archivePlanOnly,rollover,evidenceClosure,limits) {
  const recorded=!archive&&rollover&&evidenceClosure===CURRENT_BASELINE_CLOSURE&&(archivePlanOnly||limits!==undefined);
  check(!archivePlanOnly||archive||recorded,'KRM_FINITE_ARCHIVE_PLAN_MODE');
  if(recorded&&!archivePlanOnly)archiveLimits(limits);
  return recorded?new FiniteArchiveSeal():null;
}

// CURRENT_BASELINE_V1 materialize tail: embed copy_plan, enforce the pinned caps
// before the first output byte, write, then recheck the sealed predecessor objects.
export function writeCopySeal(seal,b,limits,output) {
  const completed=copySealPlan(seal,b,CURRENT_BASELINE_CLOSURE,limits);
  seal.write(output,copyVerified,writeNew);
  // Same post-copy object check as the direct copy path in sealPredecessorObjects.
  verifyPredecessorObjects({schema_version:BUNDLE_V2,predecessor:b.predecessor,predecessor_evidence:b.predecessor_evidence},output);
  return completed.plan;
}

// The production entry always obtains its own fresh admission before construction.
function constructKrmBundle({manifestPath,nativeRoot,buildReceipt,productionRoot,owner,output,rollover=false,proof,binding,testMode=false,callContext,archivePlanOnly=false}) {
  const KRM=binding?assertKrmSealBinding(binding,{manifestPath,nativeRoot,buildReceipt,productionRoot,owner,rollover},callContext):historicalKrm;
  if(binding && !testMode)assertKrmSealExecutor(binding,toolingRoot);
  if(binding)check(proof.producer_binding_sha256===binding.inputs.contractSha256 && proof.producer_release_digest===binding.release.digest,'KRM_PRODUCER_PROOF_CHANGED');
  assertRoot(productionRoot,testMode);
  check(owner===KRM.owner && !fs.existsSync(output) && proof?.eligible===true,
    'KRM_CONSTRUCTION_ARGUMENTS_INVALID');
  check(!path.resolve(output).toLowerCase().startsWith(path.resolve(productionRoot).toLowerCase()+path.sep),
    'KRM_SEAL_OUTSIDE_PRODUCTION_REQUIRED');
  const manifest=read(manifestPath),build=read(buildReceipt),baseline=read(at(productionRoot,STATE));
  const artifactRoot=build.artifact_root===undefined?nativeRoot:inspectExistingNativeBuild(build,nativeRoot,KRM).artifact_root;
  const scoped=isScopedProfile(build.native_build?.profile);
  if(scoped)inspectExistingNativeBuild(build,nativeRoot,KRM);
  const beforeStateHash=hash(at(productionRoot,STATE));
  const finite=rollover && proof.predecessor?.evidence_closure===ACCEPTED_BASELINE_CLOSURE;
  const archive=finite?new FiniteArchiveSeal():null;
  if(archive&&!archivePlanOnly)archiveLimits(KRM.rollover.archive_limits);
  const copyPlan=krmCopyPlanSink(archive,archivePlanOnly,rollover,proof.predecessor?.evidence_closure,KRM.rollover?.archive_limits);
  const sink=archive||copyPlan;
  const closure=archive?finiteBaselineRefs(proof.predecessor,r=>verifyReference(productionRoot,r)):null;
  const copy=(source,target,sha)=>sink?sink.source(path.relative(output,target).replaceAll('\\','/'),source,sha):copyVerified(source,target,sha);
  const value=(file,v)=>sink?sink.value(path.relative(output,file).replaceAll('\\','/'),v):writeNew(file,v);
  const ref=(root,file)=>sink?sink.reference(path.relative(root,file).replaceAll('\\','/')):reference(root,file);
  if(!sink)fs.mkdirSync(output,{recursive:false});
  if(binding){
    copy(binding.inputs.contractFile,at(output,'producer-contract.json'),binding.inputs.contractSha256);
    copy(binding.inputs.releaseFile,at(output,'producer-release.json'),binding.inputs.releaseSha256);
  }
  copy(manifestPath,at(output,'manifest.json'),proof.admission_manifest_sha256);
  copy(buildReceipt,at(output,'native-build.json'),hash(buildReceipt));
  value(at(output,'preflight.json'),proof);copy(at(productionRoot,STATE),at(output,'baseline.json'),beforeStateHash);
  const native=[...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,
    source:'native/'+r.path,sha256:r.sha256,original:scoped?r.source_file:at(artifactRoot,r.path)})),
    ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,
      source:'native/'+r.source_path,sha256:r.sha256,original:scoped?r.source_file:at(nativeRoot,r.source_path)}))].map(r=>{
    copy(r.original,at(output,r.source),r.sha256);
    const {original,...sealed}=r;return {...sealed,preimage_sha256:proof.rollback_plan.native_preimages.find(x=>x.path===r.path)?.sha256};
  });
  const sql=KRM.sql.map((r,i)=>{
    const result=spawnSync('git',['show',krmSqlSourceSha(r,KRM)+':'+r.path],{cwd:sqlSourceRoot(r,KRM,nativeRoot,manifest.candidate_root),windowsHide:true,timeout:30000});
    check(result.status===0 && krmDigest(result.stdout)===r.git_blob_sha256,'KRM_SQL_SOURCE_CHANGED');
    const source='sql/'+i+'.sql';if(sink)sink.bytes(source,result.stdout);else {fs.mkdirSync(at(output,'sql'),{recursive:true});
      fs.writeFileSync(at(output,source),result.stdout,{flag:'wx'});}
    return {path:r.path,source,sha256:r.git_blob_sha256};
  });
  const payloadSources=new Map(krmPayloadSources(manifest,rollover?proof.predecessor:null,KRM.rollover?.config?.launcher_path).map(r=>[r.path,r.source]));
  const files=manifest.files.map(r=>{
    const source=payloadSources.get(r.path);copy(at(manifest.candidate_root,r.path),at(output,source),r.sha256);
    return {path:r.path,source,sha256:r.sha256,source_class:r.source_class,
      preimage_sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256};
  });
  let recovery={};
  if(rollover) {
    const previous=read(at(productionRoot,'.local/ro-stack/krm-transactions/'+proof.predecessor.transaction_id+'/bundle/bundle.json'));
    const config=prepareRolloverConfig(productionRoot,manifest.candidate_root,manifest,{bundle:previous},KRM);
    if(archive)for(const payload of config.payloads||[{source:config.rows[0].source,bytes:config.bytes}])archive.bytes(payload.source,payload.bytes);
    else sealRolloverConfigPayloads(output,config,copyPlan);
    let hubPackage=null;
    if(KRM.rollover?.hub_package) {
      const spec=KRM.rollover.hub_package,sourceManifest=at(spec.package_root,'manifest.json');
      copy(sourceManifest,at(output,'hub-package/manifest.json'),spec.manifest_sha256);
      const packageManifest=read(sourceManifest);
      check(equal(packageManifest.files?.map(x=>x.path).sort(),[...HUB_FILES].sort()),'KRM_HUB_SEAL_MANIFEST_INVALID');
      const packageFiles=packageManifest.files.map(row=>{
        const destination='hub-package/'+row.path;
        copy(at(spec.package_root,row.path),at(output,destination),row.sha256);
        return {path:destination,sha256:row.sha256};
      });
      hubPackage={schema_version:'krm-hub-package-seal-v1',manifest:{path:'hub-package/manifest.json',
        sha256:spec.manifest_sha256},files:packageFiles};
    }
    const p=proof.predecessor;
    const sealed=sealPredecessorObjects({productionRoot,output,predecessor:p,testMode,archive:sink});
    recovery={...sealed,config:config.rows,config_identity_sha256:krmDigest(JSON.stringify(config.rows)),
      ...(config.launcher_update?{config_launcher_update:config.launcher_update}:{}),
      ...(hubPackage?{hub_package:hubPackage}:{}),
      sql_adoption_count:previous.sql.length,...(config.mode?{config_mode:config.mode}:{}),
      ...(KRM.rollover?.native_mode==='ADOPT'?{native_mode:'ADOPT'}:{})};
    if(proof.web_adoption?.pass===true)recovery.web_mode='ADOPT';
    if(proof.asset_delta) {
      recovery.asset_delta=proof.asset_delta;recovery.asset_component={};
      for(const key of ['previous','candidate']) {
        const componentRef=proof.asset_component[key],destination='assets/'+key+'-manifest.json';
        copy(componentRef.path,at(output,destination),componentRef.sha256);
        recovery.asset_component[key]=ref(output,at(output,destination));
      }
    }
  }
  check(hash(at(productionRoot,STATE))===beforeStateHash,'KRM_BASELINE_CHANGED_DURING_SEAL');
  const b={schema_version:BUNDLE_V2,release:binding?{web_sha:KRM.web.accepted_source_sha,native_sha:KRM.native.accepted_source_sha,asset_sha:KRM.assets.git_sha}:identities(),owner_task_id:owner,
    production_root:path.resolve(productionRoot),test_mode:testMode,sealed_at:now(),tooling:proof.tooling,launch_ownership:'krm-start-ownership-v1',
    dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1'))},
    preflight:ref(output,at(output,'preflight.json')),manifest:ref(output,at(output,'manifest.json')),
    native_build:ref(output,at(output,'native-build.json')),baseline:ref(output,at(output,'baseline.json')),
    baseline_sha256:beforeStateHash,rollback:proof.rollback_plan,native,sql,files,
    ...(manifest.removed_files.length?{removed_files:manifest.removed_files.map(r=>({path:r.path,sha256:null,preimage_sha256:r.before_sha256,source_class:'PRIVATE_ASSET_RELEASE'}))}:{}),
    abort_tooling:['krm-abort.mjs','krm-abort-lineage.mjs'].map(p=>({path:'ops/ro-stack/'+p,sha256:hash(at(toolingRoot,'ops/ro-stack/'+p))})),
    ...(binding?{producer_binding:{contract:ref(output,at(output,'producer-contract.json')),
      release:ref(output,at(output,'producer-release.json'))}}:{}),
    executor_tooling:executorFiles.map(p=>({path:p,sha256:hash(at(toolingRoot,p))})),...recovery};
  if(archive){const completed=archive.finish(b,closure,KRM.rollover.archive_limits,{planOnly:archivePlanOnly});
    if(archivePlanOnly)return {archive_plan:completed.plan,production_touched:false,output_created:false};
    archive.write(output,copyVerified,writeNew);
  }else if(copyPlan){
    if(archivePlanOnly)return {copy_plan:copySealPlan(copyPlan,b,CURRENT_BASELINE_CLOSURE,undefined,{planOnly:true}).plan,production_touched:false,output_created:false};
    writeCopySeal(copyPlan,b,KRM.rollover.archive_limits,output);
  }else value(at(output,'bundle.json'),b);
  return {bundle:at(output,'bundle.json'),sha256:hash(at(output,'bundle.json')),file_count:files.length,production_touched:false};
}

const cachedBundleVerification=createBundleVerificationCache();
export function verifyBundle(...args) {return timedSync('verifyBundle',()=>verifyBundleMeasured(...args));}
function verifyBundleMeasured(file,sha256,root,testMode=false,binding,{forceFull=false}={}) {
  check(sameHash(hash(file),sha256),'KRM_BUNDLE_IDENTITY_CHANGED');
  registerVerifiedScope(path.dirname(file),sha256,root);
  const scope=JSON.stringify([path.resolve(file),path.resolve(root),testMode]);
  const verify=()=>timedSync('verifyBundle.full',()=>verifyBundleUncached(file,sha256,root,testMode,binding));
  if(forceFull)return freezeVerifiedBundle(verify());
  return cachedBundleVerification(sha256,scope,binding,verify);
}
function verifyBundleUncached(file,sha256,root,testMode=false,binding) {
  check(sameHash(hash(file),sha256),'KRM_BUNDLE_IDENTITY_CHANGED');
  const b=read(file),dir=path.dirname(file);
  binding=binding || (b.producer_binding?restoreKrmSealBinding(b,dir,verifyReference):undefined);
  const KRM=binding?assertKrmSealBinding(binding,{...binding.inputs,rollover:true}):historicalKrm;
  check(['krm-admitted-bundle-v1',BUNDLE_V2].includes(b.schema_version) && equal(b.release,binding?{web_sha:KRM.web.accepted_source_sha,native_sha:KRM.native.accepted_source_sha,asset_sha:KRM.assets.git_sha}:identities()) &&
    b.owner_task_id===KRM.owner && b.test_mode===testMode &&
    path.resolve(b.production_root).toLowerCase()===path.resolve(root).toLowerCase(),'KRM_BUNDLE_CONTRACT_INVALID');
  if(binding){check(b.producer_binding?.contract?.path==='producer-contract.json' && b.producer_binding?.release?.path==='producer-release.json' &&
    sameHash(b.producer_binding.contract.sha256,binding.inputs.contractSha256) && sameHash(b.producer_binding.release.sha256,binding.inputs.releaseSha256),'KRM_PRODUCER_BINDING_CHANGED');
    verifyReference(dir,b.producer_binding.contract);verifyReference(dir,b.producer_binding.release);}
  const context=b.schema_version===BUNDLE_V2?verifyPredecessorObjects(b,dir):null;
  verifyFiniteArchive(b,dir,KRM,r=>verifyReference(context||dir,r));
  const proof=verifyReference(dir,b.preflight),m=verifyReference(dir,b.manifest),state=verifyReference(dir,b.baseline);
  check(equal(b.rollback?.additive_sql_retention||null,krmAdditiveSqlRetention(KRM)),'KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
  assertKrmTuple(m,KRM);validateHeader(m,undefined,KRM);
  check(proof.eligible===true && proof.web_sha===b.release.web_sha && proof.native_sha===b.release.native_sha &&
    proof.asset_sha===b.release.asset_sha && sameHash(proof.admission_manifest_sha256,b.manifest.sha256) &&
    sameHash(b.baseline.sha256,b.baseline_sha256) && equal(proof.rollback_plan,b.rollback) &&
    (b.predecessor ? (b.predecessor.terminal
      ? state.production_drift==='CLOSED' && state.pending_krm_transaction===null && state.deployment_lease==='RELEASED' &&
        state.current_deploy_id===(webOverlays(b.predecessor).at(-1)?.transaction_id||b.predecessor.transaction_id)
      : state.production_drift==='OPEN' && state.pending_krm_transaction===(b.predecessor.aborted_lineage?.at(-1)?.transaction_id||b.predecessor.transaction_id)) &&
      proof.entry==='GOVERNED_PREDECESSOR_ROLLOVER' :
      state.production_drift==='CLOSED' && state.current_web_git_sha===KRM.baseline.web_sha &&
      state.current_native_git_sha===KRM.baseline.native_sha),'KRM_ADMISSION_BINDING_INVALID');
  if(b.predecessor) {
    const p=b.predecessor,spec=KRM.rollover?.predecessor;
    check((p.evidence_closure??null)===(KRM.rollover?.evidence_closure??null) &&
      (p.evidence_closure??null)===(proof.predecessor?.evidence_closure??null),'KRM_EVIDENCE_CLOSURE_BINDING_INVALID');
    check(spec && (testMode || p.transaction_id===spec.transaction_id && sameHash(p.bundle_sha256,spec.bundle_sha256)),
      'KRM_ROLLOVER_PREDECESSOR_NOT_AUTHORIZED');
    check((spec.terminal==='FINALIZED')===!!p.terminal && !(p.terminal && p.aborted_lineage) &&
      !!p.terminal===!!proof.predecessor?.terminal,'KRM_TERMINAL_PREDECESSOR_MODE_INVALID');
    for(const k of ['journal','lease','pending','state']) {
      const ref=p[k];
      if(p.terminal && (k==='lease'||k==='pending')) {
        check(ref===null && proof.predecessor?.[k]===null,'KRM_ROLLOVER_EVIDENCE_BINDING_INVALID');continue;
      }
      check(ref?.original_path && sameHash(ref.sha256,proof.predecessor?.[k]?.sha256) &&
        ref.original_path===proof.predecessor[k].path,'KRM_ROLLOVER_EVIDENCE_BINDING_INVALID');
      verifyReference(dir,ref);
    }
    if(p.terminal)for(const k of TERMINAL_KEYS) {
      const ref=p.terminal[k];check(ref?.original_path && sameHash(ref.sha256,proof.predecessor.terminal[k]?.sha256) &&
        ref.original_path===proof.predecessor.terminal[k].path,'KRM_ROLLOVER_EVIDENCE_BINDING_INVALID');
      verifyReference(dir,ref);
    }
    check(p.history.length===proof.predecessor.history.length && p.history.every((r,i)=>
      r.original_path===proof.predecessor.history[i].path && sameHash(r.sha256,proof.predecessor.history[i].sha256)),
      'KRM_PREDECESSOR_HISTORY_BINDING_INVALID');
    for(const ref of p.history)verifyHistoryReference(dir,ref);
    const historyIndex=indexPredecessorHistory(p.history);
    const j=verifyReference(dir,p.journal),l=predecessorLease(p,dir);
    check(equal(p.aborted_lineage||null,proof.predecessor.aborted_lineage||null),'KRM_ABORT_LINEAGE_SEAL_CHANGED');
    if(p.aborted_lineage) {
      const old=predecessorEvidence(b,context||dir,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
      verifyAbortedLineage({predecessor:spec,journal:j,bundle:old,lease:l,pending:verifyReference(dir,p.pending),state,
        lineage:p.aborted_lineage,testMode,resolve:ref=>{
          const matches=historyIndex.matches(ref);
          check(matches.length>0,'KRM_ABORT_LINEAGE_NOT_SEALED');return verifyHistoryReference(dir,matches[0]);
        }});
    }
    check(j.status===predecessorJournalStatus(p) && j.transaction_id===p.transaction_id && sameHash(j.bundle_sha256,p.bundle_sha256) &&
      (p.aborted_lineage||equal(j.lease,l)) && l.status==='ACTIVE' && l.owner_task_id===verifiedPredecessorOwner(p,context||dir),'KRM_PREDECESSOR_SEAL_INVALID');
    const old=predecessorEvidence(b,context||dir,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
    if(p.evidence_closure===ACCEPTED_BASELINE_CLOSURE)verifyAcceptedBaseline(p,context||dir,old,KRM);
    verifyKrmSqlSuperset(b,old,KRM);
    const sealedOverlays=webOverlays(p),boundOverlays=proof.predecessor?.web_overlays||[];
    check(equal(sealedOverlays.map(o=>o.transaction_id),(spec.web_overlays||[]).map(o=>o.transaction_id)) &&
      equal(sealedOverlays.map(o=>o.transaction_id),boundOverlays.map(o=>o.transaction_id)),'KRM_WEB_OVERLAY_NOT_AUTHORIZED');
    for(const [i,o] of sealedOverlays.entries())for(const k of WEB_OVERLAY_KEYS) {
      const ref=o[k],bound=boundOverlays[i][k];
      check(ref?.original_path && ref.original_path===bound?.path && sameHash(ref.sha256,bound.sha256) &&
        historyIndex.matches({path:ref.original_path,sha256:ref.sha256}).some(h=>h.path===ref.path),
        'KRM_WEB_OVERLAY_BINDING_INVALID');
    }
    for(const [i,o] of sealedOverlays.entries()) {
      const extra=[...(o.consumed_failed_evidence||[]),...(o.complete_manifest?[o.complete_manifest]:[])];
      const bound=[...(boundOverlays[i].consumed_failed_evidence||[]),...(boundOverlays[i].complete_manifest?[boundOverlays[i].complete_manifest]:[])];
      check(extra.length===bound.length&&extra.every((r,n)=>r.original_path===bound[n].path&&sameHash(r.sha256,bound[n].sha256)&&
        historyIndex.matches({path:r.original_path,sha256:r.sha256}).some(h=>h.path===r.path)),'KRM_G95_OVERLAY_EVIDENCE_NOT_SEALED');
    }
    check(sealedOverlays.every((o,i)=>equal(o.live_amendment??null,boundOverlays[i].live_amendment??null) &&
      (testMode || equal(o.live_amendment??null,spec.web_overlays[i].live_amendment??null))),'KRM_WEB_OVERLAY_AMENDMENT_BINDING_INVALID');
    const effective=effectivePredecessor(b,dir,old,l,KRM),effectiveConfig={...old,
      config:effective.config,config_identity_sha256:effective.config_identity_sha256};
    const effectiveOld=effective.files;
    if(sealedOverlays.length) {
      const {chain}=effective;
      assertCompositeState(root,state,{chain,baseRelease:old.release,scan:false,closureOptions:{testMode}});
    }
    const retired=krmRetirementRows(m,effectiveOld);
    check(equal(b.removed_files||[],retired)&&(!retired.length||binding&&equal(m.release_data,binding.release)),'KRM_REMOVAL_SEAL_UNBOUND');
    check(equal(inspectRolloverAssetDelta(effectiveOld.filter(r=>!retired.some(x=>x.path===r.path)),b.files,KRM),b.asset_delta||null),'KRM_ASSET_DELTA_CHANGED');
    if(b.asset_delta) {
      check(b.asset_component && equal(proof.asset_delta,b.asset_delta),'KRM_ASSET_COMPONENT_REQUIRED');
      const previous=verifyReference(dir,b.asset_component.previous),candidate=verifyReference(dir,b.asset_component.candidate);
      check(equal(verifyKrmCompositeAssetExtension(previous,candidate,KRM,m.removed_files,effectiveOld),b.asset_delta) &&
        sameHash(b.asset_component.candidate.sha256,KRM.assets.manifest_sha256),'KRM_ASSET_COMPONENT_CHANGED');
      const prior=predecessorEvidence(b,context||dir,
        {path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256});
      const previousManifest=verifyReference(context?predecessorReferenceBase(context,prior.ref):
        path.dirname(at(dir,prior.ref.path)),old.manifest);
      check(sameHash(b.asset_component.previous.sha256,previousManifest.asset_manifest_sha256),'KRM_ASSET_PREDECESSOR_COMPONENT_CHANGED');
    } else check(!b.asset_component,'KRM_UNEXPECTED_ASSET_COMPONENT');
    check(!b.config_mode || ['ADOPT','APPLY'].includes(b.config_mode),'KRM_CONFIG_MODE_INVALID');
    check(b.config_launcher_update===undefined || b.config_mode==='ADOPT','KRM_CONFIG_ADOPTION_CHANGED');
    if(b.config_mode==='ADOPT')check(adoptedConfigMatches(b,effectiveConfig,KRM),'KRM_CONFIG_ADOPTION_CHANGED');
    check(b.web_mode===undefined || b.web_mode==='ADOPT','KRM_WEB_MODE_INVALID');
    check((b.web_mode==='ADOPT')===(proof.web_adoption?.pass===true),'KRM_WEB_ADOPTION_PROOF_CHANGED');
    if(b.web_mode==='ADOPT') {
      check(equal(proof.web_adoption,{pass:true,mode:'ADOPT',replay:false}),'KRM_WEB_ADOPTION_PROOF_CHANGED');
      check(unchangedWebMatches(b,effectivePredecessor(b,dir,old,l,KRM)),'KRM_WEB_ADOPTION_IDENTITY_CHANGED');
      verifyAdoption(b,dir,'web',{reused_from:{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
        receipt:j.stages.web}},KRM);
    }
    check((testMode || KRM.rollover?.native_mode!=='ADOPT' || b.native_mode==='ADOPT') &&
      (!b.native_mode || b.native_mode==='ADOPT' && (testMode || KRM.rollover?.native_mode==='ADOPT')),
      'KRM_NATIVE_MODE_INVALID');
    if(b.native_mode==='ADOPT') {
      check(b.config_mode==='ADOPT' && b.release.native_sha===old.release.native_sha &&
        b.native.length===old.native.length && b.native.every(r=>old.native.some(x=>
          x.path===r.path && sameHash(x.sha256,r.sha256) && sameHash(r.preimage_sha256,x.sha256))) &&
        (testMode || proof.native_adoption?.pass===true),'KRM_NATIVE_ADOPTION_IDENTITY_CHANGED');
      predecessorNativeRecovery(b,dir);
    }
    const hub=KRM.rollover?.hub_package;
    if(hub)verifyKrmHubSealedPackage(dir,b.hub_package,hub);
    else check(!b.hub_package,'KRM_UNEXPECTED_HUB_PACKAGE');
    check(b.config?.length===(hub?10:2) && sameHash(b.config_identity_sha256,krmDigest(JSON.stringify(b.config))),
      'KRM_CONFIG_IDENTITY_INVALID');
    verifyKrmHubConfigMode(b,effectiveConfig,KRM,binding);
    verifyKrmConfigSourcePaths(b.config,hub,KRM);
    if(!testMode) {
      const c=KRM.rollover.config;
      check(proof.config_admission?.pass===true && b.config[0].path===c.path && sameHash(b.config[0].sha256,c.sha256) &&
        (b.config_mode==='ADOPT'?c.mode==='ADOPT' && sameHash(b.config[0].sha256,c.preimage_sha256):
          c.mode!=='ADOPT' && sameHash(b.config[0].preimage_sha256,c.preimage_sha256)) && b.config[1].path===c.launcher_path &&
        sameHash(b.config[1].sha256,c.launcher_sha256) && (!hub ||
          verifyKrmHubTargetAdmission(b.config.slice(2),hub,b.config_mode)),
        'KRM_CONFIG_NOT_ADMITTED');
    }
  } else check(!b.config && !b.config_identity_sha256 && !b.asset_delta && !b.asset_component &&
    b.sql_adoption_count===undefined && !b.config_mode && !b.native_mode && !b.web_mode && b.config_launcher_update===undefined,'KRM_CONFIG_WITHOUT_ROLLOVER');
  let webRecoveryTooling=null,s16RecoveryTooling=null,g108RecoveryTooling=null,acceptanceTooling=null;
  if(!testMode) {
    const webAmended=sha256.toUpperCase()===WEB_RECOVERY_BUNDLE &&
      path.resolve(file).toLowerCase()===path.resolve(root,'.local/ro-stack/krm-transactions',WEB_RECOVERY_TRANSACTION,'bundle/bundle.json').toLowerCase();
    const amended=sha256.toUpperCase()===RECOVERY_BUNDLE &&
      path.resolve(file).toLowerCase()===path.resolve(root,'.local/ro-stack/krm-transactions',RECOVERY_TRANSACTION,'bundle/bundle.json').toLowerCase();
    const s10Amended=sha256.toUpperCase()===S10_BUNDLE && git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha &&
      path.resolve(file).toLowerCase()===path.resolve(root,'.local/ro-stack/krm-transactions',S10_TRANSACTION,'bundle/bundle.json').toLowerCase();
    const s16Amended=sha256.toUpperCase()===S16_BUNDLE && git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha &&
      path.resolve(file).toLowerCase()===path.resolve(root,'.local/ro-stack/krm-transactions',S16_TRANSACTION,'bundle/bundle.json').toLowerCase();
    const g108Amended=sameHash(sha256,G108_PINS.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha&&
      path.resolve(file).toLowerCase()===path.resolve(root,'.local/ro-stack/krm-transactions',G108_PINS.transaction_id,'bundle/bundle.json').toLowerCase();
    if(sameHash(sha256,CF970.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyCF970Tooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(sameHash(sha256,HUNT_REPAIR_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyHuntRepairTooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(sameHash(sha256,REFINE_CLOSURE_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyRefineClosureTooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(sameHash(sha256,HUNT_CLOSURE_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyHuntClosureTooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(sameHash(sha256,G105_UNSTARTED_CONTINUATION.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyG105ContinuationTooling({bundle:b,bundleHash:sha256,producerRelease:binding?.release,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(sameHash(sha256,G108_SERVICE_ROLLBACK.bundle_sha256)&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyG108ServiceRollbackTooling({bundle:b,bundleHash:sha256,root,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if([G111_ASSETS_CONTINUATION,G111B_CLOSURE_CONTINUATION,G112_CLOSURE_CONTINUATION,G106_CLOSURE_CONTINUATION].some(p=>sameHash(sha256,p.bundle_sha256))&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      verifyG111AssetsContinuationTooling({bundle:b,bundleHash:sha256,root,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(g108Amended)g108RecoveryTooling=verifyG108Amendment({bundle:b,bundleHash:sha256,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(webAmended)webRecoveryTooling=verifyWebRecoveryTooling({bundle:b,bundleHash:sha256,toolingRoot,executorFiles});
    else if(amended)verifyRecoveryToolingAmendment({bundle:b,bundleHash:sha256,toolingRoot,executorFiles});
    else if(s10Amended)verifySuccessor10Amendment({bundle:b,bundleHash:sha256,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(s16Amended)s16RecoveryTooling=verifySuccessor16Amendment({bundle:b,bundleHash:sha256,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else if(binding&&git(toolingRoot,'rev-parse','HEAD')!==b.tooling?.git_sha)
      acceptanceTooling=verifyAcceptanceContinuationTooling({bundle:b,bundleHash:sha256,producerRelease:binding.release,root,toolingRoot,executorFiles,hashFile:p=>hash(at(toolingRoot,p))});
    else {
      check(git(toolingRoot,'rev-parse','HEAD')===b.tooling?.git_sha &&
        !git(toolingRoot,'status','--porcelain=v1','--untracked-files=all'),'KRM_EXECUTOR_CHECKPOINT_CHANGED');
      check(b.executor_tooling?.length===executorFiles.length && b.executor_tooling.every((r,i)=>r.path===executorFiles[i] &&
        sameHash(hash(at(toolingRoot,r.path)),r.sha256)),'KRM_EXECUTOR_TOOLING_CHANGED');
      check(b.abort_tooling?.length===2 && ['krm-abort.mjs','krm-abort-lineage.mjs'].every((p,i)=>
        b.abort_tooling[i].path==='ops/ro-stack/'+p && sameHash(hash(at(toolingRoot,b.abort_tooling[i].path)),b.abort_tooling[i].sha256)),
        'KRM_ABORT_TOOLING_CHANGED');
      check(b.dashboard_ownership==='krm-dashboard-caller-ownership-v2' &&
        b.dashboard_caller_helper?.path==='ops/ro-stack/dashboard-caller-job.ps1' &&
        sameHash(hash(at(toolingRoot,b.dashboard_caller_helper.path)),b.dashboard_caller_helper.sha256),
        'KRM_DASHBOARD_CALLER_HELPER_CHANGED');
    }
    check(proof.native_build_verified===true && proof.baseline_verified===true && proof.web_admission===true &&
      proof.native_source_verified===true && proof.sql_admission?.pass===true && proof.capabilities?.pass===true &&
      proof.tooling?.ref===KRM.tooling_ref && equal(proof.tooling,b.tooling),'KRM_PREFLIGHT_INCOMPLETE');
    const build=verifyReference(dir,b.native_build);
    check(build.tests_result==='PASS' && build.native_git_sha===b.release.native_sha,'KRM_BUILD_NOT_ADMITTED');
    const admitted=[...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,sha256:r.sha256})),
      ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,sha256:r.sha256}))];
    check(admitted.length===b.native.length && b.native.every(r=>admitted.some(x=>x.path===r.path && sameHash(x.sha256,r.sha256))),
      'KRM_NATIVE_BUILD_BINDING_INVALID');
  }
  const expectedNative=['char-server.exe','login-server.exe','map-server.exe',...krmNativeConfigPaths(KRM)]
    .map(x=>'.local/ro-stack/rathena/'+x).sort();
  check(equal(b.native.map(r=>r.path).sort(),expectedNative),'KRM_NATIVE_FILESET_INVALID');
  check(b.sql.length===KRM.sql.length && b.sql.every((r,i)=>r.path===KRM.sql[i].path &&
    (testMode || sameHash(r.sha256,KRM.sql[i].git_blob_sha256))),'KRM_SQL_TUPLE_CHANGED');
  const paths=new Set(),byPath=new Map(m.files.map(r=>[r.path,r]));
  check(b.files.length===m.files.length && b.files.length>0,'KRM_PAYLOAD_COVERAGE_INVALID');
  for(const r of b.files) {
    const expected=byPath.get(r.path);
    check(expected && sameHash(r.sha256,expected.sha256) && r.source_class===expected.source_class &&
      (expected.production_preimage==='ABSENT'?r.preimage_sha256===null:sameHash(r.preimage_sha256,expected.production_preimage_sha256)),
      'KRM_PAYLOAD_BINDING_INVALID');
  }
  for(const r of [...b.native,...b.files,...(b.removed_files||[])]) {
    at(root,r.path);check(!paths.has(r.path.toLowerCase()),'KRM_DUPLICATE_PAYLOAD');paths.add(r.path.toLowerCase());
    const rollback=[...b.rollback.native_preimages,...b.rollback.web_preimages].find(x=>x.path===r.path);
    check(rollback && (r.preimage_sha256===null?rollback.sha256===null:sameHash(rollback.sha256,r.preimage_sha256)),
      'KRM_PREIMAGE_BINDING_INVALID');
  }
  for(const r of configPreimages(b)) {
    at(root,r.path);
    const duplicate=b.files.find(x=>x.path===r.path);
    check(!paths.has(r.path.toLowerCase()) || duplicate && r.path===KRM.rollover.config.launcher_path &&
      sameHash(r.sha256,duplicate.sha256) && sameHash(r.preimage_sha256,duplicate.preimage_sha256),'KRM_CONFIG_PAYLOAD_COLLISION');
    paths.add(r.path.toLowerCase());
    const rollback=b.rollback.config_preimages?.find(x=>x.path===r.path);
    const expected=r.preimage_sha256;
    check(rollback && (expected===null?rollback.sha256===null && rollback.action==='REMOVE_CREATED_PATH':
      sameHash(rollback.sha256,expected) && rollback.action==='RESTORE_PREIMAGE'),
      'KRM_CONFIG_ROLLBACK_UNBOUND');
  }
  for(const r of [...b.native,...b.sql,...b.files,...(b.config||[])])check(sameHash(verifiedDigest(at(dir,r.source),{changed:true}).sha256,r.sha256),'KRM_STAGED_BYTES_CHANGED');
  return {bundle:b,bundleRoot:dir,manifest:m,baseline:state,...(binding?{binding,contract:KRM}:{}),...(webRecoveryTooling?{webRecoveryTooling}:{}),
    ...(acceptanceTooling?{acceptanceTooling}:{}),
    ...(s16RecoveryTooling?{s16RecoveryTooling}:{}),...(g108RecoveryTooling?{g108RecoveryTooling}:{})};
}
