// Direct G145 incident cases only. External process/clock/transport observations
// are synthetic; admission, child gate, CAS and receipt consumers are the real code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fixture} from './krm-release-data-fixture.mjs';
import {webFixture} from './krm-web-only-fixture.mjs';
import {bindFixtureCutover} from './test-krm-g95-postapply-closure.mjs';
import {G145_CLOSURE as G,G145_SERVICE as S,G145_ROLLBACK as R,G145_INCIDENT_REF,G145_VERIFIER_REF,
  G145_INCIDENT_ACTIONS,G145_INCIDENT,g145IncidentContinuation,g145ClosureContinuation,
  validateG145ClosureAuthority,g145VerifierRef,verifyG145IncidentActors,verifyG145ServiceIncident} from '../krm-g145-failed-closure.mjs';
import {AUTHORITY_PATH} from '../krm-v2-authority.mjs';
import {executeG95,g95PayloadGate,g106ServiceGate,g106RollbackEvidence} from '../krm-web-only-executor.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {precheckPostapplyClosure,closePostapply,verifyPostapplyTerminal} from '../krm-g95-postapply-closure.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {STATE,at,hash,read,reference,assertFiles} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
const root=path.resolve(import.meta.dirname,'../../..');
const put=(f,b)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);};

test('G145 fresh same-PID absence only, with retained observations and opaque rejection',()=>{
 const quoted=f=>f.replaceAll("'","''"),manifest=quoted(at(root,'ops/ro-stack/deploy-dashboard-manifest.ps1')),
   phase=quoted(at(root,'ops/ro-stack/krm-dashboard-phase.ps1'));
 const code=`$ErrorActionPreference='Stop'
function Import-ExactFunction($file,$name){$errors=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile($file,[ref]$null,[ref]$errors);if($errors.Count){throw 'PARSE_ERROR'};$f=$ast.FindAll({param($n)$n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true);if($f.Count -ne 1){throw 'FUNCTION_COUNT'};Set-Item -Path ('Function:global:'+$name) -Value ([scriptblock]::Create($f[0].Body.Extent.Text.Trim('{}')))}
Import-ExactFunction '${manifest}' 'Get-DashboardProducerSnapshot'
$errors=$null;$ast=[System.Management.Automation.Language.Parser]::ParseFile('${phase}',[ref]$null,[ref]$errors);if($errors.Count){throw 'PHASE_PARSE'}
$fn=$ast.FindAll({param($n)$n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-G106ReconciliationObservation'},$true);. ([scriptblock]::Create($fn[0].Extent.Text))
$TestMode=$false;$plan=@{Production='C:\\fixture'};$script:mode='absent';$script:probes=0;$script:reauthExitedNodes=@();$script:enumerate='main'
function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec,$ErrorAction)
 if($Filter -eq 'ProcessId=77'){$script:probes++;if($script:mode -eq 'probe-error'){throw 'CIM_FAILED'};if($script:mode -eq 'absent'){return};return @{ProcessId=77;CommandLine=$(if($script:mode -eq 'reused'){'node unrelated.mjs'}else{$null});ExecutablePath='opaque'}}
 if($Filter -like 'ProcessId=*'){return}
 $opaque=@{ProcessId=77;ParentProcessId=27556;CreationDate='2026-10-11';CommandLine=$null;ExecutablePath=$null};$opaque
 if($script:enumerate -eq 'reconcile'){@{ProcessId=55;CommandLine='node C:\\fixture\\ops\\ro-stack\\dashboard.mjs';ExecutablePath='node.exe'}}
}
function Get-NetTCPConnection {param($State,$ErrorAction)if($script:enumerate -eq 'reconcile'){@{LocalPort=8788;OwningProcess=55}}}
function Get-ScheduledTask {param($TaskName,$ErrorAction)if($TaskName -cne 'GhostIslandRO-WebInfraWatchdog'){throw 'TASK_NAME'};@{TaskPath='\\';TaskName=$TaskName;Settings=@{Enabled=$false}}}
function New-Object {param($ComObject)$s=[pscustomobject]@{};$s|Add-Member ScriptMethod Connect {};$s|Add-Member ScriptMethod GetRunningTasks {param($flag)return @()};return $s}
function Get-LaunchProcessIdentity {param($pidValue)return @{pid=$pidValue}}
$count=0
foreach($tx in @('G145_APP_ICON_F35_20261010','G114_WORLD_TREE_SERVICE_UI_20261009')){
 $V2Transaction=$tx;$script:mode='absent';$script:reauthExitedNodes=@();$before=$script:probes;$r=Get-DashboardProducerSnapshot
 if($r.pids.Count -ne 0 -or $script:probes -ne ($before+1) -or $script:reauthExitedNodes.Count -ne 1 -or $script:reauthExitedNodes[0].pid -ne 77 -or -not $script:reauthExitedNodes[0].observed_absent_at){throw 'ABSENCE_NOT_PROVEN'};$count++
 foreach($m in @('alive','reused','probe-error')){$script:mode=$m;try{Get-DashboardProducerSnapshot;throw 'MISSED'}catch{if($_.Exception.Message -notin @('REAUTH_NODE_IDENTITY_UNKNOWN','CIM_FAILED')){throw}};$count++}
}
$V2Transaction='G106_WORLD_TREE_UI_20261008';$script:mode='absent';$before=$script:probes
try{Get-DashboardProducerSnapshot;throw 'MISSED'}catch{if($_.Exception.Message -ne 'REAUTH_NODE_IDENTITY_UNKNOWN'){throw}};if($script:probes -ne $before){throw 'LEGACY_CHANGED'};$count++
$script:enumerate='reconcile';$script:mode='absent';$r=Get-G106ReconciliationObservation -Root 'C:\\fixture' -DashboardPid 55 -OriginalParent 1760 -OriginalChild 19316 -Transaction 'G145_APP_ICON_F35_20261010'
if($r.producer_pids.Count -ne 1 -or $r.producer_pids[0] -ne 55 -or $r.listener_pids[0] -ne 55 -or $r.exited_nodes.Count -ne 1 -or -not $r.exited_nodes[0].observed_absent_at -or -not $r.actors_ended){throw 'RECONCILE_ABSENCE'};$count++
foreach($m in @('alive','reused','probe-error')){$script:mode=$m;try{Get-G106ReconciliationObservation 'C:\\fixture' 55 1760 19316 'G145_APP_ICON_F35_20261010';throw 'MISSED'}catch{if($_.Exception.Message -notmatch '^(REAUTH_NODE_IDENTITY_UNKNOWN:77|CIM_FAILED)$'){throw}};$count++}
$script:mode='absent';$before=$script:probes;try{Get-G106ReconciliationObservation 'C:\\fixture' 55 1760 19316 'G114_WORLD_TREE_SERVICE_UI_20261009';throw 'MISSED'}catch{if($_.Exception.Message -ne 'REAUTH_NODE_IDENTITY_UNKNOWN:77'){throw}};if($script:probes -ne $before){throw 'RECONCILE_LEGACY_CHANGED'};$count++
'G145_PRODUCER_CASES_PASS='+$count`;
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true,timeout:15000});
 assert.equal(r.status,0,r.stderr||r.stdout);assert.match(r.stdout,/G145_PRODUCER_CASES_PASS=14/);
});

