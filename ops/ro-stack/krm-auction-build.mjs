// Exact existing be00 build consumer. Publication, SQL and live admission remain external.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
export const AUCTION_PROFILE='AUCTION_BE00_EXISTING_BUILD_V1';
export const AUCTION_PINS=Object.freeze({
  source:'be00fb4adf602ea0c6ba8a8f7e937b89091c6133',parent:'dc91bb9d30e5dd51eeaeee0e1667c46eea24f69b',
  pins:'d5bb375f7a27e9ff9bd8644f0f6ffe4312ce1cb8e5b992771ca58050fcf7b4db',
  baseline:'b67fc105bde78144dc5bd9a02b04fedc8cb831950b031ce953b4a0c6a0c0b4ef',
  source_package:'0bd0b242ed73174e68308a00bdcff730ad44aacf81175a43e8f928af53103083'});
export const AUCTION_RUNTIME=['src/map/g8l_auction_core.hpp','src/map/g8l_auction_sql.hpp','src/map/g8l_auction_state.cpp',
  'src/map/g8l_auction_state.hpp','src/map/map-server-generator.vcxproj','src/map/map-server-generator.vcxproj.filters',
  'src/map/map-server.vcxproj','src/map/map-server.vcxproj.filters','src/map/persistent_agent.cpp',
  'src/map/persistent_agent_service_hub.hpp','src/map/persistent_agent_service_hub_registry.generated.hpp'];
const CONFIG=['conf/persistent_agent_commands.json','conf/card_synthesis_pools.json','conf/world_tree_job_change.json','npc/kafras/functions_kafras.txt','db/re/mob_db.yml'];
const SUITES=[['auctionSource',187],['sql',147],['sqliteReconcile',571],['serviceEntry',97],['psContract',826],['cppContract',161]];
const need=(v,c)=>{if(!v)throw Error('KRM_AUCTION_'+c);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=b=>createHash('sha256').update(b).digest('hex');
const json=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*2**20}).trim();
const safe=p=>{need(typeof p==='string'&&path.isAbsolute(p),'ABSOLUTE_PATH');
  need(!path.resolve(p).toLowerCase().split(path.sep).includes('ghost-island-production'),'NON_PRODUCTION_INPUT');
  need(fs.realpathSync.native(p).toLowerCase()===path.resolve(p).toLowerCase()&&!fs.lstatSync(p).isSymbolicLink(),'INPUT_REPARSE');return p;};
const ref=r=>{need(r&&/^[a-f0-9]{64}$/i.test(r.sha256||''),'REFERENCE');safe(r.path);const b=fs.readFileSync(r.path);
  need(hash(b)===r.sha256.toLowerCase()&&(r.bytes===undefined||b.length===r.bytes),'REFERENCE_CHANGED');return r.path;};
