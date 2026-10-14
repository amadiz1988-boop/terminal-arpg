// One PC-authorized pre-dispatch closure. No payload or lifecycle adapter.
import fs from 'node:fs';
import {executorAllocationPid} from './krm-durable-record.mjs';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {STATE,check,equal,sameHash,hash,read,at,now,writeNew,atomic,reference,
  assertRoot,assertFiles,assertRuntime,assertNoLiveTransaction,transactionPath,verifyReference} from './krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {verifyS16FailedClosureTerminal,verifyS16FailedClosurePacket,s16FailedClosurePacket} from './krm-successor16-failed-closure.mjs';
import {runtimeAdapter} from './deploy-native-candidate.mjs';
import {inspectKrmAppliedSql} from './krm-authority-adapter.mjs';
import {verifyAbortSqlState} from './krm-abort.mjs';
import {git,manifestDigest} from './web-complete-manifest.mjs';
import {fixedExecutorIdentity} from './krm-release-data.mjs';
import {POST_SCHEMA,POST_PINS,postapplyPins,verifyPostapplyTerminal,verifyPostapplyData} from './krm-g95-postapply-closure.mjs';
import {HUNT_ABORT_CLOSURE,verifyHuntAbortTerminal,verifyHuntAbortData,huntAbortPacketPaths} from './krm-hunt-abort-closure.mjs';
import {G106_RECOVERY,HUNT_RECOVERY,G114_RECOVERY,G114_F34_RECOVERY} from './krm-v2-authority.mjs'; import {G145_CLOSURE} from './krm-g145-failed-closure.mjs';
import {GACHA_CLOSURE_SCHEMA,GACHA_CLOSURE_PINS,verifyGachaClosureTerminal,gachaClosurePacket,verifyGachaClosurePacket} from './krm-gacha-predispatch-closure.mjs';

export const G95_CLOSURE_SCHEMA='krm-g95-predispatch-closure-v1';
export const G95_CLOSURE_REF='refs/heads/codex/g8l95-failed-closure-health-v1';
export const G95_CLOSURE_PC='59da4927-bd70-406f-a4f9-5e6cbf3f5af5';
const toolingRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const evidenceRoot='C:/Users/Administrator/.codex/artifacts/g8l95-deploy-pcack-20261001-01';
const livePins={transaction:'G95_GLASS_20260930T161414Z_39bb4b80',owner:'01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4',
  leaseId:'078fda75-2148-4f2d-9305-2d495aecc322',fence:14,priorPid:22564,
  tooling:'4827769a1244580439ee8cba22adf0c3efe3766c',ui:'10374a3ad4812ff4372c0df60bfe19fdb1c45c33',
  journal:'5083e48c090a86c1282af9a467377d428a7992aa5a8299406e7cbfe4fb83c3c3',
  plan:'96855a64d7c771e6bf7917f8d2f163dcf77095268a7670fb21358666b667581e',
  lease:'2f575ade065805470d03b1e4335dacfce1e00b3726d5fab197f0777c925d5454',
  pending:'7f45398c1e35eca51aa012b6aa50081041442a0b0b6a09c1d7536cec182338b6',
  state:'9b0875cd93dca0f10801ec3d773c6f954919228f50a9d78daa98f471bfbb98f8',
  admission:'9FD76E92C57CF54291287079A11D3B0F1296094FB0E59A5076003472D98DEF69'};
// Raw byte pins bind existing authority; no operator-supplied Production pins.
livePins.manifest='BD2B502F521DB67F6C886C68BDEBF068FF151894D80CE2AE615973376B627D54';
livePins.failure={path:evidenceRoot+'/apply-result.json',sha256:'8e3d5fcd601eb15b74da80d5f6db9da452878979fdfa4065e8e5b33e15678605'};
livePins.health={path:evidenceRoot+'/health-before.json',sha256:'7343d9c7f06afdba41ae357cc0732a8483b10e8ec2eb0b492d5f54c329ee0f11'};
const meta={journal:'journal.json',get state(){return STATE;},get lease(){return KRM_LEASE;},get pending(){return KRM_PENDING;}};
const serial=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
const digest=b=>createHash('sha256').update(b).digest('hex');
const stored=(c,n)=>at(c.txRoot,'failed-closure/'+n+'.json');
const file=(c,k)=>k==='journal'?at(c.txRoot,meta[k]):at(c.root,meta[k]);
const binding=c=>({transaction_id:c.pins.transaction,owner_task_id:c.pins.owner,lease_id:c.pins.leaseId,
  fencing_generation:c.pins.fence,original_tooling_sha:c.pins.tooling,admission_sha256:c.pins.admission});
const bound=(c,v)=>Object.entries(binding(c)).every(([k,x])=>v?.[k]===x);
const pinned=(f,h)=>{check(sameHash(hash(f),h),'G95_CLOSURE_HASH_CHANGED:'+f);return read(f);};
function context(args){
  check(!args.pins||args.testMode===true,'G95_CLOSURE_PINS_TEST_ONLY');
  check(!args.adapter||args.testMode===true,'G95_CLOSURE_ADAPTER_TEST_ONLY');
  check(!args.afterDurable||args.testMode===true,'G95_CLOSURE_FAULT_TEST_ONLY');
  const root=assertRoot(args.root,args.testMode===true),pins=args.testMode?args.pins:livePins;
  check(pins&&args.owner===pins.owner&&args.transactionId===pins.transaction,'G95_CLOSURE_NOT_AUTHORIZED');
  return {...args,root,pins,txRoot:transactionPath(root,pins.transaction)};
}
function dead(pid){check(Number.isSafeInteger(pid)&&pid>0,'G95_CLOSURE_PID_UNKNOWN');
  try{process.kill(pid,0);return false;}catch(e){if(e.code==='ESRCH')return true;throw e;}}
