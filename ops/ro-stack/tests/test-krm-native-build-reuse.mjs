import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateKrmNativeBuildReuse} from '../krm-successor-contract.mjs';
const sha='1'.repeat(40),hash='2'.repeat(64),ref='refs/heads/original-tooling';
function fixture() {
  const original={native:{accepted_source_sha:sha,repository:'canonical',release_ref:'refs/heads/native'},
    native_build:{source_sha:sha,profile:'NATIVE_SOURCE_DIRECT_PASS'},sql:[{path:'accepted.sql',sha256:hash}],tooling_ref:ref};
  const build={native_git_sha:sha,native_build:original.native_build,build_tooling:{git_sha:'3'.repeat(40),ref}};
  const contract={...structuredClone(original),tooling_ref:'refs/heads/new-tooling',
    rollover:{native_mode:'ADOPT',predecessor:{release:{native_sha:sha}}},
    native_build_reuse:{schema_version:'krm-native-build-reuse-v1',native_sha:sha,build_receipt_sha256:hash,
      tooling_root:process.cwd(),tooling:structuredClone(build.build_tooling)}};
  return {original,build,contract};
}
test('Web-only successor reuses exact unchanged published build evidence',()=>{
  const f=fixture();assert.equal(validateKrmNativeBuildReuse(f.contract,f.build,hash,f.original),f.contract.native_build_reuse);
});
for(const [name,change] of [
  ['Native changed',f=>f.contract.native.accepted_source_sha='4'.repeat(40)],
  ['predecessor Native changed',f=>f.contract.rollover.predecessor.release.native_sha='4'.repeat(40)],
  ['not ADOPT',f=>f.contract.rollover.native_mode='APPLY'],
  ['build evidence changed',f=>f.contract.native_build_reuse.build_receipt_sha256='4'.repeat(64)],
  ['builder identity changed',f=>f.build.build_tooling.git_sha='4'.repeat(40)],
  ['build profile changed',f=>f.contract.native_build.profile='OTHER'],
  ['SQL changed',f=>f.contract.sql.push({path:'new.sql'})],
  ['original source authority changed',f=>f.original.native.repository='other'],
  ['original release ref changed',f=>f.original.tooling_ref='refs/heads/other']
])test('reject '+name,()=>{const f=fixture();change(f);assert.throws(()=>validateKrmNativeBuildReuse(f.contract,f.build,hash,f.original),/KRM_NATIVE_BUILD_REUSE_/);});
