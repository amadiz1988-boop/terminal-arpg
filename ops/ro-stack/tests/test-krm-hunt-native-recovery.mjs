import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {HUNT_NATIVE_RECOVERY as P,claimHuntNativeRecovery,claimHuntNativeAction,HUNT_BOOT_RECOVERY as B,assertHuntBootRuntime,huntBootClaim,assertHuntBootBudget,claimHuntBootRecovery,claimHuntBootAction,HUNT_POSTCOPY_RECOVERY as C,huntPostcopyClaim,assertHuntPostcopyDatabase,claimHuntPostcopyRecovery,HUNT_RUNNING_RECOVERY as G,huntRunningClaim,assertHuntRunningGeneration,claimHuntRunningRecovery,huntProcDumpAttachContext,verifyReference,writeNew} from '../krm-executor-contract.mjs';
import {nativeCallerTimeout,runtimeAdapter} from '../deploy-native-candidate.mjs';
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex').toUpperCase();
const copy=x=>structuredClone(x);
const offline=()=>({pass:false,host_boot:{host_id:B.host_id,boot_utc:B.boot_utc},
 counts:{login:0,char:0,map:0,dashboard:0,database:0},pids:{},processes:{},
 native_port_owners:{login:[],char:[],map:[]},launcher_pids:[],lifecycle_lock_present:false,
 openkore_runtime_count:0,dashboard_pid:0,database_pid:0});
