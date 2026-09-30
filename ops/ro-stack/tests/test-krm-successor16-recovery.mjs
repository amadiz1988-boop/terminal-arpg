import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { S16_TRANSACTION,S16_BUNDLE,S16_LEASE,S16_INTENT_HASH,S16_RECOVERY_REF,
  isSuccessor16Recovery,assertS16NativeNotStarted,verifyS16Staging,writeS16Attempt,
  validateS16NativeAction,validateS16Admission } from '../krm-successor16-recovery.mjs';
import { NATIVE_LIFECYCLE_CALLER_TIMEOUT_MS,nativeCallerTimeout,runtimeAdapter } from '../deploy-native-candidate.mjs';
import { executeKrm } from '../krm-release-executor.mjs';
import { hash,read,at,writeNew,reference } from '../krm-executor-contract.mjs';
import { fixture } from './krm-executor-fixture.mjs';

function isolated(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-s16-proof-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const txRoot=at(root,'transaction');fs.mkdirSync(txRoot);
  const tooling={git_sha:'a'.repeat(40),ref:S16_RECOVERY_REF,changed:[]};
  const ctx={root,txRoot,transactionId:S16_TRANSACTION,bundleHash:S16_BUNDLE,testMode:false,
    lease:{lease_id:S16_LEASE,fencing_generation:13},s16RecoveryTooling:tooling};
  const put=(p,bytes)=>{const f=at(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes);return hash(f);};
  return {root,txRoot,ctx,put};
}
const original={login:[13824,'2026-09-29T12:02:36.3700480Z'],char:[34348,'2026-09-29T12:02:38.4246990Z'],
  map:[24776,'2026-09-29T12:02:41.5983840Z']};
