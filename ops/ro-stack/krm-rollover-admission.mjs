import {AUCTION_PINS,AUCTION_PROFILE,auctionProfile} from './krm-auction-build.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import { KRM,krmNativeConfigPaths,krmDigest,krmAdditiveSqlRetention,KRM_RETIRABLE_LOGIN_BACKGROUND,restoreKrmSealBinding } from './krm-release-identity.mjs';
import { STATE,stagesFor,phaseRows,at,read,hash,check,sameHash,equal,reference,verifyReference,assertFiles,verifyAdoption,
  verifySealedPayload,verifyHistoryReference,predecessorLease,predecessorOriginalLease,verifiedPredecessorNextFence,
  webOverlayReferences,verifyWebOverlayChain,assertCompositeState,WEB_OVERLAY_KEYS,adoptedConfigMatches,configPreimages,g108HubAmendment,
  G108_JOB_WEB,G108_HUB_CORRECTION,g108JobWebAmendment,verifiedPredecessorOwner } from './krm-executor-contract.mjs';
import {ACCEPTED_BASELINE_CLOSURE,verifyAcceptedBaseline,BUNDLE_V2,verifyPredecessorObjects,resolveEvidenceFile,evidenceAlias} from './krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING,krmNativeRollbackRows } from './krm-successor-contract.mjs';

import {inspectAbortedLineage} from './krm-abort-lineage.mjs';
import {dataHash,validateReleaseData,isPrivateAddition,validatePrivateAddition} from './krm-release-data.mjs';
import {verifyFailedClosureTerminal} from './krm-g95-failed-closure.mjs';
import {liveSkill516} from './krm-skill516-config.mjs';

const historicalKrm=KRM;
export const CURRENT_BASELINE_CLOSURE='CURRENT_BASELINE_V1';
// Preserve the final authority's existing projection and byte representation.
// Callers supply verified effective Web/asset rows, not the release's full inventory.
export function effectivePredecessorInventoryHash(files) {
  return dataHash(files.map(({path,sha256,source_class})=>({path,sha256,source_class}))
    .sort((a,b)=>a.path.localeCompare(b.path)));
}
// Same proof is consumed before sealing and from immutable sealed references.
// Product identity stays FINALIZED; the journal identifies the applied payload.
export function verifyAppliedForwardPredecessor({release,spec,bundle,journal,lease,pending,state,load}) {
  const {product:p,transaction:t}=release.predecessor,tx='.local/ro-stack/krm-transactions/'+t.transaction_id;
  check(t.status==='APPLIED' && spec?.terminal==='APPLIED' && spec.transaction_id===t.transaction_id &&
    spec.owner_task_id===release.owner_task_id && spec.lease_id===lease?.lease_id &&
    spec.journal_revision===t.revision && sameHash(spec.journal_sha256,t.receipt_sha256) &&
    !(spec.web_overlays||[]).length,'KRM_APPLIED_FORWARD_SPEC');
  check(journal.status==='APPLIED' && journal.transaction_id===t.transaction_id && journal.revision===t.revision &&
    sameHash(journal.bundle_sha256,spec.bundle_sha256) && journal.owner_task_id===release.owner_task_id &&
    equal(journal.lease,lease) && lease.status==='ACTIVE' && lease.transaction_id===t.transaction_id &&
    lease.owner_task_id===release.owner_task_id && lease.fencing_generation===t.fence &&
    sameHash(lease.bundle_sha256,spec.bundle_sha256) && bundle.owner_task_id===release.owner_task_id &&
    equal(bundle.release,spec.release),'KRM_APPLIED_FORWARD_JOURNAL');
  check(pending.transaction_id===t.transaction_id && pending.owner_task_id===lease.owner_task_id &&
    pending.lease_id===lease.lease_id && pending.fencing_generation===t.fence &&
    sameHash(pending.bundle_sha256,spec.bundle_sha256) && equal(pending.release,bundle.release) &&
    state.production_drift==='OPEN' && state.deployment_lease==='ACTIVE' && state.drift_reason==='KRM_SUCCESSOR_PENDING' &&
    state.pending_krm_transaction===t.transaction_id && state.fencing_generation===t.fence &&
    state.current_deploy_id===p.deploy_id && sameHash(state.last_deploy_receipt_sha256,p.receipt_sha256) &&
    state.current_native_git_sha===p.native_sha && state.current_asset_git_sha===p.asset_sha,
    'KRM_APPLIED_FORWARD_STATE');
  check(bundle.producer_binding?.release?.path==='producer-release.json','KRM_APPLIED_FORWARD_BINDING_REQUIRED');
  const prior=validateReleaseData(load({...bundle.producer_binding.release,path:tx+'/bundle/producer-release.json'}));
  check(prior.release_id===t.transaction_id && prior.owner_task_id===release.owner_task_id &&
    equal(prior.predecessor.product,p) && equal(bundle.release,{web_sha:prior.sources.web.sha,
      native_sha:prior.sources.native.sha,asset_sha:prior.sources.assets.sha}), 'KRM_APPLIED_FORWARD_PRODUCT');
  const finalPath='.local/ro-stack/krm-transactions/'+p.deploy_id+'/final-receipt.json';
  check(state.last_deploy_receipt===finalPath,'KRM_APPLIED_FORWARD_PRODUCT_RECEIPT');
  const final=load({path:finalPath,sha256:p.receipt_sha256});
  check(final.result==='PROMOTED' && final.transaction_id===p.deploy_id && (final.fencing_generation??0)===p.fence,
    'KRM_APPLIED_FORWARD_PRODUCT_RECEIPT');
  if(prior.database.old_code_compatible===false)check(release.database.old_code_compatible===false &&
    equal(release.database.post_start_recovery,prior.database.post_start_recovery), 'KRM_APPLIED_FORWARD_DATA_POLICY');
  for(const s of stagesFor(bundle)){
    const ref=journal.stages?.[s];
    check(ref?.path===tx+'/stages/'+s+'.json','KRM_APPLIED_FORWARD_STAGE_REQUIRED:'+s);
    const r=load(ref);
    check(r.result==='COMPLETE' && r.stage===s && r.transaction_id===t.transaction_id &&
      r.owner_task_id===lease.owner_task_id && r.lease_id===lease.lease_id && r.fencing_generation===t.fence &&
      sameHash(r.bundle_sha256,spec.bundle_sha256) && sameHash(r.config_identity_sha256,bundle.config_identity_sha256),
      'KRM_APPLIED_FORWARD_STAGE_CHANGED:'+s);
  }
  return {product_inventory_sha256:p.inventory_sha256,product_receipt:{path:finalPath,sha256:p.receipt_sha256}};
}
export function krmRetirementRows(manifest,previous) {
  const removed=manifest.removed_files||[],next=new Set(manifest.files.map(r=>r.path.toLowerCase()));
  check(new Set(removed.map(r=>r.path.toLowerCase())).size===removed.length,'KRM_REMOVAL_DUPLICATE');
  return removed.map(r=>{const old=previous.filter(x=>x.path===r.path);
    check(r.operation==='DELETE'&&r.after_sha256===null&&!next.has(r.path.toLowerCase())&&old.length===1&&
      old[0].source_class==='PRIVATE_ASSET_RELEASE'&&sameHash(old[0].sha256,r.before_sha256),'KRM_REMOVAL_PREDECESSOR_UNBOUND');
    return {path:r.path,sha256:null,preimage_sha256:r.before_sha256,source_class:old[0].source_class};});
}
const serviceAssets=[
  'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp',
  'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4'];
export function inspectRolloverAssetDelta(previous,next,KRM=historicalKrm) {
  const old=previous.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE'),current=next.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE');
  const byPath=new Map(current.map(x=>[x.path,x]));
  check(new Set(current.map(x=>x.path.toLowerCase())).size===current.length &&
    new Set(old.map(x=>x.path.toLowerCase())).size===old.length,'KRM_ASSET_DELTA_DUPLICATE');
  check(old.every(x=>sameHash(byPath.get(x.path)?.sha256,x.sha256)),'KRM_ROLLOVER_ASSET_IDENTITY_CHANGED');
  const oldPaths=new Set(old.map(x=>x.path)),added=current.filter(x=>!oldPaths.has(x.path));
  if(!added.length)return null;
  // The contract names the exact additions of this rollover; anything else fails closed.
  const allowed=KRM.rollover?.asset_additions??serviceAssets;
  check(Array.isArray(allowed) && new Set(allowed).size===allowed.length &&
    added.length===allowed.length && added.every(x=>allowed.includes(x.path) &&
    KRM.assets.additional_paths.some(y=>y.relative_path===x.path && sameHash(y.sha256,x.sha256)) &&
    (Object.hasOwn(x,'preimage_sha256')?x.preimage_sha256===null:x.production_preimage==='ABSENT')),
    'KRM_ASSET_DELTA_NOT_ADMITTED');
  const identity=xs=>xs.map(({path,sha256})=>({path,sha256:sha256.toLowerCase()})).sort((a,b)=>a.path.localeCompare(b.path));
  return {schema_version:'krm-asset-delta-v1',adopted:identity(old),added:identity(added)};
}

export function verifyKrmCompositeAssetExtension(previous,next,KRM=historicalKrm,removed=[],effectivePrevious) {
  check(Array.isArray(previous?.assets) && Array.isArray(next?.assets),'KRM_COMPOSITE_MANIFEST_REQUIRED');
  // Offline callers supply the effective rows only after verifying the sealed
  // overlay chain. A historical retirement is not a new release DELETE.
  if(effectivePrevious) {
    const current=new Set(effectivePrevious.map(r=>r.path)),declared=new Set(removed.map(r=>r.path));
    const inherited=previous.assets.filter(r=>!current.has(r.relative_path)&&!declared.has(r.relative_path));
    check(inherited.every(r=>KRM_RETIRABLE_LOGIN_BACKGROUND.test(r.relative_path)),
      'KRM_COMPOSITE_RETIREMENT_UNAUTHORIZED');
    removed=[...removed,...inherited.map(r=>({path:r.relative_path,before_sha256:r.sha256}))];
  }
  const retired=new Set(removed.map(x=>x.path)),prior=previous.assets.filter(x=>!retired.has(x.relative_path));
  for(const r of removed){const old=previous.assets.find(x=>x.relative_path===r.path),nextRow=next.assets.find(x=>x.relative_path===r.path);
    check(old&&sameHash(old.sha256,r.before_sha256)&&(!nextRow||equal(old,nextRow)),'KRM_COMPOSITE_RETIREMENT_CHANGED');}
  const rows=next.assets.filter(x=>!retired.has(x.relative_path)),byPath=new Map(rows.map(x=>[x.relative_path,x]));
  check(new Set(next.assets.map(x=>x.relative_path.toLowerCase())).size===next.assets.length &&
    new Set(previous.assets.map(x=>x.relative_path.toLowerCase())).size===previous.assets.length,'KRM_ASSET_DELTA_DUPLICATE');
  check(prior.every(x=>equal(x,byPath.get(x.relative_path))),'KRM_COMPOSITE_METADATA_CHANGED');
  const asFiles=assets=>assets.map(x=>({path:x.relative_path,sha256:x.sha256,source_class:'PRIVATE_ASSET_RELEASE',preimage_sha256:null}));
  const delta=inspectRolloverAssetDelta(asFiles(prior),asFiles(rows),KRM);
  check(delta && rows.length===prior.length+delta.added.length,'KRM_COMPOSITE_ADDITIONS_REQUIRED');
  for(const row of rows.filter(x=>delta.added.some(y=>y.path===x.relative_path))) {
    const pinned=KRM.assets.additional_paths.find(x=>x.relative_path===row.relative_path);
    check(Number.isSafeInteger(row.size) && row.size>0 && row.size===pinned.size,'KRM_COMPOSITE_ADDITION_SIZE_CHANGED');
  }
  return delta;
}

// The sealed Hub manifest is governance JSON and is parsed and validated. The
// listed payload files are opaque bytes and are bound by path, hash and size.
// Only called immediately after this exact ref passed its byte/semantic guard.
// Rebase the verified identity without a second same-boundary file hash.
function rebasedVerifiedReference(root,base,ref) {
  const file=at(base,ref.path),relative=path.relative(root,file).replaceAll('\\','/');
  check(at(root,relative)===path.resolve(file),'KRM_REFERENCE_ESCAPE');
  return {path:relative,sha256:ref.sha256.toUpperCase()};
}
function inspectSealedHubPackage(root,base,hub) {
  const manifest=verifyReference(base,hub?.manifest),listed=Array.isArray(manifest?.files)?manifest.files:[];
  check(hub.schema_version==='krm-hub-package-seal-v1' && hub.manifest.path==='hub-package/manifest.json' &&
    manifest.mode==='ISOLATED_SOURCE_PACKAGE' && manifest.productionAdmission===false &&
    manifest.map===hubName && manifest.mapIndex===1990 && Array.isArray(hub.files) &&
    hub.files.length===listed.length && equal(listed.map(x=>x.path).sort(),[...HUB_FILES].sort()) &&
    listed.every((r,i)=>hub.files[i]?.path==='hub-package/'+r.path && sameHash(hub.files[i].sha256,r.sha256)),
    'KRM_PREDECESSOR_HUB_PACKAGE_INVALID');
  const refs=[rebasedVerifiedReference(root,base,hub.manifest)];
  hub.files.forEach((ref,i)=>{
    verifySealedPayload(base,ref,Number.isSafeInteger(listed[i].bytes)?listed[i].bytes:undefined);
    refs.push(rebasedVerifiedReference(root,base,ref));
  });
  return refs;
}

