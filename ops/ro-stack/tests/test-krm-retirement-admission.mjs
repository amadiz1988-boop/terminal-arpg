import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as identity from '../krm-release-identity.mjs';
import * as baseline from '../legacy-production-baseline.mjs';
import * as material from '../../../scripts/materialize-web-runtime-assets.mjs';
import * as releaseData from '../krm-release-data.mjs';
import * as web from '../web-complete-manifest.mjs';
import {runtimeClosure} from '../manifest-runtime-closure.mjs';
import {inspectPrivatePackage,assetReleaseErrors} from '../private-asset-release-gate.mjs';
import {POST_DEBT} from '../post-debt-successor-gate.mjs';
import {verifyPostDebtEolProof,reproduceEolLayout,sourceBlob} from '../post-debt-eol-proof.mjs';
import {G95,assertG95WebOnlyScope,assertG95InheritedMp4,assertV2InheritedMp4} from '../krm-web-only-admission.mjs';
import {metadataOnlyIncrement} from '../../../scripts/build-web-runtime-asset-package-v1.2.0.mjs';
import {verifyReference,sameHash} from '../krm-executor-contract.mjs';
import {verifyKrmCompositeAssetExtension} from '../krm-rollover-admission.mjs';
import * as executorContract from '../krm-executor-contract.mjs';
import * as rolloverAdmission from '../krm-rollover-admission.mjs';
import * as successorContract from '../krm-successor-contract.mjs';
import {verifyKrmFinalizedRetirementSources,verifyKrmAssetSources,readKrmPayloadAssetManifest} from '../krm-private-asset-gate.mjs';

