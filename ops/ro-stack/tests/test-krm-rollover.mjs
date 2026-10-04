import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sealPredecessorObjects,verifyBundle} from '../krm-release-bundle.mjs';
import {inspectAppliedRolloverHistory} from '../krm-rollover-admission.mjs';
import {BUNDLE_V2} from '../krm-executor-contract.mjs';
import { spawnSync } from 'node:child_process';
import { executeKrm,executorGate } from '../krm-release-executor.mjs';
import { rolloverFixture,fixture as regularFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,writeNew,atomic,STATE,verifyKrmFinalReceipt,reference } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { KRM } from '../krm-release-identity.mjs';


function ownFixture(t,f) {
  t.after(()=>{try{f.restoreSpec?.();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));
    assert.match(path.basename(f.base),/^krm-executor-/);
    try{fs.rmSync(f.base,{recursive:true});}catch(error){
      console.error(JSON.stringify({fixture_cleanup:'FAIL',path:f.base,bytes:'UNKNOWN',owner:'G104'}));throw error;
    }
  }});return f;
}

function useFlatPredecessor(f) {
  const b=f.successorBundle,dir=f.successorRoot,proof=read(at(dir,'preflight.json')),
    old=read(at(f.oldTx,'bundle/bundle.json')),p=proof.predecessor,
    complete=inspectAppliedRolloverHistory(f.root,old,f.oldJournal,f.oldJournal.lease,
      f.oldOpts.bundleSha256,f.oldOpts.transactionId,{testMode:true,objectFormat:true});
  for(const ref of complete)if(!p.history.some(r=>r.path===ref.path))p.history.push(ref);
  Object.assign(b,{schema_version:BUNDLE_V2},sealPredecessorObjects({
    productionRoot:f.root,output:dir,predecessor:p,testMode:true}));
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  const intermediate=at(dir,'predecessor-evidence');
  assert.ok(intermediate.startsWith(f.base+path.sep));fs.rmSync(intermediate,{recursive:true});
  f.reseal();verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
}

async function fixture(t) {return ownFixture(t,await rolloverFixture());}
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
const crash=name=>async point=>{if(point===name)throw Error('CRASH:'+name);};
const immutable=f=>[f.successorBundle.predecessor.journal,...f.successorBundle.predecessor.history]
  .forEach(r=>assert.equal(hash(at(f.root,r.original_path)),r.sha256));
async function withPredecessorSql(fn) {
  const current=KRM.sql;KRM.sql=current.slice(0,3);
  try{return await fn();}finally{KRM.sql=current;}
}

test('rollover preserves predecessor and lease, adopts SQL/assets, config precedes native and finalizes',async t=>{
  const f=await fixture(t),base=f.opts.adapterFactory,seen=[];
  f.opts.adapterFactory=ctx=>{const a=base(ctx);return {...a,applyNative:async()=>{
    assert.equal(hash(at(f.root,f.successorBundle.config[0].path)),f.successorBundle.config[0].sha256);
    assert.equal(hash(at(f.root,f.successorBundle.config[1].path)),f.successorBundle.config[1].sha256);
    seen.push('native');return a.applyNative();},applyPayload:async phase=>{
    assert.equal(phase,'web');seen.push(phase);return a.applyPayload(phase);}};};
  const r=await executeKrm({...f.opts,action:'rollover'});
  assert.equal(r.result,'APPLIED_AWAITING_ACCEPTANCE');assert.equal(r.fencing_generation,1);
  assert.equal(r.lease_id,f.oldJournal.lease.lease_id);assert.deepEqual(seen,['native','web']);
  assert.deepEqual(f.calls.sql,[1,1,1,1]);assert.equal(f.calls.assets,1);assert.equal(f.calls.web,2);
  assert.equal(read(at(f.root,KRM_LEASE)).transaction_id,f.opts.transactionId);immutable(f);
  const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(done.result,'FINALIZED');assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');
  const receipt=read(at(f.root,done.receipt.path));assert.equal(receipt.config_identity_sha256,f.successorBundle.config_identity_sha256);
  assert.equal(verifyKrmFinalReceipt(receipt,f.root),true);immutable(f);
  assert.equal((await executeKrm({...f.opts,action:'resume'})).result,'ALREADY_FINALIZED');
});

