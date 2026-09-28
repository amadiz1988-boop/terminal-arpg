import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { KRM } from './krm-release-identity.mjs';

export const STATE = '.local/ro-stack/production-deployment-state.json';
export const STAGES = ['sql-0','sql-1','sql-2','native','assets','web'];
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
export function verifyKrmFinalReceipt(receipt,root,{currentBytes=true}={}) {
  check(receipt?.schema_version==='krm-deployment-receipt-v1' && receipt.result==='PROMOTED' &&
    equal(receipt.release,identities()) && receipt.live_acceptance_results?.pass===true,'KRM_TERMINAL_IDENTITY_INVALID');
  const bundle=verifyReference(root,receipt.bundle);
  check(bundle.schema_version==='krm-admitted-bundle-v1' && equal(bundle.release,receipt.release),'KRM_TERMINAL_BUNDLE_INVALID');
  const admission=verifyReference(path.dirname(at(root,receipt.bundle.path)),bundle.preflight);
  check(admission.eligible===true,'KRM_TERMINAL_ADMISSION_INVALID');
  for(const stage of STAGES) {
    const r=verifyReference(root,receipt.stages[stage]);
    check(r.result==='COMPLETE' && r.stage===stage && r.transaction_id===receipt.transaction_id &&
      r.lease_id===receipt.lease_id && sameHash(r.bundle_sha256,receipt.bundle.sha256),'KRM_TERMINAL_STAGE_INVALID');
    if(stage==='assets'||stage==='web') {
      const p=verifyReference(root,r.actual.receipt);
      check(p.result==='COMPLETE' && p.phase===stage && p.transaction_id===receipt.transaction_id &&
        p.lease_id===receipt.lease_id && sameHash(p.bundle_sha256,receipt.bundle.sha256),'KRM_TERMINAL_PAYLOAD_INVALID');
    }
  }
  const rollback=verifyReference(root,receipt.rollback_contract);
  check(rollback.automatic_destructive_sql===false && rollback.sql===KRM.rollback.sql,'KRM_TERMINAL_ROLLBACK_INVALID');
  for(const r of [...rollback.native_preimages,...rollback.web_preimages.filter(r=>r.sha256!==null)])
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
  if(currentBytes) assertFiles(root,[...bundle.native,...bundle.files]);
  return true;
}
