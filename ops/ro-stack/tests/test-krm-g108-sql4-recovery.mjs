import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {G108_SQL4_RECOVERY,applyG108Sql4Recovery,hash,G108_SERVICE_NATIVE_RECOVERY,claimG108ServiceNativeRecovery,adoptedWebOwnershipReference} from '../krm-executor-contract.mjs';
import {nativeCallerTimeout,NATIVE_LIFECYCLE_CALLER_TIMEOUT_MS} from '../deploy-native-candidate.mjs';

// Temporary transaction fixture with the same shape as the retained G108 one.
function fixture(t,{state='BEFORE',activeDdl=0,applyError=null,afterState='AFTER'}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-g108-sql4-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const txRoot=path.join(dir,'tx'),bundleRoot=path.join(txRoot,'bundle'),put=(p,v)=>{
    fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,typeof v==='string'?v:JSON.stringify(v));};
  const p=G108_SQL4_RECOVERY;
  put(path.join(bundleRoot,'sql/4.sql'),'ALTER TABLE x NOWAIT ADD INDEX y (a), ALGORITHM=NOCOPY, LOCK=NONE;');
  put(path.join(txRoot,'journal.json'),{status:'READY',revision:5,stages:{'sql-0':{},'sql-1':{},'sql-2':{},'sql-3':{}}});
  put(path.join(txRoot,'stages/sql-4.intent.json'),{stage:'sql-4',transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,expected:{state:'BEFORE'}});
  put(path.join(txRoot,p.failure.path),{stage:'sql-4',transaction_id:p.transaction_id,lease_id:p.lease_id,error:'KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED'});
  const pins={...p,sql_sha256:hash(path.join(bundleRoot,'sql/4.sql')),intent_sha256:hash(path.join(txRoot,'stages/sql-4.intent.json')),
    journal_sha256:hash(path.join(txRoot,'journal.json')),failure:{...p.failure,sha256:hash(path.join(txRoot,p.failure.path))}};
  const ctx={root:dir,txRoot,bundleRoot,transactionId:p.transaction_id,bundleHash:p.bundle_sha256,
    lease:{lease_id:p.lease_id,fencing_generation:19},bundle:{sql:[0,1,2,3].map(()=>null).concat({source:'sql/4.sql',sha256:pins.sql_sha256})},
    assertOwned:()=>{}};
  const calls=[];let current=state;
  const a={inspectSql:async i=>{calls.push('inspect:'+i);return {state:current};},activeDdl:async()=>{calls.push('ddl');return activeDdl;},
    applySql:async i=>{calls.push('apply:'+i);if(applyError)throw Error(applyError);current=afterState;return {state:current};}};
  const run=()=>applyG108Sql4Recovery(ctx,a,{intentFile:path.join(txRoot,'stages/sql-4.intent.json'),pins});
  return {ctx,a,calls,run,pins,claim:path.join(txRoot,p.claim_path),set state(v){current=v;}};
}

