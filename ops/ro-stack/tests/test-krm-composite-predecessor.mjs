import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {sealPredecessorObjects,verifyBundle} from '../krm-release-bundle.mjs';
import {inspectAppliedRolloverHistory,precheckCompositePredecessor} from '../krm-rollover-admission.mjs';
import {sealReleaseData,dataHash} from '../krm-release-data.mjs';
import {recoveryFixture,f34Fixture} from './test-krm-g95-postapply-closure.mjs';
import {fixture as huntRecoveryFixture} from './test-krm-hunt-postapply-closure.mjs';
import {BUNDLE_V2} from '../krm-executor-contract.mjs';
import {bindFixtureCutover} from './test-krm-g95-postapply-closure.mjs';
import {readWebPredecessorBaseline,readWebSqlState} from '../krm-web-only-executor.mjs';
import {readV2InheritedAssetProof,assertV2InheritedAssetSet} from '../krm-web-only-admission.mjs';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,writeNew,atomic,reference,STATE,verifyKrmFinalReceipt,predecessorNextFence,
  verifyWebOverlayChain,webOverlayReferences,assertCompositeState,verifiedPredecessorNextFence } from '../krm-executor-contract.mjs';
import { manifestDigest } from '../web-complete-manifest.mjs';
import { KRM_LEASE,KRM_PENDING } from '../krm-successor-contract.mjs';
import { KRM,krmRetiredAssetPaths } from '../krm-release-identity.mjs';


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

// G8L-89 composite predecessor: FINALIZED KRM base + Web-only overlay(s).
const WEB='ops/ro-stack/dashboard/app.js';
const KEYS=['final_receipt','closed','lease_released','dashboard_receipt'];
const put=(file,bytes)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return hash(file);};

// Promote Web-only overlays directly on the isolated Production root, the way
// the out-of-band login deploy did, then re-seal the successor bundle over them.
async function compositeFixture(t,{schema='web-only-login-final-v1',count=1,spec=true}={}) {
  const f=await rolloverFixture({terminal:true});ownFixture(t,f);
  const b=f.successorBundle,dir=f.successorRoot,oldBundle=read(at(f.oldTx,'bundle/bundle.json'));
  const baseFence=f.oldJournal.lease.fencing_generation??0,baseTx=f.oldOpts.transactionId;
  let state=read(at(f.root,STATE)),previous=baseTx,fence=baseFence;
  const overlays=[];
  for(let i=1;i<=count;i++) {
    const tx='ISOLATED_WEB_OVERLAY_'+i,txDir='.local/ro-stack/krm-transactions/'+tx+'/';
    const before=hash(at(f.root,WEB)),after=put(at(f.root,WEB),'overlay-'+i+'-app.js');
    const webSha=(String(i)+'abcdef').repeat(10).slice(0,40);
    const dash='.local/ro-stack/dashboard/deploy-receipts/manifest-'+String(i).padStart(32,'0')+'/deploy-receipt.json';
    writeNew(at(f.root,dash),{mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',test_mode:false,
      candidate_commit:webSha,web_git_sha:webSha,native_git_sha:oldBundle.release.native_sha,owner_task_id:'overlay-owner',
      files_changed:[WEB],files:[{path:WEB,production_preimage_sha256:before,candidate_sha256:after}],
      native_pids_before:[11,12,13],native_pids_after:[11,12,13],rollback_performed:false});
    const receipt={schema_version:schema,deploy_id:tx,transaction_id:tx,result:'PROMOTED',predecessor:previous,
      lease_id:'overlay-lease-'+i,owner_task_id:'overlay-owner',web_git_sha:webSha,native_git_sha:oldBundle.release.native_sha,
      asset_git_sha:oldBundle.release.asset_sha,web_changed:true,native_changed:false,native_restart:false,assets_changed:false,
      sql_changed:false,config_changed:false,files:[{path:WEB,sha256:after}],dashboard_deploy_receipt:dash,
      openkore_runtime_count:0,health:'PASS',live_acceptance_results:{pass:true},fencing_generation:fence+1};
    writeNew(at(f.root,txDir+'final-receipt.json'),receipt);
    const finalHash=hash(at(f.root,txDir+'final-receipt.json'));
    writeNew(at(f.root,txDir+'lease-released.json'),{transaction_id:tx,lease_id:receipt.lease_id,final_receipt_sha256:finalHash});
    writeNew(at(f.root,txDir+'closed.json'),{transaction_id:tx,status:'CLOSED'});
    state={...state,current_deploy_id:tx,current_web_git_sha:webSha,current_native_git_sha:oldBundle.release.native_sha,
      current_asset_git_sha:oldBundle.release.asset_sha,deployment_disposition:'PROMOTED',deployment_lease:'RELEASED',
      production_drift:'CLOSED',pending_krm_transaction:null,fencing_generation:fence+1,
      last_deploy_receipt:txDir+'final-receipt.json',last_deploy_receipt_sha256:finalHash};
    atomic(at(f.root,STATE),state);
    overlays.push({tx,finalHash});previous=tx;fence++;
  }
  const current=hash(at(f.root,WEB));
  for(const r of b.files)if(r.path===WEB)r.preimage_sha256=current;
  b.rollback.web_preimages=b.rollback.web_preimages.map(r=>r.path===WEB?{...r,sha256:current}:r);
  const m=read(at(dir,'manifest.json'));
  m.files=m.files.map(r=>r.path===WEB?{...r,production_preimage_sha256:current}:r);m.manifest_digest=manifestDigest(m);
  atomic(at(dir,'manifest.json'),m);b.manifest=reference(dir,at(dir,'manifest.json'));
  atomic(at(dir,'baseline.json'),state);b.baseline=reference(dir,at(dir,'baseline.json'));b.baseline_sha256=b.baseline.sha256;
  const sealedState='predecessor-evidence/'+STATE;fs.writeFileSync(at(dir,sealedState),JSON.stringify(state,null,2)+'\n');
  b.predecessor.state={path:sealedState,sha256:hash(at(dir,sealedState)),original_path:STATE};
  const proofOverlays=overlays.map(o=>webOverlayReferences(f.root,o.tx));
  const seal=ref=>{const p='predecessor-evidence/'+ref.path;fs.mkdirSync(path.dirname(at(dir,p)),{recursive:true});
    fs.copyFileSync(at(f.root,ref.path),at(dir,p));return {path:p,sha256:ref.sha256,original_path:ref.path};};
  b.predecessor.web_overlays=proofOverlays.map(o=>{const x={transaction_id:o.transaction_id};
    for(const k of KEYS){x[k]=seal(o[k]);b.predecessor.history.push(x[k]);}
    return x;});
  const proof=read(at(dir,'preflight.json'));
  proof.predecessor={...proof.predecessor,state:{path:STATE,sha256:b.predecessor.state.sha256},web_overlays:proofOverlays,
    history:[...proof.predecessor.history,...proofOverlays.flatMap(o=>KEYS.map(k=>o[k]))]};
  proof.admission_manifest_sha256=b.manifest.sha256;proof.rollback_plan=b.rollback;
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));
  if(spec)KRM.rollover.predecessor.web_overlays=overlays.map(o=>({transaction_id:o.tx,final_receipt_sha256:o.finalHash}));
  f.reseal();
  return {...f,baseFence,baseTx,overlays,overlayFence:fence};
}
const rejects=async(f,pattern=/KRM_/)=>{
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),pattern);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(read(at(f.root,STATE)).production_drift,'CLOSED');
};