// Collect exact hash-bound references, including each nested copied history.
export function inspectAppliedRolloverHistory(root,b,j,lease,bundleHash,transactionId,
  {testMode=false,objectFormat=false,evidenceClosure=null,contract=KRM}={}) {
  check(evidenceClosure===null || evidenceClosure===CURRENT_BASELINE_CLOSURE || evidenceClosure===ACCEPTED_BASELINE_CLOSURE,'KRM_EVIDENCE_CLOSURE_INVALID');
  const bounded=evidenceClosure===ACCEPTED_BASELINE_CLOSURE;
  const currentOnly=bounded || evidenceClosure===CURRENT_BASELINE_CLOSURE;
  // Current baseline aliases share parsed JSON by content hash. Every distinct
  // file still passes its own path and byte-hash gate before this reuse.
  const historyOptions=currentOnly?{jsonCache:new Map()}:undefined;
  const tx='.local/ro-stack/krm-transactions/'+transactionId,base=at(root,tx+'/bundle'),history=[],values=new Map(),currentValues=new Set();
  const appliedContract=b.producer_binding?restoreKrmSealBinding(b,base,verifyReference).contract:contract;
  const owner=verifiedPredecessorOwner({transaction_id:transactionId,bundle_sha256:bundleHash},root,b);
  const context=!bounded && b.schema_version===BUNDLE_V2?verifyPredecessorObjects(b,base):null;
  const remember=(ref,value,current=false)=>{history.push(ref);if(value)values.set(ref.path,value);if(current)currentValues.add(ref.path);};
  const completeClosure=currentOnly || objectFormat || b.schema_version===BUNDLE_V2;
  if(bounded)verifyAcceptedBaseline({transaction_id:transactionId,bundle_sha256:bundleHash,
    journal:reference(root,at(root,tx+'/journal.json')),lease:null,pending:null,
    terminal:Object.fromEntries([['final_receipt','final-receipt.json'],['closed','closed.json'],['lease_released','lease-released.json']]
      .map(([k,file])=>[k,reference(root,at(root,tx+'/'+file))]))},root,b,contract);

  const hub=g108HubAmendment({root,txRoot:at(root,tx),transactionId,bundle:b,bundleHash,lease});
  const job=g108JobWebAmendment({root,txRoot:at(root,tx),transactionId,bundle:b,bundleHash,lease});
  if(job){
    for(const name of ['manifest.json','intent.json','payload-claim.json','result.json','payload/web/deploy-intent.json',
      'payload/web/deploy-receipt.json','payload/web/dashboard-start-ownership.json']){
      const ref=reference(root,at(root,tx+'/'+G108_JOB_WEB.directory+'/'+name));remember(ref,verifyReference(root,ref),true);
    }
  }
  if(hub){
    for(const name of ['intent.json','applied-journal.json','save-before.json','saved.json','stop-claim.json','start-claim.json',
      'file-0.json','file-1.json','native-start-ownership.json','generation.json','result.json',
      ...(hub.result.reconciliation?['reconciliation.json','failure.json']:[])]){
      const ref=reference(root,at(root,tx+'/recovery/g108-hub-config-v1/'+name));remember(ref,verifyReference(root,ref),true);
    }
    for(const kind of ['before','after'])for(const i of [0,1]){
      const ref=reference(root,at(root,tx+'/recovery/g108-hub-config-v1/'+kind+'/'+i));
      verifyHistoryReference(root,ref);history.push(ref);
    }
  }
  if(completeClosure && j.rollback)remember(j.rollback,verifyReference(root,j.rollback),true);
  for(const ref of [b.preflight,b.manifest,b.baseline,b.native_build,...Object.values(b.asset_component||{}),
    ...Object.values(b.producer_binding||{})].filter(Boolean)) {
    const value=verifyReference(base,ref);remember(rebasedVerifiedReference(root,base,ref),value,true);
  }
  if(b.hub_package)history.push(...inspectSealedHubPackage(root,base,b.hub_package));
  if(!bounded && b.predecessor)for(const ref of [b.predecessor.journal,b.predecessor.lease,b.predecessor.pending,b.predecessor.state,
    ...Object.values(b.predecessor.terminal||{}),...b.predecessor.history].filter(Boolean)) {
    const value=verifyHistoryReference(base,ref,historyOptions);remember(rebasedVerifiedReference(root,base,ref),value);
  }
  if(context)for(const alias of b.predecessor_evidence.aliases) {
    const file=resolveEvidenceFile(context,{path:alias.path,sha256:alias.sha256}),
      source_path=path.relative(root,file).replaceAll('\\','/'),
      ref={path:tx+'/bundle/predecessor-evidence/'+alias.path,sha256:alias.sha256,source_path},
      value=verifyHistoryReference(root,{...alias,source_path},historyOptions);
    remember(ref,value);
    // Shared state/lease/pending names are mutable. Their older snapshots keep
    // the owning bundle's logical base instead of colliding with this admission.
    if(![STATE,KRM_LEASE,KRM_PENDING].includes(alias.path))remember({...alias,source_path},value);
  }
  if(!bounded && b.predecessor && !context)for(const ref of [b.predecessor.journal,...b.predecessor.history]) {
    check(ref.original_path && sameHash(hash(at(root,ref.original_path)),ref.sha256),'KRM_PREDECESSOR_HISTORY_CHANGED');
    const original={path:ref.original_path,sha256:ref.sha256};history.push(original);
    const value=values.get(rebasedVerifiedReference(root,base,ref).path);if(value)values.set(original.path,value);
  }
  for(const s of stagesFor(b)) {
    const ref=j.stages[s],r=verifyReference(root,ref);history.push(ref);
    check(r.stage===s && r.result==='COMPLETE' && r.transaction_id===transactionId &&
      r.lease_id===lease.lease_id && r.owner_task_id===owner && sameHash(r.bundle_sha256,bundleHash),
      'KRM_PREDECESSOR_STAGE_INVALID:'+s);
    if(b.predecessor)check(r.fencing_generation===lease.fencing_generation &&
      sameHash(r.config_identity_sha256,b.config_identity_sha256),'KRM_PREDECESSOR_STAGE_FENCE_INVALID');
    if(!bounded && r.actual.reused_from)verifyAdoption(b,base,s,r.actual,appliedContract);
    if(s.startsWith('sql-')) {
      const i=Number(s.slice(4)),sql=b.sql[i];
      check(sql.path===contract.sql[i]?.path && (testMode || sameHash(sql.sha256,contract.sql[i].git_blob_sha256)),
        'KRM_PREDECESSOR_SQL_IDENTITY_CHANGED');
      if(!r.actual.reused_from)check(r.actual.state==='AFTER' && (testMode || sameHash(r.actual.evidence.sha256,sql.sha256)),
        'KRM_PREDECESSOR_SQL_IDENTITY_CHANGED');
    } else if(s==='config') {
      if(!r.actual.reused_from)check(sameHash(r.actual.config_identity_sha256,b.config_identity_sha256) &&
        equal(r.actual.files,b.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
        'KRM_PREDECESSOR_CONFIG_INVALID');
    } else if((s==='assets'||s==='web') && !r.actual.reused_from) {
      if(!bounded && s==='assets' && b.asset_delta)verifyAdoption(b,base,s,r.actual.adoption,appliedContract);
      const payload=verifyReference(root,r.actual.receipt);remember(r.actual.receipt,payload,true);
      if(currentOnly && payload.job_independence){
        const ownership=verifyReference(root,payload.job_independence);remember(payload.job_independence,ownership,true);
        // dashboard_state is the live mutable Dashboard file; executors check it fresh.
      }
      const rows=phaseRows(b,s);
      check(payload.result==='COMPLETE' && payload.phase===s && payload.transaction_id===transactionId &&
        payload.lease_id===lease.lease_id && payload.owner_task_id===owner && sameHash(payload.bundle_sha256,bundleHash) &&
        payload.files.length===rows.length && new Set(payload.files.map(x=>x.path.toLowerCase())).size===rows.length &&
        rows.every(x=>payload.files.some(y=>y.path===x.path && sameHash(y.sha256,x.sha256))),
        'KRM_PREDECESSOR_PAYLOAD_RECEIPT_INVALID');
      if(b.predecessor)check(payload.fencing_generation===lease.fencing_generation &&
        sameHash(payload.config_identity_sha256,b.config_identity_sha256),'KRM_PREDECESSOR_PAYLOAD_FENCE_INVALID');
      for(const x of payload.files.filter(x=>!bounded && x.preimage_sha256!==null))
        check(x.backup_path && sameHash(hash(at(root,x.backup_path)),x.preimage_sha256),'KRM_PREDECESSOR_PAYLOAD_BACKUP_CHANGED');
    }
  }
  const recoveryRoot=tx+'/operational-recovery/',attemptFile=at(root,recoveryRoot+'attempt.json');
  if(fs.existsSync(attemptFile)) {
    const resultFile=at(root,recoveryRoot+'result.json'),generationFile=at(root,recoveryRoot+'generation.json');
    check(fs.existsSync(resultFile) && fs.existsSync(generationFile) &&
      !fs.existsSync(at(root,recoveryRoot+'failure.json')),'KRM_PREDECESSOR_RECOVERY_UNRESOLVED');
    const attempt=reference(root,attemptFile),result=reference(root,resultFile),generation=reference(root,generationFile);
    const a=read(attemptFile),r=read(resultFile),g=read(generationFile);
    check(a.schema_version==='krm-operational-recovery-attempt-v1' &&
      r.schema_version==='krm-operational-recovery-result-v1' &&
      g.schema_version==='krm-runtime-generation-v1' &&
      [a,r,g].every(x=>x.transaction_id===transactionId && x.lease_id===lease.lease_id &&
        sameHash(x.bundle_sha256,bundleHash) && x.fencing_generation===lease.fencing_generation) &&
      a.journal_revision===j.revision && equal(a.stages,j.stages) && a.max_sequences===1 &&
      equal(r.attempt,attempt) && equal(r.generation,generation) &&
      g.runtime_generation_id===a.runtime_generation_id && r.runtime_generation_id===a.runtime_generation_id &&
      equal(g.original_native_stage,j.stages.native),'KRM_PREDECESSOR_RECOVERY_INVALID');
    history.push(attempt,result,generation);
  }
  if(!bounded && b.predecessor) {
    const completeFile=at(root,tx+'/handoff.complete.json'),complete=read(completeFile),intent=verifyReference(root,j.handoff);
    history.push(j.handoff,reference(root,completeFile));
    const priorLease=predecessorLease(b.predecessor,base);
    check(equal(complete.intent,j.handoff) && equal(intent.next.lease,lease) &&
      equal(intent.original.lease,predecessorOriginalLease(b.predecessor,base)) &&
      complete.transaction_id===transactionId && complete.lease_id===lease.lease_id && sameHash(complete.bundle_sha256,bundleHash) &&
      complete.fencing_generation===lease.fencing_generation && lease.fencing_generation===verifiedPredecessorNextFence(b,base,priorLease,appliedContract,{root,closureOptions:{testMode}}) &&
      sameHash(complete.config_identity_sha256,b.config_identity_sha256),'KRM_PREDECESSOR_HANDOFF_INVALID');
  }
  const failures=at(root,tx+'/failures');
  if(!bounded && fs.existsSync(failures))for(const name of fs.readdirSync(failures).sort()) {
    const file=at(failures,name);check(fs.lstatSync(file).isFile(),'KRM_FAILURE_HISTORY_INVALID');
    history.push(reference(root,file));
  }
  // Preserve the legacy v1 reference set and order for already sealed bundles.
  if(!completeClosure)return [...new Map(history.map(r=>[r.path,r])).values()];
  // The explicit current-baseline mode preserves hashed historical metadata,
  // current payloads and current rollback bytes. It does not fan out ancestral
  // payloads for every historical alias. Legacy full closure stays unchanged.
  const addBytes=(logical,sha,canonical=logical)=>{
    evidenceAlias(root,logical);evidenceAlias(root,canonical);
    let source=canonical;
    if(context && context.aliases.has(canonical)) {
      const file=resolveEvidenceFile(context,{path:canonical,sha256:sha});
      source=path.relative(root,file).replaceAll('\\','/');
    } else if(context)check(canonical.startsWith(tx+'/'),'KRM_OFFLINE_CLOSURE_NOT_SEALED');
    check(sameHash(hash(at(root,source)),sha),'KRM_OFFLINE_CLOSURE_HASH_CHANGED');
    history.push({path:logical,sha256:sha.toUpperCase(),...(source!==logical?{source_path:source}:{})});
  };
  const payloads=(bundle,logicalBase,canonicalBase=logicalBase)=>{
    for(const row of [...(bundle.native||[]),...(bundle.sql||[]),...(bundle.files||[]),...(bundle.config||[])])
      if(row.source)addBytes(logicalBase+'/'+row.source,row.sha256,canonicalBase+'/'+row.source);
  };
  // FINALIZED acceptance binds the current inventory and receipts. Its old
  // install payloads and rollback preimages are no longer recovery inputs.
  if(!bounded)payloads(b,tx+'/bundle');
  for(const [logical,value]of values) {
    const original=/(?:^|\/predecessor-evidence\/)(\.local\/ro-stack\/krm-transactions\/[A-Za-z0-9_-]+\/bundle\/bundle\.json)$/.exec(logical);
    if(original && ['krm-admitted-bundle-v1',BUNDLE_V2].includes(value.schema_version)) {
      verifiedPredecessorOwner({transaction_id:original[1].split('/')[3],bundle_sha256:
        history.find(r=>r.path===logical)?.sha256},root,value);
      if(!currentOnly)payloads(value,path.posix.dirname(logical),path.posix.dirname(original[1]));
    }
    if(!bounded && (!currentOnly || currentValues.has(logical)))for(const row of [...(value.native_preimages||[]),...(value.web_preimages||[]),
      ...(value.config_preimages||[]),...(value.files||[])])if(row.backup_path)
      addBytes(row.backup_path,row.preimage_sha256??row.sha256);
  }
  const unique=new Map(),folded=new Map();
  for(const ref of history) {
    const prior=folded.get(ref.path.toLowerCase());
    check(!prior || prior.path===ref.path && sameHash(prior.sha256,ref.sha256),'KRM_EVIDENCE_ALIAS_CONFLICT');
    if(!prior){unique.set(ref.path,ref);folded.set(ref.path.toLowerCase(),ref);}
  }
  return [...unique.values()];
}

// Admission reads the applied predecessor; it never closes, rewrites, or
// retrospectively accepts that failed deployment.
export function verifyPredecessorRollback(root,rollback,bundle) {
  check(rollback.automatic_destructive_sql===false&&rollback.sql===KRM.rollback.sql,'KRM_PREDECESSOR_ROLLBACK_INVALID');
  for(const r of rollback.native_preimages.filter(r=>r.sha256===null))check(
    r.action==='REMOVE_CREATED_PATH'&&!r.backup_path&&bundle.native.some(x=>x.path===r.path&&x.preimage_sha256===null),
    'KRM_PREDECESSOR_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages.filter(r=>r.sha256!==null),...rollback.web_preimages.filter(r=>r.sha256!==null),
    ...(rollback.config_preimages||[]).filter(r=>r.action==='RESTORE_PREIMAGE')])
    check(r.backup_path&&sameHash(hash(at(root,r.backup_path)),r.sha256),'KRM_PREDECESSOR_ROLLBACK_CHANGED');
  return true;
}
export function inspectRolloverPredecessor(root,manifest,contract=KRM,releaseData) {
  const KRM={...contract,owner:historicalKrm.owner};
  const spec=KRM.rollover?.predecessor;
  check(spec && /^[A-Za-z0-9_-]+$/.test(spec.transaction_id),'KRM_ROLLOVER_AUTHORITY_REQUIRED');
  const tx='.local/ro-stack/krm-transactions/'+spec.transaction_id;
  const journalFile=at(root,tx+'/journal.json'),j=read(journalFile);
  check(sameHash(hash(journalFile),spec.journal_sha256),'KRM_PREDECESSOR_JOURNAL_CHANGED');
  const bundleFile=at(root,tx+'/bundle/bundle.json');
  check(sameHash(hash(bundleFile),spec.bundle_sha256),'KRM_PREDECESSOR_BUNDLE_CHANGED');
  const b=read(bundleFile),base=path.dirname(bundleFile);
  KRM.owner=verifiedPredecessorOwner(spec,root,b);
  const job=g108JobWebAmendment({root,txRoot:at(root,tx),transactionId:spec.transaction_id,bundle:b,bundleHash:spec.bundle_sha256,lease:j.lease});
  const effectiveFiles=job?.files||b.files,effectiveRelease=job?{...b.release,web_sha:G108_JOB_WEB.web_sha}:b.release;
  const terminal=spec.terminal==='FINALIZED',evidenceClosure=KRM.rollover?.evidence_closure??null,
    bounded=evidenceClosure===ACCEPTED_BASELINE_CLOSURE;
  check(['APPLIED','FINALIZED'].includes(spec.terminal??'APPLIED'),'KRM_ROLLOVER_AUTHORITY_REQUIRED');
  const overlaySpec=spec.web_overlays||[];
  check(Array.isArray(overlaySpec) && (!overlaySpec.length || terminal),'KRM_WEB_OVERLAY_REQUIRES_FINALIZED_BASE');
  check(j.status===(terminal?'FINALIZED':'APPLIED') && j.revision===spec.journal_revision && j.transaction_id===spec.transaction_id &&
    j.owner_task_id===KRM.owner && sameHash(j.bundle_sha256,spec.bundle_sha256) &&
    equal(b.release,spec.release),'KRM_PREDECESSOR_NOT_APPLIED');
  const terminalFiles={final_receipt:'final-receipt.json',closed:'closed.json',lease_released:'lease-released.json'};
  if(!terminal)for(const p of Object.values(terminalFiles))
    check(!fs.existsSync(at(root,tx+'/'+p)),'KRM_PREDECESSOR_ALREADY_TERMINAL');
  let lease,pending,state,aborted=null,terminalRefs=null,overlays=null,chain=null;
  if(terminal) {
    // Successor after a FINALIZED predecessor: no shared lease or pending may
    // exist, and the promoted state must still be exactly that predecessor.
    check(!fs.existsSync(at(root,KRM_LEASE)) && !fs.existsSync(at(root,KRM_PENDING)),'KRM_TERMINAL_SHARED_LEASE_PRESENT');
    terminalRefs=Object.fromEntries(Object.entries(terminalFiles).map(([k,f])=>[k,reference(root,at(root,tx+'/'+f))]));
    check(sameHash(terminalRefs.final_receipt.sha256,spec.final_receipt_sha256),'KRM_TERMINAL_RECEIPT_CHANGED');
    lease=predecessorLease({transaction_id:spec.transaction_id,bundle_sha256:spec.bundle_sha256,lease:null,pending:null,
      journal:reference(root,journalFile),terminal:terminalRefs},root);
    state=read(at(root,STATE));
    const receipt=read(at(root,terminalRefs.final_receipt.path));
    check(lease.lease_id===spec.lease_id && equal(receipt.release,spec.release),'KRM_TERMINAL_PREDECESSOR_STATE_CHANGED');
    if(overlaySpec.length) {
      // Composite predecessor: the KRM base stays FINALIZED; Production now
      // carries its Web-only overlays, each proven by its own durable receipts.
      overlays=overlaySpec.map(o=>({...webOverlayReferences(root,o.transaction_id),
        ...(o.live_amendment?{live_amendment:o.live_amendment}:{})}));
      chain=verifyWebOverlayChain({spec,overlays,load:ref=>verifyReference(root,ref),base:spec.transaction_id,
        baseRelease:effectiveRelease,baseFence:lease.fencing_generation??0,baseFiles:effectiveFiles});
      assertCompositeState(root,state,{chain,baseRelease:effectiveRelease});
    } else check(
      state.production_drift==='CLOSED' && state.deployment_lease==='RELEASED' && state.pending_krm_transaction===null &&
      state.deployment_disposition==='PROMOTED' && state.current_deploy_id===spec.transaction_id &&
      state.last_deploy_receipt===terminalRefs.final_receipt.path &&
      sameHash(state.last_deploy_receipt_sha256,terminalRefs.final_receipt.sha256) &&
      state.fencing_generation===lease.fencing_generation &&
      state.current_web_git_sha===effectiveRelease.web_sha && state.current_native_git_sha===spec.release.native_sha &&
      state.current_asset_git_sha===spec.release.asset_sha,'KRM_TERMINAL_PREDECESSOR_STATE_CHANGED');
  } else {
    lease=read(at(root,KRM_LEASE));pending=read(at(root,KRM_PENDING));state=read(at(root,STATE));
    aborted=equal(lease,j.lease)?null:inspectAbortedLineage(root,{predecessor:spec,journal:j,bundle:b,lease,pending,state});
  }
  if(!aborted && !terminal)check(lease.status==='ACTIVE' && lease.lease_id===spec.lease_id && equal(lease,j.lease) &&
    lease.transaction_id===spec.transaction_id && lease.owner_task_id===KRM.owner &&
    sameHash(lease.bundle_sha256,spec.bundle_sha256) && pending.transaction_id===spec.transaction_id &&
    pending.lease_id===lease.lease_id && pending.owner_task_id===KRM.owner &&
    sameHash(pending.bundle_sha256,spec.bundle_sha256) && equal(pending.release,b.release) &&
    state.production_drift==='OPEN' && state.pending_krm_transaction===spec.transaction_id &&
    state.drift_reason==='KRM_SUCCESSOR_PENDING','KRM_PREDECESSOR_FENCE_CHANGED');
  const forward=contract.binding?.predecessor?.transaction?.status==='APPLIED';
  if(forward)check(releaseData && equal(releaseData.predecessor,contract.binding.predecessor),'KRM_APPLIED_FORWARD_RELEASE_REQUIRED');
  const applied=forward?verifyAppliedForwardPredecessor({release:releaseData,spec,bundle:b,journal:j,lease,pending,state,
    load:r=>verifyReference(root,r)}):null;
  const admission=verifyReference(base,b.preflight);
  check(admission.eligible===true && sameHash(admission.admission_manifest_sha256,b.manifest.sha256),
    'KRM_PREDECESSOR_ADMISSION_INVALID');
  const previousManifest=verifyReference(base,b.manifest);
  check(previousManifest.files.length===b.files.length && b.files.every(r=>previousManifest.files.some(x=>x.path===r.path &&
    sameHash(x.sha256,r.sha256))),'KRM_PREDECESSOR_PAYLOAD_BINDING_INVALID');
  const byPath=new Map(manifest.files.map(r=>[r.path,r]));
  const productionFiles=chain?chain.files:effectiveFiles,retired=krmRetirementRows(manifest,productionFiles);
  check(byPath.size===manifest.files.length && productionFiles.every(r=>retired.some(x=>x.path===r.path)||sameHash(byPath.get(r.path)?.production_preimage_sha256,r.sha256)),
    'KRM_PREDECESSOR_PATH_NOT_PRESERVED');
  const hub=g108HubAmendment({root,txRoot:at(root,tx),transactionId:spec.transaction_id,bundle:b,bundleHash:spec.bundle_sha256,lease:j.lease});
  const amended=liveSkill516(root,b,contract),effectiveConfig=amended?.config||hub?.config||b.config;
  assertFiles(root,[...b.native,...productionFiles,...(effectiveConfig||[]),...(chain?.absent||[])]);
  const rollback=verifyReference(root,j.rollback);if(!bounded)verifyPredecessorRollback(root,rollback,b);
  const assetDelta=inspectRolloverAssetDelta(productionFiles.filter(r=>!retired.some(x=>x.path===r.path)),manifest.files,contract);
  const history=[reference(root,journalFile),reference(root,bundleFile)];
  history.push(...inspectAppliedRolloverHistory(root,b,j,j.lease,spec.bundle_sha256,spec.transaction_id,
    {objectFormat:true,evidenceClosure,contract}));
  if(applied && !history.some(r=>r.path===applied.product_receipt.path && sameHash(r.sha256,applied.product_receipt.sha256)))
    history.push(applied.product_receipt);
  if(terminal) {
    const acceptance=at(root,tx+'/acceptance.json');
    if(fs.existsSync(acceptance))history.push(reference(root,acceptance));
  }
  // Overlay receipts join the sealed history so every consumer re-verifies them.
  if(overlays)for(const o of overlays) {
    history.push(...WEB_OVERLAY_KEYS.map(k=>o[k]));
    history.push(...(o.consumed_failed_evidence||[]));
    if(o.complete_manifest)history.push(o.complete_manifest);
    for(const name of ['acceptance.json','login-select-canonical.json']) {
      const file=at(root,'.local/ro-stack/krm-transactions/'+o.transaction_id+'/'+name);
      if(fs.existsSync(file))history.push(reference(root,file));
    }
  }
  if(aborted)history.push(...aborted.history);
  if(KRM.rollover?.native_mode==='ADOPT' && !terminal)check(applied && evidenceClosure===CURRENT_BASELINE_CLOSURE &&
    history.some(r=>r.path===j.stages.native?.path && sameHash(r.sha256,j.stages.native.sha256)) ||
    history.some(r=>r.path===tx+'/operational-recovery/result.json') &&
    history.some(r=>r.path===tx+'/operational-recovery/attempt.json') &&
    history.some(r=>r.path===tx+'/operational-recovery/generation.json'),'KRM_NATIVE_RECOVERY_HISTORY_REQUIRED');
  history.push(j.rollback);
  // Accepted terminal history remains audit-only; legacy consumers retain it.
  const failures=at(root,tx+'/failures');
  if(!bounded && fs.existsSync(failures))for(const name of fs.readdirSync(failures).sort()) {
    const file=at(failures,name);check(fs.lstatSync(file).isFile(),'KRM_FAILURE_HISTORY_INVALID');history.push(reference(root,file));
  }
  const predecessor={transaction_id:spec.transaction_id,bundle_sha256:spec.bundle_sha256,
    journal:reference(root,journalFile),
    lease:terminal?null:reference(root,at(root,KRM_LEASE)),pending:terminal?null:reference(root,at(root,KRM_PENDING)),
    state:reference(root,at(root,STATE)),history,...(evidenceClosure?{evidence_closure:evidenceClosure}:{}),
    ...(terminal?{terminal:terminalRefs}:{}),
    ...(overlays?{web_overlays:overlays}:{}),
    ...(amended?{source_config_amendment:amended.reference}:{}),
    ...(aborted?{aborted_lineage:aborted.lineage}: {})};
  const webStage=verifyReference(root,j.stages.web),webReceiptSupported=!!(job || !bounded && webStage.actual?.reused_from ||
    !webStage.actual?.recovery_attempt && webStage.actual?.receipt?.path===tx+'/payload/web/deploy-receipt.json');
  return {state,stateHash:hash(at(root,STATE)),receipt:j,predecessor,bundle:b,assetDelta,productionHashesMatch:true,
    effective_web:{files:productionFiles,config:effectiveConfig,release:{...effectiveRelease,
      web_sha:chain?.last.live_canonical_sha||chain?.last.web_sha||effectiveRelease.web_sha},chain,receipt_supported:webReceiptSupported},
    effective_inventory_sha256:effectivePredecessorInventoryHash(productionFiles),
    ...(applied?{product_inventory_sha256:applied.product_inventory_sha256}:{}),
    ...(hub?{config_amendment:hub.reference,effective_config:hub.config,effective_config_identity:hub.identity}: {})};
}

