import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {KRM,krmDigest,loadKrmSealBinding,assertKrmTuple} from '../krm-release-identity.mjs';
import {sealKrmBundle,verifyBundle} from '../krm-release-bundle.mjs';
import {precheckKrmRelease} from '../krm-release-precheck.mjs';
import {inspectKrmNativeBuild} from '../krm-successor-contract.mjs';
import {RELEASE_SCHEMA,EXECUTOR_SCHEMA,sealReleaseData,dataHash} from '../krm-release-data.mjs';
import {STATE,at,hash,read,reference} from '../krm-executor-contract.mjs';
import {manifestDigest,validateHeader,validateFiles} from '../web-complete-manifest.mjs';
import {assetReleaseErrors} from '../private-asset-release-gate.mjs';
import {readKrmAssetManifest} from '../krm-private-asset-gate.mjs';
import {validateManifest} from '../../../scripts/materialize-web-runtime-assets.mjs';
import {fixture as legacyFixture,rolloverFixture} from './krm-executor-fixture.mjs';
import {setup as hubSetup} from './test-krm-hub-package.mjs';
import {sealPredecessorObjects,copyVerified} from '../krm-release-bundle.mjs';

const toolingRoot=fileURLToPath(new URL('../../..',import.meta.url));
assert.equal(path.resolve(process.cwd()).toLowerCase(),path.resolve(toolingRoot).toLowerCase(),'WRONG_WORKSPACE_NO_FIXTURE_WRITES');
const nativeSource='C:/Users/Administrator/source/ghost-island-rathena';
const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,windowsHide:true,maxBuffer:4*2**20});assert.equal(r.status,0,r.stderr.toString());return r.stdout;};
const windowsPowerShellEnv=()=>{const env={...process.env,Path:[process.env.SystemRoot+'\\System32\\WindowsPowerShell\\v1.0',process.env.Path].filter(Boolean).join(';')};for(const key of Object.keys(env))if(key.toUpperCase()==='PSMODULEPATH')delete env[key];return env;};
function clean(base){const p=path.resolve(base);assert.equal(path.dirname(p).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase());assert.match(path.basename(p),/^krm-(?:seal-binding|executor)-/);fs.rmSync(p,{recursive:true});}
function fixture(t,spec={}){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-seal-binding-')));t.after(()=>{if(fs.existsSync(base))clean(base);});
  const root=path.join(base,'runtime'),candidate=path.join(base,'web'),native=path.join(base,'native'),output=path.join(base,'sealed');
  for(const p of [root,candidate,native])fs.mkdirSync(p);
  const put=(r,p,v)=>{const f=at(r,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof v==='object'&&!Buffer.isBuffer(v)?JSON.stringify(v,null,2)+'\n':v);return f;};
  const owner=spec.owner??'G108 isolated producer',prior=spec.prior??'ISOLATED_FINALIZED',sha=spec.webSha??'a'.repeat(40),asset=spec.assetSha??'e'.repeat(40),releaseId=spec.releaseId??'ISOLATED_SOURCE',workline=spec.workline??'G108_OFFLINE',privateManifest=spec.manifestSha??'d'.repeat(64),privatePackage=spec.packageSha??'f'.repeat(64);
  const contract=structuredClone(KRM);
  contract.owner=owner;contract.workline=workline;delete contract.rollover.hub_package;
  contract.web={...contract.web,accepted_source_sha:sha,release_ref:'refs/heads/isolated-web'};
  contract.assets={...contract.assets,git_sha:asset,manifest_sha256:privateManifest,package_sha256:privatePackage};
  const launcher='ops/ro-stack/ro-stack.ps1',configPath='ops/ro-stack/stack.config.psd1';
  const rows=[launcher,'ops/ro-stack/dashboard/app.js'].map(p=>{put(root,p,'old-'+p);put(candidate,p,'old-'+p);const h=hash(at(candidate,p));return {path:p,relative_path:p,sha256:h,candidate_sha256:h,source_class:'GIT_SOURCE',size:fs.statSync(at(candidate,p)).size,production_preimage:'PRESENT',production_preimage_sha256:h};});
  for(const row of contract.sql){const bytes=git(nativeSource,'show',KRM.native.accepted_source_sha+':'+row.path);assert.equal(krmDigest(bytes),row.git_blob_sha256);put(native,row.path,bytes);}
  const artifacts=['login-server.exe','char-server.exe','map-server.exe'].map(p=>{put(native,p,'ISOLATED-NOT-A-BINARY-'+p);return {path:p,sha256:hash(at(native,p))};});
  put(native,'conf/persistent_agent_commands.json','{}\n');
  git(native,'init','-q','--initial-branch=isolated-native');git(native,'config','user.name','Offline Fixture');git(native,'config','user.email','fixture@example.invalid');
  git(native,'add','--',...contract.sql.map(r=>r.path),...artifacts.map(r=>r.path),'conf/persistent_agent_commands.json');git(native,'commit','-q','-m','tiny offline source fixture');
  const ns=git(native,'rev-parse','HEAD').toString().trim();contract.native={...contract.native,accepted_source_sha:ns,release_ref:'refs/heads/isolated-native'};
  contract.native_build={...contract.native_build,source_sha:ns,release_ref:contract.native.release_ref};
  const build={schema_version:'native-build-v1',native_git_sha:ns,canonical_repository:contract.native.repository,canonical_branch:'isolated-native',native_build:contract.native_build,tests_result:'PASS',artifacts,config_artifacts:[{source_path:'conf/persistent_agent_commands.json',sha256:hash(at(native,'conf/persistent_agent_commands.json'))}]};
  const oldNative=[...artifacts.map(r=>r.path),'conf/persistent_agent_commands.json'].map(p=>{const rel='.local/ro-stack/rathena/'+p;put(root,rel,'before-'+p);return {path:rel,sha256:hash(at(root,rel))};});
  put(root,configPath,'@{ Fixture = $true }\n');put(candidate,configPath,'@{ Fixture = $true }\n');
  const cfgHash=hash(at(root,configPath)),launcherHash=hash(at(root,launcher));
  const config=[{path:configPath,source:'config/stack.config.psd1',sha256:cfgHash,preimage_sha256:cfgHash},{path:launcher,source:'payload/'+launcher,sha256:launcherHash,preimage_sha256:launcherHash}];
  contract.rollover.config={...contract.rollover.config,mode:'ADOPT',path:configPath,preimage_sha256:cfgHash,sha256:cfgHash,source_sha256:cfgHash,launcher_path:launcher,launcher_sha256:launcherHash};contract.rollover.native_mode='APPLY';
  const tx='.local/ro-stack/krm-transactions/'+prior,old={release:{web_sha:'b'.repeat(40),native_sha:'c'.repeat(40),asset_sha:asset},native:oldNative,sql:contract.sql.map((r,i)=>({path:r.path,...(spec.terminalReadback?{source:'sql/'+i+'.sql'}:{}),sha256:r.git_blob_sha256})),files:rows,config,config_identity_sha256:krmDigest(JSON.stringify(config))};
  put(root,tx+'/bundle/bundle.json',old);
  if(spec.terminalReadback){
    const bundleSha=hash(at(root,tx+'/bundle/bundle.json')),leaseId='isolated-lease',fence=17,common={transaction_id:prior,lease_id:leaseId,fencing_generation:fence,bundle_sha256:bundleSha};
    put(root,tx+'/final-receipt.json',{...common,result:'PROMOTED'});
    const promotedHash=hash(at(root,tx+'/final-receipt.json'));
    put(root,tx+'/closed.json',{...common,receipt:{sha256:promotedHash}});
    put(root,tx+'/lease-released.json',{...common,terminal_receipt:{sha256:promotedHash}});
    put(root,tx+'/journal.json',{status:'FINALIZED',transaction_id:prior,owner_task_id:KRM.owner,bundle_sha256:bundleSha,lease:{status:'ACTIVE',transaction_id:prior,owner_task_id:KRM.owner,bundle_sha256:bundleSha,lease_id:leaseId,fencing_generation:fence},final_receipt:{sha256:promotedHash}});
  }else{
    put(root,tx+'/journal.json',{status:'FINALIZED',owner_task_id:KRM.owner});
    for(const n of ['final-receipt','closed','lease-released'])put(root,tx+'/'+n+'.json',{transaction_id:prior,evidence:'ISOLATED_ONLY',kind:n});
  }
  const receiptHash=hash(at(root,tx+'/final-receipt.json'));
  const state={current_deploy_id:prior,fencing_generation:17,current_native_git_sha:old.release.native_sha,current_asset_git_sha:asset,last_deploy_receipt_sha256:receiptHash,production_drift:'CLOSED',accepted_capabilities:[],...(spec.terminalReadback?{pending_krm_transaction:null,deployment_lease:'RELEASED'}:{})};put(root,STATE,state);
  const predecessor={transaction_id:prior,bundle_sha256:hash(at(root,tx+'/bundle/bundle.json')),journal:reference(root,at(root,tx+'/journal.json')),lease:null,pending:null,state:reference(root,at(root,STATE)),history:[reference(root,at(root,tx+'/bundle/bundle.json'))],terminal:Object.fromEntries(['final_receipt','closed','lease_released'].map((k,i)=>[k,reference(root,at(root,tx+'/'+['final-receipt','closed','lease-released'][i]+'.json'))]))};
  contract.rollover.predecessor={transaction_id:prior,bundle_sha256:predecessor.bundle_sha256,journal_sha256:predecessor.journal.sha256,journal_revision:3,release:old.release,terminal:'FINALIZED',final_receipt_sha256:receiptHash,web_overlays:[]};
  const manifest={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:releaseId,candidate_root:candidate,production_root:root,web_git_sha:sha,candidate_commit:sha,candidate_native_commit:ns,asset_git_sha:asset,canonical_repository:contract.web.repository,canonical_branch:'isolated-web',asset_release:contract.assets.release_tag,asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256,generated_at:'ISOLATED_ONLY',file_count:rows.length,total_payload_bytes:rows.reduce((n,r)=>n+r.size,0),removed_files:[],files:rows};manifest.manifest_digest=manifestDigest(manifest);
  const manifestPath=put(base,'manifest.json',manifest),buildReceipt=put(base,'build.json',build);
  const inventory=[...rows.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),...oldNative.map(r=>({path:r.path,sha256:hash(at(native,r.path.slice('.local/ro-stack/rathena/'.length))),size:fs.statSync(at(native,r.path.slice('.local/ro-stack/rathena/'.length))).size,source_class:'NATIVE_BINARY'}))];
  const pred={product:{deploy_id:prior,fence:17,receipt_sha256:receiptHash,inventory_sha256:dataHash(oldNative),native_sha:old.release.native_sha,asset_sha:asset},transaction:{transaction_id:prior,fence:17,revision:3,status:'FINALIZED',receipt_sha256:receiptHash}};
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:releaseId,owner_task_id:owner,kind:'NATIVE_SUCCESSOR',executor:{schema_version:EXECUTOR_SCHEMA,sha256:'1'.repeat(64),adapter:'canonical-krm-native'},sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:k==='assets'?'https://github.com/'+contract.assets.repository+'.git':contract[k].repository,ref:contract[k].release_ref,sha:k==='assets'?asset:contract[k].accepted_source_sha}])),predecessor:pred,inventory,changes:inventory.map(r=>({path:r.path,operation:'REPLACE',before_sha256:'2'.repeat(64),after_sha256:r.sha256})),private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,required_paths:[]},database:{policy:'RETAIN',schema_before:'3'.repeat(64),schema_after:'3'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
  const releaseFile=put(base,'release.json',release);contract.binding={manifest_sha256:hash(manifestPath),native_build_sha256:hash(buildReceipt),predecessor:pred,release_manifest_digest:release.digest};
  const contractFile=put(base,'contract.json',contract),inputs={contractFile,contractSha256:hash(contractFile),releaseFile,releaseSha256:hash(releaseFile),manifestPath,manifestSha256:hash(manifestPath),buildReceipt,buildSha256:hash(buildReceipt),owner};
  const calls=[];const fake=(name,value)=>()=>{calls.push(name);return value;};
  const testAdapters={web:fake('web',{PRESTAGE_COMPLETE:true}),baseline:fake('baseline',{state,stateHash:hash(at(root,STATE)),bundle:old,predecessor}),nativeSource:fake('nativeSource',{}),build:fake('build',build),tooling:fake('tooling',{git_sha:'4'.repeat(40),ref:contract.tooling_ref}),capabilities:fake('capabilities',{pass:true}),sql:fake('sql',{pass:true}),runtime:fake('runtime',{pass:true,counts:{login:1,char:1,map:1},dashboard_pid:1,database_pid:2,openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}})};
  const options={manifestPath,buildReceipt,nativeRoot:native,productionRoot:root,owner,output,rollover:true,testMode:true,testAdapters};
  return {base,root,output,contract,manifest,release,build,inputs,options,calls,put,clean:()=>clean(base),bind:()=>loadKrmSealBinding(inputs)};
}

