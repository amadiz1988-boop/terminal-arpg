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
// A bounded compatible branch of the existing profile, not a new deployment mode.
export const G138_F682=Object.freeze({source:'f6825b85ae3b93bfd702fb3955703e6a74ce4a8b',
  tree:'aa4f30e6367ba264a56625d4afc6ef68f46c0839',parent:G138_PINS.source,
  baseline:G138_PINS.baseline,ref:'refs/heads/codex/g108-native-four-fixes-prepared-20261011',
  repository:G138_PINS.repository,evidence:Object.freeze({...G138_PINS.evidence,
    map_build:'5d1b1f81c8a925e7952df224d43156fdbc6913cd8269d2b2adea539460e7fa34'}),
  attempt:'2ab0b7d7885839ec6db2e6afb3d27978e997d84e6123c249573b048ac456aedd',
  postcheck:'06fd8767fbc82cea4f49a640667ff05b6a4e604fc4cbc89a6b2c6b2c4fb82a99',
  plan:'875bc5a403ead1fe7d0abcc2d7d7ebad2099e7b40a400befbc1450e47fc0cf1a',
  input_inventory:'221f79238e60f6990e2b2c2618e93f93928cead4b7e7a98b702b094ed11cadd7'});
export const G138_F682_MAP=[
  ['bin/map-server.exe',6909440,'14e6572b38a0f5c1d7ff87175111c48fa2a4d184eca48d956425c70d10f9e600'],
  ['bin/map-server.pdb',60198912,'43569922730f1f20458657276c8333c5174804c6527180ad2339fd8cc8d4362e']];
