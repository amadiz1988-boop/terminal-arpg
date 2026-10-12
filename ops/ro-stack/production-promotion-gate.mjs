#!/usr/bin/env node
// Production promotion admission. All mutable state stays below ProductionRoot.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { receiptComplete } from './production-deployment-state.mjs';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const authorityFile = path.join(sourceRoot, 'docs/project-control/production-release-authority.json');
const sha = value => /^[0-9a-f]{40}$/i.test(String(value || ''));
const fileHash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const fail = code => { throw new Error(code); };
const run = (cwd, ...args) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) fail(`GIT_FAILED:${args[0]}:${(result.stderr || '').trim()}`);
  return result.stdout.trim();
};
export function gitRefReachable(root, remote, ref, commit) {
  if (!root || !remote || !ref || !sha(commit)) return false;
  if (run(root, 'remote', 'get-url', 'origin') !== remote) return false;
  const advertised = spawnSync('git', ['ls-remote', '--exit-code', 'origin', ref], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const tip = advertised.status === 0 ? advertised.stdout.trim().split(/\s/)[0] : '';
  if (!sha(tip)) return false;
  const fetch = spawnSync('git', ['fetch', '--no-tags', '--no-write-fetch-head', 'origin', ref], { cwd: root, windowsHide: true, timeout: 30000 });
  return fetch.status === 0 && spawnSync('git', ['merge-base', '--is-ancestor', commit, tip], { cwd: root, windowsHide: true }).status === 0;
}
function reachable(root, remote, ref, commit) {
  if (!/^https:\/\/github\.com\//.test(remote || '')) return false;
  return gitRefReachable(root, remote, ref, commit);
}
const within = (root, relative) => {
  if (typeof relative !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(relative) ||
      relative.split('/').some(part => part === '.' || part === '..' || !part)) fail('INVALID_PATH');
  const full = path.resolve(root, relative);
  if (!full.startsWith(path.resolve(root) + path.sep)) fail('PATH_ESCAPES_ROOT');
  let cursor = path.resolve(root);
  for (const part of relative.split('/')) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) fail('REPARSE_PATH_FORBIDDEN');
  }
  return full;
};

export function evaluatePromotion({ authority, state, candidate, currentHashes, lease, mode = 'precheck' }) {
  const errors = [];
  const reject = code => errors.push(code);
  if (authority.web?.repository !== candidate.repository ||
      !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/i.test(candidate.repository || '')) reject('CANONICAL_GITHUB_REMOTE_UNDEFINED');
  if (!authority.web?.release_ref || !candidate.ref || authority.web.release_ref !== candidate.ref) reject('CANONICAL_RELEASE_REF_UNDEFINED');
  if (!sha(candidate.sha) || candidate.head !== candidate.sha || !candidate.commitExists) reject('EXACT_GIT_SHA_REQUIRED');
  if (candidate.dirty) reject('CANDIDATE_WORKTREE_DIRTY');
  if (!candidate.pushed) reject('DEPLOY_SHA_NOT_ON_CANONICAL_GITHUB_REF');
  if (!candidate.nativePushed) reject('NATIVE_BASELINE_NOT_ON_CANONICAL_GITHUB_REF');
  if (!candidate.requiredFilesTracked) reject('UNTRACKED_REQUIRED_ASSET');
  if (!state || !sha(state.current_web_git_sha) || !sha(state.current_native_git_sha) ||
      !state.current_deploy_id || !state.last_deploy_receipt) reject('PRODUCTION_GIT_BASELINE_INVALID');
  if (state?.production_drift !== 'CLOSED') reject('PRODUCTION_DRIFT_OPEN');
  if (!currentHashes?.pass) reject('PRODUCTION_ARTIFACT_RECEIPT_MISMATCH');
  const accepted = state?.accepted_capabilities || [];
  const preserved = new Set(candidate.capabilities || []);
  const removed = new Set(candidate.intentionalRemovals || []);
  const decisions = new Set(candidate.committedDecisions || []);
  for (const capability of accepted) {
    if (!preserved.has(capability) && !(removed.has(capability) && decisions.has(capability))) {
      reject(`CANDIDATE_MISSING_CAPABILITY:${capability}`);
    }
  }
  if (mode === 'deploy' && (!lease || lease.owner_task_id !== candidate.owner ||
      lease.status !== 'ACTIVE' || lease.web_deploy_git_sha !== candidate.sha)) reject('DEPLOYMENT_LEASE_NOT_OWNED');
  if (lease && lease.status === 'ACTIVE' && lease.owner_task_id !== candidate.owner) reject('DEPLOYMENT_LEASE_HELD_BY_OTHER');
  return { eligible: errors.length === 0, errors,
    candidate_capabilities: [...preserved].sort(),
    production_accepted_capabilities_discovered: accepted.length,
    candidate_preserved: accepted.filter(id => preserved.has(id)).length,
    candidate_missing: accepted.filter(id => !preserved.has(id) && !(removed.has(id) && decisions.has(id))).length };
}