for(const point of ['intent','bundle','journal','lease','pending','state','complete'])test('handoff crash resumes at '+point,async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash('rollover:'+point)}),/CRASH/);
  immutable(f);assert.deepEqual(f.calls.sql,[1,1,1,0]);assert.equal(f.calls.native,1);
  const r=await executeKrm({...f.opts,action:'resume'});assert.equal(r.fencing_generation,1);
  assert.deepEqual(f.calls.sql,[1,1,1,1]);assert.equal(f.calls.assets,1);assert.equal(f.calls.native,2);immutable(f);
});

for(const point of ['intent:config','config:file:0','config:file:1'])test('ambiguous config stops without replay '+point,async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash(point)}),/CRASH/);
  const before=f.successorBundle.config.map(r=>hash(at(f.root,r.path)));
  const failures=at(tx(f),'failures'),records=fs.readdirSync(failures).map(p=>read(at(failures,p)));
  const failed=records.find(r=>r.stage==='config' && r.error==='CRASH:'+point);
  assert.equal(failed.result,'STOP_RECOVER');
  for(const [i,row] of f.successorBundle.config.entries())
    assert.ok(failed.actual.files.some(r=>r.path===row.path && r.sha256===before[i]));
  assert.ok(failed.rollback_contract);
  await assert.rejects(executeKrm({...f.opts,action:'resume'}),/AMBIGUOUS_STAGE_STOP_RECOVER:config/);
  assert.deepEqual(f.successorBundle.config.map(r=>hash(at(f.root,r.path))),before);assert.equal(f.calls.native,1);immutable(f);
});

test('durable config and adoption receipts reconcile without repeated mutations',async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash('receipt:config')}),/CRASH/);
  await executeKrm({...f.opts,action:'resume',afterDurable:async(point,ctx)=>{
    if(point==='intent:web') {
      const gate=executorGate({root:f.root,transactionId:f.opts.transactionId,phase:'web',owner:f.opts.owner,testMode:true});
      assert.equal(gate.fencing_generation,1);assert.equal(gate.config_identity_sha256,f.successorBundle.config_identity_sha256);
      assert.equal(gate.files.some(r=>r.path==='ops/ro-stack/ro-stack.ps1'),false);
      assert.equal(read(at(ctx.txRoot,'journal.json')).stages.config!==undefined,true);
    }
  }});assert.equal(f.calls.assets,1);immutable(f);
});

test('both executor locks exclude concurrent old and successor execution before rebind',async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:async point=>{
    if(point==='rollover:intent') {
      await assert.rejects(withPredecessorSql(()=>executeKrm({...f.oldOpts,action:'resume'})),/KRM_EXECUTOR_BUSY/);
      await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_EXECUTOR_BUSY/);
      throw Error('CRASH');
    }
  }}),/CRASH/);immutable(f);
});

test('handoff rebind fences cached predecessor ownership and payload gate',async t=>{
  const f=await fixture(t),base=f.opts.adapterFactory;
  let oldContext;
  await withPredecessorSql(()=>executeKrm({...f.oldOpts,action:'resume',adapterFactory:ctx=>{oldContext=ctx;return base(ctx);}}));
  await executeKrm({...f.opts,action:'rollover'});
  assert.throws(()=>oldContext.assertOwned(),/KRM_LEASE_NOT_OWNED/);
  await withPredecessorSql(()=>assert.throws(()=>executorGate({root:f.root,transactionId:f.oldOpts.transactionId,
    phase:'web',owner:f.opts.owner,testMode:true}),/KRM_LEASE_NOT_OWNED/));
  immutable(f);
});

for(const kind of ['history','payload','sql','preimage','foreign-state'])test('handoff refuses drift '+kind,async t=>{
  const f=await fixture(t);
  if(kind==='history')fs.appendFileSync(at(f.oldTx,'stages/web.json'),' ');
  if(kind==='payload')fs.writeFileSync(at(f.root,f.successorBundle.native[0].path),'drift');
  if(kind==='sql')f.sqlState[1]='AMBIGUOUS';
  if(kind==='preimage')fs.writeFileSync(at(f.root,f.successorBundle.config[0].path),'drift');
  if(kind==='foreign-state')atomic(at(f.root,STATE),{...read(at(f.root,STATE)),unrelated_change:true});
  const lease=hash(at(f.root,KRM_LEASE));
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_/);
  assert.equal(hash(at(f.root,KRM_LEASE)),lease);assert.equal(f.calls.native,1);
});

