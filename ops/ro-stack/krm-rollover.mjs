import {sqlStateAllowed} from './krm-web-column.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { KRM } from './krm-release-identity.mjs';
import { KRM_LEASE,KRM_PENDING,verifyKrmRollbackBackups } from './krm-successor-contract.mjs';
import { verifyBundle,copyVerified } from './krm-release-bundle.mjs';
import { inspectAppliedRolloverHistory,inspectRolloverAssetDelta,isHuntSafetyHubUpdate } from './krm-rollover-admission.mjs';
import { STATE,configPreimages,at,read,hash,check,equal,sameHash,writeNew,atomic,reference,
  verifyReference,verifyHistoryReference,indexPredecessorHistory,transactionPath,identities,assertFiles,assertRuntime,now,predecessorEvidence,
  predecessorNativeRecovery,assertAdoptedNativeCurrent,TERMINAL_KEYS,predecessorLease,
  webOverlays,effectivePredecessor,assertCompositeState,verifiedPredecessorNextFence,adoptedConfigMatches,verifiedPredecessorOwner } from './krm-executor-contract.mjs';
import { BUNDLE_V2,verifyPredecessorObjects,resolveEvidenceFile } from './krm-executor-contract.mjs';

import {releaseReceiptIdentity} from './krm-v2-authority.mjs';
import {verifyAbortedLineage} from './krm-abort-lineage.mjs';

const historicalKrm=KRM;
const exists=fs.existsSync;
const durable=async(hook,name,ctx)=>{if(hook)await hook('rollover:'+name,ctx);};

