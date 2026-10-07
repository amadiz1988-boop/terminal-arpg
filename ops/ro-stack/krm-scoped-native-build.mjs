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
export function scopedProfile(c){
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
  need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.native_build?.profile===SCOPED_PROFILE&&
    result.tests_result==='PASS'&&eq(result.tests_run.map(x=>x.test_suite),['SOURCE','CPP_BOUNDARIES','LOADER_DEFAULT','LOADER_CUSTOM','LOADER_REJECT','CONVERTER'])&&
    result.tests_run.every(x=>x.result==='PASS'&&x.checks>0)&&result.test_applicability?.[0]?.disposition==='REUSE_ACCEPTED_UNCHANGED_BASELINE','TEST_COVERAGE');return true;
}
export function assertScopedBaseline(build,baseline){
  if(build.native_build?.profile!==SCOPED_PROFILE)return true;
  need(baseline?.release.native_sha===build.native_build.baseline_sha,'BASELINE_SOURCE');
  for(const row of build.accepted_baseline_artifacts){
    const previous=baseline.native.find(x=>x.path==='.local/ro-stack/rathena/'+row.path);
    need(previous&&previous.sha256.toLowerCase()===row.sha256.toLowerCase(),'BASELINE_ARTIFACT');
  }
  return true;
}
export function importScopedNativeBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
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