test('unrecognized shared cut stops recovery',async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash('rollover:lease')}),/CRASH/);
  atomic(at(f.root,KRM_PENDING),{...read(at(f.root,KRM_PENDING)),transaction_id:'foreign'});
  await assert.rejects(executeKrm({...f.opts,action:'resume'}),/HANDOFF_AMBIGUOUS/);assert.equal(f.calls.native,1);
});

test('numerical lease fence changes block every subsequent stage',async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:async point=>{
    if(point==='intent:config')atomic(at(f.root,KRM_LEASE),{...read(at(f.root,KRM_LEASE)),fencing_generation:2});
  }}),/KRM_FENCE_NOT_OWNED/);assert.equal(f.calls.native,1);
});

test('canonical PowerShell payload children complete with transaction file output handles',async t=>{
  const f=ownFixture(t,regularFixture({realPayload:true}));
  const r=await executeKrm({...f.opts,action:'apply'});assert.equal(r.result,'APPLIED_AWAITING_ACCEPTANCE');
  for(const phase of ['assets','web']) {
    const dir=at(tx(f),'payload/'+phase);
    assert.ok(fs.existsSync(at(dir,'executor.stdout.log')));assert.ok(fs.existsSync(at(dir,'executor.stderr.log')));
    const p=read(at(dir,'deploy-receipt.json'));assert.equal(p.result,'COMPLETE');assert.equal(p.transaction_id,f.opts.transactionId);
    for(const row of p.files)assert.equal(hash(at(f.root,row.path)),row.sha256);
  }
});

test('dead predecessor and successor lock records are reclaimed after durable lease handoff',async t=>{
  const f=await fixture(t),dead=spawnSync(process.execPath,['-e','process.exit(0)']).pid;
  assert.throws(()=>process.kill(dead,0),e=>e.code==='ESRCH');
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:async point=>{
    if(point==='rollover:lease') {
      for(const root of [f.oldTx,tx(f)])atomic(at(root,'executor.lock.json'),{
        ...read(at(root,'executor.lock.json')),pid:dead,token:'crashed-owner'});
      throw Error('CRASH');
    }
  }}),/CRASH/);
  await executeKrm({...f.opts,action:'resume'});immutable(f);
  for(const root of [f.oldTx,tx(f)])assert.equal(fs.readdirSync(root).filter(x=>x.startsWith('abandoned-lock-')).length,1);
});

test('config source and native gate fail closed after config drift',async t=>{
  const f=await fixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:async(point,ctx)=>{
    if(point==='intent:native') {
      fs.appendFileSync(at(f.root,f.successorBundle.config[0].path),'drift');
      assert.throws(()=>executorGate({root:f.root,transactionId:f.opts.transactionId,owner:f.opts.owner,
        nativeAction:'stop',leaseId:ctx.lease.lease_id,testMode:true}),/KRM_FILE_STATE_CHANGED/);
    }
  }}),/KRM_FILE_STATE_CHANGED/);assert.equal(f.calls.native,1);
});

test('final byte coverage includes config omitted from the Web manifest',async t=>{
  const f=await fixture(t);await executeKrm({...f.opts,action:'rollover'});
  assert.equal(f.successorBundle.files.some(r=>r.path==='ops/ro-stack/stack.config.psd1'),false);
  fs.appendFileSync(at(f.root,'ops/ro-stack/stack.config.psd1'),'drift');
  await assert.rejects(executeKrm({...f.opts,action:'finalize',...f.acceptance()}),/KRM_FILE_STATE_CHANGED/);
  assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');immutable(f);
});

test('payload completion with a different numeric fence cannot be adopted as successor success',async t=>{
  const f=await fixture(t),base=f.opts.adapterFactory;
  f.opts.adapterFactory=ctx=>{const a=base(ctx);return {...a,applyPayload:async phase=>{
    const r=await a.applyPayload(phase),file=at(f.root,r.receipt.path);
    atomic(file,{...read(file),fencing_generation:77});return {receipt:reference(f.root,file)};
  }};};
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_PAYLOAD_RECEIPT_FENCE_CHANGED/);
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');immutable(f);
});

