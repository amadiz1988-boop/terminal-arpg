import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {KRM,krmServiceHistorySpec} from '../krm-release-identity.mjs';
import {krmDirectBuildProfile,inspectKrmNativeBuild,validateKrmNativeBuildReuse,serviceIndexBuildObservation,serviceIndexStateRegions,assertKrmCombatBuildCoverage} from '../krm-successor-contract.mjs';

test('service index retains mandatory combat build source coverage',()=>{
  const c=structuredClone(KRM);c.native.accepted_source_sha='bfd4c1a161617e0f55f099e354928cd945bfd74a';
  c.sql=c.sql.slice(0,4);c.sql.push({path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()});
  const profile={combat_tests:['combat'],focused_tests:[{test:'combat',inputs:['src/map/status.cpp','src/map/mob.cpp','src/map/persistent_agent.cpp']}]};
  assert.doesNotThrow(()=>assertKrmCombatBuildCoverage(profile,c));
  const legacy=structuredClone(c);legacy.sql.pop();assert.doesNotThrow(()=>assertKrmCombatBuildCoverage(profile,legacy));
  assert.throws(()=>assertKrmCombatBuildCoverage({...profile,combat_tests:[]},c),/COMBAT_OBSERVATION_BUILD_REQUIRED/);
  assert.throws(()=>assertKrmCombatBuildCoverage({...profile,focused_tests:[]},c),/COMBAT_OBSERVATION_SOURCE_COVERAGE_REQUIRED/);
  const unknown=structuredClone(c);unknown.sql[4].git_blob_sha256='0'.repeat(64);
  assert.throws(()=>assertKrmCombatBuildCoverage(profile,unknown),/SERVICE_INDEX_CONTRACT_INVALID/);
  const extra=structuredClone(c);extra.sql.push(extra.sql[4]);assert.throws(()=>assertKrmCombatBuildCoverage(profile,extra),/SERVICE_INDEX_CONTRACT_INVALID/);
});

// These synthetic prior receipts test reference validation. No Native suite,
// compiler, service, Production connection or real binary is executed/copied.
const ROOT=fileURLToPath(new URL('../../../',import.meta.url));
const EVIDENCE=process.env.KRM_EXISTING_FIXTURE_ROOT;
const PLAN=process.env.KRM_EXISTING_STORAGE_PLAN;
const GUARD=process.env.KRM_EXISTING_STORAGE_RESULT;
const PYTHON=process.env.KRM_EXISTING_PYTHON;
const NATIVE=process.env.KRM_EXISTING_RESTART_SOURCE;
const P06_ONLY=process.env.KRM_EXISTING_P06_ONLY==='1';
const RESTART_ONLY=process.env.KRM_EXISTING_RESTART_ONLY==='1';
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