const toolingRoot=fileURLToPath(new URL('../../../',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=x=>JSON.stringify(x,null,2)+'\n';

function inheritedFixture(){
 const h='a'.repeat(64),root='VERIFIED_CANONICAL_ROOT',tx='.local/ro-stack/krm-transactions/ACCEPTED',asset='b'.repeat(40);
 const rows=['public/ro/newer/accepted.mp4','public/ro/newer/ACCEPTED.MP3'].map(path=>({path,relative_path:path,
  source_class:'PRIVATE_ASSET_RELEASE',size:12,sha256:h,candidate_sha256:h,production_preimage:'PRESENT',production_preimage_sha256:h}));
 const m={production_root:root,promotion_mode:'KRM_DECLARATIVE_WEB_V2',asset_release:'accepted-private',asset_package_sha256:h,asset_manifest_sha256:h,
  files:structuredClone(rows),removed_files:[],web_only_governance:{assets_changed:false,asset_sha:asset,product_predecessor:'ACCEPTED',product_fence:26},
  release_data:{kind:'WEB_ONLY',sources:{assets:{sha:asset}},private_assets:{package_sha256:h,manifest_sha256:h},changes:[],
   predecessor:{product:{deploy_id:'ACCEPTED',fence:26,receipt_sha256:h,asset_sha:asset},transaction:{transaction_id:'ACCEPTED',fence:26,revision:13,status:'FINALIZED',receipt_sha256:h}}}};
 let verified=0,rejectTerminal=false,rejectManifest=false;
 const gate=sourceModule('ops/ro-stack/krm-web-only-admission.mjs',
  ['readV2InheritedAssetProof','assertV2InheritedAsset','assertV2InheritedAssetSet','assertV2InheritedMp4'],{
   ...identity,assertRoot:r=>{assert.equal(r,root);return root;},at:(r,p)=>r+'/'+p,
   reference:(_r,p)=>({path:p,sha256:h}),
   predecessorLease:()=>{verified++;if(rejectTerminal)throw Error('KRM_TERMINAL_PREDECESSOR_INVALID');return {fencing_generation:26};},
   verifyReference:(_r,ref)=>{
    if(ref.path.endsWith('/journal.json'))return {bundle_sha256:h,revision:13};
    if(ref.path.endsWith('/final-receipt.json'))return {bundle:{path:tx+'/bundle/bundle.json',sha256:h}};
    if(ref.path.endsWith('/bundle/bundle.json'))return {manifest:{path:'manifest.json',sha256:h},files:rows,release:{asset_sha:asset}};
    if(ref.path==='manifest.json'){if(rejectManifest)throw Error('KRM_REFERENCE_CHANGED');return {...m,files:rows};}
    throw Error('unexpected read');
   }});
 return {m,gate,proof:()=>gate.readV2InheritedAssetProof(m),verified:()=>verified,
  rejectTerminal:()=>{rejectTerminal=true;},rejectManifest:()=>{rejectManifest=true;}};
}
test('V2 inherited current component uses terminal authentication and exact private rows',()=>{
 const f=inheritedFixture(),proof=f.proof();assert.equal(f.verified(),1);
 assert.equal(f.gate.assertV2InheritedAssetSet(f.m,proof),proof);
 for(const row of f.m.files)assert.doesNotThrow(()=>f.gate.assertV2InheritedAsset(f.m,row,proof));
 assert.doesNotThrow(()=>f.gate.assertV2InheritedMp4(f.m,f.m.files[0],proof));
 assert.throws(()=>f.gate.assertV2InheritedMp4(f.m,f.m.files[1],proof),/MP4_CHANGED/);
});
const inheritedRejects={
 'forged predecessor':m=>m.release_data.predecessor.product.deploy_id='FORGED',
 'forged receipt hash':m=>m.release_data.predecessor.product.receipt_sha256='b'.repeat(64),
 'wrong fence':m=>m.web_only_governance.product_fence++,
 'wrong transaction revision':m=>m.release_data.predecessor.transaction.revision++,
 'changed component SHA':m=>m.release_data.sources.assets.sha='c'.repeat(40),
 'changed package hash':m=>m.asset_package_sha256='b'.repeat(64),
 'changed manifest hash':m=>m.release_data.private_assets.manifest_sha256='b'.repeat(64),
 'changed release tag':m=>m.asset_release='another',
 'asset mutation flag':m=>m.web_only_governance.assets_changed=true,
 'changed row hash':m=>m.files[0].sha256='b'.repeat(64),
 'changed candidate hash':m=>m.files[0].candidate_sha256='b'.repeat(64),
 'changed preimage hash':m=>m.files[0].production_preimage_sha256='b'.repeat(64),
 'changed size':m=>m.files[0].size++,
 'missing row':m=>m.files.pop(),
 'duplicate row':m=>m.files[1]=structuredClone(m.files[0]),
 'wrong class':m=>m.files[0].source_class='GIT_SOURCE',
 'new media path':m=>m.files[0].path=m.files[0].relative_path='public/ro/new.mp4',
 'mutation overlap':m=>m.release_data.changes.push({path:m.files[0].path}),
 'case-aliased mutation overlap':m=>m.release_data.changes.push({path:m.files[0].path.toUpperCase()}),
 'removed inherited row':m=>m.removed_files.push({path:m.files[0].path}),
 'ABSENT preimage':m=>m.files[0].production_preimage='ABSENT',
};
for(const [name,edit] of Object.entries(inheritedRejects))test('V2 inherited rejects '+name,()=>{
 const f=inheritedFixture(),proof=f.proof();edit(f.m);assert.throws(()=>f.gate.assertV2InheritedAssetSet(f.m,proof),/V2_INHERITED_ASSET_/);
});
test('V2 inherited rejects self-asserted proof, false terminal and altered sealed manifest',()=>{
 const f=inheritedFixture(),proof=f.proof();assert.throws(()=>f.gate.assertV2InheritedAssetSet(f.m,{...proof}),/AUTHORITY_INVALID/);
 f.rejectTerminal();assert.throws(f.proof,/KRM_TERMINAL_PREDECESSOR_INVALID/);
 const g=inheritedFixture();g.rejectManifest();assert.throws(g.proof,/KRM_REFERENCE_CHANGED/);
});
test('V2 inherited preserves safeRelative and the generic media allowlist',()=>{
 const f=inheritedFixture();
 for(const p of ['../new.mp4','public/ro/../new.mp4','public/ro/new.mp4:stream'])
  assert.throws(()=>web.webPath(p,f.m),/INVALID_MANIFEST_PATH/);
 for(const p of ['public/ro/unlisted.mp4','public/ro/UNLISTED.MP3'])
  assert.throws(()=>web.webPath(p,{}),/UNAUTHORIZED_WEB_PATH/);
});
function sourceModule(p,names,imports){
  const source=fs.readFileSync(path.join(toolingRoot,p),'utf8');
  const code=source.replace(/^import[\s\S]*?;\r?\n/gm,'').replace(/\bexport /g,'').replaceAll('import.meta.url',JSON.stringify(pathToFileURL(path.join(toolingRoot,p)).href));
  return vm.runInNewContext(code+'\n;({'+names.join(',')+'});',{sameHash,...imports,process:{...process,argv:[]},console,Buffer,TextDecoder,URL},{filename:p});
}

test('finalized private-add retirement preserves authority and legacy routes',async t=>{
 const parent=fs.realpathSync.native(os.tmpdir()),temp=fs.mkdtempSync(path.join(parent,'g124-finalized-retirement-'));
 t.after(()=>{assert.equal(path.dirname(path.resolve(temp)).toLowerCase(),parent.toLowerCase());
  assert.match(path.basename(temp),/^g124-finalized-retirement-/);fs.rmSync(temp,{recursive:true});
  assert.equal(fs.existsSync(temp),false);console.log(JSON.stringify({FINALIZED_RETIREMENT_FIXTURE_CLEANED:temp}));});
 const retired='public/ro/client/ui/original/login/t_login.jpg',authorization=identity.KRM.rollover.predecessor.web_overlays
  .flatMap(o=>o.live_amendment?.removed||[]).find(r=>r.path===retired);
 const row={relative_path:retired,sha256:authorization.predecessor_sha256.toLowerCase(),size:1};
 const prior={relative_path:'public/ro/old.txt',sha256:'a'.repeat(64),size:1},assets=[prior,...Array.from({length:5},(_,i)=>
  ({relative_path:'public/ro/new'+i+'.mp3',sha256:'b'.repeat(64),size:i+1}))];
 const baseBytes=Buffer.from(json({assets:[row,prior]})),candidateBytes=Buffer.from(json({assets}));
 fs.writeFileSync(path.join(temp,'manifest.json'),baseBytes);fs.writeFileSync(path.join(temp,'candidate.json'),candidateBytes);
 assert.ok(baseBytes.length+candidateBytes.length<=65536);
 const fixture=()=>{
  const spec={terminal:'FINALIZED',transaction_id:'BASE',journal_revision:13,lease_id:'lease',journal_sha256:'a'.repeat(64),
   bundle_sha256:'b'.repeat(64),final_receipt_sha256:'c'.repeat(64),release:{web_sha:'web',native_sha:'native',asset_sha:'old'},
   web_overlays:[{transaction_id:'WEB',final_receipt_sha256:'e'.repeat(64)}]};
  const d={kind:'NATIVE_SUCCESSOR',owner_task_id:'owner',digest:'f'.repeat(64),predecessor:{product:{deploy_id:'WEB',native_sha:'native',
   receipt_sha256:'e'.repeat(64)},transaction:{transaction_id:'CTRL',status:'FAILED_CLOSED'}}};
  const c={owner:'owner',binding:{release_manifest_digest:d.digest,predecessor:structuredClone(d.predecessor)},
   assets:{git_sha:'new',manifest_path:'candidate.json',manifest_sha256:sha(candidateBytes),asset_tree_sha256:'a'.repeat(64),
    components:{existing_runtime_release:{manifest_sha256:sha(baseBytes)}}},rollover:{evidence_closure:'ACCEPTED_BASELINE_V1',predecessor:spec}};
  const files=assets.map(r=>({path:r.relative_path,sha256:r.sha256,size:r.size,source_class:'PRIVATE_ASSET_RELEASE'}));
  const m={files:structuredClone(files),asset_manifest_sha256:c.assets.manifest_sha256,
   private_asset_checkout_root:temp,private_asset_base_package_root:temp};
  const w={fr:{asset_git_sha:'new'},m:{release_data:{kind:'WEB_PRIVATE_ADD'},asset_manifest_sha256:c.assets.manifest_sha256,files:structuredClone(files)},
   b:{product:{transaction_id:'BASE',final_receipt:{sha256:spec.final_receipt_sha256}},release:structuredClone(spec.release),baseline:[files[0]]},
   chain:{files:structuredClone(files)}};
  const j={status:'FINALIZED',revision:13,lease:{lease_id:'lease'},final_receipt:{path:'final.json',sha256:spec.final_receipt_sha256}},
   receipt={result:'PROMOTED',transaction_id:'BASE',bundle_sha256:spec.bundle_sha256,release:structuredClone(spec.release)},
   policy={rollover:{predecessor:{web_overlays:[{live_amendment:{removed:[structuredClone(authorization)]}}]}}};
  const f={c,d,m,w,j,receipt,policy,present:false,badBase:false,directCalls:0};
  // Transport/schema fixtures isolate the new branch. Actual finalized receipts were separately read, never copied here.
  f.gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmFinalizedRetirementSources','retirementSources'],{
   ...baseline,...material,...identity,...executorContract,...rolloverAdmission,path,spawnSync,fileURLToPath,KRM:policy,
   fs:{...fs,existsSync:p=>p===baseline.boundedPath(temp,retired)?f.present:fs.existsSync(p),
    readFileSync:(p,...args)=>f.badBase&&p===path.join(temp,'manifest.json')?Buffer.from('{}'):fs.readFileSync(p,...args)},
   isPinnedKrmManifest:()=>true,validateManifest:()=>c.assets.asset_tree_sha256,validateReleaseData:x=>x,
   readFinalizedWebProduct:()=>{f.directCalls++;return w;},verifyReference:(_root,r)=>{
    if(r.path.endsWith('bundle.json'))throw Error('LEGACY_READER_ENTRY');
    if(r.path.endsWith('journal.json'))return j;if(r.path==='final.json')return receipt;throw Error('UNEXPECTED_REFERENCE');}});
  f.run=()=>f.gate.verifyKrmFinalizedRetirementSources(m,temp,c,0,d);return f;
 };
 await t.test('accepts five additions and exact canonical retirement',()=>{const f=fixture();assert.equal(f.run()[0].relative_path,retired);assert.equal(f.directCalls,1);});
 await t.test('accepts inherited finalized retirement only with restored exact binding',()=>{
  const f=fixture(),run=b=>f.gate.retirementSources(f.m,temp,f.c,1,f.d,null,b);
  assert.equal(run({contract:f.c,release:f.d})[0].relative_path,retired);
  for(const b of [null,{contract:{...f.c},release:f.d},{contract:f.c,release:{...f.d}}])
    assert.throws(()=>run(b),/LEGACY_READER_ENTRY/);
 });
 const cases={
  'owner':f=>f.d.owner_task_id='foreign','digest':f=>f.d.digest='0'.repeat(64),
  'predecessor':f=>f.c.binding.predecessor.product.native_sha='foreign',
  'final hash':f=>f.c.rollover.predecessor.web_overlays[0].final_receipt_sha256='0'.repeat(64),
  'component':f=>f.w.fr.asset_git_sha='foreign','manifest hash':f=>f.m.asset_manifest_sha256='0'.repeat(64),
  'private-add kind':f=>f.w.m.release_data.kind='WEB_ONLY','base product':f=>f.w.b.product.transaction_id='foreign',
  'journal status':f=>f.j.status='APPLIED','journal revision':f=>f.j.revision++,
  'native receipt':f=>f.receipt.bundle_sha256='0'.repeat(64),'base hash':f=>f.badBase=true,
  'private row size':f=>f.w.m.files[0].size++,'prior row hash':f=>f.w.b.baseline[0]={...f.w.b.baseline[0],sha256:'0'.repeat(64)},
  'missing authorization':f=>f.policy.rollover.predecessor.web_overlays[0].live_amendment.removed=[],
  'wrong authorization':f=>f.policy.rollover.predecessor.web_overlays[0].live_amendment.removed[0].predecessor_sha256='0'.repeat(64),
  'prior reintroduction':f=>f.w.b.baseline.push({path:retired,source_class:'GIT_SOURCE'}),
  'final chain reintroduction':f=>f.w.chain.files.push({path:retired}),
  'candidate payload reintroduction':f=>f.m.files.push({path:retired}),'live reintroduction':f=>f.present=true,
 };
 for(const [name,edit] of Object.entries(cases))await t.test('rejects '+name,()=>{const f=fixture();edit(f);assert.throws(f.run,/KRM_.*RETIREMENT_/);});
 for(const mode of ['APPLIED','Native','same component','nested','sealed'])await t.test('keeps legacy '+mode,()=>{
  const f=fixture();let run=f.run;
  if(mode==='APPLIED')f.c.rollover.predecessor.terminal='APPLIED';if(mode==='Native')f.d.predecessor.product.deploy_id='NATIVE';
  if(mode==='same component')f.c.assets.git_sha='old';
  if(mode==='nested')run=()=>f.gate.verifyKrmFinalizedRetirementSources(f.m,temp,f.c,1,f.d);
  if(mode==='sealed')run=()=>f.gate.retirementSources(f.m,temp,f.c,0,f.d,{load:()=>{throw Error('LEGACY_READER_ENTRY');}});
  assert.throws(run,/LEGACY_READER_ENTRY/);assert.equal(f.directCalls,0);
 });
 console.log(JSON.stringify({FINALIZED_RETIREMENT_COMPONENT_CASES:2+Object.keys(cases).length+5,fixtureFiles:2,fixtureBytes:baseBytes.length+candidateBytes.length}));
});