function directRelease(f){
  const b=read(at(f.oldTx,'bundle/bundle.json')),j=read(at(f.oldTx,'journal.json')),
    receipt=reference(f.root,at(f.oldTx,'final-receipt.json')),fence=j.lease.fencing_generation,
    inventory=b.files.map(r=>({path:r.path,sha256:r.sha256.toUpperCase(),size:fs.statSync(at(f.root,r.path)).size,source_class:r.source_class}));
  const source=sha=>({repository:'https://github.com/example/source.git',ref:'refs/heads/main',sha});
  return sealReleaseData({schema_version:'krm-release-data-v2',release_id:'G106_DIRECT_TEST',owner_task_id:'TEST',kind:'WEB_ONLY',
    executor:{schema_version:'krm-fixed-executor-v2',sha256:'A'.repeat(64),adapter:'canonical-dashboard'},
    sources:{web:source(b.release.web_sha),native:source(b.release.native_sha),assets:source(b.release.asset_sha)},
    predecessor:{product:{deploy_id:f.oldOpts.transactionId,fence,receipt_sha256:receipt.sha256,
      inventory_sha256:dataHash(inventory.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
      native_sha:b.release.native_sha,asset_sha:b.release.asset_sha},
    transaction:{transaction_id:f.oldOpts.transactionId,fence,revision:j.revision,status:'FINALIZED',receipt_sha256:receipt.sha256}},
    inventory,changes:[],private_assets:{manifest_sha256:'B'.repeat(64),package_sha256:'C'.repeat(64),
      required_paths:inventory.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},
    database:{policy:'RETAIN',schema_before:'D'.repeat(64),schema_after:'D'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},
    acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']},
    cutover:{web_overlay_chain:[],sql_identity:dataHash(b.sql),config_identity:dataHash(b.config||[])}});
}

test('G106 direct finalized baseline authenticates current product without an overlay',async t=>{
  const f=ownFixture(t,await rolloverFixture({terminal:true}));
  // Use the nearest actual fenced successor produced by the existing isolated
  // executor fixture; the legacy seed has no fencing_generation field.
  await executeKrm({...f.opts,action:'rollover'});
  await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  f.oldOpts={...f.opts};f.oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  const d=directRelease(f);
  const call=releaseData=>precheckCompositePredecessor(f.root,[],{details:true,releaseData,closureOptions:{testMode:true}});
  const valid=call(d);assert.equal(valid.pass,true);assert.equal(valid.authority.direct,true);
  assert.deepEqual(valid.web_overlays,[]);assert.deepEqual(valid.authority.overlays,[]);
  assert.equal(valid.authority.chain.last.transaction_id,f.oldOpts.transactionId);
  assert.equal(valid.next_fence,d.predecessor.product.fence+1);
  assert.ok(valid.authority.terminal.final_receipt);assert.equal(valid.authority.history_contract.rollover.evidence_closure,'ACCEPTED_BASELINE_V1');
  await t.test('explicit current release is independent of historical hardcoded base',()=>{
    const prior=KRM.rollover.predecessor;try{KRM.rollover.predecessor={terminal:'APPLIED',transaction_id:'STALE'};assert.equal(call(d).pass,true);}
    finally{KRM.rollover.predecessor=prior;}
  });
  const edits={
    'wrong predecessor':x=>{x.predecessor.product.deploy_id=x.predecessor.transaction.transaction_id='WRONG';},
    'changed receipt':x=>{x.predecessor.product.receipt_sha256=x.predecessor.transaction.receipt_sha256='A'.repeat(64);},
    'wrong product fence':x=>{x.predecessor.product.fence++;x.predecessor.transaction.fence++;},
    'wrong revision':x=>x.predecessor.transaction.revision++,
    'nonterminal declaration':x=>x.predecessor.transaction.status='ABORTED',
    'wrong inventory':x=>x.predecessor.product.inventory_sha256='B'.repeat(64),
    'wrong SQL identity':x=>x.cutover.sql_identity='B'.repeat(64),
    'wrong config identity':x=>x.cutover.config_identity='B'.repeat(64),
    'wrong Native identity':x=>x.predecessor.product.native_sha=x.sources.native.sha='f'.repeat(40),
    'hidden overlay':x=>x.cutover.web_overlay_chain=[{transaction_id:'UNDECLARED',final_receipt_sha256:'B'.repeat(64)}],
  };
  for(const [name,edit] of Object.entries(edits))await t.test(name,()=>{
    const changed=structuredClone(d);edit(changed);assert.throws(()=>call(sealReleaseData(changed)),/KRM_|V2_|ENOENT/);
  });
  const files=[
    ['altered final receipt',at(f.oldTx,'final-receipt.json'),x=>({...x,result:'REJECTED'})],
    ['altered bundle',at(f.oldTx,'bundle/bundle.json'),x=>({...x,release:{...x.release,web_sha:'e'.repeat(40)}})],
    ['nonterminal journal',at(f.oldTx,'journal.json'),x=>({...x,status:'APPLIED'})],
    ['bad terminal fence',at(f.oldTx,'closed.json'),x=>({...x,fencing_generation:x.fencing_generation+1})],
    ['current state drift',at(f.root,STATE),x=>({...x,production_drift:'OPEN'})],
    ['current state fence drift',at(f.root,STATE),x=>({...x,fencing_generation:x.fencing_generation+1})],
  ];
  for(const [name,file,edit] of files)await t.test(name,()=>{
    const before=fs.readFileSync(file);try{atomic(file,edit(read(file)));assert.throws(()=>call(d),/KRM_/);}
    finally{fs.writeFileSync(file,before);}
  });
  for(const [name,file] of [['active shared lease',KRM_LEASE],['pending transaction',KRM_PENDING]])await t.test(name,()=>{
    const p=at(f.root,file);assert.equal(fs.existsSync(p),false);try{writeNew(p,{status:'ACTIVE'});assert.throws(()=>call(d),/KRM_TERMINAL_SHARED_LEASE_PRESENT/);}
    finally{fs.unlinkSync(p);}
  });
  await t.test('changed live payload is rejected',()=>{
    const p=at(f.root,valid.authority.base_bundle.native[0].path),before=fs.readFileSync(p);
    try{fs.writeFileSync(p,'changed');assert.throws(()=>call(d),/KRM_/);}finally{fs.writeFileSync(p,before);}
  });
  await t.test('zero overlay without release authority stays rejected',()=>{
    assert.throws(()=>precheckCompositePredecessor(f.root,[]),/KRM_WEB_OVERLAY_REQUIRES_FINALIZED_BASE/);
  });
});

test('G106 direct change preserves existing legitimate overlay admission',async t=>{
  const f=await compositeFixture(t),r=precheckCompositePredecessor(f.root,KRM.rollover.predecessor.web_overlays,{details:true,closureOptions:{testMode:true}});
  assert.equal(r.pass,true);assert.deepEqual(r.web_overlays,f.overlays.map(o=>o.tx));assert.equal(r.next_fence,f.overlayFence+1);
  assert.equal(r.authority.direct,undefined);
  const wrong=structuredClone(KRM.rollover.predecessor.web_overlays);wrong[0].final_receipt_sha256='f'.repeat(64);
  assert.throws(()=>precheckCompositePredecessor(f.root,wrong,{closureOptions:{testMode:true}}),/KRM_/);
});

test('KRM predecessor only: FINALIZED base still continues at base fence + 1',async t=>{
  const f=await rolloverFixture({terminal:true});ownFixture(t,f);
  const r=await executeKrm({...f.opts,action:'rollover'});
  assert.equal(r.fencing_generation,(f.oldJournal.lease.fencing_generation??0)+1);
});

test('KRM base + Web-only overlay: rollover fences after the overlay and finalizes with immutable overlay receipts',async t=>{
  const f=await compositeFixture(t);
  const receipts=f.successorBundle.predecessor.web_overlays.flatMap(o=>KEYS.map(k=>o[k]));
  const r=await executeKrm({...f.opts,action:'rollover'});
  assert.equal(r.result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(r.fencing_generation,f.baseFence+2);assert.equal(r.fencing_generation,f.overlayFence+1);
  const lease=read(at(f.root,KRM_LEASE));
  assert.equal(lease.fencing_generation,f.baseFence+2);assert.equal(lease.predecessor_transaction_id,f.baseTx);
  assert.equal(read(at(f.root,STATE)).fencing_generation,f.baseFence+2);
  const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(done.result,'FINALIZED');assert.equal(verifyKrmFinalReceipt(read(at(f.root,done.receipt.path)),f.root),true);
  const state=read(at(f.root,STATE));assert.equal(state.current_deploy_id,f.opts.transactionId);assert.equal(state.fencing_generation,f.baseFence+2);
  for(const ref of receipts)assert.equal(hash(at(f.root,ref.original_path)),ref.sha256);
});

test('two chained overlays fence after the last overlay',async t=>{
  const f=await compositeFixture(t,{count:2});
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).fencing_generation,f.baseFence+3);
});

