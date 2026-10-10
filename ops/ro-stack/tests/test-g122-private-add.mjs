import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import vm from 'node:vm';
import os from 'node:os';
const hash=b=>createHash('sha256').update(b).digest('hex').toUpperCase();
const isolated=process.env.G122_ISOLATED==='1';
// Fixture-only substitutions: five tiny payload pins and the existing OS-temp
// test authority. Real source/package bytes are tested without these hooks.
if(isolated)registerHooks({load(url,ctx,next){const r=next(url,ctx);if(r.format!=='module')return r;
 let s=String(r.source);
 if(url.endsWith('/krm-release-data.mjs'))s=s.replace(/export const G121_PRIVATE=Object.freeze\((\{[^\n]+\})\);/,(_,j)=>{
  const p=JSON.parse(j);for(const row of p.rows){const b=Buffer.from('fixture '+row.path);row.sha256=hash(b);row.size=b.length;}
  return 'export const G121_PRIVATE=Object.freeze('+JSON.stringify(p)+');';});
 if(url.endsWith('/krm-web-only-admission.mjs'))s=s.replace('readV2InheritedAssetProof(manifest,options={})','readV2InheritedAssetProof(manifest,options={testMode:true})');
 return {...r,source:s};}});
const D=await import('../krm-release-data.mjs');
const {G121_PRIVATE:A,sealReleaseData,validateReleaseData,assertReleaseScope,dataHash}=D;
const E=await import('../krm-web-only-executor.mjs');
const {manifestDigest}=await import('../web-complete-manifest.mjs');
const app='ops/ro-stack/dashboard/app.js',before='1'.repeat(64),after='2'.repeat(64);
function data(){const native='3'.repeat(40),asset={repository:A.repository,ref:A.ref,sha:A.sha};return sealReleaseData({
 schema_version:D.RELEASE_SCHEMA,release_id:'G122_TEST',owner_task_id:'G122',kind:'WEB_PRIVATE_ADD',
 executor:{schema_version:D.EXECUTOR_SCHEMA,sha256:'4'.repeat(64),adapter:'canonical-dashboard'},
 sources:{web:{repository:'https://github.com/amadiz1988-boop/terminal-arpg.git',ref:'refs/heads/test',sha:'5'.repeat(40)},native:{repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',ref:'refs/heads/test',sha:native},assets:asset},
 predecessor:{product:{deploy_id:'OLD',fence:1,receipt_sha256:before,inventory_sha256:dataHash([{path:app,sha256:before,source_class:'GIT_SOURCE'}]),native_sha:native,asset_sha:A.parent},transaction:{transaction_id:'OLD',fence:1,revision:3,status:'FINALIZED',receipt_sha256:before}},
 inventory:[{path:app,sha256:after,size:1,source_class:'GIT_SOURCE'},...A.rows.map(r=>({...r,source_class:'PRIVATE_ASSET_RELEASE'}))],
 changes:[{path:app,operation:'REPLACE',before_sha256:before,after_sha256:after},...A.rows.map(r=>({path:r.path,operation:'ADD',before_sha256:null,after_sha256:r.sha256}))],
 private_assets:{manifest_sha256:A.manifest,package_sha256:A.package,required_paths:A.rows.map(r=>r.path)},
 database:{policy:'RETAIN',schema_before:before,schema_after:before,old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});}
if(!isolated){
 test('G122 predecessor exact closure schema and receipt identities reject mismatches',async()=>{
  const {assertInheritedControlReceipt:check}=await import('../krm-web-only-admission.mjs');
  const r={schema_version:'krm-g114-f34-postapply-closure-v1',product_predecessor:'F33',proof:{product_receipt_sha256:before}},j={terminal_receipt:{sha256:after}},t={receipt_sha256:after},p={transaction_id:'F33',receipt_sha256:before};
  check(r,j,t,p);
  for(const mutate of [x=>x.r.schema_version='unknown',x=>x.t.receipt_sha256=before,x=>x.r.product_predecessor='other',x=>x.r.proof.product_receipt_sha256=after]){
    const x=structuredClone({r,j,t,p});mutate(x);assert.throws(()=>check(x.r,x.j,x.t,x.p),/V2_INHERITED_CONTROL_RECEIPT/);
  }
 });
 test('G122 predecessor unknown schema rejects before first stage write',async t=>{
  const {assertInheritedControlReceipt:check}=await import('../krm-web-only-admission.mjs');
  const source=fs.readFileSync(new URL('../krm-web-only-executor.mjs',import.meta.url),'utf8');
  const start=source.indexOf("if(c.action==='prepare'){"),end=source.indexOf("  if(['precheck','admit'].includes(c.action))",start);assert.ok(start>0&&end>start);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'g122-predecessor-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const stage=path.join(root,'stage'),output=path.join(root,'manifest.json'),release={kind:'WEB_PRIVATE_ADD'};let checked=0;
  const c={action:'prepare',root,candidateRoot:stage,output,sourceRoot:root,releaseData:release,profile:{mode:'KRM_DECLARATIVE_WEB_V2'},validationProfile:{}};
  const context={c,fs,path,baseline:async()=>({}),phase:async(_p,_n,fn)=>fn(),phaseSync:(_p,_n,fn)=>fn(),outside:(_r,p)=>p,exists:fs.existsSync,
    check:(ok)=>assert.ok(ok),published:()=>{},historical:()=>{},isPrivateAddition:()=>true,
    readV2InheritedAssetProof:m=>{checked++;assert.equal(m.production_root,root);assert.equal(m.release_data,release);check({schema_version:'unknown'},{},{},{});},
    readWebPrivateAddition:()=>{throw Error('Payload read before predecessor rejection');}};
  // Execute the actual prepare branch; baseline/history/publication are explicit
  // doubles. The actual receipt predicate rejects the unknown schema.
  vm.createContext(context);const run=vm.runInContext('(async()=>{'+source.slice(start,end)+'})',context);
  await assert.rejects(run(),/V2_INHERITED_CONTROL_RECEIPT/);assert.equal(checked,1);assert.equal(fs.existsSync(stage),false);assert.equal(fs.existsSync(output),false);
 });
 test('G122 predecessor actual f33 f34 read-only proof and identity rejection',{skip:!process.env.G122_PREDECESSOR_RELEASE},async()=>{
  const {readV2InheritedAssetProof}=await import('../krm-web-only-admission.mjs');
  const d=JSON.parse(fs.readFileSync(process.env.G122_PREDECESSOR_RELEASE)),root='C:/Users/Administrator/ghost-island-production/ro-stack';
  const {STATE,assertCompositeState}=await import('../krm-executor-contract.mjs');const stateFile=path.join(root,STATE);
  const stateBefore=hash(fs.readFileSync(stateFile));
  const m={release_data:d,promotion_mode:'KRM_DECLARATIVE_WEB_V2',production_root:root,web_only_governance:{assets_changed:true}};
  try{const proof=readV2InheritedAssetProof(m);assert.equal(proof.transaction_id,d.predecessor.product.deploy_id);assert.equal(proof.fence,d.predecessor.product.fence);
    for(const mutate of [x=>x.predecessor.transaction.receipt_sha256='0'.repeat(64),x=>x.predecessor.product.receipt_sha256='0'.repeat(64),x=>x.predecessor.transaction.fence++]){
      const changed=structuredClone(d);mutate(changed);assert.throws(()=>readV2InheritedAssetProof({...m,release_data:changed}));
    }
    const state=JSON.parse(fs.readFileSync(stateFile)),chain={last:{transaction_id:proof.transaction_id,fence:proof.fence,
      web_sha:state.current_web_git_sha,asset_sha:state.current_asset_git_sha,final_receipt:{path:state.last_deploy_receipt,sha256:proof.receipt_sha256}}};
    assert.throws(()=>assertCompositeState(root,{...state,production_drift:'OPEN'},{chain,baseRelease:{native_sha:d.sources.native.sha,asset_sha:d.predecessor.product.asset_sha}}),/KRM_COMPOSITE_/);
  }finally{assert.equal(hash(fs.readFileSync(stateFile)),stateBefore);}
 });
 test('G122 private remote uses pinned URL without origin and rejects mismatched ref/sha',()=>{
  const expected=["ls-remote","--exit-code",A.repository,A.ref];let calls=0;
  E.verifyWebPrivateRemote(args=>{assert.deepEqual(args,expected);calls++;return A.sha+'\t'+A.ref;},A);assert.equal(calls,1);
  for(const output of ['', '0'.repeat(40)+'\t'+A.ref,A.sha+'\t'+A.ref+'-other',A.sha+'\t'+A.ref+'\n'+A.sha+'\t'+A.ref])
    assert.throws(()=>E.verifyWebPrivateRemote(args=>{assert.deepEqual(args,expected);return output;},A),/V2_PRIVATE_UNPUBLISHED/);
  assert.throws(()=>E.verifyWebPrivateRemote(()=>{throw Error('V2_PRIVATE_GIT_SOURCE');},A),/V2_PRIVATE_GIT_SOURCE/);
 });
 test('G122 exact five private ADD and one playlist replacement retain Native SQL and inherited scope',()=>{
 const d=data();assert.equal(validateReleaseData(d).kind,'WEB_PRIVATE_ADD');
 const m={release_data:d,candidate_commit:d.sources.web.sha,web_git_sha:d.sources.web.sha,canonical_branch:'test',files:d.inventory,removed_files:[],web_only_governance:{owner_task_id:'G122',transaction_id:d.release_id,product_predecessor:'OLD',product_fence:1,current_fence:1,native_changed:false,native_restart:false,assets_changed:true,sql_changed:false,config_changed:false,native_sha:d.sources.native.sha,asset_sha:A.parent}};
 const a={owner:'G122',product:{transaction_id:'OLD',fence:1},current_fence:1,native_sha:d.sources.native.sha,asset_sha:A.parent,baseline:[{path:app,sha256:before,source_class:'GIT_SOURCE'}]};
 assert.equal(assertReleaseScope(m,a).added_files.length,5);
 for(const key of ['native_changed','native_restart','sql_changed','config_changed']){const x=structuredClone(m);x.web_only_governance[key]=true;assert.throws(()=>assertReleaseScope(x,a));}
 });
 test('G122 rejects mismatched private identities, scope, payload pins and legacy relabeling',()=>{
 const mutations=[d=>d.kind='WEB_ONLY',d=>d.sources.assets.sha='9'.repeat(40),d=>d.sources.assets.ref+='x',d=>d.sources.assets.repository=d.sources.web.repository,d=>d.predecessor.product.asset_sha='8'.repeat(40),d=>d.private_assets.manifest_sha256=before,d=>d.private_assets.package_sha256=before,d=>d.sources.native.sha='7'.repeat(40),d=>d.database.schema_after=after,d=>d.changes[0].path='ops/ro-stack/dashboard/other.js',d=>d.inventory[1].size++,d=>d.inventory[1].source_class='GIT_SOURCE',d=>d.changes[1].before_sha256=before,d=>d.changes[1].operation='REPLACE',d=>d.inventory[1].sha256=before,d=>d.changes.pop(),d=>d.private_assets.required_paths.pop()];
 for(const mutate of mutations){const d=data();mutate(d);assert.throws(()=>validateReleaseData(sealReleaseData(d)));}
 });
 test('G122 real authenticated private Git manifest, package and five binary hashes, without checkout', {skip:!process.env.G122_READ_CONTRACT},()=>{
 const file=process.env.G122_READ_CONTRACT,raw=fs.readFileSync(file);assert.equal(hash(raw),'10B63CF91A9D885653688822BCB70251A084829DC66767B158D8B0929089BAC7');
 const c=JSON.parse(raw),saved=Object.fromEntries(Object.keys(c.processEnvironment).map(k=>[k,process.env[k]]));
 try{const m={release_data:data(),private_asset_source_root:c.commands[0].argv[2]};
 const result=E.readWebPrivateAddition({testMode:true,privateReadContract:file},m,{verifyRemote:true});assert.equal(result.proof.remote_verified,true);assert.equal(result.payload.size,5);assert.deepEqual(Object.fromEntries(Object.keys(c.processEnvironment).map(k=>[k,process.env[k]])),saved);
 assert.throws(()=>E.readWebPrivateAddition({testMode:true},m,{verifyRemote:false}),/CONTRACT_REQUIRED/);
 assert.throws(()=>E.readWebPrivateAddition({testMode:true},{...m,private_asset_read_contract:{path:file,sha256:'0'.repeat(64)}},{verifyRemote:false}),/CONTRACT_HASH/);
 for(const r of A.rows){const b=result.payload.get(r.path);assert.equal(b.length,r.size);assert.equal(hash(b),r.sha256);}
 assert.throws(()=>E.readWebPrivateAddition({},m,{verifyRemote:false}),/REMOTE_REQUIRED/);
 assert.throws(()=>D.validatePrivateAdditionPackage(data(),Buffer.from('{}'),Buffer.from('{}')),/PACKAGE_BYTES/);
 }finally{for(const [k,v]of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;}
 });
}else{
 const {fixture}=await import('./krm-release-data-fixture.mjs');
 const {webFixture}=await import('./krm-web-only-fixture.mjs');
 const {KRM}=await import('../krm-release-identity.mjs');
 const {STATE,at,read,hash:fileHash,reference}=await import('../krm-executor-contract.mjs');
 async function setup(t){
 const f=await fixture(t,async(t,p)=>{p.replaced=[app];p.added=[];p.paths=[app];const x=await webFixture(t,p);
 Object.assign(x.m,{asset_release:KRM.assets.release_tag,asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256});
 x.b.asset_identity=Object.fromEntries(['asset_release','asset_package_sha256','asset_manifest_sha256'].map(k=>[k,x.m[k]]));return x;});
 f.b.release.asset_sha=A.parent;f.b.failed_closure=null;f.b.current_fence=12;
 const prefix='.local/ro-stack/krm-transactions/G122_BASE/',dir=at(f.root,prefix+'bundle');
 f.write(dir,'manifest.json',{...f.b.asset_identity,files:f.m.files.map(r=>({...r,sha256:r.production_preimage_sha256,size:fs.statSync(at(f.root,r.path)).size}))});
 const bundle=f.write(dir,'bundle.json',{owner_task_id:KRM.owner,release:f.b.release,files:f.b.baseline,native:f.b.native,sql:f.b.sql,config:f.b.config,manifest:reference(dir,at(dir,'manifest.json'))});
 const binding={transaction_id:'G122_BASE',lease_id:'base',fencing_generation:12,bundle_sha256:fileHash(bundle)};
 const final=f.write(f.root,prefix+'final-receipt.json',{...binding,result:'PROMOTED',release:f.b.release,bundle:reference(f.root,bundle)}),ref=reference(f.root,final);
 f.write(f.root,prefix+'journal.json',{...binding,status:'FINALIZED',revision:13,owner_task_id:KRM.owner,lease:{...binding,status:'ACTIVE',owner_task_id:KRM.owner},final_receipt:ref});
 f.write(f.root,prefix+'closed.json',{...binding,receipt:ref});f.write(f.root,prefix+'lease-released.json',{...binding,terminal_receipt:ref});
 f.b.product={transaction_id:'G122_BASE',fence:12,web_sha:f.b.release.web_sha,final_receipt:ref};
 f.b.transaction={transaction_id:'G122_BASE',fence:12,revision:13,status:'FINALIZED',receipt_sha256:ref.sha256};
 Object.assign(f.b.state,{current_deploy_id:'G122_BASE',current_asset_git_sha:A.parent,fencing_generation:12,current_web_git_sha:f.b.release.web_sha,last_deploy_receipt:ref.path,last_deploy_receipt_sha256:ref.sha256});delete f.b.state.last_failed_transaction_closure;
 f.write(f.root,STATE,f.b.state);f.b.state_sha256=fileHash(at(f.root,STATE));
 f.profile.added=A.rows.map(r=>r.path);f.profile.paths=[app,...f.profile.added];
 for(const r of A.rows){const target=at(f.stage,r.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,'fixture '+r.path);
 f.m.files.push({...r,relative_path:r.path,candidate_sha256:r.sha256,source_class:'PRIVATE_ASSET_RELEASE',production_preimage:'ABSENT',production_preimage_sha256:null});}
 f.configure('G122_ISOLATED','a'.repeat(40));const d=f.m.release_data;d.kind='WEB_PRIVATE_ADD';d.sources.assets={repository:A.repository,ref:A.ref,sha:A.sha};d.private_assets.manifest_sha256=A.manifest;d.private_assets.package_sha256=A.package;
 d.cutover={schema_version:'krm-canonical-cutover-v2',product_version:d.release_id,executor_exact_sha:'a'.repeat(40),sql_identity:dataHash(f.b.sql),config_identity:dataHash(f.b.config),web_overlay_chain:[],mutation_scope:['WEB','ASSETS'],bundle_sha256:null,rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(d.changes.map(({path,before_sha256})=>({path,before_sha256})))}};
 f.m.release_data=sealReleaseData(d);Object.assign(f.m,{asset_release:A.tag,asset_manifest_sha256:A.manifest,asset_package_sha256:A.package,file_count:f.m.files.length});f.m.web_only_governance.assets_changed=true;f.m.web_only_governance.asset_sha=A.parent;
 f.args.releaseAuthority.sources=f.m.release_data.sources;f.args.releaseAuthority.manifest_digest=f.m.release_data.digest;
 f.m.manifest_digest=manifestDigest(f.m);f.write(f.stage,'manifest.json',f.m);f.args.manifestSha256=fileHash(f.args.manifestFile);return f;
 }
 test('G122 isolated five private ADD apply/finalize records new asset identity once',async t=>{
 const f=await setup(t);await f.admit();await f.apply();f.accept();await f.finish();
 assert.equal(read(at(f.root,STATE)).current_asset_git_sha,A.sha);assert.equal(f.counters.deploy,1);
 const {readFinalizedWebProduct}=await import('../krm-rollover-admission.mjs');const state=read(at(f.root,STATE));
 const product={deploy_id:f.args.transactionId,fence:13,receipt_sha256:state.last_deploy_receipt_sha256,native_sha:f.b.release.native_sha,asset_sha:A.sha};
 const result=readFinalizedWebProduct(f.root,product,{testMode:true});assert.equal(result.chain.last.asset_sha,A.sha);
 assert.throws(()=>readFinalizedWebProduct(f.root,{...product,asset_sha:A.parent},{testMode:true}),/ADMISSION/);
 for(const r of A.rows)assert.equal(fileHash(at(f.root,r.path)),r.sha256);
 });
 test('G122 isolated rollback removes only five new private paths and restores playlist and asset identity',async t=>{
 const f=await setup(t),original=fileHash(at(f.root,app)),retained=f.b.baseline.filter(r=>r.path!==app);
 await f.admit();await f.apply();await E.executeG95({...f.args,action:'rollback'});
 for(const r of A.rows)assert.equal(fs.existsSync(at(f.root,r.path)),false);
 assert.equal(fileHash(at(f.root,app)),original);for(const r of retained)assert.equal(fileHash(at(f.root,r.path)),r.sha256);
 assert.equal(read(at(f.root,STATE)).current_asset_git_sha,A.parent);assert.equal(f.counters.rollback,1);
 });
}

if(!isolated) {
 const g90Root='C:/Users/Administrator/.codex/visualizations/2026/09/30/01a0f1c5-68bd-7773-ac73-f5ac8eb6e936/g90-g121-composite-20261010';
 function g90Data(){
  const a=D.G90_PRIVATE,d=data(),m=JSON.parse(fs.readFileSync(path.join(g90Root,'manifest.json'),'utf8'));
  d.sources.assets={repository:a.repository,ref:a.ref,sha:a.sha};d.predecessor.product.asset_sha=a.parent;
  d.inventory=[...a.sourcePaths.map(r=>({path:r.path,sha256:after,size:1,source_class:'GIT_SOURCE'})),...m.assets.map(r=>({path:r.relative_path,sha256:r.sha256.toUpperCase(),size:r.size,source_class:'PRIVATE_ASSET_RELEASE'}))];
  d.changes=[...a.sourcePaths.map(r=>({...r,before_sha256:r.operation==='ADD'?null:before,after_sha256:after})),...a.rows.map(r=>({path:r.path,operation:'ADD',before_sha256:null,after_sha256:r.sha256}))];
  d.private_assets={manifest_sha256:a.manifest,package_sha256:a.package,required_paths:m.assets.map(r=>r.relative_path)};return sealReleaseData(d);
 }
 test('G90 exact profile accepts ten sources and231 icons while preserving G121 contract',()=>{
  assert.equal(validateReleaseData(g90Data()).changes.length,241);assert.equal(validateReleaseData(data()).changes.length,6);
  assert.equal(D.privateAdditionProfile(data()),D.G121_PRIVATE);
  for(const mutate of [d=>d.sources.assets.sha='a'.repeat(40),d=>d.predecessor.product.asset_sha=D.G121_PRIVATE.parent,d=>d.changes.pop(),d=>d.changes[0].path='ops/ro-stack/dashboard/styles.css',d=>d.changes[10].operation='REPLACE',d=>d.inventory.find(r=>r.path===D.G90_PRIVATE.rows[0].path).sha256=before,d=>d.sources.assets.ref='refs/heads/wrong']){
   const d=g90Data();mutate(d);assert.throws(()=>validateReleaseData(sealReleaseData(d)));
  }
 });
 test('G90 actual immutable package and231 payload bytes are read with child-only object env',()=>{
  const d=g90Data(),contract=path.join(g90Root,'g124-read-contract.json'),c=JSON.parse(fs.readFileSync(contract,'utf8'));
  const envBefore=process.env.GIT_OBJECT_DIRECTORY;
  const result=E.readWebPrivateAddition({testMode:true,privateReadContract:contract},{release_data:d,private_asset_source_root:c.candidate.gitDir},{verifyRemote:false});
  assert.equal(result.payload.size,231);assert.equal(result.proof.sha,D.G90_PRIVATE.sha);assert.equal(result.proof.remote_verified,false);assert.equal(process.env.GIT_OBJECT_DIRECTORY,envBefore);
  assert.equal([...result.payload.values()].reduce((n,b)=>n+b.length,0),106958);
  assert.throws(()=>E.readWebPrivateAddition({privateReadContract:contract},{release_data:d,private_asset_source_root:c.candidate.gitDir},{verifyRemote:false}),/REMOTE_REQUIRED/);
  const bytes=fs.readFileSync(path.join(g90Root,'manifest.json')),pkg=fs.readFileSync(path.join(g90Root,'asset-package.json'));
  assert.equal(D.validatePrivateAdditionPackage(d,bytes,pkg).assets.length,7027);
  const bad=Buffer.from(bytes);bad[0]^=1;assert.throws(()=>D.validatePrivateAdditionPackage(d,bad,pkg),/PACKAGE_BYTES/);
 });
}
