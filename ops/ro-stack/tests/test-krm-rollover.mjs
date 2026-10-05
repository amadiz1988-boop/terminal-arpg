import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {sealPredecessorObjects,verifyBundle,copyVerified,verifyKrmHubConfigMode} from '../krm-release-bundle.mjs';
import {inspectAppliedRolloverHistory,prepareRolloverConfig,rolloverRollback} from '../krm-rollover-admission.mjs';
import {BUNDLE_V2} from '../krm-executor-contract.mjs';
import { spawnSync } from 'node:child_process';
import { executeKrm,executorGate } from '../krm-release-executor.mjs';
import { rolloverFixture,fixture as regularFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,writeNew,atomic,STATE,verifyKrmFinalReceipt,reference,phaseRows,adoptsStage,configPreimages,verifyAdoption,assertFiles } from '../krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { KRM,krmDigest } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import {setup as hubSetup} from './test-krm-hub-package.mjs';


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

// Tiny synthetic Hub bytes and real KRM entries. No live services, SQL, Git
// candidate copies or protected configuration participate in these fixtures.
async function launcherFixture(t,{update=true,flatImmediate=false}={}) {
  const originalSpec=structuredClone(KRM.rollover);
  const f=await fixture(t),h=hubSetup(t),b=f.successorBundle,dir=f.successorRoot;
  t.after(()=>{KRM.rollover=originalSpec;
    assert.equal(fs.existsSync(f.base),false);assert.equal(fs.existsSync(path.dirname(h.root)),false);
    console.log(JSON.stringify({fixture_cleanup:'PASS',executor:f.base,hub:path.dirname(h.root)}));});
  const launcher=b.files.find(r=>r.path===h.launcher);
  f.put(h.root,h.launcher,fs.readFileSync(at(f.root,h.launcher)));
  f.put(h.sourceRoot,h.launcher,fs.readFileSync(at(dir,launcher.source)));
  h.manifest.files[0].sha256=launcher.sha256;h.manifest.files[0].production_preimage_sha256=launcher.preimage_sha256;
  KRM.rollover.config.launcher_sha256=launcher.sha256;delete KRM.rollover.native_mode;
  f.put(f.root,h.configPath,h.config);
  for(const r of h.packageSpec.targets)if(r.preimage_sha256!==null)
    f.put(f.root,r.path,fs.readFileSync(at(h.root,r.path)));
  const applied=prepareRolloverConfig(h.root,h.sourceRoot,h.manifest,{});
  b.config=applied.rows;b.config_mode='APPLY';b.config_identity_sha256=krmDigest(JSON.stringify(b.config));
  for(const p of applied.payloads)f.put(dir,p.source,p.bytes);
  b.hub_package={schema_version:'krm-hub-package-seal-v1',manifest:{path:'hub-package/manifest.json',
    sha256:h.packageSpec.manifest_sha256},files:read(at(h.packageRoot,'manifest.json')).files.map(r=>{
      const destination='hub-package/'+r.path;copyVerified(at(h.packageRoot,r.path),at(dir,destination),r.sha256);
      return {path:destination,sha256:r.sha256};})};
  copyVerified(at(h.packageRoot,'manifest.json'),at(dir,b.hub_package.manifest.path),b.hub_package.manifest.sha256);
  b.rollback.config_preimages=b.config.map(r=>({path:r.path,sha256:r.preimage_sha256,
    action:r.preimage_sha256===null?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'}));
  const proof=read(at(dir,'preflight.json'));proof.rollback_plan=b.rollback;
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));f.reseal();
  // Existing launcher groups retain their accepted legacy precursor. The flat
  // regression explicitly builds a genuine first-generation object bundle.
  if(flatImmediate)useFlatPredecessor(f);
  assert.equal(b.schema_version,flatImmediate?BUNDLE_V2:'krm-admitted-bundle-v1');verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  await executeKrm({...f.opts,action:'rollover'});
  const previousOpts={...f.opts},previousTx=tx(f),previous=read(at(previousTx,'bundle/bundle.json')),
    journal=read(at(previousTx,'journal.json')),nextRoot=at(f.base,'config-successor');fs.mkdirSync(nextRoot);
  const source=at(f.base,'config-source');fs.mkdirSync(source);
  f.put(source,h.configPath,fs.readFileSync(at(f.root,h.configPath)));
  f.put(source,h.launcher,update?'declared-next-launcher':fs.readFileSync(at(f.root,h.launcher)));
  KRM.rollover={...KRM.rollover,config:{...KRM.rollover.config,mode:'ADOPT',
    source_sha256:hash(at(source,h.configPath)),preimage_sha256:previous.config[0].sha256,
    sha256:previous.config[0].sha256,launcher_sha256:hash(at(source,h.launcher))},
    hub_package:{...KRM.rollover.hub_package,targets:KRM.rollover.hub_package.targets.map(r=>({...r,preimage_sha256:r.sha256}))},
    predecessor:{transaction_id:previousOpts.transactionId,bundle_sha256:previousOpts.bundleSha256,
      journal_sha256:hash(at(previousTx,'journal.json')),lease_id:journal.lease.lease_id,release:previous.release}};
  const next=structuredClone(previous),m=read(at(previousTx,'bundle/manifest.json'));
  next.sql_adoption_count=previous.sql.length;
  delete next.config_launcher_update;
  for(const row of [...next.native,...next.sql,...next.files]) {
    let bytes=fs.readFileSync(at(previousTx,'bundle/'+row.source));
    if(!next.sql.includes(row))row.preimage_sha256=hash(at(f.root,row.path));
    if(row.path===h.launcher){bytes=fs.readFileSync(at(source,h.launcher));row.sha256=hash(at(source,h.launcher));}
    f.put(nextRoot,row.source,bytes);
  }
  m.candidate_root=source;m.files=next.files.map(r=>({path:r.path,relative_path:r.path,source_class:r.source_class,
    sha256:r.sha256,candidate_sha256:r.sha256,size:fs.statSync(at(nextRoot,r.source)).size,
    production_preimage:'PRESENT',production_preimage_sha256:r.preimage_sha256}));
  m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);
  const config=prepareRolloverConfig(f.root,source,m,{bundle:previous});
  next.config=config.rows;next.config_mode='ADOPT';next.config_identity_sha256=krmDigest(JSON.stringify(config.rows));
  if(config.launcher_update)next.config_launcher_update=config.launcher_update;
  for(const p of config.payloads)f.put(nextRoot,p.source,p.bytes);
  for(const r of [next.hub_package.manifest,...next.hub_package.files])
    copyVerified(at(previousTx,'bundle/'+r.path),at(nextRoot,r.path),r.sha256);
  const p={transaction_id:previousOpts.transactionId,bundle_sha256:previousOpts.bundleSha256,
    journal:reference(f.root,at(previousTx,'journal.json')),lease:reference(f.root,at(f.root,KRM_LEASE)),
    pending:reference(f.root,at(f.root,KRM_PENDING)),state:reference(f.root,at(f.root,STATE)),
    history:[reference(f.root,at(previousTx,'bundle/bundle.json')),
      ...inspectAppliedRolloverHistory(f.root,previous,journal,journal.lease,previousOpts.bundleSha256,
        previousOpts.transactionId,{testMode:true})]};
  Object.assign(next,{schema_version:BUNDLE_V2},sealPredecessorObjects({productionRoot:f.root,output:nextRoot,predecessor:p,testMode:true}));
  next.rollback=rolloverRollback({bundle:previous,predecessor:p},m,config,KRM,f.root);
  writeNew(at(nextRoot,'manifest.json'),m);next.manifest=reference(nextRoot,at(nextRoot,'manifest.json'));
  writeNew(at(nextRoot,'baseline.json'),read(at(f.root,STATE)));next.baseline=reference(nextRoot,at(nextRoot,'baseline.json'));
  next.baseline_sha256=next.baseline.sha256;
  const admission={...proof,predecessor:p,admission_manifest_sha256:next.manifest.sha256,rollback_plan:next.rollback};
  writeNew(at(nextRoot,'preflight.json'),admission);next.preflight=reference(nextRoot,at(nextRoot,'preflight.json'));
  Object.assign(f.opts,{transactionId:update?'isolated-launcher-update':'isolated-config-adopt',bundleFile:at(nextRoot,'bundle.json')});
  const reseal=()=>{atomic(f.opts.bundleFile,next);f.opts.bundleSha256=hash(f.opts.bundleFile);};reseal();
  verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  const anchors=[p.journal,...p.history].map(r=>({path:r.path,sha256:r.sha256}));
  return {f,h,next,nextRoot,previous,previousTx,config,m,source,reseal,anchors};
}

