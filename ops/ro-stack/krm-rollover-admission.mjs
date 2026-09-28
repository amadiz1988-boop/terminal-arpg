import fs from 'node:fs';
import path from 'node:path';
import { KRM,krmDigest,krmAdditiveSqlRetention } from './krm-release-identity.mjs';
import { STATE,stagesFor,phaseRows,at,read,hash,check,sameHash,equal,reference,verifyReference,assertFiles,verifyAdoption } from './krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from './krm-successor-contract.mjs';

const serviceAssets=[
  'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp',
  'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4'];
export function inspectRolloverAssetDelta(previous,next) {
  const old=previous.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE'),current=next.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE');
  const byPath=new Map(current.map(x=>[x.path,x]));
  check(new Set(current.map(x=>x.path.toLowerCase())).size===current.length &&
    new Set(old.map(x=>x.path.toLowerCase())).size===old.length,'KRM_ASSET_DELTA_DUPLICATE');
  check(old.every(x=>sameHash(byPath.get(x.path)?.sha256,x.sha256)),'KRM_ROLLOVER_ASSET_IDENTITY_CHANGED');
  const oldPaths=new Set(old.map(x=>x.path)),added=current.filter(x=>!oldPaths.has(x.path));
  if(!added.length)return null;
  check(added.length===2 && added.every(x=>serviceAssets.includes(x.path) &&
    KRM.assets.additional_paths.some(y=>y.relative_path===x.path && sameHash(y.sha256,x.sha256)) &&
    (Object.hasOwn(x,'preimage_sha256')?x.preimage_sha256===null:x.production_preimage==='ABSENT')),
    'KRM_ASSET_DELTA_NOT_ADMITTED');
  const identity=xs=>xs.map(({path,sha256})=>({path,sha256:sha256.toLowerCase()})).sort((a,b)=>a.path.localeCompare(b.path));
  return {schema_version:'krm-asset-delta-v1',adopted:identity(old),added:identity(added)};
}

export function verifyKrmCompositeAssetExtension(previous,next) {
  check(Array.isArray(previous?.assets) && Array.isArray(next?.assets),'KRM_COMPOSITE_MANIFEST_REQUIRED');
  const rows=next.assets,byPath=new Map(rows.map(x=>[x.relative_path,x]));
  check(new Set(rows.map(x=>x.relative_path.toLowerCase())).size===rows.length &&
    new Set(previous.assets.map(x=>x.relative_path.toLowerCase())).size===previous.assets.length,'KRM_ASSET_DELTA_DUPLICATE');
  check(previous.assets.every(x=>equal(x,byPath.get(x.relative_path))),'KRM_COMPOSITE_METADATA_CHANGED');
  const asFiles=assets=>assets.map(x=>({path:x.relative_path,sha256:x.sha256,source_class:'PRIVATE_ASSET_RELEASE',preimage_sha256:null}));
  const delta=inspectRolloverAssetDelta(asFiles(previous.assets),asFiles(rows));
  check(delta && rows.length===previous.assets.length+2,'KRM_COMPOSITE_ADDITIONS_REQUIRED');
  for(const row of rows.filter(x=>delta.added.some(y=>y.path===x.relative_path))) {
    const pinned=KRM.assets.additional_paths.find(x=>x.relative_path===row.relative_path);
    check(Number.isSafeInteger(row.size) && row.size>0 && row.size===pinned.size,'KRM_COMPOSITE_ADDITION_SIZE_CHANGED');
  }
  return delta;
}

