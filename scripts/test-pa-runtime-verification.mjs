import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { inventory, PA_MODEL, expectedWebState } from './lib/player-scenario/pa-runtime/model.mjs';
import { sealTrace, verifyTrace, shrinkTrace, latencySummary, soakSummary } from './lib/player-scenario/pa-runtime/trace.mjs';
import { supplyExample, commandExample, rowsFor, EXAMPLE_BINDING, exampleState, projectionFor, injectFault } from './lib/player-scenario/pa-runtime/examples.mjs';
import { paRuntimeAdapter } from './lib/player-scenario/pa-runtime/adapter.mjs';
import { generateModelSequence, modelTrace } from './lib/unified-test/model.mjs';
import { executeSpec, executorIdentity } from './lib/unified-test/core.mjs';
import { createAdapters } from './lib/unified-test/adapters.mjs';
import { validateSchema } from './lib/unified-test/contracts.mjs';
import { SUPPLY_LIVE_MATRIX } from './lib/player-scenario/farm/supply-trigger.mjs';
import { supplyMatrixPlan } from './lib/player-scenario/farm/supply-matrix.mjs';

const ROOT=resolve(fileURLToPath(new URL('..',import.meta.url)));
const reseal=t=>{const {digest,...rest}=t;return sealTrace(rest);};
const edit=(trace,kind,fn)=>{const copy=structuredClone(trace);fn(copy.records.find(r=>r.kind===kind),copy.records);return reseal(copy);};
const fromRows=rows=>sealTrace({binding:EXAMPLE_BINDING,records:rowsFor(rows)});
const assertFailure=(trace,id,result='FAIL')=>{const r=verifyTrace(trace);assert.equal(r.result,result,JSON.stringify(r));assert.equal(r.firstBrokenTransition,id);};