function bootFixture(t){
 const f=fixture(t),old=JSON.parse(fs.readFileSync(f.options.proofFile));
 const prior=f.put('prior.json',old),terminal=f.put('terminal.json',{priorEvidence:prior,
  exitCode:1,error:'KRM_SQL_READ_FAILED',processes:[],presence:Array.from({length:4},()=>({exists:false})),
  unchangedAnchors:old.anchors,logs:[]});
 const pins={...B,proof_sha256:terminal.sha256,journal_sha256:f.options.pins.journal_sha256,intent_sha256:f.options.pins.intent_sha256};
 const authority={authority_sha:'a'.repeat(40),hunt_repair_continuation:{authorization_id:B.authorization_id,
  boot_recovery:pins,executor_sha:'b'.repeat(40),fingerprint:'C'.repeat(64)}};
 // Replace only pinned fixture bytes. Run the actual production functions and durable writer.
 const c=vm.createContext({HUNT_BOOT_RECOVERY:pins,HUNT_NATIVE_RECOVERY:P,HUNT_POSTCOPY_RECOVERY:C,HUNT_RUNNING_RECOVERY:G,verifyReference,fs,path,process,Date,writeNew,
  isHuntNativeRecovery:ctx=>ctx.transactionId===P.transaction_id,hash,at:path.join,
  read:p=>JSON.parse(fs.readFileSync(p)),check:(v,c)=>{if(!v)throw Error(c);},
  sameHash:(a,b)=>a===b,equal:(a,b)=>JSON.stringify(a)===JSON.stringify(b),now:()=>new Date().toISOString()});
 for(const fn of [assertHuntBootRuntime,huntBootClaim,huntPostcopyClaim,assertHuntPostcopyDatabase,assertHuntBootBudget,claimHuntBootRecovery,claimHuntBootAction,claimHuntPostcopyRecovery,huntRunningClaim,assertHuntRunningGeneration,claimHuntRunningRecovery,huntProcDumpAttachContext])
  vm.runInContext('var '+fn.name+' = '+fn.toString(),c);
 const options={proofFile:terminal.path,proofSha256:terminal.sha256,authority};
 return {...f,c,pins,authority,options,runtime:offline(),claim(){return c.claimHuntBootRecovery(f.ctx,this.runtime,options);}};
}
function postcopyFixture(t){
 const f=bootFixture(t);f.claim();
 f.c.claimHuntBootAction(f.ctx,f.executor,'database-bootstrap',f.authority);
 f.c.claimHuntBootAction(f.ctx,f.executor,'start',f.authority);
 const db={...offline(),database_pid:C.database_pid,counts:{...offline().counts,database:1},
  services:{database:{pid:C.database_pid,started_at:C.database_started_at,account:'fixture'}}};
 f.put('tx/authority/hunt-boot-database.json',db);f.put('tx/savepoints/preimage.json',{rows:[],persistence_status:'PERSISTED_DB_ONLY_RAM_FINAL_SAVE_UNPROVEN'});
 f.put('tx/savepoints/activity-opened.json',{action:'start'});
 const prior=JSON.parse(fs.readFileSync(JSON.parse(fs.readFileSync(f.options.proofFile)).priorEvidence.path));
 const journal=JSON.parse(fs.readFileSync(path.join(f.ctx.txRoot,'journal.json')));
 for(const ref of Object.values(journal.stages))ref.path=path.relative(f.root,ref.path).replaceAll('\\','/');
 f.put('tx/journal.json',journal);
 f.ctx.bundle.config=prior.config;
 f.ctx.bundle.native.forEach((r,i)=>{r.preimage_sha256=prior.staging[i].backup.sha256;fs.copyFileSync(prior.staging[i].candidate.path,path.join(f.root,r.path));});
 const proof=f.put('postcopy.json',{result:'STOP_RECOVER',cause:'GOVERNANCE_JSON_BOM_FORBIDDEN',native:f.ctx.bundle.native.map(r=>({path:r.path,candidate:r.sha256})),
  activeConsumers:[],executorLockPresent:false,nativeCompletionPresent:false,nativeAuthorityPresent:false,refs:[]});
 const pins={...C,proof_sha256:proof.sha256,journal_sha256:hash(path.join(f.ctx.txRoot,'journal.json')),intent_sha256:f.pins.intent_sha256,
  retained:Object.fromEntries(Object.keys(C.retained).map(k=>[k,hash(path.join(f.ctx.txRoot,k))]))};
 f.c.HUNT_POSTCOPY_RECOVERY=pins;
 const authority={authority_sha:'c'.repeat(40),hunt_repair_continuation:{authorization_id:C.authorization_id,postcopy_recovery:pins,executor_sha:'d'.repeat(40),fingerprint:'E'.repeat(64)}};
 const executor={...f.executor,token:'postcopy'};f.put('tx/executor.lock.json',executor);
 const options={proofFile:proof.path,proofSha256:proof.sha256,authority};
 return {...f,pins,authority,executor,options,runtime:db,claim(){return f.c.claimHuntPostcopyRecovery(f.ctx,this.runtime,options);}};
}
function runningFixture(t){
 const f=postcopyFixture(t);f.claim();f.c.claimHuntBootAction(f.ctx,f.executor,'start',f.authority);
 const r=copy(f.runtime);
 for(const [n,g]of Object.entries(G.generations)){
  r.counts[n]=1;r.pids[n]=g.pid;r.processes[n]={...g,in_any_job:false,executable_path:path.join(f.root,'.local/ro-stack/rathena/'+n+'-server.exe')};r.native_port_owners[n]=[g.pid];
 }
 Object.assign(r,{procdump_receipt:{mapPid:G.generations.map.pid,procdumpAttachStatus:'ATTACHED'},procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_account:'NT AUTHORITY\\SYSTEM'});
 f.put('tx/authority/native-start-ownership.json',{services:r.processes});
 const proof=f.put('running.json',{result:'STOP_RECOVER',error:'KRM_HUNT_BOOT_PROCDUMP',native:f.ctx.bundle.native.map(x=>({path:x.path,installed:x.sha256})),activeConsumers:[],executorLock:false,nativeCompletionPresent:false,nativeAuthorityPresent:false,refs:[]});
 const pins={...G,proof_sha256:proof.sha256,journal_sha256:f.pins.journal_sha256,intent_sha256:f.pins.intent_sha256,
  retained:Object.fromEntries(Object.keys(G.retained).map(k=>[k,hash(path.join(f.ctx.txRoot,k))]))};
 f.c.HUNT_RUNNING_RECOVERY=pins;
 const authority={authority_sha:'e'.repeat(40),hunt_repair_continuation:{authorization_id:G.authorization_id,running_recovery:pins,executor_sha:'f'.repeat(40),fingerprint:'A'.repeat(64)}};
 const executor={...f.executor,token:'running'};f.put('tx/executor.lock.json',executor);
 const options={proofFile:proof.path,proofSha256:proof.sha256,authority};
 return {...f,pins,authority,executor,options,runtime:r,claim(){return f.c.claimHuntRunningRecovery(f.ctx,this.runtime,options);}};
}
test('attach preparation validates full retained proof without claiming successful Native completion',t=>{
 const f=runningFixture(t);f.runtime.procdump_receipt=null;
 const prepared=f.c.claimHuntRunningRecovery(f.ctx,f.runtime,{...f.options,prepareAttach:true});
 assert.equal(prepared.executor_claim.token,'running');assert.ok(prepared.deadline_ms>Date.now());
 assert.equal(fs.existsSync(path.join(f.ctx.txRoot,G.claim_path)),false);
 f.put('config/0',{});assert.throws(()=>f.c.claimHuntRunningRecovery(f.ctx,f.runtime,{...f.options,prepareAttach:true}));
});
test('running-generation attachment context grants no transport and completion still requires ProcDump',t=>{
 const f=runningFixture(t);f.runtime.procdump_receipt=null;
 const context=f.c.huntProcDumpAttachContext(f.ctx,f.runtime,f.authority);assert.equal(context.purpose,'IDENTITY_ONLY_TRANSPORT_NOT_AUTHORIZED');
 assert.throws(()=>f.claim(),/PROCDUMP/);assert.equal(fs.existsSync(path.join(f.ctx.txRoot,G.claim_path)),false);
 f.runtime.procdump_receipt={mapPid:G.generations.map.pid,procdumpAttachStatus:'ATTACHED'};
 f.claim();assert.throws(()=>f.claim(),/ALREADY_CLAIMED/);
 for(const action of ['start','stop','database-bootstrap'])assert.throws(()=>f.c.claimHuntBootAction(f.ctx,f.executor,action,f.authority),/BOOT_ACTION/);
 for(const action of ['assets','web'])f.c.claimHuntBootAction(f.ctx,f.executor,action,f.authority);
});
for(const [name,change]of Object.entries({pid:f=>f.runtime.pids.map++,start:f=>f.runtime.processes.map.started_at='bad',
 path:f=>f.runtime.processes.map.executable_path='bad',account:f=>f.runtime.procdump_account='Administrator',receipt:f=>f.runtime.procdump_receipt=null,
 ownership:f=>f.put('tx/authority/native-start-ownership.json',{}),database:f=>f.runtime.services.database.started_at='bad',
 source:f=>f.authority.hunt_repair_continuation.running_recovery={},lease:f=>f.ctx.lease.lease_id='bad',bytes:f=>f.put('live/0',{})
}))test('running-generation rejects '+name,t=>{const f=runningFixture(t);change(f);assert.throws(()=>f.claim());assert.equal(fs.existsSync(path.join(f.ctx.txRoot,G.claim_path)),false);});
test('postcopy claims a distinct attempt and remaining phases once, preserving consumed boot claims',t=>{
 const f=postcopyFixture(t),old=hash(path.join(f.ctx.txRoot,B.claim_path)),start=hash(path.join(f.ctx.txRoot,'recovery/hunt-boot-start.json'));
 const c=f.claim();assert.equal(c.executor_claim.token,'postcopy');assert.throws(()=>f.claim(),/ALREADY_CLAIMED/);
 assert.equal(hash(path.join(f.ctx.txRoot,B.claim_path)),old);assert.equal(hash(path.join(f.ctx.txRoot,'recovery/hunt-boot-start.json')),start);
 assert.throws(()=>f.c.claimHuntBootAction(f.ctx,f.executor,'database-bootstrap',f.authority),/BOOT_ACTION/);
 for(const phase of ['start','assets','web']){
  assert.equal(f.c.claimHuntBootAction(f.ctx,f.executor,phase,f.authority).deadline_ms,c.deadline_ms);
  assert.throws(()=>f.c.claimHuntBootAction(f.ctx,f.executor,phase,f.authority),/EEXIST/);
 }
 assert.throws(()=>f.c.assertHuntBootBudget(f.ctx,c.deadline_ms+1),/BUDGET/);
 f.put('tx/executor.lock.json',{...f.executor,token:'other'});assert.throws(()=>f.c.assertHuntBootBudget(f.ctx),/EXECUTOR_CHANGED/);
});
for(const [name,mutate]of Object.entries({
 proof:f=>f.options.proofSha256='bad',source:f=>f.authority.hunt_repair_continuation.executor_sha='',
 boot:f=>f.runtime.host_boot.boot_utc='other',database:f=>f.runtime.database_pid++,generation:f=>f.runtime.services.database.started_at='other',
 lease:f=>f.ctx.lease.lease_id='other',fence:f=>f.ctx.lease.fencing_generation++,native:f=>f.runtime.counts.map=1,
 installed:f=>f.put('live/0',{}),stage:f=>f.put('tx/native-authority/stage/0',{}),backup:f=>f.put('tx/native-authority/preimages/0',{}),
 config:f=>f.put('config/0',{}),receipt:f=>f.put('tx/stages/sql-0.json',{}),oldStart:f=>f.put('tx/recovery/hunt-boot-start.json',{}),
 completion:f=>f.put('tx/authority/native.json',{}),activity:f=>f.put('tx/savepoints/activity-opened.json',{}),
}))test('postcopy rejects '+name+' before new claim',t=>{const f=postcopyFixture(t);mutate(f);assert.throws(()=>f.claim());assert.equal(fs.existsSync(path.join(f.ctx.txRoot,C.claim_path)),false);});

