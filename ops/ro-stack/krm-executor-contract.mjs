import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { boundedPath, digest, readJson, decodeGovernanceJson } from './legacy-production-baseline.mjs';
import { verifiedDigest } from './krm-verified-digest-cache.mjs';
import { KRM,krmDigest,krmAdditiveSqlRetention,restoreKrmSealBinding,KRM_RETIRABLE_LOGIN_BACKGROUND as LOGIN_BACKGROUND } from './krm-release-identity.mjs';
import { assertRecoveryLive,assertRuntime,projectNativeGeneration,completedNativeStageGeneration } from './krm-runtime-recovery.mjs';
export {assertRuntime};
import {nativeNotStarted} from './krm-successor10-recovery.mjs';
import {sealedSkill516} from './krm-skill516-config.mjs';
import {verifyAbortedLineage} from './krm-abort-lineage.mjs';
import {verifyFailedClosureTerminal as verifyS16FailedClosureTerminal,verifyFailedClosurePacket as verifyS16FailedClosurePacket,consumedFailureCount} from './krm-g95-failed-closure.mjs';
import {G95,assertG95WebOnlyScope} from './krm-web-only-admission.mjs';
import {assertReleaseScope,releaseProfile,validateReleaseData,dataHash,isPrivateAddition,privateAdditionRow} from './krm-release-data.mjs';
import {webRuntimeSourceClass} from './web-runtime-source-policy.mjs';
import {verifyStartOwnership} from './krm-launch-ownership.mjs';
import {G106_RECOVERY,G106_SERVICE,G106_ROLLBACK_CONTINUATION,verifyAcceptanceVerifierProvenance} from './krm-v2-authority.mjs';

const historicalKrm=KRM;
export const STATE = '.local/ro-stack/production-deployment-state.json';
export const STAGES = ['sql-0','sql-1','sql-2','native','assets','web'];
// A FINALIZED predecessor has released its shared lease and pending files.
// Its lease identity is the journal's lease, bound to the three sealed
// terminal receipts. Any other terminal shape fails closed.
export const TERMINAL_KEYS = ['final_receipt','closed','lease_released'];
export function verifiedPredecessorOwner(p,dir,bundle) {
  const exact=G108_HUB_CORRECTION;
  const base='.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle';
  const load=ref=>{
    if(!p.history)return verifyReference(dir,ref);
    const rows=p.history.filter(r=>r.original_path===ref.path&&sameHash(r.sha256,ref.sha256));
    check(rows.length>0&&rows.every(r=>r.path===rows[0].path),'KRM_PREDECESSOR_EVIDENCE_NOT_SEALED');
    return verifyReference(dir,rows[0]);
  };
  if(p.transaction_id!==exact.transaction_id){
    // A producer-bound predecessor proves its owner through its own sealed
    // binding, exactly like the G108 branch below. Legacy bundles keep the
    // historical owner rule unchanged.
    let sealed=bundle;
    if(!sealed){try{sealed=load({path:base+'/bundle.json',sha256:p.bundle_sha256});}catch{sealed=null;}}
    if(!sealed?.producer_binding){
      check(!sealed||sealed.owner_task_id===historicalKrm.owner,'KRM_PREDECESSOR_OWNER_UNBOUND');
      return historicalKrm.owner;
    }
  } else check(sameHash(p.bundle_sha256,exact.bundle_sha256),'KRM_PREDECESSOR_OWNER_UNBOUND');
  let original;
  try{original=load({path:base+'/bundle.json',sha256:p.bundle_sha256});}
  catch(e){if(p.transaction_id===exact.transaction_id)throw e;check(false,'KRM_PREDECESSOR_OWNER_UNBOUND:'+e.message);}
  check(!bundle||equal(bundle,original),'KRM_PREDECESSOR_BUNDLE_CHANGED');
  const binding=restoreKrmSealBinding(original,base,(_root,ref)=>load({...ref,path:base+'/'+ref.path}));
  const owner=p.transaction_id===exact.transaction_id?exact.owner:binding.contract.owner;
  check(binding.contract.owner===owner&&binding.release.owner_task_id===owner&&original.owner_task_id===owner&&
    binding.release.release_id===p.transaction_id&&equal(original.release,{web_sha:binding.release.sources.web.sha,
      native_sha:binding.release.sources.native.sha,asset_sha:binding.release.sources.assets.sha}), 'KRM_PREDECESSOR_OWNER_UNBOUND');
  return owner;
}
export function predecessorLease(p,dir) {
  if(!p.terminal)return verifyReference(dir,p.lease);
  check(p.lease===null && p.pending===null && TERMINAL_KEYS.every(k=>p.terminal[k]?.path && p.terminal[k]?.sha256),
    'KRM_TERMINAL_PREDECESSOR_INVALID');
  const j=verifyReference(dir,p.journal),[fr,cl,rel]=TERMINAL_KEYS.map(k=>verifyReference(dir,p.terminal[k])),l=j.lease;
  const owner=verifiedPredecessorOwner(p,dir);
  const same=x=>x.transaction_id===p.transaction_id && x.lease_id===l?.lease_id &&
    x.fencing_generation===l?.fencing_generation && sameHash(x.bundle_sha256,p.bundle_sha256);
  check(j.status==='FINALIZED' && j.transaction_id===p.transaction_id && j.owner_task_id===owner &&
    sameHash(j.bundle_sha256,p.bundle_sha256) && l?.status==='ACTIVE' && l.transaction_id===p.transaction_id &&
    l.owner_task_id===owner && sameHash(l.bundle_sha256,p.bundle_sha256) &&
    fr.result==='PROMOTED' && same(fr) && same(cl) && same(rel) &&
    sameHash(j.final_receipt?.sha256,p.terminal.final_receipt.sha256) &&
    sameHash(cl.receipt?.sha256,p.terminal.final_receipt.sha256) &&
    sameHash(rel.terminal_receipt?.sha256,p.terminal.final_receipt.sha256),'KRM_TERMINAL_PREDECESSOR_INVALID');
  return l;
}
export const predecessorOriginalLease=(p,dir)=>p.terminal?(predecessorLease(p,dir),null):verifyReference(dir,p.lease);
export const predecessorJournalStatus=p=>p.terminal?'FINALIZED':'APPLIED';

// Terminal fences authenticate the final KRM base, overlays and failed closures.
export const WEB_OVERLAY_SCHEMAS=Object.freeze(['web-only-login-final-v1','web-only-g95-final-v1','web-only-v2-final-v1']);
export const WEB_OVERLAY_KEYS=Object.freeze(['final_receipt','closed','lease_released','dashboard_receipt']);
export const webOverlays=p=>p?.web_overlays||[];
export function predecessorNextFence(p,lease,composite=null) {
  const next=(lease?.fencing_generation??0)+webOverlays(p).length+
    webOverlays(p).reduce((n,o)=>n+consumedFailureCount(o.consumed_failed_evidence||[]),0)+1;
  if(composite?.state?.last_failed_transaction_closure===undefined)return next;
  check(p.terminal && composite.chain?.last,'KRM_TERMINAL_FAILED_FENCE_CONTEXT');
  const proof=assertCompositeState(composite.root,composite.state,{chain:composite.chain,
    baseRelease:composite.baseRelease,scan:false,closureOptions:composite.closureOptions||{}});
  check(proof.product_fence===next-1,'KRM_TERMINAL_FAILED_FENCE_PRODUCT');
  return proof.next_fence;
}
// Verify the sealed predecessor state before advancing its fence.
export function verifiedPredecessorNextFence(bundle,base,lease,contract=historicalKrm,
  {root=bundle.production_root,closureOptions={testMode:bundle.test_mode}}={}) {
  const p=bundle.predecessor,state=verifyReference(base,p.state);
  if(!p.terminal && !p.aborted_lineage && state.last_failed_transaction_closure!==undefined){
    const journal=verifyReference(base,p.journal),pending=verifyReference(base,p.pending);
    check(journal.status==='APPLIED' && equal(journal.lease,lease) && lease.status==='ACTIVE' &&
      lease.transaction_id===p.transaction_id && state.fencing_generation===lease.fencing_generation &&
      pending.fencing_generation===lease.fencing_generation && pending.lease_id===lease.lease_id &&
      pending.transaction_id===p.transaction_id && state.pending_krm_transaction===p.transaction_id,
      'KRM_APPLIED_FENCE_CONTEXT');
    return predecessorNextFence(p,lease);
  }
  if(state.last_failed_transaction_closure===undefined)return predecessorNextFence(p,lease);
  const old=predecessorEvidence(bundle,base,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',
    sha256:p.bundle_sha256}).value;
  const effective=effectivePredecessor(bundle,base,old,lease,contract),ref=p.terminal?.final_receipt;
  const chain=effective.chain||{last:{transaction_id:p.transaction_id,fence:lease.fencing_generation,
    final_receipt:{path:ref?.original_path??ref?.path,sha256:ref?.sha256},web_sha:effective.release.web_sha,asset_sha:effective.release.asset_sha}};
  const next=predecessorNextFence(p,lease,{root,state,chain,baseRelease:old.release,closureOptions});
  if(!webOverlays(p).length && state.last_failed_transaction_closure.fencing_generation<lease.fencing_generation){
    const latest=state.latest_deployment_transaction_state,j=verifyReference(base,p.journal);
    check(latest?.transaction_id===p.transaction_id&&latest.status==='FINALIZED'&&latest.fence===lease.fencing_generation&&
      latest.revision===j.revision&&sameHash(latest.receipt_sha256,ref.sha256),'KRM_TERMINAL_FINALIZED_CONTROL_CHANGED');
  }
  return next;
}
const OVERLAY_RECEIPT_FILES={final_receipt:'final-receipt.json',closed:'closed.json',lease_released:'lease-released.json'};
const DASHBOARD_RECEIPT=/^\.local\/ro-stack\/dashboard\/deploy-receipts\/manifest-[a-f0-9]{32}\/deploy-receipt\.json$/;
const TERMINAL_JOURNAL_STATUSES=['APPLIED','FINALIZED','ABORTED'];
const origin=ref=>ref?.original_path??ref?.path;
// Overlay evidence refs as the transaction directory lays them out on disk.
export function webOverlayReferences(root,transactionId) {
  const tx='.local/ro-stack/krm-transactions/'+transactionId+'/';
  check(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(transactionId||''),'KRM_WEB_OVERLAY_INVALID');
  const refs=Object.fromEntries(Object.entries(OVERLAY_RECEIPT_FILES).map(([k,f])=>{
    check(fs.existsSync(at(root,tx+f)),'KRM_WEB_OVERLAY_RECEIPT_MISSING:'+k);return [k,reference(root,at(root,tx+f))];}));
  const final=read(at(root,refs.final_receipt.path)),dashboard=final.dashboard_deploy_receipt;
  check(typeof dashboard==='string' && DASHBOARD_RECEIPT.test(dashboard) && fs.existsSync(at(root,dashboard)),
    'KRM_WEB_OVERLAY_RECEIPT_MISSING:dashboard_receipt');
  return {transaction_id:transactionId,...refs,dashboard_receipt:reference(root,at(root,dashboard)),
    ...(['web-only-g95-final-v1','web-only-v2-final-v1'].includes(final.schema_version)?{consumed_failed_evidence:final.consumed_failed_evidence,complete_manifest:final.complete_manifest}: {})};
}
// Validate the ordered overlay chain against the contract spec. load(ref) must
// return hash-verified JSON. Returns the effective predecessor Web rows (base
// bundle rows with each overlay's promoted bytes) and the last overlay identity.
export function webOverlayScopeBaseline(manifest,files){
  const projection=rows=>rows.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path));
  const wanted=manifest.release_data.predecessor.product.inventory_sha256;
  if(dataHash(projection(files))===wanted)return files;
  const rows=new Map(manifest.files.map(r=>[r.path,r])),changes=new Map(manifest.release_data.changes.map(r=>[r.path,r]));
  // Preserve the exact representation authenticated by this overlay. Hash
  // bytes, paths and source classes must still agree with the prior bundle.
  const projected=files.map(r=>{const row=rows.get(r.path),change=changes.get(r.path),pin=change?.before_sha256??row?.production_preimage_sha256;
    check(/^[a-f0-9]{64}$/i.test(pin||'')&&sameHash(pin,r.sha256)&&
      (row?row.source_class===r.source_class:change?.operation==='DELETE'),'KRM_OVERLAY_PREIMAGE_IDENTITY');
    return {...r,sha256:pin};});
  check(dataHash(projection(projected))===wanted,'KRM_OVERLAY_PREIMAGE_DIGEST');
  return projected;
}
export function verifyWebOverlayChain({spec,overlays,load,base,baseRelease,baseFence,baseFiles,closureOptions={}}) {
  const expected=spec?.web_overlays||[];
  check(Array.isArray(expected) && Array.isArray(overlays) && overlays.length>0 && overlays.length===expected.length,
    'KRM_WEB_OVERLAY_NOT_AUTHORIZED');
  const files=baseFiles.map(r=>({...r})),byPath=new Map(files.map(r=>[r.path,r])),seen=new Set([base]),
    source_layers=[{transaction_id:base,web_sha:baseRelease.web_sha,asset_sha:baseRelease.asset_sha,files:baseFiles}];
  const removed=new Set(),absent=[];
  let previous=base,fence=baseFence,last=null,assetSha=baseRelease.asset_sha;
  for(const [i,o] of overlays.entries()) {
    const tx=o?.transaction_id,dir='.local/ro-stack/krm-transactions/'+tx+'/';
    check(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(tx||'') && !seen.has(tx) && tx===expected[i].transaction_id &&
      WEB_OVERLAY_KEYS.every(k=>o[k]?.path && /^[a-f0-9]{64}$/i.test(o[k].sha256||'')) &&
      sameHash(o.final_receipt.sha256,expected[i].final_receipt_sha256) &&
      Object.entries(OVERLAY_RECEIPT_FILES).every(([k,f])=>origin(o[k])===dir+f) &&
      DASHBOARD_RECEIPT.test(origin(o.dashboard_receipt)||''),'KRM_WEB_OVERLAY_NOT_AUTHORIZED');
    seen.add(tx);
    const r=load(o.final_receipt),closed=load(o.closed),released=load(o.lease_released),d=load(o.dashboard_receipt);
    check(WEB_OVERLAY_SCHEMAS.includes(r.schema_version),'KRM_WEB_OVERLAY_UNRECOGNIZED');
    const g95=r.schema_version==='web-only-g95-final-v1',v2=r.schema_version==='web-only-v2-final-v1',governed=g95||v2;
    let profile=G95,removedRows=[],releaseData=null,sourceIdentity=null;
    if(governed) {
      const packet=o.consumed_failed_evidence;
      check((v2||r.web_git_sha===G95.sha)&&Array.isArray(packet)&&(v2||packet.length>0)&&equal(packet.map(x=>({path:origin(x),sha256:x.sha256})),r.consumed_failed_evidence),
        'KRM_G95_FAILED_FENCE_PACKET_INVALID');
      if(packet.length){
      const failed=verifyS16FailedClosurePacket(packet,load,closureOptions);
      check(failed.product_predecessor===previous&&sameHash(failed.proof.product_receipt_sha256,last?.final_receipt.sha256??spec.final_receipt_sha256)&&
        failed.fencing_generation===fence+(failed.consumed_fence_count??1)&&r.product_fence===fence&&r.previous_control_fence===failed.fencing_generation&&
        r.consumed_failed_fence?.transaction_id===failed.transaction_id,'KRM_G95_FAILED_FENCE_CHAIN_INVALID');
      fence=failed.fencing_generation;
      }else check(v2&&r.consumed_failed_fence===null&&r.product_fence===fence&&r.previous_control_fence===fence,'V2_FAILED_FENCE_CHAIN_INVALID');
      check(o.complete_manifest&&origin(o.complete_manifest)===r.complete_manifest?.path&&sameHash(o.complete_manifest.sha256,r.complete_manifest.sha256)&&
        sameHash(o.dashboard_receipt.sha256,r.dashboard_deploy_receipt_sha256),'KRM_G95_FINAL_HASH_BINDING_INVALID');
      const manifest=load(o.complete_manifest);sourceIdentity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,manifest[k]]));
      (v2?assertReleaseScope:assertG95WebOnlyScope)(manifest,{owner:r.owner_task_id,product:{transaction_id:previous,fence:r.product_fence},current_fence:fence,
        native_sha:baseRelease.native_sha,asset_sha:assetSha,baseline:v2?webOverlayScopeBaseline(manifest,files.filter(x=>!removed.has(x.path))):files.filter(x=>!removed.has(x.path))});
      if(v2){
        const d=validateReleaseData(manifest.release_data);releaseData=d;profile=releaseProfile(d);
        check(d.release_id===tx&&d.sources.web.sha===r.web_git_sha&&
          r.executor_schema===d.executor.schema_version&&r.executor_sha===d.cutover?.executor_exact_sha&&
          r.release_manifest_schema===d.schema_version&&r.release_manifest_digest===d.digest&&
          r.receipt_identity?.EXECUTOR_SCHEMA===d.executor.schema_version&&r.receipt_identity.EXECUTOR_SHA===d.cutover.executor_exact_sha&&
          r.receipt_identity.MANIFEST_SCHEMA===d.schema_version&&r.receipt_identity.MANIFEST_DIGEST===d.digest&&
          r.product_version===d.cutover?.product_version&&d.predecessor.product.receipt_sha256===(last?.final_receipt.sha256??spec.final_receipt_sha256),
          'V2_OVERLAY_RELEASE_IDENTITY');
        removedRows=manifest.removed_files;check(equal(removedRows,r.removed_files),'V2_OVERLAY_TOMBSTONES');
      }
      check(equal(manifest.files.filter(x=>profile.paths.includes(x.path)),r.files),'KRM_G95_COMPLETE_MANIFEST_CHANGED');
    }
    const rows=Array.isArray(r.files)?r.files:[];
    check(r.transaction_id===tx && r.deploy_id===tx && r.result==='PROMOTED' && r.predecessor===previous &&
      r.web_changed===true && r.native_changed===false && r.native_restart===false && r.assets_changed===isPrivateAddition(releaseData) &&
      r.sql_changed===false && r.config_changed===false && /^[a-f0-9]{40}$/.test(r.web_git_sha||'') &&
      r.native_git_sha===baseRelease.native_sha && r.asset_git_sha===(isPrivateAddition(releaseData)?releaseData.sources.assets.sha:assetSha) &&
      r.fencing_generation===fence+1 && r.health==='PASS' && r.openkore_runtime_count===0 &&
      r.live_acceptance_results?.pass===true && typeof r.lease_id==='string' && r.lease_id.length>0 &&
      origin(o.dashboard_receipt)===r.dashboard_deploy_receipt && rows.length+(removedRows.length)>0 &&
      new Set(rows.map(x=>String(x.path).toLowerCase())).size===rows.length,'KRM_WEB_OVERLAY_RECEIPT_INVALID');
    check(closed.transaction_id===tx && closed.status==='CLOSED' && released.transaction_id===tx &&
      released.lease_id===r.lease_id && sameHash(released.final_receipt_sha256,o.final_receipt.sha256),
      'KRM_WEB_OVERLAY_TERMINAL_INVALID');
    check(d.result==='CANDIDATE_ACTIVE' && d.final_state==='CANDIDATE_ACTIVE' && d.mode==='DEPLOY' && d.test_mode===(governed&&closureOptions.testMode===true) &&
      d.candidate_commit===r.web_git_sha && d.web_git_sha===r.web_git_sha && d.native_git_sha===baseRelease.native_sha &&
      d.rollback_performed===false && equal(d.native_pids_before,d.native_pids_after) && d.owner_task_id===r.owner_task_id &&
      Array.isArray(d.files) && d.files.length===rows.length+removedRows.length && equal([...(d.files_changed||[])].sort(),[...rows,...removedRows].map(x=>x.path).sort()),
      'KRM_WEB_OVERLAY_DEPLOY_RECEIPT_INVALID');
    for(const row of rows) {
      const current=byPath.get(row.path),deployed=d.files.find(x=>x.path===row.path);
      if(governed&&!current) {
        check(profile.added.includes(row.path)&&(row.source_class==='GIT_SOURCE'||(privateAdditionRow(releaseData,row.path)&&row.source_class==='PRIVATE_ASSET_RELEASE'))&&row.production_preimage==='ABSENT'&&
          row.production_preimage_sha256===null&&deployed?.production_preimage_sha256==='ABSENT'&&
          sameHash(deployed.candidate_sha256,row.sha256)&&Number.isSafeInteger(row.size)&&row.size>=0,'KRM_G95_ADDITION_CHAIN_INVALID');
        const added=removed.has(row.path)?files.find(x=>x.path===row.path):null;
        if(added)Object.assign(added,row);else files.push({...row});
        byPath.set(row.path,added||files.at(-1));removed.delete(row.path);
        for(let j=absent.length-1;j>=0;j--)if(absent[j].path===row.path)absent.splice(j,1);
        continue;
      }
      // Preserve the legacy dashboard subtree. The shared policy admits exact
      // runtime support paths only with GIT_SOURCE on both sides of the chain.
      const support=webRuntimeSourceClass(row.path)==='DASHBOARD_WEB_RUNTIME_SUPPORT';
      check(current && current.source_class!=='PRIVATE_ASSET_RELEASE' &&
        (String(row.path).startsWith('ops/ro-stack/dashboard/') ||
          (support && current.source_class==='GIT_SOURCE' && row.source_class==='GIT_SOURCE')) &&
        /^[a-f0-9]{64}$/i.test(row.sha256||'') &&
        deployed && sameHash(deployed.candidate_sha256,row.sha256) &&
        sameHash(deployed.production_preimage_sha256,current.sha256),'KRM_WEB_OVERLAY_FILE_CHAIN_INVALID:'+row.path);
      current.sha256=row.sha256.toUpperCase();
      if(governed){check(profile.replaced.includes(row.path)&&Number.isSafeInteger(row.size)&&row.size>=0,'KRM_G95_REPLACEMENT_INVALID');current.size=row.size;}
    }
    if(governed)check(equal([...rows,...removedRows].map(x=>x.path).sort(),[...profile.paths].sort()),'KRM_G95_EXACT_DELTA_REQUIRED');
    for(const row of removedRows){
      const current=byPath.get(row.path),deployed=d.files.find(x=>x.path===row.path);
      check(current&&current.source_class==='GIT_SOURCE'&&sameHash(current.sha256,row.before_sha256)&&
        row.operation==='DELETE'&&row.after_sha256===null&&deployed?.candidate_sha256===null&&
        sameHash(deployed.production_preimage_sha256,row.before_sha256),'V2_DELETION_CHAIN_INVALID');
      removed.add(row.path);byPath.delete(row.path);absent.push({path:row.path,sha256:null});
    }
    // Contract-pinned live amendments bind exact preimages and canonical Git bytes.
    const amend=expected[i].live_amendment;
    source_layers.push({transaction_id:tx,web_sha:r.web_git_sha,asset_sha:r.asset_git_sha,files:rows,...(sourceIdentity?{asset_identity:sourceIdentity}:{})});
    if(amend!==undefined) {
      verifyLiveAmendment(amend,rows,i===overlays.length-1||overlays[i+1]?.consumed_failed_evidence?.length>0,tx);
      for(const x of amend.files) {
        const current=byPath.get(x.path);
        check(sameHash(current?.sha256,x.receipt_sha256),'KRM_WEB_OVERLAY_AMENDMENT_BASE_CHANGED:'+x.path);
        current.sha256=x.sha256.toUpperCase();
      }
      for(const x of amend.removed) {
        check(sameHash(byPath.get(x.path)?.sha256,x.predecessor_sha256),'KRM_WEB_OVERLAY_AMENDMENT_BASE_CHANGED:'+x.path);
        removed.add(x.path);
        byPath.delete(x.path);
      }
      for(const p of [...amend.removed.map(x=>x.path),...amend.untracked_removed])absent.push({path:p,sha256:null});
      source_layers.push({transaction_id:tx+'@live',web_sha:amend.live_canonical_sha,asset_sha:r.asset_git_sha,
        files:amend.files.map(x=>({...x,source_class:'GIT_SOURCE'}))});
    }
    previous=tx;fence=r.fencing_generation;assetSha=r.asset_git_sha;
    last={transaction_id:tx,web_sha:r.web_git_sha,asset_sha:assetSha,fence,final_receipt:{path:dir+'final-receipt.json',sha256:o.final_receipt.sha256},
      ...(amend?{live_canonical_sha:amend.live_canonical_sha}:{})};
  }
  return {files:files.filter(r=>!removed.has(r.path)),last,absent,removed:[...removed],source_layers};
}
export function verifyLiveAmendment(a,rows,isLast,tx) {
  const paths=[...(a?.files||[]),...(a?.removed||[])].map(x=>String(x?.path).toLowerCase()).concat(
    (a?.untracked_removed||[]).map(x=>String(x).toLowerCase()));
  check(isLast && a?.schema_version==='krm-web-overlay-live-amendment-v1' && a.overlay_transaction_id===tx &&
    /^[a-f0-9]{40}$/.test(a.live_canonical_sha||'') &&
    Array.isArray(a.files) && Array.isArray(a.removed) && Array.isArray(a.untracked_removed) &&
    a.files.length+a.removed.length+a.untracked_removed.length>0 && new Set(paths).size===paths.length &&
    a.files.every(x=>rows.some(r=>r.path===x.path) && /^[a-f0-9]{64}$/i.test(x.sha256||'') &&
      /^[a-f0-9]{64}$/i.test(x.receipt_sha256||'') && /^[a-f0-9]{64}$/i.test(x.source_lf_sha256||'')) &&
    a.removed.every(x=>LOGIN_BACKGROUND.test(x.path||'') && /^[a-f0-9]{64}$/i.test(x.predecessor_sha256||'')) &&
    a.untracked_removed.every(x=>LOGIN_BACKGROUND.test(x)),'KRM_WEB_OVERLAY_AMENDMENT_INVALID');
}
function verifyRetainedFailedClosure(root,last,marker,failedFence) {
  const tx=transactionPath(root,last.transaction_id),fr=verifyReference(root,last.final_receipt);
  check(fr.bundle?.path===reference(root,at(tx,'bundle/bundle.json')).path,'KRM_HISTORICAL_FAILED_BUNDLE');
  const bundle=verifyReference(root,fr.bundle),baseline=verifyReference(at(tx,'bundle'),bundle.baseline);
  const terminal=Object.fromEntries(Object.entries(OVERLAY_RECEIPT_FILES).map(([key,file])=>
    [key,key==='final_receipt'?last.final_receipt:reference(root,at(tx,file))]));
  const lease=predecessorLease({transaction_id:last.transaction_id,bundle_sha256:fr.bundle.sha256,
    lease:null,pending:null,journal:reference(root,at(tx,'journal.json')),terminal},root);
  check(lease.fencing_generation===last.fence && fr.release?.web_sha===last.web_sha &&
    equal(bundle.release,fr.release) && equal(baseline.last_failed_transaction_closure,marker) &&
    Number.isSafeInteger(baseline.fencing_generation) && baseline.fencing_generation>=failedFence &&
    baseline.fencing_generation<last.fence,'KRM_HISTORICAL_FAILED_LINEAGE_INVALID');
}
// Current durable deployment state must match the last finalized product,
// with only an authenticated active failed successor advancing its fence.
export function assertCompositeState(root,state,{chain,baseRelease,self=null,scan=true,closureOptions={}}) {
  const l=chain.last;
  if(closureOptions.testMode)assertRoot(root,true);
  const marker=state.last_failed_transaction_closure;
  let controlFence=l.fence,failedClosure=null;
  if(marker!==undefined) {
    const tx=transactionPath(root,marker.transaction_id),j=read(at(tx,'journal.json'));
    const r=verifyS16FailedClosureTerminal(root,tx,j,closureOptions);
    const intent=read(at(tx,'failed-closure/intent.json'));
    check(equal(marker,intent.targets.state.last_failed_transaction_closure) &&
      equal(marker.receipt,j.failed_closure) && equal(marker.terminal_receipt,j.terminal_receipt) &&
      Number.isSafeInteger(r.fencing_generation),
      'KRM_COMPOSITE_FAILED_FENCE_INVALID');
    if(r.fencing_generation<l.fence) {
      // A lower fence alone is insufficient: the finalized product must have
      // sealed this exact authenticated marker into its pre-deployment state.
      verifyRetainedFailedClosure(root,l,marker,r.fencing_generation);
    } else {
      check(r.product_predecessor===l.transaction_id && sameHash(r.proof?.product_receipt_sha256,l.final_receipt.sha256) &&
        equal(state,intent.targets.state) && r.fencing_generation===l.fence+(r.consumed_fence_count??1),
        'KRM_COMPOSITE_FAILED_FENCE_INVALID');
      controlFence=r.fencing_generation;failedClosure={transaction_id:j.transaction_id,
        receipt:j.failed_closure,terminal_receipt:j.terminal_receipt};
    }
  }
  check(state.production_drift==='CLOSED' && state.deployment_lease==='RELEASED' && state.pending_krm_transaction===null &&
    state.deployment_disposition==='PROMOTED' && state.current_deploy_id===l.transaction_id &&
    state.last_deploy_receipt===l.final_receipt.path && sameHash(state.last_deploy_receipt_sha256,l.final_receipt.sha256) &&
    state.fencing_generation===controlFence && state.current_web_git_sha===l.web_sha &&
    state.current_native_git_sha===baseRelease.native_sha && state.current_asset_git_sha===(l.asset_sha??baseRelease.asset_sha),
    'KRM_COMPOSITE_PREDECESSOR_STATE_CHANGED');
  if(scan)assertNoLiveTransaction(root,self,closureOptions);
  return {product_fence:l.fence,current_fence:controlFence,next_fence:controlFence+1,failed_closure:failedClosure};
}
export function assertNoLiveTransaction(root,self=null,closureOptions={}) {
  if(closureOptions.testMode)assertRoot(root,true);
  const skip=new Set([self].flat().filter(Boolean));
  const dir=at(root,'.local/ro-stack/krm-transactions');
  for(const name of fs.existsSync(dir)?fs.readdirSync(dir).sort():[]) {
    if(skip.has(name) || !fs.lstatSync(path.join(dir,name)).isDirectory())continue;
    const tx=path.join(dir,name),journal=path.join(tx,'journal.json');
    // Same rule as the executor lock: only a live claim blocks; a dead claim is
    // reclaimed by the canonical lock protocol, never deleted here.
    const claim=path.join(tx,'executor.lock.json');
    if(fs.existsSync(claim)) {
      const pid=read(claim).pid;let alive=true;
      try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
      check(Number.isSafeInteger(pid) && pid>0 && !alive,'KRM_COMPOSITE_FOREIGN_EXECUTOR:'+name);
    }
    if(fs.existsSync(journal)) {
      const j=read(journal);
      if(j.status==='FAILED_CLOSED')verifyS16FailedClosureTerminal(root,tx,j,closureOptions);
      else check(TERMINAL_JOURNAL_STATUSES.includes(j.status),'KRM_COMPOSITE_ACTIVE_JOURNAL:'+name);
    }
    else check(!fs.existsSync(path.join(tx,'handoff.intent.json')),'KRM_COMPOSITE_FOREIGN_HANDOFF_INTENT:'+name);
  }
}
export function effectivePredecessor(bundle,dir,oldBundle,lease,KRM=historicalKrm) {
  const p=bundle.predecessor;
  const terminal=p.terminal?verifyReference(dir,p.terminal.final_receipt):null;
  const corrected=terminal?.config_amendment?verifyG108HubConfigRecord(ref=>{
    const matches=p.history.filter(r=>r.original_path===ref.path&&sameHash(r.sha256,ref.sha256));
    check(matches.length>0&&matches.every(r=>r.path===matches[0].path),'KRM_PREDECESSOR_EVIDENCE_NOT_SEALED');
    return verifyHistoryReference(dir,matches[0]);
  },terminal.config_amendment,oldBundle,lease,p.bundle_sha256):null;
  check(!terminal?.effective_config_identity||corrected&&sameHash(terminal.effective_config_identity,corrected.identity),
    'KRM_G108_HUB_EFFECTIVE_CONFIG');
  const amended=sealedSkill516(bundle,dir,oldBundle,KRM);
  const config=amended?.config??corrected?.config??oldBundle.config,config_identity_sha256=amended?.identity??corrected?.identity??oldBundle.config_identity_sha256;
  const job=terminal?.web_amendment?verifyG108JobWebRecord(r=>predecessorEvidence(bundle,dir,r).value,
    terminal.web_amendment,oldBundle,lease):null;
  if(job)check(terminal.web_git_sha===G108_JOB_WEB.web_sha&&equal(terminal.effective_release,{...oldBundle.release,web_sha:G108_JOB_WEB.web_sha}),
    'KRM_G108_JOB_PREDECESSOR_IDENTITY');
  const files=job?.files||oldBundle.files,release=job?terminal.effective_release:oldBundle.release;
  if(!webOverlays(p).length)return {files,config,config_identity_sha256,release,job,chain:null};
  check(p.terminal && !p.aborted_lineage,'KRM_WEB_OVERLAY_REQUIRES_FINALIZED_BASE');
  const chain=verifyWebOverlayChain({spec:KRM.rollover?.predecessor,overlays:p.web_overlays,load:ref=>verifyReference(dir,ref),
    base:p.transaction_id,baseRelease:release,baseFence:lease.fencing_generation??0,baseFiles:files});
  return {files:chain.files,config,config_identity_sha256,release:{...release,web_sha:chain.last.live_canonical_sha||chain.last.web_sha,asset_sha:chain.last.asset_sha??release.asset_sha},job,chain};
}
export const stagesFor = b => [...b.sql.map((_,i)=>'sql-'+i),...(b.predecessor?['config']:[]),'native','assets','web'];
export const adoptsStage = (b,s) => !!b.predecessor && (s.startsWith('sql-')
  ? Number(s.slice(4))<(b.sql_adoption_count??3) : s==='config'?b.config_mode==='ADOPT' && b.config_launcher_update===undefined:
    s==='native'?b.native_mode==='ADOPT':s==='web'?b.web_mode==='ADOPT':s==='assets'&&!b.asset_delta);