function verifyDirectControl(root,releaseData,j,fence,closureOptions) {
    const {product:p,transaction:t}=releaseData.predecessor,failed=fence.failed_closure;let productTransaction=t;
    if(failed){
      // Composite validation above authenticates this failed journal and marker.
      const control=read(at(root,'.local/ro-stack/krm-transactions/'+failed.transaction_id+'/journal.json'));
      check(t.status==='FAILED_CLOSED' && t.status===control.status && t.transaction_id===failed.transaction_id &&
        t.transaction_id===control.transaction_id && t.fence===fence.current_fence && t.revision===control.revision &&
        sameHash(t.receipt_sha256,failed.terminal_receipt.sha256),'KRM_DIRECT_CONTROL_CHANGED');
      const visited=new Set();let previousFence=t.fence+1;
      // Follow only authenticated control admissions. Consecutive failures do
      // not promote a product; their chain must end at the declared final one.
      while(productTransaction.status==='FAILED_CLOSED'){
        const current=productTransaction;
        check(!visited.has(current.transaction_id) && Number.isSafeInteger(current.fence) &&
          current.fence<previousFence && current.fence>p.fence,'KRM_DIRECT_CONTROL_CHAIN_INVALID');
        visited.add(current.transaction_id);previousFence=current.fence;
        const controlRoot=at(root,'.local/ro-stack/krm-transactions/'+current.transaction_id),
          journal=read(at(controlRoot,'journal.json'));
        const receipt=verifyFailedClosureTerminal(root,controlRoot,journal,closureOptions);
        check(current.transaction_id===journal.transaction_id && current.status===journal.status &&
          current.revision===journal.revision && current.fence===journal.lease?.fencing_generation &&
          current.fence===receipt.fencing_generation &&
          sameHash(current.receipt_sha256,journal.terminal_receipt?.sha256),'KRM_DIRECT_CONTROL_CHANGED');
        productTransaction=receipt.schema_version==='krm-hunt-native-abort-closure-v1'?
          verifyReference(root,receipt.proof.release).predecessor.transaction:
          verifyReference(root,receipt.schema_version==='g8l169-gacha-predispatch-closure-v1'?
            {path:'.local/ro-stack/krm-transactions/'+current.transaction_id+'/admission.json',sha256:receipt.proof.admission_sha256}:
            receipt.proof.admission).baseline.transaction;
        check(productTransaction && !visited.has(productTransaction.transaction_id) &&
          Number.isSafeInteger(productTransaction.fence) && productTransaction.fence<previousFence &&
          productTransaction.fence>=p.fence,'KRM_DIRECT_CONTROL_CHAIN_INVALID');
      }
    }
    check(productTransaction.status==='FINALIZED' && productTransaction.transaction_id===p.deploy_id &&
      productTransaction.fence===p.fence && productTransaction.revision===j.revision &&
      sameHash(productTransaction.receipt_sha256,p.receipt_sha256),'KRM_DIRECT_PREDECESSOR_IDENTITY');
}

