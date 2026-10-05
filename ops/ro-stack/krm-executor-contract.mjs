import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { KRM,krmDigest,krmAdditiveSqlRetention,KRM_RETIRABLE_LOGIN_BACKGROUND as LOGIN_BACKGROUND } from './krm-release-identity.mjs';
import { assertRecoveryLive } from './krm-runtime-recovery.mjs';

import {verifyAbortedLineage} from './krm-abort-lineage.mjs';
import {verifyFailedClosureTerminal as verifyS16FailedClosureTerminal,verifyFailedClosurePacket as verifyS16FailedClosurePacket,consumedFailureCount} from './krm-g95-failed-closure.mjs';
import {G95,assertG95WebOnlyScope} from './krm-web-only-admission.mjs';
import {assertReleaseScope,releaseProfile,validateReleaseData} from './krm-release-data.mjs';
import {webRuntimeSourceClass} from './web-runtime-source-policy.mjs';

const historicalKrm=KRM;
export const STATE = '.local/ro-stack/production-deployment-state.json';
export const STAGES = ['sql-0','sql-1','sql-2','native','assets','web'];
// A FINALIZED predecessor has released its shared lease and pending files.
// Its lease identity is the journal's lease, bound to the three sealed
// terminal receipts. Any other terminal shape fails closed.
export const TERMINAL_KEYS = ['final_receipt','closed','lease_released'];
export function predecessorLease(p,dir) {
  if(!p.terminal)return verifyReference(dir,p.lease);
  check(p.lease===null && p.pending===null && TERMINAL_KEYS.every(k=>p.terminal[k]?.path && p.terminal[k]?.sha256),
    'KRM_TERMINAL_PREDECESSOR_INVALID');
  const j=verifyReference(dir,p.journal),[fr,cl,rel]=TERMINAL_KEYS.map(k=>verifyReference(dir,p.terminal[k])),l=j.lease;
  const same=x=>x.transaction_id===p.transaction_id && x.lease_id===l?.lease_id &&
    x.fencing_generation===l?.fencing_generation && sameHash(x.bundle_sha256,p.bundle_sha256);
  check(j.status==='FINALIZED' && j.transaction_id===p.transaction_id && j.owner_task_id===KRM.owner &&
    sameHash(j.bundle_sha256,p.bundle_sha256) && l?.status==='ACTIVE' && l.transaction_id===p.transaction_id &&
    l.owner_task_id===KRM.owner && sameHash(l.bundle_sha256,p.bundle_sha256) &&
    fr.result==='PROMOTED' && same(fr) && same(cl) && same(rel) &&
    sameHash(j.final_receipt?.sha256,p.terminal.final_receipt.sha256) &&
    sameHash(cl.receipt?.sha256,p.terminal.final_receipt.sha256) &&
    sameHash(rel.terminal_receipt?.sha256,p.terminal.final_receipt.sha256),'KRM_TERMINAL_PREDECESSOR_INVALID');
  return l;
}
export const predecessorOriginalLease=(p,dir)=>p.terminal?(predecessorLease(p,dir),null):verifyReference(dir,p.lease);
export const predecessorJournalStatus=p=>p.terminal?'FINALIZED':'APPLIED';