test('explicit immutable binding reaches the existing precheck and constructor, keeps historical owner',async t=>{
  const f=fixture(t),binding=f.bind(),old=JSON.stringify(KRM);assert.ok(Object.isFrozen(binding.contract.rollover));assert.throws(()=>{binding.contract.owner='changed';},TypeError);
  validateHeader(f.manifest,undefined,binding.contract);assert.throws(()=>validateHeader(f.manifest),/TUPLE_CHANGED/);
  const result=await sealKrmBundle({...f.options,binding}),bundle=read(result.bundle);
  assert.equal(bundle.owner_task_id,f.inputs.owner);assert.equal(bundle.release.native_sha,f.release.sources.native.sha);assert.equal(bundle.test_mode,true);
  assert.equal(bundle.producer_binding.contract.sha256,f.inputs.contractSha256.toUpperCase());assert.equal(hash(at(f.output,'producer-contract.json')),f.inputs.contractSha256);
  assert.deepEqual(f.calls,['web','baseline','nativeSource','build','tooling','capabilities','sql','runtime']);assert.equal(JSON.stringify(KRM),old);
  assert.equal(bundle.predecessor_evidence.objects.length,6);assert.equal(read(at(f.output,'preflight.json')).eligible,true);assert.equal(result.production_touched,false);
});
test('G104 two distinct bound releases each continue once',async t=>{
  const first=fixture(t);
  const second=fixture(t,{owner:'G104 isolated producer',workline:'G104_OFFLINE',releaseId:'ISOLATED_SOURCE_B',prior:'ISOLATED_FINALIZED_B',webSha:'9'.repeat(40),assetSha:'7'.repeat(40),manifestSha:'1'.repeat(64),packageSha:'2'.repeat(64)});
  const bound=[first.bind(),second.bind()];
  assert.notEqual(bound[0].release.release_id,bound[1].release.release_id);
  assert.notEqual(bound[0].release.digest,bound[1].release.digest);
  assert.notEqual(bound[0].inputs.contractSha256,bound[1].inputs.contractSha256);
  assert.notEqual(bound[0].release.sources.web.sha,bound[1].release.sources.web.sha);
  assert.notEqual(bound[0].contract.owner,bound[1].contract.owner);
  assert.equal(bound[0].contract.binding.release_manifest_digest,bound[0].release.digest);
  assert.equal(bound[1].contract.binding.release_manifest_digest,bound[1].release.digest);
  const expected=['web','baseline','nativeSource','build','tooling','capabilities','sql','runtime'];
  for(const [f,binding] of [[first,bound[0]],[second,bound[1]]]){
    const result=await precheckKrmRelease({...f.options,binding});
    assert.equal(result.eligible,true,JSON.stringify(result.errors));
    assert.equal(result.production_touched,false);
    assert.equal(result.producer_release_digest,binding.release.digest);
    assert.equal(result.web_sha,binding.contract.web.accepted_source_sha);
    assert.deepEqual(f.calls,expected);
    assert.equal(fs.existsSync(f.output),false);
    assert.equal(fs.existsSync(path.join(f.root,'.local/ro-stack/production-deployment-lease/lease.json')),false);
  }
});
test('G104 two bound bundles read back and reject swapped bindings',async t=>{
  const readback={terminalReadback:true};
  const first=fixture(t,readback);
  const second=fixture(t,{...readback,owner:'G104 isolated producer',workline:'G104_OFFLINE',releaseId:'ISOLATED_SOURCE_B',prior:'ISOLATED_FINALIZED_B',webSha:'9'.repeat(40),assetSha:'7'.repeat(40),manifestSha:'1'.repeat(64),packageSha:'2'.repeat(64)});
  const bound=[first.bind(),second.bind()];
  await assert.rejects(()=>sealKrmBundle({...first.options,binding:bound[1]}),/CONTEXT_CHANGED/);
  await assert.rejects(()=>sealKrmBundle({...second.options,binding:bound[0]}),/CONTEXT_CHANGED/);
  assert.equal(fs.existsSync(first.output),false);
  assert.equal(fs.existsSync(second.output),false);
  assert.deepEqual(first.calls,[]);assert.deepEqual(second.calls,[]);
  const baselineHashes=[hash(at(first.root,STATE)),hash(at(second.root,STATE))];
  const sealed=[await sealKrmBundle({...first.options,binding:bound[0]}),await sealKrmBundle({...second.options,binding:bound[1]})];
  for(const [f,binding,result] of [[first,bound[0],sealed[0]],[second,bound[1],sealed[1]]]){
    verifyBundle(result.bundle,result.sha256,f.root,true,binding);
    const bundle=read(result.bundle);
    assert.equal(result.production_touched,false);
    assert.equal(bundle.release.web_sha,binding.contract.web.accepted_source_sha);
    assert.equal(bundle.release.native_sha,binding.contract.native.accepted_source_sha);
    assert.equal(bundle.release.asset_sha,binding.contract.assets.git_sha);
    assert.equal(bundle.owner_task_id,binding.contract.owner);
    assert.equal(bundle.producer_binding.contract.sha256.toUpperCase(),binding.inputs.contractSha256.toUpperCase());
    assert.equal(bundle.producer_binding.release.sha256.toUpperCase(),binding.inputs.releaseSha256.toUpperCase());
    // Reopen from the sealed bytes, without borrowing the producer's in-memory context.
    const restored=verifyBundle(result.bundle,result.sha256,f.root,true);
    assert.equal(restored.binding.release.digest,binding.release.digest);
    assert.equal(restored.contract.owner,binding.contract.owner);
    assert.equal(path.dirname(restored.binding.inputs.contractFile),f.output);
    assert.deepEqual(f.calls,['web','baseline','nativeSource','build','tooling','capabilities','sql','runtime']);
    assert.equal(fs.existsSync(at(f.root,'.local/ro-stack/production-deployment-lease/lease.json')),false);
  }
  assert.deepEqual([hash(at(first.root,STATE)),hash(at(second.root,STATE))],baselineHashes);
  assert.notEqual(sealed[0].sha256,sealed[1].sha256);
  assert.throws(()=>verifyBundle(sealed[0].bundle,sealed[0].sha256,first.root,true,bound[1]),/KRM_BUNDLE_CONTRACT_INVALID|KRM_PRODUCER_BINDING_CHANGED/);
  assert.throws(()=>verifyBundle(sealed[1].bundle,sealed[1].sha256,second.root,true,bound[0]),/KRM_BUNDLE_CONTRACT_INVALID|KRM_PRODUCER_BINDING_CHANGED/);
});
test('G104 bound seal failure removes its temp base',async t=>{
  const f=fixture(t),binding=f.bind();
  try{
    // Fail during payload copying, after the constructor has created partial output.
    fs.unlinkSync(at(f.manifest.candidate_root,'ops/ro-stack/dashboard/app.js'));
    await assert.rejects(()=>sealKrmBundle({...f.options,binding}),/ENOENT/);
    assert.equal(fs.existsSync(f.output),true);
    assert.equal(fs.existsSync(at(f.output,'bundle.json')),false);
  }finally{f.clean();}
  assert.equal(fs.existsSync(f.base),false);
});
for(const [name,change] of [
  ['missing owner',f=>{delete f.inputs.owner;}],['wrong owner',f=>{f.inputs.owner='someone else';}],
  ['missing contract hash',f=>{delete f.inputs.contractSha256;}],['wrong contract hash',f=>{f.inputs.contractSha256='0'.repeat(64);}],
  ['missing release hash',f=>{delete f.inputs.releaseSha256;}],['wrong manifest hash',f=>{f.inputs.manifestSha256='0'.repeat(64);}],
  ['wrong build hash',f=>{f.inputs.buildSha256='0'.repeat(64);}],
  ['wrong Web tuple',f=>{f.contract.web.accepted_source_sha='0'.repeat(40);}],['wrong Native tuple',f=>{f.contract.native.accepted_source_sha='0'.repeat(40);}],
  ['wrong private tuple',f=>{f.contract.assets.manifest_sha256='0'.repeat(64);}],['wrong predecessor fence',f=>{f.contract.binding.predecessor.transaction.fence=16;}],
  ['wrong predecessor receipt',f=>{f.contract.rollover.predecessor.final_receipt_sha256='0'.repeat(64);}],['borrow historical owner',f=>{f.contract.owner=KRM.owner;}],
  ['unknown binding field',f=>{f.contract.binding.extra=true;}],['unknown contract field',f=>{f.contract.extra=true;}],
])test('reject before protected readers/output: '+name,async t=>{
  const f=fixture(t);change(f);f.put(f.base,'contract.json',f.contract);if(!name.includes('contract hash'))f.inputs.contractSha256=hash(f.inputs.contractFile);
  await assert.rejects(async()=>sealKrmBundle({...f.options,binding:f.bind()}));assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(f.output),false);
});
test('forged context, changed input and test adapter outside test mode reject',async t=>{
  const f=fixture(t),b=f.bind();await assert.rejects(precheckKrmRelease({...f.options,binding:{...b}}),/CONTEXT_REQUIRED/);
  await assert.rejects(precheckKrmRelease({...f.options,binding:b,testMode:false}),/TEST_ADAPTER_FORBIDDEN/);
  fs.appendFileSync(f.inputs.manifestPath,' ');await assert.rejects(sealKrmBundle({...f.options,binding:b}),/HASH_CHANGED/);assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(f.output),false);
});
test('changed observed predecessor stops before SQL or output',async t=>{
  const f=fixture(t),b=f.bind(),baseline=f.options.testAdapters.baseline();baseline.state.fencing_generation=18;f.calls.length=0;
  await assert.rejects(sealKrmBundle({...f.options,binding:b}),/PREDECESSOR_STATE_CHANGED/);assert.deepEqual(f.calls,['web','baseline']);assert.equal(fs.existsSync(f.output),false);
});
test('current executor identity is required before protected readers/output',async t=>{
  const f=fixture(t),b=f.bind();await assert.rejects(sealKrmBundle({...f.options,binding:b,testMode:false,testAdapters:{}}),/EXECUTOR_IDENTITY/);
  assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(f.output),false);
});
test('Web inventory size binding rejects before protected readers/output',async t=>{
  const f=fixture(t);f.manifest.files[0].size++;f.manifest.total_payload_bytes++;f.manifest.manifest_digest=manifestDigest(f.manifest);f.put(f.base,'manifest.json',f.manifest);
  f.inputs.manifestSha256=hash(f.inputs.manifestPath);f.contract.binding.manifest_sha256=f.inputs.manifestSha256;f.put(f.base,'contract.json',f.contract);f.inputs.contractSha256=hash(f.inputs.contractFile);
  await assert.rejects(async()=>sealKrmBundle({...f.options,binding:f.bind()}),/INVENTORY/);assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(f.output),false);
});
test('existing Native build validator consumes explicit source/profile and retains subsequent identity gate',t=>{
  const f=fixture(t),b=f.bind();assert.throws(()=>inspectKrmNativeBuild(f.inputs.buildReceipt,f.options.nativeRoot,b.contract),/KRM_NATIVE_BUILD_IDENTITY_INVALID/);
  assert.throws(()=>inspectKrmNativeBuild(f.inputs.buildReceipt,f.options.nativeRoot),/KRM_NATIVE_BUILD_PROFILE_CHANGED/);
});
test('explicit materialization CLI defaults to binding-only dry plan and rejects fixture execute',t=>{
  const f=fixture(t),cli=at(toolingRoot,'ops/ro-stack/krm-release-executor.mjs'),args=['--action','v2-materialize','--owner',f.inputs.owner,'--transaction',f.release.release_id,'--seal-contract',f.inputs.contractFile,'--seal-contract-sha256',f.inputs.contractSha256,'--release',f.inputs.releaseFile,'--release-sha256',f.inputs.releaseSha256,'--manifest',f.inputs.manifestPath,'--manifest-sha256',f.inputs.manifestSha256,'--build-receipt',f.inputs.buildReceipt,'--build-receipt-sha256',f.inputs.buildSha256,'--output',f.output];
  const run=extra=>spawnSync(process.execPath,[cli,...args,...extra],{encoding:'utf8',windowsHide:true,timeout:15000});
  const dry=run([]);assert.equal(dry.status,0,dry.stdout+dry.stderr);assert.equal(JSON.parse(dry.stdout).precheck_executed,false);assert.equal(fs.existsSync(f.output),false);
  const denied=run(['--execute','true','--test-mode','true']);assert.equal(denied.status,1);assert.match(denied.stdout,/PROGRAMMATIC_ONLY/);assert.equal(fs.existsSync(f.output),false);
  const noCapacity=run(['--execute','true']);assert.equal(noCapacity.status,1);assert.match(noCapacity.stdout,/SOURCE_INPUT_REQUIRED/);assert.equal(fs.existsSync(f.output),false);
});
test('legacy tuple/default verifier unchanged; v2-seal never invokes the producer',t=>{
  const f=legacyFixture();t.after(()=>clean(f.base));verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);assertKrmTuple(read(at(f.bundleRoot,'manifest.json')));
  const source=fs.readFileSync(at(toolingRoot,'ops/ro-stack/krm-release-executor.mjs'),'utf8'),branch=source.slice(source.indexOf("if(['precheck','admit','seal'].includes(action))"),source.indexOf("const tx=transactionPath(assertRoot(common.root,false)",source.indexOf("if(['precheck','admit','seal'].includes(action))")));
  assert.match(branch,/verifyBundle\(/);assert.match(branch,/SEALED_BUNDLE_VERIFIED/);assert.doesNotMatch(branch,/sealKrmBundle|constructKrmBundle|mkdir|writeNew/);
});
function audioManifest(p='public/ro/client/bgm/fixture-audio.mp3',sourceClass='PRIVATE_PACKAGE_REQUIRED'){
  const row={relative_path:p,size:5,sha256:krmDigest('audio'),required_for_web_runtime:true,extension:path.extname(p),source_class:sourceClass,source_provenance:{kind:'USER_PROVIDED_AUDIO'}};
  return {schema_version:1,asset_count:1,package_required_asset_count:1,source_class_counts:{AUTHORIZED_CLIENT_SOURCE:sourceClass==='AUTHORIZED_CLIENT_SOURCE'?1:0,PRIVATE_PACKAGE_REQUIRED:sourceClass==='PRIVATE_PACKAGE_REQUIRED'?1:0},assets:[row],expected_package_tree_sha256:krmDigest(`${p}\0${row.size}\0${row.sha256}\n`)};
}
test('truthful supplied MP3 kind, explicit private manifest and authority identity preserve exact hashes',t=>{
  const f=fixture(t),m=audioManifest(),bytes=JSON.stringify(m,null,2)+'\n',contract=structuredClone(f.contract);contract.assets.manifest_path='manifest.json';contract.assets.manifest_sha256=krmDigest(bytes);contract.assets.asset_tree_sha256=validateManifest(m);
  const dir=path.join(f.base,'private');fs.mkdirSync(dir);f.put(dir,'manifest.json',bytes);f.put(dir,KRM.assets.manifest_path,bytes);assert.deepEqual(readKrmAssetManifest(dir,contract),m);assert.throws(()=>readKrmAssetManifest(dir),/MANIFEST_CHANGED/);
  const proof={...contract.assets,available:true,valid:true,private:true,remote_verified:true};assert.deepEqual(assetReleaseErrors(contract.assets,proof,contract),[]);assert.deepEqual(assetReleaseErrors(contract.assets,proof),['PRIVATE_ASSET_AUTHORITY_UNDEFINED']);proof.private=false;assert.notDeepEqual(assetReleaseErrors(contract.assets,proof,contract),[]);
});
for(const [p,c] of [['public/ro/client/ui/a.mp3','PRIVATE_PACKAGE_REQUIRED'],['public/ro/client/bgm/a.png','PRIVATE_PACKAGE_REQUIRED'],['public/ro/client/bgm/nested/a.mp3','PRIVATE_PACKAGE_REQUIRED'],['public/ro/client/bgm/../a.mp3','PRIVATE_PACKAGE_REQUIRED'],['public/ro/client/bgm/a.mp3','AUTHORIZED_CLIENT_SOURCE']])test('audio kind remains bounded: '+p+'/'+c,()=>assert.throws(()=>validateManifest(audioManifest(p,c))));