test('successor rollover uses real PowerShell gate and payload with numeric fence and config identity',async t=>{
  const f=await rolloverFixture({realPayload:true});ownFixture(t,f);
  const launcher='ops/ro-stack/ro-stack.ps1',config='ops/ro-stack/stack.config.psd1';
  const oldAssets=f.successorBundle.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE');
  const assetStats=oldAssets.map(r=>({path:r.path,sha256:hash(at(f.root,r.path)),mtime:fs.statSync(at(f.root,r.path)).mtimeMs}));
  let gateSeen=false,launcherBeforeWeb;
  const applied=await executeKrm({...f.opts,action:'rollover',afterDurable:async(point,ctx)=>{
    if(point==='intent:web') {
      const gate=executorGate({root:f.root,transactionId:f.opts.transactionId,phase:'web',owner:f.opts.owner,testMode:true});
      assert.equal(gate.fencing_generation,1);assert.equal(gate.config_identity_sha256,f.successorBundle.config_identity_sha256);
      assert.equal(gate.files.some(r=>r.path===launcher||r.path===config),false);
      assert.equal(f.opts.adapterFactory(ctx).applyPayload,undefined);
      launcherBeforeWeb=fs.statSync(at(f.root,launcher)).mtimeMs;gateSeen=true;
    }
  }});
  assert.ok(gateSeen);assert.equal(applied.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.deepEqual(f.calls.sql,[1,1,1,1]);assert.equal(f.calls.native,2);
  assert.equal(f.calls.assets,1);assert.equal(f.calls.web,1); // precursor adapter calls only
  assert.equal(fs.existsSync(at(tx(f),'payload/assets')),false);
  assert.equal(read(at(tx(f),'stages/assets.json')).actual.reused_from.transaction_id,f.oldOpts.transactionId);
  assert.deepEqual(oldAssets.map(r=>({path:r.path,sha256:hash(at(f.root,r.path)),mtime:fs.statSync(at(f.root,r.path)).mtimeMs})),assetStats);
  assert.equal(fs.statSync(at(f.root,launcher)).mtimeMs,launcherBeforeWeb);
  const webDir=at(tx(f),'payload/web'),receiptFile=at(webDir,'deploy-receipt.json'),receipt=read(receiptFile);
  assert.equal(receipt.schema_version,'krm-payload-receipt-v1');assert.equal(receipt.result,'COMPLETE');assert.equal(receipt.phase,'web');
  assert.equal(receipt.transaction_id,f.opts.transactionId);assert.equal(receipt.lease_id,f.oldJournal.lease.lease_id);
  assert.equal(receipt.bundle_sha256,f.opts.bundleSha256);assert.equal(receipt.fencing_generation,1);
  assert.equal(receipt.config_identity_sha256,f.successorBundle.config_identity_sha256);
  assert.deepEqual(receipt.files.map(r=>r.path),['ops/ro-stack/dashboard/app.js']);
  assert.ok(fs.existsSync(at(webDir,'executor.stdout.log')));assert.ok(fs.existsSync(at(webDir,'executor.stderr.log')));
  for(const row of receipt.files) {
    assert.equal(hash(at(f.root,row.path)),row.sha256);
    assert.equal(hash(at(f.root,row.backup_path)),row.preimage_sha256);
  }
  const stage=read(at(tx(f),'stages/web.json'));assert.deepEqual(stage.actual.receipt,reference(f.root,receiptFile));
  const final=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(final.result,'FINALIZED');assert.equal(verifyKrmFinalReceipt(read(at(f.root,final.receipt.path)),f.root),true);
  immutable(f);
});


// A successor may start after its predecessor was FINALIZED: the released lease
// identity continues with the next fence, and every terminal receipt stays sealed.
async function terminalFixture(t) {const f=await rolloverFixture({terminal:true});ownFixture(t,f);return f;}
const terminalImmutable=f=>[f.successorBundle.predecessor.journal,...Object.values(f.successorBundle.predecessor.terminal),
  ...f.successorBundle.predecessor.history].forEach(r=>assert.equal(hash(at(f.root,r.original_path)),r.sha256));

test('rollover from a FINALIZED predecessor continues the lease with the next fence and finalizes',async t=>{
  const f=await terminalFixture(t);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');
  const r=await executeKrm({...f.opts,action:'rollover'});
  assert.equal(r.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(r.fencing_generation,(f.oldJournal.lease.fencing_generation??0)+1);assert.equal(r.lease_id,f.oldJournal.lease.lease_id);
  const lease=read(at(f.root,KRM_LEASE));assert.equal(lease.transaction_id,f.opts.transactionId);assert.equal(lease.status,'ACTIVE');
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
  assert.deepEqual(f.calls.sql,[1,1,1,1]);terminalImmutable(f);
  const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(done.result,'FINALIZED');assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');
  assert.equal(verifyKrmFinalReceipt(read(at(f.root,done.receipt.path)),f.root),true);terminalImmutable(f);
  assert.equal((await executeKrm({...f.opts,action:'resume'})).result,'ALREADY_FINALIZED');
});

for(const point of ['intent','bundle','journal','lease','pending','state','complete'])test('terminal handoff crash resumes at '+point,async t=>{
  const f=await terminalFixture(t);
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash('rollover:'+point)}),/CRASH/);
  const r=await executeKrm({...f.opts,action:'resume'});
  assert.equal(r.fencing_generation,(f.oldJournal.lease.fencing_generation??0)+1);terminalImmutable(f);
});