// Authenticate a closed control successor without advancing the finalized product.
// Both producer and publisher use the same composite state and closure proof.
export function readClosedControlPredecessor(root,{product,journal,release,state,closureOptions={}}) {
  const final_receipt={path:'.local/ro-stack/krm-transactions/'+product.deploy_id+'/final-receipt.json',sha256:product.receipt_sha256},
    chain={last:{transaction_id:product.deploy_id,fence:product.fence,web_sha:release.web_sha,final_receipt}},
    fence=assertCompositeState(root,state,{chain,baseRelease:release,closureOptions});
  check(fence.failed_closure && fence.current_fence===product.fence+1,'KRM_DIRECT_CONTROL_FENCE_GAP');
  const failed=fence.failed_closure,control=read(at(root,'.local/ro-stack/krm-transactions/'+failed.transaction_id+'/journal.json')),
    transaction={transaction_id:failed.transaction_id,fence:fence.current_fence,revision:control.revision,
      status:control.status,receipt_sha256:failed.terminal_receipt.sha256},latest=state.latest_deployment_transaction_state;
  check(latest?.transaction_id===transaction.transaction_id && latest.status===transaction.status &&
    latest.fence===transaction.fence && latest.revision===transaction.revision &&
    sameHash(latest.receipt_sha256,transaction.receipt_sha256),'KRM_DIRECT_CONTROL_STATE_CHANGED');
  verifyDirectControl(root,{predecessor:{product,transaction}},journal,fence,closureOptions);
  return transaction;
}

// A finalized WEB_ONLY product owns a manifest and admission, not a Native
// bundle. Reuse the canonical overlay verifier with its sealed input baseline;
// keep that product as the successor's direct predecessor and retain SQL source.
export function readFinalizedWebProduct(root,p,closureOptions={}) {
  const tx='.local/ro-stack/krm-transactions/'+p.deploy_id,finalRef={path:tx+'/final-receipt.json',sha256:p.receipt_sha256},
    fr=verifyReference(root,finalRef);
  check(fr.schema_version==='web-only-v2-final-v1','KRM_DIRECT_WEB_SCHEMA');
  check(fr.admission?.path===tx+'/admission.json'&&fr.complete_manifest?.path===tx+'/manifest.json',
    'KRM_DIRECT_WEB_EVIDENCE_PATH');
  const admission=verifyReference(root,fr.admission),m=verifyReference(root,fr.complete_manifest),b=admission.baseline;
  const jr=reference(root,at(root,tx+'/journal.json')),j=verifyReference(root,jr),
    planRef=reference(root,at(root,tx+'/web-only-plan.json')),plan=verifyReference(root,planRef);
  const refs=webOverlayReferences(root,p.deploy_id),closed=verifyReference(root,refs.closed),released=verifyReference(root,refs.lease_released);
  check(admission.schema_version==='krm-v2-admission-v1'&&admission.eligible===true&&
    admission.transaction_id===p.deploy_id&&admission.owner_task_id===fr.owner_task_id&&
    admission.test_mode===(closureOptions.testMode===true)&&b&&Array.isArray(b.native)&&Array.isArray(b.config)&&Array.isArray(b.sql)&&
    admission.manifest_digest===m.manifest_digest&&sameHash(admission.manifest?.sha256,fr.complete_manifest.sha256)&&
    admission.source?.source?.sha===fr.web_git_sha&&admission.source?.tooling?.sha===fr.executor_sha&&
    b.product?.transaction_id===fr.predecessor&&b.product.fence===fr.product_fence&&b.current_fence===fr.previous_control_fence&&
    b.release?.native_sha===p.native_sha&&fr.asset_git_sha===p.asset_sha,
    'KRM_DIRECT_WEB_ADMISSION');
  check(j.schema_version==='krm-release-data-v2'&&j.status==='FINALIZED'&&j.revision===3&&
    j.transaction_id===p.deploy_id&&j.owner_task_id===fr.owner_task_id&&equal(j.final_receipt,finalRef)&&
    j.lease?.lease_id===fr.lease_id&&j.lease.transaction_id===p.deploy_id&&j.lease.owner_task_id===fr.owner_task_id&&
    j.lease.fencing_generation===p.fence&&fr.fencing_generation===p.fence&&
    equal(j.stages?.web,refs.dashboard_receipt)&&j.lease.web_deploy_git_sha===fr.web_git_sha&&
    j.lease.native_deploy_git_sha===p.native_sha&&sameHash(j.lease.admission_manifest_sha256,fr.complete_manifest.sha256)&&
    j.lease.status==='ACTIVE'&&j.lease.promotion_mode==='KRM_DECLARATIVE_WEB_V2'&&
    ['executor_schema','executor_sha','release_manifest_schema','release_manifest_digest','product_version'].every(k=>j.lease[k]===fr[k])&&
    j.lease.manifest_digest===m.manifest_digest&&equal(j.lease.receipt_identity,fr.receipt_identity),
    'KRM_DIRECT_WEB_JOURNAL');
  check(plan.schema_version==='krm-v2-plan-v1'&&plan.transaction_id===p.deploy_id&&plan.owner_task_id===fr.owner_task_id&&
    equal(plan.lease,j.lease)&&path.resolve(plan.admission?.path||'')===at(root,fr.admission.path)&&
    sameHash(plan.admission?.sha256,fr.admission.sha256)&&path.resolve(plan.manifest?.path||'')===at(root,fr.complete_manifest.path)&&
    sameHash(plan.manifest?.sha256,fr.complete_manifest.sha256),'KRM_DIRECT_WEB_PLAN');
  check(sameHash(closed.final_receipt_sha256,finalRef.sha256)&&released.fencing_generation===p.fence&&released.result==='RELEASED',
    'KRM_DIRECT_WEB_TERMINAL');
  const chain=verifyWebOverlayChain({spec:{final_receipt_sha256:b.product.final_receipt.sha256,
    web_overlays:[{transaction_id:p.deploy_id,final_receipt_sha256:finalRef.sha256}]},overlays:[refs],
    load:r=>verifyReference(root,r),base:b.product.transaction_id,baseRelease:b.release,
    baseFence:b.product.fence,baseFiles:b.baseline,closureOptions});
  if(b.source_layers)chain.source_layers.splice(0,1,...b.source_layers);
  else Object.assign(chain.source_layers[0],{web_sha:b.product.live_canonical_sha??b.product.web_sha??b.release.web_sha,
    asset_identity:b.asset_identity,private_base_root:b.private_base_root});
  // Earlier deletions remain absent unless this exact release re-added them.
  const present=new Set(chain.files.map(r=>r.path)),absent=new Map(chain.absent.map(r=>[r.path,r]));
  for(const r of b.absent||[])if(!present.has(r.path))absent.set(r.path,{path:r.path,sha256:null});
  chain.absent=[...absent.values()];chain.removed=chain.absent.map(r=>r.path);
  const identity=isPrivateAddition(m.release_data)?(()=>{const a=validatePrivateAddition(m.release_data);return {asset_release:a.tag,asset_package_sha256:a.package,asset_manifest_sha256:a.manifest};})():b.asset_identity;
  check(identity.asset_release===m.asset_release&&sameHash(identity.asset_package_sha256,m.asset_package_sha256)&&sameHash(identity.asset_manifest_sha256,m.asset_manifest_sha256),
    'KRM_DIRECT_WEB_ASSET_IDENTITY');
  return {fr,finalRef,admission,m,b,j,jr,planRef,refs,chain};
}
function precheckDirectWebProduct(root,d,{details,closureOptions,self}) {
  const p=d.predecessor.product,{fr,b,m,j,jr,planRef,refs,chain}=readFinalizedWebProduct(root,p,closureOptions);
  check(!fs.existsSync(at(root,KRM_LEASE))&&!fs.existsSync(at(root,KRM_PENDING)),'KRM_TERMINAL_SHARED_LEASE_PRESENT');
  check(sameHash(effectivePredecessorInventoryHash(chain.files),p.inventory_sha256)&&
    dataHash(b.sql)===d.cutover.sql_identity&&dataHash(b.config)===d.cutover.config_identity,
    'KRM_DIRECT_PREDECESSOR_CONTENT_CHANGED');
  const state=read(at(root,STATE)),fence=assertCompositeState(root,state,{chain,baseRelease:b.release,closureOptions,self});
  verifyDirectControl(root,d,j,fence,closureOptions);
  assertFiles(root,[...b.native,...chain.files,...b.config,...chain.absent]);
  const history=[jr,planRef,fr.admission,fr.complete_manifest,...WEB_OVERLAY_KEYS.map(k=>refs[k]),
    ...(refs.consumed_failed_evidence||[]),...(b.sql_contract?[b.sql_contract]:[])];
  return {pass:true,krm_base:p.deploy_id,krm_base_fence:p.fence,web_overlays:[],...fence,lease_id:fr.lease_id,
    live_canonical_sha:null,verified_present:b.native.length+chain.files.length+b.config.length,
    verified_absent:chain.absent.length,production_touched:false,
    ...(details?{authority:{state,chain,direct:true,web_only:{native:b.native,config:b.config,sql:b.sql,
      ...(b.sql_contract?{sql_contract:b.sql_contract,sql_release:b.sql_release??b.release}:{}),release:{...b.release,asset_sha:fr.asset_git_sha},asset_identity:Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,m[k]])),history},
      base_spec:{transaction_id:p.deploy_id},base_journal:jr,overlays:[],
      terminal:Object.fromEntries(['final_receipt','closed','lease_released'].map(k=>[k,refs[k]]))}}:{})};
}

