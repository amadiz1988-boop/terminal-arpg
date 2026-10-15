import test from 'node:test';
import assert from 'node:assert/strict';
import {HUNT_B1_PROFILE,HUNT_B1_PINS,SCOPED_CONFIG,HUNT_RUNTIME,scopedProfile,scopedCoverage} from '../krm-scoped-native-build.mjs';
const fixture=()=>({native:{accepted_source_sha:HUNT_B1_PINS.source,release_ref:'refs/heads/codex/hunt-b1-c17-integrated-20261009'},
  rollover:{native_mode:'APPLY',predecessor:{release:{native_sha:HUNT_B1_PINS.parent}}},
  native_build:{schema_version:1,profile:HUNT_B1_PROFILE,source_sha:HUNT_B1_PINS.source,baseline_sha:HUNT_B1_PINS.parent,
    parent_sha:HUNT_B1_PINS.intermediate,
    release_ref:'refs/heads/codex/hunt-b1-c17-integrated-20261009',config_paths:[...SCOPED_CONFIG],changed_runtime_paths:[...HUNT_RUNTIME],
    changed_config_paths:[],evidence:Object.fromEntries(['baseline','build','provenance','test_provenance','patch','correction_patch','correction_provenance','test_result','test_log'].map(k=>[k,HUNT_B1_PINS[k]]))}});
test('B1 scoped profile preserves actual c17 baseline and does not claim command config changes',()=>assert.equal(scopedProfile(fixture()).profile,HUNT_B1_PROFILE));
for(const [name,mutate]of [
  ['source',c=>c.native_build.source_sha='a'.repeat(40)],['parent',c=>c.native_build.baseline_sha='a'.repeat(40)],
  ['held source',c=>{c.native_build.source_sha=HUNT_B1_PINS.intermediate;c.native.accepted_source_sha=HUNT_B1_PINS.intermediate;}],
  ['collapsed parent',c=>c.native_build.parent_sha=c.native_build.baseline_sha],
  ['missing correction tests',c=>delete c.native_build.evidence.test_result],
  ['Native source',c=>c.native.accepted_source_sha='a'.repeat(40)],['ref',c=>c.native_build.release_ref='refs/heads/other'],
  ['ADOPT',c=>c.rollover.native_mode='ADOPT'],['baseline',c=>c.rollover.predecessor.release.native_sha='a'.repeat(40)],
  ['config delta',c=>c.native_build.changed_config_paths=['conf/persistent_agent_commands.json']],
  ['missing config',c=>c.native_build.config_paths.pop()],['runtime delta',c=>c.native_build.changed_runtime_paths.push('src/map/mob.cpp')],
  ['missing build digest',c=>c.native_build.evidence.build=''],['old mob baseline',c=>c.native_build.evidence.baseline='0'.repeat(64)],
  ['missing tests digest',c=>c.native_build.evidence.test_provenance=''],['missing patch digest',c=>c.native_build.evidence.patch=''],
  ['missing provenance',c=>delete c.native_build.evidence.provenance],['converter',c=>c.native_build.converter_sha='a'.repeat(40)]
])test('B1 scoped profile rejects '+name,()=>{const c=fixture();mutate(c);assert.throws(()=>scopedProfile(c),/KRM_SCOPED_B1_/);});
test('B1 coverage separates corrected 8 source and 40 extracted checks from historical suites',()=>{
  const r={native_build:{profile:HUNT_B1_PROFILE},evidence_kind:'ACCEPTED_EXISTING_BUILD_REFERENCES_V1',tests_result:'PASS',
    tests_run:[{test_suite:'HP_ITEM_EFFECT_SOURCE',result:'PASS',checks:8,source_sha:'46b8b9cb0d6962cc4f3bd3078c33527dd23f8bf9'},
      {test_suite:'B1_TOTAL_ORACLE_SELECTOR',result:'PASS',checks:40,source_sha:'46b8b9cb0d6962cc4f3bd3078c33527dd23f8bf9'}],
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE'},{disposition:'ADOPT_EXACT_PATCH_COMPONENT_TESTS',test_source_sha:'46b8b9cb0d6962cc4f3bd3078c33527dd23f8bf9'}],
    native_rebuilt:false,binaries_copied:false,tests_executed_by_importer:false};
  assert.ok(scopedCoverage(r));
  for(const change of [x=>x.tests_run[1].checks=22,x=>x.tests_run[0].source_sha=HUNT_B1_PINS.source,
    x=>x.tests_run.push({test_suite:'PA_COMMAND_CONTRACT',result:'PASS',checks:1}),x=>x.native_rebuilt=true]){
    const x=structuredClone(r);change(x);assert.throws(()=>scopedCoverage(x),/B1_TEST_COVERAGE/);
  }
});