test('native modes stay separate from verification phases, reuse full farm graph',()=>{
  const i=inventory();assert.equal(i.nativeModes.length,21);assert(!i.nativeModes.includes('SUPPLY_REQUIRED'));
  assert.equal(i.stateCount,27);assert.equal(i.expectedRejectCount,7);assert.strictEqual(i.supplyMatrix,SUPPLY_LIVE_MATRIX);
  const generated=generateModelSequence(PA_MODEL,{seed:93,steps:300});assert.deepEqual(generated,generateModelSequence(PA_MODEL,{seed:93,steps:300}));
  assert.equal(modelTrace(PA_MODEL,generated.sequence).ok,true);
  assert.equal(modelTrace(PA_MODEL,['REJECT_ATTACK']).trace[0].expectedReject,true);
});
test('versioned trace schema rejects missing ordering and unknown records',async()=>{
  const schema=JSON.parse(await readFile(resolve(ROOT,'schemas/unified-test/pa-trace.schema.json'),'utf8'));
  const trace=supplyExample();assert.deepEqual(validateSchema(trace,schema),[]);
  delete trace.records[0].sequence;assert(validateSchema(trace,schema).some(e=>e.includes('sequence')));
  trace.records[0].sequence=1;trace.records[0].kind='FAKE_SUCCESS';assert(validateSchema(trace,schema).some(e=>e.includes('enum')));
});
for(const [potion,lowHp] of [[21,false],[20,false],[19,false],[0,false],[0,true]])test('A-E offline boundary '+potion+'/'+lowHp,()=>{
  const r=verifyTrace(supplyExample(potion,{lowHp}));assert.equal(r.result,'PASS');assert.equal(r.liveAcceptance,'NOT_RUN');assert.equal(r.browserAcceptance,'NOT_RUN');
});
test('F requires original map, real positive hit and projection',()=>{
  const trace=supplyExample(0),r=verifyTrace(trace,{requiredInvariants:['RETURN_ORIGINAL_FARM_MAP','REAL_POSITIVE_HIT','WEB_STATE_MATCHES_AUTHORITY']});assert.equal(r.result,'PASS');
  assertFailure(edit(trace,'RETURN',r=>r.data.map='wrong'),'RETURN_ORIGINAL_FARM_MAP');
  assertFailure(edit(trace,'HIT',r=>r.data.damage=0),'REAL_POSITIVE_HIT');
  assertFailure(edit(trace,'HIT',r=>r.data.entityId='wrong-mob'),'COMBAT_TARGET_BINDING');
});
test('threshold miss and former 3s delay are distinct first failures',()=>{
  assertFailure(edit(supplyExample(19),'DECISION',r=>r.data.supplyRequired=false),'SUPPLY_TRIGGER_NOT_FIRED_AT_EXPECTED_THRESHOLD');
  assertFailure(edit(supplyExample(0,{lowHp:true}),'DECISION',r=>r.data.initialDelayMs=3000),'SUPPLY_TRIGGER_INITIAL_DELAY');
});
for(const [kind,change,id] of [
  ['BUTTERFLY',d=>d.consumption=1,'BUTTERFLY_WING_CONSUMPTION'],
  ['BUTTERFLY',d=>d.weightCheck='75%','BUTTERFLY_WING_WEIGHT_CHECK'],
  ['BUTTERFLY',d=>d.availability='NO_BUTTERFLY_WING','BUTTERFLY_WING_WEIGHT_CHECK'],
  ['BUTTERFLY',d=>d.map='other_town','BUTTERFLY_SAVED_HOME'],
  ['SUPPLY_COMPLETE',d=>d.readback.potion=99,'SUPPLY_COMPLETE_TO_MAX'],
  ['SUPPLY_COMPLETE',d=>d.receipt.zenyAfter=d.receipt.zenyBefore,'SUPPLY_COMPLETE_TO_MAX'],
])test('supply invariant '+id,()=>assertFailure(edit(supplyExample(),kind,r=>change(r.data)),id));
test('missing decision, wrong receipt identity and incomplete return fail closed',()=>{
  assertFailure(edit(supplyExample(),'DECISION',r=>delete r.data.firstCycle),'FIRST_CYCLE_TRACE','BLOCKED');
  assertFailure(edit(supplyExample(),'SUPPLY_COMPLETE',r=>r.data.readback.charId=150105),'SUPPLY_PURCHASE_RECEIPT_READBACK','BLOCKED');
  const t=supplyExample();t.records=t.records.filter(r=>r.kind!=='RETURN');assertFailure(reseal(t),'SUPPLY_COMPLETE_BEFORE_FARM_RESUME','BLOCKED');
});
for(const [patch,id] of [
  [{hp:0},'DEAD_NO_ATTACK'],[{mode:'PERSISTENT_IDLE'},'PERSISTENT_IDLE_NO_COMBAT'],
  [{mode:'SERVICE_EXECUTING'},'SERVICE_NO_COMBAT'],[{supplyRequired:true},'SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET_OR_ATTACK'],
  [{mapTransition:true},'MAP_TRANSITION_NO_COMBAT'],
])test('authoritative combat gate '+id,()=>{
  const s=exampleState(patch);assertFailure(fromRows([['SNAPSHOT',s],['ATTACK',{entityId:'mob'}],['PROJECTION',projectionFor(s)]]),id);
});
test('supply remains a combat fence until full completion',()=>{
  const t=supplyExample();t.records.splice(3,0,{...t.records[3],recordId:'new-attack',sequence:3.5,kind:'ATTACK',data:{entityId:'mob'}});
  t.records.forEach((r,i)=>r.sequence=i+1);assertFailure(reseal(t),'SUPPLY_REQUIRED_TRUE_NO_NEW_TARGET_OR_ATTACK');
});
test('no authority/identity/time laundering',()=>{
  const trace=supplyExample();trace.records[0].charId=150105;assertFailure(reseal(trace),'TRACE_IDENTITY_BINDING');
  assertFailure(edit(supplyExample(),'SNAPSHOT',r=>r.producer='WEB'),'SERVER_ORDERING_PROVENANCE','BLOCKED');
  assertFailure(edit(supplyExample(),'SNAPSHOT',r=>delete r.sequence),'TRACE_RECORD_FIELDS','BLOCKED');
  const broken=supplyExample();broken.records[0].data.hp=2;assertFailure(broken,'TRACE_DIGEST_MISMATCH','BLOCKED');
  const partial=supplyExample();partial.complete=false;assertFailure(reseal(partial),'TRACE_WINDOW_INCOMPLETE','BLOCKED');
});
test('duplicate delivery is idempotent while conflicting payload fails',()=>{
  const t=injectFault(commandExample(),{type:'DUPLICATE',recordId:'r4'});assert.equal(verifyTrace(t).result,'PASS');assert.equal(verifyTrace(t).duplicateDeliveries,1);
  t.records[5].data.status='REJECTED';assertFailure(reseal(t),'DUPLICATE_DELIVERY_IDENTICAL');
});
test('producer order is checked before any sorting',()=>assertFailure(injectFault(commandExample(),{type:'REORDER',recordId:'r3'}),'PRODUCER_ORDER'));
test('same intent different command id is duplicate even after confirmation',()=>{
  const t=commandExample();const command=structuredClone(t.records[1]);command.recordId='resend';command.sequence=8;command.data.commandId='cmd2';t.records.push(command);
  assertFailure(reseal(t),'NO_DUPLICATE_COMMAND');
});
test('distinct effect IDs for same transaction are still duplicate effects',()=>{
  const t=commandExample();const effect=structuredClone(t.records[3]);effect.recordId='effect-again';effect.sequence=8;effect.data.effectId='effect2';t.records.push(effect);
  assertFailure(reseal(t),'AT_MOST_ONCE_SIDE_EFFECT');
});
for(const status of ['TIMEOUT','UNCERTAIN'])test(status+' preserves command and cannot be a pass',()=>{
  const t=edit(commandExample(),'RECEIPT',r=>r.data.status=status);assertFailure(t,'COMMAND_RESULT_UNRESOLVED','BLOCKED');
  const copy=structuredClone(t);copy.records.push({...copy.records[1],recordId:'retry',sequence:8});assertFailure(reseal(copy),'NO_DUPLICATE_COMMAND');
});
test('timeout -> original lookup -> late confirmed receipt can reconcile',()=>{
  const t=edit(commandExample(),'RECEIPT',r=>r.data.status='TIMEOUT');
  t.records.push({...t.records[4],recordId:'lookup',sequence:8,kind:'LOOKUP',data:{commandId:'cmd1'}},
    {...t.records[4],recordId:'late-receceipt',sequence:9,data:{commandId:'cmd1',status:'CONFIRMED',receiptId:'receipt1',resultingRevision:10}},
    {...t.records[5],recordId:'late-readback',sequence:10}, {...t.records[6],recordId:'late-projection',sequence:11});
  assert.equal(verifyTrace(reseal(t)).result,'PASS');
});
test('receipt loss blocks and rejected after mutation cannot pass',()=>{
  assertFailure(injectFault(commandExample(),{type:'DROP',recordId:'r4'}),'COMMAND_RESULT_UNRESOLVED','BLOCKED');
  assertFailure(edit(commandExample(),'RECEIPT',r=>{r.data.status='REJECTED';r.data.reason='stale';}),'REJECTED_COMMAND_NO_EFFECT');
});
for(const key of ['expectedRevision','expectedGeneration'])test('accept fence '+key,()=>assertFailure(edit(commandExample(),'COMMAND',r=>r.data[key]--),'ACCEPT_REVISION_GENERATION'));
test('authoritative kill exactly once, independent of delivery',()=>{
  const s=exampleState();assertFailure(fromRows([['SNAPSHOT',s],['KILL',{deathId:'death1'}],['KILL',{deathId:'death1'}],['PROJECTION',projectionFor(s)]]),'MONSTER_KILL_EXACTLY_ONCE');
});
test('stop authoritative fence blocks a later same-session hit',()=>{
  const s=exampleState();assertFailure(fromRows([
    ['SNAPSHOT',s],['COMMAND',{commandId:'stop',intentId:'stop1',action:'stop_farm',expectedRevision:10,expectedGeneration:1}],
    ['ACCEPT',{commandId:'stop'}],['RECEIPT',{commandId:'stop',status:'CONFIRMED',receiptId:'sr',resultingRevision:11}],
    ['STOP_FENCE',{commandId:'stop',fenceRevision:11}],['ATTACK',{entityId:'mob'}],['PROJECTION',projectionFor(s)],
  ]),'STOPPED_NO_LATER_ATTACK');
});
test('player interrupt yields and restart cannot reclaim authority',()=>{
  const s=exampleState();assertFailure(fromRows([['SNAPSHOT',s],['INTERRUPT',{owner:'PLAYER',fenceRevision:11}],
    ['RESTART',{runtimeInstanceId:'next',intentPreserved:true,playerOwnerPreserved:true}],['SNAPSHOT',{...s,runtimeInstanceId:'next'}],
    ['ATTACK',{entityId:'mob'}],['PROJECTION',projectionFor(s)]]),'PLAYER_INTERRUPT_PA_YIELDS');
});
test('new restart requires authoritative attach/readback',()=>{
  const s=exampleState();assertFailure(fromRows([['SNAPSHOT',s],['RESTART',{runtimeInstanceId:'next',intentPreserved:true,playerOwnerPreserved:true}],
  ['ATTACK',{entityId:'mob'}]]),'COMBAT_AUTHORITATIVE_STATE','BLOCKED');
  assertFailure(fromRows([['SNAPSHOT',s],['RESTART',{runtimeInstanceId:'next',intentPreserved:true,playerOwnerPreserved:true}],
    ['SNAPSHOT',s],['PROJECTION',projectionFor(s)]]),'RUNTIME_INSTANCE_BINDING');
});
test('Web projection mismatch cannot be cancelled by Native PASS',()=>{
  assertFailure(edit(commandExample(),'PROJECTION',r=>r.data.webState='RUNNING'),'WEB_STATE_MATCHES_AUTHORITY');
  assertFailure(injectFault(commandExample(),{type:'STALE_PROJECTION',recordId:'r6'}),'WEB_FRESHNESS');
  assertFailure(edit(commandExample(),'PROJECTION',r=>r.data.runtimeInstanceId='old'),'WEB_SESSION_IDENTITY');
  assert.equal(expectedWebState(exampleState({hp:0})),'DEAD');assert.equal(expectedWebState(exampleState({supplyRequired:true})),'SUPPLY');
});
test('required invariant missing cannot pass by shrinking evidence',()=>{
  assert.equal(verifyTrace(commandExample(),{requiredInvariants:['SUPPLY_COMPLETE_TO_MAX']}).result,'BLOCKED');
});
test('shrinker preserves actual violation rather than a missing precondition',async()=>{
  const bad=edit(supplyExample(),'HIT',r=>r.data.damage=0);
  bad.records.splice(1,0,{...bad.records[0],recordId:'noise',kind:'WEB_ACTION',data:{action:'scroll'}});
  bad.records.forEach((r,i)=>r.sequence=i+1);
  const trace=reseal(bad),out=await shrinkTrace(trace,{maxRuns:60});
  assert.equal(out.reproduced,true);assert.equal(out.signature,'REAL_POSITIVE_HIT');assert(out.runs<=60);
  assert.equal(verifyTrace(out.trace).firstBrokenTransition,'REAL_POSITIVE_HIT');assert(out.minimizedLength<out.originalLength);
});
test('confirmed result requires post-receipt readback',()=>{
  assertFailure(injectFault(commandExample(),{type:'DROP',recordId:'r5'}),'COMMAND_AUTHORITATIVE_READBACK_MISSING','BLOCKED');
});
test('PA cannot claim rAthena side-effect authority',()=>{
  assertFailure(edit(commandExample(),'EFFECT',r=>r.producer='PA'),'GAME_EFFECT_RATHENA_AUTHORITY','BLOCKED');
});
test('latency refuses cross-domain arithmetic',()=>{
  const r=latencySummary([{metric:'decision',clockId:'server',endClockId:'server',start:0,end:8},
    {metric:'decision',clockId:'server',endClockId:'server',start:0,end:4},
    {metric:'native-visible',clockId:'server',endClockId:'browser',start:0,end:20}]);
  assert.deepEqual(r.metrics.decision,{count:2,P50:4,P95:8,P99:8});assert.equal(r.incomparable,1);
});
test('soak detects alive-but-stuck and reports duration coverage honestly',()=>{
  const samples=[{at:0,clockId:'m',progress:1,active:true},{at:10001,clockId:'m',progress:1,active:true,ownerCount:2}];
  assert.equal(soakSummary(samples).result,'BLOCKED');const r=soakSummary(samples,{profile:'24_HOUR',noProgressBudgetMs:10000});
  assert.equal(r.result,'FAIL');assert.equal(r.profileDurationCovered,false);assert.equal(r.liveAcceptance,'NOT_RUN');
  assert.deepEqual(r.violations.map(v=>v.id),['STATE_STUCK','SESSION_DRIFT']);
});
test('Auto Farm A-F module migration reuses plan and preserves established source bytes',async()=>{
  assert.deepEqual((await paRuntimeAdapter().run('auto-farm-plan',{})).value,supplyMatrixPlan());
  for(const file of ['scripts/test-auto-farm-validation.mjs','scripts/test-auto-farm-supply-trigger.mjs','scripts/test-auto-farm-supply-matrix.mjs',
    'scripts/lib/player-scenario/farm/supply-matrix.mjs','scripts/lib/player-scenario/farm/supply-matrix-fixture.mjs','scripts/lib/player-scenario/farm/replay.mjs']) {
    // Git blob comparison avoids CRLF conversion differences and rerunning old suites.
    const old=execFileSync('git',['rev-parse','49b43c0b:'+file],{cwd:ROOT,encoding:'utf8',windowsHide:true}).trim();
    const current=execFileSync('git',['hash-object','--path='+file,file],{cwd:ROOT,encoding:'utf8',windowsHide:true}).trim();
    assert.equal(current,old,file);
  }
});
test('legacy replay BLOCKED and failed observations survive adapter migration',async()=>{
  const empty=await paRuntimeAdapter({readTrace:async()=>Buffer.from('')}).run('historical-farm-replay',{path:'offline-empty',charId:999999});
  assert.equal(empty.result,'BLOCKED');assert.equal(empty.reason,'NO_EVENTS_FOR_CHARACTER');
  const incomplete=await paRuntimeAdapter({readTrace:async()=>Buffer.from('PersistentAgent: DEAD_ENTER cid=999999.')}).run('historical-farm-replay',{path:'offline-incomplete',charId:999999});
  assert.notEqual(incomplete.result,'PASS');
});
test('short sample window cannot claim requested 24h profile PASS',()=>{
  const r=soakSummary([{at:0,clockId:'x',active:true,progress:1},{at:10,clockId:'x',active:true,progress:2}],{profile:'24_HOUR',noProgressBudgetMs:1000});
  assert.equal(r.result,'BLOCKED');assert.equal(r.reason,'SOAK_DURATION_INCOMPLETE');
});
test('single G8L97 executor runs PA spec offline, dry-run invokes no adapters',async()=>{
  const spec=JSON.parse(await readFile(resolve(ROOT,'specs/unified-test/pa-runtime.test-spec.json'),'utf8'));
  const environment={kind:'OFFLINE_MODEL',origin:'http://127.0.0.1:1'};
  const folder=await mkdtemp(resolve(ROOT,'.local/pa-module-proof-'));
  const dry=await executeSpec(spec,{root:ROOT,environment,outDir:resolve(folder,'dry'),mode:'DRY_RUN',createAdapters:()=>{throw new Error('DRY_INVOKED_ADAPTER');}});
  assert.equal(dry.RESULT,'NOT_RUN');
  const report=await executeSpec(spec,{root:ROOT,environment,outDir:resolve(folder,'observe'),mode:'OBSERVE',createAdapters:base=>createAdapters({root:ROOT,origin:environment.origin,environment,identity:base.identity})});
  assert.equal(report.RESULT,'PASS',JSON.stringify(report.CASES.map(c=>c.FAILURE_CODE)));
  assert.equal(report.CASES[0].LAYERS.L3,'PASS');assert.equal(report.CASES[0].LAYERS.L5,'NOT_RUN');assert.equal(report.CASES[0].LAYERS.L6,'NOT_RUN');
  const identity=await executorIdentity(ROOT);assert(identity.files.some(f=>f.path.endsWith('pa-runtime/trace.mjs')));
  assert(identity.files.some(f=>f.path.endsWith('farm/supply-matrix.mjs')));
  const counterfeit=structuredClone(spec);counterfeit.ACTIONS[0].LAYER='L6';
  const denied=await executeSpec(counterfeit,{root:ROOT,environment,outDir:resolve(folder,'denied-l6'),mode:'OBSERVE',createAdapters:base=>createAdapters({root:ROOT,origin:environment.origin,environment,identity:base.identity})});
  assert.notEqual(denied.RESULT,'PASS');assert.notEqual(denied.CASES[0].LAYERS.L6,'PASS');
});
