import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {KRM,krmNativeConfigPaths} from './krm-release-identity.mjs';
import {verifyBundle} from './krm-release-bundle.mjs';
import {assertBundleRelease,assertV2TransactionAuthority,loadRelease,TOOLING_REF} from './krm-v2-authority.mjs';
import {verifyKrmRollbackBackups} from './krm-successor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {STATE,at,read,hash,check,equal,sameHash,writeNew,atomic,reference,verifyReference,verifyHistoryReference,
  transactionPath,assertRoot,assertFiles,actualFiles,assertRuntime,phaseRows,adoptsStage,verifyAdoption,now} from './krm-executor-contract.mjs';
import {ABORT_TX,ABORT_BUNDLE,ABORT_LEASE,PRODUCT_TX,PRODUCT_BUNDLE,assertNoCompetingTransaction} from './krm-abort-lineage.mjs';
import {verifyStartOwnership} from './krm-launch-ownership.mjs';
import {git} from './web-complete-manifest.mjs';
import {krmSqlSchemas} from './krm-authority-adapter.mjs';import {hp60ContinuationReceipt} from './krm-hp60-executor-continuation.mjs';

const toolingRoot=fileURLToPath(new URL('../../',import.meta.url));
const exists=fs.existsSync;
const names=['login','char','map'];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const RECONCILE_FAILURE='KRM_SINGLE_RUNTIME_REQUIRED';
const rowIdentity=rows=>rows.map(({path,sha256})=>({path,sha256}));
const isRestored=r=>r.sha256===null?r.current_sha256===null:sameHash(r.sha256,r.current_sha256);
const otherLocks=['first-github-first-promotion.pending.json','post-debt-successor.pending.json',
  'native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock'];
const nativePaths=['login-server.exe','char-server.exe','map-server.exe','conf/persistent_agent_commands.json']
  .map(p=>'.local/ro-stack/rathena/'+p).sort();
const bindings=c=>({transaction_id:c.transactionId,lease_id:c.lease.lease_id,owner_task_id:(c.contract||KRM).owner,
  bundle_sha256:c.bundleHash,fencing_generation:c.lease.fencing_generation});
function bound(c,r) {check(Object.entries(bindings(c)).every(([k,v])=>k==='bundle_sha256'?sameHash(r?.[k],v):r?.[k]===v),'KRM_ABORT_RECEIPT_BINDING');}
// Consumes the canonical inspectKrmAppliedSql classification array unchanged.
// Abort never mutates SQL, so every adopted predecessor migration stays AFTER
// with no classifier reasons; any other shape or state fails closed.
export function verifyAbortSqlState(c,readback,code) {
  const rows=c.product.sql,contract=c.contract||KRM,specs=krmSqlSchemas(contract);
  check(Array.isArray(readback)&&readback.length===contract.sql.length&&Array.isArray(rows)&&rows.length===contract.sql.length,code);
  return readback.map((r,i)=>{
    const e=r?.evidence;
    check(r!==null&&typeof r==='object'&&!Array.isArray(r)&&r.state==='AFTER'&&e!==null&&typeof e==='object'&&
      e.path===contract.sql[i].path&&rows[i].path===contract.sql[i].path&&sameHash(e.sha256,contract.sql[i].git_blob_sha256)&&
      (c.testMode&&!c.currentV2||sameHash(rows[i].sha256,contract.sql[i].git_blob_sha256))&&e.table===specs[i].table&&
      Array.isArray(e.reasons)&&e.reasons.length===0&&Array.isArray(e.information_schema)&&
      Number.isFinite(Date.parse(e.measured_at)),code);
    return {path:e.path,sha256:e.sha256,table:e.table,state:r.state,measured_at:e.measured_at};
  });
}