// Current semantic cases use the true sealed reader and V2 authority/engine entry.
// All protected producer readers and Native/SQL transports remain explicit temp fixtures.
async function consumerFixture(t,{reverse=false,privateDelta=false,retirement=false,seed}={}){
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const {inspectAppliedRolloverHistory,inspectRolloverAssetDelta}=await import('../krm-rollover-admission.mjs');
  const {fixedExecutorIdentity}=await import('../krm-release-data.mjs');
  const f=seed||legacyFixture({rolloverPrecursor:true,initialFence:0});if(!seed)t.after(()=>clean(f.base));
  const write=(r,p,v)=>{const file=at(r,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof v==='object'&&!Buffer.isBuffer(v)?JSON.stringify(v,null,2)+'\n':v);return file;};
  if(!seed){for(const [i,row]of KRM.sql.entries()){const bytes=git(nativeSource,'show',KRM.native.accepted_source_sha+':'+row.path);write(f.bundleRoot,f.bundle.sql[i].source,bytes);f.bundle.sql[i].sha256=row.git_blob_sha256;}
  write(f.bundleRoot,'bundle.json',f.bundle);f.opts.bundleSha256=hash(f.opts.bundleFile);}
  const retirePath='public/ro/client/ui/original/login/t_login.jpg';let componentPrevious;
  const savedAssets=KRM.assets;
  if(privateDelta||retirement){const m=read(at(f.bundleRoot,'manifest.json'));
    if(retirement){write(f.root,retirePath,'TINY_OLD_PRIVATE_LOGIN');write(f.bundleRoot,'payload/'+retirePath,'TINY_PREDECESSOR_PRIVATE_LOGIN');
      const row={path:retirePath,source:'payload/'+retirePath,source_class:'PRIVATE_ASSET_RELEASE',preimage_sha256:hash(at(f.root,retirePath)),sha256:hash(at(f.bundleRoot,'payload/'+retirePath))};
      f.bundle.files.push(row);f.bundle.rollback.web_preimages.push({path:row.path,sha256:row.preimage_sha256,action:'RESTORE_PREIMAGE'});
      m.files.push({path:row.path,relative_path:row.path,sha256:row.sha256,candidate_sha256:row.sha256,source_class:row.source_class,size:fs.statSync(at(f.bundleRoot,row.source)).size,production_preimage:'PRESENT',production_preimage_sha256:row.preimage_sha256});}
    componentPrevious={assets:f.bundle.files.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>({relative_path:r.path,sha256:r.sha256.toLowerCase(),size:fs.statSync(at(f.bundleRoot,r.source)).size}))};
    write(f.base,'private-previous.json',componentPrevious);KRM.assets={...savedAssets,manifest_sha256:hash(at(f.base,'private-previous.json')).toLowerCase(),additional_paths:[...savedAssets.additional_paths.filter(r=>r.relative_path!==retirePath),...componentPrevious.assets.filter(r=>r.relative_path===retirePath)]};
    m.asset_manifest_sha256=KRM.assets.manifest_sha256;m.file_count=m.files.length;m.total_payload_bytes=m.files.reduce((n,r)=>n+r.size,0);m.manifest_digest=manifestDigest(m);write(f.bundleRoot,'manifest.json',m);
    f.bundle.manifest=reference(f.bundleRoot,at(f.bundleRoot,'manifest.json'));const proof=read(at(f.bundleRoot,'preflight.json'));proof.admission_manifest_sha256=f.bundle.manifest.sha256;proof.rollback_plan=f.bundle.rollback;write(f.bundleRoot,'preflight.json',proof);f.bundle.preflight=reference(f.bundleRoot,at(f.bundleRoot,'preflight.json'));write(f.bundleRoot,'bundle.json',f.bundle);f.opts.bundleSha256=hash(f.opts.bundleFile);
  }
  try{if(!seed){await executeKrm({...f.opts,action:'apply'});await executeKrm({...f.opts,action:'finalize',...f.acceptance()});}}finally{KRM.assets=savedAssets;}
  const oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),oldBundle=read(at(oldTx,'bundle/bundle.json')),oldJournal=read(at(oldTx,'journal.json')),state=read(at(f.root,STATE));
  const candidate=path.join(f.base,'candidate'),native=path.join(f.base,'source-native'),output=path.join(f.base,'sealed-current');fs.mkdirSync(candidate);fs.mkdirSync(native);
  const configPaths=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json','conf/world_tree_job_change.json'];
  const knownPreimages=configPaths.slice(1).map((p,i)=>{const target='.local/ro-stack/rathena/'+p;if(i===0)write(f.root,target,'owned old config');return {path:target,sha256:i===0?hash(at(f.root,target)):null,action:i===0?'RESTORE_PREIMAGE':'REMOVE_CREATED_PATH'};});
  for(const [i,row]of KRM.sql.entries())write(native,row.path,git(nativeSource,'show',KRM.native.accepted_source_sha+':'+row.path));
  const artifactPaths=['char-server.exe','login-server.exe','map-server.exe'];for(const p of [...artifactPaths,...configPaths])write(native,p,'OFFLINE_CURRENT_'+p);
  git(native,'init','-q','--initial-branch=isolated-current');git(native,'config','user.name','Offline Fixture');git(native,'config','user.email','fixture@example.invalid');git(native,'add','--',...KRM.sql.map(r=>r.path),...artifactPaths,...configPaths);git(native,'commit','-q','-m','offline source identity');
  const ns=git(native,'rev-parse','HEAD').toString().trim(),contract=structuredClone(KRM),owner=seed?'G104 independent fixture':'G108 current fixture';contract.owner=owner;if(!seed)delete contract.rollover.hub_package;delete contract.rollover.asset_additions;contract.rollover.native_mode='APPLY';
  contract.web.accepted_source_sha='a'.repeat(40);contract.web.release_ref='refs/heads/isolated-current-web';contract.native.accepted_source_sha=ns;contract.native.release_ref='refs/heads/isolated-current';contract.native_build={...contract.native_build,source_sha:ns,release_ref:contract.native.release_ref,config_paths:configPaths};contract.rollover.native_config_preimages=knownPreimages;
  const stack='ops/ro-stack/stack.config.psd1',launcher='ops/ro-stack/ro-stack.ps1',before="@{\n  PersistentAgentServiceNpcAllowlist = @('Kafra')\n}\n",after="@{\n  PersistentAgentServiceNpcAllowlist = @('Kafra','Hollgrehenn')\n  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn')\n}\n";
  if(!seed)write(f.root,stack,before);write(candidate,stack,seed?fs.readFileSync(at(f.root,stack)):after);
  const rows=oldBundle.files.filter(r=>!retirement||r.path!==retirePath).map(r=>{const bytes=seed&&r.path===launcher?Buffer.from('G104_NEXT_LAUNCHER'):reverse&&r.path.endsWith('/app.js')?Buffer.from('CURRENT_WEB_POSTIMAGE'):fs.readFileSync(at(f.root,r.path));write(candidate,r.path,bytes);return {path:r.path,relative_path:r.path,sha256:hash(at(candidate,r.path)),candidate_sha256:hash(at(candidate,r.path)),size:bytes.length,source_class:r.source_class,production_preimage:'PRESENT',production_preimage_sha256:hash(at(f.root,r.path))};});
  if(reverse){const p='ops/ro-stack/dashboard/created.js';write(candidate,p,'CREATED_WEB_POSTIMAGE');rows.push({path:p,relative_path:p,sha256:hash(at(candidate,p)),candidate_sha256:hash(at(candidate,p)),size:fs.statSync(at(candidate,p)).size,source_class:'GIT_SOURCE',production_preimage:'ABSENT',production_preimage_sha256:null});}
  if(privateDelta){const p='public/ro/client/cards/private-delta-fixture.png';write(candidate,p,'TINY_SYNTHETIC_PRIVATE_ADD');
    const sha256=hash(at(candidate,p)),size=fs.statSync(at(candidate,p)).size;contract.rollover.asset_additions=[p];
    contract.assets.additional_paths.push({relative_path:p,sha256:sha256.toLowerCase(),size});
    rows.push({path:p,relative_path:p,sha256,candidate_sha256:sha256,size,source_class:'PRIVATE_ASSET_RELEASE',production_preimage:'ABSENT',production_preimage_sha256:null});}
  if(retirement){const p='ops/ro-stack/dashboard-service.ps1';write(candidate,p,'ISOLATED_DASHBOARD_SERVICE_SOURCE');const sha256=hash(at(candidate,p));
    rows.push({path:p,relative_path:p,sha256,candidate_sha256:sha256,size:fs.statSync(at(candidate,p)).size,source_class:'GIT_SOURCE',production_preimage:'ABSENT',production_preimage_sha256:null});}
  contract.rollover.config={...contract.rollover.config,mode:seed?'ADOPT':'APPLY',path:stack,launcher_path:launcher,source_sha256:hash(at(candidate,stack)),preimage_sha256:hash(at(f.root,stack)),sha256:seed?hash(at(f.root,stack)):krmDigest(after),launcher_sha256:hash(at(candidate,launcher))};
  if(privateDelta||retirement){const next={assets:[...componentPrevious.assets,...rows.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'&&!componentPrevious.assets.some(x=>x.relative_path===r.path)).map(r=>({relative_path:r.path,sha256:r.sha256.toLowerCase(),size:r.size}))]};
    write(f.base,'private-candidate.json',next);contract.assets.manifest_sha256=hash(at(f.base,'private-candidate.json')).toLowerCase();
    contract.rollover.assets={previous:reference(f.base,at(f.base,'private-previous.json')),candidate:reference(f.base,at(f.base,'private-candidate.json'))};
    for(const r of Object.values(contract.rollover.assets))r.path=at(f.base,r.path);
  }
  const receipt=reference(f.root,at(oldTx,'final-receipt.json')),history=inspectAppliedRolloverHistory(f.root,oldBundle,oldJournal,oldJournal.lease,f.opts.bundleSha256,f.opts.transactionId,{testMode:true,objectFormat:true});
  const predecessor={transaction_id:f.opts.transactionId,bundle_sha256:f.opts.bundleSha256,journal:reference(f.root,at(oldTx,'journal.json')),lease:null,pending:null,state:reference(f.root,at(f.root,STATE)),history:[reference(f.root,at(oldTx,'bundle/bundle.json')),...history],terminal:{final_receipt:receipt,closed:reference(f.root,at(oldTx,'closed.json')),lease_released:reference(f.root,at(oldTx,'lease-released.json'))}};
  contract.rollover.predecessor={transaction_id:predecessor.transaction_id,bundle_sha256:predecessor.bundle_sha256,journal_sha256:predecessor.journal.sha256,journal_revision:oldJournal.revision,release:oldBundle.release,terminal:'FINALIZED',final_receipt_sha256:receipt.sha256,web_overlays:[]};
  const priorFence=seed?oldJournal.lease.fencing_generation:0;
  const pred={product:{deploy_id:f.opts.transactionId,fence:priorFence,receipt_sha256:receipt.sha256,inventory_sha256:dataHash(oldBundle.files.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),native_sha:oldBundle.release.native_sha,asset_sha:oldBundle.release.asset_sha},transaction:{transaction_id:f.opts.transactionId,fence:priorFence,revision:oldJournal.revision,status:'FINALIZED',receipt_sha256:receipt.sha256}};
  const artifacts=artifactPaths.map(p=>({path:p,sha256:hash(at(native,p))})),configs=configPaths.map(p=>({source_path:p,candidate_package_path:'source/'+p,source_git_sha:ns,source_blob_oid:git(native,'rev-parse',ns+':'+p).toString().trim(),sha256:hash(at(native,p))}));
  const build={schema_version:'native-build-v1',native_git_sha:ns,canonical_repository:contract.native.repository,canonical_branch:'isolated-current',native_build:contract.native_build,tests_result:'PASS',artifacts,config_artifacts:configs};
  const manifest={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:'ISOLATED_CURRENT',candidate_root:candidate,production_root:f.root,web_git_sha:contract.web.accepted_source_sha,candidate_commit:contract.web.accepted_source_sha,candidate_native_commit:ns,asset_git_sha:contract.assets.git_sha,canonical_repository:contract.web.repository,canonical_branch:'isolated-current-web',asset_release:contract.assets.release_tag,asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256,generated_at:'OFFLINE_ONLY',file_count:rows.length,total_payload_bytes:rows.reduce((n,r)=>n+r.size,0),removed_files:retirement?[{path:retirePath,operation:'DELETE',before_sha256:hash(at(f.root,retirePath)),after_sha256:null}]:[],files:rows};manifest.manifest_digest=manifestDigest(manifest);
  const manifestPath=write(f.base,'current-manifest.json',manifest),buildReceipt=write(f.base,'current-build.json',build);
  const inventory=[...rows.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),...[...artifacts.map(r=>({p:r.path,sha:r.sha256})),...configs.map(r=>({p:r.source_path,sha:r.sha256}))].map(r=>({path:'.local/ro-stack/rathena/'+r.p,sha256:r.sha,size:fs.statSync(at(native,r.p)).size,source_class:'NATIVE_BINARY'}))];
  const beforeByPath=new Map([...oldBundle.files,...oldBundle.native].map(r=>[r.path,r.sha256]));for(const r of knownPreimages)beforeByPath.set(r.path,r.sha256);for(const r of rows)if(r.production_preimage==='ABSENT')beforeByPath.set(r.path,null);
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'ISOLATED_CURRENT',owner_task_id:owner,kind:'NATIVE_SUCCESSOR',executor:{schema_version:EXECUTOR_SCHEMA,sha256:fixedExecutorIdentity(toolingRoot).sha256,adapter:'canonical-krm-native'},sources:{web:{repository:contract.web.repository,ref:contract.web.release_ref,sha:contract.web.accepted_source_sha},native:{repository:contract.native.repository,ref:contract.native.release_ref,sha:ns},assets:{repository:'https://github.com/'+contract.assets.repository+'.git',ref:contract.assets.release_ref,sha:contract.assets.git_sha}},predecessor:pred,inventory,changes:inventory.map(r=>({path:r.path,operation:beforeByPath.get(r.path)===null?'ADD':'REPLACE',before_sha256:beforeByPath.get(r.path),after_sha256:r.sha256})).concat(manifest.removed_files),private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,required_paths:rows.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},database:{policy:'RETAIN',schema_before:'3'.repeat(64),schema_after:'3'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
  if(retirement){manifest.release_data=release;manifest.manifest_digest=manifestDigest(manifest);write(f.base,'current-manifest.json',manifest);}
  const releaseFile=write(f.base,'producer-release-input.json',release);contract.binding={manifest_sha256:hash(manifestPath),native_build_sha256:hash(buildReceipt),predecessor:pred,release_manifest_digest:release.digest};const contractFile=write(f.base,'producer-contract-input.json',contract);
  const inputs={contractFile,contractSha256:hash(contractFile),releaseFile,releaseSha256:hash(releaseFile),manifestPath,manifestSha256:hash(manifestPath),buildReceipt,buildSha256:hash(buildReceipt),owner};
  const baseline={state,stateHash:hash(at(f.root,STATE)),bundle:oldBundle,predecessor,assetDelta:inspectRolloverAssetDelta(oldBundle.files.filter(r=>!manifest.removed_files.some(x=>x.path===r.path)),rows,contract)};const adapters={web:()=>validateFiles(manifest,{candidateRoot:candidate,productionRoot:f.root,contract,
    expected:{paths:rows.map(r=>r.path),tracked:new Set(rows.filter(r=>r.source_class==='GIT_SOURCE').map(r=>r.path)),assets:new Map(rows.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>[r.path,{size:r.size,sha256:r.sha256}]))}}),baseline:()=>baseline,nativeSource:()=>({}),build:()=>build,tooling:()=>({git_sha:'4'.repeat(40),ref:contract.tooling_ref}),capabilities:()=>({pass:true}),sql:()=>({pass:true}),runtime:()=>({...f.runtime,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}})};
  const options={manifestPath,nativeRoot:native,buildReceipt,productionRoot:f.root,owner,output,rollover:true,testMode:true,testAdapters:adapters,binding:loadKrmSealBinding(inputs)};
  const sealed=await sealKrmBundle(options),opened=verifyBundle(sealed.bundle,sealed.sha256,f.root,true);
  const {stagesFor,adoptsStage}=await import('../krm-executor-contract.mjs');const final=sealReleaseData({...release,cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'fixture-current-v1',executor_exact_sha:git(toolingRoot,'rev-parse','HEAD').toString().trim(),sql_identity:dataHash(opened.bundle.sql),config_identity:dataHash(opened.bundle.config),web_overlay_chain:[],mutation_scope:[...new Set(stagesFor(opened.bundle).filter(s=>!adoptsStage(opened.bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(opened.bundle.rollback)},bundle_sha256:sealed.sha256}});
  const finalFile=write(f.base,'final-release.json',final);
  return {...f,write,contract,options,inputs,release:final,releaseFile:finalFile,opened,sealed,knownPreimages,apply:{root:f.root,transactionId:final.release_id,owner,releaseFile:finalFile,releaseSha256:hash(finalFile),bundleFile:sealed.bundle,bundleSha256:sealed.sha256,testMode:true,adapterFactory:f.opts.adapterFactory}};
}

test('current sealed producer reaches true V2 verification admission and owned apply handoff',async t=>{
  const {assertBundleRelease,validateToolingAuthority,TOOLING_REF}=await import('../krm-v2-authority.mjs');const {executeKrm}=await import('../krm-release-executor.mjs');const f=await consumerFixture(t);
  assertBundleRelease(f.release,f.opened.bundle,f.sealed.sha256,f.opened.manifest,f.opened.bundleRoot,f.opened.binding);
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:KRM.web.repository,tooling_ref:TOOLING_REF,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:f.release.cutover.executor_exact_sha,release_admissions:{[f.release.release_id]:{status:'ACTIVE',owner_task_id:f.release.owner_task_id,manifest_digest:f.release.digest,product_version:f.release.cutover.product_version}}};
  validateToolingAuthority(f.release,authority,{head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:f.release.executor.sha256});
  let owned;await assert.rejects(executeKrm({...f.apply,action:'rollover',afterDurable:async(point,ctx)=>{if(point==='rollover:bundle'){owned=ctx;throw Error('OFFLINE_HANDOFF_STOP');}}}),/OFFLINE_HANDOFF_STOP/);
  assert.equal(owned.lease.owner_task_id,f.release.owner_task_id);assert.equal(owned.lease.fencing_generation,1);assert.equal(owned.contract.native.accepted_source_sha,f.release.sources.native.sha);
  const staged=verifyBundle(at(owned.txRoot,'bundle/bundle.json'),f.sealed.sha256,f.root,true);assert.equal(staged.contract.owner,f.release.owner_task_id);assert.equal(staged.bundle.native.length,6);assert.deepEqual(staged.binding.release, f.options.binding.release);
});
test('current V2 consumer rejects altered sealed binding and final release identity',async t=>{
  const {assertBundleRelease}=await import('../krm-v2-authority.mjs');const f=await consumerFixture(t);
  const wrong=sealReleaseData({...f.release,owner_task_id:'wrong current owner'});assert.throws(()=>assertBundleRelease(wrong,f.opened.bundle,f.sealed.sha256,f.opened.manifest,f.opened.bundleRoot,f.opened.binding),/PRODUCER_RELEASE_CHANGED/);
  fs.appendFileSync(at(f.opened.bundleRoot,'producer-contract.json'),' ');assert.throws(()=>verifyBundle(f.sealed.bundle,f.sealed.sha256,f.root,true),/KRM_EVIDENCE_HASH_CHANGED/);
});
test('current config profile carries PRESENT ABSENT rollback evidence and rejects UNKNOWN without execution claim',async t=>{
  const {rolloverRollback}=await import('../krm-rollover-admission.mjs');const {verifyKrmRollbackBackups}=await import('../krm-successor-contract.mjs');const {assertFiles}=await import('../krm-executor-contract.mjs');const f=await consumerFixture(t),plan=structuredClone(f.opened.bundle.rollback);
  for(const row of [...plan.native_preimages,...plan.web_preimages,...plan.config_preimages])if(row.sha256!==null){const target='.local/ro-stack/fixture-backups/'+row.path;f.write(f.root,target,fs.readFileSync(at(f.root,row.path)));row.backup_path=target;}
  assert.equal(verifyKrmRollbackBackups(f.root,plan,f.opened.manifest,f.contract),true);
  const present=plan.native_preimages.find(r=>r.path===f.knownPreimages[0].path),absent=plan.native_preimages.find(r=>r.path===f.knownPreimages[1].path);assert.equal(present.action,'RESTORE_PREIMAGE');assert.equal(hash(at(f.root,present.backup_path)),present.sha256);assert.equal(absent.action,'REMOVE_CREATED_PATH');assert.equal(absent.sha256,null);assert.equal(absent.backup_path,undefined);
  const unknown=structuredClone(f.contract);delete unknown.rollover.native_config_preimages;assert.throws(()=>rolloverRollback({bundle:f.opened.bundle,predecessor:f.opened.bundle.predecessor},f.opened.manifest,{rows:[]},unknown,f.root),/PREIMAGE_REQUIRED/);
  const row=f.opened.bundle.native.find(r=>r.path===absent.path);f.write(f.root,row.path,'FOREIGN_BYTES');assert.throws(()=>assertFiles(f.root,[row]),/FILE_/);assert.equal(fs.readFileSync(at(f.root,row.path),'utf8'),'FOREIGN_BYTES');
  // This proves the immutable preimage plan and existing byte guard, not a Native rollback execution API.
});

