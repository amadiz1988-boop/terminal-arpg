#!/usr/bin/env node
// CI-824-TW only: reconcile one already-deployed first promotion with two UI debts.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundedPath, digest, readJson, legacyIdentity, verifyLegacyBaseline, pendingPath } from './legacy-production-baseline.mjs';
import { readManifest, receiptIdentity, verifyWebReceipt } from './web-complete-manifest.mjs';
import { activeNativeReceiptPath, nativeReceiptValid, equalHash } from './native-promotion-contract.mjs';
import { amendmentAdapter, gracefulShutdownLiveSatisfied } from './native-candidate-amendment.mjs';

export const scope = Object.freeze({
  baton: 'CI-824-TW', owner: 'F｜M1 最終整合',
  leaseId: '869f1725-dbd0-452d-b9dd-37ee79cc3f9a',
  nativeSha: '6b87b345f18049d4cbba6d68cc1fee0447f6081e',
  webSha: 'c514feca8042157393060c054631ab7f1c440221',
  root: 'C:\\Users\\Administrator\\ghost-island-production\\ro-stack',
  nativeSource: 'C:\\Users\\Administrator\\source\\ghost-island-rathena-m1-ammo-safe-block-release-v1',
  webRemote: 'https://github.com/amadiz1988-boop/terminal-arpg.git',
  nativeRemote: 'https://github.com/amadiz1988-boop/ghost-island-rathena.git',
  nativeRef: 'refs/heads/codex/m1-world-map-teleport-contract-v1',
  debts: ['MINIMAP_MOVING_MARKER', 'PLAYER_LOG_FARM_HANDOFF']
});
const sha = x => /^[a-f0-9]{40}$/i.test(x || '');
const check = (ok, code) => { if (!ok) throw Error(code); };
const stamp = () => new Date().toISOString();
const governance = root => ({
  state: boundedPath(root, '.local/ro-stack/production-deployment-state.json'),
  pending: boundedPath(root, pendingPath),
  lease: boundedPath(root, '.local/ro-stack/production-deployment-lease/lease.json'),
  closed: boundedPath(root, `.local/ro-stack/first-github-first-promotion.closed-${scope.leaseId}.json`),
  receipt: boundedPath(root, `.local/ro-stack/deployment-receipts/ci824-open-ui-debt-${scope.leaseId}.json`)
});
const writeNew = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n', { flag: 'wx' }); };
const replace = (file, body) => { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(body, null, 2) + '\n', { flag: 'wx' }); fs.renameSync(tmp, file); };
function git(root, ...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  check(r.status === 0 && !r.error, 'SOURCE_PROVENANCE_FAILED');
  return r.stdout.trim();
}
function reachable(root, remote, ref, commit) {
  check(sha(commit) && git(root, 'remote', 'get-url', 'origin') === remote, 'SOURCE_PROVENANCE_FAILED');
  const tip = git(root, 'ls-remote', '--exit-code', 'origin', ref).split(/\s/)[0];
  check(sha(tip), 'SOURCE_PROVENANCE_FAILED');
  git(root, 'fetch', '--no-tags', '--no-write-fetch-head', 'origin', ref);
  git(root, 'merge-base', '--is-ancestor', commit, tip);
  return { remote, ref, commit, tip };
}
export function verifyDebtDecision({ lease, state, pending, native, web, runtime, health, rollbackReady, accepted, productionHashesMatch, provenance, locksClear }) {
  check(lease?.lease_id === scope.leaseId && lease.owner_task_id === scope.owner && lease.status === 'ACTIVE' &&
    lease.promotion_mode === 'FIRST_GITHUB_FIRST_PROMOTION', 'LEASE_IDENTITY_INVALID');
  check(lease.native_deploy_git_sha === scope.nativeSha && lease.web_deploy_git_sha === scope.webSha &&
    pending?.lease_id === scope.leaseId && pending.owner_task_id === scope.owner &&
    pending.native_git_sha === scope.nativeSha && pending.web_git_sha === scope.webSha, 'DEPLOYED_SHA_MISMATCH');
  check(legacyIdentity(state) && state.first_promotion_phase === 'FIRST_PROMOTION_NATIVE_STAGE_COMPLETE' &&
    state.production_drift === 'OPEN' && state.drift_reason === 'FIRST_PROMOTION_PENDING_FINAL_RECEIPT', 'PROMOTION_STATE_INVALID');
  check(native?.native_git_sha === scope.nativeSha && native.lease_id === scope.leaseId &&
    native.owner_task_id === scope.owner && native.acceptance_status === 'NATIVE_CANDIDATE_ACTIVE' &&
    native.runtime_health?.pass === true && native.openkore_runtime_count === 0 &&
    native.old_runtime_retirement?.forced === false, 'FAILED_NATIVE_PROMOTION');
  check(web?.mode === 'DEPLOY' && web.result === 'CANDIDATE_ACTIVE' &&
    web.deployment_result === 'COMPLETE_CANDIDATE_ACTIVE' && web.PRODUCTION_FILESET_MATCHES_MANIFEST === true &&
    web.owner_task_id === scope.owner && web.lease_id === scope.leaseId && !web.rollback_performed, 'FAILED_WEB_PROMOTION');
  check(runtime?.pass === true && runtime.counts?.login === 1 && runtime.counts?.char === 1 &&
    runtime.counts?.map === 1 && runtime.dashboard_pid > 0 && runtime.database_pid > 0 &&
    runtime.openkore_runtime_count === 0 && runtime.procdump_process_identity?.PROCESS_IDENTITY_MATCH === 'YES' &&
    runtime.procdump_process_identity?.target_pid === runtime.pids?.map, 'RUNTIME_UNHEALTHY');
  check(health?.STATUS === 'OK' && health.RESULT?.healthy === true &&
    Object.values(health.RESULT.listeners || {}).every(x => x === true) &&
    health.RESULT.dashboardPid === runtime.dashboard_pid, 'RUNTIME_UNHEALTHY');
  check(rollbackReady === true, 'ROLLBACK_NOT_READY');
  check(productionHashesMatch === true, 'DEPLOYED_HASH_MISMATCH');
  check(provenance?.web?.commit === scope.webSha && provenance?.native?.commit === scope.nativeSha, 'SOURCE_PROVENANCE_FAILED');
  check(locksClear === true, 'ACTIVE_OR_FAILED_DEPLOYMENT_STAGE');
  check(accepted?.baton === scope.baton && accepted.workline === 'M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1' &&
    accepted.m1LocalHuntingDone === false && accepted.liveAcceptancePass === false &&
    Array.isArray(accepted.openDebts) && JSON.stringify([...accepted.openDebts].sort()) === JSON.stringify([...scope.debts].sort()) &&
    accepted.gates && Object.keys(accepted.gates).sort().join(',') ===
      ['source','artifact','security','rollback','runtime','teleport','arrival','autoFarm','target','normalStop','idleAfterStop','noRestart','notQuarantined','openkoreZero'].sort().join(',') &&
    Object.values(accepted.gates).every(g => g?.pass === true && typeof g.evidence === 'string' && g.evidence.length > 0), 'ACCEPTANCE_GATE_INVALID');
  return true;
}

