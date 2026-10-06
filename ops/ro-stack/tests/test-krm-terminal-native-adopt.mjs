import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { precheckKrmRelease } from '../krm-release-precheck.mjs';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { KRM,krmDigest,krmSqlSourceSha,krmServiceHistoryIndex,krmServiceHistorySpec,krmAdditiveSqlRetention } from '../krm-release-identity.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import { at,read,hash,atomic,reference,identities,STATE,verifyKrmFinalReceipt,predecessorNativeRecovery } from '../krm-executor-contract.mjs';
import { inspectAppliedRolloverHistory } from '../krm-rollover-admission.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';

const names=['login','char','map'];
const run=(f,action,more={})=>executeKrm({...f.opts,action,...more});


const adoptedSha='0695955e2f1f532ab45dbf4f153fdebea13e436f';
const serviceRow=()=>({path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()});
async function prepared(t) {
  const saved=structuredClone(KRM);KRM.native.accepted_source_sha=adoptedSha;
  t.after(()=>{for(const k of Object.keys(KRM))delete KRM[k];Object.assign(KRM,saved);});
  const f=await rolloverFixture({terminal:true});
  t.after(()=>{try{f.restoreSpec();}finally{
    assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));assert.match(path.basename(f.base),/^krm-executor-/);
    fs.rmSync(f.base,{recursive:true});
  }});
  delete KRM.rollover.native_mode;
  await run(f,'rollover');
  f.runtime.processes=Object.fromEntries(names.map(n=>[n,{pid:f.runtime.pids[n],executable_path:path.join(f.root,'.local/ro-stack/rathena',n+'-server.exe'),started_at:'2026-10-06T00:00:00.000Z'}]));
  f.runtime.native_port_owners=Object.fromEntries(names.map(n=>[n,[f.runtime.pids[n]]]));
  assert.equal((await run(f,'finalize',f.acceptance())).result,'FINALIZED');
  return f;
}
function successor(f) {
  const oldId=f.opts.transactionId,oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+oldId);
  const oldJournal=read(at(oldTx,'journal.json')),oldBundle=read(at(oldTx,'bundle/bundle.json'));
  assert.equal(oldJournal.status,'FINALIZED');
  const dir=at(f.base,'native-adoption');fs.cpSync(at(oldTx,'bundle'),dir,{recursive:true});
  const b=structuredClone(oldBundle),lease=oldJournal.lease;
  const original={journal:reference(f.root,at(oldTx,'journal.json')),
    lease:null,pending:null,
    state:reference(f.root,at(f.root,STATE))};
  const history=[reference(f.root,at(oldTx,'bundle/bundle.json')),
    ...inspectAppliedRolloverHistory(f.root,oldBundle,oldJournal,lease,
      f.opts.bundleSha256,oldId,{testMode:true})];
  const seal=r=>{const dest='predecessor-evidence/'+r.path,target=at(dir,dest);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(at(f.root,r.path),target);
    return {path:dest,sha256:r.sha256,original_path:r.path};};
  const terminal=Object.fromEntries(['final_receipt','closed','lease_released'].map((k,i)=>[k,reference(f.root,at(oldTx,['final-receipt.json','closed.json','lease-released.json'][i]))]));
  const p={terminal:Object.fromEntries(Object.entries(terminal).map(([k,v])=>[k,seal(v)])),transaction_id:oldId,bundle_sha256:f.opts.bundleSha256,
    ...Object.fromEntries(Object.entries(original).map(([k,v])=>[k,v?seal(v):null])),history:history.map(seal)};
  b.predecessor=p;b.sql_adoption_count=oldBundle.sql.length;
  KRM.rollover.native_mode='ADOPT';const row=serviceRow();KRM.sql.push(row);f.calls.sql.push(0);f.sqlState.push('BEFORE');
  const source='sql/4.sql';fs.writeFileSync(at(dir,source),"-- G108 service admission: apply before promoting the Native index hint.\n-- MariaDB/InnoDB only. NOCOPY refuses clustered-table rebuild; LOCK=NONE\n-- permits concurrent DML. NOWAIT fails on metadata-lock contention.\n-- No IF NOT EXISTS: a conflicting same-name index must fail for inspection.\n-- On Native rollback retain this additive index; the old pending index remains.\nALTER TABLE `persistent_agent_command` NOWAIT\n  ADD INDEX `ix_agent_command_service_history`\n    (`char_id`, `action`, `command_status`, `accepted_at`, `requested_at`),\n  ALGORITHM=NOCOPY, LOCK=NONE;\n");b.sql.push({path:row.path,source,sha256:hash(at(dir,source))});
  b.rollback.additive_sql_retention=krmAdditiveSqlRetention();b.config_mode='ADOPT';b.native_mode='ADOPT';
  for(const r of b.native)r.preimage_sha256=r.sha256;
  b.config_identity_sha256=krmDigest(JSON.stringify(b.config));
  for(const r of b.files)r.preimage_sha256=hash(at(f.root,r.path));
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
  const proof={eligible:true,...identities(),entry:'GOVERNED_PREDECESSOR_ROLLOVER',predecessor:{...original,history,terminal},
    native_adoption:{pass:true},admission_manifest_sha256:b.manifest.sha256,rollback_plan:b.rollback};
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  atomic(at(dir,'bundle.json'),b);
  KRM.rollover={...KRM.rollover,native_mode:'ADOPT',config:{...KRM.rollover.config,mode:'ADOPT',
      preimage_sha256:b.config[0].sha256,sha256:b.config[0].sha256,
      launcher_sha256:b.config[1].sha256},
    predecessor:{...KRM.rollover.predecessor,transaction_id:oldId,bundle_sha256:p.bundle_sha256,
      terminal:'FINALIZED',final_receipt_sha256:terminal.final_receipt.sha256,journal_sha256:original.journal.sha256,lease_id:lease.lease_id,release:oldBundle.release}};
  Object.assign(f.opts,{transactionId:'isolated-native-adoption',bundleFile:at(dir,'bundle.json'),
    bundleSha256:hash(at(dir,'bundle.json'))});
  return {dir,b,oldTx,save:()=>{atomic(at(dir,'bundle.json'),b);f.opts.bundleSha256=hash(at(dir,'bundle.json'));}};
}