function fixture(finite=false,restartMode='lf') {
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
    const admission='tools/pa-command-contract/test-service-entry-abuse.py',refine='tools/pa-command-contract/test-refine-fixture.py';
    const testPaths=['tools/pa-command-contract/build-and-test-pa-contract.ps1',
      'tools/pa-command-contract/refine-source-harness.mjs','tools/pa-command-contract/test-merchant-native.cpp',
      'tools/shared-service-hub/run_cpp_contract_test.py','tools/shared-service-hub/test_hub_package.py'];
    if(finite){
      c.native_build.focused_tests.find(x=>x.test===admission).artifacts=
        ['result.json','tests.log','compile.log','admission-extracted.cpp'];
      c.native_build.focused_tests.find(x=>x.test===refine).pass_marker=
        'REFINE_FIXTURE_NATIVE checks=99 failed=0 layer=EXTRACTED_NATIVE_OFFLINE';
    }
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
    if(restartMode==='wrong-blob')fs.appendFileSync(path.join(roots.NATIVE_SOURCE,restart),'# SYNTHETIC content tamper\n');
    if(finite)write(roots.NATIVE_SOURCE,admission,"# SYNTHETIC ONLY\nfinally:\n    for name in ['admission-test.exe', 'test.obj', 'compile.cmd']:\n        target.unlink(missing_ok=True)\n");
    const ignore=write(roots.NATIVE_SOURCE,'.gitignore','/*.exe\n'+(finite?'/db/import/map_index.txt\n':''));assert.ok(fs.existsSync(ignore));
    const materialized='src/map/persistent_agent.cpp';
    write(roots.NATIVE_SOURCE,'.gitattributes',materialized+' text eol=crlf\n'+
      (restartMode==='lf'?'':restart+' text eol=crlf\n'));
    const oldSha=commit(roots.NATIVE_SOURCE,[...inputs,'.gitignore','.gitattributes']);
    write(roots.NATIVE_SOURCE,'unrelated.txt','SYNTHETIC unrelated change\n');
    const sha=commit(roots.NATIVE_SOURCE,['unrelated.txt']);
    let testSha=sha,firstTestSha=sha;
    if(finite){
      testPaths.forEach(f=>fs.appendFileSync(path.join(roots.NATIVE_SOURCE,f),'// SYNTHETIC test-only change\n'));
      firstTestSha=commit(roots.NATIVE_SOURCE,testPaths);
      fs.appendFileSync(path.join(roots.NATIVE_SOURCE,testPaths[1]),'// SYNTHETIC later exact harness correction\n');
      testSha=commit(roots.NATIVE_SOURCE,[testPaths[1]]);
      git(roots.NATIVE_SOURCE,'branch','codex/g108-native-offline-harness-closure-20261005',testSha);
    }
    const cpp=path.resolve(roots.NATIVE_SOURCE,materialized);
    assert.ok(cpp.startsWith(roots.NATIVE_SOURCE+path.sep));assert.equal(fs.lstatSync(cpp).isSymbolicLink(),false);
    fs.unlinkSync(cpp);git(roots.NATIVE_SOURCE,'checkout-index','--index','--',materialized);
    if(restartMode!=='lf'){
      fs.unlinkSync(path.join(roots.NATIVE_SOURCE,restart));
      git(roots.NATIVE_SOURCE,'checkout-index','--index','--',restart);
    }
    const sourceBlob=git(roots.NATIVE_SOURCE,'rev-parse',sha+':'+materialized);
    assert.notEqual(git(roots.NATIVE_SOURCE,'hash-object','--no-filters',materialized),sourceBlob);
    assert.equal(git(roots.NATIVE_SOURCE,'hash-object','--path='+materialized,materialized),sourceBlob);
    assert.match(fs.readFileSync(cpp,'utf8'),/\r\n/);
    assert.equal(git(roots.NATIVE_SOURCE,'status','--porcelain=v1','--untracked-files=all'),'');
    c.native.accepted_source_sha=sha;c.native_build.source_sha=sha;
    if(finite)write(roots.NATIVE_SOURCE,'db/import/map_index.txt','SYNTHETIC OPTIONAL MAP INDEX\n');
    const sourceInputs=inputs.map(f=>({path:f,sha256:hash(fs.readFileSync(path.join(roots.NATIVE_SOURCE,f))),
      source_blob_oid:git(roots.NATIVE_SOURCE,'rev-parse',testSha+':'+f)}));
    const sourceMap=new Map(sourceInputs.map(x=>[x.path,x]));
    c.native_build.retained_output_contract={schema_version:'g108-native-retained-output-v1',source_sha:sha,
      harnesses:[entry,'tools/pa-command-contract/test-job-change.py'].map(f=>({test:f,
        sha256:sourceMap.get(f).sha256,source_blob_oid:sourceMap.get(f).source_blob_oid}))};
    if(finite)c.native_build.current_evidence_contract={schema_version:'g108-current-evidence-v1',source_sha:sha,
      harnesses:[admission,refine,refine.replace(/\.py$/,'.cpp')].map(f=>({...sourceMap.get(f)}))};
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
    const baseEnvironment={schema_version:1,runtime:{name:'fixture-runtime',version:'1.0'},
      toolchain:{name:'fixture-toolchain',version:'1.0'},flags:['SYNTHETIC_OFFLINE_ONLY']};
    const coverage=[],coverage_contract=[];
    for(const [n,suite] of profile.all.entries()) {
      const f=c.native_build.focused_tests.find(x=>x.test===suite),folder='suite-'+n;
      const environment={...baseEnvironment,flags:[...baseEnvironment.flags,
        ...(finite&&suite===testPaths[3]?['/utf-8']:[])]};
      if(finite&&suite==='tools/shared-service-hub/test_hub_package.py'){
        const name='db/import/map_index.txt',bytes=fs.readFileSync(path.join(roots.NATIVE_SOURCE,name));
        environment.optional_source_local_inputs=[{root:'NATIVE_SOURCE',path:name,present:true,bytes:bytes.length,sha256:hash(bytes)},
          {root:'NATIVE_SOURCE',path:'npc/custom/g8l_service_hub_merchant.txt',present:false,bytes:0,sha256:null}];
      }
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
      const observed=finite&&deps.some(f=>testPaths.includes(f))?
        deps.includes(testPaths[1])?testSha:firstTestSha:n===0?oldSha:sha;
      const aliases=finite&&(suite==='C++ M1 supply policy'||compiled==='kafra')?
        {[compiled+'.exe']:(compiled==='kafra'?'F20':'F13')+'.exe',[compiled+'.obj']:(compiled==='kafra'?'F20':'F13')+'.obj'}:
        finite&&profile.domains.includes(suite)&&suite.endsWith('.mjs')?
          {[path.basename(suite)+'.log.stderr']:'F'+(14+profile.domains.indexOf(suite))+'.stderr.log'}:{};
      const testArtifacts=artifactNames.map(name=>{write(roots.TEST_EVIDENCE,folder+'/'+(aliases[name]||name),
        name==='tests.log'?output+'\n':'SYNTHETIC evidence artifact\n');return ref('TEST_EVIDENCE',folder+'/'+(aliases[name]||name));});
      const artifactRoles=Object.entries(aliases).map(([role,actual])=>({role,reference:ref('TEST_EVIDENCE',folder+'/'+actual)}));
      if(artifactRoles.length){
        const invocation={schema_version:1,test:suite,source_sha:observed,
          harness_blob_oid:sourceMap.get(harness).source_blob_oid,environment,test_exit_code:0};
        if(compiled){
          const exe=path.join(roots.TEST_EVIDENCE,folder,aliases[compiled+'.exe']);
          const obj=path.join(roots.TEST_EVIDENCE,folder,aliases[compiled+'.obj']);
          const argv=['fixture-cl','/Fe"'+exe+'"','/Fo"'+obj+'"'];
          write(roots.TEST_EVIDENCE,folder+'/actual-compile.cmd',argv.join(' ')+'\n');
          invocation.compile={exit_code:0,argv,command_evidence:ref('TEST_EVIDENCE',folder+'/actual-compile.cmd')};
          invocation.test_argv=[exe];
        }else {invocation.argv=[process.execPath,path.join(roots.NATIVE_SOURCE,harness)];invocation.stderr=artifactRoles[0].reference;}
        json(roots.TEST_EVIDENCE,folder+'/invocation.json',invocation);
      }
      if(finite&&suite===admission){
        const state=fs.readFileSync(path.join(roots.NATIVE_SOURCE,'src/map/persistent_agent_state.cpp'),'utf8')
          .replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
        json(roots.TEST_EVIDENCE,folder+'/result.json',{result:'PASS',sql_checks:56,runtime_started:false,
          production_touched:false,schema_changed:false,source_sha256:hash(state)});
        testArtifacts.find(x=>x.path.endsWith('/result.json')).sha256=ref('TEST_EVIDENCE',folder+'/result.json').sha256;
      }
      if(finite&&suite===testPaths[3])json(roots.TEST_EVIDENCE,folder+'/invocation.json',{
        schema_version:1,test:suite,source_sha:observed,harness_blob_oid:sourceMap.get(harness).source_blob_oid,
        environment,compile:{exit_code:0,argv:['fixture-cl','/utf-8']},test_exit_codes:[0,0]});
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
      json(roots.TEST_EVIDENCE,folder+'/environment.json',{test:suite,source_sha:observed,environment});
      json(roots.TEST_EVIDENCE,folder+'/receipt.json',{schema_version:'native-test-evidence-v1',test:suite,
        result:'PASS',exit_code:0,dependency_closure_status:'COMPLETE',source_sha:observed,harness:sourceMap.get(harness),
        input_dependencies:deps.map(f=>sourceMap.get(f)),environment,
        environment_evidence:ref('TEST_EVIDENCE',folder+'/environment.json'),
        log:ref('TEST_EVIDENCE',folder+'/suite.log'),artifacts:testArtifacts,
        ...(finite&&[testSha,firstTestSha].includes(observed)?{product_source_sha:sha}:{}),
        ...(artifactRoles.length?{artifact_roles:artifactRoles}:{}),
        ...([entry,'tools/pa-command-contract/test-job-change.py'].includes(suite)||artifactRoles.length||finite&&suite===testPaths[3]?
          {invocation_evidence:ref('TEST_EVIDENCE',folder+'/invocation.json')}:{ }),
        ...(observed!==sha&&observed!==testSha?{reuse:{current_source_sha:finite&&observed===firstTestSha?testSha:sha,
          original_source_sha:observed,complete_dependency_closure:true}}:{})});
      coverage.push({test:suite,receipt:ref('TEST_EVIDENCE',folder+'/receipt.json')});
    }
    const input={schema_version:'krm-existing-native-build-input-v1',owner_task_id:c.owner,contract:c,roots,
      source_identity:{source_sha:sha,release_ref:c.native.release_ref,source_tree_oid:git(roots.NATIVE_SOURCE,'rev-parse',sha+'^{tree}'),
        inputs:sourceInputs},original,artifacts,
      ...(finite?{test_source_identity:{schema_version:'g108-test-source-v1',product_source_sha:sha,source_sha:testSha,
        source_tree_oid:git(roots.NATIVE_SOURCE,'rev-parse',testSha+'^{tree}'),
        ref:'refs/heads/codex/g108-native-offline-harness-closure-20261005'}}:{}),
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
  if(RESTART_ONLY){let positives=0,negatives=0;const restart='tools/pa-restart-restore/Test-PaRestartRestore.ps1';
    for(const mode of ['lf','crlf']){const g=fixture(false,mode);try {
      const file=path.join(g.roots.NATIVE_SOURCE,restart),raw=fs.readFileSync(file);
      const blob=git(g.roots.NATIVE_SOURCE,'rev-parse',g.c.native.accepted_source_sha+':'+restart);
      assert.equal(blob,'3d7bfc8faa2afaf640891734a6727294594eed25');
      assert.equal(git(g.roots.NATIVE_SOURCE,'hash-object','--path='+restart,restart),blob);
      assert.equal(raw.length,mode==='lf'?7292:7411);
      assert.equal(hash(raw),mode==='lf'?'c161414a281c843458885c3b3dcc544a87806ba6dcbb8a8249c5a9374cf610ad':
        '296c6757eeb0b9a81f4e9ca9da564f65e8448c3b1d20c71a4ec10ffad71a0440');
      const run=g.cli(g.input,true);assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
      const consumer=await import(pathToFileURL(path.join(g.roots.METADATA_SOURCE,'ops/ro-stack/krm-successor-contract.mjs')));
      const receipt=consumer.inspectKrmNativeBuild(g.outputFile,g.roots.NATIVE_SOURCE,g.c);
      assert.equal(receipt.receipt_status,'READY_FOR_SEAL_NOT_ADMITTED');positives++;
      console.log('RESTART_MATERIALIZATION_'+mode.toUpperCase()+' = PASS raw='+raw.length+'/'+hash(raw)+' blob='+blob);
      if(mode!=='crlf')continue;
      const row=g.input.coverage.find(r=>r.test===restart),recordFile=path.join(g.roots.TEST_EVIDENCE,row.receipt.path);
      const recordBytes=fs.readFileSync(recordFile),record=JSON.parse(recordBytes);
      const logFile=path.join(g.roots.TEST_EVIDENCE,record.log.path),logBytes=fs.readFileSync(logFile);
      const reject=(name,change,code)=>{try {
        const i=clone(g.input);change(i);
        const out=path.join(g.base,'restart-rejected-'+name+'.json');
        const r=g.cli(i,false,g.c.owner,g.c.native.accepted_source_sha,out);
        assert.equal(r.status,1,name+' unexpectedly passed');assert.match(r.stdout+'\n'+r.stderr,code,name);
        assert.equal(fs.existsSync(out),false);negatives++;console.log('RESTART_REJECT_'+name+' = PASS');
      }finally {fs.writeFileSync(file,raw);fs.writeFileSync(recordFile,recordBytes);fs.writeFileSync(logFile,logBytes);}};
      const sourceRow=i=>i.source_identity.inputs.find(r=>r.path===restart);
      reject('raw-hash',i=>sourceRow(i).sha256='0'.repeat(64),/KRM_EXISTING_SOURCE_INPUT_CHANGED/);
      reject('declared-oid',i=>sourceRow(i).source_blob_oid='0'.repeat(40),/KRM_EXISTING_SOURCE_INPUT_CHANGED/);
      reject('locked-digest',i=>i.contract.native_build.restart_contract.sha256='0'.repeat(64),/KRM_DIRECT_RESTART_CONTRACT_CHANGED/);
      reject('raw-eol-bytes',()=>{fs.writeFileSync(file,restartBytes);
        assert.notEqual(git(g.roots.NATIVE_SOURCE,'status','--porcelain=v1','--untracked-files=all'),'');
        assert.equal(git(g.roots.NATIVE_SOURCE,'hash-object','--path='+restart,restart),blob);
      },/KRM_EXISTING_SOURCE_CHANGED/);
      reject('content-tamper',()=>fs.appendFileSync(file,'# SYNTHETIC tamper\n'),/KRM_EXISTING_SOURCE_CHANGED/);
      const changeLog=(i,bytes)=>{fs.writeFileSync(logFile,bytes);const r=clone(record);
        r.log=g.ref('TEST_EVIDENCE',record.log.path);json(g.roots.TEST_EVIDENCE,row.receipt.path,r);
        i.coverage.find(r=>r.test===restart).receipt=g.ref('TEST_EVIDENCE',row.receipt.path);};
      reject('marker',i=>changeLog(i,logBytes.toString('utf8').replace('checks=41','checks=40')),/KRM_EXISTING_RESTART_EVIDENCE/);
      reject('pass-count',i=>changeLog(i,logBytes.toString('utf8').replace('PASS fixture 0\n','')),/KRM_EXISTING_RESTART_EVIDENCE/);
    }finally {g.cleanup();}}
    const g=fixture(false,'wrong-blob');try {
      const out=path.join(g.base,'restart-rejected-committed-blob.json');
      assert.equal(git(g.roots.NATIVE_SOURCE,'status','--porcelain=v1','--untracked-files=all'),'');
      const r=g.cli(g.input,false,g.c.owner,g.c.native.accepted_source_sha,out);
      assert.equal(r.status,1);assert.match(r.stdout+'\n'+r.stderr,/KRM_EXISTING_RESTART_EVIDENCE/);
      assert.equal(fs.existsSync(out),false);negatives++;console.log('RESTART_REJECT_committed-blob = PASS');
    }finally {g.cleanup();}
    assert.equal(positives,2);assert.equal(negatives,8);
    console.log('RESTART_GIT_BYTE_IDENTITY = 2 positive / 8 negative PASS; one affected group; original47/P06/real Native suites NOT_RUN');
    return;
  }
  if(P06_ONLY){const g=fixture(true);try {
    const run=g.cli(g.input,true);assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
    const consumer=await import(pathToFileURL(path.join(g.roots.METADATA_SOURCE,'ops/ro-stack/krm-successor-contract.mjs')));
    const receipt=consumer.inspectKrmNativeBuild(g.outputFile,g.roots.NATIVE_SOURCE,g.c);
    assert.equal(receipt.original_build.source_sha,g.c.native.accepted_source_sha);
    console.log('P06_SOURCE_LOCAL_POSITIVE = PASS; exact PRESENT raw reference and ABSENT; no fabricated Git identity; fixture only');
  } finally {g.cleanup();}return;}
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
  const g=fixture(true);try {
    const immutable=fs.readFileSync(path.join(g.roots.BUILD_EVIDENCE,'normal-build-receipt.json'));
    const run=g.cli(g.input,true);assert.equal(run.status,0,run.stdout+'\n'+run.stderr);
    const receipt=JSON.parse(fs.readFileSync(g.outputFile,'utf8'));
    const consumer=await import(pathToFileURL(path.join(g.roots.METADATA_SOURCE,'ops/ro-stack/krm-successor-contract.mjs')));
    assert.deepEqual(consumer.inspectKrmNativeBuild(g.outputFile,g.roots.NATIVE_SOURCE,g.c),receipt);
    assert.equal(receipt.native_git_sha,g.c.native.accepted_source_sha);
    assert.notEqual(receipt.test_source_identity.source_sha,receipt.native_git_sha);
    assert.equal(receipt.test_source_identity.source_sha,git(g.roots.NATIVE_SOURCE,'rev-parse','HEAD'));
    assert.equal(receipt.original_build.source_sha,receipt.native_git_sha);
    assert.ok(receipt.tests_run.some(r=>r.observed_source_sha!==receipt.native_git_sha &&
      r.observed_source_sha!==receipt.test_source_identity.source_sha));
    assert.equal(receipt.tests_run.length,30);
    assert.deepEqual(fs.readFileSync(path.join(g.roots.BUILD_EVIDENCE,'normal-build-receipt.json')),immutable);
    assert.equal(krmDirectBuildProfile(KRM).p.focused_tests.find(x=>x.test.endsWith('/test-refine-fixture.py')).pass_marker,
      'REFINE_FIXTURE_NATIVE checks=69 failed=0 layer=EXTRACTED_NATIVE_OFFLINE');
    assert.equal(krmDirectBuildProfile(KRM).p.focused_tests.find(x=>x.test.endsWith('/test-service-entry-abuse.py')).artifacts.length,7);
    console.log('FINITE_POSITIVE = PASS; Product/test-only descendant distinct; P08=99; P05=retained4; actual artifact-role mapping; corrected canonical P07; fixture only');
  } finally {g.cleanup();}
});

