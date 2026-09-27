// One Project Control approval (00e8952e). Never a branch-wide exception.
export const HISTORICAL_EXACT_NATIVE_REPLACEMENT = Object.freeze({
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
// CI-824-TW: one bounded successor. The prior tuple remains history-only.
export const WORLD_MAP_EXACT_NATIVE_REPLACEMENT = Object.freeze({
  ...HISTORICAL_EXACT_NATIVE_REPLACEMENT,
  from: '18cc946fc21ebfaed52b7150c143afcc70351997',
  to: 'b5938a67832c4f6826b3718ec9cf1ff7c35095bb',
  tree: 'e5b5d8e64f97e4818859ce29e136f6795a718af8',
  ref: 'refs/heads/codex/m1-world-map-teleport-contract-v1',
  branch: 'codex/m1-world-map-teleport-contract-v1',
  reason: 'M1_WORLD_MAP_TELEPORT_CONTRACT_CLOSURE_V1',
  mode: 'EXACT_APPROVED_RELEASE_SUCCESSOR',
  binary: 'C526370105107FC87F47BCBEB2D226E5A54E93BD0D288421A7317442EB02FE94',
  loginBinary: 'B61E440604B00F715752DFA733606DF160A8652ABBB1A4211B42604ECC421DA3',
  charBinary: '7750AE5222DE2CA0DD20B3C8621268190947FEEF8A17474A09430BE29316C04A',
  schemaPreimage: HISTORICAL_EXACT_NATIVE_REPLACEMENT.schema,
  schema: '7EB71D1E7C890EC551700E00685420025A100E3E4F6ED8C602E047576047DF66',
  donorSchema: '8824BBDD1AEA3E0BA49FE651472A0AC7FF9A106A2AC93C675F114CE7DA84D28B',
  schemaBlob: '6eb61dcb1ee68a583ef8964cc3bba8d6be84400f',
  schemaGitHash: 'CB820F4926996766B683302FD619F2917BCD4B1F23B2E4D290CF61972D76DF5E',
  diffHash: '5C85AF05F46BD94127D5A06EE971590DFB2264E313F9B121FC4F728F378C2278',
  buildLog: 'EEF97D5F342D10321EF9291E69C50D6B767A9AD38886439189A18D7E74F86DF2',
  buildBinlog: '1CEC7D57C3ACC9365A7351E7B332E8C370D14C74E98B1C84EA438FE5FFCA9EC6',
  regressionReceipt: 'EB8BCC57EB4E912905D9FF85BBC548E607345F0F0FB4ADFEC7ACA5F4C4C3DF5C',
  committedReport: 'tools/pa-command-contract/M1-WORLD-MAP-CONTRACT-ALIGNMENT.md',
});
// PC 9d7d054e: exact death-only successor; prior tuples stay history-only.
export const EXACT_NATIVE_REPLACEMENT = Object.freeze({
  ...WORLD_MAP_EXACT_NATIVE_REPLACEMENT,
  from: WORLD_MAP_EXACT_NATIVE_REPLACEMENT.to,
  to: '6b87b345f18049d4cbba6d68cc1fee0447f6081e',
  tree: '7062abd3d7d942255efdd2931bce9d714f13a460',
  reason: 'M1_RECOVERY_RESPAWN_QUARANTINE_REGRESSION_V1',
  binary: 'FAD8381601C57D98D7751D2F068B94236D63B9B8903E89690AC34CE00324FC92',
  loginBinary: '94316CF488608FAF0F1FF21CC1E07577C6B45EF260DBED4A4679EE062C590F6F',
  charBinary: '7C512A3E19319563C0BD4E893340789F933F67024799A382FC4D5BAF0D56A243',
  schemaPreimage: WORLD_MAP_EXACT_NATIVE_REPLACEMENT.schema,
  diffHash: 'C1195D82E335772AB79BD2F5958E801FEFB46898F9738898A11D9E4AAC03FCB3',
  buildLog: '830C51265AA8F6B9D7CBAB78A83CD17BD7FEB5933F3BC5308F69EE5E9A4F71C4',
  buildBinlog: 'CDAFBE5A0940D3A479F9F69F5B89A3D69DD3B4C47E636BD5897805CECDF2488A',
  regressionReceipt: '8E892F1BDD4BAA20AB6DD072D7892F089CFAD0EC3B27401F25A948EB5697095A',
  committedReport: 'tools/pa-command-contract/M1-DEATH-RETURN-RESTORE.md',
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
  'tools/pa-command-contract/test-world-map-contract.mjs',
  'tools/pa-command-contract/build-and-test-world-map.ps1',
  'tools/pa-command-contract/test-world-map-web-constructor.mjs',
  'tools/pa-command-contract/build-and-test-death-return.ps1',
  'tools/pa-command-contract/test-death-return-scope.mjs',
  'tools/pa-kafra-save/generate-catalog.mjs',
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
