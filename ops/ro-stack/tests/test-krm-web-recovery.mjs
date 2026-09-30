import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KRM } from '../krm-release-identity.mjs';
import { inspectWebRecoveryHistory, verifyRetainedExecutorSource, verifyWebRecoveryTooling,
  WEB_RECOVERY_BUNDLE, WEB_RECOVERY_TOOLING_BASE, WEB_RECOVERY_DIR } from '../krm-web-recovery.mjs';
import { executeKrm, admitWebRecovery, executorGate } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';

const digest = x => createHash('sha256').update(x).digest('hex').toUpperCase();
const at = (root,name) => path.join(root,name);
const hash = file => digest(fs.readFileSync(file));
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const reference = (root,file) => ({path:path.relative(root,file).replaceAll('\\','/'),sha256:hash(file)});
const put = (root, name, bytes) => {
  const file = at(root,name); fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,bytes); return file;
};
const json = (root,name,value) => put(root,name,JSON.stringify(value)+'\n');
const bind = ctx => ({transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,
  owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,
  fencing_generation:ctx.lease.fencing_generation,
  config_identity_sha256:ctx.bundle.config_identity_sha256});
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'krm-web-recovery-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const transactionId = 'isolated-web-recovery',tx = `.local/ro-stack/krm-transactions/${transactionId}`;
  const txRoot = at(root,tx),bundleRoot = at(txRoot,'bundle');
  const row = (name,bytes,preimage) => ({path:`public/${name}`,source:`payload/public/${name}`,
    sha256:digest(bytes),preimage_sha256:preimage === null ? null : digest(preimage),source_class:'WEB'});
  const web = [row('data.bin',Buffer.from([0,255,1,2,128]),Buffer.from([7,8,9])),
    row('new.bin',Buffer.from([0,1,255,254]),null)];
  const asset = {path:'public/asset.bin',source:'payload/public/asset.bin',sha256:digest(Buffer.from([6,5,4])),
    preimage_sha256:null,source_class:'PRIVATE_ASSET_RELEASE'};
  const config = {path:'config.txt',source:'config/config.txt',sha256:digest('new config'),
    preimage_sha256:digest('old config')};
  const priorTx='isolated-predecessor',priorHash='A'.repeat(64);
  const oldLease={status:'ACTIVE',transaction_id:priorTx,lease_id:'isolated-lease',
    owner_task_id:KRM.owner,bundle_sha256:priorHash,fencing_generation:4};
  const oldJournal={status:'APPLIED',transaction_id:priorTx,bundle_sha256:priorHash,lease:oldLease};
  const predecessor={transaction_id:priorTx,bundle_sha256:priorHash,
    journal:{...reference(root,json(root,`${tx}/bundle/predecessor/journal.json`,oldJournal)),
      original_path:`.local/ro-stack/krm-transactions/${priorTx}/journal.json`},
    lease:{...reference(root,json(root,`${tx}/bundle/predecessor/lease.json`,oldLease)),
      original_path:'.local/ro-stack/production-deployment-lease/lease.json'},history:[]};
  predecessor.journal.path=path.relative(bundleRoot,at(root,predecessor.journal.path)).replaceAll('\\','/');
  predecessor.lease.path=path.relative(bundleRoot,at(root,predecessor.lease.path)).replaceAll('\\','/');
  const manifestFiles=[...web,asset].map(r=>({path:r.path,sha256:r.sha256,
    size:r.path.endsWith('data.bin')?5:r.path.endsWith('new.bin')?4:3}));
  const manifest=reference(bundleRoot,json(root,`${tx}/bundle/manifest.json`,{files:manifestFiles}));
  const bundle = {tooling:{git_sha:WEB_RECOVERY_TOOLING_BASE},predecessor,manifest,
    sql:Array.from({length:4},(_,i)=>({path:`sql/${i}.sql`,sha256:digest(`sql${i}`)})),
    sql_adoption_count:0,config_mode:'APPLY',config:[config],
    config_identity_sha256:digest('config-identity'),native:[],asset_delta:{added:[asset],adopted:[]},
    files:[...web,asset]};
  const bundleHash = hash(json(root,`${tx}/bundle/bundle.json`,bundle));
  const lease = {status:'ACTIVE',lease_id:'isolated-lease',fencing_generation:5,
    predecessor_transaction_id:priorTx};
  const ctx = {root,txRoot,bundleRoot,bundle,bundleHash,lease,transactionId,testMode:true};
  for (const [r,bytes] of [[web[0],Buffer.from([0,255,1,2,128])],
    [web[1],Buffer.from([0,1,255,254])],[asset,Buffer.from([6,5,4])]])
    put(bundleRoot,r.source,bytes);
  put(root,web[0].path,Buffer.from([7,8,9]));
  put(root,`${tx}/payload/web/backup/${web[0].path}`,Buffer.from([7,8,9]));
  const b = bind(ctx),stages = {};
  for (const s of ['sql-0','sql-1','sql-2','sql-3','config','native','assets']) {
    let actual = {result:'COMPLETE',transaction_id:ctx.transactionId,
      lease_id:lease.lease_id,artifacts:[]};
    if (s.startsWith('sql-')) actual = {state:'AFTER',evidence:{sha256:bundle.sql[Number(s.slice(4))].sha256}};
    if (s === 'config') actual = {config_identity_sha256:bundle.config_identity_sha256,
      files:bundle.config.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256}))};
    if (s === 'assets') {
      const child = {...b,schema_version:'krm-payload-receipt-v1',phase:'assets',result:'COMPLETE',
        files:[{path:asset.path,sha256:asset.sha256,preimage_sha256:null}]};
      actual = {receipt:reference(root,json(root,`${tx}/payload/assets/deploy-receipt.json`,child))};
    }
    const receipt = {...b,stage:s,result:'COMPLETE',actual};
    stages[s] = reference(root,json(root,`${tx}/stages/${s}.json`,receipt));
  }
  const journal = {...b,schema_version:'krm-executor-journal-v1',status:'READY',revision:8,
    lease,stages};
  json(root,`${tx}/journal.json`,journal);
  const intent = {...b,stage:'web',recovery_decision:'STOP_IF_NO_AUTHORITATIVE_COMPLETION',
    expected:{files:web.map(r=>({path:r.path,sha256:r.preimage_sha256}))}};
  json(root,`${tx}/stages/web.intent.json`,intent);
  const files = web.map(r=>({path:r.path,sha256:r.sha256,preimage_sha256:r.preimage_sha256,
    backup_path:r.preimage_sha256===null?null:`${tx}/payload/web/backup/${r.path}`}));
  const payload = {...b,schema_version:'krm-payload-receipt-v1',phase:'web',result:'INTENT',files,
    manifest_sha256:manifest.sha256,predeploy_baseline:'baseline',test_mode:true};
  json(root,`${tx}/payload/web/deploy-intent.json`,payload);
  const failure = {...payload,result:'FAILED',automatic_rollback_attempted:true,
    automatic_rollback_result:'PREIMAGE_RESTORED',recovery_required:true,
    files_mutated:[web[0].path],files_restored:[web[0].path]};
  const failurePath = `${tx}/payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json`;
  json(root,failurePath,failure);
  const saveJournal = () => json(root,`${tx}/journal.json`,journal);
  const saveFailure = () => json(root,failurePath,failure);
  return {ctx,journal,bundle,web,failure,failurePath,payload,tx,saveJournal,saveFailure};
}

