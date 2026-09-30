import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { KRM,krmDigest,krmAdditiveSqlRetention } from '../ops/ro-stack/krm-release-identity.mjs';
import { executeKrm,executorGate } from '../ops/ro-stack/krm-release-executor.mjs';
import { rolloverFixture } from '../ops/ro-stack/tests/krm-executor-fixture.mjs';
import { manifestDigest } from '../ops/ro-stack/web-complete-manifest.mjs';
import { inspectAppliedRolloverHistory,inspectRolloverAssetDelta,verifyKrmCompositeAssetExtension,
  prepareRolloverConfig,rolloverRollback } from '../ops/ro-stack/krm-rollover-admission.mjs';
import { at,read,hash,reference,writeNew,atomic,STATE,identities,verifyAdoption,verifyKrmFinalReceipt } from '../ops/ro-stack/krm-executor-contract.mjs';
import { KRM_LEASE,KRM_PENDING,assertKrmCombatBuildCoverage } from '../ops/ro-stack/krm-successor-contract.mjs';

const additions=[
  'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp',
  'ops/ro-stack/dashboard/assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4'];
const tx=f=>at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
const crash=name=>async point=>{if(point===name)throw Error('CRASH:'+name);};

async function fixture(t,{addSql=false}={}) {
  const saved=structuredClone(KRM);
  // Historical three-SQL predecessor fixture. The cases below explicitly add
  // the fourth SQL and verify its uncertain/completed recovery; current KRM
  // four-SQL coverage remains in the canonical executor/authority suites.
  assert.equal(saved.sql.length,4);KRM.sql=structuredClone(saved.sql.slice(0,3));
  KRM.assets.additional_paths=KRM.assets.additional_paths.filter(r=>!additions.includes(r.relative_path));
  t.after(()=>{for(const k of Object.keys(KRM))delete KRM[k];Object.assign(KRM,saved);});
  const oldComposite={assets:[['public/ro/fixture.png','image-new'],['public/ro/created.png','new-image']].map(([relative_path,bytes])=>
    ({relative_path,size:Buffer.byteLength(bytes),sha256:krmDigest(bytes),source_provenance:{kind:'ISOLATED_FIXTURE'}}))};
  const json=x=>JSON.stringify(x,null,2)+'\n';
  KRM.assets.manifest_sha256=krmDigest(json(oldComposite));
  const f=await rolloverFixture();
  await executeKrm({...f.opts,action:'rollover'});
  let priorContext;const capture=f.opts.adapterFactory;
  await executeKrm({...f.opts,action:'resume',adapterFactory:ctx=>{priorContext=ctx;return capture(ctx);}});
  const priorOpts={...f.opts},priorTx=tx(f),j=read(at(priorTx,'journal.json')),old=read(at(priorTx,'bundle/bundle.json'));
  assert.equal(j.status,'APPLIED');assert.equal(j.revision,9);
  writeNew(at(priorTx,'failures/retained-acceptance-fail.json'),{result:'FAIL',gate:'combat',fixture:true});
  const dir=at(f.base,'descendant');fs.mkdirSync(dir);
  const b=structuredClone(old);b.release=identities();delete b.predecessor;
  for(const r of [...b.native,...b.sql,...b.files,...b.config]) {
    const target=at(dir,r.source);fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(at(priorTx,'bundle/'+r.source),target);
  }
  for(const r of [...b.native,...b.files]) {
    r.preimage_sha256=hash(at(f.root,r.path));
    if(r.source_class!=='PRIVATE_ASSET_RELEASE' && !b.config.some(x=>x.path===r.path))r.sha256=f.put(dir,r.source,'descendant-'+r.path);
  }
  b.config_mode='ADOPT';b.sql_adoption_count=old.sql.length;
  if(addSql) {
    // No Native SQL content is invented: the executor's opaque fixture bytes
    // exercise ordering/receipts with an injected temp-only authority.
    const p='sql-files/upgrades/upgrade_20260928_combat_observation.sql',bytes='-- isolated opaque migration fixture';
    const sha=f.put(dir,'sql/3.sql',bytes);KRM.sql.push({path:p,git_blob_sha256:sha,schema_contract:{
      kind:'ADDITIVE_CREATE_TABLE',table:'persistent_agent_combat_event',life_schema_unchanged:true,
      retention:{seconds:7200,maxRowsPerCharacter:5000},rollback:KRM.rollback.sql}});
    b.sql.push({path:p,source:'sql/3.sql',sha256:sha});f.sqlState.push('BEFORE');f.calls.sql.push(0);
  }
  for(const [i,p] of additions.entries()) {
    const bytes='isolated-new-asset-'+i,sha=f.put(dir,'payload/'+p,bytes);
    b.files.push({path:p,source:'payload/'+p,sha256:sha,preimage_sha256:null,source_class:'PRIVATE_ASSET_RELEASE'});
    KRM.assets.additional_paths.push({relative_path:p,sha256:sha.toLowerCase(),size:Buffer.byteLength(bytes)});
  }
  const composite={assets:[...oldComposite.assets,...additions.map(p=>({
    ...KRM.assets.additional_paths.find(x=>x.relative_path===p),source_provenance:{kind:'ISOLATED_FIXTURE'}}))]};
  KRM.assets.manifest_sha256=krmDigest(json(composite));KRM.assets.git_sha='d'.repeat(40);b.release=identities();
  const history=[reference(f.root,at(priorTx,'bundle/bundle.json')),reference(f.root,at(priorTx,'journal.json')),j.rollback,
    reference(f.root,at(priorTx,'failures/retained-acceptance-fail.json')),
    ...inspectAppliedRolloverHistory(f.root,old,j,j.lease,priorOpts.bundleSha256,priorOpts.transactionId,{testMode:true})];
  const p={transaction_id:priorOpts.transactionId,bundle_sha256:priorOpts.bundleSha256,
    journal:reference(f.root,at(priorTx,'journal.json')),lease:reference(f.root,at(f.root,KRM_LEASE)),
    pending:reference(f.root,at(f.root,KRM_PENDING)),state:reference(f.root,at(f.root,STATE)),
    history:[...new Map(history.map(r=>[r.path,r])).values()]};
  const seal=ref=>{
    const destination='predecessor-evidence/'+ref.path,target=at(dir,destination);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(at(f.root,ref.path),target);
    return {path:destination,sha256:ref.sha256,original_path:ref.path};
  };
  b.predecessor={transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,
    ...Object.fromEntries(['journal','lease','pending','state'].map(k=>[k,seal(p[k])])),history:p.history.map(seal)};
  KRM.rollover.predecessor={transaction_id:p.transaction_id,bundle_sha256:p.bundle_sha256,journal_sha256:p.journal.sha256,
    journal_revision:j.revision,lease_id:j.lease.lease_id,release:old.release};
  KRM.rollover.config={...KRM.rollover.config,mode:'ADOPT',sha256:b.config[0].sha256,preimage_sha256:b.config[0].sha256,
    source_sha256:b.config[0].sha256,launcher_sha256:b.config[1].sha256};
  const m=read(at(priorTx,'bundle/manifest.json'));
  Object.assign(m,{web_git_sha:b.release.web_sha,candidate_commit:b.release.web_sha,candidate_native_commit:b.release.native_sha,
    asset_git_sha:b.release.asset_sha,asset_manifest_sha256:KRM.assets.manifest_sha256});
  m.files=b.files.map(r=>({path:r.path,relative_path:r.path,sha256:r.sha256,candidate_sha256:r.sha256,source_class:r.source_class,
    size:fs.statSync(at(dir,r.source)).size,production_preimage:r.preimage_sha256===null?'ABSENT':'PRESENT',
    ...(r.preimage_sha256?{production_preimage_sha256:r.preimage_sha256}:{})}));
  m.file_count=m.files.length;m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);
  writeNew(at(dir,'manifest.json'),m);b.manifest=reference(dir,at(dir,'manifest.json'));
  b.asset_delta=inspectRolloverAssetDelta(old.files,b.files);
  b.asset_component={};
  for(const [key,value] of [['previous',oldComposite],['candidate',composite]]) {
    writeNew(at(dir,'assets/'+key+'.json'),value);b.asset_component[key]=reference(dir,at(dir,'assets/'+key+'.json'));
  }
  writeNew(at(dir,'baseline.json'),read(at(f.root,STATE)));b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  b.rollback=rolloverRollback({bundle:old,predecessor:p},m,{rows:b.config,mode:'ADOPT'});
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:p,
    admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback,asset_delta:b.asset_delta};
  writeNew(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  writeNew(at(dir,'bundle.json'),b);
  Object.assign(f.opts,{transactionId:'isolated-descendant',bundleFile:at(dir,'bundle.json'),bundleSha256:hash(at(dir,'bundle.json'))});
  return {...f,b,dir,priorOpts,priorTx,priorContext,p,oldComposite,composite,manifest:m};
}

