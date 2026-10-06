import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {bytesHash,dataHash,fixedExecutorIdentity,same,safePath} from './krm-release-data.mjs';
import {AUTHORITY_PATH,AUTHORITY_REF,REPOSITORY,canonicalLiveAuthority,evaluateRunnerReuseCandidate,consumeIsolatedRunnerReuseCandidate} from './krm-v2-authority.mjs';
import {legacyIsolatedOnly} from './krm-entry-boundary.mjs';
import {KRM} from './krm-release-identity.mjs';
import {pathToFileURL} from 'node:url';
import {G108_PINS,G108_REPRESENTATION,G108_CLOSURE,G108_CLOSURE_REPRESENTATION,G108_HUB_REPRESENTATION} from './krm-successor16-recovery.mjs';
import {G108_HUB_CORRECTION,G108_JOB_WEB} from './krm-executor-contract.mjs';
import {materializationIdentity} from './krm-accelerator-evidence.mjs';
const check=(v,c)=>{if(!v)throw Error(c);};
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const hash=p=>bytesHash(fs.readFileSync(p));
const require=createRequire(import.meta.url);
export const DEFAULT_RUNNER_ROOT='C:/Users/Administrator/.local/ghost-island-deployment-runs';
// Offline fixture execution only. This path never calls canonicalLiveAuthority,
// prepares a session claim, or dispatches a Production operation.
function isolatedReuseBinding(input,sourceRoot){
  check(input.mode==='ISOLATED_CANDIDATE','RUNNER_REUSE_ISOLATED_ONLY');
  legacyIsolatedOnly(sourceRoot);legacyIsolatedOnly(input.root);legacyIsolatedOnly(path.dirname(input.bundleFile));
  const b=input.authority?.release_admissions?.[input.release?.release_id]?.runner_reuse_candidate?.execution_binding;
  check(b?.schema_version==='krm-runner-offline-execution-v1'&&b.authority_kind==='OFFLINE_FIXTURE_ONLY'&&
    b.action==='inspect'&&input.action==='inspect','RUNNER_REUSE_EXECUTION_BINDING');
  check(path.isAbsolute(b.node_path||'')&&hash(b.node_path)===b.node_sha256,'RUNNER_REUSE_RUNTIME_CHANGED');
  check(dataHash(input.fixtureContract)===b.fixture_contract_sha256,'RUNNER_REUSE_FIXTURE_CONTRACT_CHANGED');
  check(b.policy_input?.path==='docs/project-control/ci824-krm-release-contract.json','RUNNER_REUSE_POLICY_BINDING');
  const policy=path.resolve(sourceRoot,safePath(b.policy_input.path));safeOutput(policy);
  check(hash(policy)===b.policy_input.sha256,'RUNNER_REUSE_POLICY_CHANGED');
  check(Array.isArray(input.afterGraphBytes)&&input.afterGraphBytes.length>0,'RUNNER_REUSE_SOURCE_GRAPH');
  for(const row of input.afterGraphBytes){
    const file=path.resolve(sourceRoot,safePath(row.path));safeOutput(file);
    check(hash(file)===bytesHash(row.bytes),'RUNNER_REUSE_SOURCE_CHANGED');
  }
  const rows=input.afterGraphBytes.map(r=>({path:r.path,sha256:bytesHash(r.bytes)})).sort((a,b)=>a.path.localeCompare(b.path));
  check(dataHash(rows)===input.release.executor.sha256,'RUNNER_REUSE_SOURCE_FINGERPRINT');
  return b;
}
export function inspectIsolatedRunnerReuseCandidate({input,sourceRoot}){
  const binding=isolatedReuseBinding(input,sourceRoot);
  check(path.resolve(process.execPath)===path.resolve(binding.node_path),'RUNNER_REUSE_RUNTIME_PATH');
  // rolloverFixture legally supplies its in-memory contract to this independent
  // test process. It cannot alter any live authority or sealed bundle bytes.
  const saved=KRM.rollover;
  try{KRM.rollover=structuredClone(input.fixtureContract.rollover);
    const verified=consumeIsolatedRunnerReuseCandidate(input);
    return {schema_version:'krm-runner-isolated-inspection-v1',bundle_sha256:input.bundleHash,
    release_digest:input.release.digest,bundle_verified:verified.bundle_verified,
    payload_count:input.release.inventory.length,
    inventory_paths:input.release.inventory.map(r=>r.path).sort(),
    mutation_performed:false,production_admission:false,production_touched:false};
  }finally{KRM.rollover=saved;}
}
export function executeIsolatedRunnerReuseCandidate({input,sourceRoot}){
  const binding=isolatedReuseBinding(input,sourceRoot),runner='ops/ro-stack/krm-session-runner.mjs';
  evaluateRunnerReuseCandidate(input); // Reject an unadmitted source before importing it in the child.
  const driver=`import fs from 'node:fs';
    const request=JSON.parse(fs.readFileSync(0,'utf8'));
    for(const key of ['producerReleaseBytes','evidenceBytes'])request.input[key]=Buffer.from(request.input[key].data);
    for(const key of ['beforeGraphBytes','afterGraphBytes'])for(const row of request.input[key])row.bytes=Buffer.from(row.bytes.data);
    try{const m=await import(${JSON.stringify(pathToFileURL(path.join(sourceRoot,runner)).href)});
      const inspection=m.inspectIsolatedRunnerReuseCandidate(request);
      const {bytesHash}=await import(${JSON.stringify(pathToFileURL(path.join(sourceRoot,'ops/ro-stack/krm-release-data.mjs')).href)});
      console.log(JSON.stringify({inspection,child_pid:process.pid,node_sha256:bytesHash(fs.readFileSync(process.execPath)),
        runner_sha256:bytesHash(fs.readFileSync(${JSON.stringify(path.join(sourceRoot,runner))})),
        source_sha:request.input.release.cutover.executor_exact_sha,fingerprint:request.input.release.executor.sha256}));
    }catch(e){console.error(e.message);process.exitCode=1;}`;
  const child=execFileSync(binding.node_path,['--input-type=module','-e',driver],{
    cwd:sourceRoot,input:JSON.stringify({input,sourceRoot}),encoding:'utf8',windowsHide:true,
    env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},
    timeout:15000,maxBuffer:8*1024*1024,stdio:['pipe','pipe','pipe']});
  const observed=JSON.parse(child);
  check(Number.isInteger(observed.child_pid)&&observed.child_pid>0&&observed.child_pid!==process.pid&&
    observed.node_sha256===binding.node_sha256&&observed.source_sha===input.release.cutover.executor_exact_sha&&
    observed.fingerprint===input.release.executor.sha256&&observed.runner_sha256===hash(path.join(sourceRoot,runner)),
    'RUNNER_REUSE_EXECUTION_IDENTITY');
  check(same(observed.inspection,binding.expected_inspection),'RUNNER_REUSE_ACTUAL_RESULT_CHANGED');
  return {...observed,authority_kind:'OFFLINE_FIXTURE_ONLY',production_admission:false,production_touched:false};
}
export function discoverSessionRuns(outputRoot=DEFAULT_RUNNER_ROOT){
  safeOutput(outputRoot);if(!fs.existsSync(outputRoot))return [];
  const claims=fs.readdirSync(outputRoot).filter(p=>/^execution-[A-F0-9]{64}\.json$/.test(p));check(claims.length<=256,'RUNNER_INDEX_BOUND');
  return claims.map(p=>{const c=read(path.join(outputRoot,p));check(/^[a-f0-9-]{36}$/.test(c.run_id)&&path.resolve(c.run_directory)===path.resolve(outputRoot,c.run_id),'RUNNER_INDEX_PATH');
    safeOutput(c.run_directory);check(hash(path.join(c.run_directory,'descriptor.json'))===c.descriptor_sha256,'RUNNER_INDEX_DESCRIPTOR_CHANGED');return c.run_directory;});
}
export function verifyRunnerDependency(d){
  check(d?.module_name==='acorn'&&path.isAbsolute(d.node_path)&&!forbiddenRoot(d.node_path),'RUNNER_DEPENDENCY_PATH');
  const packageRoot=path.join(d.node_path,'acorn'),packagePath=path.join(packageRoot,'package.json');
  check(path.resolve(d.package_path)===packagePath&&hash(packagePath)===d.package_sha256,'RUNNER_DEPENDENCY_PACKAGE_CHANGED');
  const p=read(packagePath);
  check(p.name==='acorn'&&path.resolve(packageRoot,p.main)===path.resolve(d.entry_path)&&path.resolve(d.entry_path).startsWith(packageRoot+path.sep)&&hash(d.entry_path)===d.entry_sha256,'RUNNER_DEPENDENCY_CHANGED');
  safeOutput(d.node_path);return d;
}
function runnerDependency(){
  const entry=require.resolve('acorn');let p=path.dirname(entry);
  while(!fs.existsSync(path.join(p,'package.json'))){const parent=path.dirname(p);check(parent!==p,'RUNNER_DEPENDENCY_PACKAGE');p=parent;}
  return verifyRunnerDependency({module_name:'acorn',node_path:path.dirname(p),entry_path:entry,entry_sha256:hash(entry),package_path:path.join(p,'package.json'),package_sha256:hash(path.join(p,'package.json'))});
}
const write=(p,v,exclusive=false)=>{const b=JSON.stringify(v,null,2)+'\n';if(exclusive){const fd=fs.openSync(p,'wx');try{fs.writeFileSync(fd,b);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}else{const tmp=p+'.'+randomUUID()+'.tmp';write(tmp,v,true);fs.renameSync(tmp,p);}};
const git=(root,args)=>execFileSync('git',args,{cwd:root,windowsHide:true,timeout:30000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
const forbiddenRoot=root=>path.resolve(root).toLowerCase().startsWith(path.resolve('C:/Users/Administrator/ghost-island-production').toLowerCase());
function safeOutput(root){
  check(!forbiddenRoot(root),'RUNNER_OUTPUT_PRODUCTION_FORBIDDEN');
  for(let p=path.resolve(root);;p=path.dirname(p)){if(fs.existsSync(p))check(!fs.lstatSync(p).isSymbolicLink(),'RUNNER_OUTPUT_REPARSE');if(p===path.dirname(p))break;}
}
export function processState(pid){try{process.kill(pid,0);return 'LIVE';}catch(e){return e.code==='ESRCH'?'DEAD':'UNKNOWN';}}
export function exactProcessState(claim){
  const state=processState(claim.pid);if(state!=='LIVE')return state;
  try{const observed=processIdentity(claim.pid);return observed.started_at===claim.started_at&&
    path.resolve(observed.path).toLowerCase()===path.resolve(claim.path).toLowerCase()&&hash(observed.path)===claim.sha256?'LIVE':'UNKNOWN';}catch{return 'UNKNOWN';}
}
function processIdentity(pid){
  check(Number.isInteger(pid)&&pid>0,'RUNNER_PID');
  const command=`$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}';if(-not $p){throw 'RUNNER_PID_ABSENT'};[pscustomobject]@{pid=$p.ProcessId;started_at=$p.CreationDate.ToUniversalTime().ToString('o');path=$p.ExecutablePath;parent_pid=$p.ParentProcessId}|ConvertTo-Json -Compress`;
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,encoding:'utf8',timeout:15000}));
}
export function validateRunnerTask(task){
  check(['certification','v2-deploy-plan','canonical-operation'].includes(task.action),'RUNNER_ACTION_NOT_AUTHORIZED');
  if(task.action==='certification'){check(Number.isInteger(task.delay_ms)&&task.delay_ms>=0&&task.delay_ms<=30000,'RUNNER_CERTIFICATION_BOUND');return;}
  check(Array.isArray(task.argv)&&task.argv.length%2===0&&task.argv.every(x=>typeof x==='string'&&!/[\r\n]/.test(x)),'RUNNER_ARGUMENTS');
  const keys=task.argv.filter((_,i)=>i%2===0),a=Object.fromEntries(task.argv.filter((_,i)=>i%2===0).map((k,i)=>[k,task.argv[i*2+1]]));
  check(new Set(keys).size===keys.length,'RUNNER_DUPLICATE_ARGUMENT');
  const readonly=['--action','--release','--release-sha256','--authority','--authority-sha256','--snapshot','--snapshot-sha256','--planning','--planning-sha256','--candidate-root'];
  const resume=task.action==='canonical-operation'&&['v2-resume','v2-g108-dashboard-recover','v2-g108-hub-correct','v2-g108-job-web-correct'].includes(a['--action']);
  const resumeFlags=['--lease-id','--fence','--revision'];
  const controlled=[...readonly,...(resume?resumeFlags:[]),'--production-root','--transaction','--owner','--execute','--manifest','--manifest-sha256','--source-root','--output','--tests','--tests-sha256','--admission','--admission-sha256','--acceptance','--acceptance-sha256','--bundle','--bundle-sha256'];
  check(keys.every(k=>(task.action==='v2-deploy-plan'?readonly:controlled).includes(k)),'RUNNER_FLAG_NOT_AUTHORIZED');
  check(task.action==='v2-deploy-plan'?a['--action']==='v2-deploy-plan':['v2-apply','v2-resume','v2-g108-dashboard-recover','v2-g108-hub-correct','v2-g108-job-web-correct','v2-health','v2-acceptance','v2-finalize','v2-rollback'].includes(a['--action'])&&a['--execute']==='true','RUNNER_ACTION_NOT_AUTHORIZED');
  if(resume){
    check(/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(a['--lease-id']||'')&&
      ['--fence','--revision'].every(k=>/^(0|[1-9][0-9]*)$/.test(a[k]||'')&&Number.isSafeInteger(Number(a[k])))&&Number(a['--fence'])>0,'RUNNER_RESUME_IDENTITY');
    check(['--production-root','--release'].every(k=>path.isAbsolute(a[k]||''))&&
      /^[a-f0-9]{64}$/i.test(a['--release-sha256']||'')&&a['--transaction']&&a['--owner'],'RUNNER_RESUME_BINDING_REQUIRED');
  }
}
export function validateRunnerResumeBinding(task,journal,lease){
  validateRunnerTask(task);const a=Object.fromEntries(task.argv.filter((_,i)=>i%2===0).map((k,i)=>[k,task.argv[i*2+1]]));
  check(['v2-resume','v2-g108-dashboard-recover','v2-g108-hub-correct','v2-g108-job-web-correct'].includes(a['--action'])&&[journal,lease].every(x=>x?.transaction_id===a['--transaction']&&x.owner_task_id===a['--owner']&&
    x.lease_id===a['--lease-id']&&x.fencing_generation===Number(a['--fence']))&&journal.revision===Number(a['--revision'])&&lease.status==='ACTIVE','RUNNER_RESUME_BINDING_CHANGED');
}
function canonicalTask(task,sourceRoot){if(task.action!=='canonical-operation')return;const a=Object.fromEntries(task.argv.filter((_,i)=>i%2===0).map((k,i)=>[k,task.argv[i*2+1]]));
  check(hash(a['--release'])===a['--release-sha256']?.toUpperCase(),'RUNNER_RELEASE_HASH');const r=read(a['--release']);
  check(a['--transaction']===r.release_id&&a['--owner']===r.owner_task_id,'RUNNER_RELEASE_OWNER');
  const authority=canonicalLiveAuthority(r);
  if(['v2-resume','v2-g108-dashboard-recover','v2-g108-hub-correct','v2-g108-job-web-correct'].includes(a['--action']))validateRunnerResumeBinding(task,
    read(path.join(a['--production-root'],'.local/ro-stack/krm-transactions',r.release_id,'journal.json')),
    read(path.join(a['--production-root'],'.local/ro-stack/production-deployment-lease/lease.json')));
  const raw=JSON.parse(git(sourceRoot,['show',authority.authority_sha+':'+AUTHORITY_PATH]).toString());
  const profile=raw.release_admissions?.[r.release_id]?.service_index_representation;
  return profile===undefined?authority:{...authority,service_index_representation:profile,
    release_id:r.release_id,owner_task_id:r.owner_task_id,native_sha:r.sources.native.sha};
}
export const G108_SERVICE_INDEX_REPRESENTATION=Object.freeze({...G108_HUB_REPRESENTATION,
  files:Object.freeze(G108_HUB_REPRESENTATION.files.filter(f=>!['ops/ro-stack/krm-release-precheck.mjs','ops/ro-stack/krm-rollover.mjs','ops/ro-stack/krm-private-asset-gate.mjs'].includes(f.path)))});
