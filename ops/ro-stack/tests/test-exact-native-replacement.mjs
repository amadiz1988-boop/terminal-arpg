import assert from 'node:assert/strict';
import { EXACT_NATIVE_REPLACEMENT as p, exactReplacementTransition, exactReplacementSource } from '../exact-native-replacement.mjs';
import { evaluateNative } from '../native-promotion-contract.mjs';
import { selectNativeAmendmentReason } from '../native-candidate-amendment-v2.mjs';

const fixture = () => {
  const config = { source_path: 'conf/persistent_agent_commands.json', source_git_sha: p.to,
    source_blob_oid: p.schemaBlob, sha256: p.schema };
  const manifest = { schema_version: 'native-candidate-v1', candidate_id: 'exact-test',
    native_git_sha: p.to, canonical_repository: p.repository, canonical_branch: p.branch,
    binary_sha256: p.binary, amendment_of: { native_git_sha: p.from },
    diff_audit: { scope: p.scope, source_tree: p.tree, sha256: p.diffHash }, config_deployment: config,
    required_database: 'ragnarok', required_runtime_ports: [6901,6122,5122,8788], required_openkore_count: 0 };
  const build = { schema_version: 'native-build-v1', build_id: 'fixture', built_at: 'fixture',
    toolchain: { version: 'fixture' }, native_git_sha: p.to, source_tree: p.tree,
    canonical_repository: p.repository, canonical_branch: p.branch, build_configuration: 'Release x64',
    source_tree_state: 'CLEAN', tests_result: 'PASS', binary_sha256: p.binary, config_artifacts: [config],
    provenance_model:'SOURCE_SHA_LOCKED_REBUILD',
    artifacts:[{path:'login-server.exe',sha256:p.loginBinary},{path:'char-server.exe',sha256:p.charBinary},{path:'map-server.exe',sha256:p.binary}] };
  const lease = { status: 'ACTIVE', lease_id: p.leaseId, owner_task_id: p.owner, native_deploy_git_sha: p.from };
  return { manifest, build, authority: { accepted_source_sha: p.from }, reachable: true,
    sourceClean: true, artifactsValid: true, configValid: true, regressionValid: true,
    capabilities: { pass: true }, rollbackValid: true,
    state: { schema_version: 2, baseline_mode: 'LEGACY_PRE_GITHUB_FIRST', historical_provenance: 'UNRESOLVED',
      current_web_git_sha: 'UNRESOLVED_LEGACY', current_native_git_sha: 'UNRESOLVED_LEGACY',
      current_deploy_id: 'LEGACY_BOOTSTRAP_0123456789abcdef', legacy_bootstrap_available: true,
      production_drift: 'CLOSED' },
    transition: { previousSha: p.from, newSha: p.to, scope: p.scope, reason: p.reason,
      leaseId: p.leaseId, owner: p.owner, lease, sourceDiff: manifest.diff_audit, candidateManifest: manifest } };
};
let count = 0;
const test = (name, fn) => { fn(); console.log(`PASS ${++count} ${name}`); };
const admitted = x => exactReplacementTransition(x.transition) && evaluateNative(x).eligible;
test('1 ordinary canonical main admission unchanged', () => {
  const x = fixture(); x.manifest.native_git_sha = x.build.native_git_sha = p.from;
  x.manifest.canonical_branch = x.build.canonical_branch = 'main';
  assert.equal(evaluateNative(x).eligible, true);
});
test('2 exact non-FF identity and all ordinary gates pass', () => {
  assert.equal(admitted(fixture()), true); assert.equal(selectNativeAmendmentReason(p.reason).scope, p.scope);
});
const deny = (name, mutate) => test(name, () => { const x=fixture(); mutate(x); assert.equal(admitted(x), false); });
deny('3 different TO denied', x => { x.transition.newSha = '1'.repeat(40); });
deny('4 different FROM denied', x => { x.transition.previousSha = '1'.repeat(40); });
deny('5 binary pin mismatch denied even if receipts agree', x => { x.build.binary_sha256 = x.manifest.binary_sha256 = 'A'.repeat(64); });
deny('6a schema materialized hash mismatch denied', x => { x.build.config_artifacts[0].sha256 = 'A'.repeat(64); });
deny('6b schema provenance mismatch denied', x => { x.build.config_artifacts[0].source_git_sha = p.from; });
deny('6c absent schema denied', x => { delete x.build.config_artifacts; });
deny('7 unavailable remote denied', x => { x.reachable = false; });
deny('8 incomplete rollback denied', x => { x.rollbackValid = false; });
deny('9 unavailable lease denied', x => { x.transition.lease.status = 'RELEASED'; });
deny('wrong lease owner denied', x => { x.transition.owner = 'another-owner'; });
deny('wrong lease id denied', x => { x.transition.leaseId = 'another-lease'; });
deny('actual deployed predecessor mismatch denied', x => { x.transition.lease.native_deploy_git_sha = p.to; });
deny('source tree mismatch denied', x => { x.build.source_tree = '1'.repeat(40); });
deny('diff receipt mismatch denied', x => { x.transition.sourceDiff.sha256 = '1'.repeat(64); });
deny('regression failure denied', x => { x.regressionValid = false; });
deny('capability loss denied', x => { x.capabilities.pass = false; });
deny('dirty source denied', x => { x.sourceClean = false; });
deny('actual binary hash failure denied', x => { x.artifactsValid = false; });
deny('login binary pin mismatch denied',x=>{x.build.artifacts[0].sha256='F'.repeat(64);});
deny('missing rebuild provenance denied',x=>{delete x.build.provenance_model;});
deny('actual schema hash failure denied', x => { x.configValid = false; });
test('arbitrary future branch / ref / SHA denied', () => {
  assert.equal(exactReplacementSource(p.to, p.repository, p.ref), true);
  for (const [sha, repo, ref] of [[p.from,p.repository,p.ref], [p.to,p.repository,'refs/heads/main'],
    ['1'.repeat(40),p.repository,p.ref], [p.to,'https://example.invalid/repo.git',p.ref]])
    assert.equal(exactReplacementSource(sha,repo,ref), false);
});
test('previous non-FF approval is no longer an active deployment permit', () => {
  assert.equal(exactReplacementSource('18cc946fc21ebfaed52b7150c143afcc70351997',p.repository,
    'refs/heads/codex/m1-start-farm-profile-alignment-v1'),false);
  assert.equal(p.from,'b5938a67832c4f6826b3718ec9cf1ff7c35095bb');
  assert.equal(p.to,'6b87b345f18049d4cbba6d68cc1fee0447f6081e');
  assert.equal(p.mode,'EXACT_APPROVED_RELEASE_SUCCESSOR');
});
console.log(`EXACT_NON_FF_ADMISSION_TEST=PASS checks=${count}; synthetic tool tests only`);
