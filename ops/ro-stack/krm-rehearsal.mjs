// NON-PRODUCTION rehearsal. One pass over every KRM stage against temp-root
// fixtures in today's HP60 shape: a CURRENT_BASELINE_V1 copy-mode release whose
// pinned executor SHA is older than main by a tooling-only merge, finalized with
// user_visual NOTIFICATION_ONLY. Each stage is attempted, every failure is
// reported with a hint and per-stage timing. It refuses a production root and
// never touches a lease, state or receipt outside its own temp tree, which is
// removed at the end. not_covered lists what the fixtures stand in for.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {validateReleaseData,bytesHash} from './krm-release-data.mjs';
import {validateToolingAuthority,validateCutover,assertBundleReleaseIdentity,verifyAcceptanceVerifierProvenance,REPOSITORY} from './krm-v2-authority.mjs';
import {toolingContinuationFacts,headPublished,verifyToolingContinuationRecord,classifyToolingDiff} from './krm-tooling-continuation.mjs';
import {assertMainPublicationFacts} from './krm-hp60-authority-publication.mjs';
import {assertHp60MainPinFacts} from './krm-hp60-producer.mjs';
import {KRM} from './krm-release-identity.mjs';
import {hash,read,at,STATE} from './krm-executor-contract.mjs';
import {KRM_LEASE} from './krm-successor-contract.mjs';
import {sealPlanSource,buildSealCapacityPlan} from './krm-seal-capacity.mjs';
import {ISOLATED_AUTHORITY_SCHEMA,isolatedLiveAuthority} from './krm-isolated-authority.mjs';
import {timedAsync} from './krm-timing.mjs';
import {productionPath,productionRoot,consumeVerboseFlag,verboseOutput,emitReport,safeOutputDirectory} from './krm-cli-output.mjs';
import {withHint} from './krm-error-hints.mjs';
import {H,check,put,git,admitted,toolingRepo,commitAuthority,releaseForBundle,sealCopyMode,consoleMessages,classifyConsole,rawObservations,webOnly,CONSOLE_ORIGIN} from './krm-rehearsal-fixtures.mjs';

export const REHEARSAL_SCHEMA='krm-rehearsal-v2';
export const REHEARSAL_STAGES=Object.freeze(['pin','pin_facts','seal','capacity','bind','continuation','authority','precheck','admit','apply',
  'health','browser','acceptance','finalize','provenance','lease_release','drift_close','monitor','web_only']);
const NEEDS=Object.freeze({pin_facts:['pin'],capacity:['seal'],bind:['pin','seal'],continuation:['bind'],authority:['continuation'],
  precheck:['bind'],admit:['precheck'],apply:['admit','authority'],health:['apply'],acceptance:['health','browser'],finalize:['acceptance'],
  provenance:['finalize'],lease_release:['finalize'],drift_close:['finalize'],monitor:['finalize']});