// The predecessor's two-key patch remains available for historical receipts.
// Read-only proof that Production equals the FINALIZED KRM base plus its
// Web-only overlays (including any live amendment). Writes nothing.
export function precheckCompositePredecessor(root,webOverlaysSpec,{details=false,closureOptions={},self=null,releaseData=null}={}) {
  const direct=releaseData!==null && Array.isArray(webOverlaysSpec) && webOverlaysSpec.length===0;
  let spec={...KRM.rollover?.predecessor,web_overlays:webOverlaysSpec};
  if(direct){
    const d=validateReleaseData(releaseData),p=d.predecessor.product,t=d.predecessor.transaction;
    check(['WEB_ONLY','WEB_PRIVATE_ADD'].includes(d.kind) && d.cutover?.web_overlay_chain?.length===0 &&
      ['FINALIZED','FAILED_CLOSED'].includes(t.status),'KRM_DIRECT_PREDECESSOR_REQUIRED');
    const tx='.local/ro-stack/krm-transactions/'+p.deploy_id;
    const finalRef={path:tx+'/final-receipt.json',sha256:p.receipt_sha256},fr=verifyReference(root,finalRef);
    if(fr.schema_version==='web-only-v2-final-v1')return precheckDirectWebProduct(root,d,{details,closureOptions,self});
    check(fr.bundle?.path===tx+'/bundle/bundle.json','KRM_DIRECT_PREDECESSOR_BUNDLE');
    const jr=reference(root,at(root,tx+'/journal.json')),j=verifyReference(root,jr);
    check(fr.fencing_generation===p.fence &&
      fr.release?.native_sha===p.native_sha && fr.release?.asset_sha===p.asset_sha,
      'KRM_DIRECT_PREDECESSOR_IDENTITY');
    spec={transaction_id:p.deploy_id,terminal:'FINALIZED',release:fr.release,
      journal_sha256:jr.sha256,bundle_sha256:fr.bundle.sha256,final_receipt_sha256:p.receipt_sha256,
      lease_id:j.lease?.lease_id,web_overlays:[]};
  }
  check(spec.terminal==='FINALIZED' && Array.isArray(webOverlaysSpec) && (webOverlaysSpec.length>0 || direct),
    'KRM_WEB_OVERLAY_REQUIRES_FINALIZED_BASE');
  const tx='.local/ro-stack/krm-transactions/'+spec.transaction_id;
  const journalFile=at(root,tx+'/journal.json'),bundleFile=at(root,tx+'/bundle/bundle.json');
  check(sameHash(hash(journalFile),spec.journal_sha256),'KRM_PREDECESSOR_JOURNAL_CHANGED');
  check(sameHash(hash(bundleFile),spec.bundle_sha256),'KRM_PREDECESSOR_BUNDLE_CHANGED');
  const j=read(journalFile),b=read(bundleFile);
  const job=g108JobWebAmendment({root,txRoot:at(root,tx),transactionId:spec.transaction_id,bundle:b,bundleHash:spec.bundle_sha256,lease:j.lease});
  const effectiveRelease=job?{...b.release,web_sha:G108_JOB_WEB.web_sha}:b.release;
  check(j.status==='FINALIZED' && j.transaction_id===spec.transaction_id && equal(b.release,spec.release),'KRM_PREDECESSOR_NOT_APPLIED');
  check(!fs.existsSync(at(root,KRM_LEASE)) && !fs.existsSync(at(root,KRM_PENDING)),'KRM_TERMINAL_SHARED_LEASE_PRESENT');
  const terminal=Object.fromEntries(Object.entries({final_receipt:'final-receipt.json',closed:'closed.json',
    lease_released:'lease-released.json'}).map(([k,f])=>[k,reference(root,at(root,tx+'/'+f))]));
  check(sameHash(terminal.final_receipt.sha256,spec.final_receipt_sha256),'KRM_TERMINAL_RECEIPT_CHANGED');
  const lease=predecessorLease({transaction_id:spec.transaction_id,bundle_sha256:spec.bundle_sha256,lease:null,pending:null,
    journal:reference(root,journalFile),terminal},root);
  check(lease.lease_id===spec.lease_id,'KRM_TERMINAL_PREDECESSOR_INVALID');
  const overlays=webOverlaysSpec.map(o=>webOverlayReferences(root,o.transaction_id));
  // The direct product identity comes from the verified terminal receipt. It is
  // not an invented overlay and consumes no additional fencing generation.
  const chain=direct?{files:(job?.files||b.files).map(r=>({...r,sha256:r.sha256.toUpperCase()})),absent:(b.removed_files||[]).map(r=>({path:r.path,sha256:null})),
    removed:(b.removed_files||[]).map(r=>r.path),last:{transaction_id:spec.transaction_id,web_sha:effectiveRelease.web_sha,
      fence:lease.fencing_generation,final_receipt:terminal.final_receipt}}:
    verifyWebOverlayChain({spec,overlays,load:ref=>verifyReference(root,ref),base:spec.transaction_id,
      baseRelease:effectiveRelease,baseFence:lease.fencing_generation??0,baseFiles:job?.files||b.files});
  const state=read(at(root,STATE));
  const fence=assertCompositeState(root,state,{chain,baseRelease:effectiveRelease,closureOptions,self});
  if(direct)verifyDirectControl(root,releaseData,j,fence,closureOptions);
  const hub=g108HubAmendment({root,txRoot:at(root,tx),transactionId:spec.transaction_id,bundle:b,bundleHash:spec.bundle_sha256,lease:j.lease});
  const historyContract=direct?{...KRM,sql:b.sql.map(r=>({path:r.path,git_blob_sha256:r.sha256})),
    rollover:{...KRM.rollover,evidence_closure:ACCEPTED_BASELINE_CLOSURE,predecessor:spec}}:null;
  if(direct){
    verifyAcceptedBaseline({transaction_id:spec.transaction_id,bundle_sha256:spec.bundle_sha256,
      journal:reference(root,journalFile),lease:null,pending:null,terminal},root,b,historyContract);
    check(lease.fencing_generation===releaseData.predecessor.product.fence &&
      sameHash(effectivePredecessorInventoryHash(chain.files),releaseData.predecessor.product.inventory_sha256) &&
      dataHash(b.sql)===releaseData.cutover.sql_identity &&
      dataHash(hub?.config||b.config||[])===releaseData.cutover.config_identity,
      'KRM_DIRECT_PREDECESSOR_CONTENT_CHANGED');
  }
  assertFiles(root,[...b.native,...chain.files,...(hub?.config||b.config||[]),...chain.absent]);
  return {pass:true,krm_base:spec.transaction_id,krm_base_fence:lease.fencing_generation,
    web_overlays:overlays.map(o=>o.transaction_id),current_fence:state.fencing_generation,
    product_fence:fence.product_fence,next_fence:fence.next_fence,failed_closure:fence.failed_closure,lease_id:lease.lease_id,
    live_canonical_sha:chain.last.live_canonical_sha??null,verified_present:b.native.length+chain.files.length+(b.config||[]).length,
    verified_absent:chain.absent.length,production_touched:false,
    ...(hub?{config_amendment:hub.reference,effective_config:hub.config,effective_config_identity:hub.identity}:{}),
    ...(details?{authority:{state,chain,base_bundle:b,base_spec:spec,
      base_journal:reference(root,journalFile),base_bundle_ref:reference(root,bundleFile),overlays,
      ...(direct?{direct:true,terminal,history_contract:historyContract}:{})}}:{})};
}

// The Hub successor adds only its four pinned allowlist keys and sealed Native files.
export const HUB_FILES=['db/import/map_cache.dat','db/import/map_index.txt','conf/import/g8l_hub_map.conf',
  'npc/custom/g8l_service_hub.txt','npc/custom/g8l_service_hub_merchant.txt','npc/g8l_service_hub.conf',
  'hub.json','merchant-catalog.json','service-item-ids.txt'];
const HUB_TARGETS=['db/import/map_cache.dat','db/import/map_index.txt','conf/import/map_conf.txt',
  'npc/scripts_custom.conf','conf/import/g8l_hub_map.conf','npc/custom/g8l_service_hub.txt',
  'npc/custom/g8l_service_hub_merchant.txt','npc/g8l_service_hub.conf']
  .map(p=>'.local/ro-stack/rathena/'+p);
