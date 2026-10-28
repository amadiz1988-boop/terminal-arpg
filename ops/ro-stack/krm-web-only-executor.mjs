// G95 actions of the canonical KRM executor. Shared lease, transaction directory,
// journal, lock, receipts and Dashboard deployment implementation remain canonical.
import fs from 'node:fs'; import {G145_CLOSURE,G145_SERVICE,G145_ROLLBACK,isG145Incident as g145,g145ClosurePhase,g145RecoveryState,verifyG145ServiceIncident} from './krm-g145-failed-closure.mjs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {KRM,restoreKrmSealBinding} from './krm-release-identity.mjs';
import {KRM_LEASE,KRM_PENDING} from './krm-successor-contract.mjs';
import {STATE,check,equal,sameHash,hash,read,at,now,writeNew,atomic,reference,verifyReference,
  verifyHistoryReference,isSealedHubPayload,verifySealedPayload,assertRoot,assertFiles,assertRuntime,transactionPath,assertNoLiveTransaction} from './krm-executor-contract.mjs';
import {precheckCompositePredecessor,inspectAppliedRolloverHistory} from './krm-rollover-admission.mjs';
import {verifyFailedClosureTerminal as verifyS16FailedClosureTerminal,failedClosurePacket as s16FailedClosurePacket} from './krm-g95-failed-closure.mjs';
import {lockExecutor} from './krm-release-executor.mjs';
import {G95,assertG95WebOnlyScope,readV2InheritedAssetProof} from './krm-web-only-admission.mjs';
import {releaseProfile,assertReleaseScope,V2_MODE,validateReleaseData,fixedExecutorIdentity,dataHash,isPrivateAddition,privateAdditionRow,validatePrivateAddition,validatePrivateAdditionPackage,G121_PRIVATE,G90_PRIVATE,privateAdditionProfile} from './krm-release-data.mjs';
import {validateHeader,manifestDigest,mutationRows,readManifest,git} from './web-complete-manifest.mjs';
import {runtimeClosure} from './manifest-runtime-closure.mjs';
import {prepareWebCandidateFiles,assertWebCandidateSourceRoot} from './krm-web-candidate-sources.mjs';
import {verifyAbortSqlState} from './krm-abort.mjs';
import {verifyDashboardCallerProof,verifyLiveDashboardOwnership,assertDashboardCurrentIdentity} from './krm-launch-ownership.mjs';
import {windowsPowerShellEnv} from './legacy-production-baseline.mjs';
import {dashboardManifestArgs,assertDashboardEntryArguments} from './krm-dashboard-entry.mjs';
import {assertRuntimeSupportEvidence} from './web-runtime-source-policy.mjs';
import {REBOOT_ACTIONS,rebootEvidence,rebootProductEvidence,assertRebootReceipt,lifecycleView,lifecyclePlan,procdumpAttached,
  LIFECYCLE_SCHEMA,LIFECYCLE_MAX_ATTEMPTS,continuationDashboardOwnership,REBOOT_POLICY_SCHEMA,resolveRebootPolicy} from './krm-post-reboot-reconciliation.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),toolingRoot=path.resolve(here,'../..');
const toolingRef='refs/heads/codex/g8l95-web-only-governance-v1';
import {validateCutover,canonicalLiveAuthority,validateContinuationAuthority,releaseReceiptIdentity,TOOLING_REF,G106_RECOVERY,G106_SERVICE,G106_SERVICE_RECONCILIATION,G106_ROLLBACK_CONTINUATION,G114_RECOVERY,G114_SERVICE,G114_F34_RECOVERY} from './krm-v2-authority.mjs';
import {adoptionBridgeTooling,adoptionReceiptIdentity} from './krm-g95-tooling-adoption.mjs';
import {verifyFrozenTerminalIntent,TERMINAL_RESUME_CLAIM,G95_TERMINAL_RESUME_SCHEMA} from './krm-g95-terminal-resume.mjs';
import {terminalPrefixIndex,profileValidation,verifyTerminalResume} from './krm-accelerator-evidence.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const exists=fs.existsSync;
const observedFiles=(c,rows)=>c.validationProfile.measureSync('complete_file_hashing',()=>assertFiles(c.root,rows));
const phaseSync=(p,stage,fn)=>typeof p?.phaseSync==='function'?p.phaseSync(stage,fn):fn();
const phase=(p,stage,fn)=>typeof p?.phase==='function'?p.phase(stage,fn):fn();
const admitScope=(c,m,a)=>{
  if(c.profile.mode!==V2_MODE)return assertG95WebOnlyScope(m,a);
  const result=assertReleaseScope(m,a);
  if(c.profile.sha===G95.sha)check(equal([...c.profile.replaced].sort(),[...G95.replaced].sort())&&
    equal([...c.profile.added].sort(),[...G95.added].sort())&&c.profile.deleted.length===0,'V2_G95_EXACT_UI_SCOPE_REQUIRED');
  return result;
};
const format=(c,s)=>c.profile.mode===V2_MODE?s.replaceAll('g95','v2'):s;
const serial=v=>JSON.stringify(v,null,2)+'\n';
const external=(file,sha)=>{check(path.isAbsolute(file||'')&&sameHash(hash(file),sha),'G95_INPUT_HASH_CHANGED');return read(file);};
const outside=(root,file)=>{
  check(path.isAbsolute(file||''),'G95_ABSOLUTE_OUTPUT_REQUIRED');const resolved=path.resolve(file);
  check(resolved.toLowerCase()!==root.toLowerCase()&&!resolved.toLowerCase().startsWith(root.toLowerCase()+path.sep),'G95_OUTPUT_MUST_BE_OUTSIDE_PRODUCTION');
  for(let p=resolved;;p=path.dirname(p)){if(exists(p))check(!fs.lstatSync(p).isSymbolicLink(),'G95_OUTPUT_REPARSE_FORBIDDEN');if(path.dirname(p)===p)break;}
  return resolved;
};
const refAbs=file=>({path:path.resolve(file),sha256:hash(file)});
const verifyAbs=r=>external(r?.path,r?.sha256);
function archiveExact(source,target,sha256){
  check(sameHash(hash(source),sha256),'G95_ARCHIVE_INPUT_CHANGED');
  if(exists(target)){check(sameHash(hash(target),sha256),'G95_ARCHIVE_CHANGED');return refAbs(target);}
  fs.mkdirSync(path.dirname(target),{recursive:true});const partial=target+'.'+randomUUID()+'.partial',fd=fs.openSync(partial,'wx');
  try{fs.writeFileSync(fd,fs.readFileSync(source));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  check(sameHash(hash(partial),sha256),'G95_ARCHIVE_BYTES_CHANGED');fs.linkSync(partial,target);fs.unlinkSync(partial);return refAbs(target);
}
function context(args){
  const validationProfile=args.validationProfile??profileValidation();
  const root=assertRoot(args.root,args.testMode===true);
  check(typeof args.owner==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(args.owner),'G95_OWNER_REQUIRED');
  check(!args.adapter||args.testMode===true,'G95_ISOLATED_ADAPTER_ONLY');
  check((!args.recoveryPins&&!args.servicePins&&!args.reconciliationPins&&!args.rollbackPins)||args.testMode===true,'G106_RECOVERY_PINS_TEST_ONLY');
  const txRoot=transactionPath(root,args.transactionId);
  const file=exists(at(txRoot,'manifest.json'))?at(txRoot,'manifest.json'):args.manifestFile;
  const data=file?read(file):null;
  const releaseData=data?.promotion_mode===V2_MODE?data.release_data:args.releaseData;
  const profile=releaseData?releaseProfile(releaseData):G95;
  let liveTooling=null;
  if(args.postRebootContinuation){
    check(profile.mode===V2_MODE&&REBOOT_ACTIONS.includes(args.action),'REBOOT_ACTION_FORBIDDEN');
    if(args.testMode){
      const r=args.continuationAuthority;
      check(r?.authority&&r?.facts&&/^[a-f0-9]{40}$/i.test(r.authoritySha||''),'REBOOT_TEST_AUTHORITY_REQUIRED');
      liveTooling=validationProfile.measureSync('authority_reload',()=>({...validateContinuationAuthority(releaseData,r.authority,r.facts,args.action),authority_sha:r.authoritySha}));
    }
  }
  if(!args.testMode){
    check(profile.mode===V2_MODE,'V2_LEGACY_ENTRY_NOT_DEPLOYABLE');
    validateCutover(releaseData);
    check(releaseData.release_id===args.transactionId&&releaseData.owner_task_id===args.owner,'V2_RELEASE_OWNER');
    liveTooling=validationProfile.measureSync('authority_reload',()=>phaseSync(validationProfile,'web_authority',()=>canonicalLiveAuthority(releaseData,{continuationAction:args.postRebootContinuation?args.action:undefined,recoveryAction:args.action??args.phase})));
  }
  return {...args,root,txRoot,profile,releaseData,validationProfile,liveTooling:structuredClone(liveTooling)};
}
function published(root,ref,sha){
  check(git(root,'rev-parse','HEAD')===sha&&!git(root,'status','--porcelain=v1','--untracked-files=all'),'G95_SOURCE_NOT_CLEAN_EXACT');
  check(git(root,'remote','get-url','origin')==='https://github.com/amadiz1988-boop/terminal-arpg.git','G95_REMOTE_CHANGED');
  const r=spawnSync('git',['ls-remote','--exit-code','origin',ref],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000});
  check(!r.error&&r.status===0&&r.stdout.trim().split(/\s+/)[0]===sha,'G95_UNPUBLISHED_SOURCE');
  return {sha,ref,root:path.resolve(root)};
}
// Read exact immutable private Git objects. No checkout, filters or public source relabel.
export function verifyWebPrivateRemote(run,a){
  // The validated release pins the repository; a private bare store need not
  // configure a local origin alias. Require the exact requested ref and SHA.
  check(run(['ls-remote','--exit-code',a.repository,a.ref])===a.sha+'\t'+a.ref,'V2_PRIVATE_UNPUBLISHED');
}
export function readWebPrivateAddition(c,m,{verifyRemote=true}={}){
  const d=m.release_data;if(!isPrivateAddition(d))return null;
  check(verifyRemote||c.testMode===true,'V2_PRIVATE_REMOTE_REQUIRED');
  const a=validatePrivateAddition(d),root=m.private_asset_source_root;
  check(path.isAbsolute(root||''),'V2_PRIVATE_SOURCE_ROOT');
  const contractFile=m.private_asset_read_contract?.path??c.privateReadContract;
  check(path.isAbsolute(contractFile||''),'V2_PRIVATE_READ_CONTRACT_REQUIRED');
  const contractBytes=fs.readFileSync(contractFile);
  check(sameHash(digest(contractBytes),a.read_contract)&&(!m.private_asset_read_contract||sameHash(m.private_asset_read_contract.sha256,a.read_contract)),'V2_PRIVATE_READ_CONTRACT_HASH');
  const contract=JSON.parse(contractBytes),env=contract.processEnvironment;
  check(equal(Object.keys(env).sort(),['GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_OBJECT_DIRECTORY','GIT_OPTIONAL_LOCKS'])&&
    env.GIT_OPTIONAL_LOCKS==='0'&&path.isAbsolute(env.GIT_OBJECT_DIRECTORY)&&env.GIT_ALTERNATE_OBJECT_DIRECTORIES.split(path.delimiter).every(p=>path.isAbsolute(p))&&
    path.resolve(a===G121_PRIVATE?contract.commands[0].argv[2]:contract.candidate?.gitDir??'')===path.resolve(root),'V2_PRIVATE_READ_CONTRACT_ROOT');
  const run=(args,binary=false,input)=>{const result=spawnSync('git',args,{cwd:root,windowsHide:true,timeout:30000,input,
    env:{...process.env,...env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'},maxBuffer:32*1024*1024,...(binary?{}:{encoding:'utf8'})});
    check(!result.error&&result.status===0,'V2_PRIVATE_GIT_SOURCE');return binary?result.stdout:result.stdout.trim();};
  check(run(['rev-parse',a.sha+'^'])===a.parent,'V2_PRIVATE_PARENT');
  if(verifyRemote)verifyWebPrivateRemote(run,a);
  const blob=p=>run(['cat-file','blob',a.sha+':'+p],true);
  const manifest=validatePrivateAdditionPackage(d,blob('krm/v1/manifest/manifest.json'),blob('krm/v1/asset-package.json'));
  const rows=new Map(manifest.assets.map(x=>[x.relative_path,x]));
  for(const row of d.inventory.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE')){
    const pin=rows.get(row.path);check(pin&&pin.size===row.size&&sameHash(pin.sha256,row.sha256),'V2_PRIVATE_COMPLETE_MANIFEST');}
  const payload=new Map();
  if(d.private_assets.addition?.profile==='world-tree-gacha-v1-private-assets'){
    const batch=run(['cat-file','--batch'],true,Buffer.from(a.rows.map(r=>a.sha+':krm/v1/assets/'+r.path).join('\n')+'\n'));let offset=0;
    for(const pin of a.rows){
      const end=batch.indexOf(10,offset),header=batch.subarray(offset,end).toString('ascii').match(/^[a-f0-9]{40,64} blob (\d+)$/);
      check(end>=offset&&header&&Number(header[1])===pin.size,'V2_PRIVATE_SOURCE_BYTES');
      const bytes=batch.subarray(end+1,end+1+pin.size);offset=end+2+pin.size;
      check(batch[offset-1]===10&&bytes.length===pin.size&&sameHash(digest(bytes),pin.sha256),'V2_PRIVATE_SOURCE_BYTES');payload.set(pin.path,bytes);
    }
    check(offset===batch.length,'V2_PRIVATE_SOURCE_BYTES');
  }else for(const pin of a.rows){const bytes=blob('krm/v1/assets/'+pin.path);
    check(bytes.length===pin.size&&sameHash(digest(bytes),pin.sha256),'V2_PRIVATE_SOURCE_BYTES');payload.set(pin.path,bytes);}
  return {proof:{sha:a.sha,ref:a.ref,repository:a.repository,manifest_sha256:a.manifest,package_sha256:a.package,
    rows:a.rows,read_contract:{path:path.resolve(contractFile),sha256:a.read_contract},remote_verified:verifyRemote},payload};
}
function sources(c,m){return c.validationProfile.measureSync('git_materialization_checks',()=>sourceObservation(c,m));}
function sourceObservation(c,m){
  if(c.testMode&&c.adapter?.sources)return c.adapter.sources(m);
  const sourceRoot=path.resolve(m.source_root),source=published(sourceRoot,c.profile.ref,c.profile.sha),privateAssets=readWebPrivateAddition(c,m);
  const tooling=c.liveTooling?{sha:c.liveTooling.executor_sha,ref:TOOLING_REF,root:toolingRoot}:published(toolingRoot,toolingRef,git(toolingRoot,'rev-parse','HEAD'));
  for(const p of c.profile.paths){
    if(privateAdditionRow(m.release_data,p))continue;
    if(c.profile.deleted?.includes(p)){
      const absent=spawnSync('git',['cat-file','-e',c.profile.sha+':'+p],{cwd:sourceRoot,windowsHide:true});
      check(absent.status!==0&&!absent.error,'V2_DELETION_NOT_IN_SOURCE');continue;
    }
    const result=spawnSync('git',['cat-file','--filters',c.profile.sha+':'+p],{cwd:sourceRoot,windowsHide:true,maxBuffer:16*1024*1024});
    check(result.status===0&&!result.error&&sameHash(digest(result.stdout),m.files.find(r=>r.path===p)?.sha256),'G95_GIT_MATERIALIZATION_CHANGED:'+p);
  }
  return {source,tooling,...(privateAssets?{private_assets:privateAssets.proof}:{})};
}
function closure(c,m){
  if(c.testMode&&c.adapter?.closure)return c.adapter.closure(m);
  const r=runtimeClosure(m,m.candidate_root,c.root,true);
  check(r.candidate_source_closure&&r.post_deploy_import_closure&&r.runtime_delivery_closure,'G95_RUNTIME_CLOSURE_FAILED');
  return r;
}
function candidate(m){
  check(path.isAbsolute(m.candidate_root||'')&&path.isAbsolute(m.source_root||''),'G95_SOURCE_ROOT_REQUIRED');
  for(const r of m.files){const f=at(m.candidate_root,r.path);check(sameHash(hash(f),r.sha256)&&fs.statSync(f).size===r.size,'G95_CANDIDATE_BYTES_CHANGED:'+r.path);}
}
function testEvidence(c,m){
  const r=external(c.testsFile,c.testsSha256);
  check(r.schema_version===format(c,'g95-source-browser-tests-v1')&&r.web_sha===c.profile.sha&&r.owner_task_id===c.owner&&
    r.pass===true&&Number.isSafeInteger(r.source_test_count)&&r.source_test_count>0&&r.protected_login_select==='PASS'&&
    ['desktop','mobile'].every(k=>r[k]?.pass===true&&r[k].browser_observed===true&&r[k].control_count>0)&&
    Array.isArray(r.evidence)&&r.evidence.length>0,'G95_SOURCE_BROWSER_TESTS_REQUIRED');
  for(const e of r.evidence)check(path.isAbsolute(e.path||'')&&sameHash(hash(e.path),e.sha256),'G95_TEST_EVIDENCE_CHANGED');
  supportEvidence(c,m,r,'source');
  return {reference:refAbs(c.testsFile),result:r};
}
function supportEvidence(c,m,r,phase){
  if(c.profile.mode!==V2_MODE)return;
  assertRuntimeSupportEvidence(m.release_data,r,phase,{
    readEvidence:(ref,json=true)=>{
      check(path.isAbsolute(ref?.path||'')&&fs.statSync(ref.path).size<=8*1024*1024&&
        sameHash(hash(ref.path),ref.sha256),'V2_FORMATTER_EVIDENCE_CHANGED');
      return json?read(ref.path):fs.readFileSync(ref.path,'utf8');
    },
    deployedHash:p=>hash(at(c.root,p)),
  });
}
async function baseline(c){
  if(c.testMode&&c.adapter?.baseline)return c.adapter.baseline();
  const overlays=c.releaseData?.cutover?{web_overlays:c.releaseData.cutover.web_overlay_chain}:c.overlaysFile?read(c.overlaysFile):read(at(toolingRoot,'docs/project-control/ci824-login-select-web-overlays.json'));
  const p=precheckCompositePredecessor(c.root,overlays.web_overlays,{details:true,self:c.executing?c.transactionId:null,
    releaseData:c.releaseData??null,closureOptions:c.testMode?{testMode:true,pins:c.adapter?.closurePins,...c.adapter?.historyOptions}:{}});
  const a=p.authority;
  if(a.web_only)return {state:a.state,state_sha256:hash(at(c.root,STATE)),product:a.chain.last,
    current_fence:p.current_fence,transaction:structuredClone(c.releaseData.predecessor.transaction),
    failed_closure:p.failed_closure,baseline:a.chain.files,absent:a.chain.absent,source_layers:a.chain.source_layers,...a.web_only};
  const b=a.base_bundle,j=verifyReference(c.root,a.base_journal);
  const history=inspectAppliedRolloverHistory(c.root,b,j,j.lease,a.base_bundle_ref.sha256,a.base_spec.transaction_id,
    a.direct?{evidenceClosure:a.history_contract.rollover.evidence_closure,contract:a.history_contract}:{});
  const refs=[a.base_journal,a.base_bundle_ref,...Object.values(a.terminal||{}),...history,...a.overlays.flatMap(o=>[o.final_receipt,o.closed,o.lease_released,o.dashboard_receipt,...(o.consumed_failed_evidence||[])])];
  const oldManifest=verifyReference(at(c.root,'.local/ro-stack/krm-transactions/'+a.base_spec.transaction_id+'/bundle'),b.manifest);
  const asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,oldManifest[k]]));
  const private_base_root=oldManifest.private_asset_base_package_root;
  const source_layers=(a.chain.source_layers??[{...a.chain.last,asset_sha:b.release.asset_sha,files:a.chain.files}])
    .map(layer=>({...layer,asset_identity:layer.asset_identity??asset_identity,private_base_root}));
  const transaction=p.failed_closure?(()=>{const j=read(at(transactionPath(c.root,p.failed_closure.transaction_id),'journal.json'));return {transaction_id:j.transaction_id,fence:p.current_fence,revision:j.revision,status:j.status,receipt_sha256:j.terminal_receipt.sha256};})():{transaction_id:a.chain.last.transaction_id,fence:p.current_fence,revision:read(at(transactionPath(c.root,a.chain.last.transaction_id),'journal.json')).revision,status:'FINALIZED',receipt_sha256:a.chain.last.final_receipt.sha256};
  return {state:a.state,state_sha256:hash(at(c.root,STATE)),product:a.chain.last,current_fence:p.current_fence,transaction,
    failed_closure:p.failed_closure,baseline:a.chain.files,native:b.native,config:p.effective_config||b.config||[],sql:b.sql,
    ...(b.producer_binding?{sql_contract:a.base_bundle_ref}:{}),
    absent:a.chain.absent,release:b.release,history:refs,asset_identity,private_base_root,source_layers};
}
// Read-only baseline path shared by prepare/precheck and bounded diagnostics.
export {baseline as readWebPredecessorBaseline};
// Baseline/admission supplies the hash-bound bundle reference. Never infer a
// current schema contract from caller rows or their count; restore its seal.
export async function readWebSqlState(c,b){
  check(!c.adapter||c.testMode===true,'G95_ISOLATED_ADAPTER_ONLY');
  let contract=KRM;
  if(b.sql_contract){
    const bundle=verifyReference(c.root,b.sql_contract);
    check(equal(bundle.sql,b.sql)&&equal(bundle.release,b.sql_release??b.release),'G95_SQL_CONTRACT_CHANGED');
    contract=restoreKrmSealBinding(bundle,path.dirname(at(c.root,b.sql_contract.path)),verifyReference).contract;
  }
  check(Array.isArray(b.sql)&&b.sql.length===contract.sql.length&&b.sql.every((r,i)=>
    r.path===contract.sql[i].path&&(c.testMode&&!b.sql_contract||sameHash(r.sha256,contract.sql[i].git_blob_sha256))),
    'G95_SQL_CONTRACT_CHANGED');
  const sql=c.testMode&&c.adapter?await c.adapter.sql():
    await (await import('./krm-authority-adapter.mjs')).inspectKrmAppliedSql(c.root,contract);
  verifyAbortSqlState({product:{sql:b.sql},contract,testMode:c.testMode,currentV2:!!b.sql_contract},sql,'G95_SQL_CLASSIFICATION_FAILED');
  return sql;
}
function nativeIdentity(root,s,down=false){
  if(down)check((s?.dashboard_pid===0&&s.counts?.dashboard===0||down==='ALLOW_UNHEALTHY_DASHBOARD'&&
    s?.counts?.dashboard===1&&s.dashboard_pid>0&&s.services?.dashboard?.pid===s.dashboard_pid)&&s.database_pid>0&&s.counts.database===1&&s.services?.database?.pid===s.database_pid&&
    s.openkore_runtime_count===0&&s.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES'&&
    ['login','char','map'].every(n=>s.counts[n]===1&&s.pids[n]>0&&equal(s.native_port_owners?.[n],[s.pids[n]])),'G106_SERVICE_NATIVE_RUNTIME');
  else assertRuntime(s);
  check(s.launcher_pids?.length===0&&s.lifecycle_lock_present===false&&s.procdump_receipt?.procdumpAttachStatus==='ATTACHED','G95_RUNTIME_NOT_STABLE');
  return Object.fromEntries(['login','char','map'].map(n=>{
    const p=s.processes?.[n],exe=at(root,'.local/ro-stack/rathena/'+n+'-server.exe');
    check(p?.pid===s.pids[n]&&p.in_any_job===false&&Number.isFinite(Date.parse(p.started_at))&&
      path.resolve(p.executable_path||'').toLowerCase()===exe.toLowerCase(),'G95_NATIVE_PROCESS_IDENTITY_CHANGED');
    return [n,{pid:p.pid,started_at:p.started_at,executable_path:exe,sha256:hash(exe)}];
  }));
}
// Each read-only probe closes its connection: synchronous history verification
// can outlast server keep-alive while Node has not processed the socket close.
export async function probeG95Health(baseUrl='http://127.0.0.1:8788'){
  for(const url of ['/api/health','/api/internal/probe']){
    const r=await fetch(baseUrl+url,{headers:{Connection:'close'},signal:AbortSignal.timeout(10000)});
    check(r.ok&&(await r.json()).ok===true,'G95_WEB_HEALTH_FAILED');
  }
}
async function health(c,b){
  let s;
  if(c.testMode&&c.adapter){s=await c.adapter.snapshot();check((await c.adapter.web()).ok===true,'G95_WEB_HEALTH_FAILED');}
  else {
    const {runtimeAdapter}=await import('./deploy-native-candidate.mjs');
    s=await runtimeAdapter(c.root,c.owner,'READ_ONLY_G95')('snapshot');
    await probeG95Health();
  }
  const native=nativeIdentity(c.root,s);
  const sql=await readWebSqlState(c,b);
  observedFiles(c,[...b.native,...b.config,...b.absent]);
  return {native,runtime:s,sql};
}
function historical(c,b){return c.validationProfile.measureSync('history_reconstruction',()=>historicalObservation(c,b));}
function historicalObservation(c,b){
  for(const r of b.history)isSealedHubPayload(r.original_path??r.path)?verifySealedPayload(c.root,r,r.size):verifyHistoryReference(c.root,r);
  if(b.failed_closure){
    const tx=transactionPath(c.root,b.failed_closure.transaction_id),j=read(at(tx,'journal.json'));
    verifyS16FailedClosureTerminal(c.root,tx,j,c.testMode?{testMode:true,pins:c.adapter?.closurePins,...c.adapter?.historyOptions}:{});
    check(equal(j.failed_closure,b.failed_closure.receipt)&&equal(j.terminal_receipt,b.failed_closure.terminal_receipt),'G95_FAILED_CLOSURE_CHAIN_CHANGED');
  }
}
function manifest(c){const m=external(c.manifestFile,c.manifestSha256);validateHeader(m);
  check(m.promotion_mode===c.profile.mode&&m.web_only_governance?.transaction_id===c.transactionId&&path.resolve(m.production_root)===c.root,'G95_MANIFEST_TRANSACTION_CHANGED');return m;}