test('G104 flat alias group 1: actual flat immediate predecessor enters rollover',async t=>{
  const x=await launcherFixture(t,{flatImmediate:true}),{f,previous,next}=x;
  assert.equal(previous.schema_version,BUNDLE_V2);
  const prefix=path.relative(f.root,x.previousTx).replaceAll('\\','/')+'/bundle/predecessor-evidence/';
  const logical=next.predecessor.history.find(r=>r.original_path.startsWith(prefix));
  assert.ok(logical);assert.equal(fs.existsSync(at(f.root,logical.original_path)),false);
  assert.equal(verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true).bundle.schema_version,BUNDLE_V2);
  const lease=fs.readFileSync(at(f.root,KRM_LEASE)),journal=hash(at(x.previousTx,'journal.json'));
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  const j=read(at(tx(f),'journal.json'));
  assert.equal(j.lease.predecessor_transaction_id,next.predecessor.transaction_id);
  assert.equal(j.lease.fencing_generation,JSON.parse(lease).fencing_generation+1);
  assert.equal(hash(at(x.previousTx,'journal.json')),journal);
  assert.equal(fs.existsSync(at(f.root,logical.original_path)),false);
});

test('G104 flat alias group 2: legacy immediate predecessor real entry stays physical',async t=>{
  const x=await launcherFixture(t,{update:false}),{f,previous,next}=x;
  assert.equal(previous.schema_version,'krm-admitted-bundle-v1');
  for(const r of next.predecessor.history)assert.equal(fs.existsSync(at(f.root,r.original_path)),true);
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(read(at(tx(f),'journal.json')).lease.predecessor_transaction_id,next.predecessor.transaction_id);
});