// Current admitted successors use the same sealed identity and owned preimages.
// Classification is complete before lock/intent/lifecycle or any file mutation.
function inspectCurrentAbort(args) {
  const {root,transactionId,owner,expectedRevision,leaseId,fence,testMode}=args;
  assertV2TransactionAuthority({...args,gateAction:'abort'});
  const txRoot=transactionPath(root,transactionId),bundleRoot=at(txRoot,'bundle'),journalRef=reference(root,at(txRoot,'journal.json'));
  const j=verifyReference(root,journalRef),opened=verifyBundle(at(bundleRoot,'bundle.json'),j.bundle_sha256,root,testMode);
  const b=opened.bundle,contract=opened.contract;
  check(contract&&contract.owner===owner,'KRM_ABORT_OWNER');
  const releaseRef=reference(root,at(txRoot,'release-data.json')),d=loadRelease(at(root,releaseRef.path),releaseRef.sha256);
  assertRetainedDataAbort(d,fs.existsSync(at(txRoot,'savepoints/activity-opened.json')),
    fs.existsSync(at(txRoot,'authority/native.json')) || !!j.stages?.native && !j.stages.native.adopted);
  assertBundleRelease(d,b,j.bundle_sha256,opened.manifest,bundleRoot,opened.binding);
  check(equal(d.changes.filter(r=>r.operation==='DELETE'),opened.manifest.removed_files),'KRM_ABORT_UNBOUND_DELETE');
  const lease=read(at(root,KRM_LEASE)),pending=read(at(root,KRM_PENDING)),state=read(at(root,STATE));
  check(['READY','APPLIED'].includes(j.status)&&j.revision===expectedRevision&&j.transaction_id===transactionId&&j.owner_task_id===owner,'KRM_ABORT_READY_REVISION');
  check(equal(lease,j.lease)&&lease.status==='ACTIVE'&&lease.owner_task_id===owner&&lease.transaction_id===transactionId&&lease.lease_id===leaseId&&
    lease.fencing_generation===fence&&fence===d.predecessor.transaction.fence+1&&sameHash(lease.bundle_sha256,j.bundle_sha256)&&
    pending.transaction_id===transactionId&&pending.lease_id===leaseId&&pending.owner_task_id===owner&&pending.fencing_generation===fence&&
    sameHash(pending.bundle_sha256,j.bundle_sha256)&&equal(pending.release,b.release)&&state.production_drift==='OPEN'&&
    state.drift_reason==='KRM_SUCCESSOR_PENDING'&&state.pending_krm_transaction===transactionId&&state.fencing_generation===fence,
    'KRM_ABORT_LEASE_FENCE_STATE');
  for(const name of ['closed.json','final-receipt.json','lease-released.json','web-recovery/attempt-1/attempt.json','operational-recovery/attempt.json'])
    check(!exists(at(txRoot,name)),'KRM_ABORT_TERMINAL_OR_RECOVERY_EXISTS');
  check(otherLocks.every(p=>!exists(at(root,'.local/ro-stack/'+p))),'KRM_ABORT_COMPETING_TRANSACTION');assertNoCompetingTransaction(root,transactionId);
  const p=b.predecessor,predecessor=contract.rollover.predecessor,preserved=[releaseRef,j.rollback,j.handoff,
    reference(root,at(txRoot,'handoff.complete.json')),reference(root,at(bundleRoot,'bundle.json'))];
  check(p.terminal&&predecessor.terminal==='FINALIZED','KRM_ABORT_PREDECESSOR_AUTHORITY');
  for(const r of [p.journal,...p.history,...Object.values(p.terminal),...Object.values(b.producer_binding)]) {
    verifyHistoryReference(bundleRoot,r);
    if(r.original_path){check(sameHash(hash(at(root,r.original_path)),r.sha256),'KRM_ABORT_PREDECESSOR_HISTORY_CHANGED');preserved.push({path:r.original_path,sha256:r.sha256});}
    preserved.push(reference(root,at(bundleRoot,r.path)));
  }
  const handoff=verifyReference(root,j.handoff),complete=read(at(txRoot,'handoff.complete.json'));
  check(equal(handoff.next.lease,lease)&&equal(complete.intent,j.handoff)&&complete.transaction_id===transactionId&&
    complete.lease_id===leaseId&&complete.fencing_generation===fence&&sameHash(complete.bundle_sha256,j.bundle_sha256),'KRM_ABORT_HANDOFF_CHANGED');
  const rollback=verifyReference(root,j.rollback);verifyKrmRollbackBackups(root,rollback,opened.manifest,contract);
  check(equal(b.native.map(r=>r.path).sort(),['char-server.exe','login-server.exe','map-server.exe',...krmNativeConfigPaths(contract)]
    .map(p=>'.local/ro-stack/rathena/'+p).sort()),'KRM_ABORT_NATIVE_FILESET');
  const classify=(rows,backs)=>rows.map(r=>{
    const matches=backs.filter(x=>x.path===r.path),pre=r.preimage_sha256;
    check(matches.length===1&&(pre===null?matches[0].sha256===null:sameHash(matches[0].sha256,pre)),'KRM_ABORT_ROLLBACK_AUTHORITY');
    const back=matches[0],target=at(root,r.path),current=exists(target)?hash(target):null;
    check(pre!==undefined&&(current===null?pre===null||r.sha256===null:sameHash(current,pre)||sameHash(current,r.sha256)),'KRM_ABORT_UNKNOWN_OR_FOREIGN:'+r.path);
    if(pre!==null)check(back.backup_path===path.relative(root,at(txRoot,'rollback/'+r.path)).replaceAll('\\','/')&&
      sameHash(hash(at(root,back.backup_path)),pre),'KRM_ABORT_ROLLBACK_BYTES');
    return {path:r.path,sha256:pre,current_sha256:current,postimage_sha256:r.sha256,backup_path:back.backup_path??null};
  });
  const restoreNative=classify(b.native,rollback.native_preimages),restoreConfig=classify(b.config,rollback.config_preimages);
  const restorePayload=classify([...b.files.filter(r=>!b.config.some(c=>c.path===r.path)),...(b.removed_files||[])],rollback.web_preimages);
  const c={root,txRoot,bundleRoot,transactionId,testMode,currentV2:true,contract,bundle:b,bundleHash:j.bundle_sha256,
    lease,pending,state,journal:j,journalRef,productIdentity:d.predecessor.product,
    product:{release:{web_sha:state.current_web_git_sha,native_sha:d.predecessor.product.native_sha,asset_sha:d.predecessor.product.asset_sha},sql:b.sql,native:restoreNative,config:restoreConfig,files:restorePayload},
    predecessor,restoreNative,restoreConfig,restorePayload,preserved_history:preserved};
  for(const [stage,ref]of Object.entries(j.stages)){check(ref.path===path.relative(root,at(txRoot,'stages/'+stage+'.json')).replaceAll('\\','/')&&
    [...b.sql.map((_,i)=>'sql-'+i),'config','native','assets','web'].includes(stage),'KRM_ABORT_STAGE_SET');const row=verifyReference(root,ref);bound(c,row);
    check(row.stage===stage&&row.result==='COMPLETE','KRM_ABORT_STAGE_INVALID');
    if(adoptsStage(b,stage))verifyAdoption(b,bundleRoot,stage,row.actual);
    else if(stage==='native')check(row.actual.result==='COMPLETE'&&equal(row.actual.artifacts,b.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),'KRM_ABORT_NATIVE_RECEIPT');
    if(row.actual?.receipt){const child=verifyReference(root,row.actual.receipt);bound(c,child);preserved.push(row.actual.receipt);
      if(child.job_independence){verifyReference(root,child.job_independence);preserved.push(child.job_independence);}}preserved.push(ref);}
  for(const folder of ['stages','failures'])if(exists(at(txRoot,folder)))for(const name of fs.readdirSync(at(txRoot,folder))){
    const ref=reference(root,at(txRoot,folder+'/'+name)),row=verifyReference(root,ref);
    check(row.transaction_id===transactionId&&row.lease_id===leaseId&&sameHash(row.bundle_sha256,j.bundle_sha256),'KRM_ABORT_FAILURE_HISTORY_BINDING');preserved.push(ref);
  }
  for(const r of [...restoreNative,...restoreConfig,...restorePayload])if(r.backup_path)preserved.push(reference(root,at(root,r.backup_path)));
  return {...c,preserved_history:[...new Map(preserved.map(r=>[r.path,r])).values()]};
}

// A failed start also crosses the persistence boundary. Old binary restoration
// must never silently imply that Hub saves and PA target_rules were rewound.
export function assertRetainedDataAbort(release,startAttempted,nativeReceipt) {
  if(release.database?.old_code_compatible===false)
    check(!startAttempted && !nativeReceipt,'KRM_RETAINED_DATA_POST_START_ABORT_FORBIDDEN');
}