// Optional exact-input replay: no fixture tree, writes, full baseline probe or seal.
test('APPLIED retirement exact predecessor replay and negative proof cases',
 {skip:!process.env.KRM_RETIREMENT_PRODUCER},async t=>{
 const packetFile=process.env.KRM_RETIREMENT_PRODUCER;
 const packet=baseline.readJson(packetFile),readRef=r=>{
   const bytes=fs.readFileSync(r.path);assert.equal(sha(bytes),r.sha256.toLowerCase());return JSON.parse(bytes);
 };
 const refs=packet.refs||{'seal-contract':{path:packet.inputs.contractFile,sha256:packet.inputs.contractSha256},
   manifest:{path:packet.inputs.manifestPath,sha256:packet.inputs.manifestSha256},release:{path:packet.inputs.releaseFile,sha256:packet.inputs.releaseSha256}};
 const c=readRef(refs['seal-contract']),m=readRef(refs.manifest),d=readRef(refs.release),root=m.production_root;
 const retired='public/ro/client/ui/original/login/t_login.jpg',journalPath='.local/ro-stack/krm-transactions/'+c.rollover.predecessor.transaction_id+'/journal.json';
 const before=sha(fs.readFileSync(path.join(root,journalPath)));
 await t.test('actual files and actual shared proof accept the retired asset',()=>{
   const rows=verifyKrmFinalizedRetirementSources(m,root,c,0,d);
   assert.equal(rows.length,1);assert.equal(rows[0].relative_path,retired);
   assert.equal(fs.existsSync(path.join(root,retired)),false);
 });
 await t.test('Web admission forwards the exact release to the retirement consumer',()=>{
   let reached=false;
   const webGate=sourceModule('ops/ro-stack/web-complete-manifest.mjs',['admission'],{
     fs,path,createHash,spawnSync,fileURLToPath,...baseline,...identity,...releaseData,G95,POST_DEBT,
     verifyKrmAssetSources:args=>{
       assert.equal(args.releaseData,d);
       assert.equal(verifyKrmFinalizedRetirementSources(args.releaseManifest,args.productionRoot,args.contract,0,args.releaseData)[0].relative_path,retired);
       reached=true;throw Error('RETIREMENT_BOUNDARY_VERIFIED');
     }
   });
   assert.throws(()=>webGate.admission(refs.manifest.path,root,{contract:c,releaseData:d,verifyRemote:false}),/RETIREMENT_BOUNDARY_VERIFIED/);
   assert.equal(reached,true);
 });
 await t.test('actual complete Web admission verifies named source and authenticated private payload',()=>{
   const gate=sourceModule('ops/ro-stack/web-complete-manifest.mjs',['admission'],{
     fs,path,createHash,spawnSync,fileURLToPath,...baseline,...identity,...releaseData,
     runtimeClosure,inspectPrivatePackage,assetReleaseErrors,POST_DEBT,verifyPostDebtEolProof,reproduceEolLayout,sourceBlob,
     G95,assertG95WebOnlyScope,assertG95InheritedMp4,assertV2InheritedMp4,readKrmPayloadAssetManifest,
     verifyKrmAssetSources
   });
   const result=gate.admission(refs.manifest.path,root,{contract:c,releaseData:d,verifyRemote:false});
   assert.equal(result.PRESTAGE_COMPLETE,true);assert.equal(result.PRESTAGE_FILE_COUNT,m.file_count);
   assert.equal(result.assetPackage.remote_verified,true);assert.equal(result.manifest.file_count,m.file_count);
   console.log('APPLIED_COMPLETE_WEB_PASS '+JSON.stringify({count:m.file_count,privateRemoteRechecked:true,productionTouched:false}));
 });
 // Negative transport fixtures return edited copies of authenticated local facts.
 // All validation code, including the shared APPLIED proof, runs unchanged.
 const cases={
  'missing full release':f=>f.d=undefined,
  'wrong bound release digest':f=>f.c.binding.release_manifest_digest='0'.repeat(64),
  'unbound predecessor':f=>f.c.binding.predecessor.transaction.fence++,
  'wrong owner':f=>f.c.owner='FOREIGN',
  'wrong journal hash':f=>f.c.rollover.predecessor.journal_sha256='0'.repeat(64),
  'wrong bundle hash':f=>f.c.rollover.predecessor.bundle_sha256='0'.repeat(64),
  'wrong revision':f=>f.c.rollover.predecessor.journal_revision++,
  'wrong transaction':f=>f.c.rollover.predecessor.transaction_id='FOREIGN',
  'wrong lease identity':f=>f.c.rollover.predecessor.lease_id='FOREIGN',
  'unapproved closure':f=>f.c.rollover.evidence_closure='ACCEPTED_BASELINE_V1',
  'wrong lease fence':f=>f.edit=(p,x)=>{if(p===successorContract.KRM_LEASE)x.fencing_generation++;},
  'wrong pending owner':f=>f.edit=(p,x)=>{if(p===successorContract.KRM_PENDING)x.owner_task_id='FOREIGN';},
  'wrong product state':f=>f.edit=(p,x)=>{if(p===executorContract.STATE)x.current_deploy_id='FOREIGN';},
  'missing stage':f=>f.edit=(p,x)=>{if(p===journalPath)delete x.stages.web;},
  'changed stage hash':f=>f.edit=(p,x)=>{if(p===journalPath)x.stages.web.sha256='0'.repeat(64);},
  'incomplete stage':f=>f.edit=(p,x)=>{if(p.endsWith('/stages/web.json'))x.result='INCOMPLETE';},
  'wrong stage fence':f=>f.edit=(p,x)=>{if(p.endsWith('/stages/web.json'))x.fencing_generation++;},
  'changed sealed binding':f=>f.edit=(p,x)=>{if(p==='producer-contract.json')x.owner='FOREIGN';},
  'wrong component hash':f=>f.c.assets.manifest_sha256='0'.repeat(64),
  'wrong component git':f=>f.c.assets.git_sha='0'.repeat(40),
  'wrong manifest component':f=>f.m.asset_manifest_sha256='0'.repeat(64),
  'reintroduced current asset':f=>f.m.files.push({path:retired}),
  'case-aliased reintroduced asset':f=>f.m.files.push({path:retired.toUpperCase()}),
  'reintroduced applied payload':f=>f.edit=(p,x)=>{if(p.endsWith('/bundle/bundle.json')&&p.includes(c.rollover.predecessor.transaction_id))x.files.push({path:retired});},
  'live asset present':f=>f.present=true,
  'adopted candidate manifest hash':f=>f.corrupt=path.join(m.private_asset_checkout_root,c.assets.manifest_path),
  'adopted base manifest hash':f=>f.corrupt=path.join(m.private_asset_base_package_root,'manifest.json'),
  'sealed old manifest hash':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/bundle/manifest.json'))x.asset_manifest_sha256='0'.repeat(64);},
  'sealed missing context':f=>f.edit=(p,x)=>{if(p.endsWith('/bundle/bundle.json')&&p.includes(c.rollover.predecessor.transaction_id))x.predecessor.history=[];},
  'sealed wrong journal owner':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/journal.json'))x.owner_task_id='FOREIGN';},
  'sealed forged FINALIZED':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/journal.json'))x.status='FINALIZED';},
  'sealed wrong revision':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/journal.json'))x.revision++;},
  'sealed missing stage':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/journal.json'))delete x.stages.web;},
  'sealed stage incomplete':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/stages/web.json'))x.result='INCOMPLETE';},
  'sealed stage wrong fence':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/stages/web.json'))x.fencing_generation++;},
  'sealed release altered':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/producer-release.json'))x.owner_task_id='FOREIGN';},
  'sealed bundle wrong component':f=>f.sealedEdit=(p,x)=>{if(p.endsWith('/bundle/bundle.json'))x.release.asset_sha='f'.repeat(40);}
 };
 if(packet.inputs){
   // This input inherits a FINALIZED55f5/G121 product, not the older transitive
   // APPLIED fixture. Authenticate its current restored producer bindings.
   for(const key of Object.keys(cases).filter(k=>k.startsWith('sealed ')))delete cases[key];
   Object.assign(cases,{
     'restored producer owner':f=>f.edit=(p,x)=>{if(p==='producer-contract.json')x.owner='FOREIGN';},
     'restored producer component':f=>f.edit=(p,x)=>{if(p==='producer-contract.json')x.assets.git_sha='f'.repeat(40);},
     'restored producer predecessor':f=>f.edit=(p,x)=>{if(p==='producer-contract.json')x.binding.predecessor.product.receipt_sha256='0'.repeat(64);},
     'restored original manifest':f=>f.edit=(p,x)=>{if(p==='manifest.json')x.asset_manifest_sha256='0'.repeat(64);},
     'restored original build profile':f=>f.edit=(p,x)=>{if(p==='native-build.json')x.native_build.source_sha='0'.repeat(40);},
     'restored original release':f=>f.edit=(p,x)=>{if(p==='producer-release.json')x.owner_task_id='FOREIGN';},
   });
   if(c.rollover.predecessor.terminal==='FINALIZED') {
     // Live APPLIED lease/pending/stage mutations do not describe this terminal
     // predecessor. Its nested APPLIED proof is authenticated from sealed bytes.
     for(const name of ['unapproved closure','wrong lease fence','wrong pending owner','wrong product state',
       'missing stage','changed stage hash','incomplete stage','wrong stage fence'])delete cases[name];
   }
 }
 const verified=new Map(),plain=new Map();
 for(const [name,edit] of Object.entries(cases))await t.test('rejects '+name,()=>{
   const f={c:structuredClone(c),m:structuredClone(m),d:structuredClone(d),edit:()=>{},sealedEdit:()=>{}};edit(f);
   const copy=(cache,key,read,p)=>{if(!cache.has(key))cache.set(key,read());const x=structuredClone(cache.get(key));f.edit(p,x);return x;};
   const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmFinalizedRetirementSources'],{
     path,spawnSync,fileURLToPath,...baseline,...material,...identity,...executorContract,...rolloverAdmission,...releaseData,...successorContract,
     fs:{...fs,readFileSync:(p,...args)=>{const bytes=fs.readFileSync(p,...args);return f.corrupt&&path.resolve(p)===path.resolve(f.corrupt)?Buffer.from('corrupt'):bytes;},existsSync:p=>f.present&&p.replaceAll('\\','/').endsWith(retired)?true:fs.existsSync(p)},
     readJson:p=>copy(plain,p,()=>baseline.readJson(p),path.relative(root,p).replaceAll('\\','/')),
     verifyReference:(r,ref)=>{const x=copy(verified,r+'|'+ref.path+'|'+ref.sha256,()=>verifyReference(r,ref),ref.path);if(ref.original_path)f.sealedEdit(ref.original_path,x);return x;}
   });
   assert.throws(()=>gate.verifyKrmFinalizedRetirementSources(f.m,root,f.c,0,f.d),/KRM_|V2_/);
 });
 assert.equal(sha(fs.readFileSync(path.join(root,journalPath))),before,'production journal unchanged');
 console.log('APPLIED_RETIREMENT_REPLAY '+JSON.stringify({packet_sha256:sha(fs.readFileSync(packetFile)),
   journal_sha256:before,negativeCases:Object.keys(cases).length,productionTouched:false}));
});

