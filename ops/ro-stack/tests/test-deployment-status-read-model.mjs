import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { deploymentMonitor } from '../dashboard/deployment-status-read-model.mjs';

const TX = 'G95_V2_GLASS_20261001T080312Z_e1f91d02', OWNER = 'fixture-owner';
const STATE = '.local/ro-stack/production-deployment-state.json';
const LEASE = '.local/ro-stack/production-deployment-lease/lease.json';
const PENDING = '.local/ro-stack/krm-successor.pending.json';
const TXDIR = '.local/ro-stack/krm-transactions/' + TX + '/';
const NOW = '2026-10-02T17:00:00.000Z';
const hash = b => createHash('sha256').update(b).digest('hex').toUpperCase();
const bytes = v => Buffer.from(JSON.stringify(v, null, 2) + '\n');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g104-monitor-boundary-'));
  const write = (n, v) => { const p = path.join(root, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes(v)); return { path: n, sha256: hash(bytes(v)) }; };
  const manifestRef = write(TXDIR + 'manifest.json', { schema_version: 'fixture-complete-manifest-v1', files: [{ path: 'fixture.txt', sha256: hash('fixture') }] });
  const receipt = { schema_version: 'web-only-v2-final-v1', transaction_id: TX, deploy_id: TX, owner_task_id: OWNER,
    result: 'PROMOTED', product_version: TX, fencing_generation: 17, complete_manifest: manifestRef };
  const receiptRef = { path: TXDIR + 'final-receipt.json', sha256: hash(bytes(receipt)) };
  const journal = { transaction_id: TX, owner_task_id: OWNER, revision: 3, status: 'FINALIZED', stages: {}, final_receipt: receiptRef };
  const state = { current_deploy_id: TX, fencing_generation: 17, production_drift: 'CLOSED', last_deploy_receipt_sha256: receiptRef.sha256,
    last_successful_product_version: { deploy_id: TX, receipt_sha256: receiptRef.sha256 } };
  const oldManifest = write('.local/ro-stack/krm-transactions/G93/manifest.json', { files: [{ path: 'fixture.txt', sha256: hash('old') }] });
  const oldReceipt = { transaction_id: 'G93', result: 'PROMOTED', product_version: 'G93', complete_manifest: oldManifest };
  const oldRef = write('.local/ro-stack/krm-transactions/G93/final-receipt.json', oldReceipt);
  const expected_state = { current_deploy_id: 'G93', fencing_generation: 17, production_drift: 'OPEN', last_deploy_receipt_sha256: oldRef.sha256,
    last_successful_product_version: { deploy_id: 'G93', receipt_sha256: oldRef.sha256 } };
  const expected_lease = { transaction_id: TX, owner_task_id: OWNER, lease_id: 'fixture-lease', fencing_generation: 17, status: 'ACTIVE' };
  const expected_pending = { ...expected_lease, status: 'READY' };
  const expected_journal = { transaction_id: TX, owner_task_id: OWNER, revision: 2, status: 'APPLIED', stages: {} };
  const intent = { schema_version: 'krm-v2-terminal-intent-v1', receipt, journal, state,
    closed: { transaction_id: TX, status: 'CLOSED', final_receipt_sha256: receiptRef.sha256 },
    released: { transaction_id: TX, lease_id: 'fixture-lease', fencing_generation: 17, result: 'RELEASED', final_receipt_sha256: receiptRef.sha256 },
    expected_state, expected_journal, expected_lease, expected_pending };
  const steps = [['final-receipt.json', undefined, receipt], ['journal.json', expected_journal, journal], [STATE, expected_state, state],
    ['closed.json', undefined, intent.closed], [PENDING, expected_pending, undefined], [LEASE, expected_lease, undefined],
    ['lease-released.json', undefined, intent.released]];
  const prefix = n => { for (const [i, [name, before, after]] of steps.entries()) {
    const rel = name.startsWith('.local/') ? name : TXDIR + name, value = i < n ? after : before;
    if (value === undefined) { const p = path.join(root, rel); if (fs.existsSync(p)) fs.unlinkSync(p); } else write(rel, value);
  } };
  write(TXDIR + 'terminal.intent.json', intent); prefix(7);
  return { root, write, prefix, intent, monitor: () => deploymentMonitor(root, { runnerRoot: path.join(root, 'runs'), now: NOW }),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function isolated(name, fn) { test(name, () => { const f = fixture(); try { fn(f); } finally { f.cleanup(); } }); }
function runner(f, { status, directory, corrupt = false } = {}) {
  const runId = '00000000-0000-0000-0000-000000000001', run = 'runs/' + runId + '/', index = 'runs/execution-' + hash('fixture-run') + '.json';
  const descriptor = { schema_version: 'krm-session-runner-v1', run_id: runId, run_directory: path.join(f.root, 'runs', runId),
    execution_claim: path.join(f.root, index), node_path: process.execPath, node_sha256: hash('fixture-node') };
  const ref = f.write(run + 'descriptor.json', corrupt ? { ...descriptor, schema_version: 'wrong' } : descriptor);
  f.write(index, { run_id: runId, run_directory: directory ?? descriptor.run_directory, descriptor_sha256: ref.sha256 });
  f.write(run + 'claim.json', { run_id: runId, descriptor_sha256: ref.sha256, pid: 1234, path: descriptor.node_path,
    sha256: descriptor.node_sha256, started_at: '2026-10-02T16:59:00.000Z' });
  f.write(run + 'heartbeat.json', { run_id: runId, pid: 1234, at: NOW });
  if (status) {
    for (const n of ['stdout', 'stderr']) fs.writeFileSync(path.join(f.root, run, n + '.log'), 'fixture log');
    f.write(run + 'result.json', { schema_version: 'krm-session-runner-result-v1', run_id: runId, descriptor_sha256: ref.sha256,
      status, exit_code: status === 'EXITED' ? 0 : 130, stdout_sha256: hash('fixture log'), stderr_sha256: hash('fixture log') });
  }
  return run;
}

isolated('A finalized G95 is verified and FINALIZED', f => {
  const m = f.monitor(); assert.equal(m.last_successful_product.verified, true); assert.equal(m.transaction.status, 'FINALIZED');
  assert.equal(m.product_success, true); assert.deepEqual(m.errors, []); assert.equal(m.phases.length, 6);
});
isolated('B active owner lease and pending project separately from prior success', f => {
  f.prefix(0); const m = f.monitor(); assert.equal(m.transaction.id, TX); assert.equal(m.transaction.status, 'APPLIED');
  assert.equal(m.transaction.owner, OWNER); assert.equal(m.transaction.fence, 17); assert.equal(m.transaction.lease_present, true);
  assert.equal(m.transaction.pending_present, true); assert.equal(m.last_successful_product.id, 'G93'); assert.equal(m.last_successful_product.verified, true);
  assert.ok(m.phases.every(p => p.status === 'NOT_PROVEN')); assert.equal(m.transaction.success_claim, false);
});
isolated('C all eight durable terminal prefixes classify without execution', f => {
  for (let n = 0; n <= 7; n++) { f.prefix(n); const m = f.monitor(); assert.equal(m.transaction.terminal_prefix, n, JSON.stringify(m)); assert.equal(m.transaction.terminal_error, null); }
});
isolated('D changed terminal prefix is UNKNOWN and never green', f => {
  f.write(TXDIR + 'closed.json', { transaction_id: TX, status: 'FORGED' }); const m = f.monitor();
  assert.equal(m.transaction.status, 'UNKNOWN'); assert.equal(m.transaction.recovery_required, true);
  assert.equal(m.transaction.terminal_error, 'TERMINAL_PREFIX_CHANGED'); assert.equal(m.product_success, false);
});
isolated('E final receipt byte mismatch is unverified', f => {
  fs.appendFileSync(path.join(f.root, TXDIR, 'final-receipt.json'), ' '); const m = f.monitor();
  assert.equal(m.last_successful_product.verified, false); assert.equal(m.product_success, false);
});
isolated('F fresh hash-bound durable runner heartbeat projects RUNNING', f => {
  runner(f); const r = f.monitor().runners[0]; assert.equal(r.status, 'RUNNING'); assert.equal(r.product_success, false);
  assert.equal(r.process_liveness, 'NOT_PROBED');
});
isolated('G bound runner result projects EXITED and exit code', f => {
  runner(f, { status: 'EXITED' }); const r = f.monitor().runners[0]; assert.equal(r.status, 'EXITED'); assert.equal(r.exit_code, 0); assert.equal(r.product_success, false);
});
isolated('H malformed descriptor projects UNKNOWN', f => {
  runner(f, { corrupt: true }); const r = f.monitor().runners[0]; assert.equal(r.status, 'UNKNOWN'); assert.equal(r.error_code, 'RUNNER_DESCRIPTOR_INVALID');
});
isolated('I escaped runner directory is rejected', f => {
  runner(f, { directory: path.dirname(f.root) }); const r = f.monitor().runners[0]; assert.equal(r.status, 'UNKNOWN'); assert.equal(r.error_code, 'RUNNER_INDEX_PATH');
});
isolated('J malformed journal JSON is surfaced without success', f => {
  fs.writeFileSync(path.join(f.root, TXDIR, 'journal.json'), '{broken'); const m = f.monitor();
  assert.equal(m.transaction.status, 'UNKNOWN'); assert.ok(m.errors.some(e => e.startsWith('INVALID_JSON:'))); assert.equal(m.product_success, false);
});
function snapshot(root) { const rows = [];
  const visit = (p, rel) => { const st = fs.statSync(p); rows.push({ path: rel, kind: st.isDirectory() ? 'directory' : 'file',
    size: st.size, mtime: st.mtimeMs, bytes: st.isFile() ? hash(fs.readFileSync(p)) : null });
    if (st.isDirectory()) for (const n of fs.readdirSync(p).sort()) visit(path.join(p, n), rel ? rel + '/' + n : n); };
  visit(root, ''); return rows;
}
isolated('K read model leaves entire owned fixture tree unchanged', f => {
  runner(f, { status: 'EXITED' }); const before = snapshot(f.root); f.monitor(); assert.deepEqual(snapshot(f.root), before);
});
test('L static module graph uses only node imports and contains no write APIs', () => {
  const source = fs.readFileSync(new URL('../dashboard/deployment-status-read-model.mjs', import.meta.url), 'utf8');
  const require = createRequire(import.meta.url), ast = require('acorn').parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const imports = ast.body.filter(n => n.type === 'ImportDeclaration').map(n => n.source.value);
  assert.deepEqual(imports, ['node:fs', 'node:path', 'node:crypto', 'node:util']);
  const banned = /^(?:write|append|mkdir|rmdir|rm|unlink|rename|copy|truncate|chmod|chown|utimes|symlink|link|open|createWrite)/;
  function walk(n) { if (!n || typeof n !== 'object') return;
    if (n.type === 'ImportExpression' || n.type === 'ExportAllDeclaration' || n.type === 'ExportNamedDeclaration' && n.source) assert.fail('project dependency');
    if (n.type === 'CallExpression') { const c = n.callee; if (c.type === 'Identifier') assert.notEqual(c.name, 'require');
      if (c.type === 'MemberExpression' && c.object?.name === 'fs') assert.equal(banned.test(c.property.name ?? c.property.value), false); }
    for (const v of Object.values(n)) { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v); }
  } walk(ast);
});
isolated('missing finalized terminal intent denies green', f => {
  fs.unlinkSync(path.join(f.root, TXDIR, 'terminal.intent.json')); const m = f.monitor();
  assert.equal(m.product_success, false); assert.equal(m.transaction.status, 'UNKNOWN'); assert.ok(m.errors.includes('FINALIZED_TERMINAL_INTENT_ABSENT'));
});
isolated('changed complete manifest invalidates receipt proof', f => {
  f.write(TXDIR + 'manifest.json', { files: [{ path: 'changed.txt', sha256: hash('changed') }] });
  const m = f.monitor(); assert.equal(m.product_success, false); assert.equal(m.last_successful_product.verified, false);
  assert.ok(m.errors.includes('FINAL_MANIFEST_UNVERIFIED'));
});
isolated('partial terminal prefix never projects finalize complete', f => {
  for (const n of [3, 4, 5, 6]) { f.prefix(n); const m = f.monitor();
    assert.equal(m.transaction.terminal_prefix, n); assert.equal(m.transaction.recovery_required, true);
    assert.equal(m.phases.find(p => p.id === 'finalize').status, 'NOT_PROVEN'); }
});
isolated('stale heartbeat remains UNKNOWN without probing or recovery', f => {
  const run = runner(f); f.write(run + 'heartbeat.json', { run_id: '00000000-0000-0000-0000-000000000001', pid: 1234, at: '2026-10-02T16:00:00.000Z' });
  assert.equal(f.monitor().runners[0].status, 'UNKNOWN');
});
isolated('interrupted runner and modified log do not become product success', f => {
  const run = runner(f, { status: 'INTERRUPTED' }); assert.equal(f.monitor().runners[0].status, 'INTERRUPTED');
  fs.appendFileSync(path.join(f.root, run, 'stdout.log'), 'changed'); assert.equal(f.monitor().runners[0].status, 'UNKNOWN');
});
