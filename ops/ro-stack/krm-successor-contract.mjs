import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KRM, assertKrmTuple } from './krm-release-identity.mjs';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { verifyWebReceipt, git } from './web-complete-manifest.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sameHash = (a,b) => /^[a-f0-9]{64}$/i.test(a || '') && a.toLowerCase() === String(b).toLowerCase();
export const KRM_PENDING = '.local/ro-stack/krm-successor.pending.json';
export const KRM_LEASE = '.local/ro-stack/production-deployment-lease/lease.json';

// These are evidence facts from the entrypoint, not caller-controlled CLI flags.
export function evaluateKrmSuccessor({state, manifest, activeLease, pending, evidence = {}}) {
  const errors = [], need = (ok, code) => { if (!ok) errors.push(code); };
  try { assertKrmTuple(manifest); } catch (error) { errors.push(error.message); }
  need(state?.baseline_mode === 'GITHUB_FIRST' && state?.deployment_disposition === 'PROMOTED',
    'KRM_GITHUB_FIRST_BASELINE_REQUIRED');
  need(state?.production_drift === 'CLOSED', 'PRODUCTION_DRIFT_OPEN');
  need(state?.current_web_git_sha === KRM.baseline.web_sha &&
    state?.current_native_git_sha === KRM.baseline.native_sha, 'KRM_BASELINE_SHA_CHANGED');
  need(!activeLease && !pending && evidence.otherTransactionAbsent === true, 'ACTIVE_DEPLOYMENT_TRANSACTION');
  need(evidence.productionHashesMatch === true, 'PRODUCTION_ARTIFACT_RECEIPT_MISMATCH');
  need(evidence.rollbackReady === true, 'KRM_ROLLBACK_REQUIRED');
  need(evidence.webAdmission === true, 'COMPLETE_MANIFEST_ADMISSION_REQUIRED');
  need(evidence.toolingProvenance === true, 'KRM_TOOLING_NOT_CANONICAL');
  need(evidence.nativeProvenance === true, 'KRM_NATIVE_SOURCE_NOT_CANONICAL');
  need(evidence.nativeBuild === true, 'KRM_NATIVE_BUILD_RECEIPT_REQUIRED');
  need(evidence.capabilitySuperset === true, 'KRM_CAPABILITY_SUPERSET_REQUIRED');
  need(evidence.sqlAdmission === true, 'KRM_SQL_ADMISSION_REQUIRED');
  need(evidence.runtimeHealthy === true && evidence.openkoreCount === 0, 'SINGLE_RUNTIME_REQUIRED');
  return {eligible:errors.length === 0,errors,mode:KRM.mode,
    entry:'GITHUB_FIRST_SUCCESSOR',production_touched:false};
}

