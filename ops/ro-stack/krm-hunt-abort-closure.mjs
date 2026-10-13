// Close only an admitted HUNT Native APPLY whose canonical abort succeeded.
// This consumer writes transaction metadata; it has no payload/lifecycle adapter.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {STATE,at,read,hash,check,equal,sameHash,writeNew,atomic,reference,verifyReference,
  assertRoot,assertFiles,assertRuntime,assertNoLiveTransaction,transactionPath,now} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {verifyBundle} from './krm-release-bundle.mjs';
import {assertBundleRelease,assertV2TransactionAuthority,validateCutover} from './krm-v2-authority.mjs';
import {verifyAbortSqlState} from './krm-abort.mjs';
import {verifyToolingContinuationRecord} from './krm-tooling-continuation.mjs';
export const HUNT_ABORT_CLOSURE='krm-hunt-native-abort-closure-v1';
const bytes=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const sha=b=>createHash('sha256').update(b).digest('hex');
const steps=['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'];
const metadata={journal:'journal.json',get state(){return STATE;},get lease(){return KRM_LEASE;},get pending(){return KRM_PENDING;}};
const keys=['login','char','map'];
const relative=(root,f)=>path.relative(root,f).replaceAll('\\','/');
const metaFile=(c,k)=>at(k==='journal'?c.txRoot:c.root,metadata[k]);
const stored=(c,k)=>at(c.txRoot,'failed-closure/'+(k==='receipt'?'native-abort-receipt':k)+'.json');
const bind=c=>({transaction_id:c.transactionId,owner_task_id:c.owner,lease_id:c.lease.lease_id,
  fencing_generation:c.lease.fencing_generation,bundle_sha256:c.lease.bundle_sha256});
function bound(c,r){check(Object.entries(bind(c)).every(([k,v])=>k==='bundle_sha256'?sameHash(r?.[k],v):r?.[k]===v),'HUNT_CLOSE_BINDING');}
function context(args){
  check(args.testMode||!args.adapterFactory&&!args.afterDurable,'HUNT_CLOSE_TEST_ONLY');
  const root=assertRoot(args.root,args.testMode),txRoot=transactionPath(root,args.transactionId);
  assertV2TransactionAuthority({...args,root});
  return {...args,root,txRoot};
}
function actors(c,token){
  assertNoLiveTransaction(c.root,c.transactionId,{testMode:c.testMode});
  for(const p of ['native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock',
    'first-github-first-promotion.pending.json','post-debt-successor.pending.json','rathena/native-lifecycle.lock.json'])
    check(!fs.existsSync(at(c.root,'.local/ro-stack/'+p)),'HUNT_CLOSE_COMPETING_ACTOR');
  const lock=at(c.txRoot,'executor.lock.json');
  if(token){const l=read(lock);check(l.token===token&&l.pid===process.pid&&l.transaction_id===c.transactionId,'HUNT_CLOSE_LOCK_CHANGED');}
  else check(!fs.existsSync(lock),'HUNT_CLOSE_EXECUTOR_BUSY');
}
function productState(s,d){
  const p=d.predecessor.product;
  check(s.current_deploy_id===p.deploy_id&&s.current_native_git_sha===p.native_sha&&s.current_asset_git_sha===p.asset_sha&&
    sameHash(s.last_deploy_receipt_sha256,p.receipt_sha256)&&s.deployment_disposition==='PROMOTED','HUNT_CLOSE_PRODUCT_CHANGED');
}
function generation(s){return {pids:s.pids,processes:Object.fromEntries(keys.map(k=>[k,{pid:s.processes?.[k]?.pid,
  started_at:s.processes?.[k]?.started_at,executable_path:s.processes?.[k]?.executable_path}])),
  database_pid:s.database_pid,dashboard_pid:s.dashboard_pid};}