// Collect exact hash-bound references, including each nested copied history.
export function inspectAppliedRolloverHistory(root,b,j,lease,bundleHash,transactionId,{testMode=false}={}) {
  const tx='.local/ro-stack/krm-transactions/'+transactionId,base=at(root,tx+'/bundle'),history=[];
  for(const ref of [b.preflight,b.manifest,b.baseline,b.native_build,...Object.values(b.asset_component||{})].filter(Boolean)) {
    verifyReference(base,ref);history.push(reference(root,at(base,ref.path)));
  }
  if(b.predecessor)for(const ref of [b.predecessor.journal,b.predecessor.lease,b.predecessor.pending,b.predecessor.state,...b.predecessor.history]) {
    verifyReference(base,ref);history.push(reference(root,at(base,ref.path)));
  }
  if(b.predecessor)for(const ref of [b.predecessor.journal,...b.predecessor.history]) {
    check(ref.original_path && sameHash(hash(at(root,ref.original_path)),ref.sha256),'KRM_PREDECESSOR_HISTORY_CHANGED');
    history.push({path:ref.original_path,sha256:ref.sha256});
  }
  for(const s of stagesFor(b)) {
    const ref=j.stages[s],r=verifyReference(root,ref);history.push(ref);
    check(r.stage===s && r.result==='COMPLETE' && r.transaction_id===transactionId &&
      r.lease_id===lease.lease_id && r.owner_task_id===KRM.owner && sameHash(r.bundle_sha256,bundleHash),
      'KRM_PREDECESSOR_STAGE_INVALID:'+s);
    if(b.predecessor)check(r.fencing_generation===lease.fencing_generation &&
      sameHash(r.config_identity_sha256,b.config_identity_sha256),'KRM_PREDECESSOR_STAGE_FENCE_INVALID');
    if(r.actual.reused_from)verifyAdoption(b,base,s,r.actual);
    if(s.startsWith('sql-')) {
      const i=Number(s.slice(4)),sql=b.sql[i];
      check(sql.path===KRM.sql[i]?.path && (testMode || sameHash(sql.sha256,KRM.sql[i].git_blob_sha256)),
        'KRM_PREDECESSOR_SQL_IDENTITY_CHANGED');
      if(!r.actual.reused_from)check(r.actual.state==='AFTER' && (testMode || sameHash(r.actual.evidence.sha256,sql.sha256)),
        'KRM_PREDECESSOR_SQL_IDENTITY_CHANGED');
    } else if(s==='config') {
      if(!r.actual.reused_from)check(sameHash(r.actual.config_identity_sha256,b.config_identity_sha256) &&
        equal(r.actual.files,b.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
        'KRM_PREDECESSOR_CONFIG_INVALID');
    } else if((s==='assets'||s==='web') && !r.actual.reused_from) {
      if(s==='assets' && b.asset_delta)verifyAdoption(b,base,s,r.actual.adoption);
      const payload=verifyReference(root,r.actual.receipt);history.push(r.actual.receipt);
      const rows=phaseRows(b,s);
      check(payload.result==='COMPLETE' && payload.phase===s && payload.transaction_id===transactionId &&
        payload.lease_id===lease.lease_id && payload.owner_task_id===KRM.owner && sameHash(payload.bundle_sha256,bundleHash) &&
        payload.files.length===rows.length && new Set(payload.files.map(x=>x.path.toLowerCase())).size===rows.length &&
        rows.every(x=>payload.files.some(y=>y.path===x.path && sameHash(y.sha256,x.sha256))),
        'KRM_PREDECESSOR_PAYLOAD_RECEIPT_INVALID');
      if(b.predecessor)check(payload.fencing_generation===lease.fencing_generation &&
        sameHash(payload.config_identity_sha256,b.config_identity_sha256),'KRM_PREDECESSOR_PAYLOAD_FENCE_INVALID');
      for(const x of payload.files.filter(x=>x.preimage_sha256!==null))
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
  if(b.predecessor) {
    const completeFile=at(root,tx+'/handoff.complete.json'),complete=read(completeFile),intent=verifyReference(root,j.handoff);
    history.push(j.handoff,reference(root,completeFile));
    const priorLease=verifyReference(base,b.predecessor.lease);
    check(equal(complete.intent,j.handoff) && equal(intent.next.lease,lease) && equal(intent.original.lease,priorLease) &&
      complete.transaction_id===transactionId && complete.lease_id===lease.lease_id && sameHash(complete.bundle_sha256,bundleHash) &&
      complete.fencing_generation===lease.fencing_generation && lease.fencing_generation===(priorLease.fencing_generation??0)+1 &&
      sameHash(complete.config_identity_sha256,b.config_identity_sha256),'KRM_PREDECESSOR_HANDOFF_INVALID');
  }
  const failures=at(root,tx+'/failures');
  if(fs.existsSync(failures))for(const name of fs.readdirSync(failures).sort()) {
    const file=at(failures,name);check(fs.lstatSync(file).isFile(),'KRM_FAILURE_HISTORY_INVALID');
    history.push(reference(root,file));
  }
  return [...new Map(history.map(r=>[r.path,r])).values()];
}

// Admission reads the applied predecessor; it never closes, rewrites, or
// retrospectively accepts that failed deployment.
export function inspectRolloverPredecessor(root,manifest) {
  const spec=KRM.rollover?.predecessor;
  check(spec && /^[A-Za-z0-9_-]+$/.test(spec.transaction_id),'KRM_ROLLOVER_AUTHORITY_REQUIRED');
  const tx='.local/ro-stack/krm-transactions/'+spec.transaction_id;
  const journalFile=at(root,tx+'/journal.json'),j=read(journalFile);
  check(sameHash(hash(journalFile),spec.journal_sha256),'KRM_PREDECESSOR_JOURNAL_CHANGED');
  const bundleFile=at(root,tx+'/bundle/bundle.json');
  check(sameHash(hash(bundleFile),spec.bundle_sha256),'KRM_PREDECESSOR_BUNDLE_CHANGED');
  const b=read(bundleFile),base=path.dirname(bundleFile);
  check(j.status==='APPLIED' && j.revision===spec.journal_revision && j.transaction_id===spec.transaction_id &&
    j.owner_task_id===KRM.owner && sameHash(j.bundle_sha256,spec.bundle_sha256) &&
    equal(b.release,spec.release),'KRM_PREDECESSOR_NOT_APPLIED');
  for(const p of ['final-receipt.json','closed.json','lease-released.json'])
    check(!fs.existsSync(at(root,tx+'/'+p)),'KRM_PREDECESSOR_ALREADY_TERMINAL');
  const lease=read(at(root,KRM_LEASE)),pending=read(at(root,KRM_PENDING)),state=read(at(root,STATE));
  check(lease.status==='ACTIVE' && lease.lease_id===spec.lease_id && equal(lease,j.lease) &&
    lease.transaction_id===spec.transaction_id && lease.owner_task_id===KRM.owner &&
    sameHash(lease.bundle_sha256,spec.bundle_sha256) && pending.transaction_id===spec.transaction_id &&
    pending.lease_id===lease.lease_id && pending.owner_task_id===KRM.owner &&
    sameHash(pending.bundle_sha256,spec.bundle_sha256) && equal(pending.release,b.release) &&
    state.production_drift==='OPEN' && state.pending_krm_transaction===spec.transaction_id &&
    state.drift_reason==='KRM_SUCCESSOR_PENDING','KRM_PREDECESSOR_FENCE_CHANGED');
  const admission=verifyReference(base,b.preflight);
  check(admission.eligible===true && sameHash(admission.admission_manifest_sha256,b.manifest.sha256),
    'KRM_PREDECESSOR_ADMISSION_INVALID');
  const previousManifest=verifyReference(base,b.manifest);
  check(previousManifest.files.length===b.files.length && b.files.every(r=>previousManifest.files.some(x=>x.path===r.path &&
    sameHash(x.sha256,r.sha256))),'KRM_PREDECESSOR_PAYLOAD_BINDING_INVALID');
  const byPath=new Map(manifest.files.map(r=>[r.path,r]));
  check(byPath.size===manifest.files.length && b.files.every(r=>sameHash(byPath.get(r.path)?.production_preimage_sha256,r.sha256)),
    'KRM_PREDECESSOR_PATH_NOT_PRESERVED');
  assertFiles(root,[...b.native,...b.files,...(b.config||[])]);
  const history=[reference(root,journalFile),reference(root,bundleFile)];
  history.push(...inspectAppliedRolloverHistory(root,b,j,lease,spec.bundle_sha256,spec.transaction_id));
  if(KRM.rollover?.native_mode==='ADOPT')check(history.some(r=>r.path===tx+'/operational-recovery/result.json') &&
    history.some(r=>r.path===tx+'/operational-recovery/attempt.json') &&
    history.some(r=>r.path===tx+'/operational-recovery/generation.json'),'KRM_NATIVE_RECOVERY_HISTORY_REQUIRED');
  const assetDelta=inspectRolloverAssetDelta(b.files,manifest.files);
  const rollback=verifyReference(root,j.rollback);history.push(j.rollback);
  check(rollback.automatic_destructive_sql===false && rollback.sql===KRM.rollback.sql,'KRM_PREDECESSOR_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages,...rollback.web_preimages.filter(r=>r.sha256!==null),...(rollback.config_preimages||[])])
    check(r.backup_path && sameHash(hash(at(root,r.backup_path)),r.sha256),'KRM_PREDECESSOR_ROLLBACK_CHANGED');
  // Failure records stay in place, with their exact bytes covered by admission.
  const failures=at(root,tx+'/failures');
  if(fs.existsSync(failures))for(const name of fs.readdirSync(failures).sort()) {
    const file=at(failures,name);check(fs.lstatSync(file).isFile(),'KRM_FAILURE_HISTORY_INVALID');history.push(reference(root,file));
  }
  const predecessor={transaction_id:spec.transaction_id,bundle_sha256:spec.bundle_sha256,
    journal:reference(root,journalFile),lease:reference(root,at(root,KRM_LEASE)),
    pending:reference(root,at(root,KRM_PENDING)),state:reference(root,at(root,STATE)),history};
  return {state,stateHash:hash(at(root,STATE)),receipt:j,predecessor,bundle:b,assetDelta,productionHashesMatch:true};
}

// Only the two authorized keys are changed. Everything else, including BOM,
// comments, line endings and Production-specific overrides, is preserved.
export function prepareRolloverConfig(root,sourceRoot,manifest,baseline) {
  const c=KRM.rollover?.config;check(c,'KRM_ROLLOVER_CONFIG_REQUIRED');
  const input=fs.readFileSync(at(root,c.path)),source=fs.readFileSync(at(sourceRoot,c.path));
  check(sameHash(krmDigest(input),c.preimage_sha256) && sameHash(krmDigest(source),c.source_sha256),
    'KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED');
  if(c.mode==='ADOPT') {
    const b=baseline?.bundle,rows=b?.config,launcher=manifest.files.find(r=>r.path===c.launcher_path);
    check(rows?.length===2 && sameHash(b.config_identity_sha256,krmDigest(JSON.stringify(rows))) &&
      rows[0].path===c.path && sameHash(rows[0].sha256,c.sha256) && sameHash(c.sha256,c.preimage_sha256) &&
      rows[1].path===c.launcher_path && sameHash(rows[1].sha256,c.launcher_sha256) &&
      launcher?.source_class==='GIT_SOURCE' && sameHash(launcher.sha256,c.launcher_sha256) &&
      sameHash(launcher.production_preimage_sha256,c.launcher_sha256),'KRM_CONFIG_ADOPTION_CHANGED');
    assertFiles(root,rows);
    return {bytes:input,rows:structuredClone(rows),mode:'ADOPT',evidence:{pass:true,mode:'ADOPT',
      unchanged_bytes_preserved:true,config_identity_sha256:b.config_identity_sha256,
      source_config_sha256:c.source_sha256,preimage_sha256:c.preimage_sha256,sha256:c.sha256}};
  }
  check(!c.mode || c.mode==='APPLY','KRM_CONFIG_MODE_INVALID');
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

export function rolloverRollback(baseline,manifest,config) {
  const retained=krmAdditiveSqlRetention();
  return {schema_version:'krm-rollback-contract-v1',previous_web_sha:baseline.bundle.release.web_sha,
    previous_native_sha:baseline.bundle.release.native_sha,previous_receipt:baseline.predecessor.journal,
    predecessor_bundle_sha256:baseline.predecessor.bundle_sha256,
    native_preimages:baseline.bundle.native.map(({path,sha256})=>({path,sha256})),
    web_preimages:manifest.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256,
      action:r.production_preimage==='ABSENT'?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})),
    config_preimages:config.rows.map(r=>({path:r.path,sha256:config.mode==='ADOPT'?r.sha256:r.preimage_sha256,action:'RESTORE_PREIMAGE'})),
    sql:KRM.rollback.sql,sql_paths:KRM.sql.map(r=>r.path),automatic_destructive_sql:false,lease_release:KRM.rollback.lease_release,
    ...(retained?{additive_sql_retention:retained}:{})};
}
