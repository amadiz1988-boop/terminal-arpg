// G8L-162: import the exact, already completed Release rebuild. No runtime entrypoint.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {assertDeployablePath} from './local-ingest-policy.mjs';
import {recoveryCoverage,RECOVERY_PINS} from './krm-recovery-build.mjs';
import {G138_CONFIG,G138_PINS} from './krm-g138-build.mjs';
export const HP60_PROFILE='HUNT_HP60_208B_RELEASE_BUILD_V1';
export const HP60_PINS=Object.freeze({
  source:'208b9d6a707b12015e4f155e7a628b782a25b94b',
  tree:'a067ef0e4dff9e2561ca28445149a065da55a33c',
  parent:RECOVERY_PINS.source,ref:'refs/heads/main',
  // G8L-169: the build branch was merged by ghost-island-rathena PR #1 and deleted.
  // The release is pinned to the immutable merge commit, whose tree equals the source tree.
  release_commit:'4e35fb7e0eaa052b1784e2ffb0a90a9ce6af9cd9',build_ref:'refs/heads/fix/G8L-162-hp-rules-after-supply',
  owner:RECOVERY_PINS.owner,repository:G138_PINS.repository,
});
export const HP60_PATHS=Object.freeze(['src/map/persistent_agent.cpp','src/map/persistent_agent_recovery_rules.hpp',
  'tools/pa-command-contract/Test-M1SupplyAlignment.ps1','tools/pa-recovery-policy/build-and-test-recovery-policy.ps1',
  'tools/pa-recovery-policy/test_recovery_policy.cpp']);
