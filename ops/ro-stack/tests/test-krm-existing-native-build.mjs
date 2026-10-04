import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {KRM} from '../krm-release-identity.mjs';
import {krmDirectBuildProfile,inspectKrmNativeBuild,validateKrmNativeBuildReuse} from '../krm-successor-contract.mjs';

// These synthetic prior receipts test reference validation. No Native suite,
// compiler, service, Production connection or real binary is executed/copied.
const ROOT=fileURLToPath(new URL('../../../',import.meta.url));
const EVIDENCE=process.env.KRM_EXISTING_FIXTURE_ROOT;
const PLAN=process.env.KRM_EXISTING_STORAGE_PLAN;
const GUARD=process.env.KRM_EXISTING_STORAGE_RESULT;
const PYTHON=process.env.KRM_EXISTING_PYTHON;
const NATIVE=process.env.KRM_EXISTING_RESTART_SOURCE;
let restartBytes;
const clone=x=>structuredClone(x), hash=x=>createHash('sha256').update(x).digest('hex');
const write=(root,name,bytes)=>{const f=path.join(root,name);fs.mkdirSync(path.dirname(f),{recursive:true});
  fs.writeFileSync(f,bytes);return f;};
const json=(root,name,value)=>write(root,name,JSON.stringify(value,null,2)+'\n');
const command=(exe,args,cwd)=>spawnSync(exe,args,{cwd,encoding:'utf8',windowsHide:true,maxBuffer:2**20});
const git=(root,...args)=>{const r=command('git',args,root);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
const commit=(root,files)=>{git(root,'add','--',...files);git(root,'-c','core.hooksPath=',
  '-c','commit.gpgsign=false','-c','user.name=Native Fixture','-c','user.email=fixture@example.invalid',
  'commit','--quiet','-m','isolated reference-validation fixture');return git(root,'rev-parse','HEAD');};
const init=(root,repo)=>{fs.mkdirSync(root);git(root,'init','--quiet');git(root,'config','core.autocrlf','false');
  git(root,'remote','add','origin',repo);};

function fixture() {
  assert.ok(EVIDENCE && PLAN && GUARD && PYTHON && NATIVE,'explicit fixture/preflight inputs required');
  const plan=JSON.parse(fs.readFileSync(PLAN,'utf8')),guard=JSON.parse(fs.readFileSync(GUARD,'utf8'));
  assert.equal(guard.result,'PASS');assert.equal(path.resolve(plan.outputRoot),path.resolve(ROOT));
  assert.equal(path.resolve(plan.fixtureRoot),path.resolve(EVIDENCE));assert.ok(guard.projectedBytes<=plan.maxTotalBytes);
  assert.deepEqual(plan.testPaths,['ops/ro-stack/tests/test-krm-existing-native-build.mjs']);
  const restart='tools/pa-restart-restore/Test-PaRestartRestore.ps1';
  if(!restartBytes){const raw=spawnSync('git',['cat-file','blob','3d7bfc8faa2afaf640891734a6727294594eed25'],
    {cwd:NATIVE,windowsHide:true,maxBuffer:2**20});assert.equal(raw.status,0,raw.stderr.toString());restartBytes=raw.stdout;}
  assert.equal(hash(restartBytes),'c161414a281c843458885c3b3dcc544a87806ba6dcbb8a8249c5a9374cf610ad');
  const base=fs.mkdtempSync(path.join(EVIDENCE,'g104-owned-native-reference-fixture-'));
  const cleanup=()=>{assert.equal(path.dirname(base),path.resolve(EVIDENCE));
    assert.ok(path.basename(base).startsWith('g104-owned-native-reference-fixture-'));
    try {fs.rmSync(base,{recursive:true,force:false,maxRetries:0});}
    catch(e){console.error('FIXTURE_CLEANUP_FAILED '+base);throw e;}};
  try {
    const roots={NATIVE_SOURCE:path.join(base,'native'),BUILD_EVIDENCE:path.join(base,'build'),
      TEST_EVIDENCE:path.join(base,'tests'),METADATA_SOURCE:path.join(base,'metadata-source')};
    init(roots.NATIVE_SOURCE,KRM.native.repository);init(roots.METADATA_SOURCE,KRM.web.repository);
    fs.mkdirSync(roots.BUILD_EVIDENCE);fs.mkdirSync(roots.TEST_EVIDENCE);
    for(const f of plan.sourcePaths)write(roots.METADATA_SOURCE,f,fs.readFileSync(path.join(ROOT,f)));
    commit(roots.METADATA_SOURCE,plan.sourcePaths);
    const c=clone(KRM);c.owner='G104_REFERENCE_FIXTURE_ONLY';
    c.native.release_ref='refs/heads/codex/g108-reference-fixture';c.native.source_root=roots.NATIVE_SOURCE;
    c.native_build.release_ref=c.native.release_ref;
    c.native_build.config_paths=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json','conf/world_tree_job_change.json'];
    const entry='tools/pa-command-contract/test-service-entry.py';
    const entryProfile=c.native_build.focused_tests.find(x=>x.test===entry);
    entryProfile.pass_marker='HUB_SERVICE_ENTRY checks=85 failed=0 layer=EXTRACTED_NATIVE_OFFLINE';
    entryProfile.artifacts=['result.json','tests.log','compile.log','entry-extracted.cpp'];
    c.native_build.focused_tests=c.native_build.focused_tests.filter(x=>!x.test.endsWith('/test-storage-fixture.py'));
    c.native_build.focused_tests.push({test:'tools/pa-command-contract/test-job-change.py',runner:'python-output',
      inputs:['tools/pa-command-contract/test-job-change.py','tools/pa-command-contract/test-job-change.cpp',
        'src/map/world_tree_job_change.hpp','src/map/world_tree_job_change_runtime.hpp','src/map/persistent_agent_job_change.inc'],
      output:'job-change',artifacts:['result.json','tests.log','compile.log','test.cpp'],
      pass_marker:'PASS 124 checks; WORLD_SQL_DOUBLES; no runtime'});
    // The profile initially has a valid old SHA so its fixed suite names can be reused.
    const profile=krmDirectBuildProfile(c);
    const inputs=[...new Set([...profile.offline.filter(x=>x!=='C++ M1 supply policy'),...profile.domains,
      'tools/canonical-source-validation/run-offline.ps1','tools/pa-command-contract/test-m1-supply-policy.cpp',
      ...c.native_build.focused_tests.flatMap(x=>x.inputs),...c.native_build.config_paths,
      'src/map/persistent_agent_service_hub_registry.generated.hpp','3rdparty/json/include/nlohmann/json.hpp'])].sort();
    for(const f of inputs)write(roots.NATIVE_SOURCE,f,f===restart?restartBytes:'// SYNTHETIC FIXTURE INPUT '+f+'\n');
    const ignore=write(roots.NATIVE_SOURCE,'.gitignore','/*.exe\n');assert.ok(fs.existsSync(ignore));
    const materialized='src/map/persistent_agent.cpp';
    write(roots.NATIVE_SOURCE,'.gitattributes',materialized+' text eol=crlf\n');
    const oldSha=commit(roots.NATIVE_SOURCE,[...inputs,'.gitignore','.gitattributes']);
    write(roots.NATIVE_SOURCE,'unrelated.txt','SYNTHETIC unrelated change\n');
    const sha=commit(roots.NATIVE_SOURCE,['unrelated.txt']);
    const cpp=path.resolve(roots.NATIVE_SOURCE,materialized);
    assert.ok(cpp.startsWith(roots.NATIVE_SOURCE+path.sep));assert.equal(fs.lstatSync(cpp).isSymbolicLink(),false);
    fs.unlinkSync(cpp);git(roots.NATIVE_SOURCE,'checkout-index','--index','--',materialized);
    const sourceBlob=git(roots.NATIVE_SOURCE,'rev-parse',sha+':'+materialized);
    assert.notEqual(git(roots.NATIVE_SOURCE,'hash-object','--no-filters',materialized),sourceBlob);
    assert.equal(git(roots.NATIVE_SOURCE,'hash-object','--path='+materialized,materialized),sourceBlob);
    assert.match(fs.readFileSync(cpp,'utf8'),/\r\n/);
    assert.equal(git(roots.NATIVE_SOURCE,'status','--porcelain=v1','--untracked-files=all'),'');
    c.native.accepted_source_sha=sha;c.native_build.source_sha=sha;
    const sourceInputs=inputs.map(f=>({path:f,sha256:hash(fs.readFileSync(path.join(roots.NATIVE_SOURCE,f))),
      source_blob_oid:git(roots.NATIVE_SOURCE,'rev-parse',sha+':'+f)}));
    const sourceMap=new Map(sourceInputs.map(x=>[x.path,x]));
    c.native_build.retained_output_contract={schema_version:'g108-native-retained-output-v1',source_sha:sha,
      harnesses:[entry,'tools/pa-command-contract/test-job-change.py'].map(f=>({test:f,
        sha256:sourceMap.get(f).sha256,source_blob_oid:sourceMap.get(f).source_blob_oid}))};
    const artifacts=['char-server.exe','login-server.exe','map-server.exe'].map(f=>{
      const bytes=Buffer.from('SYNTHETIC NOT EXECUTABLE '+f+'\n');write(roots.NATIVE_SOURCE,f,bytes);
      return {path:f,sha256:hash(bytes)};});
    const ref=(root,name)=>({root,path:name,sha256:hash(fs.readFileSync(path.join(roots[root],name)))});
    const storage='tools/pa-command-contract/test-storage-fixture.py';
    json(roots.TEST_EVIDENCE,'storage-applicability.json',{schema_version:1,current_source_sha:sha,
      recorded_predecessor_source_sha:'5b8c789e1192d24ccfa75b1fb390116493210735',
      historical_source_sha:KRM.native.accepted_source_sha,
      recorded_predecessor_state_sha256:'d8aa5a07b3dfd84cf80ca12e30c5bd58cb37830af8541f13af7a0c13c6c5f544',
      reference_report_sha256:'c49bb9b2d15c563dd446585f9032f3eafc9b3c607418e5c48c57f356a5235773',
      recorded_predecessor_blobs:['e31b9cfa653abe6d0cb4e5e3236984507f0ef0cd','341e4415b38343c160878bb8f227b40d01f0f721'],
      current_inputs:['src/map/persistent_agent.cpp','src/map/m1_acceptance_fixture.hpp'].map(f=>sourceMap.get(f))});
    c.native_build.storage_test_applicability={schema_version:'g108-storage-applicability-v1',test:storage,
      disposition:'NOT_APPLICABLE_TO_CURRENT_RELEASE',current_source_sha:sha,
      reason:'HISTORICAL_TEST_ADMIN_CAPABILITY_ABSENT_FROM_RECORDED_PREDECESSOR_AND_CANDIDATE',
      recorded_predecessor_source_sha:'5b8c789e1192d24ccfa75b1fb390116493210735',
      historical_source_sha:KRM.native.accepted_source_sha,pc_decision:'PC_G108_CURRENT_PROFILE_CORRECTION_20261005',
      evidence:ref('TEST_EVIDENCE','storage-applicability.json')};
    write(roots.BUILD_EVIDENCE,'normal-build.log','MSBuild version 17.0.0\nSYNTHETIC fixture Build\n0 errors\n');
    const normal={sourceSha:sha,target:'Build',configuration:'Release|x64',exitCode:0,result:'PASS',
      charsetOverride:false,CLUnset:true,TailCLUnset:true,runtimeStarted:false,productionTouched:false,
      workspace:roots.NATIVE_SOURCE,startedUtc:'2026-10-04T06:15:00Z',finishedUtc:'2026-10-04T06:15:30Z',
      log:path.join(roots.BUILD_EVIDENCE,'normal-build.log')};
    json(roots.BUILD_EVIDENCE,'normal-build-invocation.json',normal);
    normal.logSha256=ref('BUILD_EVIDENCE','normal-build.log').sha256;
    normal.artifacts=artifacts.map(a=>({path:path.join(roots.NATIVE_SOURCE,a.path),
      bytes:fs.statSync(path.join(roots.NATIVE_SOURCE,a.path)).size,sha256:a.sha256}));
    json(roots.BUILD_EVIDENCE,'normal-build-receipt.json',normal);
    write(roots.BUILD_EVIDENCE,'run-normal-build.ps1',[
      "$expectedSha='"+sha+"'", "$msbuild='C:/fixture-only/MSBuild.exe'",
      "[Environment]::SetEnvironmentVariable('CL',$null,'Process')",
      "[Environment]::SetEnvironmentVariable('_CL_',$null,'Process')",
      '& $msbuild rAthena.sln /t:Build /p:Configuration=Release /p:Platform=x64'].join('\n')+'\n');
    json(roots.BUILD_EVIDENCE,'source-remote-proof.json',{pins:{native:sha},remote:{native:{HEAD:sha,
      fetched:sha,clean:true,lsRemote:sha+'\t'+c.native.release_ref}},runtimeStarted:false,productionTouched:false});
    json(roots.BUILD_EVIDENCE,'evidence-index.json',['normal-build-receipt.json','source-remote-proof.json']
      .map(f=>({path:path.join(roots.BUILD_EVIDENCE,f),sha256:ref('BUILD_EVIDENCE',f).sha256})));
    const original=Object.fromEntries(Object.entries({receipt:'normal-build-receipt.json',invocation:'normal-build-invocation.json',
      script:'run-normal-build.ps1',source_proof:'source-remote-proof.json',index:'evidence-index.json',log:'normal-build.log'})
      .map(([key,f])=>[key,ref('BUILD_EVIDENCE',f)]));
    const environment={schema_version:1,runtime:{name:'fixture-runtime',version:'1.0'},
      toolchain:{name:'fixture-toolchain',version:'1.0'},flags:['SYNTHETIC_OFFLINE_ONLY']};
    const coverage=[],coverage_contract=[];
    for(const [n,suite] of profile.all.entries()) {
      const f=c.native_build.focused_tests.find(x=>x.test===suite),folder='suite-'+n;
      const harness=suite==='C++ M1 supply policy'?'tools/pa-command-contract/test-m1-supply-policy.cpp':suite;
      const deps=[...(f?.inputs||[harness]),...(suite===entry?
        ['3rdparty/json/include/nlohmann/json.hpp','src/map/persistent_agent_service_hub_registry.generated.hpp']:
        suite.endsWith('/test-job-change.py')?['3rdparty/json/include/nlohmann/json.hpp','conf/world_tree_job_change.json']:[])];
      coverage_contract.push({test:suite,inputs:deps,environment});
      const output=suite===restart?[...Array.from({length:41},(_,i)=>'PASS fixture '+i),'PA_RESTART_RESTORE_PASS checks=41'].join('\n'):
        f?.pass_marker||'PASS synthetic prior evidence';
      write(roots.TEST_EVIDENCE,folder+'/suite.log',output+'\n');
      json(roots.TEST_EVIDENCE,folder+'/environment.json',{test:suite,source_sha:sha,environment});
      const compiled=suite==='C++ M1 supply policy'?'m1-policy':
        /^tools\/pa-command-contract\/test-(merchant|refine|kafra)-native\.cpp$/.exec(suite)?.[1];
      const artifactNames=f?.artifacts||(compiled?[compiled+'.exe',compiled+'.obj']:
        profile.domains.includes(suite)&&suite.endsWith('.mjs')?[path.basename(suite)+'.log.stderr']:[]);
      const testArtifacts=artifactNames.map(name=>{write(roots.TEST_EVIDENCE,folder+'/'+name,
        name==='tests.log'?output+'\n':'SYNTHETIC evidence artifact\n');return ref('TEST_EVIDENCE',folder+'/'+name);});
      if(suite===profile.approach){json(roots.TEST_EVIDENCE,folder+'/result.json',{
        result:'PASS',baseline:false,runtime_started:false,source_sha256:sourceMap.get('src/map/persistent_agent.cpp').sha256,
        generated_sha256:ref('TEST_EVIDENCE',folder+'/service-approach-extracted.cpp').sha256});
        testArtifacts.find(x=>x.path.endsWith('/result.json')).sha256=ref('TEST_EVIDENCE',folder+'/result.json').sha256;}
      if([entry,'tools/pa-command-contract/test-job-change.py'].includes(suite)){
        const jobInputs=['src/map/world_tree_job_change.hpp','src/map/world_tree_job_change_runtime.hpp',
          'src/map/persistent_agent_job_change.inc'];
        json(roots.TEST_EVIDENCE,folder+'/result.json',suite===entry?{result:'PASS',runtime_started:false,
          source_sha256:sourceMap.get('src/map/persistent_agent.cpp').sha256}:{result:'PASS',runtimeStarted:false,
          hashes:Object.fromEntries(jobInputs.map(f=>[f,sourceMap.get(f).sha256]))});
        testArtifacts.find(x=>x.path.endsWith('/result.json')).sha256=ref('TEST_EVIDENCE',folder+'/result.json').sha256;
        json(roots.TEST_EVIDENCE,folder+'/invocation.json',{schema_version:1,test:suite,source_sha:sha,
          harness_blob_oid:sourceMap.get(harness).source_blob_oid,environment,test_exit_code:0,compile:{exit_code:0,
            generated_sha256:ref('TEST_EVIDENCE',folder+'/'+(suite===entry?'entry-extracted.cpp':'test.cpp')).sha256,
            argv:['fixture-cl','/std:c++17','/EHsc']}});
      }
      const observed=n===0?oldSha:sha;
      json(roots.TEST_EVIDENCE,folder+'/environment.json',{test:suite,source_sha:observed,environment});
      json(roots.TEST_EVIDENCE,folder+'/receipt.json',{schema_version:'native-test-evidence-v1',test:suite,
        result:'PASS',exit_code:0,dependency_closure_status:'COMPLETE',source_sha:observed,harness:sourceMap.get(harness),
        input_dependencies:deps.map(f=>sourceMap.get(f)),environment,
        environment_evidence:ref('TEST_EVIDENCE',folder+'/environment.json'),
        log:ref('TEST_EVIDENCE',folder+'/suite.log'),artifacts:testArtifacts,
        ...([entry,'tools/pa-command-contract/test-job-change.py'].includes(suite)?
          {invocation_evidence:ref('TEST_EVIDENCE',folder+'/invocation.json')}:{ }),
        ...(observed!==sha?{reuse:{current_source_sha:sha,original_source_sha:observed,complete_dependency_closure:true}}:{})});
      coverage.push({test:suite,receipt:ref('TEST_EVIDENCE',folder+'/receipt.json')});
    }
    const input={schema_version:'krm-existing-native-build-input-v1',owner_task_id:c.owner,contract:c,roots,
      source_identity:{source_sha:sha,release_ref:c.native.release_ref,source_tree_oid:git(roots.NATIVE_SOURCE,'rev-parse','HEAD^{tree}'),
        inputs:sourceInputs},original,artifacts,
      config_artifacts:c.native_build.config_paths.map(f=>({source_path:f,source_blob_oid:sourceMap.get(f).source_blob_oid,
        sha256:sourceMap.get(f).sha256})),coverage,coverage_contract};
    const inputFile=json(base,'input.json',input),outputFile=path.join(base,'receipt.json');
    const publish=i=>{json(base,'input.json',i);return hash(fs.readFileSync(inputFile));};
    const cli=(i,python=false,owner=c.owner,source=sha,out=outputFile)=>{
      const h=publish(i);return python?command(PYTHON,[path.join(roots.METADATA_SOURCE,'scripts/build-native-candidate.py'),
        '--sha',source,'--owner',owner,'--import-existing-build',inputFile,'--import-existing-build-sha256',h,
        '--output',out],roots.METADATA_SOURCE):command(process.execPath,
        [path.join(roots.METADATA_SOURCE,'ops/ro-stack/krm-successor-contract.mjs'),
          '--import-existing-build',inputFile,'--input-sha256',h,'--sha',source,'--owner',owner,
          '--output',out,'--mode','import'],roots.METADATA_SOURCE);};
    return {base,roots,c,input,inputFile,outputFile,cli,ref,publish,cleanup};
  } catch(e){cleanup();throw e;}
}

test('complete fixture: original producer -> consumer; direct/legacy/ADOPT dispatch preserved',async()=>{
  const f=fixture();try {
    const immutable=fs.readFileSync(path.join(f.roots.BUILD_EVIDENCE,'normal-build-receipt.json'));
    const run=f.cli(f.input,true);assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
    const receipt=JSON.parse(fs.readFileSync(f.outputFile,'utf8'));
    assert.deepEqual(JSON.parse(run.stdout),receipt);
    const consumer=await import(pathToFileURL(path.join(f.roots.METADATA_SOURCE,'ops/ro-stack/krm-successor-contract.mjs')));
    assert.deepEqual(consumer.inspectKrmNativeBuild(f.outputFile,f.roots.NATIVE_SOURCE,f.c),receipt);
    assert.equal(receipt.tests_run.length,30);assert.equal(receipt.receipt_status,'READY_FOR_SEAL_NOT_ADMITTED');
    assert.equal(receipt.test_applicability.length,1);
    assert.equal(receipt.test_applicability[0].disposition,'NOT_APPLICABLE_TO_CURRENT_RELEASE');
    assert.ok(!receipt.tests_run.some(r=>r.test_suite.endsWith('/test-storage-fixture.py')));
    assert.notEqual(receipt.tests_run[0].observed_source_sha,receipt.tests_run[0].current_source_sha);
    assert.equal(receipt.original_build.source_sha,f.c.native.accepted_source_sha);
    assert.equal(receipt.original_build.canonical_builder_executed,false);
    assert.notEqual(receipt.metadata_producer.git_sha,receipt.original_build.source_sha);
    assert.equal(receipt.original_build.finished_at,'2026-10-04T06:15:30Z');
    for(const flag of ['native_rebuilt','binaries_copied','tests_executed_by_importer','production_touched'])assert.equal(receipt[flag],false);
    assert.equal(receipt.artifacts.length,3);assert.equal(receipt.config_artifacts.length,3);
    assert.equal(krmDirectBuildProfile(KRM).p.focused_tests.find(x=>x.test.endsWith('/test-service-entry.py')).pass_marker,
      'HUB_SERVICE_ENTRY checks=67 failed=0 layer=EXTRACTED_NATIVE_OFFLINE');
    assert.deepEqual(fs.readFileSync(path.join(f.roots.BUILD_EVIDENCE,'normal-build-receipt.json')),immutable);
    // Old direct and legacy receipts still enter their original validators.
    const old=json(f.base,'old-direct.json',{native_build:f.c.native_build});
    assert.throws(()=>inspectKrmNativeBuild(old,f.roots.NATIVE_SOURCE,f.c),/KRM_NATIVE_BUILD_IDENTITY_INVALID/);
    const legacy=clone(f.c);legacy.native.accepted_source_sha='8382039d762786ede1cbfef4a46297c2042aaf60';
    legacy.native_build={profile:'LEGACY_838_STALE_TEST'};
    assert.throws(()=>inspectKrmNativeBuild(old,f.roots.NATIVE_SOURCE,legacy),/KRM_BUILD_TOOLING_IDENTITY_CHANGED/);
    const adopt=clone(f.c),tooling={ref:'refs/heads/codex/fixture-original-builder'};
    const original=clone(f.c);original.tooling_ref=tooling.ref;
    const build={native_git_sha:f.c.native.accepted_source_sha,native_build:f.c.native_build,build_tooling:tooling};
    const buildHash=hash('fixture existing direct build receipt');
    adopt.rollover={native_mode:'ADOPT',predecessor:{release:{native_sha:f.c.native.accepted_source_sha}}};
    adopt.native_build_reuse={schema_version:'krm-native-build-reuse-v1',native_sha:f.c.native.accepted_source_sha,
      build_receipt_sha256:buildHash,tooling,tooling_root:f.roots.METADATA_SOURCE};
    assert.deepEqual(validateKrmNativeBuildReuse(adopt,build,buildHash,original),adopt.native_build_reuse);
    adopt.rollover.native_mode='APPLY';
    assert.throws(()=>validateKrmNativeBuildReuse(adopt,build,buildHash,original),/KRM_NATIVE_BUILD_REUSE_IDENTITY_CHANGED/);
  } finally {f.cleanup();}
});

test('negative group: exact identity/coverage/root errors reject before READY output',()=>{
  const f=fixture();let cases=0;
  const reject=(name,change,code,{owner=f.c.owner,source=f.c.native.accepted_source_sha,python=false}={})=>{
    const i=clone(f.input);change(i);const out=path.join(f.base,'rejected-'+name+'.json');
    const result=f.cli(i,python,owner,source,out);assert.equal(result.status,1,name+' unexpectedly passed');
    assert.match(result.stdout+'\n'+result.stderr,code,name);assert.equal(fs.existsSync(out),false,name+' emitted READY');cases++;
  };
  const editReceipt=(i,change)=>{const row=i.coverage[0],file=path.join(f.roots.TEST_EVIDENCE,row.receipt.path);
    const record=JSON.parse(fs.readFileSync(file,'utf8'));change(record);
    json(f.roots.TEST_EVIDENCE,row.receipt.path,record);row.receipt=f.ref('TEST_EVIDENCE',row.receipt.path);};
  const originalFirst=fs.readFileSync(path.join(f.roots.TEST_EVIDENCE,f.input.coverage[0].receipt.path));
  const restore=()=>fs.writeFileSync(path.join(f.roots.TEST_EVIDENCE,f.input.coverage[0].receipt.path),originalFirst);
  try {
    reject('source',()=>{},/KRM_EXISTING_SOURCE/,{source:'0'.repeat(40)});
    reject('owner',()=>{},/KRM_EXISTING_OWNER/,{owner:'WRONG_OWNER'});
    reject('original-receipt',i=>i.original.receipt.sha256='0'.repeat(64),/KRM_EXISTING_REFERENCE_HASH/);
    reject('artifact',i=>i.artifacts[0].sha256='0'.repeat(64),/KRM_EXISTING_ARTIFACT_CHANGED/);
    reject('config',i=>i.config_artifacts[0].sha256='0'.repeat(64),/KRM_EXISTING_SOURCE_INPUT_CHANGED/);
    reject('source-input-hash',i=>i.source_identity.inputs[0].sha256='0'.repeat(64),/KRM_EXISTING_SOURCE_INPUT_CHANGED/);
    reject('missing-suite',i=>i.coverage.pop(),/KRM_EXISTING_REQUIRED_SUITE_MISSING/);
    reject('missing-fixed-suite',i=>i.coverage.shift(),/KRM_EXISTING_REQUIRED_SUITE_MISSING/);
    reject('root-escape',i=>i.original.receipt.path='../normal-build-receipt.json',/KRM_EXISTING_PATH_ESCAPE/);
    reject('production-root',i=>i.roots.BUILD_EVIDENCE=path.join(f.base,'ghost-island-production','ro-stack'),/KRM_EXISTING_ROOT_INVALID/);
    reject('production-child',i=>i.original.receipt.path='ghost-island-production/receipt.json',/KRM_EXISTING_PATH_ESCAPE/);
    reject('harness',i=>editReceipt(i,r=>r.harness.sha256='0'.repeat(64)),/KRM_EXISTING_HARNESS/);restore();
    reject('dependency',i=>editReceipt(i,r=>r.input_dependencies[0].sha256='0'.repeat(64)),/KRM_EXISTING_REUSE_DEPENDENCY_CHANGED/);restore();
    reject('incomplete-closure',i=>editReceipt(i,r=>r.dependency_closure_status='UNKNOWN'),/KRM_EXISTING_TEST_EVIDENCE/);restore();
    reject('reuse-binding',i=>editReceipt(i,r=>r.reuse.current_source_sha='0'.repeat(40)),/KRM_EXISTING_REUSE_BINDING/);restore();
    reject('environment',i=>i.coverage_contract[0].environment.runtime.version='99',/KRM_EXISTING_ENVIRONMENT/);
    reject('profile-drop',i=>i.contract.native_build.focused_tests.pop(),/KRM_EXISTING_FOCUSED_COVERAGE/);
    reject('retention-source',i=>i.contract.native_build.retained_output_contract.source_sha='0'.repeat(40),/KRM_EXISTING_RETENTION_BINDING/);
    reject('retention-harness',i=>i.contract.native_build.retained_output_contract.harnesses[0].sha256='0'.repeat(64),/KRM_EXISTING_RETENTION_HARNESS/);
    reject('storage-source',i=>i.contract.native_build.storage_test_applicability.current_source_sha='0'.repeat(40),/KRM_EXISTING_STORAGE_APPLICABILITY/);
    reject('storage-reason',i=>i.contract.native_build.storage_test_applicability.reason='IGNORE_MISSING',/KRM_EXISTING_STORAGE_APPLICABILITY/);
    reject('storage-evidence',i=>i.contract.native_build.storage_test_applicability.evidence.sha256='0'.repeat(64),/KRM_EXISTING_REFERENCE_HASH/);
    reject('silent-storage-drop',i=>delete i.contract.native_build.storage_test_applicability,/KRM_EXISTING_FOCUSED_COVERAGE/);
    const entryRow=f.input.coverage.find(r=>r.test.endsWith('/test-service-entry.py'));
    const entryFile=path.join(f.roots.TEST_EVIDENCE,entryRow.receipt.path),entryBytes=fs.readFileSync(entryFile);
    reject('retained-invocation',i=>{const row=i.coverage.find(r=>r.test===entryRow.test),r=JSON.parse(entryBytes);
      delete r.invocation_evidence;json(f.roots.TEST_EVIDENCE,row.receipt.path,r);row.receipt=f.ref('TEST_EVIDENCE',row.receipt.path);},
      /KRM_EXISTING_REFERENCE_TYPE/);fs.writeFileSync(entryFile,entryBytes);
    reject('python-missing-suite',i=>i.coverage.pop(),/COMMAND_FAILED:node/,{python:true});
    const junction=path.join(f.base,'junction');fs.symlinkSync(f.roots.BUILD_EVIDENCE,junction,'junction');
    reject('reparse-root',i=>i.roots.BUILD_EVIDENCE=junction,/KRM_EXISTING_ROOT_REPARSE/);
    assert.equal(cases,26);console.log('RETAINED_NEGATIVE_CASES = 26 PASS; fixture only');
    const cpp=path.join(f.roots.NATIVE_SOURCE,'src/map/persistent_agent.cpp'),raw=fs.readFileSync(cpp);
    try {reject('raw-byte-tamper',()=>fs.writeFileSync(cpp,raw.toString('utf8').replaceAll('\r\n','\n')),
      /KRM_EXISTING_SOURCE_(INPUT_CHANGED|CHANGED)/);} finally {fs.writeFileSync(cpp,raw);}
    try {reject('code-tamper',()=>fs.appendFileSync(cpp,'// TAMPERED FIXTURE CODE\r\n'),
      /KRM_EXISTING_SOURCE_CHANGED/);} finally {fs.writeFileSync(cpp,raw);}
    assert.equal(cases,28);console.log('NEGATIVE_CASES = 28 PASS; CRLF_CHECKOUT = PASS; fixture only');
  } finally {restore();f.cleanup();}
});
