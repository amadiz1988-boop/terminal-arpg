import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeNotStarted,isSuccessor10Recovery,S10_TRANSACTION,S10_BUNDLE} from '../krm-successor10-recovery.mjs';

const proc=(pid,at)=>({pid,executable_path:'C:\\p\\x.exe',started_at:at,in_any_job:false});
const runtime=()=>({pass:true,counts:{login:1,char:1,map:1},pids:{login:1,char:2,map:3},
  processes:{login:proc(1,'2026-09-29T07:14:55.335879Z'),char:proc(2,'2026-09-29T07:14:57.394704Z'),map:proc(3,'2026-09-29T07:15:00.561954Z')},
  openkore_runtime_count:0,launcher_pids:[],lifecycle_lock_present:false,measured_at:'a'});
const files=()=>[{path:'map-server.exe',sha256:'A'.repeat(64)}];
const snap=()=>({files:files(),runtime:runtime()});

test('identical generation and bytes are NOT_STARTED even with a new measurement time',()=>{
  const now=snap();now.runtime.measured_at='b';assert.equal(nativeNotStarted(snap(),now),true);
});
for(const [name,edit] of [
  ['pid changed',s=>{s.runtime.pids.map=9;s.runtime.processes.map.pid=9;}],
  ['start time changed',s=>{s.runtime.processes.char.started_at='2026-09-29T09:00:00Z';}],
  ['process missing',s=>{s.runtime.counts.login=0;delete s.runtime.processes.login;}],
  ['file changed',s=>{s.files[0].sha256='B'.repeat(64);}],
  ['launcher present',s=>{s.runtime.launcher_pids=[5];}],
  ['lifecycle lock',s=>{s.runtime.lifecycle_lock_present=true;}],
  ['openkore',s=>{s.runtime.openkore_runtime_count=1;}],
  ['unhealthy',s=>{s.runtime.pass=false;}],
])test('ambiguous when '+name,()=>{const now=snap();edit(now);assert.equal(nativeNotStarted(snap(),now),false);});
test('recovery applies only to the exact Successor10 transaction and bundle outside test mode',()=>{
  assert.equal(isSuccessor10Recovery({transactionId:S10_TRANSACTION,bundleHash:S10_BUNDLE.toLowerCase(),testMode:false}),true);
  assert.equal(isSuccessor10Recovery({transactionId:S10_TRANSACTION,bundleHash:'0'.repeat(64),testMode:false}),false);
  assert.equal(isSuccessor10Recovery({transactionId:'other',bundleHash:S10_BUNDLE,testMode:false}),false);
  assert.equal(isSuccessor10Recovery({transactionId:S10_TRANSACTION,bundleHash:S10_BUNDLE,testMode:true}),false);
});
