// Exact existing G138 pair consumer; admission, activation and deployment stay external.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
export const G138_PROFILE='G138_ATOMIC_TP_EXISTING_BUILD_V1';
export const G138_PINS=Object.freeze({
  source:'6e829899ee9c7af020f72341aa9ac657cb1e9d88',tree:'758671ef1016811c153a9a8e8ad935d20e37051e',
  baseline:'dc91bb9d30e5dd51eeaeee0e1667c46eea24f69b',testSource:'b4292fb45661258ea97171f64d90468523f6f9e2',
  ref:'refs/heads/codex/g138-option-a-build-20261010',repository:'https://github.com/amadiz1988-boop/ghost-island-rathena.git',
  evidence:Object.freeze({baseline:'b67fc105bde78144dc5bd9a02b04fedc8cb831950b031ce953b4a0c6a0c0b4ef',
    build:'89bc098e05cbaf543b69dd51dca28df459eb7226d54817f9244adfbadadc2041',
    publication:'5eadb0d92152a54b3e255d6795ec46533012dc94a9eb60180324485da60e7ac0',
    disabled:'f9d05a729fa61f7fb79b777a57fac9ee1d42cda9e744b0e044c58ce7efe4b48a',
    tail:'9eeb1b85c501d383334e2576c130b43f2024e04da7428730f8d9ee2e319990f4'})});
export const G138_RUNTIME=['src/char/char.cpp','src/char/char.hpp','src/char/char_mapif.cpp','src/char/inter.cpp',
  'src/common/pa_teleport_save.hpp','src/map/chrif.cpp','src/map/chrif.hpp','src/map/intif.cpp',
  'src/map/persistent_agent.cpp','src/map/persistent_agent.hpp','src/map/persistent_agent_state.cpp','src/map/persistent_agent_state.hpp'];
export const G138_TEST_PATH='tools/pa-command-contract/test-cr3-direct.py';
export const G138_CONFIG=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json',
  'conf/world_tree_job_change.json','npc/kafras/functions_kafras.txt','db/re/mob_db.yml'];
export const G138_ARTIFACTS=[
  ['lib/libconfig.lib',652052,'797fefdd4dd14f548f4468d5593fcdaaae8e8684eecafc630171d4b948631dea'],
  ['lib/ryml.lib',629226,'0fcd22faedfebf1fb1359152984798ae182e6911663c02f4e0ff9d19e3ea6ceb'],
  ['lib/common.lib',12443810,'3dcadc8087b488e89a51dfd5b7a24ddd23a13dd3417869748e837547ea33724c'],
  ['bin/char-server.exe',1018368,'9f9da5e90a998ea7652d43ad9c7f1f654a546515a1ec1842599734ce98bfb220'],
  ['bin/char-server.pdb',11554816,'abae2ea7ccaf97fbb701f79250d94d5d631f15248c3d47bb2cbc812310feaaf2'],
  ['bin/map-server.exe',6908416,'9465db20b304103e0d4964863779d84062221b7efd30605474522f35063b5fa3'],
  ['bin/map-server.pdb',60198912,'fd7aa7f1ee7785005e5c89f80c24866799fdeeabf32ae8b5df8bc042f2389754']];
export const G138_BASELINE=[
  ['char-server.exe','ca1c26cd5a3e263b6b2c635c91f3a25593868498b3827a615cd03cffa525725f'],
  ['login-server.exe','4163ae009f4f3ae0375923b145de6d2a8eaf87ca51966fc5acb92dfcebd54a82'],
  ['map-server.exe','d4683da36fc38c3354c46d0205f2a67cadf2e28f91725d726deaa92a66d964b8'],
  ['conf/persistent_agent_commands.json','ccef8c8555033cc5a39ae355ca2dd52b03c7571e7814ae00ad7444f251a0f169'],
  ['conf/card_synthesis_pools.json','b659846a63de83d6fcf84553dbc3529131cbff573ee34c87bf4e4561d83d1dc8'],
  ['conf/world_tree_job_change.json','2dade4a21d351a1edc96391bd6ce8fe79c9d43eb3b8665734ab48609ecefdf4d'],
  ['npc/kafras/functions_kafras.txt','c8cfb48a23c9b38b5ad42d9a67c38d36bf5093cd310b1a4554d18778d220e26b'],
  ['db/re/mob_db.yml','4d725a1f71552c53238a9ae54a4c2806834ee1fffe478f99b981872cc7d2ae1e']];