export function inspectKrmBaseline(productionRoot, manifest) {
  assertKrmTuple(manifest);
  const file = p => boundedPath(productionRoot,p);
  const state = readJson(file('.local/ro-stack/production-deployment-state.json'));
  check(state.last_deploy_receipt === KRM.baseline.receipt &&
    sameHash(digest(file(state.last_deploy_receipt)), KRM.baseline.receipt_sha256), 'KRM_BASELINE_RECEIPT_CHANGED');
  const receipt = readJson(file(state.last_deploy_receipt));
  check(receipt.result === 'PROMOTED' && receipt.web_git_sha === KRM.baseline.web_sha &&
    receipt.native_git_sha === KRM.baseline.native_sha &&
    receipt.deploy_id === state.current_deploy_id, 'KRM_BASELINE_RECEIPT_IDENTITY');
  const verified = verifyWebReceipt(receipt,productionRoot);
  const byPath = new Map(manifest.files.map(row => [row.path,row]));
  // No omission of any current accepted Web path, even if static closure misses it.
  for (const row of verified.manifest.files) {
    const next = byPath.get(row.path);
    check(next && next.production_preimage !== 'ABSENT' &&
      sameHash(next.production_preimage_sha256,row.sha256), 'KRM_CURRENT_WEB_PATH_NOT_PRESERVED:' + row.path);
  }
  const nativeRef = receipt.unchanged_native_receipt;
  check(nativeRef && sameHash(digest(file(nativeRef.path)),nativeRef.sha256),'KRM_BASELINE_NATIVE_RECEIPT_CHANGED');
  const native = readJson(file(nativeRef.path));
  check(native.native_git_sha === KRM.baseline.native_sha, 'KRM_BASELINE_NATIVE_SHA_CHANGED');
  const artifacts = native.artifacts;
  const expected = ['char','login','map'].map(x => '.local/ro-stack/rathena/' + x + '-server.exe').sort();
  check(artifacts?.length === 3 && JSON.stringify(artifacts.map(x=>x.path).sort()) === JSON.stringify(expected),
    'KRM_BASELINE_NATIVE_FILESET_INVALID');
  const config = native.config_artifact;
  check(config?.path === '.local/ro-stack/rathena/conf/persistent_agent_commands.json', 'KRM_BASELINE_COMMAND_CONTRACT_REQUIRED');
  for (const row of [...artifacts,config])
    check(sameHash(digest(file(row.path)),row.sha256),'KRM_BASELINE_NATIVE_BYTES_CHANGED');
  check(state.native_binaries?.length === 3 && state.native_binaries.every(row =>
    artifacts.some(x=>x.path===row.path && sameHash(x.sha256,row.sha256))) &&
    sameHash(state.current_native_binary_sha256,artifacts.find(x=>x.path.endsWith('/map-server.exe')).sha256),
    'KRM_NATIVE_STATE_RECEIPT_MISMATCH');
  const nativePreimages = [...artifacts,config].map(x => ({path:x.path,sha256:x.sha256}));
  const rollback = {schema_version:'krm-rollback-contract-v1',
    previous_web_sha:KRM.baseline.web_sha,previous_native_sha:KRM.baseline.native_sha,
    previous_receipt:{path:state.last_deploy_receipt,sha256:KRM.baseline.receipt_sha256},
    native_preimages:nativePreimages,
    web_preimages:manifest.files.map(x=>({path:x.path,
      sha256:x.production_preimage==='ABSENT'?null:x.production_preimage_sha256,
      action:x.production_preimage==='ABSENT'?'REMOVE_CREATED_PATH':'RESTORE_PREIMAGE'})),
    sql:KRM.rollback.sql,sql_paths:KRM.sql.map(x=>x.path),automatic_destructive_sql:false,
    lease_release:KRM.rollback.lease_release};
  return {state,receipt,rollback,productionHashesMatch:true,
    stateHash:digest(file('.local/ro-stack/production-deployment-state.json'))};
}

