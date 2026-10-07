// Bounded integration of a current-baseline mob-drop change. This is a build
// receipt consumer; source publication, lease and live admission stay external.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
export const SCOPED_PROFILE='MOB_DROP_ZENY_SCOPED_BUILD_V1';
export const DROP_DATA='db/re/mob_db.yml';
export const DROP_RUNTIME=['src/map/mob.cpp','src/map/mob.hpp','src/map/mob_drop_zeny.hpp'];
export const SCOPED_CONFIG=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json','conf/world_tree_job_change.json','npc/kafras/functions_kafras.txt',DROP_DATA];
// HUNT_SETTINGS_V3: per-character hunt safety on top of the G105 baseline. The
// G105 derived mob data is retained byte-for-byte; only the PA runtime and the
// command contract change.
export const HUNT_PROFILE='HUNT_SAFETY_SCOPED_BUILD_V1';
export const HUNT_RUNTIME=['src/map/persistent_agent.cpp','src/map/persistent_agent_hunt_safety.hpp'];
export const HUNT_CHANGED_CONFIG=['conf/persistent_agent_commands.json'];
export const HUNT_SUITES=['HUNT_SAFETY','PA_COMMAND_CONTRACT','FARM_ENGAGEMENT','M1_SUPPLY_ALIGNMENT'];
const HUNT_EVIDENCE=['baseline','build','build_log','hunt_safety','contract','farm_engagement','supply_alignment'];
const HUNT_TESTS={hunt_safety:[/^HUNT_SAFETY_POLICY_PASS$/m,/^PASS source: /gm],contract:[/^PA_COMMAND_CONTRACT_PASS cases=(\d+)$/m,null],
  farm_engagement:[/^FARM_ENGAGEMENT_POLICY_PASS$/m,/^PASS source: /gm],supply_alignment:[/^M1_SUPPLY_ALIGNMENT_PASS source_checks=(\d+) /m,null]};
