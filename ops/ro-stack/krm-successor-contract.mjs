import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KRM, assertKrmTuple,krmAdditiveSqlRetention,krmDigest,krmNativeConfigPaths } from './krm-release-identity.mjs';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { verifyWebReceipt, git } from './web-complete-manifest.mjs';

const historicalKrm=KRM;
const check = (ok, code) => { if (!ok) throw Error(code); };
const sameHash = (a,b) => /^[a-f0-9]{64}$/i.test(a || '') && a.toLowerCase() === String(b).toLowerCase();
const reusableBuilderSources=new Set(['scripts/build-native-candidate.py',
  'scripts/test-krm-native-release.ps1','scripts/krm-native-restart-contract.ps1']);
export function validateKrmBuilderCheckoutReuse({file,expectedSha256,expectedBlob,
  historicalBlob,checkoutBlob,historicalBytes,checkoutBytes}) {
  check(reusableBuilderSources.has(file),'KRM_BUILDER_REUSE_SCOPE_INVALID');
  check(/^[a-f0-9]{40}$/.test(expectedBlob||'') && historicalBlob===expectedBlob &&
    checkoutBlob===expectedBlob,'KRM_BUILDER_REUSE_BLOB_CHANGED');
  check(Buffer.isBuffer(historicalBytes) && Buffer.isBuffer(checkoutBytes) &&
    sameHash(krmDigest(historicalBytes),expectedSha256),'KRM_BUILDER_HISTORY_BYTES_CHANGED');
  // This exception belongs only to reused builder source. Historical bytes,
  // payloads, config, SQL, manifests and receipts retain their exact digests.
  const normalize=bytes=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
    .decode(bytes).replace(/\r\n/g,'\n');
  let identical=false;
  try { identical=normalize(historicalBytes)===normalize(checkoutBytes); } catch {}
  check(identical,'KRM_BUILDER_CHECKOUT_CONTENT_CHANGED');
  return true;
}
export function validateKrmNativeBuildReuse(contract,build,buildHash,originalContract) {
  const reuse=contract.native_build_reuse,equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  check(reuse?.schema_version==='krm-native-build-reuse-v1' && contract.rollover?.native_mode==='ADOPT' &&
    reuse.native_sha===contract.native.accepted_source_sha && build.native_git_sha===reuse.native_sha &&
    contract.rollover.predecessor.release.native_sha===reuse.native_sha &&
    sameHash(reuse.build_receipt_sha256,buildHash) && equal(reuse.tooling,build.build_tooling) &&
    path.isAbsolute(reuse.tooling_root),'KRM_NATIVE_BUILD_REUSE_IDENTITY_CHANGED');
  check(equal(originalContract.native,contract.native) && equal(originalContract.native_build,contract.native_build) &&
    equal(build.native_build,contract.native_build) && equal(originalContract.sql,contract.sql) &&
    originalContract.tooling_ref===reuse.tooling.ref,'KRM_NATIVE_BUILD_REUSE_INPUTS_CHANGED');
  return reuse;
}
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
export function verifyKrmRollbackBackups(root, rollback, manifest,KRM=historicalKrm) {
  assertKrmTuple(manifest,KRM);
  check(JSON.stringify(rollback?.additive_sql_retention||null)===JSON.stringify(krmAdditiveSqlRetention(KRM)),
    'KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
  const recovery=!!rollback?.predecessor_bundle_sha256,predecessor=KRM.rollover?.predecessor;
  const expected=recovery?{
    web_sha:predecessor?.release.web_sha,native_sha:predecessor?.release.native_sha,
    receipt:'.local/ro-stack/krm-transactions/'+predecessor?.transaction_id+'/journal.json',
    receipt_sha256:predecessor?.journal_sha256
  }:KRM.baseline;
  if(recovery)check(sameHash(rollback.predecessor_bundle_sha256,predecessor?.bundle_sha256),'KRM_ROLLBACK_PREDECESSOR_INVALID');
  const payload=[...manifest.files,...(manifest.removed_files||[]).map(r=>({path:r.path,production_preimage:'PRESENT',production_preimage_sha256:r.before_sha256}))];
  check(rollback?.schema_version === 'krm-rollback-contract-v1' &&
    rollback.previous_web_sha === expected.web_sha &&
    rollback.previous_native_sha === expected.native_sha &&
    rollback.sql === KRM.rollback.sql && rollback.automatic_destructive_sql === false,
    'KRM_ROLLBACK_IDENTITY_INVALID');
  const nativePaths=['char-server.exe','login-server.exe','map-server.exe',...krmNativeConfigPaths(KRM)]
    .map(x=>'.local/ro-stack/rathena/'+x).sort();
  check(rollback.native_preimages?.length===nativePaths.length &&
    JSON.stringify(rollback.native_preimages.map(x=>x.path).sort())===JSON.stringify(nativePaths) &&
    rollback.previous_receipt?.path===expected.receipt &&
    sameHash(rollback.previous_receipt.sha256,expected.receipt_sha256) &&
    rollback.web_preimages?.length===payload.length && manifest.files.length>0,
    'KRM_ROLLBACK_COVERAGE_INVALID');
  const byPath=new Map(rollback.web_preimages.map(x=>[x.path,x]));
  check(byPath.size===payload.length && payload.every(row=>{
    const back=byPath.get(row.path);
    return back && (row.production_preimage==='ABSENT'
      ? back.action==='REMOVE_CREATED_PATH' && back.sha256===null
      : back.action==='RESTORE_PREIMAGE' && sameHash(back.sha256,row.production_preimage_sha256));
  }),'KRM_ROLLBACK_COVERAGE_INVALID');
  if(recovery)check(rollback.config_preimages?.length===(KRM.rollover?.hub_package?10:2) &&
    rollback.config_preimages[0].path===KRM.rollover.config.path &&
    sameHash(rollback.config_preimages[0].sha256,KRM.rollover.config.preimage_sha256) &&
    rollback.config_preimages[1].path===KRM.rollover.config.launcher_path &&
    sameHash(rollback.config_preimages[1].sha256,byPath.get(KRM.rollover.config.launcher_path)?.sha256) &&
    (!KRM.rollover?.hub_package || rollback.config_preimages.slice(2).every((row,i)=>{
      const expected=KRM.rollover.hub_package.targets[i];
      return row.path===expected.path && (expected.preimage_sha256===null
        ? row.action==='REMOVE_CREATED_PATH' && row.sha256===null
        : row.action==='RESTORE_PREIMAGE' && sameHash(row.sha256,expected.preimage_sha256));
    })),
    'KRM_CONFIG_ROLLBACK_COVERAGE_INVALID');
  const rows = [...rollback.native_preimages.filter(x=>x.sha256!==null),...rollback.web_preimages.filter(x=>x.action==='RESTORE_PREIMAGE'),
    ...(rollback.config_preimages||[]).filter(x=>x.action==='RESTORE_PREIMAGE')];
  check(rows.every(row => row.backup_path && sameHash(digest(boundedPath(root,row.backup_path)),row.sha256)),
    'KRM_ROLLBACK_BACKUP_UNVERIFIED');
  check(rollback.web_preimages.every(row => ['RESTORE_PREIMAGE','REMOVE_CREATED_PATH'].includes(row.action) &&
    (row.action!=='REMOVE_CREATED_PATH' || row.sha256===null)), 'KRM_ROLLBACK_ACTION_INVALID');
  check((rollback.config_preimages||[]).every(row => ['RESTORE_PREIMAGE','REMOVE_CREATED_PATH'].includes(row.action) &&
    (row.action!=='REMOVE_CREATED_PATH' || row.sha256===null)), 'KRM_CONFIG_ROLLBACK_ACTION_INVALID');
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

// Parent-owned integration proposal. Insert this helper before inspectKrmNativeBuild,
// then add the dispatch shown in native-builder-integration.md to its first line.
// Uses the existing module's fs/path/fileURLToPath/git/KRM/readJson/digest/boundedPath/check/sameHash.
export function assertKrmCombatBuildCoverage(profile,KRM=historicalKrm) {
  if(KRM.sql.length<=3)return;
  check(KRM.sql.length===4 && KRM.sql[3].path==='sql-files/upgrades/upgrade_20260928_combat_observation.sql' &&
    Array.isArray(profile?.combat_tests) && profile.combat_tests.length>0,'KRM_COMBAT_OBSERVATION_BUILD_REQUIRED');
  const focused=profile.focused_tests?.filter(x=>profile.combat_tests.includes(x.test))||[];
  check(focused.length===profile.combat_tests.length &&
    ['src/map/status.cpp','src/map/mob.cpp','src/map/persistent_agent.cpp'].every(p=>focused.some(x=>x.inputs?.includes(p))),
    'KRM_COMBAT_OBSERVATION_SOURCE_COVERAGE_REQUIRED');
}
function inspectKrmDirectNativeBuild(buildFile, nativeRoot,KRM=historicalKrm) {
  const legacy='8382039d762786ede1cbfef4a46297c2042aaf60';
  const approachSha='336b19bd0893eb16727f120d0058abc90e194d91';
  const restart='tools/pa-restart-restore/Test-PaRestartRestore.ps1';
  const approach='tools/pa-command-contract/test-service-approach.py';
  const restartOid='3d7bfc8faa2afaf640891734a6727294594eed25';
  const restartHash='C161414A281C843458885C3B3DCC544A87806BA6DCBB8A8249C5A9374CF610AD';
  const offline=[
    'tools/pa-command-contract/Test-PaCommandContract.ps1',
    'tools/pa-command-contract/build-and-test-pa-contract.ps1',
    'tools/pa-quarantine-idle-recovery/build-and-test.ps1',restart,
    'tools/pa-command-contract/Test-M1CanonicalSource.ps1',
    'tools/pa-command-contract/Test-M1AmmoBlockedSource.ps1',
    'tools/pa-post-warp-observation/Test-NonConsumableAmmo.ps1',
    'tools/pa-post-warp-observation/Test-PostWarpObservation.ps1',
    'tools/pa-fly-rejection/build-and-test-fly-rejection.ps1',
    'tools/pa-recovery-policy/build-and-test-recovery-policy.ps1',
    'tools/pa-auto-farm-target/test-auto-farm-target-acquisition.mjs',
    'tools/pa-supply-recovery/test-supply-recovery.mjs','C++ M1 supply policy'];
  const domains=['merchant-source-harness.mjs','refine-source-harness.mjs','kafra-source-harness.mjs',
    'test-merchant-command-cas.mjs','test-merchant-native.cpp','test-refine-native.cpp','test-kafra-native.cpp']
    .map(x=>'tools/pa-command-contract/'+x);
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const setEqual=(a,b)=>Array.isArray(a)&&a.length===b.length&&equal([...a].sort(),[...b].sort());
  const logName=test=>test==='C++ M1 supply policy'?'m1-policy.log':path.basename(test)+'.log';
  const p=KRM.native_build,sha=KRM.native.accepted_source_sha;
  assertKrmCombatBuildCoverage(p,KRM);
  check(sha!==legacy&&/^[a-f0-9]{40}$/.test(sha)&&p?.schema_version===1&&p.profile==='NATIVE_SOURCE_DIRECT_PASS'&&
    p.source_sha===sha&&p.release_ref===KRM.native.release_ref&&/^refs\/heads\/[A-Za-z0-9_./-]+$/.test(p.release_ref),
    'KRM_NATIVE_BUILD_PROFILE_REQUIRED');
  check(p.restart_contract?.source_path===restart&&p.restart_contract.source_blob_oid===restartOid&&
    p.restart_contract.sha256===restartHash&&p.restart_contract.checks===41,'KRM_DIRECT_RESTART_CONTRACT_CHANGED');
  check(Array.isArray(p.focused_tests)&&p.focused_tests.length>0,'KRM_FOCUSED_COVERAGE_INVALID');
  const focused=p.focused_tests.map(x=>x.test),all=[...offline,...domains,...focused];
  check(new Set(all).size===all.length&&new Set(all.map(logName)).size===all.length,'KRM_FOCUSED_COVERAGE_INVALID');
  check(new Set(p.focused_tests.map(x=>x.output)).size===focused.length&&p.focused_tests.every(x=>
    setEqual(Object.keys(x),['test','runner','inputs','output','artifacts','pass_marker'])&&
    /^tools\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(py|ps1|mjs)$/.test(x.test)&&
    x.runner===({'.py':'python-output','.ps1':'powershell','.mjs':'node'})[path.extname(x.test)]&&
    /^[a-z0-9][a-z0-9-]*$/.test(x.output)&&Array.isArray(x.inputs)&&x.inputs.includes(x.test)&&
    new Set(x.inputs).size===x.inputs.length&&x.inputs.every(n=>/^(tools|src|sql-files)\/[A-Za-z0-9_./-]+$/.test(n)&&!n.split('/').includes('..'))&&
    Array.isArray(x.artifacts)&&new Set(x.artifacts).size===x.artifacts.length&&
    x.artifacts.every(n=>/^[A-Za-z0-9_.-]+$/.test(n)&&!['.','..'].includes(n))&&
    typeof x.pass_marker==='string'&&x.pass_marker&&!/[\r\n]/.test(x.pass_marker)), 'KRM_FOCUSED_TEST_INVALID');
  const a=p.focused_tests.find(x=>x.test===approach);
  check(a?.runner==='python-output'&&a.pass_marker==='SERVICE_APPROACH_CHECKS 20 FAILURES 0'&&
    a.inputs.includes('tools/pa-command-contract/test-service-approach.cpp')&&
    ['result.json','tests.log','compile.log','compile.cmd','service-approach-extracted.cpp','service-approach-test.exe','test.obj']
      .every(x=>a.artifacts.includes(x)), 'KRM_APPROACH_COVERAGE_REQUIRED');
  check(Array.isArray(p.combat_tests)&&new Set(p.combat_tests).size===p.combat_tests.length&&
    p.combat_tests.every(x=>focused.includes(x)&&x!==approach)&&(sha===approachSha||p.combat_tests.length>0),
    'KRM_COMBAT_COVERAGE_REQUIRED');
  check(buildFile&&fs.existsSync(buildFile),'KRM_NATIVE_BUILD_RECEIPT_REQUIRED');
  const b=readJson(buildFile),base=path.dirname(buildFile),toolingRoot=fileURLToPath(new URL('../../',import.meta.url));
  check(equal(b.native_build,p),'KRM_NATIVE_BUILD_PROFILE_CHANGED');
  check(b.schema_version==='native-build-v1'&&b.native_git_sha===sha&&b.canonical_repository===KRM.native.repository&&
    b.canonical_branch===p.release_ref.slice(11)&&b.build_configuration==='Release x64'&&b.source_tree_state==='CLEAN'&&
    b.tests_result==='PASS'&&b.toolchain?.version&&b.built_at&&path.resolve(b.source_root)===path.resolve(nativeRoot)&&
    b.binary_path==='source/map-server.exe'&&b.remote?.private===true&&
    b.remote.repository==='amadiz1988-boop/ghost-island-rathena'&&b.remote.branch==='main', 'KRM_NATIVE_BUILD_IDENTITY_INVALID');
  check(git(nativeRoot,'rev-parse','HEAD')===sha&&git(nativeRoot,'remote','get-url','origin')===KRM.native.repository&&
    !git(nativeRoot,'status','--porcelain=v1','--untracked-files=all')&&
    git(nativeRoot,'ls-remote','--exit-code','origin',p.release_ref).split(/\s/)[0]===sha,'KRM_NATIVE_SOURCE_CHANGED');
  git(nativeRoot,'merge-base','--is-ancestor',approachSha,sha);
  const tooling=b.build_tooling,head=git(toolingRoot,'rev-parse','HEAD');
  const reuse=KRM.native_build_reuse?validateKrmNativeBuildReuse(KRM,b,digest(buildFile),
    readJson(boundedPath(KRM.native_build_reuse.tooling_root,'docs/project-control/ci824-krm-release-contract.json'))):null;
  const buildToolingRoot=reuse?reuse.tooling_root:toolingRoot;
  const toolingPaths=['scripts/build-native-candidate.py','scripts/test-krm-native-release.ps1',
    'scripts/krm-native-restart-contract.ps1','docs/project-control/ci824-krm-release-contract.json'];
  check(tooling?.ref===(reuse?reuse.tooling.ref:KRM.tooling_ref)&&tooling.source_tree_state==='CLEAN'&&/^[a-f0-9]{40}$/.test(tooling.git_sha||'')&&
    tooling.pushed_sha===tooling.git_sha&&tooling.repository===KRM.web.repository,'KRM_BUILD_TOOLING_IDENTITY_CHANGED');
  check(git(toolingRoot,'remote','get-url','origin')===KRM.web.repository&&
    git(toolingRoot,'ls-remote','--exit-code','origin',KRM.tooling_ref).split(/\s/)[0]===head,'KRM_BUILD_TOOLING_NOT_PUSHED');
  git(toolingRoot,'merge-base','--is-ancestor',tooling.git_sha,head);
  if(reuse)check(git(buildToolingRoot,'rev-parse','HEAD')===tooling.git_sha &&
    git(buildToolingRoot,'remote','get-url','origin')===KRM.web.repository &&
    !git(buildToolingRoot,'status','--porcelain=v1','--untracked-files=all') &&
    git(buildToolingRoot,'ls-remote','--exit-code','origin',tooling.ref).split(/\s/)[0]===tooling.git_sha,
    'KRM_ORIGINAL_BUILD_TOOLING_CHANGED');
  check(setEqual(tooling.files?.map(x=>x.path),toolingPaths)&&tooling.files.every(x=>{
    const original=boundedPath(buildToolingRoot,x.path),current=boundedPath(toolingRoot,x.path);
    const historicalBlob=git(toolingRoot,'rev-parse',tooling.git_sha+':'+x.path);
    if(!sameHash(digest(original),x.sha256) || x.source_blob_oid!==historicalBlob ||
      git(toolingRoot,'status','--porcelain=v1','--untracked-files=all','--',x.path))return false;
    if(reuse && x.path==='docs/project-control/ci824-krm-release-contract.json')return true;
    const checkoutBlob=git(toolingRoot,'rev-parse',head+':'+x.path);
    return reuse?validateKrmBuilderCheckoutReuse({file:x.path,expectedSha256:x.sha256,
      expectedBlob:x.source_blob_oid,historicalBlob,checkoutBlob,
      historicalBytes:fs.readFileSync(original),checkoutBytes:fs.readFileSync(current)}):
      x.source_blob_oid===checkoutBlob && sameHash(digest(current),x.sha256);
  }), 'KRM_BUILD_TOOLING_BYTES_CHANGED');
  const inputPaths=[...new Set(['tools/canonical-source-validation/run-offline.ps1',...domains,
    ...offline.filter(x=>x!=='C++ M1 supply policy'),'tools/pa-command-contract/test-m1-supply-policy.cpp',
    ...p.focused_tests.flatMap(x=>x.inputs)])].sort();
  const source=b.source_identity;
  check(source?.source_sha===sha&&source.release_ref===p.release_ref&&
    source.source_tree_oid===git(nativeRoot,'rev-parse',sha+'^{tree}')&&setEqual(source.inputs?.map(x=>x.path),inputPaths)&&
    source.inputs.every(x=>sameHash(digest(boundedPath(nativeRoot,x.path)),x.sha256)&&
      x.source_blob_oid===git(nativeRoot,'rev-parse',sha+':'+x.path)&&
      x.source_blob_oid===git(nativeRoot,'hash-object','--no-filters',x.path)), 'KRM_SOURCE_TEST_INPUTS_CHANGED');
  const c=b.test_contract, restartInput=source.inputs.find(x=>x.path===restart);
  check(c?.identity==='NATIVE_SOURCE_DIRECT_PASS'&&c.repository===KRM.native.repository&&c.ref===p.release_ref&&
    c.source_commit===sha&&c.product_sha===sha&&c.source_path===restart&&c.path==='source/'+restart&&
    c.provenance==='CANONICAL_NATIVE_SOURCE'&&c.checks===41&&c.source_blob_oid===restartOid&&
    sameHash(c.sha256,restartHash)&&restartInput.source_blob_oid===restartOid&&sameHash(restartInput.sha256,restartHash)&&
    sameHash(digest(boundedPath(base,c.path)),restartHash)&&!('tooling_path' in c)&&!('source_parent' in c),
    'KRM_DIRECT_RESTART_CONTRACT_CHANGED');
  const verifyRef=(ref,expected)=>{
    check(ref&&ref.path===expected&&sameHash(digest(boundedPath(base,expected)),ref.sha256),'KRM_NATIVE_BUILD_EVIDENCE_CHANGED');
  };
  const readLog=relative=>{
    const bytes=fs.readFileSync(boundedPath(base,relative));
    return new TextDecoder(bytes[0]===0xff&&bytes[1]===0xfe?'utf-16le':'utf-8',{fatal:true}).decode(bytes)
      .replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
  };
  const jsonEvidence=relative=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(boundedPath(base,relative))));
  const resultSet=(rows,expected)=>setEqual(rows?.map(x=>x.test),expected)&&rows.every(x=>x.exitCode===0);
  const original=b.original_regression;
  check(original?.result==='PASS'&&original.classification==='CANONICAL_DIRECT_PASS'&&original.exit_code===0&&
    original.test_suite===restart,'KRM_DIRECT_REGRESSION_REQUIRED');
  verifyRef(original.receipt,'tests/'+logName(restart));verifyRef(original.results,'tests/results.json');
  verifyRef(original.runner_log,'regression.log');
  const lines=readLog(original.receipt.path);
  check(lines.at(-1)==='PA_RESTART_RESTORE_PASS checks=41'&&lines.filter(x=>x.startsWith('PASS ')).length===41&&
    !lines.some(x=>x.startsWith('FAIL ')), 'KRM_DIRECT_RESTART_OUTPUT_INVALID');
  check(setEqual(b.tests_run?.map(x=>x.test_suite),all)&&b.tests_run.every(x=>x.result==='PASS'),'KRM_NATIVE_REGRESSION_COVERAGE_INVALID');
  b.tests_run.forEach(x=>verifyRef(x.receipt,'tests/'+logName(x.test_suite)));
  verifyRef(b.build_log,'build.log');
  const manifest=b.test_manifest;
  check(manifest?.schema_version===1&&equal(manifest.required_suites,all)&&
    resultSet(manifest.focused_results,focused),'KRM_TEST_MANIFEST_INVALID');
  check(setEqual(manifest.results?.map(x=>x.path),['tests/results.json','tests/krm-results.json'])&&
    setEqual(manifest.runner_logs?.map(x=>x.path),['regression.log','krm-regression.log']),'KRM_TEST_MANIFEST_INVALID');
  [...manifest.results,...manifest.runner_logs].forEach(x=>verifyRef(x,x.path));
  check(resultSet(jsonEvidence('tests/results.json'),offline)&&resultSet(jsonEvidence('tests/krm-results.json'),domains),
    'KRM_DIRECT_REGRESSION_FAILED');
  const focusedArtifacts=p.focused_tests.flatMap(x=>x.artifacts.map(n=>'tests/'+x.output+'/'+n));
  const compiled=['m1-policy','merchant','refine','kafra'].flatMap(n=>['.exe','.obj'].map(s=>'tests/'+n+s));
  const stderr=domains.filter(x=>x.endsWith('.mjs')).map(x=>'tests/'+path.basename(x)+'.log.stderr');
  check(setEqual(manifest.focused_artifacts?.map(x=>x.path),focusedArtifacts)&&
    setEqual(manifest.compiled_artifacts?.map(x=>x.path),compiled)&&
    setEqual(manifest.stderr_artifacts?.map(x=>x.path),stderr),'KRM_TEST_ARTIFACT_COVERAGE_INVALID');
  [...manifest.focused_artifacts,...manifest.compiled_artifacts,...manifest.stderr_artifacts].forEach(x=>verifyRef(x,x.path));
  for(const row of p.focused_tests){
    const lines=readLog('tests/'+logName(row.test));
    check(lines.filter(x=>x===row.pass_marker).length===1&&!lines.some(x=>x.startsWith('FAIL ')), 'KRM_FOCUSED_PASS_MARKER_MISSING');
  }
  const approachResult=jsonEvidence('tests/'+a.output+'/result.json');
  check(approachResult.result==='PASS'&&approachResult.baseline===false&&approachResult.runtime_started===false&&
    sameHash(approachResult.source_sha256,digest(boundedPath(nativeRoot,'src/map/persistent_agent.cpp')))&&
    sameHash(approachResult.generated_sha256,digest(boundedPath(base,'tests/'+a.output+'/service-approach-extracted.cpp'))),
    'KRM_APPROACH_RESULT_INVALID');
  const names=['char-server.exe','login-server.exe','map-server.exe'];
  check(setEqual(b.artifacts?.map(x=>x.path),names)&&b.artifacts.every(x=>
    sameHash(digest(boundedPath(nativeRoot,x.path)),x.sha256))&&
    sameHash(b.binary_sha256,b.artifacts.find(x=>x.path==='map-server.exe').sha256),'KRM_NATIVE_BUILD_ARTIFACT_CHANGED');
  const configPaths=krmNativeConfigPaths(KRM);
  check(setEqual(b.config_artifacts?.map(r=>r.source_path),configPaths),'KRM_NATIVE_COMMAND_CONTRACT_CHANGED');
  for(const config of b.config_artifacts){const configPath=config.source_path;check(config.candidate_package_path==='source/'+configPath&&
    config.source_git_sha===sha&&config.source_blob_oid===git(nativeRoot,'rev-parse',sha+':'+configPath)&&
    config.source_blob_oid===git(nativeRoot,'hash-object','--no-filters',configPath)&&
    sameHash(config.sha256,digest(boundedPath(nativeRoot,configPath))), 'KRM_NATIVE_COMMAND_CONTRACT_CHANGED');}
  return b;
}

export function inspectKrmNativeBuild(buildFile, nativeRoot,KRM=historicalKrm) {
  if (KRM.native.accepted_source_sha !== '8382039d762786ede1cbfef4a46297c2042aaf60')
    return inspectKrmDirectNativeBuild(buildFile, nativeRoot,KRM);
  check(!KRM.native_build || (KRM.native_build.profile === 'LEGACY_838_STALE_TEST' &&
    Object.keys(KRM.native_build).length === 1), 'KRM_LEGACY_PROFILE_CHANGED');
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