export const phaseRows = (b,s) => s==='native'?b.native:s==='config'?b.config:
  b.files.filter(r=>(s==='assets')===(r.source_class==='PRIVATE_ASSET_RELEASE') &&
    (s!=='assets' || !b.asset_delta || b.asset_delta.added.some(x=>x.path===r.path)) &&
    !(b.config||[]).some(c=>c.path.toLowerCase()===r.path.toLowerCase())).concat(s==='web'?(b.removed_files||[]):[]);
export const adoptedAssetRows = b => b.asset_delta?.adopted || b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
// Adoption preserves the complete effective Web representation and receipt lineage.
export function unchangedWebMatches(b,effective) {
  if(!b.predecessor || b.asset_delta || effective.chain || effective.receipt_supported===false || b.release.web_sha!==effective.release?.web_sha ||
    !equal((b.config||[]).map(r=>r.path).sort(),(effective.config||[]).map(r=>r.path).sort()))return false;
  const prior=phaseRows({...b,files:effective.files,removed_files:[]},'web'),next=phaseRows(b,'web');
  const byPath=new Map(prior.map(r=>[r.path,r]));
  return prior.length===next.length && byPath.size===prior.length && new Set(next.map(r=>r.path)).size===next.length &&
    next.every(r=>{const p=byPath.get(r.path);return p && p.source_class===r.source_class &&
      sameHash(r.sha256,p.sha256) && sameHash(r.preimage_sha256,p.sha256);});
}
export const configPreimages = b => (b.config||[]).map(r=>b.config_mode==='ADOPT' && b.config_launcher_update===undefined
  ? {...r,preimage_sha256:r.sha256}:r);
// Legacy ADOPT preserves its complete representation. A declared launcher update
// preserves every other applied byte and binds all current preimages to that state.
export function adoptedConfigMatches(b,previous,KRM=historicalKrm) {
  const old=previous?.config,rows=b.config,c=KRM.rollover?.config,u=b.config_launcher_update;
  if(u===undefined)return equal(rows,old) && sameHash(b.config_identity_sha256,previous?.config_identity_sha256);
  const targets=KRM.rollover?.hub_package?.targets||[],paths=[c?.path,c?.launcher_path,...targets.map(r=>r.path)];
  if(b.config_mode!=='ADOPT' || c?.mode!=='ADOPT' || b.native_mode==='ADOPT' || KRM.rollover?.native_mode==='ADOPT' ||
    c.path!=='ops/ro-stack/stack.config.psd1' || c.launcher_path!=='ops/ro-stack/ro-stack.ps1' ||
    !Array.isArray(old) || !Array.isArray(rows) || old.length!==paths.length || rows.length!==paths.length ||
    ![0,8].includes(targets.length) || !equal(old.map(r=>r.path),paths) ||
    new Set(paths.map(p=>p.toLowerCase())).size!==paths.length ||
    !sameHash(previous.config_identity_sha256,krmDigest(JSON.stringify(old))) ||
    !sameHash(b.config_identity_sha256,krmDigest(JSON.stringify(rows))) ||
    !old.every((r,i)=>equal(Object.keys(r).sort(),['path','preimage_sha256','sha256','source']) &&
      /^[A-Fa-f0-9]{64}$/.test(r.sha256) && r.source===(i===0?'config/stack.config.psd1':
        i===1?'payload/'+c.launcher_path:'config/'+r.path)) ||
    !sameHash(old[0].sha256,c.sha256) || !sameHash(c.sha256,c.preimage_sha256) ||
    !/^[A-Fa-f0-9]{64}$/.test(c.launcher_sha256) || sameHash(old[1].sha256,c.launcher_sha256) ||
    !targets.every((r,i)=>sameHash(r.sha256,old[i+2].sha256) && sameHash(r.preimage_sha256,r.sha256)) ||
    !equal(u,{path:c.launcher_path,before_sha256:old[1].sha256,sha256:c.launcher_sha256}))return false;
  return equal(rows,old.map((r,i)=>({...r,...(i===1?{sha256:c.launcher_sha256}:{}),preimage_sha256:r.sha256})));
}
export function verifyAssetPartition(b) {
  if(!b.asset_delta)return;
  const d=b.asset_delta,all=b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'),byPath=new Map(all.map(r=>[r.path,r]));
  check(d.schema_version==='krm-asset-delta-v1' && Array.isArray(d.adopted) && Array.isArray(d.added) && d.added.length>0,
    'KRM_ASSET_PARTITION_INVALID');
  const rows=[...d.adopted,...d.added];
  check(rows.length===all.length && new Set(rows.map(x=>x.path.toLowerCase())).size===rows.length &&
    rows.every(x=>sameHash(byPath.get(x.path)?.sha256,x.sha256)) &&
    d.added.every(x=>byPath.get(x.path).preimage_sha256===null),'KRM_ASSET_PARTITION_INVALID');
}
export const check = (ok,code) => { if (!ok) throw Error(code); };
export const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export const sameHash = (a,b) => /^[a-f0-9]{64}$/i.test(a || '') && a.toUpperCase() === String(b).toUpperCase();
export const hash = digest;
export const read = readJson;
export function at(root,relative) {
  check(typeof relative==='string' && relative.length>0 && !path.isAbsolute(relative) &&
    !relative.split(/[\\/]/).some(x=>x==='..'||x==='.'),'KRM_PATH_ESCAPE');
  // Permit a not-yet-created transaction directory while validating its
  // nearest existing ancestor with the canonical reparse/path guard.
  let parent=path.resolve(root),prefix='';
  while(!fs.existsSync(parent)) {prefix=path.basename(parent)+'/'+prefix;parent=path.dirname(parent);}
  return boundedPath(parent,prefix+relative);
}
export const now = () => new Date().toISOString();
export const identities = (KRM=historicalKrm) => ({web_sha:KRM.web.accepted_source_sha,native_sha:KRM.native.accepted_source_sha,asset_sha:KRM.assets.git_sha});
export function transactionPath(root,id) {
  check(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id || ''),'KRM_TRANSACTION_ID_INVALID');
  return at(root,'.local/ro-stack/krm-transactions/'+id);
}
export function assertRoot(root,testMode) {
  const resolved=path.resolve(root),canonical=path.resolve('C:/Users/Administrator/ghost-island-production/ro-stack');
  check(fs.existsSync(resolved) && fs.realpathSync.native(resolved).toLowerCase()===resolved.toLowerCase(),'KRM_ROOT_REPARSE_FORBIDDEN');
  if(testMode) check(resolved.toLowerCase()!==canonical.toLowerCase() &&
    resolved.toLowerCase().startsWith(fs.realpathSync.native(os.tmpdir()).toLowerCase()+path.sep),'KRM_TEST_TEMP_ROOT_REQUIRED');
  else check(resolved.toLowerCase()===canonical.toLowerCase(),'CANONICAL_PRODUCTION_REQUIRED');
  return resolved;
}
// Each durable record is flushed before its atomic publication. Temp files from
// an interrupted write are retained; they never count as authoritative records.
export function writeNew(file,value) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const partial=file+'.'+randomUUID()+'.partial',fd=fs.openSync(partial,'wx');
  try {fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
  // An exclusive hard-link publishes the fully flushed inode atomically and
  // fails if another writer already published this exact authoritative name.
  fs.linkSync(partial,file);fs.unlinkSync(partial);
}
export function atomic(file,value) {
  const temp=file+'.'+randomUUID()+'.tmp';writeNew(temp,value);fs.renameSync(temp,file);
}
export function reference(root,file) {
  const relative=path.relative(root,file).replaceAll('\\','/');
  check(at(root,relative)===path.resolve(file),'KRM_REFERENCE_ESCAPE');
  return {path:relative,sha256:hash(file)};
}
export const BUNDLE_V2='krm-admitted-bundle-v2';
export const PREDECESSOR_OBJECTS_V2='krm-predecessor-objects-v2';
const OBJECT_PREFIX='predecessor-objects/';
const OBJECT_NAME=/^predecessor-objects\/[A-F0-9]{64}\.bin$/;
const OBJECT_ALIAS=/^(?:\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/(?:predecessor-evidence\/\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/)*)?predecessor-objects\/([A-F0-9]{64})\.bin$/;
const BACKUP_ALIAS=/^(?:\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/predecessor-evidence\/)*\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/(?:rollback\/|payload\/(?:assets|web)\/(?:backup|backups)\/)[^\\:]+$/;
const PAYLOAD_ALIAS=/^\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/(?:predecessor-evidence\/\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/)*(?:native|payload|sql|config)\/[^\\:]+$/;
const NESTED_EVIDENCE_PREFIX=/^(?:\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/predecessor-evidence\/)+/;
const keys=(v,want)=>v && typeof v==='object' && !Array.isArray(v) &&
  equal(Object.keys(v).sort(),[...want].sort());
