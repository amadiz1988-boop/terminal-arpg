// One Project Control approval (00e8952e). Never a branch-wide exception.
export const EXACT_NATIVE_REPLACEMENT = Object.freeze({
  from: '2eae230904970c7368e1d1f8752bf4b1033cb2cd',
  to: '18cc946fc21ebfaed52b7150c143afcc70351997',
  tree: '48f733681194961514502b7986596f88e9cab001',
  repository: 'https://github.com/amadiz1988-boop/ghost-island-rathena.git',
  ref: 'refs/heads/codex/m1-start-farm-profile-alignment-v1',
  branch: 'codex/m1-start-farm-profile-alignment-v1',
  scope: 'M1_LOCAL_HUNTING_V1',
  reason: 'M1_EXACT_NON_FF_NATIVE_PROMOTION_ADMISSION_V1',
  mode: 'EXACT_APPROVED_NON_FAST_FORWARD_REPLACEMENT',
  leaseId: '869f1725-dbd0-452d-b9dd-37ee79cc3f9a',
  owner: 'F｜M1 最終整合',
  binary: '8F09EE3AAB4AF7B9FAD854EAE3EFCAB594B8D3EB5C7B9235260628A633CC27EF',
  loginBinary: '91B2ACC936076B1374AB8FC67F32522D45981E866A58AC29F5D8EC3D8C5A2FD3',
  charBinary: '468B1C48C62E8E136AE5B6FBA8EE49F9419F01A7742F7DFE686316518FA22EB7',
  schemaPreimage: '4A7392E038F4394E5B5CE7F5EB6F3CFD4C1E835D46EEC582DC9EFA608AE6FCF2',
  // Clean Git checkout, core.autocrlf=true. Same LF blob as D's mixed-EOL file.
  schema: '271157B150DDC66AE8474FEB52B7BD6CF4C58F022D635F72965361EB2BF879C2',
  donorSchema: '0362DE7E4F7E35B4A3807ED73A9D93007BE7ACC556920B13CE9B42E9D9079511',
  schemaBlob: '7298bc4e44158a2a472cf3492f81978e20863a5e',
  schemaGitHash: 'CFFD28CC4416D8A14048823C0FBEB1772B3F9BF243BB88AF4D04AB5ED5CB3C05',
  diffHash: 'D247CD59DAA4FF5AE73D93AE8C1D8CFB49403D1B617971F1FD15BC82CFD02570',
});
export const EXACT_RELEASE_SUITE = 'exact-release-profile-supply-security';
export const EXACT_REQUIRED_SUITES = Object.freeze([
  'tools/pa-command-contract/build-and-test-start-farm-profile.ps1',
  'tools/pa-command-contract/test-start-farm-web-contract.mjs',
  'tools/pa-command-contract/test-m1-schema-alignment.mjs',
  'tools/pa-command-contract/test-m1-reconstructed-release.mjs',
  'tools/pa-shutdown-handoff/build-and-test-shutdown-handoff.ps1',
  'tools/pa-supply-recovery/test-supply-recovery.mjs',
  'tools/pa-command-contract/build-and-test-ammo-block.ps1',
]);
const p = EXACT_NATIVE_REPLACEMENT;
const sameHash = (a, b) => typeof a === 'string' && a.toUpperCase() === b;
export const exactReplacementTuple = (from, to, scope) =>
  from === p.from && to === p.to && scope === p.scope;
// Source verification alone never grants deployment: amendment/deploy must also
// prove the live predecessor, active lease, rollback and all ordinary gates.
export const exactReplacementSource = (sha, repository, ref) =>
  sha === p.to && repository === p.repository && ref === p.ref;
export function exactReplacementArtifacts(build, manifest) {
  const c = build?.config_artifacts?.[0];
  return exactReplacementTuple(manifest?.amendment_of?.native_git_sha,
    manifest?.native_git_sha, manifest?.diff_audit?.scope) &&
    build?.native_git_sha === p.to && build.source_tree === p.tree &&
    build.canonical_repository === p.repository && build.canonical_branch === p.branch &&
    manifest.canonical_repository === p.repository && manifest.canonical_branch === p.branch &&
    sameHash(build.binary_sha256, p.binary) && sameHash(manifest.binary_sha256, p.binary) &&
    build.artifacts?.length === 3 &&
    [['login-server.exe',p.loginBinary],['char-server.exe',p.charBinary],['map-server.exe',p.binary]]
      .every(([name,hash])=>build.artifacts.some(a=>a.path===name && sameHash(a.sha256,hash))) &&
    build.provenance_model === 'SOURCE_SHA_LOCKED_REBUILD' &&
    build.config_artifacts?.length === 1 && c?.source_git_sha === p.to &&
    c.source_path === 'conf/persistent_agent_commands.json' && c.source_blob_oid === p.schemaBlob &&
    sameHash(c.sha256, p.schema) && manifest.config_deployment?.source_git_sha === p.to &&
    sameHash(manifest.config_deployment?.sha256, p.schema);
}
export function exactReplacementTransition(input) {
  return exactReplacementTuple(input.previousSha, input.newSha, input.scope) &&
    input.reason === p.reason && input.leaseId === p.leaseId && input.owner === p.owner &&
    input.lease?.status === 'ACTIVE' && input.lease.lease_id === p.leaseId &&
    input.lease.owner_task_id === p.owner && input.lease.native_deploy_git_sha === p.from &&
    input.sourceDiff?.scope === p.scope && input.sourceDiff.source_tree === p.tree &&
    sameHash(input.sourceDiff.sha256, p.diffHash) &&
    input.candidateManifest?.amendment_of?.native_git_sha === p.from &&
    input.candidateManifest?.native_git_sha === p.to &&
    sameHash(input.candidateManifest?.binary_sha256, p.binary) &&
    input.candidateManifest?.config_deployment?.source_git_sha === p.to &&
    sameHash(input.candidateManifest?.config_deployment?.sha256, p.schema);
}
