// Read-only projection. Neither a collector nor a browser is release authority.
import fs from 'node:fs';
import path from 'node:path';
import {bytesHash,dataHash,safePath,same} from './krm-release-data.mjs';
import {STATE,transactionPath,stagesFor,BUNDLE_V2,sameHash} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {runnerStatus,discoverSessionRuns,DEFAULT_RUNNER_ROOT} from './krm-session-runner.mjs';
import {terminalPrefixIndex,profileValidation} from './krm-accelerator-evidence.mjs';
import {currentDashboardOwnership} from './krm-web-only-executor.mjs';
const PRODUCTION='C:/Users/Administrator/ghost-island-production/ro-stack';
const check=(v,c)=>{if(!v)throw Error(c);};
function guardedPath(root,rel){
  const p=path.resolve(root,safePath(rel));
  for(let d=p;;d=path.dirname(d)){if(fs.existsSync(d))check(!fs.lstatSync(d).isSymbolicLink(),'COLLECTOR_REPARSE_PATH');if(d===path.resolve(root))break;check(d!==path.dirname(d),'COLLECTOR_PATH');}
  return p;
}
function file(root,rel){
  const p=guardedPath(root,rel);
  if(!fs.existsSync(p))return {path:rel,present:false,sha256:null,value:null};
  const b=fs.readFileSync(p);try{return {path:rel,present:true,sha256:bytesHash(b),value:JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''))};}
  catch{return {path:rel,present:true,sha256:bytesHash(b),value:null,error:'INVALID_JSON'};}
}
const evidence=r=>({path:r.path,present:r.present,sha256:r.sha256,...(r.error?{error:r.error}:{})});
// Projection of the existing KRM receipts, never a second journal or writer.
export function canonicalPhaseResume({root,transactionId,journal,finalReceiptVerified=false}){
  const ids=['admission','seal','apply','health','acceptance','finalize'],phases=ids.map(id=>({id,status:'NOT_PROVEN',evidence:[]}));
  let first=0,error=null,planVerified=false;
  try{
    const tx=transactionPath(root,transactionId),rel=p=>path.relative(root,p).replaceAll('\\','/'),
      plan=file(root,rel(path.join(tx,'web-only-plan.json'))),p=plan.value;
    const bound=ref=>{check(ref?.path&&ref.sha256,'PHASE_REFERENCE_REQUIRED');const r=file(root,path.isAbsolute(ref.path)?rel(ref.path):ref.path);
      check(r.present&&r.sha256===ref.sha256&&!r.error,'PHASE_DEPENDENCY_CHANGED');return r;};
    if(p){const admission=bound(p.admission),manifest=bound(p.manifest),a=admission.value;
      check(p.transaction_id===transactionId&&a?.transaction_id===transactionId&&a.eligible===true&&p.owner_task_id===a.owner_task_id&&a.manifest?.sha256===manifest.sha256,'PHASE_PLAN_TUPLE');
      planVerified=true;
      phases[0]={id:'admission',status:'HASH_BOUND_COMPLETE',evidence:[evidence(admission),evidence(manifest)]};
      phases[1]={id:'seal',status:'HASH_BOUND_COMPLETE',evidence:[evidence(plan),evidence(admission),evidence(manifest)]};first=2;
      if(['APPLIED','FINALIZED'].includes(journal?.status)){
        check(journal.transaction_id===transactionId&&journal.owner_task_id===p.owner_task_id&&same(journal.lease,p.lease),'PHASE_JOURNAL_TUPLE');
        const receipt=bound(journal.stages?.web);check(receipt.value?.health_after===true,'PHASE_APPLY_NOT_HEALTHY');
        phases[2]={id:'apply',status:'HASH_BOUND_COMPLETE',evidence:[evidence(receipt),evidence(manifest)]};first=3;
      }
    }
    if(finalReceiptVerified&&journal?.status==='FINALIZED'){
      const r=file(root,rel(path.join(tx,'final-receipt.json')));check(journal.transaction_id===transactionId&&journal.final_receipt?.sha256===r.sha256,'PHASE_TERMINAL_REFERENCE');
      for(const phase of phases){phase.status='RECEIPT_BOUND_COMPLETE';phase.evidence.push(evidence(r));}first=ids.length;
    }
  }catch(e){error=e.message;}
  return {schema_version:'krm-canonical-phase-resume-v1',authority:'EVIDENCE_ONLY_EXISTING_KRM_JOURNAL',workflow:planVerified?'WEB_ONLY':'UNKNOWN',phases,
    LAST_GOOD:ids[first-1]??'NONE',CURRENT:ids[first]??'COMPLETE',FIRST_BROKEN_TRANSITION:ids[first]??'NONE',
    REUSE_PHASES:ids.slice(0,first),RERUN_PHASES:ids.slice(first),error,production_touched:false};
}
// Web-only milestones and KRM apply stages have different denominators.
// Neither percentage represents final product acceptance.
export function deploymentProgress(resume,apply=null){
  if(apply)return apply;
  if(resume?.workflow!=='WEB_ONLY')return {basis:'UNKNOWN_TASK_TOTAL',percent:null,completed:null,total:null};
  const total=6,completed=resume.phases.filter(p=>p.status==='HASH_BOUND_COMPLETE'||p.status==='RECEIPT_BOUND_COMPLETE').length;
  return {basis:'VERIFIED_WEB_ONLY_PHASES',percent:Math.floor(completed*100/total),completed,total};
}
export function krmApplyProgress({transactionId,journal,bundle,readReference}){
  const unknown=error=>({basis:'UNKNOWN_TASK_TOTAL',percent:null,completed:null,total:null,stages:[],...(error?{error}:{})});
  if(!journal?.bundle_sha256)return null;
  if(!bundle?.present||bundle.error||!sameHash(bundle.sha256,journal.bundle_sha256))return unknown('PROGRESS_BUNDLE_UNBOUND');
  const b=bundle.value,j=journal;
  if(!b||!['krm-admitted-bundle-v1',BUNDLE_V2].includes(b.schema_version)||!Array.isArray(b.sql)||!Array.isArray(b.native)||!Array.isArray(b.files)||
    j.schema_version!=='krm-executor-journal-v1'||j.transaction_id!==transactionId||!j.lease?.lease_id||!j.owner_task_id||b.owner_task_id!==j.owner_task_id||
    !j.stages||typeof j.stages!=='object'||Array.isArray(j.stages)||
    (b.predecessor&&(!Number.isSafeInteger(j.lease.fencing_generation)||j.lease.fencing_generation<=0||
      !/^[a-f0-9]{64}$/i.test(b.config_identity_sha256??''))))return unknown('PROGRESS_PLAN_IDENTITY_INVALID');
  const ids=stagesFor(b);
  if(Object.keys(j.stages).some(id=>!ids.includes(id)))return unknown('PROGRESS_STAGE_SET_CHANGED');
  const stages=ids.map(id=>{
    const ref=j.stages[id];if(!ref)return {id,status:'NOT_PROVEN'};
    try{
      const r=readReference(ref),v=r.value;
      const valid=ref.path&&sameHash(ref.sha256,r.sha256)&&r.present&&!r.error&&v?.result==='COMPLETE'&&v.stage===id&&
        v.transaction_id===transactionId&&v.lease_id===j.lease.lease_id&&v.owner_task_id===j.owner_task_id&&
        sameHash(v.bundle_sha256,j.bundle_sha256)&&(!b.predecessor||(v.fencing_generation===j.lease.fencing_generation&&
          sameHash(v.config_identity_sha256,b.config_identity_sha256)));
      return {id,status:valid?'HASH_BOUND_COMPLETE':'INVALID_EVIDENCE'};
    }catch{return {id,status:'INVALID_EVIDENCE'};}
  });
  const completed=stages.filter(s=>s.status==='HASH_BOUND_COMPLETE').length,total=stages.length;
  return {basis:'VERIFIED_APPLY_STAGES',percent:Math.floor(completed*100/total),completed,total,stages,
    ...(stages.some(s=>s.status==='INVALID_EVIDENCE')?{error:'PROGRESS_STAGE_EVIDENCE_INVALID'}:{})};
}
export function deploymentMonitor(root,{runDirectories,runnerRoot=DEFAULT_RUNNER_ROOT,now=new Date().toISOString()}={}){
  runDirectories??=discoverSessionRuns(runnerRoot);
  const state=file(root,STATE),lease=file(root,KRM_LEASE),pending=file(root,KRM_PENDING);
  const s=state.value,tx=pending.value?.transaction_id??lease.value?.transaction_id??s?.current_deploy_id;
  const td=typeof tx==='string'?transactionPath(root,tx):null,rel=n=>path.relative(root,path.join(td,n)).replaceAll('\\','/');
  const readTx=n=>td?file(root,rel(n)):{present:false,sha256:null,value:null,path:null};
  const journal=readTx('journal.json'),intent=readTx('terminal.intent.json'),lock=readTx('executor.lock.json'),manifest=readTx('manifest.json');
  const lastId=s?.last_successful_product_version?.deploy_id??s?.current_deploy_id;
  const lastFile=lastId?file(root,path.relative(root,path.join(transactionPath(root,lastId),'final-receipt.json')).replaceAll('\\','/')):null;
  const receiptValid=lastFile?.value?.result==='PROMOTED'&&lastFile.value.transaction_id===lastId&&lastFile.sha256===(s?.last_successful_product_version?.receipt_sha256??s?.last_deploy_receipt_sha256);
  let prefix=null,prefixError=null;
  if(intent.value){const t=intent.value,steps=[['final-receipt.json',undefined,t.receipt],['journal.json',t.expected_journal,t.journal],
    [STATE,t.expected_state,t.state],['closed.json',undefined,t.closed],[KRM_PENDING,t.expected_pending,null],[KRM_LEASE,t.expected_lease,null],['lease-released.json',undefined,t.released]];
    try{prefix=terminalPrefixIndex(steps.map(([n])=>(n.startsWith('.local/')?file(root,n):readTx(n)).value??undefined),steps);}catch(e){prefixError=e.message;}}
  const transaction={id:tx??null,status:journal.value?.status??'UNKNOWN',revision:journal.value?.revision??null,owner:journal.value?.owner_task_id??lease.value?.owner_task_id??null,
    lease_present:lease.present,pending_present:pending.present,fence:s?.fencing_generation??null,terminal_prefix:prefix,terminal_error:prefixError,
    journal:evidence(journal),manifest:evidence(manifest),executor_lock:evidence(lock),stages:Object.keys(journal.value?.stages??{}),
    recovery_required:!!prefixError||lock.present||['FAILED','ROLLBACK_RESTORED','ABORTED'].includes(journal.value?.status),success_claim:false};
  const anchors={state:evidence(state),lease:evidence(lease),pending:evidence(pending),journal:evidence(journal),manifest:evidence(manifest),terminal_intent:evidence(intent),executor_lock:evidence(lock)};
  const errors=Object.values(anchors).filter(r=>r.error).map(r=>'INVALID_JSON:'+r.path);
  const resume=td?canonicalPhaseResume({root,transactionId:tx,journal:journal.value,finalReceiptVerified:receiptValid&&tx===lastId}):null;
  if(resume?.error)errors.push(resume.error);
  const apply=td?krmApplyProgress({transactionId:tx,journal:journal.value,bundle:readTx('bundle/bundle.json'),
    readReference:ref=>file(root,path.isAbsolute(ref.path)?path.relative(root,ref.path).replaceAll('\\','/'):ref.path)}):null;
  if(apply?.error)errors.push(apply.error);
  return {schema_version:'krm-deployment-monitor-v1',observed_at:now,freshness:'OBSERVED_NOW',read_only:true,
    last_successful_product:{id:lastId??null,verified:receiptValid,receipt:lastFile?evidence(lastFile):null,version:lastFile?.value?.product_version??null},
    transaction,phases:resume?.phases??[],progress:deploymentProgress(resume,apply),resume,
    runners:runDirectories.map(d=>runnerStatus(d)),anchors,anchor_digest:dataHash(anchors),errors,product_drift:s?.production_drift??'UNKNOWN',product_success:receiptValid};
}
function payloadObservation(root,monitor){
  check(monitor.last_successful_product.verified,'COLLECTOR_FINAL_RECEIPT_NOT_BOUND');
  const receipt=file(root,monitor.last_successful_product.receipt.path).value,ref=receipt.complete_manifest;
  const manifest=file(root,ref.path);check(manifest.sha256===ref.sha256&&manifest.value?.files?.length>0,'COLLECTOR_MANIFEST_IDENTITY');
  const rows=[...manifest.value.files,...(manifest.value.removed_files??[]).map(r=>({path:r.path,sha256:null}))];
  if(receipt.admission?.path){const admission=file(root,receipt.admission.path);check(admission.sha256===receipt.admission.sha256,'COLLECTOR_ADMISSION_CHANGED');
    rows.push(...(admission.value?.baseline?.native??[]),...(admission.value?.baseline?.config??[]),...(admission.value?.baseline?.absent??[]));}
  const seen=new Map();for(const r of rows){const p=safePath(r.path),absolute=guardedPath(root,p);
    const actual=fs.existsSync(absolute)?bytesHash(fs.readFileSync(absolute)):null;check(actual===(r.sha256?.toUpperCase()??null),'COLLECTOR_PAYLOAD_CHANGED:'+p);seen.set(p,actual);}
  return {manifest:evidence(manifest),inventory:[...seen].sort(([a],[b])=>a.localeCompare(b)).map(([path,sha256])=>({path,sha256})),receipt};
}
export async function collectDeploymentState({root,fixtureRoot,runtimeReader,runDirectories}){
  const fixture=fixtureRoot!==undefined;
  check(fixture?path.resolve(root)===path.resolve(fixtureRoot)&&path.resolve(root).toLowerCase()!==path.resolve(PRODUCTION).toLowerCase():path.resolve(root).toLowerCase()===path.resolve(PRODUCTION).toLowerCase(),'COLLECTOR_ROOT');
  check(!runtimeReader||fixture,'COLLECTOR_FIXTURE_INJECTION_ONLY');
  const profile=profileValidation(),before=deploymentMonitor(root,{runDirectories});
  const errors=[...before.errors];let payloadBefore=null,payloadAfter=null,dashboardOwnership=null;
  try{payloadBefore=profile.measureSync('complete_file_hashing',()=>payloadObservation(root,before));}catch(e){errors.push(e.message);}
  const runtime=await profile.measure('runtime_observation',async()=>runtimeReader?runtimeReader():
    (await import('./deploy-native-candidate.mjs')).runtimeAdapter(root,'READ_ONLY_COLLECTOR','')('snapshot'));
  const after=deploymentMonitor(root,{runDirectories});
  errors.push(...after.errors);if(!same(before.anchors,after.anchors))errors.push('COLLECTOR_ANCHORS_CHANGED');
  try{payloadAfter=profile.measureSync('complete_file_hashing',()=>payloadObservation(root,after));if(!same(payloadBefore,payloadAfter))errors.push('COLLECTOR_PAYLOAD_OBSERVATION_CHANGED');}catch(e){errors.push(e.message);}
  if(!runtime?.host_boot?.boot_utc)errors.push('HOST_BOOT_UNKNOWN');
  if(runtime?.pass!==true||runtime.openkore_runtime_count!==0||!['login','char','map','dashboard','database'].every(k=>runtime.counts?.[k]===1))errors.push('SINGLE_RUNTIME_NOT_PROVEN');
  const identities={};for(const n of ['login','char','map','dashboard','database']){
    const p=runtime?.processes?.[n]??runtime?.services?.[n];if(!p){errors.push('IDENTITY_UNKNOWN:'+n);continue;}
    let h;try{h=await profile.measure('complete_file_hashing',()=>bytesHash(fs.readFileSync(p.executable_path)));}catch{errors.push('EXECUTABLE_UNREADABLE:'+n);continue;}
    if(!Number.isSafeInteger(p.pid)||p.pid<=0||!Number.isFinite(Date.parse(p.started_at)))errors.push('PROCESS_IDENTITY_INVALID:'+n);
    if(n!=='dashboard'&&p.in_any_job!==false)errors.push('JOB_GATE:'+n);
    if(['login','char','map'].includes(n)&&!same(runtime.native_port_owners?.[n],[p.pid]))errors.push('PORT_OWNERSHIP:'+n);
    identities[n]={...p,sha256:h,hash_scope:['dashboard','database'].includes(n)?'POST_REBOOT_SUPPLEMENTAL_OBSERVATION':'CURRENT_EXECUTABLE_OBSERVATION'};
  }
  if(runtime.lifecycle_lock_present!==false||runtime.launcher_pids?.length!==0)errors.push('LIFECYCLE_BUSY_OR_UNKNOWN');
  if(runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH!=='YES'||!runtime.procdump_receipt||runtime.procdump_account!=='NT AUTHORITY\\SYSTEM')errors.push('PROCDUMP_CURRENT_IDENTITY_NOT_PROVEN');
  if(payloadAfter){try{const manifest=file(root,payloadAfter.receipt.complete_manifest.path).value;
    dashboardOwnership=currentDashboardOwnership({root,txRoot:transactionPath(root,after.last_successful_product.id),manifest,current:runtime.services?.dashboard});
    check(dashboardOwnership,'REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED');}catch(e){errors.push(e.message);}}
  return {schema_version:'krm-live-state-collector-v1',result:errors.length?'BLOCK':'PASS',errors,scope:fixture?'ISOLATED_FIXTURE':'READ_ONLY_LIVE',
    monitor:after,host_boot:runtime.host_boot,counts:runtime.counts,identities,port_ownership:runtime.native_port_owners,
    openkore_runtime_count:runtime.openkore_runtime_count,procdump:{receipt:runtime.procdump_receipt,identity:runtime.procdump_process_identity},
    dashboard_ownership:dashboardOwnership,database_identity:runtime.services?.database,payload:payloadAfter,payload_unchanged:same(payloadBefore,payloadAfter)&&payloadAfter!==null,profile:profile.report(),production_mutated:false,
    supplemental_baseline_policy:'Dashboard/MariaDB hashes are post-reboot observations; no pre-reboot equality is asserted.'};
}
