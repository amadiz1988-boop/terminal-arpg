import nodeTest from 'node:test';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {fixture} from './krm-release-data-fixture.mjs';
import {webFixture} from './krm-web-only-fixture.mjs';
import {G95} from '../krm-web-only-admission.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {G114_F34_RECOVERY,G114_F34_ACTIONS,validateG114F34RecoveryAuthority,G106_RECOVERY,G106_SERVICE,G106_SERVICE_RECONCILIATION,G106_ROLLBACK_CONTINUATION} from '../krm-v2-authority.mjs';
import {loadRelease} from '../krm-v2-authority.mjs';
import vm from 'node:vm';
import {manifestDigest} from '../web-complete-manifest.mjs';
import {sealReleaseData,dataHash} from '../krm-release-data.mjs';
import {closeG95FailedTransaction} from '../krm-g95-failed-closure.mjs';
import {executeG95,g95PayloadGate,g106RollbackEvidence} from '../krm-web-only-executor.mjs';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {postapplyPins,precheckPostapplyClosure,closePostapply,verifyPostapplyTerminal,readMetadata,diffPostapplyProof,postapplyProofSemanticEqual} from '../krm-g95-postapply-closure.mjs';
import {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket} from '../krm-g95-failed-closure.mjs';
import {STATE,at,hash,read,reference,verifyReference,assertCompositeState} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';
const test=(...args)=>path.resolve(process.argv[1]||'')===fileURLToPath(import.meta.url)?nodeTest(...args):undefined;
const semanticSample=()=>({transaction_id:'tx',owner_task_id:'owner',lease_id:'lease',fencing_generation:15,
  product_predecessor:'product',plan:{path:'plan',sha256:'hash'},rollback_receipt:{path:'rollback',sha256:'hash'},
  tooling:{sha:'tool',publication:{sha256:'pub'}},health:{native:{map:{pid:11,started_at:'fixed'}},
  sql:[{state:'AFTER',evidence:{path:'sql-a',sha256:'hash-a',table:'a',reasons:[],information_schema:[{name:'column-a',ordinal:1}],measured_at:'2026-10-01T00:00:00.000Z'}},
       {state:'AFTER',evidence:{path:'sql-b',sha256:'hash-b',table:'b',reasons:[],information_schema:[],measured_at:'2026-10-01T00:00:00.000Z'}}]}});
