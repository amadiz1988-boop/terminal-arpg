import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {G108_SQL4_RECOVERY,applyG108Sql4Recovery,hash} from '../krm-executor-contract.mjs';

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
