import {assertDeployablePath} from './local-ingest-policy.mjs';
// Exact e783 map rebuild on the accepted b5fb component baseline. No runtime entrypoint.
import { expandNativeSource } from '../../scripts/lib/pa-source.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {G138_FINAL,G138_PINS,G138_CONFIG,g138Coverage,assertG138ReuseInputs,assertG138CompositeBodies} from './krm-g138-build.mjs';
export const RECOVERY_PROFILE='HUNT_RECOVERY_E783_MAP_BUILD_V1';
export const RECOVERY_PINS=Object.freeze({source:'e783ec59ec552f70e7fe1f99b7734810302aec56',
  tree:'dbcdc265f1715c9ce765ca17fad311a9f465a8bf',parent:G138_FINAL.source,
  ref:'refs/heads/codex/hunt-recovery-return-20261012',owner:'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1',
  test:'d2782843a45c7e70c886b598373749940132dfe0d6a511077b85cbfc486013d2'});
export const RECOVERY_PATHS=['src/map/persistent_agent.cpp','src/map/persistent_agent_recovery_policy.hpp',
  'src/map/persistent_agent_survival.inc','tools/pa-recovery-policy/build-and-test-recovery-policy.ps1',
  'tools/pa-recovery-policy/test_recovery_policy.cpp'];
export const RECOVERY_POSTBUILD=Object.freeze({
  blocker:'db1361d0a13dc3e4aade348fb46dfcc1e7a672642091cf6fcfe444fe489e7ef9',blocker_bytes:4635,
  job:'2d5cbd14acbab996565c993a9f5127826f92d79b9fc749ee0b730f23e0e22969',
  authority:'db7f664e145b109622283fb075e42549a610e3f9',
  producer:Object.freeze({git_sha:'271adec93900adfdf56410c30cdef4bc3e969c36',
    module_sha256:'d7bc35d927ad99d4e255720fb0362070268b99d6333f5791ff8f66de5f7717c6'})});