export function acceptedNativeArtifactProjection(native) {
  check(native?.artifacts?.length===3 && native.artifacts.every(x=>x.path && /^[a-f0-9]{64}$/i.test(x.sha256)) &&
    native.artifacts.find(x=>x.path.endsWith('/map-server.exe'))?.sha256===native.new_binary_sha256,
  'NATIVE_ARTIFACT_PROJECTION_INVALID');
  return {native_binaries:native.artifacts.map(x=>({path:x.path,sha256:x.sha256})),
    current_native_binary_sha256:native.new_binary_sha256};
}
export function verifyFinalEvidence(evidence) {
  const frames = evidence?.marker?.frames;
  check(evidence?.baton === scope.baton && evidence.workline === 'M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1' &&
    evidence.marker?.pass === true && Array.isArray(frames) && frames.length === 2 &&
    frames.every(f => typeof f.at === 'string' && Number.isFinite(Date.parse(f.at)) &&
      /^[a-z0-9_]{1,31}$/.test(f.map || '') && Number.isInteger(f.x) && Number.isInteger(f.y) &&
      Number.isFinite(f.marker?.x) && Number.isFinite(f.marker?.y) &&
      typeof f.screenshot?.path === 'string' && /^[a-f0-9]{64}$/i.test(f.screenshot.sha256 || '')) &&
    frames[0].map === frames[1].map && Date.parse(frames[0].at) < Date.parse(frames[1].at) &&
    (frames[0].x !== frames[1].x || frames[0].y !== frames[1].y) &&
    (frames[0].marker.x !== frames[1].marker.x || frames[0].marker.y !== frames[1].marker.y) &&
    evidence.playerLog?.pass === true &&
    ['FARM_ACCEPTED','ARRIVED','AUTO_FARM_STARTED','TARGET_ACQUIRED'].every(k =>
      typeof evidence.playerLog.facts?.[k]?.browserText === 'string' &&
      evidence.playerLog.facts[k].browserText.length > 0 &&
      typeof evidence.playerLog.facts[k].authority === 'string' && evidence.playerLog.facts[k].authority.length > 0) &&
    evidence.inheritedGates?.pass === true && evidence.inheritedGates?.evidence &&
    evidence.liveAcceptance?.pass === true && evidence.liveAcceptance?.evidence, 'FINAL_UI_EVIDENCE_INCOMPLETE');
  return true;
}
function findWeb(root) {
  const base = boundedPath(root, '.local/ro-stack/dashboard/deploy-receipts');
  const hits = fs.readdirSync(base, { withFileTypes: true }).filter(x => x.isDirectory()).flatMap(x => {
    const dir = path.join(base, x.name), file = path.join(dir, 'manifest.json');
    if (!fs.existsSync(file)) return [];
    try { const m = readManifest(file); return m.web_git_sha === scope.webSha ? [{ m, dir, file }] : []; } catch { return []; }
  });
  check(hits.length === 1, 'WEB_DEPLOY_RECEIPT_AMBIGUOUS');
  const hit = hits[0], deployedFile = path.join(hit.dir, 'deploy-receipt.json');
  const relative = path.relative(root, deployedFile).replaceAll('\\', '/');
  const reference = { ...receiptIdentity(hit.m), owner_task_id: scope.owner, lease_id: scope.leaseId,
    files: hit.m.files, web_deployment_receipt: { path: relative, sha256: digest(deployedFile) } };
  const verified = verifyWebReceipt(reference, root);
  return { ...hit, deployed: verified.deployed, reference: reference.web_deployment_receipt,
    manifestReference: { path: path.relative(root, hit.file).replaceAll('\\', '/'), sha256: digest(hit.file) } };
}
async function observed(root, lease, pending, sourceRoot, accepted) {
  const nativePath = boundedPath(root, activeNativeReceiptPath(pending));
  const native = readJson(nativePath);
  check(equalHash(digest(nativePath), pending.native_receipt_sha256) &&
    nativeReceiptValid(native, { nativeSha: scope.nativeSha, leaseId: scope.leaseId,
      manifestHash: lease.native_candidate_manifest_sha256 }) &&
    native.artifacts.every(x => equalHash(digest(boundedPath(root, x.path)), x.sha256)) &&
    (native.config_artifacts || []).every(x => equalHash(digest(boundedPath(root, x.path)), x.sha256)) &&
    gracefulShutdownLiveSatisfied(root, lease, pending), 'NATIVE_DEPLOY_RECEIPT_INVALID');
  const web = findWeb(root);
  const provenance = {
    web: reachable(sourceRoot, scope.webRemote, 'refs/heads/main', scope.webSha),
    native: reachable(scope.nativeSource, scope.nativeRemote, scope.nativeRef, scope.nativeSha)
  };
  check(native.production_source_ref === scope.nativeRef, 'SOURCE_PROVENANCE_FAILED');
  const runtime = await amendmentAdapter(root, scope.owner, scope.leaseId)('snapshot');
  const { runConsole } = await import('./ghost-island-dev.mjs');
  const health = await runConsole(['runtime', 'health']);
  const g = governance(root);
  const locksClear = ['native-deploy.lock','native-amendment-deploy.lock','native-graceful-cycle.lock'].every(x =>
    !fs.existsSync(boundedPath(root, `.local/ro-stack/${x}`)));
  const state = readJson(g.state), rollbackReady = verifyLegacyBaseline(root, state).rollbackReady;
  const productionHashesMatch = native.artifacts.every(x => equalHash(digest(boundedPath(root, x.path)), x.sha256)) &&
    (native.config_artifacts || []).every(x => equalHash(digest(boundedPath(root, x.path)), x.sha256));
  verifyDebtDecision({ lease, state, pending, native, web: web.deployed, runtime, health, rollbackReady,
    accepted, productionHashesMatch, provenance, locksClear });
  return { native, nativePath, web, provenance, runtime, health, state, rollbackReady };
}

