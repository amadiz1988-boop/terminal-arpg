import { expandNativeSource } from '../../scripts/lib/pa-source.mjs';
import { nativeFunctionSource } from '../../scripts/lib/pa-source.mjs';
import fs from 'node:fs';
import {importScopedNativeBuild} from './krm-scoped-native-build.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KRM, G112_NATIVE_SHA, assertKrmTuple,krmAdditiveSqlRetention,krmDigest,krmNativeConfigPaths,krmServiceHistoryIndex } from './krm-release-identity.mjs';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { verifyWebReceipt, git } from './web-complete-manifest.mjs'; import { verifyReleasePin } from './krm-release-pin.mjs';
import { sourceBlob } from './post-debt-eol-proof.mjs';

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
export function krmNativeRollbackRows(rows) {
  const unique=new Map();
  for(const row of rows||[]) {
    const previous=unique.get(row.path);
    if(previous)check(sameHash(previous.sha256,row.sha256) &&
      (previous.action??'RESTORE_PREIMAGE')==='RESTORE_PREIMAGE' &&
      (row.action??'RESTORE_PREIMAGE')==='RESTORE_PREIMAGE','KRM_ROLLBACK_COVERAGE_INVALID');
    else unique.set(row.path,row);
  }
  return [...unique.values()];
}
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
  const nativeRows=krmNativeRollbackRows(rollback.native_preimages);
  check(nativeRows.length===nativePaths.length &&
    JSON.stringify(nativeRows.map(x=>x.path).sort())===JSON.stringify(nativePaths) &&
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
  check(authority.release_commit!==undefined ? verifyReleasePin(root,authority) : // G8L-169 exact immutable pin
    git(root,'ls-remote','--exit-code','origin',authority.release_ref).split(/\s/)[0]===authority.accepted_source_sha, 'KRM_RELEASE_REF_CHANGED');
  return true;
}

