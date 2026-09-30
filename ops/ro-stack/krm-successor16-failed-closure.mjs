import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {KRM} from './krm-release-identity.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {STATE,check,equal,sameHash,hash,read,at,now,writeNew,atomic,reference,verifyReference,
  assertRoot,transactionPath,assertRuntime,assertNoLiveTransaction,verifyAdoption,verifyHistoryReference} from './krm-executor-contract.mjs';
import {S16_TRANSACTION,S16_BUNDLE,S16_LEASE,assertS16NativeNotStarted,verifyS16Staging} from './krm-successor16-recovery.mjs';
import {runtimeAdapter} from './deploy-native-candidate.mjs';
import {inspectKrmAppliedSql} from './krm-authority-adapter.mjs';
import {verifyAbortSqlState} from './krm-abort.mjs';
import {git,manifestDigest} from './web-complete-manifest.mjs';

// PC 664b4d2e: closure of one failed NOT_STARTED transaction. This route has
// no process, payload, SQL, rollback or retry adapter. Only metadata is written.
export const CLOSURE_WORKLINE='CI824_S16_FAILED_TRANSACTION_CLOSURE_V1';
export const CLOSURE_REF='refs/tags/ci824-g8l92-s16-failed-closure-v1';
export const CLOSURE_PARENT='10f7c0a355225cba9f254d7797769b7480a28e7a';
export const CLOSURE_FILES=['ops/ro-stack/krm-successor16-failed-closure.mjs',
  'ops/ro-stack/tests/test-krm-successor16-failed-closure.mjs',
  'ops/ro-stack/krm-release-executor.mjs','ops/ro-stack/krm-executor-contract.mjs',
  'docs/debugging/s16-failed-closure-tools.json'];
const toolingRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const livePins={get transaction(){return S16_TRANSACTION;},get bundle(){return S16_BUNDLE;},
  get leaseId(){return S16_LEASE;},fence:13,
  journal:'313B183164BACB44DF37207A135514324AA65D501E3188133475D2120C200F84',
  lease:'F22ECB1CAE38DCE9ADCBA1F19940E16D9B7828397412CA96549F9AD43A9E64F0',
  pending:'C79683FD00764EB240B28988A608FAAE4B8C4DBD23BFF09F59C1C4F47B5EF07C',
  state:'9135785B9401F85FE6D875E453D6B42648AF7E77FE23C6D94925C0EB66274555',
  intent:'29FDAF9CD773DD9C077E70E3149B5BAD9BF248ACE0BF10F766C3D13AB76DA1FB',
  staging:'5D0C11CD8E90984ED1F09B2BC644C5EA2048E17F00D4640E14467BC89893D23C',
  attempt:'72A552DC75E67E3EF3844DAA314D7C7D3A249D610742F550DCA77C3243F469F5',
  admission:'05498863E1F8076A8F79BA10BF78C0823F8223CB11251F509B208860D05907C5',
  stages:{'sql-0':'1933B8D0D2143024580C063FD9877F931E6A7105C70E6B2274C19A78355EFAFD',
    'sql-1':'E0E6221614A028A1389EBCCB1BCAB532D7BEF7D8EA5E1B8046CDAAD2D9BEF341',
    'sql-2':'3EDB75A968F944B4BA98B37BF5C2EB731C3E0C5A7779B044EDE6DAA9C6A714FC',
    'sql-3':'17FD0482CB68775D777B0ECDF23BC223F6A747E64FC083F9DC39DD21F23CC6E1',
    config:'F7B8259B538BA9A025CBBC3B47C7151B1D642D709960F7DDDBEE995858E6B1FB'},
  failures:[['failures/2026-09-30T02-26-23.156Z-7561f1b6-5765-4856-b683-bdc4787cb3ce.json',
    '65AB626A4EF536178A958551DDDC6F9E67C5510BEEC9A66515E5B93B62445646'],
    ['failures/2026-09-30T06-56-35.021Z-b8a1873b-905e-422d-886d-e081122d7df0.json',
    'AB2A216A828D82E11B938E089A3B5E226C68453C4A27F66EC5660D3045562562']],
  history:{'rollback.json':'E86659B037EAD8AA3174D0D8B4C088D4412185392ECE15D850632037F931E49D',
    'handoff.intent.json':'FA2CEAC771026EAE3B3D00D551F1EBD125D1E488216498A07B778C4A9EF0866C',
    'handoff.complete.json':'C3DB60E2565377454EF5C39C088762375962AAF37F991126B9654CE07D670EBE'},
  release:{web_sha:'be5756c2637771e426cb5ea56ba815321301c708',
    native_sha:'f2eb52a885a0ebdd0ec463e9fa5dd6ed1c016d9e',asset_sha:'591f755faef9cc235c2d4d5f009ca072dbcbf7e9'},
  productId:'CI824_WEB_LOGIN_SELECT_20260930_15',productReceipt:'CE76E93E23F88E867746E5D12FAD766E25C4AA43B59F17FA262F5AD258AB8781'};
