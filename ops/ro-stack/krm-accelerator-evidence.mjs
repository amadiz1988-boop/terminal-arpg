// Evidence helpers for the existing KRM executor. They never grant deployment authority.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {dataHash,bytesHash,fixedExecutorIdentity,safePath,same} from './krm-release-data.mjs';
const check=(v,c)=>{if(!v)throw Error(c);};
const sha=(v,n=64)=>typeof v==='string'&&new RegExp(`^[a-f0-9]{${n}}$`,'i').test(v);
const canonical=v=>JSON.stringify(v,null,2)+'\n';
const digestFile=p=>bytesHash(fs.readFileSync(p));
const git=(root,args,optional=false)=>{try{return execFileSync('git',args,{cwd:root,windowsHide:true,timeout:30000,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']});}catch(e){if(optional&&e.status===1)return Buffer.alloc(0);throw Error('MATERIALIZATION_GIT:'+args[0]);}};
const eol=b=>{const s=b.toString('utf8'),crlf=(s.match(/\r\n/g)||[]).length,lf=(s.match(/(?<!\r)\n/g)||[]).length;return crlf&&lf?'MIXED':crlf?'CRLF':lf?'LF':'NONE';};
const withoutCRLF=b=>Buffer.from([...b].filter((v,i)=>!(v===13&&b[i+1]===10)));
export function materializationIdentity({root,sourceSha,executor=fixedExecutorIdentity(root)}){
  check(sha(sourceSha,40),'MATERIALIZATION_SOURCE_SHA');
  const config=Object.fromEntries(['core.autocrlf','core.eol'].map(k=>[k,git(root,['config','--show-origin','--get',k],true).toString('utf8').trim()||null]));
  const files=[],errors=[];
  for(const f of executor.files){
    const p=safePath(f.path),blob=git(root,['show',sourceSha+':'+p]),work=fs.readFileSync(path.resolve(root,p));
    // The caller binds sourceSha and executor bytes. Compare that actual source
    // first; a hypothetical checkout transform cannot change identical bytes.
    const rawEqual=blob.equals(work),workHash=bytesHash(work),exact=rawEqual&&workHash===f.sha256;
    const filtered=exact?work:git(root,['cat-file','--filters',sourceSha+':'+p]);
    const attrs=git(root,['check-attr','-a','--',p]).toString('utf8').trim().split(/\r?\n/).filter(Boolean);
    const transforms=attrs.filter(x=>/: (filter|working-tree-encoding|ident): /.test(x)&&!/: (unset|unspecified)$/.test(x));
    const filteredEqual=exact?null:filtered.equals(work);
    const eolOnly=blob.equals(work)||withoutCRLF(blob).equals(withoutCRLF(work));
    const row={path:p,blob_oid:git(root,['rev-parse',sourceSha+':'+p]).toString('utf8').trim(),blob_sha256:bytesHash(blob),
      materialized_sha256:bytesHash(filtered),worktree_sha256:workHash,git_blob_eol:eol(blob),worktree_eol:eol(work),attributes:attrs,
      raw_equal:rawEqual,checkout_filtered_equal:filteredEqual,comparison:exact?'BOUND_SOURCE_BYTES_EXACT':'CHECKOUT_TRANSFORM_CHECK',difference_class:rawEqual?'EXACT':eolOnly?'EOL_ONLY':'CONTENT_TRANSFORM'};
    files.push(row);
    if(!exact&&(transforms.length||!filteredEqual||!eolOnly||row.worktree_sha256!==f.sha256))errors.push({path:p,error:transforms.length?'UNEXPECTED_TRANSFORM':!eolOnly?'NON_EOL_DIFFERENCE':'MATERIALIZATION_BYTES_CHANGED'});
  }
  const clean=git(root,['status','--porcelain']).length===0;
  const policy={config_origin:config,attributes:files.map(({path,attributes})=>({path,attributes}))};
  const execution={files:files.map(({path,materialized_sha256})=>({path,sha256:materialized_sha256})),fingerprint:executor.sha256};
  return {schema_version:'krm-materialization-identity-v1',result:errors.length||!clean?'BLOCK':'PASS',source_sha:sourceSha,
    source_tree:git(root,['rev-parse',sourceSha+'^{tree}']).toString('utf8').trim(),executor_file_count:files.length,
    git_blob_eol:[...new Set(files.map(f=>f.git_blob_eol))],worktree_eol:[...new Set(files.map(f=>f.worktree_eol))],checkout_policy:policy,
    config_origin:config,checkout_policy_sha256:dataHash(policy),execution_identity:dataHash(execution),
    checkout_filtered_match_count:files.filter(f=>f.checkout_filtered_equal).length,raw_blob_match_count:files.filter(f=>f.raw_equal).length,
    fingerprint:executor.sha256,clean_tree:clean,files,errors,production_touched:false};
}
// Legacy strings name Product files only. Structured rows bind exactly one
// root and its bytes; the root is part of the immutable evidence identity.
export function validationDependencyClosure(test,current){
  check(test.graph_complete===true&&Array.isArray(test.dependency_closure)&&test.dependency_closure.length>0,'DEPENDENCY_CLOSURE_UNKNOWN');
  const files=test.dependency_closure.map(row=>{
    const legacy=typeof row==='string';
    check(legacy||(row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===3&&
      Object.keys(row).every(k=>['root','path','sha256'].includes(k))),'DEPENDENCY_SHAPE');
    const root=legacy?'PRODUCT_CANDIDATE':row.root;
    check(['PRODUCT_CANDIDATE','CANONICAL_TOOLING'].includes(root),'DEPENDENCY_ROOT');
    const p=safePath(legacy?row:row.path),h=legacy?current.file_hashes?.[p]:row.sha256;
    check(sha(h),'DEPENDENCY_HASH_UNKNOWN');return {root,path:p,sha256:h.toUpperCase()};
  }).sort((a,b)=>a.root.localeCompare(b.root)||a.path.localeCompare(b.path));
  check(new Set(files.map(f=>f.root+':'+f.path.toLowerCase())).size===files.length,'DEPENDENCY_DUPLICATE');
  return files;
}
// Executed test sources are Git provenance, never a third payload root.
// Their exact list is the fixture version; runtime dependencies stay in closure.
export function validationFixtureSource(test){
  if(!Object.hasOwn(test,'fixture_source'))return null;
  const v=test.fixture_source,shape=(row,keys)=>row&&typeof row==='object'&&!Array.isArray(row)&&
    Object.keys(row).length===keys.length&&Object.keys(row).every(k=>keys.includes(k));
  check(shape(v,['schema_version','source_sha','files'])&&v.schema_version==='krm-fixture-source-v1','FIXTURE_SOURCE_SHAPE');
  check(sha(v.source_sha,40),'FIXTURE_SOURCE_SHA');
  check(Array.isArray(v.files)&&v.files.length>0,'FIXTURE_SOURCE_FILES');
  const files=v.files.map(row=>{
    check(shape(row,['path','sha256']),'FIXTURE_SOURCE_FILE_SHAPE');
    const p=safePath(row.path);
    check(/^ops\/ro-stack\/tests\/test-[A-Za-z0-9][A-Za-z0-9._-]*\.mjs$/.test(p),'FIXTURE_SOURCE_PATH');
    check(sha(row.sha256),'FIXTURE_SOURCE_HASH');return {path:p,sha256:row.sha256.toUpperCase()};
  }).sort((a,b)=>a.path.localeCompare(b.path));
  check(new Set(files.map(f=>f.path.toLowerCase())).size===files.length,'FIXTURE_SOURCE_DUPLICATE');
  check(test.fixture_version===dataHash(files),'FIXTURE_SOURCE_VERSION');
  return {schema_version:v.schema_version,source_sha:v.source_sha.toLowerCase(),files};
}
function dependencies(test,current){
  const files=validationDependencyClosure(test,current);
  check(typeof test.fixture_version==='string'&&test.fixture_version.length>0,'FIXTURE_UNKNOWN');
  check(Array.isArray(test.depends_on)&&test.depends_on.every(k=>['executor_fingerprint','authority_semantic_identity','environment_identity','materialization_identity'].includes(k)),'DEPENDENCY_CONTRACT_UNKNOWN');
  const identities={};for(const k of [...test.depends_on].sort()){check(sha(current[k]),'IDENTITY_UNKNOWN:'+k);identities[k]=current[k].toUpperCase();}
  const fixture=validationFixtureSource(test);
  check(!fixture||!files.some(row=>fixture.files.some(f=>f.path.toLowerCase()===row.path.toLowerCase())),'FIXTURE_SOURCE_DEPENDENCY_OVERLAP');
  return {closure:files,fixture_version:test.fixture_version,identities,...(fixture?{fixture_source:fixture}:{})};
}
export function incrementalValidation({current,tests=[],receipts=[]}){
  const REUSE=[],RERUN=[],INVALIDATED_RECEIPTS=[],details=[];
  check(new Set(tests.map(t=>t.test_id)).size===tests.length,'TEST_ID_DUPLICATE');
  for(const t of tests){let reason='NO_RECEIPT',key=null;
    try{
      key=dependencies(t,current);const found=receipts.filter(r=>r.test_id===t.test_id);check(found.length===1,'RECEIPT_NOT_UNIQUE');
      const r=found[0];check(sha(r.sha256)&&digestFile(r.path)===r.sha256.toUpperCase(),'RECEIPT_BYTES_CHANGED');
      const v=JSON.parse(fs.readFileSync(r.path,'utf8'));check(v.schema_version==='krm-validation-evidence-v2'&&v.test_id===t.test_id&&v.result==='PASS','RECEIPT_NOT_PASS');
      check(same(v.dependencies,key),'DEPENDENCY_CHANGED');reason='UNCHANGED_DEPENDENCIES';REUSE.push(t.test_id);
    }catch(e){reason=e.message;RERUN.push(t.test_id);if(receipts.some(r=>r.test_id===t.test_id))INVALIDATED_RECEIPTS.push(t.test_id);}
    details.push({test_id:t.test_id,decision:reason==='UNCHANGED_DEPENDENCIES'?'REUSE':'RERUN',reason,dependency_digest:key?dataHash(key):null});
  }
  return {schema_version:'krm-incremental-validation-v2',REUSE,RERUN,INVALIDATED_RECEIPTS,details,FULL_REGRESSION_REQUIRED:false,source_sha:current.source_sha??null};
}
export function validationEvidence({test,current,result}){
  check(['PASS','FAIL'].includes(result),'VALIDATION_RESULT');
  return {schema_version:'krm-validation-evidence-v2',test_id:test.test_id,result,source_sha:current.source_sha,dependencies:dependencies(test,current)};
}
export function phaseResumePlan({tuple,phases,receipts,current}){
  let previous=null,first=null;const reused=[],rerun=[];
  for(const phase of phases){const r=receipts.find(x=>x.phase===phase.id);let valid=false;
    try{check(r&&digestFile(r.path)===r.sha256.toUpperCase(),'PHASE_RECEIPT_BYTES');const v=JSON.parse(fs.readFileSync(r.path,'utf8'));
      check(v.schema_version==='krm-phase-evidence-v1'&&v.phase===phase.id&&v.result==='COMPLETE'&&same(v.tuple,tuple)&&v.previous_sha256===previous,'PHASE_CHAIN');
      check(same(v.dependencies,dependencies(phase.test,current)),'PHASE_DEPENDENCY_CHANGED');valid=true;
    }catch{}
    if(!valid&&first===null)first=phase.id;
    if(first===null){reused.push(phase.id);previous=r.sha256.toUpperCase();}else rerun.push(phase.id);
  }
  return {LAST_GOOD:reused.at(-1)??'NONE',CURRENT:first??'COMPLETE',FIRST_BROKEN_TRANSITION:first??'NONE',REUSE_PHASES:reused,RERUN_PHASES:rerun,
    authority:'EVIDENCE_ONLY_EXISTING_KRM_JOURNAL',tuple,production_touched:false};
}
export function writePhaseEvidence({file,phase,tuple,test,current,previousSha256=null,result}){
  check(result==='COMPLETE','PHASE_NOT_COMPLETE');check(sha(tuple.transaction_sha256)&&typeof tuple.owner==='string'&&tuple.owner.length>0&&sha(tuple.lease_sha256)&&Number.isSafeInteger(tuple.fence)&&tuple.fence>0,'PHASE_TUPLE');
  const v={schema_version:'krm-phase-evidence-v1',phase,tuple,previous_sha256:previousSha256,result,dependencies:dependencies(test,current)};
  const fd=fs.openSync(file,'wx');try{fs.writeFileSync(fd,canonical(v));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  return {phase,path:file,sha256:digestFile(file)};
}
export function classifyExecutor({lock,liveness,prefix=[],mutationStarted}){
  if(liveness==='LIVE')return 'LIVE_EXECUTOR';
  if(liveness!=='DEAD'||!lock?.pid||mutationStarted===undefined)return 'UNKNOWN_EXECUTOR_STATE';
  if(prefix.length)return 'DEAD_EXECUTOR_WITH_TERMINAL_PREFIX';
  return mutationStarted?'DEAD_EXECUTOR_PRE_TERMINAL':'DEAD_EXECUTOR_PRE_MUTATION';
}
export function verifyRecoveryContract({contract,observed}){
  check(contract.schema_version==='krm-governed-recovery-v1'&&contract.allowed_recovery_count===1,'RECOVERY_SCHEMA');
  check(contract.tuple&&['transaction_id','owner_task_id','lease_id'].every(k=>typeof contract.tuple[k]==='string'&&contract.tuple[k].length>0)&&Number.isSafeInteger(contract.tuple.fence)&&contract.tuple.fence>0,'RECOVERY_TUPLE');
  check(same(contract.tuple,observed.tuple)&&same(contract.anchors,observed.anchors),'RECOVERY_ANCHORS');
  check(sha(contract.lock.sha256)&&same(contract.lock,observed.lock)&&observed.liveness==='DEAD','RECOVERY_DEAD_EXACT_LOCK');
  check(observed.competing_executor===false&&same(contract.prefix,observed.prefix),'RECOVERY_PREFIX_CAS');
  check(observed.consumed===false,'RECOVERY_CONSUMED');
  check(['RESUME_EXISTING_PHASE','RESUME_IMMUTABLE_TERMINAL_PLAN'].includes(contract.next_action),'RECOVERY_NEXT_ACTION');
  const classification=classifyExecutor({lock:observed.lock,liveness:observed.liveness,prefix:observed.prefix,mutationStarted:observed.mutation_started});
  check(classification!=='UNKNOWN_EXECUTOR_STATE','RECOVERY_STATE_UNKNOWN');
  return {eligible:true,classification,next_action:contract.next_action,authority:'CANONICAL_CALLER_REQUIRED',production_touched:false};
}
// One shared commit kernel; the canonical caller supplies fresh authority/CAS checks.
export function completeDeadLockRecovery({lockFile,archiveFile,receiptFile,sha256,pid,isAlive,verifyBoundary,receipt}){
  check(!fs.existsSync(receiptFile),'RECOVERY_CONSUMED');
  const archive=preserveDeadLock({lockFile,archiveFile,sha256,pid,isAlive,verifyBoundary});
  verifyBoundary();check(digestFile(lockFile)===sha256.toUpperCase()&&isAlive(pid)===false,'STALE_LOCK_BOUNDARY_CHANGED');
  const value=typeof receipt==='function'?receipt(archive):receipt,fd=fs.openSync(receiptFile,'wx');
  try{fs.writeFileSync(fd,canonical(value));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  verifyBoundary();check(digestFile(lockFile)===sha256.toUpperCase()&&isAlive(pid)===false,'STALE_LOCK_BOUNDARY_CHANGED');
  fs.unlinkSync(lockFile);return {archive,receipt:{path:receiptFile,sha256:digestFile(receiptFile)}};
}
// Shared irreversible archive primitive. The caller retains all lease/authority checks.
export function preserveDeadLock({lockFile,archiveFile,sha256,pid,isAlive,verifyBoundary}){
  const checkBoundary=()=>{verifyBoundary();check(digestFile(lockFile)===sha256.toUpperCase()&&isAlive(pid)===false,'STALE_LOCK_BOUNDARY_CHANGED');};
  checkBoundary();const b=fs.readFileSync(lockFile),fd=fs.openSync(archiveFile,'wx');
  try{fs.writeFileSync(fd,b);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  check(digestFile(archiveFile)===sha256.toUpperCase(),'STALE_LOCK_ARCHIVE_CHANGED');checkBoundary();
  return {path:archiveFile,sha256:digestFile(archiveFile)};
}
export function verifyTerminalResume({planBytes,contract,observed}){
  check(contract.schema_version==='krm-immutable-terminal-resume-v1'&&contract.allowed_resume_count===1,'TERMINAL_RESUME_SCHEMA');
  check(sha(contract.plan_sha256)&&contract.tuple&&['transaction_id','owner_task_id','lease_id'].every(k=>typeof contract.tuple[k]==='string'&&contract.tuple[k].length>0)&&Number.isSafeInteger(contract.tuple.fence)&&contract.tuple.fence>0,'TERMINAL_RESUME_TUPLE');
  check([contract.producer,contract.resumer].every(i=>i&&sha(i.executor_sha??i.sha,40)&&sha(i.authority_sha,40)&&sha(i.fingerprint)),'TERMINAL_RESUME_IDENTITY');
  check(bytesHash(planBytes)===contract.plan_sha256.toUpperCase(),'TERMINAL_PLAN_HASH');
  const plan=JSON.parse(planBytes.toString('utf8'));
  check(sha(contract.plan_sha256)&&Number.isInteger(contract.cas_index)&&contract.cas_index>=0&&contract.cas_index<=7,'TERMINAL_RESUME_CAS');
  check(contract.tuple?.transaction_id===plan.receipt?.transaction_id&&contract.tuple.owner_task_id===plan.receipt?.owner_task_id&&
    contract.tuple.lease_id===plan.receipt?.lease_id&&contract.tuple.fence===plan.receipt?.fencing_generation&&plan.receipt?.result==='PROMOTED','TERMINAL_PLAN_TUPLE');
  const producer=plan.producer??(plan.receipt?.tooling_adoption?{executor_sha:plan.receipt.tooling_adoption.executing_tooling?.tooling_sha,fingerprint:plan.receipt.tooling_adoption.executing_tooling?.fingerprint,authority_sha:plan.receipt.tooling_adoption.authority_sha}:null);
  check(same(producer,contract.producer),'TERMINAL_HISTORICAL_PRODUCER');
  check(same(contract.tuple,observed.tuple)&&same(contract.producer,observed.producer)&&same(contract.resumer,observed.resumer),'TERMINAL_IDENTITIES');
  check(same(contract.prefix,observed.prefix)&&contract.cas_index===observed.cas_index&&same(contract.stale_lock,observed.stale_lock),'TERMINAL_PREFIX_CAS');
  check(observed.consumed===false&&observed.current_authority_exact===true,'TERMINAL_RESUME_AUTHORITY');
  return {eligible:true,cas_index:contract.cas_index,producer:contract.producer,resumer:contract.resumer,immutable_plan_sha256:contract.plan_sha256};
}
export function terminalPrefixIndex(actual,steps){
  for(let n=0;n<=steps.length;n++)if(steps.every(([,before,after],i)=>same(actual[i],i<n?(after===null?undefined:after):before)))return n;
  throw Error('G95_TERMINAL_CAS_CHANGED');
}
const DIAGNOSTIC_STAGES=new Set(['entry','release_load','entry_authority','web_context','web_authority',
  'reboot_policy','predecessor_baseline','source_published','predecessor_history']);
export function profileValidation({phaseEvidence=false,phaseTimings=false}={}){const rows=[],memo=new Map(),started=performance.now();let sequence=0;
  // Diagnostic observations only: bounded, synchronous stderr, never receipts.
  const emit=(stage,event)=>{
    if(!phaseEvidence)return;check(DIAGNOSTIC_STAGES.has(stage),'PHASE_DIAGNOSTIC_STAGE_INVALID');
    if(sequence>=64)return;
    const line=JSON.stringify({schema_version:'krm-phase-diagnostic-v1',sequence:++sequence,stage,event,
      elapsed_ms:Number((performance.now()-started).toFixed(3))})+'\n';
    try {fs.writeSync(2,line);} catch {} // A diagnostic sink cannot change governance or the operation result.
  };
  return {
  phaseSync(stage,fn){const start=performance.now();let status='FAIL';emit(stage,'ENTER');
    try {const value=fn();status='PASS';emit(stage,'COMPLETE');return value;}
    catch(error){emit(stage,'ERROR');throw error;}
    finally{if(phaseTimings)rows.push({operation:'phase:'+stage,elapsed_ms:performance.now()-start,reused:false,status});}},
  async phase(stage,fn){const start=performance.now();let status='FAIL';emit(stage,'ENTER');
    try {const value=await fn();status='PASS';emit(stage,'COMPLETE');return value;}
    catch(error){emit(stage,'ERROR');throw error;}
    finally{if(phaseTimings)rows.push({operation:'phase:'+stage,elapsed_ms:performance.now()-start,reused:false,status});}},
  measureSync(operation,fn){const start=performance.now();let status='FAIL';
    try{const value=fn();status='PASS';return value;}
    finally{rows.push({operation,elapsed_ms:performance.now()-start,reused:false,status});}},
  immutableSync(reference,operation,readBytes,fn){const start=performance.now();let status='FAIL',reused=false,bytesVerified=0;
    try{const bytes=readBytes();check(bytesHash(bytes)===reference.sha256.toUpperCase(),'PROFILE_IMMUTABLE_BYTES_CHANGED');
      bytesVerified=bytes.length;const key=operation+':'+reference.sha256.toUpperCase();reused=memo.has(key);
      const value=reused?structuredClone(memo.get(key)):fn(bytes);
      if(!reused)memo.set(key,structuredClone(value));status='PASS';return value;
    }finally{rows.push({operation,elapsed_ms:performance.now()-start,reused,status,bytes_verified:bytesVerified});}},
  async measure(operation,fn){const start=performance.now();let status='FAIL';
    try{const value=await fn();status='PASS';return value;}
    finally{rows.push({operation,elapsed_ms:performance.now()-start,reused:false,status});}},
  async immutable(reference,operation,readBytes,fn){const start=performance.now();let status='FAIL',reused=false,bytesVerified=0;
    try{const bytes=await readBytes();check(bytesHash(bytes)===reference.sha256.toUpperCase(),'PROFILE_IMMUTABLE_BYTES_CHANGED');
      bytesVerified=bytes.length;const key=operation+':'+reference.sha256.toUpperCase();reused=memo.has(key);let value;
      if(reused)value=structuredClone(memo.get(key));else{value=await fn(bytes);memo.set(key,structuredClone(value));}
      status='PASS';return value;
    }finally{rows.push({operation,elapsed_ms:performance.now()-start,reused,status,bytes_verified:bytesVerified});}},
  report(){const groups=new Map();
    for(const row of rows){let group=groups.get(row.operation);
      if(!group){group={operation:row.operation,calls:0,failed_calls:0,reused_calls:0,elapsed_ms:0,failed_elapsed_ms:0,bytes_verified:0};groups.set(row.operation,group);}
      group.calls++;group.elapsed_ms+=row.elapsed_ms;group.bytes_verified+=row.bytes_verified||0;
      if(row.status==='FAIL'){group.failed_calls++;group.failed_elapsed_ms+=row.elapsed_ms;}
      if(row.reused)group.reused_calls++;
    }
    return {schema_version:'krm-validation-profile-v1',scope:'MEASURED_CALLS_ONLY',rows:structuredClone(rows),
      observation_elapsed_ms:performance.now()-started,
      summary_scope:'INCLUSIVE_CALL_TIME_NOT_DEPLOYMENT_TOTAL',
      summary:[...groups.values()].sort((a,b)=>b.elapsed_ms-a.elapsed_ms),production_speedup:'NOT_MEASURED'};}
};}
