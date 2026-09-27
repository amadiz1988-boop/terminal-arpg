#!/usr/bin/env node
// Bounded CI-824 Web-only successor. The accepted Native binaries are immutable.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { admission, readManifest, receiptIdentity, verifyWebReceipt } from './web-complete-manifest.mjs';
import { boundedPath, digest, readJson } from './legacy-production-baseline.mjs';
import { receiptComplete } from './production-deployment-state.mjs';
import { runtimeAdapter } from './deploy-native-candidate.mjs';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const production = 'C:\\Users\\Administrator\\ghost-island-production\\ro-stack';
const owner = 'F｜M1 最終整合';
const mode = 'M1_PLAYER_LOG_WEB_SUCCESSOR_V1';
const beforeWeb = 'f9d200dfb51ae6a8c44d1341c8b94ffc6c2d219f';
const afterWeb = '3b9a02c97befd301b72ecbbe48eb603106181ed6';
const nativeSha = 'ac00001cb53bb013e52712329bbfae4539739380';
const debts = ['MINIMAP_MOVING_MARKER', 'PLAYER_LOG_FARM_HANDOFF'];
const added = 'ops/ro-stack/player-gameplay-log.mjs';
const semantic = ['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/dashboard/app.js'];
const stateRel = '.local/ro-stack/production-deployment-state.json';
const leaseDirRel = '.local/ro-stack/production-deployment-lease';
const leaseRel = `${leaseDirRel}/lease.json`;
const pendingRel = '.local/ro-stack/player-log-web-successor.pending.json';
const hash = file => digest(file);
const check = (ok, code) => { if (!ok) throw Error(code); };
const file = relative => boundedPath(production, relative);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function normalized(bytes) {
  // Latin-1 is a lossless one-byte view; only CR/LF bytes are changed.
  return Buffer.from(bytes.toString('latin1').replace(/\r\n|\r/g, '\n'), 'latin1');
}
function writeNew(relative, value) {
  const target = file(relative);
  fs.writeFileSync(target, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  return target;
}
function writeAtomic(relative, value) {
  const target = file(relative), temporary = `${target}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporary, target);
}
function baseline({ allowLease = false, deployed = false } = {}) {
  const state = readJson(file(stateRel));
  check(state.current_web_git_sha === beforeWeb && state.current_native_git_sha === nativeSha &&
    state.production_drift === 'CLOSED' && state.deployment_disposition === 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' &&
    state.live_acceptance_results?.pass === false && state.m1_local_hunting_done === false &&
    same(state.open_acceptance_debts, debts) && state.open_acceptance_debt_count === 2,
  'OPEN_DEBT_BASELINE_CHANGED');
  const leaseExists = fs.existsSync(file(leaseDirRel));
  const pendingExists = fs.existsSync(file(pendingRel));
  check(allowLease ? leaseExists && pendingExists : !leaseExists && !pendingExists,
    'WEB_SUCCESSOR_TRANSACTION_CONFLICT');
  for (const relative of ['.local/ro-stack/dashboard-deploy.lock', '.local/ro-stack/native-deploy.lock',
    '.local/ro-stack/native-amendment-deploy.lock', '.local/ro-stack/first-github-first-promotion.pending.json',
    '.local/ro-stack/post-debt-successor.pending.json'])
    check(!fs.existsSync(file(relative)), `OTHER_PROMOTION_ACTIVE:${relative}`);
  const old = readJson(file(state.last_deploy_receipt));
  check(old.web_git_sha === beforeWeb && old.native_git_sha === nativeSha &&
    old.lease_id === 'fd20349c-fb13-47c8-91cd-7de82675d602' &&
    old.result === 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' && old.live_acceptance_results?.pass === false &&
    same(old.open_acceptance_debts, debts), 'OPEN_DEBT_RECEIPT_CHANGED');
  const oldManifestPath = file(old.web_build_manifest.path);
  check(hash(oldManifestPath) === old.web_build_manifest.sha256.toUpperCase(), 'BASELINE_WEB_MANIFEST_CHANGED');
  const oldManifest = readManifest(oldManifestPath);
  check(oldManifest.web_git_sha === beforeWeb && oldManifest.file_count === 5747 &&
    oldManifest.files.length === 5747, 'BASELINE_WEB_FILESET_CHANGED');
  verifyWebReceipt({ ...receiptIdentity(oldManifest), owner_task_id: old.owner_task_id,
    lease_id: old.lease_id, files: oldManifest.files, web_deployment_receipt: old.web_deployment_receipt },
  production, null, { currentBytes: !deployed });
  const nativeReceiptPath = file(old.native_deployment_receipt.path);
  check(hash(nativeReceiptPath) === old.native_deployment_receipt.sha256.toUpperCase(), 'BASELINE_NATIVE_RECEIPT_CHANGED');
  const nativeReceipt = readJson(nativeReceiptPath);
  check(nativeReceipt.native_git_sha === nativeSha && nativeReceipt.lease_id === old.lease_id &&
    nativeReceipt.artifacts?.length === 3 && state.native_binaries?.length === 3 &&
    nativeReceipt.artifacts.every((entry, index) => entry.path === state.native_binaries[index].path &&
      entry.sha256 === state.native_binaries[index].sha256 && hash(file(entry.path)) === entry.sha256),
  'NATIVE_BINARY_SET_CHANGED');
  check(fs.existsSync(file('ops/ro-stack/player-gameplay-log.mjs')) === deployed,
    'THIRD_WEB_CANDIDATE_PRESENT');
  return { state, old, oldManifest };
}
function delta(candidateRoot, manifest, oldManifest, baselineRoot = production) {
  const old = new Map(oldManifest.files.map(entry => [entry.path, entry]));
  const current = new Set(manifest.files.map(entry => entry.path));
  check(old.size === 5747 && manifest.file_count === 5748 &&
    manifest.files.filter(entry => !old.has(entry.path)).map(entry => entry.path).join() === added &&
    [...old.keys()].every(relative => current.has(relative)), 'WEB_SUCCESSOR_FILESET_SCOPE_CHANGED');
  const semanticChanged = [], eolOnly = [];
  for (const entry of manifest.files) {
    const previous = old.get(entry.path);
    if (!previous || entry.sha256.toUpperCase() === previous.sha256.toUpperCase()) continue;
    const candidate = fs.readFileSync(boundedPath(candidateRoot, entry.path));
    const productionBytes = fs.readFileSync(boundedPath(baselineRoot, entry.path));
    check(digest(boundedPath(baselineRoot, entry.path)) === previous.sha256.toUpperCase(),
      'WEB_SUCCESSOR_PREIMAGE_CHANGED');
    if (normalized(candidate).equals(normalized(productionBytes))) eolOnly.push(entry.path);
    else semanticChanged.push(entry.path);
  }
  check(same(semanticChanged.sort(), [...semantic].sort()) && eolOnly.length === 110,
    'WEB_SUCCESSOR_SEMANTIC_SCOPE_CHANGED');
  return { semanticChanged, eolOnlyCount: eolOnly.length, added };
}
async function runtime() {
  const result = await runtimeAdapter(production, owner, 'PRECHECK')('snapshot');
  check(result.pass === true && result.counts?.login === 1 && result.counts?.char === 1 &&
    result.counts?.map === 1 && result.dashboard_pid > 0 && result.database_pid > 0 &&
    result.openkore_runtime_count === 0, 'PRODUCTION_RUNTIME_UNHEALTHY');
  return result;
}
async function inspect(manifestPath, allowLease = false, deployed = false, webReceiptPath = null) {
  const manifest = readManifest(manifestPath);
  check(manifest.promotion_mode === mode && manifest.web_git_sha === afterWeb &&
    manifest.candidate_native_commit === nativeSha && manifest.canonical_branch === 'main',
  'WEB_SUCCESSOR_MANIFEST_IDENTITY_CHANGED');
  const prior = baseline({ allowLease, deployed });
  const admitted = admission(manifestPath, production, { checkPreimages: !deployed });
  check(admitted.PRESTAGE_COMPLETE === true, 'WEB_SUCCESSOR_ADMISSION_FAILED');
  const rollbackRoot = deployed
    ? path.join(production, readJson(webReceiptPath).rollback_reference, 'backup') : production;
  const changed = delta(path.resolve(manifest.candidate_root), manifest, prior.oldManifest, rollbackRoot);
  const live = await runtime();
  return { manifest, manifestPath, manifestHash: hash(manifestPath), prior, changed, live };
}
function transaction(plan) {
  const lease = readJson(file(leaseRel)), pending = readJson(file(pendingRel));
  check(lease.status === 'ACTIVE' && lease.owner_task_id === owner && lease.target_scope === 'WEB_ONLY' &&
    lease.promotion_mode === mode && lease.web_deploy_git_sha === afterWeb &&
    lease.native_deploy_git_sha === nativeSha && lease.admission_manifest_sha256 === plan.manifestHash &&
    lease.manifest_digest === plan.manifest.manifest_digest && pending.lease_id === lease.lease_id &&
    pending.owner_task_id === owner && pending.manifest_sha256 === plan.manifestHash &&
    pending.previous_deploy_id === plan.prior.state.current_deploy_id && pending.web_stage === 'PENDING',
  'WEB_SUCCESSOR_LEASE_INVALID');
  return { lease, pending };
}
async function main() {
  const argv = process.argv.slice(2);
  const args = Object.fromEntries(argv.flatMap((value, index) => value.startsWith('--') ? [[value.slice(2), argv[index + 1]]] : []));
  const action = args.action || 'precheck';
  check(['precheck', 'acquire', 'web-gate', 'finalize'].includes(action) &&
    args.manifest && path.resolve(args['production-root'] || '').toLowerCase() === production.toLowerCase() &&
    args.owner === owner, 'WEB_SUCCESSOR_ARGUMENTS_INVALID');
  const hasLease = action === 'web-gate' && args.mode === 'deploy' || action === 'finalize';
  const plan = await inspect(path.resolve(args.manifest), hasLease, action === 'finalize',
    action === 'finalize' ? path.resolve(args['web-receipt'] || '') : null);
  if (action === 'precheck' || action === 'web-gate' && args.mode === 'precheck') {
    console.log(JSON.stringify({ eligible: true, admission_manifest_sha256: plan.manifestHash,
      manifest_digest: plan.manifest.manifest_digest, file_count: plan.manifest.file_count,
      delta: plan.changed, production_touched: false }));
    return;
  }
  if (action === 'acquire') {
    const lease = { lease_id: randomUUID(), owner_task_id: owner, owner_window: 'F｜M1 最終整合',
      target_scope: 'WEB_ONLY', status: 'ACTIVE', promotion_mode: mode,
      web_deploy_git_sha: afterWeb, native_deploy_git_sha: nativeSha,
      admission_manifest: plan.manifestPath, admission_manifest_sha256: plan.manifestHash,
      manifest_digest: plan.manifest.manifest_digest, acquired_at: new Date().toISOString() };
    fs.mkdirSync(file(leaseDirRel));
    writeNew(leaseRel, lease);
    writeNew(pendingRel, { schema_version: 1, lease_id: lease.lease_id, owner_task_id: owner,
      previous_deploy_id: plan.prior.state.current_deploy_id, previous_web_sha: beforeWeb,
      native_sha: nativeSha, target_web_sha: afterWeb, manifest_sha256: plan.manifestHash,
      web_stage: 'PENDING', started_at: new Date().toISOString() });
    console.log(JSON.stringify({ acquired: true, lease_id: lease.lease_id, target_scope: 'WEB_ONLY' }));
    return;
  }
  const { lease } = transaction(plan);
  if (action === 'web-gate') {
    check(args.mode === 'deploy', 'WEB_SUCCESSOR_GATE_MODE_INVALID');
    console.log(JSON.stringify({ eligible: true, admission_manifest_sha256: plan.manifestHash,
      manifest_digest: plan.manifest.manifest_digest, lease_id: lease.lease_id }));
    return;
  }
  check(args.acceptance && args['web-receipt'], 'WEB_SUCCESSOR_FINAL_EVIDENCE_REQUIRED');
  const acceptance = readJson(path.resolve(args.acceptance));
  check(acceptance?.schema_version === 'm1-player-log-web-acceptance-v1' &&
    acceptance.web_git_sha === afterWeb && acceptance.normal_player_group === 0 &&
    acceptance.player_char_id === 150105 && acceptance.browser_player_log_pass === true &&
    acceptance.player_log_confirmed_only === true && acceptance.ownership_isolation_pass === true &&
    acceptance.minimap_moving_marker_pass === true && acceptance.test_fixture_not_recovery_pass === true,
  'WEB_SUCCESSOR_LIVE_ACCEPTANCE_INCOMPLETE');
  const webReceiptPath = path.resolve(args['web-receipt']);
  check(webReceiptPath.toLowerCase().startsWith(production.toLowerCase() + path.sep), 'WEB_RECEIPT_OUTSIDE_PRODUCTION');
  const webReceiptRel = path.relative(production, webReceiptPath).replaceAll('\\', '/');
  const deployed = readJson(webReceiptPath);
  check(deployed.result === 'CANDIDATE_ACTIVE' && deployed.lease_id === lease.lease_id &&
    deployed.predeploy_baseline === plan.prior.state.current_deploy_id,
  'WEB_SUCCESSOR_DEPLOY_RECEIPT_INVALID');
  const live = await runtime();
  const pids = [live.pids?.login, live.pids?.char, live.pids?.map, live.dashboard_pid].map(Number);
  check(pids.every(value => Number.isSafeInteger(value) && value > 0), 'RUNTIME_PID_EVIDENCE_MISSING');
  const deployId = `M1_PLAYER_LOG_WEB_${lease.lease_id}`;
  const receipt = { schema_version: 2, deploy_id: deployId, owner_task_id: owner, lease_id: lease.lease_id,
    canonical_product_checkpoint: afterWeb, web_git_sha: afterWeb, native_git_sha: nativeSha,
    github_remote: 'https://github.com/amadiz1988-boop/terminal-arpg.git', github_ref: 'refs/heads/main',
    ...receiptIdentity(plan.manifest),
    web_build_manifest: webReceiptRel.replace(/deploy-receipt\.json$/, 'manifest.json'),
    web_build_manifest_sha256: plan.manifestHash,
    web_deployment_receipt: { path: webReceiptRel, sha256: hash(webReceiptPath) },
    native_artifact_path: '.local/ro-stack/rathena/map-server.exe',
    native_build_sha256: plan.prior.state.current_native_binary_sha256,
    unchanged_native_receipt: plan.prior.old.native_deployment_receipt,
    runtime_pids: pids, openkore_runtime_count: 0,
    rollback_artifact: deployed.rollback_reference,
    files: plan.manifest.files.map(entry => ({ path: entry.path, sha256: entry.sha256 })),
    accepted_capabilities: plan.prior.state.accepted_capabilities,
    live_acceptance_results: { pass: true, evidence: acceptance },
    open_acceptance_debts: [], open_acceptance_debt_count: 0,
    m1_local_hunting_done: true, result: 'PROMOTED', deployed_at: new Date().toISOString() };
  check(receiptComplete(receipt, production), 'WEB_SUCCESSOR_FINAL_RECEIPT_INCOMPLETE');
  const finalRel = `.local/ro-stack/deployment-receipts/${deployId}.json`;
  writeNew(finalRel, receipt);
  writeAtomic(stateRel, { ...plan.prior.state, current_deploy_id: deployId, current_web_git_sha: afterWeb,
    last_deploy_receipt: finalRel, deployment_disposition: 'PROMOTED',
    production_drift: 'CLOSED', drift_reason: null, deployment_lease: 'FREE',
    open_acceptance_debts: [], open_acceptance_debt_count: 0,
    live_acceptance_results: { pass: true, evidence: path.resolve(args.acceptance) },
    m1_local_hunting_done: true, current_web_manifest_sha256: plan.manifestHash,
    rollback_metadata: { ...plan.prior.state.rollback_metadata, player_log_web: deployed.rollback_reference } });
  fs.unlinkSync(file(pendingRel));
  fs.unlinkSync(file(leaseRel));
  fs.rmdirSync(file(leaseDirRel));
  console.log(JSON.stringify({ finalized: true, deploy_id: deployId, web_git_sha: afterWeb,
    native_git_sha: nativeSha, lease_released: true, m1_local_hunting_done: true }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.log(JSON.stringify({ eligible: false, error: error.message })); process.exitCode = 1; });
}