test('complete READY rev8 history returns immutable references and binary payload proof',t=>{
  const f=fixture(t),result=inspectWebRecoveryHistory(f.ctx,f.journal);
  assert.equal(Object.keys(result.stages).length,7);
  assert.equal(result.originals.length,3);
  assert.equal(result.original_failure.sha256,hash(at(f.ctx.root,f.failurePath)));
  assert.equal(result.journal.sha256,hash(at(f.ctx.root,`${f.tx}/journal.json`)));
  assert.equal(WEB_RECOVERY_DIR,'web-recovery/attempt-1');
});

test('transaction, lease, fence, revision and completed references fail closed',t=>{
  const mutations = [
    f=>{f.journal.transaction_id='foreign';},
    f=>{f.journal.lease_id='foreign';},
    f=>{f.journal.fencing_generation=6;},
    f=>{f.journal.revision=9;},
    f=>{f.journal.stages.native.sha256='0'.repeat(64);},
    f=>{f.journal.stages.web={path:'foreign',sha256:'0'.repeat(64)};},
  ];
  for(const mutate of mutations){const f=fixture(t);mutate(f);assert.throws(()=>inspectWebRecoveryHistory(f.ctx,f.journal));}
});

test('receipt identity, missing failure, restored set and preimage tampering fail closed',t=>{
  const mutations = [
    f=>{const p=`${f.tx}/stages/native.json`,r=read(at(f.ctx.root,p));r.lease_id='foreign';json(f.ctx.root,p,r);},
    f=>fs.unlinkSync(at(f.ctx.root,f.failurePath)),
    f=>{f.failure.files_restored=[];f.saveFailure();},
    f=>put(f.ctx.root,f.web[0].path,Buffer.from([9,9,9])),
    f=>put(f.ctx.bundleRoot,f.web[1].source,Buffer.from([0,1,255,253])),
    f=>{f.failure.fencing_generation=6;f.saveFailure();},
  ];
  for(const mutate of mutations){const f=fixture(t);mutate(f);assert.throws(()=>inspectWebRecoveryHistory(f.ctx,f.journal));}
});

