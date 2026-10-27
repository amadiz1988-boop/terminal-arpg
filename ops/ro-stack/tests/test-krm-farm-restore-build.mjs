import { expandNativeSource } from '../../../scripts/lib/pa-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {FARM_RESTORE_PROFILE,FARM_RESTORE_PINS,FARM_RESTORE_RUNTIME,SCOPED_CONFIG,
  scopedProfile,scopedCoverage,farmRestorePatchText,verifyFarmRestoreTestSources} from '../krm-scoped-native-build.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
import {krmNativeConfigPaths} from '../krm-release-identity.mjs';
import {verifyKrmBuildTestCoverage} from '../krm-release-precheck.mjs';
const fixture=()=>({native:{accepted_source_sha:'a'.repeat(40),release_ref:'refs/heads/fixture'},
  rollover:{native_mode:'APPLY',predecessor:{release:{native_sha:FARM_RESTORE_PINS.baseline_source}}},
  native_build:{schema_version:1,profile:FARM_RESTORE_PROFILE,source_sha:'a'.repeat(40),baseline_sha:FARM_RESTORE_PINS.baseline_source,
    parent_sha:FARM_RESTORE_PINS.parent,test_source_sha:FARM_RESTORE_PINS.test_source,release_ref:'refs/heads/fixture',
    config_paths:[...SCOPED_CONFIG],changed_runtime_paths:[...FARM_RESTORE_RUNTIME],changed_config_paths:[],
    evidence:Object.fromEntries(['baseline','build','provenance','patch','restore_patch','disposition','intent','three_fixes','guard','capacity_plan']
      .map(k=>[k,FARM_RESTORE_PINS[k]||'b'.repeat(64)]))}});