async function inspect(c,originals=null,token=null){
  actors(c,token);
  const docs=Object.fromEntries(Object.keys(metadata).map(k=>[k,originals?originals[k].value:read(metaFile(c,k))]));
  const {journal:j,lease:l,pending:pd,state:s}=docs;c.lease=l;
  const release=reference(c.root,at(c.txRoot,'release-data.json')),d=validateCutover(verifyReference(c.root,release));
  const bundle=reference(c.root,at(c.txRoot,'bundle/bundle.json')),opened=verifyBundle(at(c.root,bundle.path),bundle.sha256,c.root,c.testMode);
  const b=opened.bundle,contract=opened.contract,cfg=contract?.rollover?.config;
  check(d.kind==='NATIVE_SUCCESSOR'&&d.release_id===c.transactionId&&d.owner_task_id===c.owner&&
    contract.rollover.native_mode==='APPLY'&&cfg?.mode==='APPLY'&&cfg.value===true&&
    equal(cfg.changed_keys,['WebHuntSafetyEnabled']),'HUNT_CLOSE_SCOPE');
  assertBundleRelease(d,b,bundle.sha256,opened.manifest,opened.bundleRoot,opened.binding);
  bound(c,j);bound(c,pd);check(l.status==='ACTIVE'&&equal(j.lease,l)&&j.status==='ABORTED'&&
    l.fencing_generation===d.predecessor.transaction.fence+1&&s.production_drift==='OPEN'&&
    s.drift_reason==='KRM_ABORTED_SUCCESSOR_RESTORED'&&s.deployment_lease==='ACTIVE'&&
    s.pending_krm_transaction===c.transactionId&&s.fencing_generation===l.fencing_generation&&
    sameHash(bundle.sha256,l.bundle_sha256),'HUNT_CLOSE_ORIGINAL_STATE');
  productState(s,d);
  const receipt=verifyReference(c.root,j.abort_receipt),intent=verifyReference(c.root,receipt.intent);
  bound(c,receipt);bound(c,intent);
  if(receipt.tooling_continuation)verifyToolingContinuationRecord(receipt.tooling_continuation,d);
  const before=verifyReference(c.root,intent.journal_before);
  check(intent.current_v2===true&&intent.max_attempts===1&&receipt.transaction_state==='ABORTED'&&
    receipt.product_state==='RESTORED_TO_PREDECESSOR'&&receipt.schema_version==='krm-abort-receipt-v1'&&
    equal(receipt.lease,l)&&equal(intent.lease,l)&&equal(intent.pending,pd)&&
    equal(j,{...before,status:'ABORTED',revision:before.revision+1,abort_receipt:j.abort_receipt,updated_at:j.updated_at})&&
    equal(s,{...intent.state,drift_reason:'KRM_ABORTED_SUCCESSOR_RESTORED',abort_receipt:j.abort_receipt,
      product_predecessor:d.predecessor.product.deploy_id})&&equal(s.abort_receipt,j.abort_receipt),
    'HUNT_CLOSE_ABORT_NOT_COMPLETE');
  const rows=[...b.native,...b.config,...b.files.filter(r=>!b.config.some(x=>x.path===r.path)),...(b.removed_files||[])]
    .map(r=>({path:r.path,sha256:r.preimage_sha256}));
  const expectedStages=[...b.sql.map((_,i)=>'sql-'+i),'native','config','assets','web'];
  check(equal(Object.keys(receipt.rollback_receipts).sort(),expectedStages.sort()),'HUNT_CLOSE_STAGE_SET');
  for(const stage of expectedStages){
    const r=verifyReference(c.root,receipt.rollback_receipts[stage]);bound(c,r);
    const selected=stage==='native'?b.native:stage==='config'?b.config:
      b.files.filter(r=>!b.config.some(x=>x.path===r.path)&&(stage==='assets')===(r.source_class==='PRIVATE_ASSET_RELEASE'))
        .concat((b.removed_files||[]).filter(r=>(stage==='assets')===(r.source_class==='PRIVATE_ASSET_RELEASE')));
    const expected=stage.startsWith('sql-')?b.sql[Number(stage.slice(4))]:selected.map(r=>({path:r.path,sha256:r.preimage_sha256}));
    check(r.result==='RESTORED'&&r.stage===stage&&equal(r.expected,expected)&&equal(r.actual,expected),'HUNT_CLOSE_STAGE_CHANGED');
  }
  for(const p of ['abort/failure.json','abort/reconcile-failure.json','final-receipt.json','closed.json','lease-released.json'])
    check(!fs.existsSync(at(c.txRoot,p)),'HUNT_CLOSE_AMBIGUOUS_ATTEMPT');
  assertFiles(c.root,rows);
  let adapter;
  if(c.testMode){check(typeof c.adapterFactory==='function','HUNT_CLOSE_ISOLATED_ADAPTER');adapter=c.adapterFactory({currentV2:true,contract,lease:l,root:c.root,txRoot:c.txRoot});}
  else {const {runtimeAdapter}=await import('./deploy-native-candidate.mjs');const {inspectKrmAppliedSql}=await import('./krm-authority-adapter.mjs');
    adapter={runtime:runtimeAdapter(c.root,c.owner,l.lease_id),sql:()=>inspectKrmAppliedSql(c.root,contract),
      health:async()=>{const r=await fetch('http://127.0.0.1:8788/api/health',{signal:AbortSignal.timeout(10000)});check(r.ok&&(await r.json()).ok===true,'HUNT_CLOSE_WEB_HEALTH');}};}
  const runtime=await adapter.runtime('snapshot');assertRuntime(runtime);
  check(runtime.lifecycle_lock_present===false&&runtime.launcher_pids?.length===0&&
    equal(generation(runtime),generation(receipt.health)),'HUNT_CLOSE_RUNTIME_CHANGED');
  const sql=verifyAbortSqlState({product:{sql:b.sql},contract,currentV2:true,testMode:c.testMode},await adapter.sql(),'HUNT_CLOSE_SQL_CHANGED');
  await adapter.health();actors(c,token);assertFiles(c.root,rows);
  const history=[release,bundle,receipt.intent,intent.journal_before,...Object.values(receipt.rollback_receipts),
    ...receipt.preserved_history.filter(r=>r.path!==relative(c.root,metaFile(c,'journal')))];
  history.forEach(r=>check(sameHash(hash(at(c.root,r.path)),r.sha256),'HUNT_CLOSE_HISTORY_CHANGED'));
  const {failedClosurePacket}=await import('./krm-g95-failed-closure.mjs');
  const previousControl=d.predecessor.transaction.status==='FAILED_CLOSED'?
    failedClosurePacket(c.root,d.predecessor.transaction.transaction_id,{testMode:c.testMode}):[];
  const productReceipt={path:s.last_deploy_receipt,sha256:d.predecessor.product.receipt_sha256};
  verifyReference(c.root,productReceipt);
  const proof={schema_version:HUNT_ABORT_CLOSURE,...bind(c),result:'PASS',release,abort_receipt:j.abort_receipt,
    previous_control_history:previousControl,product_receipt:productReceipt,
    product_predecessor:d.predecessor.product.deploy_id,product_receipt_sha256:d.predecessor.product.receipt_sha256,
    control_predecessor:d.predecessor.transaction,product:d.predecessor.product,
    originals:Object.fromEntries(Object.keys(metadata).map(k=>[k,originals?.[k]?.sha256??hash(metaFile(c,k))])),
    history:[...new Map(history.map(r=>[r.path,r])).values()],rows,runtime:generation(runtime),
    sql:sql.map(({measured_at,...r})=>r),production_touched:false};
  return {docs,proof};
}
function plan(c,originals,proof,time){
  const ref=(k,v)=>({path:relative(c.root,stored(c,k)),sha256:sha(bytes(v))}),binding=bind(c);
  const receipt={schema_version:HUNT_ABORT_CLOSURE,...binding,result:'FAILED_ROLLED_BACK',proof,
    product_predecessor:proof.product_predecessor,consumed_fence_count:binding.fencing_generation-proof.product.fence,
    product_promoted:false,metadata_only:true,closed_at:time};
  const receiptRef=ref('receipt',receipt),terminal={schema_version:HUNT_ABORT_CLOSURE,...binding,result:'FAILED_CLOSED',receipt:receiptRef},terminalRef=ref('terminal',terminal);
  const journal={...originals.journal.value,status:'FAILED_CLOSED',revision:originals.journal.value.revision+1,
    native_abort_closure_schema:HUNT_ABORT_CLOSURE,failed_closure:receiptRef,terminal_receipt:terminalRef};
  const state={...originals.state.value,production_drift:'CLOSED',drift_reason:'HUNT_NATIVE_ABORT_VERIFIED',deployment_lease:'RELEASED',pending_krm_transaction:null,
    last_failed_transaction_closure:{...binding,result:'FAILED_ROLLED_BACK',receipt:receiptRef,terminal_receipt:terminalRef},
    latest_deployment_transaction_state:{transaction_id:c.transactionId,status:'FAILED_CLOSED',fence:binding.fencing_generation,revision:journal.revision,receipt_sha256:terminalRef.sha256}};
  const releaseIntent={schema_version:HUNT_ABORT_CLOSURE,...binding,expected_lease_sha256:originals.lease.sha256,terminal_receipt:terminalRef};
  const released={schema_version:HUNT_ABORT_CLOSURE,...binding,result:'RELEASED',terminal_receipt:terminalRef,release_intent:ref('release-intent',releaseIntent)};
  return {schema_version:HUNT_ABORT_CLOSURE,...binding,originals,receipt,terminal,targets:{journal,state},releaseIntent,released,created_at:time};
}
function validate(c,p){
  bound(c,p);check(p.schema_version===HUNT_ABORT_CLOSURE,'HUNT_CLOSE_SCHEMA');
  bound(c,p.receipt.proof);check(p.receipt.proof.result==='PASS'&&p.receipt.proof.schema_version===HUNT_ABORT_CLOSURE,'HUNT_CLOSE_PROOF');
  for(const k of Object.keys(metadata)){const o=p.originals[k],raw=Buffer.from(o.raw_base64,'base64');
    check(sameHash(sha(raw),o.sha256)&&equal(JSON.parse(raw),o.value)&&sameHash(p.receipt.proof.originals[k],o.sha256),'HUNT_CLOSE_ORIGINAL_CHANGED');}
  check(equal(p,plan(c,p.originals,p.receipt.proof,p.created_at)),'HUNT_CLOSE_PLAN_CHANGED');
}
function transitions(c,p){return steps.map(k=>({k,file:Object.hasOwn(metadata,k)?metaFile(c,k):stored(c,k),before:p.originals[k]?.sha256??null,
  value:({intent:p,receipt:p.receipt,terminal:p.terminal,journal:p.targets.journal,state:p.targets.state,pending:null,'release-intent':p.releaseIntent,lease:null,'lease-released':p.released})[k]}));}