test('APPLIED9 descendant adopts transitive SQL/assets/config and applies exactly two new assets once',async t=>{
  const f=await fixture(t),base=f.opts.adapterFactory,before=structuredClone(f.calls),untouched=[...f.b.asset_delta.adopted,...f.b.config]
    .map(r=>({path:r.path,hash:hash(at(f.root,r.path)),mtime:fs.statSync(at(f.root,r.path)).mtimeMs}));
  let applied;
  f.opts.adapterFactory=ctx=>{const a=base(ctx);return {...a,applyPayload:async stage=>{
    if(stage==='assets') {
      const gate=executorGate({root:f.root,transactionId:ctx.transactionId,phase:stage,owner:KRM.owner,testMode:true});
      assert.deepEqual(gate.files.map(x=>x.path),additions);applied=gate.files;
    }
    return a.applyPayload(stage);
  }};};
  const r=await executeKrm({...f.opts,action:'rollover'});assert.equal(r.fencing_generation,2);
  assert.equal(r.lease_id,read(at(f.priorTx,'journal.json')).lease.lease_id);assert.equal(applied.length,2);
  assert.deepEqual(f.calls.sql,before.sql);assert.equal(f.calls.assets,before.assets+1);assert.equal(f.calls.native,before.native+1);
  assert.deepEqual(untouched.map(r=>({...r,hash:hash(at(f.root,r.path)),mtime:fs.statSync(at(f.root,r.path)).mtimeMs})),untouched);
  const calls=structuredClone(f.calls);
  for(const action of ['apply','resume','rollover'])assert.equal((await executeKrm({...f.opts,action})).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.deepEqual(f.calls,calls);
  for(const ref of [f.p.journal,...f.p.history])assert.equal(hash(at(f.root,ref.path)),ref.sha256);
  const acceptance=f.acceptance(),done=await executeKrm({...f.opts,action:'finalize',...acceptance});
  assert.equal(verifyKrmFinalReceipt(read(at(f.root,done.receipt.path)),f.root),true);
  assert.equal((await executeKrm({...f.opts,action:'finalize',...acceptance})).result,'ALREADY_FINALIZED');
  assert.deepEqual(f.calls,calls);
});

test('one additive fourth SQL executes before Native; original three never replay',async t=>{
  const f=await fixture(t,{addSql:true}),base=f.opts.adapterFactory,seen=[];
  f.opts.adapterFactory=ctx=>{const a=base(ctx);return {...a,applySql:async i=>{seen.push('sql-'+i);return a.applySql(i);},
    applyNative:async()=>{assert.equal(f.sqlState[3],'AFTER');seen.push('native');return a.applyNative();}};};
  await executeKrm({...f.opts,action:'rollover'});assert.deepEqual(seen,['sql-3','native']);
  assert.deepEqual(f.calls.sql,[1,1,1,1]);
  await executeKrm({...f.opts,action:'resume'});assert.deepEqual(f.calls.sql,[1,1,1,1]);
  assert.equal(read(at(tx(f),'stages/sql-3.json')).expected.state,'BEFORE');
  assert.equal(read(at(tx(f),'stages/sql-3.json')).actual.state,'AFTER');
  assert.equal(read(at(tx(f),'rollback.json')).automatic_destructive_sql,false);
});

for(const point of ['rollover:intent','rollover:lease','rollover:state','receipt:config','receipt:assets'])
test('descendant resumes durable cut without replay '+point,async t=>{
  const f=await fixture(t);await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:crash(point)}),/CRASH/);
  const failures=fs.readdirSync(at(tx(f),'failures')).map(n=>reference(f.root,at(tx(f),'failures/'+n)));
  await executeKrm({...f.opts,action:'resume'});assert.deepEqual(f.calls.sql,[1,1,1]);assert.equal(f.calls.assets,2);
  for(const r of failures)assert.equal(hash(at(f.root,r.path)),r.sha256);
});