function snapshot(root) {
  return {files:['login','char','map','contract'].map((n,i)=>({path:n,sha256:String(i).repeat(64)})),runtime:{
    pass:true,counts:{login:1,char:1,map:1},pids:{login:13824,char:34348,map:24776},
    processes:Object.fromEntries(Object.entries(original).map(([n,[pid,started_at]])=>[n,{pid,started_at,
      executable_path:at(root,'.local/ro-stack/rathena/'+n+'-server.exe'),in_any_job:false}])),
    native_port_owners:{login:[13824],char:[34348],map:[24776]},launcher_pids:[],lifecycle_lock_present:false,
    openkore_runtime_count:0,dashboard_pid:42040,database_pid:22792,
    procdump_receipt:{runtimeGenerationId:'ro-1790683361617',procdumpAttachStatus:'ATTACHED',mapPid:24776},
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES',target_pid:24776},measured_at:'first'}};
}
function staging(f) {
  const files=['login-server.exe','char-server.exe','map-server.exe','conf/persistent_agent_commands.json'].map((n,i)=>{
    const p='.local/ro-stack/rathena/'+n,sha256=f.put(p,'original-'+i);
    f.put('transaction/native-authority/preimages/'+i,'original-'+i);
    return {path:p,sha256};
  });
  const p=at(f.txRoot,'native-authority/preimages.json');
  writeNew(p,{transaction_id:S16_TRANSACTION,artifacts:files.map((r,i)=>({...r,backup:'preimages/'+i}))});
  return {intent:{expected:{files}},file:p};
}
function attempt(ctx,claim) {
  return {schema_version:'krm-s16-native-reissue-attempt-v1',transaction_id:S16_TRANSACTION,bundle_sha256:S16_BUNDLE,
    lease_id:S16_LEASE,fencing_generation:13,max_attempts:1,executor_claim:claim,admitted_tooling:ctx.s16RecoveryTooling};
}

test('outer lifecycle timeout covers the real 300 s Native gate, 150 s lifecycle and bounded headroom',()=>{
  assert.equal(nativeCallerTimeout('snapshot'),180000);
  for(const action of ['stop','start','recover'])assert.equal(nativeCallerTimeout(action),600000);
  assert.ok(NATIVE_LIFECYCLE_CALLER_TIMEOUT_MS>=300000+150000+2000+60000);
});
test('actual PowerShell adapter retains lifecycle identity/args and file-backed output',async t=>{
  const f=isolated(t),script=at(f.root,'isolated-adapter.ps1'),record=at(f.root,'calls.jsonl');
  fs.writeFileSync(script,`param($Action,$ProductionRoot,$Owner,$LeaseId)\n`+
    `$r=@{action=$Action;root=$ProductionRoot;owner=$Owner;lease=$LeaseId}\n`+
    `$r | ConvertTo-Json -Compress | Add-Content -LiteralPath '${record.replaceAll("'","''")}'\n`+
    `if($Action -eq 'snapshot'){ @{pass=$true} | ConvertTo-Json -Compress } else { Write-Output 'isolated lifecycle' }\n`);
  const adapter=runtimeAdapter(f.root,'isolated-owner','isolated-lease',{script,logRoot:at(f.root,'logs')});
  assert.deepEqual(await adapter('snapshot'),{pass:true});
  assert.equal(await adapter('stop'),null);assert.equal(await adapter('start'),null);
  const rows=fs.readFileSync(record,'utf8').trim().split(/\r?\n/).map(JSON.parse);
  assert.deepEqual(rows.map(r=>r.action),['snapshot','stop','start']);
  for(const r of rows){assert.equal(r.root,f.root);assert.equal(r.owner,'isolated-owner');assert.equal(r.lease,'isolated-lease');}
  assert.equal(fs.readdirSync(at(f.root,'logs')).filter(n=>n.endsWith('.out.log')).length,2);
});
test('amendment is limited to the exact S16 bundle and never an isolated scope bypass',()=>{
  const c={transactionId:S16_TRANSACTION,bundleHash:S16_BUNDLE,testMode:false};
  assert.equal(isSuccessor16Recovery(c),true);
  for(const change of [{transactionId:'other'},{bundleHash:'0'.repeat(64)},{testMode:true}])
    assert.equal(isSuccessor16Recovery({...c,...change}),false);
});
test('NOT_STARTED accepts only original trio/generation/bytes while measurement time may advance',t=>{
  const f=isolated(t),expected=snapshot(f.root),current=structuredClone(expected);current.runtime.measured_at='later';
  assert.equal(assertS16NativeNotStarted(f.root,expected,current),current);
});
for(const [name,edit] of [
  ['different PID',s=>{s.runtime.processes.map.pid=77;s.runtime.pids.map=77;}],
  ['different start identity',s=>{s.runtime.processes.login.started_at='2026-09-30T00:00:00Z';}],
  ['different executable path',s=>{s.runtime.processes.char.executable_path='C:/other/char-server.exe';}],
  ['caller Job membership',s=>{s.runtime.processes.map.in_any_job=true;}],
  ['Job ownership unknown',s=>{delete s.runtime.processes.map.in_any_job;}],
  ['duplicate runtime',s=>{s.runtime.counts.map=2;}],
  ['port conflict',s=>{s.runtime.native_port_owners.map=[24776,99];}],
  ['generation change',s=>{s.runtime.procdump_receipt.runtimeGenerationId='other';}],
  ['ProcDump detached',s=>{s.runtime.procdump_receipt.procdumpAttachStatus='FAILED';}],
  ['ProcDump target mismatch',s=>{s.runtime.procdump_process_identity.target_pid=99;}],
  ['ProcDump identity unknown',s=>{s.runtime.procdump_process_identity.PROCESS_IDENTITY_MATCH='UNKNOWN';}],
  ['launcher active',s=>{s.runtime.launcher_pids=[99];}],
  ['lifecycle lock active',s=>{s.runtime.lifecycle_lock_present=true;}],
  ['OpenKore active',s=>{s.runtime.openkore_runtime_count=1;}],
  ['binary drift',s=>{s.files[0].sha256='f'.repeat(64);}],
  ['unhealthy runtime',s=>{s.runtime.pass=false;}],
  ['Dashboard unavailable',s=>{s.runtime.dashboard_pid=0;}],
  ['DB unavailable',s=>{s.runtime.database_pid=0;}],
])test('NOT_STARTED fails closed: '+name,t=>{
  const f=isolated(t),expected=snapshot(f.root),current=structuredClone(expected);edit(current);
  assert.throws(()=>assertS16NativeNotStarted(f.root,expected,current),/KRM_S16_/);
});
test('all four staged preimages have ordered unique identity and exact live/backup bytes',t=>{
  const f=isolated(t),s=staging(f);assert.deepEqual(verifyS16Staging(f.ctx,s.intent),reference(f.root,s.file));
});
for(const [name,edit] of [
  ['missing row',(f,s,p)=>{p.artifacts.pop();}],
  ['duplicate mapping',(f,s,p)=>{p.artifacts[1]={...p.artifacts[0]};}],
  ['path swap',(f,s,p)=>{[p.artifacts[0],p.artifacts[1]]=[p.artifacts[1],p.artifacts[0]];}],
  ['wrong transaction',(f,s,p)=>{p.transaction_id='other';}],
  ['wrong backup path',(f,s,p)=>{p.artifacts[0].backup='preimages/1';}],
  ['backup byte drift',(f,s,p)=>{f.put('transaction/native-authority/preimages/0','drift');}],
  ['live byte drift',(f,s,p)=>{f.put(p.artifacts[0].path,'drift');}],
  ['missing backup',(f,s,p)=>{fs.unlinkSync(at(f.txRoot,'native-authority/preimages/0'));}],
])test('staged source mapping fails closed: '+name,t=>{
  const f=isolated(t),s=staging(f),p=read(s.file);edit(f,s,p);fs.writeFileSync(s.file,JSON.stringify(p));
  assert.throws(()=>verifyS16Staging(f.ctx,s.intent));
});
test('Native reissue claim is exclusive and duplicate invocation cannot overwrite its first evidence',t=>{
  const f=isolated(t),r=writeS16Attempt(f.ctx,{first:true}),before=hash(at(f.root,r.path));
  assert.throws(()=>writeS16Attempt(f.ctx,{second:true}),/SINGLE_ATTEMPT_CONSUMED/);
  assert.equal(hash(at(f.root,r.path)),before);
});
test('one stop followed by one start requires the exact prior stop and executor identity',t=>{
  const f=isolated(t),claim={pid:123,token:'owner'};writeS16Attempt(f.ctx,attempt(f.ctx,claim));
  assert.throws(()=>validateS16NativeAction(f.ctx,claim,'start',S16_INTENT_HASH));
  const stop=validateS16NativeAction(f.ctx,claim,'stop',S16_INTENT_HASH);
  writeNew(stop,{attempt:reference(f.root,at(f.txRoot,'recovery/s16-native-reissue-attempt.json')),executor_claim:claim});
  assert.throws(()=>validateS16NativeAction(f.ctx,claim,'stop',S16_INTENT_HASH),/ALREADY_CLAIMED/);
  const start=validateS16NativeAction(f.ctx,claim,'start',S16_INTENT_HASH);writeNew(start,{claimed:true});
  assert.throws(()=>validateS16NativeAction(f.ctx,claim,'start',S16_INTENT_HASH),/ALREADY_CLAIMED/);
});
for(const [name,edit] of [
  ['wrong transaction',a=>{a.transaction_id='other';}],['wrong bundle',a=>{a.bundle_sha256='0'.repeat(64);}],
  ['different lease',a=>{a.lease_id='other';}],['different fence',a=>{a.fencing_generation=14;}],
  ['multiple attempts',a=>{a.max_attempts=2;}],['different executor',a=>{a.executor_claim.pid=999;}],
  ['unadmitted tooling',a=>{a.admitted_tooling.git_sha='b'.repeat(40);}]
])test('mutation action rejects '+name,t=>{
  const f=isolated(t),claim={pid:123,token:'owner'},a=structuredClone(attempt(f.ctx,claim));edit(a);writeS16Attempt(f.ctx,a);
  assert.throws(()=>validateS16NativeAction(f.ctx,claim,'stop',S16_INTENT_HASH),/LAUNCH_CLAIM_CHANGED/);
});
test('action or original-intent mismatch cannot claim a Native mutation',t=>{
  const f=isolated(t),claim={pid:123};writeS16Attempt(f.ctx,attempt(f.ctx,claim));
  assert.throws(()=>validateS16NativeAction(f.ctx,claim,'recover',S16_INTENT_HASH),/ACTION_NOT_AUTHORIZED/);
  assert.throws(()=>validateS16NativeAction(f.ctx,claim,'stop','0'.repeat(64)),/LAUNCH_CLAIM_CHANGED/);
});
test('read-only admission must bind exact tuple/tooling/tests and unchanged Production',t=>{
  const f=isolated(t),tests=at(f.root,'tests.json');writeNew(tests,{pass:true});
  const p=at(f.root,'admission.json');
  const a={schema_version:'krm-s16-native-not-started-admission-v1',pass:true,production_mutated:false,
    transaction_id:S16_TRANSACTION,bundle_sha256:S16_BUNDLE,lease_id:S16_LEASE,fencing_generation:13,journal_revision:6,
    tooling:f.ctx.s16RecoveryTooling,original_intent:{sha256:S16_INTENT_HASH},
    original_failure:{sha256:'65AB626A4EF536178A958551DDDC6F9E67C5510BEEC9A66515E5B93B62445646'},tests:reference(f.root,tests)};
  writeNew(p,a);assert.deepEqual(validateS16Admission(f.ctx,p,hash(p)),a);
  for(const patch of [{production_mutated:true},{journal_revision:7},{fencing_generation:12},{transaction_id:'other'}]) {
    fs.writeFileSync(p,JSON.stringify({...a,...patch}));assert.throws(()=>validateS16Admission(f.ctx,p,hash(p)),/IDENTITY_CHANGED/);
  }
  fs.writeFileSync(p,JSON.stringify(a));fs.appendFileSync(tests,' ');
  assert.throws(()=>validateS16Admission(f.ctx,p,hash(p)),/KRM_EVIDENCE_HASH_CHANGED/);
});
test('canonical Native child COMPLETE is reconciled without a second Native/SQL apply',async t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.base,{recursive:true,force:true}));let captured;
  await assert.rejects(executeKrm({...f.opts,action:'apply',afterDurable:async(point,ctx)=>{
    if(point==='intent:native'){captured=ctx;throw Error('PARENT_INTERRUPTED');}
  }}),/PARENT_INTERRUPTED/);
  const actual=await f.opts.adapterFactory(captured).applyNative();
  writeNew(at(captured.txRoot,'authority/native.json'),{stage:'native',result:'COMPLETE',transaction_id:captured.transactionId,
    lease_id:captured.lease.lease_id,owner_task_id:f.opts.owner,bundle_sha256:captured.bundleHash,actual});
  await executeKrm({...f.opts,action:'resume'});await executeKrm({...f.opts,action:'resume'});
  assert.equal(f.calls.native,1);assert.equal(f.calls.start,1);assert.equal(f.calls.stop,1);
  assert.deepEqual(f.calls.sql,[1,1,1,1]);
});
test('unproven Native intent on another tuple fails closed without SQL/Native replay',async t=>{
  const f=fixture();t.after(()=>fs.rmSync(f.base,{recursive:true,force:true}));
  await assert.rejects(executeKrm({...f.opts,action:'apply',afterDurable:async point=>{
    if(point==='intent:native')throw Error('INTERRUPTED');
  }}),/INTERRUPTED/);
  const before=structuredClone(f.calls);
  await assert.rejects(executeKrm({...f.opts,action:'resume'}),/AMBIGUOUS_STAGE_STOP_RECOVER/);
  assert.deepEqual(f.calls,before);
});