// Parent-owned integration proposal. Insert this helper before inspectKrmNativeBuild,
// then add the dispatch shown in native-builder-integration.md to its first line.
// Uses the existing module's fs/path/fileURLToPath/git/KRM/readJson/digest/boundedPath/check/sameHash.
export function assertKrmCombatBuildCoverage(profile,KRM=historicalKrm) {
  if(KRM.sql.length<=3)return;
  check((KRM.sql.length===4 || krmServiceHistoryIndex(KRM)) && KRM.sql[3].path==='sql-files/upgrades/upgrade_20260928_combat_observation.sql' &&
    Array.isArray(profile?.combat_tests) && profile.combat_tests.length>0,'KRM_COMBAT_OBSERVATION_BUILD_REQUIRED');
  const focused=profile.focused_tests?.filter(x=>profile.combat_tests.includes(x.test))||[];
  check(focused.length===profile.combat_tests.length &&
    ['src/map/status.cpp','src/map/mob.cpp','src/map/persistent_agent.cpp'].every(p=>focused.some(x=>x.inputs?.includes(p))),
    'KRM_COMBAT_OBSERVATION_SOURCE_COVERAGE_REQUIRED');
}
export function krmDirectBuildProfile(KRM=historicalKrm) {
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
  return {legacy,approachSha,restart,approach,restartOid,restartHash,offline,domains,equal,setEqual,logName,p,sha,focused,all,a};
}
function inspectKrmDirectNativeBuild(buildFile, nativeRoot,KRM=historicalKrm) {
  check(buildFile&&fs.existsSync(buildFile),'KRM_NATIVE_BUILD_RECEIPT_REQUIRED');
  const b=readJson(buildFile),base=path.dirname(buildFile),toolingRoot=fileURLToPath(new URL('../../',import.meta.url));
  if(b.evidence_kind==='ACCEPTED_EXISTING_BUILD_REFERENCES_V1')return inspectExistingNativeBuild(b,nativeRoot,KRM);
  const {legacy,approachSha,restart,approach,restartOid,restartHash,offline,domains,equal,setEqual,logName,p,sha,focused,all,a}=krmDirectBuildProfile(KRM);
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

const EXISTING_KIND='ACCEPTED_EXISTING_BUILD_REFERENCES_V1';
const existingRootNames=['NATIVE_SOURCE','BUILD_EVIDENCE','TEST_EVIDENCE','METADATA_SOURCE'];
const importRuntime=['scripts/build-native-candidate.py','ops/ro-stack/krm-successor-contract.mjs'];
function existingRoot(root) {
  check(typeof root==='string' && path.isAbsolute(root) &&
    !path.resolve(root).toLowerCase().split(/[\\/]/).includes('ghost-island-production'), 'KRM_EXISTING_ROOT_INVALID');
  const full=path.resolve(root);let cursor=full;
  while(true){check(!fs.lstatSync(cursor).isSymbolicLink(),'KRM_EXISTING_ROOT_REPARSE');
    const parent=path.dirname(cursor);if(parent===cursor)break;cursor=parent;}
  check(fs.statSync(full).isDirectory() && fs.realpathSync.native(full).toLowerCase()===full.toLowerCase(),
    'KRM_EXISTING_ROOT_REPARSE');return full;
}
function existingFile(root,name) {
  check(typeof name==='string' && name && !name.includes('\\') && !name.includes(':') &&
    !path.isAbsolute(name) && name.split('/').every(x=>x && x!=='.' && x!=='..' &&
      x.toLowerCase()!=='ghost-island-production'), 'KRM_EXISTING_PATH_ESCAPE');
  let full=root;for(const part of name.split('/')){full=path.join(full,part);
    check(!fs.lstatSync(full).isSymbolicLink(),'KRM_EXISTING_PATH_REPARSE');}
  check(fs.statSync(full).isFile() && fs.statSync(full).size<=16*2**20 &&
    fs.realpathSync.native(full).toLowerCase()===path.resolve(full).toLowerCase(),'KRM_EXISTING_FILE_INVALID');return full;
}
function existingInput(file,hash) {
  check(typeof file==='string' && path.isAbsolute(file),'KRM_EXISTING_INPUT_REQUIRED');
  const full=existingFile(existingRoot(path.dirname(file)),path.basename(file));
  check(sameHash(digest(full),hash),'KRM_EXISTING_INPUT_HASH');return readJson(full);
}
function existingMetadata(root,createdAt) {
  const sha=git(root,'rev-parse','HEAD');
  check(!git(root,'status','--porcelain=v1','--untracked-files=all'),'KRM_EXISTING_METADATA_DIRTY');
  return {source_root:root,git_sha:sha,source_tree_oid:git(root,'rev-parse','HEAD^{tree}'),
    source_tree_state:'CLEAN',repository:git(root,'remote','get-url','origin'),created_at:createdAt,
    files:importRuntime.map(p=>({path:p,sha256:digest(existingFile(root,p)),
      source_blob_oid:git(root,'rev-parse',sha+':'+p)}))};
}
// References preserve observed build/test receipts. This is not a build, a
// new test run, a release admission, or authorization for a protected read.
const SERVICE_INDEX_NATIVE='bfd4c1a161617e0f55f099e354928cd945bfd74a';
const SERVICE_INDEX_BUILD='C:/Users/Administrator/.codex/builds/g108-service-index-bfd4c1a';
export function serviceIndexBuildObservation(normal,inv,script,sha,nativeRoot,logPath,logHash){
  check(sha===SERVICE_INDEX_NATIVE && sameHash(krmDigest(Buffer.from(script)),
    '66dab67c565c9e9d95db8bfae09449cbaeb6ad00e9fe3b62a783f38fc6f5e91a'),'KRM_SERVICE_BUILD_SCRIPT');
  check(normal.sourceSha===sha && normal.sourceHeadAfter===sha && normal.sourceStatusAfter?.length===0 &&
    normal.exitCode===0 && normal.result==='PASS' && inv.sourceSha===sha && inv.CLUnset===true && inv.TailCLUnset===true &&
    path.resolve(inv.sourceRoot)===nativeRoot && normal.startedUtc===inv.startedUtc &&
    Number.isFinite(Date.parse(normal.startedUtc)) && Date.parse(normal.finishedUtc)>=Date.parse(normal.startedUtc) &&
    path.resolve(logPath)===path.resolve(SERVICE_INDEX_BUILD,'normal-build.log') && inv.msbuildVersion==='17.14.51.32402' &&
    inv.executable==='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/MSBuild/Current/Bin/MSBuild.exe' &&
    JSON.stringify(inv.arguments)===JSON.stringify(['rAthena.sln','/t:Build','/p:Configuration=Release','/p:Platform=x64','/m:2','/nologo','/v:minimal',
      '/p:OutDir='+SERVICE_INDEX_BUILD+'/bin/','/fl','/flp:logfile='+SERVICE_INDEX_BUILD+'/normal-build.log;verbosity=normal']), 'KRM_SERVICE_BUILD_OBSERVATION');
  // Derived interpretation of the pinned actual script and receipts; originals stay byte-identical.
  return {...normal,target:'Build',configuration:'Release|x64',workspace:nativeRoot,charsetOverride:false,
    CLUnset:true,TailCLUnset:true,runtimeStarted:false,productionTouched:false,log:logPath,logSha256:logHash,artifacts:normal.binaries};
}
export function serviceIndexStateRegions(test,previous,current){
  const normalize=s=>s.replace(/^\uFEFF/,'').replaceAll('\r\n','\n');previous=normalize(previous);current=normalize(current);
  const fn=(s,name)=>{const at=s.indexOf(nativeFunctionSource(s,name+'('));check(at>=0,'KRM_SERVICE_REUSE_REGION');
    const start=s.lastIndexOf('\n',at)+1,end=s.indexOf('\n}',at);check(end>at,'KRM_SERVICE_REUSE_REGION');return s.slice(start,end+2);};
  const guard='service_entry_admission';
  check(previous.replace(fn(previous,guard),'')===current.replace(fn(current,guard),''),'KRM_SERVICE_REUSE_UNRELATED_CHANGE');
  const service=['persistent_agent_state_start_service','persistent_agent_state_mark_service_executing','persistent_agent_state_complete_service'];
  const merchant=[...service,'persistent_agent_state_service_uncertain'];
  const storage=['claim','commit','observe','load','unavailable'].map(n=>'persistent_agent_state_storage_'+n);
  const table={
    'tools/pa-command-contract/Test-PaCommandContract.ps1':['persistent_agent_state_start_service'],
    'tools/pa-quarantine-idle-recovery/build-and-test.ps1':['persistent_agent_state_begin_quarantine_idle_recovery'],
    'tools/pa-restart-restore/Test-PaRestartRestore.ps1':['persistent_agent_state_defer_farm','persistent_agent_state_stop_farm'],
    'tools/pa-auto-farm-target/test-auto-farm-target-acquisition.mjs':[], // Reads persistent_agent.cpp only.
    'tools/pa-supply-recovery/test-supply-recovery.mjs':['persistent_agent_state_load_quarantine_recovery','persistent_agent_state_defer_farm'],
    'tools/pa-command-contract/merchant-source-harness.mjs':merchant,'tools/pa-command-contract/test-merchant-native.cpp':merchant,
    'tools/pa-command-contract/refine-source-harness.mjs':service,'tools/pa-command-contract/test-refine-native.cpp':service,
    'tools/pa-command-contract/kafra-source-harness.mjs':storage,'tools/pa-command-contract/test-kafra-native.cpp':storage,
    'tools/pa-command-contract/test-merchant-command-cas.mjs':service,
    'tools/pa-command-contract/test-combat-observation.py':['persistent_agent_combat_maintenance','persistent_agent_combat_record_event'],
    'tools/pa-command-contract/test-combat-observation-sql.py':[...previous.matchAll(/^bool (persistent_agent_(?:combat|life)_\w+)\(/gm)].map(m=>m[1]),
    'tools/pa-command-contract/test-public-chat-observation.py':['persistent_agent_state_confirm_command_result']};
  check(Object.hasOwn(table,test),'KRM_SERVICE_REUSE_UNREVIEWED_HARNESS');
  const regions=table[test].map(name=>{const a=fn(previous,name),b=fn(current,name);check(a===b,'KRM_SERVICE_REUSE_REGION_CHANGED');return {name,sha256:krmDigest(Buffer.from(a))};});
  return {schema_version:'g108-service-index-tested-regions-v1',test,regions,
    invariant_remainder_sha256:krmDigest(Buffer.from(previous.replace(fn(previous,guard),''))),
    excluded_function:guard,affected_test:'tools/pa-command-contract/test-service-entry-abuse.py'};
}
// One observed G112 build, already produced before this importer. Pin original
// evidence rather than fabricating the older G108 invocation/suite format.
export const G112_BUILD_EVIDENCE=Object.freeze({
  receipt:'0959DF3C9DA63736BF30FB9EE4ECFE4967A553B72E30DAE27DCA98B1FAE7BB33',
  log:'6FA4357F9D4B39A43E732566011FF2F9A5AC54C43C60C64CF564A094806742EB',
  result:'4B2D51042767FE6E2CC3CDFB29EAD2D574EBADBF9F1567CE45C3150AA7235616',
  tests:'2C99D11DBFE54F4AEF1C30FE39460F0BC9306B9AAF5E1305A69CF4472364F332',
  baseline:'27B2692C1A0B14281F2CD1E906FA3E2B60A3E301D33C3E187A6D455868167058'
});
export function validateG112RetainedObservation(build,result,tests) {
  check(build.nativeSha===G112_NATIVE_SHA && build.fullSolutionBuild==='PASS Release x64' &&
    build.exitCode===0 && build.cleanTrackedSource===true && build.runtimeStarted===false &&
    build.productionTouched===false && Number.isFinite(Date.parse(build.at)), 'KRM_G112_BUILD_OBSERVATION');
  check(result.result==='PASS' && result.layer==='EXTRACTED_NATIVE_OFFLINE_WORLD_SQL_DOUBLES' &&
    result.runtime_started===false && result.trade_proven===false && result.source_unchanged_during_run===true &&
    sameHash(result.source_sha256,build.inputs?.find(r=>r.path==='src/map/persistent_agent.cpp')?.sha256) &&
    tests.split(/\r?\n/).includes('G112_SUPPLY_HUB checks=59 total=144 failed=0 trade_proven=false') &&
    !/^FAIL/m.test(tests),'KRM_G112_TEST_OBSERVATION');
  return true;
}
function importG112RetainedBuild(i,inputFile,inputHash,{owner,sha,metadata}) {
  const c=i.contract,p=c?.native_build;
  check(i.schema_version==='g112-retained-build-input-v1' && sha===G112_NATIVE_SHA &&
    i.owner_task_id===owner && c?.owner===owner && c.native?.accepted_source_sha===sha &&
    c.native.repository===historicalKrm.native.repository &&
    c.native.release_ref==='refs/heads/codex/g8l112-supply-hub-native' &&
    p?.schema_version===1 && p.profile==='G112_RETAINED_BUILD_V1' && p.source_sha===sha &&
    p.release_ref===c.native.release_ref && Object.keys(p).sort().join(',')===
      'config_paths,profile,release_ref,schema_version,source_sha','KRM_G112_BUILD_PROFILE');
  krmServiceHistoryIndex(c);const configPaths=krmNativeConfigPaths(c);
  const root=existingRoot(i.native_root),tooling=existingRoot(i.metadata_root);
  check(git(root,'rev-parse','HEAD')===sha && !git(root,'status','--porcelain=v1','--untracked-files=all') &&
    git(root,'remote','get-url','origin')===c.native.repository &&
    git(root,'ls-remote','--exit-code','origin',c.native.release_ref).split(/\s/)[0]===sha,
    'KRM_G112_SOURCE_CHANGED');
  git(root,'merge-base','--is-ancestor',SERVICE_INDEX_NATIVE,sha);
  const runtimeDelta=git(root,'diff','--name-only',SERVICE_INDEX_NATIVE,sha,'--','src','conf','npc','sql-files','db').split(/\r?\n/).filter(Boolean).sort();
  check(JSON.stringify(runtimeDelta)===JSON.stringify(['conf/persistent_agent_commands.json','npc/kafras/functions_kafras.txt',
    'src/char/char.cpp','src/common/world_tree_save_point.hpp','src/map/pc.cpp','src/map/pc.hpp',
    'src/map/persistent_agent.cpp','src/map/persistent_agent_attack_skill_condition.hpp'].sort()),'KRM_G112_DELTA_CHANGED');
  const refs=i.evidence;
  check(refs && Object.keys(refs).sort().join(',')===Object.keys(G112_BUILD_EVIDENCE).sort().join(','),'KRM_G112_EVIDENCE_SET');
  const bytes=Object.fromEntries(Object.entries(G112_BUILD_EVIDENCE).map(([key,sha256])=>{
    const ref=refs[key];check(ref && path.isAbsolute(ref.path) && sameHash(ref.sha256,sha256),'KRM_G112_EVIDENCE_IDENTITY');
    const file=existingFile(existingRoot(path.dirname(ref.path)),path.basename(ref.path));
    check(sameHash(digest(file),sha256),'KRM_G112_EVIDENCE_CHANGED');return [key,fs.readFileSync(file)];
  }));
  const normal=JSON.parse(bytes.receipt.toString('utf8').replace(/^\uFEFF/,'')),result=JSON.parse(bytes.result.toString('utf8'));
  validateG112RetainedObservation(normal,result,bytes.tests.toString('utf8'));
  const baseline=JSON.parse(bytes.baseline.toString('utf8'));
  check(baseline.result==='PROMOTED' && baseline.native_git_sha===SERVICE_INDEX_NATIVE,'KRM_G112_BASELINE');
  const inputs=normal.inputs.map(row=>{const full=existingFile(root,row.path);
    check(sameHash(digest(full),row.sha256),'KRM_G112_SOURCE_BYTES_CHANGED');
    const oid=git(root,'rev-parse',sha+':'+row.path);
    check(git(root,'hash-object','--path='+row.path,full)===oid,'KRM_G112_SOURCE_BLOB_CHANGED');
    return {...row,source_blob_oid:oid};});
  const artifacts=['char-server.exe','login-server.exe','map-server.exe'].map(name=>{
    const file=existingFile(root,name),r=normal.products.find(x=>path.resolve(x.path)===path.resolve(file));
    check(r && sameHash(digest(file),r.sha256) && fs.statSync(file).size===r.bytes,'KRM_G112_BINARY_CHANGED');
    return {path:name,sha256:r.sha256,size:r.bytes};
  });
  const configs=configPaths.map(name=>{const file=existingFile(root,name),oid=git(root,'rev-parse',sha+':'+name);
    check(git(root,'hash-object','--path='+name,file)===oid,'KRM_G112_CONFIG_CHANGED');
    return {source_path:name,candidate_package_path:'source/'+name,source_git_sha:sha,
      source_blob_oid:oid,sha256:digest(file),size:fs.statSync(file).size};});
  const producer=existingMetadata(tooling,metadata?.created_at||new Date().toISOString());
  check(producer.repository===c.web.repository && sameHash(digest(existingFile(tooling,'ops/ro-stack/krm-successor-contract.mjs')),
    digest(fileURLToPath(import.meta.url))) && (!metadata || JSON.stringify(metadata)===JSON.stringify(producer)),
    'KRM_G112_METADATA_CHANGED');
  return {schema_version:'native-build-v1',evidence_kind:EXISTING_KIND,receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:sha,canonical_repository:c.native.repository,canonical_branch:c.native.release_ref.slice(11),
    native_build:p,source_root:root,build_configuration:'Release x64',built_at:normal.at,binary_path:'NATIVE_SOURCE/map-server.exe',
    binary_sha256:artifacts.find(r=>r.path==='map-server.exe').sha256,artifacts,config_artifacts:configs,
    source_identity:{source_sha:sha,source_tree_oid:git(root,'rev-parse',sha+'^{tree}'),inputs},
    tests_run:[{test_suite:'G112_SUPPLY_HUB',result:'PASS',checks:144,layer:result.layer,receipt:refs.result}],tests_result:'PASS',
    test_applicability:[{disposition:'REUSE_ACCEPTED_UNCHANGED_BASELINE',source_sha:SERVICE_INDEX_NATIVE,receipt:refs.baseline,
      changed_runtime_paths:runtimeDelta,live_acceptance:'NOT_RUN'}],metadata_producer:producer,
    original_build:{references:refs,source_sha:sha,toolchain:{version_status:'NOT_RECORDED_IN_RECEIPT'},canonical_builder_executed:false},
    input_identity:{path:path.resolve(inputFile),sha256:inputHash},native_rebuilt:false,binaries_copied:false,
    tests_executed_by_importer:false,production_touched:false};
}
export function importExistingNativeBuild(inputFile,inputHash,{owner,sha,metadata=null}={}) {
  const i=existingInput(inputFile,inputHash),c=i.contract;
  if(i.schema_version==='krm-scoped-native-build-input-v1')return importScopedNativeBuild(i,inputFile,inputHash,{owner,sha,metadata});
  if(i.schema_version==='g112-retained-build-input-v1')return importG112RetainedBuild(i,inputFile,inputHash,{owner,sha,metadata});
  check(i.schema_version==='krm-existing-native-build-input-v1' && typeof owner==='string' && owner &&
    i.owner_task_id===owner && c?.owner===owner,'KRM_EXISTING_OWNER');
  check(c.native?.accepted_source_sha===sha && c.native.repository===historicalKrm.native.repository,
    'KRM_EXISTING_SOURCE');
  const {p,all,focused,offline,domains,restart,restartOid,restartHash}=krmDirectBuildProfile(c);
  const serviceIndex=sha===SERVICE_INDEX_NATIVE;
  check(JSON.stringify(p.config_paths)===JSON.stringify(['conf/persistent_agent_commands.json',
    'conf/card_synthesis_pools.json','conf/world_tree_job_change.json']),'KRM_EXISTING_CONFIG_PROFILE');
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b),set=(a,b)=>Array.isArray(a)&&a.length===b.length&&
    eq([...a].sort(),[...b].sort());
  const job='tools/pa-command-contract/test-job-change.py';
  const entry='tools/pa-command-contract/test-service-entry.py',retained=p.retained_output_contract;
  const admission='tools/pa-command-contract/test-service-entry-abuse.py',refine='tools/pa-command-contract/test-refine-fixture.py';
  const current=p.current_evidence_contract,testIdentity=i.test_source_identity;
  const testPaths=['tools/pa-command-contract/build-and-test-pa-contract.ps1',
    'tools/pa-command-contract/refine-source-harness.mjs','tools/pa-command-contract/test-merchant-native.cpp',
    'tools/shared-service-hub/run_cpp_contract_test.py','tools/shared-service-hub/test_hub_package.py'];
  const testSha=testIdentity?.source_sha||sha;
  if(current)check(retained && set(Object.keys(current),['schema_version','source_sha','harnesses']) &&
    current.schema_version==='g108-current-evidence-v1' && current.source_sha===sha &&
    set(current.harnesses?.map(r=>r.path),[admission,refine,refine.replace(/\.py$/,'.cpp')]) &&
    current.harnesses.every(r=>set(Object.keys(r),['path','sha256','source_blob_oid'])),
    'KRM_EXISTING_CURRENT_EVIDENCE_CONTRACT');
  const storage='tools/pa-command-contract/test-storage-fixture.py',excluded=p.storage_test_applicability;
  if(excluded)check(retained && set(Object.keys(excluded),['schema_version','test','disposition','reason','current_source_sha',
    'recorded_predecessor_source_sha','historical_source_sha','pc_decision','evidence']) &&
    excluded.schema_version==='g108-storage-applicability-v1' && excluded.test===storage &&
    excluded.disposition==='NOT_APPLICABLE_TO_CURRENT_RELEASE' && excluded.current_source_sha===sha &&
    excluded.reason==='HISTORICAL_TEST_ADMIN_CAPABILITY_ABSENT_FROM_RECORDED_PREDECESSOR_AND_CANDIDATE' &&
    excluded.recorded_predecessor_source_sha==='5b8c789e1192d24ccfa75b1fb390116493210735' &&
    excluded.historical_source_sha===historicalKrm.native.accepted_source_sha &&
    excluded.pc_decision==='PC_G108_CURRENT_PROFILE_CORRECTION_20261005','KRM_EXISTING_STORAGE_APPLICABILITY');
  const entryArtifacts=['result.json','tests.log','compile.log','entry-extracted.cpp'];
  const jobArtifacts=['result.json','tests.log','compile.log','test.cpp'];
  if(retained)check(set(Object.keys(retained),['schema_version','source_sha','harnesses']) &&
    retained.schema_version==='g108-native-retained-output-v1' && retained.source_sha===sha &&
    set(retained.harnesses?.map(r=>r.test),[entry,job]) && retained.harnesses.every(r=>
      set(Object.keys(r),['test','sha256','source_blob_oid'])),'KRM_EXISTING_RETENTION_BINDING');
  const inherited=historicalKrm.native_build.focused_tests.filter(t=>!excluded||t.test!==storage);
  check(p.focused_tests.length===inherited.length+1 &&
    inherited.every(t=>eq(current&&t.test===admission?{...t,
      artifacts:['result.json','tests.log','compile.log','admission-extracted.cpp'],
      ...(serviceIndex?{inputs:[...t.inputs,'sql-files/upgrades/2026-10-06-service-entry-history-index.sql']}:{} )}:
      current&&t.test===refine?{...t,pass_marker:'REFINE_FIXTURE_NATIVE checks=99 failed=0 layer=EXTRACTED_NATIVE_OFFLINE'}:
      retained&&t.test===entry?{...t,
      pass_marker:'HUB_SERVICE_ENTRY checks=85 failed=0 layer=EXTRACTED_NATIVE_OFFLINE',artifacts:entryArtifacts}:t,
      p.focused_tests.find(x=>x.test===t.test))),
    'KRM_EXISTING_FOCUSED_COVERAGE');
  const j=p.focused_tests.find(t=>t.test===job);
  check(j?.pass_marker==='PASS 124 checks; WORLD_SQL_DOUBLES; no runtime' &&
    ['src/map/world_tree_job_change.hpp','src/map/world_tree_job_change_runtime.hpp',
      'src/map/persistent_agent_job_change.inc','tools/pa-command-contract/test-job-change.cpp']
      .every(f=>j.inputs.includes(f)) && set(j.artifacts,retained?jobArtifacts:['result.json','tests.log']),
    'KRM_EXISTING_JOB_COVERAGE');
  check(set(Object.keys(i.roots||{}),existingRootNames),'KRM_EXISTING_ROOT_TYPES');
  const roots=Object.fromEntries(existingRootNames.map(k=>[k,existingRoot(i.roots[k])]));
  const ref=(r,kind)=>{check(r && set(Object.keys(r),['root','path','sha256']) && r.root===kind,
    'KRM_EXISTING_REFERENCE_TYPE');const f=existingFile(roots[kind],r.path);
    check(sameHash(digest(f),r.sha256),'KRM_EXISTING_REFERENCE_HASH');return f;};
  const json=(r,kind)=>{const raw=fs.readFileSync(ref(r,kind));return JSON.parse(new TextDecoder(raw[0]===0xff&&raw[1]===0xfe?'utf-16le':'utf-8',{fatal:true}).decode(raw).replace(/^\uFEFF/,''));};
  const bytes=(r,kind)=>fs.readFileSync(ref(r,kind));
  const text=(r,kind)=>new TextDecoder('utf-8',{fatal:true}).decode(bytes(r,kind)).replace(/^\uFEFF/,'');
  check(set(i.coverage?.map(x=>x.test),all) && set(i.coverage_contract?.map(x=>x.test),all),
    'KRM_EXISTING_REQUIRED_SUITE_MISSING');
  if(testIdentity){
    check(set(Object.keys(testIdentity),['schema_version','product_source_sha','source_sha','source_tree_oid','ref']) &&
      testIdentity.schema_version==='g108-test-source-v1' && testIdentity.product_source_sha===sha &&
      /^[a-f0-9]{40}$/.test(testSha) && testSha!==sha &&
      testIdentity.ref==='refs/heads/codex/g108-native-offline-harness-closure-20261005' &&
      git(roots.NATIVE_SOURCE,'rev-parse',testIdentity.ref)===testSha &&
      git(roots.NATIVE_SOURCE,'merge-base',sha,testSha)===sha &&
      git(roots.NATIVE_SOURCE,'rev-parse',testSha+'^{tree}')===testIdentity.source_tree_oid,
      'KRM_EXISTING_TEST_SOURCE_IDENTITY');
    const diff=git(roots.NATIVE_SOURCE,'diff','--name-status','--no-renames',sha,testSha).split(/\r?\n/);
    check(set(diff.map(s=>s.slice(2)),testPaths) && diff.every(s=>s.startsWith('M\t')),
      'KRM_EXISTING_TEST_ONLY_DIFF');
  }
  check(git(roots.NATIVE_SOURCE,'rev-parse','HEAD')===testSha &&
    git(roots.NATIVE_SOURCE,'remote','get-url','origin')===c.native.repository &&
    !git(roots.NATIVE_SOURCE,'status','--porcelain=v1','--untracked-files=all'),'KRM_EXISTING_SOURCE_CHANGED');
  const nativeInput=row=>{check(row && /^[a-f0-9]{40}$/i.test(row.source_blob_oid||''),
      'KRM_EXISTING_SOURCE_INPUT');
    const full=existingFile(roots.NATIVE_SOURCE,row.path);
    check(sameHash(digest(full),row.sha256) &&
      git(roots.NATIVE_SOURCE,'rev-parse',(testIdentity&&testPaths.includes(row.path)?testSha:sha)+':'+row.path)===row.source_blob_oid &&
      git(roots.NATIVE_SOURCE,'hash-object','--path='+row.path,row.path)===row.source_blob_oid,
      'KRM_EXISTING_SOURCE_INPUT_CHANGED');return full;};
  const sourceInputs=i.source_identity?.inputs;
  check(i.source_identity?.source_sha===sha && i.source_identity.release_ref===p.release_ref &&
    i.source_identity.source_tree_oid===git(roots.NATIVE_SOURCE,'rev-parse',sha+'^{tree}') &&
    Array.isArray(sourceInputs) && new Set(sourceInputs.map(r=>r.path)).size===sourceInputs.length,
    'KRM_EXISTING_SOURCE_IDENTITY');sourceInputs.forEach(nativeInput);
  const sourceMap=new Map(sourceInputs.map(r=>[r.path,r]));
  if(retained)check(retained.harnesses.every(r=>sourceMap.get(r.test)?.source_blob_oid===r.source_blob_oid &&
    sameHash(sourceMap.get(r.test)?.sha256,r.sha256)),'KRM_EXISTING_RETENTION_HARNESS');
  if(current)check(current.harnesses.every(r=>sourceMap.get(r.path)?.source_blob_oid===r.source_blob_oid &&
    sameHash(sourceMap.get(r.path)?.sha256,r.sha256)),'KRM_EXISTING_CURRENT_HARNESS');
  if(excluded){
    const proof=json(excluded.evidence,'TEST_EVIDENCE'),files=['src/map/persistent_agent.cpp','src/map/m1_acceptance_fixture.hpp'];
    const testPaths=[storage,storage.replace(/\.py$/,'.cpp')];
    check(proof.schema_version===1 && proof.current_source_sha===sha &&
      proof.recorded_predecessor_source_sha===excluded.recorded_predecessor_source_sha &&
      proof.historical_source_sha===excluded.historical_source_sha &&
      proof.recorded_predecessor_state_sha256==='d8aa5a07b3dfd84cf80ca12e30c5bd58cb37830af8541f13af7a0c13c6c5f544' &&
      proof.reference_report_sha256==='c49bb9b2d15c563dd446585f9032f3eafc9b3c607418e5c48c57f356a5235773' &&
      eq(proof.recorded_predecessor_blobs,['e31b9cfa653abe6d0cb4e5e3236984507f0ef0cd','341e4415b38343c160878bb8f227b40d01f0f721']) &&
      eq(proof.current_inputs,files.map(f=>sourceMap.get(f))) &&
      !git(roots.NATIVE_SOURCE,'ls-tree','-r','--name-only',sha,'--',...testPaths) &&
      files.every(f=>!/(storage_fixture_protected_slot|process_storage_test_fixture|m1_storage_fixture_profile)/
        .test(expandNativeSource(fs.readFileSync(nativeInput(sourceMap.get(f)),'utf8'),roots.NATIVE_SOURCE,f,null,f==='src/map/persistent_agent.cpp'))),'KRM_EXISTING_STORAGE_EVIDENCE');
  }
  const mandatory=[...offline.filter(x=>x!=='C++ M1 supply policy'),...domains,
    'tools/canonical-source-validation/run-offline.ps1','tools/pa-command-contract/test-m1-supply-policy.cpp',
    ...p.focused_tests.flatMap(x=>x.inputs)];
  check(mandatory.every(f=>sourceMap.has(f)),'KRM_EXISTING_SOURCE_INPUT_MISSING');
  let normal=json(i.original?.receipt,'BUILD_EVIDENCE'),inv=json(i.original?.invocation,'BUILD_EVIDENCE');
  const script=text(i.original?.script,'BUILD_EVIDENCE'),proof=json(i.original?.source_proof,'BUILD_EVIDENCE');
  const index=json(i.original?.index,'BUILD_EVIDENCE');
  if(serviceIndex){normal=serviceIndexBuildObservation(normal,inv,script,sha,roots.NATIVE_SOURCE,ref(i.original.log,'BUILD_EVIDENCE'),i.original.log.sha256);inv={...normal};}
  for(const x of [normal,inv])check(x.sourceSha===sha && x.target==='Build' &&
    x.configuration==='Release|x64' && x.exitCode===0 && x.result==='PASS' &&
    x.charsetOverride===false && x.CLUnset===true && x.TailCLUnset===true &&
    x.runtimeStarted===false && x.productionTouched===false &&
    path.resolve(x.workspace)===roots.NATIVE_SOURCE &&
    Number.isFinite(Date.parse(x.startedUtc)) && Date.parse(x.finishedUtc)>=Date.parse(x.startedUtc),
    'KRM_EXISTING_ORIGINAL_BUILD');
  check(normal.startedUtc===inv.startedUtc && normal.finishedUtc===inv.finishedUtc &&
    normal.log===inv.log && path.resolve(normal.log)===path.resolve(ref(i.original.log,'BUILD_EVIDENCE')) &&
    sameHash(normal.logSha256,i.original.log.sha256),'KRM_EXISTING_INVOCATION_CHANGED');
  check(script.includes(sha) && script.includes('rAthena.sln') && script.includes('/t:Build') &&
    script.includes('/p:Configuration=Release') && script.includes('/p:Platform=x64') &&
    (serviceIndex?script.includes('$env:CL=$null') && script.includes('$env:_CL_=$null'):
      script.includes("SetEnvironmentVariable('CL',$null,'Process')") && script.includes("SetEnvironmentVariable('_CL_',$null,'Process')")),'KRM_EXISTING_INVOCATION_SCRIPT');
  const command=script.match(/\$msbuild\s*=\s*['"]([^'"]+)['"]/)?.[1];
  check(command && path.isAbsolute(command),'KRM_EXISTING_TOOLCHAIN_REQUIRED');
  const logBytes=bytes(i.original.log,'BUILD_EVIDENCE');
  const log=new TextDecoder(logBytes[0]===0xff&&logBytes[1]===0xfe?'utf-16le':'gbk',{fatal:true})
    .decode(logBytes).replace(/^\uFEFF/,'');
  check(/\b0\s*(?:errors|個錯誤)/.test(log),'KRM_EXISTING_BUILD_LOG');
  const observedVersion=log.match(/MSBuild(?:\s+version)?\s+(\d+\.\d+(?:\.\d+){0,2})/i)?.[1]??null;
  const n=proof.remote?.native;
  check(proof.pins?.native===sha && n?.HEAD===sha && n.fetched===sha && n.clean===true &&
    n.lsRemote.trim()===sha+'\t'+p.release_ref && proof.runtimeStarted===false && proof.productionTouched===false,
    'KRM_EXISTING_SOURCE_PROOF');
  check(Array.isArray(index) && [i.original.receipt,i.original.source_proof].every(r=>index.some(e=>
    path.resolve(e.path)===path.resolve(ref(r,'BUILD_EVIDENCE')) && sameHash(e.sha256,r.sha256))),
    'KRM_EXISTING_EVIDENCE_INDEX');
  const artifactNames=['char-server.exe','login-server.exe','map-server.exe'];
  check(set(i.artifacts?.map(r=>r.path),artifactNames),'KRM_EXISTING_ARTIFACT_SELECTION');
  const artifactRoot=serviceIndex?existingRoot(path.join(SERVICE_INDEX_BUILD,'bin')):roots.NATIVE_SOURCE;
  const artifacts=i.artifacts.map(r=>{const f=existingFile(artifactRoot,r.path);
    const old=normal.artifacts?.find(x=>path.resolve(x.path)===f);
    check(old && sameHash(digest(f),r.sha256) && sameHash(old.sha256,r.sha256) &&
      fs.statSync(f).size===old.bytes,'KRM_EXISTING_ARTIFACT_CHANGED');return {path:r.path,sha256:r.sha256};});
  check(set(i.config_artifacts?.map(r=>r.source_path),p.config_paths),'KRM_EXISTING_CONFIG_MISSING');
  const configs=i.config_artifacts.map(r=>{nativeInput({...r,path:r.source_path});
    return {...r,source_git_sha:sha,candidate_package_path:'NATIVE_SOURCE/'+r.source_path};});
  const suites=i.coverage.map(row=>{
    const policy=i.coverage_contract.find(x=>x.test===row.test),record=json(row.receipt,'TEST_EVIDENCE');
    const harness=row.test==='C++ M1 supply policy'?'tools/pa-command-contract/test-m1-supply-policy.cpp':row.test;
    const required=[...(p.focused_tests.find(x=>x.test===row.test)?.inputs||[harness]),
      ...(retained && [entry,job].includes(row.test)?['3rdparty/json/include/nlohmann/json.hpp',
        row.test===entry?'src/map/persistent_agent_service_hub_registry.generated.hpp':'conf/world_tree_job_change.json']:[])];
    check(Array.isArray(policy.inputs) && new Set(policy.inputs).size===policy.inputs.length &&
      required.every(f=>policy.inputs.includes(f)) && policy.inputs.every(f=>sourceMap.has(f)),
      'KRM_EXISTING_DEPENDENCY_CONTRACT');
    check(record.schema_version==='native-test-evidence-v1' && record.test===row.test &&
      record.result==='PASS' && record.exit_code===0 && record.dependency_closure_status==='COMPLETE' &&
      set(record.input_dependencies?.map(x=>x.path),policy.inputs),'KRM_EXISTING_TEST_EVIDENCE');
    check(record.harness?.path===harness && sourceMap.has(harness) &&
      sameHash(record.harness.sha256,sourceMap.get(harness).sha256) &&
      record.harness.source_blob_oid===sourceMap.get(harness).source_blob_oid,'KRM_EXISTING_HARNESS');
    check(/^[a-f0-9]{40}$/.test(record.source_sha||''),'KRM_EXISTING_TEST_SOURCE');
    for(const r of record.input_dependencies){const current=sourceMap.get(r.path);
      const sameInput=sameHash(r.sha256,current.sha256) && r.source_blob_oid===current.source_blob_oid;
      check(git(roots.NATIVE_SOURCE,'rev-parse',record.source_sha+':'+r.path)===r.source_blob_oid,'KRM_EXISTING_REUSE_OBSERVED_SOURCE');
      if(!sameInput && serviceIndex && r.path==='src/map/persistent_agent_state.cpp'){
        const old=sourceBlob(roots.NATIVE_SOURCE,record.source_sha,r.path),now=fs.readFileSync(nativeInput(current),'utf8');
        check(old.oid==='b5d5a3c71b2e6525caee55d2b4ac0ba2996f37a9' && record.reuse?.service_index_regions &&
          eq(record.reuse.service_index_regions,serviceIndexStateRegions(row.test,old.bytes.toString('utf8'),now)),
          'KRM_SERVICE_REUSE_REGION_PROOF');
      }else check(sameInput,'KRM_EXISTING_REUSE_DEPENDENCY_CHANGED');}
    const env=json(record.environment_evidence,'TEST_EVIDENCE');
    const e=env.environment,known=v=>typeof v==='string' && v && !/^(UNKNOWN|NOT_RECORDED|N\/A)$/i.test(v);
    check(e?.schema_version===1 && known(e.runtime?.name) && known(e.runtime?.version) &&
      known(e.toolchain?.name) && known(e.toolchain?.version) && Array.isArray(e.flags) &&
      e.flags.every(known),'KRM_EXISTING_ENVIRONMENT_INCOMPLETE');
    check(policy.environment && eq(env.environment,policy.environment) && eq(record.environment,env.environment) &&
      env.source_sha===record.source_sha && env.test===row.test,'KRM_EXISTING_ENVIRONMENT');
    if(current&&row.test==='tools/shared-service-hub/test_hub_package.py'){
      const localPaths=['db/import/map_index.txt','npc/custom/g8l_service_hub_merchant.txt'];
      const local=e.optional_source_local_inputs;
      check(set(local?.map(r=>r.path),localPaths) && local.every(r=>
        set(Object.keys(r),['root','path','present','bytes','sha256']) && r.root==='NATIVE_SOURCE' &&
        typeof r.present==='boolean'),'KRM_EXISTING_P06_LOCAL_BINDING');
      for(const r of local){
        let full=roots.NATIVE_SOURCE;
        for(const part of r.path.split('/')){full=path.join(full,part);
          const stat=fs.lstatSync(full,{throwIfNoEntry:false});
          check(!stat || !stat.isSymbolicLink(),'KRM_EXISTING_P06_LOCAL_REPARSE');}
        check(fs.existsSync(full)===r.present,'KRM_EXISTING_P06_LOCAL_PRESENCE');
        if(r.present){
          const file=ref({root:r.root,path:r.path,sha256:r.sha256},'NATIVE_SOURCE');
          check(Number.isSafeInteger(r.bytes) && fs.statSync(file).size===r.bytes,'KRM_EXISTING_P06_LOCAL_SIZE');
        }else check(r.bytes===0 && r.sha256===null,'KRM_EXISTING_P06_LOCAL_ABSENCE');
      }
    }
    const testObservation=!!testIdentity && record.source_sha!==sha &&
      git(roots.NATIVE_SOURCE,'merge-base',sha,record.source_sha)===sha &&
      git(roots.NATIVE_SOURCE,'merge-base',record.source_sha,testSha)===record.source_sha;
    if(testObservation){
      const diff=git(roots.NATIVE_SOURCE,'diff','--name-status','--no-renames',sha,record.source_sha).split(/\r?\n/);
      check(set(diff.map(s=>s.slice(2)),testPaths) && diff.every(s=>s.startsWith('M\t')),
        'KRM_EXISTING_OBSERVED_TEST_ONLY_DIFF');
    }
    if(testObservation)check(record.product_source_sha===sha,
      'KRM_EXISTING_TEST_PRODUCT_BINDING');
    if(record.source_sha!==sha && record.source_sha!==testSha)check(record.reuse?.current_source_sha===(testObservation?testSha:sha) &&
      record.reuse.original_source_sha===record.source_sha && record.reuse.complete_dependency_closure===true,
      'KRM_EXISTING_REUSE_BINDING');
    const lines=text(record.log,'TEST_EVIDENCE').trimEnd().split(/\r?\n/);
    check(!lines.some(s=>/^FAIL\b/.test(s)),'KRM_EXISTING_TEST_LOG');
    if(row.test===restart){
      const locked=sourceBlob(roots.NATIVE_SOURCE,sha,restart);
      check(lines.at(-1)==='PA_RESTART_RESTORE_PASS checks=41' &&
        lines.filter(s=>s.startsWith('PASS ')).length===41 &&
        sourceMap.get(restart).source_blob_oid===restartOid && locked.oid===restartOid &&
        sameHash(krmDigest(locked.bytes),restartHash),'KRM_EXISTING_RESTART_EVIDENCE');
    }
    const focusedRow=p.focused_tests.find(x=>x.test===row.test);
    if(focusedRow)check(lines.filter(s=>s===focusedRow.pass_marker).length===1,
      'KRM_EXISTING_FOCUSED_MARKER');
    check(Array.isArray(record.artifacts),'KRM_EXISTING_TEST_ARTIFACTS');
    record.artifacts.forEach(r=>ref(r,'TEST_EVIDENCE'));
    if(focusedRow)check(set(record.artifacts.map(r=>path.basename(r.path)),focusedRow.artifacts),
      'KRM_EXISTING_TEST_ARTIFACTS');
    const compiled=row.test==='C++ M1 supply policy'?'m1-policy':
      /^tools\/pa-command-contract\/test-(merchant|refine|kafra)-native\.cpp$/.exec(row.test)?.[1];
    const requiredArtifacts=compiled?[compiled+'.exe',compiled+'.obj']:
      domains.includes(row.test)&&row.test.endsWith('.mjs')?[path.basename(row.test)+'.log.stderr']:[];
    const aliases=!current?{}:row.test==='C++ M1 supply policy'?{'m1-policy.exe':'F13.exe','m1-policy.obj':'F13.obj'}:
      row.test==='tools/pa-command-contract/test-kafra-native.cpp'?{'kafra.exe':'F20.exe','kafra.obj':'F20.obj'}:
      domains.includes(row.test)&&row.test.endsWith('.mjs')?
        {[path.basename(row.test)+'.log.stderr']:'F'+(14+domains.indexOf(row.test))+'.stderr.log'}:{};
    const roles=record.artifact_roles===undefined?[]:record.artifact_roles;
    check(Array.isArray(roles) && new Set(roles.map(r=>r.role)).size===roles.length && roles.every(r=>
      set(Object.keys(r),['role','reference']) && aliases[r.role]===path.basename(r.reference?.path||'') &&
      record.artifacts.some(a=>eq(a,r.reference))),'KRM_EXISTING_ARTIFACT_ROLE');
    roles.forEach(r=>ref(r.reference,'TEST_EVIDENCE'));
    check(requiredArtifacts.every(n=>record.artifacts.some(r=>path.basename(r.path)===n) || roles.some(r=>r.role===n)),
      'KRM_EXISTING_TEST_ARTIFACTS');
    if(roles.length){
      const invocation=json(record.invocation_evidence,'TEST_EVIDENCE');
      check(invocation.schema_version===1 && invocation.test===row.test && invocation.source_sha===record.source_sha &&
        invocation.harness_blob_oid===record.harness.source_blob_oid && eq(invocation.environment,e) &&
        invocation.test_exit_code===0,'KRM_EXISTING_ROLE_INVOCATION');
      if(compiled){
        const argv=invocation.compile?.argv,command=text(invocation.compile?.command_evidence,'TEST_EVIDENCE');
        const output=flag=>{const n=argv.findIndex(a=>a.startsWith(flag));
          return n<0?'':(argv[n].slice(flag.length)||argv[n+1]||'').replaceAll('"','');};
        check(invocation.compile.exit_code===0 && Array.isArray(argv) && argv.length>0 && argv.every(known) &&
          command.includes(argv.join(' ')) && roles.length===2 &&
          path.resolve(output('/Fe'))===ref(roles.find(r=>r.role.endsWith('.exe')).reference,'TEST_EVIDENCE') &&
          path.resolve(output('/Fo'))===ref(roles.find(r=>r.role.endsWith('.obj')).reference,'TEST_EVIDENCE') &&
          Array.isArray(invocation.test_argv) && path.resolve(invocation.test_argv[0])===path.resolve(output('/Fe')),
          'KRM_EXISTING_ROLE_COMPILE');
      }else check(Array.isArray(invocation.argv) && invocation.argv.includes(existingFile(roots.NATIVE_SOURCE,harness)) &&
        eq(invocation.stderr,roles[0].reference),'KRM_EXISTING_ROLE_STDERR');
    }
    if(current&&row.test===admission){
      const harnessText=fs.readFileSync(nativeInput(sourceMap.get(harness)),'utf8').replaceAll('\r\n','\n');
      const result=json(record.artifacts.find(r=>path.basename(r.path)==='result.json'),'TEST_EVIDENCE');
      const state=fs.readFileSync(nativeInput(sourceMap.get('src/map/persistent_agent_state.cpp')),'utf8')
        .replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
      check(harnessText.includes('finally:') &&
        harnessText.includes("for name in ['admission-test.exe', 'test.obj', 'compile.cmd']:") &&
        harnessText.includes('target.unlink(missing_ok=True)') && result.result==='PASS' && result.sql_checks===(serviceIndex?64:56) && (!serviceIndex || result.migration_sha256==='ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31') &&
        result.runtime_started===false && result.production_touched===false && result.schema_changed===false &&
        sameHash(result.source_sha256,krmDigest(Buffer.from(state))),'KRM_EXISTING_ADMISSION_RETENTION');
    }
    if(testIdentity&&row.test==='tools/shared-service-hub/run_cpp_contract_test.py'){
      const invocation=json(record.invocation_evidence,'TEST_EVIDENCE');
      check(testObservation && e.flags.includes('/utf-8') &&
        invocation.schema_version===1 && invocation.test===row.test && invocation.source_sha===record.source_sha &&
        invocation.harness_blob_oid===record.harness.source_blob_oid && eq(invocation.environment,e) &&
        invocation.compile?.exit_code===0 && invocation.compile.argv?.includes('/utf-8') &&
        Array.isArray(invocation.test_exit_codes) && eq(invocation.test_exit_codes,[0,0]),
        'KRM_EXISTING_CORRECTED_CANONICAL_RUNNER');
    }
    if(row.test==='tools/pa-command-contract/test-service-approach.py'){
      const result=json(record.artifacts.find(r=>path.basename(r.path)==='result.json'),'TEST_EVIDENCE');
      const generated=record.artifacts.find(r=>path.basename(r.path)==='service-approach-extracted.cpp');
      check(result.result==='PASS' && result.baseline===false && result.runtime_started===false &&
        sameHash(result.source_sha256,sourceMap.get('src/map/persistent_agent.cpp').sha256) &&
        sameHash(result.generated_sha256,generated.sha256),'KRM_EXISTING_APPROACH_RESULT');
    }
    if(retained && [entry,job].includes(row.test)){
      const result=json(record.artifacts.find(r=>path.basename(r.path)==='result.json'),'TEST_EVIDENCE');
      const invocation=json(record.invocation_evidence,'TEST_EVIDENCE');
      const generated=record.artifacts.find(r=>path.basename(r.path)===(row.test===entry?'entry-extracted.cpp':'test.cpp'));
      check(result.result==='PASS' && (row.test===entry?result.runtime_started:result.runtimeStarted)===false &&
        (row.test===entry?sameHash(result.source_sha256,sourceMap.get('src/map/persistent_agent.cpp').sha256):
          ['src/map/world_tree_job_change.hpp','src/map/world_tree_job_change_runtime.hpp',
            'src/map/persistent_agent_job_change.inc'].every(f=>sameHash(result.hashes?.[f],sourceMap.get(f).sha256))),
        'KRM_EXISTING_RETAINED_RESULT');
      check(invocation.schema_version===1 && invocation.test===row.test && invocation.source_sha===record.source_sha &&
        invocation.harness_blob_oid===record.harness.source_blob_oid && eq(invocation.environment,e) &&
        invocation.test_exit_code===0 && invocation.compile?.exit_code===0 &&
        sameHash(invocation.compile.generated_sha256,generated.sha256) &&
        Array.isArray(invocation.compile.argv) && invocation.compile.argv.every(known) &&
        ['/std:c++17','/EHsc'].every(flag=>invocation.compile.argv.includes(flag)),
        'KRM_EXISTING_RETAINED_INVOCATION');
    }
    return {test_suite:row.test,result:'PASS',observed_source_sha:record.source_sha,
      current_source_sha:sha,receipt:row.receipt};
  });
  const metaRoot=roots.METADATA_SOURCE,producer=existingMetadata(metaRoot,metadata?.created_at||new Date().toISOString());
  check(producer.repository===c.web.repository && importRuntime.every(f=>sameHash(
    digest(existingFile(metaRoot,f)),digest(existingFile(fileURLToPath(new URL('../../',import.meta.url)),f)))),
    'KRM_EXISTING_METADATA_PRODUCER');
  if(metadata)check(eq(metadata,producer),'KRM_EXISTING_METADATA_CHANGED');
  return {schema_version:'native-build-v1',evidence_kind:EXISTING_KIND,receipt_status:'READY_FOR_SEAL_NOT_ADMITTED',
    owner_task_id:owner,native_git_sha:sha,canonical_repository:c.native.repository,
    canonical_branch:p.release_ref.slice(11),native_build:p,source_root:roots.NATIVE_SOURCE,
    build_configuration:'Release x64',built_at:normal.finishedUtc,binary_path:serviceIndex?'BUILD_EVIDENCE/bin/map-server.exe':'NATIVE_SOURCE/map-server.exe',
    ...(serviceIndex?{artifact_root:artifactRoot}:{}),
    binary_sha256:artifacts.find(r=>r.path==='map-server.exe').sha256,artifacts,config_artifacts:configs,
    source_identity:i.source_identity,tests_run:suites,tests_result:'PASS',metadata_producer:producer,
    ...(testIdentity?{test_source_identity:testIdentity}:{}),
    test_applicability:excluded?[excluded]:[],
    original_build:{references:i.original,source_sha:normal.sourceSha,started_at:normal.startedUtc,
      finished_at:normal.finishedUtc,toolchain:{executable_path:command,observed_version:observedVersion,
        version_status:observedVersion?'RECORDED':'NOT_RECORDED'},canonical_builder_executed:false},
    input_identity:{path:path.resolve(inputFile),sha256:inputHash},native_rebuilt:false,
    binaries_copied:false,tests_executed_by_importer:false,production_touched:false};
}
export function inspectExistingNativeBuild(b,nativeRoot,c) {
  check(b?.evidence_kind===EXISTING_KIND && b.owner_task_id===c.owner &&
    b.native_git_sha===c.native.accepted_source_sha && b.canonical_repository===c.native.repository &&
    b.canonical_branch===c.native.release_ref.slice(11) &&
    path.resolve(b.source_root)===path.resolve(nativeRoot),'KRM_EXISTING_RECEIPT_IDENTITY');
  const fresh=importExistingNativeBuild(b.input_identity?.path,b.input_identity?.sha256,
    {owner:c.owner,sha:c.native.accepted_source_sha,metadata:b.metadata_producer});
  check(JSON.stringify(fresh)===JSON.stringify(b) && JSON.stringify(b.native_build)===JSON.stringify(c.native_build),
    'KRM_EXISTING_RECEIPT_CHANGED');return b;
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

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const argv=process.argv.slice(2),args=Object.fromEntries(argv.filter((_,i)=>i%2===0).map((k,i)=>[k,argv[i*2+1]]));
  try {check(argv.length===12 && Object.keys(args).every(k=>['--import-existing-build','--input-sha256',
    '--sha','--owner','--output','--mode'].includes(k)) && args['--mode']==='import' &&
    (!args['--output']||path.isAbsolute(args['--output'])),'KRM_EXISTING_CLI_ARGUMENTS');
    const receipt=importExistingNativeBuild(args['--import-existing-build'],args['--input-sha256'],
      {owner:args['--owner'],sha:args['--sha']});
    if(args['--output']){const folder=existingRoot(path.dirname(path.resolve(args['--output'])));
      const name=path.basename(args['--output']);check(!fs.existsSync(path.join(folder,name)),
        'KRM_EXISTING_OUTPUT_EXISTS');fs.writeFileSync(path.join(folder,name),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});}
    process.stdout.write(JSON.stringify(receipt)+'\n');
  } catch(error) {process.stderr.write(String(error.message)+'\n');process.exitCode=1;}
}
