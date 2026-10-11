// Bounded recovery authority for one APPLIED V2 transaction. Never dispatches payload.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {STATE,check,equal,sameHash,hash,read,at,now,writeNew,atomic,reference,verifyReference,
  assertRoot,assertFiles,assertRuntime,assertNoLiveTransaction,transactionPath,isG106RawRecoveryEvidence} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {runtimeAdapter} from './deploy-native-candidate.mjs';
import {inspectKrmAppliedSql} from './krm-authority-adapter.mjs';
import {verifyAbortSqlState} from './krm-abort.mjs';
import {git,manifestDigest} from './web-complete-manifest.mjs';
import {fixedExecutorIdentity} from './krm-release-data.mjs';
import {probeG95Health,readWebSqlState} from './krm-web-only-executor.mjs';
import {G106_RECOVERY,HUNT_RECOVERY,G114_RECOVERY,G114_CLOSURE,G114_F34_RECOVERY,canonicalLiveAuthority} from './krm-v2-authority.mjs';
import {windowsPowerShellEnv} from './legacy-production-baseline.mjs'; import {G145_CLOSURE,isG145Pins,verifyG145FailedAcceptance} from './krm-g145-failed-closure.mjs';
export const POST_SCHEMA='krm-g95-postapply-closure-v1';
export const POST_REF='refs/heads/codex/g95-postapply-proof-semantic-v1';
export const POST_PC='50f6d40e-c5cd-456e-80f1-2ac3fbc01f46';
export const POST_COMPARISON_SCHEMA='postapply-proof-comparison-v1';
export const POST_PINS=Object.freeze({transaction:'G95_V2_GLASS_20260930T184009_a461f447',owner:'01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4',
  leaseId:'36bce58b-e788-4341-bae4-ac9f4a465f38',fence:15,tooling:'313c6fecfb1a3b748727f0715db95e92118cc5bd',ui:'10374a3ad4812ff4372c0df60bfe19fdb1c45c33',
  admission:'86F3C48EB9CD6BE9884A9AE278FD3BB0E3F4A90CF64470356F7F5C378F26E958',manifest:'EF40B87836007FB716E29E6B3C04FFF438104D74BBF3B4019D73C95F036E3D4C',
  appliedJournal:'4B247E99AEEB67AB35F9A68648E7B2236CF6533A887758185BA5827A3A71ABA6',state:'B2443009CED7BD825AC5471A7C7E7A8F5C5BCEBEADAA23A73E4DD0006BFC1B38',
  applyReceipt:'BA6180750FF34B486E98AB617CEE23C20D998D2B4CFA8247727E0CFE3B428B32',
  failure:{path:'C:/Users/Administrator/.codex/artifacts/g95-v2-production-20261001-01/production-browser-v2/report.json',sha256:'cfb77848fd3c327b8deeceb2b21521e999d628a6845847e75ada090c35d42d66'}});