test('predecessor, original header, admitted size and backup path tampering fail closed',t=>{
  const mutations = [
    f=>{const p=at(f.ctx.bundleRoot,'predecessor/journal.json'),j=read(p);j.transaction_id='foreign';fs.writeFileSync(p,JSON.stringify(j));},
    f=>{const p=at(f.ctx.bundleRoot,'predecessor/lease.json'),l=read(p);l.fencing_generation=3;fs.writeFileSync(p,JSON.stringify(l));},
    f=>{f.failure.manifest_sha256='0'.repeat(64);f.saveFailure();},
    f=>{f.failure.files[0].backup_path='public/data.bin';f.saveFailure();},
    f=>{const p=at(f.ctx.bundleRoot,'manifest.json'),m=read(p);m.files[0].size=6;fs.writeFileSync(p,JSON.stringify(m));},
    f=>{f.failure.files[0].sha256='0'.repeat(64);f.saveFailure();},
  ];
  for(const mutate of mutations){const f=fixture(t);mutate(f);assert.throws(()=>inspectWebRecoveryHistory(f.ctx,f.journal));}
});

test('tooling refuses an unpinned bundle before any Git access',()=>{
  assert.throws(()=>verifyWebRecoveryTooling({bundle:{tooling:{git_sha:WEB_RECOVERY_TOOLING_BASE}},
    bundleHash:'0'.repeat(64),toolingRoot:'missing',executorFiles:[]}),/NOT_AUTHORIZED/);
  assert.equal(WEB_RECOVERY_BUNDLE.length,64);
});

test('retained sealed executor bytes and source blobs match pinned provenance',()=>{
  const toolingRoot=fileURLToPath(new URL('../../../',import.meta.url));
  const provenanceFile='C:/Users/Administrator/.codex/artifacts/ci824-g8l70/option1/sealed-executor-source/provenance.json';
  const provenance=read(provenanceFile);
  const bundle={executor_tooling:provenance.files.map(({path,sha256})=>({path,sha256}))};
  const executorFiles=provenance.files.map(row=>row.path);
  const retained=verifyRetainedExecutorSource({bundle,toolingRoot,executorFiles});
  assert.deepEqual(retained,{path:provenanceFile,
    sha256:'C217C6A7C4358A450B8640C437213D9ED6F50DE52E257CD080269088A270D2D2'});
  assert.equal(hash(provenanceFile),retained.sha256);
  const changed=structuredClone(bundle);
  changed.executor_tooling[0].sha256='0'.repeat(64);
  assert.throws(()=>verifyRetainedExecutorSource({bundle:changed,toolingRoot,executorFiles}),
    /RETAINED_ROW_INVALID/);
});

