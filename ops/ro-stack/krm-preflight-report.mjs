// Read-only collect-all preflight. Every independent check runs; dependent
// checks report BLOCKED with their prerequisite. It never fetches, acquires a
// lease, writes evidence or grants admission; the executor gates stay final.
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {validateReleaseData,fixedExecutorIdentity} from './krm-release-data.mjs';
import {loadRelease,validateToolingAuthority,AUTHORITY_REF,AUTHORITY_PATH,REPOSITORY,TOOL_ROOT} from './krm-v2-authority.mjs';
import {toolingRefForRelease} from './krm-hp60-successor.mjs';
import {toolingContinuationFacts,headPublished,classifyToolingDiff} from './krm-tooling-continuation.mjs';
import {withHint} from './krm-error-hints.mjs';
import {consumeVerboseFlag,emitReport} from './krm-cli-output.mjs';
import {sealPlanSource} from './krm-seal-capacity.mjs';
import {stateChecks,pinnedLimits} from './krm-preflight-state.mjs';

export const PREFLIGHT_SCHEMA='krm-preflight-report-v1';
const fail=(code,details)=>{const e=Error(code);if(details)e.details=details;throw e;};
// Each check: [id, prerequisites, fn(state)]. A thrown error fails only that check.
export function runChecks(checks,state={}){
  const results=[],failures=[],status=new Map();
  for(const [id,needs,fn] of checks){
    const blocked=needs.find(n=>status.get(n)!=='PASS');
    if(blocked){status.set(id,'BLOCKED');results.push({id,status:'BLOCKED',blocked_by:blocked,duration_ms:0});continue;}
    const start=performance.now();
    try{
      const rows=fn(state)??[];
      for(const r of rows)failures.push(withHint({check:id,...r}));
      status.set(id,rows.length?'FAIL':'PASS');
    }catch(e){status.set(id,'FAIL');failures.push(withHint({check:id,error_code:e?.message??String(e),...(e?.details?{details:e.details}:{})}));}
    results.push({id,status:status.get(id),duration_ms:Math.round((performance.now()-start)*1000)/1000});
  }
  return {result:failures.length||results.some(r=>r.status!=='PASS')?'BLOCK':'PASS',checks:results,failures};
}
function git(root,...args){
  const r=spawnSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:16*1024*1024});
  if(r.status!==0||r.error)fail('V2_GIT_AUTHORITY_UNAVAILABLE',{command:args[0],stderr:(r.stderr||'').slice(0,400)});
  return r.stdout.trim();
}
// Local Git only. ls-remote reads the advertised ref; nothing is fetched.
export function liveGitFacts(d,root=TOOL_ROOT){
  const remote=ref=>git(root,'ls-remote','--exit-code','origin',ref).split(/\s+/)[0];
  const facts={repository:git(root,'remote','get-url','origin'),head:git(root,'rev-parse','HEAD'),
    remote_tooling_sha:remote(toolingRefForRelease(d)),clean:git(root,'status','--porcelain=v1','--untracked-files=all')==='',
    fingerprint:fixedExecutorIdentity(root).sha256};
  facts.tooling_continuation=toolingContinuationFacts(root,d.cutover?.executor_exact_sha,facts.head);
  facts.head_published=headPublished(root,facts.head,facts.remote_tooling_sha);
  return facts;
}
export function liveAuthority(root=TOOL_ROOT){
  const sha=git(root,'ls-remote','--exit-code','origin',AUTHORITY_REF).split(/\s+/)[0];
  return {sha,value:JSON.parse(git(root,'show',sha+':'+AUTHORITY_PATH))};
}
export function preflightChecks({releaseFile,releaseSha256,bundleFile,bundleSha256,root,testMode=false,
  gitFacts=liveGitFacts,authority=liveAuthority,verifyBundle,monitor,archiveLimits,archiveLimitsFile,archiveLimitsSha256}){
  return [
    ['release.hash_bound',[],s=>{s.d=loadRelease(releaseFile,releaseSha256);}],
    ['release.data',['release.hash_bound'],s=>{validateReleaseData(s.d);}],
    ['git.facts',['release.data'],s=>{s.facts=gitFacts(s.d);}],
    ['git.repository',['git.facts','release.data'],s=>s.facts.repository===REPOSITORY?[]:[{error_code:'V2_CANONICAL_REPOSITORY_CHANGED',details:{repository:s.facts.repository}}]],
    ['git.clean',['git.facts','release.data'],s=>s.facts.clean?[]:[{error_code:'V2_EXECUTOR_EXACT_SHA_MISMATCH',details:{reason:'SOURCE_NOT_CLEAN'}}]],
    ['git.published',['git.facts','release.data'],s=>s.facts.head_published||s.facts.head===s.facts.remote_tooling_sha?[]:
      [{error_code:'V2_EXECUTOR_EXACT_SHA_MISMATCH',details:{reason:'HEAD_NOT_PUBLISHED_TOOLING_REF',head:s.facts.head,remote:s.facts.remote_tooling_sha}}]],
    ['git.tooling_diff',['git.facts','release.data'],s=>{
      const pinned=s.d.cutover.executor_exact_sha,t=s.facts.tooling_continuation;
      if(s.facts.head===pinned)return s.d.executor.sha256===s.facts.fingerprint?[]:[{error_code:'V2_EXECUTOR_CHANGED'}];
      if(!t?.ancestor)return [{error_code:'V2_EXECUTOR_EXACT_SHA_MISMATCH',details:{reason:t?'PIN_NOT_ANCESTOR_OF_HEAD':'CONTINUATION_FACTS_MISSING',pinned_sha:pinned,head:s.facts.head}}];
      const c=classifyToolingDiff(t.changed_paths,s.d);
      return c.tooling_only?[]:[{error_code:'V2_EXECUTOR_EXACT_SHA_MISMATCH',details:{reason:'RELEASE_CONTENT_CHANGED',rejected:c.rejected}}];
    }],
    ['authority.read',['release.hash_bound'],s=>{s.authority=authority();}],
    ['authority.admission',['authority.read'],s=>{
      const a=s.authority.value?.release_admissions?.[s.d.release_id];
      return a?.status==='ACTIVE'&&a.owner_task_id===s.d.owner_task_id&&a.manifest_digest===s.d.digest&&a.product_version===s.d.cutover.product_version?[]:
        [{error_code:'V2_RELEASE_NOT_ADMITTED',details:{release_id:s.d.release_id,admission:a??null}}];
    }],
    ['authority.tooling',['git.clean','git.published','git.tooling_diff','authority.admission'],s=>{s.identity=validateToolingAuthority(s.d,s.authority.value,s.facts);}],
    ...(bundleFile?[['bundle.verify',['release.hash_bound'],s=>{s.opened=verifyBundle(bundleFile,bundleSha256,root,testMode);}],
      // Seal capacity over the bundle's own copy_plan/archive_plan, against the approved limits.
      ['capacity.seal_plan',['bundle.verify'],s=>{
        const b=s.opened.bundle,limits=archiveLimits??(archiveLimitsFile?pinnedLimits(archiveLimitsFile,archiveLimitsSha256):s.opened.contract?.rollover?.archive_limits);
        s.capacity=sealPlanSource({copy_plan:b.copy_plan,archive_plan:b.archive_plan,production_touched:false,output_created:false},limits);
      }]]:[]),
    ...(root?stateChecks(root):[]),
    ...(root&&monitor?[['production.state',[],()=>monitor(root).errors.map(error_code=>({error_code}))]]:[]),
  ];
}
export async function preflightReport(options){
  const verifyBundle=options.verifyBundle??(options.bundleFile?(await import('./krm-release-bundle.mjs')).verifyBundle:undefined);
  const monitor=options.monitor??(options.root?(await import('./dashboard/deployment-status-read-model.mjs')).deploymentMonitor:undefined);
  const r=runChecks(preflightChecks({...options,verifyBundle,monitor}));
  return {schema_version:PREFLIGHT_SCHEMA,...r,read_only:true,production_touched:false,lease_acquired:false,network_used:'LS_REMOTE_ONLY'};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  consumeVerboseFlag();
  const a=Object.fromEntries(process.argv.slice(2).flatMap((x,i,v)=>x.startsWith('--')?[[x.slice(2),v[i+1]]]:[]));
  preflightReport({releaseFile:a.release,releaseSha256:a['release-sha256'],bundleFile:a.bundle,bundleSha256:a['bundle-sha256'],root:a['production-root'],
    archiveLimitsFile:a['archive-limits'],archiveLimitsSha256:a['archive-limits-sha256']})
    .then(r=>{emitReport('KRM_PREFLIGHT',r,{pretty:true});process.exitCode=r.result==='PASS'?0:2;})
    .catch(e=>{emitReport('KRM_PREFLIGHT',{schema_version:PREFLIGHT_SCHEMA,result:'BLOCK',failures:[withHint({check:'entry',error_code:e.message})]});process.exitCode=2;});
}