test('legal single recovery applies once and returns authoritative AFTER readback',async t=>{
  const f=fixture(t),r=await f.run();
  assert.equal(r.before.state,'BEFORE');assert.equal(r.after.state,'AFTER');
  assert.deepEqual(f.calls,['inspect:4','ddl','apply:4','inspect:4']);
  const claim=JSON.parse(fs.readFileSync(f.claim,'utf8'));
  assert.equal(claim.automatic_retry,false);assert.equal(claim.authorization.authorization_id,G108_SQL4_RECOVERY.authorization_id);
});
test('second claim is rejected before any SQL',async t=>{
  const f=fixture(t);await f.run();f.calls.length=0;
  await assert.rejects(f.run(),/KRM_G108_SQL4_RECOVERY_CONSUMED/);assert.deepEqual(f.calls,[]);
});
test('changed BEFORE state or visible DDL blocks without claim',async t=>{
  for(const options of [{state:'AFTER'},{state:'AMBIGUOUS'},{activeDdl:1}]){
    const f=fixture(t,options);
    await assert.rejects(f.run(),/NOT_BEFORE|ACTIVE_DDL/);
    assert.equal(fs.existsSync(f.claim),false);assert.equal(f.calls.includes('apply:4'),false);
  }
});
test('failed SQL keeps the claim and is never retried',async t=>{
  const f=fixture(t,{applyError:'KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED'});
  await assert.rejects(f.run(),/KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED/);
  assert.equal(fs.existsSync(f.claim),true);f.calls.length=0;
  await assert.rejects(f.run(),/CONSUMED/);assert.deepEqual(f.calls,[]);
});
test('success without AFTER readback is not accepted',async t=>{
  const f=fixture(t,{afterState:'AMBIGUOUS'});
  await assert.rejects(f.run(),/KRM_G108_SQL4_RECOVERY_READBACK/);
});
test('changed intent, journal, failure or sealed SQL breaks the binding',async t=>{
  for(const file of ['stages/sql-4.intent.json','journal.json',G108_SQL4_RECOVERY.failure.path,'bundle/sql/4.sql']){
    const f=fixture(t);fs.appendFileSync(path.join(f.ctx.txRoot,file),' ');
    await assert.rejects(f.run(),/KRM_G108_SQL4_RECOVERY_BINDING/);assert.deepEqual(f.calls,[]);
  }
});
test('production pins match the retained transaction evidence',()=>{
  const p=G108_SQL4_RECOVERY;
  assert.equal(p.transaction_id,'G108_SERVICE_INDEX_20261006_bfd4c1a');assert.equal(p.journal_revision,5);
  assert.match(p.claim_path,/^recovery\//);
});

function nativeFixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-g108-native-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const p=G108_SERVICE_NATIVE_RECOVERY,txRoot=path.join(dir,'tx'),put=(f,v)=>{
    fs.mkdirSync(path.dirname(path.join(txRoot,f)),{recursive:true});fs.writeFileSync(path.join(txRoot,f),JSON.stringify(v));};
  put('journal.json',{status:'READY',revision:7,stages:Object.fromEntries(p.completed.map(s=>[s,{}]))});
  put('stages/native.intent.json',{stage:'native',transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256});
  put(p.failure.path,{stage:'native',error:'NATIVE_RUNTIME_STOP_FAILED',transaction_id:p.transaction_id,lease_id:p.lease_id});
  const pins={...p,journal_sha256:hash(path.join(txRoot,'journal.json')),intent_sha256:hash(path.join(txRoot,'stages/native.intent.json')),
    failure:{...p.failure,sha256:hash(path.join(txRoot,p.failure.path))}};
  const ctx={root:dir,txRoot,transactionId:p.transaction_id,bundleHash:p.bundle_sha256,lease:{lease_id:p.lease_id,fencing_generation:19},assertOwned:()=>{}};
  return {ctx,pins,txRoot,put,claim:()=>claimG108ServiceNativeRecovery(ctx,{runtime:{pass:true}},{pins})};
}
test('Native gate-timeout recovery claims exactly once',async t=>{
  const f=nativeFixture(t),r=f.claim();assert.match(r.path,/g108-service-native-one-shot-claim/);
  const c=JSON.parse(fs.readFileSync(path.join(f.txRoot,f.pins.claim_path),'utf8'));assert.equal(c.automatic_retry,false);
  assert.throws(()=>f.claim(),/KRM_G108_SERVICE_NATIVE_RECOVERY_CONSUMED/);
});
test('Native recovery rejects changed binding or any Native completion evidence',async t=>{
  for(const file of ['journal.json','stages/native.intent.json',G108_SERVICE_NATIVE_RECOVERY.failure.path]){
    const f=nativeFixture(t);fs.appendFileSync(path.join(f.txRoot,file),' ');
    assert.throws(()=>f.claim(),/KRM_G108_SERVICE_NATIVE_RECOVERY_BINDING/);
  }
  for(const file of ['stages/native.json','authority/native.json','authority/native-start-ownership.json','abort/intent.json']){
    const f=nativeFixture(t);f.put(file,{});
    assert.throws(()=>f.claim(),/KRM_G108_SERVICE_NATIVE_REPLAY_FORBIDDEN/);
    assert.equal(fs.existsSync(path.join(f.txRoot,f.pins.claim_path)),false);
  }
});
test('only the exact service-index lease gets the longer Native caller bound',()=>{
  const p=G108_SERVICE_NATIVE_RECOVERY,lease={transaction_id:p.transaction_id,owner_task_id:'G8L-108',lease_id:p.lease_id,
    fencing_generation:19,status:'ACTIVE',bundle_sha256:p.bundle_sha256};
  assert.equal(nativeCallerTimeout('stop',lease,'G8L-108',p.lease_id),2100000);
  assert.equal(nativeCallerTimeout('start',lease,'G8L-108',p.lease_id),2100000);
  assert.equal(nativeCallerTimeout('snapshot',lease,'G8L-108',p.lease_id),180000);
  for(const changed of [{fencing_generation:18},{status:'RELEASED'},{bundle_sha256:'0'.repeat(64)},{transaction_id:'other'}])
    assert.equal(nativeCallerTimeout('stop',{...lease,...changed},'G8L-108',p.lease_id),NATIVE_LIFECYCLE_CALLER_TIMEOUT_MS);
});
test('adopted web ownership resolves both legacy file and accepted-baseline sealed reference',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-web-own-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const rel='.local/ro-stack/krm-transactions/prev/recovery/g108-job-web-v1/payload/web/dashboard-start-ownership.json';
  fs.mkdirSync(path.dirname(path.join(dir,rel)),{recursive:true});fs.writeFileSync(path.join(dir,rel),'{"services":{}}');
  const sha=hash(path.join(dir,rel));
  assert.deepEqual(adoptedWebOwnershipReference(dir,{file:path.join(dir,rel)}),{path:rel,sha256:sha});
  assert.deepEqual(adoptedWebOwnershipReference(dir,{value:{},ref:{path:'objects/x',original_path:rel,sha256:sha}}),{path:rel,sha256:sha});
  for(const bad of [undefined,{value:{}},{ref:{original_path:'../x',sha256:sha}},{ref:{original_path:'docs/x.json',sha256:sha}},{ref:{original_path:rel}}])
    assert.throws(()=>adoptedWebOwnershipReference(dir,bad),/KRM_ADOPTED_WEB_OWNERSHIP_REQUIRED/);
});