export async function acceptOpenDebt({ root, sourceRoot, evidenceFile, execute = false }) {
  check(path.resolve(root).toLowerCase() === scope.root.toLowerCase(), 'PRODUCTION_ROOT_INVALID');
  const g = governance(root), lease = readJson(g.lease), pending = readJson(g.pending);
  const accepted = readJson(evidenceFile), evidenceHash = digest(evidenceFile);
  const v = await observed(root, lease, pending, sourceRoot, accepted);
  const nativeProjection=acceptedNativeArtifactProjection(v.native);
  const receipt = { schema_version: 'ci824-open-ui-debt-v1', result: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',
    baton: scope.baton, workline: accepted.workline, lease_id: scope.leaseId, owner_task_id: scope.owner,
    web_git_sha: scope.webSha, native_git_sha: scope.nativeSha,
    web_deployment_receipt: v.web.reference, web_build_manifest: v.web.manifestReference,
    native_deployment_receipt: { path: path.relative(root, v.nativePath).replaceAll('\\', '/'), sha256: digest(v.nativePath) },
    rollback: { legacy: v.state.legacy_rollback, web: v.web.deployed.rollback_reference,
      native: v.native.rollback_reference }, rollback_ready: v.rollbackReady,
    provenance: v.provenance, runtime: v.runtime, health: v.health,
    accepted_gates: accepted.gates, accepted_evidence: { path: evidenceFile, sha256: evidenceHash },
    open_acceptance_debts: scope.debts, open_acceptance_debt_count: 2,
    live_acceptance_results: { pass: false }, m1_local_hunting_done: false,
    pending_journal_sha256: digest(g.pending), prior_state_sha256: digest(g.state),
    authorized_at: stamp(), authorization: 'CI-824-TW attachment 98458e90-985e-4fff-af92-3aa4f5422112' };
  if (!execute) return { eligible: true, result: receipt.result, debts: receipt.open_acceptance_debts,
    native: receipt.native_git_sha, web: receipt.web_git_sha, lease: receipt.lease_id, runtime: v.runtime.pids };
  check(!fs.existsSync(g.closed) && !fs.existsSync(g.receipt), 'DEBT_DISPOSITION_ALREADY_EXISTS');
  // Re-read the guarded files immediately before committing the terminal journal.
  check(equalHash(digest(g.state), receipt.prior_state_sha256) &&
    equalHash(digest(g.pending), receipt.pending_journal_sha256) &&
    readJson(g.lease).lease_id === scope.leaseId, 'PROMOTION_CHANGED_DURING_CHECK');
  writeNew(g.receipt, receipt);
  const closed = { ...pending, journal_status: 'CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT',
    terminal_disposition: receipt.result, receipt: path.relative(root, g.receipt).replaceAll('\\', '/'),
    receipt_sha256: digest(g.receipt), closed_at: stamp(), open_acceptance_debts: scope.debts,
    live_acceptance_results: { pass: false }, m1_local_hunting_done: false, project_control_authorization: scope.baton };
  writeNew(g.closed, closed);
  const next = { ...v.state, baseline_mode: 'GITHUB_FIRST', historical_provenance: 'GITHUB_FIRST_RECEIPT',
    ...nativeProjection,
    current_web_git_sha: scope.webSha, current_native_git_sha: scope.nativeSha, production_drift: 'CLOSED',
    drift_reason: null, deployment_disposition: receipt.result,
    open_acceptance_debts: scope.debts, open_acceptance_debt_count: 2,
    live_acceptance_results: { pass: false }, m1_local_hunting_done: false,
    current_deploy_id: `CI824_DEBT_${scope.leaseId}`, last_deploy_receipt: closed.receipt,
    accepted_capabilities: lease.candidate_capabilities, legacy_bootstrap_available: false,
    legacy_bootstrap_origin: v.state.current_deploy_id,
    rollback_metadata: receipt.rollback, first_promotion_closed_journal: path.relative(root, g.closed).replaceAll('\\', '/'),
    first_promotion_closed_journal_sha256: digest(g.closed), first_promotion_phase: closed.journal_status };
  replace(g.state, next);
  check(readJson(g.state).deployment_disposition === receipt.result &&
    readJson(g.closed).receipt_sha256 === digest(g.receipt), 'DEBT_DISPOSITION_DURABILITY_FAILED');
  fs.unlinkSync(g.pending);
  fs.unlinkSync(g.lease);
  fs.rmdirSync(path.dirname(g.lease));
  check(!fs.existsSync(g.pending) && !fs.existsSync(g.lease), 'LEASE_RELEASE_FAILED');
  return { eligible: true, result: receipt.result, leaseReleased: true, receipt: closed.receipt,
    closedJournal: next.first_promotion_closed_journal, debts: scope.debts };
}

