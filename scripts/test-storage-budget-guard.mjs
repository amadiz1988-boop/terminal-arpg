import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {evaluate,LIMITS} from './storage-budget-guard.mjs';
const plan=()=>({schema:'storage-plan-v1',operation:'test',owner:'storage-audit',scope:'NON_PRODUCTION',
  outputRoot:'C:/test-output',freeBytes:200*2**30,extraBytes:0,files:[],finallyCleanup:true,maxAttempts:1});
const blocked=(p,code)=>assert.ok(evaluate(p).errors.includes(code),JSON.stringify(evaluate(p)));
const warned=(p,code)=>{const r=evaluate(p);assert.equal(r.result,'PASS');assert.ok(r.warnings.includes(code));assert.equal(r.requiresCapacityReport,true);};
const backupPlan=()=>({schema:'storage-plan-v1',operation:'backup',owner:'storage-audit',scope:'NON_PRODUCTION',
  outputRoot:'C:/backup-output',freeBytes:200*2**30,extraBytes:0,files:[]});
test('explicit backup passes capacity only without test or build declarations',()=>{
  const result=evaluate({...backupPlan(),files:[{path:'player-db.enc',bytes:1,sha256:'a'.repeat(64)}]});
  assert.equal(result.result,'PASS');assert.equal(result.projectedBytes,1);
  assert.equal(result.authority,'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT');
});
test('unknown operation remains blocked',()=>blocked({...backupPlan(),operation:'unknown'},'OPERATION'));
test('backup retains new output and free reserve limits',()=>{
  warned({...backupPlan(),extraBytes:LIMITS.newBytes+1},'NEW_BYTES_LIMIT');
  blocked({...backupPlan(),freeBytes:LIMITS.freeReserve,extraBytes:1},'FREE_RESERVE');
});
test('backup rejects unknown file and temporary bytes',()=>{
  for(const bytes of [null,NaN]) {
    blocked({...backupPlan(),files:[{path:'player-db.enc',bytes,sha256:'a'.repeat(64)}]},'FILE_BYTES');
    blocked({...backupPlan(),extraBytes:bytes},'EXTRA_BYTES_REQUIRED');
  }
});
test('backup retains the same-plan duplicate budget',()=>warned({...backupPlan(),files:[1,2].map(n=>({path:`copy${n}.enc`,bytes:300*2**20,sha256:'a'.repeat(64)}))},'REPEATED_BYTES_LIMIT'));
test('backup retains both recursive history prohibitions',()=>{
  blocked({...backupPlan(),files:[{path:'predecessor-evidence/old.json',bytes:1,sha256:'a'.repeat(64)}]},'EMBEDDED_PREDECESSOR_FORBIDDEN');
  blocked({...backupPlan(),files:[{path:'.local/ro-stack/krm-transactions/old/bundle.json',bytes:1,sha256:'a'.repeat(64)}]},'TRANSACTION_TREE_COPY_FORBIDDEN');
});
test('small bounded test plan passes capacity only',()=>assert.equal(evaluate(plan()).result,'PASS'));
test('unknown scope and missing owner fail closed',()=>{blocked({...plan(),owner:''},'OWNER_REQUIRED');blocked({...plan(),scope:'unknown'},'SCOPE_REQUIRED');});
test('new output and free reserve limits',()=>{warned({...plan(),extraBytes:LIMITS.newBytes+1},'NEW_BYTES_LIMIT');blocked({...plan(),freeBytes:LIMITS.freeReserve-1},'FREE_RESERVE');});
test('old rollover shape blocked before copying',()=>blocked({...plan(),operation:'seal',files:[{path:'predecessor-evidence/old.json',bytes:10,sha256:'a'.repeat(64)}]},'EMBEDDED_PREDECESSOR_FORBIDDEN'));
test('renaming predecessor container cannot admit whole transaction tree',()=>blocked({...plan(),files:[{path:'.local/ro-stack/krm-transactions/old/bundle.json',bytes:10,sha256:'a'.repeat(64)}]},'TRANSACTION_TREE_COPY_FORBIDDEN'));
test('identical bytes under different names consume duplicate budget',()=>warned({...plan(),files:[1,2].map(n=>({path:`copy${n}`,bytes:300*2**20,sha256:'a'.repeat(64)}))},'REPEATED_BYTES_LIMIT'));
test('paths cannot escape or collide by case',()=>{blocked({...plan(),files:[{path:'../bad',bytes:0,sha256:'a'.repeat(64)}]},'RELATIVE_PATH');blocked({...plan(),files:['A','a'].map(path=>({path,bytes:0,sha256:'a'.repeat(64)}))},'DUPLICATE_PATH');});
test('unknown file sizes and hashes block',()=>blocked({...plan(),files:[{path:'x',bytes:null,sha256:'unknown'}]},'FILE_BYTES'));
test('build must retain symbols and receipts and clean intermediates',()=>{blocked({...plan(),operation:'build'},'BUILD_CLEANUP_REQUIRED');blocked({...plan(),operation:'build',cleanupAfterVerifiedSuccess:true,preserve:['binary']},'PRESERVE_SYMBOLS');});
test('test retries and finally cleanup are bounded',()=>{blocked({...plan(),maxAttempts:4},'BOUNDED_RETRY');blocked({...plan(),finallyCleanup:false},'FIXTURE_FINALLY_REQUIRED');});
test('worktree must check reuse',()=>blocked({...plan(),operation:'worktree'},'REUSE_CHECK_REQUIRED'));
test('production path cannot be relabeled as non-production',()=>blocked({...plan(),outputRoot:'C:/Users/Administrator/ghost-island-production/new'},'PRODUCTION_SCOPE_MISMATCH'));
test('production seal receives capacity verdict without execution authority',()=>{
  const result=evaluate({...plan(),scope:'PRODUCTION',outputRoot:'C:/Users/Administrator/ghost-island-production/ro-stack/tx',
    operation:'seal',evidenceContract:'REFERENCE_ONLY_V1',previousBytes:13604905,
    extraBytes:14658585,referenceVerification:'PASS'});
  assert.equal(result.result,'PASS');
  assert.equal(result.projectedBytes,14658585);
  assert.equal(result.remainingBytes,200*2**30-14658585);
  assert.equal(result.requiresCapacityReport,false);
  assert.equal(result.authority,'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT');
});
test('production low space blocks while excessive growth warns and reports',()=>{
  for(const delta of [{freeBytes:LIMITS.freeReserve,extraBytes:1},{extraBytes:LIMITS.newBytes+1}]) {
    const result=evaluate({...backupPlan(),scope:'PRODUCTION',...delta});
    assert.equal(result.result,delta.freeBytes!==undefined?'BLOCKED':'PASS');assert.equal(result.requiresCapacityReport,true);
    assert.ok(result.capacityAlerts.length>0);
  }
  const result=evaluate({...plan(),scope:'PRODUCTION',operation:'seal',evidenceContract:'REFERENCE_ONLY_V1',
    previousBytes:100,extraBytes:200,referenceVerification:'PASS'});
  assert.ok(result.capacityAlerts.includes('SEAL_GROWTH_LIMIT'));
});
test('history copy detection ignores Windows case',()=>blocked({...plan(),files:[{path:'PREDECESSOR-EVIDENCE/old',bytes:0,sha256:'a'.repeat(64)}]},'EMBEDDED_PREDECESSOR_FORBIDDEN'));
test('build preserve declaration must be an array',()=>blocked({...plan(),operation:'build',cleanupAfterVerifiedSuccess:true,preserve:'binary symbols receipt sourceIdentity testEvidence'},'PRESERVE_BINARY'));
test('fully declared build passes capacity only',()=>assert.equal(evaluate({...plan(),operation:'build',cleanupAfterVerifiedSuccess:true,preserve:['binary','symbols','receipt','sourceIdentity','testEvidence']}).result,'PASS'));
test('reference-only seal passes capacity without claiming producer verification',()=>{
  const result=evaluate({...plan(),operation:'seal',evidenceContract:'REFERENCE_ONLY_V1',previousBytes:100,extraBytes:100,referenceVerification:'PASS'});
  assert.equal(result.result,'PASS');assert.equal(result.authority,'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT');
});
test('CLI measures volume free space and rejects malformed JSON',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'storage-guard-test-'));
  const file=path.join(dir,'plan.json');
  const cli=fileURLToPath(new URL('./storage-budget-guard.mjs',import.meta.url));
  try {
    fs.writeFileSync(file,JSON.stringify({...plan(),outputRoot:dir,freeBytes:0}));
    const result=spawnSync(process.execPath,[cli,'--plan',file],{encoding:'utf8'});
    const volume=fs.statfsSync(dir), expected=volume.bavail*volume.bsize>=LIMITS.freeReserve?'PASS':'BLOCKED';
    assert.equal(JSON.parse(result.stdout).result,expected);
    fs.writeFileSync(file,'{');
    const bad=spawnSync(process.execPath,[cli,'--plan',file],{encoding:'utf8'});
    assert.equal(bad.status,2);assert.equal(JSON.parse(bad.stderr).result,'BLOCKED');
  } finally {fs.unlinkSync(file);fs.rmdirSync(dir);}
});
test('seal format claim alone cannot bypass reference and growth checks',()=>{blocked({...plan(),operation:'seal',evidenceContract:'REFERENCE_ONLY_V1'},'REFERENCE_VERIFICATION_REQUIRED');warned({...plan(),operation:'seal',evidenceContract:'REFERENCE_ONLY_V1',previousBytes:100,extraBytes:200,referenceVerification:'PASS'},'SEAL_GROWTH_LIMIT');});

test('overflowed total is blocked rather than treated as a growth warning',()=>blocked({...backupPlan(),extraBytes:Number.MAX_SAFE_INTEGER,files:[{path:'x',bytes:1,sha256:'a'.repeat(64)}]},'TOTAL_BYTES_INVALID'));
