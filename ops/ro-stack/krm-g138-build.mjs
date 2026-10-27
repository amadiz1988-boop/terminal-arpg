import {assertDeployablePath} from './local-ingest-policy.mjs';
// Exact existing G138 pair consumer; admission, activation and deployment stay external.
import { expandNativeSource } from '../../scripts/lib/pa-source.mjs';
import { nativeFunctionSource } from '../../scripts/lib/pa-source.mjs';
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
// Enable only after PC accepts the final source and actual successful map receipts.
export const G138_FINAL=Object.freeze({enabled:true,
  completed_receipt:'d056a4f4fb94de49926ce18446a52dede909ff0c7a6fa629fbb1618f7a9d536e',
  metadata:Object.freeze({input:'87f0d72ee33c1bd3253fcd1516791d1e61dd6f135a268dbe5d15fae7a94168bb',
    git_sha:'7dcddd79b57800dcb7ce9c45f658581ba5c139ee',
    authority:'399055bb9756e7aab39b8e922f7c9812a8ec62df',
    module_sha256:'abac2a45447ca0fa493f573ab0141ff01f39240f7f80392db34aadc0f7baf31a',
    created_at:'2026-10-11T12:40:44.197Z'}),
  source:'b5fb1dfa1c9860f3b235c5c7fe8dbd16ce344b24',tree:'3452dd74ed55d4291f13b0bf9ffac6b0ce51f088',
  parent:'a113a33fd11da12b5de1345a78fdb1cc19ca23c5',baseline:G138_PINS.baseline,
  ref:'refs/heads/codex/g108-native-windows-error-macro-fix-20261011',repository:G138_PINS.repository,
  evidence:Object.freeze({...G138_PINS.evidence,map_build:'f2252d66d8acde9532f039871a7f8c6913965f07324b1ed20f4b5816637a39be'}),
  attempt:'2e087868ee12358c058c8317cae12a2e5a3d69e239ca1418ee97bab9cacaf96f',attempt_bytes:194137,
  postcheck:'33a31c8bf9cbeeced6bf7dc1c2d74c27fb2af8922fe597a73e42f653bcaf81f3',postcheck_bytes:86562,
  plan:G138_F682.plan,input_inventory:G138_F682.input_inventory,
  map_root:'C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g138-option-a-final-preparation/native-b5fb-map-build-20261011',map_artifacts:Object.freeze([
    Object.freeze(['bin/map-server.exe',6913024,'8417478b5c9a96879e78e7e3dfc74c93abc78c8c6542bf5c4919066defdb65bd']),
    Object.freeze(['bin/map-server.pdb',60215296,'a39bd5828427f45ade93f08c4a971dcb4a2fe9af574b35f4c62fc7b5de0fa40b'])]),
  runtime_paths:Object.freeze([...G138_RUNTIME,'src/map/persistent_agent_authority_read.inc',
    'src/map/persistent_agent_quest_sequence_step_parser.inc']),
  test_paths:Object.freeze([G138_TEST_PATH,'tools/pa-command-contract/test-authority-read.py',
    'tools/pa-command-contract/test-authority-reconnect.py','tools/pa-command-contract/test-parser-boundary.py']),
  delta_base:G138_F682.source,delta_paths:Object.freeze(['src/map/persistent_agent.cpp',
    'src/map/persistent_agent_authority_read.inc','src/map/persistent_agent_quest_sequence_step_parser.inc',
    'src/map/persistent_agent_state.cpp','src/map/persistent_agent_state.hpp',
    'tools/pa-command-contract/test-authority-read.py','tools/pa-command-contract/test-authority-reconnect.py',
    'tools/pa-command-contract/test-cr3-direct.py','tools/pa-command-contract/test-parser-boundary.py']),
  changed_map_checkout_paths:Object.freeze(['src/map/persistent_agent.cpp','src/map/persistent_agent_state.cpp',
    'src/map/persistent_agent_state.hpp',G138_TEST_PATH])});
const profilePins=sha=>sha===G138_F682.source?G138_F682:
  G138_FINAL.enabled===true&&sha===G138_FINAL.source?G138_FINAL:G138_PINS;