async function setup(t){
 const replaced=['ops/ro-stack/dashboard/index.html'],added=['apple-touch-icon.png','icon-192.png','icon-512.png','manifest.json'].map(n=>'ops/ro-stack/dashboard/app-icon/'+n);
 const f=await fixture(t,(t,p)=>{Object.assign(p,{fixtureOwner:G.owner,replaced,added,paths:[...replaced,...added],fixtureRetainedPaths:['ops/ro-stack/dashboard-service.ps1']});return webFixture(t,p);});
 Object.assign(f.m,{asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256});
 f.b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,f.m[k]]));f.b.failed_closure=null;f.b.current_fence=35;f.b.product.fence=35;
 const prefix='.local/ro-stack/krm-transactions/'+G.product+'/',bundleDir=at(f.root,prefix+'bundle');
 const old={...f.b.asset_identity,files:f.m.files.filter(r=>r.production_preimage!=='ABSENT').map(r=>({...r,sha256:r.production_preimage_sha256,size:fs.statSync(at(f.root,r.path)).size}))};f.write(bundleDir,'manifest.json',old);
 const bundle=f.write(bundleDir,'bundle.json',{owner_task_id:KRM.owner,release:f.b.release,files:f.b.baseline,native:f.b.native,sql:f.b.sql,config:f.b.config,manifest:reference(bundleDir,at(bundleDir,'manifest.json'))});
 const binding={transaction_id:G.product,lease_id:'isolated-product-lease',fencing_generation:35,bundle_sha256:hash(bundle)};
 const product=f.write(f.root,prefix+'final-receipt.json',{...binding,result:'PROMOTED',release:f.b.release,bundle:reference(f.root,bundle)}),finalRef=reference(f.root,product);
 f.write(f.root,prefix+'journal.json',{...binding,status:'FINALIZED',revision:13,owner_task_id:KRM.owner,lease:{...binding,status:'ACTIVE',owner_task_id:KRM.owner},final_receipt:finalRef});
 f.write(f.root,prefix+'closed.json',{...binding,receipt:finalRef});f.write(f.root,prefix+'lease-released.json',{...binding,terminal_receipt:finalRef});
 Object.assign(f.b.product,{transaction_id:G.product,web_sha:f.b.release.web_sha,final_receipt:finalRef});f.b.transaction={transaction_id:G.product,status:'FINALIZED',revision:13,fence:35,receipt_sha256:hash(product)};
 Object.assign(f.b.state,{current_deploy_id:G.product,current_web_git_sha:f.b.release.web_sha,fencing_generation:35,current_native_git_sha:f.b.release.native_sha,current_asset_git_sha:f.b.release.asset_sha,last_deploy_receipt:finalRef.path,last_deploy_receipt_sha256:finalRef.sha256});
 delete f.b.state.last_failed_transaction_closure;f.write(f.root,STATE,f.b.state);f.b.state_sha256=hash(at(f.root,STATE));f.configure(G.transaction,G.ui);bindFixtureCutover(f);await f.admit();await f.apply();
 const tx=at(f.root,'.local/ro-stack/krm-transactions/'+G.transaction),j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json')),intent=read(at(tx,'web.intent.json'));
 const d=read(at(f.root,intent.receipt_path)),md={sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32};
 const rows=f.m.release_data.changes.filter(r=>r.before_sha256!==null).map(r=>{const file=f.write(f.root,intent.run_root+'/backup/'+r.path+'.metadata.json',md);return {path:r.path,sha256:hash(file)};});
 const metadata=f.write(f.root,intent.run_root+'/rollback-metadata.json',{files:rows});d.rollback_metadata_sha256=hash(metadata);f.write(f.root,intent.receipt_path,d);j.stages.web=reference(f.root,at(f.root,intent.receipt_path));f.write(tx,'journal.json',j);
 const pins={schema_version:G.schema_version,transaction:G.transaction,owner:G.owner,leaseId:j.lease.lease_id,fence:36,tooling:a.source.tooling.sha,ui:G.ui,
   admission:hash(at(tx,'admission.json')),manifest:hash(at(tx,'manifest.json')),appliedJournal:hash(at(tx,'journal.json')),state:hash(at(f.root,STATE)),applyReceipt:j.stages.web.sha256,
   digest:f.m.release_data.digest,fingerprint:f.m.release_data.executor.sha256,product:G.product,productFence:35,productReceipt:finalRef.sha256,rollbackPath:intent.run_root+'/rollback-receipt.json'};
 const attempt=f.write(tx,'rollback.attempt.json',{transaction_id:G.transaction,executor_pid:G145_INCIDENT.original_executor_pid,executor_token:G145_INCIDENT.original_executor_token,started_at:G145_INCIDENT.original_started_at});
 const dispatch=f.write(tx,'rollback.dispatch.json',{transaction_id:G.transaction,attempt:reference(f.root,attempt)});
 const failure=f.write(f.root,intent.run_root+'/failure.json',{failure_phase:'ROLLBACK_DASHBOARD_STOP',error:'REAUTH_NODE_IDENTITY_UNKNOWN',reauth_old_start_gate:{passed:false,start_attempted:false,expiry_utc:'2000-01-01T00:00:00Z'},dashboard_pid_after:0,rollback_performed:false,files_mutated:[],files_changed:[],files_restored:[]});
 Object.assign(f.args,{recoveryPins:pins,servicePins:{...S,failure:reference(f.root,failure).path,failureSha256:hash(failure),attemptSha256:hash(attempt),dispatchSha256:hash(dispatch)}});
 Object.assign(f.runtime,{dashboard_pid:0,pass:false,services:{database:{pid:f.runtime.database_pid,started_at:'2026-10-08T00:00:00Z'}}});f.runtime.counts.dashboard=0;f.runtime.counts.database=1;
 const claims=[attempt,dispatch].map(file=>({file,hash:hash(file)}));let launches=0,rollbacks=0;
 const node={pid:9101,started_at:'2026-10-11T00:00:00Z',executable_path:at(f.root,'node.exe'),parent_pid:32400,account:'fixture',in_any_job:false};put(node.executable_path,'isolated node');node.executable_sha256=hash(node.executable_path);
 f.adapter.recoverDashboard=async(gate,dir,admissionSha)=>{
   f.adapter.beforeServiceGate?.(gate,dir);assert.deepEqual(g106ServiceGate({...f.args,admissionSha256:admissionSha}),gate);
   const record={schema_version:'g106-dashboard-service-result-v1',transaction_id:G.transaction,lease_id:j.lease.lease_id,fencing_generation:36,admission_sha256:admissionSha,executor_claim:gate.executor_claim};
   f.write(dir,'attempt.json',record);f.write(dir,'launch-claim.json',record);launches++;f.runtime.pass=true;f.runtime.dashboard_pid=node.pid;f.runtime.counts.dashboard=1;
   const token='1234567890abcdef1234567890abcdef',owner={pid:2147483645,started_at:node.started_at,account:node.account,in_any_job:true};
   const launcher={mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:S.launch_helper_sha256,caller:owner,worker:{pid:30980,in_any_job:false},child:{pid:node.parent_pid,in_any_job:false}};
   const proof={schema_version:'dashboard-caller-job-v1',token,helper_sha256:S.caller_helper_sha256,service_sha256:hash(at(f.root,'ops/ro-stack/dashboard-service.ps1')),request_sha256:'A'.repeat(64),caller:{account:node.account},caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,known_member:true,closed:true,owner_terminated:true,owner},caller_job_member:false,caller_job_member_before:false,caller_job_member_after:false,caller_end_survival:'PASS',ownership_state:'NO_JOB',node,before:node,after_activity:node,launcher,health_uri:'http://127.0.0.1:8788/api/health'};
   const result={...record,result:'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE',watchdog_disposition:'DISABLED_BY_PC_DECISION',generation:node,caller_job_proof:proof,reauth_old_start_gate:{passed:true,start_attempted:true,elapsed_ms:600000},reauth_exited_nodes:[]};
   f.adapter.modifyServiceResult?.(result);f.write(dir,'result.json',result);f.write(dir,'child-result.json',{pid:2147483646,status:0,error:null,signal:null,admission:reference(f.root,at(dir,'admission.json'))});
 };
 const observation={identity:node,actors_ended:true,watchdog_disabled:true,producer_pids:[node.pid],listener_pids:[node.pid],exited_nodes:[]};f.adapter.reconcileObservation=async()=>structuredClone(observation);
 f.adapter.deploy=async(i,rollback,action)=>{
   assert.equal(rollback,true);assert.equal(action,'resume-rollback');rollbacks++;
   const gate=g95PayloadGate({...f.args,phase:action});assert.throws(()=>g95PayloadGate({...f.args,phase:action}),/ALREADY_DISPATCHED/);
   for(const row of f.m.files.filter(r=>f.profile.paths.includes(r.path))){if(row.production_preimage==='ABSENT')fs.unlinkSync(at(f.root,row.path));else put(at(f.root,row.path),fs.readFileSync(at(f.root,i.run_root+'/backup/'+row.path)));}
   f.write(f.root,i.run_root+'/rollback-receipt.json',{mode:'ROLLBACK',result:'PREIMAGE_RESTORED',final_state:'ORIGINAL_PREIMAGE',rollback_performed:true,manifest_sha256:pins.manifest,candidate_commit:G.ui,health_after:true,native_pids_before:Object.values(f.runtime.pids),native_pids_after:Object.values(f.runtime.pids),files_changed:f.profile.paths,files:d.files,rollback_continuation:{attempt:gate.rollback_continuation.attempt}});
 };
 const fail=f.write(f.stage,'browser-fail.json',{schema_version:'v2-live-acceptance-v1',transaction_id:G.transaction,owner_task_id:G.owner,web_sha:G.ui,manifest_sha256:pins.manifest,pass:false,console_errors:1,desktop:{browser_observed:true,pass:false},mobile:{browser_observed:false,pass:false}});pins.failureHashes=[hash(fail)];
 const closeArgs={...f.args,pins,adapter:{...f.adapter,metadata:()=>md,failureEvidence:[{path:fail,sha256:hash(fail)}],rollbackEvidencePins:{...f.args},historyOptions:{pins:f.adapter.closurePins,...f.adapter.historyOptions}}};
 const run=action=>executeG95({...f.args,action});
 return {...f,tx,pins,claims,node,observation,closeArgs,run,launches:()=>launches,rollbacks:()=>rollbacks,dir:at(tx,S.directory)};
}