export async function precheckG95(args){
  const c=context(args);if(!c.testMode)for(const rollbackContinuation of [null,false,true])assertDashboardEntryArguments(at(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),dashboardManifestArgs({manifest:c.manifestFile,root:c.root,owner:c.owner,transactionId:c.transactionId,v2:c.profile.mode===V2_MODE,rollback:rollbackContinuation!==null,rollbackContinuation:rollbackContinuation===true,receiptPath:'receipt.json'}));
  const m=manifest(c),b=await baseline(c);
  const scope=admitScope(c,m,{owner:c.owner,product:b.product,current_fence:b.current_fence,
    native_sha:b.release.native_sha,asset_sha:b.release.asset_sha,baseline:b.baseline});
  check(b.asset_identity&&(isPrivateAddition(m.release_data)?
    m.asset_release===privateAdditionProfile(m.release_data).tag&&sameHash(m.asset_manifest_sha256,privateAdditionProfile(m.release_data).manifest)&&sameHash(m.asset_package_sha256,privateAdditionProfile(m.release_data).package):
    Object.entries(b.asset_identity).every(([k,v])=>m[k]===v)),'G95_ASSET_RELEASE_IDENTITY_CHANGED');
  if(c.profile.mode===V2_MODE){
    const d=validateReleaseData(m.release_data);assertV2Identity(c,m);
    check(d.predecessor.product.receipt_sha256===b.product.final_receipt.sha256&&
      equal(d.predecessor.transaction,b.transaction),'V2_STALE_TRANSACTION');
    check(d.private_assets.manifest_sha256===m.asset_manifest_sha256&&d.private_assets.package_sha256===m.asset_package_sha256&&
      (isPrivateAddition(d)||d.sources.assets.sha===b.release.asset_sha),'V2_PRIVATE_IDENTITY');
    if(d.cutover){
      validateCutover(d);
      check(dataHash(b.sql)===d.cutover.sql_identity&&dataHash(b.config||[])===d.cutover.config_identity,'V2_SQL_CONFIG_IDENTITY');
      check(dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))===d.cutover.rollback.preimages_sha256,'V2_ROLLBACK_IDENTITY');
    }
  }
  historical(c,b);candidate(m);const source=sources(c,m),tests=testEvidence(c,m),graph=closure(c,m);
  observedFiles(c,[...m.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256})),...(m.removed_files||[]).map(r=>({path:r.path,sha256:r.before_sha256}))]);
  const h=await health(c,b);
  check(!exists(at(c.root,KRM_LEASE))&&!exists(at(c.root,KRM_PENDING))&&sameHash(hash(at(c.root,STATE)),b.state_sha256),'G95_PRECHECK_STATE_OR_LEASE_CHANGED');
  return {schema_version:format(c,'krm-g95-admission-v1'),eligible:true,transaction_id:c.transactionId,owner_task_id:c.owner,
    manifest:refAbs(c.manifestFile),manifest_digest:m.manifest_digest,source,tests,baseline:b,scope,
    native_identity:h.native,runtime:h.runtime,sql:h.sql,runtime_closure:{pass:graph.post_deploy_import_closure},
    admitted_at:now(),production_touched:false,test_mode:c.testMode===true};
}
function assertV2Identity(c,m){
  if(c.profile.mode!==V2_MODE)return;
    const d=validateReleaseData(m.release_data);
    if(c.postRebootContinuation){
      check(d.digest===c.releaseData.digest&&c.liveTooling?.historical_executor_sha===d.cutover.executor_exact_sha,
        'REBOOT_HISTORICAL_EXECUTOR_CHANGED');return;
    }
    if(!c.testMode){canonicalLiveAuthority(d,{recoveryAction:c.action??c.phase});return;}
    const auth=c.releaseAuthority;
    check(auth&&auth.manifest_digest===d.digest&&auth.owner_task_id===c.owner&&auth.release_id===c.transactionId&&
      equal(auth.sources,d.sources)&&auth.task_status==='ACTIVE'&&auth.clean===true&&auth.tracked===true&&auth.published===true,
      'V2_SOURCE_AUTHORITY');
    check(d.executor.sha256===fixedExecutorIdentity(toolingRoot).sha256&&auth.executor_sha256===d.executor.sha256,'V2_EXECUTOR_CHANGED');
}
function persisted(c){
  const p=read(at(c.txRoot,'web-only-plan.json')),a=verifyAbs(p.admission),m=verifyAbs(p.manifest);
  check(p.schema_version===format(c,'krm-g95-plan-v1')&&a.eligible===true&&a.schema_version===format(c,'krm-g95-admission-v1')&&
    a.transaction_id===c.transactionId&&a.owner_task_id===c.owner&&a.test_mode===(c.testMode===true)&&
    p.transaction_id===c.transactionId&&p.owner_task_id===c.owner&&equal(p.lease,leaseFor(c,a,p.lease.lease_id,p.created_at))&&
    p.admission.path===at(c.txRoot,'admission.json')&&p.manifest.path===at(c.txRoot,'manifest.json')&&
    sameHash(p.manifest.sha256,a.manifest.sha256),'G95_PLAN_IDENTITY_CHANGED');
  c.validationProfile.immutableSync(p.manifest,'manifest_validation',()=>fs.readFileSync(p.manifest.path),bytes=>{validateHeader(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')));return true;});historical(c,a.baseline);
  assertV2Identity(c,m);
  admitScope(c,m,{owner:c.owner,product:a.baseline.product,current_fence:a.baseline.current_fence,
    native_sha:a.baseline.release.native_sha,asset_sha:a.baseline.release.asset_sha,baseline:a.baseline.baseline});
  return {p,a,m};
}
function leaseFor(c,a,id,time){return {lease_id:id,owner_task_id:c.owner,transaction_id:c.transactionId,status:'ACTIVE',
  promotion_mode:c.profile.mode,fencing_generation:a.scope.next_fence,admission_manifest:a.manifest.path,
  admission_manifest_sha256:a.manifest.sha256,manifest_digest:a.manifest_digest,
  web_deploy_git_sha:c.profile.sha,native_deploy_git_sha:a.baseline.release.native_sha,created_at:time,
  ...(c.releaseData?.cutover?releaseReceiptIdentity(c.releaseData):{})};}
function openState(a,l){return {...a.baseline.state,production_drift:'OPEN',drift_reason:'KRM_WEB_ONLY_PENDING',
  deployment_lease:'ACTIVE',pending_krm_transaction:l.transaction_id,fencing_generation:l.fencing_generation,
  ...(l.executor_sha?{last_successful_product_version:a.baseline.state.last_successful_product_version||{deploy_id:a.baseline.product.transaction_id,fence:a.baseline.product.fence,receipt_sha256:a.baseline.product.final_receipt.sha256},
    latest_deployment_transaction_state:{transaction_id:l.transaction_id,fence:l.fencing_generation,journal_path:'.local/ro-stack/krm-transactions/'+l.transaction_id+'/journal.json'}}:{})};}
function pendingFor(l){return {...l,status:'READY'};}
function owned(c,p,a,{allowTerminal=false}={}){
  check(equal(read(at(c.root,KRM_LEASE)),p.lease)&&equal(read(at(c.root,KRM_PENDING)),pendingFor(p.lease)),'G95_LEASE_NOT_OWNED');
  const s=read(at(c.root,STATE));check(equal(s,openState(a,p.lease))||(allowTerminal&&s.current_deploy_id===c.transactionId&&s.production_drift==='CLOSED'),'G95_FENCE_STATE_CHANGED');
  for(const f of ['native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock'])check(!exists(at(c.root,'.local/ro-stack/'+f)),'G95_COMPETING_DEPLOYMENT');
  assertNoLiveTransaction(c.root,c.transactionId,c.testMode?{testMode:true,pins:c.adapter?.closurePins,...c.adapter?.historyOptions}:{});
}
const cut=(c,s)=>{if(c.testMode)c.adapter?.cut?.(s);};
function install(c,file,value){if(exists(file))check(equal(read(file),value),'G95_RECEIPT_CHANGED');else writeNew(file,value);cut(c,path.basename(file));}
function journal(c,status,revision,extra={}){return {schema_version:c.profile.schema,transaction_id:c.transactionId,owner_task_id:c.owner,status,revision,...extra};}
async function claim(c){
  const f=at(c.txRoot,'web-only-plan.json');
  if(!exists(f)){
    const a=external(c.admissionFile,c.admissionSha256);
    check(a.schema_version===format(c,'krm-g95-admission-v1')&&a.eligible&&a.transaction_id===c.transactionId&&a.owner_task_id===c.owner&&a.test_mode===(c.testMode===true),'G95_ADMISSION_REQUIRED');
    const fresh=await precheckG95({...c,manifestFile:a.manifest.path,manifestSha256:a.manifest.sha256,
      testsFile:a.tests.reference.path,testsSha256:a.tests.reference.sha256});
    check(equal(fresh.baseline,a.baseline)&&equal(fresh.source,a.source)&&equal(fresh.native_identity,a.native_identity)&&equal(fresh.scope,a.scope),'G95_ADMISSION_STALE');
    const admission=archiveExact(c.admissionFile,at(c.txRoot,'admission.json'),c.admissionSha256);
    const manifest=archiveExact(a.manifest.path,at(c.txRoot,'manifest.json'),a.manifest.sha256);
    const t=now();writeNew(f,{schema_version:format(c,'krm-g95-plan-v1'),transaction_id:c.transactionId,owner_task_id:c.owner,
      admission,manifest,lease:leaseFor(c,a,randomUUID(),t),created_at:t});cut(c,'plan');
  }
  const {p,a,m}=persisted(c);
  if(!exists(at(c.root,KRM_LEASE))){
    check(sameHash(hash(at(c.root,STATE)),a.baseline.state_sha256)&&!exists(at(c.root,KRM_PENDING)),'G95_CLAIM_BASE_CHANGED');
    writeNew(at(c.root,KRM_LEASE),p.lease);cut(c,'lease');
  }
  check(equal(read(at(c.root,KRM_LEASE)),p.lease),'G95_CONCURRENT_LEASE');
  install(c,at(c.root,KRM_PENDING),pendingFor(p.lease));
  const s=read(at(c.root,STATE));
  if(equal(s,a.baseline.state)){atomic(at(c.root,STATE),openState(a,p.lease));cut(c,'state');}
  owned(c,p,a);install(c,at(c.txRoot,'journal.json'),journal(c,'READY',1,{lease:p.lease,stages:{}}));
  return {p,a,m};
}
async function unchanged(c,a){return c.validationProfile.measure('runtime_observation',()=>unchangedObservation(c,a));}
async function unchangedObservation(c,a){historical(c,a.baseline);
  // A declared ADD may restore a formerly deleted Web path. Its own pre/postimage
  // is checked by the mutation contract; retained tombstones still stay absent.
  const h=await health(c,{...a.baseline,absent:a.baseline.absent.filter(r=>!c.profile.added.includes(r.path))});
  if(c.postRebootContinuation){const {p,m}=persisted(c);checkReboot(c,p,a,m,h);}
  else check(equal(h.native,a.native_identity),'G95_NATIVE_RESTART_FORBIDDEN');return h;}
function rebootAnchors(c,p,terminal){
  return {admission_sha256:p.admission.sha256,manifest_sha256:p.manifest.sha256,
    journal_sha256:terminal?digest(serial(terminal.expected_journal)):hash(at(c.txRoot,'journal.json')),
    lease_sha256:terminal?digest(serial(terminal.expected_lease)):hash(at(c.root,KRM_LEASE)),
    pending_sha256:terminal?digest(serial(terminal.expected_pending)):hash(at(c.root,KRM_PENDING)),
    production_state_sha256:terminal?digest(serial(terminal.expected_state)):hash(at(c.root,STATE))};
}
function freshReboot(c,p,a,m,h,createdAt=null){
  const terminal=exists(at(c.txRoot,'terminal.intent.json'))?read(at(c.txRoot,'terminal.intent.json')):null;
  const j=terminal?.expected_journal||read(at(c.txRoot,'journal.json'));
  dashboardReceipt(c,p,a,m,j.stages?.web);
  const anchors=rebootAnchors(c,p,terminal),tooling=c.liveTooling.adoption?
    adoptionBridgeTooling(c.root,c.liveTooling.adoption,j,anchors,terminal?.expected_state||read(at(c.root,STATE))):c.liveTooling;
  return rebootEvidence({root:c.root,p,a,m,j,h,authorization:c.liveTooling.continuation,
    anchors,tooling,
    dashboardOwnership:findDashboardOwnership(c,m,h.runtime.services?.dashboard),createdAt});
}
function checkReboot(c,p,a,m,h){
  const file=rebootFile(c,'post-reboot-reconciliation.json');
  check(exists(file),'REBOOT_RECEIPT_REQUIRED');
  return assertRebootReceipt(read(file),freshReboot(c,p,a,m,h));
}
async function reconcileReboot(c){
  const {p,a,m}=persisted(c);owned(c,p,a);
  check(!exists(at(c.txRoot,'terminal.intent.json')),'REBOOT_TERMINAL_ALREADY_STARTED');
  const h=await health(c,{...a.baseline,absent:a.baseline.absent.filter(r=>!c.profile.added.includes(r.path))});
  const fresh=freshReboot(c,p,a,m,h),file=rebootFile(c,'post-reboot-reconciliation.json'),intent=rebootFile(c,'post-reboot.intent.json');
  if(exists(file)){assertRebootReceipt(read(file),fresh);return {result:'POST_REBOOT_RECONCILED',receipt:reference(c.root,file),replayed:false,production_touched:false};}
  if(c.action==='post-reboot-preflight')return {result:'POST_REBOOT_PREFLIGHT_PASS',eligible:true,evidence:fresh,production_touched:false,lease_acquired:false};
  const receipt=exists(intent)?assertRebootReceipt(read(intent),fresh):{...fresh,created_at:c.testMode&&c.adapter.clock?c.adapter.clock():now()};
  install(c,intent,receipt);
  // Re-prove bytes, ownership and runtime immediately before immutable publication.
  owned(c,p,a);assertRebootReceipt(receipt,freshReboot(c,p,a,m,await health(c,{...a.baseline,absent:a.baseline.absent.filter(r=>!c.profile.added.includes(r.path))})));
  install(c,file,receipt);
  return {result:'POST_REBOOT_RECONCILED',receipt:reference(c.root,file),production_touched:true,
    payload_reapplied:false,lease_acquired:false,native_restart:false};
}
// Bounded runtime continuation before the bridge. It reuses the original owner,
// lease and fence, never changes journal/lease/state/pending bytes, and leaves the
// product version untouched. Each attempt is an immutable intent plus exactly one
// receipt or failure record; an interrupted attempt is counted, never reused.
const LIFECYCLE_DIR='post-reboot-lifecycle';
// One immutable bridge per boot inside the SAME transaction. Legacy paths and
// receipt bytes remain unchanged. No separate journal or mutable resume ledger.
const rebootFile=(c,name)=>at(c.txRoot,c.liveTooling?.continuation?.policy_sha256?
  'post-reboot-reconciliations/'+dataHash({host_id:c.liveTooling.continuation.host_id,boot_utc:c.liveTooling.continuation.boot_utc})+'/'+name:name);
async function hydrateRebootPolicy(c){
  if(c.liveTooling?.continuation?.schema_version!==REBOOT_POLICY_SCHEMA)return;
  check(!exists(at(c.txRoot,'executor.lock.json')),'REBOOT_COMPETING_EXECUTOR_OR_STALE_LOCK');
  const {p,a,m}=persisted(c),terminal=exists(at(c.txRoot,'terminal.intent.json'))?read(at(c.txRoot,'terminal.intent.json')):null;
  c.liveTooling.continuation=resolveRebootPolicy({policy:c.liveTooling.continuation,p,a,m,
    j:terminal?.expected_journal||read(at(c.txRoot,'journal.json')),runtime:await runtimeSnapshot(c),anchors:rebootAnchors(c,p,terminal)});
}
const lifecycleFile=(c,n,kind)=>at(at(c.txRoot,LIFECYCLE_DIR),'attempt-'+n+'.'+kind+'.json');
// Same caller-job contract as the accepted Web deploy ownership path. The service hash is
// the sealed complete-manifest row whose bytes every continuation action re-verifies.
function dashboardContinuationCtx(c,m){
  const service=m.files.find(r=>r.path==='ops/ro-stack/dashboard-service.ps1')||(c.testMode?c.adapter?.dashboardService:null);
  check(service,'REBOOT_DASHBOARD_SERVICE_IDENTITY_REQUIRED');
  return {root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1'))},
    files:[service]}};
}
function verifyDashboardOwnershipRef(c,m,ref,current){
  const result=verifyReference(c.root,ref);
  check(result?.schema_version==='krm-post-reboot-lifecycle-dashboard-v1'&&result.result==='DETACHED','REBOOT_DASHBOARD_RESULT_INVALID');
  return {...continuationDashboardOwnership(dashboardContinuationCtx(c,m),result.proof,current),proof:ref};
}
// Newest receipt whose exact proof binds the current Dashboard; null when none does.
function findDashboardOwnership(c,m,current,extra=[]){
  if(!current)return null;
  const refs=[...extra];
  for(let n=1;exists(lifecycleFile(c,n,'intent'));n++){
    const f=lifecycleFile(c,n,'receipt');
    if(exists(f)&&read(f).dashboard_ownership?.proof)refs.unshift(read(f).dashboard_ownership.proof);
  }
  for(const ref of refs){try{return verifyDashboardOwnershipRef(c,m,ref,current);}catch{}}
  return null;
}
// Collector entry point reuses the accepted proof reader; it grants no lifecycle authority.
export function currentDashboardOwnership({root,txRoot,manifest,current}){
  return findDashboardOwnership({root,txRoot},manifest,current);
}
async function runtimeSnapshot(c){
  if(c.testMode&&c.adapter)return c.adapter.snapshot();
  const {runtimeAdapter}=await import('./deploy-native-candidate.mjs');
  return runtimeAdapter(c.root,c.owner,'READ_ONLY_G95')('snapshot');
}
async function lifecycleCall(c,lease,action,n){
  if(c.testMode&&c.adapter)return c.adapter.lifecycle(action,n,lifecycleFile(c,n,action==='post-reboot-native'?'native':'dashboard'));
  const {runtimeAdapter}=await import('./deploy-native-candidate.mjs');
  return runtimeAdapter(c.root,c.owner,lease.lease_id)(action,['-Attempt',String(n)]);
}
async function lifecycleReboot(c){
  const {p,a,m}=persisted(c);owned(c,p,a);
  check(!exists(at(c.txRoot,'terminal.intent.json'))&&
    !exists(rebootFile(c,'post-reboot.intent.json'))&&!exists(rebootFile(c,'post-reboot-reconciliation.json')),'REBOOT_LIFECYCLE_AFTER_BRIDGE_FORBIDDEN');
  const j=read(at(c.txRoot,'journal.json')),q=c.liveTooling.continuation;
  check(j.status==='APPLIED'&&j.revision===2&&equal(j.lease,p.lease),'REBOOT_APPLIED_REV2_REQUIRED');
  check(q.transaction_id===c.transactionId&&q.owner_task_id===c.owner&&q.fence===p.lease.fencing_generation&&
    q.lease_id===p.lease.lease_id&&sameHash(q.admission_sha256,p.admission.sha256)&&sameHash(q.manifest_sha256,p.manifest.sha256),
    'REBOOT_TRANSACTION_ANCHOR_CHANGED');
  dashboardReceipt(c,p,a,m,j.stages.web);
  const product=()=>observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null})),...a.baseline.native,...a.baseline.config]);
  product();
  if(q.policy_sha256){
    rebootProductEvidence(c.root,a,m,q);
    await readWebSqlState(c,a.baseline);
  }
  const durable=()=>[at(c.txRoot,'journal.json'),at(c.root,KRM_LEASE),at(c.root,KRM_PENDING),at(c.root,STATE)].map(hash);
  const anchors=durable();
  const before=await runtimeSnapshot(c),view=lifecycleView(c.root,a,q,before);
  const plan=lifecyclePlan(view,!!findDashboardOwnership(c,m,before.services?.dashboard));
  fs.mkdirSync(at(c.txRoot,LIFECYCLE_DIR),{recursive:true});
  let n=1;while(exists(lifecycleFile(c,n,'intent')))n++;
  if(plan.native==='KEEP'&&plan.dashboard==='KEEP'&&procdumpAttached(before))
    return {result:'LIFECYCLE_NOT_REQUIRED',attempts:n-1,plan,production_touched:false};
  check(n<=LIFECYCLE_MAX_ATTEMPTS,'REBOOT_LIFECYCLE_ATTEMPTS_EXHAUSTED');
  const intent={schema_version:LIFECYCLE_SCHEMA,attempt:n,transaction_id:c.transactionId,owner_task_id:c.owner,
    lease_id:p.lease.lease_id,fence:p.lease.fencing_generation,host_boot:before.host_boot,plan,before:view,
    durable_sha256:anchors,tooling_source_sha:c.liveTooling.executor_sha,authority_source_sha:c.liveTooling.authority_sha,
    created_at:c.testMode&&c.adapter.clock?c.adapter.clock():now()};
  writeNew(lifecycleFile(c,n,'intent'),intent);cut(c,'lifecycle-intent');
  let stage='native';
  try{
    const results={};
    if(plan.native==='RESTART'){await lifecycleCall(c,p.lease,'post-reboot-native',n);results.native=reference(c.root,lifecycleFile(c,n,'native'));}
    stage='procdump';
    let s=await runtimeSnapshot(c);
    const polls=c.testMode?(c.adapter.procdumpPolls??3):120;
    for(let i=0;i<polls&&!procdumpAttached(s);i++){if(!c.testMode)await new Promise(r=>setTimeout(r,1000));s=await runtimeSnapshot(c);}
    check(procdumpAttached(s),'REBOOT_LIFECYCLE_PROCDUMP_NOT_ATTACHED');
    stage='dashboard';
    if(plan.dashboard==='RESTART'){await lifecycleCall(c,p.lease,'post-reboot-dashboard',n);results.dashboard=reference(c.root,lifecycleFile(c,n,'dashboard'));}
    stage='health';
    owned(c,p,a);product();
    check(equal(durable(),anchors),'REBOOT_LIFECYCLE_DURABLE_STATE_CHANGED');
    const h=await health(c,{...a.baseline,absent:a.baseline.absent.filter(r=>!c.profile.added.includes(r.path))});
    const after=lifecycleView(c.root,a,q,h.runtime);
    check(names3.every(x=>after.native[x]?.in_any_job===false)&&procdumpAttached(h.runtime),'REBOOT_LIFECYCLE_JOB_GATE_FAILED');
    const dashboard=results.dashboard?verifyDashboardOwnershipRef(c,m,results.dashboard,h.runtime.services?.dashboard):
      findDashboardOwnership(c,m,h.runtime.services?.dashboard);
    check(dashboard,'REBOOT_LIFECYCLE_DASHBOARD_OWNERSHIP_UNPROVEN');
    const receipt={schema_version:LIFECYCLE_SCHEMA,result:'DETACHED',attempt:n,intent:reference(c.root,lifecycleFile(c,n,'intent')),
      results,before:view,after,native_identity:h.native,dashboard_ownership:dashboard,procdump:{receipt:h.runtime.procdump_receipt,identity:h.runtime.procdump_process_identity,
        account:h.runtime.procdump_account},durable_sha256:anchors,product_promoted:false,payload_reapplied:false,
      created_at:c.testMode&&c.adapter.clock?c.adapter.clock():now()};
    writeNew(lifecycleFile(c,n,'receipt'),receipt);
    return {result:'LIFECYCLE_DETACHED',attempt:n,receipt:reference(c.root,lifecycleFile(c,n,'receipt')),production_touched:true,
      product_promoted:false,payload_reapplied:false};
  }catch(e){
    if(!exists(lifecycleFile(c,n,'receipt'))&&!exists(lifecycleFile(c,n,'failed')))
      writeNew(lifecycleFile(c,n,'failed'),{schema_version:LIFECYCLE_SCHEMA,attempt:n,stage,error:e.message,
        at:c.testMode&&c.adapter.clock?c.adapter.clock():now()});
    throw e;
  }
}
const names3=['login','char','map'];
function dashboardReceipt(c,p,a,m,ref){
  const r=verifyReference(c.root,ref);
  check(r.mode==='DEPLOY'&&r.result==='CANDIDATE_ACTIVE'&&r.final_state==='CANDIDATE_ACTIVE'&&
    r.test_mode===(c.testMode===true)&&r.owner_task_id===c.owner&&r.transaction_id===c.transactionId&&
    r.lease_id===p.lease.lease_id&&r.fencing_generation===p.lease.fencing_generation&&sameHash(r.manifest_sha256,a.manifest.sha256)&&
    r.candidate_commit===c.profile.sha&&r.web_git_sha===c.profile.sha&&r.native_git_sha===a.baseline.release.native_sha&&
    r.health_after===true&&r.rollback_performed===false&&equal(r.native_pids_before,r.native_pids_after)&&
    equal([...r.native_pids_after].sort((x,y)=>x-y),Object.values(a.native_identity).map(x=>x.pid).sort((x,y)=>x-y))&&
    equal([...(r.files_changed||[])].sort(),[...c.profile.paths].sort())&&r.files?.length===c.profile.paths.length,'G95_DEPLOY_RECEIPT_INVALID');
  for(const row of r.files){const expected=m.files.find(x=>x.path===row.path)||m.removed_files?.find(x=>x.path===row.path);check(expected&&(expected.operation==='DELETE'?row.candidate_sha256===null:sameHash(expected.sha256,row.candidate_sha256))&&
    (expected.production_preimage==='ABSENT'?row.production_preimage_sha256==='ABSENT':sameHash(row.production_preimage_sha256,expected.production_preimage_sha256||expected.before_sha256)),'G95_DEPLOY_ROW_CHANGED');}
  return r;
}
// Read-only proof verifier, also exercised directly by isolated regression tests.
// It cannot dispatch, observe a process, publish a receipt, or grant authority.
export function verifyRebootDashboardOwnership(c,a,r,h){
  check(c.postRebootContinuation===true,'REBOOT_EXPLICIT_CONTINUATION_REQUIRED');
  // r has passed dashboardReceipt: journal hash, manifest, transaction, owner,
  // lease and fence. Its deployed identity is distinct from the pre-deploy
  // admission and the current Dashboard's continuation caller-job proof.
  const raw=r.dashboard_caller_job_proof,node=raw?.node;
  check(Number.isSafeInteger(r.dashboard_pid_after)&&r.dashboard_pid_after>0&&
    Number.isFinite(Date.parse(node?.started_at))&&typeof node?.account==='string'&&node.account.length>0&&
    Number.isSafeInteger(node?.parent_pid)&&node.parent_pid>0&&typeof node?.in_any_job==='boolean'&&
    node.in_any_job===raw?.after_activity?.in_any_job,'G95_HISTORICAL_DASHBOARD_IDENTITY_INVALID');
  const ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1'))},files:a.baseline.baseline}};
  verifyDashboardCallerProof(ctx,{caller_job_proof:raw,services:{dashboard:raw?.node},launcher:raw?.launcher},
    {DashboardPid:r.dashboard_pid_after});
  check(findDashboardOwnership(c,read(at(c.txRoot,'manifest.json')),h.runtime.services?.dashboard),'REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED');
}
async function ownership(c,a,r,h){return c.validationProfile.measure('ownership_verification',()=>ownershipObservation(c,a,r,h));}
async function ownershipObservation(c,a,r,h){
  if(c.postRebootContinuation){
    if(!c.testMode||c.liveTooling?.adoption)return verifyRebootDashboardOwnership(c,a,r,h);
    check(findDashboardOwnership(c,read(at(c.txRoot,'manifest.json')),h.runtime.services?.dashboard),'REBOOT_DASHBOARD_OWNERSHIP_PROOF_REQUIRED');return;
  }
  if(c.testMode&&c.adapter?.ownership){check(await c.adapter.ownership(r,h),'G95_DASHBOARD_OWNERSHIP_FAILED');return;}
  const raw=r.dashboard_caller_job_proof,p={caller_job_proof:raw,services:{dashboard:raw?.node},launcher:raw?.launcher};
  const ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1'))},
    files:a.baseline.baseline}};
  verifyDashboardCallerProof(ctx,p,{DashboardPid:h.runtime.dashboard_pid});
  // The durable stage stores the exact proof; live identity is checked again at finalize.
  const f=at(c.txRoot,'dashboard-ownership.json');
  if(!exists(f))writeNew(f,p);else check(equal(read(f),p),'G95_OWNERSHIP_PROOF_CHANGED');
  verifyLiveDashboardOwnership(ctx,reference(c.root,f),h.runtime);
}
function invokeWeb(c,intent,rollback=false){
  if(c.testMode&&c.adapter?.deploy)return c.adapter.deploy(intent,rollback,c.action);
  const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',at(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),
    ...dashboardManifestArgs({manifest:intent.manifest.path,root:c.root,owner:c.owner,transactionId:c.transactionId,v2:c.profile.mode===V2_MODE,rollback,payloadRecovery:c.action==='recover-web-payload',rollbackContinuation:c.action==='resume-rollback',receiptPath:rollback?at(c.root,intent.receipt_path):undefined})];
  const result=spawnSync('powershell.exe',args,{windowsHide:true,encoding:'utf8',env:windowsPowerShellEnv(),maxBuffer:8*1024*1024,timeout:900000});
  check(result.status===0&&!result.error,'G95_WEB_EXECUTION_FAILED_RECONCILE_RECEIPT');
}
export function g95PayloadGate(args){
  check(['web','rollback','resume-rollback','payload-recovery'].includes(args.phase),'G95_DISPATCH_PHASE_INVALID');
  const c=context(args),{p,a,m}=persisted(c);owned(c,p,a);
  check((c.testMode&&args.manifestSha256===undefined)||sameHash(args.manifestSha256,a.manifest.sha256),'G95_DISPATCH_MANIFEST_CHANGED');
  if(args.phase==='payload-recovery')return payloadRecoveryGate(c,p,a,m);
  const j=read(at(c.txRoot,'journal.json')),i=read(at(c.txRoot,'web.intent.json')),lock=read(at(c.txRoot,'executor.lock.json'));
  const continuing=args.phase==='resume-rollback',isRollback=args.phase!=='web';
  const attemptFile=continuing?rollbackRecord(c,'attempt.json'):at(c.txRoot,isRollback?'rollback.attempt.json':'web.attempt.json');
  const attempt=read(attemptFile);
  check(j.status===(isRollback?'APPLIED':'READY')&&equal(i.manifest,p.manifest)&&
    attempt.executor_pid===lock.pid&&attempt.executor_token===lock.token&&attempt.transaction_id===c.transactionId,'G95_EXECUTOR_DISPATCH_REQUIRED');
  process.kill(lock.pid,0);candidate(m);
  if((c.liveTooling?.g114_f34_recovery||c.liveTooling?.g106_recovery||c.liveTooling?.g114_recovery||c.liveTooling?.g145_recovery)||c.testMode&&c.recoveryPins)verifyG106RecoveryPayload(c,p,a,m);
  else check(equal(sources(c,m),a.source),'G95_TOOLING_OR_SOURCE_CHANGED');
  const inputs=continuing?interruptedRollbackInputs(c,p,a,m):null;
  if(continuing)check(equal(attempt.evidence,inputs.refs),'G106_ROLLBACK_CONTINUATION_BINDING');
  const dispatch=continuing?rollbackRecord(c,'dispatch.json'):at(c.txRoot,isRollback?'rollback.dispatch.json':'web.dispatch.json');
  check(!continuing||!exists(dispatch),'G106_ROLLBACK_ALREADY_DISPATCHED');
  writeNew(dispatch,{transaction_id:c.transactionId,attempt:reference(c.root,attemptFile),dispatched_at:now()});
  return {...(continuing?{rollback_continuation:{attempt:reference(c.root,attemptFile),evidence:g106RollbackEvidence(c,true),executor_claim:lock,generation:inputs.pin.generation}}:{}),eligible:true,admission_manifest_sha256:a.manifest.sha256,run_root:at(c.root,i.run_root),lease_id:p.lease.lease_id,fencing_generation:p.lease.fencing_generation};
}
// Read-only recovery proof. A failed/killed dispatch needs no success receipt,
// but its original claim, dispatch, full staging and prechange snapshot must bind.
export function webPayloadRecoveryInputs(c,p,a,m){
  const j=read(at(c.txRoot,'journal.json')),i=read(at(c.txRoot,'web.intent.json')),
    attempt=read(at(c.txRoot,'web.attempt.json')),dispatch=read(at(c.txRoot,'web.dispatch.json'));
  check(j.status==='READY'&&j.revision===1&&equal(j.lease,p.lease)&&equal(i.manifest,p.manifest)&&
    i.transaction_id===c.transactionId&&/^\.local\/ro-stack\/dashboard\/deploy-receipts\/manifest-[a-f0-9]{32}$/.test(i.run_root||'')&&
    i.receipt_path===i.run_root+'/deploy-receipt.json'&&!exists(at(c.root,i.receipt_path)), 'G95_PAYLOAD_RECOVERY_FAILED_DISPATCH_REQUIRED');
  check(attempt.transaction_id===c.transactionId&&Number.isSafeInteger(attempt.executor_pid)&&attempt.executor_pid>0&&
    typeof attempt.executor_token==='string'&&dispatch.transaction_id===c.transactionId&&
    equal(dispatch.attempt,reference(c.root,at(c.txRoot,'web.attempt.json'))),'G95_PAYLOAD_RECOVERY_ATTEMPT_CHANGED');
  try{process.kill(attempt.executor_pid,0);throw Error('G95_PAYLOAD_RECOVERY_ORIGINAL_EXECUTOR_ALIVE');}catch(e){if(e.code!=='ESRCH')throw e;}
  const run=at(c.root,i.run_root),prechange=reference(c.root,at(run,'prechange.json')),s=verifyReference(c.root,prechange);
  check(s.schema_version==='g95-web-prechange-v1'&&s.transaction_id===c.transactionId&&s.owner_task_id===c.owner&&
    s.lease_id===p.lease.lease_id&&s.fencing_generation===p.lease.fencing_generation&&sameHash(s.manifest_sha256,a.manifest.sha256)&&
    sameHash(hash(at(run,'manifest.json')),a.manifest.sha256)&&typeof s.watchdog?.enabled==='boolean'&&
    equal([...(s.before?.NativePids||[])].sort((x,y)=>x-y),Object.values(a.native_identity).map(x=>x.pid).sort((x,y)=>x-y)), 'G95_PAYLOAD_RECOVERY_SNAPSHOT_CHANGED');
  const rows=m.promotion_mode===V2_MODE?mutationRows(m):m.files;
  for(const row of rows){
    const deleted=row.operation==='DELETE',preimage=deleted?row.before_sha256:row.production_preimage_sha256;
    if(!deleted)check(sameHash(hash(at(run,'staged/'+row.path)),row.sha256),'G95_PAYLOAD_RECOVERY_STAGING_CHANGED');
    const absent=row.production_preimage==='ABSENT',target=at(c.root,row.path);
    if(!absent)check(sameHash(hash(at(run,'backup/'+row.path)),preimage),'G95_PAYLOAD_RECOVERY_BACKUP_CHANGED');
    if(exists(target))check(fs.lstatSync(target).isFile()&&!fs.lstatSync(target).isSymbolicLink()&&
      (!deleted&&sameHash(hash(target),row.sha256)||!absent&&sameHash(hash(target),preimage)),'G95_PAYLOAD_RECOVERY_CURRENT_DRIFT');
    else check(absent||deleted,'G95_PAYLOAD_RECOVERY_CURRENT_MISSING');
  }
  // Retained inventory has no staged/backup entry, but its live bytes stay bound.
  const mutated=new Set(rows.map(row=>row.path));
  for(const row of m.files.filter(row=>!mutated.has(row.path)))
    check(sameHash(hash(at(c.root,row.path)),row.production_preimage_sha256),'G95_PAYLOAD_RECOVERY_CURRENT_DRIFT');
  check(Array.isArray(s.created_directories)&&new Set(s.created_directories).size===s.created_directories.length&&
    s.created_directories.every(dir=>m.files.some(row=>row.production_preimage==='ABSENT'&&row.path.startsWith(dir+'/'))&&at(c.root,dir)),'G95_PAYLOAD_RECOVERY_DIRECTORY_CHANGED');
  return {prechange,evidence:['web.intent.json','web.attempt.json','web.dispatch.json'].map(n=>reference(c.root,at(c.txRoot,n))).concat(prechange),intent:i};
}
const recoveryFile=(c,n,kind)=>at(c.txRoot,'payload-recovery/attempt-'+n+'.'+kind+'.json');
function recoveryAttempts(c){
  const dir=at(c.txRoot,'payload-recovery'),names=exists(dir)?fs.readdirSync(dir).filter(n=>/^attempt-\d+\.attempt\.json$/.test(n)):[];
  check(names.length<=3&&names.every((_,i)=>exists(recoveryFile(c,i+1,'attempt'))),'G95_PAYLOAD_RECOVERY_ATTEMPTS_INVALID');return names.length;
}
function payloadRecoveryGate(c,p,a,m){
  const facts=webPayloadRecoveryInputs(c,p,a,m),n=recoveryAttempts(c),attempt=read(recoveryFile(c,n,'attempt')),
    lock=read(at(c.txRoot,'executor.lock.json'));
  candidate(m);check(equal(sources(c,m),a.source),'G95_TOOLING_OR_SOURCE_CHANGED');
  check(n>0&&attempt.transaction_id===c.transactionId&&attempt.owner_task_id===c.owner&&attempt.lease_id===p.lease.lease_id&&
    attempt.fencing_generation===p.lease.fencing_generation&&equal(attempt.evidence,facts.evidence)&&
    attempt.executor_pid===lock.pid&&attempt.executor_token===lock.token&&!exists(recoveryFile(c,n,'dispatch')),'G95_PAYLOAD_RECOVERY_DISPATCH_CHANGED');
  process.kill(lock.pid,0);writeNew(recoveryFile(c,n,'dispatch'),{transaction_id:c.transactionId,attempt:reference(c.root,recoveryFile(c,n,'attempt')),dispatched_at:now()});
  return {eligible:true,admission_manifest_sha256:a.manifest.sha256,run_root:at(c.root,facts.intent.run_root),lease_id:p.lease.lease_id,fencing_generation:p.lease.fencing_generation,
    payload_recovery:{attempt:reference(c.root,recoveryFile(c,n,'attempt')),prechange:facts.prechange,evidence:facts.evidence,
      receipt_path:facts.intent.run_root+'/payload-recovery-'+n+'.receipt.json'}};
}
async function verifiedPayloadRecoveryResult(c,p,a,m,facts,n){
  const file=at(c.root,facts.intent.run_root+'/payload-recovery-'+n+'.receipt.json'),r=read(file);
  check(r.result==='PREIMAGE_RESTORED'&&r.transaction_id===c.transactionId&&r.owner_task_id===c.owner&&r.lease_id===p.lease.lease_id&&
    r.fencing_generation===p.lease.fencing_generation&&sameHash(r.manifest_sha256,a.manifest.sha256)&&r.recovery?.preimages?.pass===true&&
    r.recovery.watchdog?.enabled===verifyReference(c.root,facts.prechange).watchdog.enabled&&
    equal(r.payload_recovery?.prechange,facts.prechange)&&equal(r.payload_recovery.evidence,facts.evidence)&&
    equal(r.payload_recovery?.attempt,reference(c.root,recoveryFile(c,n,'attempt')))&&
    equal(read(recoveryFile(c,n,'dispatch')).attempt,r.payload_recovery.attempt),'G95_PAYLOAD_RECOVERY_RECEIPT_CHANGED');
  const deleted=m.promotion_mode===V2_MODE?mutationRows(m).filter(row=>row.operation==='DELETE'):[];
  observedFiles(c,[...m.files,...deleted].map(row=>({path:row.path,sha256:row.operation==='DELETE'?row.before_sha256:row.production_preimage==='ABSENT'?null:row.production_preimage_sha256})));
  const h=await unchanged(c,a);
  if(!c.testMode){const proof=r.recovery.dashboard_caller_job_proof,ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1'))},files:a.baseline.baseline}};
    verifyDashboardCallerProof(ctx,{caller_job_proof:proof,services:{dashboard:proof?.node},launcher:proof?.launcher},{DashboardPid:h.runtime.dashboard_pid});
    const ownershipFile=recoveryFile(c,n,'ownership'),record={caller_job_proof:proof,services:{dashboard:proof.node},launcher:proof.launcher};
    if(exists(ownershipFile))check(equal(read(ownershipFile),record),'G95_PAYLOAD_RECOVERY_OWNERSHIP_CHANGED');else writeNew(ownershipFile,record);
    verifyLiveDashboardOwnership(ctx,reference(c.root,ownershipFile),h.runtime);}
  owned(c,p,a);webPayloadRecoveryInputs(c,p,a,m);
  return {result:'PREIMAGE_RESTORED',receipt:reference(c.root,file),lease:'ACTIVE',candidate_reapplied:false,product_promoted:false};
}
async function recoverWebPayload(c){
  const {p,a,m}=persisted(c);owned(c,p,a);candidate(m);check(equal(sources(c,m),a.source),'G95_TOOLING_OR_SOURCE_CHANGED');
  const facts=webPayloadRecoveryInputs(c,p,a,m),native=nativeIdentity(c.root,await runtimeSnapshot(c),'ALLOW_UNHEALTHY_DASHBOARD');
  check(equal(native,a.native_identity),'G95_NATIVE_RESTART_FORBIDDEN');await readWebSqlState(c,a.baseline);observedFiles(c,[...a.baseline.native,...a.baseline.config]);
  const completed=recoveryAttempts(c);
  if(completed&&exists(at(c.root,facts.intent.run_root+'/payload-recovery-'+completed+'.receipt.json')))return verifiedPayloadRecoveryResult(c,p,a,m,facts,completed);
  const n=completed+1;check(n<=3,'G95_PAYLOAD_RECOVERY_ATTEMPTS_EXHAUSTED');const lock=read(at(c.txRoot,'executor.lock.json'));
  writeNew(recoveryFile(c,n,'attempt'),{transaction_id:c.transactionId,owner_task_id:c.owner,lease_id:p.lease.lease_id,fencing_generation:p.lease.fencing_generation,
    executor_pid:lock.pid,executor_token:lock.token,evidence:facts.evidence,started_at:now()});
  await invokeWeb(c,facts.intent,true);return verifiedPayloadRecoveryResult(c,p,a,m,facts,n);
}
// The sealed admission authenticates original source publication and payload hashes.
// Recovery never redefines that producer as the currently published verifier.
export function verifyG106RecoveryPayload(c,p,a,m){
  check(!c.recoveryPins||c.testMode===true,'G106_RECOVERY_PINS_TEST_ONLY');
  const pin=recoveryPins(c);
  check((['rollback','recover-dashboard','reconcile-dashboard','resume-rollback'].includes(c.action??c.phase)||g145ClosurePhase(c))&&(c.testMode||(c.liveTooling?.g114_f34_recovery||c.liveTooling?.g106_recovery||c.liveTooling?.g114_recovery||c.liveTooling?.g145_recovery)), 'G106_RECOVERY_ACTION');
  check(c.transactionId===pin.transaction&&c.owner===pin.owner&&p.lease.lease_id===pin.leaseId&&p.lease.fencing_generation===pin.fence&&
    sameHash(hash(at(c.txRoot,'admission.json')),pin.admission)&&sameHash(hash(at(c.txRoot,'manifest.json')),pin.manifest)&&
    (g145(c)?g145RecoveryState(c,pin,hash(at(c.root,STATE))):sameHash(hash(at(c.root,STATE)),pin.state))&&a.source.source.sha===pin.ui&&a.source.tooling.sha===pin.tooling,
    'G106_RECOVERY_SEALED_INPUT');
  const j=read(at(c.txRoot,'journal.json')),applied={schema_version:j.schema_version,transaction_id:j.transaction_id,
    owner_task_id:j.owner_task_id,status:'APPLIED',revision:2,lease:p.lease,stages:j.stages,manifest:a.manifest};
  check((['APPLIED','ROLLBACK_RESTORED'].includes(j.status)||g145ClosurePhase(c)&&j.status==='FAILED_CLOSED')&&sameHash(digest(serial(applied)),pin.appliedJournal)&&
    sameHash(j.stages.web.sha256,pin.applyReceipt)&&sameHash(hash(at(c.root,j.stages.web.path)),pin.applyReceipt)&&
    m.release_data.digest===pin.digest&&m.release_data.executor.sha256===pin.fingerprint,'G106_RECOVERY_ORIGINAL');
  candidate(m);return {producer:pin.tooling,verifier:c.liveTooling?.executor_sha??'ISOLATED',manifest_sha256:pin.manifest};
}

