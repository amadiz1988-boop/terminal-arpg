import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {fixture} from './krm-release-data-fixture.mjs';
import {KRM} from '../krm-release-identity.mjs';
import {STATE,at,read,hash,reference,verifyReference,webOverlayReferences,verifyWebOverlayChain} from '../krm-executor-contract.mjs';
import {sealReleaseData,dataHash,validateReleaseData} from '../krm-release-data.mjs';
import {validateCutover,validateToolingAuthority,assertBundleRelease,TOOLING_REF,REPOSITORY,legacyIsolatedOnly} from '../krm-v2-authority.mjs';
import {manifestDigest,webPath} from '../web-complete-manifest.mjs';
import {executeG95,g95PayloadGate} from '../krm-web-only-executor.mjs';
import {windowsPowerShellEnv} from '../legacy-production-baseline.mjs';
import os from 'node:os';
import {rolloverFixture} from './krm-executor-fixture.mjs';
import {executeKrm} from '../krm-release-executor.mjs';
import {stagesFor,adoptsStage,writeNew} from '../krm-executor-contract.mjs';
import {fixedExecutorIdentity,RELEASE_SCHEMA,EXECUTOR_SCHEMA} from '../krm-release-data.mjs';
import {executeNative,archiveFailedNativeOperation,finalizeRunningNativeStage} from '../deploy-native-candidate.mjs';
import {commitAcceptedBaseline} from '../production-deployment-state.mjs';
const root=fileURLToPath(new URL('../../..',import.meta.url));
const toolSha='e'.repeat(40);
test('V2 retained failed history requires exact current FINALIZED binding',()=>{
  const source=fs.readFileSync(new URL('../krm-v2-authority.mjs',import.meta.url),'utf8');
  const clause=source.slice(source.indexOf('  const marker=state.last_failed_transaction_closure'),
    source.indexOf('  return releaseReceiptIdentity(d);',source.indexOf('  const marker=state.last_failed_transaction_closure')));
  assert.ok(clause.startsWith('  const marker='));
  const check=new Function('state','product','transaction','journal','last','requireFact',clause);
  const need=(ok,code)=>{if(!ok)throw Error('V2_'+code);};
  const product={deploy_id:'FINAL',fence:38,receipt_sha256:'a'.repeat(64)};
  const transaction={transaction_id:'FINAL',fence:38,status:'FINALIZED',revision:13,receipt_sha256:product.receipt_sha256};
  const state={fencing_generation:38,latest_deployment_transaction_state:{...transaction},
    last_failed_transaction_closure:{transaction_id:'OLD_FAILED',fencing_generation:36,terminal_receipt:{sha256:'b'.repeat(64)}}};
  const run=(s=state,t=transaction,j={revision:13})=>check(s,product,t,j,null,need);
  assert.doesNotThrow(()=>run());const original=structuredClone(state);
  const edits=[x=>x.state.last_failed_transaction_closure.fencing_generation=38,
    x=>x.state.last_failed_transaction_closure.fencing_generation=39,
    x=>x.state.last_failed_transaction_closure.fencing_generation=-1,
    x=>x.state.last_failed_transaction_closure.fencing_generation=NaN,
    x=>x.state.fencing_generation++,x=>x.transaction.fence++,
    x=>x.transaction.transaction_id='OLD_FAILED',x=>x.transaction.status='FAILED_CLOSED',
    x=>x.transaction.receipt_sha256='b'.repeat(64),x=>x.transaction.revision++,x=>x.journal.revision++,
    x=>x.state.latest_deployment_transaction_state.revision++,
    x=>x.state.latest_deployment_transaction_state.status='FAILED_CLOSED',
    x=>x.state.latest_deployment_transaction_state.transaction_id='OTHER',
    x=>x.state.latest_deployment_transaction_state.fence++,
    x=>x.state.latest_deployment_transaction_state.receipt_sha256='b'.repeat(64)];
  for(const edit of edits){const x={state:structuredClone(state),transaction:{...transaction},journal:{revision:13}};
    edit(x);assert.throws(()=>run(x.state,x.transaction,x.journal),/V2_BUNDLE_TRANSACTION_PREDECESSOR_IDENTITY/);}
  assert.deepEqual(state,original);
  const noHistory=structuredClone(state);delete noHistory.last_failed_transaction_closure;
  assert.doesNotThrow(()=>run(noHistory));
  console.log('V2_RETAINED_FAILED_COMPONENT '+JSON.stringify({negativeCases:edits.length,historyPreserved:true}));
});
test('V2 current FAILED_CLOSED retains exact control receipt fence and revision',()=>{
  const source=fs.readFileSync(new URL('../krm-v2-authority.mjs',import.meta.url),'utf8');
  const start=source.indexOf('  const marker=state.last_failed_transaction_closure');
  const clause=source.slice(start,source.indexOf('  return releaseReceiptIdentity(d);',start));
  const check=new Function('state','product','transaction','journal','last','requireFact',clause);
  const need=(ok,code)=>{if(!ok)throw Error('V2_'+code);},product={deploy_id:'FINAL',fence:35,receipt_sha256:'a'.repeat(64)};
  const transaction={transaction_id:'FAILED',fence:36,status:'FAILED_CLOSED',revision:4,receipt_sha256:'b'.repeat(64)};
  const state={fencing_generation:36,latest_deployment_transaction_state:{...transaction},
    last_failed_transaction_closure:{transaction_id:'FAILED',fencing_generation:36,terminal_receipt:{sha256:transaction.receipt_sha256}}};
  const run=(s=state,t=transaction)=>check(s,product,t,{revision:13},null,need);
  assert.doesNotThrow(()=>run());
  const edits=[x=>x.transaction.status='FINALIZED',x=>x.transaction.transaction_id=product.deploy_id,
    x=>x.transaction.receipt_sha256=product.receipt_sha256,x=>x.transaction.fence++,x=>x.transaction.revision++,
    x=>x.state.last_failed_transaction_closure.fencing_generation--,
    x=>x.state.last_failed_transaction_closure.fencing_generation++,
    x=>x.state.last_failed_transaction_closure.terminal_receipt.sha256='c'.repeat(64),
    x=>x.state.latest_deployment_transaction_state.receipt_sha256='c'.repeat(64),
    x=>x.state.latest_deployment_transaction_state.revision++,x=>x.state.latest_deployment_transaction_state.fence++,
    x=>x.state.latest_deployment_transaction_state.transaction_id='FOREIGN',
    x=>x.state.latest_deployment_transaction_state.status='FINALIZED'];
  for(const edit of edits){const x={state:structuredClone(state),transaction:{...transaction}};edit(x);
    assert.throws(()=>run(x.state,x.transaction),/V2_BUNDLE_TRANSACTION_PREDECESSOR_IDENTITY/);}
  console.log('V2_CURRENT_FAILED_COMPONENT '+JSON.stringify({negativeCases:edits.length,productJournalRevisionDistinct:true}));
});
function cutover(f){
  const d=structuredClone(f.m.release_data);
  d.cutover={schema_version:'krm-canonical-cutover-v2',product_version:'test-'+d.release_id,executor_exact_sha:toolSha,
    sql_identity:dataHash(f.b.sql),config_identity:dataHash(f.b.config||[]),
    web_overlay_chain:[{transaction_id:d.predecessor.product.deploy_id,final_receipt_sha256:d.predecessor.product.receipt_sha256}],
    mutation_scope:['WEB'],bundle_sha256:null,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,
      preimages_sha256:dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))}};
  f.m.release_data=sealReleaseData(d);f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
  f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
  return f.m.release_data;
}
function authorized(d){
  return {authority:{schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:REPOSITORY,
    tooling_ref:TOOLING_REF,tooling_sha:toolSha,executor_schema:d.executor.schema_version,release_manifest_schema:d.schema_version,
    release_admissions:{[d.release_id]:{status:'ACTIVE',manifest_digest:d.digest,owner_task_id:d.owner_task_id,product_version:d.cutover.product_version}}},
    facts:{head:toolSha,remote_tooling_sha:toolSha,repository:REPOSITORY,clean:true,fingerprint:d.executor.sha256}};
}
test('canonical V2 authority validates exact tool SHA and separately approved declarative input',async t=>{
  const f=await fixture(t),d=cutover(f),{authority,facts}=authorized(d);
  assert.equal(validateToolingAuthority(d,authority,facts).executor_sha,toolSha);
  assert.equal(validateCutover(d).cutover.product_version,'test-V2_ONE');
});
for(const field of ['head','remote_tooling_sha','repository','fingerprint','clean'])test('reject changed tooling fact '+field,async t=>{
  const f=await fixture(t),d=cutover(f),{authority,facts}=authorized(d);facts[field]=field==='clean'?false:'wrong';
  assert.throws(()=>validateToolingAuthority(d,authority,facts));
});
for(const field of ['status','manifest_digest','owner_task_id','product_version'])test('reject changed admission '+field,async t=>{
  const f=await fixture(t),d=cutover(f),{authority,facts}=authorized(d);authority.release_admissions[d.release_id][field]='wrong';
  assert.throws(()=>validateToolingAuthority(d,authority,facts),/NOT_ADMITTED/);
});
for(const field of ['sql_identity','config_identity'])test('reject wrong live baseline '+field+' before lease',async t=>{
  const f=await fixture(t),d=cutover(f);d.cutover[field]='f'.repeat(64);f.m.release_data=sealReleaseData(d);
  f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;f.m.manifest_digest=manifestDigest(f.m);
  f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=hash(f.args.manifestFile);
  await assert.rejects(f.admit,/SQL_CONFIG/);assert.ok(!fs.existsSync(at(f.root,'.local/ro-stack/production-deployment-lease/lease.json')));
});
test('manifest schema digest and caller next-fence fields cannot bypass admission',async t=>{
  const f=await fixture(t),d=cutover(f);
  for(const change of [x=>x.schema_version='wrong',x=>x.inventory[0].sha256='0'.repeat(64),
    x=>x.predecessor.transaction.next_fence=1,x=>x.cutover.force=true]){
    const x=structuredClone(d);change(x);assert.throws(()=>validateCutover(x));
  }
  const x=structuredClone(d);x.predecessor.transaction.next_fence=1;assert.throws(()=>validateReleaseData(sealReleaseData(x)));
});
test('seal health acceptance and finalize share KRM state without Native lifecycle',async t=>{
  const f=await fixture(t),d=cutover(f),native=structuredClone(f.runtime.processes);
  await f.admit();const sealed=await executeG95({...f.args,action:'seal'});
  assert.equal(sealed.result,'SEALED');assert.equal(f.counters.deploy,0);
  const ready=read(at(f.root,STATE));assert.equal(ready.last_successful_product_version.deploy_id,d.predecessor.product.deploy_id);
  assert.equal(ready.latest_deployment_transaction_state.transaction_id,d.release_id);
  await f.apply();assert.equal((await executeG95({...f.args,action:'health'})).result,'HEALTH_PASS');
  f.accept();assert.equal((await executeG95({...f.args,action:'acceptance'})).product_promoted,false);
  await f.finish();await f.finish();
  const state=read(at(f.root,STATE)),r=read(at(f.newTx,'final-receipt.json'));
  assert.equal(state.last_successful_product_version.product_version,d.cutover.product_version);
  assert.equal(state.latest_deployment_transaction_state.status,'FINALIZED');
  assert.equal(r.executor_sha,toolSha);assert.equal(r.release_manifest_digest,d.digest);
  assert.deepEqual(f.runtime.processes,native);assert.equal(f.counters.deploy,1);
});
test('canonical composite verifier accepts sealed V2 overlay and preserves consumed failed fence',async t=>{
  const f=await fixture(t),d=cutover(f);await f.admit();await f.apply();f.accept();await f.finish();
  const o=webOverlayReferences(f.root,d.release_id),spec={final_receipt_sha256:f.b.product.final_receipt.sha256,
    web_overlays:[{transaction_id:d.release_id,final_receipt_sha256:o.final_receipt.sha256}]};
  const verify=()=>verifyWebOverlayChain({spec,overlays:[o],load:r=>verifyReference(f.root,r),base:f.b.product.transaction_id,
    baseRelease:f.b.release,baseFence:12,baseFiles:f.b.baseline,closureOptions:{testMode:true,pins:f.pins}});
  assert.equal(verify().last.fence,14);assert.equal(verify().last.transaction_id,d.release_id);
  const r=read(at(f.newTx,'final-receipt.json'));r.executor_sha='f'.repeat(40);
  f.write(f.newTx,'final-receipt.json',r);assert.throws(verify);
});
const pins=KRM.assets.additional_paths.filter(r=>r.relative_path.endsWith('.mp4'));
function media(){
  const files=pins.map(r=>({path:r.relative_path,relative_path:r.relative_path,size:r.size,sha256:r.sha256,
    candidate_sha256:r.sha256,production_preimage:'PRESENT',production_preimage_sha256:r.sha256,source_class:'PRIVATE_ASSET_RELEASE'}));
  return {promotion_mode:'KRM_DECLARATIVE_WEB_V2',asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,
    asset_manifest_sha256:KRM.assets.manifest_sha256,web_only_governance:{assets_changed:false,asset_sha:KRM.assets.git_sha},
    release_data:{kind:'WEB_ONLY',sources:{assets:{sha:KRM.assets.git_sha}},changes:[],
      private_assets:{package_sha256:KRM.assets.package_sha256,manifest_sha256:KRM.assets.manifest_sha256}},files};
}
test('V2 inherits all 21 exact MP4 pins with no generic extension relaxation',()=>{
  const m=media();assert.equal(pins.length,21);for(const r of m.files)assert.equal(webPath(r.path,m),r.path);
  assert.throws(()=>webPath('ops/ro-stack/dashboard/assets/unregistered.mp4',m),/UNAUTHORIZED/);
});
for(const [name,change] of [
  ['hash',m=>m.files[0].sha256='0'.repeat(64)],['size',m=>m.files[0].size++],
  ['class',m=>m.files[0].source_class='GIT_SOURCE'],['preimage',m=>m.files[0].production_preimage='ABSENT'],
  ['asset package',m=>m.asset_package_sha256='0'.repeat(64)],['rename',m=>m.files[0].relative_path+='x'],
  ['add/delete/mutate',m=>m.release_data.changes.push({path:m.files[0].path,operation:'DELETE'})],
  ['assets flag',m=>m.web_only_governance.assets_changed=true]
])test('V2 MP4 rejects '+name,()=>{const m=media(),p=m.files[0].path;change(m);assert.throws(()=>webPath(p,m));});
for(const [script,args] of [
  ['krm-release-executor.mjs',['--action','apply','--execute','true']],
  ['krm-release-executor.mjs',['--action','g95-apply','--execute','true']],
  ['production-deployment-state.mjs',['--action','acquire']],
  ['deploy-native-candidate.mjs',['--action','krm-apply','--execute','true']],
  ['native-candidate-amendment.mjs',['--action','amend','--execute','true']],
  ['native-candidate-amendment-v2.mjs',['--action','deploy','--execute','true']],
  ['native-runtime-contract-artifact.mjs',['--action','deploy','--execute','true']],
  ['native-start-farm-supply-contract.mjs',['--action','deploy','--execute','true']],
  ['native-supply-command-contract.mjs',['--action','deploy','--execute','true']],
  ['native-world-teleport-policy-contract.mjs',['--action','deploy','--execute','true']],
  ['amend-failed-web-manifest.mjs',['--action','amend','--execute','true']],
  ['post-debt-governed-successor.mjs',['--action','execute','--execute','true']]
])test('legacy direct CLI rejects before touching an isolated root: '+script+' '+args[1],async t=>{
  const f=await fixture(t),before=hash(at(f.root,STATE));
  const r=spawnSync(process.execPath,[path.join(root,'ops/ro-stack',script),...args,'--production-root',f.root,
    '--owner',f.args.owner,'--transaction',f.args.transactionId,'--manifest',f.args.manifestFile],{encoding:'utf8',windowsHide:true});
  assert.notEqual(r.status,0);assert.match(r.stdout+r.stderr,/V2_LEGACY_ENTRY_NOT_DEPLOYABLE/);
  assert.equal(hash(at(f.root,STATE)),before);
});
test('bottom Dashboard script rejects direct Production mode and guard APIs reject non-temp roots',async t=>{
  const f=await fixture(t),before=hash(at(f.root,STATE));
  const r=spawnSync('powershell.exe',['-NoProfile','-File',path.join(root,'ops/ro-stack/deploy-dashboard-manifest.ps1'),
    '-Deploy','-ProductionRoot',f.root,'-Manifest',f.args.manifestFile,'-OwnerTaskId',f.args.owner],
    {encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true});
  assert.notEqual(r.status,0);assert.match(r.stdout+r.stderr,/V2_LEGACY_ENTRY_NOT_DEPLOYABLE/);
  assert.equal(hash(at(f.root,STATE)),before);assert.throws(()=>legacyIsolatedOnly(root),/LEGACY/);
});