const file=(root,rel)=>{need(typeof rel==='string'&&!path.isAbsolute(rel)&&!rel.includes('\\')&&!rel.split('/').some(p=>!p||p==='.'||p==='..'),'SOURCE_PATH');return safe(path.join(root,rel));};
export function auctionProfile(c){
  const p=c.native_build,F=AUCTION_PINS;
  need(p.schema_version===1&&p.profile===AUCTION_PROFILE&&p.source_sha===F.source&&p.baseline_sha===F.parent&&p.parent_sha===F.parent&&
    c.native?.accepted_source_sha===F.source&&p.release_ref===c.native.release_ref&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(p.release_ref)&&
    c.rollover?.native_mode==='APPLY'&&c.rollover.predecessor?.release?.native_sha===F.parent&&eq(p.config_paths,CONFIG)&&
    eq(p.changed_runtime_paths,AUCTION_RUNTIME)&&eq(p.changed_config_paths,[CONFIG[0]])&&p.compiled_sha===undefined&&p.converter_sha===undefined&&
    eq(p.evidence,{pins:F.pins,baseline:F.baseline,source_package:F.source_package}),'PROFILE');return p;
}
export function auctionCoverage(b){
  need(b.native_build?.profile===AUCTION_PROFILE&&b.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&b.tests_result==='PASS'&&
    eq(b.tests_run.map(r=>[r.test_suite,r.checks]),SUITES)&&b.tests_run.every(r=>r.result==='PASS'&&r.source_sha===AUCTION_PINS.source)&&
    b.test_applicability?.[1]?.disposition==='REUSE_PINNED_BE00_ISOLATED_TESTS'&&b.test_applicability[1].live_acceptance==='NOT_RUN'&&
    b.native_rebuilt===false&&b.binaries_copied===false&&b.tests_executed_by_importer===false&&b.production_touched===false,'COVERAGE');return true;
}
export function importAuctionBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  const c=i.contract,p=auctionProfile(c),roots=i.roots;
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&requested===p.source_sha&&
    eq(Object.keys(roots).sort(),['build','metadata','native']),'OWNER_ROOTS');Object.values(roots).forEach(safe);
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^')===p.parent_sha&&
    !git(roots.native,'status','--porcelain')&&git(roots.native,'remote','get-url','origin')===c.native.repository,'CLEAN_SOURCE');
  need(eq(Object.keys(i.evidence).sort(),Object.keys(p.evidence).sort()),'EVIDENCE_SET');
  const files=Object.fromEntries(Object.entries(i.evidence).map(([k,r])=>{need(r.sha256.toLowerCase()===p.evidence[k],'EVIDENCE_PIN');return[k,ref(r)];}));
  const pins=json(files.pins),b=json(files.baseline),s=json(files.source_package),build=json(ref(pins.build));
  need(pins.nativeSha===requested&&pins.baseline.sha256.toLowerCase()===p.evidence.baseline&&b.schema_version==='native-build-v1'&&
    b.native_git_sha===p.parent_sha&&b.tests_result==='PASS'&&b.canonical_repository===c.native.repository,'BASELINE');
  need(s.source.sha===requested&&s.source.parent===p.parent_sha&&s.source.clean===true&&s.source.files===32&&
    path.resolve(s.source.root)===path.resolve(roots.native)&&s.productionTouched===false,'SOURCE_PACKAGE');
  const patch=execFileSync('git',['-C',roots.native,'diff','--binary',p.parent_sha,requested],{windowsHide:true,maxBuffer:4*2**20});
  need(hash(patch)===s.source.diff.sha256&&hash(fs.readFileSync(ref(s.source.diff)))===hash(patch),'SOURCE_PATCH');
  need(build.schema==='AUCTION_BE00_LOCAL_BUILD_V1'&&build.sourceSha===requested&&build.clean===true&&build.productionTouched===false&&
    build.binaryExecuted===false&&build.results.length===5&&build.results.every(r=>r.exit===0)&&
    eq([...build.results.map(r=>r.project)].sort(),['3rdparty/libconfig/libconfig.vcxproj','3rdparty/rapidyaml/ryml.vcxproj','src/common/common.vcxproj','src/map/map-server-generator.vcxproj','src/map/map-server.vcxproj']),'BUILD');
  // Pin all observed inputs, including SDK headers; no source-equivalence shortcut.
  const inputs=json(ref(pins.inputs));need(inputs.length===3098,'INPUT_SET');inputs.forEach(ref);
  need(hash(fs.readFileSync(safe(build.compiler.path)))===build.compiler.sha256.toLowerCase(),'COMPILER');
  const observe=r=>{ref({path:r.source_file,sha256:r.sha256,bytes:r.size});return {...r};};
  need(eq(b.artifacts.map(r=>r.path),['char-server.exe','login-server.exe','map-server.exe'])&&eq(b.config_artifacts.map(r=>r.source_path),CONFIG),'BASELINE_SET');
  const artifacts=b.artifacts.slice(0,2).map(observe);
  need(!git(roots.native,'diff','--name-only','244e22974690e55cdc531dd5cecb79b56abe8461',requested,'--','src/login','src/char','src/common','src/config','3rdparty'),'RETAINED_SOURCE');
  need(eq(pins.retained.map(r=>[r.name,r.actual.sha256.toLowerCase(),r.actual.bytes]),artifacts.map(r=>[r.path,r.sha256.toLowerCase(),r.size])),'RETAINED_ARTIFACTS');
  const configs=b.config_artifacts.map((r,n)=>{
    if(n===0){const row=pins.config[0],f=ref(row.current),oid=git(roots.native,'rev-parse',requested+':'+r.source_path);
      need(path.resolve(f)===path.resolve(file(roots.native,r.source_path))&&oid===row.blob&&git(roots.native,'hash-object','--path='+r.source_path,f)===oid,'COMMAND_CONFIG');
      return {...r,source_file:f,source_git_sha:requested,source_blob_oid:oid,sha256:row.current.sha256.toLowerCase(),size:row.current.bytes};}
    observe(r);need(git(roots.native,'rev-parse',requested+':'+r.source_path)===git(roots.native,'rev-parse',p.parent_sha+':'+r.source_path),'RETAINED_CONFIG');
    return {...r}; // Preserve exact accepted bytes and original derived-data provenance.
  });
  const output=rel=>{const r=build.artifacts.find(x=>x.path===rel);need(r,'ARTIFACT_SET');const f=file(roots.build,rel);ref({...r,path:f});
    return {path:path.posix.basename(rel),source_file:f,sha256:r.sha256.toLowerCase(),size:r.bytes};};
  const binary=output('bin/map-server.exe'),symbols=output('bin/map-server.pdb');artifacts.push(binary);
  const generator=[output('bin/map-server-generator.exe'),output('bin/map-server-generator.pdb')];
  const tests=SUITES.map(([name,count])=>{const r=s.tests[name];need((r.checks??r.cases)===count&&(r.exitCode===undefined||r.exitCode===0)&&!r.failed,'TEST_RECEIPT');
    if(r.log)ref(r.log);return {test_suite:name,checks:count,result:'PASS',source_sha:requested,receipt:i.evidence.source_package};});
  const extra=pins.extra.map(r=>{const f=ref(r.current);need(path.resolve(f)===path.resolve(file(roots.native,r.path))&&
    git(roots.native,'rev-parse',requested+':'+r.path)===r.blob&&git(roots.native,'hash-object','--path='+r.path,f)===r.blob,'EXTRA_SOURCE');return r;});
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:hash(fs.readFileSync(new URL(import.meta.url))),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),native_build:p,
    source_root:roots.native,build_configuration:'Release x64',source_tree_state:'CLEAN',binary_path:binary.source_file,binary_sha256:binary.sha256,artifacts,symbols,config_artifacts:configs,
    accepted_baseline_artifacts:[...b.artifacts.map(({path,sha256})=>({path,sha256})),...b.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_run:tests,tests_result:'PASS',test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:p.parent_sha,receipt:i.evidence.baseline,live_acceptance:'NOT_RUN'},
      {disposition:'REUSE_PINNED_BE00_ISOLATED_TESTS',source_sha:requested,limitations:'SQLite/world/SQL doubles; optional old harness skipped; MariaDB concurrency and restart not proven',live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:requested,receipt:pins.build,observed_inputs:pins.inputs,compiler:build.compiler,generator,
      retained_login_char:'Accepted 244 artifacts; original compiler options not re-proven'},
    extra_source_proposals:extra,metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  auctionCoverage(result);return result;
}
