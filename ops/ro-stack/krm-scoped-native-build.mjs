import {assertDeployablePath} from './local-ingest-policy.mjs';
// Bounded integration of a current-baseline mob-drop change. This is a build
// receipt consumer; source publication, lease and live admission stay external.
import {AUCTION_PROFILE,auctionProfile,auctionCoverage,importAuctionBuild} from './krm-auction-build.mjs';import {G138_PROFILE,g138Profile,g138Coverage,importG138Build} from './krm-g138-build.mjs';
import {RECOVERY_PROFILE,recoveryProfile,recoveryCoverage,importRecoveryBuild} from './krm-recovery-build.mjs';
import {HP60_PROFILE,hp60Profile,hp60Coverage,importHp60Build} from './krm-hp60-build.mjs';
import { expandNativeSource } from '../../scripts/lib/pa-source.mjs';
import { nativeFunctionSource } from '../../scripts/lib/pa-source.mjs';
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
export const HUNT_B1_PROFILE='HUNT_B1_SCOPED_BUILD_V1';
export const FUNDS_RESUME_PROFILE='HUNT_FUNDS_RESUME_BUILD_V1';
export const FUNDS_RESUME_PINS=Object.freeze({source:'dc91bb9d30e5dd51eeaeee0e1667c46eea24f69b',parent:'dc686f38f4b4b323d65572e6035f49f1a9989e4b',test_source:'db759391da49995e32a55771b73fc9b91ce0dda0',package:'1691dc818a1a1a9e2a309b803e2c4e18b043b48c23d1d2476a9e337bfaf9fb08',baseline:'ebb6d2ceac1d2b4cbc8e9d722a9d12aa58dbf0b9976190eb332bc1e3929ae254'});
const FUNDS_PATHS=['src/map/persistent_agent.cpp','tools/pa-hunt-safety/test-funds-standby-travel.py'];
export const FARM_RESTORE_PROFILE='HUNT_FARM_RESTORE_BUILD_V1';
export const FARM_RESTORE_PINS=Object.freeze({baseline_source:'813a2ca6dc7447b0b3423bc927f0c1f326f89c78',
  parent:'f1c821522cf077cee7e0127b3b2c86a1b94f3e5e',test_source:'89411af1eb0cf8af34e4535cfa0ed9b1a04e8591',
  baseline:'d8b07b96f2b948e0160c039976c74b4e9f11c1d38282ca577602c0a780da0448',
  patch:'0c34418b03c52a35401d814857ca07b1d1e981c8a04dc291ec1718369cd7f55b',
  restore_patch:'f27a5da47ff6ec04b729dfe5129003081708664a8058937283f1d126bffe456f',
  disposition:'3990d967f5847ab347616282e70f2cfec67412d7b89c600e32fb40535816811b',
  intent:'02bb33e2ebed173e38c5484358ee8caf56a11f8130a139bb2c615a6d8fac1630',
  three_fixes:'0893b5a824ba0f392882394e6110556a578995f6c23d682183ae38af1a3e175c'});
export const FARM_RESTORE_RUNTIME=['src/map/persistent_agent.cpp','src/map/persistent_agent_state.cpp','src/map/persistent_agent_state.hpp'];
export const FARM_RESTORE_PATHS=[...FARM_RESTORE_RUNTIME,'tools/pa-hunt-safety/test-explicit-intent.py',
  'tools/pa-hunt-safety/test-restore-disposition.py','tools/pa-hunt-safety/test-storage-route.py','tools/pa-hunt-safety/test-survival-routing.py'];
const FARM_EVIDENCE=['baseline','build','provenance','patch','restore_patch','disposition','intent','three_fixes','guard','capacity_plan'];
const FARM_TESTS=[['RESTORE_DISPOSITION',32],['M1_STOP',25],['EXPLICIT_INTENT',16],['RETAINED_HP_ROUTING',12],['RETAINED_STORAGE_ROUTING',17]];
export const HUNT_B1_PINS=Object.freeze({source:'813a2ca6dc7447b0b3423bc927f0c1f326f89c78',parent:'c17e0af97d5818b06ebc8dfc63c14da68aab7fba',
  intermediate:'1e40b4d4a92576d6e5b77504a124c2645f669341',
  baseline:'3fa411dba68c9ff43fb1adcb5384ca4564b0e32299bb3193a6160c46ab2f0649',
  build:'f3861f90a33f0121cae90423e02e767b27b57d5c9383d635f25850f43fe61953',
  provenance:'2d644789494c7c891f6a14e3aa2d46af84673f3e695b3e7d9e9688f51b1c857a',
  test_provenance:'25750e47a3780b1412381de399fb50e3a12e9e9545660967e602d7889ca9948b',
  patch:'3515b3a562e2cc6878d68ecad0c269f3e2b7a00953e712b6aa5ddcba3415f66d',
  correction_patch:'f67f442129c1c82bb93845ce2f5963ca4605fba4cc9e848d4e7207c2e3cc3e61',
  correction_provenance:'7fdb00cedaf430235b45856a26e32db5cf76f7f525d144d03afcc4168f397478',
  test_result:'d122dfa7c88eb659d976070c74d79338454f5810b2fe0f2048c517b54b48be31',
  test_log:'9b475fa44cf80b3305d56f9d2b0701f7f555692d63f038aad6cf94fd74557d63'});
