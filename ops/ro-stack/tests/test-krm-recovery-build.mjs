import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {RECOVERY_PROFILE,RECOVERY_PINS as P,RECOVERY_PATHS,recoveryProfile,assertRecoverySource,
  recoveryArgv,assertRecoveryBuild,assertRecoveryTrace,recoveryRef,recoveryCoverage,
  assertRecoveryPdbHeader,assertRecoveryAttempt,RECOVERY_POSTBUILD,preserveRecoveryMetadata} from '../krm-recovery-build.mjs';
import {G138_FINAL,G138_PINS,G138_CONFIG,g138Profile} from '../krm-g138-build.mjs';
import {isScopedProfile,scopedProfile,scopedCoverage,assertScopedBaseline} from '../krm-scoped-native-build.mjs';
import {krmNativeConfigPaths} from '../krm-release-identity.mjs';
const copy=x=>structuredClone(x),H='a'.repeat(64);
test('retained595 metadata verifies original Git bytes and rejects changed producer receipt or timestamp',()=>{
  const root=process.cwd(),metadata={root,git_sha:'595be8115f4c10eed5547811730a06fd6c57983f',
    module_sha256:'42a05da782df264076eb1c2038462ebe016cc4ae0d5b30239b8d6f9fbe0eb43a',created_at:'2026-10-12T03:55:10.769Z'},
    map={sha256:'2cb0637e76dfba4564148b5e954e437670c10fef58412e4457502362609cf8b4'};
  assert.deepEqual(preserveRecoveryMetadata(metadata,map,root),{git_sha:metadata.git_sha,module_sha256:metadata.module_sha256});
  for(const key of ['root','git_sha','module_sha256','created_at']){const bad={...metadata,[key]:'wrong'};
    assert.throws(()=>preserveRecoveryMetadata(bad,map,root),/METADATA_CHANGED/);}
  assert.throws(()=>preserveRecoveryMetadata(metadata,{sha256:H},root),/METADATA_CHANGED/);
});
test('PDB magic accepts all intended bytes and rejects old 24-byte slice, truncation and corruption',()=>{
  const actual=Buffer.from('4D6963726F736F667420432F432B2B204D534620372E30300D0A1A4453000000','hex');
  assert.equal(Buffer.byteLength('Microsoft C/C++ MSF 7.00\r\n'),26);
  assert.equal(actual.subarray(0,24).equals(Buffer.from('Microsoft C/C++ MSF 7.00\r\n')),false);
  assert.equal(assertRecoveryPdbHeader(actual),true);
  for(const b of [actual.subarray(0,24),actual.subarray(0,25),Buffer.alloc(32),Buffer.from(actual)]){
    if(b.length===32&&b[0]!==0)b[25]=0;assert.throws(()=>assertRecoveryPdbHeader(b),/KRM_RECOVERY_PDB/);}
});
test('Postbuild original successful attempt requires matching source, inputs, retained bytes and invocation',()=>{
  const ctx={s:{head:P.source},argv:['map','exact'],inputs:[{sha256:H}],retained:[{sha256:H}],external:[{sha256:H}]},
    i={roots:{native:path.resolve('native-fixture')}},before={source:ctx.s,argv:ctx.argv,inputs:ctx.inputs,retained:ctx.retained,external:ctx.external},
    a={source_sha:P.source,exit_code:0,error:null,runtime_started:false,production_touched:false,argv:ctx.argv,cwd:i.roots.native};
  assert.equal(assertRecoveryAttempt(a,before,ctx,i),true);
  for(const mutate of [a=>a.exit_code=1,a=>a.error='compile error',a=>a.source_sha=P.parent,a=>a.argv=['wrong'],
    a=>a.cwd=path.resolve('wrong-root'),a=>a.runtime_started=true,a=>a.production_touched=true]){
    const bad=copy(a);mutate(bad);assert.throws(()=>assertRecoveryAttempt(bad,before,ctx,i),/ORIGINAL_ATTEMPT_CHANGED/);}
  for(const k of ['source','argv','inputs','retained','external']){const bad=copy(before);bad[k]=null;
    assert.throws(()=>assertRecoveryAttempt(a,bad,ctx,i),/ORIGINAL_ATTEMPT_CHANGED/);}
  assert.equal(RECOVERY_POSTBUILD.producer.git_sha,'271adec93900adfdf56410c30cdef4bc3e969c36');
});
const contract=()=>({owner:P.owner,native:{repository:G138_PINS.repository,accepted_source_sha:P.source,release_ref:P.ref},
  rollover:{native_mode:'APPLY',predecessor:{release:{native_sha:P.parent}}},native_build:{schema_version:1,
    profile:RECOVERY_PROFILE,source_sha:P.source,source_tree:P.tree,baseline_sha:P.parent,parent_sha:P.parent,release_ref:P.ref,
    config_paths:G138_CONFIG,changed_runtime_paths:RECOVERY_PATHS.slice(0,3),changed_test_paths:RECOVERY_PATHS.slice(3),changed_config_paths:[],
    evidence:{baseline:G138_FINAL.completed_receipt,plan:G138_FINAL.plan,previous_attempt:G138_FINAL.attempt,recovery_test:P.test,map_build:H}}});