test('FarmRestore version binds 813a and retains all five config paths through consumer',()=>{
  const c=fixture();assert.equal(scopedProfile(c).profile,FARM_RESTORE_PROFILE);assert.deepEqual(krmNativeConfigPaths(c),SCOPED_CONFIG);
});
for(const [name,change] of [
  ['wrong baseline',c=>c.native_build.baseline_sha='c'.repeat(40)],
  ['missing state file',c=>c.native_build.changed_runtime_paths.splice(1,1)],
  ['wrong source',c=>c.native_build.source_sha='c'.repeat(40)],
  ['wrong test source',c=>c.native_build.test_source_sha='c'.repeat(40)],
  ['wrong parent',c=>c.native_build.parent_sha='c'.repeat(40)],
  ['ADOPT',c=>c.rollover.native_mode='ADOPT'],
  ['config delta',c=>c.native_build.changed_config_paths.push('db/re/mob_db.yml')],
  ['missing mob',c=>c.native_build.config_paths.pop()],
  ['changed patch',c=>c.native_build.evidence.restore_patch='0'.repeat(64)],
  ['changed test',c=>c.native_build.evidence.intent='0'.repeat(64)],
  ['changed baseline receipt',c=>c.native_build.evidence.baseline='0'.repeat(64)],
  ['missing guard',c=>delete c.native_build.evidence.guard]
])test('FarmRestore profile rejects '+name,()=>{const c=fixture();change(c);assert.throws(()=>scopedProfile(c),/KRM_SCOPED_FARM_/);});
test('Patch equality preserves whitespace and hunk context while admitting only offset/blob changes',()=>{
  const a='diff --git a/f b/f\nindex 111..222 100644\n@@ -1,2 +3,2 @@ f\n-"one"\n+"two words"\n';
  const shifted=a.replace('111..222','333..444').replace('-1,2 +3,2','-9,2 +11,2');
  assert.equal(farmRestorePatchText(Buffer.from(a)),farmRestorePatchText(Buffer.from(shifted)));
  assert.notEqual(farmRestorePatchText(Buffer.from(a)),farmRestorePatchText(Buffer.from(a.replace('two words','twowords'))));
  assert.notEqual(farmRestorePatchText(Buffer.from(a)),farmRestorePatchText(Buffer.from(a.replace('+3,2','+3,3'))));
});
const input=process.env.KRM_FARM_RESTORE_INPUT;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
// Explicitly opted-in read-only actual artifact import. Only tiny JSON negative
// inputs are generated; all Native binaries/source and evidence stay untouched.
test('FarmRestore actual import, source/test binding and rejection matrix',{skip:!input},async t=>{
  assert.ok(process.env.KRM_FARM_STORAGE_PLAN,'capacity preflight plan required');
  execFileSync(process.execPath,[process.env.KRM_STORAGE_GUARD||path.resolve('scripts/storage-budget-guard.mjs'),'--plan',process.env.KRM_FARM_STORAGE_PLAN],{cwd:process.cwd(),stdio:'pipe'});
  const temp=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'krm-farm-import-'));
  t.after(()=>{try{fs.rmSync(temp,{recursive:true,force:true});}catch(e){throw Error('FIXTURE_CLEANUP_FAILED '+temp+':'+e.message);}});
  const original=read(input),raw=fs.readFileSync(input);
  const options={owner:original.owner_task_id,sha:original.contract.native.accepted_source_sha};
  let sequence=0;
  const run=i=>{const file=path.join(temp,'input-'+sequence+++'.json'),bytes=Buffer.from(JSON.stringify(i));fs.writeFileSync(file,bytes);
    return importExistingNativeBuild(file,hash(bytes),options);};
  const edit=(i,key,mutate)=>{const value=read(i.evidence[key].path);mutate(value);const file=path.join(temp,key+'-'+sequence+++'.json'),bytes=Buffer.from(JSON.stringify(value));
    fs.writeFileSync(file,bytes);i.evidence[key]={path:file,sha256:hash(bytes)};i.contract.native_build.evidence[key]=hash(bytes);
    if(key==='build')edit(i,'provenance',v=>v.build=i.evidence.build);};
  await t.test('real receipt imports and both direct consumers revalidate without copying or compiling',()=>{
    const b=importExistingNativeBuild(input,hash(raw),options);
    assert.equal(b.native_git_sha,options.sha);assert.ok(scopedCoverage(b));assert.ok(verifyKrmBuildTestCoverage(b));
    assert.equal(b.artifacts.length,3);assert.equal(b.config_artifacts.length,5);assert.equal(b.symbols.path,'map-server.pdb');
    assert.equal(b.native_rebuilt,false);assert.equal(b.tests_executed_by_importer,false);
    assert.equal(inspectExistingNativeBuild(b,original.roots.native,original.contract),b);
  });
  const cases=[
    ['missing state in provenance',i=>edit(i,'provenance',v=>v.changedPaths=v.changedPaths.filter(x=>!x.endsWith('state.cpp'))),/FARM_PROVENANCE/],
    ['missing source input',i=>edit(i,'provenance',v=>v.files.pop()),/FARM_SOURCE_INPUT_SET/],
    ['source bytes changed',i=>edit(i,'provenance',v=>v.files[0].sha256='0'.repeat(64)),/FARM_SOURCE_INPUT_CHANGED/],
    ['patch chain tampered',i=>edit(i,'provenance',v=>v.patchChain[1].stablePatchId='0'.repeat(40)),/FARM_PATCH_CHAIN/],
    ['patch reference tampered',i=>i.evidence.restore_patch.sha256='0'.repeat(64),/FARM_EVIDENCE_PIN/],
    ['test reference tampered',i=>i.evidence.intent.sha256='0'.repeat(64),/FARM_EVIDENCE_PIN/],
    ['build source changed',i=>edit(i,'build',v=>v.source='0'.repeat(40)),/FARM_BUILD/],
    ['build failed',i=>edit(i,'build',v=>v.exitCode=1),/FARM_BUILD/],
    ['full rebuild target',i=>edit(i,'build',v=>v.argv[0]='rAthena.sln'),/FARM_BUILD/],
    ['binary hash changed',i=>edit(i,'build',v=>v.artifacts[0].sha256='0'.repeat(64)),/REFERENCE_CHANGED/],
    ['PDB hash changed',i=>edit(i,'build',v=>v.artifacts[1].sha256='0'.repeat(64)),/REFERENCE_CHANGED/],
    ['PDB missing',i=>edit(i,'build',v=>v.artifacts.pop()),/FARM_ARTIFACT_SET/],
    ['raw log changed',i=>edit(i,'build',v=>v.stdout.sha256='0'.repeat(64)),/REFERENCE_CHANGED/],
    ['guard failed',i=>edit(i,'guard',v=>v.result='FAIL'),/FARM_CAPACITY/],
    ['guard output root wrong',i=>edit(i,'capacity_plan',v=>v.outputRoot=temp),/FARM_CAPACITY/],
    ['retained config omitted',i=>edit(i,'provenance',v=>v.retained.pop()),/FARM_RETAINED_PROVENANCE/],
    ['foreign owner',i=>i.owner_task_id='OTHER',/FARM_OWNER_ROOTS/]
  ];
  for(const [name,mutate,error] of cases)await t.test(name,()=>{const i=structuredClone(original);mutate(i);assert.throws(()=>run(i),error);});
  await t.test('changed tested function or restart guard cannot reuse accepted tests',()=>{
    const get=(root,sha)=>expandNativeSource(execFileSync('git',['show',sha+':src/map/persistent_agent.cpp'],{cwd:root,encoding:'utf8',maxBuffer:8*2**20}),root,'src/map/persistent_agent.cpp',sha,true).replace(/\r\n/g,'\n');
    const current=get(original.roots.native,options.sha),tested=get(original.roots.test_source,FARM_RESTORE_PINS.test_source),parent=get(original.roots.native,FARM_RESTORE_PINS.parent);
    assert.ok(verifyFarmRestoreTestSources(current,tested,parent));
    assert.throws(()=>verifyFarmRestoreTestSources(current,tested.replace('void process_stop_farm(', 'void changed_stop('),parent),/FARM_TEST_REGION/);
    assert.throws(()=>verifyFarmRestoreTestSources(current,tested.replace('// A safety disposition survives process restart','// changed load'),parent),/FARM_TEST_REGION/);
  });
});