const B1_EVIDENCE=['baseline','build','provenance','test_provenance','patch','correction_patch','correction_provenance','test_result','test_log'];
const B1_PATHS=['src/map/persistent_agent.cpp','src/map/persistent_agent_hunt_safety.hpp',
  'tools/pa-hunt-safety/test-total-oracle.py','tools/pa-hunt-safety/test_hunt_safety.cpp'];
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
export const SCOPED_PROFILES=[HP60_PROFILE,RECOVERY_PROFILE,G138_PROFILE,AUCTION_PROFILE,SCOPED_PROFILE,HUNT_PROFILE,HUNT_B1_PROFILE,REFINE_DATA_PROFILE,FARM_RESTORE_PROFILE,FUNDS_RESUME_PROFILE];
export const isScopedProfile=name=>SCOPED_PROFILES.includes(name);
const need=(v,c)=>{if(!v)throw Error('KRM_SCOPED_'+c);};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=b=>createHash('sha256').update(b).digest('hex');
const sha=p=>hash(fs.readFileSync(p));
const json=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*2**20}).trim();
const safe=p=>{assertDeployablePath(p);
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
function farmRestoreProfile(c){
  const p=c.native_build;
  need(p.schema_version===1&&/^[a-f0-9]{40}$/.test(p.source_sha||'')&&
    p.source_sha!==FARM_RESTORE_PINS.parent&&p.source_sha!==FARM_RESTORE_PINS.baseline_source&&
    p.baseline_sha===FARM_RESTORE_PINS.baseline_source&&p.parent_sha===FARM_RESTORE_PINS.parent&&
    p.test_source_sha===FARM_RESTORE_PINS.test_source&&p.source_sha===c.native?.accepted_source_sha&&
    p.release_ref===c.native.release_ref&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(p.release_ref)&&
    c.rollover?.native_mode==='APPLY'&&c.rollover.predecessor?.release?.native_sha===p.baseline_sha&&
    eq(p.config_paths,SCOPED_CONFIG)&&eq(p.changed_runtime_paths,FARM_RESTORE_RUNTIME)&&
    eq(p.changed_config_paths,[])&&p.compiled_sha===undefined&&p.converter_sha===undefined,'FARM_PROFILE');
  need(p.evidence&&eq(Object.keys(p.evidence).sort(),[...FARM_EVIDENCE].sort())&&
    FARM_EVIDENCE.every(k=>/^[a-f0-9]{64}$/i.test(p.evidence[k]||''))&&
    Object.entries(FARM_RESTORE_PINS).filter(([k])=>FARM_EVIDENCE.includes(k)).every(([k,v])=>p.evidence[k].toLowerCase()===v),'FARM_EVIDENCE_PROFILE');
  return p;
}
// Rebasing these accepted text patches changes only blob IDs and line offsets.
// Preserve hunk counts, context, changed bytes and whitespace (patch-id alone
// would ignore whitespace changes inside C++ string literals).
export function farmRestorePatchText(bytes){return bytes.toString('utf8').replace(/\r\n/g,'\n')
  .replace(/^index [^\n]+\n/gm,'').replace(/@@ -\d+(,\d+)? \+\d+(,\d+)? @@/g,'@@ -N$1 +N$2 @@');}
export function verifyFarmRestoreTestSources(current,tested,parent){
  const body=(s,name)=>{let definition;try{definition=nativeFunctionSource(s,name);}catch(cause){throw Error('KRM_SCOPED_FARM_TEST_REGION: '+name,{cause});}
    const a=s.indexOf(definition),b=s.indexOf('\n}\n',a);need(a>=0&&b>a,'FARM_TEST_REGION');return s.slice(a,b+3);};
  for(const name of ['bool farm_restore_reserved_input(','void process_prepare_farm_switch(',
    'void process_configure_supply_policy(','static TIMER_FUNC(persistent_agent_navigation_tick)',
    'void m1_switch_finish_services(','bool m1_switch_set_stage(','bool m1_settle_cancelled_farm(',
    'void process_stop_farm(','void clear_recovery_block('])need(body(current,name)===body(tested,name),'FARM_TEST_FUNCTION_CHANGED');
  const segment=(s,start,end)=>{const a=s.indexOf(start),b=s.indexOf(end,a);need(a>=0&&b>a,'FARM_TEST_REGION');return s.slice(a,b);};
  for(const [a,b] of [['\t// A safety disposition survives process restart','\tif (runtime.record.agent_mode == "PERSISTENT_IDLE" &&'],
    ['\t\tif (runtime.hunt_death_guard_tripped) {','\n\t\t}']])need(segment(current,a,b)===segment(tested,a,b),'FARM_TEST_LOAD_GUARD_CHANGED');
  for(const name of ['bool handle_survival(','bool m1_storage_candidate(','const char* m1_switch_store_items('])
    need(body(current,name)===body(parent,name),'FARM_RETAINED_FUNCTION_CHANGED');
  return true;
}
export function scopedProfile(c){
  if(c?.native_build?.profile===HP60_PROFILE)return hp60Profile(c);
  if(c?.native_build?.profile===RECOVERY_PROFILE)return recoveryProfile(c);
  if(c?.native_build?.profile===AUCTION_PROFILE)return auctionProfile(c);if(c?.native_build?.profile===G138_PROFILE)return g138Profile(c);
  if(c?.native_build?.profile===FUNDS_RESUME_PROFILE){const p=c.native_build,F=FUNDS_RESUME_PINS;
    need(p.schema_version===1&&p.source_sha===F.source&&p.baseline_sha===F.parent&&p.parent_sha===F.parent&&p.test_source_sha===F.test_source&&
      c.native.accepted_source_sha===F.source&&p.release_ref===c.native.release_ref&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(p.release_ref)&&
      c.rollover?.native_mode==='APPLY'&&c.rollover.predecessor?.release?.native_sha===F.parent&&eq(p.config_paths,SCOPED_CONFIG)&&
      eq(p.changed_runtime_paths,[FUNDS_PATHS[0]])&&eq(p.changed_config_paths,[])&&p.compiled_sha===undefined&&p.converter_sha===undefined&&
      eq(p.evidence,{package:F.package,baseline:F.baseline}),'FUNDS_PROFILE');return p;
  }
  if(c?.native_build?.profile===FARM_RESTORE_PROFILE)return farmRestoreProfile(c);
  if(c?.native_build?.profile===HUNT_B1_PROFILE){const p=c.native_build;
    need(p.schema_version===1&&/^[a-f0-9]{40}$/.test(p.source_sha||'')&&p.source_sha!==p.baseline_sha&&p.source_sha!==HUNT_B1_PINS.intermediate&&p.baseline_sha===HUNT_B1_PINS.parent&&
      /^[a-f0-9]{40}$/.test(p.parent_sha||'')&&p.parent_sha!==p.baseline_sha&&p.parent_sha!==p.source_sha&&
      p.source_sha===c.native.accepted_source_sha&&p.release_ref===c.native.release_ref&&
      c.rollover?.predecessor?.release?.native_sha===p.baseline_sha&&c.rollover.native_mode==='APPLY'&&
      eq(p.config_paths,SCOPED_CONFIG)&&eq(p.changed_runtime_paths,HUNT_RUNTIME)&&eq(p.changed_config_paths,[])&&
      p.compiled_sha===undefined&&p.converter_sha===undefined,'B1_PROFILE');
    need(p.evidence&&eq(Object.keys(p.evidence).sort(),[...B1_EVIDENCE].sort())&&
      B1_EVIDENCE.every(k=>/^[a-f0-9]{64}$/i.test(p.evidence[k]||''))&&
      p.evidence.baseline.toLowerCase()===HUNT_B1_PINS.baseline,'B1_EVIDENCE_PROFILE');return p;
  }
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
  if(result.native_build?.profile===HP60_PROFILE)return hp60Coverage(result);
  if(result.native_build?.profile===RECOVERY_PROFILE)return recoveryCoverage(result);
  if(result.native_build?.profile===AUCTION_PROFILE)return auctionCoverage(result);if(result.native_build?.profile===G138_PROFILE)return g138Coverage(result);
  if(result.native_build?.profile===FUNDS_RESUME_PROFILE){
    need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.tests_result==='PASS'&&
      eq(result.tests_run.map(r=>[r.test_suite,r.checks,r.result,r.source_sha]),[['FUNDS_STANDBY_TRAVEL',23,'PASS',FUNDS_RESUME_PINS.source]])&&
      result.test_applicability?.[1]?.disposition==='DIRECT_ACTUAL_HANDLER_WITH_DOUBLES'&&
      result.native_rebuilt===false&&result.binaries_copied===false&&result.tests_executed_by_importer===false,'FUNDS_COVERAGE');return true;
  }
  if(result.native_build?.profile===FARM_RESTORE_PROFILE){
    need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.tests_result==='PASS'&&
      eq(result.tests_run.map(r=>[r.test_suite,r.checks]),FARM_TESTS)&&result.tests_run.every(r=>r.result==='PASS')&&
      result.tests_run.slice(0,3).every(r=>r.source_sha===FARM_RESTORE_PINS.test_source)&&
      result.tests_run.slice(3).every(r=>r.source_sha===FARM_RESTORE_PINS.parent)&&
      result.test_applicability?.[1]?.disposition==='ADOPT_EXACT_PATCH_COMPONENT_TESTS'&&
      eq(result.test_applicability[1].changed_runtime_paths,FARM_RESTORE_RUNTIME)&&
      result.native_rebuilt===false&&result.binaries_copied===false&&result.tests_executed_by_importer===false,'FARM_TEST_COVERAGE');return true;
  }
  if(result.native_build?.profile===HUNT_B1_PROFILE){
    need(result.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1'&&result.tests_result==='PASS'&&
      eq(result.tests_run.map(x=>[x.test_suite,x.result,x.checks]),[['HP_ITEM_EFFECT_SOURCE','PASS',8],['B1_TOTAL_ORACLE_SELECTOR','PASS',40]])&&
      /^[a-f0-9]{40}$/.test(result.tests_run[0].source_sha||'')&&
      result.tests_run.every(x=>x.source_sha===result.tests_run[0].source_sha)&&
      result.test_applicability?.[0]?.disposition==='REUSE_ACCEPTED_UNCHANGED_BASELINE'&&
      result.test_applicability?.[1]?.disposition==='ADOPT_EXACT_PATCH_COMPONENT_TESTS'&&
      result.test_applicability[1].test_source_sha===result.tests_run[0].source_sha&&
      result.native_rebuilt===false&&result.binaries_copied===false&&result.tests_executed_by_importer===false,'B1_TEST_COVERAGE');return true;
  }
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
export function assertScopedBaseline(build,baseline,contract=null){
  if(!isScopedProfile(build.native_build?.profile))return true;
  if(contract?.rollover?.native_mode==='ADOPT'){
    const p=g138Profile(contract),rows=[...build.artifacts.map(r=>({path:r.path,sha256:r.sha256})),
      ...build.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))];
    need(eq(build.native_build,p)&&baseline?.release.native_sha===p.source_sha,'ADOPT_BASELINE_SOURCE');
    need(rows.length===baseline.native.length&&new Set(rows.map(r=>r.path)).size===rows.length&&rows.every(r=>
      baseline.native.some(x=>x.path==='.local/ro-stack/rathena/'+r.path&&x.sha256.toLowerCase()===r.sha256.toLowerCase())),
      'ADOPT_BASELINE_ARTIFACT');return true;
  }
  need(baseline?.release.native_sha===build.native_build.baseline_sha,'BASELINE_SOURCE');
  for(const row of build.accepted_baseline_artifacts){
    const previous=baseline.native.find(x=>x.path==='.local/ro-stack/rathena/'+row.path);
    need(previous&&previous.sha256.toLowerCase()===row.sha256.toLowerCase(),'BASELINE_ARTIFACT');
  }
  return true;
}
export function importScopedNativeBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  if(i?.contract?.native_build?.profile===HP60_PROFILE)return importHp60Build(i,inputFile,inputHash,{owner,sha:requested,metadata});
  if(i?.contract?.native_build?.profile===RECOVERY_PROFILE)return importRecoveryBuild(i,inputFile,inputHash,{owner,sha:requested,metadata});
  if(i?.contract?.native_build?.profile===AUCTION_PROFILE)return importAuctionBuild(i,inputFile,inputHash,{owner,sha:requested,metadata});if(i?.contract?.native_build?.profile===G138_PROFILE)return importG138Build(i,inputFile,inputHash,{owner,sha:requested,metadata});
  if(i?.contract?.native_build?.profile===FUNDS_RESUME_PROFILE)return importFundsResumeBuild(i,inputFile,inputHash,{owner,sha:requested,metadata});
  if(i?.contract?.native_build?.profile===FARM_RESTORE_PROFILE)return importFarmRestoreBuild(i,inputFile,inputHash,{owner,sha:requested,metadata});
  if(i?.contract?.native_build?.profile===HUNT_B1_PROFILE)return importHuntB1Build(i,inputFile,inputHash,{owner,sha:requested,metadata});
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
function importFarmRestoreBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  const c=i.contract,p=scopedProfile(c),roots=i.roots;
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&
    p.source_sha===requested&&eq(Object.keys(roots).sort(),['metadata','native','test_source']),'FARM_OWNER_ROOTS');
  Object.values(roots).forEach(safe);
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^')===p.parent_sha&&
    git(roots.native,'rev-parse',p.parent_sha+'^')===p.baseline_sha&&!git(roots.native,'status','--porcelain')&&
    git(roots.native,'remote','get-url','origin')===c.native.repository&&
    git(roots.test_source,'remote','get-url','origin')===c.native.repository,'FARM_SOURCE');
  need(eq(git(roots.native,'diff','--name-only',p.baseline_sha,requested).split(/\r?\n/),FARM_RESTORE_PATHS),'FARM_DELTA');
  need(eq(Object.keys(i.evidence).sort(),[...FARM_EVIDENCE].sort()),'FARM_EVIDENCE_SET');
  const files=Object.fromEntries(FARM_EVIDENCE.map(k=>{
    need(i.evidence[k]?.sha256.toLowerCase()===p.evidence[k].toLowerCase(),'FARM_EVIDENCE_PIN');return [k,ref(i.evidence[k])];
  }));
  const baseline=json(files.baseline),build=json(files.build),provenance=json(files.provenance),
    disposition=json(files.disposition),intent=json(files.intent),prior=json(files.three_fixes),guard=json(files.guard),plan=json(files.capacity_plan);
  need(baseline.native_git_sha===p.baseline_sha&&baseline.schema_version==='native-build-v1'&&baseline.owner_task_id===owner&&
    baseline.native_build.profile===HUNT_B1_PROFILE&&baseline.tests_result==='PASS'&&
    baseline.canonical_repository===c.native.repository,'FARM_BASELINE');
  need(provenance.schema==='hunt-farm-restore-build-provenance-v1'&&provenance.source===requested&&
    provenance.parent===p.parent_sha&&provenance.baseline===p.baseline_sha&&provenance.sourceClean===true&&
    provenance.productionTouched===false&&path.resolve(provenance.sourceRoot)===path.resolve(roots.native)&&
    provenance.sourceTree===git(roots.native,'rev-parse',requested+'^{tree}')&&eq(provenance.changedPaths,FARM_RESTORE_PATHS)&&
    path.resolve(ref(provenance.build))===path.resolve(files.build)&&provenance.patchChain?.length===2,'FARM_PROVENANCE');
  const patchId=input=>execFileSync('git',['patch-id','--stable'],{input,encoding:'utf8',windowsHide:true,timeout:30000}).split(/\s/)[0];
  for(const [n,key,from,to] of [[0,'patch',p.baseline_sha,p.parent_sha],[1,'restore_patch',p.parent_sha,requested]]){
    const row=provenance.patchChain[n],accepted=fs.readFileSync(files[key]),actual=execFileSync('git',['diff','--binary',from,to],
      {cwd:roots.native,windowsHide:true,timeout:30000,maxBuffer:4*2**20});
    need(row.from===from&&row.to===to&&path.resolve(ref(row))===path.resolve(files[key])&&
      row.stablePatchId===patchId(accepted)&&farmRestorePatchText(actual)===farmRestorePatchText(accepted),'FARM_PATCH_CHAIN');
  }
  need(eq(provenance.files?.map(r=>r.path),FARM_RESTORE_PATHS),'FARM_SOURCE_INPUT_SET');
  for(const r of provenance.files){const f=sourceFile(roots.native,r.path);
    need(sha(f)===r.sha256.toLowerCase()&&git(roots.native,'hash-object','--path='+r.path,f)===r.blob&&
      git(roots.native,'rev-parse',requested+':'+r.path)===r.blob,'FARM_SOURCE_INPUT_CHANGED');}
  const allowedArgs=['src/map/map-server.vcxproj','/t:Build','/p:Configuration=Release','/p:Platform=x64','/m:1','/nr:false','/v:minimal','/nologo'];
  need(build.source===requested&&build.exitCode===0&&build.error===null&&build.trackedClean===true&&
    build.productionTouched===false&&build.nativeRestart===false&&Array.isArray(build.argv)&&
    build.argv.length===allowedArgs.length+1&&build.argv[0]===allowedArgs[0]&&
    allowedArgs.every(a=>build.argv.filter(x=>x===a).length===1)&&
    build.argv.some(a=>a.startsWith('/p:SolutionDir=')&&path.resolve(a.slice(15))===path.resolve(roots.native)),'FARM_BUILD');
  const log=fs.readFileSync(ref(build.stdout),'utf8');ref(build.stderr);
  need(/map-server\.vcxproj -> /.test(log)&&!/: error /.test(log),'FARM_BUILD_LOG');
  need(plan.schema==='storage-plan-v1'&&plan.operation==='build'&&plan.scope==='NON_PRODUCTION'&&plan.owner===owner&&
    path.resolve(plan.outputRoot)===path.resolve(roots.native)&&guard.result==='PASS'&&eq(guard.errors,[])&&
    guard.projectedBytes>=plan.extraBytes&&plan.extraBytes>0&&
    guard.authority==='CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT','FARM_CAPACITY');
  const normal=b=>b.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const blob=(root,rev,name)=>execFileSync('git',['show',rev+':'+name],{cwd:root,windowsHide:true,timeout:30000,maxBuffer:8*2**20});
  const current=normal(expandNativeSource(blob(roots.native,requested,FARM_RESTORE_RUNTIME[0]).toString('utf8'),roots.native,FARM_RESTORE_RUNTIME[0],requested,true));
  verifyFarmRestoreTestSources(current,normal(expandNativeSource(blob(roots.test_source,p.test_source_sha,FARM_RESTORE_RUNTIME[0]).toString('utf8'),roots.test_source,FARM_RESTORE_RUNTIME[0],p.test_source_sha,true)),
    normal(expandNativeSource(blob(roots.native,p.parent_sha,FARM_RESTORE_RUNTIME[0]).toString('utf8'),roots.native,FARM_RESTORE_RUNTIME[0],p.parent_sha,true)));
  const testInputs=[...FARM_RESTORE_RUNTIME.slice(1),'tools/pa-hunt-safety/test-restore-disposition.py',
    'tools/pa-hunt-safety/test-explicit-intent.py','tools/pa-command-contract/test-m1-stop.cpp',
    'src/map/m1_farm_continuation.hpp','src/map/persistent_agent_execution.hpp','3rdparty/json/include/nlohmann/json.hpp'];
  for(const file of testInputs)need(blob(roots.native,requested,file).equals(blob(roots.test_source,p.test_source_sha,file)),'FARM_TEST_INPUT_CHANGED');
  need(disposition.exitCode===0&&disposition.production===false&&disposition.layer==='ACTUAL_DISPOSITION_CAS_LOAD_WITH_SQL_EFFECT_DOUBLES'&&
    disposition.output==='RESTORE_DISPOSITION_PASS=32\n'&&intent.exitCode===0&&intent.runtime===false&&
    intent.layer==='EXTRACTED_ADMISSION_SETTLEMENT_FINISH_AND_STOP_WITH_SQL_DOUBLES'&&
    intent.output==='M1_STOP_BOUNDED_PASS=25\nEXPLICIT_INTENT_PASS=16 inherited=25\n','FARM_TEST_RESULT');
  need(prior.source===p.parent_sha&&prior.parent===p.baseline_sha&&prior.clean===true&&
    prior.acceptedExactPatch.sha256.toLowerCase()===p.evidence.patch.toLowerCase()&&
    prior.sourceTestReuse?.length===3&&prior.sourceTestReuse[0].checks===12&&prior.sourceTestReuse[1].checks===17,'FARM_RETAINED_TEST');
  prior.sourceTestReuse.slice(0,2).forEach(ref);
  const observe=r=>{const f=safe(r.source_file);need(sha(f)===r.sha256.toLowerCase()&&fs.statSync(f).size===r.size,'FARM_RETAINED_BYTES');return {...r};};
  need(eq(baseline.artifacts.map(r=>r.path),['char-server.exe','login-server.exe','map-server.exe'])&&
    eq(baseline.config_artifacts.map(r=>r.source_path),SCOPED_CONFIG),'FARM_BASELINE_SET');
  const artifacts=baseline.artifacts.slice(0,2).map(observe),configs=baseline.config_artifacts.map(r=>{
    observe(r);need(git(roots.native,'rev-parse',requested+':'+r.source_path)===git(roots.native,'rev-parse',p.baseline_sha+':'+r.source_path),'FARM_CONFIG_CHANGED');
    return {...r,source_git_sha:requested};
  });
  need(build.artifacts?.length===2,'FARM_ARTIFACT_SET');
  const binary=artifact(roots.native,'map-server.exe'),symbols=artifact(roots.native,'map-server.pdb');
  for(const [n,row] of [binary,symbols].entries()){
    const r=build.artifacts[n];need(path.resolve(ref(r))===path.resolve(row.source_file)&&r.bytes===row.size,'FARM_BINARY_PDB');
  }
  artifacts.push(binary);
  const retained=[...artifacts.slice(0,2).map(r=>({path:r.path,sha256:r.sha256,size:r.size})),
    ...configs.map(r=>({path:r.source_path,sha256:r.sha256,size:r.size}))];
  need(eq(provenance.retained?.map(r=>({path:r.path,sha256:r.sha256.toLowerCase(),size:r.size})),retained),'FARM_RETAINED_PROVENANCE');
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:sha(new URL(import.meta.url)),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:p,source_root:roots.native,build_configuration:'Release x64',source_tree_state:'CLEAN',
    binary_path:binary.source_file,binary_sha256:binary.sha256,artifacts,symbols,config_artifacts:configs,
    accepted_baseline_artifacts:[...baseline.artifacts.map(({path,sha256})=>({path,sha256})),...baseline.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_run:FARM_TESTS.map(([test_suite,checks],n)=>({test_suite,checks,result:'PASS',source_sha:n<3?p.test_source_sha:p.parent_sha,
      receipt:i.evidence[n===0?'disposition':n<3?'intent':'three_fixes']})),tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:p.baseline_sha,receipt:i.evidence.baseline,live_acceptance:'NOT_RUN'},
      {disposition:'ADOPT_EXACT_PATCH_COMPONENT_TESTS',source_sha:requested,test_source_sha:p.test_source_sha,changed_runtime_paths:FARM_RESTORE_RUNTIME,
        patch_chain:provenance.patchChain,test_input_paths:testInputs,limitations:[...disposition.limitations,'Extracted admission/Stop use SQL doubles; no process restart or live gameplay proof.'],live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:requested,receipt:i.evidence.build},metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  scopedCoverage(result);return result;
}
function importHuntB1Build(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  const c=i.contract,p=scopedProfile(c),roots=i.roots;
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&p.source_sha===requested,'B1_OWNER_SOURCE');
  need(eq(Object.keys(roots).sort(),['metadata','native']),'B1_ROOTS');Object.values(roots).forEach(safe);
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^')===p.parent_sha&&
    git(roots.native,'rev-parse',p.parent_sha+'^')===p.baseline_sha&&
    !git(roots.native,'status','--porcelain')&&git(roots.native,'remote','get-url','origin')===c.native.repository,'B1_SOURCE');
  need(eq(git(roots.native,'diff','--name-only',p.baseline_sha,requested).split(/\r?\n/),B1_PATHS),'B1_DELTA');
  need(eq(Object.keys(i.evidence).sort(),[...B1_EVIDENCE].sort()),'B1_EVIDENCE_SET');
  const files=Object.fromEntries(B1_EVIDENCE.map(k=>{need(i.evidence[k].sha256.toLowerCase()===p.evidence[k].toLowerCase(),'B1_EVIDENCE_PIN');return [k,ref(i.evidence[k])];}));
  const baseline=json(files.baseline),build=json(files.build),provenance=json(files.provenance),test=json(files.test_provenance),
    correction=json(files.correction_provenance),tested=json(files.test_result);
  need(baseline.schema_version==='native-build-v1'&&baseline.tests_result==='PASS'&&baseline.native_git_sha===p.baseline_sha&&
    baseline.canonical_repository===c.native.repository&&baseline.native_build.profile===REFINE_DATA_PROFILE,'B1_BASELINE');
  need(build.source===requested&&build.exitCode===0&&build.error===null&&build.trackedClean===true&&
    build.productionTouched===false&&build.nativeRestart===false&&build.argv[0]==='src/map/map-server.vcxproj'&&
    build.argv.includes('/t:Build')&&build.argv.includes('/p:Configuration=Release')&&build.argv.includes('/p:Platform=x64'),'B1_BUILD');
  const log=fs.readFileSync(ref(build.stdout),'utf8');ref(build.stderr);
  need(/map-server\.vcxproj -> /.test(log)&&!/: error /.test(log),'B1_BUILD_LOG');
  need(provenance.schema==='hunt-corrected-b1-build-provenance-v1'&&provenance.source===requested&&provenance.parent===p.parent_sha&&
    provenance.baseline===p.baseline_sha&&path.resolve(provenance.sourceRoot)===path.resolve(roots.native)&&
    eq(provenance.changedPaths,B1_PATHS)&&eq(provenance.build,build)&&provenance.productionTouched===false&&
    provenance.sourceClean===true&&provenance.patchChain?.length===2,'B1_PROVENANCE');
  // Each accepted patch binds one commit; baseline and direct parent are distinct.
  const patchId=input=>execFileSync('git',['patch-id','--stable'],{input,encoding:'utf8',windowsHide:true,timeout:30000}).split(/\s/)[0];
  for(const [n,key,from,to] of [[0,'patch',p.baseline_sha,p.parent_sha],[1,'correction_patch',p.parent_sha,requested]]){
    const row=provenance.patchChain[n],accepted=patchId(fs.readFileSync(files[key]));
    need(row.from===from&&row.to===to&&path.resolve(ref(row))===path.resolve(files[key])&&row.stablePatchId===accepted&&
      patchId(execFileSync('git',['diff','--binary',from,to],{cwd:roots.native,windowsHide:true}))===accepted,'B1_PATCH_CHAIN');
  }
  need(/^[a-f0-9]{40}$/.test(test.source||'')&&
    test.patchSHA256.toLowerCase()===p.evidence.patch.toLowerCase()&&test.productionTouched===false&&test.test?.result==='PASS'&&
    test.test.runtime===false&&eq(test.allChangedPaths,B1_PATHS),'B1_TESTED_PATCH');
  need(/^[a-f0-9]{40}$/.test(correction.source||'')&&correction.parent===test.source&&correction.clean===true&&
    correction.patchSha256.toLowerCase()===p.evidence.correction_patch.toLowerCase()&&correction.productionTouched===false&&
    correction.sourceEffects===8&&correction.extractedChecks===40&&tested.result==='PASS'&&tested.runtime===false&&
    tested.layer==='EXTRACTED_NATIVE_OFFLINE_INVENTORY_DOUBLES'&&
    /^HUNT_SAFETY_POLICY_PASS\nB1_TOTAL_ORACLE_PASS checks=40;/m.test(tested.output)&&
    fs.readFileSync(files.test_log,'utf8').replace(/\r\n/g,'\n')===tested.output,'B1_CORRECTION_TEST');
  const blob=(rev,name)=>execFileSync('git',['show',rev+':'+name],{cwd:roots.native,windowsHide:true,maxBuffer:8*2**20});
  const normalize=b=>b.toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  const original=normalize(expandNativeSource(blob(correction.source,B1_PATHS[0]).toString('utf8'),roots.native,B1_PATHS[0],correction.source,true)),current=normalize(expandNativeSource(blob(requested,B1_PATHS[0]).toString('utf8'),roots.native,B1_PATHS[0],requested,true));
  const testedFile=sourceFile(test.root,B1_PATHS[0]);
  need(sha(testedFile)===tested.source_sha256&&
    git(roots.native,'hash-object','--path='+B1_PATHS[0],testedFile)===git(roots.native,'rev-parse',correction.source+':'+B1_PATHS[0])&&
    eq(provenance.extractedFunctionsEquivalent,tested.functions)&&tested.functions.length===7,'B1_TEST_SOURCE');
  const extract=(source,start)=>{const begin=source.indexOf(nativeFunctionSource(source,start)),brace=source.indexOf('{',begin);need(begin>=0&&brace>=begin,'B1_FUNCTION');
    let level=1,end=brace+1;for(;level&&end<source.length;end++)level+=(source[end]==='{')-(source[end]==='}');
    need(level===0,'B1_FUNCTION');return source.slice(begin,end)+(start.startsWith('struct ')?';':'');};
  for(const name of tested.functions)need(extract(original,name)===extract(current,name),'B1_TEST_FUNCTION_CHANGED');
  const testPaths=[...B1_PATHS.slice(2),B1_PATHS[1],'src/map/persistent_agent_recovery_policy.hpp','db/re/item_db_usable.yml'];
  need(eq(provenance.testSourceIdentity.map(r=>r.path),testPaths),'B1_TEST_INPUT_SET');
  for(const row of provenance.testSourceIdentity){const bytes=blob(requested,row.path),file=sourceFile(roots.native,row.path);
    need(git(roots.native,'rev-parse',requested+':'+row.path)===row.blob&&sha(file)===row.sha256.toLowerCase()&&
      git(roots.native,'hash-object','--path='+row.path,file)===row.blob&&
      bytes.equals(blob(correction.source,row.path)),'B1_TEST_INPUT_CHANGED');}
  const artifacts=['char-server.exe','login-server.exe'].map(name=>{
    const prior=baseline.artifacts.find(r=>r.path===name);need(prior,'B1_BASELINE_BINARY');
    const file=safe(prior.source_file);need(sha(file)===prior.sha256.toLowerCase()&&fs.statSync(file).size===prior.size,'B1_BASELINE_BINARY_CHANGED');return {...prior};
  });
  const map=artifact(roots.native,'map-server.exe');need(build.artifacts.length===2,'B1_ARTIFACT_SET');
  for(const a of build.artifacts){ref(a);need(fs.statSync(a.path).size===a.bytes,'B1_ARTIFACT_SIZE');}
  need(path.resolve(build.artifacts[0].path)===path.resolve(map.source_file)&&build.artifacts[0].sha256.toLowerCase()===map.sha256&&build.artifacts[0].bytes===map.size&&
    path.basename(build.artifacts[1].path)==='map-server.pdb','B1_MAP_ARTIFACT');artifacts.push(map);
  need(eq(baseline.config_artifacts.map(r=>r.source_path),SCOPED_CONFIG),'B1_CONFIG_SET');
  const configs=baseline.config_artifacts.map(r=>{
    const file=safe(r.source_file);need(sha(file)===r.sha256.toLowerCase()&&fs.statSync(file).size===r.size&&
      git(roots.native,'rev-parse',requested+':'+r.source_path)===git(roots.native,'rev-parse',p.baseline_sha+':'+r.source_path),'B1_CONFIG_CHANGED');
    return {...r,source_git_sha:requested};
  });
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:sha(new URL(import.meta.url)),created_at:metadata?.created_at||new Date().toISOString()};
  need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:p,source_root:roots.native,build_configuration:'Release x64',source_tree_state:'CLEAN',
    binary_path:map.source_file,binary_sha256:map.sha256,artifacts,config_artifacts:configs,
    accepted_baseline_artifacts:[...baseline.artifacts.map(({path,sha256})=>({path,sha256})),...baseline.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_run:[{test_suite:'HP_ITEM_EFFECT_SOURCE',result:'PASS',checks:8,source_sha:correction.source,receipt:i.evidence.correction_provenance},
      {test_suite:'B1_TOTAL_ORACLE_SELECTOR',result:'PASS',checks:40,source_sha:correction.source,receipt:i.evidence.test_result}],tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:p.baseline_sha,receipt:i.evidence.baseline,changed_runtime_paths:[],live_acceptance:'NOT_RUN'},
      {disposition:'ADOPT_EXACT_PATCH_COMPONENT_TESTS',source_sha:requested,test_source_sha:correction.source,patch_chain:provenance.patchChain,
        test_source_identity:provenance.testSourceIdentity,changed_runtime_paths:HUNT_RUNTIME,live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:requested,receipt:i.evidence.build},metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
  scopedCoverage(result);return result;
}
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