// Stand-ins the rehearsal does not exercise; each stays listed until covered.
export const NOT_COVERED=Object.freeze([
  'SUPPLY_PRECONDITION: no PA/supply scenario; the functional observation is a fixture',
  'REAL_ADAPTERS: runtime snapshot, SQL state and native copy are the isolated test adapter (counts fixed 1/1/1)',
  'CANONICAL_REMOTE: origin/ls-remote and the authority ref are a temp repository via the test-mode isolated authority seam',
  'PRODUCER_LINEAGE: producer-binding predecessor lineage (assertBundleRelease APPLIED branch) and deriveHp60Producer assembly; only its MAIN_EXACT_PIN facts check runs',
  'HP60_ROUTING: hp60ToolingAuthority tooling_pin and MAIN_TOOLING_REF routing; the fixture release uses the legacy tooling ref',
  'REAL_BROWSER: no Chrome/CDP session; the console gate classifies fixture CDP messages with the live runner rule',
]);
// Approved caps: the contract's own limits, else the pinned approved limits file in Git.
const APPROVED_LIMITS=fileURLToPath(new URL('./deployment-wrappers/web742-skill516/archive-limits.json',import.meta.url));
const approvedLimits=()=>KRM.rollover?.archive_limits??read(APPROVED_LIMITS);
// The HP60 release pin, FINALIZED on 2026-10-13; kept for history.
export const HP60_RELEASE_PIN='81eb82f796553b09fc5328ac85eccdc4a7991f50';
// The pin this checkout's real pin..HEAD diff is measured from; that diff must
// stay tooling-only. It is skipped when the pin object is absent (a shallow
// clone) or not an ancestor. This pin is the G8L-212 彩虹橋 double-tap test
// scoping commit (tests/game/rainbow-map-double-tap.test.ts is not tooling) on
// top of the pending-tap timer cancel commit, the main e4fa1ed3 merge, the cell
// double-tap and in-window map zoom commits, the mobile viewport commit and the
// reviewed import/retirement policy. Re-pin after the next accepted
// release-content or policy change; the production tooling continuation
// boundary remains unchanged.
export const CONTINUATION_SELF_CHECK_PIN='4510056ba7578b29420f1d11ac0c4bf5e1a90599';
const REPO_ROOT=fileURLToPath(new URL('../../',import.meta.url));
export function realContinuationDiff(d,root=REPO_ROOT,pin=CONTINUATION_SELF_CHECK_PIN){
  let head;try{head=git(root,'rev-parse','HEAD');}catch{return {status:'SKIPPED_NO_GIT'};}
  if(head===pin)return {status:'SKIPPED_HEAD_IS_PIN',head};
  const t=toolingContinuationFacts(root,pin,head);
  if(!t)return {status:'SKIPPED_PIN_ABSENT',head};
  if(!t.ancestor)return {status:'SKIPPED_PIN_NOT_ANCESTOR',head};
  const c=classifyToolingDiff(t.changed_paths,d);
  return {status:c.tooling_only?'TOOLING_ONLY':'NOT_TOOLING',pin,head,paths:t.changed_paths.length,rejected:c.rejected};
}