export function inspectAbortState({root,transactionId,owner=KRM.owner,expectedRevision,leaseId,fence,testMode=false,reconcile=false}) {
  root=assertRoot(root,testMode);
  if(exists(at(transactionPath(root,transactionId),'bundle/producer-contract.json'))) {
    check(!reconcile,'KRM_ABORT_CURRENT_RECONCILE_NOT_ADMITTED');return inspectCurrentAbort({root,transactionId,owner,expectedRevision,leaseId,fence,testMode});
  }
  check(owner===KRM.owner,'KRM_ABORT_OWNER');
  const txRoot=transactionPath(root,transactionId),bundleRoot=at(txRoot,'bundle');
  const journalRef=reference(root,at(txRoot,'journal.json')),j=verifyReference(root,journalRef);
  const b=verifyReference(root,{path:path.relative(root,at(bundleRoot,'bundle.json')).replaceAll('\\','/'),sha256:j.bundle_sha256});
  const lease=read(at(root,KRM_LEASE)),pending=read(at(root,KRM_PENDING)),state=read(at(root,STATE));
  check(j.status==='READY'&&j.revision===8&&expectedRevision===j.revision&&
    j.transaction_id===transactionId&&j.owner_task_id===owner,'KRM_ABORT_READY_REVISION');
  check(equal(lease,j.lease)&&lease.status==='ACTIVE'&&lease.owner_task_id===owner&&
    lease.transaction_id===transactionId&&lease.lease_id===leaseId&&lease.fencing_generation===fence&&
    sameHash(lease.bundle_sha256,j.bundle_sha256)&&pending.transaction_id===transactionId&&
    pending.lease_id===leaseId&&pending.owner_task_id===owner&&pending.fencing_generation===fence&&
    sameHash(pending.bundle_sha256,j.bundle_sha256)&&equal(pending.release,b.release)&&
    state.production_drift==='OPEN'&&state.drift_reason==='KRM_SUCCESSOR_PENDING'&&
    state.pending_krm_transaction===transactionId&&state.fencing_generation===fence,
    'KRM_ABORT_LEASE_FENCE_STATE');
  check(testMode || transactionId===ABORT_TX&&sameHash(j.bundle_sha256,ABORT_BUNDLE)&&leaseId===ABORT_LEASE&&fence===6,
    'KRM_ABORT_NOT_AUTHORIZED');
  check(b.owner_task_id===owner&&b.schema_version==='krm-admitted-bundle-v1'&&b.test_mode===testMode&&
    path.resolve(b.production_root).toLowerCase()===root.toLowerCase(),'KRM_ABORT_BUNDLE_ROOT');
  for(const name of ['closed.json','final-receipt.json','lease-released.json','web-recovery/attempt-1/attempt.json','operational-recovery/attempt.json'])
    check(!exists(at(txRoot,name)),'KRM_ABORT_TERMINAL_OR_RECOVERY_EXISTS');
  check(otherLocks.every(p=>!exists(at(root,'.local/ro-stack/'+p))),'KRM_ABORT_COMPETING_TRANSACTION');
  assertNoCompetingTransaction(root,transactionId);
  const p=b.predecessor,spec=KRM.rollover.predecessor,oldRoot=transactionPath(root,p.transaction_id);
  check(testMode || p.transaction_id===PRODUCT_TX&&sameHash(p.bundle_sha256,PRODUCT_BUNDLE),'KRM_ABORT_PRODUCT_NOT_AUTHORIZED');
  const pjRef=reference(root,at(oldRoot,'journal.json')),pj=verifyReference(root,pjRef);
  const pbRef={path:path.relative(root,at(oldRoot,'bundle/bundle.json')).replaceAll('\\','/'),sha256:p.bundle_sha256};
  const pb=verifyReference(root,pbRef);
  check(pj.status==='APPLIED'&&pj.transaction_id===p.transaction_id&&pj.lease.lease_id===leaseId&&
    pj.lease.fencing_generation+1===fence&&lease.predecessor_transaction_id===p.transaction_id&&
    sameHash(pj.bundle_sha256,p.bundle_sha256)&&sameHash(pjRef.sha256,p.journal.sha256)&&
    equal(verifyReference(bundleRoot,p.journal),pj)&&equal(verifyReference(bundleRoot,p.lease),pj.lease)&&
    spec.transaction_id===p.transaction_id&&sameHash(spec.bundle_sha256,p.bundle_sha256)&&
    sameHash(spec.journal_sha256,pjRef.sha256)&&equal(spec.release,pb.release),
    'KRM_ABORT_PREDECESSOR_AUTHORITY');
  for(const name of ['closed.json','final-receipt.json','lease-released.json'])check(!exists(at(oldRoot,name)),'KRM_ABORT_PREDECESSOR_TERMINAL');
  const handoff=verifyReference(root,j.handoff),complete=read(at(txRoot,'handoff.complete.json'));
  check(equal(handoff.original.lease,pj.lease)&&equal(handoff.next.lease,lease)&&equal(complete.intent,j.handoff)&&
    complete.transaction_id===transactionId&&complete.lease_id===leaseId&&complete.fencing_generation===fence&&
    sameHash(complete.bundle_sha256,j.bundle_sha256),'KRM_ABORT_HANDOFF_CHANGED');
  const c={root,txRoot,bundleRoot,transactionId,testMode,bundle:b,bundleHash:j.bundle_sha256,
    lease,pending,state,journal:j,journalRef,product:pb,productJournal:pj,predecessor:spec};
  const preserved=[pbRef,pjRef,j.handoff,reference(root,at(txRoot,'handoff.complete.json')),j.rollback,
    reference(root,at(bundleRoot,'bundle.json'))];
  for(const ref of [p.journal,...p.history]) {
    verifyHistoryReference(bundleRoot,ref);
    check(sameHash(hash(at(root,ref.original_path)),ref.sha256),'KRM_ABORT_PREDECESSOR_HISTORY_CHANGED');
    preserved.push({path:ref.original_path,sha256:ref.sha256});
  }
  for(const ref of [b.manifest,b.preflight,b.baseline,b.native_build].filter(Boolean)) {
    verifyReference(bundleRoot,ref);preserved.push(reference(root,at(bundleRoot,ref.path)));
  }
  // Bounded abort: SQL, configuration and assets must have been adopted exactly.
  // No destructive schema/data operation or generic payload rollback is offered.
  check(equal(b.sql,pb.sql)&&b.sql_adoption_count===pb.sql.length&&b.config_mode==='ADOPT'&&
    equal(b.config,pb.config)&&sameHash(b.config_identity_sha256,pb.config_identity_sha256)&&
    !b.asset_delta&&equal(rowIdentity(b.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE')),
      rowIdentity(pb.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'))),'KRM_ABORT_UNCHANGED_STAGES_REQUIRED');
  const stages=[...b.sql.map((_,i)=>'sql-'+i),'config','native','assets'];
  check(equal(Object.keys(j.stages).sort(),[...stages].sort())&&!exists(at(txRoot,'stages/web.json')),'KRM_ABORT_STAGE_SET');
  for(const s of stages) {
    const ref=j.stages[s],r=verifyReference(root,ref);bound(c,r);
    check(ref.path===path.relative(root,at(txRoot,'stages/'+s+'.json')).replaceAll('\\','/')&&
      r.result==='COMPLETE'&&r.stage===s,'KRM_ABORT_STAGE_INVALID');
    if(s!=='native')verifyAdoption(b,bundleRoot,s,r.actual);
    else check(r.actual.result==='COMPLETE'&&r.actual.transaction_id===transactionId&&r.actual.lease_id===leaseId&&
      equal(r.actual.artifacts,b.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))),
      'KRM_ABORT_NATIVE_RECEIPT');
    preserved.push(ref);
  }
  check(equal(b.native.map(r=>r.path).sort(),nativePaths)&&equal(pb.native.map(r=>r.path).sort(),nativePaths),'KRM_ABORT_NATIVE_FILESET');
  // A post-failure reconcile starts after the original abort already restored
  // Native, so the live Native bytes must be the predecessor product bytes.
  assertFiles(root,reconcile?pb.native:b.native);assertFiles(root,[...pb.files,...pb.config]);
  const rollback=verifyReference(root,j.rollback);
  check(sameHash(rollback.predecessor_bundle_sha256,p.bundle_sha256)&&rollback.automatic_destructive_sql===false&&
    rollback.previous_web_sha===pb.release.web_sha&&rollback.previous_native_sha===pb.release.native_sha,
    'KRM_ABORT_ROLLBACK_AUTHORITY');
  const restored=pb.native.map(r=>{
    const rows=rollback.native_preimages.filter(x=>x.path===r.path),child=b.native.find(x=>x.path===r.path);
    check(rows.length===1&&sameHash(rows[0].sha256,r.sha256)&&sameHash(child.preimage_sha256,r.sha256)&&
      rows[0].backup_path===path.relative(root,at(txRoot,'rollback/'+r.path)).replaceAll('\\','/')&&
      sameHash(hash(at(root,rows[0].backup_path)),r.sha256),'KRM_ABORT_ROLLBACK_BYTES');
    return {...r,backup_path:rows[0].backup_path,current_sha256:child.sha256};
  });
  const webRows=phaseRows(b,'web'),payload=at(txRoot,'payload/web');
  const failures=fs.readdirSync(payload).filter(x=>/^failure-.*\.json$/.test(x));
  check(failures.length===1&&!exists(at(payload,'deploy-receipt.json')),'KRM_ABORT_WEB_FAILURE_AMBIGUOUS');
  const failureRef=reference(root,at(payload,failures[0])),failed=verifyReference(root,failureRef);bound(c,failed);
  check(failed.result==='FAILED'&&failed.phase==='web'&&failed.automatic_rollback_attempted===true&&
    failed.automatic_rollback_result==='PREIMAGE_RESTORED'&&equal(failed.files_mutated,failed.files_restored)&&
    failed.files_mutated.length>0&&failed.files.length===webRows.length&&
    new Set(failed.files.map(x=>x.path.toLowerCase())).size===webRows.length,'KRM_ABORT_WEB_PREIMAGE_EVIDENCE');
  for(const r of webRows) {
    const f=failed.files.find(x=>x.path===r.path);
    check(f&&sameHash(f.sha256,r.sha256)&&(r.preimage_sha256===null?f.preimage_sha256===null:sameHash(f.preimage_sha256,r.preimage_sha256)),
      'KRM_ABORT_WEB_FAILURE_FILESET');
    if(r.preimage_sha256!==null)check(f.backup_path===path.relative(root,at(payload,'backup/'+r.path)).replaceAll('\\','/')&&
      sameHash(hash(at(root,f.backup_path)),r.preimage_sha256),'KRM_ABORT_WEB_BACKUP');
  }
  assertFiles(root,webRows,'preimage_sha256');
  for(const rel of ['stages/web.intent.json','payload/web/deploy-intent.json']) {
    const ref=reference(root,at(txRoot,rel));bound(c,verifyReference(root,ref));preserved.push(ref);
  }
  preserved.push(failureRef);
  if(exists(at(txRoot,'failures')))for(const name of fs.readdirSync(at(txRoot,'failures'))) {
    const ref=reference(root,at(txRoot,'failures/'+name)),f=verifyReference(root,ref);
    check(f.transaction_id===transactionId&&f.lease_id===leaseId&&sameHash(f.bundle_sha256,j.bundle_sha256)&&
      f.result==='STOP_RECOVER'&&f.stage==='web'&&equal(f.rollback_contract,j.rollback),'KRM_ABORT_FAILURE_HISTORY_BINDING');preserved.push(ref);
  }
  return {...c,restoreNative:restored,preserved_history:[...new Map(preserved.map(r=>[r.path,r])).values()]};
}

function assertOwned(c) {
  check(equal(read(at(c.root,KRM_LEASE)),c.lease)&&equal(read(at(c.root,KRM_PENDING)),c.pending)&&
    equal(read(at(c.root,STATE)),c.state)&&sameHash(hash(at(c.txRoot,'journal.json')),c.journalRef.sha256),'KRM_ABORT_CAS_CHANGED');
  assertNoCompetingTransaction(c.root,c.transactionId);
  check(otherLocks.every(p=>!exists(at(c.root,'.local/ro-stack/'+p))),'KRM_ABORT_COMPETING_TRANSACTION');
  for(const r of c.preserved_history)check(sameHash(hash(at(c.root,r.path)),r.sha256),'KRM_ABORT_HISTORY_CHANGED');
}
function nativeHealth(c,s) {
  assertRuntime(s);
  for(const n of ['login','char','map'])check(s.processes?.[n]?.in_any_job===false&&s.processes[n].pid===s.pids[n]&&
    path.resolve(s.processes[n].executable_path).toLowerCase()===at(c.root,'.local/ro-stack/rathena/'+n+'-server.exe').toLowerCase()&&
    s.native_port_owners?.[n]?.length===1&&s.native_port_owners[n][0]===s.pids[n],'KRM_ABORT_RUNTIME_IDENTITY');
  check(!s.lifecycle_lock_present&&s.launcher_pids?.length===0,'KRM_ABORT_RUNTIME_ACTOR');
  return s;
}
// Same bounded convergence as the canonical ordinary start and runtime
// recovery (30 x 1s). Only incomplete startup is waited. A second runtime, a
// wrong executable, a caller-Job member or OpenKore fails at once; timeout
// fails closed with the last strict health error.
export async function awaitAbortNativeReady(c,a,readiness={}) {
  check(c.testMode||Object.keys(readiness||{}).length===0,'KRM_ABORT_READINESS_TEST_ONLY');
  const attempts=readiness?.attempts??30,delayMs=readiness?.delayMs??1000,sleep=readiness?.sleep??pause;
  check(Number.isSafeInteger(attempts)&&attempts>=1&&attempts<=30&&delayMs===1000,'KRM_ABORT_READINESS_BOUND');
  let last;
  for(let i=0;i<attempts;i++) {
    const s=await a.runtime('snapshot');
    check(names.every(n=>(s?.counts?.[n]??0)<=1)&&s?.openkore_runtime_count===0,'KRM_ABORT_SECOND_RUNTIME_OR_OPENKORE');
    for(const n of names) {
      const p=s.processes?.[n];
      if(p)check(p.in_any_job!==true&&typeof p.executable_path==='string'&&
        path.resolve(p.executable_path).toLowerCase()===at(c.root,'.local/ro-stack/rathena/'+n+'-server.exe').toLowerCase(),
        'KRM_ABORT_RUNTIME_IDENTITY');
    }
    try {return {snapshot:nativeHealth(c,s),attempts:i+1,max_attempts:attempts};} catch(error) {last=error;}
    if(i<attempts-1)await sleep(delayMs);
  }
  throw last;
}
async function adapters(c,injection) {
  if(injection){check(c.testMode,'KRM_ABORT_TEST_ONLY');return injection(c);}
  check(!c.testMode,'KRM_ABORT_ISOLATED_ADAPTER_REQUIRED');
  const {runtimeAdapter}=await import('./deploy-native-candidate.mjs');
  const {inspectKrmAppliedSql}=await import('./krm-authority-adapter.mjs');
  return {runtime:runtimeAdapter(c.root,(c.contract||KRM).owner,c.lease.lease_id,{logRoot:at(c.txRoot,'abort/lifecycle-logs')}),
    sql:()=>inspectKrmAppliedSql(c.root,c.contract||KRM),health:async()=>{
      const r=await fetch('http://127.0.0.1:8788/api/health',{signal:AbortSignal.timeout(10000)});
      check(r.status===200&&(await r.json()).ok===true,'KRM_ABORT_DASHBOARD_HEALTH');return true;
    }};
}
export async function precheckKrmAbort(args) {
  const c=inspectAbortState(args);assertOwned(c);
  check(!exists(at(c.txRoot,'executor.lock.json'))&&!exists(at(c.txRoot,'abort/intent.json')),'KRM_ABORT_ATTEMPT_OR_ACTOR_EXISTS');
  const a=await adapters(c,args.adapterFactory),runtime=nativeHealth(c,await a.runtime('snapshot'));
  const sql=verifyAbortSqlState(c,await a.sql(),'KRM_ABORT_SQL_STATE');await a.health();assertOwned(c);
  return {eligible:true,...bindings(c),journal:c.journalRef,predecessor:c.predecessor,
    stage_receipts:c.journal.stages,preserved_history:c.preserved_history,runtime,sql,
    native_restore:rowIdentity(c.restoreNative),production_touched:false};
}

function verifyPublishedProof(args,workline,current=null,authority=null) {
  const proof=read(args.proofFile);check(sameHash(hash(args.proofFile),args.proofSha256)&&proof.result==='PASS'&&
    proof.workline===workline&&proof.production_touched===false,'KRM_ABORT_ISOLATED_PROOF_REQUIRED');
  const head=git(toolingRoot,'rev-parse','HEAD');
  if(current?.currentV2){
    check(workline===current.contract.workline&&current.contract.tooling_ref===TOOLING_REF&&
      authority?.executor_schema==='krm-fixed-executor-v2'&&authority.release_manifest_schema==='krm-release-data-v2'&&
      authority.executor_sha===head&&!git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')&&
      git(toolingRoot,'remote','get-url','origin')===current.contract.web.repository&&
      git(toolingRoot,'ls-remote','--refs','origin',TOOLING_REF)===head+'\t'+TOOLING_REF,
      'KRM_ABORT_CURRENT_V2_PUBLISHED_TOOLING_REQUIRED');
    check(proof.files?.length>0&&proof.files.every(r=>sameHash(hash(at(toolingRoot,r.path)),r.sha256)),
      'KRM_ABORT_PROOF_SOURCE_CHANGED');
    return;
  }
  check(!git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')&&
    git(toolingRoot,'symbolic-ref','HEAD')===KRM.tooling_ref&&
    git(toolingRoot,'remote','get-url','origin')===KRM.web.repository&&
    git(toolingRoot,'ls-remote','--refs','origin',KRM.tooling_ref)===head+'\t'+KRM.tooling_ref,
    'KRM_ABORT_PUBLISHED_TOOLING_REQUIRED');
  git(toolingRoot,'merge-base','--is-ancestor','3570786557a814384919c9497a10a66365082b67',head);
  check(proof.files?.length>0&&proof.files.every(r=>sameHash(hash(at(toolingRoot,r.path)),r.sha256)),
    'KRM_ABORT_PROOF_SOURCE_CHANGED');
}

// POST_FAILURE_RECONCILE is not a second abort. It applies only when the one
// original abort restored the product, restarted Native, then failed the
// runtime gate before terminalization. It links that durable evidence as-is.
const priorFiles=['intent.json','journal-before.json','failure.json','native-restored.json','stop.claim.json','start.claim.json'];
function priorAttempt(c,args) {
  const f=rel=>at(c.txRoot,'abort/'+rel),ref=rel=>reference(c.root,f(rel));
  check(priorFiles.every(x=>exists(f(x)))&&['receipt.json','reconciliation.json','reconcile-failure.json','stages/native.json']
    .every(x=>!exists(f(x))),'KRM_ABORT_RECONCILE_ATTEMPT_SHAPE');
  const refs=Object.fromEntries(priorFiles.map(x=>[x,ref(x)]));
  const intent=read(f('intent.json')),failure=read(f('failure.json')),restored=read(f('native-restored.json'));
  bound(c,intent);bound(c,failure);bound(c,restored);
  check(intent.schema_version==='krm-abort-intent-v1'&&intent.max_attempts===1&&equal(intent.lease,c.lease)&&
    equal(intent.pending,c.pending)&&equal(intent.state,c.state)&&equal(intent.predecessor,c.predecessor)&&
    equal(intent.stage_receipts,c.journal.stages)&&equal(intent.preserved_history,c.preserved_history)&&
    equal(intent.restore_native,c.restoreNative)&&equal(intent.journal_before,refs['journal-before.json'])&&
    sameHash(refs['journal-before.json'].sha256,c.journalRef.sha256),'KRM_ABORT_RECONCILE_INTENT');
  check(/^[a-f0-9]{64}$/i.test(args.failureSha256||'')&&sameHash(refs['failure.json'].sha256,args.failureSha256)&&
    failure.error===RECONCILE_FAILURE&&failure.result==='STOP_RECOVER'&&failure.second_attempt===false&&
    Object.keys(failure).sort().join()===[...Object.keys(bindings(c)),'error','result','second_attempt','at'].sort().join(),
    'KRM_ABORT_RECONCILE_FAILURE');
  check(equal(restored.files,rowIdentity(c.product.native)),'KRM_ABORT_RECONCILE_NATIVE_RESTORED');
  const claims={};
  for(const action of ['stop','start']) {
    const x=read(f(action+'.claim.json'));
    check(x.action===action&&equal(x.executor_claim,intent.executor_claim)&&x.transaction_id===c.transactionId&&
      x.lease_id===c.lease.lease_id&&x.fencing_generation===c.lease.fencing_generation&&sameHash(x.bundle_sha256,c.bundleHash),
      'KRM_ABORT_RECONCILE_CLAIM');
    claims[action]=x;
  }
  // Failure happened after the Native restart and before any terminal receipt.
  const times=[intent.created_at,claims.stop.at,claims.start.at,failure.at].map(Date.parse);
  check(times.every(Number.isFinite)&&times.every((t,i)=>i===0||t>=times[i-1]),'KRM_ABORT_RECONCILE_ORDER');
  const stages={};
  for(const stage of [...c.product.sql.map((_,i)=>'sql-'+i),'config','assets','web']) {
    const r=ref('stages/'+stage+'.json'),s=verifyReference(c.root,r);bound(c,s);
    const expected=stage.startsWith('sql-')?c.product.sql[Number(stage.slice(4))]:rowIdentity(stage==='config'?c.product.config:
      c.product.files.filter(x=>(stage==='assets')===(x.source_class==='PRIVATE_ASSET_RELEASE')));
    check(s.schema_version==='krm-abort-stage-v1'&&s.stage===stage&&s.result==='RESTORED'&&
      sameHash(s.product_bundle_sha256,c.predecessor.bundle_sha256)&&equal(s.expected,expected)&&equal(s.actual,expected),
      'KRM_ABORT_RECONCILE_STAGE');
    stages[stage]=r;
  }
  check(equal(fs.readdirSync(f('stages')).sort(),Object.keys(stages).map(x=>x+'.json').sort()),'KRM_ABORT_RECONCILE_STAGE_SET');
  return {intent,failure,refs,stages};
}
async function verifyReconcileLive(c,args,a,prior) {
  const ready=await awaitAbortNativeReady(c,a,args.readiness),runtime=ready.snapshot,before=prior.intent.runtime_before;
  check(runtime.database_pid===before.database_pid&&runtime.dashboard_pid===before.dashboard_pid,'KRM_ABORT_DEPENDENCY_CHANGED');
  check(names.every(n=>runtime.pids[n]!==before.pids[n]&&runtime.processes[n].started_at!==before.processes[n].started_at),
    'KRM_ABORT_RUNTIME_NOT_REPLACED');
  let ownership=null;
  if(!c.testMode) {
    // Binds the live PIDs/start times to the generation the abort itself launched.
    ownership=reference(c.root,at(c.txRoot,'abort/authority/native-start-ownership.json'));
    check(verifyStartOwnership({...c,abortOperation:true},ownership,'native',runtime)!==null,'KRM_ABORT_RECONCILE_OWNERSHIP_REQUIRED');
  }
  assertFiles(c.root,[...c.product.native,...c.product.files,...c.product.config]);
  const sql=verifyAbortSqlState(c,await a.sql(),'KRM_ABORT_SQL_STATE');await a.health();assertOwned(c);
  return {runtime,readiness:{attempts:ready.attempts,max_attempts:ready.max_attempts},ownership,sql};
}
export async function precheckKrmAbortReconcile(args) {
  const c=inspectAbortState({...args,reconcile:true});assertOwned(c);
  check(!exists(at(c.txRoot,'executor.lock.json')),'KRM_ABORT_RECONCILE_ACTOR_EXISTS');
  const prior=priorAttempt(c,args),a=await adapters(c,args.adapterFactory),live=await verifyReconcileLive(c,args,a,prior);
  priorAttempt(c,args);assertOwned(c);
  return {eligible:true,...bindings(c),journal:c.journalRef,predecessor:c.predecessor,original_attempt:prior.refs,
    restored_stages:prior.stages,runtime:live.runtime,readiness:live.readiness,native_start_ownership:live.ownership,
    sql:live.sql,production_touched:false};
}
export async function reconcileKrmAbort(args,{lock}) {
  const {assertV2TransactionAuthority}=await import('./krm-v2-authority.mjs');const authority=assertV2TransactionAuthority(args);
  const c=inspectAbortState({...args,reconcile:true});
  check(!exists(at(c.txRoot,'executor.lock.json')),'KRM_ABORT_RECONCILE_ACTOR_EXISTS');
  const release=lock(c);let began=false;
  try {
    assertOwned(c);const prior=priorAttempt(c,args);
    if(!c.testMode)verifyPublishedProof(args,c.currentV2?c.contract.workline:'G8L-73',c,authority);
    const a=await adapters(c,args.adapterFactory),live=await verifyReconcileLive(c,args,a,prior);
    priorAttempt(c,args);assertOwned(c);began=true;
    const expected=rowIdentity(c.product.native),actual=c.product.native.map(r=>({path:r.path,sha256:hash(at(c.root,r.path))}));
    check(expected.every((r,i)=>actual[i].path===r.path&&sameHash(actual[i].sha256,r.sha256)),'KRM_ABORT_RESTORE_MISMATCH');
    const reconcileFile=at(c.txRoot,'abort/reconciliation.json'),reconciledAt=now(),s=live.runtime;
    writeNew(reconcileFile,{schema_version:'krm-abort-reconciliation-v1',...bindings(c),stage:'native',result:'VERIFIED',
      terminalization:'POST_FAILURE_RECONCILE',first_abort_terminalized:false,
      statement:'FIRST ABORT DID NOT TERMINALIZE; CURRENT STATE WAS INDEPENDENTLY VERIFIED LATER',
      original_attempt:{intent:prior.refs['intent.json'],journal_before:prior.refs['journal-before.json'],
        failure:prior.refs['failure.json'],failure_error:prior.failure.error,failed_at:prior.failure.at,
        native_restored:prior.refs['native-restored.json'],stop_claim:prior.refs['stop.claim.json'],start_claim:prior.refs['start.claim.json']},
      predecessor:c.predecessor,product_bundle_sha256:c.predecessor.bundle_sha256,restoration_receipts:prior.stages,
      expected,actual,current_identity:{sql:live.sql,config:rowIdentity(c.product.config),
        assets:rowIdentity(c.product.files.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE')),
        web:rowIdentity(c.product.files.filter(x=>x.source_class!=='PRIVATE_ASSET_RELEASE')),native:actual},
      runtime:{pids:s.pids,processes:s.processes,generation:s.procdump_receipt?.runtimeGenerationId??null,
        procdump_receipt:s.procdump_receipt??null,procdump_process_identity:s.procdump_process_identity,
        database_pid:s.database_pid,dashboard_pid:s.dashboard_pid,openkore_runtime_count:s.openkore_runtime_count,
        native_port_owners:s.native_port_owners},
      native_start_ownership:live.ownership,readiness:live.readiness,health:{runtime_pass:s.pass===true,dashboard:'PASS'},
      lease:c.lease,journal_revision_before:c.journal.revision,reconciled_at:reconciledAt});
    const reconciliation=reference(c.root,reconcileFile),receipts={...prior.stages,native:reconciliation};
    assertOwned(c);
    const done=at(c.txRoot,'abort/receipt.json'),completed=now();
    writeNew(done,{schema_version:'krm-abort-receipt-v1',...bindings(c),lease:c.lease,
      transaction_state:'ABORTED',product_state:'RESTORED_TO_PREDECESSOR',predecessor:c.predecessor,
      product_bundle_sha256:c.predecessor.bundle_sha256,product_release:c.product.release,
      intent:prior.refs['intent.json'],rollback_receipts:receipts,preserved_history:c.preserved_history,
      terminalization:'POST_FAILURE_RECONCILE',original_failure:prior.refs['failure.json'],reconciliation,
      health:s,completed_at:completed});
    const receipt=reference(c.root,done);assertOwned(c);
    atomic(at(c.txRoot,'journal.json'),{...c.journal,status:'ABORTED',revision:c.journal.revision+1,abort_receipt:receipt,updated_at:completed});
    atomic(at(c.root,STATE),{...c.state,drift_reason:'KRM_ABORTED_SUCCESSOR_RESTORED',abort_receipt:receipt,product_predecessor:c.predecessor.transaction_id});
    return {result:'ABORTED',terminalization:'POST_FAILURE_RECONCILE',receipt,reconciliation,
      product_state:'RESTORED_TO_PREDECESSOR',lease_status:'ACTIVE',fencing_generation:c.lease.fencing_generation};
  } catch(error) {
    // One live reconcile only; a failure is durable and blocks any rerun.
    const failed=at(c.txRoot,'abort/reconcile-failure.json');
    if(exists(at(c.txRoot,'abort'))&&!exists(failed))writeNew(failed,{...bindings(c),error:error.message,
      result:'STOP_RECOVER',journal_mutation_started:began,at:now()});
    throw error;
  } finally {release();}
}

export async function executeKrmAbort(args,{lock,restorePayload}) {
  const {assertV2TransactionAuthority}=await import('./krm-v2-authority.mjs');const authority=assertV2TransactionAuthority({...args,gateAction:'abort'});
  const c=inspectAbortState(args),release=lock(c);let began=false;
  try {
    assertOwned(c);check(!exists(at(c.txRoot,'abort/intent.json')),'KRM_ABORT_ATTEMPT_ALREADY_USED');
    const a=await adapters(c,args.adapterFactory),before=nativeHealth(c,await a.runtime('snapshot'));
    verifyAbortSqlState(c,await a.sql(),'KRM_ABORT_SQL_STATE');await a.health();
    if(!c.testMode)verifyPublishedProof(args,c.currentV2?c.contract.workline:'G8L-72',c,authority);
    assertOwned(c);
    const journalBefore=at(c.txRoot,'abort/journal-before.json');
    if(c.currentV2){fs.mkdirSync(path.dirname(journalBefore),{recursive:true});fs.copyFileSync(at(c.txRoot,'journal.json'),journalBefore,fs.constants.COPYFILE_EXCL);
      const fd=fs.openSync(journalBefore,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}else writeNew(journalBefore,c.journal);
    // The copied bytes must be byte-identical, not merely equivalent JSON.
    check(sameHash(hash(journalBefore),c.journalRef.sha256),'KRM_ABORT_JOURNAL_SNAPSHOT_BYTES');
    const intentFile=at(c.txRoot,'abort/intent.json');
    const intent={schema_version:'krm-abort-intent-v1',...bindings(c),lease:c.lease,pending:c.pending,state:c.state,
      predecessor:c.predecessor,journal_before:reference(c.root,journalBefore),stage_receipts:c.journal.stages,
      preserved_history:c.preserved_history,runtime_before:before,restore_native:c.restoreNative,
      ...(c.currentV2?{current_v2:true,restore_config:c.restoreConfig,restore_payload:c.restorePayload}:{}),
      executor_claim:read(at(c.txRoot,'executor.lock.json')),max_attempts:1,created_at:now()};
    writeNew(intentFile,intent);began=true;
    const receipts={},record=(stage,expected,observed,decision)=>{
      check(equal(expected,observed),'KRM_ABORT_RESTORE_MISMATCH');assertOwned(c);
      const f=at(c.txRoot,'abort/stages/'+stage+'.json');writeNew(f,{schema_version:'krm-abort-stage-v1',...bindings(c),
        product_bundle_sha256:c.predecessor.bundle_sha256,stage,result:'RESTORED',expected,actual:observed,
        recovery_decision:decision,completed_at:now()});receipts[stage]=reference(c.root,f);
    };
    for(const [i,row] of c.product.sql.entries())record('sql-'+i,row,row,'EXACT_ADOPTION_SCHEMA_AND_DATA_RETAINED');
    let dependencyBefore=before;
    const reloadHuntDashboard=c.currentV2 && c.contract.rollover?.native_mode==='APPLY' &&
      equal(c.contract.rollover.config?.changed_keys,['WebHuntSafetyEnabled']) &&
      c.restoreConfig.some(r=>r.path==='ops/ro-stack/stack.config.psd1'&&!isRestored(r));
    const restoreDashboard=async()=>{
      check(typeof restorePayload==='function','KRM_ABORT_PAYLOAD_TRANSPORT_REQUIRED');
      if(reloadHuntDashboard || c.restorePayload.some(r=>!isRestored(r))){await restorePayload(c);dependencyBefore=nativeHealth(c,await a.runtime('snapshot'));}
      assertFiles(c.root,c.restorePayload);
      for(const s of ['assets','web']){const rows=c.restorePayload.filter(r=>(s==='assets')===([...c.bundle.files,...(c.bundle.removed_files||[])].find(x=>x.path===r.path).source_class==='PRIVATE_ASSET_RELEASE'));record(s,rowIdentity(rows),rowIdentity(rows),'GOVERNED_PREDECESSOR_RESTORE');}
    };
    if(c.currentV2&&!reloadHuntDashboard)await restoreDashboard();
    for(const s of c.currentV2?[]:['config','assets','web']) {
      const rows=s==='config'?c.product.config:c.product.files.filter(x=>(s==='assets')===(x.source_class==='PRIVATE_ASSET_RELEASE'));
      assertFiles(c.root,rows);record(s,rowIdentity(rows),rowIdentity(rows),'EXACT_IDENTITY_NO_REPLAY');
    }
    const restoreRows=c.currentV2?[...c.restoreNative,...c.restoreConfig]:c.restoreNative;
    const changed=restoreRows.some(r=>!isRestored(r));
    if(changed) {
      const latest=nativeHealth(c,await a.runtime('snapshot'));
      check(equal(latest.pids,before.pids)&&['login','char','map'].every(n=>latest.processes[n].started_at===before.processes[n].started_at),
        'KRM_ABORT_PRESTOP_GENERATION_CHANGED');
      assertOwned(c);assertFiles(c.root,c.currentV2?restoreRows:c.bundle.native,c.currentV2?'current_sha256':'sha256');await a.runtime('stop');
      const stopped=await a.runtime('snapshot');
      check(['login','char','map'].every(n=>stopped.counts[n]===0&&!stopped.pids[n])&&
        stopped.database_pid===dependencyBefore.database_pid&&stopped.dashboard_pid===dependencyBefore.dashboard_pid&&stopped.openkore_runtime_count===0,
        'KRM_ABORT_NATIVE_STOP_FAILED');
      for(const r of restoreRows) {
        assertOwned(c);
        if(!c.currentV2){
          check(sameHash(hash(at(c.root,r.path)),r.current_sha256)&&sameHash(hash(at(c.root,r.backup_path)),r.sha256),'KRM_ABORT_PRECOPY_CHANGED');
          if(sameHash(r.current_sha256,r.sha256))continue;
        }else{assertFiles(c.root,[r],'current_sha256');if(isRestored(r))continue;}
        if(r.sha256===null){check(c.currentV2&&sameHash(r.current_sha256,r.postimage_sha256),'KRM_ABORT_UNOWNED_REMOVAL');fs.unlinkSync(at(c.root,r.path));continue;}
        check(sameHash(hash(at(c.root,r.backup_path)),r.sha256),'KRM_ABORT_PRECOPY_CHANGED');
        const target=at(c.root,r.path),temp=target+'.g8l72-restore';check(!exists(temp),'KRM_ABORT_TEMP_EXISTS');
        fs.copyFileSync(at(c.root,r.backup_path),temp,fs.constants.COPYFILE_EXCL);
        const fd=fs.openSync(temp,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        check(sameHash(hash(temp),r.sha256),'KRM_ABORT_STAGED_BYTES');assertOwned(c);fs.renameSync(temp,target);
      }
      assertFiles(c.root,c.product.native);writeNew(at(c.txRoot,'abort/native-restored.json'),{...bindings(c),files:rowIdentity(c.product.native)});
      await a.runtime('start');
    }
    const ready=await awaitAbortNativeReady(c,a,args.readiness);let after=ready.snapshot;
    check(after.database_pid===dependencyBefore.database_pid&&after.dashboard_pid===dependencyBefore.dashboard_pid,'KRM_ABORT_DEPENDENCY_CHANGED');
    if(changed)check(['login','char','map'].every(n=>after.pids[n]!==before.pids[n]&&after.processes[n].started_at!==before.processes[n].started_at),
      'KRM_ABORT_RUNTIME_NOT_REPLACED');
    if(changed&&!c.testMode)verifyStartOwnership({...c,abortOperation:true},reference(c.root,at(c.txRoot,'abort/authority/native-start-ownership.json')),'native',after);
    if(reloadHuntDashboard) {
      // The restored Dashboard must read the restored absent/false flag. Use
      // the existing governed transport even when every Web payload is unchanged.
      assertFiles(c.root,c.restoreConfig);
      await restoreDashboard();after=nativeHealth(c,await a.runtime('snapshot'));
      check(after.database_pid===ready.snapshot.database_pid&&equal(after.pids,ready.snapshot.pids)&&
        names.every(n=>after.processes[n].started_at===ready.snapshot.processes[n].started_at),
        'KRM_ABORT_DASHBOARD_CHANGED_NATIVE_GENERATION');
    }
    assertFiles(c.root,[...c.product.native,...c.product.files,...c.product.config]);await a.health();
    verifyAbortSqlState(c,await a.sql(),'KRM_ABORT_SQL_POST_STATE');assertOwned(c);
    if(c.currentV2)record('config',rowIdentity(c.restoreConfig),rowIdentity(c.restoreConfig),'GOVERNED_PREDECESSOR_RESTORE');
    record('native',rowIdentity(c.product.native),rowIdentity(c.product.native),changed?'GOVERNED_PREDECESSOR_RESTORE':'EXACT_IDENTITY_NO_REPLAY');
    const done=at(c.txRoot,'abort/receipt.json'),completed=now();
    writeNew(done,{schema_version:'krm-abort-receipt-v1',...bindings(c),lease:c.lease,
      transaction_state:'ABORTED',product_state:'RESTORED_TO_PREDECESSOR',predecessor:c.predecessor,
      product_bundle_sha256:c.predecessor.bundle_sha256,product_release:c.product.release,
      intent:reference(c.root,intentFile),rollback_receipts:receipts,preserved_history:c.preserved_history,
      health:after,readiness:{attempts:ready.attempts,max_attempts:ready.max_attempts},...hp60ContinuationReceipt(authority),completed_at:completed});
    const receipt=reference(c.root,done);assertOwned(c);
    atomic(at(c.txRoot,'journal.json'),{...c.journal,status:'ABORTED',revision:c.journal.revision+1,abort_receipt:receipt,updated_at:completed});
    atomic(at(c.root,STATE),{...c.state,drift_reason:'KRM_ABORTED_SUCCESSOR_RESTORED',abort_receipt:receipt,product_predecessor:c.productIdentity?.deploy_id??c.predecessor.transaction_id});
    return {result:'ABORTED',receipt,product_state:'RESTORED_TO_PREDECESSOR',lease_status:'ACTIVE',fencing_generation:c.lease.fencing_generation};
  } catch(error) {
    if(began)writeNew(at(c.txRoot,'abort/failure.json'),{...bindings(c),error:error.message,result:'STOP_RECOVER',second_attempt:false,at:now()});
    throw error;
  } finally {release();}
}

// Existing Native lifecycle asks this same executor gate at each stop/start.
// The abort intent and live executor token replace no stage receipts.
export function abortNativeGate({root,transactionId,owner,leaseId,nativeAction,phase,testMode=false}) {
  root=assertRoot(root,testMode);const tx=transactionPath(root,transactionId),intent=read(at(tx,'abort/intent.json'));
  const current=intent.current_v2===true,opened=current?verifyBundle(at(tx,'bundle/bundle.json'),intent.bundle_sha256,root,testMode):null;
  const contract=opened?.contract||KRM;
  check(owner===contract.owner&&(phase==='web'&&current&&!nativeAction||!phase&&['stop','start'].includes(nativeAction))&&(phase?leaseId===undefined:intent.lease_id===leaseId)&&
    intent.transaction_id===transactionId&&!exists(at(tx,'abort/failure.json'))&&!exists(at(tx,'abort/receipt.json')),
    'KRM_ABORT_NATIVE_GATE_ARGUMENTS');
  const c={root,txRoot:tx,transactionId,lease:intent.lease,pending:intent.pending,state:intent.state,
    journalRef:intent.journal_before,preserved_history:intent.preserved_history,contract};
  // journal_before is a byte-exact copy; assertOwned checks the live hash.
  assertOwned(c);const claim=read(at(tx,'executor.lock.json'));
  check(equal(claim,intent.executor_claim),'KRM_ABORT_EXECUTOR_TOKEN');
  try{process.kill(claim.pid,0);}catch{throw Error('KRM_ABORT_EXECUTOR_NOT_ALIVE');}
  check(current||testMode||transactionId===ABORT_TX&&leaseId===ABORT_LEASE&&intent.fencing_generation===6&&sameHash(intent.bundle_sha256,ABORT_BUNDLE),
    'KRM_ABORT_NATIVE_NOT_AUTHORIZED');
  if(phase){
    assertFiles(root,intent.restore_payload,'current_sha256');
    writeNew(at(tx,'abort/payload.claim.json'),{...bindings({...c,bundleHash:intent.bundle_sha256}),executor_claim:claim,at:now()});
    return {eligible:true,abort:true,...bindings({...c,bundleHash:intent.bundle_sha256}),manifest_sha256:opened.bundle.manifest.sha256,
      config_identity_sha256:opened.bundle.config_identity_sha256,predeploy_baseline:intent.state.current_deploy_id,phase,
      files:intent.restore_payload,control_files:[reference(root,at(root,KRM_LEASE)),reference(root,at(root,KRM_PENDING)),reference(root,at(root,STATE)),
        reference(root,at(tx,'journal.json')),reference(root,at(tx,'abort/intent.json')),reference(root,at(tx,'executor.lock.json')),...intent.preserved_history],
      receipt_path:at(tx,'abort/payload/deploy-receipt.json')};
  }
  assertFiles(root,intent.restore_native,nativeAction==='stop'?'current_sha256':'sha256');
  check(nativeAction!=='start'||exists(at(tx,'abort/native-restored.json')),'KRM_ABORT_NATIVE_RESTORE_NOT_RECEIPTED');
  const claimFile=at(tx,'abort/'+nativeAction+'.claim.json');
  check(!exists(claimFile),'KRM_ABORT_NATIVE_LAUNCH_ALREADY_CLAIMED');
  writeNew(claimFile,{...bindings({...c,bundleHash:intent.bundle_sha256}),action:nativeAction,executor_claim:claim,at:now()});
  return {eligible:true,abort:true,transaction_id:transactionId,lease_id:leaseId,fencing_generation:intent.fencing_generation};
}
