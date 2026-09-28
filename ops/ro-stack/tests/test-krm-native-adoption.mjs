import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { KRM,krmDigest } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import { at,read,hash,atomic,reference,identities,STATE,verifyKrmFinalReceipt } from '../krm-executor-contract.mjs';
import { inspectAppliedRolloverHistory } from '../krm-rollover-admission.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';

const names=['login','char','map'];
const run=(f,action,more={})=>executeKrm({...f.opts,action,...more});

async function prepared(t) {
  const f=await rolloverFixture();t.after(f.restoreSpec);
  await run(f,'rollover');
  const prior=f.opts.adapterFactory;
  Object.assign(f.runtime,{pass:false,counts:{login:0,char:0,map:0},pids:{},processes:{},
    native_port_owners:{login:[],char:[],map:[]},launcher_pids:[],lifecycle_lock_present:false,
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'NO'}});
  f.opts.adapterFactory=ctx=>({...prior(ctx),recoveryProbe:async()=>true,recoverRuntime:async()=>{
    const pids={login:101,char:102,map:103};
    Object.assign(f.runtime,{pass:true,counts:{login:1,char:1,map:1},pids,
      processes:Object.fromEntries(names.map(n=>[n,{pid:pids[n],
        executable_path:path.join(f.root,'.local/ro-stack/rathena',n+'-server.exe'),
        started_at:'2026-09-28T09:00:00.000Z'}])),
      native_port_owners:Object.fromEntries(names.map(n=>[n,[pids[n]]])),
      procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}});
  }});
  assert.equal((await run(f,'recover-runtime')).result,'RECOVERED');
  f.opts.adapterFactory=prior;
  return f;
}

function successor(f) {
  const oldId=f.opts.transactionId,oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+oldId);
  const oldJournal=read(at(oldTx,'journal.json')),oldBundle=read(at(oldTx,'bundle/bundle.json'));
  assert.equal(oldJournal.revision,10);
  const dir=at(f.base,'native-adoption');fs.cpSync(at(oldTx,'bundle'),dir,{recursive:true});
  const b=structuredClone(oldBundle),lease=read(at(f.root,KRM_LEASE));
  const original={journal:reference(f.root,at(oldTx,'journal.json')),
    lease:reference(f.root,at(f.root,KRM_LEASE)),pending:reference(f.root,at(f.root,KRM_PENDING)),
    state:reference(f.root,at(f.root,STATE))};
  const history=[reference(f.root,at(oldTx,'bundle/bundle.json')),
    ...inspectAppliedRolloverHistory(f.root,oldBundle,oldJournal,lease,
      f.opts.bundleSha256,oldId,{testMode:true})];
  const seal=r=>{const dest='predecessor-evidence/'+r.path,target=at(dir,dest);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(at(f.root,r.path),target);
    return {path:dest,sha256:r.sha256,original_path:r.path};};
  const p={transaction_id:oldId,bundle_sha256:f.opts.bundleSha256,
    ...Object.fromEntries(Object.entries(original).map(([k,v])=>[k,seal(v)])),history:history.map(seal)};
  b.predecessor=p;b.sql_adoption_count=oldBundle.sql.length;b.config_mode='ADOPT';b.native_mode='ADOPT';
  for(const r of b.native)r.preimage_sha256=r.sha256;
  b.config_identity_sha256=krmDigest(JSON.stringify(b.config));
  for(const r of b.files)r.preimage_sha256=hash(at(f.root,r.path));
  const app=b.files.find(r=>r.path==='ops/ro-stack/dashboard/app.js');
  fs.writeFileSync(at(dir,app.source),'next-web-only');app.sha256=hash(at(dir,app.source));
  const manifest=read(at(dir,'manifest.json'));
  manifest.files=b.files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,
    source_class:r.source_class,size:fs.statSync(at(dir,r.source)).size,production_preimage:'PRESENT',
    production_preimage_sha256:r.preimage_sha256}));
  manifest.total_payload_bytes=manifest.files.reduce((n,r)=>n+r.size,0);
  manifest.manifest_digest=manifestDigest(manifest);atomic(at(dir,'manifest.json'),manifest);
  b.manifest=reference(dir,at(dir,'manifest.json'));
  atomic(at(dir,'baseline.json'),read(at(f.root,STATE)));
  b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  b.rollback={...b.rollback,previous_web_sha:oldBundle.release.web_sha,previous_native_sha:oldBundle.release.native_sha,
    previous_receipt:original.journal,predecessor_bundle_sha256:p.bundle_sha256,
    native_preimages:b.native.map(({path,preimage_sha256})=>({path,sha256:preimage_sha256})),
    web_preimages:b.files.map(({path,preimage_sha256})=>({path,sha256:preimage_sha256,action:'RESTORE_PREIMAGE'})),
    config_preimages:b.config.map(({path,sha256})=>({path,sha256,action:'RESTORE_PREIMAGE'}))};
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:{...original,history},
    native_adoption:{pass:true},admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback};
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  atomic(at(dir,'bundle.json'),b);
  KRM.rollover={...KRM.rollover,native_mode:'ADOPT',config:{...KRM.rollover.config,mode:'ADOPT',
      preimage_sha256:b.config[0].sha256,sha256:b.config[0].sha256,
      launcher_sha256:b.config[1].sha256},
    predecessor:{...KRM.rollover.predecessor,transaction_id:oldId,bundle_sha256:p.bundle_sha256,
      journal_sha256:original.journal.sha256,lease_id:lease.lease_id,release:oldBundle.release}};
  Object.assign(f.opts,{transactionId:'isolated-native-adoption',bundleFile:at(dir,'bundle.json'),
    bundleSha256:hash(at(dir,'bundle.json'))});
  return {dir,b,oldTx};
}

