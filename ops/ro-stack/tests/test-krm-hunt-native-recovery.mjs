import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import vm from 'node:vm';
import {HUNT_NATIVE_RECOVERY as P,claimHuntNativeRecovery,claimHuntNativeAction} from '../krm-executor-contract.mjs';
import {nativeCallerTimeout,runtimeAdapter} from '../deploy-native-candidate.mjs';
const hash=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex').toUpperCase();
const copy=x=>structuredClone(x);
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
  boundedPath:(r,p)=>path.join(r,p),nativeCallerTimeout,windowsPowerShellEnv:()=>({}),randomUUID:()=>String(Date.now()),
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
 assert.ok(source.indexOf('Assert-NativeLeaseOwned $runtime $Owner $LeaseId')<source.indexOf('$launch = Invoke-BoundedLauncher $launcher $Action'));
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
