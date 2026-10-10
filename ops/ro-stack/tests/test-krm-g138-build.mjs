import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {G138_PROFILE,G138_PINS,G138_RUNTIME,G138_TEST_PATH,G138_CONFIG,G138_ARTIFACTS,G138_BASELINE,
  g138Profile,assertG138ArtifactBindings} from '../krm-g138-build.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
import {isScopedProfile,scopedProfile,scopedCoverage,assertScopedBaseline} from '../krm-scoped-native-build.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const contract=()=>({owner:'G124_G138_DIRECT_IMPORT_FIXTURE',native:{repository:G138_PINS.repository,
  accepted_source_sha:G138_PINS.source,release_ref:G138_PINS.ref},rollover:{native_mode:'APPLY',
    predecessor:{release:{native_sha:G138_PINS.baseline}}},native_build:{schema_version:1,profile:G138_PROFILE,
    source_sha:G138_PINS.source,source_tree:G138_PINS.tree,baseline_sha:G138_PINS.baseline,parent_sha:G138_PINS.baseline,
    release_ref:G138_PINS.ref,config_paths:[...G138_CONFIG],changed_runtime_paths:[...G138_RUNTIME],
    changed_test_paths:[G138_TEST_PATH],changed_config_paths:[],evidence:{...G138_PINS.evidence}}});