// Three bounded groups: actual admitted Node entry, actual canonical PS1 Restore-All,
// and only external Native/SQL/Git facts substituted inside a disposable temp root.
async function reverseFixture(t,{privateDelta=false,retirement=false,seed}={}){
  let cleanup=()=>{},f;try{f=await consumerFixture({after:fn=>{cleanup=fn;}},{reverse:true,privateDelta,retirement,seed});}catch(e){cleanup();throw e;}
  const {executeKrm,executorGate}=await import('../krm-release-executor.mjs');
  const {TOOLING_REF}=await import('../krm-v2-authority.mjs');
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.release.release_id);
  t.after(()=>{try{for(const relative of ['payload/assets','payload/web','abort/payload']){const payload=at(tx,relative);if(fs.existsSync(payload))for(const n of ['executor.stdout.log','executor.stderr.log','deploy-receipt.json','deploy-receipt.ps1-original.json','dashboard-start-ownership.json','failure.json'])if(fs.existsSync(at(payload,n)))console.log('OFFLINE_REVERSE_EVIDENCE '+JSON.stringify({file:relative+'/'+n,sha256:hash(at(payload,n)),body:fs.readFileSync(at(payload,n),'utf8')}));}for(const n of ['intent.json','failure.json','receipt.json'])if(fs.existsSync(at(tx,'abort/'+n)))console.log('OFFLINE_REVERSE_EVIDENCE '+JSON.stringify({file:n,sha256:hash(at(tx,'abort/'+n)),body:fs.readFileSync(at(tx,'abort/'+n),'utf8')}));}finally{cleanup();}});
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:KRM.web.repository,tooling_ref:TOOLING_REF,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:f.release.cutover.executor_exact_sha,release_admissions:{[f.release.release_id]:{status:'ACTIVE',owner_task_id:f.release.owner_task_id,manifest_digest:f.release.digest,product_version:f.release.cutover.product_version}}};
  const facts={head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:f.release.executor.sha256};
  const lifecycle=[],generation={value:1};let abortStartFail=false;
  function snapshot(){const s=structuredClone(f.runtime);s.processes={};s.native_port_owners={};s.launcher_pids=[];s.lifecycle_lock_present=false;
    for(const n of ['login','char','map']){s.processes[n]={pid:s.pids[n],started_at:'2026-10-04T00:00:0'+generation.value+'Z',executable_path:at(f.root,'.local/ro-stack/rathena/'+n+'-server.exe'),in_any_job:false};s.native_port_owners[n]=[s.pids[n]];}return s;}
  const ctxRemoved=()=>f.opened.bundle.removed_files[0],forward=f.opts.adapterFactory;
  f.apply.adapterFactory=ctx=>{
    if(ctx.currentV2)return {runtime:async action=>{
      if(action==='snapshot'){const receipt=at(tx,'abort/payload/deploy-receipt.json');if(fs.existsSync(receipt))f.runtime.dashboard_pid=read(receipt).runtime_after.DashboardPid;return snapshot();}
      for(const phase of ['assets','web'])assert.throws(()=>executorGate({root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,leaseId:ctx.lease.lease_id,phase,nativeAction:action,testMode:true}),/KRM_ABORT_NATIVE_GATE_ARGUMENTS/);
      executorGate({root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,leaseId:ctx.lease.lease_id,nativeAction:action,testMode:true});lifecycle.push(action);
      if(action==='stop'){f.runtime.counts={login:0,char:0,map:0};f.runtime.pids={login:0,char:0,map:0};}
      if(action==='start'){if(abortStartFail)throw Error('ISOLATED_ABORT_START_INTERRUPTION');generation.value++;f.runtime.counts={login:1,char:1,map:1};f.runtime.pids={login:31,char:32,map:33};}
      return {result:'COMPLETE'};
    },sql:async()=>KRM.sql.map(r=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,table:'isolated',reasons:[],information_schema:[],measured_at:new Date().toISOString()}})),health:async()=>({pass:true})};
    const a=forward(ctx);if(privateDelta||retirement){delete a.applyPayload;
      if(retirement)a.applyPayload=async phase=>{
        const dir=at(tx,'payload/'+phase);fs.mkdirSync(dir,{recursive:true});
        const run=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',at(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),'-Deploy','-KrmPhase',phase,'-KrmTransaction',ctx.transactionId,'-ProductionRoot',f.root,'-OwnerTaskId',f.release.owner_task_id,'-TestMode'],{cwd:toolingRoot,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:1024*1024,env:windowsPowerShellEnv()});
        for(const[n,b]of [['executor.stdout.log',run.stdout],['executor.stderr.log',run.stderr]])fs.writeFileSync(at(dir,n),b,{flag:'wx'});
        assert.equal(run.status,0,'ACTUAL_PS1_FORWARD_FAILED:'+run.stdout+run.stderr);
        const file=at(dir,'deploy-receipt.json');if(phase==='web'){
          const receipt=read(file),original=fs.readFileSync(file);fs.writeFileSync(at(dir,'deploy-receipt.ps1-original.json'),original,{flag:'wx'});
          f.write(f.base,'synthetic-dashboard-executable','NOT_AN_EXECUTABLE_ONLY_ISOLATED_RUNTIME_FACT');
          const account='ISOLATED_FIXTURE',node={pid:receipt.runtime_after.DashboardPid,started_at:'2026-10-04T00:00:04Z',account,in_any_job:false,parent_pid:9010,executable_path:at(f.base,'synthetic-dashboard-executable'),executable_sha256:hash(at(f.base,'synthetic-dashboard-executable'))};
          const owner={pid:7001,started_at:'2026-10-04T00:00:03Z',account,in_any_job:true},launcher={mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:ctx.bundle.executor_tooling.find(r=>r.path==='ops/ro-stack/job-breakaway-launch.ps1').sha256,caller:owner,worker:{pid:7002,account,in_any_job:false},child:{pid:node.parent_pid,account,in_any_job:false}};
          const token='c'.repeat(32),proof={schema_version:'dashboard-caller-job-v1',token,caller:{pid:7000,account},caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,owner,known_member:true,closed:true,owner_terminated:true},launcher,
            helper_sha256:ctx.bundle.dashboard_caller_helper.sha256,service_sha256:ctx.bundle.files.find(r=>r.path==='ops/ro-stack/dashboard-service.ps1').sha256,node,before:{...node},after_activity:{...node},caller_job_member_before:false,caller_job_member_after:false,caller_job_member:false,caller_end_survival:'PASS',ownership_state:'NO_JOB',health_uri:'http://127.0.0.1:8788/api/health',request_sha256:'b'.repeat(64)};
          const relative='payload/web/dashboard-start-ownership.json';f.write(tx,relative,{schema_version:'krm-dashboard-caller-ownership-v2',role:'dashboard',transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,config_identity_sha256:ctx.bundle.config_identity_sha256,launcher,services:{dashboard:node},caller_job_proof:proof,evidence_domain:'ISOLATED_RUNTIME_FACTS_ONLY_NOT_LIVE'});
          receipt.job_independence=reference(f.root,at(tx,relative));receipt.evidence_domain='ACTUAL_PS1_FILE_OPS_WITH_ISOLATED_RUNTIME_FACTS';f.write(dir,'deploy-receipt.json',receipt);
        }
        return {receipt:reference(f.root,file)};
      };
      return {...a,snapshot:async()=>{
      for(const phase of ['assets','web']){const receipt=at(tx,'payload/'+phase+'/deploy-receipt.json');if(fs.existsSync(receipt))f.runtime.dashboard_pid=read(receipt).runtime_after.DashboardPid;}return snapshot();}};}
    return {...a,snapshot:async()=>snapshot(),applyPayload:async phase=>{
      ctx.assertOwned();const rows=ctx.bundle.files.filter(r=>r.source_class!=='PRIVATE_ASSET_RELEASE'&&!ctx.bundle.config.some(c=>c.path===r.path));
      assert.equal(phase,'web');for(const r of rows){fs.mkdirSync(path.dirname(at(f.root,r.path)),{recursive:true});fs.copyFileSync(at(ctx.bundleRoot,r.source),at(f.root,r.path));}
      throw Error('ISOLATED_CURRENT_WEB_INTERRUPTION');
    }};
  };
  await assert.rejects(executeKrm({...f.apply,action:'rollover',...((privateDelta||retirement)?{afterDurable:async(point)=>{
    if(point==='rollover:bundle')f.write(tx,'isolated-authority-facts.json',{authority,facts});
    if(retirement&&point==='intent:web'){const r=ctxRemoved(),target=at(f.root,r.path),backup=at(tx,'rollback/'+r.path);const original=fs.readFileSync(target),saved=fs.readFileSync(backup);
      try{fs.writeFileSync(target,'FOREIGN_FORWARD_PRIVATE');assert.throws(()=>executorGate({root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,phase:'web',testMode:true}),/FILE_STATE/);}finally{fs.writeFileSync(target,original);}
      try{fs.writeFileSync(backup,'FOREIGN_FORWARD_BACKUP');assert.throws(()=>executorGate({root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,phase:'web',testMode:true}),/ROLLBACK_BACKUP/);}finally{fs.writeFileSync(backup,saved);}
    }
    if(point===(retirement?'receipt:web':'intent:web'))throw Error('ISOLATED_CURRENT_WEB_INTERRUPTION');}}:{})}),/ISOLATED_CURRENT_WEB_INTERRUPTION/);
  f.write(tx,'isolated-authority-facts.json',{authority,facts});
  const j=read(at(tx,'journal.json')),abort={...f.apply,action:'abort',expectedRevision:j.revision,leaseId:j.lease.lease_id,fence:j.lease.fencing_generation,readiness:{attempts:1}};
  return {...f,tx,abort,authority,facts,lifecycle,set abortStartFail(v){abortStartFail=v;},snapshot};
}