const g114=c=>c.transactionId===G114_RECOVERY.transaction||(c.testMode&&c.servicePins?.profile==='G114_F30_V1'); const restored=c=>g114(c)||g145(c);
const recoveryPins=c=>c.testMode&&c.recoveryPins?c.recoveryPins:g145(c)?G145_CLOSURE:c.transactionId===G114_F34_RECOVERY.transaction?G114_F34_RECOVERY:g114(c)?G114_RECOVERY:G106_RECOVERY;
const servicePins=c=>c.testMode&&c.servicePins?c.servicePins:g145(c)?G145_SERVICE:g114(c)?G114_SERVICE:G106_SERVICE;
function servicePredecessor(c,p){
  const pin=servicePins(c).previous;if(!pin)return [];
  const dir=at(c.txRoot,pin.directory),file=at(dir,'admission.json'),old=external(file,pin.admissionSha256);
  check(equal(fs.readdirSync(dir).sort(),['admission.json'])&&old.schema_version==='g106-dashboard-service-admission-v1'&&
    old.transaction_id===c.transactionId&&old.owner_task_id===c.owner&&old.lease_id===p.lease.lease_id&&
    old.fencing_generation===p.lease.fencing_generation&&old.executor_claim?.pid===pin.executorPid&&
    old.executor_claim.token===pin.executorToken,'G106_SERVICE_PREVIOUS_NOT_ADMISSION_ONLY');
  let alive=true;try{process.kill(pin.executorPid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
  check(!alive,'G106_SERVICE_PREVIOUS_EXECUTOR_ALIVE');
  return [reference(c.root,file)];
}
function serviceEvidence(c,p,a,m){
  verifyG106RecoveryPayload(c,p,a,m);const pin=servicePins(c),j=read(at(c.txRoot,'journal.json'));
  check(j.status==='APPLIED'&&j.revision===2,'G106_SERVICE_JOURNAL');
  const intent=read(at(c.txRoot,'web.intent.json'));
  check(!exists(at(c.root,intent.run_root+'/rollback-receipt.json')),'G106_SERVICE_ROLLBACK_EXISTS');
  const refs=[[at(c.root,pin.failure),pin.failureSha256],[at(c.txRoot,'rollback.attempt.json'),pin.attemptSha256],
    [at(c.txRoot,'rollback.dispatch.json'),pin.dispatchSha256]];
  for(const [f,h]of refs)check(sameHash(hash(f),h),'G106_SERVICE_INCIDENT_CHANGED');
  const failure=read(refs[0][0]),attempt=read(refs[1][0]),dispatch=read(refs[2][0]); if(g145(c))verifyG145ServiceIncident(c,failure,attempt);
  check(failure.failure_phase==='ROLLBACK_DASHBOARD_STOP'&&failure.error==='REAUTH_NODE_IDENTITY_UNKNOWN'&&
    failure.reauth_old_start_gate?.passed===false&&failure.reauth_old_start_gate.start_attempted===false&&
    failure.dashboard_pid_after===0&&failure.rollback_performed===false&&
    ['files_mutated','files_changed','files_restored'].every(k=>Array.isArray(failure[k])&&failure[k].length===0)&&
    attempt.transaction_id===c.transactionId&&dispatch.transaction_id===c.transactionId&&
    equal(dispatch.attempt,reference(c.root,refs[1][0])),'G106_SERVICE_FAILURE_SHAPE');
  if(!c.testMode){let alive=true;try{process.kill(attempt.executor_pid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
    check(!alive,'G106_SERVICE_PREVIOUS_EXECUTOR_ALIVE');}
  dashboardReceipt(c,p,a,m,j.stages.web);
  observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null})),...a.baseline.native,...a.baseline.config]);
  for(const row of m.files.filter(r=>c.profile.paths.includes(r.path)&&r.production_preimage!=='ABSENT'))
    check(sameHash(hash(at(c.root,intent.run_root+'/backup/'+row.path)),row.production_preimage_sha256),'G106_SERVICE_BACKUP_CHANGED');
  return [...servicePredecessor(c,p),...refs.map(([f])=>reference(c.root,f)),...[KRM_LEASE,KRM_PENDING,STATE].map(f=>reference(c.root,at(c.root,f))),
    ...['journal.json','manifest.json','admission.json','web-only-plan.json','web.intent.json'].map(f=>reference(c.root,at(c.txRoot,f)))];
}
// Child admission is independently reconstructed from the canonical transaction.
// It is read-only; neither this gate nor a repeated invocation can launch anything.
export function g106ServiceGate(args){
  const c=context({...args,action:'recover-dashboard'}),{p,a,m}=persisted(c);owned(c,p,a);
  const controls=serviceEvidence(c,p,a,m),dir=at(c.txRoot,servicePins(c).directory);
  const admission=external(at(dir,'admission.json'),args.admissionSha256),lock=read(at(c.txRoot,'executor.lock.json'));
  check(admission.schema_version==='g106-dashboard-service-admission-v1'&&admission.transaction_id===c.transactionId&&
    admission.owner_task_id===c.owner&&admission.lease_id===p.lease.lease_id&&admission.fencing_generation===p.lease.fencing_generation&&
    equal(admission.previous??null,servicePins(c).previous??null)&&
    equal(admission.executor_claim,lock)&&equal(admission.control_files,[...controls,reference(c.root,at(c.txRoot,'executor.lock.json'))])&&
    admission.max_attempts===1&&admission.min_drain_ms===600000&&equal(admission.native_identity,a.native_identity)&&
    equal(admission.protected_files,[...m.files,...a.baseline.native,...a.baseline.config].map(({path,sha256})=>({path,sha256})))&&
    equal(admission.absent_files,[...(m.removed_files||[]).map(r=>r.path),intentRollback(c)])&&admission.watchdog_disposition==='DISABLED_BY_PC_DECISION'&&
    equal(admission.verifier,c.liveTooling??null),'G106_SERVICE_DISPATCH');
  for(const ref of admission.control_files)verifyReference(c.root,ref);
  process.kill(lock.pid,0);
  check(!exists(at(dir,'attempt.json'))&&!exists(at(dir,'launch-claim.json'))&&!exists(at(dir,'result.json')),'G106_SERVICE_ATTEMPT_USED');
  return admission;
}
// The real PS entry is also used by isolated tests; test context is temp-only and
// PS unconditionally stops before any runtime observation or service operation.
export function runG106ServiceChild(c,dir){
  const root=assertRoot(c.root,c.testMode===true),admissionFile=at(dir,'admission.json');
  check(dir===at(transactionPath(root,c.transactionId),servicePins(c).directory),'G106_SERVICE_CHILD_DIRECTORY');
  const testArgs=[];
  if(c.testMode){const file=at(dir,'isolated-context.json');writeNew(file,c);
    testArgs.push('-TestMode','-RecoveryTestContextSha256',hash(file));}
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',at(here,'deploy-dashboard-manifest.ps1'),
    '-V2DashboardRecovery','-V2Transaction',c.transactionId,'-ProductionRoot',root,'-OwnerTaskId',c.owner,
    '-RecoveryAdmissionSha256',hash(admissionFile),...testArgs],
    {encoding:'utf8',windowsHide:true,env:windowsPowerShellEnv(),timeout:c.testMode?60000:900000,maxBuffer:8*1024*1024});
  writeNew(at(dir,'child-result.json'),{at:now(),admission:reference(root,admissionFile),pid:result.pid,status:result.status,
    signal:result.signal,error:result.error?{message:result.error.message,code:result.error.code,stack:result.error.stack}:null,
    stdout:result.stdout??'',stderr:result.stderr??''});
  check(result.status===0&&!result.error,'G106_SERVICE_EXECUTION_STOP_RECOVER');return result;
}
function serviceResult(c,p,gate,result,admissionSha){
  check(result.schema_version==='g106-dashboard-service-result-v1'&&result.result==='DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE'&&
    result.transaction_id===c.transactionId&&result.lease_id===p.lease.lease_id&&result.fencing_generation===p.lease.fencing_generation&&
    sameHash(result.admission_sha256,admissionSha)&&equal(result.executor_claim,gate.executor_claim)&&
    result.watchdog_disposition==='DISABLED_BY_PC_DECISION'&&result.reauth_old_start_gate?.passed===true&&
    result.reauth_old_start_gate.start_attempted===true&&result.reauth_old_start_gate.elapsed_ms>=600000&&
    result.caller_job_proof?.caller_job_member===false&&result.caller_job_proof.caller_end_survival==='PASS',
    'G106_SERVICE_RESULT');
}
async function recoverDashboard(c){
  const {p,a,m}=persisted(c);owned(c,p,a);const controls=serviceEvidence(c,p,a,m),pin=servicePins(c),dir=at(c.txRoot,pin.directory);
  const resultFile=at(dir,'result.json'),admissionFile=at(dir,'admission.json'),completed=exists(resultFile);
  if(exists(dir)&&!completed){
    writeNew(at(dir,'reconcile-'+randomUUID()+'.json'),{result:'STOP_RECOVER',reason:'ATTEMPT_OUTCOME_UNRESOLVED_NO_RELAUNCH',observed_at:now()});
    throw Error('G106_SERVICE_ATTEMPT_USED');
  }
  let gate;
  if(!completed){
    const runtime=await runtimeSnapshot(c),native=nativeIdentity(c.root,runtime,true);
    check(equal(native,a.native_identity),'G106_SERVICE_NATIVE_CHANGED');await readWebSqlState(c,a.baseline);
    const claim=read(at(c.txRoot,'executor.lock.json'));check(claim.pid===process.pid,'G106_SERVICE_PARENT_REQUIRED');
    gate={schema_version:'g106-dashboard-service-admission-v1',transaction_id:c.transactionId,owner_task_id:c.owner,
      lease_id:p.lease.lease_id,fencing_generation:p.lease.fencing_generation,executor_claim:claim,
      verifier:c.liveTooling??null,previous:pin.previous??null,min_drain_ms:600000,max_attempts:1,created_at:now(),native_identity:native,
      runtime_before:runtime,control_files:[...controls,reference(c.root,at(c.txRoot,'executor.lock.json'))],
      protected_files:[...m.files,...a.baseline.native,...a.baseline.config].map(({path,sha256})=>({path,sha256})),
      absent_files:[...(m.removed_files||[]).map(r=>r.path),intentRollback(c)],
      watchdog_disposition:'DISABLED_BY_PC_DECISION'};
    writeNew(admissionFile,gate);cut(c,'g106-service-admission');
    if(c.testMode&&c.adapter?.recoverDashboard)await c.adapter.recoverDashboard(gate,dir,hash(admissionFile));
    else runG106ServiceChild(c,dir);
  }else gate=read(admissionFile);
  const r=read(resultFile);serviceResult(c,p,gate,r,hash(admissionFile));
  const launch=read(at(dir,'launch-claim.json')),attempt=read(at(dir,'attempt.json'));
  check(equal(launch.executor_claim,gate.executor_claim)&&equal(attempt.executor_claim,gate.executor_claim)&&
    sameHash(launch.admission_sha256,hash(admissionFile))&&sameHash(attempt.admission_sha256,hash(admissionFile)), 'G106_SERVICE_CLAIM_CHANGED');
  const h=await unchanged(c,a);check(h.runtime.dashboard_pid===r.generation.pid&&
    equal(h.runtime.services?.database,gate.runtime_before.services?.database)&&h.runtime.database_pid===gate.runtime_before.database_pid,'G106_SERVICE_GENERATION_CHANGED');
  if(c.testMode&&c.adapter?.ownership)check(await c.adapter.ownership(r,h),'G106_SERVICE_CALLER_PROOF');
  else {
    const proof={caller_job_proof:r.caller_job_proof,services:{dashboard:r.caller_job_proof.node},launcher:r.caller_job_proof.launcher};
    const ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:hash(at(here,'dashboard-caller-job.ps1'))},files:m.files}};
    verifyDashboardCallerProof(ctx,proof,{DashboardPid:h.runtime.dashboard_pid});
    const proofFile=at(dir,'ownership.json');if(!exists(proofFile))writeNew(proofFile,proof);else check(equal(read(proofFile),proof),'G106_SERVICE_PROOF_CHANGED');
    verifyLiveDashboardOwnership(ctx,reference(c.root,proofFile),h.runtime);
  }
  owned(c,p,a);serviceEvidence(c,p,a,m);
  if(!exists(at(dir,'reconciled.json')))writeNew(at(dir,'reconciled.json'),{result:r.result,receipt:reference(c.root,resultFile),journal_revision:2,lease_released:false,verified_at:now()});
  return {result:r.result,receipt:reference(c.root,resultFile),journal_revision:2,lease_released:false,replayed:completed};
}
const reconciliationPins=c=>c.testMode&&c.reconciliationPins?c.reconciliationPins:restored(c)?servicePins(c):G106_SERVICE_RECONCILIATION;
// Reuse successful canonical service receipts for this incident. Reconciliation
// observes the same generation after parent/child exit and never launches it.
function restoredServiceInputs(c,p,a,m,{afterRollback=false}={}){
  const s=servicePins(c),dir=at(c.txRoot,s.directory);
  if(afterRollback)verifyG106RecoveryPayload(c,p,a,m);else serviceEvidence(c,p,a,m);
  const gate=read(at(dir,'admission.json')),result=read(at(dir,'result.json')),child=read(at(dir,'child-result.json'));
  check(gate.schema_version==='g106-dashboard-service-admission-v1'&&gate.transaction_id===c.transactionId&&gate.owner_task_id===c.owner&&
    gate.lease_id===p.lease.lease_id&&gate.fencing_generation===p.lease.fencing_generation&&gate.min_drain_ms===600000&&gate.max_attempts===1&&
    equal(gate.native_identity,a.native_identity)&&equal(gate.protected_files,[...m.files,...a.baseline.native,...a.baseline.config].map(({path,sha256})=>({path,sha256})))&&
    (c.testMode||(g145(c)?equal(gate.verifier,c.liveTooling):gate.verifier?.executor_sha===c.liveTooling.executor_sha&&equal(gate.verifier?.g114_recovery,c.liveTooling.g114_recovery))),
    'G114_SERVICE_ADMISSION');
  serviceResult(c,p,gate,result,hash(at(dir,'admission.json')));
  check(child.status===0&&child.error===null&&child.signal===null&&Number.isSafeInteger(child.pid)&&child.pid>0&&
    equal(child.admission,reference(c.root,at(dir,'admission.json')))&&!exists(at(dir,'failure.json')),'G114_SERVICE_CHILD_RESULT');
  for(const name of ['attempt.json','launch-claim.json']){const r=read(at(dir,name));check(r.transaction_id===c.transactionId&&
    r.lease_id===p.lease.lease_id&&r.fencing_generation===p.lease.fencing_generation&&equal(r.executor_claim,gate.executor_claim)&&
    sameHash(r.admission_sha256,hash(at(dir,'admission.json'))),'G114_SERVICE_CLAIM');}
  const reconciled=read(at(dir,'reconciled.json'));
  check(reconciled.result===result.result&&equal(reconciled.receipt,reference(c.root,at(dir,'result.json')))&&
    reconciled.journal_revision===2&&reconciled.lease_released===false,'G114_SERVICE_RECONCILED');
  const proof=result.caller_job_proof,wrapper={caller_job_proof:proof,services:{dashboard:proof.node},launcher:proof.launcher};
  const ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',
    dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:s.caller_helper_sha256},files:m.files}};
  verifyDashboardCallerProof(ctx,wrapper,{DashboardPid:result.generation.pid});
  check(equal(proof.node,result.generation)&&sameHash(hash(at(here,'dashboard-caller-job.ps1')),s.caller_helper_sha256)&&
    sameHash(hash(at(here,'job-breakaway-launch.ps1')),s.launch_helper_sha256),'G114_SERVICE_GENERATION');
  const refs=['admission.json','attempt.json','launch-claim.json','result.json','child-result.json','reconciled.json'].map(n=>reference(c.root,at(dir,n)));
  for(const [f,h]of [[at(c.root,s.failure),s.failureSha256],[at(c.txRoot,'rollback.attempt.json'),s.attemptSha256],[at(c.txRoot,'rollback.dispatch.json'),s.dispatchSha256]]){
    external(f,h);refs.push(reference(c.root,f));}
  return {dir,gate,child,wrapper,ctx,refs,failure:result,pin:{directory:s.directory,generation:result.generation,
    original_verifier:gate.verifier??{test_mode:true},caller_helper_sha256:s.caller_helper_sha256}};
}
function restoredRollbackEvidence(c,requireAttempt){
  const {p,a,m}=persisted(c),i=restoredServiceInputs(c,p,a,m,{afterRollback:true}),s=servicePins(c),pin=rollbackPins(c);
  const adoption=read(at(i.dir,'adoption.json')),core=adoption.core;
  check(core.transaction_id===c.transactionId&&core.owner_task_id===c.owner&&core.lease_id===p.lease.lease_id&&
    core.fencing_generation===p.lease.fencing_generation&&core.journal_revision===2&&core.lease_released===false&&
    core.result==='DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE'&&core.max_new_launches===0&&core.original_child_exit===0&&
    core.original_result_absent===false&&equal(core.original_evidence,i.refs)&&equal(core.generation,i.pin.generation)&&
    equal(core.original_verifier,i.pin.original_verifier)&&equal(read(at(i.dir,'ownership.json')),i.wrapper),'G114_ROLLBACK_ADOPTION');
  for(const o of [adoption.first_observation,adoption.last_observation])check(o.actors_ended===true&&o.watchdog_disabled===true&&
    equal(o.producer_pids,[i.pin.generation.pid])&&equal(o.listener_pids,[i.pin.generation.pid])&&equal(o.identity,i.pin.generation),'G114_ROLLBACK_OBSERVATION');
  const root=at(c.txRoot,'recovery');check(!fs.lstatSync(root).isSymbolicLink()&&fs.readdirSync(root).every(n=>[s.directory,pin.directory].includes('recovery/'+n)),'G114_ROLLBACK_DIRECTORY');
  const refs=[...i.refs,reference(c.root,at(i.dir,'adoption.json')),reference(c.root,at(i.dir,'ownership.json'))];
  const dir=at(c.txRoot,pin.directory);
  if(exists(dir))check(!fs.lstatSync(dir).isSymbolicLink()&&fs.readdirSync(dir).every(n=>['attempt.json','dispatch.json'].includes(n)&&fs.lstatSync(at(dir,n)).isFile()&&!fs.lstatSync(at(dir,n)).isSymbolicLink()),'G114_ROLLBACK_DIRECTORY');
  if(requireAttempt){const f=at(dir,'attempt.json'),attempt=read(f),dispatch=read(at(dir,'dispatch.json'));
    check(attempt.transaction_id===c.transactionId&&attempt.owner_task_id===c.owner&&attempt.lease_id===p.lease.lease_id&&
      attempt.fencing_generation===p.lease.fencing_generation&&Number.isSafeInteger(attempt.executor_pid)&&typeof attempt.executor_token==='string'&&
      equal(attempt.evidence,refs)&&dispatch.transaction_id===c.transactionId&&equal(dispatch.attempt,reference(c.root,f)),'G114_ROLLBACK_DISPATCH');
    refs.push(reference(c.root,f),reference(c.root,at(dir,'dispatch.json')));}
  return refs;
}

