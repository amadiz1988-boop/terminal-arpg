import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { simulateTriggers,TRIGGERS } from './incident-trigger.mjs';
import { inventoryTarget } from './backup-inventory.mjs';
import { buildBundle,verifyBundle,ROOT } from './incident-bundle.mjs';
import { utcTimeline,REQUIRED_ITEMS } from './incident-v1.mjs';
import { normalizeBundle,runIncidentRegression } from './incident-replay-adapter.mjs';
import { hash } from '../../scripts/lib/unified-test/contracts.mjs';
const stamp='2026-10-01T00:00:00Z';
const sample=(id,type='PROCESS_EXIT',extra={})=>({id,type,observed_time:stamp,source:'fixture',resource:'map',generation:'gen-1',confirmed:true,condition:true,durationMs:300000,...extra});
const fixture=JSON.parse(await readFile(new URL('./incident-example.json',import.meta.url),'utf8'));
const unique=()=> 'g8l31-test-'+randomUUID();
test('all fourteen trigger contracts activate only with evidence',()=>{
  for(const type of Object.keys(TRIGGERS)){
    const s=sample(type,type,{expectedWork:true,progressProbeConfirmed:true,commandId:'cmd',completeWindow:true,deadline:stamp,value:type==='DISK_LOW'?5:99999,authoritativeRevisionKnown:true});
    assert.equal(simulateTriggers([s]).signals.length,1,type);
    assert.equal(simulateTriggers([{...s,confirmed:false}]).signals.length,0);
  }
});
test('transient and idle observations do not become sustained failures',()=>{
  assert.equal(simulateTriggers([sample('a','HTTP_HEALTH_FAIL',{durationMs:1000}),sample('b','PA_NO_PROGRESS',{expectedWork:false})]).signals.length,0);
});
test('unknown receipt window and unconfirmed hang remain untriggered',()=>{
  assert.equal(simulateTriggers([sample('a','RECEIPT_MISSING'),sample('b','PROCESS_HANG')]).signals.length,0);
});
test('500 repeats collapse to one signal and no actual notification',()=>{
  const r=simulateTriggers(Array.from({length:500},(_,i)=>sample('e'+i)));
  assert.equal(r.signals.length,1);assert.equal(r.signals[0].COUNT,500);assert.equal(r.notificationsSent,0);assert.equal(r.signals[0].NOTIFICATION_ELIGIBLE,false);
});
test('dependent failures aggregate but preserve UNKNOWN cause',()=>{
  const r=simulateTriggers([sample('a','PROCESS_EXIT',{dependencyGroup:'map-chain'}),sample('b','PORT_DOWN',{resource:'port5122',dependencyGroup:'map-chain'})]);
  assert.equal(r.groups.length,1);assert.equal(r.groups[0].ROOT_SIGNAL,'a');assert.deepEqual(r.groups[0].CHILD_SIGNALS,['b']);assert.equal(r.groups[0].ROOT_CAUSE,'UNKNOWN');
});
test('unbound dependencies and new process generations do not merge',()=>{
  assert.equal(simulateTriggers([sample('a'),sample('b','PORT_DOWN',{resource:'port5122'}),sample('c','PROCESS_EXIT',{generation:'gen-2'})]).groups.length,3);
});
test('late replay is deterministic; duplicate ids rejected',()=>{
  const a=sample('a'),b=sample('b','PORT_DOWN',{observed_time:'2026-10-01T00:01:00Z'});
  assert.deepEqual(simulateTriggers([a,b]),simulateTriggers([b,a]));assert.throws(()=>simulateTriggers([a,a]),/IDENTITY/);
});
test('cooldown and inactivity boundary are explicit',()=>{
  const r=simulateTriggers([sample('a','CRASH_DUMP_CREATED'),sample('b','CRASH_DUMP_CREATED',{observed_time:'2026-10-01T00:05:00Z'}),sample('c','CRASH_DUMP_CREATED',{observed_time:'2026-10-01T00:11:00Z'})]);
  assert.equal(r.groups.length,2);assert.equal(r.signals[0].NOTIFICATION_ELIGIBLE,true);
});
test('timezone ordering uses instants and retains raw source time',()=>{
  const e=fixture.events.map((e,i)=>({...e,eventAt:i?'2026-10-01T00:01:00Z':'2026-10-01T08:00:00+08:00'}));
  const r=utcTimeline(e.reverse());assert.equal(r[0].id,'command-1');assert.equal(r[0].event_time,new Date(stamp).toISOString());assert.equal(r[0].source_time,'2026-10-01T08:00:00+08:00');
});
test('browser arrival cannot fill missing server time',()=>{
  const [e]=utcTimeline([{...fixture.events[0],eventAt:null}]);assert.equal(e.event_time,null);assert.equal(e.source_time,null);
});
test('bounded inventory distinguishes ENOENT and inaccessible destinations',async()=>{
  const missing=async()=>{throw Object.assign(new Error(),{code:'ENOENT'});};
  const denied=async()=>{throw Object.assign(new Error(),{code:'EACCES'});};
  const t={name:'DB',paths:['exact-configured-path']};
  assert.equal((await inventoryTarget(t,{stat:missing})).STATUS,'MISSING');
  assert.equal((await inventoryTarget(t,{stat:denied})).STATUS,'UNKNOWN');
});
test('unverified file never becomes restored backup',async()=>{
  const r=await inventoryTarget({name:'Native',paths:['exact']},{stat:async()=>({isSymbolicLink:()=>false,isFile:()=>true,size:10})});
  assert.equal(r.STATUS,'UNKNOWN');assert.equal(r.RESTORE_TESTED,'NOT_VERIFIED');assert.equal(r.LAST_SUCCESS,null);
});
test('bundle V1 covers every source with hash and honest missing window',async()=>{
  const b=await buildBundle({name:unique(),input:fixture});
  const c=JSON.parse(await readFile(join(b.bundle,'incident-bundle-v1.json')));
  assert.equal(c.ITEMS.length,REQUIRED_ITEMS.length);assert.equal(c.POST_WINDOW_STATUS,'NOT_SCHEDULED_ONE_SHOT');
  assert.ok(c.ITEMS.every(i=>i.HISTORY==='HISTORY_UNAVAILABLE'&&i.HASH.length===64));
  assert.equal((await verifyBundle(b.bundle,b.manifestSha256)).result,'PASS');
  const n=await normalizeBundle(b.bundle,b.manifestSha256);assert.equal(n.failureSignature,'PA_COMMAND_SENT -> RECEIPT_MISSING');assert.equal(n.rootCause,'UNKNOWN');
});
test('G97 actually executes and replays expected incident signature',async()=>{
  const b=await buildBundle({name:unique(),input:fixture});
  const p=await runIncidentRegression({bundle:b.bundle,manifestHash:b.manifestSha256,expectedSignature:'PA_COMMAND_SENT -> RECEIPT_MISSING',outDir:join(ROOT,'.local','observability',unique())});
  assert.equal(p.capturedResult,'PASS');assert.equal(p.replayResult,'PASS');assert.equal(p.productionAcceptance,'NOT_RUN');
});
test('G97 preserves failure when a healthy expectation contradicts incident',async()=>{
  const b=await buildBundle({name:unique(),input:fixture});
  const p=await runIncidentRegression({bundle:b.bundle,manifestHash:b.manifestSha256,expectedSignature:'HEALTHY',outDir:join(ROOT,'.local','observability',unique())});
  assert.equal(p.capturedResult,'FAIL');assert.equal(p.replayResult,'FAIL');assert.equal(p.capturedFailure,'ASSERTION:expected-failure-signature');assert.equal(p.replayFailure,p.capturedFailure);
});
test('UNKNOWN regression remains legal with missing evidence',async()=>{
  const b=await buildBundle({name:unique()});
  const p=await runIncidentRegression({bundle:b.bundle,manifestHash:b.manifestSha256,expectedSignature:'UNKNOWN',outDir:join(ROOT,'.local','observability',unique())});
  assert.equal(p.replayResult,'PASS');assert.equal(p.incidentSignature,'UNKNOWN');
});
test('corruption and incomplete schema rejected before replay',async()=>{
  const b=await buildBundle({name:unique(),input:fixture});
  await writeFile(join(b.bundle,'ports.json'),'{}');
  await assert.rejects(normalizeBundle(b.bundle,b.manifestSha256),/ARTIFACT_HASH/);
  const b2=await buildBundle({name:unique(),input:fixture});
  const path=join(b2.bundle,'incident-bundle-v1.json');
  const c=JSON.parse(await readFile(path));c.ITEMS.pop();
  const bytes=JSON.stringify(c);await writeFile(path,bytes);
  const mp=join(b2.bundle,'manifest.json'),m=JSON.parse(await readFile(mp));
  Object.assign(m.files.find(f=>f.name==='incident-bundle-v1.json'),{sha256:hash(bytes),bytes:Buffer.byteLength(bytes)});
  const mb=JSON.stringify(m);await writeFile(mp,mb);
  await assert.rejects(verifyBundle(b2.bundle,hash(mb)),/SCHEMA/);
});
test('explicit KRM export is referenced without touching deployment authority',async()=>{
  const path=join(ROOT,'.local','observability',unique()+'.json');
  await writeFile(path,JSON.stringify({transactionId:'synthetic-krm',result:'FAILED',authority:'IMPORTED'}),{flag:'wx'});
  const b=await buildBundle({name:unique(),input:{...fixture,artifacts:[{kind:'krm-receipts',path}]}});
  const c=JSON.parse(await readFile(join(b.bundle,'incident-bundle-v1.json')));
  const item=c.ITEMS.find(i=>i.NAME==='krm-receipts.json');
  assert.equal(item.COLLECT_STATUS,'PARTIAL');
  assert.equal((await verifyBundle(b.bundle,b.manifestSha256)).result,'PASS');
});