function progress(c,p){const rows=transitions(c,p);for(let n=0;n<=rows.length;n++)if(rows.every((r,i)=>{
  const expected=i<n?(r.value===null?null:sha(bytes(r.value))):r.before,actual=fs.existsSync(r.file)?hash(r.file):null;
  return actual===null?expected===null:expected!==null&&sameHash(actual,expected);
}))return n;throw Error('HUNT_CLOSE_NONCANONICAL_PREFIX');}
export async function precheckHuntAbortClosure(args){return (await inspect(context(args))).proof;}
export async function closeHuntAbort(args,{lock}){
  check(args.execute===true&&typeof lock==='function','HUNT_CLOSE_EXPLICIT_EXECUTE');const c=context(args);actors(c);
  const unlock=lock(c);
  try{const token=read(at(c.txRoot,'executor.lock.json')).token,existing=fs.existsSync(stored(c,'intent'))?read(stored(c,'intent')):null;
    if(existing){c.lease=existing.originals.lease.value;validate(c,existing);progress(c,existing);}
    const {docs,proof}=await inspect(c,existing?.originals,token);
    check(sameHash(hash(args.proofFile),args.proofSha256)&&equal(read(args.proofFile),proof),'HUNT_CLOSE_APPROVED_PROOF_CHANGED');
    const originals=existing?.originals??Object.fromEntries(Object.entries(docs).map(([k,value])=>[k,{value,sha256:hash(metaFile(c,k)),raw_base64:fs.readFileSync(metaFile(c,k)).toString('base64')}]));
    const p=existing??plan(c,originals,proof,now());validate(c,p);
    check(equal(proof,p.receipt.proof),'HUNT_CLOSE_RESUME_EVIDENCE_CHANGED');
    for(let n=progress(c,p);n<steps.length;n++){actors(c,token);check(progress(c,p)===n,'HUNT_CLOSE_CAS_RACE');const r=transitions(c,p)[n];
      if(r.value===null)fs.unlinkSync(r.file);else if(r.before===null)writeNew(r.file,r.value);else atomic(r.file,r.value);await c.afterDurable?.(r.k);}
    verifyHuntAbortTerminal(c.root,c.txRoot,read(metaFile(c,'journal')));
    return {result:'FAILED_CLOSED',transaction_id:c.transactionId,lease:'RELEASED',pending:null,drift:'CLOSED',receipt:reference(c.root,stored(c,'receipt')),product_mutated:false,runtime_restarted:false};
  }finally{unlock();}
}
export function verifyHuntAbortData(root,tx,j,load,hashOf){
  const prefix=relative(root,tx)+'/',p=load(prefix+'failed-closure/intent.json'),c={root,txRoot:tx,transactionId:j.transaction_id,owner:j.owner_task_id,lease:p.originals.lease.value};
  validate(c,p);check(j.native_abort_closure_schema===HUNT_ABORT_CLOSURE&&equal(j,p.targets.journal),'HUNT_CLOSE_TERMINAL_JOURNAL');
  const verified=r=>{check(sameHash(hashOf(r.path),r.sha256),'HUNT_CLOSE_TERMINAL_HASH');return load(r.path);};
  const receipt=verified(j.failed_closure),terminal=verified(j.terminal_receipt),released=load(prefix+'failed-closure/lease-released.json');
  check(equal(receipt,p.receipt)&&equal(terminal,p.terminal)&&equal(released,p.released)&&equal(verified(released.release_intent),p.releaseIntent),'HUNT_CLOSE_TERMINAL_CHANGED');
  const proof=receipt.proof,d=validateCutover(verified(proof.release)),abort=verified(proof.abort_receipt);
  check(d.kind==='NATIVE_SUCCESSOR'&&d.release_id===j.transaction_id&&d.owner_task_id===j.owner_task_id&&
    equal(proof.control_predecessor,d.predecessor.transaction)&&equal(proof.product,d.predecessor.product)&&
    proof.product_predecessor===d.predecessor.product.deploy_id&&sameHash(proof.product_receipt_sha256,d.predecessor.product.receipt_sha256)&&
    j.lease.fencing_generation===d.predecessor.transaction.fence+1&&abort.transaction_state==='ABORTED'&&
    equal(p.originals.journal.value.abort_receipt,proof.abort_receipt),'HUNT_CLOSE_RELEASE_HISTORY');
  for(const r of [...proof.history,...proof.previous_control_history,proof.product_receipt])
    check(sameHash(hashOf(r.path),r.sha256),'HUNT_CLOSE_HISTORY_CHANGED');
  return receipt;
}
export function verifyHuntAbortTerminal(root,tx,j){return verifyHuntAbortData(root,tx,j,p=>read(at(root,p)),p=>hash(at(root,p)));}
export function huntAbortPacketPaths(txRoot,root,r){return ['journal.json','failed-closure/intent.json','failed-closure/native-abort-receipt.json','failed-closure/terminal.json',
  'failed-closure/release-intent.json','failed-closure/lease-released.json'].map(p=>relative(root,at(txRoot,p)))
  .concat(r.proof.abort_receipt.path,r.proof.product_receipt.path,r.proof.history.map(r=>r.path),r.proof.previous_control_history.map(r=>r.path));}