function shapeNumericPredecessor(f) {
  // The predecessor created by the older test fixture predates numeric fences.
  // Give this isolated fixture an explicit generation zero, then reseal every
  // copied reference before the successor handoff begins.
  const oldLeasePath=at(f.root,'.local/ro-stack/production-deployment-lease/lease.json');
  const oldJournalPath=at(f.oldTx,'journal.json');
  const oldLease=read(oldLeasePath),oldJournal=read(oldJournalPath);
  oldLease.fencing_generation=0;oldJournal.lease=oldLease;
  json(f.root,'.local/ro-stack/production-deployment-lease/lease.json',oldLease);
  json(f.oldTx,'journal.json',oldJournal);
  const oldJournalRef=reference(f.root,oldJournalPath),oldLeaseRef=reference(f.root,oldLeasePath);
  const predecessor=f.successorBundle.predecessor;
  for(const [key,source] of [['journal',oldJournalPath],['lease',oldLeasePath]]) {
    fs.copyFileSync(source,at(f.successorRoot,predecessor[key].path));
    predecessor[key].sha256=hash(source);
  }
  const historyRow=predecessor.history.find(r=>r.original_path===oldJournalRef.path);
  assert.ok(historyRow);fs.copyFileSync(oldJournalPath,at(f.successorRoot,historyRow.path));
  historyRow.sha256=oldJournalRef.sha256;
  f.successorBundle.rollback.previous_receipt=oldJournalRef;
  const preflightPath=at(f.successorRoot,'preflight.json'),preflight=read(preflightPath);
  preflight.predecessor.journal=oldJournalRef;
  preflight.predecessor.lease=oldLeaseRef;
  preflight.predecessor.history.find(r=>r.path===oldJournalRef.path).sha256=oldJournalRef.sha256;
  preflight.rollback_plan=f.successorBundle.rollback;
  json(f.successorRoot,'preflight.json',preflight);
  f.successorBundle.preflight.sha256=hash(preflightPath);
  KRM.rollover.predecessor.journal_sha256=oldJournalRef.sha256;
  f.reseal();
  const preload=at(f.base,'isolated-rollover-gate-preload.mjs');
  if(fs.existsSync(preload)) {
    const before=fs.readFileSync(preload,'utf8');
    const after=before.replace(/KRM\.rollover=.*;/,
      'KRM.rollover='+JSON.stringify(KRM.rollover)+';');
    assert.notEqual(after,before);
    fs.writeFileSync(preload,after);
  }
}

