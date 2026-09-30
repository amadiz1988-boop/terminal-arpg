import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,writeFile,copyFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {executeSpec} from './lib/unified-test/core.mjs';
import {createAdapters} from './lib/unified-test/adapters.mjs';
import {hash} from './lib/unified-test/contracts.mjs';
import {verifyTestReceipt,verifyAcceptanceReceipt,receiptDigest} from './lib/unified-test/receipt.mjs';
import {loadReplay,correlateChain,classifyAttempts} from './lib/unified-test/evidence.mjs';
import {classifyLiveAdmission,LIVE_FEATURES} from './lib/unified-test/admission.mjs';
import {replayCaptured} from './lib/unified-test/replay.mjs';

const root=resolve('.');await mkdir('.local/unified-test-tests',{recursive:true});
const runRoot=await mkdtemp(resolve('.local/unified-test-tests/continuation-'));let serial=0;
const base=JSON.parse(await readFile('specs/unified-test/live-admission.test-spec.json','utf8'));
const spec={...base,TEST_ID:'receipt-unit',TEST_IDENTITY:{role:'TOOL_FIXTURE'},
  ACTIONS:[{ID:'observe',ADAPTER:'UNIT',OP:'observe',LAYER:'L2',INPUT:{}}],MATRIX:{},REQUIRED_LAYERS:['L2'],EVIDENCE_REQUIRED:['CONTRACT_ASSERTION']};
const run=(options={})=>executeSpec(spec,{root,outDir:join(runRoot,String(++serial)),mode:'OBSERVE',environment:{kind:'UNIT'},
  provenance:{productSha:'1'.repeat(40),nativeSha:'2'.repeat(40),assetSha:'3'.repeat(40)},
  createAdapters:()=>({UNIT:{layers:['L2'],operations:['observe'],async run(){return {value:{ok:true},evidence:{CONTRACT_ASSERTION:true}};}}}),...options});
const read=async p=>JSON.parse(await readFile(p,'utf8'));
const write=async(p,v)=>writeFile(p,JSON.stringify(v,null,2)+'\n');
const requirements=r=>({executorSha:r.EXECUTOR_SHA,specDigest:r.SPEC_SHA,productWebSha:r.PRODUCT_SHA,nativeSha:r.NATIVE_SHA,assetSha:r.ASSET_SHA,testIdentity:r.TEST_IDENTITY,caseIds:r.CASES.map(c=>c.CASE_ID),layers:['L2'],evidence:['CONTRACT_ASSERTION']});
// Synthetic metadata exercises the reader contract only. No canonical runtime,
// identity, Browser, command, deployment or certification is invoked here.
const gateFixture=()=>run({environment:{kind:'CANONICAL_READ_ONLY',testDouble:true}});