test('boot admission retains intent, claims bootstrap/start once and enforces whole-execution deadline',t=>{
 const f=bootFixture(t),intent=hash(path.join(f.ctx.txRoot,'stages/native.intent.json'));
 f.options.startedAt=Date.now()-1000;const c=f.claim();assert.ok(c.deadline_ms<=Date.now()+B.budget_ms-1000);
 assert.equal(hash(path.join(f.ctx.txRoot,'stages/native.intent.json')),intent);
 assert.throws(()=>f.claim(),/ALREADY_CLAIMED/);
 const action=x=>f.c.claimHuntBootAction(f.ctx,f.executor,x,f.authority);
 assert.throws(()=>action('start'),/DB_CLAIM/);action('database-bootstrap');
 assert.throws(()=>action('database-bootstrap'),/EEXIST/);action('start');
 assert.throws(()=>action('start'),/EEXIST/);assert.throws(()=>action('stop'),/BOOT_ACTION/);
 assert.throws(()=>f.c.assertHuntBootBudget(f.ctx,c.deadline_ms+1),/BUDGET_EXHAUSTED/);
});
for(const [name,mutate] of Object.entries({
 host:f=>f.runtime.host_boot.host_id='other',boot:f=>f.runtime.host_boot.boot_utc='other',
 native:f=>f.runtime.counts.map=1,port:f=>f.runtime.native_port_owners.map=[34],
 database:f=>f.runtime.counts.database=1,dashboard:f=>f.runtime.counts.dashboard=1,
 launcher:f=>f.runtime.launcher_pids=[34],lock:f=>f.runtime.lifecycle_lock_present=true,
 owner:f=>f.ctx.lease.owner_task_id='other',lease:f=>f.ctx.lease.lease_id='other',fence:f=>f.ctx.lease.fencing_generation++,
 bundle:f=>f.ctx.bundleHash='other',proof:f=>f.options.proofSha256='other',source:f=>f.authority.hunt_repair_continuation.executor_sha='',
 intent:f=>f.put('tx/stages/native.intent.json',{}),stage:f=>f.put('tx/stages/sql-0.json',{}),
 backup:f=>f.put('tx/native-authority/preimages/0',{}),candidate:f=>f.put('tx/native-authority/stage/0',{}),
 config:f=>f.put('config/0',{}),live:f=>f.put('live/0',{}),completion:f=>f.put('tx/authority/native.json',{}),
 oldClaim:f=>f.put('tx/'+P.claim_path,{}),expired:f=>f.options.startedAt=Date.now()-B.budget_ms-1,
 executor:f=>f.put('tx/executor.lock.json',{pid:process.pid+1}),
}))test('boot rejects '+name+' before bootstrap claim',t=>{const f=bootFixture(t);mutate(f);assert.throws(()=>f.claim());
 assert.equal(fs.existsSync(path.join(f.ctx.txRoot,B.claim_path)),false);});