// Original evidence remains immutable and explicitly non-deployable. The import
// adds identity binding; only normal seal/admission/lease/rollback can authorize use.
export const HP60_EVIDENCE=Object.freeze({
  baseline:'b230677a59d45406f9500947721e06a3b24615d19ba947ee991316caba3d842f',
  build:'0930ac67f756759cc3b78b3e28545f9f8963016227dfd0327a1db2b9bf786d88',
  build_log:'339202644f8b260bc62f35333f8c32af9ef578e458c4d1fb5bf0092eac385775',
  invocation:'4d9f1eb13e69eab5bba11478b7d76fc191040772ff4fdc5d17cee0bdd1360868',
  recovery:'e95cf4a5dd599aabe78aa35fd7de0b5e0f2c7af984ee65fbfc2e8867a31aa314',
  supply:'117c51819f4750fb02a135b301de472ee941428285ea977d85835ed6712a2243',
  farm:'41570c26354310c7f3ea963a14d3d25c15d4dbb476426081f03b616115ed78da',
  command:'b3cf1be9d0ef84322f022dbb84536652f02905d6f63f84907aa8605c6f8d3122',
});
const P=HP60_PINS,eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const need=(ok,code)=>{if(!ok)throw Error('KRM_HP60_'+code);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true,maxBuffer:16*2**20}).trim();
const keys=(o,n)=>need(o&&eq(Object.keys(o).sort(),[...n].sort()),'FIELDS');
const json=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const samePath=(a,b)=>path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
function safe(p){
  need(typeof p==='string'&&path.isAbsolute(p),'ABSOLUTE_PATH');assertDeployablePath(p);
  need(!path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION');
  need(samePath(fs.realpathSync.native(p),p)&&!fs.lstatSync(p).isSymbolicLink(),'REPARSE');return p;
}
export function hp60Reference(r){
  need(r&&/^[a-f0-9]{64}$/.test(r.sha256||'')&&Number.isSafeInteger(r.bytes)&&r.bytes>0,'REFERENCE');
  const b=fs.readFileSync(safe(r.path));need(b.length===r.bytes&&hash(b)===r.sha256,'REFERENCE_CHANGED');return b;
}
export function hp60Profile(c){
  const p=c?.native_build;
  keys(p,['schema_version','profile','source_sha','source_tree','baseline_sha','parent_sha','release_ref',
    'config_paths','changed_runtime_paths','changed_test_paths','changed_config_paths','evidence']);
  need(p.schema_version===1&&p.profile===HP60_PROFILE&&p.source_sha===P.source&&p.source_tree===P.tree&&
    p.baseline_sha===P.parent&&p.parent_sha===P.parent&&p.release_ref===P.ref&&c.owner===P.owner&&
    c.native?.accepted_source_sha===P.source&&c.native.release_ref===P.ref&&c.native.release_commit===P.release_commit&&
    c.native.repository===P.repository&&
    c.rollover?.native_mode==='APPLY'&&c.rollover.predecessor?.release?.native_sha===P.parent&&
    eq(p.config_paths,G138_CONFIG)&&eq(p.changed_runtime_paths,HP60_PATHS.slice(0,2))&&
    eq(p.changed_test_paths,HP60_PATHS.slice(2))&&eq(p.changed_config_paths,[]),'PROFILE');
  need(eq(p.evidence,HP60_EVIDENCE),'EVIDENCE_PINS');return p;
}
// The accepted seed predates the merge. Only its exact build ref is rebound to the main pin.
export function hp60PinnedRelease(c){
  const n=c?.native,b=c?.native_build;
  need(n?.release_ref===P.build_ref&&n.release_commit===undefined&&b?.release_ref===P.build_ref||
    n?.release_ref===P.ref&&n.release_commit===P.release_commit&&b?.release_ref===P.ref,'RELEASE_PIN_SOURCE');
  return {...c,native:{...n,release_ref:P.ref,release_commit:P.release_commit},native_build:{...b,release_ref:P.ref}};
}
export function assertHp60Source(s){
  need(s.head===P.source&&s.tree===P.tree&&s.parent===P.parent&&s.clean===true&&
    s.repository===P.repository&&eq(s.delta,[...HP60_PATHS].sort()),'SOURCE');return true;
}
export function assertHp60Build(b,invocation){
  need(b.result==='PASS'&&b.exitCode===0&&b.sourceSha===P.source&&b.sourceUnchanged===true&&
    b.configuration==='Release'&&b.platform==='x64'&&b.cleanBuild==='Rebuild'&&
    b.DEPLOYABLE===false&&b.reason==='DEDICATED_IDENTITY_UNBOUND'&&b.productionTouched===false&&
    b.leaseAcquired===false&&b.nativeRestart===false&&b.compiler?.installationVersion,'BUILD_RECEIPT');
  need(invocation.sourceSha===P.source&&invocation.purpose==='SOURCE_BUILD_ONLY'&&invocation.deployable===false&&
    eq(invocation.command?.slice(1),['rAthena.sln','/t:Rebuild','/p:Configuration=Release','/p:Platform=x64',
      '/m:2','/nr:false','/p:CL_MPCount=2','/v:minimal']),'BUILD_INVOCATION');
  keys(b.binaries,['char-server.exe','login-server.exe','map-server.exe']);return true;
}
const TESTS=[['recovery','HP60_PAUSE_RESUME','HP60_SUPPLY_PAUSE_RESUME_PASS legs=3 above_threshold=63..79 boundary=60 below=59 cooldown=preserved formal_stop=unchanged'],
  ['supply','M1_SUPPLY_ALIGNMENT','M1_SUPPLY_ALIGNMENT_PASS source_checks=20 policy_assertions=PASS'],
  ['farm','FARM_ENGAGEMENT','FARM_ENGAGEMENT_POLICY_PASS'],['command','PA_COMMAND_CONTRACT','PA_COMMAND_CONTRACT_PASS cases=143']];
export function hp60Coverage(b){
  need(b.native_build?.profile===HP60_PROFILE&&b.native_git_sha===P.source&&b.tests_result==='PASS'&&
    b.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&b.receipt_status==='READY_FOR_SEAL_NOT_ADMITTED'&&
    eq(b.tests_run?.map(r=>[r.test_suite,r.result,r.source_sha,r.receipt.sha256]),
      TESTS.map(([key,suite])=>[suite,'PASS',P.source,HP60_EVIDENCE[key]]))&&
    b.native_rebuilt===false&&b.binaries_copied===false&&b.tests_executed_by_importer===false&&b.production_touched===false&&
    b.original_build?.receipt.sha256===HP60_EVIDENCE.build&&b.original_build.canonical_builder_executed===false,'COVERAGE');return true;
}
export function importHp60Build(i,inputFile,inputHash,{owner,sha,metadata=null}){
  keys(i,['schema_version','owner_task_id','contract','roots','evidence']);keys(i.roots,['native','metadata']);
  const p=hp60Profile(i.contract);
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&owner===P.owner&&i.owner_task_id===owner&&sha===P.source,'OWNER');
  keys(i.evidence,Object.keys(HP60_EVIDENCE));const texts={};
  for(const [key,pin] of Object.entries(HP60_EVIDENCE)){
    need(i.evidence[key]?.sha256===pin,'EVIDENCE_PIN');const bytes=hp60Reference(i.evidence[key]);
    texts[key]=bytes.toString(bytes[0]===255&&bytes[1]===254?'utf16le':'utf8').replace(/^\uFEFF/,'');
  }
  const root=safe(i.roots.native),tooling=safe(i.roots.metadata);
  need(samePath(tooling,fileURLToPath(new URL('../../',import.meta.url))),'METADATA_ROOT');
  const source={head:git(root,'rev-parse','HEAD'),tree:git(root,'rev-parse','HEAD^{tree}'),parent:git(root,'rev-parse','HEAD^'),
    repository:git(root,'remote','get-url','origin'),clean:git(root,'status','--porcelain=v1','--untracked-files=all')==='',
    delta:git(root,'diff','--name-only',P.parent,'HEAD').split(/\r?\n/).filter(Boolean)};
  assertHp60Source(source);
  const b=JSON.parse(texts.build),base=JSON.parse(texts.baseline);assertHp60Build(b,JSON.parse(texts.invocation));recoveryCoverage(base);
  need(base.native_git_sha===P.parent&&base.canonical_repository===P.repository,'BASELINE');
  // Full rebuild outputs are bound by the original immutable receipt, including
  // login/char. Config bytes keep the accepted e783 payload, including derived mob data.
  const artifacts=Object.entries(b.binaries).sort(([a],[b])=>a.localeCompare(b)).map(([name,r])=>{
    need(samePath(r.path,path.join(root,name)),'ARTIFACT_PATH');const bytes=hp60Reference(r);
    const offset=bytes.length>=64?bytes.readUInt32LE(0x3c):-1;
    need(offset>=0&&offset+26<=bytes.length&&bytes.toString('ascii',0,2)==='MZ'&&
      bytes.toString('ascii',offset,offset+4)==='PE\0\0'&&bytes.readUInt16LE(offset+4)===0x8664&&
      bytes.readUInt16LE(offset+24)===0x20b,'PE_X64');
    return {path:name,source_file:r.path,sha256:r.sha256,size:r.bytes};
  });
  need(eq(base.config_artifacts?.map(r=>r.source_path),G138_CONFIG),'CONFIG_SET');
  const configs=base.config_artifacts.map(r=>{
    hp60Reference({path:r.source_file,bytes:r.size,sha256:r.sha256});
    need(git(root,'rev-parse',P.source+':'+r.source_path)===git(root,'rev-parse',P.parent+':'+r.source_path),'CONFIG_SOURCE_CHANGED');
    return {...r};
  });
  const tests=TESTS.map(([key,suite,marker])=>{
    need(texts[key].includes(marker)&&!/^FAIL\b/m.test(texts[key]),'TEST_RESULT');
    return {test_suite:suite,result:'PASS',source_sha:P.source,receipt:i.evidence[key]};
  });
  const producer={root:tooling,git_sha:git(tooling,'rev-parse','HEAD'),
    module_sha256:hash(fs.readFileSync(fileURLToPath(import.meta.url))),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const map=artifacts.find(r=>r.path==='map-server.exe');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',
    receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',owner_task_id:owner,native_git_sha:sha,canonical_repository:P.repository,
    canonical_branch:P.ref.slice(11),native_build:p,source_root:root,source_tree_state:'CLEAN',source_identity:source,
    build_configuration:'Release x64',binary_path:map.source_file,binary_sha256:map.sha256,artifacts,config_artifacts:configs,
    accepted_baseline_artifacts:[...base.artifacts.map(r=>({path:r.path,sha256:r.sha256})),
      ...base.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_result:'PASS',tests_run:tests,test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',
      source_sha:P.parent,receipt:i.evidence.baseline,changed_runtime_paths:HP60_PATHS.slice(0,2),live_acceptance:'NOT_RUN'}],
    original_build:{receipt:i.evidence.build,log:i.evidence.build_log,invocation:i.evidence.invocation,canonical_builder_executed:false},
    metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  hp60Coverage(result);return result;
}