// Composite predecessor (G8L-89): a FINALIZED KRM base followed by Web-only
// overlays that promoted without a KRM journal. Each overlay is admitted only
// from its own durable, hash-bound receipts; no journal is ever synthesized.
// Every overlay consumed one fencing generation, so the next successor fence
// continues after the last overlay rather than after the KRM base lease.
export const WEB_OVERLAY_SCHEMAS=Object.freeze(['web-only-login-final-v1','web-only-g95-final-v1','web-only-v2-final-v1']);
export const WEB_OVERLAY_KEYS=Object.freeze(['final_receipt','closed','lease_released','dashboard_receipt']);
export const webOverlays=p=>p?.web_overlays||[];
export const predecessorNextFence=(p,lease)=>(lease?.fencing_generation??0)+webOverlays(p).length+
  webOverlays(p).reduce((n,o)=>n+consumedFailureCount(o.consumed_failed_evidence||[]),0)+1;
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
export function verifyWebOverlayChain({spec,overlays,load,base,baseRelease,baseFence,baseFiles,closureOptions={}}) {
  const expected=spec?.web_overlays||[];
  check(Array.isArray(expected) && Array.isArray(overlays) && overlays.length>0 && overlays.length===expected.length,
    'KRM_WEB_OVERLAY_NOT_AUTHORIZED');
  const files=baseFiles.map(r=>({...r})),byPath=new Map(files.map(r=>[r.path,r])),seen=new Set([base]);
  const removed=new Set(),absent=[];
  let previous=base,fence=baseFence,last=null;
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
    let profile=G95,removedRows=[];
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
      const manifest=load(o.complete_manifest);
      (v2?assertReleaseScope:assertG95WebOnlyScope)(manifest,{owner:r.owner_task_id,product:{transaction_id:previous,fence:r.product_fence},current_fence:fence,
        native_sha:baseRelease.native_sha,asset_sha:baseRelease.asset_sha,baseline:files.filter(x=>!removed.has(x.path))});
      if(v2){
        const d=validateReleaseData(manifest.release_data);profile=releaseProfile(d);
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
      r.web_changed===true && r.native_changed===false && r.native_restart===false && r.assets_changed===false &&
      r.sql_changed===false && r.config_changed===false && /^[a-f0-9]{40}$/.test(r.web_git_sha||'') &&
      r.native_git_sha===baseRelease.native_sha && r.asset_git_sha===baseRelease.asset_sha &&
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
        check(profile.added.includes(row.path)&&row.source_class==='GIT_SOURCE'&&row.production_preimage==='ABSENT'&&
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
    // Live amendment: the last overlay's own Web files changed again after its
    // receipt, and named login backgrounds were removed. Only the contract may
    // declare it, each change must start from the exact chain bytes, and the
    // live canonical Git SHA identifies the source of the amended bytes.
    const amend=expected[i].live_amendment;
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
    }
    previous=tx;fence=r.fencing_generation;
    last={transaction_id:tx,web_sha:r.web_git_sha,fence,final_receipt:{path:dir+'final-receipt.json',sha256:o.final_receipt.sha256},
      ...(amend?{live_canonical_sha:amend.live_canonical_sha}:{})};
  }
  return {files:files.filter(r=>!removed.has(r.path)),last,absent,removed:[...removed]};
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
// Current durable deployment state must be exactly the last overlay on top of
// the KRM base identity, with no shared lease, pending successor or live journal.
export function assertCompositeState(root,state,{chain,baseRelease,self=null,scan=true,closureOptions={}}) {
  const l=chain.last;
  if(closureOptions.testMode)assertRoot(root,true);
  const marker=state.last_failed_transaction_closure;
  let controlFence=l.fence,failedClosure=null;
  if(marker!==undefined) {
    const tx=transactionPath(root,marker.transaction_id),j=read(at(tx,'journal.json'));
    const r=verifyS16FailedClosureTerminal(root,tx,j,closureOptions);
    const intent=read(at(tx,'failed-closure/intent.json'));
    check(r.product_predecessor===l.transaction_id && sameHash(r.proof?.product_receipt_sha256,l.final_receipt.sha256) &&
      equal(marker,intent.targets.state.last_failed_transaction_closure) && equal(state,intent.targets.state) &&
      equal(marker.receipt,j.failed_closure) && equal(marker.terminal_receipt,j.terminal_receipt) &&
      Number.isSafeInteger(r.fencing_generation) && r.fencing_generation===l.fence+(r.consumed_fence_count??1),
      'KRM_COMPOSITE_FAILED_FENCE_INVALID');
    controlFence=r.fencing_generation;failedClosure={transaction_id:j.transaction_id,
      receipt:j.failed_closure,terminal_receipt:j.terminal_receipt};
  }
  check(state.production_drift==='CLOSED' && state.deployment_lease==='RELEASED' && state.pending_krm_transaction===null &&
    state.deployment_disposition==='PROMOTED' && state.current_deploy_id===l.transaction_id &&
    state.last_deploy_receipt===l.final_receipt.path && sameHash(state.last_deploy_receipt_sha256,l.final_receipt.sha256) &&
    state.fencing_generation===controlFence && state.current_web_git_sha===l.web_sha &&
    state.current_native_git_sha===baseRelease.native_sha && state.current_asset_git_sha===baseRelease.asset_sha,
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
// Effective predecessor Web rows for any caller holding the sealed bundle.
export function effectivePredecessor(bundle,dir,oldBundle,lease,KRM=historicalKrm) {
  const p=bundle.predecessor;
  if(!webOverlays(p).length)return {files:oldBundle.files,chain:null};
  check(p.terminal && !p.aborted_lineage,'KRM_WEB_OVERLAY_REQUIRES_FINALIZED_BASE');
  const chain=verifyWebOverlayChain({spec:KRM.rollover?.predecessor,overlays:p.web_overlays,load:ref=>verifyReference(dir,ref),
    base:p.transaction_id,baseRelease:oldBundle.release,baseFence:lease.fencing_generation??0,baseFiles:oldBundle.files});
  return {files:chain.files,chain};
}
export const stagesFor = b => [...b.sql.map((_,i)=>'sql-'+i),...(b.predecessor?['config']:[]),'native','assets','web'];
export const adoptsStage = (b,s) => !!b.predecessor && (s.startsWith('sql-')
  ? Number(s.slice(4))<(b.sql_adoption_count??3) : s==='config'?b.config_mode==='ADOPT' && b.config_launcher_update===undefined:
    s==='native'?b.native_mode==='ADOPT':s==='assets'&&!b.asset_delta);
export const phaseRows = (b,s) => s==='native'?b.native:s==='config'?b.config:
  b.files.filter(r=>(s==='assets')===(r.source_class==='PRIVATE_ASSET_RELEASE') &&
    (s!=='assets' || !b.asset_delta || b.asset_delta.added.some(x=>x.path===r.path)) &&
    !(b.config||[]).some(c=>c.path.toLowerCase()===r.path.toLowerCase())).concat(s==='web'?(b.removed_files||[]):[]);
export const adoptedAssetRows = b => b.asset_delta?.adopted || b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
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
export function resolveEvidenceFile(root,ref) {
  if(!isEvidenceContext(root)) {
    if(ref?.source_path){evidenceAlias(root,ref.path);evidenceAlias(root,ref.source_path);}
    return at(root,ref.source_path||ref.path);
  }
  check(ref?.path && sameHash(ref.sha256,ref.sha256),'KRM_EVIDENCE_REFERENCE_INVALID');
  at(root.root,ref.path);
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
  const file=at(root.root,object.path);
  check(fs.existsSync(file) && fs.lstatSync(file).isFile() && fs.statSync(file).size===object.bytes &&
    sameHash(hash(file),object.sha256),'KRM_EVIDENCE_HASH_CHANGED');
  return file;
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
    const file=resolveEvidenceFile(root,row);
    check(fs.existsSync(file) && fs.lstatSync(file).isFile() && fs.statSync(file).size===row.bytes &&
      sameHash(hash(file),row.sha256),'KRM_EVIDENCE_HASH_CHANGED');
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
export function verifyReference(root,ref,{jsonCache}={}) {
  check(ref,'KRM_EVIDENCE_HASH_CHANGED');
  const file=resolveEvidenceFile(root,ref);
  check(sameHash(hash(file),ref.sha256),'KRM_EVIDENCE_HASH_CHANGED');
  const key=ref.sha256.toUpperCase();
  if(jsonCache?.has(key))return jsonCache.get(key);
  const value=read(file);if(jsonCache)jsonCache.set(key,value);return value;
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
  const file=resolveEvidenceFile(root,ref);
  check(fs.existsSync(file) && fs.lstatSync(file).isFile() && sameHash(hash(file),ref.sha256) &&
    (size===undefined || fs.statSync(file).size===size),'KRM_EVIDENCE_HASH_CHANGED');
  return null;
}
// Copied predecessor history: Hub payload bytes by hash, everything else as JSON.
export function verifyHistoryReference(root,ref,options) {
  const logical=ref?.original_path??ref?.path;
  if(OBJECT_ALIAS.test(logical||'') || BACKUP_ALIAS.test(logical||'') || PAYLOAD_ALIAS.test(logical||'')) {
    const file=resolveEvidenceFile(root,ref),object=OBJECT_ALIAS.exec(logical);
    check((!object || sameHash(object[1],ref.sha256)) && fs.existsSync(file) &&
      fs.lstatSync(file).isFile() && sameHash(hash(file),ref.sha256),'KRM_EVIDENCE_HASH_CHANGED');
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
export function assertRuntime(r) {
  check(r?.pass===true && ['login','char','map'].every(x=>r.counts?.[x]===1 && r.pids?.[x]>0) &&
    r.dashboard_pid>0 && r.database_pid>0 && r.openkore_runtime_count===0 &&
    r.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES','KRM_SINGLE_RUNTIME_REQUIRED');
  return r;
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
  const prefix='.local/ro-stack/krm-transactions/'+p.transaction_id+'/operational-recovery/';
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
    ['login','char','map'].every(n=>{
      const p=snapshot.processes[n],old=g.services[n],row=bundle.native.find(r=>r.path.endsWith('/'+n+'-server.exe'));
      return p.pid===old.pid && p.started_at===old.start_time &&
        path.resolve(p.executable_path||'').toLowerCase()===path.resolve(old.exe_path||'').toLowerCase() &&
        sameHash(old.exe_hash,row?.sha256) && sameHash(old.config_identity,bundle.config_identity_sha256);
    }),'KRM_ADOPTED_NATIVE_GENERATION_CHANGED');
  return snapshot;
}
export function verifyAdoption(bundle,base,stage,actual) {
  check((/^sql-[0-9]+$/.test(stage) && Number(stage.slice(4))<bundle.sql.length || ['assets','config','native'].includes(stage)) &&
    bundle.predecessor,'KRM_ADOPTION_IDENTITY_INVALID');
  check(stage!=='config' || bundle.config_launcher_update===undefined,'KRM_ADOPTED_CONFIG_CHANGED');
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
  let current=bundle,dir=base,reuse=actual,first,chainLease,youngerGeneration;
  while(true) {
    verifyAssetPartition(current);
    const p=current.predecessor;
    check(p && /^[A-Za-z0-9_-]+$/.test(p.transaction_id) && !visited.has(p.transaction_id),'KRM_ADOPTION_CHAIN_CYCLE_OR_INVALID');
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
    check(j.status===predecessorJournalStatus(p) && j.transaction_id===p.transaction_id && j.owner_task_id===KRM.owner &&
      sameHash(j.bundle_sha256,p.bundle_sha256) && equal(j.lease,lease) && lease.status==='ACTIVE' &&
      lease.transaction_id===p.transaction_id && lease.owner_task_id===KRM.owner && sameHash(lease.bundle_sha256,p.bundle_sha256) &&
      (!chainLease || lease.lease_id===chainLease),'KRM_ADOPTED_JOURNAL_INVALID');
    chainLease=lease.lease_id;
    if(youngerGeneration!==undefined)check(youngerGeneration===predecessorNextFence(p,controlLease),'KRM_ADOPTION_CHAIN_FENCE_INVALID');
    youngerGeneration=lease.fencing_generation??0;
    check(reuse?.reused_from?.transaction_id===p.transaction_id && sameHash(reuse.reused_from.bundle_sha256,p.bundle_sha256) &&
      equal(reuse.reused_from.receipt,j.stages[stage]),'KRM_ADOPTION_IDENTITY_INVALID');
    const r=evidence(current,dir,j.stages[stage]).value;
    check(r.result==='COMPLETE' && r.stage===stage && r.transaction_id===p.transaction_id && r.lease_id===lease.lease_id &&
      r.owner_task_id===KRM.owner && sameHash(r.bundle_sha256,p.bundle_sha256),'KRM_ADOPTED_STAGE_INVALID');
    const prior=evidence(current,dir,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',sha256:p.bundle_sha256});
    const oldBundle=prior.value;
    check(['krm-admitted-bundle-v1',BUNDLE_V2].includes(oldBundle.schema_version) &&
      oldBundle.owner_task_id===KRM.owner,'KRM_ADOPTED_BUNDLE_INVALID');
    if(oldBundle.schema_version===BUNDLE_V2)verifyPredecessorObjects(oldBundle,prior.base);
    verifyAssetPartition(oldBundle);
    check(!!r.actual?.reused_from===adoptsStage(oldBundle,stage),'KRM_ADOPTED_STAGE_MODE_INVALID');
    if(oldBundle.predecessor)check(Number.isSafeInteger(lease.fencing_generation) && lease.fencing_generation>0 &&
      r.fencing_generation===lease.fencing_generation && sameHash(r.config_identity_sha256,oldBundle.config_identity_sha256) &&
      sameHash(lease.config_identity_sha256,oldBundle.config_identity_sha256),'KRM_ADOPTED_STAGE_FENCE_INVALID');
    if(stage.startsWith('sql-')) {
      const i=Number(stage.slice(4));check(equal(oldBundle.sql[i],current.sql[i]),'KRM_ADOPTED_SQL_INVALID');
    } else if(stage==='config') {
      check(equal(current.config,oldBundle.config) && sameHash(current.config_identity_sha256,oldBundle.config_identity_sha256),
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
      if(stage==='sql-3')check(equal(r.actual.additive_sql_retention,krmAdditiveSqlRetention()) &&
        r.actual.before?.state==='BEFORE' && r.actual.automatic_destructive_sql===false,'KRM_SCHEMA_RETAINED_RECEIPT_REQUIRED');
    }
    else {
      const payload=evidence(current,dir,r.actual?.receipt).value,rows=phaseRows(oldBundle,stage);
      check(payload.result==='COMPLETE' && payload.phase===stage && payload.transaction_id===p.transaction_id &&
        payload.lease_id===lease.lease_id && payload.owner_task_id===KRM.owner && sameHash(payload.bundle_sha256,p.bundle_sha256) &&
        payload.files?.length===rows.length && new Set(payload.files.map(x=>x.path.toLowerCase())).size===rows.length &&
        rows.every(x=>payload.files.some(y=>y.path===x.path && (x.sha256===null?y.sha256===null:sameHash(x.sha256,y.sha256)))),'KRM_ADOPTED_PAYLOAD_INVALID');
      if(oldBundle.predecessor)check(payload.fencing_generation===lease.fencing_generation &&
        sameHash(payload.config_identity_sha256,oldBundle.config_identity_sha256),'KRM_ADOPTED_PAYLOAD_FENCE_INVALID');
      if(oldBundle.asset_delta) {
        check(r.actual.adoption,'KRM_ASSET_DELTA_ADOPTION_REQUIRED');
        current=oldBundle;dir=prior.base;reuse=r.actual.adoption;continue;
      }
    }
    return first;
  }
}
export function verifyKrmFinalReceipt(receipt,root,{currentBytes=true,contract=historicalKrm}={}) {
  const KRM=contract;
  check(receipt?.schema_version==='krm-deployment-receipt-v1' && receipt.result==='PROMOTED' &&
    equal(receipt.release,identities(KRM)) && receipt.live_acceptance_results?.pass===true,'KRM_TERMINAL_IDENTITY_INVALID');
  const bundle=verifyReference(root,receipt.bundle);
  const bundleRoot=path.dirname(at(root,receipt.bundle.path));
  const releaseFile=at(transactionPath(root,receipt.transaction_id),'release-data.json');
  if(fs.existsSync(releaseFile)||receipt.executor_schema){
    const d=validateReleaseData(read(releaseFile));
    check(receipt.executor_schema===d.executor.schema_version&&receipt.executor_sha===d.cutover?.executor_exact_sha&&
      receipt.release_manifest_schema===d.schema_version&&receipt.release_manifest_digest===d.digest&&
      receipt.product_version===d.cutover?.product_version&&receipt.owner_task_id===d.owner_task_id&&d.release_id===receipt.transaction_id&&
      receipt.receipt_identity?.EXECUTOR_SCHEMA===d.executor.schema_version&&receipt.receipt_identity.EXECUTOR_SHA===d.cutover?.executor_exact_sha&&
      receipt.receipt_identity.MANIFEST_SCHEMA===d.schema_version&&receipt.receipt_identity.MANIFEST_DIGEST===d.digest,'V2_TERMINAL_RELEASE_IDENTITY');
  }
  check(['krm-admitted-bundle-v1',BUNDLE_V2].includes(bundle.schema_version) &&
    equal(bundle.release,receipt.release),'KRM_TERMINAL_BUNDLE_INVALID');
  if(bundle.schema_version===BUNDLE_V2)verifyPredecessorObjects(bundle,bundleRoot);
  if(bundle.native_mode==='ADOPT')check(!!receipt.runtime_generation,'KRM_TERMINAL_NATIVE_GENERATION_REQUIRED');
  if(receipt.runtime_generation) {
    const g=verifyReference(root,receipt.runtime_generation);
    const adopted=bundle.native_mode==='ADOPT',recovery=adopted?predecessorNativeRecovery(bundle,bundleRoot):null;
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
      h.fencing_generation===receipt.fencing_generation && h.fencing_generation===predecessorNextFence(bundle.predecessor,old) &&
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
    if(r.actual.reused_from)verifyAdoption(bundle,bundleRoot,stage,r.actual);
    else if(stage.startsWith('sql-')) {
      check(r.actual.state==='AFTER' && (bundle.test_mode ||
        sameHash(r.actual.evidence?.sha256,bundle.sql[Number(stage.slice(4))].sha256)),'KRM_TERMINAL_SQL_INVALID');
      if(stage==='sql-3')check(equal(r.actual.additive_sql_retention,krmAdditiveSqlRetention()) &&
        r.actual.before?.state==='BEFORE' && r.actual.automatic_destructive_sql===false,'KRM_SCHEMA_RETAINED_RECEIPT_REQUIRED');
    }
    else if(stage==='config')check(sameHash(r.actual.config_identity_sha256,bundle.config_identity_sha256) &&
      equal(r.actual.files,bundle.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
      'KRM_TERMINAL_CONFIG_INVALID');
    else if(stage==='assets'||stage==='web') {
      if(stage==='assets' && bundle.asset_delta)verifyAdoption(bundle,bundleRoot,stage,r.actual.adoption);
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
  check(equal(rollback.additive_sql_retention||null,krmAdditiveSqlRetention()),'KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
  check(rollback.automatic_destructive_sql===false && rollback.sql===KRM.rollback.sql,'KRM_TERMINAL_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages.filter(r=>r.sha256!==null),...rollback.web_preimages.filter(r=>r.sha256!==null),
    ...(rollback.config_preimages||[]).filter(r=>r.action==='RESTORE_PREIMAGE')])
    check(r.backup_path && sameHash(hash(at(root,r.backup_path)),r.sha256),'KRM_TERMINAL_BACKUP_CHANGED');
  const a=verifyReference(root,receipt.acceptance),base=path.dirname(at(root,receipt.acceptance.path));
  check(a.schema_version==='krm-acceptance-v1' && a.transaction_id===receipt.transaction_id && a.lease_id===receipt.lease_id &&
    sameHash(a.bundle_sha256,receipt.bundle.sha256) && equal(a.release,identities(KRM)),'KRM_TERMINAL_ACCEPTANCE_INVALID');
  const accepted=verifyAcceptanceGates(a,base,KRM);
  if(accepted.user_visual)check(equal(receipt.live_acceptance_results,accepted),'KRM_TERMINAL_ACCEPTANCE_RESULT_CHANGED');
  if(currentBytes) assertFiles(root,[...bundle.native,...bundle.files,...(bundle.removed_files||[]),...(bundle.config||[])]);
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
export function verifyAcceptanceGates(a,base,KRM){
  const proofs={};
  for(const key of ['functional','browser','user_visual']){
    const gate=a.gates?.[key];check(gate?.evidence?.path&&gate.evidence.sha256,'KRM_ACCEPTANCE_GATE_REQUIRED:'+key);
    const proof=verifyReference(base,gate.evidence);proofs[key]=proof;
    const deferred=key==='user_visual'&&gate.pass===false;
    check((deferred?proof.pass===false:gate.pass===true&&proof.pass===true)&&equal(proof.release,identities(KRM))&&
      (key==='user_visual'||proof.transaction_id===a.transaction_id),'KRM_ACCEPTANCE_EVIDENCE_INVALID:'+key);
    if(deferred){
      const d=G108_VISUAL_DEFERRAL;
      check(a.transaction_id===d.transaction_id&&a.lease_id===d.lease_id&&sameHash(a.bundle_sha256,d.bundle_sha256)&&equal(a.release,d.release)&&
        equal(proof.authorization,d)&&proof.transaction_id===d.transaction_id&&proof.observed===false&&proof.status===d.status&&proof.disposition===d.disposition,
        'KRM_G108_VISUAL_DEFERRAL_NOT_AUTHORIZED');
      const browser=proofs.browser;
      check(browser.mode==='TEST_PLAYER_REAL_APP'&&browser.desktop?.pass===true&&browser.mobile?.pass===true&&
        browser.desktop.width===1440&&browser.desktop.height===1000&&browser.mobile.width===390&&browser.mobile.height===844&&
        browser.horizontal_overflow===false,'KRM_G108_REAL_BROWSER_REQUIRED');
      for(const viewport of ['desktop','mobile']){
        const ref=browser[viewport].screenshot;
        check(ref?.path&&sameHash(hash(at(path.dirname(at(base,a.gates.browser.evidence.path)),ref.path)),ref.sha256),'KRM_G108_BROWSER_SCREENSHOT_REQUIRED');
      }
      return {pass:true,technical_pass:true,user_visual:{pass:false,observed:false,status:d.status,disposition:d.disposition,authorization_id:d.authorization_id}};
    }
  }
  return {pass:true};
}