test('boot runtime accepts only stopped/native phases and does not mutate health facts',()=>{
 const r=offline();assertHuntBootRuntime(r,'offline');assert.equal(r.pass,false);
 assert.throws(()=>assertHuntBootRuntime(r,'database'),/DATABASE/);r.database_pid=19;r.counts.database=1;
 assertHuntBootRuntime(r,'database');assert.throws(()=>assertHuntBootRuntime(r,'native'),/NATIVE_IDENTITY/);
 for(const[n,i]of [['login',11],['char',12],['map',13]]){r.counts[n]=1;r.pids[n]=i;r.processes[n]={pid:i,in_any_job:false};r.native_port_owners[n]=[i];}
 assert.throws(()=>assertHuntBootRuntime(r,'native'),/PROCDUMP/);
 r.procdump_receipt={mapPid:13,procdumpAttachStatus:'ATTACHED'};r.procdump_process_identity={PROCESS_IDENTITY_MATCH:'YES'};r.procdump_account='NT AUTHORITY\\SYSTEM';
 assertHuntBootRuntime(r,'native');assert.equal(r.pass,false);r.processes.map.in_any_job=true;assert.throws(()=>assertHuntBootRuntime(r,'native'));
});
test('actual SCM branch rejects identity collisions and timeout without a second start',()=>{
 const source=fs.readFileSync(new URL('../native-runtime-adapter.ps1',import.meta.url),'utf8');
 const start=source.indexOf("if ($Action -ceq 'database-bootstrap') {");
 const end=source.indexOf("if ($Action -cin @('post-reboot-native'",start);
 const block=source.slice(start,end).replace('  exit 0','  $global:completed=$true').replace('AddSeconds(60)','AddSeconds(-1)');
 const script=`$ErrorActionPreference='Stop';$ProductionRoot='C:\\fixture';$Action='database-bootstrap'\n`+
 `function Get-NetTCPConnection { if($global:mode -eq 'port'){1} }\n`+
 `function Get-FileHash { @{Hash=$(if($global:mode -eq 'ini'){'bad'}else{'${B.ini_sha256}'})} }\n`+
 `function Import-PowerShellDataFile { @{MariaDbService='GhostIslandROMariaDB';MariaDbPort=$(if($global:mode -eq 'config'){3306}else{3307})} }\n`+
 `function Start-Service {$global:starts++}\nfunction Start-Sleep {}\nfunction Write-GovernanceJsonStdout {}\n`+
 `function Get-Snapshot { @{counts=@{database=1};database_pid=25} }\n`+
 `function Get-CimInstance { @{State=$(if($global:starts -gt 0 -and $global:mode -ne 'timeout'){'Running'}else{'Stopped'});ProcessId=$(if($global:starts -gt 0){25}else{0});StartName=$(if($global:mode -eq 'account'){'other'}else{'NT SERVICE\\GhostIslandROMariaDB'});PathName=$(if($global:mode -eq 'image'){'other'}else{'"C:\\Program Files\\MariaDB 12.3\\bin\\mysqld.exe" "--defaults-file=C:\\Program Files\\MariaDB 12.3\\data\\my.ini" "GhostIslandROMariaDB"'})} }\n`+
 `foreach($mode in @('valid','account','image','ini','port','config','timeout')){\n$global:mode=$mode;$global:starts=0;$global:completed=$false\n`+
 `$script:huntBoot=@{ini_sha256='${B.ini_sha256}'};$boot=@{counts=@{database=0};database_pid=0}\n`+
 `$result='PASS';try{${block}}catch{$result=$_.Exception.Message};@{mode=$mode;starts=$global:starts;completed=$global:completed;result=$result}|ConvertTo-Json -Compress\n}`;
 const r=spawnSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);
 const rows=r.stdout.trim().split(/\r?\n/).map(JSON.parse);assert.equal(rows.length,7);
 assert.equal(rows[0].result,'PASS');assert.equal(rows[0].starts,1);assert.equal(rows[0].completed,true);
 assert.ok(rows.slice(1,6).every(x=>x.starts===0&&x.result!=='PASS'));
 assert.equal(rows[6].starts,1);assert.equal(rows[6].result,'KRM_HUNT_BOOT_DB_TIMEOUT');
});
test('actual payload startup block keeps assets stopped and starts candidate Web exactly once',()=>{
 const source=fs.readFileSync(new URL('../krm-dashboard-phase.ps1',import.meta.url),'utf8');
 const start=source.indexOf('    $bootAssets ='),end=source.indexOf('    if (-not $TestMode -and -not $bootAssets)',start);
 const block=source.slice(start,end);
 const script=`$ErrorActionPreference='Stop'\nfunction Invoke-DashboardStart {$global:starts++;$global:pidValue=22}\n`+
 `function Get-Topology {@{DashboardPid=$global:pidValue;NativePids=@(11,12,13)}}\n`+
 `function Assert-Topology {param($State,$ExpectedNativePids,[switch]$AllowDashboardDown) if(-not $AllowDashboardDown -and $State.DashboardPid -le 0){throw 'DOWN'}}\n`+
 `foreach($mode in @('boot-assets','boot-web','normal-assets','normal-web')) {\n`+
 `$KrmPhase=if($mode.EndsWith('assets')){'assets'}else{'web'};$gate=@{hunt_boot=$mode.StartsWith('boot')};$before=@{DashboardPid=$(if($gate.hunt_boot){0}else{10});NativePids=@(11,12,13)}\n`+
 `$global:starts=0;$global:pidValue=$before.DashboardPid;${block}\n@{mode=$mode;starts=$global:starts;pidValue=$global:pidValue}|ConvertTo-Json -Compress\n}`;
 const r=spawnSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);
 const rows=r.stdout.trim().split(/\r?\n/).map(JSON.parse);assert.equal(rows[0].starts,0);assert.equal(rows[0].pidValue,0);
 assert.ok(rows.slice(1).every(x=>x.starts===1&&x.pidValue===22));
});
test('actual legacy state bytes accept BOM and reject malformed state or reused PID; governance stays strict',t=>{
 const f=fixture(t),runtime=path.join(f.root,'runtime');fs.mkdirSync(runtime);
 const source=fs.readFileSync(new URL('../native-runtime-adapter.ps1',import.meta.url),'utf8');
 const block=source.slice(source.indexOf('$launcherAction = $Action'),source.indexOf('$launch = Invoke-BoundedLauncher',source.indexOf('$launcherAction = $Action')));
 const gov=new URL('../governance-json.ps1',import.meta.url).pathname.replace(/^\//,'');
 const state={processes:['login','char','map'].map((name,i)=>({name,id:i+11,path:path.join(runtime,'rathena',name+'-server.exe')}))};
 const bytes=Buffer.from(JSON.stringify(state)),file=path.join(runtime,'state.json');
 const results=[];
 for(const mode of ['bom','plain','malformed','badutf8','empty','wrongpath','duplicate','reused','absent']){
  const data=mode==='malformed'?Buffer.from('{'):mode==='badutf8'?Buffer.from([255]):mode==='empty'?Buffer.from('{}'):
   mode==='wrongpath'?Buffer.from(JSON.stringify({...state,processes:state.processes.map(x=>({...x,path:'other'}))})):
   mode==='duplicate'?Buffer.from(JSON.stringify({...state,processes:[state.processes[0],state.processes[0],state.processes[2]]})):
   mode==='bom'?Buffer.concat([Buffer.from([239,187,191]),bytes]):bytes;
  fs.writeFileSync(file,data);if(mode==='absent')fs.unlinkSync(file);
  const script=`$ErrorActionPreference='Stop';$runtime='${runtime}';$Action='start';$script:huntBoot=$true
function Get-Process {${mode==='reused'?"@{Id=11}":''}}
$result='PASS';try{${block}}catch{$result=$_.Exception.Message}
$governance='PASS';try{. '${gov}';Read-GovernanceJson '${file}'|Out-Null}catch{$governance=$_.Exception.Message}
@{result=$result;action=$launcherAction;governance=$governance}|ConvertTo-Json -Compress`;
  const r=spawnSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);
  results.push(JSON.parse(r.stdout));if(mode!=='absent')assert.deepEqual(fs.readFileSync(file),data);
 }
 assert.equal(results[0].result,'PASS');assert.equal(results[0].action,'restart');assert.match(results[0].governance,/BOM_FORBIDDEN/);
 assert.equal(results[1].result,'PASS');assert.equal(results[1].governance,'PASS');
 assert.ok(results.slice(2,8).every(x=>x.result!=='PASS'));assert.equal(results[8].action,'start');
});
for(const scenario of ['none','database','sql','drift','start','post-none','post-sql','post-drift','post-start','post-generation','running-none','running-generation'])test('actual Native adapter boot boundary '+scenario,async t=>{
 const running=scenario.startsWith('running-'),post=running||scenario.startsWith('post-'),fault=running?scenario.slice(8):post?scenario.slice(5):scenario;
 const f=running?runningFixture(t):post?postcopyFixture(t):bootFixture(t);f.claim();
 // Exercise actual adapter mutation code with filesystem bytes and explicit transport doubles.
 // Sealed-input validation is tested separately by the actual bundle route.
 const src=fs.readFileSync(new URL('../krm-authority-adapter.mjs',import.meta.url),'utf8');
 const code=src.slice(src.indexOf('async function factory('),src.indexOf('// Admission uses the same complete schema'));
 const names=['login','char','map'],need=(ok,c)=>{if(!ok)throw Error(c);};
 const helper=(name,next)=>src.slice(src.indexOf('function '+name+'('),src.indexOf(next,src.indexOf('function '+name+'(')));
 const adapterFs=post?new Proxy(fs,{get:(o,k)=>k==='copyFileSync'?()=>{throw Error('FORBIDDEN_POSTCOPY_COPY');}:k==='renameSync'?(a,b)=>{assert.equal(b,path.join(f.ctx.txRoot,'authority/native.json'));return o.renameSync(a,b);}:o[k]}):fs;
 const context=vm.createContext({fs:adapterFs,path,Date,structuredClone,setTimeout,sqlTables:()=>[],classify:()=>({state:'AFTER'}),randomUUID:()=>String(Date.now()),
  validateContext:x=>x,need,names,historicalKrm:{native:{accepted_source_sha:'fixture'}},
  boundedPath:path.join,realDirectory:x=>fs.realpathSync(x),inside:()=>true,
  readJson:p=>JSON.parse(fs.readFileSync(p)),equalHash:(a,b)=>a===b,samePath:(a,b)=>path.resolve(a)===path.resolve(b),
  hash:p=>p.endsWith('bundle.json')?P.bundle_sha256:hash(p),flushFile:p=>{const fd=fs.openSync(p,'r+');fs.fsyncSync(fd);fs.closeSync(fd);},
  writeNew,huntRunningClaim:f.c.huntRunningClaim,assertHuntRunningGeneration:f.c.assertHuntRunningGeneration,huntPostcopyClaim:f.c.huntPostcopyClaim,assertHuntPostcopyDatabase:f.c.assertHuntPostcopyDatabase,huntBootClaim:f.c.huntBootClaim,assertHuntBootRuntime:f.c.assertHuntBootRuntime,assertHuntBootBudget:f.c.assertHuntBootBudget,
  HUB_SAVE_SOURCE:'other',isScopedProfile:()=>false,g108HubAmendment:()=>null,
  verifyStartOwnership:()=>({fixture:true})});
 vm.runInContext(helper('nativeHealthy','function dependenciesUnchanged')+'\n'+helper('dependenciesUnchanged','async function factory')+'\nvar factory='+code,context);
 f.ctx.bundleRoot=path.join(f.ctx.txRoot,'bundle');fs.mkdirSync(f.ctx.bundleRoot);
 f.ctx.bundle.native=f.ctx.bundle.native.map((r,i)=>{fs.copyFileSync(path.join(f.ctx.txRoot,'native-authority/stage',String(i)),path.join(f.ctx.bundleRoot,String(i)));
  return {...r,source:String(i),preimage_sha256:hash(path.join(f.ctx.txRoot,'native-authority/preimages',String(i)))};});
 f.ctx.bundle.sql=Array.from({length:post?6:3},()=>({}));f.ctx.contract={native:{accepted_source_sha:'fixture'}};
 if(!post)fs.renameSync(path.join(f.ctx.txRoot,'native-authority'),path.join(f.ctx.txRoot,'native-authority.prior'));
 let current=post?copy(f.runtime):offline();const calls=[];
 const runtime=async action=>{calls.push(action);if(action==='snapshot')return copy(current);
  if(action==='database-bootstrap'){if(fault==='database')throw Error('FIXTURE_DB_TIMEOUT');current.database_pid=19;current.counts.database=1;return;}
  assert.equal(action,'start');if(post)f.c.claimHuntBootAction(f.ctx,f.executor,'start',f.authority);if(fault==='start')throw Error('FIXTURE_START_FAILED');
  for(const[n,i]of names.map((n,i)=>[n,i+11])){current.counts[n]=1;current.pids[n]=i;current.native_port_owners[n]=[i];
   current.processes[n]={pid:i,in_any_job:false,started_at:'2026-10-09T04:00:00Z',executable_path:path.join(f.root,'.local/ro-stack/rathena/'+n+'-server.exe')};}
  Object.assign(current,{procdump_receipt:{mapPid:13,procdumpAttachStatus:'ATTACHED'},procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_account:'NT AUTHORITY\\SYSTEM'});
 };
 const a=await context.factory(f.ctx,{runtime,sql:{read:async()=>{if(!post||fault==='sql')throw Error('FIXTURE_SQL_NOT_AFTER');return [];},apply:async()=>{throw Error('SQL_MUTATION_FORBIDDEN');}}});
 if(fault==='database'){await assert.rejects(a.bootstrapDatabase(),/DB_TIMEOUT/);assert.equal(calls.includes('start'),false);return;}
 if(!post)await a.bootstrapDatabase();
 if(fault==='sql')f.ctx.bundle.sql.push({});
 if(fault==='generation')current.services.database.started_at='changed';
 if(fault==='drift')fs.writeFileSync(path.join(f.root,f.ctx.bundle.native[0].path),'changed');
 if(fault!=='none'){
  await assert.rejects(a.applyNative());assert.equal(fs.existsSync(path.join(f.ctx.txRoot,'authority/native.json')),false);
  assert.equal(calls.filter(x=>x==='start').length,fault==='start'?1:0);
  assert.ok(fs.existsSync(path.join(f.ctx.txRoot,B.claim_path)));return;
 }
 const receipt=await a.applyNative();
 if(post){assert.equal(calls.includes('database-bootstrap'),false);assert.ok(receipt.postcopy_recovery);assert.ok(receipt.savepoint_preimage);assert.ok(fs.existsSync(path.join(f.ctx.txRoot,'savepoints/activity-opened.json')));}
 assert.equal(receipt.result,'COMPLETE');assert.equal(calls.filter(x=>x==='start').length,running?0:1);assert.equal(calls.includes('stop'),false);
 assert.equal(receipt.runtime_before.pass,false);assert.equal(receipt.runtime_before.counts.map,0);
 if(running)assert.ok(receipt.running_recovery);
 for(const r of f.ctx.bundle.native)assert.equal(hash(path.join(f.root,r.path)),r.sha256);
 await a.verifyNative(receipt);
 if(post){await assert.rejects(a.verifyNative({...receipt,postcopy_recovery:{sha256:'bad'}}),/POSTCOPY_RECEIPT/);}
 await assert.rejects(a.applyNative());assert.equal(calls.filter(x=>x==='start').length,running?0:1);
});
function fixture(t){
 const base=path.join(os.tmpdir(),'g124-hunt-native-recovery');fs.mkdirSync(base,{recursive:true});
 const root=fs.mkdtempSync(path.join(base,'case-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const put=(f,v)=>{f=path.join(root,f);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,JSON.stringify(v));return {path:f,sha256:hash(f)};};
 const txRoot=path.join(root,'tx'),files=[],staging=[],native=[];
 for(let n=0;n<8;n++){const r=put('live/'+n,{old:n}),c=put('tx/native-authority/stage/'+n,{next:n}),b=put('tx/native-authority/preimages/'+n,{old:n});
  files.push({path:'live/'+n,sha256:r.sha256});native.push({path:'live/'+n,sha256:c.sha256});staging.push({path:'live/'+n,backup:b,candidate:c});}
 const runtime={pass:true,counts:{},pids:{},processes:{},openkore_runtime_count:0,launcher_pids:[],lifecycle_lock_present:false,dashboard_pid:90,database_pid:91};
 for(const [n,pid] of [['login',11],['char',12],['map',13]]){runtime.counts[n]=1;runtime.pids[n]=pid;runtime.processes[n]={pid,started_at:'2026-10-09T00:00:00Z',executable_path:'C:/fixture/'+n};}
 const expected={files,runtime},lease={transaction_id:P.transaction_id,owner_task_id:P.owner_task_id,lease_id:P.lease_id,status:'ACTIVE',fencing_generation:32};
 const stages=Object.fromEntries(['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config'].map(s=>[s,put('tx/stages/'+s+'.json',{stage:s})]));
 const intent=put('tx/stages/native.intent.json',{stage:'native',transaction_id:P.transaction_id,lease_id:P.lease_id,fencing_generation:32,bundle_sha256:P.bundle_sha256,expected});
 const journal=put('tx/journal.json',{owner_task_id:P.owner_task_id,status:'READY',revision:8,stages});
 const executor={pid:process.pid,transaction_id:P.transaction_id,token:'one'};put('tx/executor.lock.json',executor);
 const config=Array.from({length:10},(_,n)=>{const r=put('config/'+n,{config:n});return {path:'config/'+n,sha256:r.sha256};});
 const proof=put('proof.json',{nativeNotStarted:true,runtime:put('snapshot.json',runtime),anchors:[journal,intent,put('lease.json',lease)],stages,staging,config});
 const pins={...P,proof_sha256:proof.sha256,journal_sha256:journal.sha256,intent_sha256:intent.sha256};
 const authority={authority_sha:'a'.repeat(40),hunt_repair_continuation:{native_recovery:pins,executor_sha:'b'.repeat(40),fingerprint:'C'.repeat(64)}};
 const ctx={root,txRoot,transactionId:P.transaction_id,lease,bundleHash:P.bundle_sha256,bundle:{native},assertOwned(){}};
 const options={pins,proofFile:proof.path,proofSha256:proof.sha256,authority};
 return {root,put,ctx,observed:copy(expected),options,executor,claim:()=>claimHuntNativeRecovery(ctx,copy(expected),options)};
}
test('exact saved NOT_STARTED admission consumes one attempt, retains original intent, and gates stop then start',t=>{
 const f=fixture(t),before=hash(path.join(f.ctx.txRoot,'stages/native.intent.json'));
 const r=f.claim();assert.ok(fs.existsSync(path.join(f.root,r.path)));assert.equal(hash(path.join(f.ctx.txRoot,'stages/native.intent.json')),before);
 assert.throws(()=>f.claim(),/CONSUMED/);
 const action=a=>claimHuntNativeAction(f.ctx,f.executor,a,f.options.authority,{pins:f.options.pins});
 assert.throws(()=>action('start'),/ENOENT|STOP_CLAIM/);action('stop');assert.throws(()=>action('stop'),/CONSUMED/);action('start');assert.throws(()=>action('start'),/CONSUMED/);
});
const cases={
 pid:f=>{f.observed.runtime.pids.map=99;f.observed.runtime.processes.map.pid=99;},
 start:f=>f.observed.runtime.processes.map.started_at='2026-10-09T01:00:00Z',
 path:f=>f.observed.runtime.processes.map.executable_path='C:/different',
 file:f=>f.observed.files[0].sha256='0'.repeat(64),
 unhealthy:f=>f.observed.runtime.pass=false,launcher:f=>f.observed.runtime.launcher_pids=[4],
 lock:f=>f.observed.runtime.lifecycle_lock_present=true,openkore:f=>f.observed.runtime.openkore_runtime_count=1,
 dashboard:f=>f.observed.runtime.dashboard_pid=95,database:f=>f.observed.runtime.database_pid=95,
 owner:f=>f.ctx.lease.owner_task_id='other',transaction:f=>f.ctx.transactionId='other',bundle:f=>f.ctx.bundleHash='0'.repeat(64),
 fence:f=>f.ctx.lease.fencing_generation=33,lease:f=>f.ctx.lease.lease_id='other',status:f=>f.ctx.lease.status='RELEASED',
 revision:f=>{const file=path.join(f.ctx.txRoot,'journal.json'),j=JSON.parse(fs.readFileSync(file));j.revision=9;fs.writeFileSync(file,JSON.stringify(j));},
 proof:f=>f.options.proofSha256='0'.repeat(64),authority:f=>f.options.authority.authority_sha='',
 source:f=>f.options.authority.hunt_repair_continuation.executor_sha='',
 completion:f=>f.put('tx/authority/native.json',{result:'COMPLETE'}),stage:f=>f.put('tx/stages/native.json',{}),
 abort:f=>f.put('tx/abort/intent.json',{}),backup:f=>f.put('tx/native-authority/preimages/0',{changed:true}),
 candidate:f=>f.put('tx/native-authority/stage/0',{changed:true}),config:f=>f.put('config/0',{changed:true}),
 receipt:f=>f.put('tx/stages/sql-0.json',{changed:true}),intent:f=>f.put('tx/stages/native.intent.json',{changed:true}),
 executor:f=>f.put('tx/executor.lock.json',{pid:process.pid+1,transaction_id:P.transaction_id})
};
for(const [name,edit] of Object.entries(cases))test('recovery rejects '+name+' drift before consuming claim',t=>{
 const f=fixture(t);edit(f);assert.throws(()=>claimHuntNativeRecovery(f.ctx,f.observed,f.options));
 assert.equal(fs.existsSync(path.join(f.ctx.txRoot,P.claim_path)),false);
});
test('exclusive claim rejects a second caller even after its initial read',t=>{
 const f=fixture(t);f.ctx.assertOwned=()=>f.put('tx/'+P.claim_path,{other:'winner'});
 assert.throws(()=>f.claim(),/EEXIST/);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.ctx.txRoot,P.claim_path))),{other:'winner'});
});
test('tuple-specific caller budget and unchanged defaults',()=>{
 const lease={transaction_id:P.transaction_id,owner_task_id:P.owner_task_id,lease_id:P.lease_id,fencing_generation:32,status:'ACTIVE',bundle_sha256:P.bundle_sha256};
 for(const a of ['stop','start'])assert.equal(nativeCallerTimeout(a,lease,P.owner_task_id,P.lease_id),P.caller_timeout_ms);
 assert.equal(nativeCallerTimeout('snapshot',lease,P.owner_task_id,P.lease_id),180000);
 assert.equal(nativeCallerTimeout('recover',lease,P.owner_task_id,P.lease_id),600000);
 for(const [k,v] of Object.entries(lease)){const changed={...lease,[k]:typeof v==='number'?v+1:'other'};assert.equal(nativeCallerTimeout('stop',changed,P.owner_task_id,P.lease_id),600000);}
 assert.equal(nativeCallerTimeout('stop',lease,'other',P.lease_id),600000);assert.equal(nativeCallerTimeout('stop',lease,P.owner_task_id,'other'),600000);
 assert.ok(P.caller_timeout_ms>=P.gate_timeout_ms+150000+150000);
});
test('real caller propagates finite deadline and turns child error into stop failure',t=>{
 const f=fixture(t);f.put('.local/ro-stack/production-deployment-lease/lease.json',{...f.ctx.lease,bundle_sha256:P.bundle_sha256});
 let outcome={status:0},seen;
 const factory=vm.runInNewContext('('+runtimeAdapter.toString()+')',{fs,path,here:'.',readJson:p=>JSON.parse(fs.readFileSync(p)),
  boundedPath:(r,p)=>path.join(r,p),nativeCallerTimeout,windowsPowerShellEnv:()=>({}),randomUUID:(()=>{let n=0;return()=>String(++n).padStart(8,'0');})(),
  check:(b,c)=>{if(!b)throw Error(c);},spawnSync:(_exe,_args,opts)=>{seen=opts;return outcome;}});
 const adapter=factory(f.root,P.owner_task_id,P.lease_id,{script:'isolated.ps1',logRoot:path.join(f.root,'logs')});
 return (async()=>{assert.equal(await adapter('stop'),null);assert.equal(seen.timeout,P.caller_timeout_ms);assert.equal(seen.windowsHide,true);
  outcome={status:null,error:{code:'ETIMEDOUT'}};await assert.rejects(adapter('stop'),/NATIVE_RUNTIME_STOP_FAILED/);
  assert.equal(seen.timeout,P.caller_timeout_ms);})();
});
test('actual PowerShell gate budget branch and wait success/failure/timeout stay bounded before launch',()=>{
 const source=fs.readFileSync(new URL('../native-runtime-adapter.ps1',import.meta.url),'utf8');
 const start=source.indexOf('      $gateTimeoutMs = 300000'),end=source.indexOf('    } finally { $process.Dispose() }',start);
 const block=source.slice(start,end);
 const script=`$ErrorActionPreference='Stop'\n$Owner='${P.owner_task_id}';$LeaseId='${P.lease_id}';$Action='stop'\n`+
 `$lease=@{transaction_id='${P.transaction_id}';owner_task_id=$Owner;lease_id=$LeaseId;fencing_generation=32;status='ACTIVE';bundle_sha256='${P.bundle_sha256}'}\n`+
 `foreach($mode in @('success','failure','timeout','other')) {\n$global:mode=$mode;$global:killed=$false;$global:budget=0\nif($mode -eq 'other'){$lease.fencing_generation=33}\n`+
 `$process=New-Object PSObject -Property @{ExitCode=$(if($mode -eq 'failure'){1}else{0})}\n`+
 `$process|Add-Member ScriptMethod WaitForExit {param($ms) $global:budget=$ms;return $global:mode -ne 'timeout'}\n`+
 `$process|Add-Member ScriptMethod Kill {$global:killed=$true}\n`+
 `$stdoutTask=[System.Threading.Tasks.Task]::FromResult('{"eligible":true}');$stderrTask=[System.Threading.Tasks.Task]::FromResult('')\n`+
 `$result='PASS';try {${block}}catch{$result=$_.Exception.Message}\n`+
 `@{mode=$mode;budget=$global:budget;killed=$global:killed;result=$result}|ConvertTo-Json -Compress\n}`;
 const r=spawnSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);
 const rows=r.stdout.trim().split(/\r?\n/).map(JSON.parse);assert.equal(rows.length,4);
 assert.equal(rows[0].budget,P.gate_timeout_ms);assert.equal(rows[0].result,'PASS');
 assert.equal(rows[1].result,'KRM_NATIVE_GATE_FAILED');assert.equal(rows[2].result,'KRM_NATIVE_GATE_TIMEOUT');assert.equal(rows[2].killed,true);
 assert.equal(rows[3].budget,300000);
 assert.ok(source.indexOf('Assert-NativeLeaseOwned $runtime $Owner $LeaseId')<source.indexOf('$launch = Invoke-BoundedLauncher $launcher $launcherAction'));
});
test('after slow gate actual prestop predicate rejects changed generation and dependencies',()=>{
 const source=fs.readFileSync(new URL('../native-runtime-adapter.ps1',import.meta.url),'utf8');
 const start=source.indexOf('  if ($script:g108OriginalRuntime) {',source.indexOf("} elseif ($Action -eq 'stop')"));
 const block=source.slice(start,source.indexOf('  # Require the tracked state',start));
 const original={processes:Object.fromEntries(['login','char','map'].map((n,i)=>[n,{pid:i+1,started_at:'2026-10-09T00:00:00Z',executable_path:'C:/'+n,in_any_job:false}])),dashboard_pid:10,database_pid:11,launcher_pids:[],lifecycle_lock_present:false};
 const script=`$ErrorActionPreference='Stop';$Owner='${P.owner_task_id}';$script:g108OriginalRuntime='${JSON.stringify(original)}'|ConvertFrom-Json\n`+
 `foreach($mode in @('same','pid','start','path','dashboard','database','launcher','lock')){\n`+
 `$before='${JSON.stringify(original)}'|ConvertFrom-Json\n$before.processes=@{login=$before.processes.login;char=$before.processes.char;map=$before.processes.map}\n`+
 `switch($mode){'pid'{$before.processes.map.pid=99}'start'{$before.processes.map.started_at='changed'}'path'{$before.processes.map.executable_path='other'}'dashboard'{$before.dashboard_pid=99}'database'{$before.database_pid=99}'launcher'{$before.launcher_pids=@(99)}'lock'{$before.lifecycle_lock_present=$true}}\n`+
 `$result='PASS';try{${block}}catch{$result=$_.Exception.Message};@{mode=$mode;result=$result}|ConvertTo-Json -Compress\n}`;
 const r=spawnSync('powershell.exe',['-NoProfile','-Command',script],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);
 const rows=r.stdout.trim().split(/\r?\n/).map(JSON.parse);assert.equal(rows[0].result,'PASS');assert.equal(rows.length,8);assert.ok(rows.slice(1).every(r=>r.result!=='PASS'));
});