async function failedRolloverWeb(t) {
  const f=await rolloverFixture();
  t.after(()=>{f.restoreSpec();fs.rmSync(f.base,{recursive:true,force:true});});
  shapeNumericPredecessor(f);
  const originalFactory=f.opts.adapterFactory;
  let webRecoveries=0;
  f.opts.adapterFactory=ctx=>{
    const adapter=originalFactory(ctx),originalPayload=adapter.applyPayload;
    const originalNative=adapter.applyNative;
    adapter.applyNative=async()=>({...await originalNative(),transaction_id:ctx.transactionId,
      lease_id:ctx.lease.lease_id});
    adapter.applyPayload=async phase=>{
      if(phase!=='web')return originalPayload(phase);
      ctx.assertOwned();
      const rows=ctx.bundle.files.filter(r=>r.source_class!=='PRIVATE_ASSET_RELEASE' &&
        !ctx.bundle.config.some(c=>c.path.toLowerCase()===r.path.toLowerCase()));
      const relative=path.relative(ctx.root,ctx.txRoot).replaceAll('\\','/');
      const files=rows.map(r=>{
        const backup_path=r.preimage_sha256===null?null:`${relative}/payload/web/backup/${r.path}`;
        if(backup_path)put(ctx.root,backup_path,fs.readFileSync(at(ctx.root,r.path)));
        return {path:r.path,sha256:r.sha256,preimage_sha256:r.preimage_sha256,backup_path};
      });
      const header={schema_version:'krm-payload-receipt-v1',transaction_id:ctx.transactionId,
        lease_id:ctx.lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,
        fencing_generation:ctx.lease.fencing_generation,
        config_identity_sha256:ctx.bundle.config_identity_sha256,
        manifest_sha256:ctx.bundle.manifest.sha256,phase:'web',predeploy_baseline:ctx.baseline.current_deploy_id,
        test_mode:true,runtime_before:await adapter.snapshot(),files};
      json(ctx.root,`${relative}/payload/web/deploy-intent.json`,{...header,result:'INTENT'});
      const changed=rows[0];
      fs.copyFileSync(at(ctx.bundleRoot,changed.source),at(ctx.root,changed.path));
      fs.copyFileSync(at(ctx.root,files[0].backup_path),at(ctx.root,changed.path));
      f.runtime.dashboard_pid++;
      json(ctx.root,`${relative}/payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json`,
        {...header,result:'FAILED',failure_phase:'FILE_REPLACEMENT',error:'ISOLATED_WEB_FAILURE',
          automatic_rollback_attempted:true,automatic_rollback_result:'PREIMAGE_RESTORED',
          files_mutated:[changed.path],files_restored:[changed.path],
          runtime_after:await adapter.snapshot(),recovery_required:true});
      throw Error('ISOLATED_WEB_FAILURE');
    };
    adapter.applyWebRecovery=async()=>{
      ctx.assertOwned();webRecoveries++;
      const rows=ctx.bundle.files.filter(r=>r.source_class!=='PRIVATE_ASSET_RELEASE' &&
        !ctx.bundle.config.some(c=>c.path.toLowerCase()===r.path.toLowerCase()));
      const relative=path.relative(ctx.root,ctx.txRoot).replaceAll('\\','/');
      const files=rows.map(r=>{
        const backup_path=r.preimage_sha256===null?null:
          `${relative}/${WEB_RECOVERY_DIR}/payload/web/backup/${r.path}`;
        if(backup_path)put(ctx.root,backup_path,fs.readFileSync(at(ctx.root,r.path)));
        fs.copyFileSync(at(ctx.bundleRoot,r.source),at(ctx.root,r.path));
        return {path:r.path,sha256:r.sha256,preimage_sha256:r.preimage_sha256,backup_path};
      });
      f.runtime.dashboard_pid++;
      json(ctx.root,`${relative}/${WEB_RECOVERY_DIR}/payload/web/deploy-receipt.json`,
        {schema_version:'krm-payload-receipt-v1',phase:'web',result:'COMPLETE',
          transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,owner_task_id:KRM.owner,
          bundle_sha256:ctx.bundleHash,fencing_generation:ctx.lease.fencing_generation,
          config_identity_sha256:ctx.bundle.config_identity_sha256,files,
          runtime_after:await adapter.snapshot()});
    };
    return adapter;
  };
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/ISOLATED_WEB_FAILURE/);
  const tx=at(f.root,`.local/ro-stack/krm-transactions/${f.opts.transactionId}`);
  const journal=read(at(tx,'journal.json'));
  assert.equal(journal.status,'READY');assert.equal(journal.revision,8);
  assert.deepEqual(Object.keys(journal.stages),['sql-0','sql-1','sql-2','sql-3','config','native','assets']);
  assert.equal(fs.existsSync(at(tx,'stages/web.json')),false);
  const priorRefs=structuredClone(journal.stages),priorCalls=structuredClone(f.calls);
  const topFailures=fs.readdirSync(at(tx,'failures')).filter(name=>name.endsWith('.json'))
    .map(name=>reference(f.root,at(tx,`failures/${name}`)));
  const originalHashes=['stages/web.intent.json','payload/web/deploy-intent.json',
    'payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json']
    .map(name=>hash(at(tx,name)));
  const admit=()=>admitWebRecovery({root:f.root,transactionId:f.opts.transactionId,testMode:true,
    adapterFactory:f.opts.adapterFactory});
  const saveAdmission=admission=>{
    const file=json(f.base,'web-admission.json',admission);
    return {admissionFile:file,admissionSha256:hash(file)};
  };
  return {f,tx,priorRefs,priorCalls,originalHashes,topFailures,admit,saveAdmission,
    get webRecoveries(){return webRecoveries;}};
}