test('fence 11 base + overlay fence 12 yields next fence 13, never a duplicate 12',()=>{
  const p={web_overlays:[{transaction_id:'CI824_WEB_LOGIN_SELECT_20260930_15'}]};
  assert.equal(predecessorNextFence(p,{fencing_generation:11}),13);
  assert.equal(predecessorNextFence({},{fencing_generation:11}),12);
  const refs={final_receipt:{path:'r',sha256:'a'.repeat(64),original_path:'.local/ro-stack/krm-transactions/O/final-receipt.json'},
    closed:{path:'c',sha256:'b'.repeat(64),original_path:'.local/ro-stack/krm-transactions/O/closed.json'},
    lease_released:{path:'l',sha256:'c'.repeat(64),original_path:'.local/ro-stack/krm-transactions/O/lease-released.json'},
    dashboard_receipt:{path:'d',sha256:'d'.repeat(64),original_path:'.local/ro-stack/dashboard/deploy-receipts/manifest-'+'0'.repeat(32)+'/deploy-receipt.json'}};
  const docs=fence=>({r:{schema_version:'web-only-login-final-v1',transaction_id:'O',deploy_id:'O',result:'PROMOTED',predecessor:'B',
    web_changed:true,native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false,
    web_git_sha:'f'.repeat(40),native_git_sha:'n',asset_git_sha:'s',fencing_generation:fence,health:'PASS',openkore_runtime_count:0,
    live_acceptance_results:{pass:true},lease_id:'L',owner_task_id:'o',dashboard_deploy_receipt:refs.dashboard_receipt.original_path,
    files:[{path:WEB,sha256:'e'.repeat(64)}]},c:{transaction_id:'O',status:'CLOSED'},
    l:{transaction_id:'O',lease_id:'L',final_receipt_sha256:'a'.repeat(64)},
    d:{mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',test_mode:false,candidate_commit:'f'.repeat(40),
      web_git_sha:'f'.repeat(40),native_git_sha:'n',rollback_performed:false,native_pids_before:[1],native_pids_after:[1],owner_task_id:'o',
      files_changed:[WEB],files:[{path:WEB,candidate_sha256:'e'.repeat(64),production_preimage_sha256:'9'.repeat(64)}]}});
  const run=fence=>{const d=docs(fence);return verifyWebOverlayChain({spec:{web_overlays:[{transaction_id:'O',final_receipt_sha256:'a'.repeat(64)}]},
    overlays:[{transaction_id:'O',...refs}],load:ref=>d[ref.path],base:'B',baseRelease:{native_sha:'n',asset_sha:'s'},baseFence:11,
    baseFiles:[{path:WEB,sha256:'9'.repeat(64),source_class:'GIT_SOURCE'}]});};
  const ok=run(12);assert.equal(ok.last.fence,12);assert.equal(ok.files[0].sha256,'E'.repeat(64));
  assert.throws(()=>run(11),/KRM_WEB_OVERLAY_RECEIPT_INVALID/);
  assert.throws(()=>run(13),/KRM_WEB_OVERLAY_RECEIPT_INVALID/);
});

test('overlay Web hash mismatch in Production rejects',async t=>{
  const f=await compositeFixture(t);fs.writeFileSync(at(f.root,WEB),'drifted-after-overlay');
  await rejects(f,/KRM_FILE_STATE_CHANGED:ops\/ro-stack\/dashboard\/app\.js/);
});

test('Native identity mismatch rejects',async t=>{
  const f=await compositeFixture(t);
  fs.appendFileSync(at(f.root,f.successorBundle.native[0].path),'drift');
  await rejects(f,/KRM_FILE_STATE_CHANGED:\.local\/ro-stack\/rathena/);
});

test('stale current_deploy_id (state still at the KRM base) rejects',async t=>{
  const f=await compositeFixture(t);
  atomic(at(f.root,STATE),{...read(at(f.root,STATE)),current_deploy_id:f.baseTx});
  await rejects(f);
});

test('sealed baseline naming the KRM base instead of the overlay rejects',async t=>{
  const f=await compositeFixture(t);
  const b=f.successorBundle,state={...read(at(f.successorRoot,'baseline.json')),current_deploy_id:f.baseTx};
  atomic(at(f.successorRoot,'baseline.json'),state);b.baseline=reference(f.successorRoot,at(f.successorRoot,'baseline.json'));
  b.baseline_sha256=b.baseline.sha256;f.reseal();
  await rejects(f,/KRM_/);
});

test('active shared lease rejects',async t=>{
  const f=await compositeFixture(t);
  writeNew(at(f.root,KRM_LEASE),{...f.oldJournal.lease,transaction_id:'foreign'});
  await assert.rejects(executeKrm({...f.opts,action:'rollover'}),/KRM_/);
  assert.equal(read(at(f.root,KRM_LEASE)).transaction_id,'foreign');assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
});

test('abandoned foreign handoff intent rejects until canonically cleaned',async t=>{
  const f=await compositeFixture(t);
  writeNew(at(f.root,'.local/ro-stack/krm-transactions/ABANDONED_S14/handoff.intent.json'),{transaction_id:'ABANDONED_S14'});
  await rejects(f,/KRM_COMPOSITE_FOREIGN_HANDOFF_INTENT/);
  // After canonical cancellation the evidence lives under cancelled/ and no longer blocks.
  const s14='.local/ro-stack/krm-transactions/ABANDONED_S14/';
  fs.mkdirSync(at(f.root,s14+'cancelled'));fs.renameSync(at(f.root,s14+'handoff.intent.json'),at(f.root,s14+'cancelled/handoff.intent.json'));
  writeNew(at(f.root,s14+'cancelled.json'),{schema_version:'krm-handoff-cancel-v1',transaction_id:'ABANDONED_S14'});
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).fencing_generation,f.baseFence+2);
});

