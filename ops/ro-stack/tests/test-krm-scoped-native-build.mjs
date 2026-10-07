import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {SCOPED_PROFILE,SCOPED_CONFIG,DROP_RUNTIME,scopedProfile,scopedCoverage,assertScopedBaseline} from '../krm-scoped-native-build.mjs';
import {KRM,krmServiceHistorySpec,krmServiceHistoryIndex,krmNativeConfigPaths,krmAdditiveSqlRetention} from '../krm-release-identity.mjs';
import {webColumn,webColumnSpec,WEB_COLUMN_PATH,WEB_COLUMN_HASH} from '../krm-web-column.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
import {REFINE_DATA_PROFILE,REFINE_DATA_PINS,HUNT_PROFILE,DROP_DATA,verifyRefineDropRestoration,assertRefineArtifactSet} from '../krm-scoped-native-build.mjs';
const contract=()=>{
 const c=structuredClone(KRM);c.native.accepted_source_sha='a'.repeat(40);c.native.release_ref='refs/heads/candidate';
 c.rollover={predecessor:{release:{native_sha:'b'.repeat(40)}}};
 c.native_build={schema_version:1,profile:SCOPED_PROFILE,source_sha:c.native.accepted_source_sha,release_ref:c.native.release_ref,
 baseline_sha:'b'.repeat(40),compiled_sha:'c'.repeat(40),converter_sha:'d'.repeat(40),converter_ref:'refs/heads/converter',config_paths:SCOPED_CONFIG,changed_runtime_paths:DROP_RUNTIME,
 evidence:Object.fromEntries(['baseline','build','manifest','source','boundaries','default','custom','reject','converter'].map(k=>[k,'e'.repeat(64)]))};
 c.sql=[...c.sql.slice(0,4),{path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()},
 {path:WEB_COLUMN_PATH,source_authority:'WEB',source_sha:c.web.accepted_source_sha,git_blob_sha256:WEB_COLUMN_HASH,schema_contract:webColumnSpec()}];return c;
};
test('replacement Native keeps six exact SQL migrations and data retention',()=>{
 const c=contract();assert.ok(krmServiceHistoryIndex(c));assert.ok(webColumn(c));assert.equal(krmAdditiveSqlRetention(c,5).automatic_drop,false);
 for(const mutate of [x=>x.sql[4].git_blob_sha256='0'.repeat(64),x=>x.sql[4].schema_contract.added_index.columns.pop(),x=>x.sql[5].source_sha='0'.repeat(40),x=>x.sql[5].schema_contract.added_column.default='0',x=>x.sql[5].path='other.sql']){
  const x=structuredClone(c);mutate(x);assert.throws(()=>krmServiceHistoryIndex(x),/CONTRACT_INVALID/);
 }
});