const need=(v,c)=>{if(!v)throw Error('KRM_G138_'+c);},eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=b=>createHash('sha256').update(b).digest('hex');
const json=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{windowsHide:true,maxBuffer:4*2**20}).toString().trim();
const keys=(o,w)=>need(o&&eq(Object.keys(o).sort(),[...w].sort()),'FIELD_SET');
const safe=p=>{need(typeof p==='string'&&path.isAbsolute(p),'ABSOLUTE_PATH');
  need(!path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_INPUT');
  need(fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase()&&!fs.lstatSync(p).isSymbolicLink(),'INPUT_REPARSE');return p;};
const ref=r=>{need(r&&/^[a-f0-9]{64}$/i.test(r.sha256||'')&&Number.isSafeInteger(r.bytes)&&r.bytes>=0,'REFERENCE');
  const b=fs.readFileSync(safe(r.path));need(b.length===r.bytes&&hash(b)===r.sha256.toLowerCase(),'REFERENCE_CHANGED');return r.path;};
const member=(j,suffix)=>{const rows=(j.references||[]).filter(r=>r.path.replaceAll('\\','/').endsWith('/'+suffix));
  need(rows.length===1,'EVIDENCE_MEMBER');return rows[0];};
export function g138Profile(c){
  const p=c?.native_build,F=G138_PINS;
  keys(p,['schema_version','profile','source_sha','source_tree','baseline_sha','parent_sha','release_ref',
    'config_paths','changed_runtime_paths','changed_test_paths','changed_config_paths','evidence']);
  need(p.schema_version===1&&p.profile===G138_PROFILE&&p.source_sha===F.source&&p.source_tree===F.tree&&
    p.baseline_sha===F.baseline&&p.parent_sha===F.baseline&&p.release_ref===F.ref&&
    c.native?.repository===F.repository&&c.native.accepted_source_sha===F.source&&c.native.release_ref===F.ref&&
    c.rollover?.native_mode==='APPLY'&&c.rollover.predecessor?.release?.native_sha===F.baseline&&
    eq(p.config_paths,G138_CONFIG)&&eq(p.changed_runtime_paths,G138_RUNTIME)&&eq(p.changed_test_paths,[G138_TEST_PATH])&&
    eq(p.changed_config_paths,[])&&eq(p.evidence,F.evidence),'PROFILE');return p;
}
export function assertG138ArtifactBindings(rows,root){
  need(Array.isArray(rows)&&rows.length===G138_ARTIFACTS.length,'ARTIFACT_SET');
  need(eq(rows.map(r=>[path.resolve(r.path).toLowerCase(),r.bytes,r.sha256?.toLowerCase()]),
    G138_ARTIFACTS.map(([p,n,h])=>[path.resolve(root,p).toLowerCase(),n,h])),'ARTIFACT_PAIR');return true;
}
// Reuse the exact bounded extraction recipe from the accepted test-cr3-direct.py.
function functionBody(src,signature){
  let start=src.indexOf(signature);need(start>=0,'BODY_SYMBOL');
  while(src.indexOf(';',start)<src.indexOf('{',start)){start=src.indexOf(signature,start+signature.length);need(start>=0,'BODY_DECLARATION');}
  let end=src.indexOf('{',start)+1,depth=1;need(end>0,'BODY_START');
  while(depth&&end<src.length){depth+=(src[end]==='{')-(src[end]==='}');end++;}
  need(depth===0,'BODY_END');return src.slice(start,end);
}
function sourceBodies(native,proof){
  need(proof.privateCheckpoint===G138_PINS.source&&proof.newPreviewTree===G138_PINS.tree&&
    proof.baseline===G138_PINS.baseline&&proof.executedCandidateFunctionEqual===true&&
    proof.regeneratedCompleteHarnessEqualExecuted===true&&proof.tpFunctionBodies?.length===13&&
    proof.otherTwelveTpFunctionsUnchanged===true&&proof.enabledAtomicTailExactOldPreview===true,'BODY_PROOF');
  const cache=new Map(),text=(sha,p)=>{const k=sha+':'+p;if(!cache.has(k))cache.set(k,git(native,'show',k).replace(/\r\n/g,'\n'));return cache.get(k);};
  for(const r of proof.tpFunctionBodies){need(G138_RUNTIME.includes(r.path),'BODY_PATH');
    const body=functionBody(text(G138_PINS.source,r.path),r.symbol);need(hash(body)===r.sha256,'BODY_HASH');
    if(r.equalToAcceptedPreview)need(body===functionBody(text(G138_PINS.testSource,r.path),r.symbol),'BODY_REUSE');}
  need(proof.tpFunctionBodies.filter(r=>r.equalToAcceptedPreview===true).length===12,'BODY_REUSE_SET');
  return true;
}
export function g138Coverage(b){
  need(b.native_build?.profile===G138_PROFILE&&b.native_git_sha===G138_PINS.source&&b.tests_result==='PASS'&&
    b.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&
    eq(b.tests_run?.map(r=>[r.test_suite,r.checks,r.result,r.source_sha]),[
      ['ATOMIC_TP_DISABLED_SOURCE_STUBS',22,'PASS',G138_PINS.source],
      ['ATOMIC_TP_FINAL_SAVE_STUBS',89,'PASS',G138_PINS.testSource]])&&
    b.test_applicability?.[1]?.disposition==='REUSE_EXACT_TWELVE_FUNCTIONS_WITH_SQL_TRANSPORT_STUBS'&&
    b.test_applicability[1].source_body_equivalence===true&&b.test_applicability[1].db_verified===false&&
    b.test_applicability[1].runtime_verified===false&&b.native_rebuilt===false&&b.binaries_copied===false&&
    b.tests_executed_by_importer===false&&b.production_touched===false,'COVERAGE');return true;
}
export function importG138Build(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  keys(i,['schema_version','owner_task_id','contract','roots','evidence']);
  const c=i.contract,p=g138Profile(c),roots=i.roots,F=G138_PINS;
  keys(roots,['native','build','metadata']);Object.values(roots).forEach(safe);
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&
    requested===F.source,'OWNER_SOURCE');
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^{tree}')===F.tree&&
    git(roots.native,'rev-parse',requested+'^')===F.baseline&&!git(roots.native,'status','--porcelain')&&
    git(roots.native,'remote','get-url','origin')===F.repository,'SOURCE');
  git(roots.native,'merge-base','--is-ancestor',F.baseline,requested);
  const delta=git(roots.native,'diff','--name-only',F.baseline,requested).split(/\r?\n/).filter(Boolean);
  need(eq(delta,[...G138_RUNTIME,G138_TEST_PATH].sort()),'SOURCE_DELTA');
  keys(i.evidence,Object.keys(F.evidence));const files={};
  for(const [k,r]of Object.entries(i.evidence)){need(r.sha256?.toLowerCase()===F.evidence[k],'EVIDENCE_PIN');files[k]=ref(r);}
  const baseline=json(files.baseline),build=json(files.build),publication=json(files.publication),disabled=json(files.disabled),tail=json(files.tail);
  need(publication.sourceSha===requested&&publication.sourceTree===F.tree&&publication.ref===F.ref&&
    publication.remoteUrl===F.repository&&publication.actualRemoteRefAfter===requested&&publication.remoteExact===true&&
    publication.sourceExactCleanAfter===true&&publication.productionTouched===false,'PUBLICATION');
  const binding=build.buildBindingDelta;
  need(binding?.newBuildStatus==='PC_ACCEPTED_SCOPED_NATIVE_BUILD_PASS'&&binding.configuration==='Release|x64'&&
    binding.sourceIdentity?.head===requested&&binding.sourceIdentity.tree===F.tree&&binding.sourceIdentity.status===''&&
    build.sourceSuperset?.baseline===F.baseline&&build.sourceSuperset.candidate===requested&&
    build.sourceSuperset.allOtherTrackedPathsUnchangedAgainstDc91===true&&build.productionTouched===false,'BUILD_SOURCE');
  assertG138ArtifactBindings(binding.artifactBindings,roots.build);
  const attempt=json(ref(binding.receipts.attempt3)),postcheck=json(ref(binding.receipts.postcheck));
  need(attempt.state==='CHAR_MAP_BUILD_PASS'&&attempt.source?.head===requested&&attempt.source.tree===F.tree&&
    eq(attempt.projects?.map(r=>[r.project,r.exitCode,r.state]),[['src/char/char-server.vcxproj',0,'PASS'],['src/map/map-server.vcxproj',0,'PASS']])&&
    postcheck.buildState==='CHAR_MAP_BUILD_PASS'&&postcheck.sourceAfter?.head===requested&&
    eq(postcheck.combinedFiveProjectExitCodes,{libconfig:0,ryml:0,common:0,'char-server':0,'map-server':0})&&
    attempt.productionTouched===false&&postcheck.productionTouched===false,'BUILD_RECEIPTS');
  assertG138ArtifactBindings(postcheck.candidateArtifacts,roots.build);
  for(const r of build.sourceSuperset.nameStatusDelta){need(delta.includes(r.relativePath)&&
    git(roots.native,'rev-parse',requested+':'+r.relativePath)===r.candidateGitBlob&&
    path.resolve(r.checkoutBinding.path).toLowerCase()===path.resolve(roots.native,r.relativePath).toLowerCase(),'SOURCE_BLOB');ref(r.checkoutBinding);}
  need(build.sourceSuperset.nameStatusDelta.length===13,'SOURCE_BLOB_SET');
  need(disabled.privateCheckpoint===requested&&disabled.newPreviewTree===F.tree&&disabled.baseline===F.baseline&&
    disabled.original89==='RETAINED_NOT_RERUN_NOT_NEW_RUNTIME_PROOF'&&disabled.enabledAtomicTailUnchanged===true&&
    disabled.other12TpFunctionsUnchanged===true&&disabled.productionTouched===false&&
    tail.nativeSha===F.testSource&&tail.testResult==='PASS'&&tail.checks===89&&tail.productionTouched===false,'TEST_PACKAGE');
  const proofRef=member(disabled,'source-proof.json'),proof=json(ref(proofRef));sourceBodies(roots.native,proof);
  const disabledResultRef=member(disabled,'disabled-direct-once/result.json'),tailResultRef=member(tail,'final/result.json');
  const d=json(ref(disabledResultRef)),t=json(ref(tailResultRef));
  need(d.result==='PASS'&&d.checks===22&&d.exitCode===0&&d.sourceFunctionSha256===proof.sourceFunctionSha256&&
    d.runtimeIntegrated===false&&d.dbVerified===false&&t.result==='PASS'&&t.checks===89&&t.dbVerified===false&&
    t.runtimeEnabled===false&&t.production===false,'TEST_STUB_RECEIPTS');
  need(baseline.schema_version==='native-build-v1'&&baseline.native_git_sha===F.baseline&&
    baseline.canonical_repository===F.repository&&baseline.tests_result==='PASS','BASELINE');
  const accepted=[...baseline.artifacts.map(r=>[r.path,r.sha256]),...baseline.config_artifacts.map(r=>[r.source_path,r.sha256])];
  need(eq(accepted,G138_BASELINE),'BASELINE_ARTIFACT_SET');
  const observe=r=>{ref({path:r.source_file,sha256:r.sha256,bytes:r.size});return {...r};};
  // Retain accepted login and all five config/data artifacts, never candidate build config/DB outputs.
  baseline.artifacts.forEach(observe);const login=observe(baseline.artifacts[1]),configs=baseline.config_artifacts.map(observe);
  const observed=binding.artifactBindings.map(r=>{ref(r);return {path:path.basename(r.path),source_file:r.path,sha256:r.sha256,size:r.bytes};});
  const char=observed[3],map=observed[5],symbols=[observed[4],observed[6]];
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:hash(fs.readFileSync(new URL(import.meta.url))),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',
    receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',owner_task_id:owner,native_git_sha:requested,canonical_repository:F.repository,
    canonical_branch:F.ref.slice(11),native_build:p,source_root:roots.native,source_tree_state:'CLEAN',
    build_configuration:'Release x64',binary_path:map.source_file,binary_sha256:map.sha256,artifacts:[char,login,map],symbols,
    config_artifacts:configs,accepted_baseline_artifacts:accepted.map(([path,sha256])=>({path,sha256})),
    tests_result:'PASS',tests_run:[{test_suite:'ATOMIC_TP_DISABLED_SOURCE_STUBS',checks:22,result:'PASS',source_sha:requested,receipt:disabledResultRef},
      {test_suite:'ATOMIC_TP_FINAL_SAVE_STUBS',checks:89,result:'PASS',source_sha:F.testSource,receipt:tailResultRef}],
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:F.baseline},
      {disposition:'REUSE_EXACT_TWELVE_FUNCTIONS_WITH_SQL_TRANSPORT_STUBS',test_source_sha:F.testSource,product_source_sha:requested,
        source_body_equivalence:true,proof:proofRef,db_verified:false,runtime_verified:false,live_acceptance:'NOT_RUN'}],
    original_build:{references:i.evidence,attempt3:binding.receipts.attempt3,postcheck:binding.receipts.postcheck,
      source_sha:requested,canonical_builder_executed:false},metadata_producer:producer,
    input_identity:{path:path.resolve(inputFile),sha256:inputHash},native_rebuilt:false,binaries_copied:false,
    tests_executed_by_importer:false,production_touched:false};g138Coverage(result);return result;
}
