// G8L-169: one reviewed, failed-before-dispatch transaction. No payload adapter.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {STATE,check,equal,sameHash,hash,read,at,reference,verifyReference,assertRoot,assertFiles,assertRuntime,transactionPath,writeNew} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {closeG95FailedTransaction,noActors,noDispatch,processes,closureProcessIdentity,freshHttp,terminalData,failedClosurePrefix} from './krm-g95-failed-closure.mjs';
import {runtimeAdapter} from './deploy-native-candidate.mjs';
import {writeNewBytes,assertExecutorAllocationGates} from './krm-durable-record.mjs';
import {readWebSqlState} from './krm-web-only-executor.mjs';
import {manifestDigest} from './web-complete-manifest.mjs';
import {canonicalLiveAuthority} from './krm-v2-authority.mjs';
import {GACHA_CLOSED_CONTROL_TRANSACTION} from './krm-release-data.mjs';

export const GACHA_CLOSURE_SCHEMA='g8l169-gacha-predispatch-closure-v1';
export const GACHA_CLOSURE_REF='refs/heads/pin/gacha-predispatch-close';
export const GACHA_CLOSURE_ACTIONS=Object.freeze(['predispatch-precheck','close-predispatch']);
export const GACHA_CLOSURE_DECISION='CONTROL_LOG_65867f73_GACHA_RECOVER_PROMPT';
export const GACHA_CLOSURE_PINS=Object.freeze({
  transaction:GACHA_CLOSED_CONTROL_TRANSACTION,owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  leaseId:'4ae56880-ce65-4d9e-acc9-e787bc0eec66',fence:42,priorPid:35788,
  tooling:'cd9e3b88679e9c3fbb3d251a2f531c0ef0335c11',ui:'cd9e3b88679e9c3fbb3d251a2f531c0ef0335c11',
  fingerprint:'ED4F195E7C6DED989AB53AB50C1D6D8A483173E420C3C98C568C12F857CBAFD6',
  digest:'8D90141B5A935E78DCAAD212DBB558B07DD7BAB1C385301D54A83B25A6C7DDBE',
  authority:'a33b9c11b0fd5c6ef054c9aca7d40c61b53d1cfe',authorityHash:'0846d023ccca0bca2a41fb0eed9b653996211977e13861636333a97262007879',
  admission:'87A560576CD6722C6F8C95E423BC38FBF92BFCB82C0B3EEF11B637AC0548DF2D',
  journal:'EF4247068DE9AE5AA81FF235D1DB7AB7F0BD5126CF3B6CECB0C2A9F8282EFA20',
  manifest:'F36E642402DCFD19C404C3B627EE51222930FDD4F3157B7BD99C7E6D47EC028B',
  plan:'A8ECEEAB4CC50FD11C7F936DBB6E2CCCEEFEEAB64F2E47B1D5C9427E71A5CDC0',
  attempt:'8E41CBA7F7EED6D2C7B12A72AC4D5DC513B33211A2A67EF95B8C608584471D72',
  intent:'184AC0B21044FAB55D3850C9E0825EBB6F35B0A8C609C2F31860E5EA43599D6E',
  state:'283605A7AA9562799A04A674231378B2FA2919AFD1BEAB528F858709A99755CA',
  lease:'1D85ACC9AC7A2607BC0E2B167078CC49D2E5765EF427D5F644FD5F5790D09FE8',
  pending:'F38FCC285A684F694F9965A2B6CB3C0C4B4754A064B1A5C5228D938EF48AA9D3',
  product:'PC10_G8L162_HP60_NATIVE_FORWARD_20261012',productFence:41,
  productReceipt:'8FC0EB3F09AAAB642B527853ACAB1FCC4F4E8609769F452290C0AADCE9FDA781',
  currentWeb:'74290a56ce7015c9b951f713f326bd6625ef9e22',native:'208b9d6a707b12015e4f155e7a628b782a25b94b',
  dashboardPid:37376,databasePid:9348,dashboardCreated:'/Date(1791783414845)/',databaseCreated:'/Date(1791518548656)/',
  failure:Object.freeze({path:'C:/Users/Administrator/.codex/worktrees/gb-gacha28-run/v2-apply.stdout.json',sha256:'b40824600bd83a3e7f042d70cbdfa09581932652a69b2389bb9fbc6be576d452'})
});
const digest=b=>createHash('sha256').update(b).digest('hex');
const hex=(s,n)=>typeof s==='string'&&new RegExp('^[a-f0-9]{'+n+'}$','i').test(s);
const anchors=p=>Object.fromEntries(['admission','journal','manifest','plan','attempt','intent','state','lease','pending'].map(k=>[k,p[k]]));
const tuple=p=>({transaction_id:p.transaction,owner_task_id:p.owner,lease_id:p.leaseId,fencing_generation:p.fence});
export function gachaClosureContinuation({sha,fingerprint,diff_sha256}){
  const p=GACHA_CLOSURE_PINS;
  return {schema_version:GACHA_CLOSURE_SCHEMA,status:'ACTIVE',allowed_actions:[...GACHA_CLOSURE_ACTIONS],decision:GACHA_CLOSURE_DECISION,
    producer:{sha:p.tooling,fingerprint:p.fingerprint,authority_sha:p.authority,authority_sha256:p.authorityHash},
    tuple:tuple(p),anchors:anchors(p),verifier:{sha,fingerprint,ref:GACHA_CLOSURE_REF},diff_sha256};
}
export function validateGachaClosureAuthority(d,a,f,action){
  const p=GACHA_CLOSURE_PINS,x=a.release_admissions?.[p.transaction]?.recovery_continuation;
  check(GACHA_CLOSURE_ACTIONS.includes(action)&&x?.status==='ACTIVE','GACHA_CLOSURE_ACTION');
  check(d.release_id===p.transaction&&d.owner_task_id===p.owner&&d.kind==='WEB_PRIVATE_ADD'&&sameHash(d.digest,p.digest)&&
    d.cutover.executor_exact_sha===p.tooling&&d.sources.web.sha===p.ui&&sameHash(d.executor.sha256,p.fingerprint),'GACHA_CLOSURE_PRODUCER');
  check(hex(x.verifier?.sha,40)&&hex(x.verifier?.fingerprint,64)&&hex(x.diff_sha256,64)&&
    equal(x,gachaClosureContinuation({...x.verifier,diff_sha256:x.diff_sha256})),'GACHA_CLOSURE_CONTRACT');
  check(typeof f.gacha_original_authority_bytes==='string'&&sameHash(digest(f.gacha_original_authority_bytes),p.authorityHash),'GACHA_CLOSURE_ORIGINAL_AUTHORITY');
  const old=JSON.parse(f.gacha_original_authority_bytes),retained=structuredClone(a);delete retained.release_admissions[p.transaction].recovery_continuation;
  check(equal(old,retained)&&a.schema_version==='canonical-deployment-authority-v2'&&a.status==='ACTIVE'&&
    f.repository===a.repository&&f.repository==='https://github.com/amadiz1988-boop/terminal-arpg.git','GACHA_CLOSURE_CANONICAL_DRIFT');
  check(f.clean===true&&f.head===x.verifier.sha&&f.gacha_verifier_remote_sha===f.head&&f.head_published===true&&
    sameHash(f.fingerprint,x.verifier.fingerprint)&&sameHash(f.gacha_diff_sha256,x.diff_sha256),'GACHA_CLOSURE_VERIFIER');
  return {executor_schema:d.executor.schema_version,executor_sha:f.head,release_manifest_schema:d.schema_version,release_manifest_digest:d.digest,gacha_recovery:x};
}
function context(args){
  check(args.transactionId===GACHA_CLOSURE_PINS.transaction&&args.owner===GACHA_CLOSURE_PINS.owner,'GACHA_CLOSURE_EXACT_TRANSACTION');
  check((!args.pins&&!args.adapter&&!args.afterDurable)||args.testMode===true,'GACHA_CLOSURE_TEST_ONLY');
  const root=assertRoot(args.root,args.testMode===true),pins=args.testMode?{...GACHA_CLOSURE_PINS,...args.pins}:GACHA_CLOSURE_PINS;
  check(pins.transaction===GACHA_CLOSURE_PINS.transaction&&pins.owner===args.owner&&pins.fence===42&&pins.leaseId===GACHA_CLOSURE_PINS.leaseId,'GACHA_CLOSURE_TUPLE_CHANGED');
  return {...args,root,pins,txRoot:transactionPath(root,pins.transaction),schema:GACHA_CLOSURE_SCHEMA,decision:GACHA_CLOSURE_DECISION,reason:'GACHA_FAILED_PREDISPATCH_VERIFIED'};
}
function publication(c){
  if(c.testMode)return {test_mode:true};
  const identity=canonicalLiveAuthority(c.releaseData,{recoveryAction:c.action});
  check(identity.gacha_recovery?.schema_version===GACHA_CLOSURE_SCHEMA,'GACHA_CLOSURE_ADMISSION_REQUIRED');return identity;
}
const meta={journal:'journal.json',get state(){return STATE;},get lease(){return KRM_LEASE;},get pending(){return KRM_PENDING;}};
function documents(c,originals){return Object.fromEntries(Object.keys(meta).map(k=>{
  const f=k==='journal'?at(c.txRoot,meta[k]):at(c.root,meta[k]);
  if(originals)return [k,originals[k].value];
  check(sameHash(hash(f),c.pins[k]),'GACHA_CLOSURE_HASH_CHANGED:'+k);return [k,read(f)];
}));}
export function writeGachaObservationFailure(file,c,a,observation,error){
  const identity=rows=>({count:rows?.length??null,pids:rows?.map(p=>p.ProcessId)??null,creation_dates:rows?.map(p=>p.CreationDate??null)??null});
  const expected={actors:[],openkore:[],dashboard:[{ProcessId:c.pins.dashboardPid,CreationDate:c.pins.dashboardCreated}],
    mariadb:[{ProcessId:c.pins.databasePid,CreationDate:c.pins.databaseCreated}]};
  const comparisons=Object.fromEntries(Object.entries(expected).map(([role,rows])=>[role,{
    expected:identity(rows),actual:identity(observation.processes?.[role])
  }]));
  const redacted=observation.processes&&{...observation.processes};
  if(redacted)for(const role of ['all',...Object.keys(expected)])if(Array.isArray(redacted[role]))redacted[role]=redacted[role].map(row=>({
    ...row,CommandLine:row.CommandLine==null?null:'[REDACTED]',
    command_scripts:String(row.CommandLine??'').match(/(?:krm-release-executor\.mjs|native-runtime-adapter\.ps1|ro-stack-launcher\.ps1|deploy-native-candidate\.mjs|deploy-dashboard-manifest\.ps1|dashboard-service\.ps1|dashboard\.mjs)/gi)??[]
  }));
  writeNew(file,{schema_version:'g8l171-gacha-observed-failure-v1',...tuple(c.pins),action:c.action,
    measured_at:new Date().toISOString(),executor_pid:process.pid,error:{message:error.message,stack:error.stack},
    executor_lock_present:fs.existsSync(at(c.txRoot,'executor.lock.json')),comparisons,
    expected_native_identity:a.native_identity,observation:{...observation,...(redacted?{processes:redacted}:{})}});
  return file;
}
async function observed(c,a){
  const observation={},sample=()=>c.testMode?c.adapter.processes():processes({diagnostics:true});
  try{
    const s=observation.runtime=c.testMode?await c.adapter.snapshot():await runtimeAdapter(c.root,c.pins.owner,'READ_ONLY_GACHA_CLOSURE')('snapshot');assertRuntime(s);
    const native=observation.native=Object.fromEntries(['login','char','map'].map(n=>{const p=s.processes[n];return[n,{pid:p.pid,started_at:p.started_at,executable_path:path.resolve(p.executable_path),sha256:hash(p.executable_path)}];}));
    check(equal(native,a.native_identity)&&s.lifecycle_lock_present===false&&s.launcher_pids.length===0,'GACHA_CLOSURE_NATIVE_DRIFT');
    observation.sql=await readWebSqlState(c,a.baseline);
    const p=observation.processes=sample();
    check(p.actors.length===0&&p.openkore.length===0&&p.dashboard.length===1&&p.mariadb.length===1&&
      p.dashboard[0].ProcessId===c.pins.dashboardPid&&p.mariadb[0].ProcessId===c.pins.databasePid&&
      p.dashboard[0].CreationDate===c.pins.dashboardCreated&&p.mariadb[0].CreationDate===c.pins.databaseCreated,'GACHA_CLOSURE_RUNTIME_DRIFT');
    const web=observation.web=c.testMode?[await c.adapter.web()]:await Promise.all(['/api/health','/api/internal/probe'].map(freshHttp));
    check(web.every(x=>x.ok===true),'GACHA_CLOSURE_HEALTH_FAILED');return {...observation,processes:closureProcessIdentity(p)};
  }catch(error){
    if(!(error instanceof Error))error=new Error(String(error));
    // Preserve the rejected sample; only failures before sampling need a fresh audit.
    if(!observation.processes)try{observation.processes=sample();}catch(auditError){observation.process_audit_error=auditError?.message??String(auditError);}
    const file=at(c.root,'.local/ro-stack/krm-closure-diagnostics/'+c.pins.transaction+'/'+Date.now()+'-'+process.pid+'-'+randomUUID()+'.json');
    try{writeGachaObservationFailure(file,c,a,observation,error);error.message+='; evidence='+file;}
    catch(writeError){error.message+='; evidence_write_failed='+file+':'+(writeError?.code??writeError?.message??String(writeError));}
    throw error;
  }
}
async function inspect(c,token=null,originals=null){
  noActors(c,token);noDispatch(c);
  const docs=documents(c,originals),{journal:j,lease:l,pending:pd,state:s}=docs;
  for(const [n,key]of [['web-only-plan.json','plan'],['admission.json','admission'],['manifest.json','manifest']])check(sameHash(hash(at(c.txRoot,n)),c.pins[key]),'GACHA_CLOSURE_HASH_CHANGED:'+key);
  const p=read(at(c.txRoot,'web-only-plan.json')),a=read(at(c.txRoot,'admission.json')),m=read(at(c.txRoot,'manifest.json'));
  check(j.schema_version==='krm-release-data-v2'&&j.status==='READY'&&j.revision===1&&equal(j.stages,{})&&
    j.transaction_id===c.pins.transaction&&j.owner_task_id===c.pins.owner&&equal(j.lease,l)&&equal(p.lease,l)&&equal(pd,{...l,status:'READY'})&&
    equal(tuple(c.pins),{transaction_id:l.transaction_id,owner_task_id:l.owner_task_id,lease_id:l.lease_id,fencing_generation:l.fencing_generation})&&l.status==='ACTIVE','GACHA_CLOSURE_CONTINUITY');
  check(s.production_drift==='OPEN'&&s.drift_reason==='KRM_WEB_ONLY_PENDING'&&s.deployment_lease==='ACTIVE'&&s.pending_krm_transaction===c.pins.transaction&&
    s.fencing_generation===42&&s.current_web_git_sha===c.pins.currentWeb&&s.current_native_git_sha===c.pins.native&&s.current_deploy_id===c.pins.product&&
    a.baseline.current_fence===41&&a.baseline.product.transaction_id===c.pins.product&&sameHash(a.baseline.product.final_receipt.sha256,c.pins.productReceipt),'GACHA_CLOSURE_STATE_DRIFT');
  check(a.eligible===true&&a.transaction_id===c.pins.transaction&&a.owner_task_id===c.pins.owner&&a.source.tooling.sha===c.pins.tooling&&a.source.source.sha===c.pins.ui&&
    sameHash(p.admission.sha256,c.pins.admission)&&sameHash(p.manifest.sha256,c.pins.manifest)&&sameHash(a.manifest.sha256,c.pins.manifest)&&
    m.file_count===m.files.length&&m.manifest_digest===manifestDigest(m)&&sameHash(m.manifest_digest,a.manifest_digest),'GACHA_CLOSURE_AUTHORITY_CHANGED');
  assertFiles(c.root,m.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256})));
  assertFiles(c.root,[...a.baseline.native,...a.baseline.config,...a.baseline.absent]);verifyReference(c.root,a.baseline.product.final_receipt);
  check(sameHash(hash(c.pins.failure.path),c.pins.failure.sha256)&&read(c.pins.failure.path).result==='STOP_RECOVER','GACHA_CLOSURE_FAILURE_CHANGED');
  const health=await observed(c,a),tooling=publication(c);
  return {docs,proof:{schema_version:c.schema,...tuple(c.pins),original_tooling_sha:c.pins.tooling,admission_sha256:c.pins.admission,
    result:'PASS',pc_decision:c.decision,original_failure:{...c.pins.failure,raw_base64:fs.readFileSync(c.pins.failure.path).toString('base64')},
    product_predecessor:c.pins.product,product_receipt_sha256:c.pins.productReceipt,plan_sha256:c.pins.plan,manifest_sha256:c.pins.manifest,
    anchors:anchors(c.pins),health,tooling,product_mutated:false,runtime_restarted:false}};
}
export async function precheckGachaPredispatch(args){
  const c=context(args);
  if(fs.existsSync(at(c.txRoot,'failed-closure/lease-released.json')))return alreadyClosed(c);
  checkGachaClosureLock(c);
  const originals=fs.existsSync(at(c.txRoot,'failed-closure/intent.json'))?failedClosurePrefix(c).intent.originals:null;
  return (await inspect(c,null,originals)).proof;
}
function alreadyClosed(c){
  const packet=gachaClosurePacket(c.root,c.pins.transaction,c.testMode?{testMode:true,pins:c.pins}:{});
  verifyGachaClosurePacket(packet,r=>read(at(c.root,r.path)),c.testMode?{testMode:true,gachaPins:c.pins}:{});
  return {result:'ALREADY_FAILED_CLOSED',message:'already closed',transaction_id:c.pins.transaction,lease:'RELEASED',pending:null,packet};
}
export function checkGachaClosureLock(c,{allocationGate=null}={}){
  assertExecutorAllocationGates(c.txRoot,allocationGate);
  const file=at(c.txRoot,'executor.lock.json');if(!fs.existsSync(file))return null;
  const raw=fs.readFileSync(file),claim=JSON.parse(raw.toString('utf8'));
  check(claim.transaction_id===c.pins.transaction&&Number.isSafeInteger(claim.pid)&&claim.pid>0&&
    /^[a-f0-9-]{36}$/i.test(claim.token??'')&&Number.isFinite(Date.parse(claim.started_at)),'KRM_EXECUTOR_BUSY');
  try{process.kill(claim.pid,0);throw Error('KRM_EXECUTOR_BUSY');}catch(error){if(error.code!=='ESRCH')throw error;}
  check(fs.existsSync(at(c.txRoot,'failed-closure/intent.json')),'KRM_EXECUTOR_BUSY');
  const {intent}=failedClosurePrefix(c);
  check(Date.parse(claim.started_at)>Date.parse(intent.created_at),'KRM_EXECUTOR_BUSY');
  return {file,raw,claim};
}
export async function closeGachaPredispatch(args,{lock}={}){
  const c=context(args);check(args.execute===true,'G95_CLOSURE_EXECUTE_REQUIRED');
  if(fs.existsSync(at(c.txRoot,'failed-closure/lease-released.json')))return alreadyClosed(c);
  checkGachaClosureLock(c);publication(c);
  check(path.isAbsolute(args.proofFile||'')&&sameHash(hash(args.proofFile),args.proofSha256),'GACHA_CLOSURE_PRECHECK_PROOF_REQUIRED');
  const proof=read(args.proofFile);check(proof.result==='PASS'&&proof.schema_version===c.schema&&equal(proof.anchors,anchors(c.pins))&&
    proof.transaction_id===c.pins.transaction&&proof.owner_task_id===c.pins.owner&&proof.product_mutated===false&&proof.runtime_restarted===false,'GACHA_CLOSURE_PRECHECK_PROOF_CHANGED');
  return closeG95FailedTransaction(args,{lock:ctx=>lock(ctx,{reclaimStale:false,beforeClaim:({allocationGate})=>{
    const stale=checkGachaClosureLock(c,{allocationGate});
    if(stale){
      writeNewBytes(at(c.txRoot,'abandoned-lock-'+randomUUID()+'.json'),stale.raw);
      check(fs.readFileSync(stale.file).equals(stale.raw),'GACHA_CLOSURE_LOCK_CHANGED');
      checkGachaClosureLock(c,{allocationGate});fs.unlinkSync(stale.file);
    }
  }}),closureContext:context,inspectClosure:inspect,publicationClosure:publication,verifyTerminal:verifyGachaClosureTerminal});
}
export function verifyGachaClosureData(root,txRoot,j,load,hashOf,{testMode=false,pins=GACHA_CLOSURE_PINS}={}){
  check(testMode||pins===GACHA_CLOSURE_PINS,'GACHA_CLOSURE_TEST_ONLY');
  const c={root,txRoot,pins,schema:GACHA_CLOSURE_SCHEMA,decision:GACHA_CLOSURE_DECISION,reason:'GACHA_FAILED_PREDISPATCH_VERIFIED'},r=terminalData(c,j,load,hashOf);
  check(j.predispatch_closure_schema===c.schema&&j.status==='FAILED_CLOSED'&&j.revision===2&&r.result==='FAILED_NOT_APPLIED'&&
    r.product_predecessor===pins.product&&sameHash(r.proof.product_receipt_sha256,pins.productReceipt)&&equal(r.proof.anchors,anchors(pins))&&
    r.product_mutated===false&&r.runtime_restarted===false&&r.retry_original_forbidden===true,'GACHA_CLOSURE_TERMINAL_CHANGED');
  return {...r,consumed_fence_count:1};
}
export function verifyGachaClosureTerminal(root,txRoot,j,options={}){
  if(options.testMode)assertRoot(root,true);
  return verifyGachaClosureData(root,txRoot,j,p=>read(at(root,p)),p=>hash(at(root,p)),options);
}
const packetNames=['journal.json','web-only-plan.json','admission.json','manifest.json','web.intent.json','web.attempt.json',
  'failed-closure/intent.json','failed-closure/receipt.json','failed-closure/terminal.json','failed-closure/release-intent.json','failed-closure/lease-released.json'];
export function gachaClosurePacket(root,txId,options={}){
  const tx=transactionPath(root,txId);verifyGachaClosureTerminal(root,tx,read(at(tx,'journal.json')),options);
  return packetNames.map(n=>reference(root,at(tx,n)));
}
export function verifyGachaClosurePacket(packet,load,options={}){
  const pins=options.testMode?{...GACHA_CLOSURE_PINS,...options.gachaPins}:GACHA_CLOSURE_PINS,prefix='.local/ro-stack/krm-transactions/'+pins.transaction+'/';
  const map=new Map(packet.map(r=>[r.original_path??r.path,r]));
  check(map.size===packet.length&&equal([...map.keys()].sort(),packetNames.map(n=>prefix+n).sort()),'GACHA_CLOSURE_PACKET_SCOPE');
  const get=p=>{const r=map.get(p);check(r,'GACHA_CLOSURE_PACKET_MISSING');return r;},root=path.parse(fileURLToPath(import.meta.url)).root;
  return verifyGachaClosureData(root,transactionPath(root,pins.transaction),load(get(prefix+'journal.json')),p=>load(get(p)),p=>get(p).sha256,{testMode:options.testMode===true,pins});
}