test('missing Web deploy receipt rejects at admission',async t=>{
  const f=await compositeFixture(t);
  fs.rmSync(at(f.root,f.successorBundle.predecessor.web_overlays[0].dashboard_receipt.original_path));
  assert.throws(()=>webOverlayReferences(f.root,f.overlays[0].tx),/KRM_WEB_OVERLAY_RECEIPT_MISSING/);
  fs.rmSync(at(f.root,'.local/ro-stack/krm-transactions/'+f.overlays[0].tx+'/final-receipt.json'));
  assert.throws(()=>webOverlayReferences(f.root,f.overlays[0].tx),/KRM_WEB_OVERLAY_RECEIPT_MISSING/);
});

test('fake or unrecognized overlay schema rejects',async t=>{
  const f=await compositeFixture(t,{schema:'web-only-fake-v1'});
  await rejects(f,/KRM_WEB_OVERLAY_UNRECOGNIZED/);
});

test('overlay not authorized by the release contract rejects',async t=>{
  const f=await compositeFixture(t,{spec:false});
  await rejects(f,/KRM_WEB_OVERLAY_NOT_AUTHORIZED/);
});

test('admission refs bind the live overlay receipts and the effective Web preimage is the overlay bytes',async t=>{
  const f=await compositeFixture(t),oldBundle=read(at(f.oldTx,'bundle/bundle.json'));
  const overlays=f.overlays.map(o=>webOverlayReferences(f.root,o.tx));
  const chain=verifyWebOverlayChain({spec:KRM.rollover.predecessor,overlays,load:ref=>read(at(f.root,ref.path)),
    base:f.baseTx,baseRelease:oldBundle.release,baseFence:f.baseFence,baseFiles:oldBundle.files});
  assert.equal(chain.last.transaction_id,f.overlays.at(-1).tx);assert.equal(chain.last.fence,f.baseFence+1);
  assert.equal(chain.files.find(r=>r.path===WEB).sha256,hash(at(f.root,WEB)));
  assert.notEqual(oldBundle.files.find(r=>r.path===WEB).sha256,hash(at(f.root,WEB)));
  // A receipt whose promoted file does not chain from the KRM base bytes is rejected.
  const forged=structuredClone(oldBundle.files).map(r=>r.path===WEB?{...r,sha256:'0'.repeat(64)}:r);
  assert.throws(()=>verifyWebOverlayChain({spec:KRM.rollover.predecessor,overlays,load:ref=>read(at(f.root,ref.path)),
    base:f.baseTx,baseRelease:oldBundle.release,baseFence:f.baseFence,baseFiles:forged}),/KRM_WEB_OVERLAY_FILE_CHAIN_INVALID/);
});

test('a live foreign executor claim rejects; a dead claim is left for canonical reclaim',async t=>{
  const f=await compositeFixture(t),other='.local/ro-stack/krm-transactions/OTHER_TX/';
  writeNew(at(f.root,other+'journal.json'),{status:'FINALIZED'});
  writeNew(at(f.root,other+'executor.lock.json'),{pid:process.pid,token:'live',transaction_id:'OTHER_TX'});
  await rejects(f,/KRM_COMPOSITE_FOREIGN_EXECUTOR:OTHER_TX/);
  fs.rmSync(at(f.root,other+'executor.lock.json'));
  writeNew(at(f.root,other+'executor.lock.json'),{pid:2147483000,token:'dead',transaction_id:'OTHER_TX'});
  assert.equal((await executeKrm({...f.opts,action:'rollover'})).fencing_generation,f.baseFence+2);
  assert.ok(fs.existsSync(at(f.root,other+'executor.lock.json')));
});

// Live amendment: the last overlay's own files changed again after its receipt
// (user-approved Login/Select edits) and named login backgrounds were removed.
const JPG='public/ro/client/ui/original/login/t_login.jpg';
const amendDocs=()=>({r:{schema_version:'web-only-login-final-v1',transaction_id:'O',deploy_id:'O',result:'PROMOTED',predecessor:'B',
  web_changed:true,native_changed:false,native_restart:false,assets_changed:false,sql_changed:false,config_changed:false,
  web_git_sha:'f'.repeat(40),native_git_sha:'n',asset_git_sha:'s',fencing_generation:12,health:'PASS',openkore_runtime_count:0,
  live_acceptance_results:{pass:true},lease_id:'L',owner_task_id:'o',
  dashboard_deploy_receipt:'.local/ro-stack/dashboard/deploy-receipts/manifest-'+'0'.repeat(32)+'/deploy-receipt.json',
  files:[{path:WEB,sha256:'e'.repeat(64)}]},c:{transaction_id:'O',status:'CLOSED'},
  l:{transaction_id:'O',lease_id:'L',final_receipt_sha256:'a'.repeat(64)},
  d:{mode:'DEPLOY',result:'CANDIDATE_ACTIVE',final_state:'CANDIDATE_ACTIVE',test_mode:false,candidate_commit:'f'.repeat(40),
    web_git_sha:'f'.repeat(40),native_git_sha:'n',rollback_performed:false,native_pids_before:[1],native_pids_after:[1],owner_task_id:'o',
    files_changed:[WEB],files:[{path:WEB,candidate_sha256:'e'.repeat(64),production_preimage_sha256:'9'.repeat(64)}]}});
const amendRefs={final_receipt:{path:'r',sha256:'a'.repeat(64),original_path:'.local/ro-stack/krm-transactions/O/final-receipt.json'},
  closed:{path:'c',sha256:'b'.repeat(64),original_path:'.local/ro-stack/krm-transactions/O/closed.json'},
  lease_released:{path:'l',sha256:'c'.repeat(64),original_path:'.local/ro-stack/krm-transactions/O/lease-released.json'},
  dashboard_receipt:{path:'d',sha256:'d'.repeat(64),original_path:'.local/ro-stack/dashboard/deploy-receipts/manifest-'+'0'.repeat(32)+'/deploy-receipt.json'}};
const amendment=(over={})=>({schema_version:'krm-web-overlay-live-amendment-v1',overlay_transaction_id:'O',
  live_canonical_sha:'1'.repeat(40),files:[{path:WEB,sha256:'7'.repeat(64),receipt_sha256:'e'.repeat(64),source_lf_sha256:'6'.repeat(64)}],
  removed:[{path:JPG,predecessor_sha256:'5'.repeat(64)}],untracked_removed:['public/ro/client/ui/login-background-01.png'],...over});
const runAmend=a=>{const d=amendDocs();
  return verifyWebOverlayChain({spec:{web_overlays:[{transaction_id:'O',final_receipt_sha256:'a'.repeat(64),live_amendment:a}]},
    overlays:[{transaction_id:'O',...amendRefs}],load:ref=>d[ref.path],base:'B',baseRelease:{native_sha:'n',asset_sha:'s'},baseFence:11,
    baseFiles:[{path:WEB,sha256:'9'.repeat(64),source_class:'GIT_SOURCE'},
      {path:JPG,sha256:'5'.repeat(64),source_class:'PRIVATE_ASSET_RELEASE'}]});};