const meta={journal:'journal.json',get state(){return STATE;},get lease(){return KRM_LEASE;},get pending(){return KRM_PENDING;}};
const bound=(c,r)=>r.transaction_id===c.pins.transaction && r.lease_id===c.pins.leaseId &&
  sameHash(r.bundle_sha256,c.pins.bundle) && r.fencing_generation===c.pins.fence;
function processDead(pid) {
  check(Number.isSafeInteger(pid)&&pid>0,'KRM_S16_CLOSURE_PROCESS_ID_UNKNOWN');
  try {process.kill(pid,0);return false;} catch(e) {if(e.code==='ESRCH')return true;throw e;}
}
function actorAudit(c) {
  if(c.testMode)return [];
  const script=`$ErrorActionPreference='Stop'; $all=@(Get-CimInstance Win32_Process); `+
    `$exclude=@($PID,${process.pid}); $parent=$PID; for($i=0;$i -lt 20;$i++){ `+
    `$row=$all | Where-Object ProcessId -eq $parent | Select-Object -First 1; `+
    `if(!$row -or !$row.ParentProcessId){break}; $parent=[int]$row.ParentProcessId; $exclude+= $parent }; `+
    `$actors=@($all | Where-Object { $_.ProcessId -notin $exclude -and `+
    `$_.Name -match '^(node|powershell|pwsh|cmd)\\.exe$' -and `+
    `$_.CommandLine -match '(krm-release-executor\\.mjs|native-runtime-adapter\\.ps1|ro-stack-launcher\\.ps1|deploy-native-candidate\\.mjs|deploy-dashboard-manifest\\.ps1)' }); `+
    `ConvertTo-Json -InputObject $actors -Depth 5 -Compress`;
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
  check(r.status===0,'KRM_S16_CLOSURE_ACTOR_AUDIT_UNKNOWN');
  let actors;try {actors=JSON.parse(r.stdout.replace(/^\uFEFF/,''));} catch {throw Error('KRM_S16_CLOSURE_ACTOR_AUDIT_UNKNOWN');}
  check(Array.isArray(actors),'KRM_S16_CLOSURE_ACTOR_AUDIT_UNKNOWN');
  check(actors.length===0,'KRM_S16_CLOSURE_COMPETING_PROCESS');return actors;
}
function file(c,k){return k==='journal'?at(c.txRoot,meta[k]):at(c.root,meta[k]);}
function verifyHash(f,h,code='KRM_S16_CLOSURE_HASH_CHANGED') {
  check(fs.existsSync(f)&&sameHash(hash(f),h),code);return f;
}
function context(args) {
  const {testMode=false}=args;
  check(!args.pins||testMode,'KRM_S16_CLOSURE_PINS_TEST_ONLY');
  check(!args.readonlyAdapter||testMode,'KRM_S16_CLOSURE_ADAPTER_TEST_ONLY');
  check(!args.afterDurable||testMode,'KRM_FAULT_INJECTION_TEST_ONLY');
  const root=assertRoot(args.root,testMode),pins=testMode?args.pins:livePins;
  check(pins && args.transactionId===pins.transaction && args.owner===KRM.owner,
    'KRM_S16_CLOSURE_NOT_AUTHORIZED');
  return {root,txRoot:transactionPath(root,pins.transaction),testMode,pins,args};
}
function publishedProof(c) {
  if(c.testMode)return {git_sha:'isolated',ref:'isolated'};
  const a=c.args,proof=read(verifyHash(a.proofFile,a.proofSha256));
  check(proof.workline===CLOSURE_WORKLINE && proof.result==='PASS' && proof.production_touched===false &&
    proof.files?.length===CLOSURE_FILES.length && CLOSURE_FILES.every(p=>proof.files.some(r=>r.path===p&&
      sameHash(hash(at(toolingRoot,p)),r.sha256))),'KRM_S16_CLOSURE_TEST_PROOF_INVALID');
  const head=git(toolingRoot,'rev-parse','HEAD');
  const builders=['scripts/build-native-candidate.py','scripts/test-krm-native-release.ps1',
    'scripts/krm-native-restart-contract.ps1','docs/project-control/ci824-krm-release-contract.json'];
  check(proof.git_sha===head&&proof.ref===CLOSURE_REF&&proof.fresh_fetch?.git_sha===head&&
    proof.fresh_fetch.files?.length===CLOSURE_FILES.length&&CLOSURE_FILES.every(p=>
      proof.fresh_fetch.files.some(r=>r.path===p&&sameHash(r.sha256,hash(at(toolingRoot,p)))&&
        sameHash(r.sha256,hash(at(proof.fresh_fetch.root,p)))))&&
    proof.builder_inputs?.length===builders.length&&builders.every(p=>proof.builder_inputs.some(r=>
      r.path===p&&sameHash(r.sha256,hash(at(toolingRoot,p)))&&sameHash(r.sha256,hash(r.retained_source))))&&
    proof.tests?.length>=2&&proof.tests.every(r=>{
      const f=verifyHash(r.path,r.sha256),text=fs.readFileSync(f,'utf8');
      const tests=Number(text.match(/^# tests (\d+)\r?$/m)?.[1]),pass=Number(text.match(/^# pass (\d+)\r?$/m)?.[1]);
      return r.result==='PASS'&&Number.isSafeInteger(tests)&&tests>0&&tests===pass&&
        Number(text.match(/^# fail (\d+)\r?$/m)?.[1])===0&&tests===r.count;
    }),'KRM_S16_CLOSURE_PUBLICATION_PROOF_INVALID');
  check(git(toolingRoot,'status','--porcelain=v1','--untracked-files=all')==='' &&
    git(toolingRoot,'rev-parse',head+'^')===CLOSURE_PARENT &&
    equal(git(toolingRoot,'diff','--name-only',CLOSURE_PARENT,head).split(/\r?\n/).sort(),[...CLOSURE_FILES].sort()) &&
    git(toolingRoot,'rev-parse',CLOSURE_REF+'^{commit}')===head &&
    git(toolingRoot,'remote','get-url','origin')===KRM.web.repository,'KRM_S16_CLOSURE_TOOLING_NOT_PINNED');
  const r=spawnSync('git',['ls-remote','origin',CLOSURE_REF,CLOSURE_REF+'^{}'],
    {cwd:toolingRoot,encoding:'utf8',windowsHide:true,timeout:30000});
  check(r.status===0 && r.stdout.split(/\r?\n/).some(l=>l.startsWith(head+'\t')),'KRM_S16_CLOSURE_TOOLING_UNPUBLISHED');
  return {git_sha:head,ref:CLOSURE_REF,proof:{path:a.proofFile,sha256:a.proofSha256}};
}
function noActors(c,ownToken=null) {
  assertNoLiveTransaction(c.root,c.pins.transaction);
  for(const rel of ['.local/ro-stack/native-deploy.lock','.local/ro-stack/native-amendment-deploy.lock',
    '.local/ro-stack/dashboard-deploy.lock','.local/ro-stack/first-github-first-promotion.pending.json',
    '.local/ro-stack/post-debt-successor.pending.json','.local/ro-stack/rathena/native-lifecycle.lock.json'])
    check(!fs.existsSync(at(c.root,rel)),'KRM_S16_CLOSURE_COMPETING_ACTOR:'+rel);
  const f=at(c.txRoot,'executor.lock.json');
  if(fs.existsSync(f)) {
    const l=read(f);check(l.transaction_id===c.pins.transaction,'KRM_S16_CLOSURE_LOCK_IDENTITY');
    if(ownToken)check(l.token===ownToken && l.pid===process.pid,'KRM_S16_CLOSURE_LOCK_NOT_OWNED');
    else {let dead=false;try{process.kill(l.pid,0);}catch(e){if(e.code==='ESRCH')dead=true;else throw e;}
      check(Number.isSafeInteger(l.pid)&&l.pid>0&&dead,'KRM_S16_CLOSURE_EXECUTOR_ACTIVE');}
  } else check(!ownToken,'KRM_S16_CLOSURE_LOCK_MISSING');
  actorAudit(c);
}
function bytes(c,b,intent) {
  const dir=at(c.txRoot,'bundle'),m=verifyReference(dir,b.manifest);
  check(m.manifest_digest===manifestDigest(m) && m.file_count===b.files.length && m.files.length===b.files.length &&
    (c.testMode||b.files.length===6053) && equal(b.release,c.pins.release),'KRM_S16_CLOSURE_MANIFEST_CHANGED');
  for(const ref of [b.preflight,b.baseline,b.native_build])verifyReference(dir,ref);
  for(const ref of [b.predecessor.journal,b.predecessor.lease,b.predecessor.pending,b.predecessor.state,
    ...Object.values(b.predecessor.terminal||{}),...b.predecessor.history].filter(Boolean))verifyHistoryReference(dir,ref);
  for(const ref of [b.hub_package?.manifest,...(b.hub_package?.files||[])].filter(Boolean)) {
    // Hub files include map_cache.dat. Immutable payloads are byte-verified.
    verifyHash(at(dir,ref.path),ref.sha256);
  }
  const cfg=new Map((b.config||[]).map(r=>[r.path.toLowerCase(),r])),seen=new Set();
  check(b.config_mode==='ADOPT' && b.sql_adoption_count===4,'KRM_S16_CLOSURE_ADOPTION_CHANGED');
  for(const [i,r] of b.files.entries()) {
    const mr=m.files[i];check(mr.path===r.path && sameHash(mr.sha256,r.sha256)&&!seen.has(r.path.toLowerCase()),
      'KRM_S16_CLOSURE_PAYLOAD_IDENTITY');seen.add(r.path.toLowerCase());
    const src=verifyHash(at(dir,r.source),r.sha256);check(fs.statSync(src).size===mr.size,'KRM_S16_CLOSURE_PAYLOAD_SIZE');
    const want=cfg.get(r.path.toLowerCase())?.sha256??r.preimage_sha256,live=at(c.root,r.path);
    if(want===null)check(!fs.existsSync(live),'KRM_S16_CLOSURE_CREATED_PAYLOAD');
    else verifyHash(live,want,'KRM_S16_CLOSURE_PRODUCT_DRIFT:'+r.path);
  }
  for(const r of [...b.config,...b.sql,...b.native])verifyHash(at(dir,r.source),r.sha256);
  for(const r of b.config)verifyHash(at(c.root,r.path),r.sha256,'KRM_S16_CLOSURE_CONFIG_DRIFT');
  verifyS16Staging({root:c.root,txRoot:c.txRoot,transactionId:c.pins.transaction},intent);
  return {manifest:b.manifest,files:b.files.length,config:b.config.length,native:intent.expected.files};
}
async function health(c,intent) {
  const adapter=c.testMode?c.args.readonlyAdapter:{
    snapshot:()=>runtimeAdapter(c.root,KRM.owner,c.pins.leaseId)('snapshot'),
    sql:()=>inspectKrmAppliedSql(c.root),
    web:async()=>{const r=await fetch('http://127.0.0.1:8788/api/health',{signal:AbortSignal.timeout(10000)});
      check(r.ok,'KRM_S16_CLOSURE_WEB_UNHEALTHY');return r.json();}};
  const runtime=await adapter.snapshot();assertRuntime(runtime);
  const current={files:intent.expected.files.map(r=>({path:r.path,sha256:hash(at(c.root,r.path))})),runtime};
  assertS16NativeNotStarted(c.root,intent.expected,current);
  check(runtime.lifecycle_lock_present===false && runtime.launcher_pids?.length===0,'KRM_S16_CLOSURE_LIFECYCLE_ACTIVE');
  const sql=verifyAbortSqlState({product:{sql:read(at(c.txRoot,'bundle/bundle.json')).sql},testMode:c.testMode},
    await adapter.sql(),'KRM_S16_CLOSURE_SQL_NOT_AFTER');
  const web=await adapter.web();check(web.ok===true,'KRM_S16_CLOSURE_WEB_UNHEALTHY');
  return {runtime,sql,web,measured_at:now()};
}
async function inspect(c,ownToken=null,originals=null) {
  noActors(c,ownToken);const p=c.pins;
  const docs=Object.fromEntries(Object.keys(meta).map(k=>[k,originals?originals[k].value:read(verifyHash(file(c,k),p[k]))]));
  const {journal:j,lease:l,pending:pd,state:s}=docs;
  check(j.status==='READY'&&j.revision===6&&bound(c,j)&&equal(j.lease,l)&&l.status==='ACTIVE'&&
    l.owner_task_id===KRM.owner&&bound(c,l)&&bound(c,pd)&&pd.owner_task_id===KRM.owner&&
    s.fencing_generation===p.fence&&s.deployment_lease==='ACTIVE'&&s.pending_krm_transaction===p.transaction&&
    s.production_drift==='OPEN'&&s.drift_reason==='KRM_SUCCESSOR_PENDING','KRM_S16_CLOSURE_CONTINUITY');
  const b=read(verifyHash(at(c.txRoot,'bundle/bundle.json'),p.bundle));
  check(s.current_deploy_id===p.productId&&sameHash(hash(at(c.root,s.last_deploy_receipt)),p.productReceipt),
    'KRM_S16_CLOSURE_ACCEPTED_PRODUCT_CHANGED');
  check(equal(Object.keys(j.stages).sort(),Object.keys(p.stages).sort()),'KRM_S16_CLOSURE_STAGE_COVERAGE');
  const refs={};
  for(const [key,h] of Object.entries(p.stages)) {
    const r=read(verifyHash(at(c.txRoot,'stages/'+key+'.json'),h));
    check(r.stage===key&&r.result==='COMPLETE'&&bound(c,r)&&r.owner_task_id===KRM.owner&&
      r.recovery_decision==='ADOPT_VERIFIED_COMPLETE_NO_REPLAY'&&equal(j.stages[key],reference(c.root,at(c.txRoot,'stages/'+key+'.json'))),
      'KRM_S16_CLOSURE_COMPLETED_RECEIPT_INVALID');
    if(!c.testMode)verifyAdoption(b,at(c.txRoot,'bundle'),key,r.actual);
    refs[key]=reference(c.root,at(c.txRoot,'stages/'+key+'.json'));
  }
  for(const [rel,h] of Object.entries(p.history))verifyHash(at(c.txRoot,rel),h);
  const failures=p.failures.map(([rel,h])=>{
    const f=read(verifyHash(at(c.txRoot,rel),h));
    check(f.transaction_id===p.transaction&&f.lease_id===p.leaseId&&sameHash(f.bundle_sha256,p.bundle)&&
      f.stage==='native'&&f.result==='STOP_RECOVER','KRM_S16_CLOSURE_FAILURE_CHAIN');
    return reference(c.root,at(c.txRoot,rel));});
  check(['native','assets','web'].every(k=>!fs.existsSync(at(c.txRoot,'stages/'+k+'.json'))&&
      !fs.existsSync(at(c.txRoot,'authority/'+k+'.json')))&&
    fs.readdirSync(at(c.txRoot,'recovery')).every(n=>!n.startsWith('s16-native-')||n==='s16-native-reissue-attempt.json'),
    'KRM_S16_CLOSURE_CHILD_MUTATION_UNPROVEN');
  const intent=read(verifyHash(at(c.txRoot,'stages/native.intent.json'),p.intent));
  const attempt=read(verifyHash(at(c.txRoot,'recovery/s16-native-reissue-attempt.json'),p.attempt));
  check(bound(c,attempt)&&attempt.max_attempts===1&&attempt.journal_revision===6&&
    sameHash(attempt.original_intent.sha256,p.intent)&&sameHash(attempt.original_failure.sha256,p.failures[0][1])&&
    sameHash(attempt.staging.sha256,p.staging),'KRM_S16_CLOSURE_ATTEMPT_CHANGED');
  check(processDead(attempt.executor_claim?.pid),'KRM_S16_CLOSURE_PRIOR_EXECUTOR_ACTIVE');
  verifyHash(at(c.txRoot,'native-authority/preimages.json'),p.staging);
  verifyHash(attempt.admission.path,p.admission);check(sameHash(attempt.admission.sha256,p.admission),
    'KRM_S16_CLOSURE_ADMISSION_CHANGED');
  const payload=bytes(c,b,intent),observed=await health(c,intent);
  return {docs,proof:{schema_version:'krm-s16-failed-closure-proof-v1',result:'PASS',
    transaction_id:p.transaction,lease_id:p.leaseId,bundle_sha256:p.bundle,fencing_generation:p.fence,
    authority:'PC:664b4d2e-8628-40e3-b179-8131181be06d',stage_receipts:refs,failures,
    original_intent:reference(c.root,at(c.txRoot,'stages/native.intent.json')),
    attempt:reference(c.root,at(c.txRoot,'recovery/s16-native-reissue-attempt.json')),
    payload,observed,product_predecessor:p.productId,product_receipt_sha256:p.productReceipt,
    tooling:publishedProof(c),product_mutated:false,runtime_restarted:false}};
}
export async function precheckS16FailedClosure(args) {
  const c=context(args),{proof}=await inspect(c);return proof;
}
const stored=(c,n)=>at(c.txRoot,'failed-closure/'+n+'.json');
const serialize=v=>Buffer.from(JSON.stringify(v,null,2)+'\n');
function cas(c,k,original,target) {
  const f=file(c,k),exists=fs.existsSync(f);
  if(target===null) {
    if(!exists)return false;
    verifyHash(f,original.sha256,'KRM_S16_CLOSURE_CAS_CHANGED:'+k);fs.unlinkSync(f);return true;
  }
  const expected=original.sha256,targetHash=hashBuffer(serialize(target));
  check(exists,'KRM_S16_CLOSURE_CAS_MISSING:'+k);const actual=hash(f);
  if(sameHash(actual,targetHash))return false;
  check(sameHash(actual,expected),'KRM_S16_CLOSURE_CAS_CHANGED:'+k);atomic(f,target);return true;
}
function hashBuffer(bytes){return createHash('sha256').update(bytes).digest('hex');}
function put(c,n,value){const f=stored(c,n);if(fs.existsSync(f))check(sameHash(hash(f),hashBuffer(serialize(value))),'KRM_S16_CLOSURE_RECEIPT_CHANGED');else writeNew(f,value);}
function buildPlan(c,docs,proof,timestamp,originals) {
  const binding={transaction_id:c.pins.transaction,lease_id:c.pins.leaseId,bundle_sha256:c.pins.bundle,
    fencing_generation:c.pins.fence,owner_task_id:KRM.owner};
  const receipt={schema_version:'krm-s16-failed-closure-receipt-v1',...binding,result:'FAILED_NOT_APPLIED',
    original_failures:proof.failures,complete_adopted_stages:proof.stage_receipts,proof,
    product_predecessor:c.pins.productId,product_mutated:false,runtime_restarted:false,
    recovery_consumed:true,storage_retry_forbidden:true,closed_at:timestamp};
  const ref=n=>({path:path.relative(c.root,stored(c,n)).replaceAll('\\','/'),
    sha256:hashBuffer(serialize(n==='receipt'?receipt:terminal))});
  const receiptRef=ref('receipt');
  const terminal={schema_version:'krm-s16-failed-terminal-v1',...binding,result:'FAILED_CLOSED',
    receipt:receiptRef,closed_at:timestamp};
  const terminalRef=ref('terminal');
  const journal={...docs.journal,status:'FAILED_CLOSED',revision:7,updated_at:timestamp,
    failed_closure:receiptRef,terminal_receipt:terminalRef};
  const state={...docs.state,production_drift:'CLOSED',drift_reason:'S16_FAILED_NOT_APPLIED_VERIFIED',
    deployment_lease:'RELEASED',pending_krm_transaction:null,
    last_failed_transaction_closure:{...binding,result:'FAILED_NOT_APPLIED',receipt:receiptRef,terminal_receipt:terminalRef}};
  const releaseIntent={schema_version:'krm-s16-failed-lease-release-intent-v1',...binding,
    expected_lease_sha256:originals.lease.sha256,terminal_receipt:terminalRef};
  const released={schema_version:'krm-s16-failed-lease-released-v1',...binding,result:'RELEASED',
    terminal_receipt:terminalRef,release_intent:{path:path.relative(c.root,stored(c,'release-intent')).replaceAll('\\','/'),
      sha256:hashBuffer(serialize(releaseIntent))}};
  return {schema_version:'krm-s16-failed-closure-intent-v1',...binding,originals,receipt,terminal,
    targets:{journal,state},releaseIntent,released,created_at:timestamp};
}
function validatePlan(c,plan) {
  check(plan?.schema_version==='krm-s16-failed-closure-intent-v1'&&bound(c,plan)&&
    plan.owner_task_id===KRM.owner&&Number.isFinite(Date.parse(plan.created_at)),'KRM_S16_CLOSURE_INTENT_CHANGED');
  const docs={};
  for(const k of Object.keys(meta)) {
    const o=plan.originals?.[k];check(o&&typeof o.raw_base64==='string','KRM_S16_CLOSURE_ORIGINAL_BYTES_MISSING');
    const raw=Buffer.from(o.raw_base64,'base64');
    check(raw.toString('base64')===o.raw_base64&&sameHash(hashBuffer(raw),c.pins[k])&&
      sameHash(o.sha256,c.pins[k])&&equal(JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,'')),o.value),
      'KRM_S16_CLOSURE_ORIGINAL_BYTES_CHANGED');docs[k]=o.value;
  }
  const p=plan.receipt?.proof;
  check(p?.schema_version==='krm-s16-failed-closure-proof-v1'&&bound(c,p)&&p.result==='PASS'&&
    p.authority==='PC:664b4d2e-8628-40e3-b179-8131181be06d'&&p.product_mutated===false&&p.runtime_restarted===false&&
    p.product_predecessor===c.pins.productId&&sameHash(p.product_receipt_sha256,c.pins.productReceipt)&&
    equal(Object.keys(p.stage_receipts||{}).sort(),Object.keys(c.pins.stages).sort())&&
    Object.entries(c.pins.stages).every(([k,h])=>equal(p.stage_receipts[k],{
      path:path.relative(c.root,at(c.txRoot,'stages/'+k+'.json')).replaceAll('\\','/'),sha256:h.toLowerCase()})||
      p.stage_receipts[k]?.path===path.relative(c.root,at(c.txRoot,'stages/'+k+'.json')).replaceAll('\\','/')&&sameHash(p.stage_receipts[k].sha256,h))&&
    p.failures?.length===c.pins.failures.length&&c.pins.failures.every(([f,h],i)=>
      p.failures[i].path===path.relative(c.root,at(c.txRoot,f)).replaceAll('\\','/')&&sameHash(p.failures[i].sha256,h)),
    'KRM_S16_CLOSURE_PROOF_CHANGED');
  check(equal(plan,buildPlan(c,docs,p,plan.created_at,plan.originals)),'KRM_S16_CLOSURE_PLAN_CHANGED');
  return docs;
}
const cuts=['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'];
function progress(c,plan) {
  const paths={...Object.fromEntries(Object.keys(meta).map(k=>[k,file(c,k)])),
    ...Object.fromEntries(cuts.filter(k=>!Object.hasOwn(meta,k)).map(k=>[k,stored(c,k)]))};
  const values={intent:plan,receipt:plan.receipt,terminal:plan.terminal,journal:plan.targets.journal,
    state:plan.targets.state,pending:null,'release-intent':plan.releaseIntent,lease:null,'lease-released':plan.released};
  const expected=Object.fromEntries(Object.keys(paths).map(k=>[k,plan.originals[k]?.sha256??null]));
  const actual=Object.fromEntries(Object.entries(paths).map(([k,f])=>[k,fs.existsSync(f)?hash(f):null]));
  const matches=()=>Object.keys(paths).every(k=>actual[k]===null?expected[k]===null:sameHash(actual[k],expected[k]));
  if(matches())return 0;
  for(let i=0;i<cuts.length;i++) {
    const k=cuts[i];expected[k]=values[k]===null?null:hashBuffer(serialize(values[k]));
    if(matches())return i+1;
  }
  throw Error('KRM_S16_CLOSURE_NONCANONICAL_PROGRESS');
}
export async function closeS16FailedTransaction(args,{lock}={}) {
  const c=context(args);check(typeof lock==='function','KRM_S16_CLOSURE_CANONICAL_LOCK_REQUIRED');
  const {assertV2TransactionAuthority}=await import('./krm-v2-authority.mjs');assertV2TransactionAuthority({...args,owner:args.owner||KRM.owner});
  const done=stored(c,'lease-released');
  if(fs.existsSync(done)) {
    const plan=read(stored(c,'intent'));validatePlan(c,plan);progress(c,plan);
    verifyS16FailedClosureTerminal(c.root,c.txRoot,read(file(c,'journal')),{testMode:c.testMode,pins:c.pins});
    check(!fs.existsSync(file(c,'lease'))&&!fs.existsSync(file(c,'pending')),
      'KRM_S16_CLOSURE_FOREIGN_LEASE');
    await inspect(c,null,plan.originals);
    return {result:'ALREADY_FAILED_CLOSED',transaction_id:c.pins.transaction,lease:'RELEASED',pending:null};
  }
  const unlock=lock({root:c.root,txRoot:c.txRoot,transactionId:c.pins.transaction});
  try {
    const own=read(at(c.txRoot,'executor.lock.json')).token,ip=stored(c,'intent');
    let plan;
    if(!fs.existsSync(ip)) {
      const {docs,proof}=await inspect(c,own);const timestamp=now();
      const originals=Object.fromEntries(Object.entries(docs).map(([k,value])=>[k,{sha256:hash(file(c,k)),value,
        raw_base64:fs.readFileSync(file(c,k)).toString('base64')}]));
      plan=buildPlan(c,docs,proof,timestamp,originals);validatePlan(c,plan);noActors(c,own);put(c,'intent',plan);
      await args.afterDurable?.('intent');
    } else {
      plan=read(ip);validatePlan(c,plan);progress(c,plan);
      const {proof}=await inspect(c,own,plan.originals);
      check(equal(proof.stage_receipts,plan.receipt.complete_adopted_stages)&&equal(proof.failures,plan.receipt.original_failures),
        'KRM_S16_CLOSURE_RESUME_CHAIN_CHANGED');
    }
    // Only an ordered durable prefix is resumable. Missing lease/pending early
    // in the sequence, forged targets and changed original bytes fail closed.
    const operations={receipt:()=>put(c,'receipt',plan.receipt),terminal:()=>put(c,'terminal',plan.terminal),
      journal:()=>cas(c,'journal',plan.originals.journal,plan.targets.journal),
      state:()=>cas(c,'state',plan.originals.state,plan.targets.state),pending:()=>cas(c,'pending',plan.originals.pending,null),
      'release-intent':()=>put(c,'release-intent',plan.releaseIntent),lease:()=>cas(c,'lease',plan.originals.lease,null),
      'lease-released':()=>put(c,'lease-released',plan.released)};
    for(let n=progress(c,plan);n<cuts.length;n++) {
      noActors(c,own);check(progress(c,plan)===n,'KRM_S16_CLOSURE_PROGRESS_CHANGED');
      const key=cuts[n];operations[key]();await args.afterDurable?.(key);
    }
    verifyS16FailedClosureTerminal(c.root,c.txRoot,read(file(c,'journal')),{testMode:c.testMode,pins:c.pins});
    return {result:'FAILED_CLOSED',transaction_id:c.pins.transaction,journal_revision:7,fence:c.pins.fence,
      lease:'RELEASED',pending:null,receipt:reference(c.root,stored(c,'receipt')),
      product_mutated:false,runtime_restarted:false};
  } finally {unlock();}
}
export function verifyS16FailedClosureTerminal(root,txRoot,j,{testMode=false,pins=livePins}={}) {
  check(testMode||pins===livePins,'KRM_S16_CLOSURE_PINS_TEST_ONLY');
  const c={root,txRoot,pins,testMode};
  return verifyS16TerminalData(c,j,p=>read(at(root,p)),p=>hash(at(root,p)));
}
// The same strict terminal verifier can consume hash-verified, sealed copies.
// No supplied packet can replace the pinned S16 authority or invent a new fence.
export function verifyS16FailedClosurePacket(packet,load,{testMode=false,pins=livePins}={}) {
  check(testMode||pins===livePins,'KRM_S16_CLOSURE_PINS_TEST_ONLY');
  check(Array.isArray(packet)&&packet.length>0&&new Set(packet.map(r=>r.original_path??r.path)).size===packet.length,'KRM_S16_PACKET_INVALID');
  const byPath=new Map(packet.map(r=>[r.original_path??r.path,r]));
  const get=p=>{const ref=byPath.get(p);check(ref,'KRM_S16_PACKET_MISSING:'+p);return {ref,value:load(ref)};};
  // Only logical paths are used here. The load callback owns exact-byte verification.
  const root=path.resolve('.'),txRoot=transactionPath(root,pins.transaction),prefix='.local/ro-stack/krm-transactions/'+pins.transaction+'/';
  return verifyS16TerminalData({root,txRoot,pins,testMode},get(prefix+'journal.json').value,p=>get(p).value,p=>get(p).ref.sha256);
}
export function s16FailedClosurePacket(root,transactionId,options={}) {
  const tx=transactionPath(root,transactionId),j=read(at(tx,'journal.json'));
  const r=verifyS16FailedClosureTerminal(root,tx,j,options);
  const files=['journal.json','bundle/bundle.json','failed-closure/intent.json','failed-closure/receipt.json',
    'failed-closure/terminal.json','failed-closure/release-intent.json','failed-closure/lease-released.json'].map(p=>reference(root,at(tx,p)));
  return [...new Map([...files,...r.original_failures,...Object.values(r.complete_adopted_stages)].map(r=>[r.path,r])).values()];
}
function verifyS16TerminalData(c,j,load,artifactHash) {
  const {root,txRoot,pins}=c,prefix=path.relative(root,txRoot).replaceAll('\\','/')+'/';
  const verified=ref=>{check(ref&&sameHash(artifactHash(ref.path),ref.sha256),'KRM_EVIDENCE_HASH_CHANGED');return load(ref.path);};
  const r=verified(j.failed_closure),t=verified(j.terminal_receipt),
    rel=load(prefix+'failed-closure/lease-released.json'),i=load(prefix+'failed-closure/intent.json');
  validatePlan(c,i);
  check(transactionPath(root,pins.transaction)===txRoot&&bound(c,j),'KRM_S16_FAILED_TERMINAL_IDENTITY');
  const match=v=>bound(c,v)&&v.owner_task_id===KRM.owner;
  check(j.status==='FAILED_CLOSED'&&j.revision===7&&match(r)&&match(t)&&match(rel)&&match(i)&&
    r.result==='FAILED_NOT_APPLIED'&&r.product_mutated===false&&r.runtime_restarted===false&&
    r.storage_retry_forbidden===true&&t.result==='FAILED_CLOSED'&&equal(t.receipt,j.failed_closure)&&
    equal(rel.terminal_receipt,j.terminal_receipt)&&rel.result==='RELEASED'&&
    equal(j.stages,i.originals.journal.value.stages)&&equal(i.receipt,r)&&equal(i.terminal,t)&&
    equal(j,i.targets.journal)&&equal(rel,i.released)&&
    sameHash(artifactHash(prefix+'bundle/bundle.json'),pins.bundle),'KRM_S16_FAILED_TERMINAL_INVALID');
  check(equal(verified(rel.release_intent),i.releaseIntent),'KRM_S16_FAILED_RELEASE_INVALID');
  for(const ref of [...r.original_failures,...Object.values(r.complete_adopted_stages)])verified(ref);
  return r;
}