test('retained legacy mutation exports cannot write outside isolated temp roots',async()=>{
  await assert.rejects(executeNative({root}),/LEGACY/);
  for(const call of [()=>archiveFailedNativeOperation({root}),()=>finalizeRunningNativeStage({root}),()=>commitAcceptedBaseline(root)])
    assert.throws(call,/LEGACY/);
});

test('historical amendment and reconciliation mutators require isolated roots or are retired',async()=>{
  const native=await import('../native-candidate-amendment.mjs'),chain=await import('../native-amendment-chain.mjs');
  const command=await import('../native-command-contract-amendment.mjs'),web=await import('../amend-active-web-candidate.mjs');
  const config=await import('../reconcile-active-runtime-config.mjs'),final=await import('../finalize-recovered-runtime-config.mjs');
  const metadata=await import('../reconcile-ci824-native-baseline-metadata.mjs');
  const artifact=await import('../native-runtime-contract-artifact.mjs');
  for(const call of [()=>artifact.deployContractArtifact({prodRoot:root}),
    ()=>artifact.replaceContractImage({target:path.join(root,'not-a-target')}),
    ()=>artifact.restoreContractPreimage({target:path.join(root,'not-a-target')})])assert.throws(call,/LEGACY/);
  for(const call of [()=>native.applyNativeAmendment({f:{dir:path.join(root,'.local/ro-stack')},input:{}}),
    ()=>native.amendmentAdapter(root),()=>chain.applyNextNativeAmendment(root),()=>web.applyAmendmentPlan(root),
    ()=>config.dashboardServiceAdapter(root),()=>final.finalizeRecoveredRuntimeConfig({root,execute:true})])assert.throws(call,/LEGACY/);
  for(const call of [()=>native.deployAmendedNative({root}),()=>native.restoreIntermediateNative({root}),
    ()=>native.gracefulShutdownCycle({root}),()=>command.deployCommandContractAmendment({root}),
    ()=>config.reconcileActiveRuntimeConfig({root,execute:true}),()=>metadata.execute()])await assert.rejects(call,/LEGACY/);
});

