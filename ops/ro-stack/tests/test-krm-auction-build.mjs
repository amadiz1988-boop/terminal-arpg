import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {AUCTION_PROFILE,AUCTION_PINS,AUCTION_RUNTIME} from '../krm-auction-build.mjs';
import {SCOPED_CONFIG,scopedProfile,scopedCoverage} from '../krm-scoped-native-build.mjs';
import {krmNativeConfigPaths} from '../krm-release-identity.mjs';
import {importExistingNativeBuild,inspectExistingNativeBuild} from '../krm-successor-contract.mjs';
import {verifyKrmBuildTestCoverage} from '../krm-release-precheck.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const fixture=()=>({native:{accepted_source_sha:AUCTION_PINS.source,release_ref:'refs/heads/fixture'},
  rollover:{native_mode:'APPLY',predecessor:{release:{native_sha:AUCTION_PINS.parent}}},
  native_build:{schema_version:1,profile:AUCTION_PROFILE,source_sha:AUCTION_PINS.source,baseline_sha:AUCTION_PINS.parent,parent_sha:AUCTION_PINS.parent,
    release_ref:'refs/heads/fixture',config_paths:[...SCOPED_CONFIG],changed_runtime_paths:[...AUCTION_RUNTIME],changed_config_paths:[SCOPED_CONFIG[0]],
    evidence:{pins:AUCTION_PINS.pins,baseline:AUCTION_PINS.baseline,source_package:AUCTION_PINS.source_package}}});
test('Auction exact profile reaches existing five-config consumer',()=>{const c=fixture();assert.equal(scopedProfile(c).profile,AUCTION_PROFILE);assert.deepEqual(krmNativeConfigPaths(c),SCOPED_CONFIG);});
for(const [name,change] of [
  ['old source',c=>c.native_build.source_sha='557ffba10954eb611353d694c1e20cfa91ceb9bf'],
  ['wrong baseline',c=>c.native_build.baseline_sha='0'.repeat(40)],
  ['wrong parent',c=>c.native_build.parent_sha='0'.repeat(40)],
  ['ADOPT',c=>c.rollover.native_mode='ADOPT'],
  ['missing drop data',c=>c.native_build.config_paths.pop()],
  ['missing runtime',c=>c.native_build.changed_runtime_paths.pop()],
  ['unexpected config',c=>c.native_build.changed_config_paths.push('db/re/mob_db.yml')],
  ['foreign release ref',c=>c.native_build.release_ref='refs/heads/foreign'],
  ['forged evidence',c=>c.native_build.evidence.pins='0'.repeat(64)],
  ['compile-equivalence shortcut',c=>c.native_build.compiled_sha=AUCTION_PINS.parent]
])test('Auction rejects '+name,()=>{const c=fixture();change(c);assert.throws(()=>scopedProfile(c),/KRM_AUCTION_PROFILE/);});
const input=process.env.KRM_AUCTION_INPUT;
test('Auction actual existing build import and rejection cases',{skip:!input},async t=>{
  const original=JSON.parse(fs.readFileSync(input)),options={owner:original.owner_task_id,sha:AUCTION_PINS.source};
  const temp=fs.mkdtempSync(path.join(path.dirname(input),'auction-import-test-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));let seq=0;
  const run=i=>{const f=path.join(temp,'input-'+seq+++'.json'),raw=Buffer.from(JSON.stringify(i));fs.writeFileSync(f,raw);return importExistingNativeBuild(f,hash(raw),options);};
  await t.test('exact artifacts import and direct precheck/replay agree',()=>{
    const b=importExistingNativeBuild(input,hash(fs.readFileSync(input)),options);
    assert.equal(b.native_git_sha,AUCTION_PINS.source);assert.equal(b.artifacts.length,3);assert.equal(b.config_artifacts.length,5);
    assert.equal(b.original_build.generator.length,2);assert.equal(b.extra_source_proposals.length,3);
    assert.equal(b.native_rebuilt,false);assert.equal(b.tests_executed_by_importer,false);
    assert.ok(verifyKrmBuildTestCoverage(b));assert.equal(inspectExistingNativeBuild(b,original.roots.native,original.contract),b);
    const forged=structuredClone(b);forged.tests_run[0].checks++;assert.throws(()=>scopedCoverage(forged),/KRM_AUCTION_COVERAGE/);
    fs.writeFileSync(path.join(path.dirname(input),'auction-be00-import-result.json'),JSON.stringify(b,null,2)+'\n');
  });
  for(const [name,mutate,re] of [
    ['foreign owner',i=>i.owner_task_id='OTHER',/OWNER_ROOTS/],
    ['missing evidence',i=>delete i.evidence.source_package,/EVIDENCE_SET/],
    ['changed receipt hash',i=>i.evidence.pins.sha256='0'.repeat(64),/EVIDENCE_PIN/],
    ['wrong clean source root',i=>i.roots.native=i.roots.metadata,/CLEAN_SOURCE/],
    ['production input',i=>i.evidence.baseline.path=path.join(path.dirname(input),'ghost-island-production','receipt.json'),/NON_PRODUCTION_INPUT/],
    ['extra root',i=>i.roots.unknown=temp,/OWNER_ROOTS/],
    ['tampered receipt bytes',i=>{const f=path.join(temp,'changed.json');fs.writeFileSync(f,'{}');i.evidence.pins.path=f;},/REFERENCE_CHANGED/]
  ])await t.test(name,()=>{const i=structuredClone(original);mutate(i);assert.throws(()=>run(i),re);});
});