test('accepted same component retirement uses direct finalized baseline without historical recursion',()=>{
 const retired='public/ro/client/ui/original/login/t_login.jpg',authorized=identity.KRM.rollover.predecessor.web_overlays.flatMap(o=>o.live_amendment?.removed||[]),row={relative_path:retired,sha256:authorized.find(r=>r.path===retired).predecessor_sha256.toLowerCase()},baseBytes=Buffer.from(JSON.stringify({assets:[row]}));
 const spec={transaction_id:'CURRENT',terminal:'FINALIZED',journal_revision:13,lease_id:'lease',bundle_sha256:'b'.repeat(64),final_receipt_sha256:'c'.repeat(64),web_overlays:[]};
 const assets={git_sha:'asset',manifest_sha256:'d'.repeat(64),components:{existing_runtime_release:{manifest_sha256:sha(baseBytes)}}};
 const c={assets,rollover:{evidence_closure:'ACCEPTED_BASELINE_V1',predecessor:spec}},m={files:[],asset_manifest_sha256:assets.manifest_sha256,private_asset_base_package_root:'base'};
 const b={producer_binding:{},release:{asset_sha:'asset'},asset_component:{candidate:{path:'candidate.json',sha256:assets.manifest_sha256}},manifest:{path:'manifest.json'},files:[]};
 const j={status:'FINALIZED',revision:13,lease:{lease_id:'lease'},final_receipt:{path:'final.json',sha256:spec.final_receipt_sha256}};
 const receipt={result:'PROMOTED',transaction_id:'CURRENT',bundle_sha256:spec.bundle_sha256};let present=false,corruptBase=false,reads=[];
 const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmFinalizedRetirementSources'],{
  path,spawnSync,fileURLToPath,...baseline,...material,...identity,fs:{existsSync:()=>present,readFileSync:()=>corruptBase?Buffer.from('{}'):baseBytes},boundedPath:(r,p)=>r+'/'+p,
  verifyReference:(_root,r)=>{reads.push(r.path);if(r.path.endsWith('bundle.json'))return b;if(r.path.endsWith('journal.json'))return j;if(r.path==='final.json')return receipt;if(r.path==='candidate.json')return {assets:[]};if(r.path==='manifest.json')return {asset_manifest_sha256:assets.manifest_sha256};throw Error('unexpected historical read');},
  restoreKrmSealBinding:()=>({contract:{assets,rollover:{predecessor:{transaction_id:'UNREAD_HISTORY'}}}})});
 const run=()=>gate.verifyKrmFinalizedRetirementSources(m,'fixture',c,4);
 assert.equal(run()[0].relative_path,retired);assert.equal(reads.length,5);assert.ok(reads.every(p=>!p.includes('UNREAD_HISTORY')));
 for(const edit of ['live','current','previous','base','manifest','journal','nonterminal','component']){
  if(edit==='live')present=true;if(edit==='current')m.files.push({path:retired});if(edit==='previous')b.files.push({path:retired});if(edit==='base')corruptBase=true;if(edit==='manifest')m.asset_manifest_sha256='f'.repeat(64);if(edit==='journal')j.revision++;if(edit==='nonterminal')j.status='APPLIED';if(edit==='component')b.release.asset_sha='foreign';
  assert.throws(run,/RETIREMENT_/);present=false;m.files=[];b.files=[];corruptBase=false;m.asset_manifest_sha256=assets.manifest_sha256;j.revision=13;j.status='FINALIZED';b.release.asset_sha='asset';
 }
});

test('accepted retirement crosses only verified same-component Web overlays',()=>{
 const retired='public/ro/client/ui/original/login/t_login.jpg',authorization=identity.KRM.rollover.predecessor.web_overlays.flatMap(o=>o.live_amendment?.removed||[]).find(r=>r.path===retired);
 const row={relative_path:retired,sha256:authorization.predecessor_sha256.toLowerCase()},baseBytes=Buffer.from(JSON.stringify({assets:[row]}));
 const spec={transaction_id:'CURRENT',terminal:'FINALIZED',journal_revision:13,lease_id:'lease',bundle_sha256:'B'.repeat(64),final_receipt_sha256:'C'.repeat(64),web_overlays:[{transaction_id:'OVERLAY',final_receipt_sha256:'e'.repeat(64)}]};
 const assets={git_sha:'asset',manifest_sha256:'d'.repeat(64),components:{existing_runtime_release:{manifest_sha256:sha(baseBytes)}}};
 const c={assets,rollover:{evidence_closure:'ACCEPTED_BASELINE_V1',predecessor:spec}},m={files:[],asset_manifest_sha256:assets.manifest_sha256,private_asset_base_package_root:'base'};
 const b={producer_binding:{},release:{asset_sha:'asset'},asset_component:{candidate:{path:'candidate.json',sha256:assets.manifest_sha256}},manifest:{path:'manifest.json'},files:[]};
 const j={status:'FINALIZED',revision:13,lease:{lease_id:'lease',fencing_generation:26},final_receipt:{path:'final.json',sha256:'c'.repeat(64)}};
 const receipt={result:'PROMOTED',transaction_id:'CURRENT',bundle_sha256:'b'.repeat(64)};let rejectChain=false,chainFiles=[],calls=0,adopt=false;
 const innerBundle=structuredClone(b),innerSpec={...spec,transaction_id:'INNER',web_overlays:[]};
 const innerJournal={...j,final_receipt:{...j.final_receipt,path:'inner-final.json'}};
 const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmFinalizedRetirementSources'],{
  path,spawnSync,fileURLToPath,...baseline,...material,...identity,fs:{existsSync:()=>false,readFileSync:()=>baseBytes},boundedPath:(r,p)=>r+'/'+p,
  verifyReference:(_root,r)=>{if(r.path.endsWith('bundle.json'))return r.path.includes('/INNER/')?innerBundle:b;if(r.path.endsWith('journal.json'))return r.path.includes('/INNER/')?innerJournal:j;if(r.path==='inner-final.json')return {...receipt,transaction_id:'INNER'};if(r.path==='final.json')return receipt;if(r.path==='candidate.json')return {assets:[]};if(r.path==='manifest.json')return {asset_manifest_sha256:assets.manifest_sha256};throw Error('unexpected historical read');},
  restoreKrmSealBinding:()=>({contract:{assets,rollover:{evidence_closure:'ACCEPTED_BASELINE_V1',predecessor:adopt?innerSpec:{transaction_id:'UNREAD_HISTORY'}}}}),
  webOverlayReferences:(root,id)=>{assert.equal(root,'fixture');assert.equal(id,'OVERLAY');return {transaction_id:id};},
  verifyWebOverlayChain:args=>{calls++;assert.equal(args.spec,spec);assert.equal(args.base,'CURRENT');assert.equal(args.baseRelease,b.release);assert.equal(args.baseFence,26);assert.equal(args.baseFiles,b.files);assert.equal(args.overlays[0].transaction_id,'OVERLAY');assert.equal(args.load({path:'final.json'}),receipt);if(rejectChain)throw Error('KRM_WEB_OVERLAY_NOT_AUTHORIZED');return {files:chainFiles};}});
 const run=()=>gate.verifyKrmFinalizedRetirementSources(m,'fixture',c);
 assert.equal(run()[0].relative_path,retired);assert.equal(calls,1,'overlay validation is mandatory, including case-equivalent receipt hashes');
 rejectChain=true;assert.throws(run,/KRM_WEB_OVERLAY_NOT_AUTHORIZED/);rejectChain=false;
 for(const p of [retired,retired.toUpperCase()]){chainFiles=[{path:p}];assert.throws(run,/RETIREMENT_REINTRODUCED/);}chainFiles=[];
 receipt.bundle_sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_RECEIPT/);receipt.bundle_sha256='b'.repeat(64);
 j.final_receipt.sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_PREDECESSOR/);j.final_receipt.sha256='c'.repeat(64);
 b.asset_component.candidate.sha256='f'.repeat(64);assert.equal(run().length,0,'unmatched component never inherits through overlay');b.asset_component.candidate.sha256=assets.manifest_sha256;
 adopt=true;delete b.asset_component;assert.equal(run()[0].relative_path,retired,'asset-adopting intermediate retains bounded retirement ancestry');
 chainFiles=[{path:retired}];assert.throws(run,/RETIREMENT_REINTRODUCED/);chainFiles=[];
 b.release.asset_sha='foreign';assert.throws(run,/RETIREMENT_COMPONENT/);b.release.asset_sha='asset';
 c.rollover.evidence_closure='CURRENT_BASELINE_V1';assert.equal(run().length,0,'other closure modes retain existing boundary');
});