const here=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const bytes=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const sha=b=>createHash('sha256').update(b).digest('hex');
const valueType=v=>v===undefined?'missing':v===null?'null':Array.isArray(v)?'array':typeof v;
const jsonPath=parts=>parts.reduce((s,k)=>typeof k==='number'?s+'['+k+']':s+(/^[A-Za-z_$][\w$]*$/.test(k)?(s?'.':'')+k:'['+JSON.stringify(k)+']'),'');
// Classification uses typed path segments, never a recursively stripped key name.
export function diffPostapplyProof(approved,fresh){
  const differences=[];
  function visit(a,b,parts){
    const oldType=valueType(a),newType=valueType(b);
    if(oldType===newType&&(oldType==='object'||oldType==='array')){
      if(oldType==='array'){
        if(a.length!==b.length)visit(a.length,b.length,[...parts,'length']);
        for(let i=0;i<Math.max(a.length,b.length);i++)visit(a[i],b[i],[...parts,i]);
      }else for(const key of [...new Set([...Object.keys(a),...Object.keys(b)])].sort())visit(Object.hasOwn(a,key)?a[key]:undefined,Object.hasOwn(b,key)?b[key]:undefined,[...parts,key]);
      return;
    }
    if(Object.is(a,b))return;
    const volatile=parts.length===5&&parts[0]==='health'&&parts[1]==='sql'&&Number.isSafeInteger(parts[2])&&parts[2]>=0&&parts[3]==='evidence'&&parts[4]==='measured_at'&&oldType==='string'&&newType==='string'&&Number.isFinite(Date.parse(a))&&Number.isFinite(Date.parse(b));
    differences.push({PATH:jsonPath(parts),OLD_VALUE:a===undefined?null:a,NEW_VALUE:b===undefined?null:b,
      VALUE_TYPE:{old:oldType,new:newType},CLASSIFICATION:volatile?'VOLATILE_OBSERVATION':'EXACT_REQUIRED'});
  }
  visit(approved,fresh,[]);return differences;
}
export const postapplyProofSemanticEqual=(a,b)=>diffPostapplyProof(a,b).every(r=>r.CLASSIFICATION==='VOLATILE_OBSERVATION');
const rawProof=raw=>({sha256:sha(raw),raw_base64:raw.toString('base64')});
function decodeProof(record){
  check(record&&typeof record.raw_base64==='string','POST_RAW_PROOF_REQUIRED');const raw=Buffer.from(record.raw_base64,'base64');
  check(raw.toString('base64')===record.raw_base64&&sameHash(sha(raw),record.sha256),'POST_RAW_PROOF_HASH_CHANGED');
  return JSON.parse(raw.toString('utf8'));
}
function validateComparison(record,fresh){
  check(record?.schema_version===POST_COMPARISON_SCHEMA,'POST_COMPARISON_REQUIRED');
  const approved=decodeProof(record.approved),observed=decodeProof(record.fresh);
  check(equal(observed,fresh)&&equal(record.differences,diffPostapplyProof(approved,observed))&&postapplyProofSemanticEqual(approved,observed),'POST_COMPARISON_CHANGED');
}
// Preserve both unmodified byte strings before deciding PASS/REJECT. External artifacts
// do not change the ordered Production CAS prefix and are also embedded in its receipt.
function compareAndPreserve(c,approvedRaw,fresh){
  const freshRaw=bytes(fresh),approved=JSON.parse(approvedRaw.toString('utf8'));
  const record={schema_version:POST_COMPARISON_SCHEMA,approved:rawProof(approvedRaw),fresh:rawProof(freshRaw),differences:diffPostapplyProof(approved,fresh)};
  const parent=fs.realpathSync(path.dirname(c.proofFile));
  const within=(root,dir)=>{const rel=path.relative(fs.realpathSync(root),dir);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
  check(!within(c.root,parent)&&!within(here,parent),'POST_EVIDENCE_MUST_BE_EXTERNAL');
  const dir=path.join(parent,'postapply-comparison-'+randomUUID());fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir,'approved.json'),approvedRaw,{flag:'wx'});
  fs.writeFileSync(path.join(dir,'fresh.json'),freshRaw,{flag:'wx'});
  writeNew(path.join(dir,'comparison.json'),record);
  const extra=record.differences.filter(r=>r.CLASSIFICATION!=='VOLATILE_OBSERVATION').map(r=>r.PATH);
  check(extra.length===0,'POST_PROOF_SEMANTIC_CHANGED EXTRA_DIFF_PATHS='+JSON.stringify(extra)+' EVIDENCE='+dir);
  return record;
}
import {g106RollbackEvidence} from './krm-web-only-executor.mjs';
// Exact successful recovery bytes stay immutable while closure CAS advances state.
function g114RecoveryHistory(c,verify){
  const p=c.pins;check(p.closure_status==='ACTIVE'&&Array.isArray(p.recoveryHistory)&&p.recoveryHistory.length>0&&
    p.recoveryHistory.some(r=>equal(r,p.serviceAdmission)),'POST_G114_RECOVERY_REQUIRED');
  p.recoveryHistory.forEach(verify);const gate=verify(p.serviceAdmission);
  check(gate.schema_version==='g106-dashboard-service-admission-v1'&&gate.transaction_id===p.transaction&&gate.owner_task_id===p.owner&&
    gate.lease_id===p.leaseId&&gate.fencing_generation===p.fence&&gate.min_drain_ms===600000&&gate.max_attempts===1&&
    gate.verifier?.executor_sha===p.serviceVerifier.sha&&gate.verifier.authority_sha===p.serviceVerifier.authority&&
    gate.verifier.g114_recovery?.producer?.sha===p.tooling,'POST_G114_RECOVERY_PRODUCER');
  return p.recoveryHistory;
}
const recoveryEvidence=c=>g114(c)?g114RecoveryHistory(c,r=>verifyReference(c.root,r)):
  g106RollbackEvidence({...c,...(c.testMode?{...c.adapter.rollbackEvidencePins,recoveryPins:c.pins}:{})},true);
