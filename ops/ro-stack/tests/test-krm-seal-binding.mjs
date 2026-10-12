import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {KRM,krmDigest,loadKrmSealBinding,assertKrmTuple,krmServiceHistorySpec,krmSqlSourceSha} from '../krm-release-identity.mjs';
import {sealKrmBundle,verifyBundle,verifyKrmSqlSuperset} from '../krm-release-bundle.mjs';
import {precheckKrmRelease,measureKrmReleasePhase,assertKrmToolingDependencies,KRM_PRECHECK_TOOLING_DEPENDENCIES} from '../krm-release-precheck.mjs';
import {inspectKrmNativeBuild} from '../krm-successor-contract.mjs';
import {effectivePredecessorInventoryHash} from '../krm-rollover-admission.mjs';
import {RELEASE_SCHEMA,EXECUTOR_SCHEMA,sealReleaseData,dataHash} from '../krm-release-data.mjs';
import {STATE,at,hash,read,reference} from '../krm-executor-contract.mjs';
import {manifestDigest,validateHeader,validateFiles} from '../web-complete-manifest.mjs';
import {assetReleaseErrors} from '../private-asset-release-gate.mjs';
import {readKrmAssetManifest} from '../krm-private-asset-gate.mjs';
import {validateManifest} from '../../../scripts/materialize-web-runtime-assets.mjs';
import {fixture as legacyFixture} from './krm-executor-fixture.mjs';
import {readWebSqlState} from '../krm-web-only-executor.mjs';
import {inspectPostapplySql} from '../krm-g95-postapply-closure.mjs';
import {verifyAbortSqlState} from '../krm-abort.mjs';
import {classify,krmSqlSchemas} from '../krm-authority-adapter.mjs';
import {WEB_COLUMN_PATH,WEB_COLUMN_HASH,webColumnSpec} from '../krm-web-column.mjs';
import {SKILL516,skill516Patch,liveSkill516,skill516Rows,verifySkill516Source} from '../krm-skill516-config.mjs';

const toolingRoot=fileURLToPath(new URL('../../..',import.meta.url));
assert.equal(path.resolve(process.cwd()).toLowerCase(),path.resolve(toolingRoot).toLowerCase(),'WRONG_WORKSPACE_NO_FIXTURE_WRITES');
const nativeSource='C:/Users/Administrator/source/ghost-island-rathena';
test('skill516 exact Git source and one-key bytes reject unrelated or malformed changes',()=>{
  assert.equal(verifySkill516Source(),true);
  const before=Buffer.from("\ufeff@{\r\n  PersistentAgentSkillAllowlist = @(5)\r\n  Other = 'retained'\r\n}\r\n"),after=skill516Patch(before);
  const old={test_mode:true,config:[{path:SKILL516.source.path,source:'config/stack.config.psd1',
    sha256:krmDigest(before),preimage_sha256:krmDigest(before)}]};old.config_identity_sha256=krmDigest(JSON.stringify(old.config));
  const contract={owner:'isolated516',rollover:{native_mode:'APPLY',predecessor:{terminal:'FINALIZED',transaction_id:'fixture516',web_overlays:[]},
    config:{path:SKILL516.source.path,mode:'ADOPT',sha256:krmDigest(after),preimage_sha256:krmDigest(after)},
    source_config_amendment:{...structuredClone(SKILL516),owner_task_id:'isolated516',before_sha256:krmDigest(before),sha256:krmDigest(after)}}};
  assert.equal(skill516Rows(contract,old,before,after).config[0].sha256,krmDigest(after));
  for(const mutate of [c=>c.owner='foreign',c=>c.rollover.source_config_amendment.source.git_sha='0'.repeat(40),
    c=>c.rollover.source_config_amendment.source.ref='refs/heads/wrong',c=>c.rollover.source_config_amendment.key='Other',
    c=>c.rollover.source_config_amendment.sha256='0'.repeat(64),c=>c.rollover.config.mode='APPLY']){
    const c=structuredClone(contract);mutate(c);assert.throws(()=>skill516Rows(c,old,before,after),/KRM_SKILL516_/);}
  for(const bad of [Buffer.concat([after,Buffer.from('extra')]),Buffer.from(after.toString().replace('retained','changed'))]){
    const c=structuredClone(contract);c.rollover.config.sha256=c.rollover.config.preimage_sha256=c.rollover.source_config_amendment.sha256=krmDigest(bad);
    assert.throws(()=>skill516Rows(c,old,before,bad),/KRM_SKILL516_BYTES_CHANGED/);}
  for(const text of ['@{ Other = @(5) }','PersistentAgentSkillAllowlist = @(6)',
    'PersistentAgentSkillAllowlist = @(5)\nPersistentAgentSkillAllowlist = @(5)'])assert.throws(()=>skill516Patch(Buffer.from(text)),/KRM_SKILL516_/);
  assert.throws(()=>skill516Rows(contract,{...old,test_mode:false},before,after),/KRM_SKILL516_EXACT_BATCH/);
});
test('skill516 true finite seal reader apply resume and rollback preimages preserve approved config',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const {configPreimages}=await import('../krm-executor-contract.mjs');
  const base=await consumerFixture(t,{skillBase:true,forward:true,evidenceClosure:'ACCEPTED_BASELINE_V1'}),adapterFactory=forwardAdapter(base);
  await executeKrm({...base.apply,action:'rollover',adapterFactory,afterDurable:async(point,ctx)=>{
    if(point==='rollover:bundle')base.write(ctx.txRoot,'isolated-authority-facts.json',forwardFacts(base.release));}});
  const tx=at(base.root,'.local/ro-stack/krm-transactions/'+base.release.release_id),j=read(at(tx,'journal.json')),
    acceptance={schema_version:'krm-acceptance-v1',transaction_id:base.release.release_id,lease_id:j.lease.lease_id,
      bundle_sha256:base.sealed.sha256,release:base.opened.bundle.release,gates:{}};
  for(const key of ['functional','browser','user_visual'])acceptance.gates[key]={pass:true,
    evidence:reference(tx,base.write(tx,'isolated-'+key+'.json',{pass:true,transaction_id:base.release.release_id,
      release:base.opened.bundle.release,evidence_domain:'ISOLATED_FIXTURE_NOT_LIVE'}))};
  const approval={acceptanceFile:base.write(tx,'skill-base-acceptance.json',acceptance)};approval.acceptanceSha256=hash(approval.acceptanceFile);
  await executeKrm({...base.apply,action:'health',adapterFactory});await executeKrm({...base.apply,action:'finalize',adapterFactory,...approval});
  const prior={...base,bundle:base.opened.bundle,bundleRoot:base.opened.bundleRoot,opts:{...base.apply,adapterFactory}},
    beforeHash=hash(at(tx,'bundle/bundle.json')),sealedConfig=hash(at(tx,'bundle/config/stack.config.psd1')),
    f=await consumerFixture(t,{prior,evidenceClosure:'ACCEPTED_BASELINE_V1'}),b=f.opened.bundle;
  const effective=b.config[0].sha256.toUpperCase();assert.equal(b.config_mode,'ADOPT');assert.equal(effective,hash(at(f.root,SKILL516.source.path)));
  assert.equal(configPreimages(b)[0].preimage_sha256.toUpperCase(),effective);assert.equal(b.rollback.config_preimages[0].sha256.toUpperCase(),effective);
  assert.equal(hash(at(tx,'bundle/bundle.json')),beforeHash);assert.equal(hash(at(tx,'bundle/config/stack.config.psd1')),sealedConfig);
  const nextAdapter=forwardAdapter(f),args={...f.apply,adapterFactory:nextAdapter};let cut=true;
  await assert.rejects(executeKrm({...args,action:'rollover',afterDurable:async(point,ctx)=>{
    if(point==='rollover:bundle')f.write(ctx.txRoot,'isolated-authority-facts.json',forwardFacts(f.release));
    if(point==='stage:config'&&cut){cut=false;throw Error('ISOLATED_CONFIG_CUT');}}}),/ISOLATED_CONFIG_CUT/);
  await executeKrm({...args,action:'resume'});const counts=structuredClone(f.calls);await executeKrm({...args,action:'resume'});assert.deepEqual(f.calls,counts);
  assert.equal(hash(at(f.root,SKILL516.source.path)),effective);
  const nextTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.release.release_id),journal=read(at(nextTx,'journal.json')),
    rollback=read(at(f.root,journal.rollback.path)),row=rollback.config_preimages[0];
  assert.equal(row.sha256.toUpperCase(),effective);if(row.backup_path)assert.equal(hash(at(f.root,row.backup_path)),effective);
  console.log('G124_SKILL516_FINITE_CONFIG '+JSON.stringify({objects:b.archive_plan.objects,references:b.archive_plan.references,
    seal_reader:'PASS',apply_resume:'PASS',rollback_effective_config:'PASS',old_seal_unchanged:true,production_touched:false}));
});
const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,windowsHide:true,maxBuffer:4*2**20});assert.equal(r.status,0,r.stderr.toString());return r.stdout;};
function clean(base){const p=path.resolve(base);assert.equal(path.dirname(p).toLowerCase(),fs.realpathSync.native(os.tmpdir()).toLowerCase());assert.match(path.basename(p),/^krm-(?:seal-binding|executor)-/);fs.rmSync(p,{recursive:true});}
function fixture(t){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-seal-binding-')));t.after(()=>clean(base));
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

// Metadata-only producer binding; no server or migration executes in this fixture.
test('HUNT Native APPLY producer binds a distinct FAILED_CLOSED control without promoting it',t=>{
  const f=fixture(t);
  const rewrite=()=>{
    const release=sealReleaseData(f.release);f.put(f.base,'release.json',release);
    f.inputs.releaseSha256=hash(f.inputs.releaseFile);
    f.contract.binding.predecessor=release.predecessor;f.contract.binding.release_manifest_digest=release.digest;
    f.put(f.base,'contract.json',f.contract);f.inputs.contractSha256=hash(f.inputs.contractFile);
  };
  f.release.predecessor.transaction={transaction_id:'FAILED_CONTROL',fence:18,revision:4,
    status:'FAILED_CLOSED',receipt_sha256:'8'.repeat(64)};
  Object.assign(f.contract.rollover.config,{mode:'APPLY',changed_keys:['WebHuntSafetyEnabled'],value:true});
  rewrite();const b=f.bind();
  assert.equal(b.release.predecessor.product.deploy_id,'ISOLATED_FINALIZED');
  assert.equal(b.release.predecessor.transaction.transaction_id,'FAILED_CONTROL');
  const original=structuredClone({control:f.release.predecessor.transaction,rollover:f.contract.rollover});
  for(const mutate of [
    ()=>f.contract.rollover.native_mode='ADOPT',
    ()=>f.contract.rollover.config.changed_keys=['Other'],
    ()=>f.contract.rollover.config.value=false,
    ()=>f.contract.rollover.config.mode='ADOPT',
    ()=>f.release.predecessor.transaction.fence=17,
    ()=>f.release.predecessor.transaction.transaction_id='ISOLATED_FINALIZED'
  ]){
    f.release.predecessor.transaction=structuredClone(original.control);
    f.contract.rollover=structuredClone(original.rollover);mutate();rewrite();
    assert.throws(()=>f.bind(),/KRM_SEAL_BINDING_PREDECESSOR/);
  }
});
test('precheck selects unchanged complete Web adoption and changed bytes retain APPLY',async t=>{
  const f=fixture(t),baseline=f.options.testAdapters.baseline();
  baseline.effective_web={files:f.manifest.files,config:baseline.bundle.config,
    release:{web_sha:f.contract.web.accepted_source_sha},chain:null};
  const check=()=>precheckKrmRelease({...f.options,binding:f.bind()});
  const same=await check();assert.equal(same.eligible,true);assert.deepEqual(same.web_adoption,{pass:true,mode:'ADOPT',replay:false});
  const row=f.manifest.files.find(r=>r.path!==f.contract.rollover.config.launcher_path),saved=row.sha256;
  baseline.effective_web={...baseline.effective_web,files:baseline.effective_web.files.map(r=>({...r}))};
  baseline.effective_web.files.find(r=>r.path===row.path).sha256='F'.repeat(64);
  const changed=await check();assert.equal(changed.eligible,true);assert.equal(changed.web_adoption,undefined);
  baseline.effective_web.files.find(r=>r.path===row.path).sha256=saved;
  baseline.effective_web.chain={};assert.equal((await check()).web_adoption,undefined);
});

function serviceIndexBinding(f,change=()=>{}){
  const sha='bfd4c1a161617e0f55f099e354928cd945bfd74a';
  f.contract.native.accepted_source_sha=sha;f.contract.native_build.source_sha=sha;
  f.build.native_git_sha=sha;f.manifest.candidate_native_commit=sha;f.release.sources.native.sha=sha;
  f.contract.sql.push({path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',
    git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()});
  change(f.contract);
  f.manifest.manifest_digest=manifestDigest(f.manifest);
  f.put(f.base,'manifest.json',f.manifest);f.put(f.base,'build.json',f.build);
  f.inputs.manifestSha256=hash(f.inputs.manifestPath);f.inputs.buildSha256=hash(f.inputs.buildReceipt);
  const release=sealReleaseData(f.release);f.put(f.base,'release.json',release);f.inputs.releaseSha256=hash(f.inputs.releaseFile);
  Object.assign(f.contract.binding,{manifest_sha256:f.inputs.manifestSha256,native_build_sha256:f.inputs.buildSha256,release_manifest_digest:release.digest});
  f.put(f.base,'contract.json',f.contract);f.inputs.contractSha256=hash(f.inputs.contractFile);return f;
}
function sqlSchemaRows(spec){
  const table=spec.table,resolve=x=>typeof x==='object'&&x? 'utf8mb4_unicode_ci':x;
  const rows=[{kind:'charset',charset:'utf8mb4',default_collation:'utf8mb4_unicode_ci'},
    {kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE',collation:resolve(spec.collation)||'utf8mb4_unicode_ci'}];
  for(const base of ['persistent_agent_command','persistent_agent_live_inventory'])if(base!==table)
    rows.push({kind:'table',table:base,engine:'InnoDB',table_type:'BASE TABLE',collation:'utf8mb4_unicode_ci'});
  const columns=[...spec.columns,...(spec.added_column?[spec.added_column]:[])];
  rows.push(...columns.map((c,i)=>({...c,collation:resolve(c.collation),kind:'column',table,ordinal:i+1})));
  rows.push(...[{name:'PRIMARY',non_unique:0,columns:spec.primary},...(spec.indexes||[]),
    ...(spec.added_index?[spec.added_index]:[])].flatMap(x=>x.columns.map((column,i)=>
      ({kind:'index',table,name:x.name,non_unique:x.non_unique,seq:i+1,column,sub_part:null,index_type:'BTREE'}))));
  rows.push(...(spec.checks||[]).map((c,i)=>({kind:'check',table,name:c.name||'check_'+i,clause:c.clause})));
  if(spec.alter)rows.push({...spec.alter.column,kind:'column',table:spec.alter.table,ordinal:1});
  return rows;
}
const classifiedSql=contract=>krmSqlSchemas(contract).map((s,i)=>{
  const r=classify(i,sqlSchemaRows(s),contract);assert.equal(r.state,'AFTER',JSON.stringify({index:i,reasons:r.evidence.reasons,spec:s}));return r;
});
function currentWebSqlFixture(t){
  const f=serviceIndexBinding(fixture(t),c=>c.sql.push({path:WEB_COLUMN_PATH,git_blob_sha256:WEB_COLUMN_HASH,
    source_authority:'WEB',source_sha:c.web.accepted_source_sha,schema_contract:webColumnSpec()}));
  const binding=f.bind(),dir=at(f.root,'.local/ro-stack/krm-transactions/sql-bound/bundle');
  fs.mkdirSync(dir,{recursive:true});
  for(const [key,name]of [['contractFile','producer-contract.json'],['releaseFile','producer-release.json'],
    ['manifestPath','manifest.json'],['buildReceipt','native-build.json']])fs.writeFileSync(at(dir,name),fs.readFileSync(f.inputs[key]));
  const bundle={owner_task_id:f.contract.owner,release:{web_sha:f.contract.web.accepted_source_sha,
    native_sha:f.contract.native.accepted_source_sha,asset_sha:f.contract.assets.git_sha},
    sql:f.contract.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256})),
    producer_binding:{contract:reference(dir,at(dir,'producer-contract.json')),release:reference(dir,at(dir,'producer-release.json'))},
    manifest:reference(dir,at(dir,'manifest.json')),native_build:reference(dir,at(dir,'native-build.json'))};
  const file=f.put(dir,'bundle.json',bundle),b={sql:bundle.sql,release:bundle.release,sql_contract:reference(f.root,file)};
  let calls=0,readback=classifiedSql(binding.contract);
  return {...f,b,binding,dir,get calls(){return calls;},get readback(){return readback;},set readback(v){readback=v;},
    c:{root:f.root,testMode:true,adapter:{sql:async()=>{calls++;return readback;}}}};
}
test('G106 SQL bound six migrations use restored seal and real classifier',async t=>{
  const f=currentWebSqlFixture(t),r=await readWebSqlState(f.c,f.b);
  assert.equal(r.length,6);assert.ok(r.every(x=>x.state==='AFTER'));assert.equal(f.calls,1);assert.equal(KRM.sql.length,4);
  assert.equal(verifyAbortSqlState({contract:f.binding.contract,currentV2:true,testMode:true,product:f.b},r,'SQL').length,6);
});
test('G106 postapply uses current six-schema sealed SQL contract through production reader',async t=>{
  const f=currentWebSqlFixture(t),c={...f.c,pins:{schema_version:'g106-web-recovery-v1'}};
  const r=await inspectPostapplySql(c,f.b);assert.equal(r.length,6);assert.equal(f.calls,1);
  f.readback.reverse();await assert.rejects(inspectPostapplySql(c,f.b),/G95_SQL_CLASSIFICATION_FAILED/);
  const before=f.calls;f.b.sql_contract.sha256='0'.repeat(64);await assert.rejects(inspectPostapplySql(c,f.b));assert.equal(f.calls,before);
});
test('G106 SQL legacy four migrations and isolated legacy hash exception remain valid',async()=>{
  const b={sql:KRM.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256}))},rows=classifiedSql(KRM);
  const r=await readWebSqlState({testMode:true,adapter:{sql:async()=>rows}},b);assert.equal(r.length,4);
  assert.equal(verifyAbortSqlState({product:b},r,'SQL').length,4);
  b.sql[0].sha256='0'.repeat(64);
  assert.equal(verifyAbortSqlState({testMode:true,product:b},r,'SQL').length,4);
  assert.throws(()=>verifyAbortSqlState({testMode:true,currentV2:true,product:b},r,'SQL'),/SQL/);
});
for(const [name,change]of [
  ['missing',r=>r.pop()],['extra',r=>r.push(r[0])],['reordered',r=>r.reverse()],
  ['wrong path',r=>r[0].evidence.path='unknown.sql'],['wrong hash',r=>r[1].evidence.sha256='0'.repeat(64)],
  ['wrong table',r=>r[4].evidence.table='other'],['missing schema',r=>delete r[5].evidence.information_schema],
  ['schema object',r=>r[5].evidence.information_schema={}],['BEFORE',r=>r[4].state='BEFORE'],
  ['unknown',r=>r[4].state='UNKNOWN'],['reasons',r=>r[5].evidence.reasons=['WEB_COLUMN_SHAPE_CHANGED']],
  ['bad measured time',r=>r[0].evidence.measured_at='invalid'],
])test('G106 SQL rejects '+name,async t=>{
  const f=currentWebSqlFixture(t);change(f.readback);await assert.rejects(readWebSqlState(f.c,f.b),/G95_SQL_CLASSIFICATION_FAILED/);
});
for(const [name,change]of [
  ['column type',r=>r.find(x=>x.kind==='column'&&x.name==='master_volume').type='bigint unsigned'],
  ['missing index',r=>r.splice(r.findIndex(x=>x.kind==='index'),1)],
  ['engine',r=>r.find(x=>x.kind==='table').engine='MyISAM'],
])test('G106 SQL classifier rejects actual '+name+' drift',async t=>{
  const f=currentWebSqlFixture(t),rows=sqlSchemaRows(krmSqlSchemas(f.binding.contract)[5]);change(rows);
  f.readback[5]=classify(5,rows,f.binding.contract);assert.notEqual(f.readback[5].state,'AFTER');
  await assert.rejects(readWebSqlState(f.c,f.b),/G95_SQL_CLASSIFICATION_FAILED/);
});
for(const [name,change]of [
  ['unbound six rows',f=>delete f.b.sql_contract],
  ['bundle hash',f=>f.b.sql_contract.sha256='0'.repeat(64)],
  ['bundle rows',f=>f.b.sql=structuredClone(f.b.sql).reverse()],
  ['contract bytes',f=>fs.appendFileSync(at(f.dir,'producer-contract.json'),' ')],
  ['release bytes',f=>fs.appendFileSync(at(f.dir,'producer-release.json'),' ')],
  ['Production adapter injection',f=>f.c.testMode=false],
])test('G106 SQL rejects '+name+' before inspector',async t=>{
  const f=currentWebSqlFixture(t);change(f);await assert.rejects(readWebSqlState(f.c,f.b));assert.equal(f.calls,0);
});