test('live amendment binds post-receipt bytes, drops the removed background, keeps fence 12',()=>{
  const c=runAmend(amendment());
  assert.equal(c.last.fence,12);assert.equal(c.last.live_canonical_sha,'1'.repeat(40));
  assert.deepEqual(c.files.map(r=>[r.path,r.sha256]),[[WEB,'7'.repeat(64)]]);
  assert.deepEqual(c.absent,[{path:JPG,sha256:null},{path:'public/ro/client/ui/login-background-01.png',sha256:null}]);
  assert.equal(predecessorNextFence({web_overlays:[{transaction_id:'O'}]},{fencing_generation:11}),13);
});
test('live amendment that does not start from the overlay receipt bytes rejects',()=>{
  assert.throws(()=>runAmend(amendment({files:[{path:WEB,sha256:'7'.repeat(64),receipt_sha256:'8'.repeat(64),
    source_lf_sha256:'6'.repeat(64)}]})),/KRM_WEB_OVERLAY_AMENDMENT_BASE_CHANGED/);
});
test('live amendment may not touch a file its overlay did not deliver',()=>{
  assert.throws(()=>runAmend(amendment({files:[{path:'ops/ro-stack/dashboard/styles.css',sha256:'7'.repeat(64),
    receipt_sha256:'e'.repeat(64),source_lf_sha256:'6'.repeat(64)}]})),/KRM_WEB_OVERLAY_AMENDMENT_INVALID/);
});
test('live amendment may remove only named login backgrounds, from exact base bytes',()=>{
  assert.throws(()=>runAmend(amendment({removed:[{path:'public/ro/client/ui/other.png',predecessor_sha256:'5'.repeat(64)}]})),
    /KRM_WEB_OVERLAY_AMENDMENT_INVALID/);
  assert.throws(()=>runAmend(amendment({untracked_removed:['ops/ro-stack/dashboard/app.js']})),/KRM_WEB_OVERLAY_AMENDMENT_INVALID/);
  assert.throws(()=>runAmend(amendment({removed:[{path:JPG,predecessor_sha256:'4'.repeat(64)}]})),/KRM_WEB_OVERLAY_AMENDMENT_BASE_CHANGED/);
});
test('live amendment bound to another overlay, a bad schema, or a missing source SHA rejects',()=>{
  assert.throws(()=>runAmend(amendment({overlay_transaction_id:'X'})),/KRM_WEB_OVERLAY_AMENDMENT_INVALID/);
  assert.throws(()=>runAmend(amendment({schema_version:'v0'})),/KRM_WEB_OVERLAY_AMENDMENT_INVALID/);
  assert.throws(()=>runAmend(amendment({live_canonical_sha:'short'})),/KRM_WEB_OVERLAY_AMENDMENT_INVALID/);
});
test('payload asset view retires only the last overlay amendment login backgrounds',()=>{
  const spec=removed=>({rollover:{predecessor:{web_overlays:[{transaction_id:'A'},
    {transaction_id:'O',live_amendment:amendment({removed})}]}}});
  assert.deepEqual(krmRetiredAssetPaths(spec([{path:JPG,predecessor_sha256:'5'.repeat(64)}])),[JPG]);
  assert.deepEqual(krmRetiredAssetPaths({rollover:{predecessor:{web_overlays:[{transaction_id:'O'}]}}}),[]);
  assert.deepEqual(krmRetiredAssetPaths({}),[]);
  assert.throws(()=>krmRetiredAssetPaths(spec([{path:'public/ro/client/ui/other.png'}])),/KRM_RETIRED_ASSET_INVALID/);
  assert.throws(()=>krmRetiredAssetPaths(spec([{path:JPG},{path:JPG}])),/KRM_RETIRED_ASSET_INVALID/);
  assert.deepEqual(krmRetiredAssetPaths(),KRM.rollover?.predecessor?.web_overlays?.at(-1)?.live_amendment?.removed?.map(x=>x.path)||[]);
});

test('rollover over a composite predecessor with a live amendment continues at the next fence',async t=>{
  const f=await compositeFixture(t);
  const receiptBytes=hash(at(f.root,WEB)),live=put(at(f.root,WEB),'post-receipt-approved-app.js');
  const a=amendment({overlay_transaction_id:f.overlays[0].tx,
    files:[{path:WEB,sha256:live,receipt_sha256:receiptBytes,source_lf_sha256:'6'.repeat(64)}],removed:[],untracked_removed:[]});
  KRM.rollover.predecessor.web_overlays[0].live_amendment=a;
  const b=f.successorBundle,dir=f.successorRoot;
  for(const r of b.files)if(r.path===WEB)r.preimage_sha256=live;
  b.rollback.web_preimages=b.rollback.web_preimages.map(r=>r.path===WEB?{...r,sha256:live}:r);
  const m=read(at(dir,'manifest.json'));m.files=m.files.map(r=>r.path===WEB?{...r,production_preimage_sha256:live}:r);
  m.manifest_digest=manifestDigest(m);atomic(at(dir,'manifest.json'),m);b.manifest=reference(dir,at(dir,'manifest.json'));
  b.predecessor.web_overlays[0].live_amendment=a;
  const proof=read(at(dir,'preflight.json'));proof.predecessor.web_overlays[0].live_amendment=a;
  proof.admission_manifest_sha256=b.manifest.sha256;proof.rollback_plan=b.rollback;
  atomic(at(dir,'preflight.json'),proof);b.preflight=reference(dir,at(dir,'preflight.json'));f.reseal();
  const r=await executeKrm({...f.opts,action:'rollover'});
  assert.equal(r.fencing_generation,f.baseFence+2);assert.equal(read(at(f.root,KRM_LEASE)).fencing_generation,f.baseFence+2);
});
test('the same post-receipt drift without a contract amendment still rejects',async t=>{
  const f=await compositeFixture(t);put(at(f.root,WEB),'post-receipt-unapproved-app.js');
  await rejects(f,/KRM_FILE_STATE_CHANGED:ops\/ro-stack\/dashboard\/app\.js/);
});


test('v2 flat evidence keeps exact composite overlay order and next fence',async t=>{
  const f=await compositeFixture(t,{count:2});useFlatPredecessor(f);
  const before=f.successorBundle.predecessor.web_overlays.map(o=>o.transaction_id);
  assert.deepEqual(before,f.overlays.map(o=>o.tx));
  const result=await executeKrm({...f.opts,action:'rollover'});
  assert.equal(result.fencing_generation,f.baseFence+3);
  const done=await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  assert.equal(done.result,'FINALIZED');
});