test('G104 flat alias group 3: actual current objects and identity reject before handoff',async t=>{
  const x=await launcherFixture(t,{flatImmediate:true}),{f,previous}=x;
  const object=at(x.previousTx,'bundle/'+previous.predecessor_evidence.objects[0].path),
    bundleFile=at(x.previousTx,'bundle/bundle.json'),journalFile=at(x.previousTx,'journal.json'),
    shared=[KRM_LEASE,KRM_PENDING,STATE].map(p=>({path:p,bytes:fs.readFileSync(at(f.root,p))}));
  const assertNoHandoff=()=>{
    for(const name of ['handoff.intent.json','handoff.complete.json','journal.json','bundle/bundle.json'])
      assert.equal(fs.existsSync(at(tx(f),name)),false);
    for(const row of shared)assert.deepEqual(fs.readFileSync(at(f.root,row.path)),row.bytes);
  };
  for(const [name,file,change,expected]of [
    ['actual object bytes',object,b=>Buffer.concat([b,Buffer.from('tampered')]),/KRM_EVIDENCE_HASH_CHANGED/],
    ['actual object absent',object,()=>null,/ENOENT|KRM_EVIDENCE_HASH_CHANGED/],
    ['actual journal hash',journalFile,b=>Buffer.from(b.toString().replace('"revision": 10','"revision": 11')),/KRM_PREDECESSOR_HISTORY_CHANGED/],
    ['actual alias missing',bundleFile,b=>{const p=JSON.parse(b);p.predecessor_evidence.aliases.pop();return Buffer.from(JSON.stringify(p));},/KRM_EVIDENCE_HASH_CHANGED/],
    ['actual alias wrong',bundleFile,b=>{const p=JSON.parse(b);p.predecessor_evidence.aliases[0].sha256='0'.repeat(64);return Buffer.from(JSON.stringify(p));},/KRM_EVIDENCE_HASH_CHANGED/],
    ['current owner',at(f.root,KRM_LEASE),b=>{const p=JSON.parse(b);p.owner_task_id='other-owner';return Buffer.from(JSON.stringify(p));},/KRM_HANDOFF_AMBIGUOUS_STOP_RECOVER/],
    ['current fence',at(f.root,KRM_LEASE),b=>{const p=JSON.parse(b);p.fencing_generation++;return Buffer.from(JSON.stringify(p));},/KRM_HANDOFF_AMBIGUOUS_STOP_RECOVER/],
  ])await t.test(name,async()=>{
    const before=fs.readFileSync(file),changed=change(before);assert.notDeepEqual(changed,before);
    try{
      if(changed===null)fs.renameSync(file,file+'.fixture-held');else fs.writeFileSync(file,changed);
      // The candidate snapshot is still valid. Rejection must inspect current
      // predecessor bytes/control, never merely rehash that candidate snapshot.
      verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
      await assert.rejects(executeKrm({...f.opts,action:'rollover'}),expected);
    }finally{if(changed===null)fs.renameSync(file+'.fixture-held',file);else fs.writeFileSync(file,before);}
    assertNoHandoff();
  });
  assertNoHandoff();
});