function assertOriginals(x) {
  const journal=read(at(x.tx,'journal.json'));
  for(const [stage,ref] of Object.entries(x.priorRefs))assert.deepEqual(journal.stages[stage],ref);
  assert.deepEqual(x.f.calls,x.priorCalls);
  assert.deepEqual(['stages/web.intent.json','payload/web/deploy-intent.json',
    'payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json']
    .map(name=>hash(at(x.tx,name))),x.originalHashes);
  for(const ref of x.topFailures)assert.equal(hash(at(x.f.root,ref.path)),ref.sha256);
}

test('real isolated rollover stops at restored Web and admission is read only',async t=>{
  const x=await failedRolloverWeb(t),admission=await x.admit();
  assert.equal(admission.eligible,true);
  assert.equal(admission.production_mutated,false);
  assert.deepEqual(read(at(x.tx,'journal.json')).stages,x.priorRefs);
  assert.deepEqual(x.f.calls,x.priorCalls);
  assert.equal(x.webRecoveries,0);
  assert.deepEqual(['stages/web.intent.json','payload/web/deploy-intent.json',
    'payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json']
    .map(name=>hash(at(x.tx,name))),x.originalHashes);
  assertOriginals(x);
});

test('admission seals payload failure and original top-level executor failures',async t=>{
  const x=await failedRolloverWeb(t),admission=await x.admit();
  assert.ok(x.topFailures.length>0);
  const originals=admission.history.originals;
  const payloadFailure=reference(x.f.root,
    at(x.tx,'payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json'));
  assert.deepEqual(originals.find(r=>r.path===payloadFailure.path),payloadFailure);
  for(const expected of x.topFailures)
    assert.deepEqual(originals.find(r=>r.path===expected.path),expected);
  const top=at(x.f.root,x.topFailures[0].path),failure=read(top);
  failure.lease_id='foreign';
  fs.writeFileSync(top,JSON.stringify(failure));
  await assert.rejects(x.admit(),/TOP_FAILURE_IDENTITY_CHANGED/);
});