const P=RECOVERY_PINS,eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),hash=b=>createHash('sha256').update(b).digest('hex');
const need=(v,c)=>{if(!v)throw Error('KRM_RECOVERY_'+c);};
const json=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{windowsHide:true,maxBuffer:16*2**20}).toString().trim();
const norm=p=>path.resolve(p).toLowerCase(),samePath=(a,b)=>norm(a)===norm(b);
const safe=p=>{assertDeployablePath(p);need(typeof p==='string'&&path.isAbsolute(p),'ABSOLUTE_PATH');
  need(!norm(p).split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION');
  need(norm(fs.realpathSync.native(p))===norm(p)&&!fs.lstatSync(p).isSymbolicLink(),'REPARSE');return p;};
const observe=p=>{const b=fs.readFileSync(safe(p));return {path:p,bytes:b.length,sha256:hash(b)};};
export function recoveryRef(r){need(r&&Number.isSafeInteger(r.bytes)&&r.bytes>=0&&/^[a-f0-9]{64}$/.test(r.sha256||''),'REFERENCE');
  const actual=observe(r.path);need(actual.bytes===r.bytes&&actual.sha256===r.sha256,'REFERENCE_CHANGED');return r.path;}
const pinned=(r,h)=>{need(r?.sha256===h,'EVIDENCE_PIN');return json(recoveryRef(r));};
const keys=(o,k)=>need(o&&eq(Object.keys(o).sort(),[...k].sort()),'FIELDS');
export function recoveryProfile(c){const p=c?.native_build;
  keys(p,['schema_version','profile','source_sha','source_tree','baseline_sha','parent_sha','release_ref',
    'config_paths','changed_runtime_paths','changed_test_paths','changed_config_paths','evidence']);
  need(p.schema_version===1&&p.profile===RECOVERY_PROFILE&&p.source_sha===P.source&&p.source_tree===P.tree&&
    p.baseline_sha===P.parent&&p.parent_sha===P.parent&&p.release_ref===P.ref&&c.owner===P.owner&&
    c.native?.accepted_source_sha===P.source&&c.native.release_ref===P.ref&&c.native.repository===G138_PINS.repository&&
    c.rollover?.native_mode==='APPLY'&&c.rollover.predecessor?.release?.native_sha===P.parent&&
    eq(p.config_paths,G138_CONFIG)&&eq(p.changed_runtime_paths,RECOVERY_PATHS.slice(0,3))&&
    eq(p.changed_test_paths,RECOVERY_PATHS.slice(3))&&eq(p.changed_config_paths,[]),'PROFILE');
  keys(p.evidence,['baseline','plan','previous_attempt','recovery_test','map_build']);
  need(p.evidence.baseline===G138_FINAL.completed_receipt&&p.evidence.plan===G138_FINAL.plan&&
    p.evidence.previous_attempt===G138_FINAL.attempt&&p.evidence.recovery_test===P.test&&
    /^[a-f0-9]{64}$/.test(p.evidence.map_build||''),'PROFILE_EVIDENCE');return p;
}
export function assertRecoverySource(s){need(s.head===P.source&&s.tree===P.tree&&s.parent===P.parent&&s.clean===true&&
  s.repository===G138_PINS.repository&&eq(s.delta,[...RECOVERY_PATHS].sort()),'SOURCE');return true;}
function source(root){safe(root);const s={head:git(root,'rev-parse','HEAD'),tree:git(root,'rev-parse','HEAD^{tree}'),
  parent:git(root,'rev-parse','HEAD^'),clean:git(root,'status','--porcelain=v1','--untracked-files=all')==='',
  repository:git(root,'remote','get-url','origin'),delta:git(root,'diff','--name-only',P.parent,'HEAD').split(/\r?\n/).filter(Boolean)};
  assertRecoverySource(s);return s;}
export function recoveryArgv(plan,root,output){const out=path.resolve(output).replaceAll('\\','/');
  need(samePath(plan.source.root,root),'SOURCE_ROOT');
  return plan.actualBuildCliDraft.map(v=>{const m=/^\/p:(OutDir|IntDir|G138BuildRoot)=/.exec(v);
    return m?'/p:'+m[1]+'='+({OutDir:out+'/bin/',IntDir:out+'/obj/map-server/',G138BuildRoot:out+'/'}[m[1]]):v;});}
function context(i){keys(i,['schema_version','owner_task_id','roots','evidence']);keys(i.roots,['native','map','metadata']);
  keys(i.evidence,['baseline','plan','previous_attempt','recovery_test']);
  need(i.schema_version==='hunt-recovery-map-job-v1'&&i.owner_task_id===P.owner,'JOB');
  const {native,metadata,map}=i.roots;safe(native);safe(metadata);safe(path.dirname(map));
  need(samePath(metadata,fileURLToPath(new URL('../../',import.meta.url))),'METADATA_ROOT');
  need(path.isAbsolute(map)&&!norm(map).split(path.sep).includes('ghost-island-production')&&
    !norm(map).startsWith(norm(native)+path.sep)&&!norm(map).startsWith(norm(metadata)+path.sep),'OUTPUT');
  const s=source(native),baseline=pinned(i.evidence.baseline,G138_FINAL.completed_receipt),plan=pinned(i.evidence.plan,G138_FINAL.plan),
    previous=pinned(i.evidence.previous_attempt,G138_FINAL.attempt);
  g138Coverage(baseline);need(baseline.native_git_sha===P.parent,'BASELINE');
  const proof=json(recoveryRef(baseline.test_applicability[2].proof)),texts=new Map();
  assertG138CompositeBodies(proof,(sha,p)=>{const key=sha+':'+p;
    if(!texts.has(key))texts.set(key,expandNativeSource(git(native,'show',key),native,p,sha,/^src\/map\/persistent_agent[^/]*\.(?:cpp|inc|hpp)$/.test(p)).replace(/\r\n/g,'\n'));return texts.get(key);},P.source);
  need(i.evidence.recovery_test.sha256===P.test,'TEST_PIN');recoveryRef(i.evidence.recovery_test);
  recoveryRef(plan.override);const inventory=pinned(plan.originalInputInventory,G138_FINAL.input_inventory);
  const retained=[...baseline.artifacts,...baseline.symbols,...baseline.config_artifacts]
    .map(r=>({path:r.source_file,bytes:r.size,sha256:r.sha256}));retained.forEach(recoveryRef);
  plan.reusedLibrariesAndChar.forEach(recoveryRef);
  const trees=new Map([G138_PINS.source,P.source].map(sha=>[sha,new Map(git(native,'ls-tree','-r',sha)
    .split(/\r?\n/).filter(Boolean).map(row=>{const [meta,p]=row.split('\t');return [p,meta.split(' ')[2]];}))]));
  const oid=(sha,p)=>trees.get(sha).get(p);
  assertG138ReuseInputs(plan,inventory,recoveryRef,oid,{native},P.source);
  need(previous.externalSdkDeps276Precompile?.length===276,'EXTERNAL_INPUTS');
  previous.externalSdkDeps276Precompile.forEach(recoveryRef);
  const names=[...new Set([...inventory.projects.flatMap(p=>[p.project,...p.inputs.map(r=>r.path)]),...RECOVERY_PATHS])].sort();
  // Current exact Git status plus all declared build inputs and newly included files, no source copy.
  const inputs=names.map(p=>observe(path.join(native,p)));
  const units=inventory.projects.find(p=>p.project==='src/map/map-server.vcxproj').inputs.filter(r=>r.kind==='ClCompile'&&r.active).map(r=>norm(path.join(native,r.path))).sort();
  need(units.length===63,'COMPILE_UNITS');
  return {s,baseline,plan,inputs,retained,units,external:previous.externalSdkDeps276Precompile,
    argv:recoveryArgv(plan,native,map),tooling:{git_sha:git(metadata,'rev-parse','HEAD'),
      module_sha256:hash(fs.readFileSync(fileURLToPath(import.meta.url)))}};
}
const decode=b=>b.subarray(0,2).equals(Buffer.from([255,254]))?b.subarray(2).toString('utf16le'):b.toString('utf8');
export function assertRecoveryTrace(read,command,link,units,root,libraries){
  const groups=text=>text.split(/\r?\n/).filter(x=>x.startsWith('^')).flatMap(x=>x.slice(1).split('|')).map(norm).sort();
  need(eq(groups(read),units)&&eq(groups(command),units),'COMPILE_TRACE');
  const pa=norm(path.join(root,RECOVERY_PATHS[0])),blocks=read.split(/\r?\n(?=\^)/),block=blocks.find(b=>norm(b.split(/\r?\n/)[0].slice(1))===pa);
  need(block&&RECOVERY_PATHS.slice(1,3).every(p=>block.toLowerCase().includes(norm(path.join(root,p)))),'NEW_INCLUDE_TRACE');
  need(libraries.every(r=>link.toLowerCase().includes(norm(r.path))),'LINK_REUSE_TRACE');return true;
}
export function assertRecoveryBuild(b,i,ctx){need(b.schema_version==='hunt-recovery-map-build-v1'&&b.result==='PASS'&&
  b.owner_task_id===P.owner&&b.source_sha===P.source&&b.source_tree===P.tree&&b.baseline_sha===P.parent&&
  b.exit_code===0&&b.attempts===1&&b.runtime_started===false&&b.production_touched===false&&
  eq(b.argv,ctx.argv)&&samePath(b.cwd,i.roots.native)&&eq(b.input_evidence,i.evidence)&&
  eq(b.source_inputs,ctx.inputs)&&eq(b.retained,ctx.retained)&&eq(b.external_inputs,ctx.external)&&
  eq(b.tooling,b.postbuild_continuation?RECOVERY_POSTBUILD.producer:ctx.tooling)&&
  (!b.postbuild_continuation||eq(b.postbuild_continuation.verifier,ctx.tooling))&&
  b.cleanup?.result==='PASS'&&eq(b.cleanup.paths,['obj','tmp']),'BUILD_RECEIPT');
  need(b.artifacts?.length===2&&b.artifacts.every((r,n)=>samePath(r.path,path.join(i.roots.map,'bin',n?'map-server.pdb':'map-server.exe'))&&
    r.bytes>0)&&b.artifacts[0].sha256!==ctx.baseline.binary_sha256,'NEW_MAP_ARTIFACTS');return true;
}
export function assertRecoveryPdbHeader(bytes){const magic=Buffer.from('Microsoft C/C++ MSF 7.00\r\n','ascii');
  need(Buffer.isBuffer(bytes)&&bytes.subarray(0,magic.length).equals(magic),'PDB');return true;}
export function verifyRecoveryBuild(b,i,ctx){assertRecoveryBuild(b,i,ctx);
  if(b.postbuild_continuation)need(eq(b,continuationReceipt(i,ctx)),'CONTINUATION_CHANGED');
  b.artifacts.forEach(recoveryRef);
  need(samePath(b.log.path,path.join(i.roots.map,'logs/build.log')),'LOG_PATH');recoveryRef(b.log);
  const names=['CL.read.1.tlog','CL.command.1.tlog','link.read.1.tlog'];
  need(b.traces?.length===3&&b.traces.every((r,n)=>samePath(r.path,path.join(i.roots.map,'logs',names[n]))),'TRACE_PATHS');
  const texts=b.traces.map(r=>decode(fs.readFileSync(recoveryRef(r))));
  assertRecoveryTrace(...texts,ctx.units,i.roots.native,ctx.plan.reusedLibrariesAndChar.slice(0,3));
  const pe=fs.readFileSync(b.artifacts[0].path),offset=pe.readUInt32LE(0x3c);
  need(pe.toString('ascii',0,2)==='MZ'&&pe.toString('ascii',offset,offset+4)==='PE\0\0'&&
    pe.readUInt16LE(offset+4)===0x8664&&pe.readUInt16LE(offset+24)===0x20b,'PE_X64');
  assertRecoveryPdbHeader(fs.readFileSync(b.artifacts[1].path));return true;
}
export function assertRecoveryAttempt(a,before,ctx,i){need(a.source_sha===P.source&&a.exit_code===0&&a.error===null&&
  a.runtime_started===false&&a.production_touched===false&&eq(a.argv,ctx.argv)&&samePath(a.cwd,i.roots.native)&&
  eq(before.source,ctx.s)&&eq(before.inputs,ctx.inputs)&&eq(before.retained,ctx.retained)&&
  eq(before.external,ctx.external)&&eq(before.argv,ctx.argv),'ORIGINAL_ATTEMPT_CHANGED');return true;}
function continuationReceipt(i,ctx){const F=RECOVERY_POSTBUILD,root=i.roots.map,
    blockerRef={path:path.join(path.dirname(root),'hunt-cycle-e783-postbuild-pdb-blocker-20261012.json'),bytes:F.blocker_bytes,sha256:F.blocker},
    blocker=json(recoveryRef(blockerRef));
  need(blocker.source===P.source&&blocker.tool===F.producer.git_sha&&blocker.authority===F.authority&&
    blocker.attempts===1&&blocker.builder_exit===0&&blocker.wrapper_exit===1&&blocker.error==='KRM_RECOVERY_PDB','ORIGINAL_PRODUCER');
  const names=['attempt.json','source-before.json','bin/map-server.exe','bin/map-server.pdb','logs/build.log',
    'logs/CL.read.1.tlog','logs/CL.command.1.tlog','logs/link.read.1.tlog'];
  need(blocker.refs?.length===names.length&&blocker.refs.every((r,n)=>samePath(r.path,path.join(root,names[n]))),'ORIGINAL_REF_SET');
  blocker.refs.forEach(recoveryRef);const [attempt,sourceBefore,exe,pdb,log,...traces]=blocker.refs;
  const a=json(attempt.path),before=json(sourceBefore.path);assertRecoveryAttempt(a,before,ctx,i);need(eq(a.log,log),'ORIGINAL_LOG');
  git(i.roots.metadata,'merge-base','--is-ancestor',F.producer.git_sha,'HEAD');
  const old=execFileSync('git',['-C',i.roots.metadata,'show',F.producer.git_sha+':ops/ro-stack/krm-recovery-build.mjs'],{windowsHide:true});
  need(hash(Buffer.from(old.toString('utf8').replace(/\r?\n/g,'\r\n')))===F.producer.module_sha256,'ORIGINAL_TOOL_BYTES');
  return {schema_version:'hunt-recovery-map-build-v1',result:'PASS',owner_task_id:P.owner,source_sha:P.source,source_tree:P.tree,
    baseline_sha:P.parent,exit_code:0,attempts:1,argv:ctx.argv,cwd:i.roots.native,input_evidence:i.evidence,
    source_inputs:ctx.inputs,retained:ctx.retained,external_inputs:ctx.external,tooling:F.producer,
    artifacts:[exe,pdb],traces,log,runtime_started:false,production_touched:false,cleanup:{result:'PASS',paths:['obj','tmp']},
    postbuild_continuation:{blocker:blockerRef,attempt,source_before:sourceBefore,original_authority:F.authority,
      verifier:ctx.tooling,recompiled:false}};
}
export function inspectRecoveryPostbuild(file){need(observe(file).sha256===RECOVERY_POSTBUILD.job,'ORIGINAL_JOB');
  const {i,ctx}=inspectRecoveryJob(file),b=continuationReceipt(i,ctx);verifyRecoveryBuild(b,i,ctx);return {i,ctx,b};}
function finishRecoveryReceipt(root,b){
  need(!fs.existsSync(path.join(root,'map-build-receipt.json')),'RECEIPT_EXISTS');
  for(const name of b.cleanup.paths){const target=path.resolve(root,name);need(target.startsWith(path.resolve(root)+path.sep),'CLEANUP_BOUNDARY');
    safe(target);fs.rmSync(target,{recursive:true});need(!fs.existsSync(target),'CLEANUP_FAILED');}
  fs.writeFileSync(path.join(root,'map-build-receipt.json'),JSON.stringify(b,null,2)+'\n',{flag:'wx'});
  return observe(path.join(root,'map-build-receipt.json'));
}
export function resumeRecoveryPostbuild(file){const {i,b}=inspectRecoveryPostbuild(file);
  need(git(i.roots.metadata,'status','--porcelain=v1')===''&&
    git(i.roots.metadata,'ls-remote','--refs','origin','refs/heads/codex/canonical-deployment-tooling-v2').split(/\s/)[0]===
    git(i.roots.metadata,'rev-parse','HEAD'),'PUBLISHED_TOOLING');
  // An exited original invocation is mandatory; never remove intermediates of a live compiler.
  const builders=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('MSBuild.exe','cl.exe','link.exe') }).Count"],{windowsHide:true}).toString().trim();
  need(builders==='0','BUILD_INFLIGHT');return finishRecoveryReceipt(i.roots.map,b);
}
export function recoveryCoverage(b){need(b.native_build?.profile===RECOVERY_PROFILE&&b.native_git_sha===P.source&&
  b.native_build.source_sha===P.source&&b.native_build.baseline_sha===P.parent&&b.tests_result==='PASS'&&
  b.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&b.tests_run?.at(-1)?.test_suite==='RECOVERY_POLICY_CPP'&&
  b.tests_run.at(-1).source_sha===P.source&&b.tests_run.at(-1).receipt.sha256===P.test&&
  b.native_rebuilt===false&&b.binaries_copied===false&&b.tests_executed_by_importer===false&&b.production_touched===false&&
  b.artifact_source_identities?.map===P.source&&b.original_build?.map_source_sha===P.source,'COVERAGE');return true;}