test('negative group: exact identity/coverage/root errors reject before READY output',()=>{
  if(P06_ONLY){const g=fixture(true);let cases=0;try {
    const suite='tools/shared-service-hub/test_hub_package.py',row=g.input.coverage.find(r=>r.test===suite);
    const recordFile=path.join(g.roots.TEST_EVIDENCE,row.receipt.path),recordBytes=fs.readFileSync(recordFile);
    const original=JSON.parse(recordBytes),envFile=path.join(g.roots.TEST_EVIDENCE,original.environment_evidence.path);
    const envBytes=fs.readFileSync(envFile);
    const reject=(name,change,code)=>{try {
      const i=clone(g.input),r=clone(original),env=JSON.parse(envBytes);change(env.environment);
      r.environment=clone(env.environment);i.coverage_contract.find(x=>x.test===suite).environment=clone(env.environment);
      json(g.roots.TEST_EVIDENCE,r.environment_evidence.path,env);r.environment_evidence=g.ref('TEST_EVIDENCE',r.environment_evidence.path);
      json(g.roots.TEST_EVIDENCE,row.receipt.path,r);i.coverage.find(x=>x.test===suite).receipt=g.ref('TEST_EVIDENCE',row.receipt.path);
      const out=path.join(g.base,'p06-rejected-'+name+'.json'),result=g.cli(i,false,g.c.owner,g.c.native.accepted_source_sha,out);
      assert.equal(result.status,1,name+' unexpectedly passed');assert.match(result.stdout+'\n'+result.stderr,code);
      assert.equal(fs.existsSync(out),false);cases++;
    }finally {fs.writeFileSync(recordFile,recordBytes);fs.writeFileSync(envFile,envBytes);}};
    reject('present-mismatch',e=>e.optional_source_local_inputs[0].present=false,/KRM_EXISTING_P06_LOCAL_PRESENCE/);
    reject('wrong-hash',e=>e.optional_source_local_inputs[0].sha256='0'.repeat(64),/KRM_EXISTING_REFERENCE_HASH/);
    reject('wrong-size',e=>e.optional_source_local_inputs[0].bytes++,/KRM_EXISTING_P06_LOCAL_SIZE/);
    reject('wrong-root',e=>e.optional_source_local_inputs[0].root='TEST_EVIDENCE',/KRM_EXISTING_P06_LOCAL_BINDING/);
    reject('path-escape',e=>e.optional_source_local_inputs[0].path='../map_index.txt',/KRM_EXISTING_P06_LOCAL_BINDING/);
    reject('unbound',e=>delete e.optional_source_local_inputs,/KRM_EXISTING_P06_LOCAL_BINDING/);
    reject('fake-absent-hash',e=>e.optional_source_local_inputs[1].sha256='0'.repeat(64),/KRM_EXISTING_P06_LOCAL_ABSENCE/);
    reject('absent-mismatch',e=>e.optional_source_local_inputs[1].present=true,/KRM_EXISTING_P06_LOCAL_PRESENCE/);
    reject('fake-git',e=>e.optional_source_local_inputs[0].source_blob_oid='0'.repeat(40),/KRM_EXISTING_P06_LOCAL_BINDING/);
    assert.equal(cases,9);console.log('P06_SOURCE_LOCAL_NEGATIVE_CASES = 9 PASS; original47 cases not rerun');
  }finally {g.cleanup();}return;}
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
  const g=fixture(true);let finiteCases=0;const changedFiles=new Map();
  const rewrite=(reference,change)=>{const file=path.join(g.roots[reference.root],reference.path);
    if(!changedFiles.has(file))changedFiles.set(file,fs.readFileSync(file));
    const record=JSON.parse(fs.readFileSync(file,'utf8'));change(record);json(g.roots[reference.root],reference.path,record);
    return g.ref(reference.root,reference.path);};
  const edit=(i,suite,change)=>{const row=i.coverage.find(r=>r.test===suite);row.receipt=rewrite(row.receipt,change);};
  const rejectFinite=(name,change,code)=>{try {
    const i=clone(g.input);change(i);const out=path.join(g.base,'finite-rejected-'+name+'.json');
    const r=g.cli(i,false,g.c.owner,g.c.native.accepted_source_sha,out);
    assert.equal(r.status,1,name+' unexpectedly passed');assert.match(r.stdout+'\n'+r.stderr,code,name);
    assert.equal(fs.existsSync(out),false);finiteCases++;
  } finally {changedFiles.forEach((bytes,file)=>fs.writeFileSync(file,bytes));changedFiles.clear();}};
  const fixed='tools/pa-command-contract/build-and-test-pa-contract.ps1';
  const admission='tools/pa-command-contract/test-service-entry-abuse.py';
  const cpp='C++ M1 supply policy',domain='tools/pa-command-contract/merchant-source-harness.mjs';
  const hub='tools/shared-service-hub/run_cpp_contract_test.py';
  try {
    rejectFinite('test-ref',i=>i.test_source_identity.ref='refs/heads/codex/not-admitted',/KRM_EXISTING_TEST_SOURCE_IDENTITY/);
    rejectFinite('test-tree',i=>i.test_source_identity.source_tree_oid='0'.repeat(40),/KRM_EXISTING_TEST_SOURCE_IDENTITY/);
    rejectFinite('product-tree',i=>i.source_identity.source_tree_oid=i.test_source_identity.source_tree_oid,/KRM_EXISTING_SOURCE_IDENTITY/);
    rejectFinite('test-product',i=>i.test_source_identity.product_source_sha='0'.repeat(40),/KRM_EXISTING_TEST_SOURCE_IDENTITY/);
    rejectFinite('harness-at-product',i=>edit(i,fixed,r=>r.source_sha=i.source_identity.source_sha),/KRM_EXISTING_REUSE_DEPENDENCY_CHANGED/);
    rejectFinite('fresh-run-product',i=>edit(i,fixed,r=>r.product_source_sha='0'.repeat(40)),/KRM_EXISTING_TEST_PRODUCT_BINDING/);
    rejectFinite('current-harness',i=>i.contract.native_build.current_evidence_contract.harnesses[0].sha256='0'.repeat(64),/KRM_EXISTING_CURRENT_HARNESS/);
    rejectFinite('current-marker',i=>i.contract.native_build.focused_tests.find(r=>r.test.endsWith('/test-refine-fixture.py')).pass_marker='IGNORE_CHECKS',/KRM_EXISTING_FOCUSED_COVERAGE/);
    rejectFinite('admission-result',i=>edit(i,admission,r=>{r.artifacts=r.artifacts.map(a=>a.path.endsWith('/result.json')?
      rewrite(a,x=>x.sql_checks=0):a);}),/KRM_EXISTING_ADMISSION_RETENTION/);
    rejectFinite('role-duplicate',i=>edit(i,cpp,r=>r.artifact_roles.push(clone(r.artifact_roles[0]))),/KRM_EXISTING_ARTIFACT_ROLE/);
    rejectFinite('role-malformed',i=>edit(i,cpp,r=>r.artifact_roles=null),/KRM_EXISTING_ARTIFACT_ROLE/);
    rejectFinite('role-without-current-contract',i=>{delete i.contract.native_build.current_evidence_contract;
      for(const suffix of ['/test-service-entry-abuse.py','/test-refine-fixture.py']){
        const t=KRM.native_build.focused_tests.find(r=>r.test.endsWith(suffix));
        Object.assign(i.contract.native_build.focused_tests.find(r=>r.test===t.test),clone(t));
      }
    },/KRM_EXISTING_ARTIFACT_ROLE/);
    rejectFinite('role-false-ref',i=>edit(i,cpp,r=>r.artifact_roles[0].reference.sha256='0'.repeat(64)),/KRM_EXISTING_ARTIFACT_ROLE/);
    rejectFinite('role-argv',i=>edit(i,cpp,r=>{r.invocation_evidence=rewrite(r.invocation_evidence,x=>x.compile.argv[1]='/Fe"wrong.exe"');}),/KRM_EXISTING_ROLE_COMPILE/);
    rejectFinite('stderr-runner',i=>edit(i,domain,r=>{r.invocation_evidence=rewrite(r.invocation_evidence,x=>x.argv=['wrong-runner']);}),/KRM_EXISTING_ROLE_STDERR/);
    rejectFinite('canonical-utf8',i=>edit(i,hub,r=>{r.invocation_evidence=rewrite(r.invocation_evidence,x=>x.compile.argv=[]);}),/KRM_EXISTING_CORRECTED_CANONICAL_RUNNER/);
    rejectFinite('original-build-reattribution',i=>{i.original.receipt=rewrite(i.original.receipt,r=>r.sourceSha=i.test_source_identity.source_sha);},/KRM_EXISTING_ORIGINAL_BUILD/);
    const dirty=path.join(g.roots.NATIVE_SOURCE,fixed),raw=fs.readFileSync(dirty);
    try {rejectFinite('dirty-test-tree',()=>fs.appendFileSync(dirty,'// dirty synthetic input\n'),/KRM_EXISTING_SOURCE_CHANGED/);}
    finally {fs.writeFileSync(dirty,raw);}
    rejectFinite('runtime-commit',i=>{const runtime='src/map/persistent_agent.cpp';
      fs.appendFileSync(path.join(g.roots.NATIVE_SOURCE,runtime),'// forbidden synthetic runtime change\n');
      const old=i.test_source_identity.source_sha,next=commit(g.roots.NATIVE_SOURCE,[runtime]);
      git(g.roots.NATIVE_SOURCE,'update-ref',i.test_source_identity.ref,next,old);
      i.test_source_identity.source_sha=next;i.test_source_identity.source_tree_oid=git(g.roots.NATIVE_SOURCE,'rev-parse','HEAD^{tree}');
    },/KRM_EXISTING_TEST_ONLY_DIFF/);
    assert.equal(finiteCases,19);console.log('FINITE_NEGATIVE_CASES = 19 PASS; no runtime/dirty/fake build identity or alias/argv weakening');
  } finally {g.cleanup();}
});