export async function closeOpenDebt({ root, sourceRoot, evidenceFile, execute = false }) {
  check(path.resolve(root).toLowerCase() === scope.root.toLowerCase(), 'PRODUCTION_ROOT_INVALID');
  const g = governance(root), state = readJson(g.state), debt = readJson(g.receipt), closed = readJson(g.closed);
  const evidence = readJson(evidenceFile);
  check(state.deployment_disposition === 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT' &&
    state.current_native_git_sha === scope.nativeSha && state.current_web_git_sha === scope.webSha &&
    JSON.stringify(state.open_acceptance_debts) === JSON.stringify(scope.debts) &&
    !fs.existsSync(g.pending) && !fs.existsSync(g.lease) &&
    equalHash(digest(g.receipt), closed.receipt_sha256) &&
    equalHash(digest(g.closed), state.first_promotion_closed_journal_sha256), 'DEBT_STATE_INVALID');
  verifyFinalEvidence(evidence);
  for (const frame of evidence.marker.frames) {
    const screenshot = path.resolve(frame.screenshot.path);
    check(screenshot.startsWith(path.resolve(sourceRoot, '.local') + path.sep), 'MARKER_SCREENSHOT_SCOPE_INVALID');
    check(equalHash(digest(screenshot), frame.screenshot.sha256), 'MARKER_SCREENSHOT_HASH_MISMATCH');
  }
  const native = readJson(boundedPath(root, debt.native_deployment_receipt.path));
  check(equalHash(digest(boundedPath(root, debt.native_deployment_receipt.path)), debt.native_deployment_receipt.sha256) &&
    native.artifacts.every(x => equalHash(digest(boundedPath(root, x.path)), x.sha256)), 'DEPLOYED_HASH_MISMATCH');
  verifyWebReceipt({ ...readManifest(boundedPath(root, debt.web_build_manifest.path)),
    ...receiptIdentity(readManifest(boundedPath(root, debt.web_build_manifest.path))),
    files: readManifest(boundedPath(root, debt.web_build_manifest.path)).files,
    owner_task_id: scope.owner, lease_id: scope.leaseId, web_deployment_receipt: debt.web_deployment_receipt }, root);
  reachable(sourceRoot, scope.webRemote, 'refs/heads/main', scope.webSha);
  reachable(scope.nativeSource, scope.nativeRemote, scope.nativeRef, scope.nativeSha);
  const runtime = await amendmentAdapter(root, scope.owner, scope.leaseId)('snapshot');
  const { runConsole } = await import('./ghost-island-dev.mjs');
  const health = await runConsole(['runtime', 'health']);
  check(runtime.pass && runtime.counts.login === 1 && runtime.counts.char === 1 && runtime.counts.map === 1 &&
    runtime.openkore_runtime_count === 0 && health.STATUS === 'OK' && health.RESULT.healthy === true, 'RUNTIME_UNHEALTHY');
  if (!execute) return { eligible: true, result: 'PROMOTED', remainingDebts: 0 };
  const finalPath = boundedPath(root, `.local/ro-stack/deployment-receipts/ci824-final-${scope.leaseId}.json`);
  check(!fs.existsSync(finalPath), 'FINAL_RECEIPT_ALREADY_EXISTS');
  const final = { ...debt, result: 'PROMOTED', promoted_from: 'PROMOTED_WITH_OPEN_ACCEPTANCE_DEBT',
    open_acceptance_debts: [], open_acceptance_debt_count: 0,
    live_acceptance_results: { pass: true, evidence }, m1_local_hunting_done: true, finalized_at: stamp(),
    prior_debt_receipt_sha256: digest(g.receipt), current_runtime: runtime };
  writeNew(finalPath, final);
  replace(g.state, { ...state, deployment_disposition: 'PROMOTED', open_acceptance_debts: [],
    open_acceptance_debt_count: 0, live_acceptance_results: final.live_acceptance_results,
    m1_local_hunting_done: true, last_deploy_receipt: path.relative(root, finalPath).replaceAll('\\', '/'),
    first_promotion_phase: 'FIRST_PROMOTION_COMPLETE' });
  return { result: 'PROMOTED', m1LocalHuntingDone: true, receipt: path.relative(root, finalPath).replaceAll('\\', '/') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).flatMap((x, i, a) => x.startsWith('--') ? [[x.slice(2), a[i + 1]]] : []));
  try {
    const options = { root: args['production-root'], sourceRoot: args['web-source-root'], evidenceFile: args.evidence, execute: args.execute === 'true' };
    const r = args.action === 'accept' ? await acceptOpenDebt(options) : args.action === 'close' ? await closeOpenDebt(options) : (() => { throw Error('INVALID_ACTION'); })();
    console.log(JSON.stringify(r));
  } catch (error) { console.log(JSON.stringify({ eligible: false, error: error.message })); process.exitCode = 1; }
}