test('partial added asset with no completion receipt stops recovery without replay',async t=>{
  const f=await fixture(t),base=f.opts.adapterFactory;
  f.opts.adapterFactory=ctx=>{const a=base(ctx);return {...a,applyPayload:async s=>{
    if(s!=='assets')return a.applyPayload(s);
    f.calls.assets++;const row=f.b.files.find(x=>x.path===additions[0]);
    fs.mkdirSync(path.dirname(at(f.root,row.path)),{recursive:true});fs.copyFileSync(at(f.dir,row.source),at(f.root,row.path));
    throw Error('AMBIGUOUS_FIXTURE');
  }};};
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/AMBIGUOUS_FIXTURE/);
  await assert.rejects(executeKrm({...f.opts,action:'resume'}),/AMBIGUOUS_STAGE_STOP_RECOVER:assets/);
  assert.equal(f.calls.assets,2);assert.equal(fs.existsSync(at(f.root,additions[1])),false);
  assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');
});

for(const stage of ['sql-0','assets','config'])test('sealed transitive '+stage+' adoption resolves applied rollover',async t=>{
  const f=await fixture(t),j=read(at(f.priorTx,'journal.json'));
  const actual={reused_from:{transaction_id:f.p.transaction_id,bundle_sha256:f.p.bundle_sha256,receipt:j.stages[stage]}};
  assert.equal(verifyAdoption(f.b,f.dir,stage,actual).stage,stage);
  const ref=f.b.predecessor.history.find(x=>x.original_path===j.stages[stage].path);
  fs.appendFileSync(at(f.dir,ref.path),' ');
  assert.throws(()=>verifyAdoption(f.b,f.dir,stage,actual),/EVIDENCE_HASH_CHANGED/);
});