test('G104 launcher group 1: historical ADOPT real entry reuse and old schema',async t=>{
    const x=await launcherFixture(t,{update:false}),{f,next,previous}=x;
    assert.equal(previous.schema_version,'krm-admitted-bundle-v1');
    await t.test('legacy bundle reader',()=>{
      const legacy={...next,schema_version:'krm-admitted-bundle-v1'};delete legacy.predecessor_evidence;
      const file=at(x.nextRoot,'legacy-reader-bundle.json');writeNew(file,legacy);
      assert.equal(verifyBundle(file,hash(file),f.root,true).bundle.schema_version,'krm-admitted-bundle-v1');
    });
    assert.deepEqual(next.config,previous.config);assert.equal(next.config_launcher_update,undefined);
    assert.equal(adoptsStage(next,'config'),true);
    const writes=[];assert.equal((await executeKrm({...f.opts,action:'rollover',
      afterDurable:async p=>{if(p.startsWith('config:file:'))writes.push(p);}})).result,'APPLIED_AWAITING_ACCEPTANCE');
    assert.deepEqual(writes,[]);
    const j=read(at(tx(f),'journal.json')),receipt=read(at(f.root,j.stages.config.path));
    assert.equal(receipt.actual.reused_from.transaction_id,next.predecessor.transaction_id);
    assert.ok(verifyAdoption(next,x.nextRoot,'config',receipt.actual));
    const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
    assert.equal(verifyKrmFinalReceipt(read(at(f.root,done.receipt.path)),f.root),true);
});