test('Exact recovery profile routes through existing scoped consumer and keeps five configs',()=>{
  const c=contract();assert.equal(isScopedProfile(RECOVERY_PROFILE),true);assert.deepEqual(scopedProfile(c),c.native_build);
  assert.deepEqual(krmNativeConfigPaths(c),G138_CONFIG);
  for(const mutate of [c=>c.native_build.source_sha=P.parent,c=>c.native_build.source_tree='0'.repeat(40),
    c=>c.rollover.native_mode='ADOPT',c=>c.rollover.predecessor.release.native_sha='0'.repeat(40),
    c=>c.native.release_ref='refs/heads/other',c=>c.native_build.changed_runtime_paths.pop(),
    c=>c.native_build.changed_config_paths.push('conf/x'),c=>c.native_build.evidence.baseline=H,
    c=>c.native_build.evidence.recovery_test=H,c=>c.native_build.evidence.map_build='pending',c=>c.owner='OTHER']){
    const bad=copy(c);mutate(bad);assert.throws(()=>recoveryProfile(bad),/KRM_RECOVERY_/);}
  const old=copy(c);old.native_build.profile='G138_ATOMIC_TP_EXISTING_BUILD_V1';
  assert.throws(()=>g138Profile(old),/KRM_G138_PROFILE/);
});
test('Exact source rejects dirty checkout, extra changes and old parent',()=>{
  const s={head:P.source,tree:P.tree,parent:P.parent,clean:true,repository:G138_PINS.repository,delta:[...RECOVERY_PATHS].sort()};
  assert.equal(assertRecoverySource(s),true);
  for(const mutate of [s=>s.clean=false,s=>s.head=P.parent,s=>s.parent='0'.repeat(40),
    s=>s.delta.push('src/char/char.cpp'),s=>s.delta.pop(),s=>s.repository='https://example.invalid']){
    const bad=copy(s);mutate(bad);assert.throws(()=>assertRecoverySource(bad),/KRM_RECOVERY_SOURCE/);}
});
test('Map recipe only redirects three output arguments and preserves project/toolchain/reuse',()=>{
  const root=path.resolve('native-fixture'),out=path.resolve('output-fixture'),
    plan={source:{root},actualBuildCliDraft:['msbuild','src/map/map-server.vcxproj','/p:OutDir=old','/p:IntDir=old',
      '/p:G138BuildRoot=old','/p:G138ReuseLibRoot=retained','/p:Configuration=Release','/p:Platform=x64','/t:Build']};
  const argv=recoveryArgv(plan,root,out);assert.deepEqual(argv.filter(x=>!/^\/p:(OutDir|IntDir|G138BuildRoot)=/.test(x)),
    plan.actualBuildCliDraft.filter(x=>!/^\/p:(OutDir|IntDir|G138BuildRoot)=/.test(x)));
  assert.equal(argv.filter(x=>x.includes(out.replaceAll('\\','/'))).length,3);
  assert.throws(()=>recoveryArgv(plan,path.resolve('wrong-root'),out),/SOURCE_ROOT/);
});
test('Compiler traces require every source, both new includes and all retained libraries',()=>{
  const root=path.resolve('native-fixture'),norm=p=>path.resolve(p).toLowerCase(),unit=norm(path.join(root,RECOVERY_PATHS[0])),
    libs=['common','ryml','libconfig'].map(n=>({path:path.resolve('retained',n+'.lib')})),
    read='^'+unit+'\n'+RECOVERY_PATHS.slice(1,3).map(p=>norm(path.join(root,p))).join('\n'),
    cmd='^'+unit+'\n/c',link=libs.map(r=>norm(r.path)).join('\n');
  assert.equal(assertRecoveryTrace(read,cmd,link,[unit],root,libs),true);
  assert.throws(()=>assertRecoveryTrace(read,cmd,link,[unit,'extra'],root,libs),/COMPILE_TRACE/);
  assert.throws(()=>assertRecoveryTrace(read.split('\n').slice(0,2).join('\n'),cmd,link,[unit],root,libs),/NEW_INCLUDE_TRACE/);
  assert.throws(()=>assertRecoveryTrace(read,cmd,link.replace('common.lib','wrong.lib'),[unit],root,libs),/LINK_REUSE_TRACE/);
});
test('Build receipt binds actual new map outputs, source inputs, argv and unchanged components',()=>{
  const i={roots:{native:path.resolve('native-fixture'),map:path.resolve('output-fixture')},evidence:{baseline:'fixture'}},
    ctx={argv:['msbuild','map'],inputs:[{path:'source',sha256:H}],retained:[{path:'login',sha256:H}],external:[{path:'sdk',sha256:H}],
      tooling:{git_sha:'0'.repeat(40),module_sha256:H},baseline:{binary_sha256:'b'.repeat(64)}};
  const b={schema_version:'hunt-recovery-map-build-v1',result:'PASS',owner_task_id:P.owner,source_sha:P.source,
    source_tree:P.tree,baseline_sha:P.parent,exit_code:0,attempts:1,runtime_started:false,production_touched:false,
    argv:ctx.argv,cwd:i.roots.native,input_evidence:i.evidence,source_inputs:ctx.inputs,retained:ctx.retained,external_inputs:ctx.external,tooling:ctx.tooling,
    cleanup:{result:'PASS',paths:['obj','tmp']},artifacts:['map-server.exe','map-server.pdb'].map(n=>({path:path.join(i.roots.map,'bin',n),bytes:1,sha256:H}))};
  assert.equal(assertRecoveryBuild(b,i,ctx),true);
  for(const mutate of [b=>b.exit_code=1,b=>b.source_sha=P.parent,b=>b.artifacts[0].sha256=ctx.baseline.binary_sha256,
    b=>b.artifacts.pop(),b=>b.artifacts[0].path=path.resolve('old-map.exe'),b=>b.retained[0].sha256='c'.repeat(64),
    b=>b.source_inputs=[],b=>b.external_inputs=[],b=>b.tooling.module_sha256='b'.repeat(64),b=>b.argv.push('/t:Clean'),b=>b.cleanup.result='FAILED',b=>b.runtime_started=true]){
    const bad=copy(b);mutate(bad);assert.throws(()=>assertRecoveryBuild(bad,i,ctx),/KRM_RECOVERY_/);}
});
test('Observed references reject same-size corruption and clean their own fixture',()=>{
  const parent=path.resolve(process.env.G124_TEST_ROOT||os.tmpdir()),root=fs.mkdtempSync(path.join(parent,'g124-recovery-'));
  try{const file=path.join(root,'only.bin');fs.writeFileSync(file,'abc');const r={path:file,bytes:3,sha256:createHash('sha256').update('abc').digest('hex')};
    assert.equal(recoveryRef(r),file);fs.writeFileSync(file,'abd');assert.throws(()=>recoveryRef(r),/REFERENCE_CHANGED/);
    assert.throws(()=>recoveryRef({...r,path:'relative'}),/ABSOLUTE_PATH/);
  }finally{assert.ok(root.startsWith(parent+path.sep));fs.rmSync(root,{recursive:true});assert.equal(fs.existsSync(root),false);}
});
test('Coverage and accepted baseline keep source identities and reject changed retained hash',()=>{
  const c=contract(),b={native_build:c.native_build,native_git_sha:P.source,tests_result:'PASS',
    evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_run:[{test_suite:'RECOVERY_POLICY_CPP',source_sha:P.source,receipt:{sha256:P.test}}],
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false,
    artifact_source_identities:{map:P.source},original_build:{map_source_sha:P.source},accepted_baseline_artifacts:[{path:'login-server.exe',sha256:H}]};
  assert.equal(scopedCoverage(b),true);assert.equal(recoveryCoverage(b),true);
  const baseline={release:{native_sha:P.parent},native:[{path:'.local/ro-stack/rathena/login-server.exe',sha256:H}]};
  assert.equal(assertScopedBaseline(b,baseline,c),true);baseline.native[0].sha256='b'.repeat(64);
  assert.throws(()=>assertScopedBaseline(b,baseline,c),/BASELINE_ARTIFACT/);
  b.original_build.map_source_sha=P.parent;assert.throws(()=>scopedCoverage(b),/COVERAGE/);
});