test('two V2 overlays delete then re-add a path through canonical PowerShell and preserve the newer composite',async t=>{
  const f=await fixture(t),retired='ops/ro-stack/dashboard/retired.css';
  fs.writeFileSync(at(f.root,retired),'body {color:red}');const oldHash=hash(at(f.root,retired));
  f.b.baseline.push({path:retired,sha256:oldHash,source_class:'GIT_SOURCE'});
  const originalBase=structuredClone(f.b.baseline),baseReceipt=f.b.product.final_receipt.sha256,baseId=f.b.product.transaction_id;
  for(const r of f.m.files)if(f.profile.paths.includes(r.path)){
    const content=r.path.endsWith('.html')?'<!doctype html><p>fixture</p>':r.path.endsWith('.css')?'body {color:blue}':'export const fixture = 1;';
    fs.writeFileSync(at(f.stage,r.path),content);r.sha256=hash(at(f.stage,r.path));r.candidate_sha256=r.sha256;r.size=Buffer.byteLength(content);
  }
  f.configure('V2_DELETE','a'.repeat(40));
  f.m.release_data.changes.push({path:retired,operation:'DELETE',before_sha256:oldHash,after_sha256:null});
  f.m.removed_files=f.m.release_data.changes.filter(x=>x.operation==='DELETE');cutover(f);
  for(const [i,n] of ['login','char','map'].entries()){f.runtime.pids[n]=11+i;f.runtime.processes[n].pid=11+i;f.runtime.native_port_owners[n]=[11+i];}
  f.adapter.deploy=async intent=>{
    g95PayloadGate({...f.args,phase:'web'});
    const r=spawnSync('powershell.exe',['-NoProfile','-File',path.join(root,'ops/ro-stack/deploy-dashboard-manifest.ps1'),
      '-TestMode','-Deploy','-Manifest',f.args.manifestFile,'-ProductionRoot',f.root,'-OwnerTaskId',f.args.owner,
      '-V2TestRunRoot',at(f.root,intent.run_root)],{encoding:'utf8',env:windowsPowerShellEnv(),windowsHide:true,timeout:60000});
    assert.equal(r.status,0,r.stdout+r.stderr);
  };
  await f.admit();await f.apply();f.accept();await f.finish();assert.ok(!fs.existsSync(at(f.root,retired)));
  const first=webOverlayReferences(f.root,'V2_DELETE');
  const verify=overlays=>verifyWebOverlayChain({spec:{final_receipt_sha256:baseReceipt,web_overlays:overlays.map(o=>({transaction_id:o.transaction_id,final_receipt_sha256:o.final_receipt.sha256}))},
    overlays,load:r=>verifyReference(f.root,r),base:baseId,baseRelease:f.b.release,baseFence:12,baseFiles:originalBase,closureOptions:{testMode:true,pins:f.pins}});
  const one=verify([first]);assert.ok(one.removed.includes(retired));assert.equal(one.last.fence,14);
  const stale={...f.args};
  f.b.state=read(at(f.root,STATE));f.b.state_sha256=hash(at(f.root,STATE));f.b.current_fence=14;
  f.b.baseline=one.files;f.b.product=one.last;f.b.transaction={transaction_id:'V2_DELETE',fence:14,revision:3,status:'FINALIZED',receipt_sha256:first.final_receipt.sha256};
  f.b.failed_closure=null;f.b.history=[first.final_receipt];f.b.absent=one.absent;
  f.profile.paths=[retired];f.profile.replaced=[];f.profile.added=[retired];
  for(const r of f.m.files){r.production_preimage='PRESENT';r.production_preimage_sha256=r.sha256;}
  fs.writeFileSync(at(f.stage,retired),'body {color:green}');const nextHash=hash(at(f.stage,retired));
  f.m.files.push({path:retired,relative_path:retired,source_class:'GIT_SOURCE',size:fs.statSync(at(f.stage,retired)).size,
    sha256:nextHash,candidate_sha256:nextHash,production_preimage:'ABSENT',production_preimage_sha256:null});
  f.m.removed_files=[];f.m.file_count=f.m.files.length;f.configure('V2_READD','b'.repeat(40));cutover(f);
  await f.admit();await f.apply();f.accept();await f.finish();
  const two=verify([first,webOverlayReferences(f.root,'V2_READD')]);
  assert.equal(two.last.fence,15);assert.equal(two.files.filter(r=>r.path===retired).length,1);
  assert.equal(two.files.find(r=>r.path===retired).sha256,nextHash);assert.ok(!two.absent.some(r=>r.path===retired));
  await assert.rejects(executeG95({...stale,action:'rollback'}));assert.equal(hash(at(f.root,retired)),nextHash);
});
test('V2 Native SQL Config bundle uses existing rollover apply and finalize with exact identity rejection',async t=>{
  const f=await rolloverFixture({terminal:true,initialFence:0});
  t.after(()=>{f.restoreSpec();assert.equal(path.dirname(f.base),fs.realpathSync.native(os.tmpdir()));fs.rmSync(f.base,{recursive:true,force:true});});
  const b=f.successorBundle,dir=f.successorRoot,p=b.predecessor,m=verifyReference(dir,b.manifest),old=read(at(f.root,STATE)),oldBundle=read(at(f.oldTx,'bundle/bundle.json'));
  const sources=Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:'https://github.com/example/'+k+'.git',ref:'refs/heads/accepted',
    sha:b.release[k==='assets'?'asset_sha':k+'_sha']} ]));
  const inventory=[...b.native.map(x=>({...x,source_class:'NATIVE_BINARY'})),...b.files].map(x=>({path:x.path,sha256:x.sha256,
    size:fs.statSync(at(dir,x.source)).size,source_class:x.source_class}));
  const d=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:f.opts.transactionId,owner_task_id:f.opts.owner,kind:'NATIVE_SUCCESSOR',
    executor:{schema_version:EXECUTOR_SCHEMA,sha256:fixedExecutorIdentity(root).sha256,adapter:'canonical-krm-native'},sources,
    predecessor:{product:{deploy_id:p.transaction_id,fence:0,receipt_sha256:p.terminal.final_receipt.sha256,
      inventory_sha256:dataHash(oldBundle.files.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
      native_sha:oldBundle.release.native_sha,asset_sha:oldBundle.release.asset_sha},transaction:{transaction_id:p.transaction_id,fence:0,
      revision:f.oldJournal.revision,status:'FINALIZED',receipt_sha256:p.terminal.final_receipt.sha256}},inventory,changes:[],
    private_assets:{manifest_sha256:m.asset_manifest_sha256,package_sha256:m.asset_package_sha256,
      required_paths:inventory.filter(x=>x.source_class==='PRIVATE_ASSET_RELEASE').map(x=>x.path)},
    database:{policy:'EXPAND',schema_before:'a'.repeat(64),schema_after:'b'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},cutover:{schema_version:'krm-canonical-cutover-v2',
      product_version:'native-sql-config',executor_exact_sha:toolSha,sql_identity:dataHash(b.sql),config_identity:dataHash(b.config||[]),web_overlay_chain:[],
      mutation_scope:[...new Set(stagesFor(b).filter(s=>!adoptsStage(b,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))],
      bundle_sha256:f.opts.bundleSha256,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(b.rollback)}}});
  assertBundleRelease(d,b,f.opts.bundleSha256,m,dir);
  const mixed=structuredClone(d);
  for(const row of mixed.inventory)row.sha256=row.sha256.toLowerCase();
  assertBundleRelease(sealReleaseData(mixed),b,f.opts.bundleSha256,m,dir);
  const wrong=structuredClone(mixed);wrong.inventory[0].sha256='0'.repeat(64);
  assert.throws(()=>assertBundleRelease(sealReleaseData(wrong),b,f.opts.bundleSha256,m,dir),/BUNDLE_COMPLETE_INVENTORY/);
  for(const mutate of [x=>x.sources.native.sha='f'.repeat(40),x=>x.sources.assets.sha='f'.repeat(40),
    x=>x.cutover.sql_identity='f'.repeat(64),x=>x.cutover.config_identity='f'.repeat(64),
    x=>x.predecessor.product.deploy_id='OLD',x=>x.predecessor.product.receipt_sha256='f'.repeat(64),
    x=>x.predecessor.product.inventory_sha256='f'.repeat(64),x=>x.predecessor.transaction.revision++,
    x=>x.predecessor.transaction.receipt_sha256='f'.repeat(64),x=>x.inventory[0].sha256='f'.repeat(64),
    x=>x.private_assets.package_sha256='f'.repeat(64),x=>x.cutover.mutation_scope=['WEB']]){
    const changed=structuredClone(d);mutate(changed);assert.throws(()=>assertBundleRelease(sealReleaseData(changed),b,f.opts.bundleSha256,m,dir));
  }
  const releaseFile=at(f.base,'v2-release.json');writeNew(releaseFile,d);
  const opts={...f.opts,releaseFile,releaseSha256:hash(releaseFile)};
  assert.equal(old.fencing_generation,0);
  await executeKrm({...opts,action:'rollover'});
  assert.equal(read(at(f.root,STATE)).last_successful_product_version.deploy_id,p.transaction_id);
  assert.equal(read(at(f.root,STATE)).latest_deployment_transaction_state.transaction_id,d.release_id);
  const accepted=f.acceptance();
  assert.equal((await executeKrm({...opts,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...opts,action:'acceptance',...accepted})).product_promoted,false);
  await executeKrm({...opts,action:'finalize',...accepted});
  const state=read(at(f.root,STATE)),receipt=read(at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId+'/final-receipt.json'));
  assert.equal(state.fencing_generation,1);assert.equal(state.last_successful_product_version.product_version,'native-sql-config');
  assert.equal(receipt.receipt_identity.EXECUTOR_SHA,toolSha);assert.equal(receipt.receipt_identity.MANIFEST_DIGEST,d.digest);
  assert.equal(state.deployment_lease,'RELEASED');assert.equal(state.pending_krm_transaction,null);
});