// A plan describes preimages. Only byte-verified staged backups make it ready
// for mutation; a preflight plan must never be reported as a rollback receipt.
export function verifyKrmRollbackBackups(root, rollback, manifest) {
  assertKrmTuple(manifest);
  check(rollback?.schema_version === 'krm-rollback-contract-v1' &&
    rollback.previous_web_sha === KRM.baseline.web_sha &&
    rollback.previous_native_sha === KRM.baseline.native_sha &&
    rollback.sql === KRM.rollback.sql && rollback.automatic_destructive_sql === false,
    'KRM_ROLLBACK_IDENTITY_INVALID');
  const nativePaths=['char-server.exe','login-server.exe','map-server.exe','conf/persistent_agent_commands.json']
    .map(x=>'.local/ro-stack/rathena/'+x).sort();
  check(rollback.native_preimages?.length===4 &&
    JSON.stringify(rollback.native_preimages.map(x=>x.path).sort())===JSON.stringify(nativePaths) &&
    rollback.previous_receipt?.path===KRM.baseline.receipt &&
    sameHash(rollback.previous_receipt.sha256,KRM.baseline.receipt_sha256) &&
    rollback.web_preimages?.length===manifest.files.length && manifest.files.length>0,
    'KRM_ROLLBACK_COVERAGE_INVALID');
  const byPath=new Map(rollback.web_preimages.map(x=>[x.path,x]));
  check(byPath.size===manifest.files.length && manifest.files.every(row=>{
    const back=byPath.get(row.path);
    return back && (row.production_preimage==='ABSENT'
      ? back.action==='REMOVE_CREATED_PATH' && back.sha256===null
      : back.action==='RESTORE_PREIMAGE' && sameHash(back.sha256,row.production_preimage_sha256));
  }),'KRM_ROLLBACK_COVERAGE_INVALID');
  const rows = [...rollback.native_preimages,...rollback.web_preimages.filter(x=>x.action==='RESTORE_PREIMAGE')];
  check(rows.every(row => row.backup_path && sameHash(digest(boundedPath(root,row.backup_path)),row.sha256)),
    'KRM_ROLLBACK_BACKUP_UNVERIFIED');
  check(rollback.web_preimages.every(row => ['RESTORE_PREIMAGE','REMOVE_CREATED_PATH'].includes(row.action) &&
    (row.action!=='REMOVE_CREATED_PATH' || row.sha256===null)), 'KRM_ROLLBACK_ACTION_INVALID');
  return true;
}

export function verifyKrmSource(root, authority) {
  check(git(root,'remote','get-url','origin') === authority.repository &&
    git(root,'rev-parse','HEAD') === authority.accepted_source_sha &&
    !git(root,'status','--porcelain=v1','--untracked-files=all'), 'KRM_SOURCE_NOT_CLEAN_EXACT_SHA');
  check(git(root,'ls-remote','--exit-code','origin',authority.release_ref).split(/\s/)[0] ===
    authority.accepted_source_sha, 'KRM_RELEASE_REF_CHANGED');
  return true;
}