test('service index seal binding accepts exact fifth migration with original four unchanged',t=>{
  const f=serviceIndexBinding(fixture(t)),binding=f.bind();
  assert.equal(binding.contract.sql.length,5);assert.deepEqual(binding.contract.sql.slice(0,4),KRM.sql);
  assert.deepEqual(binding.contract.rollback,KRM.rollback);assert.deepEqual(f.calls,[]);
});
test('service index sealed SQL superset preserves prefix and rejects unbound fifth rows',t=>{
  const f=serviceIndexBinding(fixture(t)),contract=f.bind().contract,sql=contract.sql.map(r=>({path:r.path,sha256:r.git_blob_sha256})),
    old={sql:sql.slice(0,4)},next={sql,sql_adoption_count:4},laterNative={...contract,native:{...contract.native,accepted_source_sha:'0'.repeat(40)}};
  assert.equal(verifyKrmSqlSuperset(next,old,contract),true);
  for(const change of [b=>b.sql[4].sha256='0'.repeat(64),b=>b.sql[4].path='wrong.sql',
    b=>b.sql[0].sha256='0'.repeat(64),b=>b.sql_adoption_count=3,b=>b.sql.push(b.sql[4])]){
    const bad=structuredClone(next);change(bad);assert.throws(()=>verifyKrmSqlSuperset(bad,old,contract),/KRM_SQL_SUPERSET_INVALID/);
  }
  assert.equal(verifyKrmSqlSuperset(next,old,laterNative),true);assert.equal(krmSqlSourceSha(laterNative.sql[4],laterNative),'bfd4c1a161617e0f55f099e354928cd945bfd74a');
  assert.throws(()=>verifyKrmSqlSuperset(next,old,{...contract,sql:contract.sql.map((r,i)=>i===4?{...r,schema_contract:{}}:r)}),/KRM_SERVICE_INDEX_CONTRACT_INVALID/);
  assert.equal(verifyKrmSqlSuperset({sql:old.sql,sql_adoption_count:3},{sql:old.sql.slice(0,3)},KRM),true);
});
for(const [name,change,error] of [
  ['changed historical prefix',c=>c.sql[0].git_blob_sha256='0'.repeat(64),/SQL_ROLLBACK/],
  ['changed rollback',c=>c.rollback.automatic_destructive_sql=true,/SQL_ROLLBACK/],
  ['wrong fifth hash',c=>c.sql[4].git_blob_sha256='0'.repeat(64),/SERVICE_INDEX_CONTRACT_INVALID/],
  ['six migrations',c=>c.sql.push(c.sql[4]),/WEB_COLUMN_CONTRACT_INVALID/],
])test('service index seal binding rejects '+name,t=>{
  const f=serviceIndexBinding(fixture(t),change);assert.throws(()=>f.bind(),error);assert.deepEqual(f.calls,[]);
});

function assertPhaseTimings(rows,expected){
  assert.deepEqual(rows.map(r=>[r.phase,r.status]),expected);
  for(const row of rows){
    assert.deepEqual(Object.keys(row).sort(),['duration_ms','phase','started_at','status']);
    assert.ok(Number.isFinite(row.duration_ms) && row.duration_ms>=0);
    assert.ok(Number.isFinite(Date.parse(row.started_at)));
  }
}
const precheckPhases=['TOOLING_DEPENDENCIES','WEB','BASELINE','CONFIG','NATIVE_BUILD','NATIVE_SOURCE','TOOLING','CAPABILITIES','SQL','RUNTIME','PRECHECK_TOTAL'];

test('phase timing successful seal retains precheck timings and inclusive totals',async t=>{
  const f=fixture(t),result=await sealKrmBundle({...f.options,binding:f.bind()});
  const proof=read(at(f.output,'preflight.json'));
  assertPhaseTimings(proof.phase_timings,precheckPhases.map(p=>[p,'COMPLETED']));
  assertPhaseTimings(result.phase_timings,[['PRECHECK','COMPLETED'],['CONSTRUCT','COMPLETED'],['SEAL_TOTAL','COMPLETED']]);
  assert.ok(proof.phase_timings.at(-1).duration_ms>=Math.max(...proof.phase_timings.slice(0,-1).map(r=>r.duration_ms)));
  assert.ok(result.phase_timings.at(-1).duration_ms>=result.phase_timings[0].duration_ms+result.phase_timings[1].duration_ms);
  assert.equal(proof.eligible,true);assert.equal(result.production_touched,false);
  assert.deepEqual(f.calls,['web','baseline','build','nativeSource','tooling','capabilities','sql','runtime']);
});