function stageTable(s){
  const exec=async(action,extra={})=>{const {executeKrm}=await import('./krm-release-executor.mjs');
    return executeKrm({...s.f.opts,action,releaseFile:s.release.file,releaseSha256:s.release.sha256,isolatedAuthority:s.isolated,...extra});};
  const tx=()=>at(s.f.root,'.local/ro-stack/krm-transactions/'+s.f.opts.transactionId);
  return {
    pin:()=>{s.repo=toolingRepo(path.join(s.base,'tooling'));return {pinned:s.repo.pinned,main:s.repo.main};},
    // Producer view: checkout at the pin while published main has moved on.
    pin_facts:()=>{
      const facts={repository:REPOSITORY,clean:s.repo.git('status','--porcelain=v1','--untracked-files=all')==='',head:s.repo.pinned,
        remote_tooling_sha:s.unpublishedMain?'0'.repeat(40):s.repo.main,fingerprint:H('7')};
      facts.head_published=headPublished(s.repo.dir,facts.head,facts.remote_tooling_sha);
      assertMainPublicationFacts(facts,s.repo.pinned);assertHp60MainPinFacts(facts,REPOSITORY);
      return {head_published:facts.head_published};},
    seal:async()=>{const plan=await sealCopyMode(s,s.sealLimits);s.f.opts.transactionId='REHEARSAL_HP60_SUCCESSOR';
      return {objects:plan.objects,physical_bytes:plan.physical_bytes};},
    capacity:()=>{
      const b=read(s.f.opts.bundleFile),limits=s.capacityLimits,dir=path.join(s.base,'capacity');
      const source=sealPlanSource({copy_plan:b.copy_plan,archive_plan:b.archive_plan,production_touched:false,output_created:false},limits);
      const plan=put(dir,'plan.json',{copy_plan:b.copy_plan,production_touched:false,output_created:false}),lim=put(dir,'limits.json',limits);
      const p=buildSealCapacityPlan({'archive-plan':plan,'archive-plan-sha256':hash(plan),'archive-limits':lim,'archive-limits-sha256':hash(lim),
        'previous-bundle':s.f.opts.bundleFile,owner:'REHEARSAL','output-root':path.join(dir,'sealed')});
      return {kind:source.kind,files:p.files.length,limits};},
    bind:()=>{
      s.d=releaseForBundle(s.f,s.repo.pinned,s.f.opts.transactionId);validateReleaseData(s.d);validateCutover(s.d);
      const file=put(s.base,'release-data.json',s.d);s.release={file,sha256:bytesHash(fs.readFileSync(file))};return {digest:s.d.digest};},
    continuation:()=>{
      if(s.releaseContentMerge)s.repo.commit({'package.json':'{"changed":true}\n'},'release content on main');
      const head=s.repo.git('rev-parse','HEAD'),t=toolingContinuationFacts(s.repo.dir,s.repo.pinned,head);
      const x=validateToolingAuthority(s.d,admitted(s.d),
        {repository:REPOSITORY,clean:true,head,remote_tooling_sha:head,fingerprint:H('6'),tooling_continuation:t}).tooling_continuation;
      check(x&&verifyToolingContinuationRecord(x,s.d,s.repo.dir),'REHEARSAL_CONTINUATION');s.head=head;
      const real=(s.realDiff??realContinuationDiff)(s.d);
      check(real.status!=='NOT_TOOLING','REHEARSAL_REAL_DIFF_NOT_TOOLING',{pin:real.pin,head:real.head,rejected:real.rejected});
      return {changed_paths:x.changed_paths,real_diff:real};},
    authority:()=>{
      s.isolated={schema_version:ISOLATED_AUTHORITY_SCHEMA,tooling_root:s.repo.dir,authority_sha:commitAuthority(s.repo,s.d),remote_tooling_sha:s.head,fingerprint:H('6')};
      const id=isolatedLiveAuthority(s.d,s.isolated);check(id.tooling_continuation&&id.executor_sha===s.repo.pinned,'REHEARSAL_AUTHORITY_NOT_CONTINUATION');
      return {executor_sha:id.executor_sha,authority_sha:id.authority_sha};},
    precheck:async()=>{const {verifyBundle}=await import('./krm-release-bundle.mjs');
      const o=verifyBundle(s.f.opts.bundleFile,s.f.opts.bundleSha256,s.f.root,true,undefined,{forceFull:true});
      assertBundleReleaseIdentity(s.d,o.bundle,s.f.opts.bundleSha256,o.manifest);},
    admit:async()=>{const {verifyBundle}=await import('./krm-release-bundle.mjs');
      check(hash(at(s.f.root,STATE))===verifyBundle(s.f.opts.bundleFile,s.f.opts.bundleSha256,s.f.root,true).bundle.baseline_sha256,'REHEARSAL_BASELINE_CHANGED');},
    apply:async()=>{const r=await exec('rollover');check(r.result==='APPLIED_AWAITING_ACCEPTANCE','REHEARSAL_APPLY:'+r.result);},
    health:async()=>{check((await exec('health')).result==='HEALTH_PASS','REHEARSAL_HEALTH');},
    // Console gate: Cloudflare-origin errors are ignored and logged; any other error fails the browser gate.
    browser:async()=>{
      const {browserProof}=await import('./krm-acceptance-generator.mjs');
      s.console={desktop:classifyConsole(consoleMessages(s.consoleRealError),'desktop'),mobile:classifyConsole(consoleMessages(false),'mobile')};
      const t={transaction_id:'REHEARSAL_CONSOLE',lease_id:'console-check',release:{web_sha:'a'.repeat(40),native_sha:'b'.repeat(40),asset_sha:'c'.repeat(40)}};
      const raw=rawObservations(path.join(s.base,'console-raw'),t,s.console),out=path.join(s.base,'console-proof');fs.mkdirSync(out);
      const proof=browserProof(raw.browser,t,out);
      check(proof.pass,'KRM_ACCEPTANCE_GENERATOR_BROWSER_NOT_PASS',{console_errors:s.console.desktop.errors.map(e=>e.url),origin:CONSOLE_ORIGIN});
      return {ignored_console_errors:proof.desktop.ignored_console_errors.length+proof.mobile.ignored_console_errors.length};},
    acceptance:async()=>{
      const {generateAcceptance}=await import('./krm-acceptance-generator.mjs');
      const j=read(at(tx(),'journal.json')),b=read(s.f.opts.bundleFile);
      const t={transaction_id:s.f.opts.transactionId,lease_id:j.lease.lease_id,fence:j.lease.fencing_generation,bundle_sha256:s.f.opts.bundleSha256.toUpperCase(),release:b.release};
      const raw=rawObservations(path.join(s.base,'acceptance-raw'),t,s.console),output=path.join(s.base,'acceptance-out');fs.mkdirSync(output);
      const g=generateAcceptance({transaction:t,output,...raw});check(g.gates.user_visual===false,'REHEARSAL_NOT_NOTIFICATION_ONLY');
      s.acceptance={acceptanceFile:g.acceptance.path,acceptanceSha256:g.acceptance.sha256};
      check((await exec('acceptance',s.acceptance)).result==='ACCEPTANCE_VERIFIED','REHEARSAL_ACCEPTANCE');},
    finalize:async()=>{const r=await exec('finalize',s.acceptance);check(r.result==='FINALIZED','REHEARSAL_FINALIZE');
      const receipt=read(at(tx(),'final-receipt.json'));
      check(receipt.bundle.sha256.toUpperCase()===s.f.opts.bundleSha256.toUpperCase(),'REHEARSAL_FINAL_RECEIPT_BUNDLE');
      check(receipt.live_acceptance_results?.user_visual?.disposition==='NOTIFICATION_ONLY','REHEARSAL_NOT_NOTIFICATION_ONLY');
      return {verifier_executor_sha:receipt.verifier_provenance?.executor_sha};},
    // Durable readback: the stuck-finalize check, against the same temp tooling repository.
    provenance:()=>{
      const receipt=read(at(tx(),'final-receipt.json')),tc=receipt.verifier_provenance?.tooling_continuation;
      check(tc&&verifyAcceptanceVerifierProvenance(receipt,s.d,s.repo.dir)===true,'REHEARSAL_PROVENANCE_READBACK');
      const rejects=(mutate,code)=>{const r=structuredClone(receipt);mutate(r.verifier_provenance);
        try{verifyAcceptanceVerifierProvenance(r,s.d,s.repo.dir);}catch(e){return e.message===code;}return false;};
      check(rejects(p=>{p.fingerprint=H('5');},'V2_ACCEPTANCE_VERIFIER_TOOLING_CONTINUATION'),'REHEARSAL_PROVENANCE_TAMPER_ACCEPTED');
      check(rejects(p=>{p.tooling_continuation.changed_paths.pop();},'V2_TOOLING_CONTINUATION_RECORD'),'REHEARSAL_PROVENANCE_TAMPER_ACCEPTED');
      return {changed_paths:tc.changed_paths.length};},
    lease_release:()=>{check(fs.existsSync(at(tx(),'lease-released.json'))&&!fs.existsSync(at(s.f.root,KRM_LEASE)),'REHEARSAL_LEASE_NOT_RELEASED');},
    drift_close:()=>{check(read(at(s.f.root,STATE)).production_drift==='CLOSED','REHEARSAL_DRIFT_OPEN');},
    monitor:async()=>{const {deploymentMonitor}=await import('./dashboard/deployment-status-read-model.mjs');
      const m=deploymentMonitor(s.f.root,{runnerRoot:path.join(s.base,'no-runs')});
      check(m.transaction.status==='FINALIZED'&&m.transaction.terminal_prefix===7&&!m.errors.length,'REHEARSAL_MONITOR_STATUS:'+m.transaction.status,
        {errors:m.errors,terminal_prefix:m.transaction.terminal_prefix});
      return {product_success:m.product_success};},
    web_only:()=>webOnly(s.base),
  };
}
export async function runRehearsal({stages=REHEARSAL_STAGES,faults={},keep=false}={}){
  check(!productionRoot(process.cwd()),'REHEARSAL_PRODUCTION_CWD');
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-rehearsal-')));
  check(!productionPath(base),'REHEARSAL_PRODUCTION_ROOT');
  const limits=approvedLimits(),s={base,sealLimits:limits,capacityLimits:limits},table=stageTable(s),status=new Map(),results=[],failures=[],started=performance.now();
  try{
    for(const id of stages){
      const blocked=(NEEDS[id]??[]).find(n=>stages.includes(n)&&status.get(n)!=='PASS');
      if(blocked){status.set(id,'BLOCKED');results.push({stage:id,status:'BLOCKED',blocked_by:blocked,duration_ms:0});continue;}
      const t=performance.now();
      try{
        const detail=await timedAsync('rehearsal.'+id,async()=>{if(faults[id])await faults[id](s);return table[id]();});
        status.set(id,'PASS');results.push({stage:id,status:'PASS',duration_ms:+(performance.now()-t).toFixed(3),...(detail!==undefined?{detail}:{})});
      }catch(e){
        status.set(id,'FAIL');results.push({stage:id,status:'FAIL',duration_ms:+(performance.now()-t).toFixed(3)});
        failures.push(withHint({stage:id,error_code:e?.message??String(e),...(e?.details?{details:e.details}:{})}));
      }
    }
  }finally{s.f?.restoreSpec?.();if(!keep){fs.rmSync(base,{recursive:true,force:true});if(s.f?.base)fs.rmSync(s.f.base,{recursive:true,force:true});}}
  return {schema_version:REHEARSAL_SCHEMA,mode:'NON_PRODUCTION_REHEARSAL',scenario:'HP60_COPY_MODE_TOOLING_MERGE_NOTIFICATION_ONLY',
    result:failures.length||results.some(r=>r.status!=='PASS')?'BLOCK':'PASS',stages:results,failures,not_covered:NOT_COVERED,
    total_ms:+(performance.now()-started).toFixed(3),base,fixture_base:s.f?.base??null,production_touched:false,lease_acquired:false,network_used:false};
}
export function stageTableText(r){
  return ['stage\tstatus\tduration_ms\tnote',...r.stages.map(x=>[x.stage,x.status,x.duration_ms,x.blocked_by?'blocked_by='+x.blocked_by:
    (r.failures.find(f=>f.stage===x.stage)?.error_code??'')].join('\t'))].join('\n');
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  for(const k of Object.keys(process.env))if(/^GIT_/i.test(k))delete process.env[k];
  // Timing and the full report stay in a temp directory; ambient Git redirection is removed for this process.
  consumeVerboseFlag();process.env.KRM_TIMING_DIR||=path.join(os.tmpdir(),'krm-rehearsal-timings');
  if(productionRoot(process.cwd())||productionPath(process.env.KRM_TIMING_DIR)){
    console.log(JSON.stringify({result:'BLOCK',error_code:'REHEARSAL_PRODUCTION_CWD'}));process.exitCode=2;
  }else runRehearsal().then(r=>{emitReport('KRM_REHEARSAL',r,{pretty:true,directory:safeOutputDirectory(process.env.KRM_OUTPUT_DIR,{fallback:path.join(os.tmpdir(),'krm-rehearsal-output')})});
    if(verboseOutput())console.error(stageTableText(r));process.exitCode=r.result==='PASS'?0:2;});
}