const runtimePaths=F=>F.runtime_paths||G138_RUNTIME,testPaths=F=>F.test_paths||[G138_TEST_PATH];
export function assertG138SourceDelta(delta,mapDelta,F=G138_F682){
  need(eq(delta,[...runtimePaths(F),...testPaths(F)].sort()),'SOURCE_DELTA');
  if(F!==G138_PINS)need(eq(mapDelta,F.delta_paths||['src/map/persistent_agent.cpp']),'COMPOSITE_SOURCE_DELTA');
  return true;
}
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
const safe=p=>{assertDeployablePath(p);need(typeof p==='string'&&path.isAbsolute(p),'ABSOLUTE_PATH');
  need(!path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_INPUT');
  need(fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase()&&!fs.lstatSync(p).isSymbolicLink(),'INPUT_REPARSE');return p;};
const ref=r=>{need(r&&/^[a-f0-9]{64}$/i.test(r.sha256||'')&&Number.isSafeInteger(r.bytes)&&r.bytes>=0,'REFERENCE');
  const b=fs.readFileSync(safe(r.path));need(b.length===r.bytes&&hash(b)===r.sha256.toLowerCase(),'REFERENCE_CHANGED');return r.path;};
const member=(j,suffix)=>{const rows=(j.references||[]).filter(r=>r.path.replaceAll('\\','/').endsWith('/'+suffix));
  need(rows.length===1,'EVIDENCE_MEMBER');return rows[0];};
export function g138MetadataProducer(root,metadata,inputHash,source){
  const H=G138_FINAL.metadata;
  if(metadata&&source===G138_FINAL.source&&inputHash===H.input){
    keys(metadata,['root','git_sha','module_sha256','created_at']);
    need(metadata.root===root&&metadata.git_sha===H.git_sha&&metadata.module_sha256===H.module_sha256&&
      metadata.created_at===H.created_at,'METADATA_CHANGED');
    const repository='https://github.com/amadiz1988-boop/terminal-arpg.git';
    need(git(root,'remote','get-url','origin')===repository,'METADATA_REPOSITORY');
    git(root,'merge-base','--is-ancestor',H.git_sha,'HEAD');
    const authority=JSON.parse(git(root,'show',H.authority+':docs/project-control/canonical-deployment-tooling-v2-authority.json'));
    need(authority.status==='ACTIVE'&&authority.repository===repository&&authority.tooling_sha===H.git_sha&&
      authority.tooling_ref==='refs/heads/codex/canonical-deployment-tooling-v2','METADATA_AUTHORITY');
    // Original Windows checkout bytes are CRLF; read the exact Git blob as data.
    const blob=execFileSync('git',['-C',root,'show',H.git_sha+':ops/ro-stack/krm-g138-build.mjs'],{windowsHide:true,maxBuffer:4*2**20});
    need(hash(Buffer.from(blob.toString('utf8').replace(/\r?\n/g,'\r\n')))===metadata.module_sha256,'METADATA_MODULE');
    return {...metadata};
  }
  const producer={root,git_sha:git(root,'rev-parse','HEAD'),module_sha256:hash(fs.readFileSync(new URL(import.meta.url))),
    created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');return producer;
}
export function g138Profile(c){
  const p=c?.native_build,F=profilePins(p?.source_sha);
  keys(p,['schema_version','profile','source_sha','source_tree','baseline_sha','parent_sha','release_ref',
    'config_paths','changed_runtime_paths','changed_test_paths','changed_config_paths','evidence']);
  const prior=c.rollover?.predecessor,control=c.binding?.predecessor?.transaction,product=c.binding?.predecessor?.product;
  const appliedAdopt=c.rollover?.evidence_closure==='CURRENT_BASELINE_V1'&&prior?.terminal==='APPLIED'&&
    control?.status==='APPLIED'&&prior.owner_task_id===c.owner&&
    control.receipt_sha256?.toLowerCase()===prior.journal_sha256?.toLowerCase();
  const finalizedAdopt=c.rollover?.evidence_closure==='ACCEPTED_BASELINE_V1'&&prior?.terminal==='FINALIZED'&&
    control?.status==='FINALIZED'&&(!prior.owner_task_id||prior.owner_task_id===c.owner)&&
    /^[a-f0-9]{64}$/i.test(prior.final_receipt_sha256||'')&&
    control.receipt_sha256?.toLowerCase()===prior.final_receipt_sha256.toLowerCase()&&
    product?.receipt_sha256?.toLowerCase()===prior.final_receipt_sha256.toLowerCase()&&
    product.deploy_id===prior.transaction_id&&product.native_sha===F.source&&
    Number.isSafeInteger(control.fence)&&control.fence>0&&product.fence===control.fence;
  const completedAdopt=F===G138_FINAL&&c.rollover?.native_mode==='ADOPT'&&
    c.rollover.config?.mode==='ADOPT'&&(appliedAdopt||finalizedAdopt)&&
    c.binding?.native_build_sha256?.toLowerCase()===F.completed_receipt&&
    prior.release?.native_sha===F.source&&typeof prior.lease_id==='string'&&prior.lease_id.length>0&&
    typeof c.owner==='string'&&c.owner.length>0&&typeof prior.transaction_id==='string'&&prior.transaction_id.length>0&&
    Number.isSafeInteger(prior.journal_revision)&&
    control.transaction_id===prior.transaction_id&&control.revision===prior.journal_revision&&
    /^[a-f0-9]{64}$/i.test(prior.journal_sha256||'');
  need(p.schema_version===1&&p.profile===G138_PROFILE&&p.source_sha===F.source&&p.source_tree===F.tree&&
    p.baseline_sha===F.baseline&&p.parent_sha===(F.parent||F.baseline)&&p.release_ref===F.ref&&
    c.native?.repository===F.repository&&c.native.accepted_source_sha===F.source&&c.native.release_ref===F.ref&&
    (completedAdopt||c.rollover?.native_mode==='APPLY'&&prior?.release?.native_sha===F.baseline)&&
    eq(p.config_paths,G138_CONFIG)&&eq(p.changed_runtime_paths,runtimePaths(F))&&eq(p.changed_test_paths,testPaths(F))&&
    eq(p.changed_config_paths,[])&&eq(p.evidence,F.evidence),'PROFILE');return p;
}
export function assertG138ArtifactBindings(rows,root){
  need(Array.isArray(rows)&&rows.length===G138_ARTIFACTS.length,'ARTIFACT_SET');
  need(eq(rows.map(r=>[path.resolve(r.path).toLowerCase(),r.bytes,r.sha256?.toLowerCase()]),
    G138_ARTIFACTS.map(([p,n,h])=>[path.resolve(root,p).toLowerCase(),n,h])),'ARTIFACT_PAIR');return true;
}
export function assertG138CompositeArtifacts(rows,roots,F=G138_F682){
  need(path.resolve(roots.map).toLowerCase()!==path.resolve(roots.build).toLowerCase(),'SPLIT_ROOTS');
  const map=F===G138_F682?G138_F682_MAP:F.map_artifacts;
  need(Array.isArray(map)&&map.length===2,'FINAL_ARTIFACT_BINDINGS_REQUIRED');
  const expected=[...G138_ARTIFACTS.slice(0,5).map(([p,n,h])=>[path.resolve(roots.build,p).toLowerCase(),n,h]),
    ...map.map(([p,n,h])=>[path.resolve(roots.map,p).toLowerCase(),n,h])];
  need(eq(rows?.map(r=>[path.resolve(r.path).toLowerCase(),r.bytes,r.sha256?.toLowerCase()]),expected),'COMPOSITE_ARTIFACTS');return true;
}
export function assertG138CompositeMap(handoff,attempt,post,plan,roots,F=G138_F682){
  if(F===G138_FINAL)return assertG138FinalCompositeMap(handoff,attempt,post,plan,roots);
  const source=s=>s?.head===F.source&&s.tree===F.tree&&s.parent===F.parent&&s.clean===true&&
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
  const rows=[...plan.reusedLibrariesAndChar,handoff.exe,handoff.pdb];assertG138CompositeArtifacts(rows,roots,F);
  assertG138CompositeArtifacts([...plan.reusedLibrariesAndChar,post.exe,post.pdb],roots,F);return rows;
}
export function assertG138FinalCompositeMap(h,a,p,plan,roots){
  const F=G138_FINAL,s=a.source,equalRoot=(x,y)=>path.resolve(x).toLowerCase()===path.resolve(y).toLowerCase();
  need(F.enabled&&h.schema==='native-b5fb-map63-final-handoff-v1'&&
    h.state==='MAP63_PLUS_LTCG_BUILD_AND_POSTCHECK_PASS_CLEANUP_HOLD'&&h.sourceSha===F.source&&h.sourceTree===F.tree&&
    h.parent===F.parent&&h.sourceClean===true&&equalRoot(h.sourceRoot,roots.native)&&h.productionTouched===false&&
    h.tests22or89Rerun===false&&h.exeExecuted===false,'MAP_HANDOFF');
  need(h.attempt?.sha256===F.attempt&&h.attempt.bytes===F.attempt_bytes&&h.postcheck?.sha256===F.postcheck&&
    h.postcheck.bytes===F.postcheck_bytes&&a.plan?.sha256===F.plan,'MAP_RECEIPT_PINS');
  need(a.schema==='native-b5fb-map63-build-attempt-v1'&&a.state==='BUILD_EXIT_ZERO_POSTCHECK_PENDING'&&a.exitCode===0&&
    a.attempt===1&&a.maxAttempts===1&&s?.head===F.source&&s.tree===F.tree&&s.clean===true&&
    s.branch===F.ref.slice(11)&&equalRoot(s.root,roots.native)&&a.sourceCleanAfterBuild===true&&
    a.oldProtectedAfterMatch===true&&a.productionTouched===false&&a.objectReuse58Adopted===false&&
    p.schema==='native-b5fb-map63-success-postcheck-v1'&&p.result==='PASS'&&p.sourceSha===F.source&&p.sourceTree===F.tree&&
    p.sourceClean===true&&p.relevantBuilders?.length===0&&p.input29Matches===29&&p.source72Matches===72&&
    p.protected50Matches===50&&p.externalPrecompile276Matches===276&&p.errors===0&&p.actualClBatches===2&&
    p.actualLinkBatches===1&&p.compileReadRecords===63&&p.compileCommandRecords===63&&
    p.copy87Readback?.length===87&&p.productionTouched===false&&p.exeExecuted===false,'MAP_BUILD_RECEIPTS');
  need(plan.source?.head===G138_F682.source&&plan.source.tree===G138_F682.tree&&
    plan.source.parent===G138_F682.parent&&plan.source.clean===true&&equalRoot(plan.source.root,roots.native)&&
    equalRoot(plan.readOnlyReuseRoot,path.join(roots.build,'lib'))&&
    plan.originalInputInventory?.sha256===F.input_inventory&&Array.isArray(plan.actualBuildCliDraft),'MAP_PLAN');
  // The accepted plan remains F682; only these three output arguments changed for the new build.
  const root=path.resolve(roots.map).replaceAll('\\','/'),out={OutDir:root+'/bin/',IntDir:root+'/obj/map-server/',G138BuildRoot:root+'/'};
  const expected=plan.actualBuildCliDraft.map(v=>{const m=/^\/p:(OutDir|IntDir|G138BuildRoot)=/.exec(v);
    return m?'/p:'+m[1]+'='+out[m[1]]:v;});
  need(eq(a.argv,expected)&&equalRoot(a.cwd,roots.native),'MAP_ARGV');
  need(h.inputs29Match===true&&h.source72Match===true&&h.external276PrecompileMatch===true&&h.protected50Match===true&&
    h.compiledObjectCount===63&&h.postBuildCopyCount===87&&h.msbuildInvocationCount===1&&
    h.actualClBatches===2&&h.actualLinkBatches===1&&h.removedIntermediateCount===0&&
    p.intermediate65Preserved===true&&p.cleanupCredit===0,'MAP_POSTCHECK_BINDINGS');
  const rows=[...plan.reusedLibrariesAndChar,h.exe,h.pdb];assertG138CompositeArtifacts(rows,roots,F);
  assertG138CompositeArtifacts([...plan.reusedLibrariesAndChar,p.exe,p.pdb],roots,F);return rows;
}
export function assertG138ReuseInputs(plan,inventory,observe,oid,roots=null,candidate=G138_F682.source){
  const rows=plan.freshToolchainSdkAndDirectLinkInputBindings;
  need(Array.isArray(rows)&&rows.length===24&&inventory.toolchainAndDirectLinkInputs?.length===20,'REUSE_INPUT_SET');
  const inputs=new Map(rows.map(r=>[path.resolve(r.path).toLowerCase(),r]));need(inputs.size===24,'REUSE_INPUT_DUPLICATE');
  const seen=new Set(),oldRoot=path.resolve('C:/Users/Administrator/source/ghost-island-rathena');
  for(const old of inventory.toolchainAndDirectLinkInputs){const rel=G138_TRACKED_REUSE.find(p=>
    path.resolve(oldRoot,p).toLowerCase()===path.resolve(old.path).toLowerCase());
    if(rel||old.previewGitBlob!==undefined){need(rel&&typeof roots?.native==='string'&&path.isAbsolute(roots.native)&&
      typeof plan.source?.root==='string'&&path.resolve(plan.source.root).toLowerCase()===path.resolve(roots.native).toLowerCase(),'REUSE_TRACKED_ROOT');
      need(old.trackedBytesExactPreview===true&&/^[a-f0-9]{40}$/.test(old.previewGitBlob||'')&&
        oid(G138_PINS.source,rel)===old.previewGitBlob&&oid(candidate,rel)===old.previewGitBlob,'REUSE_TRACKED_BLOB');}
    const key=path.resolve(rel?path.join(roots.native,rel):old.path).toLowerCase(),r=inputs.get(key);
    need(!seen.has(key),'REUSE_INPUT_COLLISION');seen.add(key);
    need(r&&r.bytes===old.bytes&&r.sha256===old.sha256,'REUSE_INPUT_CHANGED');}
  rows.forEach(r=>{need(r.matchesOriginalReceipt===true,'REUSE_INPUT_UNCONFIRMED');observe(r);});
  const projects=inventory.projects?.filter(r=>r.project!=='src/map/map-server.vcxproj');
  need(eq(projects?.map(r=>r.project),['3rdparty/libconfig/libconfig.vcxproj','3rdparty/rapidyaml/ryml.vcxproj',
    'src/common/common.vcxproj','src/char/char-server.vcxproj']),'REUSE_PROJECT_SET');
  for(const project of projects){need(/^[a-f0-9]{40}$/.test(project.projectBlob||'')&&
    oid(G138_PINS.source,project.project)===project.projectBlob&&oid(candidate,project.project)===project.projectBlob,'REUSE_PROJECT_CHANGED');
    for(const r of project.inputs){need(typeof r.path==='string'&&!path.isAbsolute(r.path)&&!r.path.includes('..')&&
      r.path!=='src/map/persistent_agent.cpp'&&/^[a-f0-9]{40}$/.test(r.previewGitBlob||'')&&
      oid(G138_PINS.source,r.path)===r.previewGitBlob&&oid(candidate,r.path)===r.previewGitBlob,'REUSE_SOURCE_CHANGED');}}
  return true;
}
export const g138ReuseSourcePaths=inventory=>[...new Set([...inventory.projects.filter(r=>r.project!=='src/map/map-server.vcxproj')
  .flatMap(r=>[r.project,...r.inputs.map(x=>x.path)]),...G138_TRACKED_REUSE])];
export function assertG138CompositeBodies(proof,text,candidate=G138_F682.source){
  need(proof.tpFunctionBodies?.length===13&&new Set(proof.tpFunctionBodies.map(r=>r.path+':'+r.symbol)).size===13,'COMPOSITE_BODY_SET');
  for(const r of proof.tpFunctionBodies)need(functionBody(text(candidate,r.path),r.symbol)===
    functionBody(text(G138_PINS.source,r.path),r.symbol),'COMPOSITE_BODY_CHANGED');return true;
}
// Reuse the exact bounded extraction recipe from the accepted test-cr3-direct.py.
function functionBody(src,signature){
  let start=src.indexOf(nativeFunctionSource(src,signature));need(start>=0,'BODY_SYMBOL');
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
  const cache=new Map(),text=(sha,p)=>{const k=sha+':'+p;if(!cache.has(k))cache.set(k,expandNativeSource(git(native,'show',k),native,p,sha,/^src\/map\/persistent_agent[^/]*\.(?:cpp|inc|hpp)$/.test(p)).replace(/\r\n/g,'\n'));return cache.get(k);};
  for(const r of proof.tpFunctionBodies){need(G138_RUNTIME.includes(r.path),'BODY_PATH');
    const body=functionBody(text(G138_PINS.source,r.path),r.symbol);need(hash(body)===r.sha256,'BODY_HASH');
    if(r.equalToAcceptedPreview)need(body===functionBody(text(G138_PINS.testSource,r.path),r.symbol),'BODY_REUSE');}
  need(proof.tpFunctionBodies.filter(r=>r.equalToAcceptedPreview===true).length===12,'BODY_REUSE_SET');
  return true;
}
export function g138Coverage(b){
  const F=profilePins(b.native_git_sha),composite=F!==G138_PINS;
  need(b.native_build?.profile===G138_PROFILE&&b.native_git_sha===F.source&&b.tests_result==='PASS'&&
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
  if(composite)need(eq(b.artifact_source_identities,{map:F.source,char:G138_PINS.source,libraries:G138_PINS.source,
    login:G138_PINS.baseline,config:G138_PINS.baseline})&&b.test_applicability[2]?.disposition==='REUSE_EXACT_THIRTEEN_TP_BODIES'&&
    b.test_applicability[2].product_source_sha===F.source&&b.test_applicability[2].test_source_sha===G138_PINS.source&&
    b.test_applicability[2].source_body_equivalence===true&&b.test_applicability[2].db_verified===false&&
    b.test_applicability[2].runtime_verified===false,'COMPOSITE_COVERAGE');return true;
}
export function importG138Build(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  keys(i,['schema_version','owner_task_id','contract','roots','evidence']);
  const c=i.contract,p=g138Profile(c),roots=i.roots,F=profilePins(p.source_sha),composite=F!==G138_PINS,O=G138_PINS;
  keys(roots,composite?['native','build','map','metadata']:['native','build','metadata']);Object.values(roots).forEach(safe);
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&
    requested===F.source,'OWNER_SOURCE');
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^{tree}')===F.tree&&
    git(roots.native,'rev-parse',requested+'^')===(F.parent||F.baseline)&&!git(roots.native,'status','--porcelain')&&
    git(roots.native,'remote','get-url','origin')===F.repository,'SOURCE');
  git(roots.native,'merge-base','--is-ancestor',F.baseline,requested);
  const delta=git(roots.native,'diff','--name-only',F.baseline,requested).split(/\r?\n/).filter(Boolean);
  assertG138SourceDelta(delta,composite?git(roots.native,'diff','--name-only',F.delta_base||O.source,requested)
    .split(/\r?\n/).filter(Boolean):null,F);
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
    if(!composite||!(F.changed_map_checkout_paths||['src/map/persistent_agent.cpp']).includes(r.relativePath))ref(r.checkoutBinding);}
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
    artifactRows=assertG138CompositeMap(mapBuild,mapAttempt,mapPost,plan,roots,F);
    if(F!==G138_FINAL)ref(mapPost.plan);else {need(mapAttempt.sourceBindings?.length===72,'MAP_SOURCE_BINDINGS');
      mapAttempt.sourceBindings.forEach(ref);}
    ref(plan.originalSuccessfulReceipt);
    const paths=g138ReuseSourcePaths(inventory);
    const trees=new Map([O.source,requested].map(sha=>[sha,new Map(git(roots.native,'ls-tree','-r',sha,'--',...paths)
      .split(/\r?\n/).filter(Boolean).map(row=>{const [meta,p]=row.split('\t');return [p,meta.split(' ')[2]];}))]));
    assertG138ReuseInputs(plan,inventory,ref,(sha,p)=>trees.get(sha).get(p),roots,requested);
    const texts=new Map();assertG138CompositeBodies(proof,(sha,p)=>{const key=sha+':'+p;
      if(!texts.has(key))texts.set(key,expandNativeSource(git(roots.native,'show',key),roots.native,p,sha,/^src\/map\/persistent_agent[^/]*\.(?:cpp|inc|hpp)$/.test(p)).replace(/\r\n/g,'\n'));return texts.get(key);},requested);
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
  const producer=g138MetadataProducer(roots.metadata,metadata,inputHash,requested);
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