export const predecessorObjectPath=sha=>{
  check(sameHash(sha,sha),'KRM_EVIDENCE_OBJECT_ID_INVALID');
  return OBJECT_PREFIX+sha.toUpperCase()+'.bin';
};
export function evidenceAlias(root,p) {
  check(typeof p==='string' && p.startsWith('.local/ro-stack/') && !p.includes('\\') &&
    !p.includes(':') && !p.split('/').some(x=>!x || x==='.' || x==='..'),'KRM_EVIDENCE_ALIAS_INVALID');
  at(root,p);return p;
}
const isEvidenceContext=r=>r && typeof r==='object' && r.schema===PREDECESSOR_OBJECTS_V2;
// An index of metadata only. Byte validation and mutable-state checks stay fresh.
export function indexPredecessorHistory(rows) {
  const paths=new Map();
  for(const row of rows) {
    const logical=row.original_path,sha=row.sha256;
    if(!sameHash(sha,sha))continue;
    let hashes=paths.get(logical);if(!hashes){hashes=new Map();paths.set(logical,hashes);}
    const key=sha.toUpperCase(),matches=hashes.get(key);
    if(matches)matches.push(row);else hashes.set(key,[row]);
  }
  const matches=ref=>sameHash(ref.sha256,ref.sha256)?paths.get(ref.path)?.get(ref.sha256.toUpperCase())||[]:[];
  return {matches,find:ref=>matches(ref)[0]};
}
function resolveEvidenceLocation(root,ref) {
  if(!isEvidenceContext(root)) {
    if(ref?.source_path){evidenceAlias(root,ref.path);evidenceAlias(root,ref.source_path);}
    return {file:at(root,ref.source_path||ref.path)};
  }
  check(ref?.path && sameHash(ref.sha256,ref.sha256),'KRM_EVIDENCE_REFERENCE_INVALID');const named=at(root.root,ref.path);
  let alias;
  if(!root.logical_base && OBJECT_NAME.test(ref.path)) {
    alias=root.aliases.get(ref.original_path);
    check(alias && sameHash(alias.sha256,ref.sha256) && ref.path===predecessorObjectPath(ref.sha256),
      'KRM_EVIDENCE_ALIAS_NOT_SEALED');
  } else {
    const logical=root.logical_base ? root.logical_base+'/'+ref.path : ref.path;
    evidenceAlias(root.root,logical);alias=root.aliases.get(logical);
    check(alias && sameHash(alias.sha256,ref.sha256),'KRM_EVIDENCE_ALIAS_NOT_SEALED');
  }
  const object=root.objects.get(alias.sha256.toUpperCase());
  check(object,'KRM_EVIDENCE_OBJECT_MISSING');
  const file=object.path===ref.path?named:at(root.root,object.path); // One guarded resolution per path in a lookup.
  check(fs.existsSync(file) && fs.lstatSync(file).isFile() && fs.statSync(file).size===object.bytes,
    'KRM_EVIDENCE_HASH_CHANGED');
  return {file,object};
}
export function resolveEvidenceFile(root,ref) {
  const {file,object}=resolveEvidenceLocation(root,ref);
  if(object)check(sameHash(verifiedDigest(file).sha256,object.sha256),'KRM_EVIDENCE_HASH_CHANGED');
  return file;
}
function readVerifiedEvidence(root,ref,code='KRM_EVIDENCE_HASH_CHANGED',opaque=false) { // opaque: same checks, returns the size only.
  check(ref,code);
  const {file,object}=resolveEvidenceLocation(root,ref);
  check(fs.existsSync(file) && fs.lstatSync(file).isFile(),code);
  const bytes=opaque?null:fs.readFileSync(file),{sha256:sha,size}=bytes?{sha256:krmDigest(bytes),size:bytes.length}:verifiedDigest(file);
  check(sameHash(sha,ref.sha256) && (!object || size===object.bytes && sameHash(sha,object.sha256)),code);
  return bytes??size;
}
function predecessorObjectRefs(p) {
  return [...p.history,...['journal','lease','pending','state'].map(k=>p[k]),
    ...Object.values(p.terminal||{}),...webOverlays(p).flatMap(o=>[
      ...WEB_OVERLAY_KEYS.map(k=>o[k]),...(o.consumed_failed_evidence||[]),o.complete_manifest])].filter(Boolean);
}
export function verifyPredecessorObjects(bundle,root) {
  check(bundle.schema_version===BUNDLE_V2,'KRM_EVIDENCE_VERSION_INVALID');
  const table=bundle.predecessor_evidence,p=bundle.predecessor;
  if(!p){check(table===undefined,'KRM_EVIDENCE_TABLE_UNEXPECTED');return null;}
  check(keys(table,['schema_version','objects','aliases']) && table.schema_version===PREDECESSOR_OBJECTS_V2 &&
    Array.isArray(table.objects) && Array.isArray(table.aliases) && Array.isArray(p.history),
    'KRM_EVIDENCE_TABLE_INVALID');
  const objects=new Map(),aliases=new Map(),folded=new Set(),physicalRoot=isEvidenceContext(root)?root.root:root;
  for(const row of table.objects) {
    check(keys(row,['path','sha256','bytes']) && row.path===predecessorObjectPath(row.sha256) &&
      row.sha256===row.sha256.toUpperCase() && Number.isSafeInteger(row.bytes) && row.bytes>=0 &&
      !objects.has(row.sha256),'KRM_EVIDENCE_OBJECT_INVALID');
    check(readVerifiedEvidence(root,row,undefined,true)===row.bytes,'KRM_EVIDENCE_HASH_CHANGED');
    objects.set(row.sha256,row);
  }
  for(const row of table.aliases) {
    check(keys(row,['path','sha256']) && sameHash(row.sha256,row.sha256) &&
      row.sha256===row.sha256.toUpperCase(),'KRM_EVIDENCE_ALIAS_INVALID');
    evidenceAlias(physicalRoot,row.path);
    check(!folded.has(row.path.toLowerCase()) && objects.has(row.sha256),'KRM_EVIDENCE_ALIAS_CONFLICT');
    folded.add(row.path.toLowerCase());aliases.set(row.path,row);
    const object=OBJECT_ALIAS.exec(row.path);
    check(!object || sameHash(object[1],row.sha256),'KRM_EVIDENCE_OBJECT_ID_INVALID');
  }
  const expected=new Map();
  for(const ref of predecessorObjectRefs(p)) {
    check(keys(ref,['path','sha256','original_path']) && sameHash(ref.sha256,ref.sha256) &&
      ref.path===predecessorObjectPath(ref.sha256),'KRM_EVIDENCE_REFERENCE_INVALID');
    const alias=aliases.get(ref.original_path);
    check(alias && sameHash(alias.sha256,ref.sha256),'KRM_EVIDENCE_ALIAS_NOT_SEALED');
    expected.set(ref.original_path,alias);
  }
  check(equal([...expected.values()],table.aliases) &&
    equal([...new Set(table.aliases.map(r=>r.sha256))],table.objects.map(r=>r.sha256)),
    'KRM_EVIDENCE_ALIAS_ORDER_OR_COVERAGE_INVALID');
  return {schema:PREDECESSOR_OBJECTS_V2,root:physicalRoot,logical_base:'',objects,aliases};
}
export function predecessorReferenceBase(root,ref) {
  if(!isEvidenceContext(root))return path.dirname(at(root,ref.path));
  const logical=OBJECT_NAME.test(ref.path) ? ref.original_path :
    (root.logical_base ? root.logical_base+'/'+ref.path : ref.path);
  evidenceAlias(root.root,logical);
  check(sameHash(root.aliases.get(logical)?.sha256,ref.sha256),'KRM_EVIDENCE_ALIAS_NOT_SEALED');
  return {...root,logical_base:path.posix.dirname(logical)};
}
// Only the two immutable G106 owner logs are raw recovery evidence.
// JSON sidecars and live service streams retain their existing contracts.
export function isG106RawRecoveryEvidence(ref) {
  let logical=ref?.original_path??ref?.path;
  if(typeof logical!=='string')return false;
  // Older bundles retain these exact logs under legal predecessor aliases.
  logical=logical.replace(NESTED_EVIDENCE_PREFIX,'');
  const prefix='.local/ro-stack/krm-transactions/'+G106_RECOVERY.transaction+'/'+G106_SERVICE.directory+'/';
  return Object.keys(G106_ROLLBACK_CONTINUATION.ancillaryFiles).some(n=>n.endsWith('.owner.err.log')||n.endsWith('.owner.out.log') ? logical===prefix+n : false);
}
export function verifyReference(root,ref,{jsonCache}={}) {
  // Decode the exact bytes just hashed. No re-open or cross-call byte cache.
  const bytes=readVerifiedEvidence(root,ref);
  if(isG106RawRecoveryEvidence(ref))return null;
  const key=ref.sha256.toUpperCase();
  if(jsonCache?.has(key))return jsonCache.get(key);
  const value=decodeGovernanceJson(bytes);if(jsonCache)jsonCache.set(key,value);return value;
}
// Sealed Hub package payloads (binary map cache, scripts, catalogs) are opaque
// bytes, including the same payloads inside predecessor-evidence copies of older
// transactions; nested prefixes only contain fixed transaction bundle segments.
// Verification uses the exact sealed path, hash and listed size only. The Hub manifest and all
// other governance references stay parsed JSON evidence via verifyReference.
const SEALED_HUB_PAYLOAD=/^(?:\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/(?:predecessor-evidence\/\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/)*)?hub-package\/(?!manifest\.json$)[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;
export function isSealedHubPayload(p) {
  return typeof p==='string' && SEALED_HUB_PAYLOAD.test(p) && !p.split('/').some(x=>x==='.'||x==='..');
}
export function verifySealedPayload(root,ref,size) {
  check(ref && isSealedHubPayload(ref.original_path??ref.path),'KRM_SEALED_PAYLOAD_PATH_INVALID');
  const bytes=readVerifiedEvidence(root,ref,undefined,true);
  check(size===undefined || bytes===size,'KRM_EVIDENCE_HASH_CHANGED');
  return null;
}
// Copied predecessor history: Hub payload bytes by hash, everything else as JSON.
export function verifyHistoryReference(root,ref,options) {
  const logical=ref?.original_path??ref?.path;
  const hubPrefix='.local/ro-stack/krm-transactions/'+G108_HUB_CORRECTION.transaction_id+'/'+G108_HUB_CORRECTION.directory+'/';
  const hubSuffix=typeof logical==='string'&&logical.startsWith(hubPrefix)?logical.slice(hubPrefix.length):'';
  if(/^(before|after)\/[01]$/.test(hubSuffix)){
    const [kind,index]=hubSuffix.split('/'),row=G108_HUB_CORRECTION.rows[Number(index)];
    check(sameHash(ref.sha256,row[kind]),'KRM_G108_HUB_BACKUP_CHANGED');
    readVerifiedEvidence(root,ref,'KRM_G108_HUB_BACKUP_CHANGED',true);
    return null;
  }
  // Accepted Job Web backup is opaque source bytes with an exact pinned preimage.
  const jobBackup='.local/ro-stack/krm-transactions/'+G108_HUB_CORRECTION.transaction_id+'/'+G108_JOB_WEB.directory+'/payload/web/backup/'+G108_JOB_WEB.row.path;
  if(typeof logical==='string'&&logical.replace(NESTED_EVIDENCE_PREFIX,'')===jobBackup){
    check(sameHash(ref.sha256,G108_JOB_WEB.row.preimage_sha256),'KRM_G108_JOB_BACKUP_CHANGED');
    readVerifiedEvidence(root,ref,'KRM_G108_JOB_BACKUP_CHANGED',true);
    return null;
  }
  if(OBJECT_ALIAS.test(logical||'') || BACKUP_ALIAS.test(logical||'') || PAYLOAD_ALIAS.test(logical||'')) {
    const object=OBJECT_ALIAS.exec(logical);
    check(!object || sameHash(object[1],ref.sha256),'KRM_EVIDENCE_HASH_CHANGED');
    readVerifiedEvidence(root,ref,undefined,true);
    return null;
  }
  return isSealedHubPayload(logical) ? verifySealedPayload(root,ref) : verifyReference(root,ref,options);
}
export function actualFiles(root,rows) {
  return rows.map(row=>({path:row.path,sha256:fs.existsSync(at(root,row.path))?hash(at(root,row.path)):null}));
}
export function assertFiles(root,rows,field='sha256') {
  for(const row of rows) {
    const f=at(root,row.path),expected=row[field];
    check(expected===null ? !fs.existsSync(f) : fs.existsSync(f) && sameHash(hash(f),expected),
      'KRM_FILE_STATE_CHANGED:'+row.path);
  }
}
// Resolve references made by the old journal only through hashbound copied
// history. The old bundle is not validated against the new release tuple.
export function predecessorEvidence(bundle,base,ref) {
  if(bundle.schema_version===BUNDLE_V2 && !isEvidenceContext(base))base=verifyPredecessorObjects(bundle,base);
  const p=bundle.predecessor;
  check(p && ref?.path && ref.sha256,'KRM_PREDECESSOR_EVIDENCE_REQUIRED');
  const matches=[p.journal,...p.history].filter(r=>r.original_path===ref.path && sameHash(r.sha256,ref.sha256));
  check(matches.length>0 && matches.every(r=>r.path===matches[0].path),'KRM_PREDECESSOR_EVIDENCE_NOT_SEALED');
  return {value:verifyReference(base,matches[0]),ref:matches[0],
    ...(isEvidenceContext(base)?{base:predecessorReferenceBase(base,matches[0])}:{})};
}
export function predecessorNativeRecovery(bundle,base) {
  const p=bundle.predecessor;
  check(p && bundle.native_mode==='ADOPT','KRM_NATIVE_ADOPTION_NOT_AUTHORIZED');
  if(p.terminal) {
    if(bundle.schema_version===BUNDLE_V2 && !isEvidenceContext(base))base=verifyPredecessorObjects(bundle,base);
    predecessorLease(p,base);
    const receipt=verifyReference(base,p.terminal.final_receipt),state=verifyReference(base,p.state);
    const old=predecessorEvidence(bundle,base,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
    const binaries=old.native.filter(r=>r.path.endsWith('.exe')).map(({path,sha256})=>({path,sha256}));
    check(state.current_deploy_id===p.transaction_id && state.production_drift==='CLOSED' &&
      state.deployment_lease==='RELEASED' && state.pending_krm_transaction===null &&
      equal(state.native_binaries,binaries) && state.current_native_git_sha===old.release.native_sha &&
      receipt.native_git_sha===old.release.native_sha && bundle.release.native_sha===old.release.native_sha &&
      bundle.native.length===old.native.length && bundle.native.every(r=>old.native.some(x=>
        x.path===r.path && sameHash(x.sha256,r.sha256) && sameHash(r.preimage_sha256,x.sha256))),
      'KRM_TERMINAL_NATIVE_ADOPTION_CHANGED');
    // Project the sealed final snapshot into the existing in-memory adoption interface.
    // The durable reference remains the original final receipt, never a fabricated recovery file.
    return {attempt:null,result:p.terminal.final_receipt,generation:p.terminal.final_receipt,
      value:projectNativeGeneration(bundle,receipt.runtime,{transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
        original_native_stage:verifyReference(base,p.journal).stages.native})};
  }
  const prefix='.local/ro-stack/krm-transactions/'+p.transaction_id+'/operational-recovery/';
  if(p.evidence_closure==='CURRENT_BASELINE_V1' && !p.history.some(r=>r.original_path===prefix+'attempt.json')) {
    if(bundle.schema_version===BUNDLE_V2 && !isEvidenceContext(base))base=verifyPredecessorObjects(bundle,base);
    const j=verifyReference(base,p.journal),lease=predecessorLease(p,base),state=verifyReference(base,p.state),pending=verifyReference(base,p.pending);
    const old=predecessorEvidence(bundle,base,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
    const owner=verifiedPredecessorOwner(p,base,old),stage=j.stages?.native,entry=predecessorEvidence(bundle,base,stage),r=entry.value;
    // The completed stage remains the durable generation reference; no recovery files are created.
    return {attempt:null,result:entry.ref,generation:entry.ref,value:completedNativeStageGeneration(bundle,
      {predecessor:p,journal:j,lease,state,pending,old,stage:r,owner,stageCount:stagesFor(old).length})};
  }
  const get=name=>{
    const matches=p.history.filter(r=>r.original_path===prefix+name);
    check(matches.length===1,'KRM_NATIVE_RECOVERY_HISTORY_REQUIRED:'+name);
    return {ref:matches[0],value:verifyReference(base,matches[0])};
  };
  const attempt=get('attempt.json'),result=get('result.json'),generation=get('generation.json');
  const j=verifyReference(base,p.journal),g=generation.value,a=attempt.value,r=result.value;
  check(j.status==='APPLIED' && j.revision===10 && j.stages.native &&
    a.schema_version==='krm-operational-recovery-attempt-v1' &&
    r.schema_version==='krm-operational-recovery-result-v1' &&
    g.schema_version==='krm-runtime-generation-v1' &&
    [a,r,g].every(x=>x.transaction_id===p.transaction_id &&
      sameHash(x.bundle_sha256,p.bundle_sha256) && x.lease_id===j.lease.lease_id &&
      x.fencing_generation===j.lease.fencing_generation) &&
    a.journal_revision===10 && a.max_sequences===1 && equal(a.stages,j.stages) &&
    r.attempt.path===attempt.ref.original_path && sameHash(r.attempt.sha256,attempt.ref.sha256) &&
    r.generation.path===generation.ref.original_path && sameHash(r.generation.sha256,generation.ref.sha256) &&
    r.runtime_generation_id===a.runtime_generation_id && g.runtime_generation_id===a.runtime_generation_id &&
    equal(g.original_native_stage,j.stages.native) && equal(g.stale_state,a.stale_state) &&
    ['login','char','map'].every(n=>{
      const x=g.services?.[n],row=bundle.native.find(y=>y.path.endsWith('/'+n+'-server.exe'));
      return Number.isSafeInteger(x?.pid) && x.pid>0 && x.pid===g.runtime?.pids?.[n] &&
        x.start_time===g.runtime?.processes?.[n]?.started_at &&
        path.resolve(x.exe_path||'').toLowerCase()===path.resolve(g.runtime.processes[n].executable_path||'').toLowerCase() &&
        sameHash(x.exe_hash,row?.sha256) && sameHash(x.config_identity,bundle.config_identity_sha256);
    }),'KRM_NATIVE_RECOVERY_GENERATION_INVALID');
  assertRuntime(g.runtime);
  check(['login','char','map'].every(n=>g.runtime.native_port_owners?.[n]?.length===1 &&
    g.runtime.native_port_owners[n][0]===g.services[n].pid) &&
    new Set(['login','char','map'].map(n=>g.services[n].pid)).size===3,
    'KRM_NATIVE_RECOVERY_RUNTIME_INVALID');
  return {attempt:attempt.ref,result:result.ref,generation:generation.ref,value:g};
}
export function assertAdoptedNativeCurrent(snapshot,g,root,bundle) {
  assertRecoveryLive(snapshot,root,bundle);
  check(snapshot.database_pid===g.runtime.database_pid &&
    (!g.runtime.procdump_receipt?.runtimeGenerationId || snapshot.procdump_receipt?.runtimeGenerationId===g.runtime.procdump_receipt.runtimeGenerationId) &&
    ['login','char','map'].every(n=>{
      const p=snapshot.processes[n],old=g.services[n],row=bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
      return p.pid===old.pid && p.started_at===old.start_time &&
        path.resolve(p.executable_path||'').toLowerCase()===path.resolve(old.exe_path||'').toLowerCase() &&
        sameHash(old.exe_hash,row?.sha256) && sameHash(old.config_identity,bundle.config_identity_sha256);
    }),'KRM_ADOPTED_NATIVE_GENERATION_CHANGED');
  return snapshot;
}
// Opt-in terminal baseline boundary. The admitted contract pins the terminal
// receipt and source bundle; audit ancestors are not a new admission dependency.
export const ACCEPTED_BASELINE_CLOSURE='ACCEPTED_BASELINE_V1';
export function verifyAcceptedBaseline(p,base,old,KRM=historicalKrm) {
  const spec=KRM.rollover?.predecessor;
  check(KRM.rollover?.evidence_closure===ACCEPTED_BASELINE_CLOSURE &&
    spec?.terminal==='FINALIZED' && p.terminal && !p.aborted_lineage &&
    p.transaction_id===spec.transaction_id && sameHash(p.bundle_sha256,spec.bundle_sha256) &&
    sameHash(p.journal.sha256,spec.journal_sha256) &&
    sameHash(p.terminal.final_receipt.sha256,spec.final_receipt_sha256),
    'KRM_ACCEPTED_BASELINE_NOT_BOUND');
  const source={path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256};
  const bound=p.history?predecessorEvidence({predecessor:p},base,source).value:verifyReference(base,source);
  check(equal(old,bound),'KRM_ACCEPTED_BASELINE_SOURCE_CHANGED');
  const lease=predecessorLease(p,base),j=verifyReference(base,p.journal),
    receipt=verifyReference(base,p.terminal.final_receipt);
  check(equal(old.release,spec.release) && equal(receipt.release,old.release) &&
    sameHash(receipt.bundle?.sha256,p.bundle_sha256) && equal(receipt.stages,j.stages) &&
    equal(receipt.rollback_contract,j.rollback),'KRM_ACCEPTED_BASELINE_CONTENT_CHANGED');
  return {lease,j,receipt};
}
function verifyBaselineAdoption(bundle,base,stage,actual,KRM) {
  const p=bundle.predecessor,prior=predecessorEvidence(bundle,base,
    {path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}),old=prior.value;
  const {lease,j}=verifyAcceptedBaseline(p,base,old,KRM),
    r=predecessorEvidence(bundle,base,j.stages[stage]).value;
  check(actual?.reused_from?.transaction_id===p.transaction_id &&
    sameHash(actual.reused_from.bundle_sha256,p.bundle_sha256) && equal(actual.reused_from.receipt,j.stages[stage]) &&
    r.result==='COMPLETE' && r.stage===stage && r.transaction_id===p.transaction_id &&
    r.lease_id===lease.lease_id && r.owner_task_id===j.owner_task_id &&
    sameHash(r.bundle_sha256,p.bundle_sha256),'KRM_ADOPTION_IDENTITY_INVALID');
  const effective=effectivePredecessor(bundle,base,old,lease,KRM);
  if(stage.startsWith('sql-')) {
    const i=Number(stage.slice(4));check(equal(bundle.sql[i],old.sql[i]),'KRM_ADOPTED_SQL_INVALID');
  } else if(stage==='config')check(adoptedConfigMatches(bundle,{...old,...effective},KRM),'KRM_ADOPTED_CONFIG_CHANGED');
  else if(stage==='assets') {
    const previous=effective.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'),next=adoptedAssetRows(bundle);
    check(previous.length===next.length && new Set(next.map(r=>r.path)).size===next.length &&
      previous.every(r=>next.some(n=>n.path===r.path&&sameHash(n.sha256,r.sha256))),'KRM_ADOPTED_ASSET_SET_CHANGED');
  } else if(stage==='native') {
    check(bundle.native.length===old.native.length && bundle.native.every(r=>old.native.some(n=>
      n.path===r.path&&sameHash(n.sha256,r.sha256)&&sameHash(n.sha256,r.preimage_sha256))) &&
      sameHash(bundle.config_identity_sha256,effective.config_identity_sha256),'KRM_ADOPTED_NATIVE_CHANGED');
  } else if(stage==='web') {
    check(unchangedWebMatches(bundle,effective),'KRM_ADOPTED_WEB_CHANGED');
    // A direct current ownership proof is necessary for the existing fresh live
    // Dashboard check. An inherited proof without a current binding is rejected.
    const payload=effective.job?.payload || (!r.actual?.reused_from &&
      predecessorEvidence(bundle,base,r.actual.receipt).value);
    check(payload,'KRM_BASELINE_WEB_OWNERSHIP_NOT_MATERIALIZED');
    const ref=payload.job_independence;
    if(bundle.test_mode && !ref)return r;
    verifyStartOwnership({root:bundle.production_root,bundle:old,transactionId:p.transaction_id,
      bundleHash:p.bundle_sha256,lease,...(effective.job?{g108JobWebCorrection:true}:{})},ref,'dashboard',payload.runtime_after,
      {load:ref=>predecessorEvidence(bundle,base,ref).value});
    return {...r,web_ownership:predecessorEvidence(bundle,base,ref)};
  }
  return r;
}
export function verifyAdoption(bundle,base,stage,actual,KRM=historicalKrm) {
  check((/^sql-[0-9]+$/.test(stage) && Number(stage.slice(4))<bundle.sql.length || ['assets','config','native','web'].includes(stage)) &&
    bundle.predecessor,'KRM_ADOPTION_IDENTITY_INVALID');
  check(stage!=='config' || bundle.config_launcher_update===undefined,'KRM_ADOPTED_CONFIG_CHANGED');
  if(bundle.predecessor.evidence_closure===ACCEPTED_BASELINE_CLOSURE)return verifyBaselineAdoption(bundle,base,stage,actual,KRM);
  // Every transitive byte must be covered by the outer admitted history.
  // A nested bundle's relative references alone cannot admit loose files.
  if(bundle.schema_version===BUNDLE_V2)base=verifyPredecessorObjects(bundle,base);
  const sealed=new Map(),visited=new Set();
  for(const ref of [bundle.predecessor.journal,bundle.predecessor.lease,...Object.values(bundle.predecessor.terminal||{}),
    ...bundle.predecessor.history].filter(Boolean)) {
    const file=resolveEvidenceFile(base,ref),key=file.toLowerCase(),previous=sealed.get(key);
    check(!previous || sameHash(previous,ref.sha256),'KRM_ADOPTION_SEAL_CONFLICT');
    sealed.set(key,ref.sha256);
  }
  const load=(dir,ref)=>{
    check(ref?.path && sameHash(sealed.get(resolveEvidenceFile(dir,ref).toLowerCase()),ref.sha256),
      'KRM_ADOPTION_CHAIN_NOT_SEALED');
    return verifyReference(dir,ref);
  };
  const evidence=(b,dir,ref)=>{
    const p=b.predecessor;
    check(ref?.path && ref.sha256,'KRM_PREDECESSOR_EVIDENCE_REQUIRED');
    const matches=[p.journal,...p.history].filter(r=>r.original_path===ref.path && sameHash(r.sha256,ref.sha256));
    check(matches.length>0 && matches.every(r=>r.path===matches[0].path),'KRM_PREDECESSOR_EVIDENCE_NOT_SEALED');
    return {value:load(dir,matches[0]),file:resolveEvidenceFile(dir,matches[0]),base:predecessorReferenceBase(dir,matches[0])};
  };
  let current=bundle,dir=base,reuse=actual,first,chainLease,youngerGeneration,webOwnership;
  while(true) {
    if(current!==bundle && current.predecessor?.evidence_closure===ACCEPTED_BASELINE_CLOSURE){
      // Restore this admitted generation's own contract through the outer seal.
      // Its accepted boundary must not reopen unretained ancestral payloads.
      check(current.producer_binding,'KRM_ACCEPTED_BASELINE_NOT_BOUND');
      const own=restoreKrmSealBinding(current,isEvidenceContext(dir)?dir.root:dir,(_base,ref)=>load(dir,ref)).contract;
      const priorLease=predecessorLease(current.predecessor,dir);
      check(youngerGeneration===verifiedPredecessorNextFence(current,dir,priorLease,own),'KRM_ADOPTION_CHAIN_FENCE_INVALID');
      const receipt=verifyBaselineAdoption(current,dir,stage,reuse,own);
      return stage==='web'&&receipt.web_ownership?{...first,web_ownership:receipt.web_ownership}:first;
    }
    verifyAssetPartition(current);
    const p=current.predecessor;
    check(p && /^[A-Za-z0-9_-]+$/.test(p.transaction_id) && !visited.has(p.transaction_id),'KRM_ADOPTION_CHAIN_CYCLE_OR_INVALID');
    const owner=verifiedPredecessorOwner(p,dir);
    visited.add(p.transaction_id);
    if(p.terminal)for(const k of TERMINAL_KEYS)load(dir,p.terminal[k]);
    const j=load(dir,p.journal),controlLease=p.terminal?predecessorLease(p,dir):load(dir,p.lease),lease=j.lease;
    if(p.aborted_lineage) {
      const info=p.aborted_lineage[0],terminal=evidence(current,dir,info.receipt).value;
      const product=evidence(current,dir,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256}).value;
      check(terminal.predecessor.transaction_id===p.transaction_id && sameHash(terminal.predecessor.bundle_sha256,p.bundle_sha256) &&
        sameHash(terminal.predecessor.journal_sha256,p.journal.sha256),'KRM_ADOPTION_ABORT_PREDECESSOR_CHANGED');
      verifyAbortedLineage({predecessor:terminal.predecessor,journal:j,bundle:product,lease:controlLease,
        pending:verifyReference(dir,p.pending),state:verifyReference(dir,p.state),lineage:p.aborted_lineage,
        testMode:bundle.test_mode,resolve:ref=>{
          const captured=p.history.find(r=>r.original_path===ref.path && sameHash(r.sha256,ref.sha256));
          check(captured && sameHash(sealed.get(resolveEvidenceFile(dir,captured).toLowerCase()),ref.sha256),'KRM_ABORT_LINEAGE_NOT_SEALED');
          return verifyHistoryReference(dir,captured);
        }});
    } else check(equal(lease,controlLease),'KRM_ADOPTED_JOURNAL_INVALID');
    check(j.status===predecessorJournalStatus(p) && j.transaction_id===p.transaction_id && j.owner_task_id===owner &&
      sameHash(j.bundle_sha256,p.bundle_sha256) && equal(j.lease,lease) && lease.status==='ACTIVE' &&
      lease.transaction_id===p.transaction_id && lease.owner_task_id===owner && sameHash(lease.bundle_sha256,p.bundle_sha256) &&
      (!chainLease || lease.lease_id===chainLease),'KRM_ADOPTED_JOURNAL_INVALID');
    chainLease=lease.lease_id;
    if(youngerGeneration!==undefined){
      load(dir,p.state); // Transitive state must also belong to the outer seal.
      check(youngerGeneration===verifiedPredecessorNextFence(current,dir,controlLease,KRM),'KRM_ADOPTION_CHAIN_FENCE_INVALID');
    }
    youngerGeneration=lease.fencing_generation??0;
    check(reuse?.reused_from?.transaction_id===p.transaction_id && sameHash(reuse.reused_from.bundle_sha256,p.bundle_sha256) &&
      equal(reuse.reused_from.receipt,j.stages[stage]),'KRM_ADOPTION_IDENTITY_INVALID');
    const r=evidence(current,dir,j.stages[stage]).value;
    check(r.result==='COMPLETE' && r.stage===stage && r.transaction_id===p.transaction_id && r.lease_id===lease.lease_id &&
      r.owner_task_id===owner && sameHash(r.bundle_sha256,p.bundle_sha256),'KRM_ADOPTED_STAGE_INVALID');
    const prior=evidence(current,dir,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256});
    const oldBundle=prior.value;
    check(['krm-admitted-bundle-v1',BUNDLE_V2].includes(oldBundle.schema_version) &&
      oldBundle.owner_task_id===owner,'KRM_ADOPTED_BUNDLE_INVALID');
    if(oldBundle.schema_version===BUNDLE_V2)verifyPredecessorObjects(oldBundle,prior.base);
    verifyAssetPartition(oldBundle);
    check(!!r.actual?.reused_from===adoptsStage(oldBundle,stage),'KRM_ADOPTED_STAGE_MODE_INVALID');
    if(oldBundle.predecessor)check(Number.isSafeInteger(lease.fencing_generation) && lease.fencing_generation>0 &&
      r.fencing_generation===lease.fencing_generation && sameHash(r.config_identity_sha256,oldBundle.config_identity_sha256) &&
      sameHash(lease.config_identity_sha256,oldBundle.config_identity_sha256),'KRM_ADOPTED_STAGE_FENCE_INVALID');
    if(stage.startsWith('sql-')) {
      const i=Number(stage.slice(4));check(equal(oldBundle.sql[i],current.sql[i]),'KRM_ADOPTED_SQL_INVALID');
    } else if(stage==='config') {
      const effective=effectivePredecessor(current,dir,oldBundle,lease,KRM);
      check(equal(current.config,effective.config) && sameHash(current.config_identity_sha256,effective.config_identity_sha256),
        'KRM_ADOPTED_CONFIG_CHANGED');
    } else if(stage==='native') {
      check(current.native.length===oldBundle.native.length && current.native.every(x=>
        oldBundle.native.some(y=>x.path===y.path && sameHash(x.sha256,y.sha256) &&
          sameHash(x.preimage_sha256,y.sha256))) &&
        sameHash(current.config_identity_sha256,oldBundle.config_identity_sha256) &&
        current.config_mode==='ADOPT','KRM_ADOPTED_NATIVE_CHANGED');
      if(!r.actual?.reused_from) {
        const recovery=predecessorNativeRecovery(bundle,base);
        check(equal(actual.recovery,{attempt:recovery.attempt,result:recovery.result,generation:recovery.generation}) &&
          equal(r.actual?.artifacts,oldBundle.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))) &&
          r.actual?.result==='COMPLETE','KRM_ADOPTED_NATIVE_RECEIPT_INVALID');
        assertRuntime(r.actual.runtime_before);assertRuntime(r.actual.runtime_after);
      }
    } else if(stage==='web') {
      const effective=effectivePredecessor(current,dir,oldBundle,lease,KRM);
      check(unchangedWebMatches(current,effective),'KRM_ADOPTED_WEB_CHANGED');
      if(effective.job && !webOwnership) {
        const job=effective.job,ref=job.payload.job_independence;
        verifyStartOwnership({root:bundle.production_root,bundle:oldBundle,transactionId:p.transaction_id,
          bundleHash:p.bundle_sha256,lease,g108JobWebCorrection:true},ref,'dashboard',job.payload.runtime_after,
          {load:r=>evidence(current,dir,r).value});
        webOwnership=evidence(current,dir,ref);
      }
    } else {
      // A sealed overlay amendment may retire named login backgrounds from the base.
      const declared=current.removed_files||[];
      check(declared.every(d=>LOGIN_BACKGROUND.test(d.path)&&d.sha256===null&&oldBundle.files.some(x=>x.path===d.path&&x.source_class==='PRIVATE_ASSET_RELEASE'&&sameHash(x.sha256,d.preimage_sha256))),'KRM_ADOPTED_RETIREMENT_UNBOUND');
      const retired=new Set([...webOverlays(p).flatMap(o=>(o.live_amendment?.removed||[]).map(x=>x.path)),...declared.map(x=>x.path)]);
      const rows=adoptedAssetRows(current),oldRows=oldBundle.files.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE' && !retired.has(x.path));
      check(rows.length===oldRows.length && new Set(rows.map(x=>x.path.toLowerCase())).size===rows.length &&
        new Set(oldRows.map(x=>x.path.toLowerCase())).size===oldRows.length &&
        rows.every(x=>oldRows.some(y=>y.path===x.path && sameHash(x.sha256,y.sha256))),'KRM_ADOPTED_ASSET_SET_CHANGED');
    }
    first??=r;
    if(r.actual?.reused_from) {current=oldBundle;dir=prior.base;reuse=r.actual;continue;}
    if(stage==='native')return first;
    if(stage==='config') {
      check(sameHash(r.actual?.config_identity_sha256,oldBundle.config_identity_sha256) &&
        equal(r.actual.files,oldBundle.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
        'KRM_ADOPTED_CONFIG_INVALID');
      return first;
    }
    if(stage.startsWith('sql-')) {
      check(r.actual?.state==='AFTER' && (bundle.test_mode ||
        sameHash(r.actual.evidence?.sha256,oldBundle.sql[Number(stage.slice(4))].sha256)),'KRM_ADOPTED_SQL_INVALID');
      if(Number(stage.slice(4))>=3)check(equal(r.actual.additive_sql_retention,krmAdditiveSqlRetention(KRM,Number(stage.slice(4)))) &&
        r.actual.before?.state==='BEFORE' && r.actual.automatic_destructive_sql===false,'KRM_SCHEMA_RETAINED_RECEIPT_REQUIRED');
    }
    else {
      const payload=evidence(current,dir,r.actual?.receipt).value,rows=phaseRows(oldBundle,stage);
      check(payload.result==='COMPLETE' && payload.phase===stage && payload.transaction_id===p.transaction_id &&
        payload.lease_id===lease.lease_id && payload.owner_task_id===owner && sameHash(payload.bundle_sha256,p.bundle_sha256) &&
        payload.files?.length===rows.length && new Set(payload.files.map(x=>x.path.toLowerCase())).size===rows.length &&
        rows.every(x=>payload.files.some(y=>y.path===x.path && (x.sha256===null?y.sha256===null:sameHash(x.sha256,y.sha256)))),'KRM_ADOPTED_PAYLOAD_INVALID');
      if(oldBundle.predecessor)check(payload.fencing_generation===lease.fencing_generation &&
        sameHash(payload.config_identity_sha256,oldBundle.config_identity_sha256),'KRM_ADOPTED_PAYLOAD_FENCE_INVALID');
      if(stage==='web') {
        check((bundle.test_mode || sameHash(payload.manifest_sha256,oldBundle.manifest.sha256)) &&
          rows.every(x=>payload.files.some(y=>y.path===x.path && (x.preimage_sha256===null
            ? y.preimage_sha256===null:sameHash(x.preimage_sha256,y.preimage_sha256)))),
          'KRM_ADOPTED_WEB_PAYLOAD_BINDING_INVALID');
      }
      if(stage==='web' && !webOwnership) {
        check(bundle.test_mode || oldBundle.launch_ownership==='krm-start-ownership-v1','KRM_ADOPTED_WEB_OWNERSHIP_REQUIRED');
        verifyStartOwnership({root:bundle.production_root,bundle:oldBundle,transactionId:p.transaction_id,
          bundleHash:p.bundle_sha256,lease},payload.job_independence,'dashboard',payload.runtime_after,
          {load:r=>evidence(current,dir,r).value});
        if(payload.job_independence)webOwnership=evidence(current,dir,payload.job_independence);
      }
      if(stage==='assets' && oldBundle.asset_delta) {
        check(r.actual.adoption,'KRM_ASSET_DELTA_ADOPTION_REQUIRED');
        current=oldBundle;dir=prior.base;reuse=r.actual.adoption;continue;
      }
    }
    return stage==='web'?{...first,web_ownership:webOwnership}:first;
  }
}
// One PC-admitted correction of the accepted G108 NPC input. The original
// bundle, config stage and lease identity remain historical and immutable.
export const G108_HUB_CORRECTION=Object.freeze({
  schema_version:'g108-hub-config-amendment-v1',directory:'recovery/g108-hub-config-v1',
  source_parent:'78cd2691047a269f0e4dcb36680d40cb8e9835d9',
  authority_parent:'ec73da942a193fa8cc9a19b49b6e52ef8cac9cb7',
  transaction_id:'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2',owner:'G8L-108',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fence:18,
  bundle_sha256:'9599C3F0B52C913AC903D225D84CF1DFDA3F725099EA28A593A05FA2E6F026FA',
  native_sha:'0695955e2f1f532ab45dbf4f153fdebea13e436f',
  journal_sha256:'AD2945FF0168310247874C5731840BDB7D25EE196F6562BE4634BD062AC23062',
  stages:Object.freeze({config:'3657E1318C6D238F7244A34840D4C8D38842526B002A479430E959AAB13B25C2',
    native:'03185436515E76FD9825791720EC13E5935A43AF2F26DB274288A0813BA20800',
    assets:'9E4DE900BE69718E56BA73074AAF1C89EBE5586C87822010FDE2AADBFF6D5437',
    web:'07C65AE1ABEEDB545E92B9011FDBBA691C4695F97D8429351A677380D910CD8B'}),
  rows:Object.freeze([
    {path:'.local/ro-stack/rathena/npc/custom/g8l_service_hub.txt',
      before:'4FD504F6FB36A62215D0407E6BE7ACE378B6DE5C3D2638EC2BC7BE33F9FDA729',
      after:'BB382F3BDF34AAF64EBF86973100A3E575945D21EA0DBE0013C2D75F7787D68F',size:2201},
    {path:'ops/ro-stack/stack.config.psd1',
      before:'2C17D2E87DD71DA9F3CE51211EBFA9FB538CD175B62CD945493E998C9CEC84C0',
      after:'1994E8A7EFA5B20B8E7E4B3DDEF366B25438A2D4E5AC9AAA05424BF3D1DDAA79',size:8274}
  ])
});
export const G108_HUB_RISK_ACCEPTANCE=Object.freeze({
  status:'HUMAN_ACCEPTED_RESIDUAL_SAVE_RISK',date:'2026-10-06',
  thread_id:'01a0fffe-6fc4-7982-8764-b8cef9aaa061',
  message_id:'01a10e52-7458-7191-b7ac-63a23121552f',turn_id:'01a10e52-73e1-74f0-9ba3-922d649067f4',
  instruction:'直接重啟',risk:'UNPROVEN_LAST_CHARACTER_AND_INVENTORY_PROGRESS_PERSISTENCE',
  transaction_id:G108_HUB_CORRECTION.transaction_id,lease_id:G108_HUB_CORRECTION.lease_id,fence:18,
  bundle_sha256:G108_HUB_CORRECTION.bundle_sha256,rows:G108_HUB_CORRECTION.rows,
  character_ids:[150021,150022,150031,150035,150039,150040,150056,150067,150069,150070,150075,
    150094,150095,150097,150098,150099,150101,150102,150105,150106,150107,150108],
  lifecycle:'SAME_BINARY_GRACEFUL_NO_FORCE',persistence_status:'UNPROVEN'
});
export function validateG108QualifiedShutdown(saved,authorization) {
  check(equal(authorization,G108_HUB_RISK_ACCEPTANCE),'KRM_G108_HUB_RISK_AUTHORIZATION');
  check(saved?.schema_version==='g108-native-qualified-shutdown-readback-v1'&&saved.confirmed===false&&
    saved.lifecycle_confirmed===true&&saved.persistence_status==='UNPROVEN'&&
    equal(saved.risk_acceptance,authorization)&&
    equal(saved.before.map(r=>r.char_id).sort((a,b)=>a-b),authorization.character_ids),
    'KRM_G108_HUB_QUALIFIED_SHUTDOWN_REQUIRED');
  return true;
}
export function assertG108HubCorrectionIdentity(ctx) {
  const p=G108_HUB_CORRECTION,l=ctx.lease;
  check(ctx.transactionId===p.transaction_id && ctx.bundle.owner_task_id===p.owner &&
    l?.lease_id===p.lease_id && l.owner_task_id===p.owner && l.fencing_generation===p.fence &&
    sameHash(ctx.bundleHash,p.bundle_sha256) && ctx.bundle.release.native_sha===p.native_sha,
    'KRM_G108_HUB_IDENTITY');
  check(ctx.bundle.config?.length===10 && p.rows.every(r=>ctx.bundle.config.filter(x=>x.path===r.path&&sameHash(x.sha256,r.before)).length===1),
    'KRM_G108_HUB_ORIGINAL_CONFIG');
  return p;
}
export function g108HubEffectiveConfig(bundle,rows) {
  const p=G108_HUB_CORRECTION;
  check(equal(rows,p.rows) && bundle.config?.length===10 &&
    p.rows.every(r=>bundle.config.filter(x=>x.path===r.path&&sameHash(x.sha256,r.before)).length===1),
    'KRM_G108_HUB_ROWS');
  return bundle.config.map(r=>({...r,sha256:p.rows.find(x=>x.path===r.path)?.after||r.sha256}));
}
// The accepted result pins a finite receipt graph. Sealed verification resolves
// every member through copied hash-bound evidence, never through current files.
export function verifyG108HubConfigRecord(load,ref,bundle,lease,bundleHash) {
  const p=G108_HUB_CORRECTION,q=G108_HUB_RECONCILIATION,base='.local/ro-stack/krm-transactions/'+p.transaction_id+'/'+p.directory+'/';
  assertG108HubCorrectionIdentity({transactionId:lease.transaction_id,bundle,lease,bundleHash});
  check(ref?.path===base+'result.json'&&sameHash(ref.sha256,G108_JOB_WEB.hub_result_sha256),'KRM_G108_HUB_RESULT_CHANGED');
  const result=load(ref),intent=load(result.intent),generation=load(result.generation),saved=load(result.saved),reconciled=load(result.reconciliation);
  const bound=v=>v.transaction_id===p.transaction_id&&v.lease_id===p.lease_id&&v.fencing_generation===p.fence&&sameHash(v.bundle_sha256,p.bundle_sha256);
  check([result,intent,generation,reconciled].every(bound)&&result.result==='COMPLETE'&&equal(result.rows,p.rows)&&
    equal(intent.rows,p.rows)&&result.intent.path===base+'intent.json'&&result.generation.path===base+'generation.json'&&
    result.saved.path===base+'saved.json'&&result.reconciliation.path===base+'reconciliation.json', 'KRM_G108_HUB_RESULT_CHANGED');
  check(equal(reconciled.profile,q)&&reconciled.result==='RECONCILED_SAME_GENERATION'&&reconciled.lifecycle_actions===0&&
    reconciled.config_writes===0&&reconciled.health_confirmed===true&&equal(reconciled.runtime,generation.runtime)&&
    equal(reconciled.source_authority?.g108_amendment?.amendment?.reconciliation,q),'KRM_G108_RECONCILIATION_RESULT');
  validateG108ReconciliationRuntime(generation.runtime);
  for(const [name,sha256]of Object.entries(q.evidence))load({path:base+name,sha256});
  const applied=load(intent.journal);
  check(sameHash(intent.journal.sha256,p.journal_sha256)&&applied.status==='APPLIED'&&applied.revision===10&&
    equal(applied.stages,intent.stages)&&equal(generation.original_native_stage,intent.stages.native),'KRM_G108_HUB_HISTORY_CHANGED');
  for(const [stage,sha256]of Object.entries(p.stages)){
    check(sameHash(intent.stages[stage]?.sha256,sha256),'KRM_G108_HUB_HISTORY_CHANGED');load(intent.stages[stage]);
  }
  validateG108QualifiedShutdown(saved,intent.risk_acceptance);
  check(equal(result.risk_acceptance,intent.risk_acceptance)&&result.persistence_status==='UNPROVEN'&&
    equal(intent.source_authority?.g108_amendment?.amendment?.risk_acceptance,intent.risk_acceptance),'KRM_G108_HUB_RISK_AUTHORIZATION');
  check(generation.job_independence?.path===base+'native-start-ownership.json'&&
    sameHash(generation.job_independence.sha256,q.evidence['native-start-ownership.json']), 'KRM_G108_HUB_GENERATION_CHANGED');
  load(generation.job_independence);
  for(const kind of ['before','after'])for(const [i,row]of p.rows.entries())load({path:base+kind+'/'+i,sha256:row[kind]});
  const config=g108HubEffectiveConfig(bundle,result.rows),identity=krmDigest(JSON.stringify(config));
  check(sameHash(result.effective_config_identity,identity)&&sameHash(generation.effective_config_identity,identity),
    'KRM_G108_HUB_EFFECTIVE_CONFIG');
  return {config,identity};
}
export function validateG108HubLifecycle({ctx,journal,journalHash,intent,claim,action,claimed,saved,completed,failed}) {
  const p=assertG108HubCorrectionIdentity(ctx);
  check(['stop','start'].includes(action)&&journal.status==='APPLIED'&&journal.revision===10&&
    sameHash(journalHash,p.journal_sha256)&&!completed&&!failed,'KRM_G108_HUB_GATE_STATE');
  check(intent.schema_version===p.schema_version&&equal(intent.rows,p.rows)&&intent.native_sha===p.native_sha&&
    intent.transaction_id===p.transaction_id&&intent.lease_id===p.lease_id&&intent.fencing_generation===p.fence&&
    sameHash(intent.bundle_sha256,p.bundle_sha256)&&Object.entries(p.stages).every(([s,h])=>sameHash(intent.stages?.[s]?.sha256,h))&&
    equal(intent.native_files,ctx.bundle.native.map(({path,sha256})=>({path,sha256})))&&
    intent.source_authority?.g108_amendment?.amendment?.schema_version===p.schema_version,'KRM_G108_HUB_INTENT_CHANGED');
  check(equal(intent.executor_claim,claim)&&claim.transaction_id===p.transaction_id&&Number.isSafeInteger(claim.pid)&&claim.pid>0,
    'KRM_G108_HUB_GATE_OWNER');
  check(!claimed,'KRM_G108_HUB_LIFECYCLE_ALREADY_CLAIMED');
  check(equal(intent.risk_acceptance,G108_HUB_RISK_ACCEPTANCE)&&
    equal(intent.source_authority.g108_amendment.amendment.risk_acceptance,intent.risk_acceptance),
    'KRM_G108_HUB_RISK_AUTHORIZATION');
  if(action==='start')validateG108QualifiedShutdown(saved,intent.risk_acceptance);
  return true;
}
export const G108_HUB_RECONCILIATION=Object.freeze({
  schema_version:'g108-hub-post-start-reconciliation-v1',
  source_parent:'71370a005df94ffc849294590984f7a639713422',
  authority_parent:'3e084a6e666029be994915c242aee47c2d129d4f',
  runner_result:'C:/Users/Administrator/.local/ghost-island-deployment-runs/27d48b35-70d8-43b1-a118-29e5de264227/result.json',
  runner_sha256:'FFB7D67708FCBF0B103B6711610DEC399B24AB598903ECD6275E865EE533ED67',
  evidence:{
    'applied-journal.json':'AD2945FF0168310247874C5731840BDB7D25EE196F6562BE4634BD062AC23062',
    'intent.json':'C698BF850F505948929DC27EDCD124568303BD0A05FC7D5ABD5DC6179F3CAC92',
    'save-before.json':'C888F20127D56F84FFA894AE2495AFE492305E6D009779DC99C01EEF91B6A850',
    'saved.json':'A2C14FC03C2094AF14B55A87F898611FEF79073DB7E07F97EF7344F8F1A8A1AD',
    'stop-claim.json':'8803DD2363D52278352F536F9A593221D00537477D1241E81BB44E6A172F75C7',
    'start-claim.json':'37D6002172F94A16316816848FD59E251173AF065644D8AA5BA0DA72925BF547',
    'file-0.json':'1ACD5A98759A1002C9F0353CEA0095736EA878E3AEB3CCC663791C432AC1A9B3',
    'file-1.json':'4DF15B9D9835C66649033E33B95A6B09041D650D3ABFD6E396A0239BA9F62CB1',
    'native-start-ownership.json':'9535D3CE0A4E53775F6D7627DD7484845DB1E32214C4BFA99E227BA7D2325D53',
    'failure.json':'E487868CC834329625DE195D6514DCD751825AEBDCED3A6F8B95EDAA51D50D0A'
  },
  generation:{login:{pid:25404,started_at:'2026-10-05T23:47:56.7661300Z'},
    char:{pid:24108,started_at:'2026-10-05T23:47:58.8259320Z'},
    map:{pid:34328,started_at:'2026-10-05T23:48:02.0379510Z'}},
  database_pid:14928,dashboard_pid:19140
});
export function validateG108ReconciliationRuntime(runtime) {
  const p=G108_HUB_RECONCILIATION;assertRuntime(runtime);
  check(runtime.database_pid===p.database_pid&&runtime.dashboard_pid===p.dashboard_pid&&
    Object.entries(p.generation).every(([n,g])=>runtime.pids[n]===g.pid&&runtime.processes[n].pid===g.pid&&
      runtime.processes[n].started_at===g.started_at&&runtime.processes[n].in_any_job===false),
    'KRM_G108_RECONCILIATION_GENERATION');return runtime;
}
export function verifyG108ReconciliationEvidence(ctx) {
  assertG108HubCorrectionIdentity(ctx);const p=G108_HUB_RECONCILIATION,dir=at(ctx.txRoot,G108_HUB_CORRECTION.directory);
  for(const [file,expected]of Object.entries(p.evidence))check(sameHash(hash(at(dir,file)),expected),'KRM_G108_RECONCILIATION_EVIDENCE');
  check(sameHash(hash(p.runner_result),p.runner_sha256),'KRM_G108_RECONCILIATION_RUNNER');
  validateG108QualifiedShutdown(read(at(dir,'saved.json')),G108_HUB_RISK_ACCEPTANCE);
  for(const [i,row]of G108_HUB_CORRECTION.rows.entries())check(sameHash(hash(at(dir,'before/'+i)),row.before)&&
    sameHash(hash(at(dir,'after/'+i)),row.after),'KRM_G108_HUB_BACKUP_CHANGED');
  return read(at(dir,'intent.json'));
}
export function g108HubAmendment(ctx) {
  const p=G108_HUB_CORRECTION,dir=at(ctx.txRoot,p.directory),intentFile=at(dir,'intent.json');
  if(!fs.existsSync(dir))return null;
  check(fs.existsSync(intentFile),'KRM_G108_HUB_INCOMPLETE');
  assertG108HubCorrectionIdentity(ctx);
  check(fs.existsSync(at(dir,'result.json'))&&(!fs.existsSync(at(dir,'failure.json'))||
    read(at(dir,'result.json')).reconciliation),'KRM_G108_HUB_INCOMPLETE');
  const result=read(at(dir,'result.json')),intent=verifyReference(ctx.root,result.intent),generation=verifyReference(ctx.root,result.generation);
  if(result.reconciliation){
    verifyG108ReconciliationEvidence(ctx);const r=verifyReference(ctx.root,result.reconciliation);
    check(equal(result.reconciliation,reference(ctx.root,at(dir,'reconciliation.json')))&&
      equal(r.profile,G108_HUB_RECONCILIATION)&&r.result==='RECONCILED_SAME_GENERATION'&&
      r.transaction_id===ctx.transactionId&&r.lease_id===ctx.lease.lease_id&&r.fencing_generation===ctx.lease.fencing_generation&&
      sameHash(r.bundle_sha256,ctx.bundleHash)&&r.lifecycle_actions===0&&r.config_writes===0&&
      equal(r.runtime,generation.runtime)&&r.health_confirmed===true&&
      equal(r.source_authority?.g108_amendment?.amendment?.reconciliation,G108_HUB_RECONCILIATION),
      'KRM_G108_RECONCILIATION_RESULT');validateG108ReconciliationRuntime(generation.runtime);
  }
  const applied=verifyReference(ctx.root,intent.journal);
  check(equal(result.intent,reference(ctx.root,intentFile)) && intent.schema_version===p.schema_version &&
    intent.transaction_id===p.transaction_id && intent.lease_id===p.lease_id && intent.fencing_generation===p.fence &&
    sameHash(intent.bundle_sha256,p.bundle_sha256) && sameHash(intent.journal.sha256,p.journal_sha256) &&
    intent.native_sha===p.native_sha && equal(intent.rows,p.rows) &&
    Object.entries(p.stages).every(([s,h])=>sameHash(intent.stages?.[s]?.sha256,h)), 'KRM_G108_HUB_INTENT_CHANGED');
  check(result.result==='COMPLETE' && result.schema_version===p.schema_version &&
    result.transaction_id===p.transaction_id && result.lease_id===p.lease_id && result.fencing_generation===p.fence &&
    sameHash(result.bundle_sha256,p.bundle_sha256) && equal(result.rows,p.rows) &&
    equal(generation.original_native_stage,intent.stages.native) && generation.schema_version==='krm-runtime-generation-v1' &&
    generation.transaction_id===p.transaction_id && generation.lease_id===p.lease_id && generation.fencing_generation===p.fence &&
    sameHash(generation.bundle_sha256,p.bundle_sha256),'KRM_G108_HUB_RESULT_CHANGED');
  check(applied.status==='APPLIED'&&applied.revision===10&&equal(applied.stages,intent.stages)&&
    Object.entries(p.stages).every(([s,h])=>sameHash(hash(at(ctx.root,intent.stages[s].path)),h)),
    'KRM_G108_HUB_HISTORY_CHANGED');
  const config=g108HubEffectiveConfig(ctx.bundle,result.rows),identity=krmDigest(JSON.stringify(config));
  check(sameHash(result.effective_config_identity,identity) && sameHash(generation.effective_config_identity,identity),
    'KRM_G108_HUB_EFFECTIVE_CONFIG');
  for(const [i,row] of p.rows.entries())check(sameHash(hash(at(dir,'before/'+i)),row.before)&&
    sameHash(hash(at(dir,'after/'+i)),row.after),'KRM_G108_HUB_BACKUP_CHANGED');
  const saved=verifyReference(ctx.root,result.saved);
  validateG108QualifiedShutdown(saved,intent.risk_acceptance);
  check(equal(result.risk_acceptance,intent.risk_acceptance)&&result.persistence_status==='UNPROVEN'&&
    equal(intent.source_authority.g108_amendment.amendment.risk_acceptance,intent.risk_acceptance),
    'KRM_G108_HUB_RISK_AUTHORIZATION');
  check(
    equal(saved.runtime_before.pids,intent.runtime_before.pids)&&
    ['login','char','map'].every(n=>saved.runtime_before.processes[n].started_at===intent.runtime_before.processes[n].started_at)&&
    saved.runtime_stopped.database_pid===intent.runtime_before.database_pid&&
    saved.runtime_stopped.dashboard_pid===intent.runtime_before.dashboard_pid&&
    saved.after.every(r=>r.runtime_state==='CLEAN_SHUTDOWN'&&r.online===0)&&
    saved.before.length===saved.after.length&&saved.before.every(r=>saved.after.some(a=>a.char_id===r.char_id&&
      a.runtime_instance_id===r.runtime_instance_id&&(r.runtime_state!=='ACTIVE'||Number(a.revision)>=Number(r.revision)+2&&a.clean_shutdown_at!==null))),
    'KRM_G108_HUB_SAVE_CHANGED');
  check(equal(intent.native_files,ctx.bundle.native.map(({path,sha256})=>({path,sha256})))&&
    ['login','char','map'].every(n=>generation.runtime.processes[n].started_at!==intent.runtime_before.processes[n].started_at&&
      generation.services[n].pid===generation.runtime.pids[n]&&generation.services[n].start_time===generation.runtime.processes[n].started_at&&
      sameHash(generation.services[n].exe_hash,ctx.bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'))?.sha256))&&
    generation.runtime.database_pid===intent.runtime_before.database_pid&&generation.runtime.dashboard_pid===intent.runtime_before.dashboard_pid,
    'KRM_G108_HUB_GENERATION_CHANGED');
  verifyStartOwnership({...ctx,g108HubCorrection:{intent,effective_config_identity:identity}},generation.job_independence,'native',generation.runtime);
  return {result,intent,generation,config,identity,reference:reference(ctx.root,at(dir,'result.json')),
    generationReference:result.generation,risk_acceptance:intent.risk_acceptance,persistence_status:'UNPROVEN'};
}
export const G108_JOB_WEB=Object.freeze({
  schema_version:'g108-job-web-amendment-v1',directory:'recovery/g108-job-web-v1',
  source_parent:'45511d1f62e9b9055c853f5e21367d808053ee29',authority_parent:'4b4fe91f7257e3a294e80783d8fb98a8df5985a8',
  web_parent:'981ad8061d1fbc8e315c743652ebfc16a24ef4fb',web_sha:'78dc7ccb278d23ebb27a51db92ff004067c2804f',
  web_ref:'refs/heads/codex/g108-provenance-preserve-current-20261005',
  source_root:'C:/Users/Administrator/.codex/worktrees/g8l108-direct-job-web',
  hub_result_sha256:'7DC0DE3FCCB4F12972EB49B93379B50B56506C7F8EF987CDAC10E9BBAB13D4CA',
  row:{path:'ops/ro-stack/dashboard.mjs',preimage_sha256:'5333AAC0E1C4A6DBE394ADF2E71663A2BF88B987A39636D83EC588B531D426B5',
    sha256:'3DBC6B706DC4AAF59B33791F15B2929830A9B919EC004AAA1420C98869B3FE40',size:563292}
});
export function validateG108JobWebRuntime(runtime,{before=false}={}) {
  assertRuntime(runtime);const p=G108_HUB_RECONCILIATION;
  check(runtime.database_pid===p.database_pid&&(!before||runtime.dashboard_pid===p.dashboard_pid)&&
    Object.entries(p.generation).every(([n,g])=>runtime.pids[n]===g.pid&&runtime.processes[n].pid===g.pid&&
      runtime.processes[n].started_at===g.started_at&&runtime.processes[n].in_any_job===false),'KRM_G108_JOB_NATIVE_CONTINUITY');
  return runtime;
}
export function g108JobWebManifest() {
  return {schema_version:G108_JOB_WEB.schema_version,profile:G108_JOB_WEB,transaction_id:G108_HUB_CORRECTION.transaction_id,
    owner_task_id:G108_HUB_CORRECTION.owner,lease_id:G108_HUB_CORRECTION.lease_id,fencing_generation:G108_HUB_CORRECTION.fence,
    bundle_sha256:G108_HUB_CORRECTION.bundle_sha256,files:[G108_JOB_WEB.row]};
}
export function g108JobEffectiveFiles(files) {
  const p=G108_JOB_WEB.row;
  check(files.filter(r=>r.path===p.path&&sameHash(r.sha256,p.preimage_sha256)).length===1,'KRM_G108_JOB_ORIGINAL_ROW');
  return files.map(r=>r.path===p.path?{...r,sha256:p.sha256,size:p.size}:r);
}
// load() also supports the existing sealed predecessor evidence reader. No
// historical bundle, completed stage or original release identity is rewritten.
export function verifyG108JobWebRecord(load,ref,bundle,lease) {
  const p=G108_JOB_WEB,h=G108_HUB_CORRECTION,base='.local/ro-stack/krm-transactions/'+h.transaction_id+'/'+p.directory+'/';
  check(ref?.path===base+'result.json','KRM_G108_JOB_RESULT_PATH');
  const result=load(ref),intent=load(result.intent),manifest=load(intent.manifest),payload=load(result.receipt);
  const bound=v=>v.transaction_id===h.transaction_id&&v.owner_task_id===h.owner&&v.lease_id===h.lease_id&&
    v.fencing_generation===h.fence&&sameHash(v.bundle_sha256,h.bundle_sha256);
  check(lease.lease_id===h.lease_id&&lease.fencing_generation===h.fence&&bundle.release.web_sha===p.web_parent&&
    bundle.release.native_sha===h.native_sha&&[result,intent,payload].every(bound),'KRM_G108_JOB_IDENTITY');
  check(result.schema_version===p.schema_version&&result.result==='COMPLETE'&&result.web_sha===p.web_sha&&
    intent.schema_version===p.schema_version&&equal(manifest,g108JobWebManifest())&&
    result.intent.path===base+'intent.json'&&intent.manifest.path===base+'manifest.json'&&
    result.receipt.path===base+'payload/web/deploy-receipt.json'&&equal(result.manifest,intent.manifest)&&
    sameHash(intent.hub_result?.sha256,p.hub_result_sha256)&&
    intent.hub_result.path==='.local/ro-stack/krm-transactions/'+h.transaction_id+'/'+h.directory+'/result.json'&&
    equal(intent.source_authority?.g108_amendment?.amendment?.job_web,p),'KRM_G108_JOB_MANIFEST');
  check(load(intent.hub_result).result==='COMPLETE'&&sameHash(intent.original_web_stage?.sha256,h.stages.web)&&
    load(intent.original_web_stage).result==='COMPLETE'&&intent.original_web_stage.path==='.local/ro-stack/krm-transactions/'+h.transaction_id+'/stages/web.json',
    'KRM_G108_JOB_HISTORY');
  check(payload.schema_version==='krm-payload-receipt-v1'&&payload.result==='COMPLETE'&&payload.phase==='web'&&
    sameHash(payload.manifest_sha256,bundle.manifest.sha256)&&equal(payload.amendment_manifest,intent.manifest)&&
    payload.files?.length===1&&payload.files[0].path===p.row.path&&sameHash(payload.files[0].sha256,p.row.sha256)&&
    sameHash(payload.files[0].preimage_sha256,p.row.preimage_sha256)&&
    payload.files[0].backup_path===base+'payload/web/backup/'+p.row.path,'KRM_G108_JOB_PAYLOAD');
  validateG108JobWebRuntime(intent.runtime_before,{before:true});validateG108JobWebRuntime(result.runtime_after);
  check(result.health_confirmed===true&&result.native_lifecycle_actions===0&&result.sql_mutations===0&&
    payload.runtime_before.DashboardPid===intent.runtime_before.dashboard_pid&&
    payload.runtime_after.DashboardPid===result.runtime_after.dashboard_pid&&
    result.runtime_after.dashboard_pid!==intent.runtime_before.dashboard_pid,'KRM_G108_JOB_RESULT');
  g108JobEffectiveFiles(bundle.files);
  return {result,intent,payload,reference:ref,files:g108JobEffectiveFiles(bundle.files)};
}
export function g108JobWebAmendment(ctx) {
  if(ctx.transactionId!==G108_HUB_CORRECTION.transaction_id)return null;
  const dir=at(ctx.txRoot,G108_JOB_WEB.directory);if(!fs.existsSync(dir))return null;
  check(fs.existsSync(at(dir,'result.json'))&&!fs.existsSync(at(dir,'failure.json')),'KRM_G108_JOB_INCOMPLETE');
  const value=verifyG108JobWebRecord(r=>verifyReference(ctx.root,r),reference(ctx.root,at(dir,'result.json')),ctx.bundle,ctx.lease);
  const row=value.payload.files[0];check(sameHash(hash(at(ctx.root,row.backup_path)),row.preimage_sha256),'KRM_G108_JOB_BACKUP');
  verifyStartOwnership({...ctx,g108JobWebCorrection:true},value.payload.job_independence,'dashboard',value.payload.runtime_after);
  return value;
}
export const g108JobEffectiveContract=(contract,amendment)=>amendment?
  {...contract,web:{...contract.web,accepted_source_sha:G108_JOB_WEB.web_sha}}:contract;

export function verifyKrmFinalReceipt(receipt,root,{currentBytes=true,contract=historicalKrm,closureOptions}={}) {
  const KRM=contract;
  check(receipt?.schema_version==='krm-deployment-receipt-v1' && receipt.result==='PROMOTED' &&
    equal(receipt.release,identities(KRM)) && ([G111B_TECHNICAL_CLOSURE.transaction_id,G112_TECHNICAL_CLOSURE.transaction_id,G106_TECHNICAL_CLOSURE.transaction_id,G105_TECHNICAL_CLOSURE.transaction_id,HUNT_TECHNICAL_CLOSURE.transaction_id,REFINE_TECHNICAL_CLOSURE.transaction_id].includes(receipt.transaction_id)
      ? receipt.live_acceptance_results?.pass===false&&receipt.live_acceptance_results.technical_pass===true&&
        receipt.live_acceptance_results.product_pass===false
      : receipt.live_acceptance_results?.pass===true),'KRM_TERMINAL_IDENTITY_INVALID');
  const bundle=verifyReference(root,receipt.bundle);
  const bundleRoot=path.dirname(at(root,receipt.bundle.path));
  const job=g108JobWebAmendment({root,txRoot:transactionPath(root,receipt.transaction_id),transactionId:receipt.transaction_id,
    bundle,bundleHash:receipt.bundle.sha256,lease:{lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation}});
  const effective=g108JobEffectiveContract(KRM,job);
  check(job?equal(receipt.web_amendment,job.reference)&&equal(receipt.effective_release,identities(effective))&&receipt.web_git_sha===G108_JOB_WEB.web_sha:
    !receipt.web_amendment,'KRM_TERMINAL_JOB_AMENDMENT');
  const hub=g108HubAmendment({root,txRoot:transactionPath(root,receipt.transaction_id),transactionId:receipt.transaction_id,
    bundle,bundleHash:receipt.bundle.sha256,lease:{lease_id:receipt.lease_id,owner_task_id:receipt.owner_task_id,fencing_generation:receipt.fencing_generation}});
  check(hub?equal(receipt.config_amendment,hub.reference)&&sameHash(receipt.effective_config_identity,hub.identity)&&
    equal(receipt.runtime_generation,hub.generationReference)&&equal(receipt.risk_acceptance,hub.risk_acceptance)&&
    receipt.persistence_status==='UNPROVEN':!receipt.config_amendment,'KRM_TERMINAL_HUB_AMENDMENT');
  const releaseFile=at(transactionPath(root,receipt.transaction_id),'release-data.json');
  if(fs.existsSync(releaseFile)||receipt.executor_schema){
    const d=validateReleaseData(read(releaseFile));
    check(receipt.executor_schema===d.executor.schema_version&&receipt.executor_sha===d.cutover?.executor_exact_sha&&
      receipt.release_manifest_schema===d.schema_version&&receipt.release_manifest_digest===d.digest&&
      receipt.product_version===d.cutover?.product_version&&receipt.owner_task_id===d.owner_task_id&&d.release_id===receipt.transaction_id&&
      receipt.receipt_identity?.EXECUTOR_SCHEMA===d.executor.schema_version&&receipt.receipt_identity.EXECUTOR_SHA===d.cutover?.executor_exact_sha&&
      receipt.receipt_identity.MANIFEST_SCHEMA===d.schema_version&&receipt.receipt_identity.MANIFEST_DIGEST===d.digest,'V2_TERMINAL_RELEASE_IDENTITY');
    if(receipt.live_acceptance_results?.user_visual?.disposition==='NOTIFICATION_ONLY'||receipt.verifier_provenance)
      verifyAcceptanceVerifierProvenance(receipt,d,closureOptions?.testMode?closureOptions.toolingRoot:undefined);
  }
  check(['krm-admitted-bundle-v1',BUNDLE_V2].includes(bundle.schema_version) &&
    equal(bundle.release,receipt.release),'KRM_TERMINAL_BUNDLE_INVALID');
  if(bundle.schema_version===BUNDLE_V2)verifyPredecessorObjects(bundle,bundleRoot);
  if(bundle.native_mode==='ADOPT')check(!!receipt.runtime_generation,'KRM_TERMINAL_NATIVE_GENERATION_REQUIRED');
  if(receipt.runtime_generation) {
    const recorded=verifyReference(root,receipt.runtime_generation);
    const adopted=bundle.native_mode==='ADOPT',recovery=adopted?predecessorNativeRecovery(bundle,bundleRoot):null;
    const g=adopted?recovery.value:recorded;
    check(g.schema_version==='krm-runtime-generation-v1' &&
      (adopted ? equal(receipt.runtime_generation,reference(root,at(bundleRoot,recovery.generation.path))) &&
        g.transaction_id===bundle.predecessor.transaction_id &&
        sameHash(g.bundle_sha256,bundle.predecessor.bundle_sha256) &&
        equal(g.original_native_stage,verifyReference(bundleRoot,bundle.predecessor.journal).stages.native) :
        g.transaction_id===receipt.transaction_id && g.lease_id===receipt.lease_id &&
        sameHash(g.bundle_sha256,receipt.bundle.sha256) &&
        g.fencing_generation===receipt.fencing_generation && equal(g.original_native_stage,receipt.stages.native)) &&
      ['login','char','map'].every(n=>g.services?.[n]?.pid===receipt.runtime?.pids?.[n] &&
        g.services[n].start_time===receipt.runtime?.processes?.[n]?.started_at &&
        g.services[n].exe_path===receipt.runtime?.processes?.[n]?.executable_path &&
        sameHash(g.services[n].exe_hash,bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'))?.sha256) &&
        sameHash(g.services[n].config_identity,bundle.config_identity_sha256)),
      'KRM_TERMINAL_RUNTIME_GENERATION_INVALID');
  }
  const admission=verifyReference(path.dirname(at(root,receipt.bundle.path)),bundle.preflight);
  check(admission.eligible===true,'KRM_TERMINAL_ADMISSION_INVALID');
  if(bundle.predecessor)check(sameHash(receipt.config_identity_sha256,bundle.config_identity_sha256) &&
    Number.isSafeInteger(receipt.fencing_generation) && receipt.fencing_generation>0,'KRM_TERMINAL_FENCE_INVALID');
  if(bundle.predecessor) {
    const h=verifyReference(root,receipt.handoff),intent=verifyReference(root,h.intent),old=predecessorLease(bundle.predecessor,bundleRoot);
    check(h.transaction_id===receipt.transaction_id && h.lease_id===receipt.lease_id && h.lease_id===old.lease_id &&
      sameHash(h.bundle_sha256,receipt.bundle.sha256) && sameHash(h.config_identity_sha256,bundle.config_identity_sha256) &&
      h.fencing_generation===receipt.fencing_generation && h.fencing_generation===verifiedPredecessorNextFence(bundle,bundleRoot,old,KRM,{root,...(closureOptions?{closureOptions}:{})}) &&
      equal(intent.original.lease,predecessorOriginalLease(bundle.predecessor,bundleRoot)) &&
      intent.next.lease.transaction_id===receipt.transaction_id &&
      intent.next.lease.fencing_generation===h.fencing_generation,'KRM_TERMINAL_HANDOFF_INVALID');
  }
  for(const stage of stagesFor(bundle)) {
    const r=verifyReference(root,receipt.stages[stage]);
    check(r.result==='COMPLETE' && r.stage===stage && r.transaction_id===receipt.transaction_id &&
      r.lease_id===receipt.lease_id && sameHash(r.bundle_sha256,receipt.bundle.sha256),'KRM_TERMINAL_STAGE_INVALID');
    if(bundle.predecessor)check(r.fencing_generation===receipt.fencing_generation &&
      sameHash(r.config_identity_sha256,receipt.config_identity_sha256),'KRM_TERMINAL_STAGE_FENCE_INVALID');
    check(!!r.actual?.reused_from===adoptsStage(bundle,stage),'KRM_TERMINAL_ADOPTION_MODE_CHANGED');
    if(r.actual.reused_from)verifyAdoption(bundle,bundleRoot,stage,r.actual,KRM);
    else if(stage.startsWith('sql-')) {
      check(r.actual.state==='AFTER' && (bundle.test_mode ||
        sameHash(r.actual.evidence?.sha256,bundle.sql[Number(stage.slice(4))].sha256)),'KRM_TERMINAL_SQL_INVALID');
      if(Number(stage.slice(4))>=3)check(equal(r.actual.additive_sql_retention,krmAdditiveSqlRetention(KRM,Number(stage.slice(4)))) &&
        r.actual.before?.state==='BEFORE' && r.actual.automatic_destructive_sql===false,'KRM_SCHEMA_RETAINED_RECEIPT_REQUIRED');
    }
    else if(stage==='config')check(sameHash(r.actual.config_identity_sha256,bundle.config_identity_sha256) &&
      equal(r.actual.files,bundle.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
      'KRM_TERMINAL_CONFIG_INVALID');
    else if(stage==='assets'||stage==='web') {
      if(stage==='assets' && bundle.asset_delta)verifyAdoption(bundle,bundleRoot,stage,r.actual.adoption,KRM);
      const p=verifyReference(root,r.actual.receipt);
      check(p.result==='COMPLETE' && p.phase===stage && p.transaction_id===receipt.transaction_id &&
        p.lease_id===receipt.lease_id && p.owner_task_id===KRM.owner && sameHash(p.bundle_sha256,receipt.bundle.sha256),
        'KRM_TERMINAL_PAYLOAD_INVALID');
      const rows=phaseRows(bundle,stage);
      check(p.files?.length===rows.length && new Set(p.files.map(x=>x.path.toLowerCase())).size===rows.length &&
        rows.every(x=>p.files.some(y=>y.path===x.path && (x.sha256===null?y.sha256===null:sameHash(y.sha256,x.sha256)) &&
          (x.preimage_sha256===null?y.preimage_sha256===null:sameHash(x.preimage_sha256,y.preimage_sha256)))),
        'KRM_TERMINAL_PAYLOAD_COVERAGE_INVALID');
      if(bundle.predecessor)check(p.fencing_generation===receipt.fencing_generation &&
        sameHash(p.config_identity_sha256,bundle.config_identity_sha256),'KRM_TERMINAL_PAYLOAD_FENCE_INVALID');
    }
  }
  const rollback=verifyReference(root,receipt.rollback_contract);
  check(equal(rollback.additive_sql_retention||null,krmAdditiveSqlRetention(KRM)),'KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
  check(rollback.automatic_destructive_sql===false && rollback.sql===KRM.rollback.sql,'KRM_TERMINAL_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages.filter(r=>r.sha256!==null),...rollback.web_preimages.filter(r=>r.sha256!==null),
    ...(rollback.config_preimages||[]).filter(r=>r.action==='RESTORE_PREIMAGE')])
    check(r.backup_path && sameHash(hash(at(root,r.backup_path)),r.sha256),'KRM_TERMINAL_BACKUP_CHANGED');
  const a=verifyReference(root,receipt.acceptance),base=path.dirname(at(root,receipt.acceptance.path));
  check(a.schema_version==='krm-acceptance-v1' && a.transaction_id===receipt.transaction_id && a.lease_id===receipt.lease_id &&
    sameHash(a.bundle_sha256,receipt.bundle.sha256) && equal(a.release,identities(effective)),'KRM_TERMINAL_ACCEPTANCE_INVALID');
  const accepted=verifyAcceptanceGates(a,base,effective);
  if(a.transaction_id===G111B_TECHNICAL_CLOSURE.transaction_id){
    assertRuntime(receipt.runtime);
    assertG111BClosureBinding(a,{transaction_id:receipt.transaction_id,owner_task_id:receipt.owner_task_id,
      lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation,bundle_sha256:receipt.bundle.sha256,
      release_digest:receipt.release_manifest_digest});
  }
  if(a.transaction_id===G112_TECHNICAL_CLOSURE.transaction_id){
    assertRuntime(receipt.runtime);
    assertG112ClosureBinding(a,{transaction_id:receipt.transaction_id,owner_task_id:receipt.owner_task_id,lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation,bundle_sha256:receipt.bundle.sha256,release_digest:receipt.release_manifest_digest});
  }
  if(a.transaction_id===G106_TECHNICAL_CLOSURE.transaction_id){
    assertRuntime(receipt.runtime);
    assertG106ClosureBinding(a,{transaction_id:receipt.transaction_id,owner_task_id:receipt.owner_task_id,lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation,bundle_sha256:receipt.bundle.sha256,release_digest:receipt.release_manifest_digest});
  }
  if(a.transaction_id===G105_TECHNICAL_CLOSURE.transaction_id){
    assertRuntime(receipt.runtime);
    assertG105ClosureBinding(a,{transaction_id:receipt.transaction_id,owner_task_id:receipt.owner_task_id,lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation,bundle_sha256:receipt.bundle.sha256,release_digest:receipt.release_manifest_digest});
  }
  if(a.transaction_id===HUNT_TECHNICAL_CLOSURE.transaction_id){
    assertRuntime(receipt.runtime);
    assertHuntClosureBinding(a,{transaction_id:receipt.transaction_id,owner_task_id:receipt.owner_task_id,lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation,bundle_sha256:receipt.bundle.sha256,release_digest:receipt.release_manifest_digest});
  }
  if(a.transaction_id===REFINE_TECHNICAL_CLOSURE.transaction_id){
    assertRuntime(receipt.runtime);
    assertRefineClosureBinding(a,{transaction_id:receipt.transaction_id,owner_task_id:receipt.owner_task_id,lease_id:receipt.lease_id,fencing_generation:receipt.fencing_generation,bundle_sha256:receipt.bundle.sha256,release_digest:receipt.release_manifest_digest});
  }
  if(accepted.user_visual)check(equal(receipt.live_acceptance_results,accepted),'KRM_TERMINAL_ACCEPTANCE_RESULT_CHANGED');
  if(currentBytes) assertFiles(root,[...bundle.native,...(job?.files||bundle.files),...(bundle.removed_files||[]),...(hub?.config||bundle.config||[])]);
  return true;
}

// PC explicitly deferred human visual review for this release only. Technical
// evidence stays mandatory and the receipt never represents human observation.
export const G108_VISUAL_DEFERRAL=Object.freeze({
  authorization_id:'PC_G108_OVERNIGHT_VISUAL_DEFERRAL_20261006',
  transaction_id:'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',
  bundle_sha256:'9599C3F0B52C913AC903D225D84CF1DFDA3F725099EA28A593A05FA2E6F026FA',
  release:{web_sha:'981ad8061d1fbc8e315c743652ebfc16a24ef4fb',native_sha:'0695955e2f1f532ab45dbf4f153fdebea13e436f',asset_sha:'0014a0b2bccf72bfe2d66a2d1bd44d5dbc2907a6'},
  status:'PENDING_MORNING_REVIEW',disposition:'NON_BLOCKING_BY_EXPLICIT_USER_DIRECTION'
});
// PC_G108_SQL4_ONE_SHOT_DIAGNOSTIC_RECOVERY_20261007: the original SQL4 failure
// lost its client diagnostic. Allow exactly one bounded reissue of the same
// sealed SQL under the same transaction; a durable claim forbids any retry.
export const G108_SQL4_RECOVERY=Object.freeze({
  authorization_id:'PC_G108_SQL4_ONE_SHOT_DIAGNOSTIC_RECOVERY_20261007',
  transaction_id:'G108_SERVICE_INDEX_20261006_bfd4c1a',lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:19,
  bundle_sha256:'5950449BE2C79E5DC3E03A04FFA5A375563EFC5BEA294F05F46B08CE7B670CC0',
  stage:'sql-4',sql_index:4,sql_sha256:'AC6A748125246F70CD88AE985021A66C93D59B3DA4E4FE0C9AE9364431FECE31',
  intent_sha256:'FF1ED895E31863AE81A1EF773B19BA6D01E0B3D2BC4F2BD8E9CE7C73989852EE',
  journal_sha256:'E965AFB6900BE95C89AD5FB16D3908E21C85BB706E8AC104B4E8C2769272CE52',journal_revision:5,
  failure:Object.freeze({path:'failures/2026-10-06T17-52-57.013Z-885faf28-db81-44a8-91da-d3786930aff0.json',
    sha256:'2435F5762CA2BFBF48C09FE18E7B4AFA67B03991ACB42CB1FF737D7116C61497'}),
  claim_path:'recovery/g108-sql4-one-shot-claim.json'
});
export const isG108Sql4Recovery=(ctx,p=G108_SQL4_RECOVERY)=>ctx.transactionId===p.transaction_id;
export async function applyG108Sql4Recovery(ctx,a,{intentFile,beforeApply=async()=>{},pins=G108_SQL4_RECOVERY}={}) {
  const p=pins,claim=at(ctx.txRoot,p.claim_path),journalFile=at(ctx.txRoot,'journal.json');
  check(!fs.existsSync(claim),'KRM_G108_SQL4_RECOVERY_CONSUMED');
  const row=ctx.bundle?.sql?.[p.sql_index],j=read(journalFile),intent=read(intentFile),failed=read(at(ctx.txRoot,p.failure.path));
  check(ctx.transactionId===p.transaction_id&&ctx.lease?.lease_id===p.lease_id&&ctx.lease?.fencing_generation===p.fencing_generation&&
    sameHash(ctx.bundleHash,p.bundle_sha256)&&sameHash(row?.sha256,p.sql_sha256)&&sameHash(hash(at(ctx.bundleRoot,row.source)),p.sql_sha256)&&
    sameHash(hash(intentFile),p.intent_sha256)&&sameHash(hash(journalFile),p.journal_sha256)&&
    sameHash(hash(at(ctx.txRoot,p.failure.path)),p.failure.sha256)&&
    j.status==='READY'&&j.revision===p.journal_revision&&!j.stages?.[p.stage]&&
    intent.stage===p.stage&&intent.transaction_id===p.transaction_id&&sameHash(intent.bundle_sha256,p.bundle_sha256)&&
    intent.expected?.state==='BEFORE'&&failed.stage===p.stage&&failed.transaction_id===p.transaction_id&&
    failed.lease_id===p.lease_id&&failed.error==='KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED',
    'KRM_G108_SQL4_RECOVERY_BINDING');
  check(!fs.existsSync(at(ctx.txRoot,'authority/'+p.stage+'.json'))&&!fs.existsSync(at(ctx.txRoot,'stages/'+p.stage+'.json')),
    'KRM_G108_SQL4_RECOVERY_COMPLETION_EXISTS');
  const before=await a.inspectSql(p.sql_index);check(before.state==='BEFORE','KRM_G108_SQL4_RECOVERY_NOT_BEFORE');
  const activeDdl=await a.activeDdl();check(activeDdl===0,'KRM_G108_SQL4_RECOVERY_ACTIVE_DDL');
  await beforeApply();ctx.assertOwned();
  writeNew(claim,{schema_version:'krm-g108-sql4-one-shot-claim-v1',authorization:p,before,active_ddl:activeDdl,
    active_ddl_visibility:'DEPLOYMENT_DB_ACCOUNT_THREADS',claimed_at:now(),pid:process.pid,automatic_retry:false});
  const applied=await a.applySql(p.sql_index),after=await a.inspectSql(p.sql_index);
  check(after.state==='AFTER','KRM_G108_SQL4_RECOVERY_READBACK');
  return {before,applied,after,claim:reference(ctx.root,claim)};
}
// The first G108 service-index Native stop died in its readonly gate
// (KRM_NATIVE_GATE_TIMEOUT) before the lifecycle ran. One reissue only, after
// the caller proves the runtime and Native files are unchanged since intent.
export const G108_SERVICE_NATIVE_RECOVERY=Object.freeze({
  authorization_id:'G108_SERVICE_NATIVE_GATE_TIMEOUT_ONE_SHOT_20261007',
  transaction_id:G108_SQL4_RECOVERY.transaction_id,lease_id:G108_SQL4_RECOVERY.lease_id,
  fencing_generation:19,bundle_sha256:G108_SQL4_RECOVERY.bundle_sha256,
  journal_sha256:'320802DAE7555E6DFC4DCC6D87B81F40FD9BFF48AC6F8CD084D7D6D0359E0D28',journal_revision:7,
  completed:Object.freeze(['sql-0','sql-1','sql-2','sql-3','sql-4','config']),
  intent_sha256:'6F6E78B6EF7325B7103284A09D51B7F41AC1B5FCDE027E31E41BA222FCD6A954',
  failure:Object.freeze({path:'failures/2026-10-06T18-39-25.837Z-318d3f05-b36b-4c99-9887-d7894bb8e856.json',
    sha256:'9EDFFBDC23F3D4BA485EF1B7534986EE9B5A9F324C57C5299D1D84F6593F8C35'}),
  claim_path:'recovery/g108-service-native-one-shot-claim.json'
});
export const isG108ServiceNativeRecovery=(ctx,p=G108_SERVICE_NATIVE_RECOVERY)=>ctx.transactionId===p.transaction_id;
// Legacy adoption returns the resolved evidence file; ACCEPTED_BASELINE_V1
// returns only the sealed reference. Both name the same live Production proof.
export function adoptedWebOwnershipReference(root,ownership) {
  if(ownership?.file)return reference(root,ownership.file);
  const r=ownership?.ref;
  check(typeof r?.original_path==='string'&&r.original_path.startsWith('.local/ro-stack/krm-transactions/')&&
    !r.original_path.includes('..')&&/^[a-f0-9]{64}$/i.test(r.sha256||''),'KRM_ADOPTED_WEB_OWNERSHIP_REQUIRED');
  return {path:r.original_path,sha256:r.sha256};
}
// Caller must already have proved nativeNotStarted(intent.expected, observed).
export const HUNT_NATIVE_RECOVERY=Object.freeze({
 authorization_id:'PC9_HUNT_F32_NOT_STARTED_RECOVERY_PREP_COMMIT_20261009',
 transaction_id:'HUNT_SETTINGS_V3_R2_REPAIR_20261009',owner_task_id:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
 lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:32,journal_revision:8,
 bundle_sha256:'2708C3C7BECA8C73A078906F41F4C750579E31BB6D211BE92808D3DB72BEE576',
 proof_sha256:'40AF62B9F1EC67E33AAFAC1EEEDF95B2962ABF9501A0089D57DCE592A5F517E4',
 journal_sha256:'5EE1E2012823BD879DCC526B0331AD3C5B637E0411B09F2F3EC6019F201E201F',
 intent_sha256:'E08C397EA01FE1BC63FF95D23DA0570DB15F3F3B2596B110E504CC2711F6530D',
 claim_path:'recovery/hunt-f32-native-one-shot-claim.json',gate_timeout_ms:1800000,caller_timeout_ms:2100000
});
export const isHuntNativeRecovery=ctx=>ctx.transactionId===HUNT_NATIVE_RECOVERY.transaction_id;
export const HUNT_BOOT_RECOVERY=Object.freeze({...HUNT_NATIVE_RECOVERY,
 authorization_id:'PC9_HUNT_BOOT_BOUND_FULL_RECOVERY_IMPLEMENT_COMMIT_20261009',
 proof_sha256:'756A9DE2BB6BE74B5D968EDD0CB531FC19C69F67EB8E8CFC81DFE06A2FF29CC1',
 host_id:'07006B9C-9C2E-0000-0000-000000000000',boot_utc:'2026-10-09T03:05:27.5000000Z',
 claim_path:'recovery/hunt-f32-boot-claim.json',budget_ms:7200000,
 scm_sha256:'777CC7A8C4EAA3EF278804FD7946D6D8CA58F62D8DF1C7BDD7FBB428873EB476',
 ini_sha256:'B58B43C1A28F3F88BE0BFA09D07E5F926DBF5091540314125D343E7BF4F2C20F'
});
// A stopped boot is a distinct observed state, never a fabricated healthy snapshot.
export function assertHuntBootRuntime(r,phase,p=HUNT_BOOT_RECOVERY) {
 check(r?.host_boot?.host_id===p.host_id&&r.host_boot.boot_utc===p.boot_utc&&
  r.openkore_runtime_count===0&&r.launcher_pids?.length===0&&r.lifecycle_lock_present===false,'KRM_HUNT_BOOT_IDENTITY');
 check(['offline','database','native'].includes(phase),'KRM_HUNT_BOOT_PHASE');
 check(r.counts?.dashboard===0&&r.dashboard_pid===0,'KRM_HUNT_BOOT_DASHBOARD_NOT_STOPPED');
 check(phase==='offline'?r.counts?.database===0&&r.database_pid===0:
  r.counts?.database===1&&Number.isInteger(r.database_pid)&&r.database_pid>0,'KRM_HUNT_BOOT_DATABASE');
 for(const n of ['login','char','map']) {
  if(phase==='native')check(r.counts?.[n]===1&&r.pids?.[n]>0&&r.processes?.[n]?.pid===r.pids[n]&&
   r.processes[n].in_any_job===false&&r.native_port_owners?.[n]?.length===1&&r.native_port_owners[n][0]===r.pids[n],
   'KRM_HUNT_BOOT_NATIVE_IDENTITY');
  else check(r.counts?.[n]===0&&!r.pids?.[n]&&!r.processes?.[n]&&r.native_port_owners?.[n]?.length===0,
   'KRM_HUNT_BOOT_NATIVE_NOT_STOPPED');
 }
 if(phase==='native')check(r.procdump_receipt?.mapPid===r.pids.map&&r.procdump_receipt.procdumpAttachStatus==='ATTACHED'&&
  r.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES'&&r.procdump_account==='NT AUTHORITY\\SYSTEM','KRM_HUNT_BOOT_PROCDUMP');
 return r;
}
export function huntBootClaim(ctx) {
 const file=at(ctx.txRoot,HUNT_BOOT_RECOVERY.claim_path);
 if(!isHuntNativeRecovery(ctx)||!fs.existsSync(file))return null;
 const c=read(file),p=HUNT_BOOT_RECOVERY;
 check(equal(c.authorization,p)&&c.source_authority?.hunt_repair_continuation?.boot_recovery&&
  equal(c.source_authority.hunt_repair_continuation.boot_recovery,p)&&ctx.lease.lease_id===p.lease_id&&
  ctx.lease.owner_task_id===p.owner_task_id&&ctx.lease.fencing_generation===p.fencing_generation&&
  sameHash(ctx.bundleHash,p.bundle_sha256),'KRM_HUNT_BOOT_CLAIM_CHANGED');
 return c;
}
export function assertHuntBootBudget(ctx,clock=Date.now()) {
 const c=huntRunningClaim(ctx)||huntPostcopyClaim(ctx)||huntBootClaim(ctx);check(c&&clock<=c.deadline_ms,'KRM_HUNT_BOOT_BUDGET_EXHAUSTED');
 check(equal(c.executor_claim,read(at(ctx.txRoot,'executor.lock.json'))),'KRM_HUNT_BOOT_EXECUTOR_CHANGED');
 ctx.assertOwned();return c;
}
export function claimHuntBootRecovery(ctx,r,{proofFile,proofSha256,authority,startedAt=Date.now()}={}) {
 const p=HUNT_BOOT_RECOVERY,jf=at(ctx.txRoot,'journal.json'),inf=at(ctx.txRoot,'stages/native.intent.json');
 check(!fs.existsSync(at(ctx.txRoot,p.claim_path))&&!fs.existsSync(at(ctx.txRoot,HUNT_NATIVE_RECOVERY.claim_path)),
  'KRM_HUNT_BOOT_ALREADY_CLAIMED');
 check(proofFile&&sameHash(proofSha256,p.proof_sha256)&&sameHash(hash(proofFile),p.proof_sha256),'KRM_HUNT_BOOT_PROOF');
 const terminal=read(proofFile),prior=terminal.priorEvidence;
 check(sameHash(hash(prior.path),prior.sha256),'KRM_HUNT_BOOT_PRIOR_CHANGED');
 const proof=read(prior.path),j=read(jf),intent=read(inf),a=authority?.hunt_repair_continuation;
 check(equal(a?.boot_recovery,p)&&a.authorization_id===p.authorization_id&&/^[a-f0-9]{40}$/i.test(authority.authority_sha||'')&&
  /^[a-f0-9]{40}$/i.test(a.executor_sha||'')&&/^[a-f0-9]{64}$/i.test(a.fingerprint||''),'KRM_HUNT_BOOT_AUTHORITY');
 check(ctx.transactionId===p.transaction_id&&ctx.lease.transaction_id===p.transaction_id&&ctx.lease.owner_task_id===p.owner_task_id&&
  ctx.lease.lease_id===p.lease_id&&ctx.lease.status==='ACTIVE'&&ctx.lease.fencing_generation===p.fencing_generation&&
  sameHash(ctx.bundleHash,p.bundle_sha256)&&sameHash(hash(jf),p.journal_sha256)&&sameHash(hash(inf),p.intent_sha256)&&
  j.status==='READY'&&j.revision===8&&j.owner_task_id===p.owner_task_id&&intent.stage==='native','KRM_HUNT_BOOT_BINDING');
 check(terminal.exitCode===1&&terminal.error==='KRM_SQL_READ_FAILED'&&terminal.processes?.length===0&&
  terminal.presence?.length===4&&terminal.presence.every(x=>x.exists===false),'KRM_HUNT_BOOT_TERMINAL');
 const completed=['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config'];
 check(equal(Object.keys(j.stages),completed)&&equal(Object.keys(proof.stages),completed)&&
  proof.staging?.length===8&&proof.config?.length===10,'KRM_HUNT_BOOT_STAGES');
 for(const f of [HUNT_NATIVE_RECOVERY.claim_path,'stages/native.json','authority/native.json','authority/native-start-ownership.json','abort/intent.json'])
  check(!fs.existsSync(at(ctx.txRoot,f)),'KRM_HUNT_BOOT_REPLAY_FORBIDDEN');
 for(const ref of [...terminal.unchangedAnchors,...terminal.logs,...Object.values(proof.stages),...proof.staging.flatMap(x=>[x.backup,x.candidate])])
  check(sameHash(hash(ref.path),ref.sha256),'KRM_HUNT_BOOT_EVIDENCE_CHANGED');
 for(const row of proof.config)check(sameHash(hash(at(ctx.root,row.path)),row.sha256),'KRM_HUNT_BOOT_CONFIG_CHANGED');
 for(const row of proof.staging){const b=ctx.bundle.native.find(x=>x.path===row.path),e=intent.expected.files.find(x=>x.path===row.path);
  check(b&&e&&sameHash(hash(at(ctx.root,row.path)),e.sha256)&&sameHash(row.backup.sha256,e.sha256)&&sameHash(row.candidate.sha256,b.sha256),
   'KRM_HUNT_BOOT_BYTES_CHANGED');}
 check(Number.isSafeInteger(startedAt)&&startedAt<=Date.now()&&Date.now()-startedAt<HUNT_BOOT_RECOVERY.budget_ms,'KRM_HUNT_BOOT_BUDGET_EXHAUSTED');
 assertHuntBootRuntime(r,'offline');const executor=read(at(ctx.txRoot,'executor.lock.json'));
 check(executor.pid===process.pid&&executor.transaction_id===ctx.transactionId,'KRM_HUNT_BOOT_EXECUTOR');ctx.assertOwned();
 writeNew(at(ctx.txRoot,p.claim_path),{authorization:p,source_authority:authority,executor_claim:executor,
  proof:{path:path.resolve(proofFile),sha256:proofSha256},observed:r,deadline_ms:startedAt+p.budget_ms,claimed_at:now()});
 return huntBootClaim(ctx);
}
export function claimHuntBootAction(ctx,executor,action,authority) {
 const c=assertHuntBootBudget(ctx);
 const running=c.authorization.authorization_id===HUNT_RUNNING_RECOVERY.authorization_id;
 const post=c.authorization.authorization_id===HUNT_POSTCOPY_RECOVERY.authorization_id;
 check((running?['assets','web']:post?['start','assets','web']:['database-bootstrap','start','assets','web']).includes(action)&&equal(c.executor_claim,executor)&&
  equal(c.source_authority,authority),'KRM_HUNT_BOOT_ACTION');
 if(action!=='database-bootstrap')check(fs.existsSync(at(ctx.txRoot,'recovery/hunt-boot-database-bootstrap.json')),'KRM_HUNT_BOOT_DB_CLAIM_REQUIRED');
 writeNew(at(ctx.txRoot,'recovery/hunt-'+(running?'running':post?'postcopy':'boot')+'-'+action+'.json'),{action,executor_token:executor.token,at:now()});return c;
}
export const HUNT_POSTCOPY_RECOVERY=Object.freeze({...HUNT_BOOT_RECOVERY,
 authorization_id:'PC9_HUNT_BOM_POSTCOPY_PRESTART_IMPLEMENT_COMMIT_20261009',
 proof_sha256:'F9A6FA100A6EBF51B8904C7CD7D8F7298D89E9CBA2AAB33FE19FDDF7CDB19968',
 claim_path:'recovery/hunt-postcopy-claim.json',database_pid:9348,database_started_at:'2026-10-09T04:02:28.6564372Z',
 retained:Object.freeze({
  'recovery/hunt-f32-boot-claim.json':'4C61867AC482358F9B21B8D87C234095DCA2A2CFBFDD900F415222C2C66FB135',
  'recovery/hunt-boot-start.json':'BD3D02BB05875E34A878F1EBCD36AA1252169A90E57DA4E53BD0B74710D4E52E',
  'authority/hunt-boot-database.json':'65E1F97538BACDF60F369DD326D9B321E3F087113BD2A3F045A5AF9D523F35AB',
  'savepoints/preimage.json':'F17D9E0DB18B09C83FD954F95F4A72C3B934B6F5B8B692DD3F4D707A49BDBD47',
  'savepoints/activity-opened.json':'554C26D81831E7EB13612502DF8B31FD4946E87C855B4699250BBC7EF70DA86C'
 })
});
export function huntPostcopyClaim(ctx) {
 const p=HUNT_POSTCOPY_RECOVERY,file=at(ctx.txRoot,p.claim_path);
 if(!isHuntNativeRecovery(ctx)||!fs.existsSync(file))return null;
 const c=read(file);huntBootClaim(ctx);
 check(equal(c.authorization,p)&&equal(c.source_authority?.hunt_repair_continuation?.postcopy_recovery,p),
  'KRM_HUNT_POSTCOPY_CLAIM_CHANGED');
 for(const [f,h] of Object.entries(p.retained))check(sameHash(hash(at(ctx.txRoot,f)),h),'KRM_HUNT_POSTCOPY_RETAINED_CHANGED');
 return c;
}
export function assertHuntPostcopyDatabase(ctx,r) {
 const p=HUNT_POSTCOPY_RECOVERY,prior=read(at(ctx.txRoot,'authority/hunt-boot-database.json'));
 check(r.database_pid===p.database_pid&&r.services?.database?.started_at===p.database_started_at&&
  equal(r.services.database,prior.services.database),'KRM_HUNT_POSTCOPY_DATABASE_CHANGED');
}
export function claimHuntPostcopyRecovery(ctx,r,{proofFile,proofSha256,authority,startedAt=Date.now()}={}) {
 const p=HUNT_POSTCOPY_RECOVERY,a=authority?.hunt_repair_continuation;
 check(!fs.existsSync(at(ctx.txRoot,p.claim_path)),'KRM_HUNT_POSTCOPY_ALREADY_CLAIMED');
 check(proofFile&&sameHash(proofSha256,p.proof_sha256)&&sameHash(hash(proofFile),p.proof_sha256),'KRM_HUNT_POSTCOPY_PROOF');
 const proof=read(proofFile),old=huntBootClaim(ctx),j=read(at(ctx.txRoot,'journal.json'));
 check(old&&a?.authorization_id===p.authorization_id&&equal(a.postcopy_recovery,p)&&
  /^[a-f0-9]{40}$/i.test(authority.authority_sha||'')&&/^[a-f0-9]{40}$/i.test(a.executor_sha||'')&&/^[a-f0-9]{64}$/i.test(a.fingerprint||''),
  'KRM_HUNT_POSTCOPY_AUTHORITY');
 check(ctx.lease.status==='ACTIVE'&&ctx.transactionId===p.transaction_id&&ctx.lease.transaction_id===p.transaction_id&&
  j.status==='READY'&&j.revision===8&&sameHash(hash(at(ctx.txRoot,'journal.json')),p.journal_sha256)&&
  sameHash(hash(at(ctx.txRoot,'stages/native.intent.json')),p.intent_sha256),'KRM_HUNT_POSTCOPY_BINDING');
 check(proof.result==='STOP_RECOVER'&&proof.cause==='GOVERNANCE_JSON_BOM_FORBIDDEN'&&proof.native?.length===8&&
  proof.activeConsumers?.length===0&&proof.executorLockPresent===false&&proof.nativeCompletionPresent===false&&
  proof.nativeAuthorityPresent===false,'KRM_HUNT_POSTCOPY_TERMINAL');
 for(const ref of proof.refs)check(sameHash(hash(ref.path),ref.sha256),'KRM_HUNT_POSTCOPY_EVIDENCE_CHANGED');
 for(const [f,h] of Object.entries(p.retained))check(sameHash(hash(at(ctx.txRoot,f)),h),'KRM_HUNT_POSTCOPY_RETAINED_CHANGED');
 const stages=['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config'];
 check(equal(Object.keys(j.stages),stages),'KRM_HUNT_POSTCOPY_STAGES');
 for(const s of stages)verifyReference(ctx.root,j.stages[s]);
 for(const f of ['stages/native.json','authority/native.json','authority/native-start-ownership.json','abort/intent.json'])
  check(!fs.existsSync(at(ctx.txRoot,f)),'KRM_HUNT_POSTCOPY_REPLAY_FORBIDDEN');
 check(ctx.bundle.native.length===8,'KRM_HUNT_POSTCOPY_ARTIFACTS');
 for(const [i,row] of ctx.bundle.native.entries()) {
  const evidence=proof.native.find(x=>x.path===row.path);
  check(evidence&&sameHash(evidence.candidate,row.sha256)&&sameHash(hash(at(ctx.root,row.path)),row.sha256)&&
   sameHash(hash(at(ctx.txRoot,'native-authority/stage/'+i)),row.sha256)&&
   sameHash(hash(at(ctx.txRoot,'native-authority/preimages/'+i)),row.preimage_sha256),'KRM_HUNT_POSTCOPY_BYTES_CHANGED');
 }
 for(const row of ctx.bundle.config)check(sameHash(hash(at(ctx.root,row.path)),row.sha256),'KRM_HUNT_POSTCOPY_CONFIG_CHANGED');
 assertHuntBootRuntime(r,'database');assertHuntPostcopyDatabase(ctx,r);
 check(Number.isSafeInteger(startedAt)&&startedAt<=Date.now()&&Date.now()-startedAt<p.budget_ms,'KRM_HUNT_BOOT_BUDGET_EXHAUSTED');
 const executor=read(at(ctx.txRoot,'executor.lock.json'));
 check(executor.pid===process.pid&&executor.transaction_id===ctx.transactionId,'KRM_HUNT_BOOT_EXECUTOR');ctx.assertOwned();
 writeNew(at(ctx.txRoot,p.claim_path),{authorization:p,source_authority:authority,executor_claim:executor,
  proof:{path:path.resolve(proofFile),sha256:proofSha256},observed:r,deadline_ms:startedAt+p.budget_ms,claimed_at:now()});
 return huntPostcopyClaim(ctx);
}
export const HUNT_RUNNING_RECOVERY=Object.freeze({...HUNT_POSTCOPY_RECOVERY,
 authorization_id:'PC9_HUNT_SINGLE_SYSTEM_ATTACH_IMPLEMENT_COMMIT_20261009',
 proof_sha256:'B8A20FFB109CED96035D8F15C9DD81954F58D815E1D220F66BE19BE54D9E0B59',
 claim_path:'recovery/hunt-running-claim.json',
 generations:Object.freeze({login:{pid:20040,started_at:'2026-10-09T04:48:40.7719570Z'},
  char:{pid:5484,started_at:'2026-10-09T04:48:42.8194510Z'},map:{pid:25232,started_at:'2026-10-09T04:48:46.0161130Z'}}),
 retained:Object.freeze({...HUNT_POSTCOPY_RECOVERY.retained,
  'recovery/hunt-postcopy-claim.json':'7BCA05A7A91551BFD1FC6C4B8A1E74BD25064FCE78CD332A0DDA53D3A2A58D6E',
  'recovery/hunt-postcopy-start.json':'4BFA8437DD281AC738A584C82BA7CB9F277418B7FE296EAB2709836D64AA9512',
  'authority/native-start-ownership.json':'EE684BC052912145CBFE5D6B054A1656101EA60164089A7FC36B034522A475D7'
 })
});
export function huntRunningClaim(ctx) {
 const p=HUNT_RUNNING_RECOVERY,file=at(ctx.txRoot,p.claim_path);
 if(!isHuntNativeRecovery(ctx)||!fs.existsSync(file))return null;
 const c=read(file);huntPostcopyClaim(ctx);
 check(equal(c.authorization,p)&&equal(c.source_authority?.hunt_repair_continuation?.running_recovery,p),'KRM_HUNT_RUNNING_CLAIM_CHANGED');
 for(const [f,h] of Object.entries(p.retained))check(sameHash(hash(at(ctx.txRoot,f)),h),'KRM_HUNT_RUNNING_RETAINED_CHANGED');
 return c;
}
// Attach preparation is an identity predicate, not a declaration of ProcDump health.
export function assertHuntRunningGeneration(ctx,r,{requireAttached=true}={}) {
 const p=HUNT_RUNNING_RECOVERY,ownership=read(at(ctx.txRoot,'authority/native-start-ownership.json'));
 check(r.host_boot?.host_id===p.host_id&&r.host_boot.boot_utc===p.boot_utc&&r.openkore_runtime_count===0&&
  r.launcher_pids?.length===0&&r.lifecycle_lock_present===false,'KRM_HUNT_RUNNING_BOUNDARY');
 assertHuntPostcopyDatabase(ctx,r);
 for(const [n,g] of Object.entries(p.generations))check(r.counts?.[n]===1&&r.pids?.[n]===g.pid&&
  r.processes?.[n]?.pid===g.pid&&r.processes[n].started_at===g.started_at&&r.processes[n].in_any_job===false&&
  equal(r.processes[n],ownership.services[n])&&r.native_port_owners?.[n]?.length===1&&r.native_port_owners[n][0]===g.pid,
  'KRM_HUNT_RUNNING_GENERATION_CHANGED');
 if(requireAttached)check(r.procdump_receipt?.mapPid===p.generations.map.pid&&r.procdump_receipt.procdumpAttachStatus==='ATTACHED'&&
  r.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES'&&r.procdump_account==='NT AUTHORITY\\SYSTEM','KRM_HUNT_BOOT_PROCDUMP');
 return r;
}
export function huntProcDumpAttachContext(ctx,r,authority) {
 const p=HUNT_RUNNING_RECOVERY,a=authority?.hunt_repair_continuation;
 check(huntPostcopyClaim(ctx)&&ctx.lease.status==='ACTIVE'&&ctx.lease.transaction_id===p.transaction_id&&
  a?.authorization_id===p.authorization_id&&equal(a.running_recovery,p)&&
  /^[a-f0-9]{40}$/i.test(authority.authority_sha||'')&&/^[a-f0-9]{40}$/i.test(a.executor_sha||''),'KRM_HUNT_ATTACH_AUTHORITY');
 for(const [f,h] of Object.entries(p.retained))check(sameHash(hash(at(ctx.txRoot,f)),h),'KRM_HUNT_RUNNING_RETAINED_CHANGED');
 assertHuntRunningGeneration(ctx,r,{requireAttached:false});
 check(r.counts?.dashboard===0&&r.dashboard_pid===0&&r.counts?.database===1,'KRM_HUNT_ATTACH_TOPOLOGY');
 for(const row of [...ctx.bundle.native,...ctx.bundle.config])check(sameHash(hash(at(ctx.root,row.path)),row.sha256),'KRM_HUNT_ATTACH_BYTES');
 return {purpose:'IDENTITY_ONLY_TRANSPORT_NOT_AUTHORIZED',authorization_id:p.authorization_id,
  transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,
  host_boot:r.host_boot,native:r.processes,database:r.services.database};
}
export function claimHuntRunningRecovery(ctx,r,{proofFile,proofSha256,authority,startedAt=Date.now(),prepareAttach=false}={}) {
 const p=HUNT_RUNNING_RECOVERY,a=authority?.hunt_repair_continuation;
 check(!fs.existsSync(at(ctx.txRoot,p.claim_path)),'KRM_HUNT_RUNNING_ALREADY_CLAIMED');
 check(proofFile&&sameHash(proofSha256,p.proof_sha256)&&sameHash(hash(proofFile),p.proof_sha256),'KRM_HUNT_RUNNING_PROOF');
 const proof=read(proofFile),old=huntPostcopyClaim(ctx),j=read(at(ctx.txRoot,'journal.json'));
 check(old&&a?.authorization_id===p.authorization_id&&equal(a.running_recovery,p)&&
  /^[a-f0-9]{40}$/i.test(authority.authority_sha||'')&&/^[a-f0-9]{40}$/i.test(a.executor_sha||'')&&/^[a-f0-9]{64}$/i.test(a.fingerprint||''),
  'KRM_HUNT_RUNNING_AUTHORITY');
 check(ctx.lease.status==='ACTIVE'&&ctx.transactionId===p.transaction_id&&ctx.lease.transaction_id===p.transaction_id&&
  j.status==='READY'&&j.revision===8&&sameHash(hash(at(ctx.txRoot,'journal.json')),p.journal_sha256)&&
  sameHash(hash(at(ctx.txRoot,'stages/native.intent.json')),p.intent_sha256),'KRM_HUNT_RUNNING_BINDING');
 check(proof.result==='STOP_RECOVER'&&proof.error==='KRM_HUNT_BOOT_PROCDUMP'&&proof.native?.length===8&&
  proof.activeConsumers?.length===0&&proof.executorLock===false&&proof.nativeCompletionPresent===false&&
  proof.nativeAuthorityPresent===false,'KRM_HUNT_RUNNING_TERMINAL');
 for(const ref of proof.refs)check(sameHash(hash(ref.path),ref.sha256),'KRM_HUNT_RUNNING_EVIDENCE_CHANGED');
 for(const [f,h] of Object.entries(p.retained))check(sameHash(hash(at(ctx.txRoot,f)),h),'KRM_HUNT_RUNNING_RETAINED_CHANGED');
 const stages=['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config'];
 check(equal(Object.keys(j.stages),stages),'KRM_HUNT_RUNNING_STAGES');
 for(const s of stages)verifyReference(ctx.root,j.stages[s]);
 for(const f of ['stages/native.json','authority/native.json','abort/intent.json'])
  check(!fs.existsSync(at(ctx.txRoot,f)),'KRM_HUNT_RUNNING_REPLAY_FORBIDDEN');
 check(ctx.bundle.native.length===8,'KRM_HUNT_RUNNING_ARTIFACTS');
 for(const [i,row] of ctx.bundle.native.entries()) {
  const evidence=proof.native.find(x=>x.path===row.path);
  check(evidence&&sameHash(evidence.installed,row.sha256)&&sameHash(hash(at(ctx.root,row.path)),row.sha256)&&
   sameHash(hash(at(ctx.txRoot,'native-authority/stage/'+i)),row.sha256)&&
   sameHash(hash(at(ctx.txRoot,'native-authority/preimages/'+i)),row.preimage_sha256),'KRM_HUNT_RUNNING_BYTES_CHANGED');
 }
 for(const row of ctx.bundle.config)check(sameHash(hash(at(ctx.root,row.path)),row.sha256),'KRM_HUNT_RUNNING_CONFIG_CHANGED');
 assertHuntRunningGeneration(ctx,r,{requireAttached:!prepareAttach});
 if(!prepareAttach)assertHuntBootRuntime(r,'native');
 check(Number.isSafeInteger(startedAt)&&startedAt<=Date.now()&&Date.now()-startedAt<p.budget_ms,'KRM_HUNT_BOOT_BUDGET_EXHAUSTED');
 const executor=read(at(ctx.txRoot,'executor.lock.json'));
 check(executor.pid===process.pid&&executor.transaction_id===ctx.transactionId,'KRM_HUNT_BOOT_EXECUTOR');ctx.assertOwned();
 if(prepareAttach)return {...huntProcDumpAttachContext(ctx,r,authority),source_authority:authority,executor_claim:executor,deadline_ms:startedAt+p.budget_ms};
 writeNew(at(ctx.txRoot,p.claim_path),{authorization:p,source_authority:authority,executor_claim:executor,
  proof:{path:path.resolve(proofFile),sha256:proofSha256},observed:r,deadline_ms:startedAt+p.budget_ms,claimed_at:now()});
 return huntRunningClaim(ctx);
}
// Existing NOT_STARTED reissue, admitted only for this proof and source tuple.
export function claimHuntNativeRecovery(ctx,observed,{proofFile,proofSha256,authority,pins=HUNT_NATIVE_RECOVERY}={}) {
 const p=pins,claim=at(ctx.txRoot,p.claim_path),jf=at(ctx.txRoot,'journal.json'),inf=at(ctx.txRoot,'stages/native.intent.json');
 check(!fs.existsSync(claim),'KRM_HUNT_NATIVE_RECOVERY_CONSUMED');
 check(proofFile&&sameHash(proofSha256,p.proof_sha256)&&sameHash(hash(proofFile),p.proof_sha256),'KRM_HUNT_NATIVE_PROOF');
 const proof=read(proofFile),j=read(jf),intent=read(inf),admission=authority?.hunt_repair_continuation;
 check(equal(admission?.native_recovery,p)&&/^[a-f0-9]{40}$/i.test(authority?.authority_sha||'')&&
  /^[a-f0-9]{40}$/i.test(admission?.executor_sha||'')&&/^[a-f0-9]{64}$/i.test(admission?.fingerprint||''),'KRM_HUNT_NATIVE_AUTHORITY');
 check(ctx.transactionId===p.transaction_id&&ctx.lease?.transaction_id===p.transaction_id&&
  ctx.lease?.owner_task_id===p.owner_task_id&&ctx.lease?.lease_id===p.lease_id&&ctx.lease?.status==='ACTIVE'&&
  ctx.lease?.fencing_generation===p.fencing_generation&&sameHash(ctx.bundleHash,p.bundle_sha256)&&
  sameHash(hash(jf),p.journal_sha256)&&sameHash(hash(inf),p.intent_sha256)&&
  j.owner_task_id===p.owner_task_id&&j.status==='READY'&&j.revision===p.journal_revision&&
  intent.transaction_id===p.transaction_id&&intent.stage==='native'&&intent.lease_id===p.lease_id&&
  intent.fencing_generation===p.fencing_generation&&sameHash(intent.bundle_sha256,p.bundle_sha256), 'KRM_HUNT_NATIVE_BINDING');
 const completed=['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config'];
 check(equal(Object.keys(j.stages||{}),completed)&&equal(Object.keys(proof.stages||{}),completed),'KRM_HUNT_NATIVE_STAGES');
 check(!['stages/native.json','authority/native.json','authority/native-start-ownership.json','abort/intent.json']
  .some(f=>fs.existsSync(at(ctx.txRoot,f))),'KRM_HUNT_NATIVE_REPLAY_FORBIDDEN');
 check(proof.nativeNotStarted===true&&proof.staging?.length===8&&proof.config?.length===10&&
  nativeNotStarted(intent.expected,observed)&&observed.runtime.dashboard_pid===intent.expected.runtime.dashboard_pid&&
  observed.runtime.database_pid===intent.expected.runtime.database_pid,'KRM_HUNT_NATIVE_NOT_STARTED');
 const refs=[proof.runtime,...proof.anchors,...Object.values(proof.stages),...proof.staging.flatMap(s=>[s.backup,s.candidate])];
 for(const r of refs)check(r?.path&&sameHash(hash(r.path),r.sha256),'KRM_HUNT_NATIVE_EVIDENCE_CHANGED');
 for(const r of proof.config)check(sameHash(hash(at(ctx.root,r.path)),r.sha256),'KRM_HUNT_NATIVE_CONFIG_CHANGED');
 for(const [s,r] of Object.entries(proof.stages))check(sameHash(hash(at(ctx.txRoot,'stages/'+s+'.json')),r.sha256)&&
  sameHash(j.stages[s].sha256,r.sha256),'KRM_HUNT_NATIVE_STAGE_CHANGED');
 for(const r of proof.staging){const b=ctx.bundle.native.find(b=>b.path===r.path),e=intent.expected.files.find(e=>e.path===r.path);
  check(b&&e&&sameHash(r.backup.sha256,e.sha256)&&sameHash(r.candidate.sha256,b.sha256),'KRM_HUNT_NATIVE_STAGING_CHANGED');}
 const executor=read(at(ctx.txRoot,'executor.lock.json'));
 check(executor.pid===process.pid&&executor.transaction_id===ctx.transactionId,'KRM_HUNT_NATIVE_EXECUTOR');
 ctx.assertOwned();
 writeNew(claim,{schema_version:'krm-hunt-f32-native-one-shot-v1',authorization:p,
  proof:{path:path.resolve(proofFile),sha256:proofSha256},source_authority:authority,executor_claim:executor,
  original_intent:reference(ctx.root,inf),observed,max_attempts:1,claimed_at:now(),automatic_retry:false});
 return reference(ctx.root,claim);
}
export function claimHuntNativeAction(ctx,executor,action,authority,{pins=HUNT_NATIVE_RECOVERY}={}) {
 const p=pins,attempt=read(at(ctx.txRoot,p.claim_path));
 check(['stop','start'].includes(action)&&equal(attempt.authorization,p)&&attempt.max_attempts===1&&
  equal(attempt.executor_claim,executor)&&equal(attempt.source_authority,authority)&&
  sameHash(hash(at(ctx.txRoot,'stages/native.intent.json')),p.intent_sha256),'KRM_HUNT_NATIVE_ACTION_BINDING');
 const file=at(ctx.txRoot,'recovery/hunt-f32-native-'+action+'-claim.json');
 check(!fs.existsSync(file),'KRM_HUNT_NATIVE_ACTION_CONSUMED');
 if(action==='start')check(read(at(ctx.txRoot,'recovery/hunt-f32-native-stop-claim.json')).executor_token===executor.token,
  'KRM_HUNT_NATIVE_STOP_CLAIM_REQUIRED');
 writeNew(file,{action,attempt:reference(ctx.root,at(ctx.txRoot,p.claim_path)),executor_token:executor.token,claimed_at:now()});
}
export function claimG108ServiceNativeRecovery(ctx,observed,{pins=G108_SERVICE_NATIVE_RECOVERY}={}) {
  const p=pins,claim=at(ctx.txRoot,p.claim_path),journalFile=at(ctx.txRoot,'journal.json'),intentFile=at(ctx.txRoot,'stages/native.intent.json');
  check(!fs.existsSync(claim),'KRM_G108_SERVICE_NATIVE_RECOVERY_CONSUMED');
  const j=read(journalFile),intent=read(intentFile),failed=read(at(ctx.txRoot,p.failure.path));
  check(ctx.transactionId===p.transaction_id&&ctx.lease?.lease_id===p.lease_id&&ctx.lease?.fencing_generation===p.fencing_generation&&
    sameHash(ctx.bundleHash,p.bundle_sha256)&&sameHash(hash(journalFile),p.journal_sha256)&&sameHash(hash(intentFile),p.intent_sha256)&&
    sameHash(hash(at(ctx.txRoot,p.failure.path)),p.failure.sha256)&&j.status==='READY'&&j.revision===p.journal_revision&&
    JSON.stringify(Object.keys(j.stages||{}))===JSON.stringify(p.completed)&&intent.stage==='native'&&
    intent.transaction_id===p.transaction_id&&sameHash(intent.bundle_sha256,p.bundle_sha256)&&
    failed.stage==='native'&&failed.error==='NATIVE_RUNTIME_STOP_FAILED'&&failed.transaction_id===p.transaction_id&&
    failed.lease_id===p.lease_id,'KRM_G108_SERVICE_NATIVE_RECOVERY_BINDING');
  check(!['stages/native.json','authority/native.json','authority/native-start-ownership.json','abort/intent.json']
    .some(f=>fs.existsSync(at(ctx.txRoot,f))),'KRM_G108_SERVICE_NATIVE_REPLAY_FORBIDDEN');
  ctx.assertOwned();
  writeNew(claim,{schema_version:'krm-g108-service-native-one-shot-claim-v1',authorization:p,observed,
    first_failure:'KRM_NATIVE_GATE_TIMEOUT before lifecycle',claimed_at:now(),pid:process.pid,automatic_retry:false});
  return reference(ctx.root,claim);
}
// PC_G111_ASSETS_ONE_SHOT_REISSUE_20261007: the first G111 assets attempt wrote
// its intent, then stopped in the pre-payload adoption check
// (KRM_ACCEPTED_BASELINE_NOT_BOUND, executor omitted the release contract).
// One reissue only, after proving no assets/web byte or completion evidence
// moved since the intent; a durable claim forbids any further attempt.
export const G111_ASSETS_RECOVERY=Object.freeze({
  authorization_id:'PC_G111_ASSETS_ONE_SHOT_REISSUE_20261007',
  transaction_id:'G111_RAINBOW_WORLD_MAP_20261007_b0a7938',owner_task_id:'G8L-111',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:20,
  bundle_sha256:'5C6909780CCDD242E1A3EBAE15B5B14A719B2517A9208E737E322768F092D2E2',
  journal_sha256:'56DA638536CF3B69EFE6F3AF199B63FD3EBFA9AE114CECCB095863080E40AB0E',journal_revision:8,
  completed:Object.freeze(['sql-0','sql-1','sql-2','sql-3','sql-4','config','native']),
  intent_sha256:'6399072A0983F4AB2B9B5EECD1CCA07C0F3679D1FF0C040E3056872C55877C14',
  failure:Object.freeze({path:'failures/2026-10-06T22-41-10.858Z-a141b24e-44ed-43ce-b0cb-a3ba569439cb.json',
    sha256:'FD2341E67DFA033FD43EEA098D32499DAF4001167C3A2286BF4F9B530159E46D',error:'KRM_ACCEPTED_BASELINE_NOT_BOUND'}),
  claim_path:'recovery/g111-assets-one-shot-claim.json'
});
export const isG111AssetsRecovery=(ctx,p=G111_ASSETS_RECOVERY)=>ctx.transactionId===p.transaction_id;
export function claimG111AssetsRecovery(ctx,observed,{pins=G111_ASSETS_RECOVERY}={}) {
  const p=pins,claim=at(ctx.txRoot,p.claim_path),journalFile=at(ctx.txRoot,'journal.json'),intentFile=at(ctx.txRoot,'stages/assets.intent.json');
  check(!fs.existsSync(claim),'KRM_G111_ASSETS_RECOVERY_CONSUMED');
  const j=read(journalFile),intent=read(intentFile),failed=read(at(ctx.txRoot,p.failure.path));
  check(ctx.transactionId===p.transaction_id&&ctx.lease?.lease_id===p.lease_id&&ctx.lease?.fencing_generation===p.fencing_generation&&
    ctx.lease?.owner_task_id===p.owner_task_id&&sameHash(ctx.bundleHash,p.bundle_sha256)&&
    sameHash(hash(journalFile),p.journal_sha256)&&sameHash(hash(intentFile),p.intent_sha256)&&
    sameHash(hash(at(ctx.txRoot,p.failure.path)),p.failure.sha256)&&j.status==='READY'&&j.revision===p.journal_revision&&
    JSON.stringify(Object.keys(j.stages||{}))===JSON.stringify(p.completed)&&intent.stage==='assets'&&
    intent.transaction_id===p.transaction_id&&sameHash(intent.bundle_sha256,p.bundle_sha256)&&
    failed.stage==='assets'&&failed.result==='STOP_RECOVER'&&failed.error===p.failure.error&&
    failed.transaction_id===p.transaction_id&&failed.lease_id===p.lease_id,'KRM_G111_ASSETS_RECOVERY_BINDING');
  check(!['stages/assets.json','stages/web.intent.json','stages/web.json','payload/assets','payload/web','abort/intent.json']
    .some(f=>fs.existsSync(at(ctx.txRoot,f))),'KRM_G111_ASSETS_REPLAY_FORBIDDEN');
  const now_=g111AssetsUnchanged(ctx,observed,intent);
  ctx.assertOwned();
  writeNew(claim,{schema_version:'krm-g111-assets-one-shot-claim-v1',authorization:p,observed:{assets:observed.assets.files,
    web_rows:observed.web.length,runtime:{pids:now_.pids,dashboard_pid:now_.dashboard_pid}},
    claimed_at:now(),pid:process.pid,automatic_retry:false});
  return intent;
}
function g111AssetsUnchanged(ctx,observed,intent) {
  const unchanged=(seen,rows)=>Array.isArray(seen)&&seen.length===rows.length&&rows.every((r,i)=>seen[i]?.path===r.path&&
    (r.preimage_sha256===null?seen[i].sha256===null:sameHash(seen[i].sha256,r.preimage_sha256)));
  check(unchanged(observed?.assets?.files,phaseRows(ctx.bundle,'assets'))&&unchanged(observed?.web,phaseRows(ctx.bundle,'web'))&&
    equal(observed.assets.files,intent.expected?.files),'KRM_G111_ASSETS_PREIMAGE_CHANGED');
  const was=intent.expected?.runtime,now_=observed.assets.runtime;
  check(was&&now_&&now_.dashboard_pid===was.dashboard_pid&&equal(now_.pids,was.pids),'KRM_G111_ASSETS_RUNTIME_CHANGED');
  return now_;
}
// PC_G111_ASSETS_SECOND_ONE_SHOT_REISSUE_20261007: the first reissue stopped at
// DASHBOARD_STOP (generic generation gate misread Unix-ms startedAt) with no
// file mutated. One more reissue only; the first attempt is preserved, renamed.
export const G111_ASSETS_RECOVERY_2=Object.freeze({
  authorization_id:'PC_G111_ASSETS_SECOND_ONE_SHOT_REISSUE_20261007',
  transaction_id:G111_ASSETS_RECOVERY.transaction_id,owner_task_id:'G8L-111',
  lease_id:G111_ASSETS_RECOVERY.lease_id,fencing_generation:20,bundle_sha256:G111_ASSETS_RECOVERY.bundle_sha256,
  journal_sha256:'56DA638536CF3B69EFE6F3AF199B63FD3EBFA9AE114CECCB095863080E40AB0E',journal_revision:8,
  completed:G111_ASSETS_RECOVERY.completed,intent_sha256:G111_ASSETS_RECOVERY.intent_sha256,
  failures:Object.freeze([G111_ASSETS_RECOVERY.failure,Object.freeze({path:'failures/2026-10-06T23-40-53.148Z-4ddbca20-3687-495e-91aa-9c49b7027549.json',
    sha256:'2046701473F1E92F082DAB63FF0D21CAFC0E56200C47D2CF5DD071BA40FA3237',error:'KRM_PAYLOAD_EXECUTOR_FAILED'})]),
  first_claim:Object.freeze({path:G111_ASSETS_RECOVERY.claim_path,sha256:'63B6CA0E75B97A169146D1EDFD91303C9B9EC123D6DE59D33B977083DBA2A596'}),
  payload_failure:Object.freeze({path:'payload/assets/failure-8de13751b445440686385545ea8826ed.json',
    sha256:'6B35887C55849F28841FE6D6E5EEF9A231EA73C89065C71E4E783AAC6D44CEAB',error:'DASHBOARD_STOP_GENERATION_CHANGED'}),
  payload_intent:Object.freeze({path:'payload/assets/deploy-intent.json',sha256:'91D66109D5B4F2DB6D05E7117E913B6BE909776953BFC28CB43BE8EBE2EB5BC1'}),
  staged:Object.freeze({path:'payload/assets/staged/public/ro/client/world-map/rainbow-world-map.png',
    sha256:'117E9F41A86F2F59B3626F7A27BA52334212BB2A8928F0CC6AA357EDE83A4F9F'}),
  preserved:'payload/assets.superseded-g111-1',
  claim_path:'recovery/g111-assets-second-one-shot-claim.json'
});
export function claimG111AssetsSecondRecovery(ctx,observed,{pins=G111_ASSETS_RECOVERY_2}={}) {
  const p=pins,claim=at(ctx.txRoot,p.claim_path),journalFile=at(ctx.txRoot,'journal.json'),intentFile=at(ctx.txRoot,'stages/assets.intent.json');
  check(!fs.existsSync(claim),'KRM_G111_ASSETS_SECOND_RECOVERY_CONSUMED');
  const bound=[[journalFile,p.journal_sha256],[intentFile,p.intent_sha256],...p.failures.map(f=>[at(ctx.txRoot,f.path),f.sha256]),
    [at(ctx.txRoot,p.first_claim.path),p.first_claim.sha256],[at(ctx.txRoot,p.payload_failure.path),p.payload_failure.sha256],
    [at(ctx.txRoot,p.payload_intent.path),p.payload_intent.sha256],[at(ctx.txRoot,p.staged.path),p.staged.sha256]];
  check(bound.every(([f,h])=>fs.existsSync(f)&&sameHash(hash(f),h)),'KRM_G111_ASSETS_SECOND_RECOVERY_BINDING');
  const j=read(journalFile),intent=read(intentFile),failed=p.failures.map(f=>read(at(ctx.txRoot,f.path))),pf=read(at(ctx.txRoot,p.payload_failure.path));
  check(ctx.transactionId===p.transaction_id&&ctx.lease?.lease_id===p.lease_id&&ctx.lease?.fencing_generation===p.fencing_generation&&
    ctx.lease?.owner_task_id===p.owner_task_id&&sameHash(ctx.bundleHash,p.bundle_sha256)&&j.status==='READY'&&j.revision===p.journal_revision&&
    JSON.stringify(Object.keys(j.stages||{}))===JSON.stringify(p.completed)&&intent.stage==='assets'&&
    failed.every((f,i)=>f.stage==='assets'&&f.result==='STOP_RECOVER'&&f.error===p.failures[i].error&&
      f.transaction_id===p.transaction_id&&f.lease_id===p.lease_id)&&
    pf.transaction_id===p.transaction_id&&pf.lease_id===p.lease_id&&pf.fencing_generation===p.fencing_generation&&
    pf.phase==='assets'&&pf.result==='FAILED'&&pf.failure_phase==='DASHBOARD_STOP'&&pf.error===p.payload_failure.error&&
    equal(pf.files_mutated,[])&&equal(pf.files_restored,[])&&equal(pf.runtime_before,pf.runtime_after),
    'KRM_G111_ASSETS_SECOND_RECOVERY_BINDING');
  check(!['stages/assets.json','stages/web.intent.json','stages/web.json','payload/web','abort/intent.json',
    'payload/assets/deploy-receipt.json',p.preserved].some(f=>fs.existsSync(at(ctx.txRoot,f))),'KRM_G111_ASSETS_REPLAY_FORBIDDEN');
  const now_=g111AssetsUnchanged(ctx,observed,intent);
  ctx.assertOwned();
  writeNew(claim,{schema_version:'krm-g111-assets-second-one-shot-claim-v1',authorization:p,observed:{assets:observed.assets.files,
    web_rows:observed.web.length,runtime:{pids:now_.pids,dashboard_pid:now_.dashboard_pid}},preserved:p.preserved,
    claimed_at:now(),pid:process.pid,automatic_retry:false});
  fs.renameSync(at(ctx.txRoot,'payload/assets'),at(ctx.txRoot,p.preserved));
  return intent;
}
// Dispatch: the first claim is single-use; once consumed only the bound second attempt remains.
export function claimG111AssetsReissue(ctx,observed) {
  return fs.existsSync(at(ctx.txRoot,G111_ASSETS_RECOVERY.claim_path))?claimG111AssetsSecondRecovery(ctx,observed):claimG111AssetsRecovery(ctx,observed);
}
export const G108_SERVICE_VISUAL_DEFERRAL=Object.freeze({
  authorization_id:'PC_G108_SERVICE_VISUAL_DEFERRED_SLEEP_20261007',
  transaction_id:'G108_SERVICE_INDEX_20261006_bfd4c1a',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',
  bundle_sha256:'5950449BE2C79E5DC3E03A04FFA5A375563EFC5BEA294F05F46B08CE7B670CC0',
  release:{web_sha:'78dc7ccb278d23ebb27a51db92ff004067c2804f',native_sha:'bfd4c1a161617e0f55f099e354928cd945bfd74a',asset_sha:'0014a0b2bccf72bfe2d66a2d1bd44d5dbc2907a6'},
  status:'HUMAN_VISUAL_PENDING',disposition:'DEFERRED_DURING_AUTHORIZED_SLEEP'
});
// PC_G111_VISUAL_FOLLOWUP_20261007: the user looked at G111 and reported issues
// that already existed at the G108 baseline. PC closes G111 as-is and moves the
// fixes to a follow-up release. The record keeps the human FAIL; it never
// becomes a human PASS and binds only this transaction, lease, fence and bundle.
export const G111_VISUAL_FOLLOWUP=Object.freeze({
  authorization_id:'PC_G111_VISUAL_FOLLOWUP_20261007',
  transaction_id:'G111_RAINBOW_WORLD_MAP_20261007_b0a7938',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:20,
  bundle_sha256:'5C6909780CCDD242E1A3EBAE15B5B14A719B2517A9208E737E322768F092D2E2',
  release:{web_sha:'b0a79383d0a5c63fba782ded703d35cde6064ef7',native_sha:'bfd4c1a161617e0f55f099e354928cd945bfd74a',asset_sha:'0c85ee3543c89a894aced7578d2d120d7bf33510'},
  user_report:'傳送有問題，還有些地圖名對不起來，請全面測試；測試期間可以取消冷卻；野外到野外也不能傳。',
  reported_on:'2026-10-07',
  classification:'BASELINE_EXISTING_ISSUES_WITH_FOLLOWUP_FIX_BATCH',
  status:'HUMAN_REPORTED_ISSUES_FOLLOWUP_RELEASE',disposition:'FOLLOWUP_RELEASE_G111B'
});
function g111VisualFollowup(a,proof){
  const d=G111_VISUAL_FOLLOWUP;
  check(a.transaction_id===d.transaction_id&&a.lease_id===d.lease_id&&sameHash(a.bundle_sha256,d.bundle_sha256)&&equal(a.release,d.release)&&
    equal(proof.authorization,d)&&proof.transaction_id===d.transaction_id&&proof.observed===true&&proof.pass===false&&
    proof.user_words===d.user_report&&proof.classification===d.classification&&proof.status===d.status&&proof.disposition===d.disposition,
    'KRM_G111_VISUAL_FOLLOWUP_NOT_AUTHORIZED');
  return d;
}
// One bounded PC disposition for the already-applied G111B transaction.
// This closes deployment bookkeeping, never gameplay or human acceptance.
export const G111B_TECHNICAL_CLOSURE=Object.freeze({
  authorization_id:'PC_G111B_TRUTHFUL_TECHNICAL_CLOSURE_20261007',
  transaction_id:'G111B_WORLD_MAP_FOLLOWUP_20261007_3316c7e3',
  owner_task_id:'G8L-111',lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:21,
  bundle_sha256:'A6A9CA06833050AE69AED8FD916657409E4908BED3AAF47ABDAD3728437488D9',
  release_digest:'2BA74EED5D46E64D6177EDA82649FF291C62A8B97E7A669D3B7D9C66A305A699',
  release:{web_sha:'3316c7e3a8008951dde24f7b269cc5d3c62c3f23',native_sha:'bfd4c1a161617e0f55f099e354928cd945bfd74a',asset_sha:'0c85ee3543c89a894aced7578d2d120d7bf33510'},
  disposition:'PARTIAL_UI_PASS_GAMEPLAY_OPEN'
});
export function assertG111BClosureBinding(a,live){
  const d=G111B_TECHNICAL_CLOSURE;
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])
    check(equal(a[key],d[key]),'KRM_G111B_CLOSURE_BINDING:'+key);
  check(equal(a.authorization,d),'KRM_G111B_CLOSURE_AUTHORIZATION');
  if(live)for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])
    check(equal(live[key],d[key]),'KRM_G111B_CLOSURE_LIVE_BINDING:'+key);
}
function verifyG111BTechnicalClosure(a,base,KRM){
  const d=G111B_TECHNICAL_CLOSURE;assertG111BClosureBinding(a);
  check(equal(identities(KRM),d.release),'KRM_G111B_CLOSURE_SOURCE');
  const p={};
  for(const key of ['functional','browser','user_visual','health']){
    const gate=a.gates?.[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    p[key]=verifyReference(base,gate.evidence);
    check(p[key].transaction_id===d.transaction_id&&equal(p[key].release,d.release)&&gate.pass===p[key].pass,
      'KRM_G111B_CLOSURE_EVIDENCE:'+key);
  }
  check(p.functional.pass===false&&p.functional.status==='GAMEPLAY_OPEN','KRM_G111B_GAMEPLAY_MUST_REMAIN_OPEN');
  const unresolved=p.functional.unresolved;
  const expected=[[150069,'FAIL','SUPPLY_REQUIRED'],[150075,'BLOCKED','HP1'],[150105,'OPEN','SUSTAINED_COMBAT_RECOVERY_UNVERIFIED']];
  check(Array.isArray(unresolved)&&unresolved.length===expected.length&&expected.every(([id,status,reason])=>
    unresolved.some(r=>r.character_id===id&&r.status===status&&r.reason===reason)),'KRM_G111B_UNRESOLVED_REQUIRED');
  const followup=p.functional.followup;
  check(followup?.owner==='G8L-108'&&followup.workline==='G112','KRM_G111B_FOLLOWUP_REQUIRED');
  // Inline facts travel with the immutable gate proof; no external mutable
  // evidence references are needed after the transaction releases its lease.
  for(const row of [...unresolved,followup])check(row.evidence?.data&&
    sameHash(krmDigest(JSON.stringify(row.evidence.data)),row.evidence.sha256),'KRM_G111B_FACTS_REQUIRED');
  const human=p.user_visual,history=human.history;
  check(human.pass===false&&human.observed===false&&human.status==='FRESH_HUMAN_NOT_OBSERVED'&&
    history?.observed===true&&history.pass===false&&history.transaction_id===G111_VISUAL_FOLLOWUP.transaction_id&&
    history.user_words===G111_VISUAL_FOLLOWUP.user_report,'KRM_G111B_HUMAN_TRUTH_REQUIRED');
  const browser=p.browser;
  check(browser.pass===true&&browser.scope==='MAP_LIST_TELEPORT_COOLDOWN_UI'&&browser.mode==='TEST_PLAYER_REAL_APP'&&
    browser.horizontal_overflow===false,'KRM_G111B_SCOPED_BROWSER_REQUIRED');
  for(const [viewport,width,height] of [['desktop',1440,1000],['mobile',390,844]]){
    const v=browser[viewport],ref=v?.screenshot;
    check(v?.pass===true&&v.width===width&&v.height===height&&ref?.path&&
      sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),
      'KRM_G111B_BROWSER_SCREENSHOT_REQUIRED');
  }
  const health=p.health;
  check(health.pass===true&&health.record?.exit===0&&health.record.phase==='health'&&
    health.record.result?.result==='HEALTH_PASS','KRM_G111B_HEALTH_REQUIRED');
  return {pass:false,technical_pass:true,product_pass:false,disposition:d.disposition,
    functional:{pass:false,status:'GAMEPLAY_OPEN',unresolved,followup},
    browser:{pass:true,scope:browser.scope},user_visual:{pass:false,observed:false,status:human.status,history},
    health:{pass:true},authorization_id:d.authorization_id};
}
export const G112_TECHNICAL_CLOSURE=Object.freeze({
  authorization_id:'PC_G112_TRUTHFUL_TECHNICAL_CLOSURE_CANDIDATE_20261007',
  transaction_id:'G112_HUB_SUPPLY_20261007_4259c5ff',
  owner_task_id:'G8L-112',lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:22,
  bundle_sha256:'51B6D9C3EBD3CAE9C28E6D90FEABD30FA1161A457AB585AA07BBCB1DE0786BF6',
  release_digest:'1778410E5572792C9947A6A1FDC5BEEF7D559790068D57DEA9ADC39B31DCDE51',
  release:{web_sha:'4259c5ff2e9ff3bdf026f1a26c2c4ad1cc0d11ea',native_sha:'244e22974690e55cdc531dd5cecb79b56abe8461',asset_sha:'0c85ee3543c89a894aced7578d2d120d7bf33510'},
  disposition:'TECHNICAL_ONLY_GAMEPLAY_BROWSER_OPEN'
});
export function assertG112ClosureBinding(a,live){
  const d=G112_TECHNICAL_CLOSURE;
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])
    check(equal(a[key],d[key]),'KRM_G112_CLOSURE_BINDING:'+key);
  check(equal(a.authorization,d),'KRM_G112_CLOSURE_AUTHORIZATION');
  if(live)for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])
    check(equal(live[key],d[key]),'KRM_G112_CLOSURE_LIVE_BINDING:'+key);
}
function verifyG112TechnicalClosure(a,base,KRM){
  const d=G112_TECHNICAL_CLOSURE;assertG112ClosureBinding(a);
  check(equal(identities(KRM),d.release),'KRM_G112_CLOSURE_SOURCE');
  const p={};
  for(const key of ['functional','browser','user_visual','health']){
    const gate=a.gates?.[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    p[key]=verifyReference(base,gate.evidence);
    check(p[key].transaction_id===d.transaction_id&&equal(p[key].release,d.release)&&gate.pass===p[key].pass,
      'KRM_G112_CLOSURE_EVIDENCE:'+key);
  }
  check(p.functional.pass===false&&p.functional.status==='GAMEPLAY_OPEN','KRM_G112_GAMEPLAY_MUST_REMAIN_OPEN');
  const unresolved=p.functional.unresolved;
  const expected=[[150069,'BLOCKED','SKILL_516_NOT_ADMITTED'],[150039,'BLOCKED','SUPPLY_RETURN_FUNDS_BLOCKED'],[150097,'BLOCKED','SKILL_52_NOT_ADMITTED'],[150098,'BLOCKED','SKILL_413_NOT_ADMITTED']];
  check(Array.isArray(unresolved)&&unresolved.length===expected.length&&expected.every(([id,status,reason])=>
    unresolved.some(r=>r.character_id===id&&r.status===status&&r.reason===reason)),'KRM_G112_UNRESOLVED_REQUIRED');
  const followup=p.functional.followup;
  check(followup?.owner==='G8L-112'&&followup.workline==='G112','KRM_G112_FOLLOWUP_REQUIRED');
  // Inline facts travel with the immutable gate proof; no external mutable
  // evidence references are needed after the transaction releases its lease.
  for(const row of [...unresolved,followup])check(row.evidence?.data&&
    sameHash(krmDigest(JSON.stringify(row.evidence.data)),row.evidence.sha256),'KRM_G112_FACTS_REQUIRED');
  const human=p.user_visual,history=human.history;
  check(human.pass===false&&human.observed===false&&human.status==='FRESH_HUMAN_NOT_OBSERVED'&&
    history?.observed===true&&history.pass===false&&history.transaction_id===G111_VISUAL_FOLLOWUP.transaction_id&&
    history.user_words===G111_VISUAL_FOLLOWUP.user_report,'KRM_G112_HUMAN_TRUTH_REQUIRED');
  const browser=p.browser;
  check(browser.pass===false&&browser.status==='BROWSER_ACCEPTANCE_INCOMPLETE'&&
    browser.full_player_e2e===false&&Array.isArray(browser.observed)&&Array.isArray(browser.unresolved)&&
    browser.unresolved.includes('G112_DESKTOP_MOBILE_FINAL_ACCEPTANCE'), 'KRM_G112_BROWSER_TRUTH_REQUIRED');
  check(p.functional.full_buy_return_resume===false&&p.functional.candidate_count===35,
    'KRM_G112_FUNCTIONAL_TRUTH_REQUIRED');
  const health=p.health;
  check(health.pass===true&&health.record?.exit===0&&health.record.phase==='health'&&
    health.record.result?.result==='HEALTH_PASS','KRM_G112_HEALTH_REQUIRED');
  return {pass:false,technical_pass:true,product_pass:false,disposition:d.disposition,
    functional:{pass:false,status:'GAMEPLAY_OPEN',unresolved,followup},
    browser:{pass:false,status:browser.status,observed:browser.observed,unresolved:browser.unresolved},user_visual:{pass:false,observed:false,status:human.status,history},
    health:{pass:true},authorization_id:d.authorization_id};
}
export const G106_TECHNICAL_CLOSURE=Object.freeze({
  authorization_id:'PC_G106_TECHNICAL_CLOSURE_PREP_20261007',
  transaction_id:'G106_PRESENTATION_20261007',owner_task_id:'G106_PRESENTATION_INTEGRATION_20261007',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:23,
  bundle_sha256:'3C7F008A9C98B15EB2B6E6DF688194DEE7A7AF072D7D0B530D17DEC625331209',
  release_digest:'62A92ECCC34C4BBBC8477A8BFAC9D148F817011B64E32C7CC2BF60812AB70CD8',
  release:{web_sha:'950a33d82db33016d8a7dfdcbd9f17223f67f589',native_sha:'244e22974690e55cdc531dd5cecb79b56abe8461',asset_sha:'1c69bd18783f377eba0f5d215179d08c823cf96c'},
  disposition:'G106_TECHNICAL_ONLY_PRESENTATION_PARTIAL'
});
export const G106_OPEN_ITEMS=Object.freeze([
  'G106_CARD_TRANSACTION','G106_CARD_IMMEDIATE_LOADING','G106_CARD_15_SECOND_REEL',
  'G106_JOB_CHANGE','G106_ACOUSTIC_GAIN','G106_HUMAN_VISUAL',
  'G112_GAMEPLAY','G112_BROWSER_FINAL_ACCEPTANCE','G112_HUMAN_VISUAL','G112_35_CHARACTERS',
  'G112_SKILL_516','G112_SKILL_52','G112_SKILL_413','G112_SUPPLY_FUNDS'
]);
export function assertG106ClosureBinding(a,live){
  const d=G106_TECHNICAL_CLOSURE;
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])
    check(equal(a[key],d[key]),'KRM_G106_CLOSURE_BINDING:'+key);
  check(equal(a.authorization,d),'KRM_G106_CLOSURE_AUTHORIZATION');
  if(live)for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])
    check(equal(live[key],d[key]),'KRM_G106_CLOSURE_LIVE_BINDING:'+key);
}
function verifyG106TechnicalClosure(a,base,KRM){
  const d=G106_TECHNICAL_CLOSURE;assertG106ClosureBinding(a);
  check(equal(identities(KRM),d.release),'KRM_G106_CLOSURE_SOURCE');
  check(a.pass===false&&a.product_pass===false,'KRM_G106_PRODUCT_MUST_REMAIN_OPEN');
  const p={};
  check(equal(Object.keys(a.gates||{}).sort(),['browser','functional','health','user_visual']),'KRM_G106_GATE_SET');
  for(const key of ['functional','browser','user_visual','health']){
    const gate=a.gates[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    p[key]=verifyReference(base,gate.evidence);
    for(const field of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'])
      check(equal(p[key][field],d[field]),'KRM_G106_CLOSURE_EVIDENCE:'+key+':'+field);
    check(gate.pass===p[key].pass,'KRM_G106_GATE_RESULT:'+key);
  }
  const functional=p.functional,expected=G106_OPEN_ITEMS.map(id=>({id,status:'OPEN'}));
  check(functional.pass===false&&functional.status==='GAMEPLAY_OPEN'&&functional.product_pass===false&&
    equal(functional.unresolved,expected),'KRM_G106_UNRESOLVED_REQUIRED');
  const human=p.user_visual;
  check(human.pass===false&&human.observed===false&&human.status==='NOT_OBSERVED','KRM_G106_HUMAN_TRUTH_REQUIRED');
  const browser=p.browser;
  check(browser.pass===false&&browser.status==='PARTIAL'&&browser.scope==='G106_PRESENTATION_CONTROLS'&&
    browser.full_player_e2e===false&&browser.mode==='TEST_PLAYER_REAL_APP'&&browser.account_id===2000163&&
    browser.character_id===150105&&browser.horizontal_overflow===false&&equal(browser.unresolved,expected),
    'KRM_G106_BROWSER_TRUTH_REQUIRED');
  check(browser.observations?.data&&sameHash(krmDigest(JSON.stringify(browser.observations.data)),browser.observations.sha256)&&
    browser.observations.data.mode==='TEST_PLAYER_REAL_APP'&&browser.observations.data.account_id===2000163&&
    browser.observations.data.char_id===150105,'KRM_G106_BROWSER_FACTS_REQUIRED');
  for(const [viewport,width,height] of [['desktop',1440,1000],['mobile',390,844]]){
    const v=browser[viewport],ref=v?.screenshot;
    check(v?.presentation_pass===true&&v.width===width&&v.height===height&&ref?.path&&
      sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),
      'KRM_G106_BROWSER_SCREENSHOT_REQUIRED');
  }
  const health=p.health;
  check(health.pass===true&&health.record?.exitCode===0&&health.record.stderr===''&&
    JSON.parse(health.record.stdout).result==='HEALTH_PASS'&&health.phase==='health',
    'KRM_G106_HEALTH_REQUIRED');
  return {pass:false,technical_pass:true,product_pass:false,disposition:d.disposition,
    functional:{pass:false,status:'GAMEPLAY_OPEN',unresolved:expected},
    browser:{pass:false,status:'PARTIAL',scope:browser.scope,full_player_e2e:false,
      desktop:{presentation_pass:true},mobile:{presentation_pass:true},unresolved:expected},
    user_visual:{pass:false,observed:false,status:'NOT_OBSERVED'},health:{pass:true},authorization_id:d.authorization_id};
}
export const G105_TECHNICAL_CLOSURE=Object.freeze({
  authorization_id:'PC_G105_TECHNICAL_CLOSURE_PREP_20261007',
  transaction_id:'G105_DROP_ZENY_20261007',owner_task_id:'G105_DROP_ZENY_INTEGRATION_20261007',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:24,
  bundle_sha256:'62476592D07FC81D95804CC9577F8A96B8DEB21CD85A189B9ECD7347900071C0',
  release_digest:'5B9BA5862161C200DD302EF0CE54A9FCE912E7BDED5D0606D556AB08095F89E4',
  release:{web_sha:'950a33d82db33016d8a7dfdcbd9f17223f67f589',native_sha:'e8345c4bb2c8347f4feb6b88bc86331943622e0a',asset_sha:'1c69bd18783f377eba0f5d215179d08c823cf96c'},
  disposition:'G105_TECHNICAL_ONLY_DROP_CREDIT_PARTIAL'
});
export const G105_OPEN_ITEMS=G106_OPEN_ITEMS;
export function assertG105ClosureBinding(a,live){
  const d=G105_TECHNICAL_CLOSURE;
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])
    check(equal(a[key],d[key]),'KRM_G105_CLOSURE_BINDING:'+key);
  check(equal(a.authorization,d),'KRM_G105_CLOSURE_AUTHORIZATION');
  if(live)for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])
    check(equal(live[key],d[key]),'KRM_G105_CLOSURE_LIVE_BINDING:'+key);
}
function verifyG105TechnicalClosure(a,base,KRM){
  const d=G105_TECHNICAL_CLOSURE;assertG105ClosureBinding(a);
  check(equal(identities(KRM),d.release),'KRM_G105_CLOSURE_SOURCE');
  check(a.pass===false&&a.product_pass===false,'KRM_G105_PRODUCT_MUST_REMAIN_OPEN');
  const p={};
  check(equal(Object.keys(a.gates||{}).sort(),['browser','functional','health','user_visual']),'KRM_G105_GATE_SET');
  for(const key of ['functional','browser','user_visual','health']){
    const gate=a.gates[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    p[key]=verifyReference(base,gate.evidence);
    for(const field of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'])
      check(equal(p[key][field],d[field]),'KRM_G105_CLOSURE_EVIDENCE:'+key+':'+field);
    check(gate.pass===p[key].pass,'KRM_G105_GATE_RESULT:'+key);
  }
  const functional=p.functional,expected=G105_OPEN_ITEMS.map(id=>({id,status:'OPEN'}));
  check(functional.pass===false&&functional.status==='GAMEPLAY_OPEN'&&functional.product_pass===false&&
    equal(functional.unresolved,expected),'KRM_G105_UNRESOLVED_REQUIRED');
  const data=functional.observations?.data;
  check(data&&sameHash(krmDigest(JSON.stringify(data)),functional.observations.sha256)&&
    data.account_id===2000163&&data.char_id===150105&&data.zeny_before===9685&&data.zeny_first===9703&&
    data.zeny_stopped===9882&&data.per_roll_receipt==='NOT_CAPTURED'&&data.ram_final_save==='UNPROVEN'&&
    data.stop_confirmed===true&&equal(data.kill_cursors,[887,893,896,902]),'KRM_G105_OBSERVATION_SCOPE');
  const human=p.user_visual;
  check(human.pass===false&&human.observed===false&&human.status==='NOT_OBSERVED','KRM_G105_HUMAN_TRUTH_REQUIRED');
  const browser=p.browser;
  check(browser.pass===false&&browser.status==='PARTIAL'&&browser.scope==='G105_ZENY_READBACK_ONLY'&&
    browser.full_player_e2e===false&&browser.mode==='TEST_PLAYER_REAL_APP'&&browser.account_id===2000163&&
    browser.character_id===150105&&equal(browser.unresolved,expected),
    'KRM_G105_BROWSER_TRUTH_REQUIRED');
  check(browser.observations?.data&&sameHash(krmDigest(JSON.stringify(browser.observations.data)),browser.observations.sha256)&&
    browser.observations.data.mode==='TEST_PLAYER_REAL_APP'&&browser.observations.data.account_id===2000163&&
    browser.observations.data.char_id===150105&&browser.observations.data.zeny===9882,'KRM_G105_BROWSER_FACTS_REQUIRED');
  for(const [viewport,width,height] of [['desktop',1440,1000],['mobile',390,844]]){
    const v=browser[viewport],ref=v?.screenshot;
    check(v?.presentation_pass===true&&v.width===width&&v.height===height&&ref?.path&&
      sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),
      'KRM_G105_BROWSER_SCREENSHOT_REQUIRED');
  }
  const health=p.health;
  check(health.pass===true&&health.record?.exitCode===0&&health.record.stderr===''&&
    JSON.parse(health.record.stdout).result==='HEALTH_PASS'&&health.phase==='health',
    'KRM_G105_HEALTH_REQUIRED');
  return {pass:false,technical_pass:true,product_pass:false,disposition:d.disposition,
    functional:{pass:false,status:'GAMEPLAY_OPEN',unresolved:expected},
    browser:{pass:false,status:'PARTIAL',scope:browser.scope,full_player_e2e:false,
      desktop:{presentation_pass:true},mobile:{presentation_pass:true},unresolved:expected},
    user_visual:{pass:false,observed:false,status:'NOT_OBSERVED'},health:{pass:true},authorization_id:d.authorization_id};
}
// HUNT_SETTINGS_V3 R1: technical-only closure. Native R1 compatibility and the
// settings page were observed with TEST_PLAYER; the human visual check, the
// settings save round trip, R2 behaviour and three visible UI defects stay open.
export const HUNT_TECHNICAL_CLOSURE=Object.freeze({
  authorization_id:'PC9_HUNT_R1_TRUTHFUL_CLOSURE_CONTINUE_20261008',
  transaction_id:'HUNT_SETTINGS_V3_20261007',owner_task_id:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:25,
  bundle_sha256:'9F5AEEA42A611A32156ACB95DDCC9B55DC4A8B2D47C0E03010DEAD7E0F1E14B3',
  release_digest:'9561DA41F6796B674E298A3744590BEBB212ABF6F3D0616B59B21728A36C5227',
  release:{web_sha:'0b5eedd68fc673effeadc2b19625efa951040c0c',native_sha:'c17e0af97d5818b06ebc8dfc63c14da68aab7fba',asset_sha:'1c69bd18783f377eba0f5d215179d08c823cf96c'},
  disposition:'HUNT_R1_TECHNICAL_ONLY_SETTINGS_PARTIAL'
});
export const HUNT_OPEN_ITEMS=Object.freeze([...G106_OPEN_ITEMS,'HUNT_HUMAN_VISUAL','HUNT_SETTINGS_SAVE_ROUNDTRIP',
  'HUNT_R2_SAFETY_BEHAVIOUR','HUNT_POTION_ICONS_BLANK','HUNT_MOBILE_PET_OVERLAP','HUNT_MONITOR_KILL_COUNT']);
export function assertHuntClosureBinding(a,live){
  const d=HUNT_TECHNICAL_CLOSURE;
  for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])
    check(equal(a[key],d[key]),'KRM_HUNT_CLOSURE_BINDING:'+key);
  check(equal(a.authorization,d),'KRM_HUNT_CLOSURE_AUTHORIZATION');
  if(live)for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])
    check(equal(live[key],d[key]),'KRM_HUNT_CLOSURE_LIVE_BINDING:'+key);
}
// Finalize relocates Browser screenshots; HUNT keeps its verified JPEG metadata
// and takes only the new path/hash from the relocation reference.
export function relocatedScreenshotReference(transactionId,screenshot,ref){
  return transactionId===HUNT_TECHNICAL_CLOSURE.transaction_id?{...screenshot,path:ref.path,sha256:ref.sha256}:ref;
}
function verifyHuntTechnicalClosure(a,base,KRM){
  const d=HUNT_TECHNICAL_CLOSURE;assertHuntClosureBinding(a);
  check(equal(identities(KRM),d.release),'KRM_HUNT_CLOSURE_SOURCE');
  check(a.pass===false&&a.product_pass===false,'KRM_HUNT_PRODUCT_MUST_REMAIN_OPEN');
  check(equal(Object.keys(a.gates||{}).sort(),['browser','functional','health','user_visual']),'KRM_HUNT_GATE_SET');
  const p={};
  for(const key of ['functional','browser','user_visual','health']){
    const gate=a.gates[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    p[key]=verifyReference(base,gate.evidence);
    for(const field of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'])
      check(equal(p[key][field],d[field]),'KRM_HUNT_CLOSURE_EVIDENCE:'+key+':'+field);
    check(gate.pass===p[key].pass,'KRM_HUNT_GATE_RESULT:'+key);
  }
  const expected=HUNT_OPEN_ITEMS.map(id=>({id,status:'OPEN'})),functional=p.functional;
  check(functional.pass===false&&functional.product_pass===false&&functional.status==='PARTIAL'&&
    functional.scope==='R1_NATIVE_COMPATIBILITY_FLAG_FALSE'&&equal(functional.unresolved,expected),'KRM_HUNT_UNRESOLVED_REQUIRED');
  const data=functional.observations?.data;
  check(data&&sameHash(krmDigest(JSON.stringify(data)),functional.observations.sha256)&&
    data.account_id===2000163&&data.char_id===150105&&data.start_farm?.status==='CONFIRMED'&&
    data.start_farm.payload_has_huntSafety===false&&data.stop_farm?.status==='CONFIRMED'&&data.kills>0&&
    data.settings_save_roundtrip==='NOT_TESTED','KRM_HUNT_OBSERVATION_SCOPE');
  const human=p.user_visual;
  check(human.pass===false&&human.observed===false&&human.status==='NOT_OBSERVED','KRM_HUNT_HUMAN_TRUTH_REQUIRED');
  const browser=p.browser;
  check(browser.pass===false&&browser.status==='PARTIAL'&&browser.full_player_e2e===false&&browser.mode==='TEST_PLAYER_REAL_APP'&&
    browser.account_id===2000163&&browser.character_id===150105&&browser.horizontal_overflow===false&&
    equal(browser.unresolved,expected)&&Array.isArray(browser.observed_issues)&&browser.observed_issues.length>=3,'KRM_HUNT_BROWSER_TRUTH_REQUIRED');
  for(const [viewport,width,height] of [['desktop',1440,1000],['mobile',390,844]]){
    const v=browser[viewport],ref=v?.screenshot;
    check(v?.presentation_pass===true&&v.width===width&&v.height===height&&ref?.path&&ref.format==='JPEG'&&
      Number.isInteger(ref.pixel_width)&&Number.isInteger(ref.pixel_height)&&
      sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),'KRM_HUNT_BROWSER_SCREENSHOT_REQUIRED');
  }
  const health=p.health;
  check(health.pass===true&&health.record?.exitCode===0&&health.record.stderr===''&&
    JSON.parse(health.record.stdout).result==='HEALTH_PASS'&&health.phase==='health','KRM_HUNT_HEALTH_REQUIRED');
  return {pass:false,technical_pass:true,product_pass:false,disposition:d.disposition,
    functional:{pass:false,status:'PARTIAL',scope:functional.scope,unresolved:expected},
    browser:{pass:false,status:'PARTIAL',full_player_e2e:false,desktop:{presentation_pass:true},mobile:{presentation_pass:true},unresolved:expected},
    user_visual:{pass:false,observed:false,status:'NOT_OBSERVED'},health:{pass:true},authorization_id:d.authorization_id};
}
// Exact data-only technical closure; no natural material drop or Browser proof is claimed.
export const REFINE_TECHNICAL_CLOSURE=Object.freeze({
 authorization_id:'PC9_G105_REFINE_TECHNICAL_CLOSURE_PREP_20261008',
 transaction_id:'G105_REFINE_DROP_RESTORE_20261008',owner_task_id:'G105_REFINE_DROP_RESTORE_20261008',
 lease_id:'90a7785d-c967-40e0-963e-249b3ec2a6b9',fencing_generation:26,
 bundle_sha256:'3fb70e216460773e3d14bc897ab592682a4489fc9c5c3df49204ce343a93abb7',
 release_digest:'F4966DC12051E8AB5DFECC9EB0E35AC1CC9B9DF6DA8B2DF6664A2362FE0CAACA',
 release:{web_sha:'0b5eedd68fc673effeadc2b19625efa951040c0c',native_sha:'c17e0af97d5818b06ebc8dfc63c14da68aab7fba',asset_sha:'1c69bd18783f377eba0f5d215179d08c823cf96c'},
 disposition:'G105_REFINE_TECHNICAL_ONLY_MATERIAL_DROP_UNPROVEN'
});
export const REFINE_OPEN_ITEMS=Object.freeze([...HUNT_OPEN_ITEMS,'MATERIAL_NATURAL_DROP','RECOVERY_BLOCKED_NO_LEGAL_ACTION']);
export function assertRefineClosureBinding(a,live){
 const d=REFINE_TECHNICAL_CLOSURE;
 for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release','disposition'])
  check(equal(a[key],d[key]),'KRM_REFINE_CLOSURE_BINDING:'+key);
 check(equal(a.authorization,d),'KRM_REFINE_CLOSURE_AUTHORIZATION');
 if(live)for(const key of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest'])
  check(key==='bundle_sha256'?sameHash(live[key],d[key]):equal(live[key],d[key]),'KRM_REFINE_CLOSURE_LIVE_BINDING:'+key);
}
function verifyRefineTechnicalClosure(a,base,KRM){
 const d=REFINE_TECHNICAL_CLOSURE;assertRefineClosureBinding(a);
 check(equal(identities(KRM),d.release),'KRM_REFINE_CLOSURE_SOURCE');
 check(a.pass===false&&a.product_pass===false,'KRM_REFINE_PRODUCT_MUST_REMAIN_OPEN');
 check(equal(Object.keys(a.gates||{}).sort(),['browser','functional','health','user_visual']),'KRM_REFINE_GATE_SET');
 const p={};
 for(const key of ['functional','browser','user_visual','health']){
  const gate=a.gates[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
  p[key]=verifyReference(base,gate.evidence);
  for(const field of ['transaction_id','owner_task_id','lease_id','fencing_generation','bundle_sha256','release_digest','release'])
   check(equal(p[key][field],d[field]),'KRM_REFINE_CLOSURE_EVIDENCE:'+key+':'+field);
  check(gate.pass===p[key].pass,'KRM_REFINE_GATE_RESULT:'+key);
 }
 const expected=REFINE_OPEN_ITEMS.map(id=>({id,status:'OPEN'})),f=p.functional,b=p.browser,h=p.user_visual;
 check(f.pass===false&&f.product_pass===false&&f.status==='GAMEPLAY_OPEN'&&equal(f.unresolved,expected),
  'KRM_REFINE_UNRESOLVED_REQUIRED');
 const data=f.observations?.data;
 check(data&&sameHash(krmDigest(JSON.stringify(data)),f.observations.sha256)&&
  data.account_id===2000163&&data.char_id===150105&&data.zeny_before===10001&&data.zeny_after===10005&&
  data.kills===2&&data.material_natural_drop==='UNPROVEN'&&data.recovery==='RECOVERY_BLOCKED_NO_LEGAL_ACTION'&&
  data.ram_final_save==='UNPROVEN'&&data.stop_confirmed===true&&data.per_roll_receipt==='NOT_CAPTURED'&&
  equal(data.materials,[{id:1010,before:2,after:2},{id:1011,before:0,after:0},{id:6223,before:0,after:0},{id:6224,before:0,after:0}]),
  'KRM_REFINE_OBSERVATION_SCOPE');
 check(b.pass===false&&b.observed===false&&b.status==='NOT_RUN'&&b.full_player_e2e===false&&equal(b.unresolved,expected)&&
  b.desktop===undefined&&b.mobile===undefined,'KRM_REFINE_BROWSER_TRUTH_REQUIRED');
 check(h.pass===false&&h.observed===false&&h.status==='NOT_OBSERVED','KRM_REFINE_HUMAN_TRUTH_REQUIRED');
 const health=p.health;
 check(health.pass===true&&health.record?.exitCode===0&&health.record.stderr===''&&
  JSON.parse(health.record.stdout).result==='HEALTH_PASS'&&health.phase==='health','KRM_REFINE_HEALTH_REQUIRED');
 return {pass:false,technical_pass:true,product_pass:false,disposition:d.disposition,
  functional:{pass:false,status:'GAMEPLAY_OPEN',unresolved:expected,material_natural_drop:'UNPROVEN',ram_final_save:'UNPROVEN'},
  browser:{pass:false,observed:false,status:'NOT_RUN',full_player_e2e:false,unresolved:expected},
  user_visual:{pass:false,observed:false,status:'NOT_OBSERVED'},health:{pass:true},authorization_id:d.authorization_id};
}
export function verifyAcceptanceGates(a,base,KRM){
  if(a.transaction_id===REFINE_TECHNICAL_CLOSURE.transaction_id||a.disposition===REFINE_TECHNICAL_CLOSURE.disposition)
    return verifyRefineTechnicalClosure(a,base,KRM);
  if(a.transaction_id===HUNT_TECHNICAL_CLOSURE.transaction_id||a.disposition===HUNT_TECHNICAL_CLOSURE.disposition)
    return verifyHuntTechnicalClosure(a,base,KRM);
  if(a.transaction_id===G105_TECHNICAL_CLOSURE.transaction_id||a.disposition===G105_TECHNICAL_CLOSURE.disposition)
    return verifyG105TechnicalClosure(a,base,KRM);
  if(a.transaction_id===G106_TECHNICAL_CLOSURE.transaction_id||a.disposition===G106_TECHNICAL_CLOSURE.disposition)
    return verifyG106TechnicalClosure(a,base,KRM);
  if(a.transaction_id===G112_TECHNICAL_CLOSURE.transaction_id||a.disposition===G112_TECHNICAL_CLOSURE.disposition)
    return verifyG112TechnicalClosure(a,base,KRM);
  if(a.transaction_id===G111B_TECHNICAL_CLOSURE.transaction_id||a.disposition===G111B_TECHNICAL_CLOSURE.disposition)
    return verifyG111BTechnicalClosure(a,base,KRM);
  const proofs={};
  for(const key of ['functional','browser','user_visual']){
    const gate=a.gates?.[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    const proof=verifyReference(base,gate.evidence);proofs[key]=proof;
    check(key!=='user_visual'||(proof.status!=='NOT_OBSERVED'&&proof.disposition!=='NOTIFICATION_ONLY')||
      gate.pass===false&&proof.pass===false,'KRM_VISUAL_NOTIFICATION_TRUTH');
    const deferred=key==='user_visual'&&gate.pass===false;
    check((deferred?proof.pass===false:gate.pass===true&&proof.pass===true)&&equal(proof.release,identities(KRM))&&
      (key==='user_visual'||proof.transaction_id===a.transaction_id),'KRM_ACCEPTANCE_EVIDENCE_INVALID:'+key);
    if(deferred){
      const notification=proof.status==='NOT_OBSERVED'&&proof.disposition==='NOTIFICATION_ONLY';
      const followup=!notification&&a.transaction_id===G111_VISUAL_FOLLOWUP.transaction_id;
      const d=notification?{status:'NOT_OBSERVED',disposition:'NOTIFICATION_ONLY'}:
        followup?g111VisualFollowup(a,proof):a.transaction_id===G108_SERVICE_VISUAL_DEFERRAL.transaction_id?G108_SERVICE_VISUAL_DEFERRAL:
        a.release?.web_sha===G108_JOB_WEB.web_sha?{...G108_VISUAL_DEFERRAL,
        release:{...G108_VISUAL_DEFERRAL.release,web_sha:G108_JOB_WEB.web_sha}}:G108_VISUAL_DEFERRAL;
      check(notification?proof.transaction_id===a.transaction_id&&proof.observed===false:
        followup||a.transaction_id===d.transaction_id&&a.lease_id===d.lease_id&&sameHash(a.bundle_sha256,d.bundle_sha256)&&equal(a.release,d.release)&&
        equal(proof.authorization,d)&&proof.transaction_id===d.transaction_id&&proof.observed===false&&proof.status===d.status&&proof.disposition===d.disposition,
        notification?'KRM_VISUAL_NOTIFICATION_INVALID':'KRM_G108_VISUAL_DEFERRAL_NOT_AUTHORIZED');
      const browser=proofs.browser;
      check(browser.mode==='TEST_PLAYER_REAL_APP'&&browser.desktop?.pass===true&&browser.mobile?.pass===true&&
        browser.desktop.width===1440&&browser.desktop.height===1000&&browser.mobile.width===390&&browser.mobile.height===844&&
        browser.horizontal_overflow===false,'KRM_G108_REAL_BROWSER_REQUIRED');
      for(const viewport of ['desktop','mobile']){
        const ref=browser[viewport].screenshot;
        check(ref?.path&&sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),'KRM_G108_BROWSER_SCREENSHOT_REQUIRED');
      }
      return {pass:true,technical_pass:true,user_visual:{pass:false,observed:followup,status:d.status,disposition:d.disposition,
        ...(d.authorization_id?{authorization_id:d.authorization_id}:{})}};
    }
  }
  return {pass:true};
}