test('removing an outer transitive seal fails despite nested file still existing',async t=>{
  const f=await fixture(t),j=read(at(f.priorTx,'journal.json'));
  const ref=f.b.predecessor.history.find(r=>r.original_path.includes('/bundle/predecessor-evidence/') && r.original_path.endsWith('/stages/assets.json'));
  assert.ok(ref);f.b.predecessor.history=f.b.predecessor.history.filter(r=>r!==ref);
  assert.throws(()=>verifyAdoption(f.b,f.dir,'assets',{reused_from:{transaction_id:f.p.transaction_id,
    bundle_sha256:f.p.bundle_sha256,receipt:j.stages.assets}}),/CHAIN_NOT_SEALED/);
});

test('config adoption preserves exact bytes including BOM and rejects changed launcher',async t=>{
  const f=await fixture(t),source=at(f.base,'config-source');
  f.put(source,KRM.rollover.config.path,fs.readFileSync(at(f.root,KRM.rollover.config.path)));
  const config=prepareRolloverConfig(f.root,source,f.manifest,{bundle:f.b});
  assert.deepEqual(config.rows,f.b.config);assert.deepEqual(config.bytes,fs.readFileSync(at(f.root,KRM.rollover.config.path)));
  f.manifest.files.find(x=>x.path===KRM.rollover.config.launcher_path).sha256='a'.repeat(64);
  assert.throws(()=>prepareRolloverConfig(f.root,source,f.manifest,{bundle:f.b}),/ADOPTION_CHANGED/);
});