export function predecessorProductionResolver(root,oldRoot,priorBundle) {
  const nestedPrefix=path.relative(root,at(oldRoot,'bundle/predecessor-evidence')).replaceAll('\\','/')+'/';
  let evidence=null;
  return ref=>{
    const nested=ref.original_path.startsWith(nestedPrefix);
    const logical=nested?ref.original_path.slice(nestedPrefix.length):ref.original_path;
    // Flattened ancestor aliases are not physical legacy directories.
    if(priorBundle.schema_version!==BUNDLE_V2 || !nested &&
      !/^\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/predecessor-evidence\//.test(logical))return at(root,ref.original_path);
    evidence??=verifyPredecessorObjects(priorBundle,at(oldRoot,'bundle'));
    return resolveEvidenceFile(evidence,{path:logical,sha256:ref.sha256});
  };
}

// This extends the existing executor. Both locks use its exact legacy lock
// filename/protocol, so an unmodified old executor cannot run concurrently.
export async function rolloverBegin(args,{lock,authority,context,otherLocks}) {
  const {root,transactionId,testMode,afterDurable}=args,txRoot=transactionPath(root,transactionId);
  const intentFile=at(txRoot,'handoff.intent.json'),prior=exists(intentFile)?read(intentFile):null;
  let bundleFile=exists(at(txRoot,'bundle/bundle.json'))?at(txRoot,'bundle/bundle.json'):(prior?.bundle_file||args.bundleFile);
  const bundleHash=prior?.bundle_sha256||args.bundleSha256;
  check(bundleFile && bundleHash && (!args.bundleSha256||sameHash(bundleHash,args.bundleSha256)),'KRM_ROLLOVER_BUNDLE_REQUIRED');
  const opened=verifyBundle(bundleFile,bundleHash,root,testMode,undefined,{forceFull:true}),{bundle,bundleRoot}=opened,p=bundle.predecessor,contract=opened.contract||KRM;
  check(p && p.transaction_id!==transactionId,'KRM_ROLLOVER_PREDECESSOR_REQUIRED');
  const historyIndex=indexPredecessorHistory(p.history);
  const oldRoot=transactionPath(root,p.transaction_id);
  check(exists(oldRoot),'KRM_PREDECESSOR_MISSING');
  const unlockOld=lock({txRoot:oldRoot,transactionId:p.transaction_id});let unlock,unlockAborted;
  try {
    if(p.aborted_lineage)unlockAborted=lock({txRoot:transactionPath(root,p.aborted_lineage.at(-1).transaction_id),transactionId:p.aborted_lineage.at(-1).transaction_id});
    unlock=lock({txRoot,transactionId});
    const terminal=!!p.terminal;
    check(!(terminal && p.aborted_lineage),'KRM_TERMINAL_PREDECESSOR_MODE_INVALID');
    const original=terminal?{lease:null,pending:null,state:verifyReference(bundleRoot,p.state)}:
      {lease:verifyReference(bundleRoot,p.lease),pending:verifyReference(bundleRoot,p.pending),state:verifyReference(bundleRoot,p.state)};
    const terminalRefs=terminal?TERMINAL_KEYS.map(k=>p.terminal[k]):[];
    const oldJournal=verifyReference(bundleRoot,p.journal);
    const oldTxPath=path.relative(root,oldRoot).replaceAll('\\','/');
    check((terminal ? p.lease===null && p.pending===null &&
        TERMINAL_KEYS.every((k,i)=>p.terminal[k].original_path===oldTxPath+'/'+['final-receipt.json','closed.json','lease-released.json'][i])
      : p.lease.original_path===KRM_LEASE && p.pending.original_path===KRM_PENDING) && p.state.original_path===STATE &&
      p.journal.original_path===path.relative(root,at(oldRoot,'journal.json')).replaceAll('\\','/'), 'KRM_ROLLOVER_REFERENCE_LOCATION');
    const baseLease=terminal?predecessorLease(p,bundleRoot):original.lease;
    // A composite predecessor continues after its last Web-only overlay fence.
    const composite=webOverlays(p).length>0;
    check(!composite || terminal,'KRM_WEB_OVERLAY_REQUIRES_FINALIZED_BASE');
    const priorBundle=predecessorEvidence(bundle,bundleRoot,{path:path.relative(root,at(oldRoot,'bundle/bundle.json')).replaceAll('\\','/'),
      sha256:p.bundle_sha256}).value;
    const predecessorOwner=verifiedPredecessorOwner(p,bundleRoot,priorBundle);
    const effective=effectivePredecessor(bundle,bundleRoot,priorBundle,baseLease,contract);
    const generation=verifiedPredecessorNextFence(bundle,bundleRoot,baseLease,contract,{root,closureOptions:args.closureOptions||{testMode}})-1;
    check(Number.isSafeInteger(generation) && generation>=0 && generation<Number.MAX_SAFE_INTEGER,'KRM_FENCE_GENERATION_INVALID');
    const lease={...baseLease,transaction_id:transactionId,bundle_sha256:bundleHash,owner_task_id:contract.owner,owner_window:contract.owner,
      fencing_generation:generation+1,predecessor_transaction_id:p.transaction_id,
      web_deploy_git_sha:bundle.release.web_sha,native_deploy_git_sha:bundle.release.native_sha,asset_git_sha:bundle.release.asset_sha,
      config_identity_sha256:bundle.config_identity_sha256,admission_manifest_sha256:bundle.manifest.sha256,
      manifest_digest:opened.manifest.manifest_digest,...(args.v2ReleaseData?releaseReceiptIdentity(args.v2ReleaseData):{})};
    const binding={transaction_id:transactionId,lease_id:lease.lease_id,owner_task_id:contract.owner,bundle_sha256:bundleHash,
      fencing_generation:lease.fencing_generation,config_identity_sha256:bundle.config_identity_sha256};
    const next={lease,pending:{schema_version:'krm-successor-pending-v1',...binding,release:identities(contract)},
      state:{...original.state,drift_reason:'KRM_SUCCESSOR_PENDING',pending_krm_transaction:transactionId,deployment_lease:'ACTIVE',fencing_generation:lease.fencing_generation,
        config_identity_sha256:bundle.config_identity_sha256,...(terminal?{production_drift:'OPEN'}:{}),
        ...(args.v2ReleaseData?{last_successful_product_version:original.state.last_successful_product_version||args.v2ReleaseData.predecessor.product,
          latest_deployment_transaction_state:{transaction_id:transactionId,fence:lease.fencing_generation,
            journal_path:path.relative(root,at(txRoot,'journal.json')).replaceAll('\\','/')}}:{})}};
    const ctx={root,txRoot,transactionId,testMode,preflightOnly:true,...opened,bundleHash,lease};
    const optional=file=>exists(at(root,file))?read(at(root,file)):null;
    const shared=()=>({lease:optional(KRM_LEASE),pending:optional(KRM_PENDING),state:read(at(root,STATE))});
    // Only these ordered durable cuts are legal; a lookalike arbitrary mixture
    // must never be interpreted as authorization to finish a handoff.
    const cuts=[original,{...original,lease:next.lease},{...original,lease:next.lease,pending:next.pending},next];
    const checkShared=()=>{
      check(otherLocks.every(p=>!exists(at(root,'.local/ro-stack/'+p))),'KRM_CONCURRENT_TRANSACTION');
      const current=shared(),cut=cuts.findIndex(x=>equal(x,current));
      check(cut>=0 && (exists(intentFile)||cut===0),'KRM_HANDOFF_AMBIGUOUS_STOP_RECOVER');return cut;
    };
    ctx.assertOwned=()=>{throw Error('KRM_HANDOFF_READ_ONLY');};
    ctx.assertReadOwned=checkShared;
    checkShared();
    if(prior)check(prior.transaction_id===transactionId && equal(prior.original,original) && equal(prior.next,next) &&
      sameHash(prior.bundle_sha256,bundleHash),'KRM_HANDOFF_INTENT_CHANGED');
    if(terminal)check(oldJournal.status==='FINALIZED' && equal(oldJournal.lease,baseLease) && baseLease.status==='ACTIVE' &&
      baseLease.transaction_id===p.transaction_id && baseLease.owner_task_id===predecessorOwner &&
      sameHash(baseLease.bundle_sha256,p.bundle_sha256) && original.state.production_drift==='CLOSED' &&
      original.state.deployment_lease==='RELEASED' && original.state.pending_krm_transaction===null &&
      (composite ? (assertCompositeState(root,original.state,{chain:effective.chain,baseRelease:priorBundle.release,
        self:[transactionId,p.transaction_id],closureOptions:{testMode}}),original.state.fencing_generation===generation)
        : original.state.current_deploy_id===p.transaction_id),'KRM_PREDECESSOR_IDENTITY_CHANGED');
    else if(!p.aborted_lineage)check(equal(oldJournal.lease,original.lease) && oldJournal.status==='APPLIED' && original.lease.status==='ACTIVE' &&
      original.lease.transaction_id===p.transaction_id && original.lease.owner_task_id===predecessorOwner &&
      sameHash(original.lease.bundle_sha256,p.bundle_sha256) && original.pending.transaction_id===p.transaction_id &&
      original.pending.lease_id===original.lease.lease_id && original.state.pending_krm_transaction===p.transaction_id,
      'KRM_PREDECESSOR_IDENTITY_CHANGED');
    // All immutable copied history must still match its original. Shared
    // lease/pending/state are intentionally handled separately above.
    // An object-format predecessor keeps its own nested predecessor evidence
    // only as sealed aliases behind predecessor-objects/. Those refs are
    // verified through its alias/object table; everything else stays physical.
    const productionFile=predecessorProductionResolver(root,oldRoot,priorBundle);
    for(const ref of [p.journal,...terminalRefs,...p.history])check(sameHash(hash(productionFile(ref)),ref.sha256),'KRM_PREDECESSOR_HISTORY_CHANGED');
    if(!terminal)for(const name of ['closed.json','final-receipt.json','lease-released.json'])
      check(!exists(at(oldRoot,name)),'KRM_PREDECESSOR_ALREADY_TERMINAL');
    const oldBundleRef={path:path.relative(root,at(oldRoot,'bundle/bundle.json')).replaceAll('\\','/'),sha256:p.bundle_sha256};
    const oldBundle=predecessorEvidence(bundle,bundleRoot,oldBundleRef).value;
    if(p.aborted_lineage) {
      verifyAbortedLineage({predecessor:KRM.rollover.predecessor,journal:oldJournal,bundle:oldBundle,...original,
        lineage:p.aborted_lineage,testMode,resolve:ref=>{
          const sealed=historyIndex.find(ref);
          check(sealed,'KRM_ABORT_LINEAGE_NOT_SEALED');return verifyHistoryReference(bundleRoot,sealed);
        }});
    } else check(equal(oldBundle.release,terminal?verifyReference(bundleRoot,p.terminal.final_receipt).release:original.pending.release),
      'KRM_PREDECESSOR_RELEASE_CHANGED');
    assertFiles(root,[...oldBundle.native,...effective.files,...(effective.config||[]),...(effective.chain?.absent||[])]);
    assertFiles(root,[...bundle.native,...bundle.files,...configPreimages(bundle)],'preimage_sha256');
    const history=inspectAppliedRolloverHistory(root,oldBundle,oldJournal,oldJournal.lease,p.bundle_sha256,p.transaction_id,{testMode,evidenceClosure:p.evidence_closure??null,contract});
    for(const ref of history)check(!!historyIndex.find(ref),
      'KRM_PREDECESSOR_HISTORY_NOT_SEALED');
    check(oldBundle.sql.length===(bundle.sql_adoption_count??3) && oldBundle.sql.every((row,i)=>equal(row,bundle.sql[i])),
      'KRM_REUSED_SQL_IDENTITY_CHANGED');
    check(equal(inspectRolloverAssetDelta(effective.files.filter(r=>!(bundle.removed_files||[]).some(x=>x.path===r.path)),bundle.files,contract),bundle.asset_delta||null),'KRM_ASSET_DELTA_CHANGED');
    if(bundle.config_mode==='ADOPT')check(adoptedConfigMatches(bundle,{...oldBundle,config:effective.config,
      config_identity_sha256:effective.config_identity_sha256},contract),'KRM_CONFIG_ADOPTION_CHANGED');
    const nativeRecovery=bundle.native_mode==='ADOPT'?predecessorNativeRecovery(bundle,bundleRoot):null;
    const a=await authority(ctx,args.adapterFactory);
    const before=assertRuntime(await a.snapshot());
    if(nativeRecovery)assertAdoptedNativeCurrent(before,nativeRecovery.value,root,bundle);
    for(let i=0;i<bundle.sql.length;i++)check(sqlStateAllowed(KRM,i,(await a.inspectSql(i)).state,oldBundle.sql.length),'KRM_ROLLOVER_SQL_STATE_CHANGED');
    if(args.v2ReleaseData){const vf=at(txRoot,'release-data.json');if(exists(vf))check(equal(read(vf),args.v2ReleaseData),'V2_RELEASE_CHANGED');else writeNew(vf,args.v2ReleaseData);}
    if(!prior)writeNew(intentFile,{schema_version:'krm-rollover-handoff-v1',...binding,predecessor:p.transaction_id,
      bundle_file:path.resolve(bundleFile),original,next,created_at:now()});
    await durable(afterDurable,'intent',ctx);
    for(const r of [bundle.preflight,bundle.manifest,bundle.baseline,...(bundle.native_build?[bundle.native_build]:[]),
      p.journal,p.lease,p.pending,p.state,...terminalRefs,...p.history,...Object.values(bundle.asset_component||{}),
      ...(bundle.hub_package?[bundle.hub_package.manifest,...bundle.hub_package.files]:[]),...Object.values(bundle.producer_binding||{})].filter(Boolean))
      copyVerified(at(bundleRoot,r.path),at(txRoot,'bundle/'+r.path),r.sha256);
    for(const r of [...bundle.native,...bundle.sql,...bundle.files,...bundle.config])
      copyVerified(at(bundleRoot,r.source),at(txRoot,'bundle/'+r.source),r.sha256);
    copyVerified(bundleFile,at(txRoot,'bundle/bundle.json'),bundleHash);
    await durable(afterDurable,'bundle',ctx);
    const rollback=structuredClone(bundle.rollback);
    for(const row of [...rollback.native_preimages.filter(r=>r.sha256!==null),...rollback.web_preimages.filter(r=>r.sha256!==null),
      ...rollback.config_preimages.filter(r=>r.action==='RESTORE_PREIMAGE')]) {
      const backup=at(txRoot,'rollback/'+row.path);copyVerified(at(root,row.path),backup,row.sha256);
      row.backup_path=path.relative(root,backup).replaceAll('\\','/');
    }
    verifyKrmRollbackBackups(root,rollback,opened.manifest,contract);
    const rollbackFile=at(txRoot,'rollback.json');
    if(exists(rollbackFile))check(equal(read(rollbackFile),rollback),'KRM_ROLLBACK_CHANGED');else writeNew(rollbackFile,rollback);
    const journalFile=at(txRoot,'journal.json');
    const j={schema_version:'krm-executor-journal-v1',...binding,lease,status:'HANDOFF',revision:0,stages:{},
      rollback:reference(root,rollbackFile),handoff:reference(root,intentFile)};
    if(exists(journalFile))check(equal(read(journalFile),j),'KRM_HANDOFF_JOURNAL_CHANGED');else writeNew(journalFile,j);
    await durable(afterDurable,'journal',ctx);
    // Recheck after lengthy staging. No old payload mutation has occurred.
    for(const ref of [p.journal,...terminalRefs,...p.history])check(sameHash(hash(productionFile(ref)),ref.sha256),'KRM_PREDECESSOR_HISTORY_CHANGED');
    assertFiles(root,[...oldBundle.native,...effective.files,...(effective.config||[]),...(effective.chain?.absent||[])]);assertFiles(root,configPreimages(bundle),'preimage_sha256');
    const staged=assertRuntime(await a.snapshot());
    if(nativeRecovery)assertAdoptedNativeCurrent(staged,nativeRecovery.value,root,bundle);
    for(let i=0;i<bundle.sql.length;i++)check(sqlStateAllowed(KRM,i,(await a.inspectSql(i)).state,oldBundle.sql.length),'KRM_ROLLOVER_SQL_STATE_CHANGED');
    for(const [index,key,file] of [[0,'lease',KRM_LEASE],[1,'pending',KRM_PENDING],[2,'state',STATE]]) {
      const cut=checkShared();
      if(cut===index) {
        const target=at(root,file);
        if(terminal && key==='lease')writeNew(target,next[key]);
        else atomic(target,next[key]);
      }
      await durable(afterDurable,key,ctx);
    }
    check(equal(shared(),next),'KRM_HANDOFF_COMMIT_CHANGED');
    const commit=at(txRoot,'handoff.complete.json');
    if(!exists(commit))writeNew(commit,{schema_version:'krm-rollover-handoff-complete-v1',...binding,
      intent:reference(root,intentFile),predecessor_journal:p.journal,completed_at:now()});
    await durable(afterDurable,'complete',ctx);
    atomic(journalFile,{...j,status:'READY',revision:1});
    return context(root,transactionId,testMode);
  } catch(error) {
    // A contending caller owns no successor lock and must not write there.
    if(unlock)writeNew(at(txRoot,'failures/handoff-'+randomUUID()+'.json'),{
      transaction_id:transactionId,bundle_sha256:bundleHash,stage:'HANDOFF',result:'STOP_RECOVER',error:error.message,
      recovery_decision:'RETAIN_ACTIVE_LEASE; RESUME_ONLY_EXACT_DURABLE_HANDOFF_CUT',at:now()});
    throw error;
  } finally {if(unlock)unlock();if(unlockAborted)unlockAborted();unlockOld();}
}

// Config uses the executor's intent and preimage contract. No catch-and-guess
// restoration: an interrupted replacement requires explicit recovery.
export async function applyRolloverConfig(ctx,afterDurable) {
  const KRM=ctx.contract||historicalKrm;
  const rows=ctx.bundle.config,backups=verifyReference(ctx.root,read(at(ctx.txRoot,'journal.json')).rollback).config_preimages;
  const targets=KRM.rollover?.hub_package?.targets?.map(x=>x.path)||[];
  check(rows?.length===2+targets.length && equal(rows.map(r=>r.path),
    ['ops/ro-stack/stack.config.psd1','ops/ro-stack/ro-stack.ps1',...targets]),
    'KRM_CONFIG_PATHS_INVALID');
  assertFiles(ctx.root,rows,'preimage_sha256');
  for(const [i,row] of rows.entries()) {
    ctx.assertOwned();const backup=backups.find(x=>x.path===row.path);
    check(backup && (row.preimage_sha256===null
      ? backup.action==='REMOVE_CREATED_PATH' && backup.sha256===null && !backup.backup_path
      : backup.action==='RESTORE_PREIMAGE' && sameHash(hash(at(ctx.root,backup.backup_path)),row.preimage_sha256)),
      'KRM_CONFIG_BACKUP_CHANGED');
    if((ctx.bundle.config_launcher_update || isHuntSafetyHubUpdate(KRM)) && sameHash(row.preimage_sha256,row.sha256)) {
      check(sameHash(hash(at(ctx.bundleRoot,row.source)),row.sha256),'KRM_STAGED_BYTES_CHANGED');
      ctx.assertOwned();assertFiles(ctx.root,[row]);continue;
    }
    const target=at(ctx.root,row.path),temp=target+'.krm-'+ctx.transactionId+'-'+randomUUID()+'.partial';
    copyVerified(at(ctx.bundleRoot,row.source),temp,row.sha256);
    ctx.assertOwned();assertFiles(ctx.root,[row],'preimage_sha256');
    fs.renameSync(temp,target);assertFiles(ctx.root,[row]);
    if(afterDurable)await afterDurable('config:file:'+i,ctx);
  }
  ctx.assertOwned();assertFiles(ctx.root,rows);
  return {files:rows.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256})),config_identity_sha256:ctx.bundle.config_identity_sha256};
}