export const REFINE_DATA_PROFILE='REFINE_DROP_DATA_ONLY_V1';
export const REFINE_DATA_PINS=Object.freeze({
  native:'c17e0af97d5818b06ebc8dfc63c14da68aab7fba',converter:'522dad440006d7e7016d08f76a5b21226df9bd82',
  baseline:'15b2c02894485f5d986ded5907e45f0c052ddcfecfc918d5f443af5cf016869f',
  manifest:'ba446abb1faa2bd06fdd17226ab3bac5287abf5f54c0b2cac61c123aa7533c7f',
  previous_manifest:'1d6a246dc2895cb815e3c7bbf630bfe248d8e95d9097a851e6ea741b287ddc54',
  audit:'dc2b40ffd1b6600ed43f5874e46a66ee65fddf3896f07cf4c34fc41865a2a57d',
  before:'60e2be62f88a446e628292e226704c8378b9c956a5d7fb91127a4d14ef7e7a9f',
  after:'4d725a1f71552c53238a9ae54a4c2806834ee1fffe478f99b981872cc7d2ae1e',
});
const REFINE_EVIDENCE=['baseline','manifest','previous_manifest','audit'];
const REFINE_COUNTS={1010:18,1011:29,6223:41,6224:41};
export const SCOPED_PROFILES=[SCOPED_PROFILE,HUNT_PROFILE,REFINE_DATA_PROFILE];
export const isScopedProfile=name=>SCOPED_PROFILES.includes(name);
const need=(v,c)=>{if(!v)throw Error('KRM_SCOPED_'+c);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=b=>createHash('sha256').update(b).digest('hex');
const sha=p=>hash(fs.readFileSync(p));
const json=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*2**20}).trim();
const safe=p=>{
  need(path.isAbsolute(p),'ABSOLUTE_PATH');
  need(!path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_INPUT');
  need(fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase()&&!fs.lstatSync(p).isSymbolicLink(),'INPUT_REPARSE');return p;
};
const ref=r=>{need(r&&/^[a-f0-9]{64}$/i.test(r.sha256||''),'REFERENCE');safe(r.path);need(sha(r.path)===r.sha256.toLowerCase(),'REFERENCE_CHANGED');return r.path;};
const sourceFile=(root,p)=>{need(typeof p==='string'&&!path.isAbsolute(p)&&!p.includes('..')&&!p.includes('\\'),'SOURCE_PATH');return safe(path.join(root,p));};
const artifact=(root,p)=>({path:p,source_file:sourceFile(root,p),sha256:sha(sourceFile(root,p)),size:fs.statSync(sourceFile(root,p)).size});
function refineDataProfile(c){
  const p=c.native_build;
  need(p.schema_version===1&&p.source_sha===REFINE_DATA_PINS.native&&p.baseline_sha===p.source_sha&&
    c.native?.accepted_source_sha===p.source_sha&&p.release_ref===c.native.release_ref&&
    c.rollover?.predecessor?.release?.native_sha===p.baseline_sha&&c.rollover.native_mode!=='ADOPT'&&
    eq(p.config_paths,SCOPED_CONFIG)&&eq(p.changed_runtime_paths,[])&&eq(p.changed_config_paths,[DROP_DATA])&&
    p.compiled_sha===undefined&&p.converter_sha===REFINE_DATA_PINS.converter&&
    p.converter_ref==='refs/heads/codex/refine-drop-preservation-20261008','REFINE_PROFILE');
  need(p.evidence&&eq(Object.keys(p.evidence).sort(),[...REFINE_EVIDENCE].sort())&&
    REFINE_EVIDENCE.every(k=>p.evidence[k]===REFINE_DATA_PINS[k]),'REFINE_EVIDENCE_PROFILE');
  return p;
}
// Reconstruct only the accepted 129 original rows; compare the entire result,
// including line endings. Audit claims alone never authorize other changes.
export function verifyRefineDropRestoration(before,after,previous,audit){
  const edits=previous.edits.filter(e=>Object.hasOwn(REFINE_COUNTS,e.itemId));
  need(edits.length===129&&new Set(edits.map(e=>e.key)).size===129&&
    Object.entries(REFINE_COUNTS).every(([id,n])=>edits.filter(e=>e.itemId===Number(id)).length===n),'REFINE_ROW_SET');
  const lines=before.toString('utf8').split(/\r?\n/);
  for(const e of [...edits].sort((a,b)=>b.outStart-a.outStart)){
    need(e.file===DROP_DATA&&Number.isSafeInteger(e.outStart)&&e.outStart>0&&
      eq(lines.slice(e.outStart-1,e.outStart-1+e.outLines.length),e.outLines),'REFINE_PREIMAGE_ROWS');
    lines.splice(e.outStart-1,e.outLines.length,...e.srcLines);
  }
  need(Buffer.from(lines.join(before.includes(Buffer.from('\r\n'))?'\r\n':'\n')).equals(after),'REFINE_ONLY_129_ROWS');
  const rows=edits.map(({mobId,mobAegis,itemId,itemAegis,originalRate,position,slot,index,srcStart})=>
    ({mobId,mobAegis,itemId,itemAegis,originalRate,position,slot,index,sourceLine:srcStart}));
  need(audit.result==='PASS'&&audit.changedRows===129&&eq(audit.counts,REFINE_COUNTS)&&eq(audit.rows,rows)&&
    audit.previousMobSha256===hash(before)&&audit.candidateMobSha256===hash(after)&&
    audit.allOtherCandidateBytesUnchanged===true&&audit.allInputDataHashesMatchPreviousManifest===true&&
    audit.tests?.pass===22&&audit.tests.fail===0&&audit.nativeCodeChanged===false&&audit.productionTouched===false,'REFINE_AUDIT');
  return true;
}
export function assertRefineArtifactSet(b,artifacts,configs){
  need(b.schema_version==='native-build-v1'&&b.native_git_sha===REFINE_DATA_PINS.native&&
    b.native_build?.profile===HUNT_PROFILE&&b.tests_result==='PASS','REFINE_BASELINE');
  const names=['char-server.exe','login-server.exe','map-server.exe'];
  need(eq(b.artifacts.map(r=>r.path),names)&&eq(artifacts.map(r=>r.path),names)&&artifacts.every((r,n)=>
    r.sha256.toLowerCase()===b.artifacts[n].sha256.toLowerCase()&&r.size===b.artifacts[n].size),'REFINE_BINARY_CHANGED');
  need(eq(b.config_artifacts.map(r=>r.source_path),SCOPED_CONFIG)&&eq(configs.map(r=>r.source_path),SCOPED_CONFIG)&&
    configs.every((r,n)=>r.size===b.config_artifacts[n].size&&r.sha256.toLowerCase()===b.config_artifacts[n].sha256.toLowerCase()),'REFINE_CONFIG_CHANGED');
  return true;
}
function importRefineDataBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  const c=i.contract,p=scopedProfile(c),roots=i.roots;
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&
    p.source_sha===requested&&i.converter_sha===p.converter_sha,'REFINE_OWNER_SOURCE');
  need(eq(Object.keys(roots).sort(),['converter','metadata','native','output']),'REFINE_ROOTS');
  for(const root of Object.values(roots))safe(root);
  need(git(roots.native,'rev-parse','HEAD')===requested&&!git(roots.native,'status','--porcelain')&&
    git(roots.native,'remote','get-url','origin')===c.native.repository,'REFINE_NATIVE_SOURCE');
  need(git(roots.converter,'rev-parse','HEAD')===p.converter_sha&&!git(roots.converter,'status','--porcelain')&&
    git(roots.converter,'remote','get-url','origin')===c.web.repository,'REFINE_CONVERTER_SOURCE');
  need(eq(Object.keys(i.evidence).sort(),[...REFINE_EVIDENCE].sort()),'REFINE_EVIDENCE_SET');
  const files=Object.fromEntries(REFINE_EVIDENCE.map(k=>{
    need(i.evidence[k]?.sha256.toLowerCase()===p.evidence[k],'REFINE_EVIDENCE_PIN');return [k,ref(i.evidence[k])];
  }));
  const b=json(files.baseline),m=json(files.manifest),old=json(files.previous_manifest),audit=json(files.audit);
  need(b.canonical_repository===c.native.repository&&b.native_git_sha===requested&&
    path.resolve(b.source_root)===path.resolve(roots.native),'REFINE_BASELINE_SOURCE');
  const observe=r=>{const f=safe(r.source_file);return {...r,sha256:sha(f),size:fs.statSync(f).size};};
  const artifacts=b.artifacts.map(observe),configs=b.config_artifacts.map(observe);
  assertRefineArtifactSet(b,artifacts,configs);
  for(const r of configs.filter(r=>r.source_path!==DROP_DATA)){
    const f=sourceFile(roots.native,r.source_path),oid=git(roots.native,'rev-parse',requested+':'+r.source_path);
    // Keep accepted payload bytes; Git-normalized identity handles LF/CRLF
    // differences between the HUNT checkout and its retained config artifact.
    need(oid===r.source_blob_oid&&git(roots.native,'hash-object','--path='+r.source_path,f)===oid&&
      git(roots.native,'hash-object','--path='+r.source_path,r.source_file)===oid,'REFINE_CONFIG_SOURCE');
  }
  need(m.schema==='ci824-mob-zeny-drop-manifest'&&m.format==='inline'&&m.source.renewal===true&&
    eq(m.source.files.map(r=>[r.rel,r.sha256]),old.source.files.map(r=>[r.rel,r.sha256]))&&
    sha(sourceFile(roots.native,'src/config/renewal.hpp'))===m.source.renewalConfigSha256,'REFINE_DATA_MANIFEST');
  for(const r of m.source.files)need(sha(sourceFile(roots.native,r.rel))===r.sha256,'REFINE_DATA_INPUT');
  for(const [name,h] of Object.entries(m.tool)){
    const rel='scripts/mob-zeny-drop/'+name,f=sourceFile(roots.converter,rel);
    need(sha(f)===h&&git(roots.converter,'hash-object','--path='+rel,f)===git(roots.converter,'rev-parse',p.converter_sha+':'+rel),'REFINE_CONVERTER_BYTES');
  }
  const rules='scripts/mob-zeny-drop/rules.v1.json',rf=sourceFile(roots.converter,rules);
  need(sha(rf)===m.rules.sha256&&git(roots.converter,'hash-object','--path='+rules,rf)===git(roots.converter,'rev-parse',p.converter_sha+':'+rules),'REFINE_RULES');
  const outputs=m.outputs.filter(r=>r.rel.startsWith('rathena/')),out=outputs[0];
  need(outputs.length===1&&out.rel==='rathena/'+DROP_DATA&&out.sha256===REFINE_DATA_PINS.after&&m.zenyEntryCount===7636,'REFINE_OUTPUT_SET');
  const file=sourceFile(roots.output,out.rel),before=configs.at(-1);
  need(before.sha256===REFINE_DATA_PINS.before&&sha(file)===out.sha256&&fs.statSync(file).size===out.bytes,'REFINE_DATA_BYTES');
  verifyRefineDropRestoration(fs.readFileSync(before.source_file),fs.readFileSync(file),old,audit);
  configs[configs.length-1]={source_path:DROP_DATA,source_file:file,source_git_sha:requested,sha256:out.sha256,size:out.bytes,
    derived:{converter_sha:p.converter_sha,manifest_sha256:p.evidence.manifest,input_sha256:m.source.files.find(r=>r.rel===DROP_DATA).sha256,
      restoration_audit_sha256:p.evidence.audit,previous_manifest_sha256:p.evidence.previous_manifest}};
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:sha(new URL(import.meta.url)),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:p,source_root:roots.native,build_configuration:b.build_configuration,source_tree_state:'CLEAN',
    binary_path:artifacts[2].source_file,binary_sha256:artifacts[2].sha256,artifacts,config_artifacts:configs,
    accepted_baseline_artifacts:[...b.artifacts.map(({path,sha256})=>({path,sha256})),...b.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    derived_source:{root:roots.converter,authority:{repository:c.web.repository,release_ref:p.converter_ref,accepted_source_sha:p.converter_sha}},
    tests_run:[{test_suite:'CONVERTER',result:'PASS',checks:22,receipt:i.evidence.audit},{test_suite:'EXACT_DROP_RESTORATION',result:'PASS',checks:129,receipt:i.evidence.audit}],tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:requested,receipt:i.evidence.baseline,changed_runtime_paths:[],live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:requested,receipt:i.evidence.baseline},metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  scopedCoverage(result);return result;
}
function huntProfile(c){
  const p=c.native_build;
  need(p.schema_version===1&&p.source_sha===c.native?.accepted_source_sha&&p.release_ref===c.native.release_ref&&
    /^[a-f0-9]{40}$/.test(p.baseline_sha||'')&&c.rollover?.predecessor?.release?.native_sha===p.baseline_sha&&c.rollover.native_mode!=='ADOPT'&&
    eq(p.config_paths,SCOPED_CONFIG)&&eq(p.changed_runtime_paths,HUNT_RUNTIME)&&eq(p.changed_config_paths,HUNT_CHANGED_CONFIG)&&
    p.compiled_sha===undefined&&p.converter_sha===undefined,'HUNT_PROFILE');
  need(p.evidence&&eq(Object.keys(p.evidence).sort(),[...HUNT_EVIDENCE].sort())&&HUNT_EVIDENCE.every(k=>
    /^[a-f0-9]{64}$/i.test(p.evidence[k]||'')),'HUNT_EVIDENCE_PROFILE');
  return p;
}
export function scopedProfile(c){
  if(c?.native_build?.profile===REFINE_DATA_PROFILE)return refineDataProfile(c);
  if(c?.native_build?.profile===HUNT_PROFILE)return huntProfile(c);
  const p=c?.native_build;if(p?.profile!==SCOPED_PROFILE)return null;
  need(p.schema_version===1&&p.source_sha===c.native?.accepted_source_sha&&p.release_ref===c.native.release_ref&&
    /^[a-f0-9]{40}$/.test(p.baseline_sha||'')&&/^[a-f0-9]{40}$/.test(p.compiled_sha||'')&&
    c.rollover?.predecessor?.release?.native_sha===p.baseline_sha&&c.rollover.native_mode!=='ADOPT'&&
    eq(p.config_paths,SCOPED_CONFIG)&&eq(p.changed_runtime_paths,DROP_RUNTIME),'PROFILE');
  need(p.evidence&&['baseline','build','manifest','source','boundaries','default','custom','reject','converter'].every(k=>
    /^[a-f0-9]{64}$/i.test(p.evidence[k]||'')),'EVIDENCE_PROFILE');
  need(/^[a-f0-9]{40}$/.test(p.converter_sha||'')&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(p.converter_ref||''),'CONVERTER_AUTHORITY');
  return p;
}
export function scopedCoverage(result){
  if(result.native_build?.profile===REFINE_DATA_PROFILE){
    need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.tests_result==='PASS'&&
      eq(result.tests_run.map(x=>[x.test_suite,x.result,x.checks]),[['CONVERTER','PASS',22],['EXACT_DROP_RESTORATION','PASS',129]])&&
      result.test_applicability?.length===1&&result.test_applicability[0].disposition==='REUSE_ACCEPTED_UNCHANGED_BASELINE'&&
      result.test_applicability[0].source_sha===REFINE_DATA_PINS.native&&eq(result.test_applicability[0].changed_runtime_paths,[])&&
      result.native_rebuilt===false&&result.binaries_copied===false&&result.tests_executed_by_importer===false,'REFINE_TEST_COVERAGE');
    return true;
  }
  if(result.native_build?.profile===HUNT_PROFILE){
    need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.tests_result==='PASS'&&
      eq(result.tests_run.map(x=>x.test_suite),HUNT_SUITES)&&result.tests_run.every(x=>x.result==='PASS'&&x.checks>0)&&
      result.test_applicability?.[0]?.disposition==='REUSE_ACCEPTED_UNCHANGED_BASELINE'&&eq(result.test_applicability[0].changed_runtime_paths,DROP_RUNTIME)&&
      result.test_applicability?.[1]?.disposition==='DIRECT_SOURCE_TESTS'&&eq(result.test_applicability[1].changed_runtime_paths,HUNT_RUNTIME),'HUNT_TEST_COVERAGE');
    return true;
  }
  need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.native_build?.profile===SCOPED_PROFILE&&
    result.tests_result==='PASS'&&eq(result.tests_run.map(x=>x.test_suite),['SOURCE','CPP_BOUNDARIES','LOADER_DEFAULT','LOADER_CUSTOM','LOADER_REJECT','CONVERTER'])&&
    result.tests_run.every(x=>x.result==='PASS'&&x.checks>0)&&result.test_applicability?.[0]?.disposition==='REUSE_ACCEPTED_UNCHANGED_BASELINE','TEST_COVERAGE');return true;
}
export function assertScopedBaseline(build,baseline){
  if(!isScopedProfile(build.native_build?.profile))return true;
  need(baseline?.release.native_sha===build.native_build.baseline_sha,'BASELINE_SOURCE');
  for(const row of build.accepted_baseline_artifacts){
    const previous=baseline.native.find(x=>x.path==='.local/ro-stack/rathena/'+row.path);
    need(previous&&previous.sha256.toLowerCase()===row.sha256.toLowerCase(),'BASELINE_ARTIFACT');
  }
  return true;
}
export function importScopedNativeBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  if(i?.contract?.native_build?.profile===REFINE_DATA_PROFILE)return importRefineDataBuild(i,inputFile,inputHash,{owner,sha:requested,metadata});
  if(i?.contract?.native_build?.profile===HUNT_PROFILE)return importHuntScopedBuild(i,inputFile,inputHash,{owner,sha:requested,metadata});
  const c=i.contract,p=scopedProfile(c);need(p&&i.schema_version==='krm-scoped-native-build-input-v1'&&
    i.owner_task_id===owner&&c.owner===owner&&p.source_sha===requested,'OWNER_SOURCE');
  const roots=i.roots;for(const r of Object.values(roots))safe(r);
  need(git(roots.native,'rev-parse','HEAD')===requested&&!git(roots.native,'status','--porcelain')&&
    git(roots.native,'remote','get-url','origin')===c.native.repository,'NATIVE_SOURCE');
  git(roots.native,'merge-base','--is-ancestor',p.baseline_sha,p.compiled_sha);
  git(roots.native,'merge-base','--is-ancestor',p.compiled_sha,requested);
  const delta=git(roots.native,'diff','--name-only',p.baseline_sha,requested).split(/\r?\n/).filter(Boolean);
  need(DROP_RUNTIME.every(x=>delta.includes(x))&&delta.every(x=>DROP_RUNTIME.includes(x)||x.startsWith('tools/mob-drop-zeny/')),'RUNTIME_DELTA');
  const compiledDelta=git(roots.native,'diff','--name-only',p.compiled_sha,requested).split(/\r?\n/).filter(Boolean);
  need(compiledDelta.every(x=>x.startsWith('tools/mob-drop-zeny/')),'COMPILED_SOURCE_CHANGED');
  const files=Object.fromEntries(Object.entries(i.evidence).map(([k,r])=>{need(r.sha256.toLowerCase()===p.evidence[k]?.toLowerCase(),'EVIDENCE_PIN');return [k,ref(r)];}));
  need(eq(Object.keys(files).sort(),Object.keys(p.evidence).sort()),'EVIDENCE_SET');
  const baseline=json(files.baseline),build=json(files.build),m=json(files.manifest);
  need(baseline.schema_version==='native-build-v1'&&baseline.tests_result==='PASS'&&baseline.native_git_sha===p.baseline_sha&&
    baseline.canonical_repository===c.native.repository,'BASELINE_RECEIPT');
  need(git(roots.baseline,'rev-parse','HEAD')===p.baseline_sha&&!git(roots.baseline,'status','--porcelain'),'BASELINE_CHECKOUT');
  need(build.schema==='g105-scoped-native-build-v1'&&build.buildResult==='PASS'&&build.configuration==='Release x64'&&
    build.compiledSourceSha===p.compiled_sha&&build.checkpointSha===requested&&build.productionTouched===false&&
    path.resolve(build.sourceRoot)===path.resolve(roots.native),'BUILD_OBSERVATION');
  // Each raw result is bound both to this profile and the accepted build receipt.
  for(const key of ['source','boundaries','default','custom','reject','converter'])need(build.tests.some(x=>
    path.resolve(x.path)===path.resolve(files[key])&&x.sha256.toLowerCase()===p.evidence[key].toLowerCase()),'BUILD_TEST_BINDING');
  const text=k=>fs.readFileSync(files[k],'utf8').replace(/^\uFEFF/,'');
  need(/MOB_DROP_ZENY_SOURCE pass=37 fail=0/.test(text('source'))&&/MOB_DROP_ZENY_HARNESS passes=26 failures=0/.test(text('boundaries'))&&
    /tests 20/.test(text('converter'))&&/pass 20/.test(text('converter'))&&/fail 0/.test(text('converter')),'DIRECT_TESTS');
  const results=['default','custom','reject'].map(k=>json(files[k]));
  need(results.every(r=>r.fail===0&&r.failures.length===0)&&results[0].pass===47756&&results[1].pass===47756&&results[2].pass===14&&
    results.slice(0,2).every(r=>r.zenyRows===7765&&r.itemRows===5056),'LOADER_RESULTS');
  need(m.schema==='ci824-mob-zeny-drop-manifest'&&m.format==='inline'&&m.source.native.commit===p.compiled_sha&&
    m.source.renewal===true&&sha(sourceFile(roots.native,'src/config/renewal.hpp'))===m.source.renewalConfigSha256,'DATA_MANIFEST');
  need(i.converter_sha===p.converter_sha&&git(roots.converter,'rev-parse','HEAD')===i.converter_sha&&!git(roots.converter,'status','--porcelain')&&
    git(roots.converter,'remote','get-url','origin')===c.web.repository,'CONVERTER_SOURCE');
  for(const [name,h] of Object.entries(m.tool)){
    const rel='scripts/mob-zeny-drop/'+name,file=sourceFile(roots.converter,rel);
    need(sha(file)===h&&git(roots.converter,'hash-object','--path='+rel,file)===git(roots.converter,'rev-parse',i.converter_sha+':'+rel),'CONVERTER_BYTES');
  }
  need(sha(sourceFile(roots.converter,'scripts/mob-zeny-drop/rules.v1.json'))===m.rules.sha256,'RULES_CHANGED');
  for(const row of m.source.files)need(sha(sourceFile(roots.native,row.rel))===row.sha256,'DATA_INPUT_CHANGED');
  const emitted=m.outputs.find(r=>r.rel==='rathena/'+DROP_DATA);
  need(emitted&&m.outputs.filter(r=>r.rel.startsWith('rathena/')).length===1,'DATA_OUTPUT_SET');
  const dataFile=sourceFile(roots.output,'rathena/'+DROP_DATA);
  need(sha(dataFile)===emitted.sha256&&fs.statSync(dataFile).size===emitted.bytes,'DATA_OUTPUT_CHANGED');
  const artifacts=['char-server.exe','login-server.exe','map-server.exe'].map(name=>{
    const r=artifact(name==='map-server.exe'?roots.native:roots.baseline,name);
    const accepted=name==='map-server.exe'?build.artifacts.find(x=>path.basename(x.path)===name):baseline.artifacts.find(x=>x.path===name);
    need(accepted&&r.sha256===accepted.sha256.toLowerCase()&&r.size===(accepted.bytes??accepted.size),'BINARY_CHANGED');return r;
  });
  for(const a of build.artifacts)ref({path:a.path,sha256:a.sha256});
  const configs=SCOPED_CONFIG.map(name=>{
    if(name===DROP_DATA)return {source_path:name,source_file:dataFile,source_git_sha:requested,sha256:emitted.sha256,size:emitted.bytes,
      derived:{converter_sha:i.converter_sha,manifest_sha256:p.evidence.manifest,input_sha256:m.source.files.find(r=>r.rel===DROP_DATA).sha256}};
    const file=sourceFile(roots.baseline,name),oid=git(roots.native,'rev-parse',requested+':'+name);
    need(git(roots.native,'hash-object','--path='+name,file)===oid&&oid===git(roots.native,'rev-parse',p.baseline_sha+':'+name),'CONFIG_CHANGED');
    need(sha(file)===baseline.config_artifacts.find(r=>r.source_path===name)?.sha256.toLowerCase(),'CONFIG_BASELINE_BYTES');
    return {source_path:name,source_file:file,source_git_sha:requested,source_blob_oid:oid,sha256:sha(file),size:fs.statSync(file).size};
  });
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:sha(new URL(import.meta.url)),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:p,source_root:roots.native,build_configuration:'Release x64',source_tree_state:'CLEAN',binary_path:artifacts[2].source_file,binary_sha256:artifacts[2].sha256,
    artifacts,config_artifacts:configs,accepted_baseline_artifacts:[...baseline.artifacts,...baseline.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    derived_source:{root:roots.converter,authority:{repository:c.web.repository,release_ref:p.converter_ref,accepted_source_sha:p.converter_sha}},
    tests_run:['SOURCE','CPP_BOUNDARIES','LOADER_DEFAULT','LOADER_CUSTOM','LOADER_REJECT','CONVERTER'].map((test_suite,n)=>({test_suite,result:'PASS',checks:[37,26,47756,47756,14,20][n]})),tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:p.baseline_sha,receipt:i.evidence.baseline,changed_runtime_paths:DROP_RUNTIME,live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:p.compiled_sha,receipt:i.evidence.build},metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  scopedCoverage(result);return result;
}