test('composite metadata preserved; changed old metadata, unauthorized additions and non-absent new paths fail',async t=>{
  const f=await fixture(t);assert.deepEqual(verifyKrmCompositeAssetExtension(f.oldComposite,f.composite),f.b.asset_delta);
  const changed=structuredClone(f.composite);changed.assets[0].source_provenance.extra='drift';
  assert.throws(()=>verifyKrmCompositeAssetExtension(f.oldComposite,changed),/METADATA_CHANGED/);
  const rows=structuredClone(f.b.files);rows.at(-1).preimage_sha256=rows.at(-1).sha256;
  assert.throws(()=>inspectRolloverAssetDelta(read(at(f.priorTx,'bundle/bundle.json')).files,rows),/NOT_ADMITTED/);
  rows.at(-1).preimage_sha256=null;rows.at(-1).path='public/ro/unauthorized.png';
  assert.throws(()=>inspectRolloverAssetDelta(read(at(f.priorTx,'bundle/bundle.json')).files,rows),/NOT_ADMITTED/);
});

test('same transaction replacement and stale previous worker are fenced; no old finalize',async t=>{
  const f=await fixture(t),before=structuredClone(f.calls);
  await assert.rejects(executeKrm({...f.opts,transactionId:f.priorOpts.transactionId,action:'rollover'}),/KRM_/);
  assert.deepEqual(f.calls,before);
  await executeKrm({...f.opts,action:'rollover'});
  assert.throws(()=>f.priorContext.assertOwned(),/KRM_LEASE_NOT_OWNED/);
  const after=structuredClone(f.calls);
  await assert.rejects(executeKrm({...f.priorOpts,action:'finalize'}),/KRM_/);
  assert.deepEqual(f.calls,after);
});

for(const durable of [false,true])test('fourth SQL uncertain cut retains history and '+(durable?'imports durable completion':'stops'),async t=>{
  const f=await fixture(t,{addSql:true}),base=f.opts.adapterFactory;
  f.opts.adapterFactory=ctx=>{const a=base(ctx);return {...a,applySql:async i=>{
    await a.applySql(i);
    if(i===3) {
      if(durable)writeNew(at(ctx.txRoot,'authority/sql-3.json'),{stage:'sql-3',result:'COMPLETE',actual:{...await a.inspectSql(i),
        before:{state:'BEFORE'},automatic_destructive_sql:false,additive_sql_retention:krmAdditiveSqlRetention()},
        transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,
        fencing_generation:ctx.lease.fencing_generation,config_identity_sha256:ctx.bundle.config_identity_sha256});
      throw Error('SQL_COMPLETED_PARENT_INTERRUPTED');
    }
  }};};
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/SQL_COMPLETED_PARENT_INTERRUPTED/);
  const failures=fs.readdirSync(at(tx(f),'failures')).map(n=>reference(f.root,at(tx(f),'failures/'+n)));
  if(durable)await executeKrm({...f.opts,action:'resume'});
  else await assert.rejects(executeKrm({...f.opts,action:'resume'}),/AMBIGUOUS_STAGE_STOP_RECOVER:sql-3/);
  assert.deepEqual(f.calls.sql,[1,1,1,1]);
  assert.equal(f.calls.native,durable?3:2);
  for(const r of failures)assert.equal(hash(at(f.root,r.path)),r.sha256);
});