const hubName='g8l_hub';
const hubServiceNpcs=['G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage'];
// G108 source selection is tied to the accepted Native tree, never an older
// isolated package carrying only a relabelled native_git_sha. This produces
// reviewable bytes only; it does not authorize changing an APPLIED transaction.
export const G108_HUB_SOURCE=Object.freeze({
  native_sha:'0695955e2f1f532ab45dbf4f153fdebea13e436f',
  script_path:'npc/custom/g8l_service_hub.txt',
  script_sha256:'bb382f3bdf34aaf64ebf86973100a3e575945d21ea0dbe0013c2d75f7787d68f',
  hub_path:'tools/shared-service-hub/hub.json',
  hub_sha256:'3020e2b190c4fe67dad43e566039f0177748b0230faa905a7b64d2573ca45c4d',
  old_script_sha256:'4fd504f6fb36a62215d0407e6be7ace378b6de5c3d2638ec2bc7be33f9fda729'
});
export function selectG108HubConfigSource({nativeRoot,nativeSha,scriptBefore,configBefore}) {
  const p=G108_HUB_SOURCE;
  check(nativeSha===p.native_sha,'G108_HUB_ACCEPTED_NATIVE_REQUIRED');
  const git=(...args)=>execFileSync('git',['-C',nativeRoot,...args],{windowsHide:true,maxBuffer:65536});
  check(git('remote','get-url','origin').toString().trim()==='https://github.com/amadiz1988-boop/ghost-island-rathena.git',
    'G108_HUB_NATIVE_REMOTE_CHANGED');
  const script=git('show',nativeSha+':'+p.script_path),hubBytes=git('show',nativeSha+':'+p.hub_path);
  check(sameHash(krmDigest(script),p.script_sha256)&&sameHash(krmDigest(hubBytes),p.hub_sha256),
    'G108_HUB_ACCEPTED_BYTES_CHANGED');
  check(Buffer.isBuffer(scriptBefore)&&sameHash(krmDigest(scriptBefore),p.old_script_sha256)&&
    script.subarray(0,scriptBefore.length).equals(scriptBefore),'G108_HUB_PREVIOUS_SERVICES_CHANGED');
  check(Buffer.isBuffer(configBefore),'G108_HUB_CONFIG_REQUIRED');
  const text=configBefore.toString('utf8'),pattern=/^([ \t]*PersistentAgentServiceNpcAllowlist[ \t]*=[ \t]*)(@\([^\r\n]*\))/gm,
    matches=[...text.matchAll(pattern)];
  check(Buffer.from(text).equals(configBefore),'G108_HUB_CONFIG_ENCODING_CHANGED');
  check(matches.length===1&&/^@\(\s*'[^']*'(?:\s*,\s*'[^']*')*\s*\)$/.test(matches[0][2]),'G108_HUB_ALLOWLIST_LITERAL_REQUIRED');
  const match=matches[0],old=[...match[2].matchAll(/'([^']*)'/g)].map(x=>x[1]),
    added=JSON.parse(hubBytes).services.map(x=>x.npc).filter(x=>!hubServiceNpcs.includes(x));
  check(equal(added,['G8L_HubCardSynth','G8L_HubJobChange'])&&hubServiceNpcs.every(x=>old.includes(x))&&
    added.every(x=>!old.includes(x))&&new Set(old).size===old.length,'G108_HUB_ALLOWLIST_PREIMAGE_CHANGED');
  const replacement=match[1]+match[2].slice(0,-1)+","+added.map(x=>"'"+x+"'").join(',')+')',
    config=Buffer.from(text.slice(0,match.index)+replacement+text.slice(match.index+match[0].length));
  const rows=[{path:'.local/ro-stack/rathena/'+p.script_path,bytes:script,before:scriptBefore},
    {path:'ops/ro-stack/stack.config.psd1',bytes:config,before:configBefore}]
    .map(({path,bytes,before})=>({path,bytes,sha256:krmDigest(bytes),preimage_sha256:krmDigest(before)}));
  return {schema_version:'g108-hub-config-source-v1',native_sha:nativeSha,hub_sha256:p.hub_sha256,
    added_service_npcs:added,rows,execution_admitted:false};
}
function hubPackage(root,spec) {
  check(spec?.schema_version==='krm-hub-package-v1' && path.isAbsolute(spec.package_root||'') &&
    /^[a-f0-9]{40}$/i.test(spec.native_git_sha||'') &&
    spec.native_git_sha===KRM.native.accepted_source_sha,'KRM_HUB_PACKAGE_CONTRACT_INVALID');
  const packageRoot=fs.realpathSync.native(spec.package_root),production=fs.realpathSync.native(root);
  check(!packageRoot.toLowerCase().startsWith(production.toLowerCase()+path.sep) &&
    packageRoot.toLowerCase()!==production.toLowerCase(),'KRM_HUB_PACKAGE_PRODUCTION_FORBIDDEN');
  const manifestFile=at(packageRoot,'manifest.json'),manifest=read(manifestFile);
  check(sameHash(hash(manifestFile),spec.manifest_sha256) && manifest.schemaVersion===1 &&
    manifest.mode==='ISOLATED_SOURCE_PACKAGE' && manifest.productionAdmission===false &&
    manifest.map===hubName && manifest.mapIndex===1990 && manifest.shared===true &&
    manifest.instance===false && manifest.monsterSpawnDefinitions===0 &&
    equal(manifest.files?.map(x=>x.path).sort(),[...HUB_FILES].sort()),'KRM_HUB_MANIFEST_INVALID');
  const files=new Map();
  for(const row of manifest.files) {
    check(Number.isSafeInteger(row.bytes) && row.bytes>0 && /^[a-f0-9]{64}$/i.test(row.sha256||''),
      'KRM_HUB_FILE_MANIFEST_INVALID');
    const file=at(packageRoot,row.path),bytes=fs.readFileSync(file);
    check(bytes.length===row.bytes && sameHash(krmDigest(bytes),row.sha256),'KRM_HUB_SOURCE_CHANGED:'+row.path);
    files.set(row.path,bytes);
  }
  if(spec.native_git_sha===G108_HUB_SOURCE.native_sha)
    check(sameHash(krmDigest(files.get(G108_HUB_SOURCE.script_path)),G108_HUB_SOURCE.script_sha256)&&
      sameHash(krmDigest(files.get('hub.json')),G108_HUB_SOURCE.hub_sha256),'G108_HUB_PACKAGE_ACCEPTED_SOURCE_MISMATCH');
  const hub=JSON.parse(files.get('hub.json')),
    catalog=JSON.parse(files.get('merchant-catalog.json'));
  const serviceNpcs=Array.isArray(hub.services)?hub.services.map(x=>x?.npc):null,
    cardSynth=hub.services?.[3],jobChange=hub.services?.[4];
  check(hub.internalName===hubName && hub.mapIndex===1990 && hub.shared===true && hub.instance===false &&
    equal(hub.monsterSpawns,[]) &&
    (equal(serviceNpcs,hubServiceNpcs) ||
      (cardSynth?.kind==='CARD_SYNTHESIS' && cardSynth.displayName==='Card Alchemist' &&
      (equal(serviceNpcs,[...hubServiceNpcs,'G8L_HubCardSynth']) ||
        (equal(serviceNpcs,[...hubServiceNpcs,'G8L_HubCardSynth','G8L_HubJobChange']) &&
        equal(hub.services.map(x=>x.kind),['MERCHANT','REFINE','KAFRA','CARD_SYNTHESIS','JOB_CHANGE']) &&
        jobChange?.displayName==="轉職導師")))) &&
    hub.services[0].displayName==='Donald J. Trump' && hub.services[1].displayName==='Sindri and Brok' &&
    hub.services[2].namePending===true && hub.services[2].displayName===null &&
    catalog.counts?.items===348 && catalog.items?.length===348,'KRM_HUB_IDENTITY_INVALID');
  const ids=files.get('service-item-ids.txt').toString('utf8').trim().split(',').map(Number);
  check(ids.length===348 && new Set(ids).size===348 && ids.every(x=>Number.isSafeInteger(x)&&x>0) &&
    equal(ids,catalog.items.map(x=>x.itemId)),'KRM_HUB_ITEMS_INVALID');
  check(files.get('conf/import/g8l_hub_map.conf').equals(Buffer.from('map: g8l_hub\n')) &&
    files.get('npc/g8l_service_hub.conf').equals(Buffer.from('npc: npc/custom/g8l_service_hub.txt\nnpc: npc/custom/g8l_service_hub_merchant.txt\n')),
    'KRM_HUB_IMPORT_FRAGMENT_INVALID');
  return {files,ids,serviceNpcs};
}
function addLine(before,line) {
  const s=before.toString('utf8'),newline=s.includes('\r\n')?'\r\n':'\n';
  check(!s.split(/\r?\n/).some(x=>x.trim()===line),'KRM_HUB_IMPORT_DUPLICATE');
  return Buffer.concat([before,Buffer.from((s.length&&!/[\r\n]$/.test(s)?newline:'')+line+newline)]);
}
function cacheEntries(bytes) {
  check(bytes.length>=8 && bytes.readUInt32LE(0)===bytes.length,'KRM_HUB_MAP_CACHE_INVALID');
  const count=bytes.readUInt16LE(4),names=new Set();let offset=8;
  for(let i=0;i<count;i++) {
    check(offset+20<=bytes.length,'KRM_HUB_MAP_CACHE_INVALID');
    const name=bytes.subarray(offset,offset+12).toString('ascii').split('\0')[0].toLowerCase(),
      length=bytes.readInt32LE(offset+16);
    check(name && length>=0 && offset+20+length<=bytes.length && !names.has(name),'KRM_HUB_MAP_CACHE_INVALID');
    names.add(name);offset+=20+length;
  }
  check(offset===bytes.length,'KRM_HUB_MAP_CACHE_INVALID');return names;
}
function mergeCache(old,fragment) {
  const added=cacheEntries(fragment);
  check(added.size===1 && added.has(hubName),'KRM_HUB_MAP_CACHE_FRAGMENT_INVALID');
  if(old===null)return fragment;
  const previous=cacheEntries(old);
  check(!previous.has(hubName) && old.readUInt16LE(4)<65535,'KRM_HUB_MAP_CACHE_COLLISION');
  const merged=Buffer.concat([old,fragment.subarray(8)]);
  merged.writeUInt32LE(merged.length,0);merged.writeUInt16LE(old.readUInt16LE(4)+1,4);
  check(cacheEntries(merged).size===previous.size+1,'KRM_HUB_MAP_CACHE_MERGE_INVALID');return merged;
}
function indexEntries(bytes) {
  const text=bytes?.toString('utf8')||'',usedNames=new Set(),usedIds=new Set();let last=-1;
  for(const raw of text.replace(/^\uFEFF/,'').split(/\r?\n/)) {
    const line=raw.split('//',1)[0].trim();if(!line)continue;
    const parts=line.split(/\s+/);last=parts.length>1?Number(parts[1]):last+1;
    check(Number.isSafeInteger(last) && last>=0 && !usedNames.has(parts[0].toLowerCase()) &&
      !usedIds.has(last),'KRM_HUB_MAP_INDEX_INVALID');
    usedNames.add(parts[0].toLowerCase());usedIds.add(last);
  }
  return {usedNames,usedIds};
}
function mergeIndex(old,fragment,main) {
  check(fragment.equals(Buffer.from('g8l_hub\t1990\n')),'KRM_HUB_MAP_INDEX_FRAGMENT_INVALID');
  const {usedNames,usedIds}=indexEntries(old),mainEntries=indexEntries(main);
  for(const name of mainEntries.usedNames)usedNames.add(name);
  for(const id of mainEntries.usedIds)usedIds.add(id);
  check(!usedNames.has(hubName) && !usedIds.has(1990),'KRM_HUB_MAP_INDEX_COLLISION');
  return addLine(old||Buffer.alloc(0),'g8l_hub\t1990');
}
export function inspectHubPackageTargets(root,packageSpec,configBytes) {
  const {files,ids,serviceNpcs}=hubPackage(root,packageSpec),prefix='.local/ro-stack/rathena/';
  const output=new Map();
  const getOld=p=>fs.existsSync(at(root,p))?fs.readFileSync(at(root,p)):null;
  const cachePath=prefix+'db/import/map_cache.dat',indexPath=prefix+'db/import/map_index.txt';
  output.set(cachePath,mergeCache(getOld(cachePath),files.get('db/import/map_cache.dat')));
  output.set(indexPath,mergeIndex(getOld(indexPath),files.get('db/import/map_index.txt'),
    getOld(prefix+'db/map_index.txt')));
  const mapImport=prefix+'conf/import/map_conf.txt',npcImport=prefix+'npc/scripts_custom.conf';
  check(getOld(mapImport)!==null && getOld(npcImport)!==null,'KRM_HUB_IMPORT_BASE_MISSING');
  output.set(mapImport,addLine(getOld(mapImport),'import: conf/import/g8l_hub_map.conf'));
  output.set(npcImport,addLine(getOld(npcImport),'import: npc/g8l_service_hub.conf'));
  for(const p of HUB_FILES.slice(2,6))output.set(prefix+p,files.get(p));
  // The allowlist is part of the same pre-Native config stage and retains all existing values.
  const text=configBytes.toString('utf8');
  const extend=(key,values,integer=false)=>{
    const pattern=new RegExp('^([ \\t]*'+key+'[ \\t]*=[ \\t]*)(@\\([^\\r\\n]*\\))','gm'),matches=[...text.matchAll(pattern)];
    check(matches.length===1,'KRM_HUB_ALLOWLIST_KEY_INVALID:'+key);
    const raw=matches[0][2],existing=integer
      ? [...raw.matchAll(/\b\d+\b/g)].map(x=>Number(x[0]))
      : [...raw.matchAll(/'([^']*)'/g)].map(x=>x[1]);
    check(integer?/^@\(\s*\d+(?:\s*,\s*\d+)*\s*\)$/.test(raw):
      /^@\(\s*'[^']*'(?:\s*,\s*'[^']*')*\s*\)$/.test(raw),'KRM_HUB_ALLOWLIST_LITERAL_INVALID');
    check(integer || values.every(x=>!existing.includes(x)),'KRM_HUB_ALLOWLIST_COLLISION');
    const merged=integer?[...new Set([...existing,...values])]:[...existing,...values];
    return {match:matches[0][0],replacement:matches[0][1]+'@('+merged
      .map(x=>integer?String(x):"'"+x+"'").join(',')+')'};
  };
  const changes=[extend('PersistentAgentServiceMapAllowlist',[hubName]),
    extend('PersistentAgentServiceNpcAllowlist',serviceNpcs),
    extend('PersistentAgentRefineNpcAllowlist',['G8L_HubRefine']),
    extend('PersistentAgentServiceItemAllowlist',ids,true)];
  let result=text;for(const c of changes)result=result.replace(c.match,c.replacement);
  check(changes.every(c=>result.includes(c.replacement)) && result!==text,'KRM_HUB_CONFIG_CHANGE_INVALID');
  const rows=[...output].map(([p,bytes])=>({path:p,source:'config/'+p,sha256:krmDigest(bytes),
    preimage_sha256:getOld(p)===null?null:krmDigest(getOld(p)),bytes}));
  check(equal(rows.map(r=>r.path),HUB_TARGETS),'KRM_HUB_TARGET_ORDER_INVALID');
  return {bytes:Buffer.from(result),rows};
}
function hubConfigRows(root,packageSpec,configBytes) {
  const planned=inspectHubPackageTargets(root,packageSpec,configBytes),rows=planned.rows;
  check(equal(packageSpec.targets?.map(x=>x.path),HUB_TARGETS) && rows.every((r,i)=>
    sameHash(packageSpec.targets[i].sha256,r.sha256) &&
    (r.preimage_sha256===null?packageSpec.targets[i].preimage_sha256===null:
      sameHash(packageSpec.targets[i].preimage_sha256,r.preimage_sha256))),'KRM_HUB_TARGET_HASH_CHANGED');
  return planned;
}
export const HUNT_SAFETY_FLAG_KEY='WebHuntSafetyEnabled';
// Sets or inserts exactly one boolean line; refuses any other difference.
export function huntSafetyFlagBytes(input,value) {
  check(typeof value==='boolean','KRM_HUNT_FLAG_VALUE');
  const before=Buffer.isBuffer(input)?input.toString('utf8'):String(input),newline=before.includes('\r\n')?'\r\n':'\n';
  const line=new RegExp('^([ \\t]*)'+HUNT_SAFETY_FLAG_KEY+'[ \\t]*=[ \\t]*\\$(true|false)[ \\t]*$','gm');
  const found=[...before.matchAll(line)],any=new RegExp('^[ \\t]*'+HUNT_SAFETY_FLAG_KEY+'\\b','gm');
  check(found.length===[...before.matchAll(any)].length && found.length<=1,'KRM_HUNT_FLAG_AMBIGUOUS');
  let after;
  if(found.length===1) after=before.replace(found[0][0],found[0][1]+HUNT_SAFETY_FLAG_KEY+' = $'+value);
  else {
    const anchor=[...before.matchAll(/^([ \t]*)WebNativeSupplyPolicyEnabled[ \t]*=[^\r\n]*$/gm)];
    check(anchor.length===1,'KRM_HUNT_FLAG_ANCHOR_REQUIRED');
    after=before.replace(anchor[0][0],anchor[0][0]+newline+anchor[0][1]+HUNT_SAFETY_FLAG_KEY+' = $'+value);
  }
  const strip=t=>t.split(/\r?\n/).filter(x=>!new RegExp('^[ \\t]*'+HUNT_SAFETY_FLAG_KEY+'\\b').test(x)).join('\n');
  check(strip(after)===strip(before) && (after.match(any)||[]).length===1,'KRM_CONFIG_UNRELATED_BYTES_CHANGED');
  return Buffer.from(after);
}