test('accepted retirement requires existing explicit path and original hash authorization',()=>{
 const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['acceptedBaselineRetirements'],{fs,path,spawnSync,fileURLToPath,...baseline,...material,...identity});
 const row={relative_path:'public/ro/client/ui/original/login/t_login.jpg',sha256:'a'.repeat(64)};
 const i={base:{assets:[row]},candidate:{assets:[]},bundle:{files:[]},manifest:{files:[]},absent:()=>true,authorized:[]};
 assert.throws(()=>gate.acceptedBaselineRetirements(i),/RETIREMENT_CHANGED/);
 i.authorized=[{path:row.relative_path,predecessor_sha256:'b'.repeat(64)}];assert.throws(()=>gate.acceptedBaselineRetirements(i),/RETIREMENT_CHANGED/);
 i.authorized[0].predecessor_sha256=row.sha256;assert.equal(gate.acceptedBaselineRetirements(i)[0],row);
 row.relative_path='public/ro/client/other.png';i.authorized[0].path=row.relative_path;assert.throws(()=>gate.acceptedBaselineRetirements(i),/RETIREMENT_CHANGED/);
});

test('G108 source gate preserves product identity with inspected test-only descendant',()=>{
  const product='1'.repeat(40),testSha='2'.repeat(40),productRef='refs/heads/product';
  const testRef='refs/heads/codex/g108-native-offline-harness-closure-20261005';
  const authority={repository:'fixture',accepted_source_sha:product,release_ref:productRef};
  const build={evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',native_git_sha:product,
    test_source_identity:{product_source_sha:product,source_sha:testSha,ref:testRef}};
  const tests=['tools/pa-command-contract/build-and-test-pa-contract.ps1',
    'tools/pa-command-contract/refine-source-harness.mjs','tools/pa-command-contract/test-merchant-native.cpp',
    'tools/shared-service-hub/run_cpp_contract_test.py','tools/shared-service-hub/test_hub_package.py'];
  let head=testSha,dirty=false,productRemote=product,testRemote=testSha,calls=[],ancestor=product;
  let diff=tests.map(p=>'M\t'+p).join('\n');
  const git=(_root,...args)=>{
    if(args[0]==='remote')return 'fixture';
    if(args[0]==='rev-parse')return head;
    if(args[0]==='status')return dirty?' M src/map/pc.cpp':'';
    if(args[0]==='merge-base')return ancestor;
    if(args[0]==='diff')return diff;
    if(args[0]==='ls-remote')return (args.at(-1)===productRef?productRemote:testRemote)+'\t'+args.at(-1);
    throw Error('unexpected git operation');
  };
  const source=sourceModule('ops/ro-stack/krm-successor-contract.mjs',['verifyKrmSource'],
    {fs,path,fileURLToPath,git,KRM:identity.KRM});
  const gate=sourceModule('ops/ro-stack/krm-release-precheck.mjs',['verifyKrmNativeSource'],
    {fs,path,fileURLToPath,git,KRM:identity.KRM,verifyKrmSource:(root,a)=>{calls.push(a);return source.verifyKrmSource(root,a);}});
  assert.equal(gate.verifyKrmNativeSource('fixture',authority,build),true);
  assert.equal(calls.at(-1).accepted_source_sha,testSha);assert.equal(authority.accepted_source_sha,product);
  productRemote='3'.repeat(40);assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,build),/KRM_RELEASE_REF_CHANGED/);productRemote=product;
  testRemote='3'.repeat(40);assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,build),/KRM_RELEASE_REF_CHANGED/);testRemote=testSha;
  dirty=true;assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,build),/KRM_SOURCE_NOT_CLEAN_EXACT_SHA/);dirty=false;
  assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,{...build,native_git_sha:testSha}),/KRM_NATIVE_TEST_PRODUCT_IDENTITY/);
  ancestor=testSha;assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,build),/KRM_NATIVE_TEST_ANCESTRY/);ancestor=product;
  diff+='\nM\tsrc/map/pc.cpp';assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,build),/KRM_NATIVE_TEST_PAYLOAD_CHANGED/);diff=tests.map(p=>'M\t'+p).join('\n');
  assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,build,[tests[0]]),/KRM_NATIVE_TEST_PAYLOAD_CHANGED/);
  assert.throws(()=>gate.verifyKrmNativeSource('fixture',authority,null),/KRM_SOURCE_NOT_CLEAN_EXACT_SHA/);
  head=product;assert.equal(gate.verifyKrmNativeSource('fixture',authority,null),true);
});

test('finalized Native predecessor retains sealed retirement and rejects reintroduction',()=>{
  const retired='public/ro/client/ui/original/login/t_login.jpg',row={relative_path:retired,sha256:'a'.repeat(64)};
  const spec={transaction_id:'CURRENT',terminal:'FINALIZED',journal_revision:11,lease_id:'lease',bundle_sha256:'b'.repeat(64),final_receipt_sha256:'c'.repeat(64),web_overlays:[]};
  const contract={assets:{git_sha:'asset',manifest_sha256:'d'.repeat(64)},rollover:{evidence_closure:'CURRENT_BASELINE_V1',predecessor:spec}};
  const bundle={producer_binding:{},release:{asset_sha:'asset'},asset_component:{candidate:{sha256:'d'.repeat(64)},previous:{path:'previous.json'}},predecessor:{transaction_id:'BASE'},files:[]};
  const journal={status:'FINALIZED',revision:11,lease:{lease_id:'lease'},final_receipt:{path:'final.json',sha256:spec.final_receipt_sha256}};
  const receipt={result:'PROMOTED',transaction_id:'CURRENT',bundle_sha256:spec.bundle_sha256},m={files:[]};let present=false;
  const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmFinalizedRetirementSources','verifyKrmInheritedRetirementSources'],{
    path,spawnSync,fileURLToPath,...baseline,...material,...identity,fs:{existsSync:()=>present},boundedPath:(root,p)=>root+'/'+p,
    verifyReference:(_root,r)=>r.path.endsWith('bundle.json')?bundle:r.path.endsWith('journal.json')?journal:r.path==='final.json'?receipt:{assets:[row]},
    restoreKrmSealBinding:()=>({contract:{assets:contract.assets,rollover:{predecessor:{web_overlays:[{live_amendment:{removed:[{path:retired,predecessor_sha256:'a'.repeat(64)}]}}]}}}}),
    predecessorEvidence:()=>({value:{}}),predecessorLease:()=>({}),effectivePredecessor:()=>({chain:{removed:[retired]},files:[]})});
  const run=()=>gate.verifyKrmFinalizedRetirementSources(m,'fixture',contract);
  const inherited=gate.verifyKrmInheritedRetirementSources(m,'fixture',contract);
  assert.equal(inherited.length,0);
  assert.equal(run()[0],row);m.files.push({path:retired});assert.throws(run,/RETIREMENT_CHANGED/);m.files=[];
  present=true;assert.throws(run,/RETIREMENT_CHANGED/);present=false;
  row.sha256='e'.repeat(64);assert.throws(run,/RETIREMENT_CHANGED/);row.sha256='a'.repeat(64);
  journal.revision++;assert.throws(run,/RETIREMENT_PREDECESSOR/);journal.revision--;
  receipt.bundle_sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_RECEIPT/);receipt.bundle_sha256=spec.bundle_sha256;
  contract.rollover.evidence_closure='ACCEPTED_BASELINE_V1';assert.equal(run()[0],row,'accepted baseline keeps the sealed retirement');
  contract.rollover.evidence_closure=null;assert.equal(run().length,0);contract.rollover.evidence_closure='CURRENT_BASELINE_V1';
  bundle.release.asset_sha='foreign';assert.throws(run,/RETIREMENT_COMPONENT/);
});