async function flatLauncherSeed(t){
  const {executeKrm}=await import('../krm-release-executor.mjs'),{prepareRolloverConfig,inspectAppliedRolloverHistory}=await import('../krm-rollover-admission.mjs');
  const f=await rolloverFixture({sqlSource:r=>git(nativeSource,'show',KRM.native.accepted_source_sha+':'+r.path)});
  t.after(()=>{try{f.restoreSpec();}finally{clean(f.base);assert.equal(fs.existsSync(f.base),false);console.log('G104_INDEPENDENT_CLEANUP '+JSON.stringify({path:f.base,absent:true}));}});
  const h=hubSetup(t),b=f.successorBundle,dir=f.successorRoot,launcher=b.files.find(r=>r.path===h.launcher);
  f.put(h.root,h.launcher,fs.readFileSync(at(f.root,h.launcher)));f.put(h.sourceRoot,h.launcher,fs.readFileSync(at(dir,launcher.source)));
  h.manifest.files[0].sha256=launcher.sha256;h.manifest.files[0].production_preimage_sha256=launcher.preimage_sha256;
  KRM.rollover.config.launcher_sha256=launcher.sha256;delete KRM.rollover.native_mode;f.put(f.root,h.configPath,h.config);
  for(const r of h.packageSpec.targets)if(r.preimage_sha256!==null)f.put(f.root,r.path,fs.readFileSync(at(h.root,r.path)));
  const applied=prepareRolloverConfig(h.root,h.sourceRoot,h.manifest,{});b.config=applied.rows;b.config_mode='APPLY';b.config_identity_sha256=krmDigest(JSON.stringify(b.config));
  for(const p of applied.payloads)f.put(dir,p.source,p.bytes);
  b.hub_package={schema_version:'krm-hub-package-seal-v1',manifest:{path:'hub-package/manifest.json',sha256:h.packageSpec.manifest_sha256},files:read(at(h.packageRoot,'manifest.json')).files.map(r=>{const destination='hub-package/'+r.path;copyVerified(at(h.packageRoot,r.path),at(dir,destination),r.sha256);return {path:destination,sha256:r.sha256};})};
  copyVerified(at(h.packageRoot,'manifest.json'),at(dir,b.hub_package.manifest.path),b.hub_package.manifest.sha256);
  b.rollback.config_preimages=b.config.map(r=>({path:r.path,sha256:r.preimage_sha256,action:r.preimage_sha256===null?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'}));
  const proof=read(at(dir,'preflight.json')),p=proof.predecessor,old=read(at(f.oldTx,'bundle/bundle.json'));
  for(const ref of inspectAppliedRolloverHistory(f.root,old,f.oldJournal,f.oldJournal.lease,f.oldOpts.bundleSha256,f.oldOpts.transactionId,{testMode:true,objectFormat:true}))if(!p.history.some(r=>r.path===ref.path))p.history.push(ref);
  Object.assign(b,{schema_version:'krm-admitted-bundle-v2'},sealPredecessorObjects({productionRoot:f.root,output:dir,predecessor:p,testMode:true}));
  const nested=at(dir,'predecessor-evidence');assert.ok(nested.startsWith(f.base+path.sep));fs.rmSync(nested,{recursive:true});
  proof.rollback_plan=b.rollback;f.put(dir,'preflight.json',JSON.stringify(proof,null,2)+'\n');b.preflight=reference(dir,at(dir,'preflight.json'));f.reseal();verifyBundle(f.opts.bundleFile,f.opts.bundleSha256,f.root,true);
  await executeKrm({...f.opts,action:'rollover'});await executeKrm({...f.opts,action:'finalize',...f.acceptance()});
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);f.bundle=read(at(tx,'bundle/bundle.json'));f.bundleRoot=at(tx,'bundle');
  KRM.rollover={...KRM.rollover,config:{...KRM.rollover.config,mode:'ADOPT'},hub_package:{...KRM.rollover.hub_package,targets:KRM.rollover.hub_package.targets.map(r=>({...r,preimage_sha256:r.sha256}))}};
  return f;
}

test('G104 independent group 1: flat launcher true governed abort restores ten rows',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs'),{inspectAbortState}=await import('../krm-abort.mjs');
  const seed=await flatLauncherSeed(t),f=await reverseFixture(t,{seed}),launcher='ops/ro-stack/ro-stack.ps1';
  const object=at(seed.bundleRoot,seed.bundle.predecessor_evidence.objects[0].path),bundleFile=at(seed.bundleRoot,'bundle.json');
  for(const [name,file,change]of [['object bytes',object,b=>Buffer.concat([b,Buffer.from('FOREIGN')])],['object missing',object,()=>null],['current bundle',bundleFile,b=>Buffer.concat([b,Buffer.from(' ')])]])await t.test(name,()=>{
    const before=fs.readFileSync(file);try{const next=change(before);if(next===null)fs.renameSync(file,file+'.held');else fs.writeFileSync(file,next);assert.throws(()=>inspectAbortState(f.abort),/HASH_CHANGED|PREDECESSOR_HISTORY_CHANGED|ENOENT/);assert.equal(fs.existsSync(at(f.tx,'abort/intent.json')),false);assert.deepEqual(f.lifecycle,[]);}
    finally{if(fs.existsSync(file+'.held'))fs.renameSync(file+'.held',file);else fs.writeFileSync(file,before);}
  });
  const c=inspectAbortState(f.abort);
  assert.equal(c.bundle.schema_version,'krm-admitted-bundle-v2');assert.equal(c.restoreConfig.length,10);
  const logical=c.bundle.predecessor.history.find(r=>r.original_path.includes('/bundle/predecessor-evidence/'));assert.ok(logical);assert.equal(fs.existsSync(at(f.root,logical.original_path)),false);
  const same=c.restoreConfig.filter(r=>r.path!==launcher).map(r=>({path:r.path,sha256:hash(at(f.root,r.path)),stat:fs.statSync(at(f.root,r.path))}));assert.equal(same.length,9);
  assert.notEqual(hash(at(f.root,launcher)),c.restoreConfig.find(r=>r.path===launcher).sha256);
  assert.equal((await executeKrm(f.abort)).result,'ABORTED');assert.deepEqual(f.lifecycle,['stop','start']);
  for(const r of c.restoreConfig)assert.equal(hash(at(f.root,r.path)).toUpperCase(),r.sha256.toUpperCase());
  for(const r of same){const stat=fs.statSync(at(f.root,r.path));assert.equal(hash(at(f.root,r.path)),r.sha256);assert.equal(stat.ino,r.stat.ino);assert.equal(stat.mtimeMs,r.stat.mtimeMs);}
  const journal=read(at(f.tx,'journal.json')),abortReceipt=reference(f.root,at(f.tx,'abort/receipt.json'));
  fs.writeFileSync(path.join(f.base,'g104-independent-abort-receipt.json'),JSON.stringify({journal_status:journal.status,abort_receipt:abortReceipt,restore_count:c.restoreConfig.length},null,2)+'\n',{flag:'wx'});
  assert.equal(journal.status,'ABORTED');assert.equal(fs.existsSync(at(f.tx,'final-receipt.json')),false);assert.equal(fs.existsSync(at(f.root,abortReceipt.path)),true);
});

test('G104 independent group 2: true abort old-start budget failure stays STOP_RECOVER',async t=>{
  const {executeKrmAbort}=await import('../krm-abort.mjs'),{lockExecutor}=await import('../krm-release-executor.mjs');
  const seed=await flatLauncherSeed(t),f=await reverseFixture(t,{seed}),before=hash(at(f.tx,'journal.json'));
  await assert.rejects(executeKrmAbort(f.abort,{lock:lockExecutor,restorePayload:async c=>{
    const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',at(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),'-Rollback','-KrmPhase','web','-KrmTransaction',c.transactionId,'-ProductionRoot',c.root,'-OwnerTaskId',c.contract.owner,'-PayloadBudgetMilliseconds','779999','-TestMode'];
    const dir=at(c.txRoot,'abort/payload');fs.mkdirSync(dir,{recursive:true});
    const run=spawnSync('powershell.exe',args,{cwd:toolingRoot,windowsHide:true,encoding:'utf8',timeout:60000,maxBuffer:2**20,env:windowsPowerShellEnv()});
    for(const[n,b]of [['executor.stdout.log',run.stdout],['executor.stderr.log',run.stderr]])fs.writeFileSync(at(dir,n),b,{flag:'wx'});
    assert.equal(run.status,1);assert.match(run.stdout+run.stderr,/REAUTH_RECOVERY_BUDGET_EXHAUSTED/);throw Error('G104_OLD_START_BUDGET_FAIL_CLOSED');
  }}),/G104_OLD_START_BUDGET_FAIL_CLOSED/);
  const failed=read(at(f.tx,'abort/payload/failure.json'));assert.equal(failed.result,'STOP_RECOVER');assert.equal(failed.error,'REAUTH_RECOVERY_BUDGET_EXHAUSTED');assert.deepEqual(failed.files_restored,[]);
  assert.equal(read(at(f.tx,'abort/failure.json')).result,'STOP_RECOVER');assert.equal(hash(at(f.tx,'journal.json')),before);assert.deepEqual(f.lifecycle,[]);
  for(const p of ['abort/receipt.json','abort/payload/deploy-receipt.json','abort/native-restored.json','final-receipt.json'])assert.equal(fs.existsSync(at(f.tx,p)),false);
});

test('current reverse group 1: true V2 abort and PS1 Restore-All restore six Native CONFIG and assets/Web bytes',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const {inspectAbortState}=await import('../krm-abort.mjs');const {KRM_LEASE,KRM_PENDING}=await import('../krm-successor-contract.mjs');
  const f=await reverseFixture(t),c=inspectAbortState({...f.abort,fence:f.abort.fence}),all=[...c.restoreNative,...c.restoreConfig,...c.restorePayload];
  const retained=[at(f.root,KRM_LEASE),at(f.root,KRM_PENDING),...c.preserved_history.map(r=>at(f.root,r.path))];const before=retained.map(p=>[p,hash(p)]);
  const result=await executeKrm(f.abort);assert.equal(result.result,'ABORTED');assert.deepEqual(f.lifecycle,['stop','start']);
  for(const r of all)assert.equal(fs.existsSync(at(f.root,r.path))?hash(at(f.root,r.path)):null,r.sha256);
  assert.equal(c.restoreNative.length,6);assert.equal(fs.existsSync(at(f.root,'.local/ro-stack/rathena/conf/world_tree_job_change.json')),false);
  assert.equal(fs.existsSync(at(f.root,'ops/ro-stack/dashboard/created.js')),false);assert.equal(read(at(f.tx,'abort/payload/deploy-receipt.json')).result,'RESTORED');
  assert.equal(read(at(f.tx,'journal.json')).status,'ABORTED');assert.equal(read(at(f.tx,'abort/intent.json')).max_attempts,1);
  for(const [p,h]of before)if(!p.endsWith('/journal.json')||!p.startsWith(f.tx))assert.equal(hash(p),h,p);
  assert.equal(read(at(f.root,STATE)).production_drift,'OPEN');assert.equal(read(at(f.root,KRM_LEASE)).status,'ACTIVE');
  assert.equal(fs.existsSync(at(f.tx,'final-receipt.json')),false);assert.equal(f.runtime.openkore_runtime_count,0);
});

