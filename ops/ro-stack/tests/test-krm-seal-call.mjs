import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import * as identity from '../krm-release-identity.mjs';
const {KRM,krmDigest,loadKrmSealBinding,assertKrmSealBinding}=identity;
import {sealKrmBundle} from '../krm-release-bundle.mjs';
import {precheckKrmRelease,KRM_PRODUCTION} from '../krm-release-precheck.mjs';
import {effectivePredecessorInventoryHash} from '../krm-rollover-admission.mjs';
import {RELEASE_SCHEMA,EXECUTOR_SCHEMA,sealReleaseData} from '../krm-release-data.mjs';
import {STATE,at,hash,read,reference} from '../krm-executor-contract.mjs';
import {manifestDigest} from '../web-complete-manifest.mjs';
const toolingRoot=fileURLToPath(new URL('../../..',import.meta.url));
assert.equal(path.resolve(process.cwd()).toLowerCase(),path.resolve(toolingRoot).toLowerCase());
const nativeSource='C:/Users/Administrator/source/ghost-island-rathena';
const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,windowsHide:true,maxBuffer:4*2**20});assert.equal(r.status,0,r.stderr.toString());return r.stdout;};
function clean(base){const p=path.resolve(base);assert.equal(path.dirname(p).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase());assert.match(path.basename(p),/^krm-seal-binding-/);fs.rmSync(p,{recursive:true});}
function measure(base){const pending=[base];let files=0,bytes=0;while(pending.length){for(const entry of fs.readdirSync(pending.pop(),{withFileTypes:true})){const p=path.join(entry.parentPath,entry.name);if(entry.isDirectory())pending.push(p);else{files++;bytes+=fs.statSync(p).size;}}}assert.ok(bytes<=2*2**20);return {files,logicalBytes:bytes};}
// Reuse the accepted tiny seal-binding fixture recipe; no runtime or binary copy.
function fixture(t){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-seal-binding-')));console.log(JSON.stringify({B2_FIXTURE_CREATED:base}));t.after(()=>{const observed=measure(base);clean(base);assert.equal(fs.existsSync(base),false);console.log(JSON.stringify({B2_FIXTURE_CLEANED:base,...observed}));});
  const root=path.join(base,'runtime'),candidate=path.join(base,'web'),native=path.join(base,'native'),output=path.join(base,'sealed');
  for(const p of [root,candidate,native])fs.mkdirSync(p);
  const put=(r,p,v)=>{const f=at(r,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,typeof v==='object'&&!Buffer.isBuffer(v)?JSON.stringify(v,null,2)+'\n':v);return f;};
  const contract=structuredClone(KRM),owner='G108 isolated producer',prior='ISOLATED_FINALIZED',sha='a'.repeat(40),asset='e'.repeat(40);
  contract.owner=owner;contract.workline='G108_OFFLINE';delete contract.rollover.hub_package;
  contract.web={...contract.web,accepted_source_sha:sha,release_ref:'refs/heads/isolated-web'};
  contract.assets={...contract.assets,git_sha:asset,manifest_sha256:'d'.repeat(64),package_sha256:'f'.repeat(64)};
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
  const tx='.local/ro-stack/krm-transactions/'+prior,old={release:{web_sha:'b'.repeat(40),native_sha:'c'.repeat(40),asset_sha:asset},native:oldNative,sql:contract.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256})),files:rows,config,config_identity_sha256:krmDigest(JSON.stringify(config))};
  put(root,tx+'/bundle/bundle.json',old);put(root,tx+'/journal.json',{status:'FINALIZED',owner_task_id:KRM.owner});
  for(const n of ['final-receipt','closed','lease-released'])put(root,tx+'/'+n+'.json',{transaction_id:prior,evidence:'ISOLATED_ONLY',kind:n});
  const receiptHash=hash(at(root,tx+'/final-receipt.json'));
  const state={current_deploy_id:prior,fencing_generation:17,current_native_git_sha:old.release.native_sha,current_asset_git_sha:asset,last_deploy_receipt_sha256:receiptHash,production_drift:'CLOSED',accepted_capabilities:[]};put(root,STATE,state);
  const predecessor={transaction_id:prior,bundle_sha256:hash(at(root,tx+'/bundle/bundle.json')),journal:reference(root,at(root,tx+'/journal.json')),lease:null,pending:null,state:reference(root,at(root,STATE)),history:[reference(root,at(root,tx+'/bundle/bundle.json'))],terminal:Object.fromEntries(['final_receipt','closed','lease_released'].map((k,i)=>[k,reference(root,at(root,tx+'/'+['final-receipt','closed','lease-released'][i]+'.json'))]))};
  contract.rollover.predecessor={transaction_id:prior,bundle_sha256:predecessor.bundle_sha256,journal_sha256:predecessor.journal.sha256,journal_revision:3,release:old.release,terminal:'FINALIZED',final_receipt_sha256:receiptHash,web_overlays:[]};
  const manifest={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:'ISOLATED_SOURCE',candidate_root:candidate,production_root:root,web_git_sha:sha,candidate_commit:sha,candidate_native_commit:ns,asset_git_sha:asset,canonical_repository:contract.web.repository,canonical_branch:'isolated-web',asset_release:contract.assets.release_tag,asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256,generated_at:'ISOLATED_ONLY',file_count:rows.length,total_payload_bytes:rows.reduce((n,r)=>n+r.size,0),removed_files:[],files:rows};manifest.manifest_digest=manifestDigest(manifest);
  const manifestPath=put(base,'manifest.json',manifest),buildReceipt=put(base,'build.json',build);
  const inventory=[...rows.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),...oldNative.map(r=>({path:r.path,sha256:hash(at(native,r.path.slice('.local/ro-stack/rathena/'.length))),size:fs.statSync(at(native,r.path.slice('.local/ro-stack/rathena/'.length))).size,source_class:'NATIVE_BINARY'}))];
  const pred={product:{deploy_id:prior,fence:17,receipt_sha256:receiptHash,inventory_sha256:effectivePredecessorInventoryHash(rows),native_sha:old.release.native_sha,asset_sha:asset},transaction:{transaction_id:prior,fence:17,revision:3,status:'FINALIZED',receipt_sha256:receiptHash}};
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:'ISOLATED_SOURCE',owner_task_id:owner,kind:'NATIVE_SUCCESSOR',executor:{schema_version:EXECUTOR_SCHEMA,sha256:'1'.repeat(64),adapter:'canonical-krm-native'},sources:Object.fromEntries(['web','native','assets'].map(k=>[k,{repository:k==='assets'?'https://github.com/'+contract.assets.repository+'.git':contract[k].repository,ref:contract[k].release_ref,sha:k==='assets'?asset:contract[k].accepted_source_sha}])),predecessor:pred,inventory,changes:inventory.map(r=>({path:r.path,operation:'REPLACE',before_sha256:'2'.repeat(64),after_sha256:r.sha256})),private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,required_paths:[]},database:{policy:'RETAIN',schema_before:'3'.repeat(64),schema_after:'3'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
  const releaseFile=put(base,'release.json',release);contract.binding={manifest_sha256:hash(manifestPath),native_build_sha256:hash(buildReceipt),predecessor:pred,release_manifest_digest:release.digest};
  const contractFile=put(base,'contract.json',contract),inputs={contractFile,contractSha256:hash(contractFile),releaseFile,releaseSha256:hash(releaseFile),manifestPath,manifestSha256:hash(manifestPath),buildReceipt,buildSha256:hash(buildReceipt),owner};
  const calls=[];const fake=(name,value)=>()=>{calls.push(name);return value;};
  const testAdapters={web:fake('web',{PRESTAGE_COMPLETE:true}),baseline:fake('baseline',{state,stateHash:hash(at(root,STATE)),bundle:old,predecessor,effective_inventory_sha256:effectivePredecessorInventoryHash(rows)}),nativeSource:fake('nativeSource',{}),build:fake('build',build),tooling:fake('tooling',{git_sha:'4'.repeat(40),ref:contract.tooling_ref}),capabilities:fake('capabilities',{pass:true}),sql:fake('sql',{pass:true}),runtime:fake('runtime',{pass:true,counts:{login:1,char:1,map:1},dashboard_pid:1,database_pid:2,openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}})};
  const options={manifestPath,buildReceipt,nativeRoot:native,productionRoot:root,owner,output,rollover:true,testMode:true,testAdapters};
  return {base,root,output,contract,manifest,release,build,inputs,options,calls,put,bind:()=>loadKrmSealBinding(inputs)};
}