test('asset-adopting finalized successor carries its predecessor sealed retirement',()=>{
  const retired='public/ro/client/ui/original/login/t_login.jpg',row={relative_path:retired,sha256:'a'.repeat(64)};
  const mk=(id,bundle,overlays)=>({spec:{transaction_id:id,terminal:'FINALIZED',journal_revision:1,lease_id:'l-'+id,bundle_sha256:id[0].repeat(64),final_receipt_sha256:'c'.repeat(64),web_overlays:[]},
    bundle:{manifest:{path:'manifest.json'},...bundle},journal:{status:'FINALIZED',revision:1,lease:{lease_id:'l-'+id},final_receipt:{path:id+'/final.json',sha256:'c'.repeat(64)}},
    receipt:{result:'PROMOTED',transaction_id:id,bundle_sha256:id[0].repeat(64)},overlays});
  const older=mk('BASE',{producer_binding:{},release:{asset_sha:'asset'},asset_component:{candidate:{sha256:'d'.repeat(64)},previous:{path:'previous.json'}},predecessor:{transaction_id:'ROOT'},files:[]},
    [{live_amendment:{removed:[{path:retired,predecessor_sha256:'a'.repeat(64)}]}}]);
  const adopter=mk('ADOPT',{producer_binding:{},release:{asset_sha:'asset'},predecessor:{transaction_id:'BASE'},files:[]},[]);
  const adopterContract={assets:{git_sha:'asset',manifest_sha256:'d'.repeat(64)},rollover:{evidence_closure:'ACCEPTED_BASELINE_V1',predecessor:older.spec}};
  const current={assets:adopterContract.assets,rollover:{evidence_closure:'ACCEPTED_BASELINE_V1',predecessor:adopter.spec}};
  const kept={relative_path:'public/kept.png',sha256:'1'.repeat(64),size:1};
  const added={relative_path:'public/rainbow.png',sha256:'2'.repeat(64),size:2};
  const previous={assets:[kept]},candidate={assets:[kept,added]};
  const byId={BASE:older,ADOPT:adopter},m={files:[]};let depthLimited=false,extension=null,unboundPrevious=false;
  const pick=p=>byId[p.split('/').find(x=>byId[x])||p.split('/')[0]];
  const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmFinalizedRetirementSources'],{
    path,spawnSync,fileURLToPath,...baseline,...material,...identity,verifyKrmCompositeAssetExtension,
    isPinnedKrmManifest:(m,c)=>sha(json(m))===c.assets.manifest_sha256,validateManifest:()=> 'a'.repeat(64),
    validateReleaseData:x=>{if(!x)throw Error('KRM_RELEASE_REQUIRED');return x;},
    equal:executorContract.equal,
    fs:{existsSync:()=>false,readFileSync:p=>p===current.rollover.assets?.previous?.path
      ?Buffer.from(unboundPrevious?'{}':json(candidate)):Buffer.from(json(extension))},boundedPath:(root,p)=>root+'/'+p,
    verifyReference:(_root,r)=>{if(r.path==='additive-previous.json')return previous;if(r.path==='additive-candidate.json')return candidate;
      const x=pick(r.path);return r.path.endsWith('bundle.json')?x.bundle:r.path.endsWith('journal.json')?x.journal:
      r.path==='manifest.json'?{files:[],asset_manifest_sha256:adopterContract.assets.manifest_sha256}:
      r.path.endsWith('final.json')?x.receipt:{assets:[row]};},
    restoreKrmSealBinding:b=>b===adopter.bundle?{contract:depthLimited?{...adopterContract,assets:{git_sha:'other'}}:adopterContract}:
      {contract:{assets:{git_sha:'asset',manifest_sha256:'d'.repeat(64)},rollover:{predecessor:{web_overlays:older.overlays}}}},
    predecessorEvidence:()=>({value:{}}),predecessorLease:()=>({}),effectivePredecessor:()=>({chain:{removed:[retired]},files:[]})});
  assert.equal(gate.verifyKrmFinalizedRetirementSources(m,'fixture',current)[0],row,'retirement inherited through adopting successor');
  m.files.push({path:retired});assert.throws(()=>gate.verifyKrmFinalizedRetirementSources(m,'fixture',current),/RETIREMENT_CHANGED/);m.files=[];
  adopter.bundle.asset_component={candidate:{sha256:'d'.repeat(64)}};
  assert.equal(gate.verifyKrmFinalizedRetirementSources(m,'fixture',current).length,0,'component without verified delta does not inherit');
  delete adopter.bundle.asset_component;depthLimited=true;
  assert.equal(gate.verifyKrmFinalizedRetirementSources(m,'fixture',current).length,0,'adopted component must match its sealed contract');
  depthLimited=false;
  adopterContract.assets={git_sha:'next',manifest_sha256:'e'.repeat(64),additional_paths:[added]};
  current.assets=adopterContract.assets;
  adopterContract.rollover.assets={previous:{sha256:'d'.repeat(64)}};
  adopterContract.rollover.asset_additions=[added.relative_path];
  adopter.bundle.release.asset_sha='next';
  adopter.bundle.asset_component={previous:{path:'additive-previous.json',sha256:'d'.repeat(64)},candidate:{path:'additive-candidate.json',sha256:'e'.repeat(64)}};
  adopter.bundle.asset_delta=verifyKrmCompositeAssetExtension(previous,candidate,adopterContract);
  const run=()=>gate.verifyKrmFinalizedRetirementSources(m,'fixture',current);
  assert.equal(run()[0],row,'additive successor retains previously accepted retirement');
  adopter.bundle.asset_component.previous.sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_COMPONENT/);
  adopter.bundle.asset_component.previous.sha256='d'.repeat(64);
  adopter.bundle.asset_delta.added[0].sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_DELTA/);
  adopter.bundle.asset_delta=verifyKrmCompositeAssetExtension(previous,candidate,adopterContract);
  candidate.assets[0]={...kept,size:99};assert.throws(run,/COMPOSITE_METADATA_CHANGED/);candidate.assets[0]=kept;
  candidate.assets.shift();assert.throws(run,/COMPOSITE_METADATA_CHANGED/);candidate.assets.unshift(kept);
  candidate.assets.push(row);assert.throws(run,/ASSET_DELTA_NOT_ADMITTED/);candidate.assets.pop();
  adopter.bundle.files.push({path:retired});assert.throws(run,/RETIREMENT_CHANGED/);adopter.bundle.files=[];
  assert.equal(gate.verifyKrmFinalizedRetirementSources(m,'fixture',current,4).length,0,'bounded predecessor depth');
  assert.equal(run()[0],row);
  // A new candidate is separate from both sealed predecessor generations.
  // Keep the old manifest authenticated, then validate the actual additive rows.
  const oldHash=sha(json(candidate)),extra={relative_path:'public/extra.png',sha256:'3'.repeat(64),size:3};
  adopterContract.assets.manifest_sha256=oldHash;
  adopter.bundle.asset_component.candidate.sha256=oldHash;
  adopter.bundle.asset_delta=verifyKrmCompositeAssetExtension(previous,candidate,adopterContract);
  extension={assets:[...candidate.assets,extra]};
  current.assets={git_sha:'extension',manifest_sha256:sha(json(extension)),manifest_path:'candidate.json',
    asset_tree_sha256:'a'.repeat(64),additional_paths:[extra]};
  current.rollover.assets={previous:{path:path.resolve('authenticated-previous.json'),sha256:oldHash}};
  current.rollover.asset_additions=[extra.relative_path];
  m.private_asset_checkout_root='fixture-private';m.asset_manifest_sha256=current.assets.manifest_sha256;
  current.owner='owner';
  m.release_data={owner_task_id:'owner',digest:'9'.repeat(64),predecessor:{product:{deploy_id:'ADOPT'}},sources:{assets:{sha:'extension'}}};
  current.binding={release_manifest_digest:m.release_data.digest,predecessor:structuredClone(m.release_data.predecessor)};
  const bindCandidate=()=>{current.assets.manifest_sha256=sha(json(extension));m.asset_manifest_sha256=current.assets.manifest_sha256;};
  assert.equal(run()[0],row,'new additive candidate inherits each generation under its own sealed manifest');
  extension.assets[0]={...kept,size:99};bindCandidate();assert.throws(run,/COMPOSITE_METADATA_CHANGED/);
  extension.assets[0]=kept;bindCandidate();
  extension.assets.push(row);bindCandidate();assert.throws(run,/ASSET_DELTA_NOT_ADMITTED|RETIREMENT_CHANGED/);
  extension.assets.pop();bindCandidate();
  m.files.push({path:retired.toUpperCase()});assert.throws(run,/RETIREMENT_CHANGED/);m.files=[];
  current.rollover.assets.previous.sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_COMPONENT/);
  current.rollover.assets.previous.sha256=oldHash;
  unboundPrevious=true;assert.throws(run,/RETIREMENT_COMPONENT/);unboundPrevious=false;
  m.asset_manifest_sha256='f'.repeat(64);assert.throws(run,/RETIREMENT_COMPONENT/);
  m.asset_manifest_sha256=current.assets.manifest_sha256;
  assert.equal(run()[0],row);
});

test('G108 inherited retirement preserves prior metadata and requires exact evidence and current absence',()=>{
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-inherited-')));
  const put=(p,o)=>{const f=path.join(root,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,json(o));return f;};
  const ref=p=>({path:p,sha256:sha(fs.readFileSync(path.join(root,p)))});
  const retired='public/ro/client/ui/original/login/t_login.jpg',kept='public/kept.png',added='public/new.png';
  const row=p=>({relative_path:p,sha256:sha(p),size:p.length});
  try {
    const previous={assets:[row(retired),row(kept)]},next={assets:[row(kept),row(added)]};
    const old=put('private/previous.json',previous),tx='.local/ro-stack/krm-transactions/BASE';
    put(tx+'/bundle/manifest.json',{asset_manifest_sha256:sha(fs.readFileSync(old))});
    const bundle={manifest:{path:'manifest.json',sha256:ref(tx+'/bundle/manifest.json').sha256},
      files:previous.assets.map(r=>({path:r.relative_path,sha256:r.sha256,source_class:'PRIVATE_ASSET_RELEASE'}))};
    put(tx+'/bundle/bundle.json',bundle);put(tx+'/journal.json',{status:'FINALIZED',revision:11,lease:{lease_id:'held',fencing_generation:12}});
    const contract={rollover:{asset_additions:[added],assets:{previous:{path:old,sha256:sha(fs.readFileSync(old))}},predecessor:{
      transaction_id:'BASE',bundle_sha256:ref(tx+'/bundle/bundle.json').sha256,journal_sha256:ref(tx+'/journal.json').sha256,
      terminal:'FINALIZED',journal_revision:11,lease_id:'held',release:{},web_overlays:[{transaction_id:'FIRST',
        live_amendment:{removed:[{path:retired,predecessor_sha256:sha(retired)}]}},{transaction_id:'LATER'}]}},
      assets:{additional_paths:[row(added)]}};
    const m={removed_files:[],files:next.assets.map(r=>({path:r.relative_path}))};let chainCalls=0;
    const gate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['verifyKrmInheritedRetirementSources'],{
      fs,path,spawnSync,fileURLToPath,...baseline,...material,...identity,verifyReference,
      webOverlayReferences:(_root,id)=>({transaction_id:id}),
      verifyWebOverlayChain:args=>{chainCalls++;assert.equal(args.baseFence,12);assert.equal(args.overlays.length,2);
        return {removed:[retired],files:bundle.files.filter(r=>r.path!==retired)};}});
    const run=()=>gate.verifyKrmInheritedRetirementSources(m,root,contract);
    const inherited=run();assert.equal(inherited.length,1);assert.ok(chainCalls>0);
    const delta=verifyKrmCompositeAssetExtension(previous,next,contract,inherited.map(r=>({path:r.relative_path,before_sha256:r.sha256})));
    assert.equal(delta.adopted.length,1);assert.equal(delta.added.length,1);
    assert.deepEqual(verifyKrmCompositeAssetExtension(previous,next,contract,[],[{path:kept}]),delta);
    assert.throws(()=>verifyKrmCompositeAssetExtension(previous,next,contract,[],[]),/RETIREMENT_UNAUTHORIZED/);
    const changedRetired={assets:[...next.assets,{...row(retired),sha256:'0'.repeat(64)}]};
    assert.throws(()=>verifyKrmCompositeAssetExtension(previous,changedRetired,contract,[],[{path:kept}]),/RETIREMENT_CHANGED/);
    assert.throws(()=>verifyKrmCompositeAssetExtension(previous,next,contract),/METADATA_CHANGED/);
    put(retired,'REINTRODUCED');assert.throws(run,/INHERITED_RETIREMENT_CHANGED/);fs.unlinkSync(path.join(root,retired));
    m.files.push({path:retired});assert.throws(run,/INHERITED_RETIREMENT_CHANGED/);m.files.pop();
    const before=contract.rollover.assets.previous.sha256;contract.rollover.assets.previous.sha256='0'.repeat(64);
    assert.throws(run,/INHERITED_RETIREMENT_MANIFEST/);contract.rollover.assets.previous.sha256=before;
    fs.appendFileSync(path.join(root,tx,'bundle/bundle.json'),' ');assert.throws(run,/CHANGED|MISMATCH/);
  } finally {
    assert.equal(path.dirname(root),fs.realpathSync.native(os.tmpdir()));assert.ok(path.basename(root).startsWith('krm-inherited-'));
    fs.rmSync(root,{recursive:true});
  }
});