test('current reverse group 2: real identity validators reject admission owner fence foreign backup UNKNOWN before mutation',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const {inspectAbortState}=await import('../krm-abort.mjs');const f=await reverseFixture(t),c=inspectAbortState(f.abort);
  const journalFile=at(f.tx,'journal.json'),stageFile=at(f.root,read(journalFile).stages.native.path);
  const factsFile=at(f.tx,'isolated-authority-facts.json'),backup=at(f.root,c.restoreNative[0].backup_path),target=at(f.root,c.restoreNative[0].path);
  const variants=[['owner',()=>({...f.abort,owner:'FOREIGN_OWNER'})],['fence',()=>({...f.abort,fence:99})],['revision',()=>({...f.abort,expectedRevision:99})],
    ['admission',()=>{const x=read(factsFile);x.authority.release_admissions[f.release.release_id].manifest_digest='0'.repeat(64);f.write(f.tx,'isolated-authority-facts.json',x);return f.abort;}],
    ['fingerprint',()=>{const x=read(factsFile);x.facts.fingerprint='0'.repeat(64);f.write(f.tx,'isolated-authority-facts.json',x);return f.abort;}],
    ['foreign',()=>{fs.writeFileSync(target,'FOREIGN_BYTES');return f.abort;}],['backup',()=>{fs.writeFileSync(backup,'FOREIGN_BACKUP');return f.abort;}],
    ['UNKNOWN',()=>{fs.unlinkSync(target);return f.abort;}],['Native receipt',()=>{const r=read(stageFile);r.actual.artifacts[0].sha256='0'.repeat(64);f.write(path.dirname(stageFile),path.basename(stageFile),r);const j=read(journalFile);j.stages.native.sha256=hash(stageFile);f.write(f.tx,'journal.json',j);return f.abort;}]];
  for(const [name,mutate]of variants){const saved=[factsFile,backup,target,journalFile,stageFile].map(p=>[p,fs.readFileSync(p)]);try{
    await assert.rejects(executeKrm(mutate()),undefined,name);assert.deepEqual(f.lifecycle,[]);assert.equal(fs.existsSync(at(f.tx,'abort/intent.json')),false);
  }finally{for(const[p,b]of saved)fs.writeFileSync(p,b);}}
  const binding=at(f.tx,'bundle/producer-contract.json'),old=fs.readFileSync(binding);try{fs.appendFileSync(binding,' ');await assert.rejects(executeKrm(f.abort),/HASH/);}finally{fs.writeFileSync(binding,old);}
  assert.deepEqual(f.lifecycle,[]);assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);
});

