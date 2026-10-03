import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {sealPredecessorObjects,verifyBundle} from '../krm-release-bundle.mjs';
import {inspectAppliedRolloverHistory} from '../krm-rollover-admission.mjs';
import {BUNDLE_V2} from '../krm-executor-contract.mjs';
import { executeKrm } from '../krm-release-executor.mjs';
import { rolloverFixture } from './krm-executor-fixture.mjs';
import { at,read,hash,writeNew,atomic,reference,STATE,verifyKrmFinalReceipt,predecessorNextFence,
  verifyWebOverlayChain,webOverlayReferences } from '../krm-executor-contract.mjs';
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