for(const kind of ['final-receipt','lease-released','foreign-lease','foreign-pending','state','journal'])test('terminal rollover refuses drift '+kind,async t=>{
  const f=await terminalFixture(t);
  if(kind==='final-receipt')fs.appendFileSync(at(f.oldTx,'final-receipt.json'),' ');
  if(kind==='lease-released')fs.appendFileSync(at(f.oldTx,'lease-released.json'),' ');
  if(kind==='foreign-lease')writeNew(at(f.root,KRM_LEASE),{...f.oldJournal.lease,transaction_id:'foreign'});
  if(kind==='foreign-pending')writeNew(at(f.root,KRM_PENDING),{transaction_id:'foreign'});
  if(kind==='state')atomic(at(f.root,STATE),{...read(at(f.root,STATE)),pending_krm_transaction:'foreign'});
  if(kind==='journal')fs.appendFileSync(at(f.oldTx,'journal.json'),' ');
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_/);
  if(kind!=='foreign-lease')assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(f.calls.native,1);
});

test('a non-terminal contract cannot adopt a FINALIZED predecessor',async t=>{
  const f=await terminalFixture(t);delete KRM.rollover.predecessor.terminal;
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_/);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});


test('v2 flat predecessor preserves governed handoff and interruption recovery',async t=>{
  for(const point of ['journal','lease','complete'])await t.test(point,async st=>{
    const f=await fixture(st);useFlatPredecessor(f);
    await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash('rollover:'+point)}),/CRASH:/);
    const result=await executeKrm({...f.opts,action:'rollover'});
    assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');immutable(f);
    const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
    assert.equal(done.result,'FINALIZED');
  });
});

test('terminal publication collision preserves the winning exclusive lease',async t=>{
  const f=await terminalFixture(t),leasePath=at(f.root,KRM_LEASE),leaseDir=path.dirname(leasePath);
  const winner={...f.oldJournal.lease,transaction_id:'isolated-winning-transaction',lease_id:'isolated-winning-lease'};
  const originalMkdir=fs.mkdirSync,stateBefore=hash(at(f.root,STATE));let injected=false,winnerHash;
  try{
    await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:async point=>{
      if(point==='rollover:journal')fs.mkdirSync=(dir,...args)=>{
        if(path.resolve(dir)===path.resolve(leaseDir)){
          fs.mkdirSync=originalMkdir;writeNew(leasePath,winner);injected=true;winnerHash=hash(leasePath);
        }
        return originalMkdir(dir,...args);
      };
    }}),error=>error.code==='EEXIST');
  }finally{fs.mkdirSync=originalMkdir;}
  assert.equal(injected,true);assert.equal(hash(leasePath),winnerHash);assert.deepEqual(read(leasePath),winner);
  assert.equal(hash(at(f.root,STATE)),stateBefore);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assert.equal(f.calls.native,1);terminalImmutable(f);
  const failures=fs.readdirSync(at(tx(f),'failures')).map(p=>read(at(tx(f),'failures/'+p)));
  assert.ok(failures.some(r=>r.stage==='HANDOFF'&&r.result==='STOP_RECOVER'&&r.recovery_decision.includes('RETAIN_ACTIVE_LEASE')));
});