test('recover-web applies one Web stage, preserves seven receipts and duplicate is safe',async t=>{
  const x=await failedRolloverWeb(t),admission=await x.admit();
  const args=x.saveAdmission(admission);
  const result=await executeKrm({...x.f.opts,action:'recover-web',...args});
  assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(result.prior_stages_replayed,false);
  assert.equal(x.webRecoveries,1);
  const j=read(at(x.tx,'journal.json'));
  assert.equal(j.status,'APPLIED');
  assert.equal(j.revision,10);
  assert.equal(j.stages.web.path,`.local/ro-stack/krm-transactions/${x.f.opts.transactionId}/stages/web.json`);
  const web=read(at(x.tx,'stages/web.json'));
  assert.match(web.actual.receipt.path,/web-recovery\/attempt-1\/payload\/web\/deploy-receipt\.json$/);
  assertOriginals(x);
  const again=await executeKrm({...x.f.opts,action:'recover-web'});
  assert.equal(again.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(x.webRecoveries,1);
  assertOriginals(x);
});

test('crash after durable Web child reconciles without another child mutation',async t=>{
  const x=await failedRolloverWeb(t),args=x.saveAdmission(await x.admit());
  await assert.rejects(executeKrm({...x.f.opts,action:'recover-web',...args,
    afterDurable:async point=>{if(point==='web-recovery:child')throw Error('ISOLATED_AFTER_CHILD');}}),
    /ISOLATED_AFTER_CHILD/);
  assert.equal(x.webRecoveries,1);
  assert.equal(fs.existsSync(at(x.tx,'stages/web.json')),false);
  assert.equal(fs.existsSync(at(x.tx,`${WEB_RECOVERY_DIR}/payload/web/deploy-receipt.json`)),true);
  const result=await executeKrm({...x.f.opts,action:'resume'});
  assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(x.webRecoveries,1);
  assertOriginals(x);
});

test('durable attempt before child blocks repeated Web mutation',async t=>{
  const x=await failedRolloverWeb(t),args=x.saveAdmission(await x.admit());
  await assert.rejects(executeKrm({...x.f.opts,action:'recover-web',...args,
    afterDurable:async point=>{if(point==='web-recovery:intent')throw Error('ISOLATED_BEFORE_CHILD');}}),
    /ISOLATED_BEFORE_CHILD/);
  assert.equal(x.webRecoveries,0);
  assert.equal(fs.existsSync(at(x.tx,`${WEB_RECOVERY_DIR}/attempt.json`)),true);
  assert.equal(fs.existsSync(at(x.tx,`${WEB_RECOVERY_DIR}/payload/web/deploy-receipt.json`)),false);
  await assert.rejects(executeKrm({...x.f.opts,action:'recover-web'}),/ATTEMPT_USED_NO_RETRY/);
  assert.equal(x.webRecoveries,0);
  assertOriginals(x);
});

test('invalid history and stale admission fail before the Web attempt',async t=>{
  const x=await failedRolloverWeb(t),admission=await x.admit();
  const invalid=structuredClone(admission);
  invalid.history.original_failure.sha256='0'.repeat(64);
  const args=x.saveAdmission(invalid);
  await assert.rejects(executeKrm({...x.f.opts,action:'recover-web',...args}),/ADMISSION_STALE/);
  assert.equal(fs.existsSync(at(x.tx,`${WEB_RECOVERY_DIR}/attempt.json`)),false);
  assert.equal(x.webRecoveries,0);
  const originalFailure=at(x.tx,'payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json');
  const failure=read(originalFailure);failure.lease_id='foreign';
  json(x.tx,'payload/web/failure-f22e1ec11e5c45d38bcda269c68e5966.json',failure);
  await assert.rejects(x.admit(),/FAILURE_IDENTITY_CHANGED/);
  assert.equal(x.webRecoveries,0);
});

test('realPayload TestMode recover-web reaches canonical PowerShell gate and new attempt path',async t=>{
  const f=await rolloverFixture({realPayload:true});
  t.after(()=>{f.restoreSpec();fs.rmSync(f.base,{recursive:true,force:true});});
  shapeNumericPredecessor(f);
  const factory=f.opts.adapterFactory;
  f.opts.adapterFactory=ctx=>{
    const a=factory(ctx),native=a.applyNative;
    assert.equal(a.applyPayload,undefined);
    assert.equal(a.applyWebRecovery,undefined);
    a.applyNative=async()=>{
      const result=await native();
      f.runtime.pids={login:11,char:12,map:13};
      result.runtime_after.pids={...f.runtime.pids};
      return {...result,transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id};
    };
    return a;
  };
  const deploy=fileURLToPath(new URL('../deploy-dashboard-manifest.ps1',import.meta.url));
  const env={...process.env};delete env.PSModulePath;
  await assert.rejects(executeKrm({...f.opts,action:'rollover',afterDurable:async point=>{
    if(point!=='intent:web')return;
    executorGate({root:f.root,transactionId:f.opts.transactionId,owner:f.opts.owner,
      phase:'web',testMode:true});
    const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',deploy,'-Deploy','-TestMode',
      '-ProductionRoot',f.root,'-OwnerTaskId',f.opts.owner,'-KrmTransaction',f.opts.transactionId,
      '-KrmPhase','web','-SimulateFailureAfter','1'],
      {encoding:'utf8',windowsHide:true,env,timeout:120000});
    assert.ifError(r.error);
    assert.equal(r.status,1,r.stdout+'\n'+r.stderr);
    const result=JSON.parse(r.stdout);
    assert.equal(result.rollback,'PREIMAGE_RESTORED',r.stdout+'\n'+r.stderr);
    assert.equal(read(result.failure_receipt).automatic_rollback_result,'PREIMAGE_RESTORED');
    throw Error('ISOLATED_REAL_WEB_FAILURE');
  }}),/ISOLATED_REAL_WEB_FAILURE/);
  const tx=at(f.root,`.local/ro-stack/krm-transactions/${f.opts.transactionId}`);
  const originalDir=at(tx,'payload/web');
  const failureNames=fs.readdirSync(originalDir).filter(name=>/^failure-.*\.json$/.test(name));
  assert.equal(failureNames.length,1);
  const fixedName='failure-f22e1ec11e5c45d38bcda269c68e5966.json';
  fs.renameSync(at(originalDir,failureNames[0]),at(originalDir,fixedName));
  const j=read(at(tx,'journal.json'));
  assert.equal(j.status,'READY');assert.equal(j.revision,8);
  const oldStages=structuredClone(j.stages),oldCalls=structuredClone(f.calls);
  const originals=['stages/web.intent.json','payload/web/deploy-intent.json',`payload/web/${fixedName}`]
    .map(name=>({name,sha256:hash(at(tx,name))}));
  const admission=await admitWebRecovery({root:f.root,transactionId:f.opts.transactionId,
    testMode:true,adapterFactory:f.opts.adapterFactory});
  assert.equal(admission.eligible,true);assert.equal(admission.build_receipt_reused,true);
  const admissionFile=json(f.base,'real-web-admission.json',admission);
  const result=await executeKrm({...f.opts,action:'recover-web',admissionFile,
    admissionSha256:hash(admissionFile)});
  assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(result.prior_stages_replayed,false);
  assert.deepEqual(f.calls,oldCalls);
  const after=read(at(tx,'journal.json'));
  for(const [stage,ref] of Object.entries(oldStages))assert.deepEqual(after.stages[stage],ref);
  for(const item of originals)assert.equal(hash(at(tx,item.name)),item.sha256);
  const runRoot=at(tx,`${WEB_RECOVERY_DIR}/payload/web`);
  assert.equal(read(at(runRoot,'deploy-intent.json')).result,'INTENT');
  const receipt=read(at(runRoot,'deploy-receipt.json'));
  assert.equal(receipt.result,'COMPLETE');assert.equal(receipt.phase,'web');
  assert.equal(receipt.transaction_id,f.opts.transactionId);
  assert.equal(receipt.fencing_generation,after.lease.fencing_generation);
  assert.equal(receipt.files.length,1);
  assert.match(receipt.files[0].backup_path,/web-recovery\/attempt-1\/payload\/web\/backup\//);
  assert.equal(hash(at(f.root,receipt.files[0].path)),receipt.files[0].sha256);
  assert.match(read(at(tx,'stages/web.json')).actual.receipt.path,
    /web-recovery\/attempt-1\/payload\/web\/deploy-receipt\.json$/);
  assert.equal(fs.existsSync(at(runRoot,'executor.stdout.log')),true);
  assert.equal(fs.existsSync(at(runRoot,'executor.stderr.log')),true);
  assert.equal(fs.existsSync(at(originalDir,'deploy-receipt.json')),false);
});