function reconciliationInputs(c,p,a,m){
  if(restored(c))return restoredServiceInputs(c,p,a,m);
  const pin=reconciliationPins(c),dir=at(c.txRoot,pin.directory);serviceEvidence(c,p,a,m);
  check(pin.directory===servicePins(c).directory&&!['result.json','reconciled.json'].some(f=>exists(at(dir,f))),'G106_RECONCILIATION_OUTCOME_CONFLICT');
  const refs=Object.entries(pin.files).map(([f,h])=>{external(at(dir,f),h);return reference(c.root,at(dir,f));});
  const gate=read(at(dir,'admission.json')),failure=read(at(dir,'failure.json')),child=read(at(dir,'child-result.json'));
  check(gate.transaction_id===c.transactionId&&gate.owner_task_id===c.owner&&gate.lease_id===p.lease.lease_id&&gate.fencing_generation===p.lease.fencing_generation&&
    equal({executor_sha:gate.verifier?.executor_sha,authority_sha:gate.verifier?.authority_sha,fingerprint:gate.verifier?.g106_recovery?.verifier?.fingerprint},pin.original_verifier),'G106_RECONCILIATION_ORIGINAL_VERIFIER');
  for(const name of ['attempt.json','launch-claim.json','failure.json']){
    const r=read(at(dir,name));check(r.schema_version==='g106-dashboard-service-result-v1'&&r.transaction_id===c.transactionId&&r.lease_id===p.lease.lease_id&&r.fencing_generation===p.lease.fencing_generation&&
      equal(r.executor_claim,gate.executor_claim)&&sameHash(r.admission_sha256,hash(at(dir,'admission.json'))),'G106_RECONCILIATION_CLAIM');
  }
  check(failure.result==='STOP_RECOVER'&&failure.error==='G106_SERVICE_CALLER_SURVIVAL_UNPROVEN'&&failure.failure_phase==='START'&&failure.reauth_old_start_gate?.passed===true&&
    failure.reauth_old_start_gate.start_attempted===true&&failure.reauth_old_start_gate.elapsed_ms>=600000&&child.status===1&&child.error===null&&child.signal===null&&
    equal(child.admission,reference(c.root,at(dir,'admission.json')))&&Number.isSafeInteger(child.pid)&&child.pid>0,'G106_RECONCILIATION_FAILURE');
  const proof=read(at(dir,'caller-job-'+pin.token+'.proof.json')),requestFile=at(dir,'caller-job-'+pin.token+'.request.json');
  const request=external(requestFile,pin.request_sha256),samePath=(x,y)=>typeof x==='string'&&path.resolve(x).toLowerCase()===path.resolve(y).toLowerCase();
  check(proof.token===pin.token&&sameHash(proof.request_sha256,pin.request_sha256)&&request.token===pin.token&&
    samePath(request.service,at(c.root,'ops/ro-stack/dashboard-service.ps1'))&&samePath(request.script,at(c.root,'ops/ro-stack/dashboard.mjs'))&&
    samePath(request.state,at(c.root,'.local/ro-stack/dashboard/state.json'))&&equal(request.arguments,['-NoProfile','-File',request.service,'-Action','start'])&&
    sameHash(hash(at(here,'dashboard-caller-job.ps1')),pin.caller_helper_sha256)&&sameHash(hash(at(here,'job-breakaway-launch.ps1')),pin.launch_helper_sha256)&&
    sameHash(proof.launcher?.helper_sha256,pin.launch_helper_sha256)&&proof.launcher?.worker?.in_any_job===false&&proof.launcher?.child?.in_any_job===false&&equal(proof.node,pin.generation),'G106_RECONCILIATION_PROOF_BINDING');
  const wrapper={caller_job_proof:proof,services:{dashboard:proof.node},launcher:proof.launcher};
  const ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:pin.caller_helper_sha256},files:m.files}};
  verifyDashboardCallerProof(ctx,wrapper,{DashboardPid:pin.generation.pid});
  return {dir,pin,gate,failure,child,wrapper,ctx,refs:[...refs,reference(c.root,requestFile)]};
}
async function observeReconciliation(c,i){
  if(c.testMode)return c.adapter.reconcileObservation();
  const quote=s=>"'"+s.replaceAll("'","''")+"'";
  const code=`$ErrorActionPreference='Stop'; . ${quote(at(here,'job-breakaway-launch.ps1'))}; . ${quote(at(here,'krm-dashboard-phase.ps1'))}; Get-G106ReconciliationObservation -Root ${quote(c.root)} -DashboardPid ${i.pin.generation.pid} -OriginalParent ${i.gate.executor_claim.pid} -OriginalChild ${i.child.pid} -Transaction ${quote(c.transactionId)} | ConvertTo-Json -Depth 10 -Compress`;
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true,env:windowsPowerShellEnv(),timeout:30000,maxBuffer:1024*1024});
  check(r.status===0&&!r.error,'G106_RECONCILIATION_OBSERVATION:'+String(r.stderr||r.error||'').slice(0,1000));return JSON.parse(r.stdout.trim());
}
function checkReconciliationObservation(i,o,runtime){
  check(o?.actors_ended===true&&o.watchdog_disabled===true&&equal(o.producer_pids,[i.pin.generation.pid])&&equal(o.listener_pids,[i.pin.generation.pid]),'G106_RECONCILIATION_TOPOLOGY');
  assertDashboardCurrentIdentity(i.wrapper,o.identity,runtime);
}
async function reconcileDashboard(c){
  const {p,a,m}=persisted(c);owned(c,p,a);const i=reconciliationInputs(c,p,a,m),file=at(i.dir,'adoption.json'),replayed=exists(file);
  const core={schema_version:'g106-dashboard-service-adoption-v1',result:'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE',transaction_id:c.transactionId,
    owner_task_id:c.owner,lease_id:p.lease.lease_id,fencing_generation:p.lease.fencing_generation,journal_revision:2,lease_released:false,max_new_launches:0,
    original_evidence:i.refs,original_verifier:i.pin.original_verifier,reconciliation_verifier:c.liveTooling??{test_mode:true},
    generation:i.pin.generation,original_child_exit:i.child.status,original_result_absent:!restored(c),historical_drain:i.failure.reauth_old_start_gate};
  const saved=replayed?read(file):null;
  if(saved)check(equal(saved.core,core)&&equal(Object.keys(saved).sort(),['core','executor_claim','first_observation','last_observation','verified_at'])&&Number.isFinite(Date.parse(saved.verified_at))&&
    saved.executor_claim?.transaction_id===c.transactionId&&Number.isSafeInteger(saved.executor_claim.pid)&&typeof saved.executor_claim.token==='string','G106_RECONCILIATION_RECEIPT_CHANGED');
  const h=await unchanged(c,a);check(h.runtime.dashboard_pid===i.pin.generation.pid&&equal(h.runtime.services?.database,i.gate.runtime_before.services?.database)&&h.runtime.database_pid===i.gate.runtime_before.database_pid,'G106_SERVICE_GENERATION_CHANGED');
  const first=await observeReconciliation(c,i);checkReconciliationObservation(i,first,h.runtime);
  if(saved){checkReconciliationObservation(i,saved.first_observation,h.runtime);checkReconciliationObservation(i,saved.last_observation,h.runtime);}
  const proofFile=at(i.dir,'ownership.json');
  if(exists(proofFile))check(equal(read(proofFile),i.wrapper),'G106_SERVICE_PROOF_CHANGED');else writeNew(proofFile,i.wrapper);
  if(!c.testMode)verifyLiveDashboardOwnership(i.ctx,reference(c.root,proofFile),h.runtime);
  cut(c,'g106-reconciliation-ownership');
  const finalHealth=await unchanged(c,a);
  check(equal(finalHealth.runtime.services?.database,i.gate.runtime_before.services?.database)&&finalHealth.runtime.database_pid===i.gate.runtime_before.database_pid,'G106_SERVICE_GENERATION_CHANGED');
  const last=await observeReconciliation(c,i);checkReconciliationObservation(i,last,finalHealth.runtime);
  owned(c,p,a);reconciliationInputs(c,p,a,m);
  const claim=read(at(c.txRoot,'executor.lock.json'));check(claim.pid===process.pid&&equal(claim,c.executorClaim),'G106_RECONCILIATION_PARENT_REQUIRED');
  if(!saved)writeNew(file,{core,executor_claim:claim,first_observation:first,last_observation:last,verified_at:now()});
  cut(c,'g106-reconciliation-adoption');
  return {result:core.result,receipt:reference(c.root,file),journal_revision:2,lease_released:false,replayed};
}
const rollbackPins=c=>c.testMode&&c.rollbackPins?c.rollbackPins:g145(c)?G145_ROLLBACK:g114(c)?{directory:'recovery/g114-interrupted-rollback-1'}:G106_ROLLBACK_CONTINUATION;
const rollbackRecord=(c,name)=>at(c.txRoot,rollbackPins(c).directory+'/'+name);
export function g106RollbackEvidence(c,requireAttempt=false){
  if(restored(c))return restoredRollbackEvidence(g145ClosurePhase(c)&&!c.profile?context(c):c,requireAttempt);
  check(c.testMode===true||(!c.rollbackPins&&!c.servicePins&&!c.reconciliationPins&&!c.recoveryPins),'G106_RECOVERY_PINS_TEST_ONLY');
  const pin=rollbackPins(c),s=servicePins(c),q=reconciliationPins(c),p=recoveryPins(c);
  const dirs=[s.previous?.directory,s.directory,pin.directory].filter(Boolean),refs=[];
  const inventory=(dir,names)=>{check(!fs.lstatSync(dir).isSymbolicLink()&&fs.readdirSync(dir).every(n=>names.includes(n)&&fs.lstatSync(at(dir,n)).isFile()&&!fs.lstatSync(at(dir,n)).isSymbolicLink()),'G106_ROLLBACK_UNKNOWN_EVIDENCE');};
  const root=at(c.txRoot,'recovery');check(!fs.lstatSync(root).isSymbolicLink()&&fs.readdirSync(root).every(n=>dirs.includes('recovery/'+n)),'G106_ROLLBACK_UNKNOWN_DIRECTORY');
  const files={...q.files,...pin.ancillaryFiles,['caller-job-'+q.token+'.request.json']:q.request_sha256,'adoption.json':pin.adoptionSha256,'ownership.json':pin.ownershipSha256};
  inventory(at(c.txRoot,s.directory),[...Object.keys(files),...pin.streamFiles]);
  for(const name of pin.streamFiles)check(fs.existsSync(at(c.txRoot,s.directory+'/'+name)),'G106_ROLLBACK_STREAM_MISSING');
  for(const [name,h]of Object.entries(files)){const f=at(c.txRoot,s.directory+'/'+name);check(sameHash(hash(f),h),'G106_ROLLBACK_EVIDENCE_CHANGED');refs.push(reference(c.root,f));}
  if(s.previous){inventory(at(c.txRoot,s.previous.directory),['admission.json']);external(at(c.txRoot,s.previous.directory+'/admission.json'),s.previous.admissionSha256);refs.push(reference(c.root,at(c.txRoot,s.previous.directory+'/admission.json')));}
  for(const [f,h]of [[at(c.root,s.failure),s.failureSha256],[at(c.txRoot,'rollback.attempt.json'),s.attemptSha256],[at(c.txRoot,'rollback.dispatch.json'),s.dispatchSha256]]){external(f,h);refs.push(reference(c.root,f));}
  const adoption=read(at(c.txRoot,s.directory+'/adoption.json')).core;
  check(adoption.transaction_id===p.transaction&&adoption.owner_task_id===p.owner&&adoption.lease_id===p.leaseId&&adoption.fencing_generation===p.fence&&adoption.journal_revision===2&&adoption.lease_released===false&&adoption.result==='DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE'&&equal(adoption.generation,q.generation),'G106_ROLLBACK_ADOPTION_TUPLE');
  const dir=at(c.txRoot,pin.directory);
  if(exists(dir))inventory(dir,['attempt.json','dispatch.json']);
  if(requireAttempt){
    const attemptFile=rollbackRecord(c,'attempt.json'),attempt=read(attemptFile),dispatch=read(rollbackRecord(c,'dispatch.json'));
    check(attempt.transaction_id===p.transaction&&attempt.owner_task_id===p.owner&&attempt.lease_id===p.leaseId&&attempt.fencing_generation===p.fence&&Number.isSafeInteger(attempt.executor_pid)&&typeof attempt.executor_token==='string'&&equal(attempt.evidence,refs)&&dispatch.transaction_id===p.transaction&&equal(dispatch.attempt,reference(c.root,attemptFile)),'G106_ROLLBACK_CONTINUATION_BINDING');
    refs.push(reference(c.root,attemptFile),reference(c.root,rollbackRecord(c,'dispatch.json')));
  }
  return refs;
}
function interruptedRollbackInputs(c,p,a,m){
  const i=reconciliationInputs(c,p,a,m),refs=g106RollbackEvidence(c);
  check(equal(read(at(i.dir,'ownership.json')),i.wrapper),'G106_ROLLBACK_OWNERSHIP');return {...i,refs};
}
function intentRollback(c){return read(at(c.txRoot,'web.intent.json')).run_root+'/rollback-receipt.json';}