for(const kind of ['prior-config-receipt','ancestor-journal','prior-failure','adopted-live-asset','sql-drift'])
test('descendant blocks tampered '+kind+' before lease handoff',async t=>{
  const f=await fixture(t),lease=hash(at(f.root,KRM_LEASE));
  if(kind==='prior-config-receipt')fs.appendFileSync(at(f.priorTx,'stages/config.json'),' ');
  if(kind==='ancestor-journal')fs.appendFileSync(at(f.oldTx,'journal.json'),' ');
  if(kind==='prior-failure')fs.appendFileSync(at(f.priorTx,'failures/retained-acceptance-fail.json'),' ');
  if(kind==='adopted-live-asset')fs.appendFileSync(at(f.root,f.b.asset_delta.adopted[0].path),' ');
  if(kind==='sql-drift')f.sqlState[0]='AMBIGUOUS';
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_/);
  assert.equal(hash(at(f.root,KRM_LEASE)),lease);assert.equal(f.calls.native,2);
});

test('new Combat build requires tests bound to status, mob and PA source',async t=>{
  await fixture(t,{addSql:true});
  assertKrmCombatBuildCoverage(KRM.native_build);
  assert.throws(()=>assertKrmCombatBuildCoverage({...KRM.native_build,combat_tests:[]}),/BUILD_REQUIRED/);
  const profile={combat_tests:['tools/test-combat.mjs'],focused_tests:[{test:'tools/test-combat.mjs',inputs:['src/map/status.cpp','src/map/mob.cpp']}]};
  assert.throws(()=>assertKrmCombatBuildCoverage(profile),/SOURCE_COVERAGE/);
  profile.focused_tests[0].inputs.push('src/map/persistent_agent.cpp');assertKrmCombatBuildCoverage(profile);
});

test('real PowerShell asset child receives exactly two additions and writes no adopted bytes',async t=>{
  const f=await fixture(t),base=f.opts.adapterFactory;
  const executor=new URL('../ops/ro-stack/krm-release-executor.mjs',import.meta.url);
  const identity=new URL('../ops/ro-stack/krm-release-identity.mjs',import.meta.url);
  const preload=at(f.base,'descendant-gate-only.mjs');
  const oldNodeOptions=process.env.NODE_OPTIONS;
  t.after(()=>{if(oldNodeOptions===undefined)delete process.env.NODE_OPTIONS;else process.env.NODE_OPTIONS=oldNodeOptions;});
  fs.writeFileSync(preload,`import path from 'node:path';
import {fileURLToPath} from 'node:url';
if(process.argv[1] && path.resolve(process.argv[1]).toLowerCase()===fileURLToPath(${JSON.stringify(executor.href)}).toLowerCase()) {
 const args=Object.fromEntries(process.argv.slice(2).flatMap((x,i,a)=>x.startsWith('--')?[[x.slice(2),a[i+1]]]:[]));
 if(args.action!=='payload-gate' || args['test-mode']!=='true' || args.transaction!==${JSON.stringify(f.opts.transactionId)} ||
    !args['production-root'] || path.resolve(args['production-root']).toLowerCase()!==${JSON.stringify(f.root.toLowerCase())})
   throw Error('ISOLATED_DESCENDANT_GATE_ONLY');
 const {KRM}=await import(${JSON.stringify(identity.href)});Object.assign(KRM,${JSON.stringify(KRM)});
}
`,{flag:'wx'});
  const {pathToFileURL}=await import('node:url');
  process.env.NODE_OPTIONS=[oldNodeOptions,'--import='+pathToFileURL(preload).href].filter(Boolean).join(' ');
  const before=[...f.b.asset_delta.adopted,...f.b.config].map(r=>({path:r.path,sha256:hash(at(f.root,r.path)),mtime:fs.statSync(at(f.root,r.path)).mtimeMs}));
  f.opts.adapterFactory=ctx=>{const a=base(ctx);delete a.applyPayload;return a;};
  await executeKrm({...f.opts,action:'rollover'});
  const receipt=read(at(tx(f),'payload/assets/deploy-receipt.json'));
  assert.deepEqual(receipt.files.map(x=>x.path),additions);assert.equal(receipt.fencing_generation,2);
  assert.equal(receipt.result,'COMPLETE');
  for(const row of receipt.files) {assert.equal(row.preimage_sha256,null);assert.equal(hash(at(f.root,row.path)),row.sha256);}
  assert.deepEqual(before.map(r=>({...r,sha256:hash(at(f.root,r.path)),mtime:fs.statSync(at(f.root,r.path)).mtimeMs})),before);
  const proof=reference(f.root,at(tx(f),'payload/assets/deploy-receipt.json'));
  await executeKrm({...f.opts,action:'resume'});assert.equal(hash(at(f.root,proof.path)),proof.sha256);
});