const stored=(c,n)=>at(c.txRoot,'failed-closure/'+n+'.json');
const meta={journal:'journal.json',get state(){return STATE},get lease(){return KRM_LEASE},get pending(){return KRM_PENDING}};
const file=(c,k)=>at(k==='journal'?c.txRoot:c.root,meta[k]);
const bind=c=>({transaction_id:c.pins.transaction,owner_task_id:c.pins.owner,lease_id:c.pins.leaseId,fencing_generation:c.pins.fence,original_tooling_sha:c.pins.tooling});
const pinned=(f,h)=>{check(sameHash(hash(f),h),'POST_HASH_CHANGED:'+f);return read(f)};
const hunt=c=>c.pins.schema_version==='hunt-web-recovery-v1';
const g114=c=>c.pins.schema_version==='g114-f30-recovery-v1';
const f34=c=>c.pins.schema_version==='g114-f34-recovery-v1';
const current=c=>isG145Pins(c.pins)||f34(c)||g114(c)||hunt(c)||c.pins.schema_version==='g106-web-recovery-v1';
const schema=c=>f34(c)?'krm-g114-f34-postapply-closure-v1':g114(c)?'krm-g114-postapply-closure-v1':hunt(c)?'krm-hunt-postapply-closure-v1':current(c)?'krm-g106-postapply-closure-v1':POST_SCHEMA;
export function postapplyPins(id,options={}){
  if(options.testMode)for(const p of [options.postPins,options.previousPostPins])if(p?.transaction===id)return p;
  return id===G145_CLOSURE.transaction?G145_CLOSURE:id===G114_F34_RECOVERY.transaction?G114_F34_RECOVERY:id===G114_RECOVERY.transaction?G114_CLOSURE:id===HUNT_RECOVERY.transaction?HUNT_RECOVERY:id===G106_RECOVERY.transaction?G106_RECOVERY:POST_PINS;
}
function verifyBaseline(c,b){
  const p=c.pins;
  check(b.product.transaction_id===p.product&&b.product.fence===p.productFence&&
    sameHash(b.product.final_receipt.sha256,p.productReceipt)&&b.current_fence+1===p.fence,'POST_PRODUCT_CHANGED');
  if(hunt(c))check(equal(b.failed_closure,p.predecessor)&&equal(b.transaction,p.control)&&
    p.control.status==='FAILED_CLOSED'&&p.control.fence===p.fence-1&&p.control.fence===p.productFence+1&&
    p.control.transaction_id===p.predecessor.transaction_id,'POST_PREDECESSOR_CHANGED');
  else check(b.failed_closure===null&&b.transaction.status==='FINALIZED'&&b.transaction.transaction_id===p.product,'POST_PRODUCT_CHANGED');
}
function context(args){
  check(!args.pins||args.testMode===true,'POST_PINS_TEST_ONLY');check(!args.adapter||args.testMode===true,'POST_ADAPTER_TEST_ONLY');
  check(!args.afterDurable||args.testMode===true,'POST_FAULT_TEST_ONLY');
  const root=assertRoot(args.root,args.testMode===true),pins=args.testMode?args.pins:
    postapplyPins(args.transactionId);
  check(pins&&args.transactionId===pins.transaction&&args.owner===pins.owner,'POST_TUPLE_CHANGED');
  return {...args,root,pins,txRoot:transactionPath(root,pins.transaction)};
}
function actors(c,token=null){
  assertNoLiveTransaction(c.root,c.pins.transaction,c.testMode?{testMode:true,...c.adapter.historyOptions}:{});
  for(const p of ['native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock','rathena/native-lifecycle.lock.json'])
    check(!fs.existsSync(at(c.root,'.local/ro-stack/'+p)),'POST_COMPETING_ACTOR');
  const f=at(c.txRoot,'executor.lock.json');
  const allowed=new Set(['admission.json','manifest.json','web-only-plan.json','journal.json','web.intent.json','web.attempt.json','web.dispatch.json','dashboard-ownership.json','rollback.attempt.json','rollback.dispatch.json','executor.lock.json','failed-closure']);
  if(current(c)&&fs.existsSync(at(c.txRoot,'recovery'))){recoveryEvidence(c);allowed.add('recovery');}
  check(fs.readdirSync(c.txRoot).every(n=>allowed.has(n)||/^abandoned-lock-[a-f0-9-]{36}\.json$/.test(n)),'POST_UNKNOWN_TRANSACTION_EVIDENCE');
  if(token){const l=read(f);check(l.token===token&&l.pid===process.pid&&l.transaction_id===c.pins.transaction,'POST_LOCK_CHANGED');}
  else if(fs.existsSync(f)){const l=read(f);check(l.transaction_id===c.pins.transaction&&Number.isSafeInteger(l.pid)&&l.pid>0,'POST_LOCK_UNKNOWN');
    let alive=true;try{process.kill(l.pid,0)}catch(e){if(e.code==='ESRCH')alive=false;else throw e}check(!alive,'POST_EXECUTOR_ACTIVE');}
}
function publication(c){
  if(current(c)){
    if(c.testMode)return {schema_version:schema(c),sha:'isolated',original_tooling_sha:c.pins.tooling};
    const m=pinned(at(c.txRoot,'manifest.json'),c.pins.manifest),auth=canonicalLiveAuthority(m.release_data,{recoveryAction:c.action});
    const recovery=isG145Pins(c.pins)?auth.g145_recovery:f34(c)?auth.g114_f34_recovery:g114(c)?auth.g114_recovery:hunt(c)?auth.hunt_recovery:auth.g106_recovery;check(recovery,'POST_RECOVERY_ADMISSION_REQUIRED');
    return {schema_version:schema(c),sha:auth.executor_sha,ref:'refs/heads/codex/canonical-deployment-tooling-v2',
      authority_sha:auth.authority_sha,original_tooling_sha:c.pins.tooling,recovery};
  }
  if(c.testMode)return {schema_version:POST_SCHEMA,sha:'isolated',ref:'isolated',original_tooling_sha:c.pins.tooling};
  const p=pinned(c.publicationFile,c.publicationSha256),head=git(here,'rev-parse','HEAD');
  check(p.schema_version==='g95-postapply-publication-v1'&&p.sha===head&&p.ref===POST_REF&&p.pc_decision===POST_PC&&p.pc_ack==='ACCEPTED'&&
    p.original_tooling_sha===POST_PINS.tooling&&sameHash(p.executor_fingerprint,fixedExecutorIdentity(here).sha256)&&
    Array.isArray(p.tests)&&p.tests.length>0&&p.tests.every(r=>{const s=fs.readFileSync(r.path,'utf8');return sameHash(hash(r.path),r.sha256)&&/^# fail 0\r?$/m.test(s)&&Number(s.match(/^# tests (\d+)/m)?.[1])>0;}),'POST_PUBLICATION_INVALID');
  check(git(here,'status','--porcelain=v1','--untracked-files=all')===''&&git(here,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git','POST_SOURCE_DIRTY');
  check(git(here,'ls-remote','--exit-code','origin',POST_REF).split(/\s+/)[0]===head,'POST_UNPUBLISHED');
  return {schema_version:POST_SCHEMA,sha:head,ref:POST_REF,original_tooling_sha:c.pins.tooling,publication:{path:c.publicationFile,sha256:c.publicationSha256}};
}
function metadata(c,d,intent,m){
  const dir=at(c.root,intent.run_root),index=at(dir,'rollback-metadata.json'),rows=pinned(index,d.rollback_metadata_sha256).files;
  const changes=m.release_data.changes,expected=changes.filter(r=>r.before_sha256!==null);
  check(Array.isArray(rows)&&rows.length===expected.length&&new Set(rows.map(r=>r.path)).size===rows.length,'POST_METADATA_SCOPE');
  for(const r of rows){const expectedRow=expected.find(e=>e.path===r.path);check(expectedRow,'POST_METADATA_PATH');
    const backup=at(dir,'backup/'+r.path);check(sameHash(hash(backup),expectedRow.before_sha256),'POST_BACKUP_CHANGED');
    const original=pinned(backup+'.metadata.json',r.sha256);
    const actual=c.testMode&&c.adapter.metadata?c.adapter.metadata(at(c.root,r.path)):readMetadata(at(c.root,r.path));
    check(equal(actual,original),'POST_RESTORED_METADATA_CHANGED');
  }
  return {path:path.relative(c.root,index).replaceAll('\\','/'),sha256:hash(index)};
}
export function readMetadata(f){
  const cmd="$f=Get-Item -LiteralPath '"+f.replaceAll("'","''")+"'; [ordered]@{sddl=(Get-Acl -LiteralPath $f.FullName).Sddl;created=$f.CreationTimeUtc.ToString('o');modified=$f.LastWriteTimeUtc.ToString('o');attributes=[int]$f.Attributes}|ConvertTo-Json -Compress";
  const r=spawnSync('powershell.exe',['-NoProfile','-Command',cmd],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:30000});check(r.status===0&&!r.error,'POST_METADATA_READ_FAILED');return JSON.parse(r.stdout);
}
async function inspect(c,originals=null,token=null){
  actors(c,token);
  const docs=Object.fromEntries(Object.keys(meta).map(k=>[k,originals?originals[k].value:read(file(c,k))]));
  const a=pinned(at(c.txRoot,'admission.json'),c.pins.admission),m=pinned(at(c.txRoot,'manifest.json'),c.pins.manifest),p=read(at(c.txRoot,'web-only-plan.json'));
  const {journal:j,lease:l,state:s,pending}=docs;
  check(j.schema_version==='krm-release-data-v2'&&j.status==='ROLLBACK_RESTORED'&&j.revision===3&&j.transaction_id===c.pins.transaction&&j.owner_task_id===c.pins.owner&&equal(j.lease,l)&&equal(l,p.lease)&&
    l.status==='ACTIVE'&&l.lease_id===c.pins.leaseId&&l.fencing_generation===c.pins.fence&&l.owner_task_id===c.pins.owner&&l.transaction_id===c.pins.transaction&&equal(pending,{...l,status:'READY'}),'POST_ROLLBACK_TUPLE_REQUIRED');
  const applied={schema_version:j.schema_version,transaction_id:j.transaction_id,owner_task_id:j.owner_task_id,status:'APPLIED',revision:2,lease:l,stages:j.stages,manifest:a.manifest};
  check(sameHash(sha(bytes(applied)),c.pins.appliedJournal)&&sameHash(originals?.state.sha256??hash(file(c,'state')),c.pins.state),'POST_ORIGINAL_AUTHORITY_CHANGED');
  const expectedPlan={schema_version:'krm-v2-plan-v1',transaction_id:c.pins.transaction,owner_task_id:c.pins.owner,
    admission:{path:at(c.txRoot,'admission.json'),sha256:c.pins.admission},manifest:{path:at(c.txRoot,'manifest.json'),sha256:c.pins.manifest},lease:l,created_at:l.created_at};
  check(equal(p,expectedPlan)&&a.eligible===true&&a.transaction_id===c.pins.transaction&&a.owner_task_id===c.pins.owner&&a.source.tooling.sha===c.pins.tooling&&a.source.source.sha===c.pins.ui&&
    sameHash(a.manifest.sha256,c.pins.manifest)&&m.manifest_digest===manifestDigest(m)&&a.scope.assets_changed===false&&a.baseline.current_fence+1===c.pins.fence,'POST_SEALED_INPUT_CHANGED');
  const intent=read(at(c.txRoot,'web.intent.json'));
  check(intent.transaction_id===c.pins.transaction&&equal(intent.manifest,p.manifest)&&intent.receipt_path===intent.run_root+'/deploy-receipt.json'&&
    /^\.local\/ro-stack\/dashboard\/deploy-receipts\/manifest-[a-f0-9]{32}$/.test(intent.run_root),'POST_WEB_INTENT_CHANGED');
  const d=pinned(at(c.root,intent.receipt_path),c.pins.applyReceipt),r=verifyReference(c.root,j.rollback);
  if(f34(c)||isG145Pins(c.pins))check(j.rollback.path===c.pins.rollbackPath,'POST_F34_ROLLBACK_PATH');
  if(hunt(c)||g114(c))check(sameHash(j.rollback.sha256,c.pins.rollbackReceipt),'POST_ROLLBACK_RECEIPT_CHANGED');
  check(equal(j.stages,{web:reference(c.root,at(c.root,intent.receipt_path))})&&j.rollback.path===intent.run_root+'/rollback-receipt.json'&&
    d.result==='CANDIDATE_ACTIVE'&&d.transaction_id===c.pins.transaction&&d.owner_task_id===c.pins.owner&&d.lease_id===c.pins.leaseId&&d.fencing_generation===c.pins.fence&&
    r.mode==='ROLLBACK'&&r.result==='PREIMAGE_RESTORED'&&r.final_state==='ORIGINAL_PREIMAGE'&&r.rollback_performed===true&&r.health_after===true&&r.candidate_commit===c.pins.ui&&
    sameHash(r.manifest_sha256,c.pins.manifest)&&equal(r.native_pids_before,r.native_pids_after)&&equal(r.native_pids_after,d.native_pids_after)&&
    equal([...r.files_changed].sort(),m.release_data.changes.map(r=>r.path).sort())&&equal(r.files,d.files),'POST_RECEIPT_INVALID');
  for(const phase of ['web','rollback']){const attempt=read(at(c.txRoot,phase+'.attempt.json')),dispatch=read(at(c.txRoot,phase+'.dispatch.json'));
    check(attempt.transaction_id===c.pins.transaction&&dispatch.transaction_id===c.pins.transaction&&equal(dispatch.attempt,reference(c.root,at(c.txRoot,phase+'.attempt.json'))),'POST_DISPATCH_EVIDENCE_REQUIRED');}
  assertFiles(c.root,m.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256})));
  assertFiles(c.root,[...(m.removed_files||[]).map(r=>({path:r.path,sha256:r.before_sha256})),...a.baseline.native,...a.baseline.config,...a.baseline.absent]);
  const md=metadata(c,d,intent,m);
  const runtime=c.testMode?await c.adapter.snapshot():await runtimeAdapter(c.root,c.owner,'READ_ONLY_POSTAPPLY_CLOSURE')('snapshot');assertRuntime(runtime);
  check(runtime.lifecycle_lock_present===false&&runtime.launcher_pids?.length===0,'POST_RUNTIME_UNSTABLE');
  const native=Object.fromEntries(['login','char','map'].map(k=>{const p=runtime.processes[k];return[k,{pid:p.pid,started_at:p.started_at,executable_path:path.resolve(p.executable_path),sha256:hash(p.executable_path)}]}));
  check(equal(native,a.native_identity),'POST_NATIVE_DRIFT');
  const sql=await inspectPostapplySql(c,a.baseline);
  if(c.testMode)check((await c.adapter.web()).ok===true,'POST_HEALTH_FAILED');else {await probeG95Health();check(runtime.dashboard_pid===r.dashboard_pid_after,'POST_DASHBOARD_DRIFT');}
  verifyReference(c.root,a.baseline.product.final_receipt);
  const pub=publication(c);
  let failed;
  if(current(c)){
    verifyBaseline(c,a.baseline);
    const refs=c.testMode?c.adapter.failureEvidence:pub.recovery.failure_evidence;
    failed={schema_version:g114(c)?'g114-failed-acceptance-v1':hunt(c)?'hunt-failed-acceptance-v1':'g106-failed-acceptance-v1',transaction_id:c.pins.transaction,manifest_sha256:c.pins.manifest,
      web_sha:c.pins.ui,result:'BLOCKED',evidence:refs.map(r=>{check(fs.statSync(r.path).size<=1024*1024,'POST_FAILURE_TOO_LARGE');
        return {...r,raw_base64:fs.readFileSync(r.path).toString('base64')};})};
    verifyFailure(c.pins,failed);
  }else{const failure=pinned(c.pins.failure.path,c.pins.failure.sha256);check(failure.pass===false&&failure.consoleErrors?.length>0,'POST_FAILED_BROWSER_REQUIRED');
    failed={...c.pins.failure,raw_base64:fs.readFileSync(c.pins.failure.path).toString('base64')};}
  return {docs,a,p,proof:{schema_version:schema(c),...bind(c),result:'PASS',plan:reference(c.root,at(c.txRoot,'web-only-plan.json')),
    manifest:reference(c.root,p.manifest.path),admission:reference(c.root,p.admission.path),apply_receipt:j.stages.web,rollback_receipt:j.rollback,metadata:md,
    history:['web.intent.json','web.attempt.json','web.dispatch.json','rollback.attempt.json','rollback.dispatch.json'].map(p=>reference(c.root,at(c.txRoot,p))),
    ...(current(c)&&fs.existsSync(at(c.txRoot,'recovery'))?{recovery_history:recoveryEvidence(c).filter(r=>!['rollback.attempt.json','rollback.dispatch.json'].some(n=>r.path===path.relative(c.root,at(c.txRoot,n)).replaceAll('\\','/')))}:{}),
    predecessor:a.baseline.failed_closure,product_receipt_sha256:a.baseline.product.final_receipt.sha256,product_predecessor:a.baseline.product.transaction_id,
    ...(current(c)?{product_receipt:a.baseline.product.final_receipt,product_fence:c.pins.productFence}:{}),
    original_applied_journal_sha256:c.pins.appliedJournal,original_state_sha256:c.pins.state,
    executor_schema:m.release_data.executor.schema_version,original_executor_fingerprint:m.release_data.executor.sha256,
    manifest_schema:m.release_data.schema_version,manifest_digest:m.release_data.digest,
    failed_browser:failed,health:{native,sql},tooling:pub}};
}
export async function inspectPostapplySql(c,b){
  if(current(c))return readWebSqlState(c,b);
  const sql=c.testMode?await c.adapter.sql():await inspectKrmAppliedSql(c.root);
  verifyAbortSqlState({product:{sql:b.sql},testMode:c.testMode},sql,'POST_SQL_DRIFT');return sql;
}
function verifyFailure(p,f){if(isG145Pins(p))return verifyG145FailedAcceptance(p,f);
  check(f?.schema_version===(p.schema_version==='g114-f30-recovery-v1'?'g114-failed-acceptance-v1':p.schema_version==='hunt-web-recovery-v1'?'hunt-failed-acceptance-v1':'g106-failed-acceptance-v1')&&f.result==='BLOCKED'&&f.transaction_id===p.transaction&&
    f.web_sha===p.ui&&sameHash(f.manifest_sha256,p.manifest)&&Array.isArray(f.evidence)&&f.evidence.length===p.failureHashes.length&&
    f.evidence.every((r,i)=>typeof r.raw_base64==='string'&&sameHash(r.sha256,p.failureHashes[i])&&
      Buffer.from(r.raw_base64,'base64').toString('base64')===r.raw_base64&&sameHash(sha(Buffer.from(r.raw_base64,'base64')),r.sha256)),
    'POST_FAILED_ACCEPTANCE_CHANGED');
  if(p.schema_version==='hunt-web-recovery-v1'){
    const live=JSON.parse(Buffer.from(f.evidence[0].raw_base64,'base64').toString('utf8'));
    check(live.schema_version==='v2-live-acceptance-v1'&&live.pass===false&&live.transaction_id===p.transaction&&
      live.owner_task_id===p.owner&&live.web_sha===p.ui&&sameHash(live.manifest_sha256,p.manifest)&&
      live.desktop?.browser_observed===true&&live.desktop.pass===false,'POST_FAILED_LIVE_ACCEPTANCE_REQUIRED');
  }
}
const steps=['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'];
function build(c,originals,proof,time,comparison){
  const b=bind(c),ref=(n,v)=>({path:path.relative(c.root,stored(c,n)).replaceAll('\\','/'),sha256:sha(bytes(v))});
  const receipt={schema_version:schema(c),...b,result:'FAILED_ROLLED_BACK',proof,...(comparison?{proof_comparison:comparison}:{}),product_predecessor:proof.product_predecessor,
    receipt_identity:{EXECUTOR_SCHEMA:proof.executor_schema,EXECUTOR_SHA:proof.tooling.sha,MANIFEST_SCHEMA:proof.manifest_schema,MANIFEST_DIGEST:proof.manifest_digest},
    was_applied:true,rollback_verified:true,product_promoted:false,native_restarted:false,closed_at:time};
  const receiptRef=ref('receipt',receipt),terminal={schema_version:schema(c),...b,result:'FAILED_CLOSED',receipt:receiptRef,closed_at:time},terminalRef=ref('terminal',terminal);
  const journal={...originals.journal.value,status:'FAILED_CLOSED',revision:4,failed_closure:receiptRef,terminal_receipt:terminalRef};
  const state={...originals.state.value,production_drift:'CLOSED',drift_reason:isG145Pins(c.pins)?'G145_FAILED_ROLLED_BACK_VERIFIED':f34(c)?'G114_F34_FAILED_ROLLED_BACK_VERIFIED':g114(c)?'G114_FAILED_ROLLED_BACK_VERIFIED':hunt(c)?'HUNT_FAILED_ROLLED_BACK_VERIFIED':current(c)?'G106_FAILED_ROLLED_BACK_VERIFIED':'G95_FAILED_ROLLED_BACK_VERIFIED',deployment_lease:'RELEASED',pending_krm_transaction:null,
    last_failed_transaction_closure:{...b,result:'FAILED_ROLLED_BACK',receipt:receiptRef,terminal_receipt:terminalRef},
    latest_deployment_transaction_state:{transaction_id:c.pins.transaction,status:'FAILED_CLOSED',fence:c.pins.fence,revision:4,receipt_sha256:terminalRef.sha256}};
  const releaseIntent={schema_version:schema(c),...b,expected_lease_sha256:originals.lease.sha256,terminal_receipt:terminalRef};
  const released={schema_version:schema(c),...b,result:'RELEASED',terminal_receipt:terminalRef,release_intent:ref('release-intent',releaseIntent)};
  return {schema_version:schema(c),...b,originals,receipt,terminal,targets:{journal,state},releaseIntent,released,created_at:time};
}
function validate(c,p){
  check(p.schema_version===schema(c)&&Object.entries(bind(c)).every(([k,v])=>p[k]===v),'POST_INTENT_BINDING');
  for(const k of Object.keys(meta)){const o=p.originals[k];check(o&&sameHash(sha(bytes(o.value)),o.sha256),'POST_ORIGINAL_CHANGED');}
  const proof=p.receipt.proof;
  check(Object.entries(bind(c)).every(([k,v])=>proof[k]===v)&&proof.result==='PASS'&&
    sameHash(proof.admission.sha256,c.pins.admission)&&sameHash(proof.manifest.sha256,c.pins.manifest)&&sameHash(proof.apply_receipt.sha256,c.pins.applyReceipt)&&
    sameHash(proof.original_applied_journal_sha256,c.pins.appliedJournal)&&sameHash(p.originals.state.sha256,c.pins.state)&&
    (current(c)||sameHash(proof.failed_browser.sha256,c.pins.failure.sha256)&&sameHash(sha(Buffer.from(proof.failed_browser.raw_base64,'base64')),c.pins.failure.sha256)),
    'POST_PROOF_PIN_CHANGED');
  if(current(c)){
    verifyFailure(c.pins,proof.failed_browser);
    check(proof.schema_version===schema(c)&&(hunt(c)?equal(proof.predecessor,c.pins.predecessor):proof.predecessor===null)&&proof.product_predecessor===c.pins.product&&
      proof.product_fence===c.pins.productFence&&c.pins.fence===(hunt(c)?c.pins.control.fence:c.pins.productFence)+1&&
      sameHash(proof.product_receipt_sha256,c.pins.productReceipt)&&sameHash(proof.product_receipt?.sha256,c.pins.productReceipt)&&
      proof.tooling.original_tooling_sha===c.pins.tooling,'POST_PRODUCT_CHANGED');
    if(f34(c)||isG145Pins(c.pins))check(proof.rollback_receipt.path===c.pins.rollbackPath,'POST_F34_ROLLBACK_PATH');
    if(hunt(c)||g114(c))check(sameHash(proof.rollback_receipt.sha256,c.pins.rollbackReceipt),'POST_ROLLBACK_RECEIPT_CHANGED');
  }
  if(Object.hasOwn(p.receipt,'proof_comparison'))validateComparison(p.receipt.proof_comparison,proof);
  check(equal(p,build(c,p.originals,p.receipt.proof,p.created_at,p.receipt.proof_comparison)),'POST_INTENT_CHANGED');
}
function transitions(c,p){return steps.map(k=>({k,file:Object.hasOwn(meta,k)?file(c,k):stored(c,k),before:p.originals[k]?.sha256??null,
  value:({intent:p,receipt:p.receipt,terminal:p.terminal,journal:p.targets.journal,state:p.targets.state,pending:null,'release-intent':p.releaseIntent,lease:null,'lease-released':p.released})[k]}));}
function progress(c,p){const rows=transitions(c,p);for(let n=0;n<=rows.length;n++)if(rows.every((r,i)=>{
  const expected=i<n?(r.value===null?null:sha(bytes(r.value))):r.before,actual=fs.existsSync(r.file)?hash(r.file):null;return actual===null?expected===null:expected!==null&&sameHash(actual,expected);
}))return n;throw Error('POST_NONCANONICAL_CAS_PREFIX');}
export async function precheckPostapplyClosure(args){return (await inspect(context({...args,action:'postapply-precheck'}))).proof;}
export async function closePostapply(args,{lock}={}){
  const c=context({...args,action:'close-failed'});check(c.execute===true&&typeof lock==='function','POST_EXPLICIT_EXECUTE_CANONICAL_LOCK');actors(c);publication(c);
  const unlock=lock({root:c.root,txRoot:c.txRoot,transactionId:c.pins.transaction});
  try{const token=read(at(c.txRoot,'executor.lock.json')).token;let p;
    if(fs.existsSync(stored(c,'intent'))){p=read(stored(c,'intent'));validate(c,p);progress(c,p);
      const comparison=p.receipt.proof_comparison;check(comparison,'POST_COMPARISON_REQUIRED');
      const approvedRaw=fs.readFileSync(c.proofFile);check(sameHash(sha(approvedRaw),c.proofSha256)&&sameHash(c.proofSha256,comparison.approved.sha256),'POST_APPROVED_PROOF_CHANGED');
      const current=await inspect(c,p.originals,token);compareAndPreserve(c,approvedRaw,current.proof);
      check(postapplyProofSemanticEqual(current.proof,p.receipt.proof),'POST_RESUME_EVIDENCE_CHANGED');}
    else {const inspected=await inspect(c,null,token),approvedRaw=fs.readFileSync(c.proofFile);check(sameHash(sha(approvedRaw),c.proofSha256),'POST_APPROVED_PROOF_CHANGED');
      const comparison=compareAndPreserve(c,approvedRaw,inspected.proof);
      const originals=Object.fromEntries(Object.entries(inspected.docs).map(([k,value])=>[k,{value,sha256:hash(file(c,k))}]));
      p=build(c,originals,inspected.proof,now(),comparison);validate(c,p);check(progress(c,p)===0,'POST_CAS_RACE');writeNew(stored(c,'intent'),p);await c.afterDurable?.('intent');}
    for(let n=progress(c,p);n<steps.length;n++){actors(c,token);check(progress(c,p)===n,'POST_CAS_RACE');const r=transitions(c,p)[n];
      if(r.value===null)fs.unlinkSync(r.file);else if(r.before===null)writeNew(r.file,r.value);else atomic(r.file,r.value);await c.afterDurable?.(r.k);}
    verifyPostapplyTerminal(c.root,c.txRoot,read(file(c,'journal')),{...(c.testMode?{testMode:true}:{}),pins:c.pins});
    return {result:'FAILED_CLOSED',disposition:'FAILED_ROLLED_BACK',transaction_id:c.pins.transaction,fence:c.pins.fence,lease:'RELEASED',pending:null,drift:'CLOSED',receipt:reference(c.root,stored(c,'receipt'))};
  }finally{unlock();}
}
export function verifyPostapplyTerminal(root,txRoot,j,{testMode=false,pins=postapplyPins(j.transaction_id)}={}){
  check(testMode||pins===G145_CLOSURE||pins===POST_PINS||pins===G106_RECOVERY||pins===HUNT_RECOVERY||pins===G114_CLOSURE||pins===G114_F34_RECOVERY,'POST_PINS_TEST_ONLY');if(testMode)assertRoot(root,true);
  return verifyPostapplyData({root,txRoot,pins},j,p=>read(at(root,p)),p=>hash(at(root,p)));
}
export function verifyPostapplyData(c,j,load,hashOf){
  const prefix=path.relative(c.root,c.txRoot).replaceAll('\\','/')+'/',p=load(prefix+'failed-closure/intent.json');validate(c,p);
  check(transactionPath(c.root,c.pins.transaction)===c.txRoot&&equal(j,p.targets.journal),'POST_TERMINAL_JOURNAL_CHANGED');
  const verifyHash=r=>check(sameHash(hashOf(r.path),r.sha256),'POST_HISTORY_HASH_CHANGED');
  const verify=r=>{verifyHash(r);return load(r.path)};
  check(equal(verify(j.failed_closure),p.receipt)&&equal(verify(j.terminal_receipt),p.terminal)&&equal(load(prefix+'failed-closure/lease-released.json'),p.released)&&equal(verify(p.released.release_intent),p.releaseIntent),'POST_TERMINAL_CHANGED');
  for(const r of [p.receipt.proof.plan,p.receipt.proof.manifest,p.receipt.proof.admission,p.receipt.proof.apply_receipt,p.receipt.proof.rollback_receipt,p.receipt.proof.metadata]){
    const relative=path.isAbsolute(r.path)?path.relative(c.root,r.path).replaceAll('\\','/'):r.path;verify({...r,path:relative});}
  const proof=p.receipt.proof,a=verify(proof.admission),original=p.originals.journal.value,l=p.originals.lease.value;
  if(g114(c)){
    const history=g114RecoveryHistory(c,verify).filter(r=>!['rollback.attempt.json','rollback.dispatch.json'].some(n=>r.path===prefix+n));
    check(equal(proof.recovery_history,history),'POST_G114_RECOVERY_HISTORY_CHANGED');
  }
  if(current(c)){
    const product=verify(proof.product_receipt),rb=verify(proof.rollback_receipt),m=verify(proof.manifest),d=verify(proof.apply_receipt);
    verifyBaseline(c,a.baseline);
    check(equal(a.baseline.product.final_receipt,proof.product_receipt)&&a.baseline.product.transaction_id===c.pins.product&&
      a.baseline.product.fence===c.pins.productFence&&product.result==='PROMOTED'&&
      rb.result==='PREIMAGE_RESTORED'&&rb.final_state==='ORIGINAL_PREIMAGE'&&rb.rollback_performed===true&&rb.health_after===true&&
      sameHash(rb.manifest_sha256,c.pins.manifest)&&rb.candidate_commit===c.pins.ui&&equal(rb.files,d.files)&&
      equal([...rb.files_changed].sort(),m.release_data.changes.map(r=>r.path).sort())&&equal(rb.native_pids_before,rb.native_pids_after),
      'POST_RECOVERY_HISTORY_CHANGED');
  }
  const applied={schema_version:original.schema_version,transaction_id:original.transaction_id,owner_task_id:original.owner_task_id,status:'APPLIED',revision:2,lease:l,stages:original.stages,manifest:a.manifest};
  check(sameHash(sha(bytes(applied)),c.pins.appliedJournal)&&original.status==='ROLLBACK_RESTORED'&&original.revision===3&&
    l.lease_id===c.pins.leaseId&&l.owner_task_id===c.pins.owner&&l.transaction_id===c.pins.transaction&&l.fencing_generation===c.pins.fence&&
    equal(original.rollback,proof.rollback_receipt)&&equal(original.stages,{web:proof.apply_receipt})&&a.source.tooling.sha===c.pins.tooling,'POST_HISTORY_AUTHORITY_CHANGED');
  check(equal(proof.history.map(r=>r.path),['web.intent.json','web.attempt.json','web.dispatch.json','rollback.attempt.json','rollback.dispatch.json'].map(n=>prefix+n)),'POST_HISTORY_SCOPE');
  proof.history.forEach(verify);
  const rb=verify(proof.rollback_receipt);
  if(rb.rollback_continuation){check(current(c)&&Array.isArray(proof.recovery_history)&&proof.recovery_history.some(r=>equal(r,rb.rollback_continuation.attempt)),'POST_RECOVERY_CONTINUATION_MISSING');proof.recovery_history.forEach(r=>isG106RawRecoveryEvidence(r)?verifyHash(r):verify(r));}
  else check(!proof.recovery_history,'POST_RECOVERY_CONTINUATION_MISSING');
  return p.receipt;
}