test('receipt binds every report/evidence byte and retains evidence-only authority',async()=>{
  const r=await run(),v=await verifyTestReceipt(r.TEST_RECEIPT.path,{root});
  assert.equal(v.receipt.CASES.length,1);assert.equal(v.receipt.EVIDENCE.length,3);
  assert.equal(v.receipt.DEPLOYMENT_AUTHORITY,false);assert.equal(v.receipt.TEST_SPEC_DIGEST,r.SPEC_SHA);
});
test('changed report bytes fail before acceptance',async()=>{
  const r=await run();await writeFile(r.ARTIFACT.path,'{}');
  await assert.rejects(verifyTestReceipt(r.TEST_RECEIPT.path,{root}),/TEST_EVIDENCE_TAMPERED/);
});
test('rewritten receipt cannot disagree with its bound report',async()=>{
  const r=await run(),receipt=await read(r.TEST_RECEIPT.path);receipt.NATIVE_SHA='4'.repeat(40);receipt.RECEIPT_DIGEST=receiptDigest(receipt);await write(r.TEST_RECEIPT.path,receipt);
  await assert.rejects(verifyTestReceipt(r.TEST_RECEIPT.path,{root}),/RECEIPT_REPORT_MISMATCH/);
});
test('receipt artifact traversal fails closed',async()=>{
  const r=await run(),receipt=await read(r.TEST_RECEIPT.path);receipt.EVIDENCE[0].path='../escape.json';receipt.RECEIPT_DIGEST=receiptDigest(receipt);await write(r.TEST_RECEIPT.path,receipt);
  await assert.rejects(verifyTestReceipt(r.TEST_RECEIPT.path,{root}),/ARTIFACT_PATH_ESCAPE/);
});
test('acceptance requires independently supplied exact hashes',async()=>{
  const r=await gateFixture();await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:{}}),/EXPECTATION_REQUIRED/);
  await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:{...requirements(r),nativeSha:'unknown'}}),/HASH_INVALID/);
});
test('matching synthetic receipt exercises the gate without granting deployment',async()=>{
  const r=await gateFixture(),v=await verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:requirements(r)});
  assert.equal(v.RESULT,'PASS');assert.equal(v.DEPLOYMENT_AUTHORITY,false);
});
test('wrong product, test identity and incomplete case set are rejected',async()=>{
  const r=await gateFixture();
  for(const [delta,error] of [[{nativeSha:'9'.repeat(40)},/IDENTITY_MISMATCH/],[{testIdentity:{role:'TEST_PLAYER',charId:150107}},/TEST_IDENTITY/],[{caseIds:['missing']},/CASE_SET/]])await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:{...requirements(r),...delta}}),error);
});
test('source simulation cannot qualify as canonical live acceptance',async()=>{
  const r=await run();await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:requirements(r)}),/CURRENT_CANONICAL/);
});
test('missing L5, missing evidence and unproven residual cannot pass',async()=>{
  const r=await gateFixture();
  for(const [delta,error] of [[{layers:['L5']},/LAYER_MISSING/],[{evidence:['NATIVE_EVENT']},/EVIDENCE_MISSING/],[{residualZero:true},/RESIDUAL_UNPROVEN/]])await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:{...requirements(r),...delta}}),error);
});
test('negative freshness limits and stale receipts fail',async()=>{
  const r=await gateFixture();await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:{...requirements(r),maxAgeMs:-1}}),/MAX_AGE_INVALID/);
  await new Promise(resolve=>setTimeout(resolve,10));await assert.rejects(verifyAcceptanceReceipt(r.TEST_RECEIPT.path,{root,requirements:{...requirements(r),maxAgeMs:1}}),/RECEIPT_STALE/);
});
test('Browser profile cleanup cannot prove fixture residual zero',async()=>{
  const s={...spec,FIXTURE_PROFILE:'UNIT_FIXTURE',RESIDUAL_POLICY:'ZERO_REQUIRED'};
  const r=await executeSpec(s,{root,outDir:join(runRoot,String(++serial)),mode:'OBSERVE',environment:{kind:'UNIT'},createAdapters:()=>({UNIT:{layers:['L2'],operations:['observe'],async run(){return {value:{ok:true},evidence:{CONTRACT_ASSERTION:true}};},async close(){return {residual:0};}}})});
  assert.equal(r.RESULT,'BLOCKED');assert.equal(r.CASES[0].FAILURE_CODE,'RESIDUAL_NOT_ZERO_OR_UNPROVEN');
});
test('extended replay binds first transition and metadata as well as events',async()=>{
  const r=await run(),p=r.CASES[0].EVIDENCE_PATHS.find(p=>p.path.endsWith('replay.json')).path;
  const record=await loadReplay(p,{specSha:r.SPEC_SHA,executorVersion:r.EXECUTOR_VERSION});assert.equal(record.MINIMAL_REPRO.status,'CAPTURED_NOT_SHRUNK');
  record.FIRST_BROKEN_TRANSITION='tampered';await write(p,record);await assert.rejects(loadReplay(p,{specSha:r.SPEC_SHA,executorVersion:r.EXECUTOR_VERSION}),/ENVELOPE_MISMATCH/);
});
test('version 1.0.0 historical replay remains readable',async()=>{
  const p=join(runRoot,'legacy.json'),events=[];await write(p,{schema:'ghost-island.test-replay.v1',specSha:'old',executorVersion:'1.0.0',events,digest:hash(events)});
  assert.equal((await loadReplay(p,{specSha:'old',executorVersion:'1.1.0',supportedExecutorVersions:['1.0.0','1.1.0']})).executorVersion,'1.0.0');
});
test('relocated Browser capture replays verified historical screenshots and rejects tampering',async()=>{
  let captured;
  const r=await run({createAdapters:()=>({UNIT:{layers:['L2'],operations:['observe'],async run(op,input,ctx){
    captured=join(ctx.outDir,'unit.png');const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/gvcAAAAASUVORK5CYII=','base64');await writeFile(captured,bytes);
    return {value:{ok:true},evidence:{CONTRACT_ASSERTION:true,SCREENSHOT:{path:captured,sha256:hash(bytes)}}};
  }}})});
  const source=r.CASES[0].EVIDENCE_PATHS.find(p=>p.path.endsWith('replay.json')).path,relocated=join(runRoot,'relocated');await mkdir(relocated);
  await copyFile(source,join(relocated,'replay.json'));await copyFile(captured,join(relocated,'unit.png'));await writeFile(captured,'original path is no longer authoritative');
  const replay=await replayCaptured(spec,join(relocated,'replay.json'),{root,outDir:join(runRoot,'relocated-replay')});
  assert.equal(replay.RESULT,'PASS');assert.equal(replay.CASES[0].ATTEMPTS[0].EVIDENCE.SCREENSHOT.provenance,'HISTORICAL_CAPTURE');await verifyTestReceipt(replay.TEST_RECEIPT.path,{root});
  await writeFile(join(relocated,'unit.png'),'tampered');
  const bad=await replayCaptured(spec,join(relocated,'replay.json'),{root,outDir:join(runRoot,'tampered-replay')});assert.equal(bad.RESULT,'BLOCKED');assert.equal(bad.CASES[0].FAILURE_CODE,'REPLAY_SCREENSHOT_TAMPERED');
});
const released={pendingTransaction:null,leaseStatus:'RELEASED',drift:'CLOSED',nativeBinaryMatches:true,identities:[{logicalRole:'CI824_REFINE_TEST',accountId:2000165,characterId:150107,testFlag:true}],fixtureAncestry:{refine:true},credentials:{refine:true},platformTransportAdmitted:false};
test('deployed identity alone cannot admit a platform mutation transport',()=>{
  assert.deepEqual(classifyLiveAdmission('refine',released).blockers,['BLOCKED_BY_PLATFORM_TRANSPORT_BINDING']);
  assert.equal(LIVE_FEATURES.refine.charId,150107);assert.equal(LIVE_FEATURES.storage.charId,150108);
});
test('missing deployment, dedicated identity and Native provenance remain separate',()=>{
  const v=classifyLiveAdmission('refine',{...released,pendingTransaction:'g95',nativeBinaryMatches:false,identities:[],fixtureAncestry:{refine:false}});
  for(const blocker of ['BLOCKED_BY_RELEASE_IN_PROGRESS','BLOCKED_BY_PRODUCT_DEPLOY','BLOCKED_BY_NATIVE_BINARY_PROVENANCE'])assert.ok(v.blockers.includes(blocker));
  assert.ok(classifyLiveAdmission('merchant',released).blockers.includes('BLOCKED_BY_DEDICATED_IDENTITY_ADMISSION'));
});
test('blocked admission keeps factual evidence and no layer PASS',async()=>{
  const environment={kind:'CANONICAL_ADMISSION_READ_ONLY'},s={...base,MATRIX:{feature:['refine']}};
  const r=await executeSpec(s,{root,outDir:join(runRoot,String(++serial)),mode:'OBSERVE',environment,createAdapters:()=>createAdapters({root,origin:'http://127.0.0.1:8788',environment,identity:s.TEST_IDENTITY,admissionSnapshot:{...released,evidence:{nativeFixtureSource:{path:'src/map/example.hpp',sha256:'0'.repeat(64)}}}})});
  assert.equal(r.RESULT,'BLOCKED');assert.equal(r.CASES[0].LAYERS.L4,'BLOCKED');assert.equal(r.CASES[0].LAYERS.L5,'NOT_RUN');
  assert.equal(r.CASES[0].ATTEMPTS[0].EVIDENCE.LIVE_ADMISSION.gameplayMutation,false);await verifyTestReceipt(r.TEST_RECEIPT.path,{root});
});
test('out of order receipt/readback cannot close a causal chain',()=>{
  const binding={charId:150107,runId:'r',caseId:'c',startedAt:100,commandId:'cmd',traceId:'trace',required:['BROWSER_ACTION','RECEIPT','PLAYER_STATE_AFTER']};
  const chain=binding.required.map((kind,i)=>({...binding,kind,at:100+i,source:'AUTHORITATIVE',status:'CONFIRMED'}));chain[2].at=100;
  assert.equal(correlateChain(chain,binding).firstBrokenTransition,'RECEIPT -> PLAYER_STATE_AFTER');
});
test('new regression requires a passing baseline with matching context',()=>{
  const fail={RESULT:'FAIL',FAIL_LAYER:'L6',FIRST_BROKEN_TRANSITION:'projection',FAILURE_CODE:'stale'},ctx={SPEC_SHA:'s',ENVIRONMENT_SHA:'e',IDENTITY_SHA:'i',PRODUCT_SHA:'new'};
  const baseline={...ctx,RESULT:'PASS',PRODUCT_SHA:'old'};
  assert.equal(classifyAttempts([fail],{baseline,context:ctx}).classification,'NEW_REGRESSION');
  assert.equal(classifyAttempts([fail],{baseline:{...baseline,ENVIRONMENT_SHA:'other'},context:ctx}).classification,'DETERMINISTIC_FAIL');
});