for(const fault of ['missing-retention-decision','drop','fact-deletion','receipt-deletion','retention-window'])
test('apply fails closed before handoff when schema-retained rollback is '+fault,async t=>{
  const f=await fixture(t,{addSql:true}),lease=hash(at(f.root,KRM_LEASE));
  if(fault==='missing-retention-decision')delete f.b.rollback.additive_sql_retention;
  if(fault==='drop')f.b.rollback.additive_sql_retention.automatic_drop=true;
  if(fault==='fact-deletion')f.b.rollback.additive_sql_retention.automatic_fact_deletion=true;
  if(fault==='receipt-deletion')f.b.rollback.additive_sql_retention.automatic_receipt_deletion=true;
  if(fault==='retention-window')f.b.rollback.additive_sql_retention.retention.seconds=0;
  atomic(at(f.dir,'bundle.json'),f.b);f.opts.bundleSha256=hash(at(f.dir,'bundle.json'));
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/SCHEMA_RETAINED_ROLLBACK_REQUIRED/);
  assert.equal(hash(at(f.root,KRM_LEASE)),lease);assert.deepEqual(f.calls.sql,[1,1,1,0]);
});

test('post-apply failure retains additive schema/data decision and SQL receipt while code rollback preimages stay verified',async t=>{
  const f=await fixture(t,{addSql:true});await executeKrm({...f.opts,action:'rollover'});
  const migration=reference(f.root,at(tx(f),'stages/sql-3.json')),rollback=read(at(tx(f),'rollback.json'));
  assert.deepEqual(rollback.additive_sql_retention,krmAdditiveSqlRetention());
  assert.deepEqual(rollback.additive_sql_retention.code_rollback_scope,['WEB','NATIVE','CONFIG']);
  for(const row of [...rollback.native_preimages,...rollback.web_preimages.filter(x=>x.sha256),...rollback.config_preimages])
    assert.equal(hash(at(f.root,row.backup_path)),row.sha256);
  const gate=f.acceptance();const a=read(gate.acceptanceFile);a.gates.browser.pass=false;
  atomic(gate.acceptanceFile,a);gate.acceptanceSha256=hash(gate.acceptanceFile);
  await assert.rejects(executeKrm({...f.opts,action:'finalize',...gate}),/KRM_/);
  assert.equal(f.sqlState[3],'AFTER');assert.equal(hash(at(f.root,migration.path)),migration.sha256);
  const actual=read(at(f.root,migration.path)).actual;
  assert.equal(actual.additive_sql_retention.disposition,'RETAIN_SCHEMA_DATA_AND_MIGRATION_RECEIPT');
  assert.equal(actual.before.state,'BEFORE');assert.equal(actual.state,'AFTER');
  assert.equal(actual.automatic_destructive_sql,false);assert.deepEqual(f.calls.sql,[1,1,1,1]);
  await executeKrm({...f.opts,action:'resume'});assert.deepEqual(f.calls.sql,[1,1,1,1]);
  assert.equal(hash(at(f.root,migration.path)),migration.sha256);
});