test('phase timing failed adapter keeps decision and excludes error payload',async t=>{
  const f=fixture(t),binding=f.bind();
  f.options.testAdapters.web=()=>{throw Error('ORIGINAL_WEB_FAILURE secret-marker');};
  const proof=await precheckKrmRelease({...f.options,binding});
  assert.equal(proof.eligible,false);assert.ok(proof.errors.includes('WEB:ORIGINAL_WEB_FAILURE secret-marker'));
  assertPhaseTimings(proof.phase_timings,precheckPhases.map(p=>[p,p==='WEB'?'FAILED':'COMPLETED']));
  assert.doesNotMatch(JSON.stringify(proof.phase_timings),/secret-marker|ORIGINAL_WEB_FAILURE|production_root/);
  assert.equal(fs.existsSync(f.output),false);
});

test('phase timing early baseline rejection retains both failed phase and seal timing',async t=>{
  const f=fixture(t),binding=f.bind();
  f.options.testAdapters.baseline=()=>{throw Error('ORIGINAL_BASELINE_FAILURE');};
  await assert.rejects(sealKrmBundle({...f.options,binding}),error=>{
    assert.equal(error.message,'BASELINE:ORIGINAL_BASELINE_FAILURE');
    assertPhaseTimings(error.phase_timings,[['TOOLING_DEPENDENCIES','COMPLETED'],['WEB','COMPLETED'],['BASELINE','FAILED'],['PRECHECK_TOTAL','FAILED']]);
    assertPhaseTimings(error.seal_phase_timings,[['PRECHECK','FAILED'],['SEAL_TOTAL','FAILED']]);
    return true;
  });
  assert.equal(fs.existsSync(f.output),false);
});

test('phase timing construction failure preserves completed precheck diagnostics',async t=>{
  const f=fixture(t),binding=f.bind(),snapshot=f.options.testAdapters.runtime;
  f.options.testAdapters.runtime=()=>{const result=snapshot();fs.unlinkSync(at(f.manifest.candidate_root,f.manifest.files[0].path));return result;};
  await assert.rejects(sealKrmBundle({...f.options,binding}),error=>{
    assertPhaseTimings(error.seal_phase_timings,[['PRECHECK','COMPLETED'],['CONSTRUCT','FAILED'],['SEAL_TOTAL','FAILED']]);
    assert.match(error.message,/ENOENT|CHANGED/);return true;
  });
  assertPhaseTimings(read(at(f.output,'preflight.json')).phase_timings,precheckPhases.map(p=>[p,'COMPLETED']));
});

test('phase timing helper preserves rejected value and records no exception contents',async()=>{
  for(const original of [Error('secret-marker'),Object.freeze(Error('frozen')),null,'primitive']){
    const rows=[];let caught=false;
    try{await measureKrmReleasePhase(rows,'ISOLATED',async()=>{throw original;});}
    catch(error){caught=true;assert.equal(error,original);}
    assert.equal(caught,true);assertPhaseTimings(rows,[['ISOLATED','FAILED']]);
    assert.doesNotMatch(JSON.stringify(rows),/secret-marker|frozen|primitive/);
  }
});

test('tooling dependency check names missing tracked files and rejects directories',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-seal-binding-dep-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const [rel]=KRM_PRECHECK_TOOLING_DEPENDENCIES;
  assert.throws(()=>assertKrmToolingDependencies(root,KRM_PRECHECK_TOOLING_DEPENDENCIES),new RegExp('KRM_TOOLING_DEPENDENCY_MISSING:'+rel.replace(/[.]/g,'[.]')+'$'));
  fs.mkdirSync(path.join(root,rel),{recursive:true});
  assert.throws(()=>assertKrmToolingDependencies(root,KRM_PRECHECK_TOOLING_DEPENDENCIES),/KRM_TOOLING_DEPENDENCY_MISSING/);
  fs.rmSync(path.join(root,rel),{recursive:true});fs.writeFileSync(path.join(root,rel),'{}');
  assert.equal(assertKrmToolingDependencies(root,KRM_PRECHECK_TOOLING_DEPENDENCIES),true);
  assert.equal(assertKrmToolingDependencies(toolingRoot,KRM_PRECHECK_TOOLING_DEPENDENCIES),true);
});

test('missing tooling dependency rejects before WEB, baseline or output',async t=>{
  const f=fixture(t),binding=f.bind();
  f.options.testAdapters.toolingDependencies=()=>{f.calls.push('toolingDependencies');throw Error('KRM_TOOLING_DEPENDENCY_MISSING:docs/project-control/production-capabilities.json');};
  await assert.rejects(sealKrmBundle({...f.options,binding}),error=>{
    assert.equal(error.message,'KRM_TOOLING_DEPENDENCY_MISSING:docs/project-control/production-capabilities.json');
    assertPhaseTimings(error.phase_timings,[['TOOLING_DEPENDENCIES','FAILED'],['PRECHECK_TOTAL','FAILED']]);
    return true;
  });
  assert.deepEqual(f.calls,['toolingDependencies']);assert.equal(fs.existsSync(f.output),false);
});