test('current reverse group 3: actual normal CLI dispatch forwards owned pins and interrupted abort retains STOP_RECOVER',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const auth=await import('../krm-v2-authority.mjs');const core=await import('../krm-executor-contract.mjs');const vm=await import('node:vm');
  const f=await reverseFixture(t),source=fs.readFileSync(at(toolingRoot,'ops/ro-stack/krm-release-executor.mjs'),'utf8');
  const body=source.slice(source.indexOf('async function main(validationProfile)'),source.indexOf('if(process.argv[1] && path.resolve(process.argv[1])==='));let observed;
  const argv=['node','executor','--action','v2-abort','--execute','true','--production-root',f.root,'--transaction',f.release.release_id,'--owner',f.release.owner_task_id,'--release',f.releaseFile,'--release-sha256',hash(f.releaseFile),'--revision',String(f.abort.expectedRevision),'--lease-id',f.abort.leaseId,'--fence',String(f.abort.fence),'--proof','EXACT_OFFLINE_PROOF','--proof-sha256','7'.repeat(64)];
  const box={process:{argv},path,check:core.check,exists:fs.existsSync,at,transactionPath:core.transactionPath,assertRoot:(r)=>core.assertRoot(r,true),loadRelease:auth.loadRelease,
    canonicalLiveAuthority:d=>auth.validateToolingAuthority(d,f.authority,f.facts),executeKrm:async args=>{observed=args;return {result:'TRANSPORT_CAPTURE_ONLY'};}};
  vm.createContext(box);await vm.runInContext(body+'; main({phaseSync:(_name,fn)=>fn()})',box);
  assert.equal(observed.action,'abort');assert.equal(observed.testMode,false);assert.equal(observed.expectedRevision,f.abort.expectedRevision);assert.equal(observed.leaseId,f.abort.leaseId);assert.equal(observed.fence,f.abort.fence);assert.equal(observed.proofFile,'EXACT_OFFLINE_PROOF');assert.equal(observed.proofSha256,'7'.repeat(64));
  f.abortStartFail=true;await assert.rejects(executeKrm(f.abort),/ISOLATED_ABORT_START_INTERRUPTION/);
  const intent=at(f.tx,'abort/intent.json'),failure=at(f.tx,'abort/failure.json'),before=[hash(intent),hash(failure)];
  assert.equal(read(failure).result,'STOP_RECOVER');assert.equal(read(failure).second_attempt,false);assert.equal(read(intent).max_attempts,1);
  assert.equal(fs.existsSync(at(f.tx,'abort/receipt.json')),false);assert.equal(read(at(f.tx,'journal.json')).status,'READY');
  await assert.rejects(executeKrm(f.abort),/ATTEMPT_ALREADY_USED/);assert.deepEqual([hash(intent),hash(failure)],before);assert.equal(f.lifecycle.filter(x=>x==='stop').length,1);
});