// Exercise the unchanged parent stage loop with the real postcopy guards and durable writer.
for(const running of [false,true])test((running?'running':'postcopy')+' actual executor loop preserves SQL/config receipts and staging through Native/assets/Web',async t=>{
 const f=running?runningFixture(t):postcopyFixture(t);f.claim();const src=fs.readFileSync(new URL('../krm-release-executor.mjs',import.meta.url),'utf8');
 const middle=src.indexOf('stage=s;ctx.assertOwned();if(huntBootClaim(ctx))'),start=src.lastIndexOf('for(const s of stagesFor(ctx.bundle))',middle);
 const block=src.slice(start,src.indexOf("    const j=journal(ctx);if(j.status!=='APPLIED')",middle));
 let current=copy(f.runtime);const calls=[],read=p=>JSON.parse(fs.readFileSync(p)),check=(x,e)=>{if(!x)throw Error(e);};
 const nativeBefore=hash(path.join(f.ctx.txRoot,'native-authority/stage/0'));
 const stagePath=(_ctx,s)=>path.join(f.ctx.txRoot,'stages',s+'.json'),intentPath=(_ctx,s)=>path.join(f.ctx.txRoot,'stages',s+'.intent.json');
 const a={snapshot:async()=>copy(current),applyNative:async()=>{
  calls.push('native');if(running)return {result:'COMPLETE'};f.c.claimHuntBootAction(f.ctx,f.executor,'start',f.authority);
  for(const [n,pid]of [['login',11],['char',12],['map',13]]){current.counts[n]=1;current.pids[n]=pid;current.processes[n]={pid,in_any_job:false};current.native_port_owners[n]=[pid];}
  Object.assign(current,{procdump_receipt:{mapPid:13,procdumpAttachStatus:'ATTACHED'},procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_account:'NT AUTHORITY\\SYSTEM'});
  return {result:'COMPLETE'};
 },applyPayload:async s=>{calls.push(s);f.c.claimHuntBootAction(f.ctx,f.executor,s,f.authority);if(s==='web'){current.dashboard_pid=30;current.counts.dashboard=1;current.pass=true;}return {result:'COMPLETE'};}};
 const context={...f.c,ctx:f.ctx,a,stage:null,action:'apply',expectedRevision:8,expectedFence:32,leaseId:f.ctx.lease.lease_id,
  stagesFor:()=>['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config','native','assets','web'],
  journal:()=>read(path.join(f.ctx.txRoot,'journal.json')),stagePath,intentPath,exists:fs.existsSync,read,at:path.join,
  verifyReference,check,writeNew,bind:(_ctx,x)=>x,reference:(_root,p)=>({path:path.relative(f.root,p).replaceAll('\\','/'),sha256:hash(p)}),
  save:(_ctx,j)=>f.put('tx/journal.json',j),verifyCompleted:async(_ctx,_a,s)=>{calls.push('verify:'+s);},
  adoptsStage:()=>false,observe:async()=>({runtime:copy(current)}),isHuntNativeRecovery:()=>true,
  isSuccessor10Recovery:()=>false,isSuccessor16Recovery:()=>false,isG108Recovery:()=>false,isG108ServiceNativeRecovery:()=>false,
  phaseRows:(_b,s)=>s==='native'?f.ctx.bundle.native:[],assertFiles:(root,rows,key='sha256')=>{for(const r of rows)check(hash(path.join(root,r.path))===r[key],'BYTES');},
  verifyRollback:()=>{},assertRuntime:r=>check(r.pass,'HEALTH'),sameHash:(a,b)=>a===b,afterDurable:null};
 await vm.runInNewContext('(async()=>{'+block+'})()',context);
 assert.deepEqual(calls.filter(x=>!x.startsWith('verify:')),['native','assets','web']);
 assert.deepEqual(calls.filter(x=>x.startsWith('verify:')),['sql-0','sql-1','sql-2','sql-3','sql-4','sql-5','config','native','assets','web'].map(x=>'verify:'+x));
 assert.equal(hash(path.join(f.ctx.txRoot,'native-authority/stage/0')),nativeBefore);assert.equal(current.dashboard_pid,30);
});

