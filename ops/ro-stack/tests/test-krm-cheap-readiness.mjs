import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {KRM} from '../krm-release-identity.mjs';
import {digest} from '../legacy-production-baseline.mjs';
import {assertKrmEntryDependencies,KRM_ENTRY_DEPENDENCIES,precheckKrmRelease} from '../krm-release-precheck.mjs';

function plant(root){
  for(const rel of KRM_ENTRY_DEPENDENCIES){
    const file=path.join(root,...rel.split('/'));
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,'{}\n');
  }
}
function tempRoot(){
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'krm-cheap-')));
}
function manifest(mark){
  return {promotion_mode:KRM.mode,web_git_sha:KRM.web.accepted_source_sha,candidate_commit:KRM.web.accepted_source_sha,
    candidate_native_commit:KRM.native.accepted_source_sha,asset_git_sha:KRM.assets.git_sha,asset_release:KRM.assets.release_tag,
    asset_package_sha256:KRM.assets.package_sha256,asset_manifest_sha256:KRM.assets.manifest_sha256,
    files:[{path:'isolated/'+mark+'.txt',sha256:'ab'.repeat(32),size:1,source_class:'GIT_SOURCE'}]};
}
async function once(mark,sink){
  const base=tempRoot(),production=path.join(base,'runtime'),deps=path.join(base,'deps'),manifestPath=path.join(base,'manifest-'+mark+'.json');
  if(sink)sink.base=base;
  try{
    fs.mkdirSync(production);plant(deps);
    fs.writeFileSync(manifestPath,JSON.stringify(manifest(mark)));
    const stateRel='.local/ro-stack/production-deployment-state.json',statePath=path.join(production,...stateRel.split('/'));
    fs.mkdirSync(path.dirname(statePath),{recursive:true});
    const state={baseline_mode:'GITHUB_FIRST',deployment_disposition:'PROMOTED',production_drift:'CLOSED',current_web_git_sha:KRM.baseline.web_sha,current_native_git_sha:KRM.baseline.native_sha};
    fs.writeFileSync(statePath,JSON.stringify(state));
    const calls=[];
    const fake=(name,value)=>()=>{calls.push(name);return value;};
    const testAdapters={web:fake('web',{PRESTAGE_COMPLETE:true}),baseline:fake('baseline',{state,stateHash:digest(statePath),rollback:{ready:true}}),
      nativeSource:fake('nativeSource',{}),build:fake('build',{tests_run:[]}),tooling:fake('tooling',{git_sha:'4'.repeat(40),ref:KRM.tooling_ref}),
      capabilities:fake('capabilities',{pass:true}),sql:fake('sql',{pass:true}),
      runtime:fake('runtime',{pass:true,counts:{login:1,char:1,map:1},dashboard_pid:1,database_pid:1,openkore_runtime_count:0,procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'}})};
    if(sink?.drop){fs.rmSync(path.join(deps,...sink.drop.split('/')));testAdapters.dependencyRoot=deps;}
    const result=await precheckKrmRelease({manifestPath,productionRoot:production,nativeRoot:production,buildReceipt:manifestPath,owner:KRM.owner,rollover:false,testMode:true,testAdapters});
    return {calls,result,lease:false};
  }finally{fs.rmSync(base,{recursive:true,force:true});}
}

test('cheap readiness rejects a missing tracked dependency before admission',async()=>{
  const bundle=fs.readFileSync(new URL('../krm-release-bundle.mjs',import.meta.url),'utf8');
  const block=bundle.slice(bundle.indexOf('const executorFiles='),bundle.indexOf('.map(p=>'));
  const helpers=[...block.matchAll(/'([^']+)'/g)].map(match=>'ops/ro-stack/'+match[1]);
  helpers.push('ops/ro-stack/dashboard-caller-job.ps1','ops/ro-stack/krm-abort.mjs','ops/ro-stack/krm-abort-lineage.mjs');
  for(const rel of helpers)assert.equal(KRM_ENTRY_DEPENDENCIES.includes(rel),true,rel);
  const base=tempRoot();
  try{
    const deps=path.join(base,'deps'),production=path.join(base,'runtime');
    fs.mkdirSync(production);plant(deps);
    const missing='docs/project-control/production-capabilities.json';
    fs.rmSync(path.join(deps,...missing.split('/')));
    const calls=[];
    await assert.rejects(precheckKrmRelease({manifestPath:path.join(base,'missing.json'),productionRoot:production,nativeRoot:production,buildReceipt:path.join(base,'build.json'),owner:KRM.owner,testMode:true,testAdapters:{dependencyRoot:deps,web(){calls.push('web');}}}),error=>{
      assert.equal(error.path,missing);assert.equal(error.expected,'present');assert.equal(error.actual,'absent');return true;});
    assert.deepEqual(calls,[]);
    plant(deps);
    const helper='ops/ro-stack/dashboard-caller-job.ps1';
    fs.rmSync(path.join(deps,...helper.split('/')));
    await assert.rejects(async()=>assertKrmEntryDependencies(deps),error=>{
      assert.equal(error.path,helper);assert.equal(error.expected,'present');assert.equal(error.actual,'absent');return true;});
    await assert.rejects(precheckKrmRelease({manifestPath:path.join(base,'missing.json'),productionRoot:production,nativeRoot:production,buildReceipt:path.join(base,'build.json'),owner:KRM.owner,testMode:true,testAdapters:{dependencyRoot:deps,web(){calls.push('web');}}}),error=>error.path===helper);
    assert.deepEqual(calls,[]);
    assert.equal(fs.existsSync(path.join(production,'.local/ro-stack/production-deployment-lease/lease.json')),false);
  }finally{fs.rmSync(base,{recursive:true,force:true});}
});

test('TWO_MANIFEST_VARIANTS: cheap readiness accepts two manifest variants once each',async()=>{
  const alpha=manifest('alpha'),beta=manifest('beta');
  assert.equal(alpha.web_git_sha,beta.web_git_sha);
  assert.equal(alpha.asset_manifest_sha256,beta.asset_manifest_sha256);
  assert.notEqual(alpha.files[0].path,beta.files[0].path);
  const first=await once('alpha');
  const second=await once('beta');
  assert.deepEqual(first.calls,['web','baseline','nativeSource','build','tooling','capabilities','sql','runtime']);
  assert.deepEqual(second.calls,first.calls);
  assert.equal(first.result.production_touched,false);
  assert.equal(second.result.production_touched,false);
  assert.equal(first.result.eligible,true,JSON.stringify(first.result.errors));
  assert.equal(second.result.eligible,true,JSON.stringify(second.result.errors));
});

test('once removes its temp base when the dependency check throws',async()=>{
  const sink={drop:'docs/project-control/production-capabilities.json'};
  await assert.rejects(()=>once('cleanup-fail',sink),error=>{
    assert.equal(error.path,sink.drop);assert.equal(error.expected,'present');assert.equal(error.actual,'absent');return true;});
  assert.equal(typeof sink.base,'string');
  assert.equal(fs.existsSync(sink.base),false);
});