// Read-only exact-build and extracted-region checks. No Native test/build rerun.
test('service index import keeps actual isolated build observation and tested region identity',()=>{
  const base='C:/Users/Administrator/.codex/builds/g108-service-index-bfd4c1a';
  const native='C:/Users/Administrator/.codex/worktrees/g8l108-direct-job-native';
  const decode=p=>{const b=fs.readFileSync(p);return new TextDecoder(b[0]===255&&b[1]===254?'utf-16le':'utf-8').decode(b).replace(/^\uFEFF/,'');};
  const result=JSON.parse(decode(base+'/result.json')),inv=JSON.parse(decode(base+'/invocation.json')),script=decode(base+'/run-build.ps1');
  const sha='bfd4c1a161617e0f55f099e354928cd945bfd74a',log=base+'/normal-build.log';
  const verify=(r=result,i=inv,scriptText=script)=>serviceIndexBuildObservation(r,i,scriptText,sha,path.resolve(native),log,hash(fs.readFileSync(log)));
  assert.equal(verify().artifacts,result.binaries);assert.equal(verify().runtimeStarted,false);
  for(const change of [r=>r.exitCode=1,r=>r.sourceSha='0'.repeat(40),r=>r.sourceStatusAfter=['M source'],r=>r.finishedUtc='invalid']){
    const bad=clone(result);change(bad);assert.throws(()=>verify(bad),/SERVICE_BUILD_OBSERVATION/);
  }
  const bad=clone(inv);bad.arguments.push('/p:ForceImportBeforeCppTargets=unknown');assert.throws(()=>verify(result,bad),/SERVICE_BUILD_OBSERVATION/);
  assert.throws(()=>verify(result,inv,script+'# changed'),/SERVICE_BUILD_SCRIPT/);
  const old=spawnSync('git',['show','4e636565c4d360c5114589668f1035eae22aaf84:src/map/persistent_agent_state.cpp'],{cwd:native,windowsHide:true}).stdout.toString();
  const current=fs.readFileSync(path.join(native,'src/map/persistent_agent_state.cpp'),'utf8');
  const proof=serviceIndexStateRegions('tools/pa-restart-restore/Test-PaRestartRestore.ps1',old,current);
  assert.equal(proof.regions.length,2);assert.throws(()=>serviceIndexStateRegions(proof.test,old,current+'\n// unrelated'),/UNRELATED_CHANGE/);
  assert.throws(()=>serviceIndexStateRegions('tools/pa-command-contract/test-service-entry-abuse.py',old,current),/UNREVIEWED_HARNESS/);
});