test('historical failed closure is bound to the later finalized native product',async t=>{
  const f=await recoveryFixture(t);await f.close();
  const saved=read(at(f.root,STATE)),oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.pins.product);
  const oldBundle=read(at(oldTx,'bundle/bundle.json')),id='ISOLATED_LATER_NATIVE';
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+id);
  const install=(baseline=saved,fence=30)=>{
    const dir=at(tx,'bundle');f.write(dir,'baseline.json',baseline);
    f.write(dir,'manifest.json',read(at(oldTx,'bundle/manifest.json')));
    f.write(dir,'bundle.json',{...oldBundle,baseline:reference(dir,at(dir,'baseline.json'))});
    const binding={transaction_id:id,lease_id:'later-native-lease',fencing_generation:fence,bundle_sha256:hash(at(dir,'bundle.json'))};
    f.write(tx,'final-receipt.json',{...binding,result:'PROMOTED',release:oldBundle.release,bundle:reference(f.root,at(dir,'bundle.json'))});
    const ref=reference(f.root,at(tx,'final-receipt.json'));
    f.write(tx,'journal.json',{...binding,status:'FINALIZED',revision:13,owner_task_id:KRM.owner,
      lease:{...binding,status:'ACTIVE',owner_task_id:KRM.owner},final_receipt:ref});
    f.write(tx,'closed.json',{...binding,receipt:ref});f.write(tx,'lease-released.json',{...binding,terminal_receipt:ref});
    f.write(f.root,STATE,{...saved,current_deploy_id:id,fencing_generation:fence,last_deploy_receipt:ref.path,last_deploy_receipt_sha256:ref.sha256});
    f.oldOpts={transactionId:id};f.oldTx=tx;const d=directRelease(f);d.sources.web.sha=f.profile.sha;return d;
  };
  const options={testMode:true,postPins:f.pins,pins:f.adapter.closurePins};
  const call=d=>precheckCompositePredecessor(f.root,[],{details:true,releaseData:sealReleaseData(d),closureOptions:options});
  const d=install(),valid=call(d);
  const state=read(at(f.root,STATE)),jr=reference(f.root,at(tx,'journal.json')),fr=reference(f.root,at(tx,'final-receipt.json'));
  state.latest_deployment_transaction_state={transaction_id:id,status:'FINALIZED',fence:30,revision:13,receipt_sha256:fr.sha256};
  atomic(at(f.root,STATE),state);
  const p={transaction_id:id,bundle_sha256:hash(at(tx,'bundle/bundle.json')),journal:jr,lease:null,pending:null,
    state:reference(f.root,at(f.root,STATE)),terminal:{final_receipt:fr,closed:reference(f.root,at(tx,'closed.json')),
      lease_released:reference(f.root,at(tx,'lease-released.json'))},history:[{...reference(f.root,at(tx,'bundle/bundle.json')),original_path:path.relative(f.root,at(tx,'bundle/bundle.json')).replaceAll('\\','/')} ]};
  const fence=()=>verifiedPredecessorNextFence({predecessor:p,production_root:f.root,test_mode:true},f.root,
    read(at(tx,'journal.json')).lease,KRM,{root:f.root,closureOptions:options});
  assert.equal(fence(),31,'actual zero-overlay consumer authenticates retained failed history');
  for(const [key,value]of Object.entries({transaction_id:'FOREIGN',status:'FAILED_CLOSED',fence:31,revision:14,receipt_sha256:'F'.repeat(64)})){
    const changed=structuredClone(state);changed.latest_deployment_transaction_state[key]=value;atomic(at(f.root,STATE),changed);
    p.state=reference(f.root,at(f.root,STATE));assert.throws(fence,/KRM_TERMINAL_FINALIZED_CONTROL_CHANGED/);
  }
  atomic(at(f.root,STATE),state);p.state=reference(f.root,at(f.root,STATE));
  assert.equal(valid.pass,true);assert.equal(valid.product_fence,30);assert.equal(valid.current_fence,30);
  assert.equal(valid.next_fence,31);assert.equal(valid.failed_closure,null);
  assert.deepEqual(read(at(f.root,STATE)).last_failed_transaction_closure,saved.last_failed_transaction_closure);
  for(const [name,edit]of Object.entries({
    'forged marker receipt':s=>s.last_failed_transaction_closure.receipt.sha256='F'.repeat(64),
    'mismatched terminal receipt':s=>s.last_failed_transaction_closure.terminal_receipt.sha256='F'.repeat(64),
  }))await t.test('reject '+name,()=>{
    const state=read(at(f.root,STATE));try{const changed=structuredClone(state);edit(changed);atomic(at(f.root,STATE),changed);
      assert.throws(()=>call(d),/KRM_|POST_/);}finally{atomic(at(f.root,STATE),state);}
  });
  for(const [name,edit]of Object.entries({
    'unrelated retained marker':s=>delete s.last_failed_transaction_closure,
    'baseline before failed fence':s=>s.fencing_generation=26,
    'baseline at product fence':s=>s.fencing_generation=30,
  }))await t.test('reject '+name,()=>{const baseline=structuredClone(saved);edit(baseline);
    assert.throws(()=>call(install(baseline)),/KRM_HISTORICAL_FAILED_LINEAGE_INVALID/);});
  const restored=install();
  for(const fence of [27,26])await t.test('reject inconsistent same or newer failed marker at product '+fence,()=>{
    const chain=structuredClone(valid.authority.chain);chain.last.fence=fence;
    assert.throws(()=>assertCompositeState(f.root,read(at(f.root,STATE)),{chain,baseRelease:oldBundle.release,scan:false,closureOptions:options}),/KRM_COMPOSITE_FAILED_FENCE_INVALID/);
  });
  const closed=at(tx,'closed.json'),before=fs.readFileSync(closed);
  try{atomic(closed,{...read(closed),fencing_generation:31});assert.throws(()=>call(restored),/KRM_TERMINAL_PREDECESSOR_INVALID/);}
  finally{fs.writeFileSync(closed,before);}
});

test('HUNT direct failed control authenticates distinct product and control journals',async t=>{
  const f=await recoveryFixture(t);await f.close();
  f.oldOpts={transactionId:f.pins.product};f.oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.pins.product);
  const j=read(at(f.tx,'journal.json')),d=directRelease(f);d.sources.web.sha=f.profile.sha;
  d.predecessor.transaction={transaction_id:j.transaction_id,status:j.status,fence:f.pins.fence,revision:j.revision,receipt_sha256:j.terminal_receipt.sha256};
  const call=x=>precheckCompositePredecessor(f.root,[],{details:true,releaseData:sealReleaseData(x),closureOptions:{testMode:true,postPins:f.pins,pins:f.adapter.closurePins}});
  const valid=call(d);assert.equal(valid.pass,true);assert.equal(valid.product_fence,26);assert.equal(valid.current_fence,27);assert.equal(valid.next_fence,28);
  assert.equal(valid.failed_closure.transaction_id,j.transaction_id);assert.equal(valid.authority.chain.last.transaction_id,f.pins.product);
  assert.notEqual(read(at(f.oldTx,'journal.json')).revision,j.revision);
  for(const [name,edit]of Object.entries({
    receipt:x=>x.predecessor.transaction.receipt_sha256='F'.repeat(64),fence:x=>x.predecessor.transaction.fence++,
    revision:x=>x.predecessor.transaction.revision++,id:x=>x.predecessor.transaction.transaction_id='OTHER_CONTROL',
    'FINALIZED declaration with failed marker':x=>x.predecessor.transaction=directRelease(f).predecessor.transaction,
  }))await t.test('reject '+name,()=>{const changed=structuredClone(d);edit(changed);assert.throws(()=>call(changed),/KRM_|V2_/);});
  for(const [name,file,edit]of [
    ['missing marker',at(f.root,STATE),x=>{delete x.last_failed_transaction_closure;return x;}],
    ['wrong marker id',at(f.root,STATE),x=>({...x,last_failed_transaction_closure:{...x.last_failed_transaction_closure,transaction_id:'OTHER'}})],
    ['changed control journal',at(f.tx,'journal.json'),x=>({...x,revision:x.revision+1})],
    ['changed product journal revision',at(f.oldTx,'journal.json'),x=>({...x,revision:x.revision+1})],
    ['changed product final receipt',at(f.oldTx,'final-receipt.json'),x=>({...x,result:'REJECTED'})],
  ])await t.test('reject '+name,()=>{const before=fs.readFileSync(file);try{atomic(file,edit(read(file)));assert.throws(()=>call(d),/KRM_|POST_|ENOENT/);}finally{fs.writeFileSync(file,before);}});
});