// Exact funds-standby correction on the current applied Native generation.
function importFundsResumeBuild(i,inputFile,inputHash,{owner,sha:requested,metadata=null}){
  const c=i.contract,p=scopedProfile(c),roots=i.roots;
  need(i.schema_version==='krm-scoped-native-build-input-v1'&&i.owner_task_id===owner&&c.owner===owner&&p.source_sha===requested&&
    eq(Object.keys(roots).sort(),['metadata','native']),'FUNDS_OWNER_ROOTS');Object.values(roots).forEach(safe);
  need(git(roots.native,'rev-parse','HEAD')===requested&&git(roots.native,'rev-parse',requested+'^')===p.parent_sha&&
    !git(roots.native,'status','--porcelain')&&git(roots.native,'remote','get-url','origin')===c.native.repository&&
    eq(git(roots.native,'diff','--name-only',p.parent_sha,requested).split(/\r?\n/),FUNDS_PATHS),'FUNDS_SOURCE');
  need(eq(Object.keys(i.evidence).sort(),['baseline','package']),'FUNDS_EVIDENCE_SET');
  const files=Object.fromEntries(Object.entries(i.evidence).map(([k,r])=>{need(r.sha256.toLowerCase()===p.evidence[k],'FUNDS_EVIDENCE_PIN');return[k,ref(r)];}));
  const baseline=json(files.baseline),q=json(files.package),build=json(ref(q.build)),test=json(ref(q.testEvidence));
  need(baseline.schema_version==='native-build-v1'&&baseline.native_git_sha===p.parent_sha&&baseline.owner_task_id===owner&&
    baseline.tests_result==='PASS'&&baseline.canonical_repository===c.native.repository,'FUNDS_BASELINE');
  need(q.schema==='hunt-funds-resume-source-build-package-v1'&&q.source===requested&&q.parent===p.parent_sha&&q.baseline===p.parent_sha&&
    q.sourceClean===true&&q.productionTouched===false&&path.resolve(q.sourceRoot)===path.resolve(roots.native)&&
    q.tree===git(roots.native,'rev-parse',requested+'^{tree}')&&eq(q.changedPaths,FUNDS_PATHS)&&eq(q.files.map(r=>r.path),FUNDS_PATHS),'FUNDS_PACKAGE');
  for(const r of q.files){const f=sourceFile(roots.native,r.path);need(sha(f)===r.sha256.toLowerCase()&&
    git(roots.native,'hash-object','--path='+r.path,f)===r.blob&&git(roots.native,'rev-parse',requested+':'+r.path)===r.blob,'FUNDS_SOURCE_BYTES');}
  need(git(roots.native,'rev-parse',requested+':'+FUNDS_PATHS[1])===git(roots.native,'rev-parse',p.test_source_sha+':'+FUNDS_PATHS[1]),'FUNDS_TEST_SOURCE');
  const actual=execFileSync('git',['diff','--binary',p.parent_sha,requested],{cwd:roots.native,windowsHide:true,maxBuffer:4*2**20});
  need(farmRestorePatchText(actual)===farmRestorePatchText(fs.readFileSync(ref(q.acceptedExactPatch))),'FUNDS_PATCH');
  const args=['src/map/map-server.vcxproj','/t:Build','/p:Configuration=Release','/p:Platform=x64','/m:1','/nr:false','/v:minimal','/nologo'];
  need(build.source===requested&&build.exitCode===0&&build.error===null&&build.trackedClean===true&&build.productionTouched===false&&build.nativeRestart===false&&
    build.argv.length===9&&args.every(a=>build.argv.filter(x=>x===a).length===1)&&build.argv.some(a=>a.startsWith('/p:SolutionDir=')&&path.resolve(a.slice(15))===path.resolve(roots.native)),'FUNDS_BUILD');
  const log=fs.readFileSync(ref(build.stdout),'utf8');ref(build.stderr);need(/map-server\.vcxproj -> /.test(log)&&!/: error /.test(log),'FUNDS_BUILD_LOG');
  const guard=json(ref(q.guard)),plan=json(ref(q.guardPlan));need(guard.result==='PASS'&&eq(guard.errors,[])&&guard.projectedBytes>=plan.extraBytes&&
    plan.schema==='storage-plan-v1'&&plan.operation==='build'&&plan.scope==='NON_PRODUCTION'&&plan.owner===owner&&plan.extraBytes>0&&
    path.resolve(plan.outputRoot)===path.resolve(roots.native)&&guard.authority==='CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT','FUNDS_CAPACITY');
  const text=fs.readFileSync(sourceFile(roots.native,FUNDS_PATHS[0]),'utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  need(test.exitCode===0&&test.production===false&&test.layer==='FULL_ACTUAL_TELEPORT_HANDLER_WITH_SQL_AND_EFFECT_DOUBLES'&&
    test.sourceRef===null&&test.sourceHash===hash(text)&&test.output==='FUNDS_STANDBY_TRAVEL_PASS=23\n','FUNDS_TEST');
  need(eq(baseline.artifacts.map(r=>r.path),['char-server.exe','login-server.exe','map-server.exe'])&&eq(baseline.config_artifacts.map(r=>r.source_path),SCOPED_CONFIG),'FUNDS_BASELINE_SET');
  const observe=r=>{const f=safe(r.source_file);need(sha(f)===r.sha256.toLowerCase()&&fs.statSync(f).size===r.size,'FUNDS_RETAINED');return{...r};};
  const artifacts=baseline.artifacts.slice(0,2).map(observe),configs=baseline.config_artifacts.map(r=>{observe(r);
    need(git(roots.native,'rev-parse',requested+':'+r.source_path)===git(roots.native,'rev-parse',p.parent_sha+':'+r.source_path),'FUNDS_CONFIG');return{...r,source_git_sha:requested};});
  const retained=[...artifacts.map(r=>({path:r.path,sha256:r.sha256.toLowerCase(),size:r.size})),...configs.map(r=>({path:r.source_path,sha256:r.sha256.toLowerCase(),size:r.size}))];
  need(eq(q.retained.map(r=>({path:r.path,sha256:r.sha256.toLowerCase(),size:r.size})),retained),'FUNDS_RETAINED_SET');
  const binary=artifact(roots.native,'map-server.exe'),symbols=artifact(roots.native,'map-server.pdb');
  need(q.artifacts.length===2&&eq(q.artifacts,build.artifacts)&&q.predecessorArtifacts.length===2,'FUNDS_ARTIFACT_SET');
  for(const [n,row] of [binary,symbols].entries())need(path.resolve(ref(build.artifacts[n]))===path.resolve(row.source_file)&&build.artifacts[n].bytes===row.size,'FUNDS_BINARY');
  q.predecessorArtifacts.forEach(ref);need(q.predecessorArtifacts[0].sha256.toLowerCase()===baseline.artifacts[2].sha256.toLowerCase(),'FUNDS_OLD_MAP');artifacts.push(binary);
  const producer={root:roots.metadata,git_sha:git(roots.metadata,'rev-parse','HEAD'),module_sha256:sha(new URL(import.meta.url)),created_at:metadata?.created_at||new Date().toISOString()};need(!metadata||eq(metadata,producer),'METADATA_CHANGED');
  const result={schema_version:'native-build-v1',evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:requested,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),native_build:p,
    source_root:roots.native,build_configuration:'Release x64',source_tree_state:'CLEAN',binary_path:binary.source_file,binary_sha256:binary.sha256,artifacts,symbols,config_artifacts:configs,
    accepted_baseline_artifacts:[...baseline.artifacts.map(({path,sha256})=>({path,sha256})),...baseline.config_artifacts.map(r=>({path:r.source_path,sha256:r.sha256}))],
    tests_run:[{test_suite:'FUNDS_STANDBY_TRAVEL',checks:23,result:'PASS',source_sha:requested,receipt:q.testEvidence}],tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:p.parent_sha,receipt:i.evidence.baseline,live_acceptance:'NOT_RUN'},
      {disposition:'DIRECT_ACTUAL_HANDLER_WITH_DOUBLES',source_sha:requested,test_source_sha:p.test_source_sha,changed_runtime_paths:[FUNDS_PATHS[0]],limitations:[test.limits],live_acceptance:'NOT_RUN'}],
    original_build:{source_sha:requested,receipt:q.build},metadata_producer:producer,input_identity:{path:path.resolve(inputFile),sha256:inputHash},
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false,production_touched:false};scopedCoverage(result);return result;
}