test('structured diff lists every typed path deterministically without erasing raw observations',()=>{
  const a=semanticSample(),b=structuredClone(a);b.health.sql[0].evidence.measured_at='2026-10-01T00:00:01.000Z';b.health.sql[1].evidence.table='foreign';b.owner_task_id='foreign';
  const rows=diffPostapplyProof(a,b);
  assert.deepEqual(rows.map(r=>r.PATH),['health.sql[0].evidence.measured_at','health.sql[1].evidence.table','owner_task_id']);
  assert.equal(rows[0].CLASSIFICATION,'VOLATILE_OBSERVATION');assert.equal(rows[1].CLASSIFICATION,'EXACT_REQUIRED');
  assert.deepEqual(rows[0].VALUE_TYPE,{old:'string',new:'string'});assert.equal(rows[0].OLD_VALUE,a.health.sql[0].evidence.measured_at);assert.equal(rows[0].NEW_VALUE,b.health.sql[0].evidence.measured_at);
  assert.deepEqual(diffPostapplyProof(a,b),rows);assert.equal(postapplyProofSemanticEqual(a,b),false);
});
test('only exact SQL observation timestamps differ: old comparator rejects, bounded comparator accepts',()=>{
  const a=semanticSample(),b=structuredClone(a);for(const r of b.health.sql)r.evidence.measured_at='2026-10-01T00:00:01.000Z';
  assert.notEqual(JSON.stringify(a),JSON.stringify(b));assert.equal(postapplyProofSemanticEqual(a,b),true);assert.equal(diffPostapplyProof(a,b).length,2);
});
for(const [name,mutate]of [
 ['SQL state',p=>p.health.sql[0].state='BEFORE'],
 ['schema row',p=>p.health.sql[0].evidence.information_schema[0].name='other'],
 ['schema row order',p=>p.health.sql[0].evidence.information_schema.reverse().push({name:'extra'})],
 ['reasons',p=>p.health.sql[0].evidence.reasons.push('drift')],
 ['SQL path',p=>p.health.sql[0].evidence.path='other'],
 ['SQL hash',p=>p.health.sql[0].evidence.sha256='other'],
 ['SQL table',p=>p.health.sql[0].evidence.table='other'],
 ['SQL index order',p=>p.health.sql.reverse()],
 ['SQL row deletion',p=>p.health.sql.pop()],
 ['SQL row addition',p=>p.health.sql.push(structuredClone(p.health.sql[0]))],
 ['native',p=>p.health.native.map.pid++],
 ['native timestamp',p=>p.health.native.map.started_at='changed'],
 ['product',p=>p.product_predecessor='other'],
 ['receipt',p=>p.rollback_receipt.sha256='other'],
 ['owner',p=>p.owner_task_id='other'],['lease',p=>p.lease_id='other'],['fence',p=>p.fencing_generation++],
 ['transaction',p=>p.transaction_id='other'],['plan',p=>p.plan.path='other'],['tooling',p=>p.tooling.sha='other'],
 ['publication',p=>p.tooling.publication.sha256='other'],
 ['unknown timestamp',p=>p.measured_at='new'],
 ['nested timestamp',p=>p.health.sql[0].evidence.information_schema[0].measured_at='new'],
 ['lookalike dot key',p=>p['health.sql[0].evidence.measured_at']='new'],
 ['missing allowed timestamp',p=>delete p.health.sql[0].evidence.measured_at],
 ['type changed timestamp',p=>p.health.sql[0].evidence.measured_at=null]
 ,['invalid timestamp',p=>p.health.sql[0].evidence.measured_at='invalid']
 ,['prototype-named extra field',p=>p.toString='unexpected']
])test('semantic rejects '+name,()=>{const a=semanticSample(),b=structuredClone(a);mutate(b);assert.equal(postapplyProofSemanticEqual(a,b),false);assert.ok(diffPostapplyProof(a,b).some(r=>r.CLASSIFICATION==='EXACT_REQUIRED'));});
const comparisonDirs=f=>fs.readdirSync(f.stage).filter(n=>n.startsWith('postapply-comparison-')).map(n=>at(f.stage,n));
function tickingSql(f){let tick=Date.now();f.closeArgs.adapter.sql=async()=>f.classifications.map(r=>({...structuredClone(r),evidence:{...structuredClone(r.evidence),measured_at:new Date(++tick).toISOString()}}));}
test('precheck then real delay and fresh timestamp passes close with both exact raw proofs retained',async t=>{
  const f=await setup(t);tickingSql(f);const proof=await precheckPostapplyClosure(f.closeArgs);
  const raw=Buffer.from(JSON.stringify(proof,null,4)+'\r\n');fs.writeFileSync(f.closeArgs.proofFile,raw);f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);
  await new Promise(r=>setTimeout(r,15));await f.close();
  const dir=comparisonDirs(f)[0],record=read(at(dir,'comparison.json')),receipt=read(at(f.tx,'failed-closure/receipt.json'));
  assert.deepEqual(fs.readFileSync(at(dir,'approved.json')),raw);assert.equal(hash(at(dir,'approved.json')).toLowerCase(),record.approved.sha256);
  assert.equal(hash(at(dir,'fresh.json')).toLowerCase(),record.fresh.sha256);assert.notEqual(record.approved.sha256,record.fresh.sha256);
  assert.deepEqual(Buffer.from(receipt.proof_comparison.approved.raw_base64,'base64'),raw);
  assert.deepEqual(Buffer.from(receipt.proof_comparison.fresh.raw_base64,'base64'),fs.readFileSync(at(dir,'fresh.json')));
  assert.equal(record.differences.length,f.classifications.length);assert.ok(record.differences.every(r=>r.CLASSIFICATION==='VOLATILE_OBSERVATION'));
  if(process.env.G95_POSTAPPLY_TEST_EVIDENCE_DIR){
    const out=process.env.G95_POSTAPPLY_TEST_EVIDENCE_DIR;fs.mkdirSync(out,{recursive:true});
    for(const n of ['approved.json','fresh.json','comparison.json'])fs.copyFileSync(at(dir,n),at(out,n));
    fs.writeFileSync(at(out,'scope.json'),JSON.stringify({scope:'ISOLATED_FIXTURE_NOT_LIVE',result:'PASS',raw_equal:false,semantic_equal:true}));
  }
});
test('unknown schema diff writes full raw pair and structured rejection before any durable intent',async t=>{
  const f=await setup(t),sql=structuredClone(f.classifications);sql[0].evidence.information_schema.push({unknown:'drift'});
  f.closeArgs.adapter.sql=async()=>sql;
  await assert.rejects(f.close(),/POST_PROOF_SEMANTIC_CHANGED EXTRA_DIFF_PATHS=.*health.sql\[0\]/);
  const record=read(at(comparisonDirs(f)[0],'comparison.json'));
  assert.ok(record.differences.some(r=>r.PATH.includes('information_schema')));assert.ok(record.approved.raw_base64&&record.fresh.raw_base64);
  assert.equal(fs.existsSync(at(f.tx,'failed-closure/intent.json')),false);assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('timestamp-changing durable resume '+point,async t=>{
  const f=await setup(t);tickingSql(f);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);
  const original=fs.readFileSync(at(f.tx,'failed-closure/intent.json'));delete f.closeArgs.afterDurable;
  await f.close();assert.deepEqual(fs.readFileSync(at(f.tx,'failed-closure/intent.json')),original);
  assert.equal(comparisonDirs(f).length,2);assert.equal((await f.close()).result,'FAILED_CLOSED');
});
test('resume rejects unknown extra diff and preserves existing CAS prefix',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  const sql=structuredClone(f.classifications);sql[0].evidence.table+='-other';f.closeArgs.adapter.sql=async()=>sql;
  await assert.rejects(f.close(),/POST_SQL_DRIFT/);assert.equal(fs.existsSync(at(f.tx,'failed-closure/receipt.json')),false);
});
test('resume rejects replacement approved raw bytes even when parsed proof is equal',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  fs.appendFileSync(f.closeArgs.proofFile,' ');f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);await assert.rejects(f.close(),/POST_APPROVED_PROOF_CHANGED/);
});
test('raw proof tampering inside interrupted durable intent is rejected',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  const p=read(at(f.tx,'failed-closure/intent.json'));p.receipt.proof_comparison.approved.raw_base64=Buffer.from('{}').toString('base64');f.write(f.tx,'failed-closure/intent.json',p);
  await assert.rejects(f.close(),/POST_RAW_PROOF_HASH_CHANGED/);
});
test('old exact8de reproduces timestamp rejection and legacy terminal remains verifiable',async t=>{
  const f=await setup(t),old=spawnSync('git',['show','8de270298537ff56745703f0b5bd8d0bebbd63ec:ops/ro-stack/krm-g95-postapply-closure.mjs'],{encoding:'utf8',windowsHide:true});
  assert.equal(old.status,0,old.stderr);
  const source=old.stdout.replace(/from '(\.\/[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL('../'+p.slice(2),import.meta.url).href));
  const file=at(f.stage,'exact8de-closure.mjs');fs.writeFileSync(file,source);const legacy=await import(pathToFileURL(file));
  const originalSql=f.closeArgs.adapter.sql;tickingSql(f);await assert.rejects(legacy.closePostapply(f.closeArgs,{lock:lockExecutor}),/POST_PRECHECK_CHANGED/);
  f.closeArgs.adapter.sql=originalSql;
  await legacy.closePostapply(f.closeArgs,{lock:lockExecutor});
  assert.equal(verifyPostapplyTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),{testMode:true,pins:f.pins}).result,'FAILED_ROLLED_BACK');
});
async function webBase(t,profile,recovery=false){
  const f=await webFixture(t,profile);
  // Keep legacy isolated media identity on the legacy branch. Current inherited
  // proof is exercised separately with a real sealed synthetic predecessor.
  Object.assign(f.m,{asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256});
  f.b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,f.m[k]]));
  if(recovery){
    const paths=['card-synthesis-ui.mjs','job-change-ui.mjs','kafra-surface.mjs','kafra-ui.css','merchant-frozen-ui.mjs','refine-frozen-ui.mjs','service-entry-session.mjs','service-entry.mjs'].map(n=>'ops/ro-stack/dashboard/'+n);
    const rows=f.m.files.filter(r=>profile.paths.includes(r.path));assert.equal(rows.length,8);
    for(const [i,r]of rows.entries()){
      r.path=r.relative_path=paths[i];const before='accepted '+r.path,after='candidate '+r.path;
      for(const [base,content]of [[f.root,before],[f.stage,after]])fs.writeFileSync(at(base,r.path),content);
      r.production_preimage='PRESENT';r.production_preimage_sha256=hash(at(f.root,r.path));r.sha256=r.candidate_sha256=hash(at(f.stage,r.path));r.size=Buffer.byteLength(after);
    }
    const app='ops/ro-stack/dashboard/app.js',appBytes=fs.readFileSync(at(f.root,app));fs.writeFileSync(at(f.stage,app),appBytes);
    f.m.files.push({path:app,relative_path:app,sha256:hash(at(f.root,app)),candidate_sha256:hash(at(f.root,app)),size:appBytes.length,source_class:'GIT_SOURCE',production_preimage:'PRESENT',production_preimage_sha256:hash(at(f.root,app))});
    f.m.file_count=f.m.files.length;
    profile.replaced=paths;profile.added=[];profile.paths=paths;
    f.b.baseline=f.m.files.map(r=>({path:r.path,sha256:r.production_preimage_sha256,source_class:r.source_class}));
  }
  return f;
}
async function withFence14(t,profile){
  const saved={...profile};Object.assign(profile,G95);delete profile.release_id;
  const f=await webBase(t,profile);f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
  await f.admit();f.adapter.cut=n=>{if(n==='journal.json')throw Error('PREDISPATCH_CUT')};await assert.rejects(f.apply(),/PREDISPATCH_CUT/);delete f.adapter.cut;
  const tx=f.newTx,j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json')),processes={actors:[],dashboard:[{pid:123}],mariadb:[{pid:456}],openkore:[]};
  const failure=f.write(f.stage,'prior-failure.json',{result:'STOP_RECOVER',error:'fetch failed'}),health=f.write(f.stage,'prior-health.json',{processes});
  const pins={transaction:f.args.transactionId,owner:f.args.owner,leaseId:j.lease.lease_id,fence:14,tooling:a.source.tooling.sha,ui:a.source.source.sha,
    ...Object.fromEntries(['journal','plan','admission','manifest'].map(n=>[n,hash(at(tx,n==='plan'?'web-only-plan.json':n+'.json'))])),state:hash(at(f.root,STATE)),lease:hash(at(f.root,KRM_LEASE)),pending:hash(at(f.root,KRM_PENDING)),failure:{path:failure,sha256:hash(failure)},health:{path:health,sha256:hash(health)}};
  await closeG95FailedTransaction({root:f.root,owner:pins.owner,transactionId:pins.transaction,testMode:true,pins,adapter:{...f.adapter,processes:()=>processes},execute:true},{lock:lockExecutor});
  const terminal=read(at(tx,'journal.json'));f.b.state=read(at(f.root,STATE));f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=14;
  f.b.failed_closure={transaction_id:pins.transaction,receipt:terminal.failed_closure,terminal_receipt:terminal.terminal_receipt};
  f.b.transaction={transaction_id:pins.transaction,status:'FAILED_CLOSED',revision:2,fence:14,receipt_sha256:terminal.terminal_receipt.sha256};
  f.adapter.historyOptions={testMode:true,pins:f.adapter.closurePins,g95Pins:pins};
  Object.assign(profile,saved);f.m.promotion_mode=profile.mode;f.m.web_only_governance.schema_version=profile.schema;
  return f;
}
async function setup(t,real=false,prior=false,recovery=false,beforeRollback){
  const f34=recovery==='f34',productFence=f34?33:26;
  const f=await fixture(t,prior?withFence14:(t,p)=>webBase(t,p,recovery));
  if(recovery){
    f.b.failed_closure=null;f.b.current_fence=productFence;f.b.product.fence=productFence;
    const prefix='.local/ro-stack/krm-transactions/ISOLATED_G105/',bundleDir=at(f.root,prefix+'bundle');
    const old={...f.b.asset_identity,files:f.m.files.map(r=>({...r,sha256:r.production_preimage_sha256,size:fs.statSync(at(f.root,r.path)).size}))};
    f.write(bundleDir,'manifest.json',old);
    const bundle=f.write(bundleDir,'bundle.json',{owner_task_id:KRM.owner,release:f.b.release,files:f.b.baseline,native:f.b.native,sql:f.b.sql,config:f.b.config,manifest:reference(bundleDir,at(bundleDir,'manifest.json'))});
    const binding={transaction_id:'ISOLATED_G105',lease_id:'isolated-product-lease',fencing_generation:productFence,bundle_sha256:hash(bundle)};
    const product=f.write(f.root,prefix+'final-receipt.json',{...binding,result:'PROMOTED',release:f.b.release,bundle:reference(f.root,bundle)}),finalRef=reference(f.root,product);
    f.write(f.root,prefix+'journal.json',{...binding,status:'FINALIZED',revision:13,owner_task_id:KRM.owner,lease:{...binding,status:'ACTIVE',owner_task_id:KRM.owner},final_receipt:finalRef});
    f.write(f.root,prefix+'closed.json',{...binding,receipt:finalRef});f.write(f.root,prefix+'lease-released.json',{...binding,terminal_receipt:finalRef});
    f.b.product.transaction_id='ISOLATED_G105';f.b.product.web_sha=f.b.release.web_sha;
    f.b.product.final_receipt=reference(f.root,product);f.b.transaction={transaction_id:'ISOLATED_G105',status:'FINALIZED',revision:13,fence:productFence,receipt_sha256:hash(product)};
    Object.assign(f.b.state,{current_deploy_id:'ISOLATED_G105',current_web_git_sha:f.b.release.web_sha,fencing_generation:productFence,
      current_native_git_sha:f.b.release.native_sha,current_asset_git_sha:f.b.release.asset_sha,
      last_deploy_receipt:f.b.product.final_receipt.path,last_deploy_receipt_sha256:hash(product)});
    delete f.b.state.last_failed_transaction_closure;f.write(f.root,STATE,f.b.state);f.b.state_sha256=hash(at(f.root,STATE));
    f.configure(f34?G114_F34_RECOVERY.transaction:G106_RECOVERY.transaction,f.profile.sha);bindFixtureCutover(f);
  }
  if(real){
    for(const r of f.m.files.filter(r=>f.profile.paths.includes(r.path))){const content=r.path.endsWith('.html')?'<!doctype html><p>isolated</p>':r.path.endsWith('.css')?'body {color:blue}':'export const isolated = 1;';
      fs.writeFileSync(at(f.stage,r.path),content);r.sha256=hash(at(f.stage,r.path));r.candidate_sha256=r.sha256;r.size=Buffer.byteLength(content);}
    f.configure('V2_PS_ROLLBACK',f.profile.sha);
    for(const [i,n]of ['login','char','map'].entries()){f.runtime.pids[n]=11+i;f.runtime.processes[n].pid=11+i;f.runtime.native_port_owners[n]=[11+i];}
    f.adapter.deploy=async(intent,rollback)=>{
      g95PayloadGate({...f.args,phase:rollback?'rollback':'web'});
      const args=['-NoProfile','-File',fileURLToPath(new URL('../deploy-dashboard-manifest.ps1',import.meta.url)),'-TestMode','-Manifest',f.args.manifestFile,'-ProductionRoot',f.root,'-OwnerTaskId',f.args.owner,'-V2TestRunRoot',at(f.root,intent.run_root),rollback?'-Rollback':'-Deploy'];
      if(rollback)args.push('-ReceiptPath',at(f.root,intent.receipt_path));
      const result=spawnSync('powershell.exe',args,{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:60000});assert.equal(result.status,0,result.stdout+result.stderr);
    };
  }
  await f.admit();await f.apply();
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId),j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json'));
  const intent=read(at(tx,'web.intent.json')),d=read(at(f.root,intent.receipt_path));
  const md={sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32};
  if(!real){const rows=f.m.release_data.changes.filter(r=>r.before_sha256!==null).map(r=>{
    const file=f.write(f.root,intent.run_root+'/backup/'+r.path+'.metadata.json',md);return {path:r.path,sha256:hash(file)};
  });
  const mi=f.write(f.root,intent.run_root+'/rollback-metadata.json',{files:rows});d.rollback_metadata_sha256=hash(mi);f.write(f.root,intent.receipt_path,d);
  j.stages.web=reference(f.root,at(f.root,intent.receipt_path));f.write(tx,'journal.json',j);}
  const pins={transaction:f.args.transactionId,owner:f.args.owner,leaseId:j.lease.lease_id,fence:j.lease.fencing_generation,tooling:a.source.tooling.sha,ui:a.source.source.sha,
    admission:hash(at(tx,'admission.json')),manifest:hash(at(tx,'manifest.json')),appliedJournal:hash(at(tx,'journal.json')),state:hash(at(f.root,STATE)),applyReceipt:hash(at(f.root,intent.receipt_path))};
  const failure=f.write(f.stage,'browser-fail.json',{pass:false,consoleErrors:[{status:401}]});pins.failure={path:failure,sha256:hash(failure)};
  if(recovery){
    f.write(f.stage,'browser-fail.json',{pass:false,result:'BLOCKED',consoleErrors:[],control:'Basic learning disabled'});
    Object.assign(pins,{schema_version:f34?'g114-f34-recovery-v1':'g106-web-recovery-v1',digest:f.m.release_data.digest,fingerprint:f.m.release_data.executor.sha256,
      product:f.b.product.transaction_id,productFence,productReceipt:f.b.product.final_receipt.sha256,failureHashes:[hash(failure)]});
    if(f34)pins.rollbackPath=intent.run_root+'/rollback-receipt.json';
    f.args.recoveryPins=pins;
    f.adapter.sources=()=>{throw Error('MUTABLE_SOURCE_HEAD_ADVANCED');};
  }
  await beforeRollback?.(f,pins);
  await executeG95({...f.args,action:'rollback'});
  if(!real){const rb=read(at(f.root,intent.run_root+'/rollback-receipt.json'));rb.files=d.files;f.write(f.root,intent.run_root+'/rollback-receipt.json',rb);
    const jr=read(at(tx,'journal.json'));jr.rollback=reference(f.root,at(f.root,intent.run_root+'/rollback-receipt.json'));f.write(tx,'journal.json',jr);}
  const args={root:f.root,transactionId:pins.transaction,owner:pins.owner,testMode:true,pins,execute:true,
    adapter:{...f.adapter,metadata:real?readMetadata:()=>md,failureEvidence:[{path:failure,sha256:hash(failure)}],historyOptions:{pins:f.adapter.closurePins,...f.adapter.historyOptions}}};
  const proof=await precheckPostapplyClosure(args);args.proofFile=f.write(f.stage,'post-proof.json',proof);args.proofSha256=hash(args.proofFile);
  return {...f,tx,pins,closeArgs:args,close:()=>closePostapply(args,{lock:lockExecutor})};
}
export const f34Fixture=(t,beforeRollback)=>setup(t,false,false,'f34',beforeRollback);
export const recoveryFixture=(t,beforeRollback)=>setup(t,false,false,true,beforeRollback);
export function bindFixtureCutover(f){
  const d=f.m.release_data,{digest,...body}=d;
  f.m.release_data=sealReleaseData({...body,cutover:{schema_version:'krm-canonical-cutover-v2',product_version:d.release_id,executor_exact_sha:'a'.repeat(40),
    sql_identity:dataHash(f.b.sql),config_identity:dataHash(f.b.config),web_overlay_chain:[],mutation_scope:['WEB'],bundle_sha256:null,
    rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))}}});
  f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;f.m.manifest_digest=manifestDigest(f.m);
  f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
}
test('G106 recovery uses original bytes despite advanced source, closes first failure after product26',async t=>{
  const f=await recoveryFixture(t);assert.equal(f.pins.fence,27);assert.equal(f.counters.rollback,1);await f.close();
  assert.equal(f.m.release_data.changes.length,8);assert.ok(f.m.release_data.changes.every(r=>r.operation==='REPLACE'));
  const j=read(at(f.tx,'journal.json')),r=verifyFailedClosureTerminal(f.root,f.tx,j,{testMode:true,postPins:f.pins});
  assert.equal(r.consumed_fence_count,1);assert.equal(r.result,'FAILED_ROLLED_BACK');assert.equal(r.product_promoted,false);
  assert.equal(j.status,'FAILED_CLOSED');assert.equal(read(at(f.root,STATE)).current_deploy_id,'ISOLATED_G105');
  assert.equal(r.proof.failed_browser.result,'BLOCKED');assert.deepEqual(JSON.parse(Buffer.from(r.proof.failed_browser.evidence[0].raw_base64,'base64')).consoleErrors,[]);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('G106 recovery nine-CAS reentry '+point,async t=>{
  const f=await recoveryFixture(t);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);
  delete f.closeArgs.afterDurable;await f.close();await f.close();assert.equal(f.counters.rollback,1);
  assert.equal(read(at(f.tx,'journal.json')).revision,4);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
for(const [name,mutate]of [
  ['failure bytes',f=>fs.appendFileSync(f.closeArgs.adapter.failureEvidence[0].path,'tampered')],
  ['metadata',f=>f.closeArgs.adapter.metadata=()=>({})],
  ['native',f=>fs.writeFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'foreign')],
  ['product',f=>f.pins.product='foreign'],['fence',f=>f.pins.fence++],
  ['live lock',f=>f.write(f.tx,'executor.lock.json',{pid:process.pid,transaction_id:f.pins.transaction})],
])test('G106 recovery rejects '+name,async t=>{const f=await recoveryFixture(t);mutate(f);await assert.rejects(f.close());assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));});