test('HUNT direct consecutive failed controls reach finalized f26 from f28 through f27',async t=>{
  const f=await huntRecoveryFixture(t);await f.close();
  f.oldOpts={transactionId:f.pins.product};f.oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.pins.product);
  const j=read(at(f.tx,'journal.json')),d=directRelease(f);d.sources.web.sha=f.profile.sha;
  d.predecessor.transaction={transaction_id:j.transaction_id,status:j.status,fence:28,revision:j.revision,receipt_sha256:j.terminal_receipt.sha256};
  const call=()=>precheckCompositePredecessor(f.root,[],{details:true,releaseData:sealReleaseData(d),closureOptions:f.options});
  const valid=call();assert.equal(valid.pass,true);assert.equal(valid.product_fence,26);
  assert.equal(valid.current_fence,28);assert.equal(valid.next_fence,29);
  assert.equal(valid.authority.chain.last.transaction_id,f.pins.product);assert.deepEqual(valid.web_overlays,[]);
  const admission=read(at(f.tx,'admission.json')),previous=at(f.root,'.local/ro-stack/krm-transactions/'+admission.baseline.transaction.transaction_id);
  assert.equal(admission.baseline.transaction.status,'FAILED_CLOSED');assert.equal(admission.baseline.transaction.fence,27);
  assert.equal(read(at(previous,'admission.json')).baseline.transaction.status,'FINALIZED');
  for(const [name,file,edit]of [
    ['tampered intermediate terminal',at(previous,'failed-closure/terminal.json'),x=>({...x,fencing_generation:99})],
    ['tampered intermediate journal',at(previous,'journal.json'),x=>({...x,revision:x.revision+1})],
    ['tampered admission link',at(f.tx,'admission.json'),x=>({...x,baseline:{...x.baseline,transaction:{...x.baseline.transaction,receipt_sha256:'F'.repeat(64)}}})],
    ['self loop admission',at(f.tx,'admission.json'),x=>({...x,baseline:{...x.baseline,transaction:{...d.predecessor.transaction}}})],
    ['nondecreasing admission fence',at(f.tx,'admission.json'),x=>({...x,baseline:{...x.baseline,transaction:{...x.baseline.transaction,fence:28}}})],
    ['wrong finalized product link',at(previous,'admission.json'),x=>({...x,baseline:{...x.baseline,transaction:{...x.baseline.transaction,transaction_id:'WRONG_PRODUCT'}}})],
  ])await t.test('reject '+name,()=>{const before=fs.readFileSync(file);try{atomic(file,edit(read(file)));assert.throws(call,/KRM_|POST_|ENOENT/);}finally{fs.writeFileSync(file,before);}});
  await t.test('missing intermediate receipt',()=>{
    const file=at(previous,'failed-closure/receipt.json'),before=fs.readFileSync(file);
    try{fs.unlinkSync(file);assert.throws(call,/ENOENT|KRM_|POST_/);}finally{fs.writeFileSync(file,before);}
  });
  assert.equal(hash(at(f.tx,'journal.json')),reference(f.root,at(f.tx,'journal.json')).sha256);
  assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
});