for(const fault of ['none','sql','attach','source','gate-authority','predecessor','predecessor-started'])test('actual apply attachment prelude '+fault,async t=>{
 const f=runningFixture(t);f.runtime.procdump_receipt=null;f.ctx.bundle.sql=[{},{}];
 const terminalFile=process.env.G124_HUNT_TASK_TERMINAL;
 assert.ok(terminalFile,'actual pinned task terminal evidence required');
 assert.equal(hash(terminalFile),'63EC0CA692E9FABF753723EC4BC520D5A1FC757395136A6F41269EC5A41F8E90');
 const terminal=JSON.parse(fs.readFileSync(terminalFile));
 for(const r of terminal.created){assert.equal(hash(r.path),r.sha256);fs.copyFileSync(r.path,path.join(f.ctx.txRoot,'recovery',path.basename(r.path)));}
 if(fault==='predecessor')fs.appendFileSync(path.join(f.ctx.txRoot,'recovery/hunt-attach-task-claim.json'),' ');
 if(fault==='predecessor-started')f.put('tx/recovery/hunt-attach-task-started.json',{});

 fs.writeFileSync(path.join(f.root,'config/opaque.conf'),'opaque native configuration');f.ctx.bundle.config=[{path:'config/opaque.conf',sha256:hash(path.join(f.root,'config/opaque.conf'))}];
 const src=fs.readFileSync(new URL('../krm-release-executor.mjs',import.meta.url),'utf8');
 const start=src.indexOf("    if(action==='apply'&&isHuntNativeRecovery(ctx)&&sameHash(proofSha256,HUNT_RUNNING_RECOVERY.proof_sha256))");
 const block=src.slice(start,src.indexOf('    await prepare(ctx,a);',start));
 const gateStart=src.indexOf("  if(!phase&&nativeAction==='attach-procdump')");
 const gateBlock=src.slice(gateStart,src.indexOf("  if(phase) {",gateStart));
 const calls=[],reference=(root,p)=>({path:path.relative(root,p).replaceAll('\\','/'),sha256:hash(p)});
 const common={...f.c,ctx:f.ctx,action:'apply',isHuntNativeRecovery:()=>true,sameHash:(a,b)=>a===b,
  proofFile:f.options.proofFile,proofSha256:f.options.proofSha256,executionAuthority:f.authority,executionStartedAt:Date.now(),expectedRevision:8,expectedFence:32,leaseId:f.ctx.lease.lease_id,
  fs,path,hash,exists:fs.existsSync,here:path.join(f.root,'ops/ro-stack'),at:path.join,reference,writeNew,check:(ok,c)=>{if(!ok)throw Error(c);},
  fixedExecutorIdentity:()=>({sha256:fault==='source'?'bad':f.authority.hunt_repair_continuation.fingerprint,files:[]}),KRM_LEASE:'lease.json'};
 f.put('lease.json',f.ctx.lease);
 const a={snapshot:async()=>copy(f.runtime),inspectSql:async()=>{calls.push('sql');return {state:fault==='sql'?'BEFORE':'AFTER'};},attachProcDump:async()=>{
   calls.push('attach');if(fault==='attach')throw Error('ATTACH_TIMEOUT');
   const authority=copy(f.authority);if(fault==='gate-authority')authority.authority_sha='bad';
   const gated=vm.runInNewContext('(function(){'+gateBlock+'})()', {...common,phase:null,nativeAction:'attach-procdump',
     read:p=>JSON.parse(fs.readFileSync(p)),exists:fs.existsSync,liveAuthority:authority,claim:f.executor,hash,verifyReference,transactionId:f.ctx.transactionId});
   assert.equal(gated.eligible,true);assert.equal(gated.hunt_attach.sha256,hash(path.join(f.ctx.txRoot,'recovery/hunt-attach-successor-v1/hunt-attach-intent.json')));
   f.runtime.procdump_receipt={mapPid:G.generations.map.pid,procdumpAttachStatus:'ATTACHED'};
 }};
 const run=()=>vm.runInNewContext('(async()=>{'+block+'})()', {...common,a});
 if(fault==='none'){await run();assert.deepEqual(calls,['sql','sql','attach']);assert.ok(f.c.huntRunningClaim(f.ctx));await assert.rejects(run());}
 else{await assert.rejects(run());assert.equal(fs.existsSync(path.join(f.ctx.txRoot,G.claim_path)),false);if(['sql','source','predecessor','predecessor-started'].includes(fault))assert.equal(calls.includes('attach'),false);}
});

test('actual pinned B8A20 terminal bytes match production predicate and fail closed',
 {skip:!process.env.G124_HUNT_RUNNING_PROOF},()=>{
 const file=process.env.G124_HUNT_RUNNING_PROOF;
 assert.equal(hash(file),G.proof_sha256);
 const proof=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.equal(Object.hasOwn(proof,'executorLockPresent'),false);
 const predicate=claimHuntRunningRecovery.toString().match(/check\(proof\.result[\s\S]*?'KRM_HUNT_RUNNING_TERMINAL'\);/);
 assert.ok(predicate,'actual production predicate required');
 const run=proof=>vm.runInNewContext(predicate[0],{proof,check:(ok,c)=>{if(!ok)throw Error(c);}});
 run(proof);
 for(const edit of [p=>delete p.executorLock,p=>p.executorLock=true,p=>p.executorLock='false',
  p=>p.result='PASS',p=>p.error='other',p=>p.native.pop(),p=>p.activeConsumers.push(1),
  p=>p.nativeCompletionPresent=true,p=>p.nativeAuthorityPresent=true]){
  const changed=structuredClone(proof);edit(changed);assert.throws(()=>run(changed),/KRM_HUNT_RUNNING_TERMINAL/);
 }
});