for(const [name,mutate]of [
  ['parent tuple',(f,p)=>p.leaseId='foreign'],['parent manifest',(f,p)=>p.manifest='0'.repeat(64)],
  ['parent producer',(f,p)=>p.tooling='f'.repeat(40)],['parent candidate',f=>fs.appendFileSync(at(f.stage,f.profile.paths[0]),'foreign')],
  ['ambiguous attempt',f=>f.write(at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId),'rollback.attempt.json',{transaction_id:f.args.transactionId})],
  ['child original authority',(f,p)=>{const deploy=f.adapter.deploy;f.adapter.deploy=(intent,rollback)=>{if(rollback)p.applyReceipt='0'.repeat(64);return deploy(intent,rollback);};}],
])test('G106 recovery dispatch rejects '+name+' before file restore',async t=>{
  let observed;await assert.rejects(recoveryFixture(t,(f,p)=>{observed=f;mutate(f,p);}));
  assert.equal(observed.counters.rollback||0,0);assert.equal(read(at(observed.root,KRM_LEASE)).status,'ACTIVE');
});

test('G106 canonical CLI parses both closure actions and reaches real isolated consumers',async t=>{
  const f=await recoveryFixture(t),source=fs.readFileSync(new URL('../krm-release-executor.mjs',import.meta.url),'utf8');
  // Substitute transport imports and live authority only. Parse and route the
  // actual CLI body, then call the real consumers with explicit isolated args.
  const body=source.slice(source.indexOf('async function main(validationProfile)'),source.indexOf('if(process.argv[1] && path.resolve(process.argv[1])==='))
    .replace("await import('./krm-g95-postapply-closure.mjs')",'postapplyTransport');
  const release=f.write(f.stage,'cli-release.json',f.m.release_data),calls=[];
  const run=async(action,extra=[])=>{
    const box={process:{argv:['node','executor','--action','v2-'+action,'--production-root',f.root,'--transaction',f.pins.transaction,'--owner',f.pins.owner,
      '--release',release,'--release-sha256',hash(release),'--proof',f.closeArgs.proofFile,'--proof-sha256',f.closeArgs.proofSha256,'--execute','true',...extra]},path,
      check:(ok,code)=>assert.ok(ok,code),loadRelease,lockExecutor,
      canonicalLiveAuthority:(d,options)=>{assert.equal(d.digest,f.m.release_data.digest);assert.equal(options.recoveryAction,action);calls.push('authority:'+action);return {g106_recovery:true};},
      postapplyTransport:{precheckPostapplyClosure:args=>{assert.equal(args.testMode,false);calls.push('precheck');return precheckPostapplyClosure({...args,testMode:true,pins:f.pins,adapter:f.closeArgs.adapter});},
        closePostapply:(args,locks)=>{assert.equal(args.proofSha256,f.closeArgs.proofSha256);assert.equal(locks.lock,lockExecutor);calls.push('close');return closePostapply({...args,testMode:true,pins:f.pins,adapter:f.closeArgs.adapter},locks);}}};
    vm.createContext(box);return vm.runInContext(body+';main({phaseSync:(_name,fn)=>fn()})',box);
  };
  assert.equal((await run('postapply-precheck')).result,'PASS');
  await assert.rejects(run('close-failed',['--owner','foreign']),/V2_RELEASE_OWNER/);
  await assert.rejects(run('close-failed',['--test-mode','true']),/PROGRAMMATIC_ONLY/);
  await assert.rejects(run('close-failed',['--execute','false']),/EXPLICIT_EXECUTE/);
  assert.equal((await run('close-failed')).result,'FAILED_CLOSED');assert.ok(calls.includes('precheck')&&calls.includes('close'));
});
test('rollback terminal preserves product and consumed fence, releases once, verifies predecessor',async t=>{
  const f=await setup(t),before=read(at(f.root,STATE));assert.equal((await f.close()).result,'FAILED_CLOSED');
  const s=read(at(f.root,STATE));assert.equal(s.current_deploy_id,before.current_deploy_id);assert.equal(s.current_web_git_sha,before.current_web_git_sha);
  assert.equal(s.fencing_generation,f.pins.fence);assert.equal(s.pending_krm_transaction,null);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
  assert.equal((await f.close()).disposition,'FAILED_ROLLED_BACK');
  const options={testMode:true,pins:f.adapter.closurePins,postPins:f.pins};
  assert.equal(verifyFailedClosureTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),options).consumed_fence_count,2);
  const packet=failedClosurePacket(f.root,f.pins.transaction,options);
  assert.equal(verifyFailedClosurePacket(packet,r=>verifyReference(f.root,r),options).result,'FAILED_ROLLED_BACK');
  const last={...f.b.product,web_sha:s.current_web_git_sha};
  assert.equal(assertCompositeState(f.root,s,{chain:{last},baseRelease:{native_sha:s.current_native_git_sha,asset_sha:s.current_asset_git_sha},closureOptions:options}).next_fence,f.pins.fence+1);
  f.b.state=s;f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=f.pins.fence;
  const closed=read(at(f.tx,'journal.json'));
  f.b.failed_closure={transaction_id:f.pins.transaction,receipt:closed.failed_closure,terminal_receipt:closed.terminal_receipt};
  f.b.transaction={transaction_id:f.pins.transaction,status:'FAILED_CLOSED',revision:4,fence:f.pins.fence,receipt_sha256:closed.terminal_receipt.sha256};
  f.adapter.historyOptions=options;f.configure('V2_CORRECTIVE','b'.repeat(40));await f.admit();
  assert.equal(read(f.args.admissionFile).scope.next_fence,f.pins.fence+1);
  assert.equal(read(f.args.admissionFile).baseline.product.transaction_id,before.current_deploy_id);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('durable crash/resume '+point,async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n===point)throw Error('ISOLATED_CRASH')};await assert.rejects(f.close(),/ISOLATED_CRASH/);
  delete f.closeArgs.afterDurable;assert.equal((await f.close()).result,'FAILED_CLOSED');
});
for(const [name,mutate]of [
  ['owner',f=>f.closeArgs.owner='foreign'],['transaction',f=>f.closeArgs.transactionId='foreign'],
  ['lease',f=>{const l=read(at(f.root,KRM_LEASE));l.lease_id='foreign';f.write(f.root,KRM_LEASE,l)}],
  ['fence',f=>{const s=read(at(f.root,STATE));s.fencing_generation++;f.write(f.root,STATE,s)}],
  ['missing rollback',f=>fs.unlinkSync(at(f.root,read(at(f.tx,'journal.json')).rollback.path))],
  ['apply hash',f=>f.pins.applyReceipt='f'.repeat(64)],['admission hash',f=>f.pins.admission='f'.repeat(64)],
  ['plan',f=>f.write(f.tx,'web-only-plan.json',{})],['unverified status',f=>{const j=read(at(f.tx,'journal.json'));j.status='APPLIED';f.write(f.tx,'journal.json',j)}],
  ['unknown receipt',f=>f.write(f.tx,'surprise-receipt.json',{})],
  ['restored drift',f=>fs.writeFileSync(at(f.root,f.profile.replaced[0]),'foreign')],
  ['native drift',f=>fs.writeFileSync(at(f.root,'.local/ro-stack/rathena/map-server.exe'),'foreign')],
  ['missing backup',f=>fs.unlinkSync(at(f.root,read(at(f.tx,'web.intent.json')).run_root+'/backup/'+f.profile.replaced[0]))],
  ['metadata drift',f=>f.closeArgs.adapter.metadata=()=>({})],['health',f=>f.closeArgs.adapter.web=async()=>({ok:false})],
  ['competing executor',f=>f.write(f.tx,'executor.lock.json',{pid:process.pid,transaction_id:f.pins.transaction})],
  ['foreign lock',f=>f.write(f.root,'.local/ro-stack/dashboard-deploy.lock',{})],
  ['no execute',f=>f.closeArgs.execute=false],['proof hash',f=>f.closeArgs.proofSha256='f'.repeat(64)]
])test('reject '+name,async t=>{const f=await setup(t);mutate(f);await assert.rejects(f.close());assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));});
test('wrong order and terminal tampering fail closed',async t=>{const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close());delete f.closeArgs.afterDurable;
  fs.unlinkSync(at(f.root,KRM_PENDING));await assert.rejects(f.close(),/CAS_PREFIX/);
});
test('real canonical PowerShell restores preimages and ACL metadata then terminal release and fresh admission',async t=>{
  const f=await setup(t,true,true);assert.equal(f.pins.fence,15);await f.close();const s=read(at(f.root,STATE)),j=read(at(f.tx,'journal.json'));
  f.b.state=s;f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=f.pins.fence;
  f.b.failed_closure={transaction_id:f.pins.transaction,receipt:j.failed_closure,terminal_receipt:j.terminal_receipt};
  f.b.transaction={transaction_id:f.pins.transaction,status:'FAILED_CLOSED',revision:4,fence:f.pins.fence,receipt_sha256:j.terminal_receipt.sha256};
  f.adapter.historyOptions={...f.adapter.historyOptions,testMode:true,pins:f.adapter.closurePins,postPins:f.pins};
  const packet=failedClosurePacket(f.root,f.pins.transaction,f.adapter.historyOptions);
  assert.equal(verifyFailedClosurePacket(packet,r=>verifyReference(f.root,r),f.adapter.historyOptions).consumed_fence_count,3);
  f.configure('V2_PS_CORRECTIVE','b'.repeat(40));await f.admit();
  assert.equal(read(f.args.admissionFile).scope.next_fence,f.pins.fence+1);
  assert.equal(read(f.args.admissionFile).baseline.product.transaction_id,s.current_deploy_id);
});
test('disk write failure retains ownership and resumes exact CAS prefix',async t=>{
  const f=await setup(t);f.closeArgs.afterDurable=n=>{if(n==='intent')throw Error('CUT')};await assert.rejects(f.close());delete f.closeArgs.afterDurable;
  const original=fs.openSync;fs.openSync=(p,...args)=>{if(String(p).endsWith('failed-closure/receipt.json')||String(p).endsWith('failed-closure\\receipt.json'))throw Object.assign(Error('ENOSPC'),{code:'ENOSPC'});return original(p,...args)};
  try{await assert.rejects(f.close(),/ENOSPC/);assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));}finally{fs.openSync=original;}
  await f.close();
});
test('real process exit resumes canonical abandoned lock without replay',async t=>{
  const f=await setup(t),payload=f.write(f.stage,'child-close.json',{...f.closeArgs,adapter:null,runtime:f.runtime,sql:f.classifications,historyOptions:f.closeArgs.adapter.historyOptions});
  const code=`import fs from 'node:fs';import {closePostapply} from ${JSON.stringify(new URL('../krm-g95-postapply-closure.mjs',import.meta.url).href)};import {lockExecutor} from ${JSON.stringify(new URL('../krm-release-executor.mjs',import.meta.url).href)};
    const p=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));p.adapter={snapshot:async()=>p.runtime,sql:async()=>p.sql,web:async()=>({ok:true}),metadata:()=>({sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32}),historyOptions:p.historyOptions};
    p.afterDurable=n=>{if(n==='state')process.exit(73)};await closePostapply(p,{lock:lockExecutor});`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code,payload],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(child.status,73,child.stderr);
  assert.ok(fs.existsSync(at(f.tx,'executor.lock.json')));await f.close();
  assert.ok(fs.readdirSync(f.tx).some(p=>/^abandoned-lock-/.test(p)));assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
test('history rejects tampered receipt and missing dispatch packet',async t=>{
  const f=await setup(t);await f.close();const options={testMode:true,pins:f.adapter.closurePins,postPins:f.pins};
  const packet=failedClosurePacket(f.root,f.pins.transaction,options);
  assert.throws(()=>verifyFailedClosurePacket(packet.filter(r=>!r.path.endsWith('/rollback.dispatch.json')),r=>verifyReference(f.root,r),options));
  f.write(f.tx,'failed-closure/receipt.json',{});assert.throws(()=>verifyPostapplyTerminal(f.root,f.tx,read(at(f.tx,'journal.json')),{testMode:true,pins:f.pins}));
});

async function continuedClosure(t,{rawLog="",invalidJson=false}={}){
 const f=await recoveryFixture(t),q={...G106_SERVICE_RECONCILIATION,files:{},generation:{pid:77}},s={...G106_SERVICE,previous:null},rp={...G106_ROLLBACK_CONTINUATION,ancillaryFiles:{},streamFiles:[]};
 const dir=at(f.tx,s.directory),i=read(at(f.tx,'web.intent.json'));
 for(const name of Object.keys(G106_SERVICE_RECONCILIATION.files)){const file=f.write(dir,name,{fixture:true});q.files[name]=hash(file);}
 q.request_sha256=hash(f.write(dir,'caller-job-'+q.token+'.request.json',{fixture:true}));
 rp.adoptionSha256=hash(f.write(dir,'adoption.json',{core:{transaction_id:f.pins.transaction,owner_task_id:f.pins.owner,lease_id:f.pins.leaseId,fencing_generation:f.pins.fence,journal_revision:2,lease_released:false,result:'DASHBOARD_SERVICE_RESTORED_RELEASE_INCOMPLETE',generation:q.generation}}));
 rp.ownershipSha256=hash(f.write(dir,'ownership.json',{fixture:true}));
 s.failure=i.run_root+'/fixture-zero-mutation-failure.json';s.failureSha256=hash(f.write(f.root,s.failure,{files_mutated:[],files_changed:[],files_restored:[]}));s.attemptSha256=hash(at(f.tx,'rollback.attempt.json'));s.dispatchSha256=hash(at(f.tx,'rollback.dispatch.json'));
 for(const name of Object.keys(G106_ROLLBACK_CONTINUATION.ancillaryFiles).filter(n=>n.endsWith('.log'))){const file=at(dir,name);fs.writeFileSync(file,rawLog);rp.ancillaryFiles[name]=hash(file);}
 if(invalidJson){const file=at(dir,'admission.json');fs.writeFileSync(file,'invalid required JSON');q.files['admission.json']=hash(file);}
 const pin={rollbackPins:rp,servicePins:s,reconciliationPins:q};f.closeArgs.adapter.rollbackEvidencePins=pin;
 const c={root:f.root,txRoot:f.tx,testMode:true,recoveryPins:f.pins,...pin};
 const evidence=g106RollbackEvidence(c),cd=at(f.tx,rp.directory),attempt=f.write(cd,'attempt.json',{transaction_id:f.pins.transaction,owner_task_id:f.pins.owner,lease_id:f.pins.leaseId,fencing_generation:f.pins.fence,executor_pid:77,executor_token:'isolated-unique',evidence});
 f.write(cd,'dispatch.json',{transaction_id:f.pins.transaction,attempt:reference(f.root,attempt)});
 const rf=at(f.root,i.run_root+'/rollback-receipt.json'),receipt=read(rf);receipt.rollback_continuation={attempt:reference(f.root,attempt)};f.write(f.root,i.run_root+'/rollback-receipt.json',receipt);
 const j=read(at(f.tx,'journal.json'));j.rollback=reference(f.root,rf);f.write(f.tx,'journal.json',j);
 const proof=await precheckPostapplyClosure(f.closeArgs);f.closeArgs.proofFile=f.write(f.stage,'continuation-proof.json',proof);f.closeArgs.proofSha256=hash(f.closeArgs.proofFile);
 return {...f,dir,cd,pin};
}
test('G106 interrupted closure accepts exact service evidence through existing nine-CAS close',async t=>{
 const f=await continuedClosure(t);await f.close();const j=read(at(f.tx,'journal.json'));assert.equal(j.status,'FAILED_CLOSED');
 const r=verifyPostapplyTerminal(f.root,f.tx,j,{testMode:true,pins:f.pins});assert.ok(r.proof.recovery_history.length>5);assert.equal(r.result,'FAILED_ROLLED_BACK');
 const packet=failedClosurePacket(f.root,f.pins.transaction,{testMode:true,postPins:f.pins});
 assert.equal(verifyFailedClosurePacket(packet,r=>verifyReference(f.root,r),{testMode:true,postPins:f.pins}).result,'FAILED_ROLLED_BACK');
 const missing=packet.filter(r=>r.path!==f.pin.servicePins.failure);assert.throws(()=>verifyFailedClosurePacket(missing,r=>verifyReference(f.root,r),{testMode:true,postPins:f.pins}),/PACKET_MISSING/);
});
for(const [name,mutate]of [
 ['unknown directory',f=>fs.mkdirSync(at(f.tx,'recovery/unknown'))],['unknown file',f=>f.write(f.dir,'unknown.json',{})],
 ['modified admission',f=>fs.appendFileSync(at(f.dir,'admission.json'),' ')],['modified adoption',f=>fs.appendFileSync(at(f.dir,'adoption.json'),' ')],
 ['wrong continuation tuple',f=>{const r=read(at(f.cd,'attempt.json'));r.fencing_generation++;f.write(f.cd,'attempt.json',r);}],
 ['wrong dispatch',f=>{const r=read(at(f.cd,'dispatch.json'));r.attempt.sha256='A'.repeat(64);f.write(f.cd,'dispatch.json',r);}]
])test('G106 interrupted closure rejects '+name+' before terminal mutation',async t=>{const f=await continuedClosure(t);mutate(f);await assert.rejects(f.close());assert.equal(read(at(f.tx,'journal.json')).status,'ROLLBACK_RESTORED');});

for(const rawLog of ['', 'caller finished\nnot a JSON document'])test('G106 raw recovery logs preserve terminal and packet integrity '+(rawLog?'nonJSON':'empty'),async t=>{
 const f=await continuedClosure(t,{rawLog});await f.close();const j=read(at(f.tx,'journal.json')),options={testMode:true,postPins:f.pins};
 assert.equal(verifyPostapplyTerminal(f.root,f.tx,j,{testMode:true,pins:f.pins}).result,'FAILED_ROLLED_BACK');
 const packet=failedClosurePacket(f.root,f.pins.transaction,options),load=r=>verifyReference(f.root,r);
 assert.equal(verifyFailedClosurePacket(packet,load,options).result,'FAILED_ROLLED_BACK');
 const aliases=packet.map((r,i)=>{const file=at(f.tx,'raw-packet-'+i);fs.writeFileSync(file,fs.readFileSync(at(f.root,r.path)));return {...r,original_path:r.path,path:path.relative(f.root,file).replaceAll('\\','/')};});
 assert.equal(verifyFailedClosurePacket(aliases,load,options).result,'FAILED_ROLLED_BACK');
 const log=packet.find(r=>r.path.endsWith('.owner.out.log')),copied=aliases.find(r=>r.original_path===log.path);
 fs.appendFileSync(at(f.root,copied.path),'tampered');assert.throws(()=>verifyFailedClosurePacket(aliases,load,options),/KRM_EVIDENCE_HASH_CHANGED/);
 fs.appendFileSync(at(f.root,log.path),'tampered');
 assert.throws(()=>verifyPostapplyTerminal(f.root,f.tx,j,{testMode:true,pins:f.pins}),/POST_HISTORY_HASH_CHANGED/);
 assert.throws(()=>verifyFailedClosurePacket(packet,load,options),/KRM_EVIDENCE_HASH_CHANGED/);
});
test('G106 raw recovery exception keeps required JSON strict',async t=>{
 const f=await continuedClosure(t,{invalidJson:true});await assert.rejects(f.close(),SyntaxError);
 const j=read(at(f.tx,'journal.json'));assert.equal(j.status,'FAILED_CLOSED');
 assert.throws(()=>verifyPostapplyTerminal(f.root,f.tx,j,{testMode:true,pins:f.pins}),SyntaxError);
 const ref=reference(f.root,at(f.dir,'admission.json'));assert.throws(()=>verifyReference(f.root,ref),SyntaxError);
 const unknown=at(f.dir,'caller-job-foreign.owner.out.log');fs.writeFileSync(unknown,'not JSON');assert.throws(()=>verifyReference(f.root,reference(f.root,unknown)),SyntaxError);
});

// Exact f34 dispatch plus isolated real rollback/closure engine, no Production mutation.
test('f34 exact authority allows only pinned recovery actions and published verifier',()=>{
  const p=G114_F34_RECOVERY,verifier={sha:'a'.repeat(40),fingerprint:'B'.repeat(64)},diff='C'.repeat(64);
  const x={schema_version:p.schema_version,status:'ACTIVE',allowed_actions:G114_F34_ACTIONS,original:p,verifier,diff_sha256:diff,failure_evidence:p.failureHashes.map(sha256=>({path:path.resolve('isolated-failure.txt'),sha256}))};
  const authority={tooling_sha:verifier.sha,executor_fingerprint:verifier.fingerprint,release_admissions:{[p.transaction]:{recovery_continuation:x}}};
  const facts={head:verifier.sha,remote_tooling_sha:verifier.sha,clean:true,repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',fingerprint:verifier.fingerprint,g114_f34_diff_sha256:diff};
  const d={kind:'WEB_ONLY',release_id:p.transaction,owner_task_id:p.owner,digest:p.digest,sources:{web:{sha:p.ui}},cutover:{executor_exact_sha:p.tooling},executor:{sha256:p.fingerprint}};
  assert.equal(postapplyPins(p.transaction),p);assert.equal(p.fence,34);assert.equal(p.productFence,33);assert.equal(Object.hasOwn(p,'rollbackReceipt'),false);
  for(const action of G114_F34_ACTIONS)assert.equal(validateG114F34RecoveryAuthority(d,authority,facts,action),x);
  for(const action of ['apply','finalize','resume-rollback','recover-dashboard'])assert.throws(()=>validateG114F34RecoveryAuthority(d,authority,facts,action),/G114_F34_ACTION/);
  for(const key of ['head','remote_tooling_sha','fingerprint','g114_f34_diff_sha256'])assert.throws(()=>validateG114F34RecoveryAuthority(d,authority,{...facts,[key]:'wrong'},'rollback'),/G114_F34_VERIFIER/);
  assert.throws(()=>validateG114F34RecoveryAuthority({...d,owner_task_id:'wrong'},authority,facts,'rollback'),/G114_F34_PRODUCER/);
  const bad=structuredClone(authority);bad.release_admissions[p.transaction].recovery_continuation.original.rollbackPath+='other';
  assert.throws(()=>validateG114F34RecoveryAuthority(d,bad,facts,'close-failed'),/G114_F34_PRODUCER/);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('f34 durable resume '+point,async t=>{
  const f=await f34Fixture(t);assert.equal(f.pins.fence,34);assert.equal(read(at(f.tx,'journal.json')).status,'ROLLBACK_RESTORED');
  f.closeArgs.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);delete f.closeArgs.afterDurable;
  await f.close();const before=fs.readFileSync(at(f.tx,'failed-closure/terminal.json'));await f.close();assert.deepEqual(fs.readFileSync(at(f.tx,'failed-closure/terminal.json')),before);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(read(at(f.root,STATE)).fencing_generation,34);
  const options={testMode:true,postPins:f.pins,pins:f.adapter.closurePins},j=read(at(f.tx,'journal.json'));
  const r=verifyFailedClosureTerminal(f.root,f.tx,j,options);assert.equal(r.consumed_fence_count,1);assert.equal(r.schema_version,'krm-g114-f34-postapply-closure-v1');
  const packet=failedClosurePacket(f.root,f.pins.transaction,options);assert.equal(verifyFailedClosurePacket(packet,r=>read(at(f.root,r.path)),options).consumed_fence_count,1);
});
for(const [name,mutate]of [
 ['not rolled back',f=>{const j=read(at(f.tx,'journal.json'));j.status='APPLIED';f.write(f.tx,'journal.json',j)}],
 ['owner',f=>f.closeArgs.owner='foreign'],['lease',f=>f.pins.leaseId='foreign'],['fence',f=>f.pins.fence++],
 ['admission',f=>f.pins.admission='F'.repeat(64)],['rollback path',f=>f.pins.rollbackPath+='foreign'],
 ['preimage',f=>fs.appendFileSync(at(f.root,f.m.files[0].path),'tamper')],
 ['metadata',f=>f.closeArgs.adapter.metadata=()=>({sddl:'changed'})],
 ['receipt',f=>fs.appendFileSync(at(f.root,f.pins.rollbackPath),' ')],
 ['Native drift',f=>fs.appendFileSync(f.runtime.processes.map.executable_path,'tamper')],
])test('f34 rejects '+name,async t=>{const f=await f34Fixture(t);mutate(f);await assert.rejects(f.close());assert.ok(fs.existsSync(at(f.root,KRM_LEASE)));});