test('G114 direct finalized WEB_ONLY f29 authenticates full baseline and downstream SQL without a bundle',async t=>{
  const f=await huntRecoveryFixture(t);await f.close();const old=read(at(f.tx,'journal.json'));
  Object.assign(f.b,{state:read(at(f.root,STATE)),state_sha256:hash(at(f.root,STATE)),current_fence:28,
    failed_closure:{transaction_id:old.transaction_id,receipt:old.failed_closure,terminal_receipt:old.terminal_receipt},
    transaction:{transaction_id:old.transaction_id,status:'FAILED_CLOSED',revision:4,fence:28,receipt_sha256:old.terminal_receipt.sha256}});
  f.b.absent=[{path:'ops/ro-stack/dashboard/previously-removed.js',sha256:null}];
  f.adapter.historyOptions=f.options;f.configure('G114_ACCEPTED_WEB_PRODUCT','c'.repeat(40));bindFixtureCutover(f);
  await f.admit();await f.apply();f.accept();await f.finish();
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.args.transactionId),fr=reference(f.root,at(tx,'final-receipt.json')),
    j=read(at(tx,'journal.json')),receipt=read(at(tx,'final-receipt.json'));
  assert.equal(receipt.fencing_generation,29);assert.equal(fs.existsSync(at(tx,'bundle/bundle.json')),false);
  const rows=f.m.files.map(r=>({...r,sha256:r.sha256.toUpperCase()})),d=structuredClone(f.m.release_data);
  d.release_id='G114_DIRECT_SUCCESSOR';d.predecessor={product:{deploy_id:j.transaction_id,fence:29,receipt_sha256:fr.sha256,
    inventory_sha256:dataHash(rows.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),
    native_sha:f.b.release.native_sha,asset_sha:f.b.release.asset_sha},transaction:{transaction_id:j.transaction_id,fence:29,
      status:'FINALIZED',revision:3,receipt_sha256:fr.sha256}};
  d.cutover.web_overlay_chain=[];
  const call=(x=d)=>precheckCompositePredecessor(f.root,[],{details:true,releaseData:sealReleaseData(x),closureOptions:f.options});
  const before=hash(at(f.root,STATE)),valid=call();assert.equal(valid.pass,true);assert.equal(valid.next_fence,30);
  assert.equal(valid.authority.base_bundle,undefined);assert.ok(valid.authority.web_only);
  assert.equal(valid.authority.chain.last.transaction_id,j.transaction_id);assert.deepEqual(valid.web_overlays,[]);
  const b=await readWebPredecessorBaseline({root:f.root,releaseData:sealReleaseData(d),testMode:true,
    adapter:{historyOptions:f.options,closurePins:f.adapter.closurePins}});
  assert.equal(b.product.fence,29);assert.deepEqual(b.native,f.b.native);assert.deepEqual(b.config,f.b.config);
  assert.deepEqual(b.sql,f.b.sql);assert.deepEqual(b.release,f.b.release);assert.deepEqual(b.asset_identity,f.b.asset_identity);
  assert.equal(b.history.some(r=>r.path===fr.path),true);assert.equal(hash(at(f.root,STATE)),before);
  assert.equal((await readWebSqlState({root:f.root,testMode:true,adapter:f.adapter},b)).every(r=>r.state==='AFTER'),true);
  assert.deepEqual(b.absent,f.b.absent);
  const next={...structuredClone(f.m),release_data:sealReleaseData(d),web_only_governance:{...f.m.web_only_governance,
    product_predecessor:j.transaction_id,product_fence:29,current_fence:29},files:f.m.files.map(r=>({...r,
      production_preimage:'PRESENT',production_preimage_sha256:r.sha256}))};
  const proof=readV2InheritedAssetProof(next,f.options);assert.equal(proof.fence,29);assert.equal(proof.bundle_sha256,undefined);
  assert.doesNotThrow(()=>assertV2InheritedAssetSet(next,proof));
  await t.test('inherited proof remains readable while successor holds its own lease',()=>{
    try{writeNew(at(f.root,KRM_LEASE),{status:'ACTIVE'});
      assert.doesNotThrow(()=>assertV2InheritedAssetSet(next,readV2InheritedAssetProof(next,f.options)));
      assert.throws(()=>call(),/KRM_TERMINAL_SHARED_LEASE_PRESENT/);
    }finally{fs.unlinkSync(at(f.root,KRM_LEASE));}
  });
  for(const [name,edit]of Object.entries({
    hash:x=>x.files.find(r=>r.source_class==='PRIVATE_ASSET_RELEASE').sha256='F'.repeat(64),
    size:x=>x.files.find(r=>r.source_class==='PRIVATE_ASSET_RELEASE').size++,
    missing:x=>x.files=x.files.filter(r=>r.source_class!=='PRIVATE_ASSET_RELEASE'),
    extra:x=>x.files.push({...x.files.find(r=>r.source_class==='PRIVATE_ASSET_RELEASE'),path:'ops/ro-stack/dashboard/assets/extra.mp4'}),
    revision:x=>x.release_data.predecessor.transaction.revision++,
    asset:x=>x.release_data.sources.assets.sha='f'.repeat(40),
  }))await t.test('reject inherited asset '+name,()=>{const x=structuredClone(next);edit(x);assert.throws(()=>assertV2InheritedAssetSet(x,proof));});
  await t.test('reject caller-forged inherited proof',()=>assert.throws(()=>assertV2InheritedAssetSet(next,{...proof})));

  await t.test('reject resurrected prior tombstone',()=>{const file=at(f.root,b.absent[0].path);try{writeNew(file,{});assert.throws(()=>call());}finally{fs.unlinkSync(file);}});
  for(const [name,edit]of Object.entries({
    receipt:x=>x.predecessor.product.receipt_sha256='F'.repeat(64),fence:x=>x.predecessor.product.fence++,
    revision:x=>x.predecessor.transaction.revision++,id:x=>x.predecessor.product.deploy_id='WRONG',
    'native source':x=>x.predecessor.product.native_sha='e'.repeat(40),assets:x=>x.predecessor.product.asset_sha='e'.repeat(40),
    inventory:x=>x.predecessor.product.inventory_sha256='F'.repeat(64),sql:x=>x.cutover.sql_identity='F'.repeat(64),
    config:x=>x.cutover.config_identity='F'.repeat(64),control:x=>x.predecessor.transaction.status='FAILED_CLOSED',
  }))await t.test('reject '+name,()=>{const x=structuredClone(d);edit(x);assert.throws(()=>call(x));});
  for(const [name,file,edit]of [
    ['receipt',at(tx,'final-receipt.json'),x=>({...x,result:'REJECTED'})],
    ['manifest',at(tx,'manifest.json'),x=>({...x,files:x.files.slice(1)})],
    ['admission',at(tx,'admission.json'),x=>({...x,eligible:false})],
    ['journal status',at(tx,'journal.json'),x=>({...x,status:'APPLIED'})],
    ['journal revision',at(tx,'journal.json'),x=>({...x,revision:9})],
    ['journal identity',at(tx,'journal.json'),x=>({...x,owner_task_id:'WRONG'})],
    ['journal lease fence',at(tx,'journal.json'),x=>({...x,lease:{...x.lease,fencing_generation:30}})],
    ['plan admission',at(tx,'web-only-plan.json'),x=>({...x,admission:{...x.admission,sha256:'F'.repeat(64)}})],
    ['plan path',at(tx,'web-only-plan.json'),x=>({...x,manifest:{...x.manifest,path:at(tx,'other.json')}})],
    ['closed identity',at(tx,'closed.json'),x=>({...x,transaction_id:'WRONG'})],
    ['closed hash',at(tx,'closed.json'),x=>({...x,final_receipt_sha256:'F'.repeat(64)})],
    ['release fence',at(tx,'lease-released.json'),x=>({...x,fencing_generation:30})],
    ['release status',at(tx,'lease-released.json'),x=>({...x,result:'ACTIVE'})],
    ['state',at(f.root,STATE),x=>({...x,current_web_git_sha:'e'.repeat(40)})],
  ])await t.test('reject changed '+name,()=>{const raw=fs.readFileSync(file);try{atomic(file,edit(read(file)));assert.throws(()=>call());}finally{fs.writeFileSync(file,raw);}});
  for(const file of ['manifest.json','admission.json','closed.json','lease-released.json','journal.json','web-only-plan.json'])
    await t.test('reject missing '+file,()=>{const p=at(tx,file),raw=fs.readFileSync(p);try{fs.unlinkSync(p);assert.throws(()=>call());}finally{fs.writeFileSync(p,raw);}});
  for(const row of [b.native[0],b.config[0],b.baseline[0]])await t.test('reject payload '+row.path,()=>{
    const p=at(f.root,row.path),raw=fs.readFileSync(p);try{fs.writeFileSync(p,'drift');assert.throws(()=>call());}finally{fs.writeFileSync(p,raw);}});
  for(const p of [KRM_LEASE,KRM_PENDING])await t.test('reject active '+p,()=>{
    try{writeNew(at(f.root,p),{status:'ACTIVE'});assert.throws(()=>call(),/KRM_TERMINAL_SHARED_LEASE_PRESENT/);}finally{fs.unlinkSync(at(f.root,p));}});
});

test('f34 failed control retains f33 product and admits the next WEB_ONLY only after closure',async t=>{
  const f=await f34Fixture(t);await f.close();f.oldOpts={transactionId:f.pins.product};f.oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.pins.product);
  const j=read(at(f.tx,'journal.json')),d=directRelease(f);d.sources.web.sha=f.profile.sha;
  d.predecessor.transaction={transaction_id:j.transaction_id,status:j.status,fence:34,revision:4,receipt_sha256:j.terminal_receipt.sha256};
  const call=x=>precheckCompositePredecessor(f.root,[],{details:true,releaseData:sealReleaseData(x),closureOptions:{testMode:true,postPins:f.pins,pins:f.adapter.closurePins}});
  const valid=call(d);assert.equal(valid.pass,true);assert.equal(valid.product_fence,33);assert.equal(valid.current_fence,34);assert.equal(valid.next_fence,35);
  assert.equal(valid.failed_closure.transaction_id,f.pins.transaction);assert.equal(valid.authority.chain.last.transaction_id,f.pins.product);
  for(const edit of [x=>x.predecessor.transaction.status='APPLIED',x=>x.predecessor.transaction.receipt_sha256='F'.repeat(64),x=>x.predecessor.transaction.fence=33]){
    const bad=structuredClone(d);edit(bad);assert.throws(()=>call(bad),/KRM_|V2_/);
  }
});