test('actual successor retirement admission: accepted builder omission binds predecessor and rejects wrong or undeclared omissions',()=>{
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-admission-')));
  const put=(root,p,value)=>{const file=path.join(root,...p.split('/'));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.isBuffer(value)||typeof value==='string'?value:json(value));return file;};
  const reference=file=>({path:file,sha256:sha(fs.readFileSync(file)),size:fs.statSync(file).size});
  const git=(root,...args)=>{const r=spawnSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
  const retired='public/ro/client/ui/original/login/t_login.jpg',kept='public/ro/client/ui/original/login/retained.png',added='public/ro/client/bgm/fixture.mp3';
  const bytes=new Map([[retired,'TINY_RETIRED_PREIMAGE'],[kept,'TINY_KEPT'],[added,'TINY_ADDED_AUDIO']]);
  const row=p=>({relative_path:p,size:Buffer.byteLength(bytes.get(p)),sha256:sha(bytes.get(p)),required_for_web_runtime:true,extension:path.extname(p),source_class:'PRIVATE_PACKAGE_REQUIRED',source_provenance:{kind:p===added?'USER_PROVIDED_AUDIO':'AUTHORIZED_CLIENT_FILE_HASH_MATCH'}});
  const manifest=paths=>{const assets=paths.map(row).sort((a,b)=>a.relative_path<b.relative_path?-1:1);return {schema_version:1,asset_count:assets.length,package_required_asset_count:assets.length,source_class_counts:{AUTHORIZED_CLIENT_SOURCE:0,PRIVATE_PACKAGE_REQUIRED:assets.length},assets,expected_package_tree_sha256:sha(assets.map(r=>`${r.relative_path}\0${r.size}\0${r.sha256}\n`).join(''))};};
  try{
    const candidate=path.join(base,'candidate'),production=path.join(base,'runtime'),privateRoot=path.join(base,'private'),basePackage=path.join(base,'base-package');for(const p of [candidate,production,privateRoot,basePackage])fs.mkdirSync(p);
    put(candidate,'ops/ro-stack/dashboard.mjs','console.log("ISOLATED_SOURCE_ONLY");\n');
    git(candidate,'init','-q');git(candidate,'config','user.name','Fixture');git(candidate,'config','user.email','fixture@invalid.local');git(candidate,'add','--','ops/ro-stack/dashboard.mjs');git(candidate,'commit','-qm','fixture');git(candidate,'remote','add','origin',identity.KRM.web.repository);const webSha=git(candidate,'rev-parse','HEAD');
    const prior=manifest([retired,kept]),increment=manifest([added]),previousFile=put(base,'previous-manifest.json',prior),incrementFile=put(base,'increment-manifest.json',increment);
    const input=put(base,'builder-input.json',{schema_version:1,web_head:webSha,base_manifest:reference(previousFile),increment_manifest:reference(incrementFile),retirements:[row(retired)]});
    const output=path.join(base,'successor-draft'),built=metadataOnlyIncrement(input,output),draft=baseline.readJson(path.join(output,'metadata-draft.json'));
    assert.equal(built.retired,1);assert.equal(draft.status,'NOT_ADMITTED');assert.equal(draft.manifest.assets.some(r=>r.relative_path===retired),false);material.validateManifest(draft.manifest);
    put(privateRoot,'manifest.json',json(draft.manifest));put(basePackage,'manifest.json',json(prior));put(basePackage,'provenance.json',{evidence_domain:'TINY_ISOLATED_METADATA'});
    const lock={schema_version:1,package_id:'ghost-island-web-runtime-assets-v1',package_version:'1.2.0',asset_count:prior.asset_count,manifest_sha256:reference(previousFile).sha256,created_from_web_head:webSha};
    put(basePackage,'asset-package.json',{...lock,source_authority:'PRIVATE_CANONICAL_ASSET_PACKAGE',asset_tree_sha256:prior.expected_package_tree_sha256,approval_reference:'ISOLATED_FIXTURE_ONLY'});
    for(const p of [retired,kept])put(basePackage,'assets/'+p,bytes.get(p));lock.package_sha256=material.packageDigest(basePackage,prior.expected_package_tree_sha256);assert.equal(material.validatePackage(basePackage,prior,prior.expected_package_tree_sha256,lock).ok,true);
    const contract=structuredClone(identity.KRM);contract.owner='ISOLATED_RETIREMENT_OWNER';contract.web.accepted_source_sha=webSha;contract.web.release_ref='refs/heads/isolated-web';contract.native.accepted_source_sha='c'.repeat(40);contract.assets.manifest_path='manifest.json';contract.assets.package_metadata_path='asset-package.json';contract.assets.manifest_sha256=sha(json(draft.manifest));contract.assets.asset_tree_sha256=draft.manifest.expected_package_tree_sha256;contract.assets.asset_count=draft.manifest.asset_count;contract.assets.additional_paths=draft.manifest.assets.map(({relative_path,sha256,size})=>({relative_path,sha256,size}));
    contract.assets.components.existing_runtime_release={...contract.assets.components.existing_runtime_release,manifest_sha256:lock.manifest_sha256,package_sha256:lock.package_sha256};
    const packageMeta={manifest_sha256:contract.assets.manifest_sha256,asset_tree_sha256:contract.assets.asset_tree_sha256,asset_count:contract.assets.asset_count,package_version:contract.assets.package_version,components:contract.assets.components};put(privateRoot,'asset-package.json',packageMeta);contract.assets.package_sha256=sha(json(packageMeta));
    git(privateRoot,'init','-q');git(privateRoot,'config','user.name','Fixture');git(privateRoot,'config','user.email','fixture@invalid.local');git(privateRoot,'add','--','manifest.json','asset-package.json');git(privateRoot,'commit','-qm','private-fixture');git(privateRoot,'remote','add','origin','https://github.com/'+contract.assets.repository+'.git');contract.assets.git_sha=git(privateRoot,'rev-parse','HEAD');
    put(candidate,'.git/info/exclude',[kept,added].join('\n')+'\n');for(const p of [retired,kept])put(production,p,bytes.get(p));for(const p of [kept,added])put(candidate,p,bytes.get(p));
    const priorTx='ISOLATED_PREDECESSOR',tx='.local/ro-stack/krm-transactions/'+priorTx,oldManifest={asset_manifest_sha256:lock.manifest_sha256},oldManifestPath=put(production,tx+'/bundle/manifest.json',oldManifest);
    const oldBundlePath=put(production,tx+'/bundle/bundle.json',{manifest:{path:'manifest.json',sha256:sha(fs.readFileSync(oldManifestPath))},files:prior.assets.map(r=>({path:r.relative_path,sha256:r.sha256,source_class:'PRIVATE_ASSET_RELEASE'}))});
    contract.rollover.predecessor={...contract.rollover.predecessor,transaction_id:priorTx,bundle_sha256:sha(fs.readFileSync(oldBundlePath)),web_overlays:[]};contract.rollover.assets={previous:reference(previousFile),candidate:reference(path.join(privateRoot,'manifest.json'))};
    const nativeSha=contract.native.accepted_source_sha,paths=['ops/ro-stack/dashboard.mjs',...draft.manifest.assets.map(r=>r.relative_path)];
    const files=paths.map(p=>({path:p,relative_path:p,sha256:baseline.digest(path.join(candidate,p)),candidate_sha256:baseline.digest(path.join(candidate,p)),size:fs.statSync(path.join(candidate,p)).size,source_class:p.startsWith('public/')?'PRIVATE_ASSET_RELEASE':'GIT_SOURCE',production_preimage:p===kept?'PRESENT':'ABSENT',production_preimage_sha256:p===kept?baseline.digest(path.join(production,p)):null}));
    const deleted={path:retired,operation:'DELETE',before_sha256:baseline.digest(path.join(production,retired)),after_sha256:null};
    const release=releaseData.sealReleaseData({schema_version:releaseData.RELEASE_SCHEMA,release_id:'ISOLATED_ADMISSION',owner_task_id:contract.owner,kind:'NATIVE_SUCCESSOR',executor:{schema_version:releaseData.EXECUTOR_SCHEMA,sha256:'1'.repeat(64),adapter:'canonical-krm-native'},sources:{web:{repository:contract.web.repository,ref:contract.web.release_ref,sha:webSha},native:{repository:contract.native.repository,ref:contract.native.release_ref,sha:nativeSha},assets:{repository:'https://github.com/'+contract.assets.repository+'.git',ref:contract.assets.release_ref,sha:contract.assets.git_sha}},predecessor:{product:{deploy_id:priorTx,fence:17,receipt_sha256:'2'.repeat(64),inventory_sha256:'3'.repeat(64),native_sha:nativeSha,asset_sha:contract.assets.git_sha},transaction:{transaction_id:priorTx,fence:17,revision:3,status:'FINALIZED',receipt_sha256:'2'.repeat(64)}},inventory:files.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),changes:[...files.map(r=>({path:r.path,operation:r.production_preimage==='ABSENT'?'ADD':'REPLACE',before_sha256:r.production_preimage_sha256,after_sha256:r.sha256})),deleted],private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,required_paths:draft.manifest.assets.map(r=>r.relative_path)},database:{policy:'RETAIN',schema_before:'4'.repeat(64),schema_after:'4'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
    contract.binding={release_manifest_digest:release.digest};
    const m={schema_version:'web-complete-v1',promotion_mode:contract.mode,candidate_id:'ISOLATED_ADMISSION',candidate_root:candidate,production_root:production,web_git_sha:webSha,candidate_commit:webSha,candidate_native_commit:nativeSha,asset_git_sha:contract.assets.git_sha,canonical_repository:contract.web.repository,canonical_branch:'isolated-web',asset_release:contract.assets.release_tag,asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256,generated_at:'ISOLATED_ONLY',file_count:files.length,total_payload_bytes:files.reduce((n,r)=>n+r.size,0),removed_files:[deleted],files,release_data:release,private_asset_package_root:candidate,private_asset_checkout_root:privateRoot,private_asset_base_package_root:basePackage};
    const parserSource=process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'];assert.equal(typeof parserSource,'string');const exports={},module={exports};vm.runInNewContext(parserSource,{exports,module},{filename:'EXISTING_NODE_VENDORED_ACORN'});
    const actualClosure=sourceModule('ops/ro-stack/manifest-runtime-closure.mjs',['runtimeClosure'],{createHash,...fs,...path,fileURLToPath,createRequire:()=>name=>{assert.equal(name,'acorn');return module.exports;}});
    const calls=[];
    const externalSpawn=(command,args,options)=>{if(command==='python'){calls.push('REMOTE_RELEASE_FACT');return {status:0,stdout:json({private:true,immutable:true,release_id:contract.assets.components.existing_runtime_release.release_id,manifest_sha256:lock.manifest_sha256,archive_sha256:contract.assets.components.existing_runtime_release.archive_sha256})};}if(command==='git'&&args[0]==='ls-remote'){calls.push('REMOTE_REF_FACT');return {status:0,stdout:contract.assets.git_sha+'\t'+contract.assets.release_ref};}return spawnSync(command,args,options);};
    const privateGate=sourceModule('ops/ro-stack/krm-private-asset-gate.mjs',['readKrmAssetManifest','readKrmPayloadAssetManifest','verifyKrmAssetSources',...(fs.readFileSync(path.join(toolingRoot,'ops/ro-stack/krm-private-asset-gate.mjs'),'utf8').includes('export function verifyKrmRetirementSources')?['verifyKrmRetirementSources']:[])],{fs,path,spawnSync:externalSpawn,fileURLToPath,...identity,...material,...baseline,readJson:p=>path.resolve(p)===path.resolve(toolingRoot,'docs/project-control/web-runtime-asset-package-lock-v1.2.0.json')?lock:baseline.readJson(p)});
    const inspect=(root,stage,expected,options)=>{try{return privateGate.verifyKrmAssetSources({privateRoot:options.privateRoot,basePackageRoot:options.basePackageRoot,stageRoot:stage,contract:options.contract});}catch{return {available:false};}};
    const actual=sourceModule('ops/ro-stack/web-complete-manifest.mjs',['admission'],{fs,path,createHash,spawnSync,fileURLToPath,...baseline,runtimeClosure:actualClosure.runtimeClosure,inspectPrivatePackage:inspect,assetReleaseErrors,POST_DEBT,verifyPostDebtEolProof,...identity,...privateGate,...releaseData,G95,assertG95WebOnlyScope,assertG95InheritedMp4,assertV2InheritedMp4});
    const run=value=>{value.manifest_digest=web.manifestDigest(value);const file=put(base,'web-manifest.json',value);return actual.admission(file,production,{contract,verifyRemote:false});};
    const result=run(m);assert.equal(result.PRESTAGE_COMPLETE,true);assert.equal(result.manifest.files.some(r=>r.path===retired),false);assert.ok(calls.includes('REMOTE_RELEASE_FACT'));assert.equal(fs.readFileSync(path.join(production,retired),'utf8'),bytes.get(retired));
    contract.rollover.predecessor.web_overlays=[{live_amendment:{removed:[{path:retired}]}}];
    assert.throws(()=>privateGate.readKrmPayloadAssetManifest(privateRoot,contract),/KRM_RETIRED_ASSET_UNKNOWN/);
    assert.equal(privateGate.readKrmPayloadAssetManifest(privateRoot,contract,{releaseManifest:m,productionRoot:production}).assets.some(r=>r.relative_path===retired),false);
    contract.rollover.predecessor.web_overlays=[{live_amendment:{removed:[{path:'public/ro/client/ui/login-background-09.png'}]}}];
    assert.throws(()=>privateGate.readKrmPayloadAssetManifest(privateRoot,contract,{releaseManifest:m,productionRoot:production}),/KRM_RETIRED_ASSET_UNKNOWN/);contract.rollover.predecessor.web_overlays=[];
    const wrong=structuredClone(m),changed=releaseData.sealReleaseData({...release,changes:release.changes.map(r=>r.operation==='DELETE'?{...r,before_sha256:'0'.repeat(64)}:r)});wrong.release_data=changed;wrong.removed_files=changed.changes.filter(r=>r.operation==='DELETE');contract.binding.release_manifest_digest=changed.digest;assert.throws(()=>run(wrong),/REMOVAL_SOURCE_UNBOUND/);contract.binding.release_manifest_digest=release.digest;
    const omitted=structuredClone(m),withoutDelete=releaseData.sealReleaseData({...release,changes:release.changes.filter(r=>r.operation!=='DELETE')});omitted.release_data=withoutDelete;omitted.removed_files=[];contract.binding.release_manifest_digest=withoutDelete.digest;assert.throws(()=>run(omitted),/PRIVATE_ASSET_RELEASE_INVALID|BASE_ASSET_NOT_PRESERVED/);contract.binding.release_manifest_digest=release.digest;
    const badRef=contract.rollover.assets.previous.sha256;contract.rollover.assets.previous.sha256='0'.repeat(64);assert.throws(()=>run(m),/REMOVAL_SOURCE_UNBOUND/);contract.rollover.assets.previous.sha256=badRef;
    const oldBundle=fs.readFileSync(oldBundlePath);fs.appendFileSync(oldBundlePath,' ');assert.throws(()=>run(m),/REMOVAL_SOURCE_UNBOUND/);fs.writeFileSync(oldBundlePath,oldBundle);
    assert.equal(fs.readFileSync(path.join(production,retired),'utf8'),bytes.get(retired));
    console.log('RETIREMENT_ADMISSION_EVIDENCE '+json({evidence_domain:'ACTUAL_ADMISSION_BUILDER_LOCAL_GIT_PRIVATE_VALIDATORS; REMOTE_RELEASE_AND_LOCK_TRANSPORT_FACTS_ISOLATED',builder_status:built.status,successor_omits_retired:true,actual_admission:true,wrong_beforehash:'REJECTED',undeclared_omission:'REJECTED',wrong_previous_reference:'REJECTED',tampered_predecessor_bundle:'REJECTED',production_mutated:false,fixture_base:base,manifest_sha256:contract.assets.manifest_sha256,private_gate_sha256:sha(fs.readFileSync(path.join(toolingRoot,'ops/ro-stack/krm-private-asset-gate.mjs'))),admission_sha256:sha(fs.readFileSync(path.join(toolingRoot,'ops/ro-stack/web-complete-manifest.mjs'))),remote_fact_calls:calls.length,parser:{source:'EXISTING_NODE_RUNTIME_VENDORED_ACORN',version:module.exports.version,sha256:sha(parserSource)},runtime_closure_source_sha256:sha(fs.readFileSync(path.join(toolingRoot,'ops/ro-stack/manifest-runtime-closure.mjs')))}).trim());
  }finally{assert.equal(path.dirname(base).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase());assert.ok(path.basename(base).startsWith('krm-admission-'));fs.rmSync(base,{recursive:true,force:true});assert.equal(fs.existsSync(base),false);}
});
