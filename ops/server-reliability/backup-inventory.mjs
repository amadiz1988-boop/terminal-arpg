import { lstat } from 'node:fs/promises';
import { iso } from './incident-model.mjs';

// Inspect only explicit configured paths; absence is scoped to these paths.
export async function inventoryTarget(target,{now=Date.now(),stat=lstat}={}) {
  if(!target?.name||!Array.isArray(target.paths)||!target.paths.length)throw new Error('BACKUP_TARGET_INVALID');
  const checks=[];
  for(const path of target.paths) {
    try {const s=await stat(path);checks.push({path,status:s.isSymbolicLink()?'REPARSE_REJECTED':'EXISTS',size:s.isFile()?s.size:null});}
    catch(e){checks.push({path,status:e.code==='ENOENT'?'MISSING':'UNKNOWN'});}
  }
  const allMissing=checks.every(c=>c.status==='MISSING');
  const r=target.receipt;
  const valid=r?.result==='PASS'&&iso(r.completedAt)&&Date.parse(r.completedAt)<=now&&Number.isFinite(r.size)&&r.size>0&&/^[a-f0-9]{64}$/.test(r.sha256??'');
  return {BACKUP_TARGET:target.name,STATUS:allMissing?'MISSING':valid?'REPORTED_SUCCESS':'UNKNOWN',
    SCOPE:'EXACT_CONFIGURED_PATHS_ONLY',GLOBAL_BACKUP_STATUS:'UNKNOWN',CHECKS:checks,
    LAST_BACKUP:valid?r.completedAt:null,LAST_SUCCESS:valid?r.completedAt:null,
    AGE:valid?now-Date.parse(r.completedAt):null,SIZE:valid?r.size:null,HASH:valid?r.sha256:null,
    DESTINATION:valid?r.destination??'UNKNOWN':'UNKNOWN',ENCRYPTED:valid?r.encrypted??'UNKNOWN':'UNKNOWN',
    RETENTION:valid?r.retention??'UNKNOWN':'UNKNOWN',RESTORE_TESTED:'NOT_VERIFIED',
    HEALTH:allMissing?'UNHEALTHY':'UNKNOWN',OBSERVED_TIME:new Date(now).toISOString()};
}
