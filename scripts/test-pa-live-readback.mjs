import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectDedicatedIdentity,paLiveReadbackAdapter } from './lib/player-scenario/pa-runtime/live-readback.mjs';
import { provisionDedicated } from './lib/player-scenario/pa-runtime/provision.mjs';
import { ingestCapture } from './lib/player-scenario/pa-runtime/ingest.mjs';
import { readbackSoakPlan } from './lib/player-scenario/pa-runtime/soak-plan.mjs';
import { supplyExample } from './lib/player-scenario/pa-runtime/examples.mjs';
import { validateSchema } from './lib/unified-test/contracts.mjs';

const row=()=>['150200','2000300','CI824_AUTOFARM_TEST','jobtest_ci824_autofarm','0','1'];
const sql=(rows=[row()],owner='SERVER_AGENT')=>({available:()=>true,select:q=>q.includes('JOIN login')?rows:[[owner,'OWNED','ACTIVE','runtime-93','1','PERSISTENT_IDLE']]});
test('dedicated identity is read from DB and shared player is forbidden',()=>{
  assert.equal(inspectDedicatedIdentity(sql()).result,'PASS');
  const r=row();r[0]='150105';assert.equal(inspectDedicatedIdentity(sql([r])).reason,'DEDICATED_IDENTITY_NOT_ADMITTED');
});
test('missing, ambiguous, privileged and unmarked accounts fail closed',()=>{
  assert.equal(inspectDedicatedIdentity(sql([])).reason,'DEDICATED_IDENTITY_MISSING');
  assert.equal(inspectDedicatedIdentity(sql([row(),row()])).reason,'DEDICATED_IDENTITY_AMBIGUOUS');
  for(const [index,value] of [[2,'other'],[3,'other'],[4,'99'],[5,'0']]){const r=row();r[index]=value;assert.equal(inspectDedicatedIdentity(sql([r])).result,'BLOCKED');}
  assert.equal(inspectDedicatedIdentity(sql([row()],'PLAYER')).reason,'DEDICATED_SERVER_AGENT_OWNERSHIP_REQUIRED');
});
test('readback does not open DB for a noncanonical target',async()=>{
  let calls=0;const a=paLiveReadbackAdapter({environment:{kind:'LOCAL_HTTP_FIXTURE'},sqlFactory:()=>{calls++;return sql();}});
  await assert.rejects(a.run('identity',{},{}),/CANONICAL_TARGET/);assert.equal(calls,0);
});
test('provision admission is exact operation, profile, role and loopback',async()=>{
  const a=paLiveReadbackAdapter({environment:{kind:'CANONICAL_READ_ONLY',origin:'http://127.0.0.1:8788'},identity:{role:'TOOL_FIXTURE'}});
  assert.equal(await a.admit({OP:'provision'},{spec:{FIXTURE_PROFILE:'PA_DEDICATED_NORMAL_REGISTRATION_V1'}}),true);
  assert.equal(await a.admit({OP:'provision'},{spec:{FIXTURE_PROFILE:null}}),false);
  assert.equal(a.mutates('provision'),true);assert.equal(a.mutates('identity'),false);
});
const account={username:'jobtest_ci824_autofarm',accountId:2000300,characterId:150200,characterName:'CI824_AUTOFARM_TEST'};
const response=body=>new Response(JSON.stringify(body),{status:200,headers:{'content-type':'application/json','set-cookie':'session=test'}});
test('normal registration saves credentials before request; retained identity has no fixture grant',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pa-provision-test-'));const calls=[];let session=0;
  const result=await provisionDedicated({root,origin:'http://127.0.0.1:8788',fetchImpl:async(url,init)=>{
    const creds=JSON.parse(await readFile(join(root,'.local/ro-stack/ci824-autofarm-credentials.json')));assert.equal(creds.username,account.username);
    assert.match(creds.password,/^[A-Za-z0-9!]{8,32}$/);
    assert.equal(init.redirect,'error');calls.push(new URL(url).pathname);
    if(url.includes('/api/session'))return response({account:++session===1?{username:account.username}:account});
    return response({account});
  }});
  assert.deepEqual(calls,['/api/account','/api/session','/api/characters','/api/session']);assert.equal(result.fixtureAuthorityGranted,false);
  assert(!JSON.stringify(result).includes('password'));
  await assert.rejects(provisionDedicated({root,origin:'http://127.0.0.1:8788',fetchImpl:()=>{throw new Error('must not send');}}),/NO_RESEND/);
});
test('ambiguous registration stops and a later run cannot blind resend',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pa-provision-uncertain-'));let calls=0;
  const run=()=>provisionDedicated({root,origin:'http://127.0.0.1:8788',fetchImpl:async()=>{calls++;throw new Error('timeout');}});
  await assert.rejects(run(),/timeout/);await assert.rejects(run(),/NO_RESEND/);assert.equal(calls,1);
});
test('provision rejects external origin before any request',async()=>{
  await assert.rejects(provisionDedicated({root:tmpdir(),origin:'https://example.test',fetchImpl:()=>{throw new Error('must not send');}}),/CANONICAL_LOOPBACK/);
});
test('unverified prior provisioning never retries, including after 429',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pa-provision-rate-'));let count=0;
  const invoke=()=>provisionDedicated({root,origin:'http://127.0.0.1:8788',fetchImpl:async()=>{count++;return new Response('{}',{status:429});}});
  await assert.rejects(invoke(),/HTTP_429/);await assert.rejects(invoke(),/NO_RESEND/);assert.equal(count,1);
  await assert.rejects(provisionDedicated({root,origin:'http://127.0.0.1:8788',rejectedRegistrationVerified:true,fetchImpl:()=>{count++;}}),/NOT_VALIDATION_REJECTED/);assert.equal(count,1);
});
test('sample rejects mismatched identity before character readback',async()=>{
  const a=paLiveReadbackAdapter({environment:{kind:'CANONICAL_READ_ONLY'},identity:{role:'TEST_PLAYER',charId:150105},sqlFactory:()=>sql()});
  await assert.rejects(a.run('sample',{},{}),/EXACT_IDENTITY/);
});
test('sample wait and abort are bounded before reading authoritative state',async()=>{
  const a=paLiveReadbackAdapter({environment:{kind:'CANONICAL_READ_ONLY'},sqlFactory:()=>sql()});
  await assert.rejects(a.run('sample',{waitMs:6000},{}),/WAIT_BOUND/);
  const ac=new AbortController();ac.abort();await assert.rejects(a.run('sample',{waitMs:1},{signal:ac.signal}),/aborted/);
});
test('trace ingestion never invents a missing first cycle or producer fields',()=>{
  const t=supplyExample(21),encode=rows=>rows.map(r=>JSON.stringify(r)).join('\n');
  const options={binding:t.binding,startCommandId:'start1'};
  assert.equal(ingestCapture(encode(t.records.filter(r=>r.kind!=='DECISION')),options).reason,'NATIVE_FIRST_CYCLE_PRODUCER_MISSING');
  assert.equal(ingestCapture(encode(t.records),options).reason,'NATIVE_FIRST_CYCLE_FIELDS_MISSING');
  assert.equal(ingestCapture('{',options).reason,'CAPTURE_JSON_INVALID');
});
test('captured trace remains historical and raw record order is preserved',()=>{
  const t=supplyExample(21),snapshot=structuredClone(t.records[0]);
  const extra=[['COMMAND',{commandId:'start1',intentId:'intent1',action:'start_farm',expectedRevision:10,expectedGeneration:1}],['ACCEPT',{commandId:'start1'}],['RECEIPT',{commandId:'start1',status:'CONFIRMED',receiptId:'receipt1',resultingRevision:10}],['SNAPSHOT',snapshot.data]].map(([kind,data])=>({...snapshot,kind,data}));
  t.records.splice(1,0,...extra);t.records.forEach((r,i)=>{r.recordId='capture'+i;r.sequence=i+1;});
  const decision=t.records.find(r=>r.kind==='DECISION');Object.assign(decision.data,{startCommandId:'start1',noNewAttackInitiation:true,nativeTimeMs:10,clockId:'native-monotonic',stateBefore:{mode:'AUTO_FARM',revision:10,generation:1,epoch:1,target:null},stateAfter:{mode:'AUTO_FARM'}});
  const raw=t.records.map(r=>JSON.stringify(r)).join('\n'),result=ingestCapture(raw,{binding:t.binding,startCommandId:'start1'});
  assert.equal(result.result,'PASS',JSON.stringify(result));assert.equal(result.liveAcceptance,'NOT_RUN');assert.equal(result.trace.origin,'HISTORICAL_REPLAY');assert.equal(result.clockOffset,'NOT_MEASURED');
  const mismatch=ingestCapture(raw,{binding:{...t.binding,charId:88},startCommandId:'start1'});assert.equal(mismatch.result,'FAIL');
});
test('soak spec uses the same executor with bounded actions and explicit longer-profile gap',async()=>{
  const identity={role:'TEST_PLAYER',charId:150200,accountId:2000300};
  const schema=JSON.parse(await readFile(new URL('../schemas/unified-test/test-spec.schema.json',import.meta.url)));
  for(const [profile,count] of [['SHORT_SMOKE',13],['10_MIN',121]]){
    const r=readbackSoakPlan(identity,{profile});assert.equal(r.result,'PASS');assert.equal(r.spec.ACTIONS.length,count);assert.deepEqual(validateSchema(r.spec,schema),[]);
    assert.equal(r.spec.ACTIONS.reduce((sum,a)=>sum+a.INPUT.waitMs,0),(count-1)*5000);
  }
  assert.equal(readbackSoakPlan(identity,{profile:'1_HOUR'}).result,'BLOCKED');
  assert.throws(()=>readbackSoakPlan({...identity,charId:150105}),/DEDICATED/);
});
