import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { executeKrm,executorGate } from '../krm-release-executor.mjs';
import { STAGES,STATE,hash,read,at,atomic,assertFiles,writeNew } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { fixture } from './krm-executor-fixture.mjs';
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
const run=(f,action='apply',more={})=>executeKrm({...f.opts,action,...more});
const once=f=>{assert.deepEqual(f.calls.sql,f.sqlState.map(()=>1));for(const s of ['native','assets','web'])assert.equal(f.calls[s],1,s);assert.equal(f.calls.start,1);};

test('clean apply, one finalize, lease release, closed drift and historical evidence retained',async()=>{
  const f=fixture();assert.equal((await run(f)).result,'APPLIED_AWAITING_ACCEPTANCE');once(f);
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
  const result=await run(f,'finalize',f.acceptance());assert.equal(result.result,'FINALIZED');
  assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assert.deepEqual(read(at(f.root,STATE)).failed_attempt_history,['preserved-failure']);
  assert.equal(read(at(f.root,STATE)).first_promotion_phase,'HISTORICAL_KEEP');
  once(f);assertFiles(f.root,[...f.bundle.native,...f.bundle.files]);
});
for(const s of STAGES)for(const boundary of ['receipt','stage'])test('resume only incomplete stages after '+boundary+':'+s,async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async at=>{if(at===boundary+':'+s)throw Error('INTERRUPTED');}}),/INTERRUPTED/);
  await run(f,'resume');await run(f,'resume');await run(f,'upgrade');once(f);
  assert.ok(fs.readdirSync(at(tx(f),'failures')).length>0);
});
for(const s of STAGES)test('ambiguous intent '+s+' stops without replay',async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async at=>{if(at==='intent:'+s)throw Error('INTERRUPTED');}}));
  const calls=structuredClone(f.calls);await assert.rejects(run(f,'resume'),/AMBIGUOUS_STAGE_STOP_RECOVER/);
  assert.deepEqual(f.calls,calls);assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
  assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
});
for(const point of ['final-receipt','final-state','released-state','pending-closed','lease-released'])test('finalize resumes after '+point+' and duplicate finalize is read-only',async()=>{
  const f=fixture();await run(f);const acceptance=f.acceptance();
  await assert.rejects(run(f,'finalize',{...acceptance,afterDurable:async at=>{if(at===point)throw Error('INTERRUPTED_FINAL');}}),/INTERRUPTED_FINAL/);
  await run(f,'resume');const stateHash=hash(at(f.root,STATE)),receiptHash=hash(at(tx(f),'final-receipt.json'));
  assert.equal((await run(f,'finalize')).result,'ALREADY_FINALIZED');
  assert.equal(hash(at(f.root,STATE)),stateHash);assert.equal(hash(at(tx(f),'final-receipt.json')),receiptHash);once(f);
});
for(const point of ['init-record','lease-acquired','bundle-file:0','bundle-file:5','bundle-copied','initial-journal'])
test('initialization resumes after '+point+' without changing lease identity',async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async p=>{if(p===point)throw Error('INIT_CRASH');}}),/INIT_CRASH/);
  const initial=read(at(tx(f),'initialization.json'));
  await run(f,'resume',{bundleFile:undefined,bundleSha256:undefined});once(f);
  assert.equal(read(at(f.root,KRM_LEASE)).lease_id,initial.lease.lease_id);
});
test('missing accepted evidence blocks interrupted finalize and drift closure',async()=>{
  const f=fixture();await run(f);await assert.rejects(run(f,'finalize',{...f.acceptance(),
    afterDurable:async p=>{if(p==='final-receipt')throw Error('STOP');}}));
  const file=at(tx(f),'acceptance/browser.json');fs.renameSync(file,file+'.missing');
  await assert.rejects(run(f,'resume'));assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
});
test('successor shared state is never overwritten after lease release',async()=>{
  const f=fixture();await run(f);await run(f,'finalize',{...f.acceptance(),afterDurable:async p=>{
    if(p==='lease-released') {
      atomic(at(f.root,KRM_LEASE),{lease_id:'successor',status:'ACTIVE'});
      atomic(at(f.root,STATE),{...read(at(f.root,STATE)),production_drift:'OPEN',deployment_lease:'ACTIVE',pending_krm_transaction:'successor'});
    }
  }});
  assert.equal(read(at(f.root,KRM_LEASE)).lease_id,'successor');assert.equal(read(at(f.root,STATE)).deployment_lease,'ACTIVE');
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
});
test('unpublished partial receipt is preserved and durable child receipt reconciles without replay',async()=>{
  const f=fixture();const factory=f.opts.adapterFactory;
  f.opts.adapterFactory=ctx=>{const a=factory(ctx),apply=a.applyPayload;a.applyPayload=async phase=>{
    const r=await apply(phase);if(phase==='web'){
      fs.writeFileSync(at(ctx.txRoot,'stages/web.json.interrupted.partial'),'{');throw Error('PARENT_CRASH');}
    return r;};return a;};
  await assert.rejects(run(f),/PARENT_CRASH/);await run(f,'resume');once(f);
  assert.equal(fs.readFileSync(at(tx(f),'stages/web.json.interrupted.partial'),'utf8'),'{');
});
test('resume after lease release finishes history while successor owns runtime',async()=>{
  const f=fixture();await run(f);await assert.rejects(run(f,'finalize',{...f.acceptance(),afterDurable:async p=>{
    if(p==='lease-released') {
      atomic(at(f.root,KRM_LEASE),{lease_id:'successor',status:'ACTIVE'});
      atomic(at(f.root,STATE),{...read(at(f.root,STATE)),current_deploy_id:'successor',production_drift:'OPEN',deployment_lease:'ACTIVE'});
      throw Error('CRASH_AFTER_RELEASE');
    }
  }}));
  const before=hash(at(f.root,STATE));assert.equal((await run(f,'resume')).result,'FINALIZED');
  assert.equal(hash(at(f.root,STATE)),before);assert.equal(read(at(f.root,KRM_LEASE)).lease_id,'successor');once(f);
});
test('canonical deployment state recognizes KRM final receipt and rejects missing evidence',async()=>{
  const {receiptComplete}=await import('../production-deployment-state.mjs');
  const f=fixture();await run(f);await run(f,'finalize',f.acceptance());
  const receipt=read(at(tx(f),'final-receipt.json'));assert.equal(receiptComplete(receipt,f.root),true);
  const evidence=at(tx(f),'acceptance/browser.json');fs.renameSync(evidence,evidence+'.absent');
  assert.equal(receiptComplete(receipt,f.root),false);
});
for(const published of [false,true])test('lease claim partial survives recovery outside global lease, published='+published,async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async(p,ctx)=>{
    if(p==='init-record') {
      const claim=at(ctx.txRoot,'lease-claim');fs.mkdirSync(claim);
      fs.writeFileSync(at(claim,'lease.json.00000000-0000-0000-0000-000000000000.partial'),published?'{}':'{');
      if(published)writeNew(at(claim,'lease.json'),ctx.lease);
      throw Error('CLAIM_INTERRUPTED');
    }
  }}));
  await run(f,'resume');assert.deepEqual(fs.readdirSync(at(f.root,'.local/ro-stack/production-deployment-lease')),['lease.json']);
  await run(f,'finalize',f.acceptance());assert.ok(fs.readdirSync(at(tx(f),'initialization-evidence')).length===1);
  assert.equal(fs.existsSync(at(f.root,'.local/ro-stack/production-deployment-lease')),false);once(f);
});
test('preflight failure before mutation leaves runtime, lease and state unchanged',async()=>{
  const f=fixture(),before=hash(at(f.root,STATE));f.runtime.counts.map=2;
  await assert.rejects(run(f),/SINGLE_RUNTIME_REQUIRED/);assert.equal(hash(at(f.root,STATE)),before);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.deepEqual(f.calls.sql,f.sqlState.map(()=>0));
});
test('Native interruption never starts a second runtime or retries unknown replacement',async()=>{
  const f=fixture();f.failNative=true;await assert.rejects(run(f),/NATIVE_INTERRUPTION/);
  await assert.rejects(run(f,'resume'),/AMBIGUOUS_STAGE/);assert.equal(f.calls.native,1);assert.equal(f.calls.start,0);
});
test('completed SQL drift fails closed instead of rerunning SQL',async()=>{
  const f=fixture();await run(f);f.sqlState[0]='AMBIGUOUS';await assert.rejects(run(f,'resume'),/COMPLETED_SQL_DRIFT/);once(f);
});
test('changed completed asset stops without applying Web',async()=>{
  const f=fixture();await assert.rejects(run(f,'apply',{afterDurable:async p=>{if(p==='stage:assets')throw Error('STOP');}}));
  f.put(f.root,'public/ro/fixture.png','drift');await assert.rejects(run(f,'resume'),/FILE_STATE_CHANGED/);
  assert.equal(f.calls.assets,1);assert.equal(f.calls.web,0);
});
test('rollback backs up every previous file, new paths remove, SQL retained',async()=>{
  const f=fixture();await run(f);const r=read(at(tx(f),'rollback.json'));
  assert.equal(r.automatic_destructive_sql,false);assert.equal(r.web_preimages.find(r=>r.path.endsWith('created.png')).action,'REMOVE_CREATED_PATH');
  for(const row of [...r.native_preimages,...r.web_preimages.filter(r=>r.sha256)])assert.equal(hash(at(f.root,row.backup_path)),row.sha256);
});
test('replacement owner lease is never removed',async()=>{
  const f=fixture();await run(f);const lease=read(at(f.root,KRM_LEASE));atomic(at(f.root,KRM_LEASE),{...lease,lease_id:'foreign'});
  await assert.rejects(run(f,'finalize',f.acceptance()),/LEASE_NOT_OWNED/);assert.equal(read(at(f.root,KRM_LEASE)).lease_id,'foreign');
});
test('missing acceptance does not close transaction',async()=>{
  const f=fixture();await run(f);await assert.rejects(run(f,'finalize'),/ACCEPTANCE_REQUIRED/);
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');
});
test('payload gate binds exact transaction, intent and phase',async()=>{
  const f=fixture();await run(f,'apply',{afterDurable:async(p)=>{
    if(p==='intent:assets'){
      const args={root:f.root,transactionId:f.opts.transactionId,owner:f.opts.owner,phase:'assets',testMode:true};
      const gate=executorGate(args);assert.equal(gate.files.length,2);
      assert.throws(()=>executorGate({...args,phase:'web'}),/STAGE_NOT_AUTHORIZED/);
      assert.throws(()=>executorGate({...args,owner:'foreign'}),/OWNER_MISMATCH/);
    }
  }});
});
test('tampered sealed bundle and traversal transaction blocked before lease',async()=>{
  const f=fixture();fs.appendFileSync(f.opts.bundleFile,' ');await assert.rejects(run(f),/BUNDLE_IDENTITY_CHANGED/);
  await assert.rejects(executeKrm({...f.opts,action:'apply',transactionId:'../escape'}),/TRANSACTION_ID_INVALID/);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
test('resume relies on pinned transaction, original bundle may be unavailable',async()=>{
  const f=fixture();await run(f);fs.renameSync(f.opts.bundleFile,f.opts.bundleFile+'.unavailable');
  await run(f,'resume',{bundleFile:undefined,bundleSha256:undefined});once(f);
});

import os from 'node:os';
import path from 'node:path';
import {verifyAcceptanceGates,G108_VISUAL_DEFERRAL,reference} from '../krm-executor-contract.mjs';
test('G108 exact overnight deferral requires actual technical browser and screenshot evidence',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'g108-visual-contract-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const d=G108_VISUAL_DEFERRAL,K={web:{accepted_source_sha:d.release.web_sha},native:{accepted_source_sha:d.release.native_sha},assets:{git_sha:d.release.asset_sha}};
  const make=()=>{
    fs.writeFileSync(at(dir,'desktop.png'),'isolated screenshot bytes');fs.writeFileSync(at(dir,'mobile.png'),'isolated screenshot bytes');
    const technical={pass:true,transaction_id:d.transaction_id,release:d.release};
    const values={functional:technical,browser:{...technical,mode:'TEST_PLAYER_REAL_APP',horizontal_overflow:false,
      desktop:{pass:true,width:1440,height:1000,screenshot:reference(dir,at(dir,'desktop.png'))},mobile:{pass:true,width:390,height:844,screenshot:reference(dir,at(dir,'mobile.png'))}},
      user_visual:{pass:false,observed:false,transaction_id:d.transaction_id,release:d.release,authorization:d,status:d.status,disposition:d.disposition}};
    const a={transaction_id:d.transaction_id,lease_id:d.lease_id,bundle_sha256:d.bundle_sha256,release:d.release,gates:{}};
    for(const [key,value] of Object.entries(values)){atomic(at(dir,key+'.json'),value);a.gates[key]={pass:value.pass,evidence:reference(dir,at(dir,key+'.json'))};}
    return {a,values};
  };
  const good=make();assert.deepEqual(verifyAcceptanceGates(good.a,dir,K),{pass:true,technical_pass:true,user_visual:{pass:false,observed:false,status:d.status,disposition:d.disposition,authorization_id:d.authorization_id}});
  for(const edit of [x=>x.a.transaction_id='other',x=>x.a.bundle_sha256='0'.repeat(64),x=>x.a.lease_id='other',
    x=>delete x.values.user_visual.authorization,x=>x.values.user_visual.observed=true,x=>x.values.user_visual.pass=true,
    x=>x.values.browser.pass=false,x=>x.values.browser.mobile.width=400,x=>x.values.browser.mode='ISOLATED',x=>x.values.browser.desktop.pass=false,
    x=>x.values.browser.horizontal_overflow=true,x=>x.values.functional.pass=false]){
    const x=make();edit(x);for(const [key,value] of Object.entries(x.values)){atomic(at(dir,key+'.json'),value);x.a.gates[key].evidence=reference(dir,at(dir,key+'.json'));}
    assert.throws(()=>verifyAcceptanceGates(x.a,dir,K));
  }
  const missing=make();fs.unlinkSync(at(dir,'mobile.png'));assert.throws(()=>verifyAcceptanceGates(missing.a,dir,K));
  const normal=make();normal.values.user_visual={pass:true,release:d.release};atomic(at(dir,'user_visual.json'),normal.values.user_visual);
  normal.a.gates.user_visual={pass:true,evidence:reference(dir,at(dir,'user_visual.json'))};assert.deepEqual(verifyAcceptanceGates(normal.a,dir,K),{pass:true});
});