export function preserveRecoveryMetadata(metadata,mapBuild,root){
  const verifier={git_sha:'595be8115f4c10eed5547811730a06fd6c57983f',
    module_sha256:'42a05da782df264076eb1c2038462ebe016cc4ae0d5b30239b8d6f9fbe0eb43a'};
  need(eq(metadata,{root, ...verifier,created_at:'2026-10-12T03:55:10.769Z'})&&
    mapBuild.sha256==='2cb0637e76dfba4564148b5e954e437670c10fef58412e4457502362609cf8b4','METADATA_CHANGED');
  git(root,'merge-base','--is-ancestor',verifier.git_sha,'HEAD');
  const bytes=execFileSync('git',['-C',root,'show',verifier.git_sha+':ops/ro-stack/krm-recovery-build.mjs'],{windowsHide:true});
  need(hash(Buffer.from(bytes.toString().replace(/\r?\n/g,'\r\n')))===verifier.module_sha256,'METADATA_SOURCE');return verifier;
}
export function importRecoveryBuild(i,inputFile,inputHash,{owner,sha,metadata=null}){
  keys(i,['schema_version','owner_task_id','contract','roots','evidence']);const p=recoveryProfile(i.contract);
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&owner===P.owner&&i.owner_task_id===owner&&sha===P.source,'OWNER');
  keys(i.evidence,Object.keys(p.evidence));for(const [k,r]of Object.entries(i.evidence))need(r.sha256===p.evidence[k],'PROFILE_BINDING');
  const {map_build,...evidence}=i.evidence,job={schema_version:'hunt-recovery-map-job-v1',owner_task_id:owner,roots:i.roots,evidence},ctx=context(job);
  if(metadata)ctx.tooling=preserveRecoveryMetadata(metadata,map_build,i.roots.metadata);
  const b=json(recoveryRef(map_build));verifyRecoveryBuild(b,job,ctx);
  const producer=metadata||{root:i.roots.metadata,git_sha:git(i.roots.metadata,'rev-parse','HEAD'),
    module_sha256:hash(fs.readFileSync(fileURLToPath(import.meta.url))),created_at:metadata?.created_at||new Date().toISOString()};
  const converted=b.artifacts.map(r=>({path:path.basename(r.path),source_file:r.path,sha256:r.sha256,size:r.bytes})),base=ctx.baseline;
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',
    receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',owner_task_id:owner,native_git_sha:sha,canonical_repository:G138_PINS.repository,
    canonical_branch:P.ref.slice(11),native_build:p,source_root:i.roots.native,source_tree_state:'CLEAN',build_configuration:'Release x64',
    binary_path:converted[0].source_file,binary_sha256:converted[0].sha256,
    artifacts:[...base.artifacts.filter(r=>r.path!=='map-server.exe'),converted[0]],
    symbols:[...base.symbols.filter(r=>r.path!=='map-server.pdb'),converted[1]],config_artifacts:base.config_artifacts,
    accepted_baseline_artifacts:[...base.artifacts.map(r=>({path:r.path,sha256:r.sha256})),...base.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_result:'PASS',tests_run:[...base.tests_run,{test_suite:'RECOVERY_POLICY_CPP',result:'PASS',source_sha:sha,receipt:evidence.recovery_test}],
    test_applicability:[{disposition:'REUSE_ACCEPTED_BASELINE_TEST_RESULTS_WITH_ORIGINAL_SOURCE_IDENTITIES',source_sha:P.parent,
      receipt:evidence.baseline,atomic_tp_thirteen_bodies_unchanged:true,db_verified:false,runtime_verified:false,live_acceptance:'NOT_RUN'}],
    artifact_source_identities:{...base.artifact_source_identities,map:sha},
    original_build:{references:i.evidence,map_source_sha:sha,canonical_builder_executed:true,
      build_producer:b.tooling,postbuild_verifier:b.postbuild_continuation?.verifier||null},metadata_producer:producer,
    input_identity:{path:path.resolve(inputFile),sha256:inputHash},native_rebuilt:false,binaries_copied:false,
    tests_executed_by_importer:false,production_touched:false};recoveryCoverage(result);return result;
}
export function inspectRecoveryJob(file){const i=json(safe(file)),ctx=context(i);return {i,ctx};}
// Only HUNT invokes this after its capacity guard and source/tool publication are accepted.
export function buildRecoveryMap(file){const {i,ctx}=inspectRecoveryJob(file),root=i.roots.map;
  assertDeployablePath(root);
  need(!fs.existsSync(root),'FRESH_OUTPUT_REQUIRED');
  need(git(i.roots.native,'ls-remote','--refs','origin',P.ref).split(/\s/)[0]===P.source,'SOURCE_REMOTE');
  need(git(i.roots.metadata,'status','--porcelain=v1')===''&&
    git(i.roots.metadata,'ls-remote','--refs','origin','refs/heads/codex/canonical-deployment-tooling-v2').split(/\s/)[0]===
    git(i.roots.metadata,'rev-parse','HEAD'),'PUBLISHED_TOOLING');
  need(['CL','_CL_','LINK','_LINK_'].every(k=>!process.env[k]),'COMPILER_ENV_OVERRIDE');
  const disk=fs.statfsSync(path.dirname(root));need(disk.bavail*disk.bsize-ctx.plan.nextBuildForecastBytes>=100*2**30,'CAPACITY_RESERVE');
  fs.mkdirSync(root);for(const p of ['logs','tmp'])fs.mkdirSync(path.join(root,p));
  const write=(p,b)=>fs.writeFileSync(path.join(root,p),JSON.stringify(b,null,2)+'\n',{flag:'wx'});
  write('source-before.json',{source:ctx.s,inputs:ctx.inputs,retained:ctx.retained,external:ctx.external,argv:ctx.argv});
  const log=path.join(root,'logs/build.log'),fd=fs.openSync(log,'wx'),started=new Date().toISOString();let run;
  try{run=spawnSync(ctx.argv[0],ctx.argv.slice(1),{cwd:i.roots.native,windowsHide:true,stdio:['ignore',fd,fd],
    env:{...process.env,TEMP:path.join(root,'tmp'),TMP:path.join(root,'tmp')},timeout:30*60*1000});}finally{fs.closeSync(fd);}
  write('attempt.json',{source_sha:P.source,argv:ctx.argv,cwd:i.roots.native,started,finished:new Date().toISOString(),
    exit_code:run.status,error:run.error?.message||null,log:observe(log),runtime_started:false,production_touched:false});
  need(run.status===0&&!run.error,'MSBUILD_FAILED');
  const after=context(i);need(eq(ctx.inputs,after.inputs)&&eq(ctx.s,after.s)&&eq(ctx.tooling,after.tooling),'SOURCE_CHANGED_DURING_BUILD');
  const traces=['CL.read.1.tlog','CL.command.1.tlog','link.read.1.tlog'].map(name=>{
    const from=path.join(root,'obj/map-server/map-server.tlog',name),to=path.join(root,'logs',name);
    fs.copyFileSync(safe(from),to,fs.constants.COPYFILE_EXCL);return observe(to);});
  const b={schema_version:'hunt-recovery-map-build-v1',result:'PASS',owner_task_id:P.owner,source_sha:P.source,source_tree:P.tree,
    baseline_sha:P.parent,exit_code:0,attempts:1,argv:ctx.argv,cwd:i.roots.native,input_evidence:i.evidence,
    source_inputs:ctx.inputs,retained:ctx.retained,external_inputs:ctx.external,tooling:ctx.tooling,
    artifacts:['map-server.exe','map-server.pdb'].map(n=>observe(path.join(root,'bin',n))),traces,log:observe(log),
    runtime_started:false,production_touched:false,cleanup:{result:'PASS',paths:['obj','tmp']}};
  // Verify bytes and compiler trace before disposing of only this attempt's intermediates.
  verifyRecoveryBuild(b,i,ctx);
  return finishRecoveryReceipt(root,b);
}
if(process.argv[1]&&samePath(process.argv[1],fileURLToPath(import.meta.url))){try{
  need(process.argv.length===4&&['--inspect-job','--build','--inspect-postbuild','--resume-postbuild'].includes(process.argv[2]),'USAGE');
  const mode=process.argv[2],result=mode==='--build'?buildRecoveryMap(process.argv[3]):
    mode==='--resume-postbuild'?resumeRecoveryPostbuild(process.argv[3]):mode==='--inspect-postbuild'?(()=>{
      const {b}=inspectRecoveryPostbuild(process.argv[3]);return {result:'POSTBUILD_VERIFIED_READONLY',producer:b.tooling,
        verifier:b.postbuild_continuation.verifier,artifacts:b.artifacts,recompiled:false,cleanup:'NOT_RUN',receipt:'NOT_WRITTEN'};})():(()=>{const {ctx}=inspectRecoveryJob(process.argv[3]);
    return {result:'BUILD_INPUTS_READY_NOT_BUILT',source:ctx.s,argv:ctx.argv,declaredInputs:ctx.inputs.length,compileUnits:ctx.units.length};})();
  console.log(JSON.stringify(result));}catch(e){console.error(JSON.stringify({result:'FAIL',error:e.message}));process.exitCode=1;}}