const refineContract=()=>{
 const c=contract();c.native.accepted_source_sha=REFINE_DATA_PINS.native;c.rollover.predecessor.release.native_sha=REFINE_DATA_PINS.native;
 c.native_build={schema_version:1,profile:REFINE_DATA_PROFILE,source_sha:REFINE_DATA_PINS.native,baseline_sha:REFINE_DATA_PINS.native,
  release_ref:c.native.release_ref,converter_sha:REFINE_DATA_PINS.converter,converter_ref:'refs/heads/codex/refine-drop-preservation-20261008',
  config_paths:SCOPED_CONFIG,changed_runtime_paths:[],changed_config_paths:[DROP_DATA],
  evidence:Object.fromEntries(['baseline','manifest','previous_manifest','audit'].map(k=>[k,REFINE_DATA_PINS[k]]))};return c;
};
test('refine data-only profile binds exact source, baseline, evidence and single data scope',()=>{
 const c=refineContract();assert.ok(scopedProfile(c));assert.deepEqual(krmNativeConfigPaths(c),SCOPED_CONFIG);
 for(const mutate of [x=>x.native.accepted_source_sha='a'.repeat(40),x=>x.native_build.baseline_sha='a'.repeat(40),
  x=>x.rollover.native_mode='ADOPT',x=>x.native_build.changed_runtime_paths=['src/map/mob.cpp'],
  x=>x.native_build.changed_config_paths.push('other.yml'),x=>x.native_build.converter_sha='a'.repeat(40),
  x=>x.native_build.evidence.baseline='0'.repeat(64),x=>x.native_build.evidence.manifest='0'.repeat(64),
  x=>x.native_build.evidence.audit='0'.repeat(64),x=>x.native_build.evidence.extra='0'.repeat(64)]){
  const d=structuredClone(c);mutate(d);assert.throws(()=>scopedProfile(d),/REFINE_/);
 }
});
test('refine data-only rejects changed binaries, configs and baseline receipt',()=>{
 const b={schema_version:'native-build-v1',native_git_sha:REFINE_DATA_PINS.native,native_build:{profile:HUNT_PROFILE},tests_result:'PASS',
  artifacts:['char-server.exe','login-server.exe','map-server.exe'].map(path=>({path,sha256:'a'.repeat(64),size:100})),
  config_artifacts:SCOPED_CONFIG.map(source_path=>({source_path,sha256:'b'.repeat(64),size:40}))};
 assert.ok(assertRefineArtifactSet(b,b.artifacts,b.config_artifacts));
 for(const field of ['sha256','size']){
  const a=structuredClone(b.artifacts);a[2][field]=field==='size'?101:'c'.repeat(64);
  assert.throws(()=>assertRefineArtifactSet(b,a,b.config_artifacts),/REFINE_BINARY_CHANGED/);
  const cfg=structuredClone(b.config_artifacts);cfg[0][field]=field==='size'?41:'c'.repeat(64);
  assert.throws(()=>assertRefineArtifactSet(b,b.artifacts,cfg),/REFINE_CONFIG_CHANGED/);
 }
 const changed=structuredClone(b);changed.native_git_sha='c'.repeat(40);
 assert.throws(()=>assertRefineArtifactSet(changed,b.artifacts,b.config_artifacts),/REFINE_BASELINE/);
 assert.throws(()=>assertRefineArtifactSet(b,b.artifacts.slice(1),b.config_artifacts),/REFINE_BINARY_CHANGED/);
});
function restorationFixture(newline){
 const before=['# unchanged card and unrelated Zeny rows'],after=[...before],edits=[];
 for(const [itemId,n] of [[1010,18],[1011,29],[6223,41],[6224,41]])for(let k=0;k<n;k++){
  const key=String(edits.length),rate=100+k,itemAegis='Material_'+itemId;
  const srcLines=['      - Item: '+itemAegis,'        Rate: '+rate],outLines=['      - Zeny: 500','        Rate: '+rate,'        SourceItem: '+itemAegis];
  edits.push({key,file:DROP_DATA,itemId,itemAegis,mobId:2000+edits.length,mobAegis:'MOB_'+key,originalRate:rate,
   position:0,slot:0,index:null,srcStart:after.length+1,outStart:before.length+1,srcLines,outLines});before.push(...outLines);after.push(...srcLines);
 }
 const a=Buffer.from(before.join(newline)+newline),b=Buffer.from(after.join(newline)+newline),h=x=>createHash('sha256').update(x).digest('hex');
 const audit={result:'PASS',changedRows:129,counts:{1010:18,1011:29,6223:41,6224:41},previousMobSha256:h(a),candidateMobSha256:h(b),
  allOtherCandidateBytesUnchanged:true,allInputDataHashesMatchPreviousManifest:true,tests:{pass:22,fail:0},nativeCodeChanged:false,productionTouched:false,
  rows:edits.map(({mobId,mobAegis,itemId,itemAegis,originalRate,position,slot,index,srcStart})=>({mobId,mobAegis,itemId,itemAegis,originalRate,position,slot,index,sourceLine:srcStart}))};
 return {a,b,previous:{edits},audit};
}
test('refine data-only reconstructs original 129 rows with exact LF and CRLF bytes',()=>{
 for(const newline of ['\n','\r\n']){const {a,b,previous,audit}=restorationFixture(newline);assert.ok(verifyRefineDropRestoration(a,b,previous,audit));}
});
test('refine data-only rejects rate changes, unrelated bytes, missing rows and false audit',()=>{
 const {a,b,previous,audit}=restorationFixture('\r\n');
 for(const changed of [Buffer.from(b.toString().replace('Rate: 100','Rate: 101')),Buffer.concat([b,Buffer.from('# extra')])])
  assert.throws(()=>verifyRefineDropRestoration(a,changed,previous,audit),/REFINE_ONLY_129_ROWS/);
 const missing=structuredClone(previous);missing.edits.pop();assert.throws(()=>verifyRefineDropRestoration(a,b,missing,audit),/REFINE_ROW_SET/);
 const wrong=structuredClone(audit);wrong.rows[0].originalRate++;assert.throws(()=>verifyRefineDropRestoration(a,b,previous,wrong),/REFINE_AUDIT/);
});
test('refine data-only coverage cannot claim Native rebuild or reuse failed converter tests',()=>{
 const r={native_build:{profile:REFINE_DATA_PROFILE},evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_result:'PASS',
  tests_run:[{test_suite:'CONVERTER',result:'PASS',checks:22},{test_suite:'EXACT_DROP_RESTORATION',result:'PASS',checks:129}],
  test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:REFINE_DATA_PINS.native,changed_runtime_paths:[]}],
  native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false};assert.ok(scopedCoverage(r));
 for(const mutate of [x=>x.native_rebuilt=true,x=>x.tests_run[0].result='FAIL',x=>x.tests_run[1].checks=128,x=>x.test_applicability[0].changed_runtime_paths=['mob.cpp']]){
  const d=structuredClone(r);mutate(d);assert.throws(()=>scopedCoverage(d),/REFINE_TEST_COVERAGE/);
 }
});
test('refine data-only real accepted inputs import and round-trip without rebuilding',{skip:!process.env.G105_REFINE_IMPORT_INPUT},()=>{
 const file=process.env.G105_REFINE_IMPORT_INPUT,bytes=fs.readFileSync(file),i=JSON.parse(bytes),h=createHash('sha256').update(bytes).digest('hex');
 const b=importExistingNativeBuild(file,h,{owner:i.owner_task_id,sha:i.contract.native.accepted_source_sha});
 assert.deepEqual(inspectExistingNativeBuild(b,i.roots.native,i.contract),b);assert.equal(b.config_artifacts.at(-1).sha256,REFINE_DATA_PINS.after);
 assert.equal(b.native_rebuilt,false);assert.equal(b.tests_executed_by_importer,false);
 const d=structuredClone(b);d.config_artifacts[0].sha256='0'.repeat(64);
 assert.throws(()=>inspectExistingNativeBuild(d,i.roots.native,i.contract),/RECEIPT_CHANGED/);
 assert.throws(()=>importExistingNativeBuild(file,'0'.repeat(64),{owner:i.owner_task_id,sha:REFINE_DATA_PINS.native}));
});
test('derived data is inseparable from exact source profile and baseline',()=>{
 const c=contract();assert.ok(scopedProfile(c));assert.deepEqual(krmNativeConfigPaths(c),SCOPED_CONFIG);
 for(const mutate of [x=>x.rollover.native_mode='ADOPT',x=>x.native_build.config_paths.pop(),x=>x.native_build.baseline_sha='c'.repeat(40),x=>x.native_build.changed_runtime_paths.push('src/map/pc.cpp'),x=>x.native_build.evidence.manifest='invalid',x=>x.native_build.converter_ref='unpublished']){
  const x=structuredClone(c);mutate(x);assert.throws(()=>krmNativeConfigPaths(x),/KRM_SCOPED_/);
 }
 const build={native_build:c.native_build,accepted_baseline_artifacts:[{path:'map-server.exe',sha256:'1'.repeat(64)}]};
 const baseline={release:{native_sha:c.native_build.baseline_sha},native:[{path:'.local/ro-stack/rathena/map-server.exe',sha256:'1'.repeat(64)}]};
 assert.ok(assertScopedBaseline(build,baseline));baseline.native[0].sha256='2'.repeat(64);assert.throws(()=>assertScopedBaseline(build,baseline),/BASELINE_ARTIFACT/);
 assert.throws(()=>assertScopedBaseline(build,null),/BASELINE_SOURCE/);
});
test('coverage describes accepted direct evidence and rejects missing or failed suites',()=>{
 const r={native_build:{profile:SCOPED_PROFILE},evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_result:'PASS',tests_run:['SOURCE','CPP_BOUNDARIES','LOADER_DEFAULT','LOADER_CUSTOM','LOADER_REJECT','CONVERTER'].map(test_suite=>({test_suite,result:'PASS',checks:1})),test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE'}]};
 assert.ok(scopedCoverage(r));for(const mutate of [x=>x.tests_run.pop(),x=>x.tests_run[0].result='FAIL',x=>x.test_applicability=[]]){const x=structuredClone(r);mutate(x);assert.throws(()=>scopedCoverage(x),/TEST_COVERAGE/);}
});
// Optional real-evidence replay: reads existing artifacts, never builds/runs Native or copies a runtime.
test('accepted local artifacts import and round-trip with derived input binding',{skip:!process.env.G105_IMPORT_INPUT},()=>{
 const p=process.env.G105_IMPORT_INPUT,bytes=fs.readFileSync(p),i=JSON.parse(bytes),h=createHash('sha256').update(bytes).digest('hex');
 const b=importExistingNativeBuild(p,h,{owner:i.owner_task_id,sha:i.contract.native.accepted_source_sha});
 assert.deepEqual(inspectExistingNativeBuild(b,i.roots.native,i.contract),b);
 assert.equal(b.native_rebuilt,false);assert.equal(b.tests_executed_by_importer,false);assert.equal(b.config_artifacts.at(-1).source_path,'db/re/mob_db.yml');
 assert.notEqual(b.config_artifacts.at(-1).sha256,b.config_artifacts.at(-1).derived.input_sha256);
 for(const mutate of [x=>x.config_artifacts.at(-1).sha256='0'.repeat(64),x=>x.artifacts[2].source_file=x.artifacts[0].source_file,x=>x.original_build.source_sha='0'.repeat(40)]){
  const x=structuredClone(b);mutate(x);assert.throws(()=>inspectExistingNativeBuild(x,i.roots.native,i.contract),/RECEIPT_CHANGED/);
 }
 assert.throws(()=>importExistingNativeBuild(p,'0'.repeat(64),{owner:i.owner_task_id,sha:i.contract.native.accepted_source_sha}));
});