test('terminal native ADOPT applies additive SQL4 without native restart and finalizes',async t=>{
  const f=await prepared(t),x=successor(f),before=structuredClone(f.runtime),calls={...f.calls};
  assert.equal((await run(f,'rollover')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(f.calls.sql[4],1);
  assert.equal(f.calls.native,calls.native);assert.equal(f.calls.stop,calls.stop);assert.equal(f.calls.start,calls.start);
  assert.deepEqual(f.runtime.pids,before.pids);assert.deepEqual(f.runtime.processes,before.processes);assert.equal(f.runtime.pass,true);
  assert.equal((await run(f,'finalize',f.acceptance())).result,'FINALIZED');
  const final=read(at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId+'/final-receipt.json'));
  assert.equal(verifyKrmFinalReceipt(final,f.root),true);
  assert.equal((await run(f,'finalize')).result,'ALREADY_FINALIZED');
});
for(const [name,mutate,error] of [
  ['native row', (f,x)=>{x.b.native[0].sha256='1'.repeat(64);x.save();},/HASH|NATIVE.*CHANGED/],
  ['live exe', f=>fs.appendFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'drift'),/FILE_STATE_CHANGED|NATIVE_BYTES_CHANGED/],
  ['state predecessor',f=>{const s=read(at(f.root,STATE));s.current_deploy_id='not-finalized';atomic(at(f.root,STATE),s);},/STATE|HANDOFF|PREDECESSOR/],
  ['live owner',f=>{f.runtime.native_port_owners.map=[999];},/PROCESS_OR_PORT_INVALID/],
])test('terminal ADOPT rejects '+name+' before lease',async t=>{
  const f=await prepared(t),x=successor(f),before={...f.calls};mutate(f,x);
  await assert.rejects(run(f,'rollover'),error);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal(f.calls.native,before.native);assert.equal(f.calls.stop,before.stop);assert.equal(f.calls.start,before.start);
});
test('SQL4 permits only exact adopted 0695 or original bfd4 identity and exact schema/blob',()=>{
  const c=structuredClone(KRM);c.sql=c.sql.slice(0,4);c.sql.push(serviceRow());c.native.accepted_source_sha=adoptedSha;c.rollover.native_mode='ADOPT';
  assert.deepEqual(krmServiceHistoryIndex(c),krmServiceHistorySpec());
  c.rollover.native_mode='APPLY';assert.throws(()=>krmServiceHistoryIndex(c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
  c.rollover.native_mode='ADOPT';c.native.accepted_source_sha='1'.repeat(40);assert.throws(()=>krmServiceHistoryIndex(c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
  c.native.accepted_source_sha='bfd4c1a161617e0f55f099e354928cd945bfd74a';c.rollover.native_mode='APPLY';assert.deepEqual(krmServiceHistoryIndex(c),krmServiceHistorySpec());
  c.native.accepted_source_sha=adoptedSha;c.rollover.native_mode='ADOPT';c.sql[4].git_blob_sha256='1'.repeat(64);assert.throws(()=>krmServiceHistoryIndex(c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
  c.sql[4]=serviceRow();c.sql[4].schema_contract.added_index.columns.reverse();assert.throws(()=>krmServiceHistoryIndex(c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
});

for(const [name,key,mutate,error] of [
  ['journal not FINALIZED','journal',j=>{j.status='APPLIED';},/KRM_TERMINAL_PREDECESSOR_INVALID/],
  ['state binary mismatch','state',s=>{s.native_binaries[0].sha256='1'.repeat(64);},/KRM_TERMINAL_NATIVE_ADOPTION_CHANGED/],
  ['state not closed','state',s=>{s.production_drift='OPEN';},/KRM_TERMINAL_NATIVE_ADOPTION_CHANGED/],
])test('sealed terminal adoption rejects '+name,async t=>{
  const f=await prepared(t),x=successor(f),ref=x.b.predecessor[key],file=at(x.dir,ref.path),v=read(file);
  mutate(v);atomic(file,v);ref.sha256=hash(file);
  assert.throws(()=>predecessorNativeRecovery(x.b,x.dir),error);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
for(const name of ['final_receipt','closed','lease_released'])test('terminal adoption verifies '+name+' bytes',async t=>{
  const f=await prepared(t),x=successor(f),ref=x.b.predecessor.terminal[name];fs.appendFileSync(at(x.dir,ref.path),' ');
  assert.throws(()=>predecessorNativeRecovery(x.b,x.dir),/KRM_EVIDENCE_HASH_CHANGED/);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});

test('terminal native precheck consumes finalized refs without operational recovery',async t=>{
  const f=await prepared(t),x=successor(f),proof=read(at(x.dir,'preflight.json')),old=read(at(x.oldTx,'bundle/bundle.json'));
  const manifest=read(at(x.dir,'manifest.json'));manifest.candidate_root=x.dir;atomic(at(x.dir,'manifest.json'),manifest);
  const config=KRM.rollover.config;config.source_sha256=config.sha256;
  const configSource=at(x.dir,config.path);fs.mkdirSync(path.dirname(configSource),{recursive:true});fs.copyFileSync(at(f.root,config.path),configSource);
  const baseline={bundle:old,predecessor:{...proof.predecessor,transaction_id:x.b.predecessor.transaction_id,bundle_sha256:x.b.predecessor.bundle_sha256},state:read(at(f.root,STATE)),stateHash:hash(at(f.root,STATE))};
  const adapters={baseline:()=>baseline,web:()=>({PRESTAGE_COMPLETE:true}),build:()=>({}),nativeSource:()=>({}),tooling:()=>({}),capabilities:()=>({pass:true}),sql:()=>({pass:true}),runtime:()=>structuredClone(f.runtime)};
  const result=await precheckKrmRelease({manifestPath:at(x.dir,'manifest.json'),productionRoot:f.root,nativeRoot:f.base,owner:KRM.owner,rollover:true,testMode:true,testAdapters:adapters});
  assert.equal(result.native_adoption?.pass,true,JSON.stringify(result.errors));
  assert.deepEqual(result.native_adoption.generation,proof.predecessor.terminal.final_receipt);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});

test('SQL source uses the accepted repair only for the exact index on adopted Native',()=>{
  const c=structuredClone(KRM);c.sql=c.sql.slice(0,4);c.sql.push(serviceRow());
  c.native.accepted_source_sha=adoptedSha;c.rollover.native_mode='ADOPT';
  assert.equal(krmSqlSourceSha(c.sql[4],c),'bfd4c1a161617e0f55f099e354928cd945bfd74a');
  for(const row of c.sql.slice(0,4))assert.equal(krmSqlSourceSha(row,c),adoptedSha);
  c.rollover.native_mode='APPLY';assert.throws(()=>krmSqlSourceSha(c.sql[4],c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
  c.native.accepted_source_sha='bfd4c1a161617e0f55f099e354928cd945bfd74a';
  assert.equal(krmSqlSourceSha(c.sql[4],c),c.native.accepted_source_sha);
  assert.throws(()=>krmSqlSourceSha({...c.sql[4],git_blob_sha256:'0'.repeat(64)},c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
  c.sql[4].schema_contract.added_index.columns.reverse();
  assert.throws(()=>krmSqlSourceSha(c.sql[4],c),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
});