test('private delta reverse 1: actual pinned private ADD is removed by owned Restore-All and foreign bytes refuse before intent',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const {inspectAbortState}=await import('../krm-abort.mjs');
  const f=await reverseFixture(t,{privateDelta:true}),p='public/ro/client/cards/private-delta-fixture.png',target=at(f.root,p),bytes=fs.readFileSync(target);
  const c=inspectAbortState(f.abort),added=c.restorePayload.find(r=>r.path===p),baseline=c.restorePayload.filter(r=>r.path!==p&&r.sha256!==null).map(r=>[r.path,r.sha256]);
  assert.equal(added.sha256,null);assert.equal(added.backup_path,null);assert.equal(added.current_sha256,hash(target));
  assert.equal(f.opened.bundle.asset_delta.added.length,1);assert.equal(f.opened.bundle.asset_delta.added[0].path,p);
  assert.equal(f.release.changes.find(r=>r.path===p).operation,'ADD');assert.equal(f.release.changes.find(r=>r.path===p).before_sha256,null);
  const forward=read(at(f.tx,'payload/assets/deploy-receipt.json'));assert.equal(forward.result,'COMPLETE');assert.equal(forward.files[0].path,p);assert.equal(forward.files[0].backup_path,null);
  fs.writeFileSync(target,'FOREIGN_PRIVATE_BYTES');try{await assert.rejects(executeKrm(f.abort),/KRM_ABORT_UNKNOWN_OR_FOREIGN/);
    assert.deepEqual(f.lifecycle,[]);assert.equal(fs.existsSync(at(f.tx,'abort/intent.json')),false);
  }finally{fs.writeFileSync(target,bytes);}
  const result=await executeKrm(f.abort);assert.equal(result.result,'ABORTED');assert.equal(fs.existsSync(target),false);
  for(const [relative,h]of baseline)assert.equal(hash(at(f.root,relative)),h);
  const intent=read(at(f.tx,'abort/intent.json')),reverse=read(at(f.tx,'abort/payload/deploy-receipt.json'));
  assert.equal(intent.max_attempts,1);assert.equal(reverse.result,'RESTORED');assert.equal(reverse.files.find(r=>r.path===p).sha256,null);
  assert.equal(read(at(f.tx,'journal.json')).status,'ABORTED');assert.equal(fs.existsSync(at(f.tx,'final-receipt.json')),false);
});

test('private delta reverse 2: actual normal forward bound private DELETE and reverse PRESENT restore refuse malformed bindings',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const {inspectAbortState}=await import('../krm-abort.mjs');const {krmRetirementRows}=await import('../krm-rollover-admission.mjs');
  const f=await reverseFixture(t,{privateDelta:true,retirement:true}),p='public/ro/client/ui/original/login/t_login.jpg',target=at(f.root,p),c=inspectAbortState(f.abort),row=c.restorePayload.find(r=>r.path===p);
  assert.equal(fs.existsSync(target),false);assert.equal(row.postimage_sha256,null);assert.notEqual(row.sha256,null);
  const forward=read(at(f.tx,'payload/web/deploy-receipt.json')).files.find(r=>r.path===p);assert.equal(forward.sha256,null);assert.equal(forward.preimage_sha256,row.sha256);assert.equal(hash(at(f.root,forward.backup_path)),row.sha256);
  const m=f.opened.manifest,previous=[{path:p,sha256:row.sha256,source_class:'PRIVATE_ASSET_RELEASE'}];
  for(const change of [{...m.removed_files[0],before_sha256:'0'.repeat(64)},{...m.removed_files[0],path:'public/ro/unadmitted.jpg'},{...m.removed_files[0],after_sha256:'1'.repeat(64)}])assert.throws(()=>krmRetirementRows({...m,removed_files:[change]},previous));
  for(const mutate of [x=>x.removed_files.push({...x.removed_files[0]}),x=>x.removed_files[0].path='../t_login.jpg',x=>x.removed_files[0].path='public/ro/unadmitted.jpg',x=>x.removed_files[0].before_sha256=null]){
    const x=structuredClone(m);mutate(x);x.manifest_digest=manifestDigest(x);assert.throws(()=>validateHeader(x,undefined,f.contract));}
  const backup=at(f.root,row.backup_path),saved=fs.readFileSync(backup);try{fs.writeFileSync(backup,'FOREIGN_RETIREMENT_BACKUP');await assert.rejects(executeKrm(f.abort),/ROLLBACK/);assert.equal(fs.existsSync(at(f.tx,'abort/intent.json')),false);}finally{fs.writeFileSync(backup,saved);}
  try{fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,'FOREIGN_RETIRED_PATH');await assert.rejects(executeKrm(f.abort),/KRM_ABORT_UNKNOWN_OR_FOREIGN/);assert.equal(fs.existsSync(at(f.tx,'abort/intent.json')),false);}finally{fs.unlinkSync(target);}
  assert.deepEqual(f.lifecycle,[]);const result=await executeKrm(f.abort);assert.equal(result.result,'ABORTED');assert.equal(hash(target),row.sha256);
  assert.equal(fs.existsSync(at(f.root,'public/ro/client/cards/private-delta-fixture.png')),false);assert.equal(read(at(f.tx,'abort/payload/deploy-receipt.json')).result,'RESTORED');
  assert.equal(read(at(f.tx,'abort/intent.json')).max_attempts,1);assert.equal(read(at(f.tx,'journal.json')).status,'ABORTED');assert.equal(fs.existsSync(at(f.tx,'final-receipt.json')),false);
});

function reseal(f,body){
  const sealed=sealReleaseData(body);
  f.put(f.base,'release.json',sealed);
  f.inputs.releaseSha256=hash(f.inputs.releaseFile);
  f.contract.binding.release_manifest_digest=sealed.digest;
  f.put(f.base,'contract.json',f.contract);
  f.inputs.contractSha256=hash(f.inputs.contractFile);
  return sealed;
}
for(const [name,key] of [['manifest','assets.manifest_sha256'],['package','assets.package_sha256']])test('cheap readiness rejects private '+name+' SHA text before scan or copy',async t=>{
  const f=fixture(t),field=name+'_sha256',expected=f.release.private_assets[field];
  const actual=expected.toLowerCase()===expected?expected.toUpperCase():expected.toLowerCase();
  const sealed=reseal(f,{...f.release,private_assets:{...f.release.private_assets,[field]:actual}});
  assert.throws(()=>f.bind(),error=>{
    assert.equal(error.field,key);assert.equal(error.expected,expected);assert.equal(error.actual,actual);
    assert.match(error.message,/KRM_SEAL_BINDING_PRIVATE_TUPLE/);return true;
  });
  assert.equal(sealed.private_assets[field],actual);assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(f.output),false);
});
test('cheap readiness rejects inventory count before scan or copy',async t=>{
  const f=fixture(t),body=structuredClone(f.release),removed=body.inventory.pop();
  body.changes=body.changes.filter(row=>row.path!==removed.path);
  const sealed=reseal(f,body);
  assert.throws(()=>f.bind(),error=>{
    assert.equal(error.field,'inventory.length');assert.equal(error.actual,sealed.inventory.length);assert.equal(error.expected,error.actual+1);return true;
  });
  assert.deepEqual(f.calls,[]);assert.equal(fs.existsSync(f.output),false);
});
