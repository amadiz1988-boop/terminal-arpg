import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {SCOPED_PROFILE,SCOPED_CONFIG,DROP_RUNTIME,scopedProfile,scopedCoverage,assertScopedBaseline} from '../krm-scoped-native-build.mjs';
import {KRM,krmServiceHistorySpec,krmServiceHistoryIndex,krmNativeConfigPaths,krmAdditiveSqlRetention} from '../krm-release-identity.mjs';
import {webColumn,webColumnSpec,WEB_COLUMN_PATH,WEB_COLUMN_HASH} from '../krm-web-column.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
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