// Imports the HUNT build without rebuilding: the G105 receipt supplies the
// unchanged executables and derived mob data; the HUNT receipt, raw build log
// and raw test outputs are each hash-pinned and bound to the exact source.
function importHuntScopedBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  const c=i.contract,p=scopedProfile(c);
  need(p&&i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&p.source_sha===requested,'HUNT_OWNER_SOURCE');
  const roots=i.roots;need(eq(Object.keys(roots).sort(),['metadata','native']),'HUNT_ROOTS');for(const r of Object.values(roots))safe(r);
  // Tracked source must be exact; pre-existing untracked test outputs are declared, not hidden.
  const untracked=git(roots.native,'status','--porcelain','--untracked-files=normal').split(/\r?\n/).filter(Boolean);
  need(git(roots.native,'rev-parse','HEAD')===requested&&!git(roots.native,'status','--porcelain','--untracked-files=no')&&
    git(roots.native,'remote','get-url','origin')===c.native.repository&&Array.isArray(i.untracked_retained)&&
    eq(untracked.map(x=>x.slice(3)).sort(),[...i.untracked_retained].sort())&&untracked.every(x=>x.startsWith('?? tools/')),'HUNT_NATIVE_SOURCE');
  git(roots.native,'merge-base','--is-ancestor',p.baseline_sha,requested);
  const delta=git(roots.native,'diff','--name-only',p.baseline_sha,requested).split(/\r?\n/).filter(Boolean);
  need([...HUNT_RUNTIME,...HUNT_CHANGED_CONFIG].every(x=>delta.includes(x))&&
    delta.every(x=>HUNT_RUNTIME.includes(x)||HUNT_CHANGED_CONFIG.includes(x)||x.startsWith('tools/')),'HUNT_RUNTIME_DELTA');
  const files=Object.fromEntries(Object.entries(i.evidence).map(([k,r])=>{need(r.sha256.toLowerCase()===p.evidence[k]?.toLowerCase(),'HUNT_EVIDENCE_PIN');return [k,ref(r)];}));
  need(eq(Object.keys(files).sort(),[...HUNT_EVIDENCE].sort()),'HUNT_EVIDENCE_SET');
  const baseline=json(files.baseline),build=json(files.build);
  need(baseline.schema_version==='native-build-v1'&&baseline.tests_result==='PASS'&&baseline.native_git_sha===p.baseline_sha&&
    baseline.canonical_repository===c.native.repository&&baseline.native_build?.profile===SCOPED_PROFILE,'HUNT_BASELINE_RECEIPT');
  need(build.schema_version==='hunt-settings-v3-native-build-receipt-v1'&&build.result==='PASS'&&build.source?.sha===requested&&
    build.source.parent===p.baseline_sha&&build.source.tree===git(roots.native,'rev-parse',requested+'^{tree}')&&
    build.build?.exit_code===0&&build.build.errors===0&&build.productionTouched===false&&
    path.resolve(build.build.log)===path.resolve(files.build_log),'HUNT_BUILD_OBSERVATION');
  const log=fs.readFileSync(files.build_log,'utf8');
  need(/map-server\.vcxproj -> /.test(log)&&!/: error /.test(log),'HUNT_BUILD_LOG');
  const tests=HUNT_SUITES.map((suite,n)=>{
    const key=['hunt_safety','contract','farm_engagement','supply_alignment'][n],e=json(files[key]);
    need(e.schema_version==='hunt-native-test-evidence-v1'&&e.suite===suite&&e.source_sha===requested&&e.tracked_clean===true&&
      path.resolve(e.source_root)===path.resolve(roots.native)&&e.exit_code===0&&e.production_touched===false&&
      e.script_blob===git(roots.native,'rev-parse',requested+':'+e.script),'HUNT_TEST_IDENTITY');
    const out=fs.readFileSync(safe(e.stdout_path));need(hash(out)===e.stdout_sha256,'HUNT_TEST_OUTPUT_CHANGED');
    const text=out.toString('utf8'),[done,count]=HUNT_TESTS[key],m=text.match(done);need(m,'HUNT_TEST_RESULT');
    const checks=count?(text.match(count)||[]).length:Number(m[1]);need(checks>0,'HUNT_TEST_CHECKS');
    return {test_suite:suite,result:'PASS',checks,receipt:i.evidence[key]};
  });
  const map=artifact(roots.native,'map-server.exe'),accepted=build.binaries?.['map-server.exe'];
  need(accepted&&map.sha256===accepted.sha256.toLowerCase()&&map.size===accepted.bytes,'HUNT_BINARY_CHANGED');
  const reused=['char-server.exe','login-server.exe'].map(name=>{
    const row=baseline.artifacts.find(x=>x.path===name);need(row,'HUNT_BASELINE_BINARY');
    const r={path:name,source_file:safe(row.source_file),sha256:sha(row.source_file),size:fs.statSync(row.source_file).size};
    need(r.sha256===row.sha256.toLowerCase()&&r.size===row.size,'HUNT_BASELINE_BINARY_CHANGED');return r;
  });
  const artifacts=[...reused,map];
  const configs=SCOPED_CONFIG.map(name=>{
    const prior=baseline.config_artifacts.find(r=>r.source_path===name);need(prior,'HUNT_BASELINE_CONFIG');
    if(name===DROP_DATA){need(sha(safe(prior.source_file))===prior.sha256.toLowerCase(),'HUNT_DERIVED_DATA_CHANGED');return {...prior,source_git_sha:requested};}
    const oid=git(roots.native,'rev-parse',requested+':'+name);
    if(HUNT_CHANGED_CONFIG.includes(name)){
      const file=sourceFile(roots.native,name);need(git(roots.native,'hash-object','--path='+name,file)===oid,'HUNT_CONFIG_SOURCE');
      return {source_path:name,source_file:file,source_git_sha:requested,source_blob_oid:oid,sha256:sha(file),size:fs.statSync(file).size};
    }
    need(oid===git(roots.native,'rev-parse',p.baseline_sha+':'+name)&&oid===prior.source_blob_oid&&
      sha(safe(prior.source_file))===prior.sha256.toLowerCase(),'HUNT_CONFIG_CHANGED');
    return {...prior,source_git_sha:requested};
  });
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:sha(new URL(import.meta.url)),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:p,source_root:roots.native,build_configuration:'Release x64',source_tree_state:'TRACKED_CLEAN_DECLARED_UNTRACKED',
    untracked_retained:[...i.untracked_retained],binary_path:map.source_file,binary_sha256:map.sha256,
    artifacts,config_artifacts:configs,accepted_baseline_artifacts:[...baseline.artifacts.map(({path,sha256})=>({path,sha256})),
      ...baseline.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_run:tests,tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:p.baseline_sha,receipt:i.evidence.baseline,changed_runtime_paths:DROP_RUNTIME,live_acceptance:'NOT_RUN'},
      {disposition:'DIRECT_SOURCE_TESTS',source_sha:requested,changed_runtime_paths:HUNT_RUNTIME,live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:requested,receipt:i.evidence.build},metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  scopedCoverage(result);return result;
}