test('G138 exact profile uses existing scoped routing',()=>{
  const c=contract();assert.equal(isScopedProfile(G138_PROFILE),true);assert.equal(scopedProfile(c),c.native_build);
});
test('G138 evidence pins are complete SHA256 values',()=>{for(const h of Object.values(G138_PINS.evidence))assert.match(h,/^[a-f0-9]{64}$/);});
for(const [name,change] of [
  ['Native source',c=>c.native.accepted_source_sha='0'.repeat(40)],
  ['source pin',c=>c.native_build.source_sha='0'.repeat(40)],
  ['source tree',c=>c.native_build.source_tree='0'.repeat(40)],
  ['release ref',c=>c.native_build.release_ref='refs/heads/main'],
  ['repository',c=>c.native.repository='https://example.invalid/native.git'],
  ['baseline',c=>c.native_build.baseline_sha='0'.repeat(40)],
  ['parent',c=>c.native_build.parent_sha='0'.repeat(40)],
  ['predecessor',c=>c.rollover.predecessor.release.native_sha='0'.repeat(40)],
  ['adopt mode',c=>c.rollover.native_mode='ADOPT'],
  ['runtime path',c=>c.native_build.changed_runtime_paths.pop()],
  ['extra runtime',c=>c.native_build.changed_runtime_paths.push('src/login/login.cpp')],
  ['candidate config',c=>c.native_build.changed_config_paths.push(G138_CONFIG[0])],
  ['missing receipt',c=>delete c.native_build.evidence.tail],
  ['wrong receipt',c=>c.native_build.evidence.build='0'.repeat(64)],
  ['extra receipt',c=>c.native_build.evidence.db='0'.repeat(64)],
  ['extra profile field',c=>c.native_build.enabled=true],
])test('G138 profile rejects '+name,()=>{const c=contract();change(c);assert.throws(()=>g138Profile(c),/KRM_G138_/);});
const artifactRows=root=>G138_ARTIFACTS.map(([rel,bytes,sha256])=>({path:path.resolve(root,rel),bytes,sha256}));
test('G138 requires same-build char/map binaries and their symbols',()=>{
  assert.equal(assertG138ArtifactBindings(artifactRows(path.resolve('g138-fixture')),path.resolve('g138-fixture')),true);
});
for(const [name,change] of [
  ['char pair hash',r=>r[3].sha256='0'.repeat(64)],['map pair hash',r=>r[5].sha256='0'.repeat(64)],
  ['char symbols',r=>r[4].sha256='0'.repeat(64)],['map symbols',r=>r[6].sha256='0'.repeat(64)],
  ['wrong size',r=>r[5].bytes++],['different build root',r=>r[3].path=path.resolve('other-build/char-server.exe')],
  ['missing map',r=>r.splice(5,1)],['extra config output',r=>r.push({path:'conf/persistent_agent_commands.json',bytes:1,sha256:'0'.repeat(64)})],
  ['duplicate char',r=>r[5]=r[3]],['new login output',r=>r[5].path=path.resolve('g138-fixture/bin/login-server.exe')],
])test('G138 artifact gate rejects '+name,()=>{
  const root=path.resolve('g138-fixture'),rows=artifactRows(root);change(rows);
  assert.throws(()=>assertG138ArtifactBindings(rows,root),/KRM_G138_ARTIFACT_/);
});
const E=process.env.G138_EVIDENCE_ROOT,N=process.env.G138_NATIVE_ROOT,B=process.env.G138_BASELINE_RECEIPT;
const actualAvailable=!!(E&&N&&B);
test('G138 actual importer coverage baseline and restored receipt retain all accepted data',
  {skip:actualAvailable?false:'Requires existing G138 private receipt/source roots; no synthetic PASS'},t=>{
  const parent=fs.realpathSync.native(os.tmpdir()),temp=fs.mkdtempSync(path.join(parent,'g124-g138-import-'));
  console.log(JSON.stringify({G138_FIXTURE_CREATED:temp}));
  t.after(()=>{assert.equal(path.dirname(path.resolve(temp)).toLowerCase(),parent.toLowerCase());
    assert.match(path.basename(temp),/^g124-g138-import-/);fs.rmSync(temp,{recursive:true});assert.equal(fs.existsSync(temp),false);console.log(JSON.stringify({G138_FIXTURE_CLEANED:temp}));});
  const reference=p=>{const b=fs.readFileSync(p);return {path:p,bytes:b.length,sha256:hash(b)};};
  const metadataRoot=path.resolve(import.meta.dirname,'../../..'),buildRoot=path.join(E,'g138-option-a-final-preparation/release-x64-build-pending');
  const input={schema_version:'krm-scoped-native-build-input-v1',owner_task_id:contract().owner,contract:contract(),
    roots:{native:N,build:buildRoot,metadata:metadataRoot},evidence:{baseline:reference(B),
      build:reference(path.join(buildRoot,'logs/release-build-binding-delta.json')),
      publication:reference(path.join(buildRoot,'logs/source-publication-receipt.json')),
      disabled:reference(path.join(E,'g138-option-a-final-preparation/disabled-path-correction/package-index.json')),
      tail:reference(path.join(E,'g138-tp-final-save/package-final-index.json'))}};
  const put=(v,name='input.json')=>{const p=path.join(temp,name),b=Buffer.from(JSON.stringify(v));fs.writeFileSync(p,b);return [p,hash(b)];};
  const [file,digest]=put(input),options={owner:input.owner_task_id,sha:G138_PINS.source};
  const result=importExistingNativeBuild(file,digest,options);assert.equal(scopedCoverage(result),true);
  const baseline={release:{native_sha:G138_PINS.baseline},native:G138_BASELINE.map(([p,sha256])=>({path:'.local/ro-stack/rathena/'+p,sha256}))};
  assert.equal(assertScopedBaseline(result,baseline),true);assert.equal(inspectExistingNativeBuild(result,N,input.contract),result);
  assert.deepEqual(result.artifacts.map(r=>r.path),['char-server.exe','login-server.exe','map-server.exe']);
  assert.equal(result.artifacts[1].sha256,G138_BASELINE[1][1]);assert.deepEqual(result.config_artifacts.map(r=>[r.source_path,r.sha256]),G138_BASELINE.slice(3));
  assert.deepEqual(result.tests_run.map(r=>[r.checks,r.source_sha]),[[22,G138_PINS.source],[89,G138_PINS.testSource]]);
  assert.equal(result.test_applicability[1].db_verified,false);assert.equal(result.test_applicability[1].runtime_verified,false);
  for(const field of ['native_rebuilt','binaries_copied','tests_executed_by_importer','production_touched'])assert.equal(result[field],false);
  const wrongSource=structuredClone(baseline);wrongSource.release.native_sha='0'.repeat(40);
  assert.throws(()=>assertScopedBaseline(result,wrongSource),/KRM_SCOPED_BASELINE_SOURCE/);
  for(const row of baseline.native){const changed=structuredClone(baseline);changed.native.find(r=>r.path===row.path).sha256='0'.repeat(64);
    assert.throws(()=>assertScopedBaseline(result,changed),/KRM_SCOPED_BASELINE_ARTIFACT/);}
  const login=structuredClone(result);login.artifacts[1].sha256='0'.repeat(64);
  assert.throws(()=>inspectExistingNativeBuild(login,N,input.contract),/KRM_EXISTING_RECEIPT_CHANGED/);
  const bogusTest=structuredClone(result);bogusTest.tests_run[1].source_sha=G138_PINS.source;
  assert.throws(()=>scopedCoverage(bogusTest),/KRM_G138_COVERAGE/);
  for(const change of [i=>delete i.evidence.tail,i=>i.evidence.build.sha256='0'.repeat(64),
    i=>i.roots.build=temp,i=>i.candidate_config_outputs=[],i=>i.contract.native_build.source_tree='0'.repeat(40)]){
    const bad=structuredClone(input);change(bad);const [p,h]=put(bad,'bad.json');assert.throws(()=>importExistingNativeBuild(p,h,options),/KRM_G138_/);}
  const corrupted=path.join(temp,'bad-receipt.json');fs.writeFileSync(corrupted,'{}');
  const bad=structuredClone(input);bad.evidence.build.path=corrupted;const [badFile,badHash]=put(bad,'changed-receipt.json');
  assert.throws(()=>importExistingNativeBuild(badFile,badHash,options),/KRM_G138_REFERENCE_CHANGED/);
  console.log(JSON.stringify({G138_ACTUAL_IMPORT:'PASS',source:G138_PINS.source,retained:result.accepted_baseline_artifacts,
    fixtures:{root:temp,files:fs.readdirSync(temp).length,logicalBytes:fs.readdirSync(temp).reduce((n,p)=>n+fs.statSync(path.join(temp,p)).size,0)},
    runtime:'NOT_RUN',DB:'NOT_RUN',original22and89:'REUSED_NOT_RERUN'}));
});
