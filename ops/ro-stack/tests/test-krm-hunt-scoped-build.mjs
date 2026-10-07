import test from 'node:test';
import assert from 'node:assert/strict';
import {SCOPED_CONFIG,DROP_RUNTIME,HUNT_PROFILE,HUNT_RUNTIME,HUNT_CHANGED_CONFIG,HUNT_SUITES,scopedProfile,scopedCoverage,isScopedProfile,assertScopedBaseline} from '../krm-scoped-native-build.mjs';
import {huntSafetyFlagBytes} from '../krm-rollover-admission.mjs';
import {KRM,krmNativeConfigPaths} from '../krm-release-identity.mjs';
const contract=()=>{
 const c=structuredClone(KRM);c.native.accepted_source_sha='a'.repeat(40);c.native.release_ref='refs/heads/hunt';
 c.rollover={native_mode:'APPLY',predecessor:{release:{native_sha:'b'.repeat(40)}}};
 c.native_build={schema_version:1,profile:HUNT_PROFILE,source_sha:c.native.accepted_source_sha,release_ref:c.native.release_ref,
  baseline_sha:'b'.repeat(40),config_paths:[...SCOPED_CONFIG],changed_runtime_paths:[...HUNT_RUNTIME],changed_config_paths:[...HUNT_CHANGED_CONFIG],
  evidence:Object.fromEntries(['baseline','build','build_log','hunt_safety','contract','farm_engagement','supply_alignment'].map(k=>[k,'e'.repeat(64)]))};
 return c;
};
test('HUNT profile binds exact source, G105 baseline and seven pinned evidence files',()=>{
 const c=contract();assert.ok(isScopedProfile(HUNT_PROFILE));assert.ok(scopedProfile(c));assert.deepEqual(krmNativeConfigPaths(c),SCOPED_CONFIG);
 for(const mutate of [x=>x.rollover.native_mode='ADOPT',x=>x.native_build.baseline_sha='c'.repeat(40),x=>x.native_build.source_sha='d'.repeat(40),
  x=>x.native_build.changed_runtime_paths.push('src/map/pc.cpp'),x=>x.native_build.changed_config_paths.push('db/re/mob_db.yml'),
  x=>x.native_build.config_paths.pop(),x=>x.native_build.compiled_sha='c'.repeat(40),x=>delete x.native_build.evidence.build_log,
  x=>x.native_build.evidence.extra='e'.repeat(64),x=>x.native_build.evidence.contract='invalid']){
  const x=structuredClone(c);mutate(x);assert.throws(()=>scopedProfile(x),/KRM_SCOPED_HUNT_/);
 }
 const build={native_build:c.native_build,accepted_baseline_artifacts:[{path:'char-server.exe',sha256:'1'.repeat(64)}]};
 const baseline={release:{native_sha:'b'.repeat(40)},native:[{path:'.local/ro-stack/rathena/char-server.exe',sha256:'1'.repeat(64)}]};
 assert.ok(assertScopedBaseline(build,baseline));baseline.native[0].sha256='2'.repeat(64);assert.throws(()=>assertScopedBaseline(build,baseline),/BASELINE_ARTIFACT/);
});
test('HUNT coverage needs all four direct suites plus reuse of unchanged G105 drop runtime',()=>{
 const r={native_build:{profile:HUNT_PROFILE},evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_result:'PASS',
  tests_run:HUNT_SUITES.map(test_suite=>({test_suite,result:'PASS',checks:1})),
  test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',changed_runtime_paths:DROP_RUNTIME},{disposition:'DIRECT_SOURCE_TESTS',changed_runtime_paths:HUNT_RUNTIME}]};
 assert.ok(scopedCoverage(r));
 for(const mutate of [x=>x.tests_run.pop(),x=>x.tests_run[1].result='FAIL',x=>x.tests_run[2].checks=0,x=>x.test_applicability.pop(),
  x=>x.test_applicability[1].changed_runtime_paths=DROP_RUNTIME,x=>x.evidence_kind='FRESH']){
  const x=structuredClone(r);mutate(x);assert.throws(()=>scopedCoverage(x),/HUNT_TEST_COVERAGE/);
 }
});
test('WebHuntSafetyEnabled is inserted or toggled and nothing else may change',()=>{
 const base='@{\r\n  WebNativeSupplyPolicyEnabled = $true\r\n  Other = 1\r\n}\r\n';
 const on=huntSafetyFlagBytes(base,true).toString();
 assert.equal(on,'@{\r\n  WebNativeSupplyPolicyEnabled = $true\r\n  WebHuntSafetyEnabled = $true\r\n  Other = 1\r\n}\r\n');
 assert.equal(huntSafetyFlagBytes(on,false).toString(),on.replace('WebHuntSafetyEnabled = $true','WebHuntSafetyEnabled = $false'));
 assert.equal(huntSafetyFlagBytes(Buffer.from(on),true).toString(),on);
 assert.throws(()=>huntSafetyFlagBytes(base,'true'),/KRM_HUNT_FLAG_VALUE/);
 assert.throws(()=>huntSafetyFlagBytes(on+'  WebHuntSafetyEnabled = $false\r\n',true),/KRM_HUNT_FLAG_AMBIGUOUS/);
 assert.throws(()=>huntSafetyFlagBytes(base.replace('Other = 1','WebHuntSafetyEnabled = 1'),true),/KRM_HUNT_FLAG_AMBIGUOUS/);
 assert.throws(()=>huntSafetyFlagBytes('@{\n  Other = 1\n}\n',true),/KRM_HUNT_FLAG_ANCHOR_REQUIRED/);
});