async function apply(c){
  const started=exists(at(c.txRoot,'journal.json'));
  const {p,a,m}=started?persisted(c):await claim(c);owned(c,p,a);
  const j=read(at(c.txRoot,'journal.json'));
  check(['READY','APPLIED'].includes(j.status),'G95_JOURNAL_STATE_INVALID');
  let h=await unchanged(c,a);
  if(j.status==='APPLIED'){dashboardReceipt(c,p,a,m,j.stages.web);observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null}))]);return {result:'APPLIED',replayed:false};}
  const intentFile=at(c.txRoot,'web.intent.json');
  if(!exists(intentFile)){
    candidate(m);check(equal(sources(c,m),a.source),'G95_TOOLING_OR_SOURCE_CHANGED');
    observedFiles(c,[...m.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256})),...(m.removed_files||[]).map(r=>({path:r.path,sha256:r.before_sha256}))]);
    const dir='.local/ro-stack/dashboard/deploy-receipts/manifest-'+randomUUID().replaceAll('-','');
    writeNew(intentFile,{transaction_id:c.transactionId,manifest:p.manifest,run_root:dir,receipt_path:dir+'/deploy-receipt.json',expected:'FULL_MANIFEST_EXACT',rollback:'EXACT_PREIMAGE_OR_REMOVE_PROVEN_ABSENT'});cut(c,'web-intent');
  }
  const intent=read(intentFile);check(intent.transaction_id===c.transactionId&&equal(intent.manifest,p.manifest),'G95_WEB_INTENT_CHANGED');
  const receipt=at(c.root,intent.receipt_path),attempt=at(c.txRoot,'web.attempt.json');
  if(!exists(receipt)){
    check(!exists(attempt),'G95_AMBIGUOUS_WEB_ATTEMPT_STOP_RECOVER');
    const l=read(at(c.txRoot,'executor.lock.json'));
    writeNew(attempt,{transaction_id:c.transactionId,executor_pid:l.pid,executor_token:l.token,started_at:now()});
    await invokeWeb(c,intent);cut(c,'web-receipt');
  }
  const ref=reference(c.root,receipt),r=dashboardReceipt(c,p,a,m,ref);
  observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null}))]);h=await unchanged(c,a);await ownership(c,a,r,h);owned(c,p,a);
  atomic(at(c.txRoot,'journal.json'),journal(c,'APPLIED',2,{lease:p.lease,stages:{web:ref},manifest:a.manifest}));cut(c,'applied');
  return {result:'APPLIED',transaction_id:c.transactionId,receipt:ref,lease:'ACTIVE',native_restart:false};
}
async function rollback(c){
  const {p,a,m}=persisted(c);owned(c,p,a);await unchanged(c,a);
  if((c.liveTooling?.g114_f34_recovery||c.liveTooling?.g106_recovery||c.liveTooling?.g114_recovery||c.liveTooling?.g145_recovery)||c.testMode&&c.recoveryPins)verifyG106RecoveryPayload(c,p,a,m);
  const j=read(at(c.txRoot,'journal.json'));check(['APPLIED','ROLLBACK_RESTORED'].includes(j.status),'G95_ROLLBACK_APPLIED_REQUIRED');
  const intent=read(at(c.txRoot,'web.intent.json')),file=at(c.root,intent.run_root+'/rollback-receipt.json');
  const continuing=c.action==='resume-rollback',attemptFile=continuing?rollbackRecord(c,'attempt.json'):at(c.txRoot,'rollback.attempt.json');
  if(!exists(file)){
    check(j.status==='APPLIED'&&!exists(attemptFile),'G95_AMBIGUOUS_ROLLBACK_STOP_RECOVER');
    dashboardReceipt(c,p,a,m,j.stages.web);observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null}))]);
    let extra={};
    if(continuing){const i=interruptedRollbackInputs(c,p,a,m),h=await unchanged(c,a);checkReconciliationObservation(i,await observeReconciliation(c,i),h.runtime);
      owned(c,p,a);interruptedRollbackInputs(c,p,a,m);extra={owner_task_id:c.owner,lease_id:p.lease.lease_id,fencing_generation:p.lease.fencing_generation,evidence:i.refs};}
    const lock=read(at(c.txRoot,'executor.lock.json'));check(!continuing||equal(lock,c.executorClaim),'G106_ROLLBACK_PARENT_CHANGED');
    writeNew(attemptFile,{transaction_id:c.transactionId,executor_pid:lock.pid,executor_token:lock.token,started_at:now(),...extra});cut(c,'g106-rollback-attempt');
    await invokeWeb(c,intent,true);cut(c,'g106-rollback-receipt');
  }
  const r=read(file);
  if(continuing||r.rollback_continuation){g106RollbackEvidence(c,true);check(equal(r.rollback_continuation?.attempt,reference(c.root,rollbackRecord(c,'attempt.json'))),'G106_ROLLBACK_RECEIPT_BINDING');}
  check(r.mode==='ROLLBACK'&&r.result==='PREIMAGE_RESTORED'&&r.final_state==='ORIGINAL_PREIMAGE'&&r.rollback_performed===true&&
    sameHash(r.manifest_sha256,a.manifest.sha256)&&r.candidate_commit===c.profile.sha&&r.health_after===true&&
    equal(r.native_pids_before,r.native_pids_after)&&equal([...r.files_changed].sort(),[...c.profile.paths].sort()),'G95_ROLLBACK_RECEIPT_INVALID');
  observedFiles(c,[...m.files.map(r=>({path:r.path,sha256:r.production_preimage==='ABSENT'?null:r.production_preimage_sha256})),...(m.removed_files||[]).map(r=>({path:r.path,sha256:r.before_sha256}))]);
  const h=await unchanged(c,a);owned(c,p,a);
  if((continuing||r.rollback_continuation)&&!c.testMode){const proof=r.dashboard_caller_job_proof;
    const ctx={root:c.root,bundle:{dashboard_ownership:'krm-dashboard-caller-ownership-v2',dashboard_caller_helper:{path:'ops/ro-stack/dashboard-caller-job.ps1',sha256:reconciliationPins(c).caller_helper_sha256},files:m.files}};
    const wrapper={caller_job_proof:proof,services:{dashboard:proof?.node},launcher:proof?.launcher};
    verifyDashboardCallerProof(ctx,wrapper,{DashboardPid:h.runtime.dashboard_pid});
    const dir=at(c.txRoot,servicePins(c).directory),i={wrapper,pin:{generation:proof.node},gate:read(at(dir,'admission.json')),child:read(at(dir,'child-result.json'))};
    checkReconciliationObservation(i,await observeReconciliation(c,i),h.runtime);owned(c,p,a);}
  if(j.status==='APPLIED')atomic(at(c.txRoot,'journal.json'),journal(c,'ROLLBACK_RESTORED',3,{lease:p.lease,stages:j.stages,rollback:reference(c.root,file)}));
  // This is a recovery stop, never a fabricated promotion or silent lease clear.
  return {result:'ROLLBACK_RESTORED',receipt:reference(c.root,file),lease:'ACTIVE',recovery_decision:'HOLD_FOR_CANONICAL_TERMINAL_RECONCILIATION'};
}
function acceptance(c,a,m){return c.validationProfile.measureSync('acceptance_evidence_hashing',()=>acceptanceObservation(c,a,m));}
function acceptanceObservation(c,a,m){
  const r=external(c.acceptanceFile,c.acceptanceSha256);
  check(r.schema_version===format(c,'g95-live-acceptance-v1')&&r.transaction_id===c.transactionId&&r.owner_task_id===c.owner&&
    r.web_sha===c.profile.sha&&sameHash(r.manifest_sha256,a.manifest.sha256)&&r.pass===true&&r.console_errors===0&&
    r.protected_login_select==='PASS'&&['desktop','mobile'].every(k=>r[k]?.browser_observed===true&&r[k].pass===true&&r[k].control_count>0)&&
    r.evidence?.length>0,'G95_LIVE_ACCEPTANCE_REQUIRED');
  for(const e of r.evidence)check(path.isAbsolute(e.path||'')&&sameHash(hash(e.path),e.sha256),'G95_ACCEPTANCE_EVIDENCE_CHANGED');
  supportEvidence(c,m,r,'live');
  return r;
}
function terminalPlan(c,p,a,m,j,accepted,t,acceptanceRef){
    check(j.status==='APPLIED'&&j.revision===2&&j.transaction_id===c.transactionId&&j.owner_task_id===c.owner&&equal(j.lease,p.lease),'G95_APPLIED_REQUIRED');
    const receipt={schema_version:format(c,'web-only-g95-final-v1'),transaction_id:c.transactionId,deploy_id:c.transactionId,
      owner_task_id:c.owner,result:'PROMOTED',predecessor:a.baseline.product.transaction_id,lease_id:p.lease.lease_id,
      fencing_generation:p.lease.fencing_generation,consumed_failed_fence:a.baseline.failed_closure,
      consumed_failed_evidence:a.baseline.failed_closure?s16FailedClosurePacket(c.root,a.baseline.failed_closure.transaction_id,c.testMode?{testMode:true,pins:c.adapter.closurePins,...c.adapter?.historyOptions}:{}):[],
      product_fence:a.baseline.product.fence,previous_control_fence:a.baseline.current_fence,
      web_changed:true,native_changed:false,native_restart:false,assets_changed:isPrivateAddition(m.release_data),sql_changed:false,config_changed:false,
      web_git_sha:c.profile.sha,native_git_sha:a.baseline.release.native_sha,asset_git_sha:isPrivateAddition(m.release_data)?m.release_data.sources.assets.sha:a.baseline.release.asset_sha,
      files:m.files.filter(r=>c.profile.paths.includes(r.path)),removed_files:m.removed_files,complete_manifest:reference(c.root,p.manifest.path),
      dashboard_deploy_receipt:j.stages.web.path,dashboard_deploy_receipt_sha256:j.stages.web.sha256,health:'PASS',openkore_runtime_count:0,live_acceptance_results:accepted,
      ...(m.release_data?.cutover?releaseReceiptIdentity(m.release_data):{}),
      ...adoptionReceiptIdentity(c.liveTooling),
      native_identity:a.native_identity,admission:reference(c.root,p.admission.path),finalized_at:t,
      ...(c.postRebootContinuation?{runtime_reconciliation:reference(c.root,rebootFile(c,'post-reboot-reconciliation.json')),
        continuation_native_identity:read(rebootFile(c,'post-reboot-reconciliation.json')).new_native_identity}:{} )};
    const rf={path:path.relative(c.root,at(c.txRoot,'final-receipt.json')).replaceAll('\\','/'),sha256:digest(serial(receipt))};
    const state={...a.baseline.state,production_drift:'CLOSED',drift_reason:null,deployment_lease:'RELEASED',pending_krm_transaction:null,
      deployment_disposition:'PROMOTED',fencing_generation:p.lease.fencing_generation,current_deploy_id:c.transactionId,current_web_git_sha:c.profile.sha,
      last_deploy_receipt:rf.path,last_deploy_receipt_sha256:rf.sha256,web_only_consumed_failure:a.baseline.failed_closure,
      ...(isPrivateAddition(m.release_data)?{current_asset_git_sha:m.release_data.sources.assets.sha}: {})};
    if(m.release_data?.cutover){
      state.last_successful_product_version={product_version:m.release_data.cutover.product_version,deploy_id:c.transactionId,fence:p.lease.fencing_generation,receipt_sha256:rf.sha256,manifest_digest:m.release_data.digest};
      state.latest_deployment_transaction_state={transaction_id:c.transactionId,status:'FINALIZED',fence:p.lease.fencing_generation,revision:3,receipt_sha256:rf.sha256};
    }
    delete state.last_failed_transaction_closure;
    return {schema_version:format(c,'krm-g95-terminal-intent-v1'),receipt,state,acceptance:acceptanceRef,
      journal:journal(c,'FINALIZED',3,{lease:p.lease,stages:j.stages,final_receipt:rf}),
      closed:{transaction_id:c.transactionId,status:'CLOSED',final_receipt_sha256:rf.sha256},
      released:{transaction_id:c.transactionId,lease_id:p.lease.lease_id,final_receipt_sha256:rf.sha256,fencing_generation:p.lease.fencing_generation,result:'RELEASED'},
      expected_state:openState(a,p.lease),expected_journal:j,expected_lease:p.lease,expected_pending:pendingFor(p.lease)};
}
// terminal.intent is also the single-use reservation: it is exclusively created,
// contains the complete recoverable plan, and admits only its exact durable prefix.
async function adoptionBoundary(c,p,a,m,j,verifyState,point,write){
  if(!c.liveTooling?.adoption)return write();
  cut(c,'adoption-before-'+point);
  const lock=()=>check(equal(read(at(c.txRoot,'executor.lock.json')),c.executorClaim),'G95_ADOPTION_LOCK_CHANGED');
  lock();verifyState();
  check(equal(context(c).liveTooling,c.liveTooling),'G95_ADOPTION_AUTHORITY_CHANGED');
  const h=await unchanged(c,a),r=dashboardReceipt(c,p,a,m,j.stages.web);
  verifyRebootDashboardOwnership(c,a,r,h);
  observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null}))]);
  acceptance(c,a,m);
  for(const f of ['native-deploy.lock','native-amendment-deploy.lock','dashboard-deploy.lock'])check(!exists(at(c.root,'.local/ro-stack/'+f)),'G95_COMPETING_DEPLOYMENT');
  assertNoLiveTransaction(c.root,c.transactionId,c.testMode?{testMode:true,pins:c.adapter?.closurePins,...c.adapter?.historyOptions}:{});
  // Write inside this frame: returning to an awaiting caller would yield a
  // microtask between the final comparison and the mutation.
  check(equal(context(c).liveTooling,c.liveTooling),'G95_ADOPTION_AUTHORITY_CHANGED');
  check(equal(persisted(c),{p,a,m}),'G95_ADOPTION_ARTIFACT_CHANGED');lock();verifyState();
  return write();
}
// Read-only authentication for inherited assets while this same ordinary
// successor is interrupted within its existing finalization prefix.
export function verifyWebTerminalPrefix(c,p,a,m,t){
  check(t.acceptance?.path===at(c.txRoot,'acceptance.json')&&Number.isFinite(Date.parse(t.receipt?.finalized_at)),'G95_TERMINAL_ACCEPTANCE_CHANGED');
  const accepted=acceptance({...c,validationProfile:profileValidation(),acceptanceFile:t.acceptance.path,acceptanceSha256:t.acceptance.sha256},a,m);
  check(equal(t,terminalPlan(c,p,a,m,t.expected_journal,accepted,t.receipt.finalized_at,t.acceptance)),'G95_TERMINAL_INTENT_CHANGED');
  const steps=[['final-receipt.json',undefined,t.receipt],['journal.json',t.expected_journal,t.journal],
    [STATE,t.expected_state,t.state],['closed.json',undefined,t.closed],[KRM_PENDING,t.expected_pending,null],
    [KRM_LEASE,t.expected_lease,null],['lease-released.json',undefined,t.released]];
  return terminalPrefixIndex(steps.map(([name])=>{const f=at(name.startsWith('.local/')?c.root:c.txRoot,name);return exists(f)?read(f):undefined;}),steps);
}
async function finalize(c){
  const {p,a,m}=persisted(c),terminalFile=at(c.txRoot,'terminal.intent.json'),resume=c.liveTooling?.terminal_resume;
  // A terminal resume never creates or regenerates a plan.
  if(resume)check(exists(terminalFile),'G95_TERMINAL_RESUME_INTENT_REQUIRED');
  if(!exists(terminalFile)){
    owned(c,p,a);const j=read(at(c.txRoot,'journal.json'));check(j.status==='APPLIED'&&j.revision===2,'G95_APPLIED_REQUIRED');
    const h=await unchanged(c,a),d=dashboardReceipt(c,p,a,m,j.stages.web);observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null}))]);await ownership(c,a,d,h);
    const accepted=acceptance(c,a,m);
    const ref=await adoptionBoundary(c,p,a,m,j,()=>owned(c,p,a),'acceptance.json',
      ()=>archiveExact(c.acceptanceFile,at(c.txRoot,'acceptance.json'),c.acceptanceSha256));
    await adoptionBoundary(c,p,a,m,j,()=>owned(c,p,a),'terminal.intent.json',()=>{
      writeNew(terminalFile,terminalPlan(c,p,a,m,j,accepted,now(),ref));cut(c,'terminal-intent');
    });
  }
  const t=read(terminalFile);
  check(t.acceptance?.path===at(c.txRoot,'acceptance.json')&&Number.isFinite(Date.parse(t.receipt?.finalized_at)),'G95_TERMINAL_ACCEPTANCE_CHANGED');
  const accepted=acceptance({...c,acceptanceFile:t.acceptance.path,acceptanceSha256:t.acceptance.sha256},a,m);
  if(resume){
    verifyFrozenTerminalIntent(t,hash(terminalFile),resume);
    check(equal(t.receipt.live_acceptance_results,accepted),'G95_TERMINAL_RESUME_ACCEPTANCE');
  }else check(equal(t,terminalPlan(c,p,a,m,t.expected_journal,accepted,t.receipt.finalized_at,t.acceptance)),'G95_TERMINAL_INTENT_CHANGED');
  // Each prefix is durable. Resume accepts only the expected old value or the exact planned value.
  const steps=[['final-receipt.json',undefined,t.receipt],['journal.json',t.expected_journal,t.journal],
    [STATE,t.expected_state,t.state],['closed.json',undefined,t.closed],[KRM_PENDING,t.expected_pending,null],
    [KRM_LEASE,t.expected_lease,null],['lease-released.json',undefined,t.released]];
  const paths=steps.map(([name])=>at(name.startsWith('.local/')?c.root:c.txRoot,name));
  const progress=()=>{
    const actual=paths.map(f=>exists(f)?read(f):undefined);
    return terminalPrefixIndex(actual,steps);
  };
  progress();
  const h=await unchanged(c,a),d=dashboardReceipt(c,p,a,m,t.expected_journal.stages.web);
  observedFiles(c,[...m.files,...(m.removed_files||[]).map(r=>({path:r.path,sha256:null}))]);await ownership(c,a,d,h);
  if(resume){
    const claim=at(c.txRoot,TERMINAL_RESUME_CLAIM);
    check(!exists(claim),'G95_TERMINAL_RESUME_CONSUMED');
    const index=progress(),producer={executor_sha:resume.historical.tooling_sha,authority_sha:resume.historical.authority_sha,fingerprint:resume.historical.fingerprint},
      resumer={executor_sha:resume.successor.tooling_sha,authority_sha:c.liveTooling.authority_sha,fingerprint:resume.successor.fingerprint},
      prefix=paths.map(f=>({path:path.relative(c.root,f).replaceAll('\\','/'),sha256:exists(f)?hash(f):null}));
    verifyTerminalResume({planBytes:fs.readFileSync(terminalFile),contract:{schema_version:'krm-immutable-terminal-resume-v1',allowed_resume_count:1,
      plan_sha256:resume.terminal_intent_sha256,tuple:resume.tuple,producer,resumer,prefix,cas_index:index,stale_lock:resume.stale_lock},
      observed:{tuple:resume.tuple,producer,resumer,prefix,cas_index:index,stale_lock:resume.stale_lock,consumed:false,current_authority_exact:true}});
    writeNew(claim,{schema_version:G95_TERMINAL_RESUME_SCHEMA,transaction_id:c.transactionId,terminal_intent_sha256:hash(terminalFile),
      prefix_index_before:progress(),historical:resume.historical,successor:resume.successor,
      successor_authority_sha:c.liveTooling.authority_sha,executor_claim:c.executorClaim,claimed_at:now()});
  }
  for(let n=progress();n<steps.length;n++){
    await adoptionBoundary({...c,acceptanceFile:t.acceptance.path,acceptanceSha256:t.acceptance.sha256},p,a,m,t.expected_journal,
      ()=>{check(equal(read(terminalFile),t),'G95_TERMINAL_INTENT_CHANGED');
        check(progress()===n,'G95_TERMINAL_ORDER_CHANGED');},steps[n][0],()=>{
        check(progress()===n,'G95_TERMINAL_ORDER_CHANGED');
        const [name,before,after]=steps[n],f=paths[n];
        if(after===null)fs.unlinkSync(f);else if(before===undefined)writeNew(f,after);else atomic(f,after);cut(c,'final-'+name);
      });
  }
  return {result:'FINALIZED',transaction_id:c.transactionId,final_receipt:reference(c.root,at(c.txRoot,'final-receipt.json')),lease:'RELEASED',pending:null,drift:'CLOSED'};
}
export async function executeG95(args){
  const validationProfile=args.validationProfile??profileValidation(),result=await executeG95Internal({...args,validationProfile});
  return args.profileRequested?{...result,validation_profile:validationProfile.report()}:result;
}
async function executeG95Internal(args){
  const c=phaseSync(args.validationProfile,'web_context',()=>context(args));
  if(c.liveTooling?.adoption)check(!exists(at(c.txRoot,'lease-released.json')),'G95_ADOPTION_ALREADY_CONSUMED');
  await phase(c.validationProfile,'reboot_policy',()=>hydrateRebootPolicy(c));
    if(c.action==='prepare'){
    const b=await phase(c.validationProfile,'predecessor_baseline',()=>baseline(c)),stage=outside(c.root,c.candidateRoot),output=outside(c.root,c.output);
    check(!exists(stage)&&!exists(output)&&path.isAbsolute(c.sourceRoot||''),'G95_FRESH_STAGING_REQUIRED');
    phaseSync(c.validationProfile,'source_published',()=>published(c.sourceRoot,c.profile.ref,c.profile.sha));
    phaseSync(c.validationProfile,'predecessor_history',()=>historical(c,b));
    const inheritedProof=isPrivateAddition(c.releaseData)?readV2InheritedAssetProof({promotion_mode:c.profile.mode,production_root:c.root,
      release_data:c.releaseData,web_only_governance:{assets_changed:true}},c.testMode?{testMode:true}:{}):undefined;
    if(c.privateRoot)assertWebCandidateSourceRoot(c.privateRoot,c.root);
    const privateAssets=readWebPrivateAddition(c,{release_data:c.releaseData,private_asset_source_root:c.privateRoot});
    const files=prepareWebCandidateFiles(c,b,privateAssets);
    const m={schema_version:'web-complete-v1',promotion_mode:c.profile.mode,candidate_id:c.transactionId,candidate_commit:c.profile.sha,web_git_sha:c.profile.sha,
      candidate_native_commit:b.release.native_sha,candidate_root:path.resolve(stage),source_root:path.resolve(c.sourceRoot),production_root:c.root,
      canonical_repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',canonical_branch:c.profile.ref.slice(11),generated_at:now(),...b.asset_identity,
      ...(privateAssets?{private_asset_source_root:path.resolve(c.privateRoot),private_asset_read_contract:privateAssets.proof.read_contract,asset_release:privateAdditionProfile(c.releaseData).tag,
        asset_manifest_sha256:c.releaseData.private_assets.manifest_sha256,asset_package_sha256:c.releaseData.private_assets.package_sha256}:{}),
      files,file_count:files.length,total_payload_bytes:files.reduce((n,r)=>n+r.size,0),removed_files:c.releaseData?.changes.filter(r=>r.operation==='DELETE')||[],
      ...(c.releaseData?{release_data:c.releaseData}:{}),
      web_only_governance:{schema_version:c.profile.schema,owner_task_id:c.owner,transaction_id:c.transactionId,
        product_predecessor:b.product.transaction_id,product_fence:b.product.fence,current_fence:b.current_fence,
        native_sha:b.release.native_sha,asset_sha:b.release.asset_sha,native_changed:false,native_restart:false,assets_changed:isPrivateAddition(c.releaseData),sql_changed:false,config_changed:false}};
    m.manifest_digest=manifestDigest(m);validateHeader(m,undefined,undefined,inheritedProof);
    admitScope(c,m,{owner:c.owner,product:b.product,current_fence:b.current_fence,native_sha:b.release.native_sha,asset_sha:b.release.asset_sha,baseline:b.baseline});
    check(sameHash(hash(at(c.root,STATE)),b.state_sha256),'G95_PREPARATION_BASE_CHANGED');writeNew(output,m);
    return {result:'PREPARED_NOT_ADMITTED',manifest:refAbs(output),production_touched:false};
  }
  if(['precheck','admit'].includes(c.action)){
    const r=await precheckG95(c);if(c.action==='admit'){writeNew(outside(c.root,c.output),r);return {eligible:true,admission:refAbs(c.output),production_touched:false};}return r;
  }
  if(c.action==='post-reboot-preflight'){check(c.postRebootContinuation,'REBOOT_EXPLICIT_CONTINUATION_REQUIRED');return reconcileReboot(c);}
  if(c.action==='health'){const {p,a}=persisted(c);owned(c,p,a);const h=await unchanged(c,a);return {result:'HEALTH_PASS',native_identity:h.native,production_touched:false};}
  if(c.action==='acceptance'){const {p,a,m}=persisted(c);owned(c,p,a);if(c.postRebootContinuation)await unchanged(c,a);return {result:'ACCEPTANCE_VERIFIED',acceptance:acceptance(c,a,m),product_promoted:false};}
  check(c.execute===true&&['seal','apply','resume','rollback','finalize','post-reboot-reconcile','post-reboot-lifecycle','recover-dashboard','reconcile-dashboard','resume-rollback','recover-web-payload'].includes(c.action),'G95_EXPLICIT_CANONICAL_EXECUTION_REQUIRED');
  if(c.action.startsWith('post-reboot-'))check(c.postRebootContinuation,'REBOOT_EXPLICIT_CONTINUATION_REQUIRED');
  const release=lockExecutor(c,{reclaimStale:!c.liveTooling?.adoption});
  if(c.liveTooling?.adoption||['reconcile-dashboard','resume-rollback'].includes(c.action))c.executorClaim=release.claim;
  c.executing=true;
  try{if(c.action==='seal'){const {p}=await claim(c);return {result:'SEALED',transaction_id:c.transactionId,lease_id:p.lease.lease_id,fence:p.lease.fencing_generation};}
    return c.action==='reconcile-dashboard'?await reconcileDashboard(c):c.action==='recover-dashboard'?await recoverDashboard(c):c.action==='post-reboot-lifecycle'?await lifecycleReboot(c):c.action==='post-reboot-reconcile'?await reconcileReboot(c):
      c.action==='recover-web-payload'?await recoverWebPayload(c):c.action==='finalize'?await finalize(c):['rollback','resume-rollback'].includes(c.action)?await rollback(c):await apply(c);}finally{release();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{check([7,9].includes(process.argv.length)&&process.argv[2]==='g106-service-gate','G106_SERVICE_GATE_ARGUMENTS');
    const [, , ,root,owner,admissionSha256,transactionId,mode,testSha]=process.argv;let isolated={};
    if(mode){check(mode==='--isolated','G106_SERVICE_GATE_ARGUMENTS');assertRoot(root,true);
      isolated=external(at(transactionPath(root,transactionId),G106_SERVICE.directory+'/isolated-context.json'),testSha);
      check(isolated.testMode===true&&isolated.root===root&&isolated.owner===owner&&isolated.transactionId===transactionId,'G106_SERVICE_TEST_CONTEXT');}
    console.log(JSON.stringify(g106ServiceGate({...isolated,root,owner,admissionSha256,transactionId})));
  }catch(e){console.error(e.stack);process.exitCode=1;}
}
