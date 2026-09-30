import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ingestNativeDecision } from './lib/player-scenario/pa-runtime/native-decision.mjs';
import { paRuntimeAdapter } from './lib/player-scenario/pa-runtime/adapter.mjs';
const receipt={commandId:'start-1',charId:900002,action:'start_farm',status:'CONFIRMED'};
const make=()=>({schema:'ghost-island.pa-decision.v1',producer:'RATHENA',availability:'COMPLETE',
  caseId:'start-1',caseIdSource:'NATIVE_START_COMMAND',charId:900002,paSessionId:'test-runtime:start-1',
  startCommandId:'start-1',cycle:1,firstCycle:1,sequence:1,nativeTimeMs:1000,clockId:'native-gettick:test-runtime',
  stateBefore:{mode:'AUTO_FARM',revision:4,generation:7,epoch:3,target:0,hp:100,sp:20,map:'prt_fild08',potion:19},
  stateAfter:{mode:'AUTO_FARM',revision:4,generation:7,epoch:3,target:0,hp:100,sp:20,map:'prt_fild08',potion:19},
  supplyRequired:true,initialDelayMs:0,attackFence:{newAttackInitiations:0,noNewAttackInitiation:true},decision:'SUPPLY_FLOW_ACTIVE'});
const run=(row=make(),opts={startReceipt:receipt})=>ingestNativeDecision(JSON.stringify(row),opts);
test('source producer contract retains raw fields and never grants live or closed-loop PASS',()=>{
  const row=make(),out=run(row);assert.equal(out.result,'PASS');assert.deepEqual(out.records,[row]);
  assert.equal(out.evidenceTier,'L3');assert.equal(out.liveAcceptance,'NOT_RUN');assert.equal(out.supplyClosedLoop,'NOT_MEASURED');
});
test('requires correlated observed confirmed start receipt',()=>{
  assert.equal(run(make(),{}).reason,'OBSERVED_START_RECEIPT_REQUIRED');
  assert.equal(run(make(),{startReceipt:{...receipt,status:'QUEUED'}}).result,'BLOCKED');
  assert.equal(run(make(),{startReceipt:{...receipt,charId:150105}}).reason,'NATIVE_START_RECEIPT_BINDING');
});
test('missing or null fields cannot be reconstructed',()=>{
  for(const key of ['generation','epoch','revision','target'])for(const state of ['stateBefore','stateAfter']) {
    const row=make();row[state][key]=null;assert.equal(run(row).result,'BLOCKED');
  }
  const row=make();row.availability='BLOCKED';assert.equal(run(row).result,'BLOCKED');
});
test('missing first cycle and fabricated G97 case binding are rejected',()=>{
  const row=make();row.cycle=2;assert.equal(run(row).reason,'FIRST_CYCLE_NOT_CAPTURED');
  row.cycle=1;row.caseId='g97-case';assert.equal(run(row).result,'BLOCKED');
});
test('supply attacks and three-second delay fail',()=>{
  const row=make();row.initialDelayMs=3000;assert.equal(run(row).result,'FAIL');
  row.initialDelayMs=0;row.attackFence={newAttackInitiations:1,noNewAttackInitiation:false};assert.equal(run(row).result,'FAIL');
});
test('contradictory attack fence fails independently of supply',()=>{
  const row=make();row.supplyRequired=false;row.attackFence.newAttackInitiations=1;
  assert.equal(run(row).reason,'NATIVE_ATTACK_FENCE_INCONSISTENT');
});
test('order and session cannot be repaired by consumer sorting',()=>{
  for(const patch of [{sequence:1},{cycle:1},{nativeTimeMs:999},{paSessionId:'other'},{clockId:'other'}]) {
    const next={...make(),cycle:2,sequence:2,...patch};
    assert.equal(ingestNativeDecision([make(),next].map(JSON.stringify).join('\n'),{startReceipt:receipt}).result,'FAIL');
  }
});
test('Native console prefix accepted; malformed or oversized input blocked',()=>{
  assert.equal(ingestNativeDecision('[Info]: PA_DECISION_TRACE '+JSON.stringify(make()),{startReceipt:receipt}).result,'PASS');
  assert.equal(ingestNativeDecision('{',{startReceipt:receipt}).result,'BLOCKED');
  assert.equal(ingestNativeDecision(Buffer.alloc(8*1024*1024+1),{startReceipt:receipt}).reason,'CAPTURE_SIZE_LIMIT');
});
test('existing PA module exposes read-only ingestion through G97',async()=>{
  const adapter=paRuntimeAdapter({readTrace:async()=>Buffer.from(JSON.stringify(make()))});
  const out=await adapter.run('ingest-native-decision',{path:'synthetic',startReceipt:receipt});
  assert.equal(out.result,'PASS');assert.equal(out.evidence.PA_RUNTIME.evidenceTier,'L3');
});
test('compiled actual Native producer round-trip, with offline synthetic identity',()=>{
  assert.ok(process.env.PA_NATIVE_CAPTURE_PATH,'run with G97 pa-native-source component harness');
  const raw=readFileSync(process.env.PA_NATIVE_CAPTURE_PATH);
  const out=ingestNativeDecision(raw,{startReceipt:receipt});assert.equal(out.result,'PASS',JSON.stringify(out));
  assert.equal(out.records[0].stateBefore.supplyActive,false);assert.equal(out.records[0].stateAfter.supplyActive,true);
});