test('G104 launcher group 2: owned launcher apply and exact reverse preserve nine rows',async t=>{
  const x=await launcherFixture(t),{f,next,previous}=x,before=previous.config.map(r=>({path:r.path,sha256:hash(at(f.root,r.path)),
    stat:fs.statSync(at(f.root,r.path))})),writes=[];
  assert.equal(adoptsStage(next,'config'),false);assert.notEqual(next.config_identity_sha256,previous.config_identity_sha256);
  assert.deepEqual(configPreimages(next).map(r=>r.preimage_sha256),previous.config.map(r=>r.sha256));
  assert.equal(phaseRows(next,'web').some(r=>r.path===x.h.launcher),false);
  assert.equal(phaseRows(next,'assets').some(r=>next.config.some(c=>c.path===r.path)),false);
  assert.equal((await executeKrm({...f.opts,action:'rollover',afterDurable:async p=>{
    if(p.startsWith('config:file:'))writes.push(p);}})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.deepEqual(writes,['config:file:1']);
  const j=read(at(tx(f),'journal.json')),configReceipt=read(at(f.root,j.stages.config.path));
  assert.equal(configReceipt.actual.reused_from,undefined);assert.equal(configReceipt.actual.files.length,10);
  for(const [i,r]of before.entries())if(i!==1){
    assert.equal(hash(at(f.root,r.path)),r.sha256);const stat=fs.statSync(at(f.root,r.path));
    assert.equal(stat.ino,r.stat.ino);assert.equal(stat.mtimeMs,r.stat.mtimeMs);
  }
  const webReceipt=read(at(f.root,read(at(f.root,j.stages.web.path)).actual.receipt.path));
  assert.deepEqual(webReceipt.files.map(r=>r.path),phaseRows(next,'web').map(r=>r.path));
  const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(verifyKrmFinalReceipt(read(at(f.root,done.receipt.path)),f.root),true);
  // Fixture-only reverse consumes the real ten-row rollback contract and exact
  // owned backup bytes through copyVerified. This is not a live abort claim.
  const rollback=read(at(f.root,j.rollback.path));
  for(const [i,r]of rollback.config_preimages.entries()){
    assert.equal(r.sha256,previous.config[i].sha256);assert.equal(r.action,'RESTORE_PREIMAGE');
    assert.equal(hash(at(f.root,r.backup_path)).toUpperCase(),r.sha256.toUpperCase());
    assert.equal(hash(at(f.root,r.path)).toUpperCase(),next.config[i].sha256.toUpperCase());
    copyVerified(at(f.root,r.backup_path),at(f.root,r.path)+'.fixture-reverse',r.sha256);
    fs.renameSync(at(f.root,r.path)+'.fixture-reverse',at(f.root,r.path));
  }
  assertFiles(f.root,previous.config);
  for(const a of x.anchors)assert.equal(hash(at(f.root,a.path)),a.sha256);
});

test('G104 launcher group 3: exact entry negatives and Hub reapply collision',async t=>{
  const x=await launcherFixture(t),{f,next,previous}=x,original=structuredClone(next),cases=[
    ['wrong before',b=>{b.config[1].preimage_sha256='0'.repeat(64);}],
    ['wrong next',b=>{b.config[1].sha256='0'.repeat(64);b.config_launcher_update.sha256=b.config[1].sha256;}],
    ['stack change',b=>{b.config[0].sha256='0'.repeat(64);}],
    ['Hub change',b=>{b.config[2].sha256='0'.repeat(64);}],
    ['extra row field',b=>{b.config[2].unexpected=true;}],
    ['extra declaration',b=>{b.config_launcher_update.unexpected=true;}],
    ['reorder',b=>{[b.config[2],b.config[3]]=[b.config[3],b.config[2]];}],
    ['missing row',b=>{b.config.pop();}],
    ['duplicate row',b=>{b.config[3]={...b.config[2]};}],
    ['case collision',b=>{b.config[3].path=b.config[2].path.toUpperCase();}],
    ['undeclared update',b=>{delete b.config_launcher_update;}],
    ['null declaration',b=>{b.config_launcher_update=null;}],
    ['Native ADOPT update',b=>{b.native_mode='ADOPT';}],
  ];
  for(const [name,change]of cases)await t.test(name,()=>{
    Object.assign(next,structuredClone(original));change(next);next.config_identity_sha256=krmDigest(JSON.stringify(next.config));x.reseal();
    assert.throws(()=>verifyKrmHubConfigMode(next,previous),/KRM_HUB_CONFIG_APPLY_REQUIRED/);
    assert.throws(()=>verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true),/KRM_CONFIG_ADOPTION_CHANGED/);
    for(const k of Object.keys(next))delete next[k];Object.assign(next,structuredClone(original));x.reseal();
  });
  await t.test('manifest before, manifest next and genuine regular preimage',()=>{
    for(const field of ['production_preimage_sha256','sha256']){
      const manifest=structuredClone(x.m);manifest.files.find(r=>r.path===x.h.launcher)[field]='0'.repeat(64);
      assert.throws(()=>prepareRolloverConfig(f.root,x.source,manifest,{bundle:previous}),/KRM_CONFIG_ADOPTION_CHANGED/);
    }
    const launcher=at(f.root,x.h.launcher),bytes=fs.readFileSync(launcher);fs.writeFileSync(launcher,'wrong-current');
    assert.throws(()=>prepareRolloverConfig(f.root,x.source,x.m,{bundle:previous}));fs.writeFileSync(launcher,bytes);
    fs.renameSync(launcher,launcher+'.saved');fs.mkdirSync(launcher);
    assert.throws(()=>prepareRolloverConfig(f.root,x.source,x.m,{bundle:previous}));
    fs.rmdirSync(launcher);fs.renameSync(launcher+'.saved',launcher);
  });
  await t.test('forged reused_from',()=>assert.throws(()=>verifyAdoption(next,x.nextRoot,'config',
    {reused_from:{transaction_id:next.predecessor.transaction_id,bundle_sha256:next.predecessor.bundle_sha256}}),/KRM_ADOPTED_CONFIG_CHANGED/));
  await t.test('Hub APPLY cannot replay already applied allowlists',()=>{
    KRM.rollover.config.mode='APPLY';KRM.rollover.config.preimage_sha256=previous.config[0].sha256;
    try{
      assert.throws(()=>prepareRolloverConfig(f.root,x.source,x.m,{bundle:previous}),/KRM_HUB_MAP_CACHE_COLLISION/);
      // Keep pre-Hub synthetic targets to reach the original allowlist seam.
      const bytes=fs.readFileSync(at(f.root,x.h.configPath));
      f.put(x.h.root,x.h.configPath,bytes);f.put(x.h.sourceRoot,x.h.configPath,bytes);
      assert.throws(()=>prepareRolloverConfig(x.h.root,x.h.sourceRoot,x.m,{bundle:previous}),/KRM_HUB_ALLOWLIST_COLLISION/);
    }finally{KRM.rollover.config.mode='ADOPT';}
  });
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).result,'APPLIED_AWAITING_ACCEPTANCE');
  for(const a of x.anchors)assert.equal(hash(at(f.root,a.path)),a.sha256);
});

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
