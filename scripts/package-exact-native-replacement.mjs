#!/usr/bin/env node
import {assertDeployablePath} from '../ops/ro-stack/local-ingest-policy.mjs';
// Package the PC-approved D Release artifacts; never rebuild/overwrite them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { EXACT_NATIVE_REPLACEMENT as p, EXACT_RELEASE_SUITE, EXACT_REQUIRED_SUITES } from '../ops/ro-stack/exact-native-replacement.mjs';
import { git, verifyNativeRemote, groups, shutdownContract } from '../ops/ro-stack/native-promotion-contract.mjs';
import { digest, windowsPowerShellEnv } from '../ops/ro-stack/legacy-production-baseline.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const need=(ok,code)=>{if(!ok)throw Error(code);};
const write=(f,v)=>fs.writeFileSync(f,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n',{flag:'wx'});
const a=Object.fromEntries(process.argv.slice(2).flatMap((x,i,v)=>x.startsWith('--')?[[x.slice(2),v[i+1]]]:[]));
async function main(){
  need(a.output && a.artifacts,'OUTPUT_AND_ARTIFACT_ROOT_REQUIRED');
  const output=path.resolve(a.output), donor=fs.realpathSync(a.artifacts);
  assertDeployablePath(output); assertDeployablePath(donor); assertDeployablePath(p.committedReport);
  const resume=a['resume-before-tests']==='true';
  need((!fs.existsSync(output) || resume && !fs.existsSync(path.join(output,'tests')) && !fs.existsSync(path.join(output,'build-receipt.json'))) && !output.toLowerCase().startsWith(root.toLowerCase()+path.sep) &&
    !output.toLowerCase().startsWith('c:\\users\\administrator\\ghost-island-production\\'), 'FRESH_EXTERNAL_OUTPUT_REQUIRED');
  const authority=JSON.parse(fs.readFileSync(path.join(root,'docs/project-control/production-release-authority.json'))).native;
  verifyNativeRemote(donor,p.to,authority);
  need(git(donor,'rev-parse','HEAD')===p.to && git(donor,'rev-parse','HEAD^{tree}')===p.tree &&
    git(donor,'diff','HEAD','--')==='', 'DONOR_TRACKED_SOURCE_CHANGED');
  const expected={'login-server.exe':p.loginBinary,'char-server.exe':p.charBinary,'map-server.exe':p.binary};
  for(const [name,hash] of Object.entries(expected)) need(digest(path.join(donor,name))===hash,'APPROVED_ARTIFACT_CHANGED:'+name);
  const executionFile=path.join(donor,'tools/pa-command-contract/out/death-release-6b87b345f180.json');
  const execution=JSON.parse(fs.readFileSync(executionFile));
  need(digest(executionFile)===p.regressionReceipt && execution.sha===p.to && execution.tree===p.tree &&
    execution.base===p.from && execution.build?.rebuild===true && execution.build.configuration==='Release' &&
    execution.build.platform==='x64' && execution.freshFetch && execution.freshTree &&
    execution.productionTouched===false,'BUILD_EXECUTION_EVIDENCE_INVALID');
  fs.mkdirSync(output,{recursive:true});
  const source=path.join(output,'source');
  if (!resume) {
    git(output,'clone','--config','core.autocrlf=true','--no-tags','--single-branch','--branch',p.branch,p.repository,source);
    git(source,'checkout','--detach',p.to);
  }
  // Fetch the previous deployed lineage only for diff/regression evidence.
  git(source,'fetch','--no-tags','--no-write-fetch-head','origin','refs/heads/main');
  verifyNativeRemote(source,p.to,authority);
  need(git(source,'rev-parse','HEAD^{tree}')===p.tree && git(source,'status','--porcelain=v1','--untracked-files=all')==='','CLEAN_EXACT_TREE_REQUIRED');
  need(git(source,'merge-base',p.from,p.to)===p.from,'SUCCESSOR_ANCESTRY_REQUIRED');
  const report=fs.readFileSync(path.join(source,p.committedReport),'utf8');
  need(report.includes('Full rAthena.sln Release x64 Rebuild') && report.includes('CI-824-TW') &&
    report.includes('SOURCE_REGRESSION_CLOSED = YES'),'COMMITTED_BUILD_REPORT_MISSING');
  for(const [name,hash] of Object.entries(expected)){
    if (!resume) fs.copyFileSync(path.join(donor,name),path.join(source,name),fs.constants.COPYFILE_EXCL);
    need(digest(path.join(source,name))===hash,'PACKAGE_BINARY_CHANGED');
  }
  const contract='conf/persistent_agent_commands.json';
  need(digest(path.join(source,contract))===p.schema && git(source,'rev-parse','HEAD:'+contract)===p.schemaBlob,'MATERIALIZED_SCHEMA_CHANGED');
  const normalized=fs.readFileSync(path.join(source,contract),'utf8').replace(/\r\n/g,'\n');
  need(createHash('sha256').update(normalized).digest('hex').toUpperCase()===p.schemaGitHash &&
    JSON.parse(normalized).contractVersion===1,'SCHEMA_BLOB_OR_VERSION_CHANGED');
  write(path.join(output,'build-execution.json'),execution);
  fs.copyFileSync(path.join(source,p.committedReport),path.join(output,'committed-build-report.md'),fs.constants.COPYFILE_EXCL);
  for(const [name,expectedHash] of [['death-final-release-build-v3.log',p.buildLog],['death-final-release-build-v3.binlog',p.buildBinlog],['death-release-6b87b345f180.json',p.regressionReceipt]]){
    const from=path.join(donor,'tools/pa-command-contract/out',name);
    need(digest(from)===expectedHash,'BUILD_EVIDENCE_CHANGED:'+name);
    const dest=name.endsWith('.json')?'regression-execution.json':name;
    fs.copyFileSync(from,path.join(output,dest),fs.constants.COPYFILE_EXCL);
  }
  const testDir=path.join(output,'tests');fs.mkdirSync(testDir);
  const suites=[];
  async function run(id,cmd,args){
    const logName=String(suites.length).padStart(2,'0')+'-'+path.basename(id).replace(/[^a-z0-9.-]/gi,'_')+'.log';
    const logFile=path.join(testDir,logName),fd=fs.openSync(logFile,'wx');
    console.log('RUN '+id);
    let code;
    try{code=await new Promise((resolve,reject)=>{
      const child=spawn(cmd,args,{cwd:source,windowsHide:true,env:windowsPowerShellEnv(),stdio:['ignore',fd,fd]});
      const timer=setTimeout(()=>{child.kill();reject(Error('BOUNDED_SUITE_TIMEOUT:'+id));},600000);
      child.on('error',e=>{clearTimeout(timer);reject(e);});child.on('exit',c=>{clearTimeout(timer);resolve(c);});
    });}finally{fs.closeSync(fd);}
    need(code===0,'SUITE_FAILED:'+id+':'+logFile);
    suites.push({test_suite:id,result:'PASS',receipt:{path:'tests/'+logName,sha256:digest(logFile)}});
    console.log('PASS '+id);
  }
  // Reuse the exact successor's 19 completed programs; do not reopen historical gates.
  const regression=execution.regressions;
  need(regression.pass===true && regression.liveMutation===false && regression.tests.length===19 &&
    regression.tests.every(t=>t.exit===0 && !t.error),'SUCCESSOR_REGRESSION_FAILED');
  for(const id of new Set([...Object.values(groups),...EXACT_REQUIRED_SUITES])){
    const file=id==='C++ M1 supply policy'?'tools/pa-command-contract/build-and-test-m1-supply-policy.ps1':id;
    const deathName={
      'tools/pa-command-contract/build-and-test-death-return.ps1':'death-executor',
      'tools/pa-command-contract/test-death-return-scope.mjs':'death-scope',
      'tools/pa-kafra-save/generate-catalog.mjs':'kafra-catalog'
    }[id];
    if(deathName){
      const t=execution.tests.find(t=>t.name===deathName);
      need(t?.exit===0 && path.resolve(t.log).startsWith(path.resolve(donor,'tools/pa-command-contract/out')+path.sep) &&
        digest(t.log)===t.sha256 && fs.existsSync(path.join(source,file)),'DEATH_SUITE_EVIDENCE_INVALID:'+id);
      const logName=deathName+'.log';
      fs.copyFileSync(t.log,path.join(testDir,logName),fs.constants.COPYFILE_EXCL);
      suites.push({test_suite:id,result:'PASS',receipt:{path:'tests/'+logName,sha256:t.sha256}});
      continue;
    }
    const matches=regression.tests.filter(t=>t.args.includes(file));
    if(matches.length===0 && file==='tools/pa-quarantine-idle-recovery/build-and-test.ps1'){
      await run(id,'powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',file]);
      continue;
    }
    need(matches.length===1 && fs.existsSync(path.join(source,file)),'REQUIRED_SUITE_MISSING:'+id);
    const test=matches[0];
    need(path.resolve(test.log).startsWith(path.resolve(donor,'tools/pa-command-contract/out/world-map-regressions')+path.sep),'TEST_LOG_PATH_INVALID');
    const logName=String(suites.length).padStart(2,'0')+'-'+test.name+'.log';
    fs.copyFileSync(test.log,path.join(testDir,logName),fs.constants.COPYFILE_EXCL);
    suites.push({test_suite:id,result:'PASS',receipt:{path:'tests/'+logName,sha256:digest(path.join(testDir,logName))}});
    console.log('VERIFIED_INHERITED '+id);
  }
  need(shutdownContract(source),'SHUTDOWN_CONTRACT_FAILED');
  // Preserve newly generated untracked test evidence outside the clean source.
  // Never remove any file from the original D checkout.
  const generated=git(source,'ls-files','--others','--exclude-standard').split(/\r?\n/).filter(Boolean);
  for(const file of generated){
    need(/^tools\/[a-z0-9-]+\/out\/[a-zA-Z0-9_./-]+$/.test(file),'UNEXPECTED_UNTRACKED_FILE:'+file);
    const from=path.resolve(source,file),to=path.resolve(output,'generated-test-evidence',file);
    need(from.startsWith(source+path.sep) && to.startsWith(path.join(output,'generated-test-evidence')+path.sep) &&
      fs.lstatSync(from).isFile(),'GENERATED_PATH_INVALID');
    fs.mkdirSync(path.dirname(to),{recursive:true});fs.renameSync(from,to);
  }
  need(git(source,'status','--porcelain=v1','--untracked-files=all')==='' && git(source,'rev-parse','HEAD')===p.to,'SOURCE_CHANGED_AFTER_TESTS');
  const pin=file=>({path:file,sha256:digest(path.join(output,file))});
  write(path.join(output,'tests/exact-release-contracts.json'),{result:'PASS',
    marker:'EXACT_M1_REQUIRED_CONTRACTS_PASS',native_git_sha:p.to,source_tree:p.tree,
    suites:suites.map(x=>({test_suite:x.test_suite,receipt:x.receipt})),
    web_source_sha:git(root,'rev-parse','HEAD'),web_source_clean:git(root,'diff','HEAD','--','ops/ro-stack/dashboard.mjs','ops/ro-stack/dashboard','ops/ro-stack/persistent-agent')==='',
    scope:'Current M1 executor and security coverage. Retired storage/economy fixture behaviors are not reintroduced.'});
  const extra={test_suite:EXACT_RELEASE_SUITE,result:'PASS',receipt:pin('tests/exact-release-contracts.json')};
  const receipt={schema_version:'native-build-v1',build_id:'approved-artifact-'+randomUUID(),built_at:'SEE_CAPTURED_BUILD_EXECUTION',
    packaged_at:new Date().toISOString(),native_git_sha:p.to,source_tree:p.tree,canonical_repository:p.repository,canonical_branch:p.branch,
    build_configuration:'Release x64',toolchain:{version:'MSBuild 2022 BuildTools; captured successful D execution'},
    binary_path:'source/map-server.exe',binary_sha256:p.binary,artifacts:Object.entries(expected).map(([path,sha256])=>({path,sha256})),
    config_artifacts:[{source_path:contract,candidate_package_path:'source/'+contract,source_git_sha:p.to,source_blob_oid:p.schemaBlob,sha256:p.schema}],
    source_root:source,source_tree_state:'CLEAN',tests_run:[...suites,extra],tests_result:'PASS',
    build_log:pin('death-final-release-build-v3.log'),build_binlog:pin('death-final-release-build-v3.binlog'),
    build_execution:pin('build-execution.json'),regression_execution:pin('regression-execution.json'),
    build_evidence_kind:'RAW_MSBUILD_LOG_AND_BINLOG',committed_build_report:pin('committed-build-report.md'),
    provenance_model:'SOURCE_SHA_LOCKED_REBUILD',rebuild_executed_by:'D',rebuilt_by_packager:false};
  write(path.join(output,'build-receipt.json'),receipt);
  console.log(JSON.stringify({result:'PASS',build_receipt:path.join(output,'build-receipt.json'),sha256:digest(path.join(output,'build-receipt.json')),suites:suites.length,production_mutated:false}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