const traceContract=(f,fn)=>{const original=JSON.parse,text=fs.readFileSync(f.inputs.contractFile,'utf8');let parses=0;JSON.parse=function(value,...args){if(String(value)===text)parses++;return original(value,...args);};return Promise.resolve().then(fn).then(value=>({value,parses})).finally(()=>{JSON.parse=original;});};
test('B2 actual seal validates binding once within its caller',async t=>{
  const f=fixture(t),binding=f.bind();const traced=await traceContract(f,()=>sealKrmBundle({...f.options,binding}));
  assert.equal(traced.value.production_touched,false);assert.equal(traced.parses,1);
  assert.deepEqual(f.calls,['web','baseline','build','nativeSource','tooling','capabilities','sql','runtime']);
  console.log(JSON.stringify({B2_SEAL_BINDING_PARSES:traced.parses}));
});
test('B2 canonical cheap closure rejects before executor authority',async t=>{
  const f=fixture(t),binding=f.bind();
  await assert.rejects(sealKrmBundle({...f.options,productionRoot:KRM_PRODUCTION,binding,testMode:false,testAdapters:{}}),/KRM_NEW_SEAL_ACCEPTED_BASELINE_REQUIRED/);
  assert.equal(fs.existsSync(f.output),false);assert.deepEqual(f.calls,[]);
});
const scopeArgs=f=>({...f.options,binding:f.bind()});
test('B2 same call requires real identity and expires on success and failure',async t=>{
  const f=fixture(t),options=scopeArgs(f);let expired;
  assert.throws(()=>assertKrmSealBinding(options.binding,options,{}),/CALL_CONTEXT_REQUIRED/);
  await identity.withKrmSealCall(options,async call=>{expired=call;assert.equal(assertKrmSealBinding(options.binding,options,call),options.binding.contract);
    assert.equal(assertKrmSealBinding(options.binding,options,call),options.binding.contract);
    for(const changed of [{...options,productionRoot:f.base},{...options,nativeRoot:f.base}])assert.throws(()=>assertKrmSealBinding(options.binding,changed,call),/CALL_IDENTITY_CHANGED/);
    const other=f.bind();assert.throws(()=>assertKrmSealBinding(other,options,call),/CALL_IDENTITY_CHANGED/);
  });
  assert.throws(()=>assertKrmSealBinding(options.binding,options,expired),/CALL_CONTEXT_REQUIRED/);
  await assert.rejects(identity.withKrmSealCall(options,async call=>{expired=call;assertKrmSealBinding(options.binding,options,call);throw Error('EXPECTED_SCOPE_FAILURE');}),/EXPECTED_SCOPE_FAILURE/);
  assert.throws(()=>assertKrmSealBinding(options.binding,options,expired),/CALL_CONTEXT_REQUIRED/);
  assert.equal(fs.existsSync(f.output),false);
});
for(const field of ['contractFile','releaseFile','manifestPath','buildReceipt'])test('B2 same call rejects changed '+field,async t=>{
  const f=fixture(t),options=scopeArgs(f);
  await identity.withKrmSealCall(options,async call=>{assertKrmSealBinding(options.binding,options,call);fs.appendFileSync(f.inputs[field],' ');
    assert.throws(()=>assertKrmSealBinding(options.binding,options,call),/HASH_CHANGED/);});assert.equal(fs.existsSync(f.output),false);
});
test('B2 validator bytes invalidate reuse and a new call validates again',async t=>{
  const f=fixture(t),options=scopeArgs(f),own=fileURLToPath(new URL('../krm-release-identity.mjs',import.meta.url)),original=fs.readFileSync;let changed=false;
  fs.readFileSync=function(p,...args){const b=original.call(fs,p,...args);const actual=p instanceof URL?fileURLToPath(p):String(p);return changed&&path.resolve(actual)===path.resolve(own)?Buffer.concat([Buffer.from(b),Buffer.from(' ') ]):b;};
  try{const traced=await traceContract(f,async()=>{await identity.withKrmSealCall(options,async call=>{assertKrmSealBinding(options.binding,options,call);assertKrmSealBinding(options.binding,options,call);changed=true;assertKrmSealBinding(options.binding,options,call);});
    await identity.withKrmSealCall(options,async call=>assertKrmSealBinding(options.binding,options,call));});assert.equal(traced.parses,3);}
  finally{fs.readFileSync=original;}assert.equal(fs.existsSync(f.output),false);
});
test('B2 repeated precheck keeps Web baseline SQL runtime and state gates fresh',async t=>{
  const f=fixture(t),options=scopeArgs(f);
  const traced=await traceContract(f,async()=>identity.withKrmSealCall(options,async call=>{
    assert.equal((await precheckKrmRelease({...options,callContext:call})).eligible,true);
    const runtime=options.testAdapters.runtime;options.testAdapters.runtime=()=>({...runtime(),pass:false});
    const second=await precheckKrmRelease({...options,callContext:call});assert.equal(second.eligible,false);assert.ok(second.errors.includes('KRM_ROLLOVER_GATE:runtimeHealthy'));
  }));assert.equal(traced.parses,1);
  for(const name of ['web','baseline','sql','runtime'])assert.equal(f.calls.filter(x=>x===name).length,2);
  assert.equal(fs.existsSync(f.output),false);
});
test('B2 state drift during precheck still stops construction',async t=>{
  const f=fixture(t),binding=f.bind(),runtime=f.options.testAdapters.runtime;
  f.options.testAdapters.runtime=()=>{const value=runtime();fs.appendFileSync(at(f.root,STATE),' ');return value;};
  await assert.rejects(sealKrmBundle({...f.options,binding}),/KRM_PRECHECK_BASELINE_CHANGED/);assert.equal(fs.existsSync(f.output),false);
});