export function inspectKrmNativeBuild(buildFile, nativeRoot) {
  check(buildFile && fs.existsSync(buildFile), 'KRM_NATIVE_BUILD_RECEIPT_REQUIRED');
  const b = readJson(buildFile),base = path.dirname(buildFile);
  const toolingRoot=fileURLToPath(new URL('../../',import.meta.url));
  const tooling=b.build_tooling, toolingHead=git(toolingRoot,'rev-parse','HEAD');
  check(b.build_tooling?.ref===KRM.tooling_ref && b.build_tooling.source_tree_state==='CLEAN' &&
    /^[a-f0-9]{40}$/.test(tooling.git_sha || '') && tooling.pushed_sha===tooling.git_sha &&
    tooling.repository===KRM.web.repository, 'KRM_BUILD_TOOLING_IDENTITY_CHANGED');
  // A published ancestor is reusable only while every executable input remains
  // byte-identical to the admitted build checkpoint. No caller bypass flag.
  check(git(toolingRoot,'remote','get-url','origin')===KRM.web.repository &&
    git(toolingRoot,'ls-remote','--exit-code','origin',KRM.tooling_ref).split(/\s/)[0]===toolingHead,
    'KRM_BUILD_TOOLING_NOT_PUSHED');
  git(toolingRoot,'merge-base','--is-ancestor',tooling.git_sha,toolingHead);
  const toolingPaths=['scripts/build-native-candidate.py','scripts/test-krm-native-release.ps1',
    'scripts/krm-native-restart-contract.ps1','docs/project-control/ci824-krm-release-contract.json'];
  check(tooling.files?.length===toolingPaths.length &&
    JSON.stringify(tooling.files.map(x=>x.path).sort())===JSON.stringify([...toolingPaths].sort()) &&
    tooling.files.every(row=>sameHash(digest(boundedPath(toolingRoot,row.path)),row.sha256) &&
      row.source_blob_oid===git(toolingRoot,'rev-parse',tooling.git_sha+':'+row.path) &&
      row.source_blob_oid===git(toolingRoot,'rev-parse',toolingHead+':'+row.path) &&
      !git(toolingRoot,'status','--porcelain=v1','--untracked-files=all','--',row.path)),
    'KRM_BUILD_TOOLING_BYTES_CHANGED');
  const contract=b.test_contract;
  const restartTest='tools/pa-restart-restore/Test-PaRestartRestore.ps1';
  check(contract?.identity==='krm-restart-restore-2b2c6c7' &&
    contract.repository===KRM.native.repository &&
    contract.source_commit==='2b2c6c724b4a13c1ae72667d4b95fc86dd1e5f8d' &&
    contract.ref===contract.source_commit && contract.source_parent===KRM.native.accepted_source_sha &&
    contract.product_sha===KRM.native.accepted_source_sha && contract.source_path===restartTest &&
    contract.source_blob_oid==='3d7bfc8faa2afaf640891734a6727294594eed25' &&
    contract.tooling_path==='scripts/krm-native-restart-contract.ps1' &&
    contract.path==='test-contract/Test-PaRestartRestore.ps1' &&
    contract.provenance==='EXPLICIT_TEST_ONLY_CHECKPOINT' &&
    sameHash(contract.sha256,'c161414a281c843458885c3b3dcc544a87806ba6dcbb8a8249c5a9374cf610ad') &&
    sameHash(digest(boundedPath(base,contract.path)),contract.sha256), 'KRM_TEST_CONTRACT_CHANGED');
  const original=b.original_regression;
  check(original?.result==='FAIL' && original.classification==='STALE_TEST_CONTRACT' &&
    original.exit_code===1 && original.test_suite===restartTest &&
    original.receipt?.path==='tests/Test-PaRestartRestore.ps1.log' &&
    original.results?.path==='tests/results.json' && original.runner_log?.path==='regression.log',
    'KRM_ORIGINAL_REGRESSION_REQUIRED');
  for (const ref of [original.receipt,original.results,original.runner_log])
    check(sameHash(digest(boundedPath(base,ref.path)),ref.sha256),'KRM_ORIGINAL_REGRESSION_CHANGED');
  const offlineTests=[
    'tools/pa-command-contract/Test-PaCommandContract.ps1',
    'tools/pa-command-contract/build-and-test-pa-contract.ps1',
    'tools/pa-quarantine-idle-recovery/build-and-test.ps1',restartTest,
    'tools/pa-command-contract/Test-M1CanonicalSource.ps1',
    'tools/pa-command-contract/Test-M1AmmoBlockedSource.ps1',
    'tools/pa-post-warp-observation/Test-NonConsumableAmmo.ps1',
    'tools/pa-post-warp-observation/Test-PostWarpObservation.ps1',
    'tools/pa-fly-rejection/build-and-test-fly-rejection.ps1',
    'tools/pa-recovery-policy/build-and-test-recovery-policy.ps1',
    'tools/pa-auto-farm-target/test-auto-farm-target-acquisition.mjs',
    'tools/pa-supply-recovery/test-supply-recovery.mjs','C++ M1 supply policy'];
  // Preserved Windows PowerShell test output can carry a UTF-8 BOM. Decode
  // only this already hash-verified external artifact with optional BOM;
  // governance receipts retain their strict no-BOM reader.
  const originalResults=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(
    fs.readFileSync(boundedPath(base,original.results.path))));
  check(Array.isArray(originalResults) && originalResults.length===offlineTests.length &&
    JSON.stringify(originalResults.map(x=>x.test).sort())===JSON.stringify([...offlineTests].sort()) &&
    originalResults.every(x=>x.exitCode===(x.test===restartTest?1:0)), 'KRM_ORIGINAL_REGRESSION_UNEXPECTED');
  const readLog=relative=>{
    const bytes=fs.readFileSync(boundedPath(base,relative));
    return bytes.toString(bytes[0]===0xff && bytes[1]===0xfe?'utf16le':'utf8')
      .replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  };
  const originalLines=readLog(original.receipt.path);
  check(originalLines.at(-1)==='PA_RESTART_RESTORE_FAIL 1/39' &&
    originalLines.filter(x=>x.startsWith('PASS ')).length===38 &&
    JSON.stringify(originalLines.filter(x=>x.startsWith('FAIL ')))===JSON.stringify(['FAIL stopped_farm_clears_target_intent']),
    'KRM_ORIGINAL_REGRESSION_UNEXPECTED');
  const corrected=b.tests_run?.find(x=>x.test_suite===contract.tooling_path);
  check(corrected?.receipt?.path==='tests/krm-native-restart-contract.ps1.log','KRM_TEST_CONTRACT_RESULT_REQUIRED');
  const correctedLines=readLog(corrected.receipt.path);
  check(correctedLines.at(-1)==='PA_RESTART_RESTORE_PASS checks=41' &&
    correctedLines.filter(x=>x.startsWith('PASS ')).length===41 &&
    !correctedLines.some(x=>x.startsWith('FAIL ')), 'KRM_TEST_CONTRACT_FAILED');
  const expectedTests=[...offlineTests.filter(x=>x!==restartTest),contract.tooling_path,
    ...['merchant-source-harness.mjs','refine-source-harness.mjs','kafra-source-harness.mjs',
      'test-merchant-command-cas.mjs','test-merchant-native.cpp','test-refine-native.cpp','test-kafra-native.cpp']
      .map(x=>'tools/pa-command-contract/'+x)].sort();
  check(b.tests_run?.length===expectedTests.length &&
    JSON.stringify(b.tests_run.map(x=>x.test_suite).sort())===JSON.stringify(expectedTests),
    'KRM_NATIVE_REGRESSION_COVERAGE_INVALID');
  check(b.schema_version === 'native-build-v1' && b.native_git_sha === KRM.native.accepted_source_sha &&
    b.canonical_repository === KRM.native.repository &&
    b.canonical_branch === KRM.native.release_ref.slice('refs/heads/'.length) &&
    b.build_configuration === 'Release x64' && b.source_tree_state === 'CLEAN' &&
    b.tests_result === 'PASS' && b.toolchain?.version && b.built_at &&
    path.resolve(b.source_root) === path.resolve(nativeRoot), 'KRM_NATIVE_BUILD_IDENTITY_INVALID');
  for (const ref of [b.build_log,...(b.tests_run || []).map(x=>x.receipt)])
    check(ref && sameHash(digest(boundedPath(base,ref.path)),ref.sha256),'KRM_NATIVE_BUILD_EVIDENCE_CHANGED');
  const names = ['char-server.exe','login-server.exe','map-server.exe'];
  check(b.artifacts?.length === 3 && JSON.stringify(b.artifacts.map(x=>x.path).sort()) === JSON.stringify(names) &&
    b.artifacts.every(x=>sameHash(digest(boundedPath(nativeRoot,x.path)),x.sha256)) &&
    sameHash(b.binary_sha256,b.artifacts.find(x=>x.path==='map-server.exe').sha256),
    'KRM_NATIVE_BUILD_ARTIFACT_CHANGED');
  check(b.tests_run?.length > 0 && b.tests_run.every(x=>x.result==='PASS'),
    'KRM_NATIVE_REGRESSION_REQUIRED');
  const config = b.config_artifacts?.[0];
  check(b.config_artifacts?.length === 1 && config.source_path==='conf/persistent_agent_commands.json' &&
    config.source_git_sha===b.native_git_sha &&
    config.source_blob_oid===git(nativeRoot,'rev-parse','HEAD:conf/persistent_agent_commands.json') &&
    sameHash(digest(boundedPath(nativeRoot,config.source_path)),config.sha256),
    'KRM_NATIVE_COMMAND_CONTRACT_CHANGED');
  return b;
}