test('unchanged Native adopts recovered generation without stop or start through resume and finalize',async t=>{
  const f=await prepared(t),{oldTx}=successor(f),before={...f.calls};
  const result=await run(f,'rollover');assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  const stage=read(at(tx,'stages/native.json'));
  assert.equal(stage.actual.recovery.generation.sha256,hash(at(oldTx,'operational-recovery/generation.json')));
  assert.equal((await run(f,'resume')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.native,before.native);
  assert.equal((await run(f,'finalize',f.acceptance())).result,'FINALIZED');
  const final=read(at(tx,'final-receipt.json'));
  assert.equal(final.runtime_generation.sha256,stage.actual.recovery.generation.sha256);
  assert.equal(verifyKrmFinalReceipt(final,f.root),true);
  assert.equal((await run(f,'finalize')).result,'ALREADY_FINALIZED');
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
  fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'later-release');
  assert.equal(verifyKrmFinalReceipt(final,f.root,{currentBytes:false}),true);
});

for(const [name,mutate,pattern] of [
  ['PID',f=>{f.runtime.pids.map=999;f.runtime.processes.map.pid=999;f.runtime.native_port_owners.map=[999];},/GENERATION_CHANGED/],
  ['start time',f=>{f.runtime.processes.map.started_at='2026-09-28T09:00:01.000Z';},/GENERATION_CHANGED/],
  ['executable identity',f=>{f.runtime.processes.map.executable_path=path.join(f.root,'foreign-map-server.exe');},/PROCESS_OR_PORT_INVALID/],
  ['stopped Native',f=>{f.runtime.pass=false;f.runtime.counts.map=0;f.runtime.pids.map=0;
    f.runtime.native_port_owners.map=[];},/RECOVERY_HEALTH_INVALID|SINGLE_RUNTIME_REQUIRED/],
  ['Native hash',f=>{fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'tamper');},/NATIVE_BYTES_CHANGED|FILE_STATE_CHANGED/],
  ['config',f=>{fs.appendFileSync(at(f.root,'ops/ro-stack/stack.config.psd1'),'tamper');},/FILE_STATE_CHANGED/],
  ['recovery generation',f=>{const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
    fs.appendFileSync(at(tx,'bundle/predecessor-evidence/.local/ro-stack/krm-transactions/isolated-successor/operational-recovery/generation.json'),' ');},/EVIDENCE_HASH_CHANGED/],
])test('native adoption rejects '+name+' drift on resume',async t=>{
  const f=await prepared(t);successor(f);await run(f,'rollover');const before={...f.calls};mutate(f);
  await assert.rejects(run(f,'resume'),pattern);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
});

test('stopped Native blocks rollover before lease handoff without a restart',async t=>{
  const f=await prepared(t);successor(f);const before={...f.calls};
  const lease=read(at(f.root,KRM_LEASE));
  f.runtime.pass=false;f.runtime.counts.map=0;f.runtime.pids.map=0;f.runtime.native_port_owners.map=[];
  await assert.rejects(run(f,'rollover'),/SINGLE_RUNTIME_REQUIRED|RECOVERY_HEALTH_INVALID/);
  assert.deepEqual(read(at(f.root,KRM_LEASE)),lease);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
});

test('finalize rechecks the inherited Native generation',async t=>{
  const f=await prepared(t);successor(f);await run(f,'rollover');const before={...f.calls};
  f.runtime.processes.char.started_at='2026-09-28T09:00:02.000Z';
  await assert.rejects(run(f,'finalize',f.acceptance()),/GENERATION_CHANGED/);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);
  assert.equal(f.calls.start,before.start);
});

test('unresolved predecessor recovery blocks native adoption before handoff',async t=>{
  const f=await prepared(t),oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  fs.unlinkSync(at(oldTx,'operational-recovery/result.json'));
  assert.throws(()=>successor(f),/RECOVERY_UNRESOLVED/);
});