// Real Windows PowerShell 5.1 child, same resolution the Dashboard start uses.
function dashboardDependencyProbe(t,{pathValue,withService=true}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'krm-seal-binding-dash-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  if(withService){fs.mkdirSync(path.join(root,'ops/ro-stack'),{recursive:true});fs.writeFileSync(path.join(root,'ops/ro-stack/dashboard-service.ps1'),'# isolated probe target\n');}
  const helper=path.join(toolingRoot,'ops/ro-stack/dashboard-caller-job.ps1').replace(/'/g,"''");
  const command="$ErrorActionPreference='Stop'; . '"+helper+"'; Assert-DashboardStartDependencies -ProductionRoot '"+root.replace(/'/g,"''")+"' | ConvertTo-Json -Compress";
  const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const env={...process.env};for(const k of Object.keys(env))if(k.toUpperCase()==='PATH')delete env[k];env.Path=pathValue;
  return spawnSync(shell,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{env,encoding:'utf8',windowsHide:true,timeout:60000});
}

test('dashboard start dependencies resolve in a real child with the current PATH',t=>{
  const r=dashboardDependencyProbe(t,{pathValue:process.env.Path??process.env.PATH});
  assert.equal(r.status,0,r.stdout+r.stderr);
  const resolved=JSON.parse(r.stdout.trim());
  assert.match(resolved.pwsh,/pwsh\.exe$/i);assert.match(resolved.node,/node\.exe$/i);assert.match(resolved.service,/dashboard-service\.ps1$/);
});

test('dashboard start dependencies reject missing pwsh/node and service before any stop',t=>{
  const system=path.join(process.env.SystemRoot,'System32'),limited=[system,path.join(system,'WindowsPowerShell/v1.0')].join(';');
  const noShell=dashboardDependencyProbe(t,{pathValue:limited});
  assert.notEqual(noShell.status,0);assert.match(noShell.stdout+noShell.stderr,/DASHBOARD_START_DEPENDENCY_MISSING:pwsh,node/);
  const noService=dashboardDependencyProbe(t,{pathValue:process.env.Path??process.env.PATH,withService:false});
  assert.notEqual(noService.status,0);assert.match(noService.stdout+noService.stderr,/DASHBOARD_START_DEPENDENCY_MISSING:dashboard-service\.ps1/);
});

test('dashboard stop resolves start dependencies before identity-bound stop in non-test runs',()=>{
  const source=fs.readFileSync(path.join(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),'utf8');
  const body=source.slice(source.indexOf('function Invoke-DashboardStop'),source.indexOf('function Invoke-DashboardStart'));
  const check=body.indexOf('Assert-DashboardStartDependencies'),testReturn=body.indexOf('if ($TestMode)'),stop=body.indexOf('Stop-IdentityBoundDashboard'),noPid=body.indexOf('if ($OldPid -eq 0)');
  assert.ok(testReturn>=0 && check>testReturn && check<noPid && check<stop,'dependency check must follow TestMode return and precede every stop path');
});

test('explicit immutable binding reaches the existing precheck and constructor, keeps historical owner',async t=>{
  const f=fixture(t),binding=f.bind(),old=JSON.stringify(KRM);assert.ok(Object.isFrozen(binding.contract.rollover));assert.throws(()=>{binding.contract.owner='changed';},TypeError);
  validateHeader(f.manifest,undefined,binding.contract);assert.throws(()=>validateHeader(f.manifest),/TUPLE_CHANGED/);
  const result=await sealKrmBundle({...f.options,binding}),bundle=read(result.bundle);
  assert.equal(bundle.owner_task_id,f.inputs.owner);assert.equal(bundle.release.native_sha,f.release.sources.native.sha);assert.equal(bundle.test_mode,true);
  assert.equal(bundle.producer_binding.contract.sha256,f.inputs.contractSha256.toUpperCase());assert.equal(hash(at(f.output,'producer-contract.json')),f.inputs.contractSha256);
  assert.deepEqual(f.calls,['web','baseline','build','nativeSource','tooling','capabilities','sql','runtime']);assert.equal(JSON.stringify(KRM),old);
  assert.equal(bundle.predecessor_evidence.objects.length,6);assert.equal(read(at(f.output,'preflight.json')).eligible,true);assert.equal(result.production_touched,false);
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

test('changed effective predecessor inventory stops before SQL or output',async t=>{
  const f=fixture(t),binding=f.bind(),baseline=f.options.testAdapters.baseline();
  baseline.effective_inventory_sha256='0'.repeat(64);f.calls.length=0;
  await assert.rejects(sealKrmBundle({...f.options,binding}),error=>{
    assert.match(error.message,/PREDECESSOR_INVENTORY_CHANGED/);
    assert.ok(error.message.includes(binding.release.predecessor.product.inventory_sha256));
    assert.ok(error.message.includes(baseline.effective_inventory_sha256));return true;
  });
  assert.deepEqual(f.calls,['web','baseline']);assert.equal(fs.existsSync(f.output),false);
});

test('missing effective predecessor inventory rejects without old inventory fallback',async t=>{
  const f=fixture(t),binding=f.bind(),baseline=f.options.testAdapters.baseline();
  delete baseline.effective_inventory_sha256;f.calls.length=0;
  await assert.rejects(sealKrmBundle({...f.options,binding}),/PREDECESSOR_INVENTORY_CHANGED/);
  assert.deepEqual(f.calls,['web','baseline']);assert.equal(fs.existsSync(f.output),false);
});

test('bound baseline failure retains original error before derived state gate',async t=>{
  const f=fixture(t),binding=f.bind();
  f.options.testAdapters.baseline=()=>{f.calls.push('baseline');throw Error('ISOLATED_BASELINE_FAILURE');};
  await assert.rejects(sealKrmBundle({...f.options,binding}),/BASELINE:ISOLATED_BASELINE_FAILURE/);
  assert.deepEqual(f.calls,['web','baseline']);assert.equal(fs.existsSync(f.output),false);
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
async function consumerFixture(t,{reverse=false,privateDelta=false,retirement=false,evidenceClosure=null,g108Recovery=false,huntConfig=false,forward=false,skillBase=false,prior=null}={}){
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const {inspectAppliedRolloverHistory,inspectRolloverAssetDelta}=await import('../krm-rollover-admission.mjs');
  const {fixedExecutorIdentity}=await import('../krm-release-data.mjs');
  const f=prior||legacyFixture({rolloverPrecursor:true,initialFence:0});if(!prior)t.after(()=>clean(f.base));
  const write=(r,p,v)=>{const file=at(r,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof v==='object'&&!Buffer.isBuffer(v)?JSON.stringify(v,null,2)+'\n':v);return file;};
  if(!prior){for(const [i,row]of KRM.sql.entries()){const bytes=git(nativeSource,'show',KRM.native.accepted_source_sha+':'+row.path);write(f.bundleRoot,f.bundle.sql[i].source,bytes);f.bundle.sql[i].sha256=row.git_blob_sha256;}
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
  try{if(!prior){await executeKrm({...f.opts,action:'apply'});await executeKrm({...f.opts,action:'finalize',...f.acceptance()});}}finally{KRM.assets=savedAssets;}
  const oldTx=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId),oldBundle=read(at(oldTx,'bundle/bundle.json')),oldJournal=read(at(oldTx,'journal.json')),state=read(at(f.root,STATE));
  if(huntConfig||forward||prior){state.last_deploy_receipt_sha256=hash(at(f.root,state.last_deploy_receipt));write(f.root,STATE,state);}
  const suffix=prior?'-516':'',candidate=path.join(f.base,'candidate'+suffix),native=path.join(f.base,'source-native'+suffix),output=path.join(f.base,'sealed-current'+suffix);fs.mkdirSync(candidate);fs.mkdirSync(native);
  const configPaths=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json','conf/world_tree_job_change.json'];
  const knownPreimages=configPaths.slice(1).map((p,i)=>{const target='.local/ro-stack/rathena/'+p;if(i===0&&!g108Recovery&&!prior)write(f.root,target,'owned old config');const present=prior?fs.existsSync(at(f.root,target)):i===0&&!g108Recovery;return {path:target,sha256:present?hash(at(f.root,target)):null,action:present?'RESTORE_PREIMAGE':'REMOVE_CREATED_PATH'};});
  for(const row of KRM.sql)write(native,row.path,git(nativeSource,'show',KRM.native.accepted_source_sha+':'+row.path));
  const artifactPaths=['char-server.exe','login-server.exe','map-server.exe'];for(const p of [...artifactPaths,...configPaths])write(native,p,'OFFLINE_CURRENT_'+p);
  git(native,'init','-q','--initial-branch=isolated-current');git(native,'config','user.name','Offline Fixture');git(native,'config','user.email','fixture@example.invalid');git(native,'add','--',...KRM.sql.map(r=>r.path),...artifactPaths,...configPaths);git(native,'commit','-q','-m','offline source identity');
  const ns=git(native,'rev-parse','HEAD').toString().trim(),contract=structuredClone(KRM),owner='G108 current fixture';contract.owner=owner;delete contract.rollover.hub_package;delete contract.rollover.asset_additions;contract.rollover.native_mode='APPLY';
  contract.web.accepted_source_sha='a'.repeat(40);contract.web.release_ref='refs/heads/isolated-current-web';contract.native.accepted_source_sha=ns;contract.native.release_ref='refs/heads/isolated-current';contract.native_build={...contract.native_build,source_sha:ns,release_ref:contract.native.release_ref,config_paths:configPaths};contract.rollover.native_config_preimages=knownPreimages;
  const stack='ops/ro-stack/stack.config.psd1',launcher='ops/ro-stack/ro-stack.ps1',
    before=prior?fs.readFileSync(at(oldTx,'bundle/'+oldBundle.config[0].source)):huntConfig?"@{\n  WebNativeSupplyPolicyEnabled = $true\n}\n":`@{\n  PersistentAgentServiceNpcAllowlist = @('Kafra')\n${skillBase?'  PersistentAgentSkillAllowlist = @(5)\n':''}}\n`,
    after=prior?skill516Patch(before):huntConfig?"@{\n  WebNativeSupplyPolicyEnabled = $true\n  WebHuntSafetyEnabled = $true\n}\n":`@{\n  PersistentAgentServiceNpcAllowlist = @('Kafra','Hollgrehenn')\n  PersistentAgentRefineNpcAllowlist = @('Hollgrehenn')\n${skillBase?'  PersistentAgentSkillAllowlist = @(5)\n':''}}\n`;
  write(f.root,stack,prior?after:before);write(candidate,stack,after);
  const rows=oldBundle.files.filter(r=>!retirement||r.path!==retirePath).map(r=>{const bytes=reverse&&r.path.endsWith('/app.js')?Buffer.from('CURRENT_WEB_POSTIMAGE'):fs.readFileSync(at(f.root,r.path));write(candidate,r.path,bytes);return {path:r.path,relative_path:r.path,sha256:hash(at(candidate,r.path)),candidate_sha256:hash(at(candidate,r.path)),size:bytes.length,source_class:r.source_class,production_preimage:'PRESENT',production_preimage_sha256:hash(at(f.root,r.path))};});
  if(reverse){const p='ops/ro-stack/dashboard/created.js';write(candidate,p,'CREATED_WEB_POSTIMAGE');rows.push({path:p,relative_path:p,sha256:hash(at(candidate,p)),candidate_sha256:hash(at(candidate,p)),size:fs.statSync(at(candidate,p)).size,source_class:'GIT_SOURCE',production_preimage:'ABSENT',production_preimage_sha256:null});}
  if(privateDelta){const p='public/ro/client/cards/private-delta-fixture.png';write(candidate,p,'TINY_SYNTHETIC_PRIVATE_ADD');
    const sha256=hash(at(candidate,p)),size=fs.statSync(at(candidate,p)).size;contract.rollover.asset_additions=[p];
    contract.assets.additional_paths.push({relative_path:p,sha256:sha256.toLowerCase(),size});
    rows.push({path:p,relative_path:p,sha256,candidate_sha256:sha256,size,source_class:'PRIVATE_ASSET_RELEASE',production_preimage:'ABSENT',production_preimage_sha256:null});}
  if(retirement||forward){const p='ops/ro-stack/dashboard-service.ps1';write(candidate,p,'ISOLATED_DASHBOARD_SERVICE_SOURCE');const sha256=hash(at(candidate,p));
    rows.push({path:p,relative_path:p,sha256,candidate_sha256:sha256,size:fs.statSync(at(candidate,p)).size,source_class:'GIT_SOURCE',production_preimage:'ABSENT',production_preimage_sha256:null});}
  contract.rollover.config={...contract.rollover.config,mode:'APPLY',path:stack,launcher_path:launcher,source_sha256:hash(at(candidate,stack)),preimage_sha256:hash(at(f.root,stack)),sha256:krmDigest(after),launcher_sha256:hash(at(candidate,launcher))};
  if(huntConfig)Object.assign(contract.rollover.config,{changed_keys:['WebHuntSafetyEnabled'],value:true});
  if(prior){contract.rollover.config.mode='ADOPT';contract.rollover.config.preimage_sha256=krmDigest(after);
    contract.rollover.source_config_amendment={...SKILL516,owner_task_id:owner,before_sha256:krmDigest(before),sha256:krmDigest(after)};}
  if(privateDelta||retirement){const next={assets:[...componentPrevious.assets,...rows.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE'&&!componentPrevious.assets.some(x=>x.relative_path===r.path)).map(r=>({relative_path:r.path,sha256:r.sha256.toLowerCase(),size:r.size}))]};
    write(f.base,'private-candidate.json',next);contract.assets.manifest_sha256=hash(at(f.base,'private-candidate.json')).toLowerCase();
    contract.rollover.assets={previous:reference(f.base,at(f.base,'private-previous.json')),candidate:reference(f.base,at(f.base,'private-candidate.json'))};
    for(const r of Object.values(contract.rollover.assets))r.path=at(f.base,r.path);
  }
  const receipt=reference(f.root,at(oldTx,'final-receipt.json'));
  contract.rollover.predecessor={transaction_id:f.opts.transactionId,bundle_sha256:f.opts.bundleSha256,journal_sha256:hash(at(oldTx,'journal.json')),journal_revision:oldJournal.revision,release:oldBundle.release,terminal:'FINALIZED',final_receipt_sha256:receipt.sha256,web_overlays:[]};
  if(evidenceClosure)contract.rollover.evidence_closure=evidenceClosure;
  const history=inspectAppliedRolloverHistory(f.root,oldBundle,oldJournal,oldJournal.lease,f.opts.bundleSha256,f.opts.transactionId,{testMode:true,objectFormat:true,evidenceClosure,contract});
  const predecessor={transaction_id:f.opts.transactionId,bundle_sha256:f.opts.bundleSha256,journal:reference(f.root,at(oldTx,'journal.json')),lease:null,pending:null,state:reference(f.root,at(f.root,STATE)),history:[reference(f.root,at(oldTx,'bundle/bundle.json')),...history],terminal:{final_receipt:receipt,closed:reference(f.root,at(oldTx,'closed.json')),lease_released:reference(f.root,at(oldTx,'lease-released.json'))}};
  if(evidenceClosure){contract.rollover.evidence_closure=evidenceClosure;predecessor.evidence_closure=evidenceClosure;}
  contract.rollover.predecessor={transaction_id:predecessor.transaction_id,bundle_sha256:predecessor.bundle_sha256,journal_sha256:predecessor.journal.sha256,journal_revision:oldJournal.revision,release:oldBundle.release,terminal:'FINALIZED',final_receipt_sha256:receipt.sha256,web_overlays:[]};
  if(prior){const amended=liveSkill516(f.root,oldBundle,contract);predecessor.source_config_amendment=amended.reference;}
  const pred={product:{deploy_id:f.opts.transactionId,fence:oldJournal.lease.fencing_generation??0,receipt_sha256:receipt.sha256,inventory_sha256:dataHash(oldBundle.files.map(({path,sha256,source_class})=>({path,sha256,source_class})).sort((a,b)=>a.path.localeCompare(b.path))),native_sha:oldBundle.release.native_sha,asset_sha:oldBundle.release.asset_sha},transaction:{transaction_id:f.opts.transactionId,fence:oldJournal.lease.fencing_generation??0,revision:oldJournal.revision,status:'FINALIZED',receipt_sha256:receipt.sha256}};
  const artifacts=artifactPaths.map(p=>({path:p,sha256:hash(at(native,p))})),configs=configPaths.map(p=>({source_path:p,candidate_package_path:'source/'+p,source_git_sha:ns,source_blob_oid:git(native,'rev-parse',ns+':'+p).toString().trim(),sha256:hash(at(native,p))}));
  const build={schema_version:'native-build-v1',native_git_sha:ns,canonical_repository:contract.native.repository,canonical_branch:'isolated-current',native_build:contract.native_build,tests_result:'PASS',artifacts,config_artifacts:configs};
  const manifest={schema_version:'web-complete-v1',promotion_mode:KRM.mode,candidate_id:'ISOLATED_CURRENT',candidate_root:candidate,production_root:f.root,web_git_sha:contract.web.accepted_source_sha,candidate_commit:contract.web.accepted_source_sha,candidate_native_commit:ns,asset_git_sha:contract.assets.git_sha,canonical_repository:contract.web.repository,canonical_branch:'isolated-current-web',asset_release:contract.assets.release_tag,asset_package_sha256:contract.assets.package_sha256,asset_manifest_sha256:contract.assets.manifest_sha256,generated_at:'OFFLINE_ONLY',file_count:rows.length,total_payload_bytes:rows.reduce((n,r)=>n+r.size,0),removed_files:retirement?[{path:retirePath,operation:'DELETE',before_sha256:hash(at(f.root,retirePath)),after_sha256:null}]:[],files:rows};manifest.manifest_digest=manifestDigest(manifest);
  const manifestPath=write(f.base,'current-manifest.json',manifest),buildReceipt=write(f.base,'current-build.json',build);
  const inventory=[...rows.map(({path,sha256,size,source_class})=>({path,sha256,size,source_class})),...[...artifacts.map(r=>({p:r.path,sha:r.sha256})),...configs.map(r=>({p:r.source_path,sha:r.sha256}))].map(r=>({path:'.local/ro-stack/rathena/'+r.p,sha256:r.sha,size:fs.statSync(at(native,r.p)).size,source_class:'NATIVE_BINARY'}))];
  const beforeByPath=new Map([...oldBundle.files,...oldBundle.native].map(r=>[r.path,r.sha256]));for(const r of knownPreimages)beforeByPath.set(r.path,r.sha256);for(const r of rows)if(r.production_preimage==='ABSENT')beforeByPath.set(r.path,null);
  const release=sealReleaseData({schema_version:RELEASE_SCHEMA,release_id:prior?'ISOLATED_SKILL516':'ISOLATED_CURRENT',owner_task_id:owner,kind:'NATIVE_SUCCESSOR',executor:{schema_version:EXECUTOR_SCHEMA,sha256:fixedExecutorIdentity(toolingRoot).sha256,adapter:'canonical-krm-native'},sources:{web:{repository:contract.web.repository,ref:contract.web.release_ref,sha:contract.web.accepted_source_sha},native:{repository:contract.native.repository,ref:contract.native.release_ref,sha:ns},assets:{repository:'https://github.com/'+contract.assets.repository+'.git',ref:contract.assets.release_ref,sha:contract.assets.git_sha}},predecessor:pred,inventory,changes:inventory.map(r=>({path:r.path,operation:beforeByPath.get(r.path)===null?'ADD':'REPLACE',before_sha256:beforeByPath.get(r.path),after_sha256:r.sha256})).concat(manifest.removed_files),private_assets:{manifest_sha256:contract.assets.manifest_sha256,package_sha256:contract.assets.package_sha256,required_paths:rows.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>r.path)},database:{policy:'RETAIN',schema_before:'3'.repeat(64),schema_after:'3'.repeat(64),old_code_compatible:true,automatic_destructive_rollback:false},acceptance:{profile:'player-web-controls-v1',required_gates:['health','desktop','mobile']}});
  if(retirement){manifest.release_data=release;manifest.manifest_digest=manifestDigest(manifest);write(f.base,'current-manifest.json',manifest);}
  const releaseFile=write(f.base,'producer-release-input.json',release);contract.binding={manifest_sha256:hash(manifestPath),native_build_sha256:hash(buildReceipt),predecessor:pred,release_manifest_digest:release.digest};const contractFile=write(f.base,'producer-contract-input.json',contract);
  const inputs={contractFile,contractSha256:hash(contractFile),releaseFile,releaseSha256:hash(releaseFile),manifestPath,manifestSha256:hash(manifestPath),buildReceipt,buildSha256:hash(buildReceipt),owner};
  const baseline={state,stateHash:hash(at(f.root,STATE)),bundle:oldBundle,predecessor,effective_inventory_sha256:effectivePredecessorInventoryHash(oldBundle.files),assetDelta:inspectRolloverAssetDelta(oldBundle.files.filter(r=>!manifest.removed_files.some(x=>x.path===r.path)),rows,contract)};const adapters={web:()=>validateFiles(manifest,{candidateRoot:candidate,productionRoot:f.root,contract,
    expected:{paths:rows.map(r=>r.path),tracked:new Set(rows.filter(r=>r.source_class==='GIT_SOURCE').map(r=>r.path)),assets:new Map(rows.filter(r=>r.source_class==='PRIVATE_ASSET_RELEASE').map(r=>[r.path,{size:r.size,sha256:r.sha256}]))}}),baseline:()=>baseline,nativeSource:()=>({}),build:()=>build,tooling:()=>({git_sha:g108Recovery?git(toolingRoot,'rev-parse','HEAD').toString().trim():'4'.repeat(40),ref:contract.tooling_ref}),capabilities:()=>({pass:true}),sql:()=>({pass:true}),runtime:()=>({...f.runtime,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}})};
  const options={manifestPath,nativeRoot:native,buildReceipt,productionRoot:f.root,owner,output,rollover:true,testMode:true,testAdapters:adapters,binding:loadKrmSealBinding(inputs)};
  if(evidenceClosure==='ACCEPTED_BASELINE_V1'){
    const dry=await sealKrmBundle({...options,archivePlanOnly:true});assert.equal(fs.existsSync(output),false);
    contract.rollover.archive_limits={physical_bytes:dry.archive_plan.physical_bytes+dry.archive_plan.metadata_reserve_bytes,
      objects:dry.archive_plan.objects,references:dry.archive_plan.references};
    write(f.base,'producer-contract-input.json',contract);inputs.contractSha256=hash(inputs.contractFile);options.binding=loadKrmSealBinding(inputs);
  }
  const sealed=await sealKrmBundle(options),opened=verifyBundle(sealed.bundle,sealed.sha256,f.root,true);
  const {stagesFor,adoptsStage}=await import('../krm-executor-contract.mjs');const final=sealReleaseData({...release,cutover:{schema_version:'krm-canonical-cutover-v2',product_version:'fixture-current-v1',executor_exact_sha:git(toolingRoot,'rev-parse','HEAD').toString().trim(),sql_identity:dataHash(opened.bundle.sql),config_identity:dataHash(opened.bundle.config),web_overlay_chain:[],mutation_scope:[...new Set(stagesFor(opened.bundle).filter(s=>!adoptsStage(opened.bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),rollback:{strategy:'EXACT_OWNED_PREIMAGES_RETAIN_SQL',automatic_destructive_sql:false,preimages_sha256:dataHash(opened.bundle.rollback)},bundle_sha256:sealed.sha256}});
  const finalFile=write(f.base,'final-release.json',final);
  return {...f,write,contract,options,inputs,release:final,releaseFile:finalFile,opened,sealed,knownPreimages,predecessorRollback:at(f.root,oldJournal.rollback.path),apply:{root:f.root,transactionId:final.release_id,owner,releaseFile:finalFile,releaseSha256:hash(finalFile),bundleFile:sealed.bundle,bundleSha256:sealed.sha256,testMode:true,adapterFactory:f.opts.adapterFactory}};
}

test('current sealed producer reaches true V2 verification admission and owned apply handoff',async t=>{
  const {assertBundleRelease,validateToolingAuthority,TOOLING_REF}=await import('../krm-v2-authority.mjs');const {executeKrm}=await import('../krm-release-executor.mjs');const f=await consumerFixture(t,{evidenceClosure:'CURRENT_BASELINE_V1'});
  assertBundleRelease(f.release,f.opened.bundle,f.sealed.sha256,f.opened.manifest,f.opened.bundleRoot,f.opened.binding);
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:KRM.web.repository,tooling_ref:TOOLING_REF,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:f.release.cutover.executor_exact_sha,release_admissions:{[f.release.release_id]:{status:'ACTIVE',owner_task_id:f.release.owner_task_id,manifest_digest:f.release.digest,product_version:f.release.cutover.product_version}}};
  validateToolingAuthority(f.release,authority,{head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:f.release.executor.sha256});
  let owned,currentRollbackReads=0;const readBytes=fs.readFileSync;
  fs.readFileSync=function(file,...args){
    if(typeof file==='string'&&path.resolve(file)===path.resolve(f.predecessorRollback)){
      const stack=new Error().stack;
      if(stack.includes('at inspectAppliedRolloverHistory')&&stack.includes('at rolloverBegin'))currentRollbackReads++;
    }
    return readBytes.call(this,file,...args);
  };
  try{await assert.rejects(executeKrm({...f.apply,action:'rollover',afterDurable:async(point,ctx)=>{if(point==='rollover:bundle'){owned=ctx;throw Error('OFFLINE_HANDOFF_STOP');}}}),/OFFLINE_HANDOFF_STOP/);}
  finally{fs.readFileSync=readBytes;}
  assert.ok(currentRollbackReads>0,'live rollover caller must verify current rollback closure, which legacy history omits');
  assert.equal(owned.lease.owner_task_id,f.release.owner_task_id);assert.equal(owned.lease.fencing_generation,1);assert.equal(owned.contract.native.accepted_source_sha,f.release.sources.native.sha);
  const staged=verifyBundle(at(owned.txRoot,'bundle/bundle.json'),f.sealed.sha256,f.root,true);assert.equal(staged.contract.owner,f.release.owner_task_id);assert.equal(staged.bundle.native.length,6);assert.deepEqual(staged.binding.release, f.options.binding.release);
  assert.equal(staged.bundle.predecessor.evidence_closure,'CURRENT_BASELINE_V1');
});
test('accepted baseline producer seals the current closure and reaches owned rollover handoff',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const f=await consumerFixture(t,{evidenceClosure:'ACCEPTED_BASELINE_V1'});
  const p=f.opened.bundle.predecessor;assert.equal(p.evidence_closure,'ACCEPTED_BASELINE_V1');
  assert.ok(!p.history.some(r=>r.original_path.includes('/bundle/predecessor-evidence/')),'no inherited audit aliases');
  let owned;await assert.rejects(executeKrm({...f.apply,action:'rollover',afterDurable:async(point,ctx)=>{if(point==='rollover:bundle'){owned=ctx;throw Error('OFFLINE_HANDOFF_STOP');}}}),/OFFLINE_HANDOFF_STOP/);
  assert.equal(owned.lease.owner_task_id,f.release.owner_task_id);
  const staged=verifyBundle(at(owned.txRoot,'bundle/bundle.json'),f.sealed.sha256,f.root,true);
  assert.equal(staged.bundle.predecessor.evidence_closure,'ACCEPTED_BASELINE_V1');
});
test('current V2 consumer rejects altered sealed binding and final release identity',async t=>{
  const {assertBundleRelease}=await import('../krm-v2-authority.mjs');const f=await consumerFixture(t);
  const wrong=sealReleaseData({...f.release,owner_task_id:'wrong current owner'});assert.throws(()=>assertBundleRelease(wrong,f.opened.bundle,f.sealed.sha256,f.opened.manifest,f.opened.bundleRoot,f.opened.binding),/PRODUCER_RELEASE_CHANGED/);
  fs.appendFileSync(at(f.opened.bundleRoot,'producer-contract.json'),' ');assert.throws(()=>verifyBundle(f.sealed.bundle,f.sealed.sha256,f.root,true),/KRM_EVIDENCE_HASH_CHANGED/);
});

test('G108 true V2 resume consumes unchanged intent once through actual native stop/start gates',async t=>{
  const {executeKrm,executorGate}=await import('../krm-release-executor.mjs');
  const {G108_RECOVERY_REF,G108_RECOVERY_PATHS}=await import('../krm-successor16-recovery.mjs');
  const {TOOLING_REF}=await import('../krm-v2-authority.mjs');
  const f=await consumerFixture(t,{evidenceClosure:'CURRENT_BASELINE_V1',g108Recovery:true});
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.release.release_id),forward=f.apply.adapterFactory;
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:KRM.web.repository,tooling_ref:TOOLING_REF,
    executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:f.release.cutover.executor_exact_sha,
    release_admissions:{[f.release.release_id]:{status:'ACTIVE',owner_task_id:f.release.owner_task_id,manifest_digest:f.release.digest,product_version:f.release.cutover.product_version}}};
  const facts={head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:f.release.executor.sha256};
  const snapshot=()=>{const s=structuredClone(f.runtime);s.launcher_pids=[];s.lifecycle_lock_present=false;s.processes={};
    for(const n of ['login','char','map'])s.processes[n]={pid:s.pids[n],started_at:'2026-10-05T00:00:00Z',executable_path:at(f.root,'.local/ro-stack/rathena/'+n+'-server.exe'),in_any_job:false};return s;};
  let first=true;const actions=[];
  f.apply.adapterFactory=ctx=>{const a=forward(ctx);return {...a,snapshot:async()=>snapshot(),applyNative:async()=>{
    if(first){
      const artifacts=ctx.bundle.native.map((r,i)=>{if(r.preimage_sha256!==null)f.write(tx,'native-authority/preimages/'+i,fs.readFileSync(at(f.root,r.path)));
        return {path:r.path,sha256:r.preimage_sha256,backup:r.preimage_sha256===null?null:'preimages/'+i};});
      assert.equal(artifacts.filter(r=>r.sha256===null).length,2);
      f.write(tx,'native-authority/preimages.json',{transaction_id:ctx.transactionId,artifacts});
      throw Error('ISOLATED_READONLY_GATE_TIMEOUT_BEFORE_STOP');
    }
    const gate={root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,leaseId:ctx.lease.lease_id,testMode:true};
    const stop=executorGate({...gate,nativeAction:'stop'});assert.ok(stop.eligible);assert.deepEqual(stop.g108_original_runtime,snapshot());actions.push('stop');
    assert.throws(()=>executorGate({...gate,nativeAction:'stop'}),/ALREADY_CLAIMED/);
    const result=await a.applyNative();
    assert.ok(executorGate({...gate,nativeAction:'start'}).eligible);actions.push('start');
    assert.throws(()=>executorGate({...gate,nativeAction:'start'}),/ALREADY_CLAIMED/);return result;
  }};};
  await assert.rejects(executeKrm({...f.apply,action:'rollover'}),/ISOLATED_READONLY_GATE_TIMEOUT_BEFORE_STOP/);
  const j=read(at(tx,'journal.json')),originalIntent=hash(at(tx,'stages/native.intent.json')),history={};
  for(const p of ['journal.json','stages/native.intent.json','release-data.json','rollback.json','handoff.intent.json','handoff.complete.json',...Object.keys(j.stages).map(s=>'stages/'+s+'.json')])history[p]=hash(at(tx,p));
  const pins={transaction_id:f.release.release_id,owner:f.release.owner_task_id,producer:f.release.cutover.executor_exact_sha,
    bundle_sha256:f.sealed.sha256,release_digest:f.release.digest,lease_id:j.lease.lease_id,fence:j.lease.fencing_generation,revision:j.revision,history};
  const g108={pins,tooling:{git_sha:'b'.repeat(40),ref:G108_RECOVERY_REF,changed:[...G108_RECOVERY_PATHS]}};
  f.write(tx,'isolated-authority-facts.json',{authority,facts,g108});first=false;
  const oldCalls=structuredClone(f.calls);
  await assert.rejects(executeKrm({...f.apply,action:'resume',afterDurable:async point=>{if(point==='stage:native')throw Error('ISOLATED_NATIVE_COMPLETED');}}),/ISOLATED_NATIVE_COMPLETED/);
  assert.deepEqual(actions,['stop','start']);assert.equal(f.calls.native,oldCalls.native+1);assert.deepEqual(f.calls.sql,oldCalls.sql);
  assert.equal(hash(at(tx,'stages/native.intent.json')),originalIntent);assert.equal(hash(at(tx,'release-data.json')),history['release-data.json']);
  assert.ok(read(at(tx,'journal.json')).stages.native);assert.equal(read(at(tx,'recovery/g108-native-reissue-attempt.json')).max_attempts,1);
  const claim=read(at(tx,'recovery/g108-native-stop-claim.json'));assert.equal(claim.executor_claim.pid,process.pid);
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
async function reverseFixture(t,{privateDelta=false,retirement=false,huntConfig=false,unchangedWeb=false}={}){
  let cleanup,f;try{f=await consumerFixture({after:fn=>{cleanup=fn;}},{reverse:!unchangedWeb,privateDelta,retirement,huntConfig});}catch(e){cleanup?.();throw e;}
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
      if(action==='snapshot'){const receipt=at(tx,'abort/payload/deploy-receipt.json');if(fs.existsSync(receipt)){
        if(huntConfig)assert.doesNotMatch(fs.readFileSync(at(f.root,'ops/ro-stack/stack.config.psd1'),'utf8'),/WebHuntSafetyEnabled/);
        f.runtime.dashboard_pid=read(receipt).runtime_after.DashboardPid;}return snapshot();}
      for(const phase of ['assets','web'])assert.throws(()=>executorGate({root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,leaseId:ctx.lease.lease_id,phase,nativeAction:action,testMode:true}),/KRM_ABORT_NATIVE_GATE_ARGUMENTS/);
      executorGate({root:f.root,transactionId:f.release.release_id,owner:f.release.owner_task_id,leaseId:ctx.lease.lease_id,nativeAction:action,testMode:true});lifecycle.push(action);
      if(action==='stop'){f.runtime.counts={login:0,char:0,map:0};f.runtime.pids={login:0,char:0,map:0};}
      if(action==='start'){if(abortStartFail)throw Error('ISOLATED_ABORT_START_INTERRUPTION');generation.value++;f.runtime.counts={login:1,char:1,map:1};f.runtime.pids={login:31,char:32,map:33};}
      return {result:'COMPLETE'};
    },sql:async()=>ctx.contract.sql.map((r,i)=>({state:'AFTER',evidence:{path:r.path,sha256:r.git_blob_sha256,
      table:krmSqlSchemas(ctx.contract)[i].table,reasons:[],information_schema:[],measured_at:new Date().toISOString()}})),health:async()=>({pass:true})};
    const a=forward(ctx);if(privateDelta||retirement){delete a.applyPayload;
      if(retirement)a.applyPayload=async phase=>{
        const run=spawnSync('pwsh',['-NoProfile','-ExecutionPolicy','Bypass','-File',at(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),'-Deploy','-KrmPhase',phase,'-KrmTransaction',ctx.transactionId,'-ProductionRoot',f.root,'-OwnerTaskId',f.release.owner_task_id,'-TestMode'],{cwd:toolingRoot,windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
        const dir=at(tx,'payload/'+phase);fs.mkdirSync(dir,{recursive:true});for(const[n,b]of [['executor.stdout.log',run.stdout],['executor.stderr.log',run.stderr]])fs.writeFileSync(at(dir,n),b,{flag:'wx'});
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
test('HUNT recovery restores absent flag then Native closure validates and resumes every metadata cut',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const {inspectAbortState}=await import('../krm-abort.mjs');
  const f=await reverseFixture(t,{huntConfig:true,unchangedWeb:false}),c=inspectAbortState(f.abort);
  assert.ok(c.restorePayload.some(r=>r.current_sha256!==r.sha256));
  assert.match(fs.readFileSync(at(f.root,'ops/ro-stack/stack.config.psd1'),'utf8'),/WebHuntSafetyEnabled = \$true/);
  const result=await executeKrm(f.abort);
  assert.equal(result.result,'ABORTED');assert.deepEqual(f.lifecycle,['stop','start']);
  assert.doesNotMatch(fs.readFileSync(at(f.root,'ops/ro-stack/stack.config.psd1'),'utf8'),/WebHuntSafetyEnabled/);
  const receipt=read(at(f.tx,'abort/payload/deploy-receipt.json'));
  assert.equal(receipt.result,'RESTORED');assert.notEqual(receipt.runtime_before.DashboardPid,receipt.runtime_after.DashboardPid);
  for(const r of [...c.restoreNative,...c.restoreConfig,...c.restorePayload])
    assert.equal(fs.existsSync(at(f.root,r.path))?hash(at(f.root,r.path)):null,r.sha256);
  const {precheckHuntAbortClosure,closeHuntAbort}=await import('../krm-hunt-abort-closure.mjs');
  const {lockExecutor}=await import('../krm-release-executor.mjs');
  const {KRM_LEASE,KRM_PENDING}=await import('../krm-successor-contract.mjs');
  const {verifyFailedClosureTerminal,failedClosurePacket,verifyFailedClosurePacket,consumedFailureCount}=await import('../krm-g95-failed-closure.mjs');
  const args={...f.abort,action:'close-failed',execute:true},proof=await executeKrm({...args,action:'postapply-precheck'});
  const proofFile=f.write(f.base,'closure-approved.json',proof);Object.assign(args,{proofFile,proofSha256:hash(proofFile)});
  const files=[at(f.tx,'journal.json'),at(f.root,STATE),at(f.root,KRM_LEASE),at(f.root,KRM_PENDING)],saved=files.map(p=>[p,fs.readFileSync(p)]);
  const closure=at(f.tx,'failed-closure'),config=at(f.root,'ops/ro-stack/stack.config.psd1'),originalConfig=fs.readFileSync(config);
  fs.appendFileSync(config,'foreign');try{await assert.rejects(precheckHuntAbortClosure(args),/FILE_STATE/);}finally{fs.writeFileSync(config,originalConfig);}
  await assert.rejects(closeHuntAbort({...args,proofSha256:'0'.repeat(64)},{lock:lockExecutor}),/APPROVED_PROOF/);
  assert.equal(fs.existsSync(closure),false);
  for(const cut of ['intent','receipt','terminal','journal','state','pending','release-intent','lease','lease-released']){
    for(const [p,b]of saved)fs.writeFileSync(p,b);
    if(fs.existsSync(closure)){assert.equal(path.dirname(closure),f.tx);fs.rmSync(closure,{recursive:true});}
    await assert.rejects(closeHuntAbort({...args,afterDurable:async k=>{if(k===cut)throw Error('CUT_'+cut);}},{lock:lockExecutor}),new RegExp('CUT_'+cut));
    const result=await executeKrm(args);assert.equal(result.result,'FAILED_CLOSED');
    assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
    const journal=read(at(f.tx,'journal.json')),receipt=verifyFailedClosureTerminal(f.root,f.tx,journal,{testMode:true});
    assert.equal(receipt.product_predecessor,f.release.predecessor.product.deploy_id);
    assert.equal(read(at(f.root,STATE)).current_deploy_id,f.release.predecessor.product.deploy_id);
    const packet=failedClosurePacket(f.root,f.release.release_id,{testMode:true});
    assert.equal(verifyFailedClosurePacket(packet,r=>read(at(f.root,r.path)),{testMode:true}).transaction_id,f.release.release_id);
    assert.equal(consumedFailureCount(packet),1);assert.deepEqual(f.lifecycle,['stop','start']);
  }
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


test('G108 assets true V2 resume skips completed Native and uses new assets generation for Web',async t=>{
  const {executeKrm,executorGate}=await import('../krm-release-executor.mjs');
  const {G108_RECOVERY_REF,G108_ASSETS_PARENT,G108_ASSETS_PATHS,G108_ASSETS_PINS,g108DashboardProof}=await import('../krm-successor16-recovery.mjs');
  const {TOOLING_REF}=await import('../krm-v2-authority.mjs');const {phaseRows}=await import('../krm-executor-contract.mjs');
  const f=await consumerFixture(t,{evidenceClosure:'CURRENT_BASELINE_V1',g108Recovery:true,privateDelta:true});
  const tx=at(f.root,'.local/ro-stack/krm-transactions/'+f.release.release_id),forward=f.apply.adapterFactory;
  let first=true,assetCalls=0;
  const identity={pid:9140,started_at:'2026-10-02T02:41:39.8228265Z',executable_path:'C:/isolated/node.exe',executable_sha256:'A'.repeat(64),parent_pid:42,account:'ISOLATED'};
  f.write(f.root,'.local/ro-stack/dashboard/state.json',{pid:identity.pid,startedAt:1790908899832});
  const snapshot=()=>{const s=structuredClone(f.runtime);s.launcher_pids=[];s.lifecycle_lock_present=false;s.processes={};s.services={dashboard:structuredClone(identity)};
    for(const n of ['login','char','map'])s.processes[n]={pid:s.pids[n],started_at:'2026-10-05T00:00:00Z',executable_path:at(f.root,'.local/ro-stack/rathena/'+n+'-server.exe'),in_any_job:false};return s;};
  f.apply.adapterFactory=ctx=>{const a=forward(ctx);return {...a,snapshot:async()=>snapshot(),applyNative:async()=>{const r=await a.applyNative();r.runtime_after=snapshot();return r;},applyPayload:async phase=>{
    assert.equal(phase,'assets');assetCalls++;const rows=phaseRows(ctx.bundle,phase),bound={transaction_id:ctx.transactionId,owner_task_id:ctx.lease.owner_task_id,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,config_identity_sha256:ctx.bundle.config_identity_sha256};
    if(first){const files=rows.map(r=>{f.write(tx,'payload/assets/staged/'+r.path,fs.readFileSync(at(ctx.bundleRoot,r.source)));assert.equal(r.preimage_sha256,null);return {path:r.path,sha256:r.sha256,preimage_sha256:null,backup_path:null};});
      const child={...bound,schema_version:'krm-payload-receipt-v1',phase,manifest_sha256:ctx.bundle.manifest.sha256,files,runtime_before:{DashboardPid:9140},runtime_after:{DashboardPid:9140}};
      f.write(tx,'payload/assets/deploy-intent.json',{...child,result:'INTENT'});f.write(tx,G108_ASSETS_PINS.failure,{...child,result:'FAILED',failure_phase:'DASHBOARD_STOP',error:'DASHBOARD_STOP_GENERATION_CHANGED',files_mutated:[],files_restored:[]});throw Error('ISOLATED_LEGACY_GENERATION_FAILURE');}
    const gate=executorGate({root:f.root,transactionId:ctx.transactionId,owner:ctx.lease.owner_task_id,phase,testMode:true});assert.equal(gate.g108_dashboard.identity.pid,9140);
    const run=spawnSync('pwsh',['-NoProfile','-File',at(toolingRoot,'ops/ro-stack/deploy-dashboard-manifest.ps1'),'-Deploy','-KrmPhase',phase,'-KrmTransaction',ctx.transactionId,'-ProductionRoot',f.root,'-OwnerTaskId',ctx.lease.owner_task_id,'-TestMode'],{cwd:toolingRoot,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});assert.equal(run.status,0,run.stdout+run.stderr);
    const file=at(tx,'payload/assets/deploy-receipt.json'),r=read(file);identity.pid=r.runtime_after.DashboardPid;identity.started_at='2026-10-05T12:30:00.1234567Z';
    f.runtime.dashboard_pid=identity.pid;f.write(f.root,'.local/ro-stack/dashboard/state.json',{pid:identity.pid,startedAt:1791203400132});
    f.write(tx,'payload/assets/dashboard-start-ownership.json',{...bound,role:'dashboard',services:{dashboard:identity},dashboard_state:reference(f.root,at(f.root,'.local/ro-stack/dashboard/state.json'))});
    r.job_independence=reference(f.root,at(tx,'payload/assets/dashboard-start-ownership.json'));f.write(tx,'payload/assets/deploy-receipt.json',r);return {receipt:reference(f.root,file)};
  }};};
  await assert.rejects(executeKrm({...f.apply,action:'rollover'}),/ISOLATED_LEGACY_GENERATION_FAILURE/);
  const j=read(at(tx,'journal.json')),nativeHash=hash(at(tx,'stages/native.json')),intentHash=hash(at(tx,'stages/assets.intent.json')),oldCalls=structuredClone(f.calls);
  const assets=structuredClone(G108_ASSETS_PINS);assets.revision=j.revision;assets.state_sha256=hash(at(f.root,'.local/ro-stack/dashboard/state.json'));
  for(const p of Object.keys(assets.history))assets.history[p]=hash(at(tx,p));
  const pins={transaction_id:f.release.release_id,owner:f.release.owner_task_id,producer:f.release.cutover.executor_exact_sha,bundle_sha256:f.sealed.sha256,release_digest:f.release.digest,lease_id:j.lease.lease_id,fence:j.lease.fencing_generation};
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:KRM.web.repository,tooling_ref:TOOLING_REF,executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:f.release.cutover.executor_exact_sha,release_admissions:{[f.release.release_id]:{status:'ACTIVE',owner_task_id:f.release.owner_task_id,manifest_digest:f.release.digest,product_version:f.release.cutover.product_version}}};
  const facts={head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:f.release.executor.sha256};
  f.write(tx,'isolated-authority-facts.json',{authority,facts,g108:{pins,assets,tooling:{git_sha:'b'.repeat(40),ref:G108_RECOVERY_REF,assets_parent:G108_ASSETS_PARENT,changed:[...G108_ASSETS_PATHS]}}});first=false;
  await assert.rejects(executeKrm({...f.apply,action:'resume',afterDurable:async(point,ctx)=>{if(point==='stage:assets'){
    const p=g108DashboardProof(ctx,'web');assert.equal(p.identity.pid,9001);assert.notEqual(p.identity.pid,9140);
    const ownerFile=at(tx,'payload/assets/dashboard-start-ownership.json'),bytes=fs.readFileSync(ownerFile);fs.appendFileSync(ownerFile,' ');assert.throws(()=>g108DashboardProof(ctx,'web'));fs.writeFileSync(ownerFile,bytes);
    throw Error('ISOLATED_ASSETS_COMPLETED');}}}),/ISOLATED_ASSETS_COMPLETED/);
  assert.equal(assetCalls,2);assert.equal(f.calls.native,oldCalls.native);assert.deepEqual(f.calls.sql,oldCalls.sql);
  assert.equal(hash(at(tx,'stages/native.json')),nativeHash);assert.equal(hash(at(tx,'stages/assets.intent.json')),intentHash);
  assert.equal(read(at(tx,'recovery/g108-assets-reissue-attempt.json')).max_attempts,1);
});

// External Native/SQL/process observations are isolated doubles; producer binding,
// sealed object readers, V2 authority and handoff/stage journals are real code.
function forwardAdapter(f){
  const original=f.opts.adapterFactory;
  return ctx=>{const a=original(ctx);return {...a,applyPayload:async phase=>{
    const result=await a.applyPayload(phase),file=at(f.root,result.receipt.path),r=read(file);
    r.owner_task_id=ctx.contract.owner;
    if(phase==='web'){
      f.write(f.base,'isolated-node','SYNTHETIC_PROCESS_FACT');
      const account='ISOLATED_FIXTURE',node={pid:f.runtime.dashboard_pid,started_at:'2026-10-09T00:00:00Z',account,in_any_job:false,parent_pid:9010,executable_path:at(f.base,'isolated-node'),executable_sha256:hash(at(f.base,'isolated-node'))};
      const owner={pid:7001,started_at:'2026-10-09T00:00:00Z',account,in_any_job:true},launcher={mechanism:'LOCAL_CIM_WIN32_PROCESS_CREATE',helper_sha256:ctx.bundle.executor_tooling.find(r=>r.path==='ops/ro-stack/job-breakaway-launch.ps1').sha256,caller:owner,worker:{pid:7002,account,in_any_job:false},child:{pid:9010,account,in_any_job:false}};
      const token='c'.repeat(32),proof={schema_version:'dashboard-caller-job-v1',token,caller:{pid:7000,account},caller_job:{name:'Local\\CI824_DashboardCaller_'+token,limit_flags:8192,kill_on_job_close:true,owner,known_member:true,closed:true,owner_terminated:true},launcher,
        helper_sha256:ctx.bundle.dashboard_caller_helper.sha256,service_sha256:ctx.bundle.files.find(r=>r.path==='ops/ro-stack/dashboard-service.ps1').sha256,node,before:{...node},after_activity:{...node},caller_job_member_before:false,caller_job_member_after:false,caller_job_member:false,caller_end_survival:'PASS',ownership_state:'NO_JOB',health_uri:'http://127.0.0.1:8788/api/health',request_sha256:'b'.repeat(64)};
      const rel='payload/web/dashboard-start-ownership.json';f.write(ctx.txRoot,rel,{schema_version:'krm-dashboard-caller-ownership-v2',role:'dashboard',transaction_id:ctx.transactionId,lease_id:ctx.lease.lease_id,fencing_generation:ctx.lease.fencing_generation,bundle_sha256:ctx.bundleHash,config_identity_sha256:ctx.bundle.config_identity_sha256,launcher,services:{dashboard:node},caller_job_proof:proof,evidence_domain:'ISOLATED_PROCESS_FACTS_NOT_LIVE'});
      r.runtime_after={DashboardPid:node.pid};r.job_independence=reference(f.root,at(ctx.txRoot,rel));
    }
    f.write(f.root,result.receipt.path,r);return {receipt:reference(f.root,file)};
  }};};
}
function forwardFacts(release){
  const authority={schema_version:'canonical-deployment-authority-v2',status:'ACTIVE',repository:KRM.web.repository,tooling_ref:'refs/heads/codex/canonical-deployment-tooling-v2',executor_schema:EXECUTOR_SCHEMA,release_manifest_schema:RELEASE_SCHEMA,tooling_sha:release.cutover.executor_exact_sha,release_admissions:{[release.release_id]:{status:'ACTIVE',owner_task_id:release.owner_task_id,manifest_digest:release.digest,product_version:release.cutover.product_version}}};
  return {authority,facts:{head:authority.tooling_sha,remote_tooling_sha:authority.tooling_sha,clean:true,repository:authority.repository,fingerprint:release.executor.sha256}};
}
async function appliedForwardFixture(t){
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const {inspectRolloverPredecessor}=await import('../krm-rollover-admission.mjs');
  const {stagesFor,adoptsStage}=await import('../krm-executor-contract.mjs');
  const f=await consumerFixture(t,{reverse:true,forward:true,evidenceClosure:'ACCEPTED_BASELINE_V1'}),adapterFactory=forwardAdapter(f);
  const facts=forwardFacts(f.release);
  await executeKrm({...f.apply,action:'rollover',adapterFactory,afterDurable:async(point,ctx)=>{
    if(point==='rollover:bundle')f.write(ctx.txRoot,'isolated-authority-facts.json',facts);
  }});
  const previous=at(f.root,'.local/ro-stack/krm-transactions/'+f.release.release_id),journal=read(at(previous,'journal.json')),old=read(at(previous,'bundle/bundle.json'));
  assert.equal(journal.status,'APPLIED');
  const state=read(at(f.root,STATE));
  // Historical marker is intentionally retained, as on the actual f31 state.
  state.last_failed_transaction_closure={transaction_id:'PRIOR_FAILED_CONTROL',fencing_generation:0};f.write(f.root,STATE,state);
  const contract=structuredClone(f.contract),manifest=read(f.inputs.manifestPath),build=read(f.inputs.buildReceipt);
  contract.rollover.evidence_closure='CURRENT_BASELINE_V1';
  const candidate=at(f.base,'forward-web'),native=f.options.nativeRoot;fs.mkdirSync(candidate);
  manifest.candidate_root=candidate;manifest.candidate_id='ISOLATED_FORWARD';
  for(const r of manifest.files){
    const bytes=fs.readFileSync(at(f.root,r.path));f.write(candidate,r.path,r.path.endsWith('/app.js')?'FORWARD_FIXED_WEB':bytes);
    r.production_preimage='PRESENT';r.production_preimage_sha256=hash(at(f.root,r.path));
    r.sha256=r.candidate_sha256=hash(at(candidate,r.path));r.size=fs.statSync(at(candidate,r.path)).size;
  }
  const cfg=contract.rollover.config;cfg.mode='ADOPT';cfg.preimage_sha256=cfg.sha256=cfg.source_sha256=hash(at(f.root,cfg.path));
  f.write(candidate,cfg.path,fs.readFileSync(at(f.root,cfg.path)));
  contract.rollover.native_config_preimages=old.native.filter(r=>r.path.includes('/conf/')&&!r.path.endsWith('/persistent_agent_commands.json')).map(r=>({path:r.path,sha256:r.sha256,action:'RESTORE_PREIMAGE'}));
  f.write(native,'map-server.exe','FORWARD_FIXED_NATIVE');git(native,'add','--','map-server.exe');git(native,'commit','-q','-m','isolated forward Native delta');
  const ns=git(native,'rev-parse','HEAD').toString().trim();contract.native.accepted_source_sha=ns;contract.native_build.source_sha=ns;build.native_git_sha=ns;build.native_build=contract.native_build;
  build.artifacts.find(r=>r.path==='map-server.exe').sha256=hash(at(native,'map-server.exe'));
  for(const r of build.config_artifacts)r.source_git_sha=ns;
  contract.web.accepted_source_sha='b'.repeat(40);manifest.web_git_sha=manifest.candidate_commit=contract.web.accepted_source_sha;manifest.candidate_native_commit=ns;
  manifest.total_payload_bytes=manifest.files.reduce((n,r)=>n+r.size,0);manifest.manifest_digest=manifestDigest(manifest);
  const spec={terminal:'APPLIED',transaction_id:journal.transaction_id,owner_task_id:contract.owner,lease_id:journal.lease.lease_id,
    bundle_sha256:journal.bundle_sha256,journal_sha256:hash(at(previous,'journal.json')),journal_revision:journal.revision,release:old.release,web_overlays:[]};
  contract.rollover.predecessor=spec;
  const release=structuredClone(f.options.binding.release);release.release_id='ISOLATED_FORWARD';release.sources.native.sha=ns;release.sources.web.sha=contract.web.accepted_source_sha;
  release.predecessor.transaction={transaction_id:journal.transaction_id,status:'APPLIED',fence:journal.lease.fencing_generation,revision:journal.revision,receipt_sha256:spec.journal_sha256};
  for(const r of release.inventory){const web=manifest.files.find(x=>x.path===r.path);r.sha256=web?web.sha256:hash(at(native,r.path.slice('.local/ro-stack/rathena/'.length)));r.size=web?web.size:fs.statSync(at(native,r.path.slice('.local/ro-stack/rathena/'.length))).size;}
  release.changes=release.inventory.map(r=>({path:r.path,operation:'REPLACE',before_sha256:hash(at(f.root,r.path)),after_sha256:r.sha256}));
  const producer=sealReleaseData(release),manifestPath=f.write(f.base,'forward-manifest.json',manifest),buildReceipt=f.write(f.base,'forward-build.json',build),releaseFile=f.write(f.base,'forward-producer.json',producer);
  contract.binding={manifest_sha256:hash(manifestPath),native_build_sha256:hash(buildReceipt),predecessor:producer.predecessor,release_manifest_digest:producer.digest};
  const contractFile=f.write(f.base,'forward-contract.json',contract),inputs={contractFile,contractSha256:hash(contractFile),releaseFile,releaseSha256:hash(releaseFile),manifestPath,manifestSha256:hash(manifestPath),buildReceipt,buildSha256:hash(buildReceipt),owner:contract.owner};
  const binding=loadKrmSealBinding(inputs),baseline=()=>inspectRolloverPredecessor(f.root,manifest,contract,producer);
  const options={...f.options,manifestPath,buildReceipt,output:at(f.base,'forward-sealed'),binding,testAdapters:{...f.options.testAdapters,web:()=>({PRESTAGE_COMPLETE:true}),baseline,build:()=>build}};
  const sealed=await sealKrmBundle(options),opened=verifyBundle(sealed.bundle,sealed.sha256,f.root,true);
  const final=sealReleaseData({...producer,cutover:{...f.release.cutover,product_version:'fixture-forward-v1',sql_identity:dataHash(opened.bundle.sql),config_identity:dataHash(opened.bundle.config),mutation_scope:[...new Set(stagesFor(opened.bundle).filter(s=>!adoptsStage(opened.bundle,s)).map(s=>s.startsWith('sql-')?'SQL':s.toUpperCase()))].sort(),rollback:{...f.release.cutover.rollback,preimages_sha256:dataHash(opened.bundle.rollback)},bundle_sha256:sealed.sha256}});
  const finalFile=f.write(f.base,'forward-final.json',final),args={...f.apply,transactionId:final.release_id,releaseFile:finalFile,releaseSha256:hash(finalFile),bundleFile:sealed.bundle,bundleSha256:sealed.sha256,adapterFactory};
  return {...f,previous,old,journal,state,contract,producer,manifest,baseline,inputs,options,sealed,opened,final,args,facts:forwardFacts(final)};
}

test('APPLIED forward V2 seals actual applied preimages and resumes every ordered handoff cut',async t=>{
  const {executeKrm}=await import('../krm-release-executor.mjs');const {assertBundleRelease}=await import('../krm-v2-authority.mjs');
  const {KRM_LEASE,KRM_PENDING}=await import('../krm-successor-contract.mjs');
  const f=await appliedForwardFixture(t),before=structuredClone(f.calls),lastGood=f.state.current_deploy_id;
  assertBundleRelease(f.final,f.opened.bundle,f.sealed.sha256,f.opened.manifest,f.opened.bundleRoot,f.opened.binding);
  assert.equal(f.final.predecessor.product.deploy_id,lastGood);assert.deepEqual(f.final.cutover.mutation_scope,['NATIVE','WEB']);
  const cuts=['rollover:intent','rollover:bundle','rollover:journal','rollover:lease','rollover:pending','rollover:state','rollover:complete'];
  let next=0;const facts=f.facts;
  const afterDurable=async(point,ctx)=>{
    if(point==='rollover:bundle'&&!fs.existsSync(at(ctx.txRoot,'isolated-authority-facts.json')))f.write(ctx.txRoot,'isolated-authority-facts.json',facts);
    if(point===cuts[next]){next++;throw Error('ISOLATED_ORDERED_CUT');}
  };
  while(next<cuts.length)await assert.rejects(executeKrm({...f.args,action:'rollover',afterDurable}),/ISOLATED_ORDERED_CUT/);
  const result=await executeKrm({...f.args,action:'resume'});assert.equal(result.result,'APPLIED_AWAITING_ACCEPTANCE');
  const lease=read(at(f.root,KRM_LEASE)),pending=read(at(f.root,KRM_PENDING)),state=read(at(f.root,STATE));
  assert.equal(lease.lease_id,f.journal.lease.lease_id);assert.equal(lease.fencing_generation,f.journal.lease.fencing_generation+1);
  assert.equal(lease.owner_task_id,f.contract.owner);assert.equal(pending.transaction_id,f.final.release_id);assert.equal(state.current_deploy_id,lastGood);
  assert.equal(read(at(f.previous,'journal.json')).status,'APPLIED');assert.equal(fs.existsSync(at(f.previous,'final-receipt.json')),false);
  assert.deepEqual(f.calls.sql,before.sql);assert.equal(f.calls.assets,before.assets);assert.equal(f.calls.native,before.native+1);assert.equal(f.calls.web,before.web+1);
  const calls=structuredClone(f.calls);await executeKrm({...f.args,action:'resume'});assert.deepEqual(f.calls,calls);
  await assert.rejects(executeKrm({...f.args,action:'acceptance'}));await assert.rejects(executeKrm({...f.args,action:'finalize'}));
  await assert.rejects(executeKrm({...f.args,action:'acceptance',...f.acceptance()}),/ACCEPTANCE_IDENTITY/);
  await assert.rejects(executeKrm({...f.apply,action:'resume',adapterFactory:f.args.adapterFactory}));assert.deepEqual(f.calls,calls);
  assert.equal(read(at(f.root,STATE)).current_deploy_id,lastGood);
  const {identities}=await import('../krm-executor-contract.mjs'),dir=at(f.base,'forward-acceptance');fs.mkdirSync(dir);
  const accepted={schema_version:'krm-acceptance-v1',transaction_id:f.final.release_id,lease_id:lease.lease_id,
    bundle_sha256:f.sealed.sha256,release:identities(f.contract),gates:{}};
  for(const key of ['functional','browser','user_visual']){
    const file=f.write(dir,key+'.json',{pass:true,transaction_id:f.final.release_id,release:accepted.release,evidence_domain:'ISOLATED_ACCEPTANCE_FACTS_NOT_LIVE'});
    accepted.gates[key]={pass:true,evidence:reference(dir,file)};
  }
  const acceptanceFile=f.write(dir,'acceptance.json',accepted),approval={acceptanceFile,acceptanceSha256:hash(acceptanceFile)};
  assert.equal((await executeKrm({...f.args,action:'health'})).result,'HEALTH_PASS');
  assert.equal((await executeKrm({...f.args,action:'acceptance',...approval})).result,'ACCEPTANCE_VERIFIED');
  await executeKrm({...f.args,action:'finalize',...approval});
  assert.equal(read(at(f.root,STATE)).current_deploy_id,f.final.release_id);assert.deepEqual(f.calls,calls);
});

test('APPLIED forward rejects foreign owner lease fence stale journal preimages missing stage and old acceptance',async t=>{
  const f=await appliedForwardFixture(t),{verifyAppliedForwardPredecessor}=await import('../krm-rollover-admission.mjs');
  const {verifyReference}=await import('../krm-executor-contract.mjs'),{KRM_LEASE,KRM_PENDING}=await import('../krm-successor-contract.mjs');
  const base={release:f.producer,spec:f.contract.rollover.predecessor,bundle:f.old,journal:f.journal,lease:read(at(f.root,KRM_LEASE)),pending:read(at(f.root,KRM_PENDING)),state:read(at(f.root,STATE))};
  for(const mutate of [x=>x.lease.owner_task_id='foreign',x=>x.lease.lease_id='foreign',x=>x.lease.fencing_generation++,x=>x.journal.revision++,x=>delete x.journal.stages.native,x=>x.pending.fencing_generation++,x=>x.state.current_deploy_id=x.journal.transaction_id,x=>x.release.predecessor.product.inventory_sha256='0'.repeat(64)]){
    const x=structuredClone(base);mutate(x);assert.throws(()=>verifyAppliedForwardPredecessor({...x,load:r=>verifyReference(f.root,r)}));
  }
  const original=fs.readFileSync(f.inputs.contractFile);
  try{for(const mutate of [c=>c.rollover.predecessor.owner_task_id='foreign',c=>c.rollover.predecessor.journal_revision++,c=>c.rollover.predecessor.terminal='FINALIZED',c=>c.rollover.config.mode='APPLY',c=>c.rollover.evidence_closure='ACCEPTED_BASELINE_V1']){
    const c=structuredClone(f.contract);mutate(c);f.write(f.base,'forward-contract.json',c);
    assert.throws(()=>loadKrmSealBinding({...f.inputs,contractSha256:hash(f.inputs.contractFile)}),/PREDECESSOR/);
  }}finally{fs.writeFileSync(f.inputs.contractFile,original);}
  const row=f.old.files.find(r=>r.path.endsWith('/app.js')),file=at(f.root,row.path),bytes=fs.readFileSync(file);
  try{fs.writeFileSync(file,'STALE_PREIMAGE');assert.throws(f.baseline,/FILE_/);}finally{fs.writeFileSync(file,bytes);}
  const stageFile=at(f.root,f.journal.stages.native.path),stageBytes=fs.readFileSync(stageFile);
  try{fs.writeFileSync(stageFile,'{}');assert.throws(f.baseline);}finally{fs.writeFileSync(stageFile,stageBytes);}
  assert.equal(read(at(f.root,KRM_LEASE)).transaction_id,f.journal.transaction_id);
});

test('finite archive true producer enforces exact closure caps before output and reader rejects altered plan',async t=>{
  const f=await consumerFixture(t,{evidenceClosure:'ACCEPTED_BASELINE_V1'});
  const {verifyFiniteArchive}=await import('../krm-finite-archive.mjs');const {verifyReference,verifyPredecessorObjects}=await import('../krm-executor-contract.mjs');
  const b=f.opened.bundle,root=f.opened.bundleRoot,context=verifyPredecessorObjects(b,root),load=r=>verifyReference(context,r);
  const metrics=verifyFiniteArchive(b,root,f.contract,load);for(const k of ['physical_bytes','objects','references'])assert.ok(metrics[k]<=f.contract.rollover.archive_limits[k]);
  for(const k of ['physical_bytes','objects','references']){
    const bad=structuredClone(f.contract);bad.rollover.archive_limits[k]=metrics[k]-1;assert.throws(()=>verifyFiniteArchive(b,root,bad,load),/KRM_FINITE_ARCHIVE_CAP/);
  }
  for(const mutate of [x=>x.predecessor.history=x.predecessor.history.filter(r=>!r.original_path.endsWith('/bundle/bundle.json')),x=>x.predecessor.history.find(r=>r.original_path.endsWith('/bundle/bundle.json')).sha256='0'.repeat(64),x=>x.predecessor.history.push({...x.predecessor.history[0],original_path:'unrelated/history.json'}),x=>delete x.archive_plan,x=>x.archive_plan.metadata_reserve_bytes++,x=>x.archive_plan.baseline_references.pop(),x=>x.archive_plan.baseline_references.push({path:'irrelevant',sha256:'A'.repeat(64)}),
    x=>x.archive_plan.baseline_references[0].sha256='0'.repeat(64),x=>x.archive_plan.files.pop(),x=>x.archive_plan.files[0].sha256='0'.repeat(64)]){
    const bad=structuredClone(b);mutate(bad);assert.throws(()=>verifyFiniteArchive(bad,root,f.contract,load),/KRM_FINITE_ARCHIVE_/);
  }
  const unrelated='unrelated-old-history.bin';fs.writeFileSync(at(root,unrelated),'not a consumer');
  try{assert.throws(()=>verifyFiniteArchive(b,root,f.contract,load),/KRM_FINITE_ARCHIVE_EXTRA_PHYSICAL_FILE/);}finally{fs.unlinkSync(at(root,unrelated));}
  const originalNow=performance.now;let before,after,actual;
  performance.now=()=>0;
  try{
    const options={...f.options,output:at(f.base,'same-batch-after-history')};
    before=await sealKrmBundle({...options,archivePlanOnly:true});
    for(let n=0;n<4;n++)for(const kind of ['payload','rollback'])f.write(f.root,'.local/ro-stack/krm-transactions/UNRELATED_'+n+'/'+kind+'/old.bin',Buffer.alloc(256*1024,n));
    after=await sealKrmBundle({...options,archivePlanOnly:true});
    for(const k of ['physical_bytes','objects','references'])assert.equal(before.archive_plan[k],after.archive_plan[k],k+' remains fixed after unrelated ancestors and payload/rollback growth');
    actual=await sealKrmBundle(options);const readback=verifyBundle(actual.bundle,actual.sha256,f.root,true);
    assert.equal(readback.bundle.archive_plan.physical_bytes,after.archive_plan.physical_bytes);
    console.log('G124_UNRELATED_HISTORY_TRUE_SEAL '+JSON.stringify({before:before.archive_plan.physical_bytes,after:after.archive_plan.physical_bytes,
      objects:after.archive_plan.objects,references:after.archive_plan.references,added_history_bytes:4*2*256*1024,physical_write_and_reader:'PASS'}));
  }finally{performance.now=originalNow;}
  const limited=structuredClone(f.contract);limited.rollover.archive_limits.physical_bytes=metrics.physical_bytes-4096;f.write(f.base,'producer-contract-input.json',limited);
  const inputs={...f.inputs,contractSha256:hash(f.inputs.contractFile)},output=at(f.base,'cap-rejected-output');
  await assert.rejects(sealKrmBundle({...f.options,output,binding:loadKrmSealBinding(inputs)}),/KRM_FINITE_ARCHIVE_CAP/);
  assert.equal(fs.existsSync(output),false,'cap failure precedes mkdir');
  const absent=structuredClone(f.contract);delete absent.rollover.archive_limits;f.write(f.base,'producer-contract-input.json',absent);
  const missingOutput=at(f.base,'missing-plan-limits-output');
  await assert.rejects(sealKrmBundle({...f.options,output:missingOutput,binding:loadKrmSealBinding({...f.inputs,contractSha256:hash(f.inputs.contractFile)})}),/KRM_FINITE_ARCHIVE_LIMITS_REQUIRED/);
  assert.equal(fs.existsSync(missingOutput),false,'missing limits precedes mkdir');
  console.log('G124_TRUE_FINITE_ARCHIVE '+JSON.stringify({...metrics,metadata_overhead:'included in physical_bytes including final bundle and embedded plan',production_touched:false}));
});





test('finite archive true asset_delta producer plans writes and reads both component manifests and rejects wide caps before output',async t=>{
  const f=await consumerFixture(t,{evidenceClosure:'ACCEPTED_BASELINE_V1',privateDelta:true});
  const b=f.opened.bundle;assert.equal(b.asset_delta.added.length,1);
  for(const key of ['previous','candidate']){
    const r=b.asset_component[key];assert.equal(r.path,'assets/'+key+'-manifest.json');
    assert.equal(hash(at(f.opened.bundleRoot,r.path)),r.sha256);
    assert.ok(b.archive_plan.files.some(x=>x.path===r.path&&x.sha256.toLowerCase()===r.sha256.toLowerCase()));
  }
  const dry=await sealKrmBundle({...f.options,output:at(f.base,'asset-delta-readonly-plan'),archivePlanOnly:true});
  assert.equal(dry.output_created,false);assert.equal(fs.existsSync(at(f.base,'asset-delta-readonly-plan')),false);
  for(const k of ['physical_bytes','objects','references']){
    const wide=structuredClone(f.contract);wide.rollover.archive_limits[k]+=k==='physical_bytes'?dry.archive_plan.metadata_reserve_bytes+1024:1;
    f.write(f.base,'producer-contract-input.json',wide);const output=at(f.base,'wide-cap-'+k);
    const options={...f.options,output,binding:loadKrmSealBinding({...f.inputs,contractSha256:hash(f.inputs.contractFile)})};
    await assert.rejects(sealKrmBundle(options),/KRM_FINITE_ARCHIVE_CAP_PLAN_UNRELATED/);assert.equal(fs.existsSync(output),false);
  }
  console.log('G124_TRUE_ASSET_DELTA_BRANCH '+JSON.stringify({physical_bytes:b.archive_plan.physical_bytes,objects:b.archive_plan.objects,
    references:b.archive_plan.references,component_manifest_count:2,planOnly_write_verifyBundle:'PASS',wide_caps_before_mkdir:'3/3 PASS',production_touched:false}));
});
