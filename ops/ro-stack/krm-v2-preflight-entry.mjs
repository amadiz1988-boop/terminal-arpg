// Read-only executor entries v2-preflight and v2-deploy-plan. The offline
// snapshot verdict is unchanged; --collect-all true adds the collect-all
// preflight report (every independent check, each failure with a hint).
import {check,sameHash,hash,read} from './krm-executor-contract.mjs';

export async function v2PreflightEntry(args,common,toolRoot){
  const {preflightRelease,fixedExecutorIdentity}=await import('./krm-release-data.mjs');
  const input=key=>{check(args[key]&&sameHash(hash(args[key]),args[key+'-sha256']),'V2_INPUT_HASH_CHANGED');return read(args[key]);};
  if(args.action==='v2-deploy-plan'){
    const {deployPlan}=await import('./krm-deploy-plan.mjs');
    return deployPlan({release:input('release'),authority:input('authority'),snapshot:input('snapshot'),planning:input('planning'),
      candidateRoot:args['candidate-root'],executorSha256:fixedExecutorIdentity(toolRoot).sha256});
  }
  const offline={...preflightRelease({release:input('release'),authority:input('authority'),snapshot:input('snapshot'),
    candidateRoot:args['candidate-root'],executorSha256:fixedExecutorIdentity(toolRoot).sha256}),
    evidence_scope:'OFFLINE_HASH_BOUND_SNAPSHOT',production_adoption:false};
  if(args['collect-all']!=='true')return offline;
  const {preflightReport}=await import('./krm-preflight-report.mjs');
  const report=await preflightReport({releaseFile:args.release,releaseSha256:args['release-sha256'],bundleFile:args.bundle,
    bundleSha256:args['bundle-sha256'],root:common.root,archiveLimitsFile:args['archive-limits'],archiveLimitsSha256:args['archive-limits-sha256']});
  return {...offline,collect_all:report};
}
