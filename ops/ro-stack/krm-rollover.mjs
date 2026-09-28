import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { KRM } from './krm-release-identity.mjs';
import { KRM_LEASE,KRM_PENDING,verifyKrmRollbackBackups } from './krm-successor-contract.mjs';
import { verifyBundle,copyVerified } from './krm-release-bundle.mjs';
import { STATE,STAGES,at,read,hash,check,equal,sameHash,writeNew,atomic,reference,
  verifyReference,transactionPath,identities,assertFiles,assertRuntime,now,predecessorEvidence } from './krm-executor-contract.mjs';

const exists=fs.existsSync;
const durable=async(hook,name,ctx)=>{if(hook)await hook('rollover:'+name,ctx);};

// This extends the existing executor. Both locks use its exact legacy lock
// filename/protocol, so an unmodified old executor cannot run concurrently.
export async function rolloverBegin(args,{lock,authority,context,otherLocks}) {
  const {root,transactionId,testMode,afterDurable}=args,txRoot=transactionPath(root,transactionId);
  const intentFile=at(txRoot,'handoff.intent.json'),prior=exists(intentFile)?read(intentFile):null;
  let bundleFile=exists(at(txRoot,'bundle/bundle.json'))?at(txRoot,'bundle/bundle.json'):(prior?.bundle_file||args.bundleFile);
  const bundleHash=prior?.bundle_sha256||args.bundleSha256;
  check(bundleFile && bundleHash && (!args.bundleSha256||sameHash(bundleHash,args.bundleSha256)),'KRM_ROLLOVER_BUNDLE_REQUIRED');
  const opened=verifyBundle(bundleFile,bundleHash,root,testMode),{bundle,bundleRoot}=opened,p=bundle.predecessor;
  check(p && p.transaction_id!==transactionId,'KRM_ROLLOVER_PREDECESSOR_REQUIRED');
  const oldRoot=transactionPath(root,p.transaction_id);
  check(exists(oldRoot),'KRM_PREDECESSOR_MISSING');
  const unlockOld=lock({txRoot:oldRoot,transactionId:p.transaction_id});let unlock;
  try {
    unlock=lock({txRoot,transactionId});
    const original={lease:verifyReference(bundleRoot,p.lease),pending:verifyReference(bundleRoot,p.pending),state:verifyReference(bundleRoot,p.state)};
    const oldJournal=verifyReference(bundleRoot,p.journal);
    check(p.lease.original_path===KRM_LEASE && p.pending.original_path===KRM_PENDING && p.state.original_path===STATE &&
      p.journal.original_path===path.relative(root,at(oldRoot,'journal.json')).replaceAll('\\','/'), 'KRM_ROLLOVER_REFERENCE_LOCATION');
    const generation=original.lease.fencing_generation??0;
    check(Number.isSafeInteger(generation) && generation>=0 && generation<Number.MAX_SAFE_INTEGER,'KRM_FENCE_GENERATION_INVALID');
    const lease={...original.lease,transaction_id:transactionId,bundle_sha256:bundleHash,
      fencing_generation:generation+1,predecessor_transaction_id:p.transaction_id,
      web_deploy_git_sha:bundle.release.web_sha,native_deploy_git_sha:bundle.release.native_sha,asset_git_sha:bundle.release.asset_sha,
      config_identity_sha256:bundle.config_identity_sha256,admission_manifest_sha256:bundle.manifest.sha256,
      manifest_digest:opened.manifest.manifest_digest};
    const binding={transaction_id:transactionId,lease_id:lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:bundleHash,
      fencing_generation:lease.fencing_generation,config_identity_sha256:bundle.config_identity_sha256};
    const next={lease,pending:{schema_version:'krm-successor-pending-v1',...binding,release:identities()},
      state:{...original.state,pending_krm_transaction:transactionId,deployment_lease:'ACTIVE',fencing_generation:lease.fencing_generation,
        config_identity_sha256:bundle.config_identity_sha256}};
    const ctx={root,txRoot,transactionId,testMode,preflightOnly:true,...opened,bundleHash,lease};
    const shared=()=>({lease:read(at(root,KRM_LEASE)),pending:read(at(root,KRM_PENDING)),state:read(at(root,STATE))});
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
    check(equal(oldJournal.lease,original.lease) && oldJournal.status==='APPLIED' && original.lease.status==='ACTIVE' &&
      original.lease.transaction_id===p.transaction_id && original.lease.owner_task_id===KRM.owner &&
      sameHash(original.lease.bundle_sha256,p.bundle_sha256) && original.pending.transaction_id===p.transaction_id &&
      original.pending.lease_id===original.lease.lease_id && original.state.pending_krm_transaction===p.transaction_id,
      'KRM_PREDECESSOR_IDENTITY_CHANGED');
    // All immutable copied history must still match its original. Shared
    // lease/pending/state are intentionally handled separately above.
    for(const ref of [p.journal,...p.history])check(sameHash(hash(at(root,ref.original_path)),ref.sha256),'KRM_PREDECESSOR_HISTORY_CHANGED');
    for(const name of ['closed.json','final-receipt.json','lease-released.json'])
      check(!exists(at(oldRoot,name)),'KRM_PREDECESSOR_ALREADY_TERMINAL');
    const oldBundleRef={path:path.relative(root,at(oldRoot,'bundle/bundle.json')).replaceAll('\\','/'),sha256:p.bundle_sha256};
    const oldBundle=predecessorEvidence(bundle,bundleRoot,oldBundleRef).value;
    check(equal(oldBundle.release,original.pending.release),'KRM_PREDECESSOR_RELEASE_CHANGED');
    assertFiles(root,[...oldBundle.native,...oldBundle.files]);
    assertFiles(root,[...bundle.native,...bundle.files,...bundle.config],'preimage_sha256');
    for(const s of STAGES) {
      const r=predecessorEvidence(bundle,bundleRoot,oldJournal.stages[s]).value;
      check(r.result==='COMPLETE' && r.stage===s && r.transaction_id===p.transaction_id && r.lease_id===lease.lease_id &&
        r.owner_task_id===KRM.owner && sameHash(r.bundle_sha256,p.bundle_sha256),'KRM_PREDECESSOR_STAGE_INVALID');
      if(s.startsWith('sql-')) {
        const i=Number(s.slice(4));check(equal(oldBundle.sql[i],bundle.sql[i]) && r.actual.state==='AFTER','KRM_REUSED_SQL_IDENTITY_CHANGED');
      } else if(s==='assets'||s==='web') {
        const payload=predecessorEvidence(bundle,bundleRoot,r.actual.receipt).value;
        const rows=oldBundle.files.filter(x=>(s==='assets')===(x.source_class==='PRIVATE_ASSET_RELEASE'));
        check(payload.result==='COMPLETE' && payload.phase===s && payload.transaction_id===p.transaction_id &&
          payload.lease_id===lease.lease_id && payload.owner_task_id===KRM.owner && sameHash(payload.bundle_sha256,p.bundle_sha256) &&
          payload.files?.length===rows.length && new Set(payload.files.map(x=>x.path)).size===rows.length &&
          rows.every(x=>payload.files.some(y=>y.path===x.path && sameHash(x.sha256,y.sha256))),'KRM_PREDECESSOR_PAYLOAD_INVALID');
        for(const row of payload.files)if(row.preimage_sha256!==null)
          check(row.backup_path && sameHash(hash(at(root,row.backup_path)),row.preimage_sha256),'KRM_PREDECESSOR_BACKUP_CHANGED');
      }
    }
    const assets=b=>b.files.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE').map(({path,sha256})=>({path,sha256})).sort((a,b)=>a.path.localeCompare(b.path));
    check(equal(assets(oldBundle),assets(bundle)),'KRM_REUSED_ASSETS_CHANGED');
    const a=await authority(ctx,args.adapterFactory);
    assertRuntime(await a.snapshot());for(let i=0;i<3;i++)check((await a.inspectSql(i)).state==='AFTER','KRM_ROLLOVER_SQL_NOT_AFTER');
    if(!prior)writeNew(intentFile,{schema_version:'krm-rollover-handoff-v1',...binding,predecessor:p.transaction_id,
      bundle_file:path.resolve(bundleFile),original,next,created_at:now()});
    await durable(afterDurable,'intent',ctx);
    for(const r of [bundle.preflight,bundle.manifest,bundle.baseline,...(bundle.native_build?[bundle.native_build]:[]),
      p.journal,p.lease,p.pending,p.state,...p.history])copyVerified(at(bundleRoot,r.path),at(txRoot,'bundle/'+r.path),r.sha256);
    for(const r of [...bundle.native,...bundle.sql,...bundle.files,...bundle.config])
      copyVerified(at(bundleRoot,r.source),at(txRoot,'bundle/'+r.source),r.sha256);
    copyVerified(bundleFile,at(txRoot,'bundle/bundle.json'),bundleHash);
    await durable(afterDurable,'bundle',ctx);
    const rollback=structuredClone(bundle.rollback);
    for(const row of [...rollback.native_preimages,...rollback.web_preimages.filter(r=>r.sha256!==null),...rollback.config_preimages]) {
      const backup=at(txRoot,'rollback/'+row.path);copyVerified(at(root,row.path),backup,row.sha256);
      row.backup_path=path.relative(root,backup).replaceAll('\\','/');
    }
    verifyKrmRollbackBackups(root,rollback,opened.manifest);
    const rollbackFile=at(txRoot,'rollback.json');
    if(exists(rollbackFile))check(equal(read(rollbackFile),rollback),'KRM_ROLLBACK_CHANGED');else writeNew(rollbackFile,rollback);
    const journalFile=at(txRoot,'journal.json');
    const j={schema_version:'krm-executor-journal-v1',...binding,lease,status:'HANDOFF',revision:0,stages:{},
      rollback:reference(root,rollbackFile),handoff:reference(root,intentFile)};
    if(exists(journalFile))check(equal(read(journalFile),j),'KRM_HANDOFF_JOURNAL_CHANGED');else writeNew(journalFile,j);
    await durable(afterDurable,'journal',ctx);
    // Recheck after lengthy staging. No old payload mutation has occurred.
    for(const ref of [p.journal,...p.history])check(sameHash(hash(at(root,ref.original_path)),ref.sha256),'KRM_PREDECESSOR_HISTORY_CHANGED');
    assertFiles(root,[...oldBundle.native,...oldBundle.files]);assertFiles(root,bundle.config,'preimage_sha256');
    assertRuntime(await a.snapshot());for(let i=0;i<3;i++)check((await a.inspectSql(i)).state==='AFTER','KRM_ROLLOVER_SQL_NOT_AFTER');
    for(const [index,key,file] of [[0,'lease',KRM_LEASE],[1,'pending',KRM_PENDING],[2,'state',STATE]]) {
      const cut=checkShared();if(cut===index)atomic(at(root,file),next[key]);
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
  } finally {if(unlock)unlock();unlockOld();}
}

// Config uses the executor's intent and preimage contract. No catch-and-guess
// restoration: an interrupted replacement requires explicit recovery.
export async function applyRolloverConfig(ctx,afterDurable) {
  const rows=ctx.bundle.config,backups=verifyReference(ctx.root,read(at(ctx.txRoot,'journal.json')).rollback).config_preimages;
  check(rows?.length===2 && equal(rows.map(r=>r.path).sort(),['ops/ro-stack/ro-stack.ps1','ops/ro-stack/stack.config.psd1']),
    'KRM_CONFIG_PATHS_INVALID');
  assertFiles(ctx.root,rows,'preimage_sha256');
  for(const [i,row] of rows.entries()) {
    ctx.assertOwned();const backup=backups.find(x=>x.path===row.path);
    check(backup && sameHash(hash(at(ctx.root,backup.backup_path)),row.preimage_sha256),'KRM_CONFIG_BACKUP_CHANGED');
    const target=at(ctx.root,row.path),temp=target+'.krm-'+ctx.transactionId+'-'+randomUUID()+'.partial';
    copyVerified(at(ctx.bundleRoot,row.source),temp,row.sha256);
    ctx.assertOwned();assertFiles(ctx.root,[row],'preimage_sha256');
    fs.renameSync(temp,target);assertFiles(ctx.root,[row]);
    if(afterDurable)await afterDurable('config:file:'+i,ctx);
  }
  ctx.assertOwned();assertFiles(ctx.root,rows);
  return {files:rows.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256})),config_identity_sha256:ctx.bundle.config_identity_sha256};
}