export const G138_TRACKED_REUSE=['mysql/libmysql','pcre/pcre8','zlib/zlib'].flatMap(x=>{
  const [dir,name]=x.split('/');return ['lib','dll'].map(ext=>`3rdparty/${dir}/lib/x64/${name}.${ext}`);});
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
  const p=c?.native_build,F=p?.source_sha===G138_F682.source?G138_F682:G138_PINS;
  keys(p,['schema_version','profile','source_sha','source_tree','baseline_sha','parent_sha','release_ref',
    'config_paths','changed_runtime_paths','changed_test_paths','changed_config_paths','evidence']);
  need(p.schema_version===1&&p.profile===G138_PROFILE&&p.source_sha===F.source&&p.source_tree===F.tree&&
    p.baseline_sha===F.baseline&&p.parent_sha===(F.parent||F.baseline)&&p.release_ref===F.ref&&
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
export function assertG138CompositeArtifacts(rows,roots){
  need(path.resolve(roots.map).toLowerCase()!==path.resolve(roots.build).toLowerCase(),'SPLIT_ROOTS');
  const expected=[...G138_ARTIFACTS.slice(0,5).map(([p,n,h])=>[path.resolve(roots.build,p).toLowerCase(),n,h]),
    ...G138_F682_MAP.map(([p,n,h])=>[path.resolve(roots.map,p).toLowerCase(),n,h])];
  need(eq(rows?.map(r=>[path.resolve(r.path).toLowerCase(),r.bytes,r.sha256?.toLowerCase()]),expected),'COMPOSITE_ARTIFACTS');return true;
}
export function assertG138CompositeMap(handoff,attempt,post,plan,roots){
  const F=G138_F682,source=s=>s?.head===F.source&&s.tree===F.tree&&s.parent===F.parent&&s.clean===true&&
    path.resolve(s.root).toLowerCase()===path.resolve(roots.native).toLowerCase();
  need(handoff.schema==='native-f682-final-build-cleanup-handoff-v1'&&
    handoff.state==='SINGLE_MAP_BUILD_AND_EXACT_SUCCESS_CLEANUP_PASS'&&handoff.sourceSha===F.source&&
    handoff.sourceTree===F.tree&&handoff.parent===F.parent&&handoff.sourceClean===true&&
    path.resolve(handoff.sourceRoot).toLowerCase()===path.resolve(roots.native).toLowerCase()&&
    handoff.productionTouched===false&&handoff.tests22or89Rerun===false,'MAP_HANDOFF');
  need(handoff.attempt?.sha256===F.attempt&&handoff.postcheck?.sha256===F.postcheck&&
    attempt.plan?.sha256===F.plan&&post.plan?.sha256===F.plan,'MAP_RECEIPT_PINS');
  need(attempt.schema==='native-f682-single-map-build-attempt-v1'&&attempt.state==='PASS_BUILD_EXIT'&&attempt.exitCode===0&&
    source(attempt.source)&&attempt.productionTouched===false&&post.schema==='native-f682-map-build-postcheck-v1'&&
    post.state==='BUILD_AND_SOURCE_INPUT_OUTPUT_POSTCHECK_PASS'&&post.exitCode===0&&source(post.source)&&
    post.onlySingleMapAttempt===true&&post.sourceRootClean===true&&post.charNotRebuilt===true&&
    post.threeLibrariesReusedNotRebuilt===true&&post.toolchainSdkInputsAndReuseUnchanged===true&&
    post.oldProtectedAfterAllHashesMatch===true&&post.productionTouched===false,'MAP_BUILD_RECEIPTS');
  need(source(plan.source)&&plan.buildOutputRoot&&path.resolve(plan.buildOutputRoot).toLowerCase()===path.resolve(roots.map).toLowerCase()&&
    path.resolve(plan.readOnlyReuseRoot).toLowerCase()===path.resolve(roots.build,'lib').toLowerCase()&&
    plan.originalInputInventory?.sha256===F.input_inventory,'MAP_PLAN');
  const rows=[...plan.reusedLibrariesAndChar,handoff.exe,handoff.pdb];assertG138CompositeArtifacts(rows,roots);
  assertG138CompositeArtifacts([...plan.reusedLibrariesAndChar,post.exe,post.pdb],roots);return rows;
}
export function assertG138ReuseInputs(plan,inventory,observe,oid,roots=null){
  const rows=plan.freshToolchainSdkAndDirectLinkInputBindings;
  need(Array.isArray(rows)&&rows.length===24&&inventory.toolchainAndDirectLinkInputs?.length===20,'REUSE_INPUT_SET');
  const inputs=new Map(rows.map(r=>[path.resolve(r.path).toLowerCase(),r]));need(inputs.size===24,'REUSE_INPUT_DUPLICATE');
  const seen=new Set(),oldRoot=path.resolve('C:/Users/Administrator/source/ghost-island-rathena');
  for(const old of inventory.toolchainAndDirectLinkInputs){const rel=G138_TRACKED_REUSE.find(p=>
    path.resolve(oldRoot,p).toLowerCase()===path.resolve(old.path).toLowerCase());
    if(rel||old.previewGitBlob!==undefined){need(rel&&typeof roots?.native==='string'&&path.isAbsolute(roots.native)&&
      typeof plan.source?.root==='string'&&path.resolve(plan.source.root).toLowerCase()===path.resolve(roots.native).toLowerCase(),'REUSE_TRACKED_ROOT');
      need(old.trackedBytesExactPreview===true&&/^[a-f0-9]{40}$/.test(old.previewGitBlob||'')&&
        oid(G138_PINS.source,rel)===old.previewGitBlob&&oid(G138_F682.source,rel)===old.previewGitBlob,'REUSE_TRACKED_BLOB');}
    const key=path.resolve(rel?path.join(roots.native,rel):old.path).toLowerCase(),r=inputs.get(key);
    need(!seen.has(key),'REUSE_INPUT_COLLISION');seen.add(key);
    need(r&&r.bytes===old.bytes&&r.sha256===old.sha256,'REUSE_INPUT_CHANGED');}
  rows.forEach(r=>{need(r.matchesOriginalReceipt===true,'REUSE_INPUT_UNCONFIRMED');observe(r);});
  const projects=inventory.projects?.filter(r=>r.project!=='src/map/map-server.vcxproj');
  need(eq(projects?.map(r=>r.project),['3rdparty/libconfig/libconfig.vcxproj','3rdparty/rapidyaml/ryml.vcxproj',
    'src/common/common.vcxproj','src/char/char-server.vcxproj']),'REUSE_PROJECT_SET');
  for(const project of projects){need(/^[a-f0-9]{40}$/.test(project.projectBlob||'')&&
    oid(G138_PINS.source,project.project)===project.projectBlob&&oid(G138_F682.source,project.project)===project.projectBlob,'REUSE_PROJECT_CHANGED');
    for(const r of project.inputs){need(typeof r.path==='string'&&!path.isAbsolute(r.path)&&!r.path.includes('..')&&
      r.path!=='src/map/persistent_agent.cpp'&&/^[a-f0-9]{40}$/.test(r.previewGitBlob||'')&&
      oid(G138_PINS.source,r.path)===r.previewGitBlob&&oid(G138_F682.source,r.path)===r.previewGitBlob,'REUSE_SOURCE_CHANGED');}}
  return true;
}
export const g138ReuseSourcePaths=inventory=>[...new Set([...inventory.projects.filter(r=>r.project!=='src/map/map-server.vcxproj')
  .flatMap(r=>[r.project,...r.inputs.map(x=>x.path)]),...G138_TRACKED_REUSE])];
export function assertG138CompositeBodies(proof,text){
  need(proof.tpFunctionBodies?.length===13&&new Set(proof.tpFunctionBodies.map(r=>r.path+':'+r.symbol)).size===13,'COMPOSITE_BODY_SET');
  for(const r of proof.tpFunctionBodies)need(functionBody(text(G138_F682.source,r.path),r.symbol)===
    functionBody(text(G138_PINS.source,r.path),r.symbol),'COMPOSITE_BODY_CHANGED');return true;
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
  const composite=b.native_git_sha===G138_F682.source,F=composite?G138_F682:G138_PINS;
  need(b.native_build?.profile===G138_PROFILE&&b.native_git_sha===(composite?G138_F682.source:G138_PINS.source)&&b.tests_result==='PASS'&&
    b.native_build.source_sha===F.source&&b.native_build.source_tree===F.tree&&b.native_build.parent_sha===(F.parent||F.baseline)&&
    b.native_build.baseline_sha===F.baseline&&b.native_build.release_ref===F.ref&&
    b.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&
    eq(b.tests_run?.map(r=>[r.test_suite,r.checks,r.result,r.source_sha]),[
      ['ATOMIC_TP_DISABLED_SOURCE_STUBS',22,'PASS',G138_PINS.source],
      ['ATOMIC_TP_FINAL_SAVE_STUBS',89,'PASS',G138_PINS.testSource]])&&
    b.test_applicability?.[1]?.disposition==='REUSE_EXACT_TWELVE_FUNCTIONS_WITH_SQL_TRANSPORT_STUBS'&&
    b.test_applicability[1].source_body_equivalence===true&&b.test_applicability[1].db_verified===false&&
    b.test_applicability[1].runtime_verified===false&&b.native_rebuilt===false&&b.binaries_copied===false&&
    b.tests_executed_by_importer===false&&b.production_touched===false,'COVERAGE');
  if(composite)need(eq(b.artifact_source_identities,{map:G138_F682.source,char:G138_PINS.source,libraries:G138_PINS.source,
    login:G138_PINS.baseline,config:G138_PINS.baseline})&&b.test_applicability[2]?.disposition==='REUSE_EXACT_THIRTEEN_TP_BODIES'&&
    b.test_applicability[2].product_source_sha===G138_F682.source&&b.test_applicability[2].test_source_sha===G138_PINS.source&&
    b.test_applicability[2].source_body_equivalence===true&&b.test_applicability[2].db_verified===false&&
    b.test_applicability[2].runtime_verified===false,'COMPOSITE_COVERAGE');return true;
}
export function importG138Build(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  keys(i,['schema_version','owner_task_id','contract','roots','evidence']);
  const c=i.contract,p=g138Profile(c),roots=i.roots,composite=p.source_sha===G138_F682.source,
    F=composite?G138_F682:G138_PINS,O=G138_PINS;
  keys(roots,composite?['native','build','map','metadata']:['native','build','metadata']);Object.values(roots).forEach(safe);
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&
    requested===F.source,'OWNER_SOURCE');
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^{tree}')===F.tree&&
    git(roots.native,'rev-parse',requested+'^')===(F.parent||F.baseline)&&!git(roots.native,'status','--porcelain')&&
    git(roots.native,'remote','get-url','origin')===F.repository,'SOURCE');
  git(roots.native,'merge-base','--is-ancestor',F.baseline,requested);
  const delta=git(roots.native,'diff','--name-only',F.baseline,requested).split(/\r?\n/).filter(Boolean);
  need(eq(delta,[...G138_RUNTIME,G138_TEST_PATH].sort()),'SOURCE_DELTA');
  if(composite)need(eq(git(roots.native,'diff','--name-only',O.source,requested).split(/\r?\n/).filter(Boolean),
    ['src/map/persistent_agent.cpp']),'COMPOSITE_SOURCE_DELTA');
  keys(i.evidence,Object.keys(F.evidence));const files={};
  for(const [k,r]of Object.entries(i.evidence)){need(r.sha256?.toLowerCase()===F.evidence[k],'EVIDENCE_PIN');files[k]=ref(r);}
  const baseline=json(files.baseline),build=json(files.build),publication=json(files.publication),disabled=json(files.disabled),tail=json(files.tail);
  need(publication.sourceSha===O.source&&publication.sourceTree===O.tree&&publication.ref===O.ref&&
    publication.remoteUrl===F.repository&&publication.actualRemoteRefAfter===O.source&&publication.remoteExact===true&&
    publication.sourceExactCleanAfter===true&&publication.productionTouched===false,'PUBLICATION');
  const binding=build.buildBindingDelta;
  need(binding?.newBuildStatus==='PC_ACCEPTED_SCOPED_NATIVE_BUILD_PASS'&&binding.configuration==='Release|x64'&&
    binding.sourceIdentity?.head===O.source&&binding.sourceIdentity.tree===O.tree&&binding.sourceIdentity.status===''&&
    build.sourceSuperset?.baseline===F.baseline&&build.sourceSuperset.candidate===O.source&&
    build.sourceSuperset.allOtherTrackedPathsUnchangedAgainstDc91===true&&build.productionTouched===false,'BUILD_SOURCE');
  assertG138ArtifactBindings(binding.artifactBindings,roots.build);
  const attempt=json(ref(binding.receipts.attempt3)),postcheck=json(ref(binding.receipts.postcheck));
  need(attempt.state==='CHAR_MAP_BUILD_PASS'&&attempt.source?.head===O.source&&attempt.source.tree===O.tree&&
    eq(attempt.projects?.map(r=>[r.project,r.exitCode,r.state]),[['src/char/char-server.vcxproj',0,'PASS'],['src/map/map-server.vcxproj',0,'PASS']])&&
    postcheck.buildState==='CHAR_MAP_BUILD_PASS'&&postcheck.sourceAfter?.head===O.source&&
    eq(postcheck.combinedFiveProjectExitCodes,{libconfig:0,ryml:0,common:0,'char-server':0,'map-server':0})&&
    attempt.productionTouched===false&&postcheck.productionTouched===false,'BUILD_RECEIPTS');
  assertG138ArtifactBindings(postcheck.candidateArtifacts,roots.build);
  for(const r of build.sourceSuperset.nameStatusDelta){need(delta.includes(r.relativePath)&&
    git(roots.native,'rev-parse',O.source+':'+r.relativePath)===r.candidateGitBlob&&
    path.resolve(r.checkoutBinding.path).toLowerCase()===path.resolve(roots.native,r.relativePath).toLowerCase(),'SOURCE_BLOB');
    // The sealed old PA disk hash belongs to 6e829; never apply it to f682's changed PA file.
    if(!composite||r.relativePath!=='src/map/persistent_agent.cpp')ref(r.checkoutBinding);}
  need(build.sourceSuperset.nameStatusDelta.length===13,'SOURCE_BLOB_SET');
  need(disabled.privateCheckpoint===O.source&&disabled.newPreviewTree===O.tree&&disabled.baseline===F.baseline&&
    disabled.original89==='RETAINED_NOT_RERUN_NOT_NEW_RUNTIME_PROOF'&&disabled.enabledAtomicTailUnchanged===true&&
    disabled.other12TpFunctionsUnchanged===true&&disabled.productionTouched===false&&
    tail.nativeSha===O.testSource&&tail.testResult==='PASS'&&tail.checks===89&&tail.productionTouched===false,'TEST_PACKAGE');
  const proofRef=member(disabled,'source-proof.json'),proof=json(ref(proofRef));sourceBodies(roots.native,proof);
  let artifactRows=binding.artifactBindings,mapBuild=null;
  if(composite){
    mapBuild=json(files.map_build);const mapAttempt=json(ref(mapBuild.attempt)),mapPost=json(ref(mapBuild.postcheck)),
      plan=json(ref(mapAttempt.plan)),inventory=json(ref(plan.originalInputInventory));
    artifactRows=assertG138CompositeMap(mapBuild,mapAttempt,mapPost,plan,roots);
    ref(mapPost.plan);ref(plan.originalSuccessfulReceipt);
    const paths=g138ReuseSourcePaths(inventory);
    const trees=new Map([O.source,requested].map(sha=>[sha,new Map(git(roots.native,'ls-tree','-r',sha,'--',...paths)
      .split(/\r?\n/).filter(Boolean).map(row=>{const [meta,p]=row.split('\t');return [p,meta.split(' ')[2]];}))]));
    assertG138ReuseInputs(plan,inventory,ref,(sha,p)=>trees.get(sha).get(p),roots);
    const texts=new Map();assertG138CompositeBodies(proof,(sha,p)=>{const key=sha+':'+p;
      if(!texts.has(key))texts.set(key,git(roots.native,'show',key).replace(/\r\n/g,'\n'));return texts.get(key);});
  }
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
  const observed=artifactRows.map(r=>{ref(r);return {path:path.basename(r.path),source_file:r.path,sha256:r.sha256,size:r.bytes};});
  const char=observed[3],map=observed[5],symbols=[observed[4],observed[6]];
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:hash(fs.readFileSync(new URL(import.meta.url))),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',
    receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',owner_task_id:owner,native_git_sha:requested,canonical_repository:F.repository,
    canonical_branch:F.ref.slice(11),native_build:p,source_root:roots.native,source_tree_state:'CLEAN',
    build_configuration:'Release x64',binary_path:map.source_file,binary_sha256:map.sha256,artifacts:[char,login,map],symbols,
    config_artifacts:configs,accepted_baseline_artifacts:accepted.map(([path,sha256])=>({path,sha256})),
    tests_result:'PASS',tests_run:[{test_suite:'ATOMIC_TP_DISABLED_SOURCE_STUBS',checks:22,result:'PASS',source_sha:O.source,receipt:disabledResultRef},
      {test_suite:'ATOMIC_TP_FINAL_SAVE_STUBS',checks:89,result:'PASS',source_sha:O.testSource,receipt:tailResultRef}],
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:F.baseline},
      {disposition:'REUSE_EXACT_TWELVE_FUNCTIONS_WITH_SQL_TRANSPORT_STUBS',test_source_sha:O.testSource,product_source_sha:O.source,
        source_body_equivalence:true,proof:proofRef,db_verified:false,runtime_verified:false,live_acceptance:'NOT_RUN'}],
    original_build:{references:i.evidence,attempt3:binding.receipts.attempt3,postcheck:binding.receipts.postcheck,
      source_sha:O.source,canonical_builder_executed:false,...(composite?{map_build:i.evidence.map_build,
        map_attempt:mapBuild.attempt,map_postcheck:mapBuild.postcheck,map_source_sha:requested}: {})},metadata_producer:producer,
    input_identity:{path:path.resolve(inputFile),sha256:inputHash},native_rebuilt:false,binaries_copied:false,
    tests_executed_by_importer:false,production_touched:false};
  if(composite){result.artifact_source_identities={map:requested,char:O.source,libraries:O.source,login:O.baseline,config:O.baseline};
    result.test_applicability.push({disposition:'REUSE_EXACT_THIRTEEN_TP_BODIES',product_source_sha:requested,test_source_sha:O.source,
      source_body_equivalence:true,proof:proofRef,db_verified:false,runtime_verified:false,live_acceptance:'NOT_RUN'});}
  g138Coverage(result);return result;
}