export const AUCTION_HUB_UPDATE=Object.freeze({
  schema_version:'auction-hub-script-update-v1',native_sha:'557ffba10954eb611353d694c1e20cfa91ceb9bf',
  script_path:'npc/custom/g8l_service_hub.txt',
  preimage_sha256:'bb382f3bdf34aaf64ebf86973100a3e575945d21ea0dbe0013c2d75f7787d68f',
  sha256:'8ccf7f5e4dc2d915ec59ff660880ce69b8d5f8d479b6b130835ed254ea56afc7'
});
export const AUCTION_MEDIA_ROOT='.local/ro-stack/private-assets/auction/adbc58260267288654e17fd483f254d17d7f809405bae178630c29a290bc5924';
export function auctionMediaConfig(input) {
  const text=input.toString('utf8'),matches=[...text.matchAll(/^  StackVersion = '0\.1\.0'(\r?\n)/gm)];
  check(matches.length===1&&!/AuctionAssetRootRelative/.test(text),'KRM_AUCTION_MEDIA_CONFIG_PREIMAGE');
  const m=matches[0],at=m.index+m[0].length;
  return Buffer.from(text.slice(0,at)+"  AuctionAssetRootRelative = '"+AUCTION_MEDIA_ROOT+"'"+m[1]+text.slice(at));
}
function auctionHubProfile(c) {
  if(c.native?.accepted_source_sha===AUCTION_PINS.source){
    check(c.native_build?.profile===AUCTION_PROFILE,'KRM_AUCTION_HUB_CONTRACT');auctionProfile(c);
    return {...AUCTION_HUB_UPDATE,native_sha:AUCTION_PINS.source};
  }
  return AUCTION_HUB_UPDATE;
}
export function isHuntSafetyHubUpdate(KRM) {
  return !!KRM.rollover?.hub_package &&
    equal(KRM.rollover?.config?.changed_keys,[HUNT_SAFETY_FLAG_KEY]);
}
// Preserve the accepted Hub rows while changing only the Dashboard flag.
// The existing two-row historical HUNT producer is kept unchanged.
export function verifyHuntSafetyHubUpdate(rows,previous,KRM) {
  const c=KRM.rollover?.config,hub=KRM.rollover?.hub_package,old=previous?.config;
  check(isHuntSafetyHubUpdate(KRM) && c.mode==='APPLY' && c.value===true &&
    c.path==='ops/ro-stack/stack.config.psd1' && c.launcher_path==='ops/ro-stack/ro-stack.ps1',
    'KRM_HUNT_HUB_CONTRACT');
  check(old?.length===10 && rows?.length===10 &&
    sameHash(previous.config_identity_sha256,krmDigest(JSON.stringify(old))) &&
    equal(old.map(r=>r.path),[c.path,c.launcher_path,...HUB_TARGETS]) &&
    equal(hub.targets?.map(r=>r.path),HUB_TARGETS) &&
    sameHash(old[0].sha256,c.preimage_sha256) && sameHash(old[1].sha256,c.launcher_sha256) &&
    rows.every((r,i)=>r.path===old[i].path && r.source===old[i].source &&
      r.source===(i===0?'config/stack.config.psd1':i===1?'payload/'+c.launcher_path:'config/'+r.path) &&
      sameHash(r.preimage_sha256,old[i].sha256) &&
      sameHash(r.sha256,i===0?c.sha256:old[i].sha256)) &&
    rows.slice(2).every((r,i)=>sameHash(r.sha256,hub.targets[i].sha256) &&
      sameHash(r.sha256,hub.targets[i].preimage_sha256)),
    'KRM_HUNT_HUB_UNRELATED_CHANGE');
  return true;
}
function prepareHuntSafetyHubUpdate(root,manifest,baseline,KRM,input) {
  const c=KRM.rollover.config,b=baseline?.bundle;
  check(Array.isArray(b?.config),'KRM_HUNT_HUB_BASELINE');
  const bytes=huntSafetyFlagBytes(input,true);
  check(sameHash(krmDigest(bytes),c.sha256),'KRM_HUNT_FLAG_HASH_CHANGED');
  const rows=b.config.map((r,i)=>({...r,sha256:i===0?c.sha256:r.sha256,preimage_sha256:r.sha256}));
  verifyHuntSafetyHubUpdate(rows,b,KRM);assertFiles(root,b.config);
  const launcher=manifest.files.find(r=>r.path===c.launcher_path);
  check(launcher?.source_class==='GIT_SOURCE' &&
    sameHash(launcher.sha256,c.launcher_sha256) &&
    sameHash(launcher.production_preimage_sha256,c.launcher_sha256),'KRM_HUNT_HUB_LAUNCHER_CHANGED');
  const payloads=rows.filter((_,i)=>i!==1).map(r=>{
    const data=r.path===c.path?bytes:fs.readFileSync(at(root,r.path));
    check(sameHash(krmDigest(data),r.sha256),'KRM_HUNT_HUB_PAYLOAD_CHANGED');
    return {source:r.source,bytes:data,size:data.length};
  });
  return {bytes,payloads,rows,mode:'APPLY',evidence:{pass:true,mode:'APPLY',
    changed_keys:[HUNT_SAFETY_FLAG_KEY],value:true,unrelated_bytes_preserved:true,
    preserved_hub_targets:HUB_TARGETS.length,source_config_sha256:c.source_sha256,
    preimage_sha256:c.preimage_sha256,sha256:c.sha256}};
}
// One existing NPC script changes; all other runtime config is retained.
export function verifyAuctionHubUpdate(rows,previous,KRM) {
  const u=KRM.rollover?.auction_script_update;if(!u)return true;
  const p=auctionHubProfile(KRM),media=p.native_sha===AUCTION_PINS.source,c=KRM.rollover.config,hub=KRM.rollover.hub_package,
    target='.local/ro-stack/rathena/'+p.script_path,old=previous?.config;
  check(equal(Object.keys(u).sort(),[...Object.keys(p),'native_root'].sort())&&
    Object.entries(p).every(([k,v])=>u[k]===v)&&path.isAbsolute(u.native_root||'')&&
    KRM.native?.accepted_source_sha===p.native_sha&&c.mode==='APPLY'&&equal(c.changed_keys,media?['AuctionAssetRootRelative']:[])&&
    c.path==='ops/ro-stack/stack.config.psd1'&&c.launcher_path==='ops/ro-stack/ro-stack.ps1'&&
    (media?/^[a-f0-9]{64}$/i.test(c.sha256):sameHash(c.sha256,c.preimage_sha256)),'KRM_AUCTION_HUB_CONTRACT');
  check(old?.length===10&&rows?.length===10&&
    sameHash(previous.config_identity_sha256,krmDigest(JSON.stringify(old)))&&
    equal(old.map(r=>r.path),[c.path,c.launcher_path,...HUB_TARGETS])&&
    equal(hub?.targets?.map(r=>r.path),HUB_TARGETS)&&
    sameHash(old[0].sha256,c.preimage_sha256)&&sameHash(old[1].sha256,c.launcher_sha256)&&
    rows.every((r,i)=>r.path===old[i].path&&r.source===old[i].source&&
      sameHash(r.preimage_sha256,old[i].sha256)&&
      sameHash(r.sha256,r.path===target?p.sha256:media&&i===0?c.sha256:old[i].sha256))&&
    sameHash(old.find(r=>r.path===target).sha256,p.preimage_sha256)&&
    rows.slice(2).every((r,i)=>sameHash(r.sha256,hub.targets[i].sha256)&&
      sameHash(r.preimage_sha256,hub.targets[i].preimage_sha256)),
    'KRM_AUCTION_HUB_ONLY_SCRIPT_CHANGE');
  return true;
}
function prepareAuctionHubUpdate(root,manifest,baseline,KRM,input) {
  const u=KRM.rollover.auction_script_update,p=auctionHubProfile(KRM),media=p.native_sha===AUCTION_PINS.source,c=KRM.rollover.config,
    target='.local/ro-stack/rathena/'+p.script_path,b=baseline?.bundle;
  check(Array.isArray(b?.config),'KRM_AUCTION_HUB_BASELINE');
  const output=media?auctionMediaConfig(input):input;
  check(sameHash(krmDigest(output),c.sha256),'KRM_AUCTION_MEDIA_CONFIG_BYTES');
  const rows=b.config.map((r,i)=>({...r,sha256:r.path===target?p.sha256:media&&i===0?c.sha256:r.sha256,preimage_sha256:r.sha256}));
  verifyAuctionHubUpdate(rows,b,KRM);assertFiles(root,b.config);
  const launcher=manifest.files.find(r=>r.path===c.launcher_path);
  check(launcher?.source_class==='GIT_SOURCE'&&sameHash(launcher.sha256,c.launcher_sha256)&&
    sameHash(launcher.production_preimage_sha256,c.launcher_sha256),'KRM_AUCTION_HUB_LAUNCHER_CHANGED');
  const git=(...args)=>execFileSync('git',['-C',u.native_root,...args],{windowsHide:true,maxBuffer:65536});
  check(git('remote','get-url','origin').toString().trim()===KRM.native.repository&&
    KRM.native.repository==='https://github.com/amadiz1988-boop/ghost-island-rathena.git','KRM_AUCTION_HUB_SOURCE');
  const script=git('show',p.native_sha+':'+p.script_path);
  check(sameHash(krmDigest(script),p.sha256),'KRM_AUCTION_HUB_SOURCE');
  const payloads=rows.filter((_,i)=>i!==1).map(r=>{
    const bytes=r.path===target?script:media&&r.path===c.path?output:fs.readFileSync(at(root,r.path));
    check(sameHash(krmDigest(bytes),r.sha256),'KRM_AUCTION_HUB_PAYLOAD');
    return {source:r.source,bytes,size:bytes.length};
  });
  return {bytes:output,payloads,rows,mode:'APPLY',evidence:{pass:true,mode:'APPLY',
    changed_keys:media?['AuctionAssetRootRelative']:[],changed_paths:media?[c.path,target]:[target],native_sha:p.native_sha,
    source_config_sha256:c.source_sha256,preimage_sha256:c.preimage_sha256,sha256:c.sha256,
    unchanged_bytes_preserved:true}};
}