test('G145 incident-bound authority and existing service/reconcile/independent rollback/closure',async t=>{
 await t.test('exact authority, old closure compatibility, fixed actor and incident rejections',()=>{
   const raw=spawnSync('git',['show',G.authority+':'+AUTHORITY_PATH],{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:2**20});assert.equal(raw.status,0,raw.stderr);
   const original=JSON.parse(raw.stdout),authority=structuredClone(original),id={sha:'b'.repeat(40),fingerprint:'c'.repeat(64),diff_sha256:'d'.repeat(64)},x=g145IncidentContinuation(id);
   authority.release_admissions[G.transaction].recovery_continuation=x;
   const d={release_id:G.transaction,owner_task_id:G.owner,digest:G.digest,sources:{web:{sha:G.ui}},cutover:{executor_exact_sha:G.tooling},executor:{sha256:G.fingerprint}};
   const facts={repository:original.repository,head:id.sha,remote_tooling_sha:G.tooling,clean:true,fingerprint:id.fingerprint,g145_verifier_remote_sha:id.sha,g145_original_authority_bytes:raw.stdout,g145_diff_sha256:id.diff_sha256};
   for(const action of G145_INCIDENT_ACTIONS)assert.deepEqual(validateG145ClosureAuthority(d,authority,facts,action),x);
   assert.equal(g145VerifierRef(x),G145_INCIDENT_REF);const old=structuredClone(authority);old.release_admissions[G.transaction].recovery_continuation=g145ClosureContinuation(id);assert.equal(g145VerifierRef(old.release_admissions[G.transaction].recovery_continuation),G145_VERIFIER_REF);assert.ok(validateG145ClosureAuthority(d,old,facts,'close-failed'));assert.throws(()=>validateG145ClosureAuthority(d,old,facts,'recover-dashboard'));
   for(const change of [a=>a.release_admissions[G.transaction].recovery_continuation.incident.original_executor_pid++,a=>a.release_admissions[G.transaction].recovery_continuation.service_continuation.failureSha256='0'.repeat(64),a=>a.release_admissions[G.transaction].recovery_continuation.service_continuation.minDrainMs=0,a=>a.release_admissions[G.transaction].recovery_continuation.allowed_actions.push('rollback'),a=>a.release_admissions[G.transaction].recovery_continuation.interrupted_rollback.directory='recovery/foreign',a=>a.tooling_sha=id.sha,a=>a.release_admissions[G.transaction].owner_task_id='foreign']){const a=structuredClone(authority);change(a);assert.throws(()=>validateG145ClosureAuthority(d,a,facts,'recover-dashboard'));}
   for(const action of ['rollback','apply','finalize','seal'])assert.throws(()=>validateG145ClosureAuthority(d,authority,facts,action));
   const probes=[];verifyG145IncidentActors(pid=>{probes.push(pid);throw Object.assign(Error('gone'),{code:'ESRCH'});});assert.deepEqual(probes,[1760,19316]);assert.throws(()=>verifyG145IncidentActors(()=>{}),/ORIGINAL_ACTOR_ALIVE/);assert.throws(()=>verifyG145IncidentActors(()=>{throw Object.assign(Error('denied'),{code:'EPERM'});}),/denied/);
   assert.throws(()=>verifyG145ServiceIncident({testMode:false},{},{executor_pid:999}),/INCIDENT_IDENTITY/);
 });
 for(const [name,change]of [
   ['incident hash',f=>fs.appendFileSync(at(f.root,f.args.servicePins.failure),' ')],
   ['old dispatch hash',f=>fs.appendFileSync(at(f.tx,'rollback.dispatch.json'),' ')],
   ['wrong owner',f=>f.args.owner='foreign'],
   ['candidate bytes',f=>fs.appendFileSync(at(f.m.candidate_root,f.profile.paths[0]),' ')],
   ['child independently detects changed gate',f=>f.adapter.beforeServiceGate=(_gate,dir)=>{const a=read(at(dir,'admission.json'));a.min_drain_ms=0;f.write(dir,'admission.json',a);}]
 ])await t.test('reject before service launch: '+name,async t=>{const f=await setup(t);change(f);await assert.rejects(f.run('recover-dashboard'));assert.equal(f.launches(),0);});
 await t.test('service claim interrupted before child never relaunches',async t=>{const f=await setup(t);f.adapter.cut=n=>{if(n==='g106-service-admission')throw Error('CUT')};await assert.rejects(f.run('recover-dashboard'),/CUT/);delete f.adapter.cut;await assert.rejects(f.run('recover-dashboard'),/ATTEMPT_USED/);assert.equal(f.launches(),0);});
 for(const [name,change]of [
   ['short fresh drain',f=>{const r=read(at(f.dir,'result.json'));r.reauth_old_start_gate.elapsed_ms=1;f.write(f.dir,'result.json',r);}],
   ['watchdog enabled',f=>f.observation.watchdog_disabled=false],
   ['original actor alive',f=>f.observation.actors_ended=false],
   ['changed generation',f=>f.observation.identity={...f.node,started_at:'other'}]
 ])await t.test('reconciliation rejects '+name,async t=>{const f=await setup(t);await f.run('recover-dashboard');change(f);await assert.rejects(f.run('reconcile-dashboard'),name==='short fresh drain'?/G106_SERVICE_RESULT/:name==='changed generation'?/CURRENT_DASHBOARD_IDENTITY/:/G106_RECONCILIATION_TOPOLOGY/);assert.equal(f.rollbacks(),0);});
 await t.test('one service launch, no ordinary rollback redispatch, independent receipt and closure CAS',async t=>{
   const f=await setup(t),lease=hash(at(f.root,KRM_LEASE));await assert.rejects(f.run('resume-rollback'));assert.equal(f.rollbacks(),0);
   assert.equal((await f.run('recover-dashboard')).replayed,false);assert.equal((await f.run('recover-dashboard')).replayed,true);
   await assert.rejects(f.run('rollback'),/AMBIGUOUS_ROLLBACK/);assert.equal(f.rollbacks(),0);
   assert.equal((await f.run('reconcile-dashboard')).replayed,false);assert.equal((await f.run('reconcile-dashboard')).replayed,true);
   assert.equal((await f.run('resume-rollback')).result,'ROLLBACK_RESTORED');assert.equal((await f.run('resume-rollback')).result,'ROLLBACK_RESTORED');
   assert.equal(f.launches(),1);assert.equal(f.rollbacks(),1);for(const c of f.claims)assert.equal(hash(c.file),c.hash);assert.equal(hash(at(f.root,KRM_LEASE)),lease);assertFiles(f.root,f.b.baseline);
   const rb=read(at(f.root,f.pins.rollbackPath));assert.equal(rb.rollback_continuation.attempt.path,reference(f.root,at(f.tx,R.directory+'/attempt.json')).path);
   const proof=await precheckPostapplyClosure(f.closeArgs);f.closeArgs.proofFile=f.write(f.stage,'proof.json',proof);f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);
   f.closeArgs.afterDurable=n=>{if(n==='state')throw Error('AFTER_STATE')};await assert.rejects(closePostapply(f.closeArgs,{lock:lockExecutor}),/AFTER_STATE/);delete f.closeArgs.afterDurable;
   assert.equal((await closePostapply(f.closeArgs,{lock:lockExecutor})).result,'FAILED_CLOSED');assert.equal(verifyPostapplyTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),{testMode:true,pins:f.pins}).result,'FAILED_ROLLED_BACK');
   assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);assert.equal(read(at(f.root,STATE)).current_deploy_id,G.product);for(const c of f.claims)assert.equal(hash(c.file),c.hash);
   const refs=g106RollbackEvidence({...f.args,action:'close-failed'},true);assert.ok(refs.some(r=>r.path===rb.rollback_continuation.attempt.path));
 });
});
