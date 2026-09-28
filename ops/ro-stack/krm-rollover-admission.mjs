import fs from 'node:fs';
import path from 'node:path';
import { KRM,krmDigest } from './krm-release-identity.mjs';
import { STATE,STAGES,at,read,hash,check,sameHash,equal,reference,verifyReference,assertFiles } from './krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from './krm-successor-contract.mjs';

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
  assertFiles(root,[...b.native,...b.files]);
  const history=[reference(root,journalFile),reference(root,bundleFile)];
  for(const s of STAGES) {
    const ref=j.stages[s],r=verifyReference(root,ref);history.push(ref);
    check(r.stage===s && r.result==='COMPLETE' && r.transaction_id===spec.transaction_id &&
      r.lease_id===lease.lease_id && r.owner_task_id===KRM.owner && sameHash(r.bundle_sha256,spec.bundle_sha256),
      'KRM_PREDECESSOR_STAGE_INVALID:'+s);
    if(s.startsWith('sql-')) {
      const i=Number(s.slice(4)),sql=b.sql[i];
      check(sql.path===KRM.sql[i].path && sameHash(sql.sha256,KRM.sql[i].git_blob_sha256) &&
        r.actual.state==='AFTER' && sameHash(r.actual.evidence.sha256,sql.sha256),'KRM_PREDECESSOR_SQL_IDENTITY_CHANGED');
    } else if(s==='assets'||s==='web') {
      const payload=verifyReference(root,r.actual.receipt);history.push(r.actual.receipt);
      const rows=b.files.filter(x=>(s==='assets')===(x.source_class==='PRIVATE_ASSET_RELEASE'));
      check(payload.result==='COMPLETE' && payload.phase===s && payload.transaction_id===spec.transaction_id &&
        payload.lease_id===lease.lease_id && sameHash(payload.bundle_sha256,spec.bundle_sha256) &&
        payload.files.length===rows.length && new Set(payload.files.map(x=>x.path)).size===rows.length &&
        rows.every(x=>payload.files.some(y=>y.path===x.path && sameHash(y.sha256,x.sha256))),
        'KRM_PREDECESSOR_PAYLOAD_RECEIPT_INVALID');
      for(const x of payload.files.filter(x=>x.preimage_sha256!==null))
        check(x.backup_path && sameHash(hash(at(root,x.backup_path)),x.preimage_sha256),'KRM_PREDECESSOR_PAYLOAD_BACKUP_CHANGED');
    }
  }
  const oldAssets=b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
  const nextAssets=manifest.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
  check(nextAssets.length===oldAssets.length && nextAssets.every(r=>oldAssets.some(x=>x.path===r.path && sameHash(x.sha256,r.sha256))),
    'KRM_ROLLOVER_ASSET_IDENTITY_CHANGED');
  const rollback=verifyReference(root,j.rollback);history.push(j.rollback);
  check(rollback.automatic_destructive_sql===false && rollback.sql===KRM.rollback.sql,'KRM_PREDECESSOR_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages,...rollback.web_preimages.filter(r=>r.sha256!==null)])
    check(r.backup_path && sameHash(hash(at(root,r.backup_path)),r.sha256),'KRM_PREDECESSOR_ROLLBACK_CHANGED');
  // Failure records stay in place, with their exact bytes covered by admission.
  const failures=at(root,tx+'/failures');
  if(fs.existsSync(failures))for(const name of fs.readdirSync(failures).sort()) {
    const file=at(failures,name);check(fs.lstatSync(file).isFile(),'KRM_FAILURE_HISTORY_INVALID');history.push(reference(root,file));
  }
  const predecessor={transaction_id:spec.transaction_id,bundle_sha256:spec.bundle_sha256,
    journal:reference(root,journalFile),lease:reference(root,at(root,KRM_LEASE)),
    pending:reference(root,at(root,KRM_PENDING)),state:reference(root,at(root,STATE)),history};
  return {state,stateHash:hash(at(root,STATE)),receipt:j,predecessor,bundle:b,productionHashesMatch:true};
}

// Only the two authorized keys are changed. Everything else, including BOM,
// comments, line endings and Production-specific overrides, is preserved.
export function prepareRolloverConfig(root,sourceRoot,manifest) {
  const c=KRM.rollover?.config;check(c,'KRM_ROLLOVER_CONFIG_REQUIRED');
  const input=fs.readFileSync(at(root,c.path)),source=fs.readFileSync(at(sourceRoot,c.path));
  check(sameHash(krmDigest(input),c.preimage_sha256) && sameHash(krmDigest(source),c.source_sha256),
    'KRM_CONFIG_SOURCE_OR_PREIMAGE_CHANGED');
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
  return {schema_version:'krm-rollback-contract-v1',previous_web_sha:baseline.bundle.release.web_sha,
    previous_native_sha:baseline.bundle.release.native_sha,previous_receipt:baseline.predecessor.journal,
    predecessor_bundle_sha256:baseline.predecessor.bundle_sha256,
    native_preimages:baseline.bundle.native.map(({path,sha256})=>({path,sha256})),
    web_preimages:manifest.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256,
      action:r.production_preimage==='ABSENT'?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})),
    config_preimages:config.rows.map(r=>({path:r.path,sha256:r.preimage_sha256,action:'RESTORE_PREIMAGE'})),
    sql:KRM.rollback.sql,sql_paths:KRM.sql.map(r=>r.path),automatic_destructive_sql:false,lease_release:KRM.rollback.lease_release};
}