function facts(manifest, authority, state, owner, productionRoot) {
  const root = path.resolve(manifest.candidate_root);
  const commit = String(manifest.candidate_commit || '').toLowerCase();
  const remote = run(root, 'remote', 'get-url', 'origin');
  const head = run(root, 'rev-parse', 'HEAD');
  const status = run(root, 'status', '--porcelain=v1', '--untracked-files=all');
  const commitExists = sha(commit) && spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: root, windowsHide: true }).status === 0;
  const required = [...(manifest.files || []).map(item => item.path), ...(manifest.required_assets || [])];
  let baselineFiles = new Map();
  if (state?.last_deploy_receipt) {
    const baselinePath = within(productionRoot, state.last_deploy_receipt);
    if (fs.existsSync(baselinePath)) baselineFiles = new Map((readJson(baselinePath).files || []).map(x => [x.path, String(x.sha256 || '').toUpperCase()]));
  }
  const manifestFiles = new Map((manifest.files || []).map(x => [x.path, String(x.candidate_sha256 || '').toUpperCase()]));
  let requiredFilesTracked = required.length > 0;
  for (const relative of required) {
    const local = within(root, relative);
    const tracked = spawnSync('git', ['ls-tree', '-r', '--name-only', commit, '--', relative], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (!fs.existsSync(local) || tracked.status !== 0 || tracked.stdout.trim() !== relative) requiredFilesTracked = false;
    if (fs.existsSync(local) && fileHash(local) !== String((manifest.files || []).find(x => x.path === relative)?.candidate_sha256 || '').toUpperCase() &&
        (manifest.files || []).some(x => x.path === relative)) requiredFilesTracked = false;
    if (fs.existsSync(local) && !manifestFiles.has(relative) && baselineFiles.get(relative) !== fileHash(local)) requiredFilesTracked = false;
  }
  const pushed = remote === authority.web?.repository && commitExists &&
    reachable(root, remote, authority.web.release_ref, commit);
  const nativePushed = reachable(authority.native?.source_root, authority.native?.github_repository,
    authority.native?.release_ref, state?.current_native_git_sha);
  const decisionsPath = 'docs/project-control/production-capability-decisions.json';
  const capabilityPath = 'docs/project-control/production-capabilities.json';
  const capabilityBlob = spawnSync('git', ['show', `${commit}:${capabilityPath}`], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (capabilityBlob.status !== 0) requiredFilesTracked = false;
  let capabilities = [];
  if (capabilityBlob.status === 0) {
    const registry = JSON.parse(capabilityBlob.stdout);
    capabilities = (registry.capabilities || []).filter(item => item.id && Array.isArray(item.source_paths) &&
      item.source_paths.length && item.source_paths.every(relative => {
        const local = within(root, relative);
        const tracked = spawnSync('git', ['ls-tree', '-r', '--name-only', commit, '--', relative], { cwd: root, encoding: 'utf8', windowsHide: true });
        return tracked.status === 0 && tracked.stdout.trim() === relative && fs.existsSync(local) &&
          (manifestFiles.get(relative) === fileHash(local) || baselineFiles.get(relative) === fileHash(local));
      })).map(item => item.id);
  }
  let committedDecisions = [];
  const decisionBlob = spawnSync('git', ['show', `${commit}:${decisionsPath}`], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (decisionBlob.status === 0) {
    const decisions = JSON.parse(decisionBlob.stdout);
    committedDecisions = (decisions.intentional_removals || []).filter(x =>
      ['INTENTIONALLY_REMOVED', 'SUPERSEDED'].includes(x.disposition) && x.decision).map(x => x.capability);
  }
  return { repository: remote, ref: authority.web?.release_ref, sha: commit, head,
    commitExists, dirty: !!status, pushed, nativePushed, requiredFilesTracked, owner,
    capabilities, intentionalRemovals: manifest.intentional_removals || [], committedDecisions };
}

function productionHashes(productionRoot, state) {
  if (!state?.last_deploy_receipt) return { pass: false };
  const receiptPath = within(productionRoot, state.last_deploy_receipt);
  if (!fs.existsSync(receiptPath)) return { pass: false };
  const receipt = readJson(receiptPath);
  if (receipt.web_git_sha !== state.current_web_git_sha || receipt.native_git_sha !== state.current_native_git_sha ||
      receipt.deploy_id !== state.current_deploy_id || !receiptComplete(receipt, productionRoot)) return { pass: false };
  return { pass: true, receipt };
}

export const WEB_ONLY_DELTA_PATHS = Object.freeze([
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/dashboard/index.html',
  'ops/ro-stack/dashboard/ro-ui-kit.css',
  'ops/ro-stack/dashboard/styles.css',
]);
export const LOGIN_SELECT_CONTRACT = Object.freeze([
  'login-background-lofi-',
  '登入／建立帳號',
  "discordText === 'Discord'",
  "server === '伺服器正常'",
  'loginButtonDisabled === false',
  'win_login.png',
  'characterSelectVisible === true',
  'characterSelectForm',
  'gameAssetRequests === 0',
  '請先建立角色',
]);
const sameMembers = (left, right) => Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
  left.every(item => right.includes(item));
const refName = value => typeof value === 'string' && /^refs\/heads\/[A-Za-z0-9._/-]+$/.test(value);

export function gitRefTip(root, remote, ref) {
  if (!root || !remote || !refName(ref) || !fs.existsSync(root)) return '';
  if (run(root, 'remote', 'get-url', 'origin') !== remote) return '';
  const advertised = spawnSync('git', ['ls-remote', '--exit-code', 'origin', ref], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  if (advertised.status !== 0) return '';
  const tip = advertised.stdout.trim().split(/\s/)[0];
  return sha(tip) ? tip.toLowerCase() : '';
}

export function krmBaseReceiptAccepted(receipt, state) {
  if (!receipt || !state || receipt.schema_version !== 'krm-deployment-receipt-v1' || receipt.result !== 'PROMOTED') return false;
  if (receipt.deploy_id !== state.current_deploy_id || receipt.transaction_id !== state.current_deploy_id) return false;
  if (!sha(receipt.web_git_sha) || receipt.web_git_sha !== state.current_web_git_sha) return false;
  if (!sha(receipt.native_git_sha) || receipt.native_git_sha !== state.current_native_git_sha) return false;
  if (receipt.release?.asset_sha !== state.current_asset_git_sha) return false;
  if (receipt.live_acceptance_results?.pass !== true || receipt.openkore_runtime_count !== 0) return false;
  return sameMembers(receipt.accepted_capabilities, state.accepted_capabilities);
}

export function evaluateWebOnlyPromotion({ authority, state, evidence, lease, mode = 'precheck' }) {
  const errors = [];
  const reject = code => errors.push(code);
  if (evidence?.bypass === true || evidence?.force === true || evidence?.schemaVersion !== 'web-only-promotion-v1') {
    reject('WEB_ONLY_SCHEMA_INVALID');
  }
  if (authority.web?.repository !== evidence?.repository ||
      !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/i.test(evidence?.repository || '')) {
    reject('CANONICAL_GITHUB_REMOTE_UNDEFINED');
  }
  if (!refName(evidence?.releaseRef) || !refName(evidence?.nativeReleaseRef)) reject('CANONICAL_RELEASE_REF_UNDEFINED');
  if (!sha(evidence?.sha) || evidence?.head !== evidence?.sha || !evidence?.commitExists) reject('EXACT_GIT_SHA_REQUIRED');
  if (evidence?.dirty) reject('CANDIDATE_WORKTREE_DIRTY');
  if (!evidence?.webTipMatch) reject('DEPLOY_SHA_NOT_ON_CANONICAL_GITHUB_REF');
  if (!evidence?.nativeTipMatch) reject('NATIVE_BASELINE_NOT_ON_CANONICAL_GITHUB_REF');
  if (!evidence?.requiredFilesTracked) reject('UNTRACKED_REQUIRED_ASSET');
  if (!state || state.production_drift !== 'CLOSED' || !sha(state.current_web_git_sha) || !sha(state.current_native_git_sha) ||
      !state.current_deploy_id || !state.last_deploy_receipt) reject('PRODUCTION_GIT_BASELINE_INVALID');
  if (!evidence?.baseReceiptAccepted) reject('PRODUCTION_ARTIFACT_RECEIPT_MISMATCH');
  if (!evidence?.nativeUnchanged) reject('WEB_ONLY_NATIVE_CHANGED');
  if (!evidence?.assetsUnchanged) reject('WEB_ONLY_ASSET_CHANGED');
  if (!evidence?.sqlUnchanged || !evidence?.configUnchanged) reject('WEB_ONLY_UNDECLARED_DELTA');
  if (!evidence?.deltaExact || !evidence?.deltaHashesDiffer) reject('WEB_ONLY_DELTA_SCOPE_INVALID');
  if (!evidence?.productDiffExact) reject('WEB_ONLY_UNDECLARED_DELTA');
  if (evidence?.inheritedCapabilityCount !== evidence?.baseCapabilityCount ||
      evidence?.baseCapabilityCount !== (state?.accepted_capabilities || []).length) {
    reject('WEB_ONLY_CAPABILITY_INHERITANCE_FAILED');
  }
  if (!evidence?.deltaContractPass || evidence?.deltaTestCount !== LOGIN_SELECT_CONTRACT.length) {
    reject('WEB_ONLY_DELTA_CONTRACT_FAILED');
  }
  if (mode === 'deploy' && (!lease || lease.owner_task_id !== evidence?.owner || lease.status !== 'ACTIVE' ||
      lease.web_deploy_git_sha !== evidence?.sha)) reject('DEPLOYMENT_LEASE_NOT_OWNED');
  if (lease && lease.status === 'ACTIVE' && lease.owner_task_id !== evidence?.owner) reject('DEPLOYMENT_LEASE_HELD_BY_OTHER');
  return { eligible: errors.length === 0, errors, promotion_shape: 'FINALIZED_BASE_WEB_ONLY_DELTA',
    inherited_capability_count: evidence?.inheritedCapabilityCount || 0,
    base_capability_count: evidence?.baseCapabilityCount || 0,
    delta_test_count: evidence?.deltaTestCount || 0,
    target_web_sha: evidence?.sha || null, native_changed: false, assets_changed: false,
    sql_changed: false, config_changed: false };
}

function productDiffExact(root, baseSha, targetSha) {
  const diff = spawnSync('git', ['diff', '--name-only', baseSha, targetSha], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (diff.status !== 0) return false;
  const names = diff.stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
  const allowed = new Set(WEB_ONLY_DELTA_PATHS);
  if (!WEB_ONLY_DELTA_PATHS.every(item => names.includes(item))) return false;
  return names.every(item => allowed.has(item) || item.startsWith('docs/') || item === 'scripts/test-login-ui.mjs');
}

function inheritCapabilities({ productionRoot, candidateRoot, nativeRoot, nativeSha, receipt, registry }) {
  const accepted = receipt.accepted_capabilities || [];
  let inherited = 0;
  for (const id of accepted) {
    const item = (registry.capabilities || []).find(entry => entry.id === id);
    const paths = item?.source_paths || [];
    const ok = paths.every(relative => {
      if (WEB_ONLY_DELTA_PATHS.includes(relative)) return true;
      const produced = path.join(productionRoot, relative);
      const candidate = path.join(candidateRoot, relative);
      if (fs.existsSync(produced) && fs.existsSync(candidate)) return fileHash(produced) === fileHash(candidate);
      if (!nativeRoot || !relative.startsWith('src/')) return false;
      return spawnSync('git', ['cat-file', '-e', nativeSha + ':' + relative], { cwd: nativeRoot, windowsHide: true }).status === 0;
    });
    if (!ok) return { inheritedCapabilityCount: inherited, baseCapabilityCount: accepted.length };
    inherited += 1;
  }
  return { inheritedCapabilityCount: inherited, baseCapabilityCount: accepted.length };
}

function collectWebOnlyEvidence(manifest, authority, state, owner, productionRoot) {
  const block = manifest.web_only_delta || {};
  const root = path.resolve(manifest.candidate_root);
  const commit = String(manifest.candidate_commit || '').toLowerCase();
  const evidence = { schemaVersion: block.schema_version, bypass: block.bypass === true || manifest.bypass === true,
    force: block.force === true || manifest.force === true, repository: '', releaseRef: block.release_ref,
    nativeReleaseRef: block.native_release_ref, sha: commit, head: '', commitExists: false, dirty: true,
    webTipMatch: false, nativeTipMatch: false, requiredFilesTracked: false, owner, baseReceiptAccepted: false,
    nativeUnchanged: false, assetsUnchanged: false, sqlUnchanged: true, configUnchanged: true, deltaExact: false,
    deltaHashesDiffer: false, productDiffExact: false, inheritedCapabilityCount: 0, baseCapabilityCount: 0,
    deltaContractPass: false, deltaTestCount: 0 };
  if (block.schema_version !== 'web-only-promotion-v1' || block.base_final_receipt !== state?.last_deploy_receipt) return evidence;
  const nativeRoot = authority.native?.source_root;
  evidence.repository = run(root, 'remote', 'get-url', 'origin');
  evidence.head = run(root, 'rev-parse', 'HEAD').toLowerCase();
  evidence.commitExists = sha(commit) && spawnSync('git', ['cat-file', '-e', commit + '^{commit}'], { cwd: root, windowsHide: true }).status === 0;
  evidence.dirty = !!run(root, 'status', '--porcelain=v1', '--untracked-files=all');
  const receipt = readJson(within(productionRoot, state.last_deploy_receipt));
  const journalPath = path.join(productionRoot, '.local/ro-stack/krm-transactions', receipt.deploy_id || '', 'journal.json');
  const journal = fs.existsSync(journalPath) ? readJson(journalPath) : null;
  evidence.baseReceiptAccepted = krmBaseReceiptAccepted(receipt, state) && journal?.status === 'FINALIZED' &&
    journal.transaction_id === receipt.deploy_id;
  evidence.nativeUnchanged = receipt.native_git_sha === state.current_native_git_sha &&
    !((manifest.files || []).some(item => String(item.path).includes('rathena') || String(item.path).endsWith('.exe')));
  evidence.assetsUnchanged = receipt.release?.asset_sha === state.current_asset_git_sha &&
    !((manifest.files || []).some(item => String(item.path).startsWith('public/ro/client/ui/login-background-lofi-')));
  evidence.sqlUnchanged = !((manifest.files || []).some(item => String(item.path).startsWith('sql-files/')));
  evidence.configUnchanged = !((manifest.files || []).some(item => String(item.path) === 'ops/ro-stack/stack.config.psd1' ||
    String(item.path).includes('/conf/')));
  const files = manifest.files || [];
  evidence.deltaExact = files.length === WEB_ONLY_DELTA_PATHS.length &&
    WEB_ONLY_DELTA_PATHS.every(item => files.some(file => file.path === item));
  evidence.deltaHashesDiffer = evidence.deltaExact && files.every(file => {
    const source = within(root, file.path);
    const target = within(productionRoot, file.path);
    return fs.existsSync(source) && fs.existsSync(target) &&
      fileHash(source) === String(file.candidate_sha256 || '').toUpperCase() &&
      fileHash(target) === String(file.production_preimage_sha256 || '').toUpperCase() &&
      fileHash(source) !== fileHash(target);
  });
  evidence.requiredFilesTracked = evidence.deltaExact && files.every(file => {
    const tracked = spawnSync('git', ['ls-tree', '-r', '--name-only', commit, '--', file.path], {
      cwd: root, encoding: 'utf8', windowsHide: true });
    return tracked.status === 0 && tracked.stdout.trim() === file.path;
  });
  evidence.productDiffExact = sha(receipt.web_git_sha) && productDiffExact(root, receipt.web_git_sha, commit);
  evidence.webTipMatch = gitRefTip(root, evidence.repository, block.release_ref) === commit;
  const nativeRemote = nativeRoot && fs.existsSync(nativeRoot) ? run(nativeRoot, 'remote', 'get-url', 'origin') : '';
  evidence.nativeTipMatch = /^https:\/\/github\.com\//.test(nativeRemote) &&
    nativeRoot === path.resolve(authority.native?.source_root || '') &&
    gitRefTip(nativeRoot, nativeRemote, block.native_release_ref) === String(state.current_native_git_sha || '').toLowerCase();
  const registryBlob = spawnSync('git', ['show', commit + ':docs/project-control/production-capabilities.json'], {
    cwd: root, encoding: 'utf8', windowsHide: true });
  const testBlob = spawnSync('git', ['show', commit + ':scripts/test-login-ui.mjs'], {
    cwd: root, encoding: 'utf8', windowsHide: true });
  if (registryBlob.status === 0 && evidence.baseReceiptAccepted) {
    const inherited = inheritCapabilities({ productionRoot, candidateRoot: root, nativeRoot, nativeSha: state.current_native_git_sha,
      receipt, registry: JSON.parse(registryBlob.stdout) });
    evidence.inheritedCapabilityCount = inherited.inheritedCapabilityCount;
    evidence.baseCapabilityCount = inherited.baseCapabilityCount;
  }
  if (testBlob.status === 0) {
    const present = LOGIN_SELECT_CONTRACT.filter(marker => testBlob.stdout.includes(marker));
    evidence.deltaTestCount = present.length;
    evidence.deltaContractPass = present.length === LOGIN_SELECT_CONTRACT.length;
  }
  return evidence;
}

function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((value, index, all) => value.startsWith('--') ? [value.slice(2), all[index + 1]] : null).filter(Boolean));
  const mode = args.mode || 'precheck';
  if (!['precheck', 'deploy'].includes(mode) || !args.manifest || !args['production-root'] || !args.owner) fail('GATE_ARGUMENTS_REQUIRED');
  const authority = readJson(authorityFile);
  const manifest = readJson(args.manifest);
  const productionRoot = path.resolve(args['production-root']);
  const statePath = path.join(productionRoot, '.local/ro-stack/production-deployment-state.json');
  const leasePath = path.join(productionRoot, '.local/ro-stack/production-deployment-lease/lease.json');
  const state = fs.existsSync(statePath) ? readJson(statePath) : null;
  const lease = fs.existsSync(leasePath) ? readJson(leasePath) : null;
  if (manifest.web_only_delta) {
    const evidence = collectWebOnlyEvidence(manifest, authority, state, args.owner, productionRoot);
    const result = evaluateWebOnlyPromotion({ authority, state, evidence, lease, mode });
    process.stdout.write(JSON.stringify(result) + '\n');
    if (!result.eligible) process.exitCode = 1;
    return;
  }
  const result = evaluatePromotion({ authority, state, candidate: facts(manifest, authority, state, args.owner, productionRoot),
    currentHashes: productionHashes(productionRoot, state), lease, mode });
  process.stdout.write(JSON.stringify(result) + '\n');
  if (!result.eligible) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { process.stdout.write(JSON.stringify({ eligible: false, errors: [error.message] }) + '\n'); process.exitCode = 1; }
}