function powershell(script){const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
  {encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
  check(r.status===0,'G95_CLOSURE_PROCESS_AUDIT_UNKNOWN');return JSON.parse(r.stdout.replace(/^\uFEFF/,''));}
export function closureProcessIdentity(p){
  const roles={actors:['ProcessId'],openkore:['ProcessId'],dashboard:['ProcessId','ExecutablePath','CreationDate'],mariadb:['ProcessId','ExecutablePath','CreationDate']};
  return Object.fromEntries(Object.entries(roles).map(([role,fields])=>[role,p[role].map(row=>Object.fromEntries(fields.map(k=>[k,row[k]])))]));
}
function processes({diagnostics=false}={}){const result=powershell("$all=@(Get-CimInstance Win32_Process); $exclude=@($PID,"+process.pid+"); $parent=$PID; for($i=0;$i -lt 20;$i++){ $row=$all | Where-Object ProcessId -eq $parent | Select-Object -First 1; if(!$row -or !$row.ParentProcessId){break}; $parent=[int]$row.ParentProcessId; $exclude+=$parent }; "+
  "$actors=@($all | Where-Object { $_.ProcessId -notin $exclude -and $_.Name -match '^(node|powershell|pwsh|cmd)\\.exe$' -and $_.CommandLine -match '(krm-release-executor\\.mjs|native-runtime-adapter\\.ps1|ro-stack-launcher\\.ps1|deploy-native-candidate\\.mjs|deploy-dashboard-manifest\\.ps1|dashboard-service\\.ps1)' }); "+
  "$fields=@('ProcessId','ParentProcessId','Name','ExecutablePath','CreationDate','CommandLine'); "+
  "$d=@($all | Where-Object {$_.Name -eq 'node.exe' -and $_.CommandLine -match 'dashboard\\.mjs'}); $m=@($all | Where-Object {$_.Name -match '^(mariadbd|mysqld)\\.exe$'}); $k=@($all | Where-Object {$_.Name -match '^(openkore|wxstart|start)\\.exe$' -or ($_.Name -match 'perl' -and $_.CommandLine -match 'openkore')}); @{all=@($all | Select-Object $fields);sampling=@{collector_pid=$PID;executor_pid="+process.pid+";excluded_pids=@($exclude)};actors=@($actors | Select-Object $fields);dashboard=@($d | Select-Object $fields);mariadb=@($m | Select-Object $fields);openkore=@($k | Select-Object $fields)} | ConvertTo-Json -Depth 5 -Compress");
  return diagnostics?result:closureProcessIdentity(result);
}
function noActors(c,token=null){
  assertNoLiveTransaction(c.root,c.pins.transaction,c.testMode?{testMode:true,pins:c.adapter.closurePins}:{});
  for(const rel of ['native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock',
    'first-github-first-promotion.pending.json','post-debt-successor.pending.json','rathena/native-lifecycle.lock.json'])
    check(!fs.existsSync(at(c.root,'.local/ro-stack/'+rel)),'G95_CLOSURE_COMPETING_ACTOR');
  const lf=at(c.txRoot,'executor.lock.json');
  if(token){const l=read(lf);check(l.token===token&&l.pid===process.pid&&l.transaction_id===c.pins.transaction,'G95_CLOSURE_LOCK_CHANGED');}
  else if(fs.existsSync(lf)){const l=read(lf);check(l.transaction_id===c.pins.transaction&&dead(l.pid),'G95_CLOSURE_EXECUTOR_LOCK_PRESENT');}
  if(!c.testMode){check(dead(c.pins.priorPid),'G95_CLOSURE_ORIGINAL_EXECUTOR_LIVE');check(processes().actors.length===0,'G95_CLOSURE_COMPETING_PROCESS');}
}
function noDispatch(c){
  // Closed list: any future/unknown evidence is a hard stop, never inferred safe.
  const allowed=new Set(['admission.json','manifest.json','web-only-plan.json','journal.json','executor.lock.json','failed-closure']);
  if(c.schema){allowed.add('web.intent.json');allowed.add('web.attempt.json');
    const intent=pinned(at(c.txRoot,'web.intent.json'),c.pins.intent),attempt=pinned(at(c.txRoot,'web.attempt.json'),c.pins.attempt);
    check(intent.transaction_id===c.pins.transaction&&attempt.transaction_id===c.pins.transaction&&dead(attempt.executor_pid)&&
      !fs.existsSync(at(c.root,intent.run_root))&&!fs.existsSync(at(c.root,intent.receipt_path)),'GACHA_CLOSURE_DISPATCH_PRESENT');
    const dir=at(c.txRoot,'failed-closure');check(!fs.existsSync(dir)||fs.readdirSync(dir).every(n=>['intent.json','receipt.json','terminal.json','release-intent.json','lease-released.json'].includes(n)&&fs.lstatSync(at(dir,n)).isFile()),'GACHA_CLOSURE_UNEXPECTED_TX_EVIDENCE');}
  check(fs.readdirSync(c.txRoot).every(n=>allowed.has(n)||(executorAllocationPid(n)&&dead(executorAllocationPid(n))&&
    fs.lstatSync(at(c.txRoot,n)).isDirectory()&&!fs.lstatSync(at(c.txRoot,n)).isSymbolicLink()&&fs.readdirSync(at(c.txRoot,n)).length===0)||(/^abandoned-lock-[a-f0-9-]{36}\.json$/.test(n)&&
    read(at(c.txRoot,n)).transaction_id===c.pins.transaction&&dead(read(at(c.txRoot,n)).pid))),'G95_CLOSURE_UNEXPECTED_TX_EVIDENCE');
  const dir=at(c.root,'.local/ro-stack/dashboard/deploy-receipts');
  for(const n of fs.existsSync(dir)?fs.readdirSync(dir):[]){
    if(!/^manifest-[a-f0-9]{32}$/.test(n))continue;
    const f=at(dir,n+'/deploy-receipt.json');if(!fs.existsSync(f))continue;const r=read(f);
    check(r.transaction_id!==c.pins.transaction&&r.lease_id!==c.pins.leaseId&&
      !sameHash(r.manifest_sha256||'',c.pins.manifest),'G95_CLOSURE_DEPLOY_RECEIPT_PRESENT');
  }
}
function freshHttp(route){return new Promise((resolve,reject)=>{const q=http.get({host:'127.0.0.1',port:8788,path:route,agent:false,timeout:10000},r=>{
  let s='';r.setEncoding('utf8');r.on('data',b=>{s+=b;if(s.length>1024*1024)q.destroy(Error('G95_CLOSURE_HEALTH_TOO_LARGE'));});
  r.on('end',()=>{try{check(r.statusCode===200&&JSON.parse(s).ok===true,'G95_CLOSURE_WEB_UNHEALTHY');resolve({route,status:r.statusCode,ok:true});}catch(e){reject(e);}});
  });q.on('timeout',()=>q.destroy(Error('G95_CLOSURE_HEALTH_TIMEOUT')));q.on('error',reject);});}
async function observed(c,a){
  return observeG95Closure(c,a,c.testMode?c.adapter:{snapshot:()=>runtimeAdapter(c.root,c.pins.owner,'READ_ONLY_G95_CLOSURE')('snapshot'),
    sql:()=>inspectKrmAppliedSql(c.root),processes,web:()=>Promise.all(['/api/health','/api/internal/probe'].map(freshHttp))});
}
// Read-only production observer; transports supply observations, never authority.
export async function observeG95Closure(c,a,transport){
  const s=await transport.snapshot();assertRuntime(s);
  check(s.lifecycle_lock_present===false&&s.launcher_pids?.length===0,'G95_CLOSURE_LIFECYCLE_ACTIVE');
  const native=Object.fromEntries(['login','char','map'].map(n=>{const p=s.processes[n];return[n,{pid:p.pid,started_at:p.started_at,
    executable_path:path.resolve(p.executable_path),sha256:hash(p.executable_path)}];}));
  check(equal(native,a.native_identity),'G95_CLOSURE_NATIVE_IDENTITY_DRIFT');
  const sql=await transport.sql();
  verifyAbortSqlState({product:{sql:a.baseline.sql},testMode:c.testMode},sql,'G95_CLOSURE_SQL_DRIFT');
  const p=closureProcessIdentity(transport.processes()),h=pinned(c.pins.health.path,c.pins.health.sha256);
  check(p.actors.length===0&&p.dashboard.length===1&&p.mariadb.length===1&&p.openkore.length===0&&
    equal(p.dashboard,h.processes.dashboard)&&equal(p.mariadb,h.processes.mariadb),'G95_CLOSURE_RUNTIME_IDENTITY_DRIFT');
  const result=await transport.web(),web=Array.isArray(result)?result:[result];
  check(web.every(r=>r.ok===true),'G95_CLOSURE_WEB_UNHEALTHY');return {runtime:s,native,sql,processes:p,web};
}
function publication(c){
  if(c.testMode)return {sha:'isolated',ref:'isolated'};
  const proof=pinned(c.proofFile,c.proofSha256),sha=git(toolingRoot,'rev-parse','HEAD');
  check(proof.schema_version==='g95-closure-publication-v1'&&proof.sha===sha&&proof.ref===G95_CLOSURE_REF&&
    proof.pc_decision===G95_CLOSURE_PC&&proof.pass===true&&sameHash(proof.executor_fingerprint,fixedExecutorIdentity(toolingRoot).sha256)&&Array.isArray(proof.tests)&&proof.tests.length>0&&
    proof.tests.every(r=>{const s=fs.readFileSync(r.path,'utf8');return sameHash(hash(r.path),r.sha256)&&
      Number(s.match(/^# tests (\d+)\r?$/m)?.[1])>0&&s.match(/^# tests (\d+)\r?$/m)?.[1]===s.match(/^# pass (\d+)\r?$/m)?.[1]&&/^# fail 0\r?$/m.test(s);}),
    'G95_CLOSURE_TEST_PROOF_INVALID');
  check(git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')===''&&
    git(toolingRoot,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git','G95_CLOSURE_TOOLING_DIRTY');
  const r=spawnSync('git',['ls-remote','--exit-code','origin',G95_CLOSURE_REF],{cwd:toolingRoot,encoding:'utf8',windowsHide:true,timeout:30000});
  check(r.status===0&&r.stdout.trim().split(/\s+/)[0]===sha,'G95_CLOSURE_TOOLING_UNPUBLISHED');
  return {sha,ref:G95_CLOSURE_REF,proof:{path:c.proofFile,sha256:c.proofSha256}};
}
async function inspect(c,token=null,originals=null){
  noActors(c,token);noDispatch(c);
  const docs=Object.fromEntries(Object.keys(meta).map(k=>[k,originals?originals[k].value:pinned(file(c,k),c.pins[k])]));
  const p=pinned(at(c.txRoot,'web-only-plan.json'),c.pins.plan),a=pinned(at(c.txRoot,'admission.json'),c.pins.admission),m=pinned(at(c.txRoot,'manifest.json'),c.pins.manifest);
  const {journal:j,lease:l,pending:pd,state:s}=docs;
  check(j.schema_version==='krm-web-only-g95-v1'&&j.status==='READY'&&j.revision===1&&equal(j.stages,{})&&
    j.owner_task_id===c.pins.owner&&j.transaction_id===c.pins.transaction&&equal(j.lease,l)&&equal(p.lease,l)&&
    l.lease_id===c.pins.leaseId&&l.owner_task_id===c.pins.owner&&l.transaction_id===c.pins.transaction&&l.status==='ACTIVE'&&
    l.fencing_generation===c.pins.fence&&equal(pd,{...l,status:'READY'}),'G95_CLOSURE_CONTINUITY');
  check(equal(s,{...a.baseline.state,production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING',deployment_lease:'ACTIVE',
    pending_krm_transaction:c.pins.transaction,fencing_generation:c.pins.fence})&&a.baseline.current_fence+1===c.pins.fence,
    'G95_CLOSURE_STATE_DRIFT');
  check(a.source.tooling.sha===c.pins.tooling&&a.source.source.sha===c.pins.ui&&a.eligible===true&&
    a.transaction_id===c.pins.transaction&&a.owner_task_id===c.pins.owner&&sameHash(p.admission.sha256,c.pins.admission)&&
    sameHash(p.manifest.sha256,c.pins.manifest)&&sameHash(a.manifest.sha256,c.pins.manifest)&&
    m.file_count===m.files.length&&m.manifest_digest===manifestDigest(m)&&m.manifest_digest===a.manifest_digest,
    'G95_CLOSURE_AUTHORITY_CHANGED');
  if(!c.testMode)check(m.file_count===6059&&a.scope.changed_files.length===8&&a.scope.assets_changed===false,'G95_CLOSURE_SCOPE_CHANGED');
  assertFiles(c.root,m.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256})));
  assertFiles(c.root,[...a.baseline.native,...a.baseline.config,...a.baseline.absent]);
  verifyReference(c.root,a.baseline.product.final_receipt);
  const prev=a.baseline.failed_closure,prevTx=transactionPath(c.root,prev.transaction_id);
  verifyS16FailedClosureTerminal(c.root,prevTx,read(at(prevTx,'journal.json')),c.testMode?{testMode:true,pins:c.adapter.closurePins}:{});
  check(equal(read(at(prevTx,'failed-closure/intent.json')).targets.state,a.baseline.state),'G95_CLOSURE_PREDECESSOR_CHANGED');
  const failure=pinned(c.pins.failure.path,c.pins.failure.sha256);
  check(equal(failure,{result:'STOP_RECOVER',error:'fetch failed'}),'G95_CLOSURE_FAILURE_CHANGED');
  const health=await observed(c,a);
  return {docs,proof:{schema_version:G95_CLOSURE_SCHEMA,...binding(c),result:'PASS',pc_decision:G95_CLOSURE_PC,
    original_failure:{...c.pins.failure,raw_base64:fs.readFileSync(c.pins.failure.path).toString('base64')},
    predecessor:prev,product_predecessor:a.baseline.product.transaction_id,product_receipt_sha256:a.baseline.product.final_receipt.sha256,
    plan_sha256:c.pins.plan,manifest_sha256:c.pins.manifest,preimages:m.files.length,health,tooling:publication(c),
    product_mutated:false,runtime_restarted:false}};
}
export async function precheckG95FailedClosure(args){return (await inspect(context(args))).proof;}
const cuts=['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'];
function build(c,docs,proof,time,originals){
  const schema=c.schema??G95_CLOSURE_SCHEMA,b=binding(c),receipt={schema_version:schema,...b,result:'FAILED_NOT_APPLIED',proof,
    product_predecessor:proof.product_predecessor,product_mutated:false,runtime_restarted:false,retry_original_forbidden:true,closed_at:time};
  const ref=(n,v)=>({path:path.relative(c.root,stored(c,n)).replaceAll('\\','/'),sha256:digest(serial(v))});
  const receiptRef=ref('receipt',receipt),terminal={schema_version:schema,...b,result:'FAILED_CLOSED',receipt:receiptRef,closed_at:time};
  const terminalRef=ref('terminal',terminal),journal={...docs.journal,status:'FAILED_CLOSED',revision:2,updated_at:time,
    failed_closure:receiptRef,terminal_receipt:terminalRef,...(c.schema?{predispatch_closure_schema:schema}:{})};
  const state={...docs.state,production_drift:'CLOSED',drift_reason:c.reason??'G95_FAILED_NOT_APPLIED_VERIFIED',deployment_lease:'RELEASED',pending_krm_transaction:null,
    last_failed_transaction_closure:{...b,result:'FAILED_NOT_APPLIED',receipt:receiptRef,terminal_receipt:terminalRef}};
  if(c.schema)state.latest_deployment_transaction_state={transaction_id:c.pins.transaction,status:'FAILED_CLOSED',fence:c.pins.fence,revision:2,receipt_sha256:terminalRef.sha256};
  const releaseIntent={schema_version:schema,...b,expected_lease_sha256:originals.lease.sha256,terminal_receipt:terminalRef};
  const released={schema_version:schema,...b,result:'RELEASED',terminal_receipt:terminalRef,release_intent:ref('release-intent',releaseIntent)};
  return {schema_version:schema,...b,originals,receipt,terminal,targets:{journal,state},releaseIntent,released,created_at:time};
}
function validate(c,p){
  check(p?.schema_version===(c.schema??G95_CLOSURE_SCHEMA)&&bound(c,p)&&Number.isFinite(Date.parse(p.created_at)),'G95_CLOSURE_INTENT_CHANGED');
  const docs={};for(const k of Object.keys(meta)){
    const o=p.originals?.[k];check(o&&typeof o.raw_base64==='string','G95_CLOSURE_ORIGINAL_MISSING');const raw=Buffer.from(o.raw_base64,'base64');
    check(raw.toString('base64')===o.raw_base64&&sameHash(digest(raw),c.pins[k])&&sameHash(o.sha256,c.pins[k])&&
      equal(JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,'')),o.value),'G95_CLOSURE_ORIGINAL_CHANGED');docs[k]=o.value;
  }
  const proof=p.receipt?.proof,f=proof?.original_failure;
  check(proof?.schema_version===(c.schema??G95_CLOSURE_SCHEMA)&&bound(c,proof)&&proof.result==='PASS'&&proof.pc_decision===(c.decision??G95_CLOSURE_PC)&&
    proof.product_mutated===false&&proof.runtime_restarted===false&&sameHash(proof.plan_sha256,c.pins.plan)&&sameHash(proof.manifest_sha256,c.pins.manifest)&&
    f?.path===c.pins.failure.path&&sameHash(f.sha256,c.pins.failure.sha256)&&sameHash(digest(Buffer.from(f.raw_base64,'base64')),c.pins.failure.sha256),
    'G95_CLOSURE_PROOF_CHANGED');
  check(equal(p,build(c,docs,proof,p.created_at,p.originals)),'G95_CLOSURE_PLAN_CHANGED');return docs;
}
function progress(c,p){
  const paths={...Object.fromEntries(Object.keys(meta).map(k=>[k,file(c,k)])),...Object.fromEntries(cuts.filter(k=>!Object.hasOwn(meta,k)).map(k=>[k,stored(c,k)]))};
  const values={intent:p,receipt:p.receipt,terminal:p.terminal,journal:p.targets.journal,state:p.targets.state,pending:null,'release-intent':p.releaseIntent,lease:null,'lease-released':p.released};
  const expected=Object.fromEntries(Object.keys(paths).map(k=>[k,p.originals[k]?.sha256??null]));
  const actual=Object.fromEntries(Object.entries(paths).map(([k,f])=>[k,fs.existsSync(f)?hash(f):null]));
  const matches=()=>Object.keys(paths).every(k=>actual[k]===null?expected[k]===null:sameHash(actual[k],expected[k]));
  if(matches())return 0;for(let i=0;i<cuts.length;i++){const k=cuts[i];expected[k]=values[k]===null?null:digest(serial(values[k]));if(matches())return i+1;}
  throw Error('G95_CLOSURE_NONCANONICAL_PREFIX');
}
export function failedClosurePrefix(c){
  const p=read(stored(c,'intent'));validate(c,p);return {intent:p,progress:progress(c,p)};
}
function put(c,n,v){const f=stored(c,n);if(fs.existsSync(f))check(sameHash(hash(f),digest(serial(v))),'G95_CLOSURE_RECEIPT_CHANGED');else writeNew(f,v);}
function cas(c,k,original,target){const f=file(c,k),actual=fs.existsSync(f)?hash(f):null;
  if(target===null){if(actual===null)return;check(sameHash(actual,original.sha256),'G95_CLOSURE_CAS_CHANGED');fs.unlinkSync(f);return;}
  if(actual&&sameHash(actual,digest(serial(target))))return;
  check(actual&&sameHash(actual,original.sha256),'G95_CLOSURE_CAS_CHANGED');atomic(f,target);
}
export async function closeG95FailedTransaction(args,{lock,closureContext=context,inspectClosure=inspect,publicationClosure=publication,verifyTerminal=verifyG95FailedClosureTerminal}={}){
  const c=closureContext(args);check(args.execute===true,'G95_CLOSURE_EXECUTE_REQUIRED');check(typeof lock==='function','G95_CLOSURE_CANONICAL_LOCK_REQUIRED');
  // Refuse foreign/ambiguous locks before invoking the existing lock allocator.
  noActors(c);noDispatch(c);publicationClosure(c);
  if(fs.existsSync(stored(c,'lease-released'))){const p=read(stored(c,'intent'));validate(c,p);check(progress(c,p)===cuts.length,'G95_CLOSURE_INCOMPLETE');
    await inspectClosure(c,null,p.originals);verifyTerminal(c.root,c.txRoot,read(file(c,'journal')),c.testMode?{testMode:true,pins:c.pins}:{});
    return {result:'ALREADY_FAILED_CLOSED',lease:'RELEASED',pending:null};}
  const unlock=lock({root:c.root,txRoot:c.txRoot,transactionId:c.pins.transaction});let failure;
  try{
    const token=read(at(c.txRoot,'executor.lock.json')).token;let p;
    if(fs.existsSync(stored(c,'intent'))){p=read(stored(c,'intent'));validate(c,p);progress(c,p);await inspectClosure(c,token,p.originals);}
    else{const {docs,proof}=await inspectClosure(c,token);const originals=Object.fromEntries(Object.entries(docs).map(([k,value])=>[k,{sha256:hash(file(c,k)),value,raw_base64:fs.readFileSync(file(c,k)).toString('base64')}]));
      p=build(c,docs,proof,now(),originals);validate(c,p);check(progress(c,p)===0,'G95_CLOSURE_RACE');put(c,'intent',p);await c.afterDurable?.('intent');}
    const ops={receipt:()=>put(c,'receipt',p.receipt),terminal:()=>put(c,'terminal',p.terminal),journal:()=>cas(c,'journal',p.originals.journal,p.targets.journal),
      state:()=>cas(c,'state',p.originals.state,p.targets.state),pending:()=>cas(c,'pending',p.originals.pending,null),'release-intent':()=>put(c,'release-intent',p.releaseIntent),
      lease:()=>cas(c,'lease',p.originals.lease,null),'lease-released':()=>put(c,'lease-released',p.released)};
    for(let n=progress(c,p);n<cuts.length;n++){noActors(c,token);noDispatch(c);check(progress(c,p)===n,'G95_CLOSURE_PREFIX_DRIFT');ops[cuts[n]]();await c.afterDurable?.(cuts[n]);}
    verifyTerminal(c.root,c.txRoot,read(file(c,'journal')),c.testMode?{testMode:true,pins:c.pins}:{});
    return {result:'FAILED_CLOSED',disposition:'FAILED_NOT_APPLIED',transaction_id:c.pins.transaction,fence:c.pins.fence,lease:'RELEASED',pending:null,drift:'CLOSED',
      receipt:reference(c.root,stored(c,'receipt')),product_mutated:false,runtime_restarted:false};
  }catch(error){failure=error;throw error;}
  finally{try{unlock();}catch(error){if(!failure)throw error;if(failure instanceof Error)failure.cleanup_error=error.message;}}
}
export function verifyG95FailedClosureTerminal(root,txRoot,j,{testMode=false,pins=livePins}={}){
  check(testMode||pins===livePins,'G95_CLOSURE_PINS_TEST_ONLY');if(testMode)assertRoot(root,true);
  return terminalData({root,txRoot,pins},j,p=>read(at(root,p)),p=>hash(at(root,p)));
}
function terminalData(c,j,load,hashOf){
  const {root,txRoot,pins}=c,prefix=path.relative(root,txRoot).replaceAll('\\','/')+'/';
  const verified=r=>{check(r&&sameHash(hashOf(r.path),r.sha256),'G95_CLOSURE_EVIDENCE_CHANGED');return load(r.path);};
  const p=load(prefix+'failed-closure/intent.json');validate(c,p);
  check(transactionPath(root,pins.transaction)===txRoot&&equal(j,p.targets.journal),'G95_CLOSURE_TERMINAL_JOURNAL_CHANGED');
  check(equal(verified(j.failed_closure),p.receipt)&&equal(verified(j.terminal_receipt),p.terminal)&&
    equal(load(prefix+'failed-closure/lease-released.json'),p.released)&&equal(verified(p.released.release_intent),p.releaseIntent),
    'G95_CLOSURE_TERMINAL_CHANGED');
  for(const [n,h]of [['web-only-plan.json',pins.plan],['admission.json',pins.admission],['manifest.json',pins.manifest]])check(sameHash(hashOf(prefix+n),h),'G95_CLOSURE_PIN_CHANGED');
  if(c.schema)for(const [n,h]of [['web.intent.json',pins.intent],['web.attempt.json',pins.attempt]])check(sameHash(hashOf(prefix+n),h),'GACHA_CLOSURE_PIN_CHANGED');
  return p.receipt;
}
function chain(r,previous,originalState){
  check(r.fencing_generation===previous.fencing_generation+1&&r.product_predecessor===previous.product_predecessor&&
    sameHash(r.proof.product_receipt_sha256,previous.proof.product_receipt_sha256)&&
    equal(originalState.last_failed_transaction_closure.receipt,r.proof.predecessor.receipt)&&
    equal(originalState.last_failed_transaction_closure.terminal_receipt,r.proof.predecessor.terminal_receipt),
    'G95_CLOSURE_PREVIOUS_FENCE_CHANGED');
  return {...r,consumed_fence_count:2};
}
export function verifyFailedClosureTerminal(root,tx,j,options={}){
  if(j.predispatch_closure_schema===GACHA_CLOSURE_SCHEMA)return verifyGachaClosureTerminal(root,tx,j,options.testMode?{testMode:true,pins:{...GACHA_CLOSURE_PINS,...options.gachaPins}}:{});
  if(j.native_abort_closure_schema===HUNT_ABORT_CLOSURE){
    const r=verifyHuntAbortTerminal(root,tx,j),t=r.proof.control_predecessor;
    if(t.status==='FAILED_CLOSED'){
      const previous=transactionPath(root,t.transaction_id),pj=read(at(previous,'journal.json')),
        pr=verifyFailedClosureTerminal(root,previous,pj,options);
      check(pj.revision===t.revision&&sameHash(pj.terminal_receipt.sha256,t.receipt_sha256)&&
        pr.product_predecessor===r.product_predecessor&&pr.fencing_generation===t.fence&&
        r.consumed_fence_count===(pr.consumed_fence_count??1)+1,'HUNT_CLOSE_CONTROL_CHAIN');
    }else check(t.status==='FINALIZED'&&t.transaction_id===r.product_predecessor&&r.consumed_fence_count===1&&
      sameHash(t.receipt_sha256,r.proof.product_receipt_sha256),'HUNT_CLOSE_CONTROL_CHAIN');
    return r;
  }
  if(j.schema_version==='krm-release-data-v2'){
    const r=verifyPostapplyTerminal(root,tx,j,options.testMode?{testMode:true,pins:postapplyPins(j.transaction_id,options)}:{});
    if(['krm-g106-postapply-closure-v1','krm-g114-postapply-closure-v1','krm-g114-f34-postapply-closure-v1'].includes(r.schema_version))return {...r,consumed_fence_count:1};
    const prev=transactionPath(root,r.proof.predecessor.transaction_id),pj=read(at(prev,'journal.json'));
    const pr=verifyFailedClosureTerminal(root,prev,pj,options);
    check(equal(pj.failed_closure,r.proof.predecessor.receipt)&&equal(pj.terminal_receipt,r.proof.predecessor.terminal_receipt),'POST_PREDECESSOR_CHANGED');
    const chained=chain(r,pr,read(at(tx,'failed-closure/intent.json')).originals.state.value);
    return {...chained,consumed_fence_count:(pr.consumed_fence_count??1)+1};
  }
  if(j.schema_version!=='krm-web-only-g95-v1')return verifyS16FailedClosureTerminal(root,tx,j,options);
  const r=verifyG95FailedClosureTerminal(root,tx,j,options.testMode?{testMode:true,pins:options.g95Pins}:{}),prev=transactionPath(root,r.proof.predecessor.transaction_id);
  const pj=read(at(prev,'journal.json')),pr=verifyS16FailedClosureTerminal(root,prev,pj,options);
  check(equal(pj.failed_closure,r.proof.predecessor.receipt)&&equal(pj.terminal_receipt,r.proof.predecessor.terminal_receipt),'G95_CLOSURE_PREDECESSOR_RECEIPT_CHANGED');
  return chain(r,pr,read(at(tx,'failed-closure/intent.json')).originals.state.value);
}
export function failedClosurePacket(root,id,options={}){
  const tx=transactionPath(root,id),j=read(at(tx,'journal.json'));
  if(j.predispatch_closure_schema===GACHA_CLOSURE_SCHEMA)return gachaClosurePacket(root,id,options.testMode?{testMode:true,pins:{...GACHA_CLOSURE_PINS,...options.gachaPins}}:{});
  if(j.native_abort_closure_schema===HUNT_ABORT_CLOSURE){const r=verifyFailedClosureTerminal(root,tx,j,options);
    return [...new Set(huntAbortPacketPaths(tx,root,r))].map(p=>reference(root,at(root,p)));}
  if(j.schema_version==='krm-release-data-v2'){
    const r=verifyFailedClosureTerminal(root,tx,j,options);
    const rows=['journal.json','web-only-plan.json','admission.json','manifest.json','failed-closure/intent.json','failed-closure/receipt.json',
      'failed-closure/terminal.json','failed-closure/release-intent.json','failed-closure/lease-released.json'].map(p=>reference(root,at(tx,p)));
    for(const ref of [r.proof.apply_receipt,r.proof.rollback_receipt,r.proof.metadata,...r.proof.history,...(r.proof.recovery_history??[])])rows.push(ref);
    if(['krm-g106-postapply-closure-v1','krm-g114-postapply-closure-v1','krm-g114-f34-postapply-closure-v1'].includes(r.schema_version))return [...rows,r.proof.product_receipt];
    return [...rows,...failedClosurePacket(root,r.proof.predecessor.transaction_id,options)];
  }
  if(j.schema_version!=='krm-web-only-g95-v1')return s16FailedClosurePacket(root,id,options);
  const r=verifyFailedClosureTerminal(root,tx,j,options);
  const rows=['journal.json','web-only-plan.json','admission.json','manifest.json','failed-closure/intent.json','failed-closure/receipt.json',
    'failed-closure/terminal.json','failed-closure/release-intent.json','failed-closure/lease-released.json'].map(p=>reference(root,at(tx,p)));
  return [...rows,...s16FailedClosurePacket(root,r.proof.predecessor.transaction_id,options)];
}
export function verifyFailedClosurePacket(packet,load,options={}){
  if(packet.some(r=>(r.original_path??r.path)==='.local/ro-stack/krm-transactions/'+GACHA_CLOSURE_PINS.transaction+'/journal.json'))return verifyGachaClosurePacket(packet,load,options);
  const native=packet.filter(r=>/\/journal\.json$/.test(r.original_path??r.path)).map(r=>({ref:r,j:load(r)}))
    .filter(r=>r.j.native_abort_closure_schema===HUNT_ABORT_CLOSURE).sort((a,b)=>b.j.lease.fencing_generation-a.j.lease.fencing_generation)[0];
  if(native){
    const map=new Map(packet.map(r=>[r.original_path??r.path,r]));check(map.size===packet.length,'HUNT_CLOSE_PACKET_COLLISION');
    const get=p=>{const r=map.get(p);check(r,'HUNT_CLOSE_PACKET_MISSING');return r;};
    const root=path.resolve('.'),tx=transactionPath(root,native.j.transaction_id),r=verifyHuntAbortData(root,tx,native.j,p=>load(get(p)),p=>get(p).sha256),t=r.proof.control_predecessor;
    check(equal([...map.keys()].sort(),[...new Set(huntAbortPacketPaths(tx,root,r))].sort()),'HUNT_CLOSE_PACKET_SCOPE');
    if(t.status==='FAILED_CLOSED'){
      const previous=r.proof.previous_control_history.map(ref=>{const r=get(ref.path);check(sameHash(r.sha256,ref.sha256),'HUNT_CLOSE_CONTROL_HASH');return r;});
      const pr=verifyFailedClosurePacket(previous,load,options),pj=load(get('.local/ro-stack/krm-transactions/'+t.transaction_id+'/journal.json'));
      check(pj.revision===t.revision&&sameHash(pj.terminal_receipt.sha256,t.receipt_sha256)&&pr.fencing_generation===t.fence&&
        pr.product_predecessor===r.product_predecessor&&r.consumed_fence_count===(pr.consumed_fence_count??1)+1,'HUNT_CLOSE_CONTROL_CHAIN');
    }else check(t.status==='FINALIZED'&&t.transaction_id===r.product_predecessor&&r.consumed_fence_count===1&&
      sameHash(t.receipt_sha256,r.proof.product_receipt_sha256),'HUNT_CLOSE_CONTROL_CHAIN');
    return r;
  }
  const huntPins=postapplyPins(HUNT_RECOVERY.transaction,options),huntPrefix='.local/ro-stack/krm-transactions/'+huntPins.transaction+'/';
  if(packet.some(r=>(r.original_path??r.path)===huntPrefix+'journal.json')){
    const map=new Map(packet.map(r=>[r.original_path??r.path,r]));check(map.size===packet.length,'POST_PACKET_COLLISION');
    const get=p=>{const ref=map.get(p);check(ref,'POST_PACKET_MISSING');return{ref,value:load(ref)}};
    const root=path.resolve('.'),txRoot=transactionPath(root,huntPins.transaction);
    const r=verifyPostapplyData({root,txRoot,pins:huntPins},get(huntPrefix+'journal.json').value,p=>get(p).value,p=>get(p).ref.sha256);
    const own=new Set(failedPostPaths(r,huntPrefix));
    const previousPacket=packet.filter(r=>!own.has(r.original_path??r.path));
    const pr=verifyFailedClosurePacket(previousPacket,load,options);
    const previousPrefix='.local/ro-stack/krm-transactions/'+r.proof.predecessor.transaction_id+'/';
    const pj=get(previousPrefix+'journal.json').value;
    check(equal(pj.failed_closure,r.proof.predecessor.receipt)&&equal(pj.terminal_receipt,r.proof.predecessor.terminal_receipt),'POST_PREDECESSOR_CHANGED');
    return {...chain(r,pr,get(huntPrefix+'failed-closure/intent.json').value.originals.state.value),consumed_fence_count:(pr.consumed_fence_count??1)+1};
  }
  for(const recoveryId of [G145_CLOSURE.transaction,G114_F34_RECOVERY.transaction,G114_RECOVERY.transaction,G106_RECOVERY.transaction]){
  const recoveryPins=postapplyPins(recoveryId,options);
  const recoveryPrefix='.local/ro-stack/krm-transactions/'+recoveryPins.transaction+'/';
  if(packet.some(r=>(r.original_path??r.path)===recoveryPrefix+'journal.json')){
    const map=new Map(packet.map(r=>[r.original_path??r.path,r]));check(map.size===packet.length,'POST_PACKET_COLLISION');
    const get=p=>{const ref=map.get(p);check(ref,'POST_PACKET_MISSING');return{ref,value:load(ref)}};
    const root=path.resolve('.'),txRoot=transactionPath(root,recoveryPins.transaction);
    const r=verifyPostapplyData({root,txRoot,pins:recoveryPins},get(recoveryPrefix+'journal.json').value,p=>get(p).value,p=>get(p).ref.sha256);
    const expected=failedPostPaths(r,recoveryPrefix).concat(r.proof.product_receipt.path);
    check(equal([...map.keys()].sort(),expected.sort()),'POST_PACKET_SCOPE');return {...r,consumed_fence_count:1};
  }
  }
  const postPins=options.testMode?options.postPins:POST_PINS;
  const postPrefix=postPins?'.local/ro-stack/krm-transactions/'+postPins.transaction+'/':null;
  if(postPrefix&&packet.some(r=>(r.original_path??r.path)===postPrefix+'journal.json')){
    check(new Set(packet.map(r=>r.original_path??r.path)).size===packet.length,'POST_PACKET_COLLISION');
    const map=new Map(packet.map(r=>[r.original_path??r.path,r]));
    const get=p=>{const ref=map.get(p);check(ref,'POST_PACKET_MISSING');return {ref,value:load(ref)}};
    const root=path.resolve('.'),txRoot=transactionPath(root,postPins.transaction);
    const r=verifyPostapplyData({root,txRoot,pins:postPins},get(postPrefix+'journal.json').value,p=>get(p).value,p=>get(p).ref.sha256);
    const own=new Set(failedPostPaths(r,postPrefix));
    const pr=verifyFailedClosurePacket(packet.filter(r=>!own.has(r.original_path??r.path)),load,options);
    return {...chain(r,pr,get(postPrefix+'failed-closure/intent.json').value.originals.state.value),consumed_fence_count:(pr.consumed_fence_count??1)+1};
  }
  const pins=options.testMode?options.g95Pins:livePins;
  const prefix='.local/ro-stack/krm-transactions/'+(pins?.transaction||livePins.transaction)+'/';
  if(!packet.some(r=>(r.original_path??r.path)===prefix+'journal.json'))return verifyS16FailedClosurePacket(packet,load,options);
  check(Array.isArray(packet)&&new Set(packet.map(r=>r.original_path??r.path)).size===packet.length,'G95_CLOSURE_PACKET_COLLISION');
  const map=new Map(packet.map(r=>[r.original_path??r.path,r]));
  const get=p=>{const ref=map.get(p);check(ref,'G95_CLOSURE_PACKET_MISSING');return {ref,value:load(ref)};};
  const root=path.resolve('.'),txRoot=transactionPath(root,pins.transaction),r=terminalData({root,txRoot,pins},get(prefix+'journal.json').value,p=>get(p).value,p=>get(p).ref.sha256);
  const previous=verifyS16FailedClosurePacket(packet.filter(r=>!(r.original_path??r.path).startsWith(prefix)),load,options);
  return chain(r,previous,get(prefix+'failed-closure/intent.json').value.originals.state.value);
}
// Count only the supported pinned chain, never arbitrary terminal filenames.
// The caller's full history verifier must validate both journals and receipts.
export function consumedFailureCount(packet){
  if(!packet.length)return 0;
  const paths=new Set(packet.map(r=>r.original_path??r.path));
  if(paths.has('.local/ro-stack/krm-transactions/'+GACHA_CLOSURE_PINS.transaction+'/journal.json')&&paths.has('.local/ro-stack/krm-transactions/'+GACHA_CLOSURE_PINS.transaction+'/failed-closure/terminal.json'))return 1;
  const nativeCount=[...paths].filter(p=>p.endsWith('/failed-closure/native-abort-receipt.json')).length;
  const f34='.local/ro-stack/krm-transactions/'+G114_F34_RECOVERY.transaction+'/';
  if(paths.has(f34+'journal.json')&&paths.has(f34+'failed-closure/terminal.json'))return nativeCount+1;
  const g114='.local/ro-stack/krm-transactions/'+G114_RECOVERY.transaction+'/';
  if(paths.has(g114+'journal.json')&&paths.has(g114+'failed-closure/terminal.json'))return nativeCount+1;
  if(nativeCount)return nativeCount;
  const recovery='.local/ro-stack/krm-transactions/'+G106_RECOVERY.transaction+'/';
  const hunt='.local/ro-stack/krm-transactions/'+HUNT_RECOVERY.transaction+'/';
  if(paths.has(hunt+'journal.json')&&paths.has(hunt+'failed-closure/terminal.json')&&paths.has(recovery+'journal.json')&&paths.has(recovery+'failed-closure/terminal.json'))return 2;
  if(paths.has(recovery+'journal.json')&&paths.has(recovery+'failed-closure/terminal.json'))return 1;
  const prefix='.local/ro-stack/krm-transactions/'+livePins.transaction+'/';
  const post='.local/ro-stack/krm-transactions/'+POST_PINS.transaction+'/';
  return paths.has(post+'journal.json')&&paths.has(post+'failed-closure/terminal.json')&&paths.has(prefix+'journal.json')?3:
    paths.has(prefix+'journal.json')&&paths.has(prefix+'failed-closure/terminal.json')?2:1;
}
export {noActors,noDispatch,processes,freshHttp,terminalData};
function failedPostPaths(r,prefix){return ['journal.json','web-only-plan.json','admission.json','manifest.json','failed-closure/intent.json','failed-closure/receipt.json',
  'failed-closure/terminal.json','failed-closure/release-intent.json','failed-closure/lease-released.json'].map(p=>prefix+p).concat([r.proof.apply_receipt.path,r.proof.rollback_receipt.path,r.proof.metadata.path,...r.proof.history.map(r=>r.path),...(r.proof.recovery_history??[]).map(r=>r.path)]);}