export function validateRetainedRepresentation(task,m,authority,sealedRows,byteRows){
  const a=authority?.g108_amendment?.amendment,p=G108_PINS,hub=a?.schema_version===G108_HUB_CORRECTION.schema_version,
    closure=a?.schema_version==='krm-g108-closure-amendment-v1',service=authority?.service_index_representation,r=service?G108_SERVICE_INDEX_REPRESENTATION:hub?G108_HUB_REPRESENTATION:closure?G108_CLOSURE_REPRESENTATION:G108_REPRESENTATION;
  const argv=Object.fromEntries(task.argv?.filter((_,i)=>i%2===0).map((k,i)=>[k,task.argv[i*2+1]])||[]);
  if(service){
    check(service.schema_version==='g108-service-index-representation-v1' &&
      authority.release_id==='G108_SERVICE_INDEX_20261006_bfd4c1a' && service.release_id===authority.release_id &&
      service.owner_task_id===authority.owner_task_id && argv['--transaction']===service.release_id && argv['--owner']===service.owner_task_id &&
      authority.native_sha==='bfd4c1a161617e0f55f099e354928cd945bfd74a' &&
      service.manifest_digest===authority.release_manifest_digest && service.executor_sha===authority.executor_sha &&
      service.executor_sha===m.source_sha && service.fingerprint===m.fingerprint && /^[a-f0-9]{40}$/i.test(authority.authority_sha||'') &&
      task.action==='canonical-operation' && ['v2-apply','v2-resume','v2-health','v2-acceptance','v2-finalize','v2-rollback'].includes(argv['--action']) &&
      Array.isArray(service.task_hashes) && service.task_hashes.length>0 && service.task_hashes.length<=8 &&
      service.task_hashes.every(h=>/^[A-F0-9]{64}$/.test(h)) && service.task_hashes.includes(dataHash(task)) &&
      same(service.retained_representation,G108_SERVICE_INDEX_REPRESENTATION),'RUNNER_SERVICE_INDEX_AUTHORITY');
  }else{
  if(argv['--action']==='v2-g108-job-web-correct')check(same(a?.job_web,G108_JOB_WEB),'RUNNER_JOB_WEB_AUTHORITY');
  check(task.action==='canonical-operation'&&(hub?['v2-g108-hub-correct','v2-g108-job-web-correct','v2-health','v2-acceptance','v2-finalize']:closure?['v2-resume','v2-health','v2-acceptance','v2-finalize']:['v2-resume','v2-g108-dashboard-recover']).includes(argv['--action'])&&argv['--transaction']===p.transaction_id&&
    argv['--owner']===p.owner&&((hub||closure)&&['v2-health','v2-acceptance','v2-finalize'].includes(argv['--action'])||argv['--lease-id']===p.lease_id&&argv['--fence']===String(p.fence)&&argv['--revision']===(hub?'10':'7'))&&
    ['krm-g108-representation-amendment-v1','krm-g108-hash-case-amendment-v1','krm-g108-dashboard-amendment-v1','krm-g108-dashboard-continuation-amendment-v1','krm-g108-closure-amendment-v1',G108_HUB_CORRECTION.schema_version].includes(a?.schema_version)&&
    (argv['--action']!=='v2-g108-dashboard-recover'||['krm-g108-dashboard-amendment-v1','krm-g108-dashboard-continuation-amendment-v1'].includes(a.schema_version))&&same(a.original,p)&&same(a.retained_representation,r)&&
    a.executor.git_sha===m.source_sha&&a.executor.fingerprint===m.fingerprint&&authority.authority_sha&&(!closure||same(a.closure,G108_CLOSURE))&&(!hub||same(a.correction,G108_HUB_CORRECTION)),'RUNNER_RETAINED_AUTHORITY');
  }
  check(m.result==='BLOCK'&&m.clean_tree===true&&m.files.length===57&&new Set(m.files.map(f=>f.path)).size===57&&
    same(m.errors.map(e=>({path:e.path,error:e.error})).sort((x,y)=>x.path.localeCompare(y.path)),
      r.files.filter(pin=>!m.files.some(f=>f.path===pin.path&&f.raw_equal&&f.worktree_sha256===f.blob_sha256)).map(f=>({path:f.path,error:'MATERIALIZATION_BYTES_CHANGED'})).sort((x,y)=>x.path.localeCompare(y.path))), 'RUNNER_RETAINED_SCOPE');
  const rows=m.files.map(f=>({path:f.path,sha256:f.worktree_sha256})).sort((x,y)=>x.path.localeCompare(y.path));
  check(dataHash(rows)===m.fingerprint&&byteRows.length===r.files.length&&new Set(byteRows.map(f=>f.path)).size===r.files.length,'RUNNER_RETAINED_RAW_GRAPH');
  for(const f of m.files){
    // Same authorized graph bytes already passed the primary comparison.
    if(f.raw_equal&&f.worktree_sha256===f.blob_sha256)continue;
    check(!f.attributes.some(x=>/: (filter|working-tree-encoding|ident): /.test(x)&&!/: (unset|unspecified)$/.test(x)),'RUNNER_RETAINED_TRANSFORM');
    const pin=r.files.find(x=>x.path===f.path);
    if(!pin){check(f.checkout_filtered_equal&&['EXACT','EOL_ONLY'].includes(f.difference_class),'RUNNER_RETAINED_OTHER_FILE');continue;}
    const bytes=byteRows.find(x=>x.path===f.path),sealed=sealedRows.filter(x=>x.path===f.path);
    check(bytes&&f.blob_oid===pin.blob_oid&&f.worktree_sha256===pin.raw_sha256&&bytesHash(bytes.raw)===pin.raw_sha256&&
      bytesHash(bytes.blob)===f.blob_sha256&&f.git_blob_eol==='LF'&&f.worktree_eol==='MIXED'&&f.difference_class==='EOL_ONLY','RUNNER_RETAINED_BYTES');
    check(pin.provenance==='ORIGINAL_SEALED_EXECUTOR_ROW_MATCH'?sealed.length===1&&sealed[0].sha256===pin.raw_sha256:
      pin.provenance==='PC_ACCEPTED_CURRENT_EXECUTOR_GRAPH_MEMBER'&&sealed.length===0,'RUNNER_RETAINED_PROVENANCE');
    check(!bytes.raw.subarray(0,3).equals(Buffer.from([239,187,191]))&&!bytes.blob.includes(13)&&
      !bytes.raw.some((v,i)=>v===13&&bytes.raw[i+1]!==10),'RUNNER_RETAINED_ENCODING');
    check(Buffer.from([...bytes.raw].filter((v,i)=>!(v===13&&bytes.raw[i+1]===10))).equals(bytes.blob),'RUNNER_RETAINED_NON_EOL');
  }
  return {schema_version:'g108-retained-representation-acceptance-v1',filtered_result:m.result,
    authority_sha:authority.authority_sha,executor_sha:m.source_sha,actual_raw_execution_identity:dataHash(rows),retained:r};
}
export const liveRepresentation=authority=>authority?.service_index_representation?G108_SERVICE_INDEX_REPRESENTATION:authority?.g108_amendment?.amendment?.schema_version===G108_HUB_CORRECTION.schema_version?G108_HUB_REPRESENTATION:authority?.g108_amendment?.amendment?.schema_version==='krm-g108-closure-amendment-v1'?G108_CLOSURE_REPRESENTATION:G108_REPRESENTATION;
function runnerMaterialization(task,m,authority,sourceRoot){
  if(m.result==='PASS')return null;
  check(task.action==='canonical-operation'&&(authority?.service_index_representation||authority?.g108_amendment?.amendment?.retained_representation),'RUNNER_MATERIALIZATION');
  const argv=Object.fromEntries(task.argv.filter((_,i)=>i%2===0).map((k,i)=>[k,task.argv[i*2+1]]));
  const bundle=path.join(argv['--production-root'],'.local/ro-stack/krm-transactions',G108_PINS.transaction_id,'bundle/bundle.json');
  check(hash(bundle)===G108_PINS.bundle_sha256,'RUNNER_RETAINED_BUNDLE');
  const retained=liveRepresentation(authority);
  const bytes=retained.files.map(f=>({path:f.path,raw:fs.readFileSync(path.join(sourceRoot,f.path)),blob:git(sourceRoot,['show',m.source_sha+':'+f.path])}));
  return validateRetainedRepresentation(task,m,authority,read(bundle).executor_tooling,bytes);
}
export function runnerStatus(runDirectory,options={}){try{return runnerObservation(runDirectory,options);}catch(e){return {status:'UNKNOWN',reason:'RUNNER_EVIDENCE_INVALID',error_code:e.message,product_success:false};}}
function runnerObservation(runDirectory,{now=Date.now(),liveness=exactProcessState}={}){
  const descriptor=path.join(runDirectory,'descriptor.json');if(!fs.existsSync(descriptor))return {status:'UNKNOWN',reason:'DESCRIPTOR_ABSENT'};
  const d=read(descriptor),claimFile=path.join(runDirectory,'claim.json'),finalFile=path.join(runDirectory,'result.json'),beat=path.join(runDirectory,'heartbeat.json');
  const final=fs.existsSync(finalFile)?read(finalFile):null;
  if(final){const valid=final.schema_version==='krm-session-runner-result-v1'&&['EXITED','INTERRUPTED'].includes(final.status)&&Number.isInteger(final.exit_code)&&final.run_id===d.run_id&&final.descriptor_sha256===hash(descriptor)&&
    ['stdout','stderr'].every(n=>fs.existsSync(path.join(runDirectory,n+'.log'))&&hash(path.join(runDirectory,n+'.log'))===final[n+'_sha256']);
    return valid?{status:final.status,run_id:d.run_id,exit_code:final.exit_code,product_success:false,final}:{status:'UNKNOWN',reason:'FINAL_EVIDENCE_CHANGED',product_success:false};}
  const claim=fs.existsSync(claimFile)?read(claimFile):null,heartbeat=fs.existsSync(beat)?read(beat):null;
  const bound=claim?.run_id===d.run_id&&claim?.descriptor_sha256===hash(descriptor)&&claim?.sha256===d.node_sha256&&claim?.path===d.node_path;
  const state=bound?liveness(claim):'UNKNOWN';
  const fresh=heartbeat?.run_id===d.run_id&&heartbeat?.pid===claim?.pid&&Number.isFinite(Date.parse(heartbeat.at))&&now-Date.parse(heartbeat.at)>=0&&now-Date.parse(heartbeat.at)<15000;
  return {status:state==='DEAD'?'INTERRUPTED':state==='LIVE'&&fresh?'RUNNING':'UNKNOWN',run_id:d.run_id,
    liveness:state,claim,heartbeat,recovery_required:state==='DEAD',product_success:false};
}
export function prepareSessionRun({sourceRoot,outputRoot=DEFAULT_RUNNER_ROOT,sourceSha,authoritySha,task={action:'certification',delay_ms:0},timeoutSeconds=120}){
  safeOutput(outputRoot);
  validateRunnerTask(task);
  check(Number.isInteger(timeoutSeconds)&&timeoutSeconds>=10&&timeoutSeconds<=3600,'RUNNER_TIMEOUT');
  check(git(sourceRoot,['rev-parse','HEAD']).toString().trim()===sourceSha&&git(sourceRoot,['status','--porcelain']).length===0,'RUNNER_EXACT_CLEAN_SOURCE');
  check(/^[a-f0-9]{40}$/i.test(authoritySha),'RUNNER_AUTHORITY_SHA');
  const authorityBytes=git(sourceRoot,['show',authoritySha+':'+AUTHORITY_PATH]);
  const authority=JSON.parse(authorityBytes.toString());check(authority.status==='ACTIVE','RUNNER_CANONICAL_AUTHORITY_INACTIVE');
  check(git(sourceRoot,['remote','get-url','origin']).toString().trim()===REPOSITORY,'RUNNER_REPOSITORY');
  const sourceRef='refs/heads/'+git(sourceRoot,['branch','--show-current']).toString().trim();
  check(git(sourceRoot,['ls-remote','--exit-code','origin',sourceRef]).toString().trim()===sourceSha+'\t'+sourceRef,'RUNNER_PUBLISHED_SOURCE');
  check(git(sourceRoot,['ls-remote','--exit-code','origin',AUTHORITY_REF]).toString().trim()===authoritySha+'\t'+AUTHORITY_REF,'RUNNER_CANONICAL_AUTHORITY_EXACT');
  const liveAuthority=canonicalTask(task,sourceRoot);
  const executor=fixedExecutorIdentity(sourceRoot),sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{windowsHide:true,encoding:'utf8'}).trim();
  const materialization=materializationIdentity({root:sourceRoot,sourceSha,executor});const representation=runnerMaterialization(task,materialization,liveAuthority,sourceRoot);
  const key=dataHash({sourceSha,authoritySha,task}),claim=path.join(outputRoot,'execution-'+key+'.json');
  fs.mkdirSync(outputRoot,{recursive:true});check(!fs.existsSync(claim),'RUNNER_DUPLICATE_EXECUTION_CLAIM');
  const runId=randomUUID(),runDirectory=path.join(outputRoot,runId);fs.mkdirSync(runDirectory);
  const d={schema_version:'krm-session-runner-v1',run_id:runId,run_key:key,source_root:path.resolve(sourceRoot),source_sha:sourceSha,
    authority_sha:authoritySha,authority_blob_sha256:bytesHash(authorityBytes),executor_fingerprint:executor.sha256,executor_files:executor.files,materialization_identity:materialization.execution_identity,retained_representation:representation,
    node_path:process.execPath,node_sha256:hash(process.execPath),executor_path:path.join(sourceRoot,'ops/ro-stack/krm-release-executor.mjs'),
    runner_script_sha256:hash(path.join(sourceRoot,'ops/ro-stack/krm-session-runner.ps1')),windows_sid:sid,
    runtime_dependency:runnerDependency(),task,timeout_seconds:timeoutSeconds,run_directory:runDirectory,execution_claim:claim,identity_role:task.action==='canonical-operation'?'CANONICAL_ADMITTED_OPERATION':'SOURCE_CERTIFICATION_ONLY',production_mutation_authorized:task.action==='canonical-operation'};
  const descriptor=path.join(runDirectory,'descriptor.json');write(descriptor,d,true);
  write(claim,{run_id:runId,descriptor_sha256:hash(descriptor),run_directory:runDirectory},true);
  return {descriptor,sha256:hash(descriptor),run_id:runId,run_directory:runDirectory};
}
export function launchSessionRun({descriptor,sha256}){
  check(hash(descriptor)===sha256.toUpperCase(),'RUNNER_DESCRIPTOR_HASH');const d=read(descriptor);
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(d.source_root,'ops/ro-stack/krm-session-runner.ps1'),
    '-Action','launch','-Descriptor',descriptor,'-DescriptorSha256',sha256],{windowsHide:true,encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']}));
}
export async function sessionRunnerWorker({descriptor,descriptorSha256}){
  check(hash(descriptor)===descriptorSha256.toUpperCase(),'RUNNER_DESCRIPTOR_HASH');const d=read(descriptor);
  check(d.schema_version==='krm-session-runner-v1'&&d.production_mutation_authorized===(d.task.action==='canonical-operation')&&d.identity_role===(d.task.action==='canonical-operation'?'CANONICAL_ADMITTED_OPERATION':'SOURCE_CERTIFICATION_ONLY'),'RUNNER_SCHEMA');
  validateRunnerTask(d.task);const liveAuthority=canonicalTask(d.task,d.source_root);
  verifyRunnerDependency(d.runtime_dependency);check(path.resolve(require.resolve('acorn'))===path.resolve(d.runtime_dependency.entry_path),'RUNNER_DEPENDENCY_RESOLUTION_CHANGED');
  check(path.resolve(descriptor)===path.join(d.run_directory,'descriptor.json')&&!forbiddenRoot(d.run_directory),'RUNNER_PATH');
  safeOutput(d.run_directory);
  check(hash(process.execPath)===d.node_sha256&&path.resolve(process.execPath)===path.resolve(d.node_path),'RUNNER_NODE_IDENTITY');
  check(git(d.source_root,['rev-parse','HEAD']).toString().trim()===d.source_sha&&git(d.source_root,['status','--porcelain']).length===0,'RUNNER_EXACT_CLEAN_SOURCE');
  check(same(fixedExecutorIdentity(d.source_root).files,d.executor_files)&&fixedExecutorIdentity(d.source_root).sha256===d.executor_fingerprint,'RUNNER_EXECUTOR_CHANGED');
  check(bytesHash(git(d.source_root,['show',d.authority_sha+':'+AUTHORITY_PATH]))===d.authority_blob_sha256,'RUNNER_AUTHORITY_CHANGED');
  check(hash(path.join(d.source_root,'ops/ro-stack/krm-session-runner.ps1'))===d.runner_script_sha256,'RUNNER_SCRIPT_CHANGED');
  const materialization=materializationIdentity({root:d.source_root,sourceSha:d.source_sha});
  const representation=runnerMaterialization(d.task,materialization,liveAuthority,d.source_root);
  check(materialization.execution_identity===d.materialization_identity&&same(representation,d.retained_representation??null),'RUNNER_MATERIALIZATION_CHANGED');
  const claim=read(d.execution_claim);check(claim.run_id===d.run_id&&claim.descriptor_sha256===descriptorSha256.toUpperCase(),'RUNNER_CLAIM');
  const identity=processIdentity(process.pid),started=identity.started_at,claimPath=path.join(d.run_directory,'claim.json');
  check(path.resolve(identity.path).toLowerCase()===path.resolve(d.node_path).toLowerCase(),'RUNNER_PROCESS_PATH');
  write(claimPath,{...identity,path:d.node_path,sha256:d.node_sha256,run_id:d.run_id,descriptor_sha256:descriptorSha256.toUpperCase()},true);
  const beat=stage=>write(path.join(d.run_directory,'heartbeat.json'),{run_id:d.run_id,pid:process.pid,at:new Date().toISOString(),stage});
  beat('CLAIMED');const interval=setInterval(()=>beat('EXECUTING'),1000);
  const out=fs.openSync(path.join(d.run_directory,'stdout.log'),'wx'),err=fs.openSync(path.join(d.run_directory,'stderr.log'),'wx');
  let child,timer,exitCode=1,interrupted=false;
  try{
    const argv=d.task.action==='certification'?['--action','accelerator-certification','--delay-ms',String(d.task.delay_ms)]:d.task.argv;
    child=spawn(d.node_path,[d.executor_path,...argv],{cwd:d.source_root,windowsHide:true,stdio:['ignore',out,err]});
    const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{if(signal)interrupted=true;resolve(code??1);});});
    timer=setTimeout(()=>{interrupted=true;child.kill();},Math.max(1000,(d.timeout_seconds-5)*1000));
    let childIdentity;try{childIdentity=processIdentity(child.pid);}catch{childIdentity={pid:child.pid,started_at:null,observation:'EXITED_BEFORE_IDENTITY_READ'};}
    write(path.join(d.run_directory,'child.json'),{...childIdentity,path:d.node_path,sha256:d.node_sha256,executor_path:d.executor_path},true);
    exitCode=await exited;clearTimeout(timer);
  }catch(e){fs.writeSync(err,String(e.stack||e));exitCode=1;}finally{
    clearTimeout(timer);clearInterval(interval);fs.fsyncSync(out);fs.fsyncSync(err);fs.closeSync(out);fs.closeSync(err);beat('EXITED');
    write(path.join(d.run_directory,'result.json'),{schema_version:'krm-session-runner-result-v1',run_id:d.run_id,descriptor_sha256:descriptorSha256.toUpperCase(),
      status:interrupted?'INTERRUPTED':'EXITED',exit_code:exitCode,started_at:started,ended_at:new Date().toISOString(),stdout_sha256:hash(path.join(d.run_directory,'stdout.log')),
      stderr_sha256:hash(path.join(d.run_directory,'stderr.log')),product_success:false,production_touched:d.production_mutation_authorized},true);
    // The scheduler wrapper removes only this run's registration after exit.
  }
  return runnerStatus(d.run_directory);
}
export function cleanupCompletedRun({descriptor,sha256}){
  const d=read(descriptor);check(hash(descriptor)===sha256.toUpperCase(),'RUNNER_DESCRIPTOR_HASH');check(['EXITED','INTERRUPTED'].includes(runnerStatus(d.run_directory).status),'RUNNER_CLEANUP_NOT_COMPLETE');
  return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',path.join(d.source_root,'ops/ro-stack/krm-session-runner.ps1'),'-Action','remove-completed','-Descriptor',descriptor,'-DescriptorSha256',sha256],{windowsHide:true,encoding:'utf8',timeout:30000});
}
