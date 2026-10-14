// Product projection only. Durable KRM evidence retains all release authority.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const STATE = '.local/ro-stack/production-deployment-state.json';
const LEASE = '.local/ro-stack/production-deployment-lease/lease.json';
const PENDING = '.local/ro-stack/krm-successor.pending.json';
const RUNNER_ROOT = 'C:/Users/Administrator/.local/ghost-island-deployment-runs';
const PHASES = ['admission', 'seal', 'apply', 'health', 'acceptance', 'finalize'];
const hash = b => createHash('sha256').update(b).digest('hex').toUpperCase();
const hex = s => typeof s === 'string' && /^[a-f0-9]{64}$/i.test(s);
const id = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(s);
const check = (v, code) => { if (!v) throw Error(code); };
const evidence = r => ({ path: r.path, present: r.present, sha256: r.sha256, ...(r.error ? { error: r.error } : {}) });

function guardedPath(root, relative) {
  check(typeof relative === 'string' && relative.length > 0 && !/[\\:\x00-\x1f<>"|?*]/.test(relative) &&
    relative.split('/').every(p => p && p !== '.' && p !== '..' && !/[. ]$/.test(p)), 'EVIDENCE_PATH_INVALID');
  const base = path.resolve(root), target = path.resolve(base, relative);
  check(target.startsWith(base + path.sep), 'EVIDENCE_PATH_ESCAPE');
  for (let p = target; ; p = path.dirname(p)) {
    if (fs.existsSync(p)) check(!fs.lstatSync(p).isSymbolicLink(), 'EVIDENCE_REPARSE_PATH');
    if (p === path.dirname(p)) break;
  }
  return target;
}

function reader() {
  const observations = new Map();
  const read = (root, relative, json = true) => {
    const row = { path: relative, present: false, sha256: null, value: null };
    try {
      const p = guardedPath(root, relative);
      if (fs.existsSync(p)) {
        row.present = true;
        const before = fs.statSync(p);
        check(before.isFile() && before.size <= 64 * 1024 * 1024, 'EVIDENCE_FILE_BOUND');
        const b = fs.readFileSync(p), after = fs.statSync(p);
        row.sha256 = hash(b);
        check(before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino, 'EVIDENCE_CHANGED_DURING_READ');
        if (json) {
          row.value = JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
          check(row.value && typeof row.value === 'object' && !Array.isArray(row.value), 'EVIDENCE_OBJECT_REQUIRED');
        }
      }
      observations.set(p, { root, relative, row });
    } catch (e) { row.error = e instanceof SyntaxError ? 'INVALID_JSON' : e.message; }
    return row;
  };
  const changed = () => {
    const errors = [];
    for (const [p, { root, relative, row }] of observations) {
      try {
        guardedPath(root, relative);
        check(fs.existsSync(p) === row.present, 'EVIDENCE_PRESENCE_CHANGED');
        if (row.present) check(fs.statSync(p).size <= 64 * 1024 * 1024 && hash(fs.readFileSync(p)) === row.sha256, 'EVIDENCE_BYTES_CHANGED');
      } catch (e) { errors.push(e.message + ':' + relative); }
    }
    return errors;
  };
  return { read, changed };
}

function runnerProjection(root, read, now) {
  let claims;
  try {
    // Guard the root and its ancestors without creating an index or any task.
    guardedPath(root, 'root-observation');
    if (!fs.existsSync(root)) return [];
    claims = fs.readdirSync(root).filter(n => /^execution-[A-F0-9]{64}\.json$/.test(n)).sort();
    check(claims.length <= 256, 'RUNNER_INDEX_BOUND');
  } catch (e) { return [{ status: 'UNKNOWN', error_code: e.message, product_success: false }]; }
  return claims.map(name => {
    let runId = null;
    try {
      const index = read(root, name), c = index.value;
      check(!index.error && c && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(c.run_id), 'RUNNER_INDEX_INVALID');
      runId = c.run_id;
      const directory = path.resolve(root, runId);
      check(path.resolve(c.run_directory ?? '') === directory && directory.startsWith(path.resolve(root) + path.sep), 'RUNNER_INDEX_PATH');
      const descriptor = read(root, runId + '/descriptor.json'), d = descriptor.value;
      check(!descriptor.error && hex(c.descriptor_sha256) && descriptor.sha256 === c.descriptor_sha256 &&
        d?.schema_version === 'krm-session-runner-v1' && d.run_id === runId &&
        path.resolve(d.run_directory ?? '') === directory && path.resolve(d.execution_claim ?? '') === path.resolve(root, name) &&
        path.isAbsolute(d.node_path ?? '') && hex(d.node_sha256), 'RUNNER_DESCRIPTOR_INVALID');
      const claim = read(root, runId + '/claim.json'), heartbeat = read(root, runId + '/heartbeat.json'), result = read(root, runId + '/result.json');
      check(!claim.error && !heartbeat.error && !result.error, 'RUNNER_EVIDENCE_INVALID');
      if (result.present) {
        const r = result.value;
        check(r.schema_version === 'krm-session-runner-result-v1' && ['EXITED', 'INTERRUPTED'].includes(r.status) &&
          r.run_id === runId && r.descriptor_sha256 === descriptor.sha256 && Number.isInteger(r.exit_code), 'RUNNER_RESULT_INVALID');
        for (const n of ['stdout', 'stderr']) {
          const log = read(root, runId + '/' + n + '.log', false);
          check(!log.error && log.present && hex(r[n + '_sha256']) && log.sha256 === r[n + '_sha256'], 'RUNNER_LOG_CHANGED');
        }
        return { status: r.status, run_id: runId, exit_code: r.exit_code, product_success: false, final: r };
      }
      const a = claim.value, b = heartbeat.value, age = now - Date.parse(b?.at);
      check(a?.run_id === runId && a.descriptor_sha256 === descriptor.sha256 && a.path === d.node_path && a.sha256 === d.node_sha256 &&
        Number.isInteger(a.pid) && a.pid > 0 && Number.isFinite(Date.parse(a.started_at)), 'RUNNER_CLAIM_INVALID');
      const fresh = b?.run_id === runId && b.pid === a.pid && Number.isFinite(age) && age >= 0 && age < 15000;
      return { status: fresh ? 'RUNNING' : 'UNKNOWN', run_id: runId, claim: a, heartbeat: b,
        observation_basis: 'HASH_BOUND_DURABLE_HEARTBEAT_ONLY', process_liveness: 'NOT_PROBED', product_success: false };
    } catch (e) { return { status: 'UNKNOWN', run_id: runId, error_code: e.message, product_success: false }; }
  });
}

function terminalProjection(intent, readTx, read, root, transactionId) {
  if (!intent.present) return { prefix: null, error: null };
  try {
    const t = intent.value;
    check(!intent.error && ['krm-v2-terminal-intent-v1', 'krm-g95-terminal-intent-v1'].includes(t?.schema_version) &&
      t.receipt?.transaction_id === transactionId && t.journal?.transaction_id === transactionId && t.journal.status === 'FINALIZED' &&
      t.receipt.result === 'PROMOTED' && t.state?.current_deploy_id === transactionId &&
      t.closed && t.released && t.expected_journal && t.expected_state && t.expected_pending && t.expected_lease, 'TERMINAL_INTENT_INVALID');
    const steps = [['final-receipt.json', undefined, t.receipt], ['journal.json', t.expected_journal, t.journal],
      [STATE, t.expected_state, t.state], ['closed.json', undefined, t.closed],
      [PENDING, t.expected_pending, undefined], [LEASE, t.expected_lease, undefined], ['lease-released.json', undefined, t.released]];
    const actual = steps.map(([n]) => n.startsWith('.local/') ? read(root, n) : readTx(n));
    check(actual.every(r => !r.error), 'TERMINAL_EVIDENCE_INVALID');
    for (let n = 0; n <= steps.length; n++) {
      if (steps.every(([, before, after], i) => isDeepStrictEqual(actual[i].present ? actual[i].value : undefined, i < n ? after : before)))
        return { prefix: n, error: null };
    }
    throw Error('TERMINAL_PREFIX_CHANGED');
  } catch (e) { return { prefix: null, error: e.message }; }
}

// Native KRM finalize has no terminal intent; its closure is final receipt,
// released lease receipt, closed.json and an absent lease/pending pair.
function nativeTerminalProjection(j, readTx, read, root, s) {
  try {
    const ref = j.final_receipt, closed = readTx('closed.json'), released = readTx('lease-released.json');
    const lease = read(root, LEASE), pending = read(root, PENDING);
    check([closed, released, lease, pending].every(r => !r.error), 'TERMINAL_EVIDENCE_INVALID');
    const same = r => r?.path === ref?.path && typeof r?.sha256 === 'string' && r.sha256.toUpperCase() === ref.sha256?.toUpperCase();
    check(closed.present && released.present && same(closed.value.receipt) && same(released.value.terminal_receipt) &&
      closed.value.transaction_id === j.transaction_id && released.value.transaction_id === j.transaction_id, 'NATIVE_TERMINAL_CLOSURE_INCOMPLETE');
    check(!lease.present && !pending.present && s?.deployment_lease === 'RELEASED' && s.production_drift === 'CLOSED', 'NATIVE_TERMINAL_LEASE_OPEN');
    return { prefix: 7, error: null };
  } catch (e) { return { prefix: null, error: e.message }; }
}

// KRM v2 transactions keep the manifest under bundle/, bound by the journal bundle hash.
function bundleChain(readTx, bundleSha256, dir) {
  const bundle = readTx(dir + 'bundle.json');
  try {
    check(!bundle.error && bundle.present && hex(bundleSha256) && bundle.sha256 === bundleSha256.toUpperCase(), 'KRM_BUNDLE_UNVERIFIED');
    const ref = bundle.value.manifest, name = ref?.path;
    check(typeof name === 'string' && /^[A-Za-z0-9._-]+\.json$/.test(name) && hex(ref.sha256), 'KRM_BUNDLE_MANIFEST_REF');
    const manifest = readTx(dir + name);
    check(!manifest.error && manifest.present && manifest.sha256 === ref.sha256.toUpperCase(), 'KRM_BUNDLE_MANIFEST_CHANGED');
    return { bundle, manifest };
  } catch (e) { return { bundle: null, manifest: { path: null, present: false, sha256: null, value: null }, error: e.message }; }
}

export function deploymentMonitor(root, { runnerRoot = RUNNER_ROOT, now = new Date().toISOString() } = {}) {
  const { read, changed } = reader(), errors = [];
  const bound = ref => {
    check(ref?.path && hex(ref.sha256), 'PHASE_REFERENCE_REQUIRED');
    const relative = path.isAbsolute(ref.path) ? path.relative(root, ref.path).replaceAll('\\', '/') : ref.path;
    const r = read(root, relative);
    check(!r.error && r.present && r.sha256 === ref.sha256, 'PHASE_REFERENCE_CHANGED');
    return r;
  };
  const state = read(root, STATE), lease = read(root, LEASE), pending = read(root, PENDING), s = state.value;
  const tx = pending.value?.transaction_id ?? lease.value?.transaction_id ?? s?.current_deploy_id;
  const readTx = n => id(tx) ? read(root, '.local/ro-stack/krm-transactions/' + tx + '/' + n) :
    { path: null, present: false, sha256: null, value: null, error: 'TRANSACTION_ID_UNVERIFIED' };
  const journal = readTx('journal.json'), intent = readTx('terminal.intent.json'), lock = readTx('executor.lock.json');
  const krmBundle = journal.value?.schema_version === 'krm-executor-journal-v1' ? bundleChain(readTx, journal.value.bundle_sha256, 'bundle/') : null;
  const manifest = krmBundle?.manifest ?? readTx('manifest.json');
  if (krmBundle?.error) errors.push(krmBundle.error);
  const anchors = { state: evidence(state), lease: evidence(lease), pending: evidence(pending), journal: evidence(journal),
    manifest: evidence(manifest), terminal_intent: evidence(intent), executor_lock: evidence(lock) };
  for (const r of Object.values(anchors)) if (r.error) errors.push(r.error + ':' + r.path);
  if (!state.present || !journal.present || !manifest.present) errors.push('REQUIRED_DEPLOYMENT_EVIDENCE_ABSENT');
  if (!id(s?.current_deploy_id) || !Number.isSafeInteger(s?.fencing_generation) || s.fencing_generation < 1) errors.push('STATE_UNVERIFIED');
  const j = journal.value;
  const journalValid = !journal.error && j?.transaction_id === tx && Number.isSafeInteger(j.revision) && j.revision >= 0 &&
    typeof j.owner_task_id === 'string' && j.owner_task_id.length > 0 && ['READY', 'SEALED', 'APPLYING', 'APPLIED', 'FINALIZED', 'FAILED', 'FAILED_CLOSED', 'ABORTED', 'ROLLBACK_RESTORED', 'RECOVERY_REQUIRED'].includes(j.status);
  if (!journalValid) errors.push('JOURNAL_UNVERIFIED');
  if (lease.present && (!lease.value || lease.value.transaction_id !== tx || lease.value.owner_task_id !== j?.owner_task_id || lease.value.fencing_generation !== s?.fencing_generation)) errors.push('LEASE_TUPLE_UNVERIFIED');
  if (pending.present && (pending.value?.transaction_id !== tx || pending.value.owner_task_id !== j?.owner_task_id || pending.value.fencing_generation !== s?.fencing_generation)) errors.push('PENDING_TUPLE_UNVERIFIED');
  const lastId = s?.last_successful_product_version?.deploy_id ?? s?.current_deploy_id;
  const receipt = id(lastId) ? read(root, '.local/ro-stack/krm-transactions/' + lastId + '/final-receipt.json') : null;
  const expected = s?.last_successful_product_version?.receipt_sha256 ?? s?.last_deploy_receipt_sha256;
  let verified = !!receipt?.present && !receipt.error && receipt.value?.result === 'PROMOTED' && receipt.value.transaction_id === lastId &&
    hex(expected) && receipt.sha256 === expected && (tx !== lastId || journalValid && j.status === 'FINALIZED' && j.final_receipt?.sha256 === receipt.sha256);
  if (verified) {
    try {
      const dir = '.local/ro-stack/krm-transactions/' + lastId + '/', r = receipt.value;
      const chain = r.schema_version === 'krm-deployment-receipt-v1' && !r.complete_manifest ?
        bundleChain(n => read(root, dir + n), r.bundle?.path === dir + 'bundle/bundle.json' ? r.bundle.sha256 : null, 'bundle/') : null;
      check(!chain?.error, 'FINAL_MANIFEST_UNVERIFIED');
      const m = chain ? chain.manifest : bound(r.complete_manifest);
      check(m.path === dir + (chain ? 'bundle/' + chain.bundle.value.manifest.path : 'manifest.json') &&
        Array.isArray(m.value?.files) && m.value.files.length > 0 && (tx !== lastId || m.sha256 === manifest.sha256), 'FINAL_MANIFEST_UNVERIFIED');
    } catch { errors.push('FINAL_MANIFEST_UNVERIFIED'); }
  }
  const nativeFinal = krmBundle?.bundle && journalValid && j.status === 'FINALIZED' && !intent.present;
  const terminal = nativeFinal ? nativeTerminalProjection(j, readTx, read, root, s) : terminalProjection(intent, readTx, read, root, tx);
  if (terminal.error) errors.push(terminal.error);
  if (journalValid && j.status === 'FINALIZED' && !intent.present && !nativeFinal) errors.push('FINALIZED_TERMINAL_INTENT_ABSENT');
  if (!verified) errors.push('FINAL_RECEIPT_UNVERIFIED');
  if (receipt?.error) errors.push(receipt.error + ':' + receipt.path);
  const phases = PHASES.map(id => ({ id, status: 'NOT_PROVEN', evidence: [] }));
  // Phase completion is a receipt projection, never an authorization to resume.
  if (journalValid && (tx !== lastId || j.status !== 'FINALIZED')) {
    const plan = readTx('web-only-plan.json');
    if (plan.present && !plan.error) {
      try {
        const p = plan.value, a = bound(p.admission), m = bound(p.manifest);
        check(p.transaction_id === tx && p.owner_task_id === j.owner_task_id && a.value?.eligible === true &&
          a.value.transaction_id === tx && a.value.owner_task_id === j.owner_task_id && a.value.manifest?.sha256 === m.sha256 &&
          m.sha256 === manifest.sha256, 'PHASE_TUPLE_UNVERIFIED');
        phases[0] = { id: 'admission', status: 'HASH_BOUND_COMPLETE', evidence: [evidence(a)] };
        phases[1] = { id: 'seal', status: 'HASH_BOUND_COMPLETE', evidence: [evidence(plan)] };
        if (j.status === 'APPLIED') {
          const web = bound(j.stages?.web);
          check(web.value?.health_after === true, 'PHASE_HEALTH_UNVERIFIED');
          phases[2] = { id: 'apply', status: 'HASH_BOUND_COMPLETE', evidence: [evidence(web)] };
        }
      } catch (e) { errors.push(e.message); }
    } else if (plan.error) errors.push(plan.error + ':' + plan.path);
    else if (krmBundle?.bundle) {
      try {
        check(krmBundle.bundle.value.owner_task_id === j.owner_task_id, 'PHASE_TUPLE_UNVERIFIED');
        phases[1] = { id: 'seal', status: 'HASH_BOUND_COMPLETE', evidence: [evidence(krmBundle.bundle), evidence(manifest)] };
        if (['APPLIED', 'FINALIZED'].includes(j.status)) {
          const stages = Object.values(j.stages ?? {}).map(bound);
          check(stages.length > 0, 'PHASE_APPLY_UNVERIFIED');
          phases[2] = { id: 'apply', status: 'HASH_BOUND_COMPLETE', evidence: stages.map(evidence) };
        }
      } catch (e) { errors.push(e.message); }
    }
  }
  const runners = runnerProjection(runnerRoot, read, Date.parse(now));
  errors.push(...changed());
  if (errors.length) verified = false;
  if (verified && tx === lastId && j.status === 'FINALIZED') {
    for (const p of phases) if (p.id !== 'finalize' || terminal.prefix === 7) { p.status = 'RECEIPT_BOUND_COMPLETE'; p.evidence = [evidence(receipt)]; }
  } else if (errors.length) for (const p of phases) { p.status = 'NOT_PROVEN'; p.evidence = []; }
  const transaction = { id: id(tx) ? tx : null, status: journalValid && !errors.length ? j.status : 'UNKNOWN', revision: j?.revision ?? null,
    owner: j?.owner_task_id ?? lease.value?.owner_task_id ?? null, lease_present: lease.present, pending_present: pending.present,
    fence: s?.fencing_generation ?? null, terminal_prefix: terminal.prefix, terminal_error: terminal.error ?? errors[0] ?? null,
    recovery_required: !!errors.length || lock.present || terminal.prefix !== null && terminal.prefix < 7 || ['FAILED', 'FAILED_CLOSED', 'ROLLBACK_RESTORED', 'ABORTED', 'RECOVERY_REQUIRED'].includes(j?.status),
    journal: evidence(journal), manifest: evidence(manifest), executor_lock: evidence(lock), stages: Object.keys(j?.stages ?? {}), success_claim: false };
  return { schema_version: 'krm-deployment-monitor-v1', observed_at: now, freshness: 'OBSERVED_NOW', read_only: true,
    last_successful_product: { id: id(lastId) ? lastId : null, verified, receipt: receipt ? evidence(receipt) : null, version: receipt?.value?.product_version ?? null },
    transaction, phases, runners, anchors, errors, product_drift: s?.production_drift ?? 'UNKNOWN', product_success: verified && errors.length === 0 };
}
