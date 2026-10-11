import path from 'node:path';
import {isDeepStrictEqual as same} from 'node:util';
import {sealReleaseData,dataHash} from './krm-release-data.mjs';
import {canonicalLiveAuthority,REPOSITORY} from './krm-v2-authority.mjs';
export const CF970=Object.freeze({transaction_id:'PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012',
  owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',producer:'60144afc616ca58e42fc76f7d8ce8c3632a90df2',
  fingerprint:'773EB922234405D4DA6E119A148F2857E78A10D64297900F159F05D62A678D5A',
  bundle_sha256:'CF970889E1D198E8112C917FEA661917C32DB599036ED95F741206716773C121',
  producer_release_sha256:'9145193000B1248505A09C6D0B7947742092CBA2870D46862F839090D36EF30E',
  release_digest:'C2748455082C3D08772E6B3E01A27D81625CA6E313E4CD69748511D186F20896',
  authority_sha:'6eb96b3d58993e8ab3abc12abd42e0ee242bb5fc'});
export const CF970_SCHEMA='hunt-cf970-unstarted-executor-continuation-v1';
export const CF970_PATHS=Object.freeze(['ops/ro-stack/krm-executor-contract.mjs','ops/ro-stack/krm-release-bundle.mjs',
  'ops/ro-stack/krm-v2-authority.mjs','ops/ro-stack/krm-hunt-cf970-continuation.mjs','ops/ro-stack/krm-rollover.mjs','ops/ro-stack/krm-release-executor.mjs',
  'ops/ro-stack/tests/test-krm-composite-predecessor.mjs','ops/ro-stack/tests/test-krm-hunt-cf970-continuation.mjs']);
const check=(v,code)=>{if(!v)throw Error('V2_CF970_'+code);};
const hex=(v,n)=>new RegExp('^[a-f0-9]{'+n+'}$','i').test(v||'');
const hash=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toUpperCase()===b.toUpperCase();
export function validateCF970Continuation(d,authority,facts,action){
  const x=authority.release_admissions?.[d.release_id]?.executor_continuation;
  if(x?.schema_version!==CF970_SCHEMA)return null;
  check(same(x.original,CF970)&&d.release_id===CF970.transaction_id&&d.owner_task_id===CF970.owner&&
    d.digest===CF970.release_digest&&hash(d.cutover.bundle_sha256,CF970.bundle_sha256)&&
    d.cutover.executor_exact_sha===CF970.producer&&hash(d.executor.sha256,CF970.fingerprint),'ORIGINAL');
  check(hex(x.executor_sha,40)&&x.executor_sha!==CF970.producer&&x.executor_sha===authority.tooling_sha&&
    x.executor_sha===facts.head&&x.executor_sha===facts.remote_tooling_sha&&facts.clean===true&&
    facts.repository===REPOSITORY&&hex(x.fingerprint,64)&&hash(x.fingerprint,facts.fingerprint)&&
    hash(x.fingerprint,authority.executor_fingerprint),'EXECUTOR');
  check(same(x.changed_paths,[...CF970_PATHS].sort())&&same(facts.cf970_changed_paths,x.changed_paths)&&
    hex(x.diff_sha256,64)&&hash(x.diff_sha256,facts.cf970_diff_sha256),'SOURCE_SCOPE');
  const old=JSON.parse(facts.cf970_original_authority_bytes),before=old.release_admissions?.[d.release_id],
    now=authority.release_admissions?.[d.release_id];
  check(old.status==='ACTIVE'&&old.repository===authority.repository&&old.schema_version===authority.schema_version&&
    old.tooling_sha===CF970.producer&&hash(old.executor_fingerprint,CF970.fingerprint)&&before?.executor_continuation===undefined&&
    same(before,Object.fromEntries(Object.entries(now).filter(([k])=>k!=='executor_continuation'))),'ADMISSION');
  check(action===undefined||['precheck','admit','apply','health','acceptance','finalize'].includes(action),'ACTION');
  return x;
}
export function cf970ReleaseFromSealed(bundle,bundleHash,producerRelease){
  check(hash(bundleHash,CF970.bundle_sha256)&&bundle.tooling?.git_sha===CF970.producer&&bundle.owner_task_id===CF970.owner&&
    hash(bundle.producer_binding?.release?.sha256,CF970.producer_release_sha256),'BUNDLE');
  const body=structuredClone(producerRelease);
  Object.assign(body.cutover,{schema_version:'krm-canonical-cutover-v2',bundle_sha256:CF970.bundle_sha256,
    sql_identity:dataHash(bundle.sql),config_identity:dataHash(bundle.config||[]),web_overlay_chain:[],
    mutation_scope:['ASSETS','WEB'],rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(bundle.rollback)}});
  const d=sealReleaseData(body);check(d.digest===CF970.release_digest,'RELEASE');return d;
}
export function verifyCF970Tooling({bundle,bundleHash,producerRelease,toolingRoot,executorFiles,hashFile}){
  check(path.resolve(toolingRoot)===path.resolve('C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline'),'ROOT');
  const identity=canonicalLiveAuthority(cf970ReleaseFromSealed(bundle,bundleHash,producerRelease));
  check(identity.cf970_continuation,'AUTHORITY');
  assertCF970RetainedTooling(bundle,executorFiles,hashFile);return identity;
}
export function assertCF970RetainedTooling(bundle,executorFiles,hashFile){
  check(bundle.executor_tooling?.length===executorFiles.length&&bundle.executor_tooling.every((r,i)=>
    r.path===executorFiles[i]&&(CF970_PATHS.includes(r.path)||hash(hashFile(r.path),r.sha256)))&&
    bundle.abort_tooling?.length===2&&bundle.abort_tooling.every(r=>hash(hashFile(r.path),r.sha256))&&
    bundle.dashboard_caller_helper&&hash(hashFile(bundle.dashboard_caller_helper.path),bundle.dashboard_caller_helper.sha256),'RETAINED_TOOLING');
  return true;
}