export function prepareRolloverConfig(root,sourceRoot,manifest,baseline,KRM=historicalKrm) {
  const c=KRM.rollover?.config;check(c,'KRM_ROLLOVER_CONFIG_REQUIRED');
  const input=fs.readFileSync(at(root,c.path)),source=fs.readFileSync(at(sourceRoot,c.path));
  check(sameHash(krmDigest(input),c.preimage_sha256) && sameHash(krmDigest(source),c.source_sha256),
    'KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED');
  if(KRM.rollover.auction_script_update)return prepareAuctionHubUpdate(root,manifest,baseline,KRM,input);
  if(c.mode==='ADOPT') {
    let b=baseline?.bundle;
    const spec=KRM.rollover.predecessor;
    if(spec?.transaction_id===G108_HUB_CORRECTION.transaction_id){
      const txRoot=at(root,'.local/ro-stack/krm-transactions/'+spec.transaction_id),journal=read(at(txRoot,'journal.json'));
      check(sameHash(hash(at(txRoot,'journal.json')),spec.journal_sha256)&&
        sameHash(hash(at(txRoot,'bundle/bundle.json')),spec.bundle_sha256)&&equal(b,read(at(txRoot,'bundle/bundle.json'))),
        'KRM_PREDECESSOR_BUNDLE_CHANGED');
      const hub=g108HubAmendment({root,txRoot,transactionId:spec.transaction_id,bundle:b,bundleHash:spec.bundle_sha256,lease:journal.lease});
      check(hub,'KRM_G108_HUB_INCOMPLETE');
      b={...b,config:hub.config,config_identity_sha256:hub.identity};
     }else check(!baseline?.config_amendment&&!baseline?.effective_config,'KRM_G108_HUB_IDENTITY');
     const amended=liveSkill516(root,b,KRM);
     if(amended)b={...b,config:amended.config,config_identity_sha256:amended.identity};
    const rows=b?.config,launcher=manifest.files.find(r=>r.path===c.launcher_path);
    // A Hub-applied predecessor carries its eight Hub targets. Adoption keeps
    // those exact applied bytes; the contract must pin each as its own preimage.
    const hub=KRM.rollover.hub_package,targets=hub?HUB_TARGETS:[];
    check(rows?.length===2+targets.length && sameHash(b.config_identity_sha256,krmDigest(JSON.stringify(rows))) &&
      rows[0].path===c.path && sameHash(rows[0].sha256,c.sha256) && sameHash(c.sha256,c.preimage_sha256) &&
      rows[1].path===c.launcher_path && /^[A-Fa-f0-9]{64}$/.test(rows[1].sha256) &&
      launcher?.source_class==='GIT_SOURCE' && sameHash(launcher.sha256,c.launcher_sha256) &&
      sameHash(launcher.production_preimage_sha256,rows[1].sha256) &&
      (!hub || equal(hub.targets?.map(x=>x.path),HUB_TARGETS) && rows.slice(2).every((r,i)=>
        r.path===HUB_TARGETS[i] && sameHash(r.sha256,hub.targets[i].sha256) &&
        sameHash(hub.targets[i].preimage_sha256,hub.targets[i].sha256))),'KRM_CONFIG_ADOPTION_CHANGED');
    assertFiles(root,rows);
    check(fs.lstatSync(at(root,c.launcher_path)).isFile(),'KRM_CONFIG_ADOPTED_SOURCE_INVALID');
    const update=!sameHash(rows[1].sha256,c.launcher_sha256),launcher_update=update?
      {path:c.launcher_path,before_sha256:rows[1].sha256,sha256:c.launcher_sha256}:undefined;
    check(!update || launcher.production_preimage==='PRESENT','KRM_CONFIG_ADOPTION_CHANGED');
    const next=update?rows.map((r,i)=>({...r,...(i===1?{sha256:c.launcher_sha256}:{}),preimage_sha256:r.sha256})):
      structuredClone(rows),identity=krmDigest(JSON.stringify(next));
    check(adoptedConfigMatches({config:next,config_mode:'ADOPT',config_identity_sha256:identity,
      ...(update?{config_launcher_update:launcher_update}:{})},b,KRM),'KRM_CONFIG_ADOPTION_CHANGED');
    const adopted=rows.filter((_,i)=>i!==1);
    check(new Set(adopted.map(r=>r.source.toLowerCase())).size===adopted.length &&
      adopted.every((r,i)=>r.source===(i===0?'config/stack.config.psd1':'config/'+r.path)),
      'KRM_CONFIG_ADOPTED_SOURCE_AMBIGUOUS');
    const payloads=adopted.map(r=>{
      const file=at(root,r.path);
      check(fs.lstatSync(file).isFile(),'KRM_CONFIG_ADOPTED_SOURCE_INVALID');
      const bytes=fs.readFileSync(file),size=fs.statSync(file).size;
      check(size===bytes.length && sameHash(krmDigest(bytes),r.sha256),
        'KRM_CONFIG_ADOPTED_BYTES_CHANGED');
      return {source:r.source,bytes,size};
    });
    return {bytes:input,payloads,rows:next,mode:'ADOPT',...(update?{launcher_update}:{}),evidence:{pass:true,mode:'ADOPT',
      unchanged_bytes_preserved:true,config_identity_sha256:identity,...(update?{launcher_update}:{}),
      source_config_sha256:c.source_sha256,preimage_sha256:c.preimage_sha256,sha256:c.sha256}};
  }
  check(!c.mode || c.mode==='APPLY','KRM_CONFIG_MODE_INVALID');
  if(isHuntSafetyHubUpdate(KRM))return prepareHuntSafetyHubUpdate(root,manifest,baseline,KRM,input);
  if(KRM.rollover.hub_package) {
    check(equal(c.changed_keys,['PersistentAgentServiceMapAllowlist','PersistentAgentServiceNpcAllowlist',
      'PersistentAgentRefineNpcAllowlist',
      'PersistentAgentServiceItemAllowlist']) && c.path==='ops/ro-stack/stack.config.psd1' &&
      c.launcher_path==='ops/ro-stack/ro-stack.ps1','KRM_HUB_CONFIG_CONTRACT_INVALID');
    const hub=hubConfigRows(root,KRM.rollover.hub_package,input),launcher=manifest.files.find(r=>r.path===c.launcher_path);
    check(sameHash(krmDigest(hub.bytes),c.sha256) && launcher?.source_class==='GIT_SOURCE' &&
      sameHash(launcher.sha256,c.launcher_sha256),'KRM_HUB_CONFIG_HASH_CHANGED');
    const rows=[{path:c.path,source:'config/stack.config.psd1',sha256:c.sha256,
      preimage_sha256:c.preimage_sha256},
      {path:c.launcher_path,source:'payload/'+c.launcher_path,sha256:c.launcher_sha256,
        preimage_sha256:launcher.production_preimage_sha256},
      ...hub.rows.map(({bytes,...row})=>row)];
    return {bytes:hub.bytes,payloads:[{source:rows[0].source,bytes:hub.bytes},
      ...hub.rows.map(r=>({source:r.source,bytes:r.bytes}))],rows,mode:'APPLY',
      evidence:{pass:true,mode:'APPLY',changed_keys:c.changed_keys,unrelated_bytes_preserved:true,
        hub_package_manifest_sha256:KRM.rollover.hub_package.manifest_sha256,
        source_config_sha256:c.source_sha256,preimage_sha256:c.preimage_sha256,sha256:c.sha256}};
  }
  // HUNT_SETTINGS_V3: the only admitted flag transition is WebHuntSafetyEnabled.
  // Everything else in stack.config.psd1 stays byte-identical.
  if(equal(c.changed_keys,[HUNT_SAFETY_FLAG_KEY])) {
    check(c.path==='ops/ro-stack/stack.config.psd1' && typeof c.value==='boolean','KRM_HUNT_FLAG_CONTRACT_INVALID');
    const bytes=huntSafetyFlagBytes(input,c.value);
    check(sameHash(krmDigest(bytes),c.sha256),'KRM_HUNT_FLAG_HASH_CHANGED');
    const launcher=manifest.files.find(r=>r.path===c.launcher_path);
    check(launcher && launcher.source_class==='GIT_SOURCE' && sameHash(launcher.sha256,c.launcher_sha256),'KRM_CONFIG_LAUNCHER_NOT_ADMITTED');
    return {bytes,mode:'APPLY',rows:[{path:c.path,source:'config/stack.config.psd1',sha256:c.sha256,preimage_sha256:c.preimage_sha256},
      {path:c.launcher_path,source:'payload/'+c.launcher_path,sha256:c.launcher_sha256,preimage_sha256:launcher.production_preimage_sha256}],
      evidence:{pass:true,mode:'APPLY',changed_keys:c.changed_keys,value:c.value,unrelated_bytes_preserved:true,
        source_config_sha256:c.source_sha256,preimage_sha256:c.preimage_sha256,sha256:c.sha256}};
  }
  const before=input.toString('utf8'),accepted=source.toString('utf8');
  const key='PersistentAgentServiceNpcAllowlist';
  const pattern=new RegExp('^([ \\t]*'+key+'[ \\t]*=[ \\t]*)(@\\([^\\r\\n]*\\))','gm');
  const old=[...before.matchAll(pattern)],next=[...accepted.matchAll(pattern)];
  check(old.length===1 && next.length===1 && !/^\s*PersistentAgentRefineNpcAllowlist\s*=/m.test(before),
    'KRM_CONFIG_KEY_AMBIGUOUS');
  const values=s=>{check(/^@\((?:'[^'\r\n]*'(?:,)?)*\)$/.test(s),'KRM_CONFIG_LITERAL_REQUIRED');
    return [...s.matchAll(/'([^']*)'/g)].map(x=>x[1]);};
  check(equal(values(next[0][2]),[...values(old[0][2]),'Hollgrehenn']) &&
    /^\s*PersistentAgentRefineNpcAllowlist\s*=\s*@\('Hollgrehenn'\)\s*$/m.test(accepted),'KRM_CONFIG_CHANGE_SCOPE_INVALID');
  const newline=before.includes('\r\n')?'\r\n':'\n';
  const replacement=old[0][1]+next[0][2]+newline+"  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn')";
  const after=before.replace(old[0][0],replacement),bytes=Buffer.from(after);
  check(after.replace(replacement,old[0][0])===before && sameHash(krmDigest(bytes),c.sha256),'KRM_CONFIG_UNRELATED_BYTES_CHANGED');
  const launcher=manifest.files.find(r=>r.path===c.launcher_path);
  check(launcher && launcher.source_class==='GIT_SOURCE' && sameHash(launcher.sha256,c.launcher_sha256),
    'KRM_CONFIG_LAUNCHER_NOT_ADMITTED');
  return {bytes,rows:[{path:c.path,source:'config/stack.config.psd1',sha256:c.sha256,preimage_sha256:c.preimage_sha256},
    {path:c.launcher_path,source:'payload/'+c.launcher_path,sha256:c.launcher_sha256,preimage_sha256:launcher.production_preimage_sha256}],
    evidence:{pass:true,changed_keys:c.changed_keys,unrelated_bytes_preserved:true,
      source_config_sha256:c.source_sha256,preimage_sha256:c.preimage_sha256,sha256:c.sha256}};
}

export function rolloverRollback(baseline,manifest,config,KRM=historicalKrm,root) {
  const retained=krmAdditiveSqlRetention(KRM),extraPaths=krmNativeConfigPaths(KRM).slice(1).map(p=>'.local/ro-stack/rathena/'+p),extra=KRM.rollover?.native_config_preimages||[];
  check(extra.length===extraPaths.length && extraPaths.every(p=>extra.some(r=>r.path===p)) && new Set(extra.map(r=>r.path)).size===extra.length,'KRM_NATIVE_CONFIG_PREIMAGE_REQUIRED');
  for(const r of extra)check(root && (r.action==='REMOVE_CREATED_PATH' && r.sha256===null?!fs.existsSync(at(root,r.path)):
    r.action==='RESTORE_PREIMAGE' && sameHash(hash(at(root,r.path)),r.sha256)),'KRM_NATIVE_CONFIG_PREIMAGE_CHANGED');
  return {schema_version:'krm-rollback-contract-v1',previous_web_sha:baseline.bundle.release.web_sha,
    previous_native_sha:baseline.bundle.release.native_sha,previous_receipt:baseline.predecessor.journal,
    predecessor_bundle_sha256:baseline.predecessor.bundle_sha256,
    native_preimages:krmNativeRollbackRows([...baseline.bundle.native.map(({path,sha256})=>({path,sha256})),...extra.map(r=>({...r}))]),
    web_preimages:manifest.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256,
      action:r.production_preimage==='ABSENT'?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})).concat((manifest.removed_files||[]).map(r=>({path:r.path,sha256:r.before_sha256,action:'RESTORE_PREIMAGE'}))),
    config_preimages:configPreimages({config:config.rows,config_mode:config.mode,
      ...(config.launcher_update?{config_launcher_update:config.launcher_update}:{})}).map(r=>({path:r.path,sha256:r.preimage_sha256,
      // Adopted rows are already the predecessor's applied state; rollback restores them.
      action:r.preimage_sha256===null?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})),
    sql:KRM.rollback.sql,sql_paths:KRM.sql.map(r=>r.path),automatic_destructive_sql:false,lease_release:KRM.rollback.lease_release,
    ...(retained?{additive_sql_retention:retained}:{})};
}
