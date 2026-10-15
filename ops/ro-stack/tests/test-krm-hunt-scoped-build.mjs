import test from 'node:test';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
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
// Optional real-evidence replay: reads the existing c17 build and test outputs; never builds, runs Native or copies a runtime.
test('real HUNT evidence imports, round-trips and rejects changed identities',{skip:!process.env.HUNT_IMPORT_INPUT},()=>{
 const p=process.env.HUNT_IMPORT_INPUT,bytes=fs.readFileSync(p),i=JSON.parse(bytes),h=createHash('sha256').update(bytes).digest('hex');
 const opts={owner:i.owner_task_id,sha:i.contract.native.accepted_source_sha};
 const b=importExistingNativeBuild(p,h,opts);assert.deepEqual(inspectExistingNativeBuild(b,i.roots.native,i.contract),b);
 assert.equal(b.native_rebuilt,false);assert.equal(b.tests_executed_by_importer,false);assert.deepEqual(b.tests_run.map(x=>x.test_suite),HUNT_SUITES);
 assert.equal(b.config_artifacts.find(r=>r.source_path==='db/re/mob_db.yml').sha256,'60e2be62f88a446e628292e226704c8378b9c956a5d7fb91127a4d14ef7e7a9f');
 for(const mutate of [x=>x.artifacts[2].sha256='0'.repeat(64),x=>x.config_artifacts[0].source_file=x.config_artifacts[1].source_file,x=>x.tests_run[0].checks=1,x=>x.untracked_retained.pop()]){
  const x=structuredClone(b);mutate(x);assert.throws(()=>inspectExistingNativeBuild(x,i.roots.native,i.contract),/RECEIPT_CHANGED/);
 }
 assert.throws(()=>importExistingNativeBuild(p,'0'.repeat(64),opts));
 assert.throws(()=>importExistingNativeBuild(p,h,{...opts,sha:'0'.repeat(40)}),/HUNT_OWNER_SOURCE/);
});

// Exact current build replay; no compilation, task, runtime or file mutations.
test('funds resume actual package imports and rejects drift',{skip:!process.env.FUNDS_IMPORT_INPUT},async()=>{
 const {FUNDS_RESUME_PROFILE,FUNDS_RESUME_PINS:F,importScopedNativeBuild}=await import('../krm-scoped-native-build.mjs');
 const file=process.env.FUNDS_IMPORT_INPUT,bytes=fs.readFileSync(file),i=JSON.parse(bytes),digest=createHash('sha256').update(bytes).digest('hex');
 const options={owner:i.owner_task_id,sha:F.source},b=importExistingNativeBuild(file,digest,options);
 assert.equal(isScopedProfile(FUNDS_RESUME_PROFILE),true);assert.deepEqual(inspectExistingNativeBuild(b,i.roots.native,i.contract),b);
 assert.equal(b.native_rebuilt,false);assert.equal(b.tests_executed_by_importer,false);assert.equal(b.tests_run[0].checks,23);
 assert.equal(b.binary_sha256,'d4683da36fc38c3354c46d0205f2a67cadf2e28f91725d726deaa92a66d964b8');
 assert.equal(b.accepted_baseline_artifacts.length,8);assert.equal(b.config_artifacts.length,5);
 for(const edit of [x=>x.contract.native_build.source_sha='0'.repeat(40),x=>x.contract.native_build.parent_sha=F.source,
  x=>x.contract.native_build.baseline_sha=F.source,x=>x.contract.native_build.test_source_sha=F.parent,
  x=>x.contract.native_build.changed_runtime_paths.push('src/map/pc.cpp'),x=>x.contract.native_build.changed_config_paths.push('db/re/mob_db.yml'),
  x=>x.evidence.package.sha256='0'.repeat(64),x=>delete x.evidence.baseline,x=>x.owner_task_id='FOREIGN',
  x=>x.roots.native=x.roots.metadata]){
  const changed=structuredClone(i);edit(changed);assert.throws(()=>importScopedNativeBuild(changed,file,digest,options));
 }
 for(const edit of [x=>x.artifacts[2].sha256='0'.repeat(64),x=>x.symbols.sha256='0'.repeat(64),
  x=>x.config_artifacts[0].sha256='0'.repeat(64),x=>x.tests_run[0].checks=22,x=>x.test_applicability[1].source_sha=F.parent]){
  const changed=structuredClone(b);edit(changed);assert.throws(()=>inspectExistingNativeBuild(changed,i.roots.native,i.contract),/RECEIPT_CHANGED/);
 }
 assert.throws(()=>importExistingNativeBuild(file,'0'.repeat(64),options));
});
