import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fixture} from './krm-release-data-fixture.mjs';
import {webFixture} from './krm-web-only-fixture.mjs';
import {bindFixtureCutover} from './test-krm-g95-postapply-closure.mjs';
import {G145_CLOSURE as G,G145_FAILURE,G145_VERIFIER_REF,g145ClosureContinuation} from '../krm-g145-failed-closure.mjs';
import {loadRelease,validateToolingAuthority,AUTHORITY_PATH} from '../krm-v2-authority.mjs';
import {executeG95} from '../krm-web-only-executor.mjs';
import {lockExecutor} from '../krm-release-executor.mjs';
import {postapplyPins,precheckPostapplyClosure,closePostapply,verifyPostapplyTerminal} from '../krm-g95-postapply-closure.mjs';
import {failedClosurePacket,verifyFailedClosurePacket} from '../krm-g95-failed-closure.mjs';
import {verifyInheritedControl} from '../krm-web-only-admission.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {STATE,at,hash,read,reference,verifyReference} from '../krm-executor-contract.mjs';
import {KRM_LEASE,KRM_PENDING} from '../krm-successor-contract.mjs';

const root=path.resolve(import.meta.dirname,'../../..');
const writeBytes=(f,b)=>{fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);};
async function setup(t){
  const replaced=['ops/ro-stack/dashboard/index.html'],added=['apple-touch-icon.png','icon-192.png','icon-512.png','manifest.json'].map(n=>'ops/ro-stack/dashboard/app-icon/'+n);
  const f=await fixture(t,(t,p)=>{Object.assign(p,{fixtureOwner:G.owner,replaced,added,paths:[...replaced,...added]});return webFixture(t,p);});
  Object.assign(f.m,{asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256});
  f.b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,f.m[k]]));
  f.b.failed_closure=null;f.b.current_fence=35;f.b.product.fence=35;
  const prefix='.local/ro-stack/krm-transactions/'+G.product+'/',bundleDir=at(f.root,prefix+'bundle');
  const old={...f.b.asset_identity,files:f.m.files.filter(r=>r.production_preimage!=='ABSENT').map(r=>({...r,sha256:r.production_preimage_sha256,size:fs.statSync(at(f.root,r.path)).size}))};
  f.write(bundleDir,'manifest.json',old);
  const bundle=f.write(bundleDir,'bundle.json',{owner_task_id:KRM.owner,release:f.b.release,files:f.b.baseline,native:f.b.native,sql:f.b.sql,config:f.b.config,manifest:reference(bundleDir,at(bundleDir,'manifest.json'))});
  const binding={transaction_id:G.product,lease_id:'isolated-product-lease',fencing_generation:35,bundle_sha256:hash(bundle)};
  const product=f.write(f.root,prefix+'final-receipt.json',{...binding,result:'PROMOTED',release:f.b.release,bundle:reference(f.root,bundle)}),finalRef=reference(f.root,product);
  f.write(f.root,prefix+'journal.json',{...binding,status:'FINALIZED',revision:13,owner_task_id:KRM.owner,lease:{...binding,status:'ACTIVE',owner_task_id:KRM.owner},final_receipt:finalRef});
  f.write(f.root,prefix+'closed.json',{...binding,receipt:finalRef});f.write(f.root,prefix+'lease-released.json',{...binding,terminal_receipt:finalRef});
  f.b.product.transaction_id=G.product;f.b.product.web_sha=f.b.release.web_sha;f.b.product.final_receipt=finalRef;
  f.b.transaction={transaction_id:G.product,status:'FINALIZED',revision:13,fence:35,receipt_sha256:hash(product)};
  Object.assign(f.b.state,{current_deploy_id:G.product,current_web_git_sha:f.b.release.web_sha,fencing_generation:35,
    current_native_git_sha:f.b.release.native_sha,current_asset_git_sha:f.b.release.asset_sha,last_deploy_receipt:finalRef.path,last_deploy_receipt_sha256:finalRef.sha256});
  delete f.b.state.last_failed_transaction_closure;f.write(f.root,STATE,f.b.state);f.b.state_sha256=hash(at(f.root,STATE));
  f.configure(G.transaction,G.ui);bindFixtureCutover(f);
  await f.admit();await f.apply();
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+G.transaction),j=read(at(tx,'journal.json')),a=read(at(tx,'admission.json')),intent=read(at(tx,'web.intent.json'));
  const d=read(at(f.root,intent.receipt_path)),md={sddl:'fixture',created:'2026-01-01',modified:'2026-01-01',attributes:32};
  const rows=f.m.release_data.changes.filter(r=>r.before_sha256!==null).map(r=>{const file=f.write(f.root,intent.run_root+'/backup/'+r.path+'.metadata.json',md);return {path:r.path,sha256:hash(file)};});
  const metadata=f.write(f.root,intent.run_root+'/rollback-metadata.json',{files:rows});d.rollback_metadata_sha256=hash(metadata);f.write(f.root,intent.receipt_path,d);
  j.stages.web=reference(f.root,at(f.root,intent.receipt_path));f.write(tx,'journal.json',j);
  const pins={schema_version:G.schema_version,transaction:G.transaction,owner:G.owner,leaseId:j.lease.lease_id,fence:36,tooling:a.source.tooling.sha,ui:G.ui,
    admission:hash(at(tx,'admission.json')),manifest:hash(at(tx,'manifest.json')),appliedJournal:hash(at(tx,'journal.json')),state:hash(at(f.root,STATE)),applyReceipt:hash(at(f.root,intent.receipt_path)),
    product:G.product,productFence:35,productReceipt:finalRef.sha256,rollbackPath:intent.run_root+'/rollback-receipt.json'};
  const fail=f.write(f.stage,'browser-fail.json',{schema_version:'v2-live-acceptance-v1',transaction_id:G.transaction,owner_task_id:G.owner,web_sha:G.ui,manifest_sha256:pins.manifest,pass:false,console_errors:1,desktop:{browser_observed:true,pass:false},mobile:{browser_observed:false,pass:false}});
  pins.failureHashes=[hash(fail)];
  await executeG95({...f.args,action:'rollback'});
  const rollback=read(at(f.root,pins.rollbackPath));rollback.files=d.files;f.write(f.root,pins.rollbackPath,rollback);
  const jr=read(at(tx,'journal.json'));jr.rollback=reference(f.root,at(f.root,pins.rollbackPath));f.write(tx,'journal.json',jr);
  const args={root:f.root,transactionId:G.transaction,owner:G.owner,testMode:true,pins,execute:true,adapter:{...f.adapter,metadata:()=>md,
    failureEvidence:[{path:fail,sha256:hash(fail)}],historyOptions:{pins:f.adapter.closurePins,...f.adapter.historyOptions}}};
  const proof=await precheckPostapplyClosure(args);args.proofFile=f.write(f.stage,'proof.json',proof);args.proofSha256=hash(args.proofFile);
  return {...f,tx,pins,args,fail,close:()=>closePostapply(args,{lock:lockExecutor})};
}
test('G145 production pins have no invented future rollback hash and do not select foreign pins',()=>{
  assert.equal(postapplyPins(G.transaction),G);assert.equal(Object.hasOwn(G,'rollbackReceipt'),false);
  assert.notEqual(postapplyPins('G106_WEB'),G);assert.equal(G.fence,G.productFence+1);
});
test('G145 formal continuation keeps canonical producer and admits only advertised exact new verifier',async t=>{
  const r=spawnSync('git',['show',G.authority+':'+AUTHORITY_PATH],{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:2**20});assert.equal(r.status,0,r.stderr);
  const original=JSON.parse(r.stdout),authority=structuredClone(original),x=g145ClosureContinuation({sha:'b'.repeat(40),fingerprint:'c'.repeat(64),diff_sha256:'d'.repeat(64)});
  authority.release_admissions[G.transaction].recovery_continuation=x;
  const h=path.dirname(path.dirname(G145_FAILURE.path)),d=loadRelease(at(h,'g145-release-rollback-corrected.proposed.json'),'f3a25b0179c88d44c42a99ea152985d55564ea4b02ae9f71973de87755311aa2');
  const facts={repository:original.repository,head:x.verifier.sha,remote_tooling_sha:G.tooling,clean:true,fingerprint:x.verifier.fingerprint,
    g145_verifier_remote_sha:x.verifier.sha,g145_original_authority_bytes:r.stdout,g145_diff_sha256:x.diff_sha256};
  const run=(dd=d,aa=authority,ff=facts,action='close-failed')=>validateToolingAuthority(dd,aa,ff,action);
  assert.equal(run().executor_sha,x.verifier.sha);assert.deepEqual(run().g145_recovery,x);assert.equal(authority.tooling_sha,G.tooling);
  assert.equal(x.verifier.ref,G145_VERIFIER_REF);assert.equal(Object.hasOwn(x,'rollbackReceipt'),false);
  for(const [name,change] of [
    ['wrong owner',(dd)=>dd.owner_task_id='foreign'],['wrong producer',(dd)=>dd.cutover.executor_exact_sha='e'.repeat(40)],
    ['wrong sealed fingerprint',dd=>dd.executor.sha256='e'.repeat(64)],['wrong release digest',dd=>dd.digest='e'.repeat(64)],
    ['wrong verifier source',(_d,_a,f)=>f.head='e'.repeat(40)],['unadvertised verifier',(_d,_a,f)=>f.g145_verifier_remote_sha='e'.repeat(40)],
    ['wrong actual fingerprint',(_d,_a,f)=>f.fingerprint='e'.repeat(64)],['wrong diff hash',(_d,_a,f)=>f.g145_diff_sha256='e'.repeat(64)],
    ['dirty source',(_d,_a,f)=>f.clean=false],['premature canonical move',(_d,_a,f)=>f.remote_tooling_sha=x.verifier.sha],
    ['authority baseline changed',(_d,a)=>a.tooling_sha=x.verifier.sha],['old admission changed',(_d,a)=>a.release_admissions[G.transaction].manifest_digest='e'.repeat(64)],
    ['old authority bytes changed',(_d,_a,f)=>f.g145_original_authority_bytes+=' '],['invented rollback hash',(_d,a)=>a.release_admissions[G.transaction].recovery_continuation.rollbackReceipt='e'.repeat(64)],
    ['foreign producer authority',(_d,a)=>a.release_admissions[G.transaction].recovery_continuation.producer.authority_sha='e'.repeat(40)],
    ['wrong verifier ref',(_d,a)=>a.release_admissions[G.transaction].recovery_continuation.verifier.ref='refs/heads/foreign']
  ])await t.test(name,()=>{const dd=structuredClone(d),aa=structuredClone(authority),ff={...facts};change(dd,aa,ff);assert.throws(()=>run(dd,aa,ff));});
  for(const action of ['rollback','apply','seal','finalize','resume'])await t.test('deny new verifier '+action,()=>assert.throws(()=>run(d,authority,facts,action),/G145_CLOSURE_ACTION/));
  const absent=structuredClone(original);assert.throws(()=>run(d,absent,facts),/EXECUTOR_EXACT_SHA_MISMATCH/);
});
test('G145 real nine-CAS closure retains predecessor data and successor consumes exact terminal once',async t=>{
  const f=await setup(t),productBefore=hash(at(f.root,'.local/ro-stack/krm-transactions/'+G.product+'/final-receipt.json'));
  const filesBefore=f.m.files.filter(r=>r.production_preimage!=='ABSENT').map(r=>[r.path,hash(at(f.root,r.path))]);
  const failedBytes=fs.readFileSync(f.fail),sealedBytes=fs.readFileSync(at(f.tx,'manifest.json'));
  const result=await f.close();assert.equal(result.result,'FAILED_CLOSED');assert.equal(result.lease,'RELEASED');assert.equal(result.pending,null);
  assert.equal(read(at(f.tx,'journal.json')).revision,4);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,G.product);assert.equal(read(at(f.root,STATE)).drift_reason,'G145_FAILED_ROLLED_BACK_VERIFIED');
  assert.equal(hash(at(f.root,'.local/ro-stack/krm-transactions/'+G.product+'/final-receipt.json')),productBefore);
  for(const [p,h] of filesBefore)assert.equal(hash(at(f.root,p)),h);
  assert.deepEqual(fs.readFileSync(f.fail),failedBytes);assert.deepEqual(fs.readFileSync(at(f.tx,'manifest.json')),sealedBytes);
  const options={testMode:true,postPins:f.pins,pins:f.adapter.closurePins},j=read(at(f.tx,'journal.json'));
  assert.equal(verifyPostapplyTerminal(f.root,f.tx,j,{testMode:true,pins:f.pins}).product_promoted,false);
  const packet=failedClosurePacket(f.root,G.transaction,options),r=verifyFailedClosurePacket(packet,ref=>verifyReference(f.root,ref),options);
  assert.equal(r.result,'FAILED_ROLLED_BACK');assert.equal(r.consumed_fence_count,1);
  const next={release_id:'G145_NEXT_ISOLATED',predecessor:{transaction:{transaction_id:G.transaction,status:'FAILED_CLOSED',revision:4,fence:36,receipt_sha256:j.terminal_receipt.sha256}}};
  const product={transaction_id:G.product,fence:35,receipt_sha256:f.pins.productReceipt};
  assert.equal(verifyInheritedControl(f.root,next,product,{release:f.b.release},options).fence,36);
  const bad={...next,predecessor:{transaction:{...next.predecessor.transaction,fence:37}}};assert.throws(()=>verifyInheritedControl(f.root,bad,product,{release:f.b.release},options));
  assert.throws(()=>verifyFailedClosurePacket(packet.filter(ref=>ref.path!==f.pins.rollbackPath),ref=>verifyReference(f.root,ref),options),/PACKET_MISSING/);
  assert.equal((await f.close()).result,'FAILED_CLOSED');assert.equal(f.counters.rollback,1);
});
for(const point of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released'])test('G145 nine-CAS interrupted prefix '+point,async t=>{
  const f=await setup(t);f.args.afterDurable=n=>{if(n===point)throw Error('CUT')};await assert.rejects(f.close(),/CUT/);
  const intent=fs.readFileSync(at(f.tx,'failed-closure/intent.json'));delete f.args.afterDurable;
  assert.equal((await f.close()).result,'FAILED_CLOSED');assert.deepEqual(fs.readFileSync(at(f.tx,'failed-closure/intent.json')),intent);
  assert.equal(f.counters.rollback,1);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
});
for(const [name,change] of [
  ['APPLIED',f=>{const j=read(at(f.tx,'journal.json'));j.status='APPLIED';j.revision=2;f.write(f.tx,'journal.json',j);}],
  ['wrong owner',f=>f.args.owner='foreign'],['wrong source',f=>f.pins.tooling='e'.repeat(40)],
  ['wrong manifest hash',f=>f.pins.manifest='e'.repeat(64)],['wrong predecessor',f=>f.pins.product='foreign'],
  ['missing rollback',f=>fs.unlinkSync(at(f.root,f.pins.rollbackPath))],['changed rollback bytes',f=>fs.appendFileSync(at(f.root,f.pins.rollbackPath),' ')],
  ['wrong rollback path',f=>f.pins.rollbackPath+='.foreign'],['changed failed evidence',f=>fs.appendFileSync(f.fail,' ')],
  ['wrong failed owner',f=>{const x=read(f.fail);x.owner_task_id='foreign';f.write(f.stage,'browser-fail.json',x);f.pins.failureHashes=[hash(f.fail)];f.args.adapter.failureEvidence=[{path:f.fail,sha256:hash(f.fail)}];}]
])test('G145 reject '+name+' before any terminal writes',async t=>{
  const f=await setup(t);change(f);const lease=fs.readFileSync(at(f.root,KRM_LEASE));await assert.rejects(precheckPostapplyClosure(f.args));
  assert.equal(fs.existsSync(at(f.tx,'failed-closure/intent.json')),false);assert.deepEqual(fs.readFileSync(at(f.root,KRM_LEASE)),lease);
});
