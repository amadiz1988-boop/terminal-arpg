import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { KRM } from './krm-release-identity.mjs';

export const STATE = '.local/ro-stack/production-deployment-state.json';
export const STAGES = ['sql-0','sql-1','sql-2','native','assets','web'];
export const stagesFor = b => b.predecessor ? ['sql-0','sql-1','sql-2','config','native','assets','web'] : STAGES;
export const phaseRows = (b,s) => s==='native'?b.native:s==='config'?b.config:
  b.files.filter(r=>(s==='assets')===(r.source_class==='PRIVATE_ASSET_RELEASE') &&
    !(b.config||[]).some(c=>c.path.toLowerCase()===r.path.toLowerCase()));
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
export const identities = () => ({web_sha:KRM.web.accepted_source_sha,native_sha:KRM.native.accepted_source_sha,asset_sha:KRM.assets.git_sha});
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
export function verifyReference(root,ref) {
  check(ref && sameHash(hash(at(root,ref.path)),ref.sha256),'KRM_EVIDENCE_HASH_CHANGED');
  return read(at(root,ref.path));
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
  const p=bundle.predecessor;
  check(p && ref?.path && ref.sha256,'KRM_PREDECESSOR_EVIDENCE_REQUIRED');
  const matches=[p.journal,...p.history].filter(r=>r.original_path===ref.path && sameHash(r.sha256,ref.sha256));
  check(matches.length>0 && matches.every(r=>r.path===matches[0].path),'KRM_PREDECESSOR_EVIDENCE_NOT_SEALED');
  return {value:verifyReference(base,matches[0]),ref:matches[0]};
}
export function verifyAdoption(bundle,base,stage,actual) {
  const p=bundle.predecessor,j=verifyReference(base,p.journal),lease=verifyReference(base,p.lease);
  check(['sql-0','sql-1','sql-2','assets'].includes(stage) && actual?.reused_from?.transaction_id===p.transaction_id &&
    sameHash(actual.reused_from.bundle_sha256,p.bundle_sha256) && equal(actual.reused_from.receipt,j.stages[stage]),
    'KRM_ADOPTION_IDENTITY_INVALID');
  const r=predecessorEvidence(bundle,base,j.stages[stage]).value;
  check(r.result==='COMPLETE' && r.stage===stage && r.transaction_id===p.transaction_id && r.lease_id===lease.lease_id &&
    r.owner_task_id===KRM.owner && sameHash(r.bundle_sha256,p.bundle_sha256),'KRM_ADOPTED_STAGE_INVALID');
  const oldBundle=predecessorEvidence(bundle,base,{path:'.local/ro-stack/krm-transactions/'+p.transaction_id+'/bundle/bundle.json',
    sha256:p.bundle_sha256}).value;
  if(stage.startsWith('sql-')) {
    const i=Number(stage.slice(4));check(equal(oldBundle.sql[i],bundle.sql[i]) && r.actual.state==='AFTER','KRM_ADOPTED_SQL_INVALID');
  } else {
    const payload=predecessorEvidence(bundle,base,r.actual.receipt).value,rows=phaseRows(bundle,stage);
    check(payload.result==='COMPLETE' && payload.phase===stage && payload.transaction_id===p.transaction_id &&
      payload.lease_id===lease.lease_id && payload.owner_task_id===KRM.owner && sameHash(payload.bundle_sha256,p.bundle_sha256) &&
      payload.files?.length===rows.length && new Set(payload.files.map(x=>x.path)).size===rows.length &&
      rows.every(x=>payload.files.some(y=>y.path===x.path && sameHash(x.sha256,y.sha256))),'KRM_ADOPTED_PAYLOAD_INVALID');
  }
  return r;
}
export function verifyKrmFinalReceipt(receipt,root,{currentBytes=true}={}) {
  check(receipt?.schema_version==='krm-deployment-receipt-v1' && receipt.result==='PROMOTED' &&
    equal(receipt.release,identities()) && receipt.live_acceptance_results?.pass===true,'KRM_TERMINAL_IDENTITY_INVALID');
  const bundle=verifyReference(root,receipt.bundle);
  check(bundle.schema_version==='krm-admitted-bundle-v1' && equal(bundle.release,receipt.release),'KRM_TERMINAL_BUNDLE_INVALID');
  const admission=verifyReference(path.dirname(at(root,receipt.bundle.path)),bundle.preflight);
  check(admission.eligible===true,'KRM_TERMINAL_ADMISSION_INVALID');
  const bundleRoot=path.dirname(at(root,receipt.bundle.path));
  if(bundle.predecessor)check(sameHash(receipt.config_identity_sha256,bundle.config_identity_sha256) &&
    Number.isSafeInteger(receipt.fencing_generation) && receipt.fencing_generation>0,'KRM_TERMINAL_FENCE_INVALID');
  if(bundle.predecessor) {
    const h=verifyReference(root,receipt.handoff),intent=verifyReference(root,h.intent),old=verifyReference(bundleRoot,bundle.predecessor.lease);
    check(h.transaction_id===receipt.transaction_id && h.lease_id===receipt.lease_id && h.lease_id===old.lease_id &&
      sameHash(h.bundle_sha256,receipt.bundle.sha256) && sameHash(h.config_identity_sha256,bundle.config_identity_sha256) &&
      h.fencing_generation===receipt.fencing_generation && h.fencing_generation===(old.fencing_generation??0)+1 &&
      equal(intent.original.lease,old) && intent.next.lease.transaction_id===receipt.transaction_id &&
      intent.next.lease.fencing_generation===h.fencing_generation,'KRM_TERMINAL_HANDOFF_INVALID');
  }
  for(const stage of stagesFor(bundle)) {
    const r=verifyReference(root,receipt.stages[stage]);
    check(r.result==='COMPLETE' && r.stage===stage && r.transaction_id===receipt.transaction_id &&
      r.lease_id===receipt.lease_id && sameHash(r.bundle_sha256,receipt.bundle.sha256),'KRM_TERMINAL_STAGE_INVALID');
    if(bundle.predecessor)check(r.fencing_generation===receipt.fencing_generation &&
      sameHash(r.config_identity_sha256,receipt.config_identity_sha256),'KRM_TERMINAL_STAGE_FENCE_INVALID');
    if(r.actual.reused_from)verifyAdoption(bundle,bundleRoot,stage,r.actual);
    else if(stage==='config')check(sameHash(r.actual.config_identity_sha256,bundle.config_identity_sha256) &&
      equal(r.actual.files,bundle.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
      'KRM_TERMINAL_CONFIG_INVALID');
    else if(stage==='assets'||stage==='web') {
      const p=verifyReference(root,r.actual.receipt);
      check(p.result==='COMPLETE' && p.phase===stage && p.transaction_id===receipt.transaction_id &&
        p.lease_id===receipt.lease_id && sameHash(p.bundle_sha256,receipt.bundle.sha256),'KRM_TERMINAL_PAYLOAD_INVALID');
      if(bundle.predecessor)check(p.fencing_generation===receipt.fencing_generation &&
        sameHash(p.config_identity_sha256,bundle.config_identity_sha256),'KRM_TERMINAL_PAYLOAD_FENCE_INVALID');
    }
  }
  const rollback=verifyReference(root,receipt.rollback_contract);
  check(rollback.automatic_destructive_sql===false && rollback.sql===KRM.rollback.sql,'KRM_TERMINAL_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages,...rollback.web_preimages.filter(r=>r.sha256!==null),...(rollback.config_preimages||[])])
    check(r.backup_path && sameHash(hash(at(root,r.backup_path)),r.sha256),'KRM_TERMINAL_BACKUP_CHANGED');
  const a=verifyReference(root,receipt.acceptance),base=path.dirname(at(root,receipt.acceptance.path));
  check(a.schema_version==='krm-acceptance-v1' && a.transaction_id===receipt.transaction_id && a.lease_id===receipt.lease_id &&
    sameHash(a.bundle_sha256,receipt.bundle.sha256) && equal(a.release,identities()),'KRM_TERMINAL_ACCEPTANCE_INVALID');
  for(const key of ['functional','browser','user_visual']) {
    check(a.gates?.[key]?.pass===true,'KRM_TERMINAL_ACCEPTANCE_GATE_MISSING');
    const proof=verifyReference(base,a.gates[key].evidence);
    check(proof.pass===true && equal(proof.release,identities()) && (key==='user_visual'||proof.transaction_id===receipt.transaction_id),
      'KRM_TERMINAL_ACCEPTANCE_EVIDENCE_CHANGED');
  }
  if(currentBytes) assertFiles(root,[...bundle.native,...bundle.files,...(bundle.config||[])]);
  return true;
}
