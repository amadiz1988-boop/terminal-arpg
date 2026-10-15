import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {webPayloadRecoveryInputs,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {hash,reference} from '../krm-executor-contract.mjs';
import {allocateExecutorClaim,assertExecutorAllocationGates,EXECUTOR_ALLOCATION_TIMEOUT_MS} from '../krm-durable-record.mjs';

function fixture(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-payload-recovery-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const txRoot=path.join(root,'.local/ro-stack/krm-transactions/fixture-tx');
  const put=(name,value)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));return file;};
  const run='.local/ro-stack/dashboard/deploy-receipts/manifest-'+('a'.repeat(32)),claim={pid:2147483646,token:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',transaction_id:'fixture-tx',started_at:new Date().toISOString()};
  const manifest=put('.local/ro-stack/krm-transactions/fixture-tx/manifest.json',{files:[]}),manifestRef={path:manifest,sha256:hash(manifest)},lease={lease_id:'fixture-lease',fencing_generation:43};
  put('.local/ro-stack/krm-transactions/fixture-tx/journal.json',{status:'READY',revision:1,lease});
  const intent={transaction_id:'fixture-tx',run_root:run,receipt_path:run+'/deploy-receipt.json',manifest:manifestRef};
  put('.local/ro-stack/krm-transactions/fixture-tx/web.intent.json',intent);
  const attempt=put('.local/ro-stack/krm-transactions/fixture-tx/web.attempt.json',{transaction_id:'fixture-tx',executor_pid:claim.pid,executor_token:claim.token});
  put('.local/ro-stack/krm-transactions/fixture-tx/web.dispatch.json',{transaction_id:'fixture-tx',attempt:reference(root,attempt)});
  put(run+'/manifest.json',fs.readFileSync(manifest,'utf8'));
  const old=put(run+'/backup/ops/original.js','original'),candidate=put(run+'/staged/ops/original.js','candidate');
  put(run+'/staged/public/new-tree/new.js','addition');put('ops/original.js','candidate');put('public/new-tree/new.js','addition');
  const m={files:[{path:'ops/original.js',sha256:hash(candidate),production_preimage_sha256:hash(old)},
    {path:'public/new-tree/new.js',sha256:hash(path.join(root,run+'/staged/public/new-tree/new.js')),production_preimage:'ABSENT'}]};
  put(run+'/prechange.json',{schema_version:'g95-web-prechange-v1',transaction_id:'fixture-tx',owner_task_id:'fixture-owner',lease_id:lease.lease_id,fencing_generation:43,
    manifest_sha256:manifestRef.sha256,before:{NativePids:[11,12,13]},watchdog:{enabled:true},created_directories:['public/new-tree']});
  return {root,txRoot,put,run,claim,c:{root,txRoot,transactionId:'fixture-tx',owner:'fixture-owner'},p:{lease,manifest:manifestRef},
    a:{manifest:manifestRef,native_identity:{login:{pid:11},char:{pid:12},map:{pid:13}}},m};
}
test('failed dispatch recovery accepts candidate/preimage/absent ADD without any deploy receipt',t=>{
  const f=fixture(t),check=()=>webPayloadRecoveryInputs(f.c,f.p,f.a,f.m);
  assert.equal(check().evidence.length,4);f.put('ops/original.js','original');fs.unlinkSync(path.join(f.root,'public/new-tree/new.js'));
  assert.equal(check().intent.run_root,f.run);
});
for(const [name,mutate,error] of [
  ['foreign target',f=>f.put('ops/original.js','foreign'),/CURRENT_DRIFT/],
  ['backup drift',f=>f.put(f.run+'/backup/ops/original.js','foreign'),/BACKUP_CHANGED/],
  ['staging drift',f=>f.put(f.run+'/staged/ops/original.js','foreign'),/STAGING_CHANGED/],
  ['success receipt',f=>f.put(f.run+'/deploy-receipt.json',{}),/FAILED_DISPATCH_REQUIRED/],
  ['live original executor',f=>{const file=f.put('.local/ro-stack/krm-transactions/fixture-tx/web.attempt.json',{transaction_id:'fixture-tx',executor_pid:process.pid,executor_token:f.claim.token});f.put('.local/ro-stack/krm-transactions/fixture-tx/web.dispatch.json',{transaction_id:'fixture-tx',attempt:reference(f.root,file)});},/ORIGINAL_EXECUTOR_ALIVE/],
])test('recovery refuses '+name,t=>{const f=fixture(t);mutate(f);assert.throws(()=>webPayloadRecoveryInputs(f.c,f.p,f.a,f.m),error);});
test('the canonical payload gate rejects unsealed control records before any recovery dispatch',t=>{
  const f=fixture(t);f.put('.local/ro-stack/krm-transactions/fixture-tx/web-only-plan.json',{});
  assert.throws(()=>g95PayloadGate({...f.c,testMode:true,phase:'payload-recovery'}));
  assert.equal(fs.existsSync(path.join(f.txRoot,'payload-recovery')),false);
});
test('legacy empty allocation gate needs a matching post-mkdir dead claim AND timeout',t=>{
  const f=fixture(t),gate=path.join(f.txRoot,'.executor-lock-allocation');fs.mkdirSync(gate);
  // NTFS birthtime can read a few ms ahead of Date.now(); wait it out so the post-mkdir claim is genuinely not older than the gate.
  while(Date.now()<=Math.ceil(fs.lstatSync(gate).birthtimeMs)+2);
  f.put('.local/ro-stack/krm-transactions/fixture-tx/executor.lock.json',{...f.claim,started_at:new Date().toISOString()});
  assert.throws(()=>assertExecutorAllocationGates(f.txRoot),/KRM_EXECUTOR_BUSY/);
  const old=new Date(Date.now()-EXECUTOR_ALLOCATION_TIMEOUT_MS-1000);fs.utimesSync(gate,old,old);
  assert.deepEqual(assertExecutorAllocationGates(f.txRoot),[gate]);
  const release=allocateExecutorClaim({...f.c,transactionId:'fixture-tx'});assert.equal(fs.existsSync(gate),false);release();
  assert.equal(fs.readdirSync(f.txRoot).filter(n=>n.startsWith('abandoned-lock-')).length,1);
});
test('legacy live or unattributable allocation gate stays BUSY even after timeout',t=>{
  const f=fixture(t),gate=path.join(f.txRoot,'.executor-lock-allocation');fs.mkdirSync(gate);
  const old=new Date(Date.now()-EXECUTOR_ALLOCATION_TIMEOUT_MS-1000);fs.utimesSync(gate,old,old);
  assert.throws(()=>assertExecutorAllocationGates(f.txRoot),/KRM_EXECUTOR_BUSY/);
  f.put('.local/ro-stack/krm-transactions/fixture-tx/executor.lock.json',{...f.claim,pid:process.pid,started_at:new Date().toISOString()});
  assert.throws(()=>assertExecutorAllocationGates(f.txRoot),/KRM_EXECUTOR_BUSY/);
  f.put('.local/ro-stack/krm-transactions/fixture-tx/executor.lock.json',{...f.claim,started_at:new Date(Date.now()-60000).toISOString()});
  assert.throws(()=>assertExecutorAllocationGates(f.txRoot),/KRM_EXECUTOR_BUSY/);assert.equal(fs.existsSync(gate),true);
});
