[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$fixture = Join-Path $PSScriptRoot 'krm-executor-fixture.mjs'
if (-not (Test-Path -LiteralPath $fixture -PathType Leaf)) { throw 'PARENT_KRM_FIXTURE_REQUIRED' }
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('krm-ps-executor-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot | Out-Null
$runner = Join-Path $testRoot 'runner.mjs'
$source = @'
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
const here = process.argv[2];
const { fixture } = await import(pathToFileURL(path.join(here, 'krm-executor-fixture.mjs')));
const { executeKrm } = await import(pathToFileURL(path.join(here, '../krm-release-executor.mjs')));
const { hash, read, at } = await import(pathToFileURL(path.join(here, '../krm-executor-contract.mjs')));
const checks = [], evidence = [];
const phaseRoot = (f, p) => at(f.root, '.local/ro-stack/krm-transactions/' + f.opts.transactionId + '/payload/' + p);
function make() {
  const f = fixture({ realPayload: true });
  const factory = f.opts.adapterFactory;
  f.opts.adapterFactory = ctx => {
    const a = factory(ctx), native = a.applyNative;
    assert.equal(a.applyPayload, undefined, 'core must invoke canonical PowerShell');
    a.applyNative = async () => {
      const result = await native();
      // Native is outside these tests; keep its simulated postcondition in sync
      // with the canonical PS TestMode topology (11,12,13).
      f.runtime.pids = { login: 11, char: 12, map: 13 };
      result.runtime_after.pids = { ...f.runtime.pids };
      return result;
    };
    return a;
  };
  evidence.push(f.base);
  return f;
}
function callPS(f, phase, extra = []) {
  const env = { ...process.env };
  delete env.PSModulePath;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-File', path.join(here, '../deploy-dashboard-manifest.ps1'),
    '-Deploy', '-TestMode', '-ProductionRoot', f.root, '-OwnerTaskId', f.opts.owner,
    '-KrmTransaction', f.opts.transactionId, '-KrmPhase', phase, ...extra],
    { encoding: 'utf8', windowsHide: true, env, timeout: 120000 });
  assert.ifError(r.error);
  const json = JSON.parse(r.stdout);
  return { status: r.status, json };
}
{
  const f = make();
  const result = await executeKrm({ ...f.opts, action: 'apply' });
  assert.equal(result.result, 'APPLIED_AWAITING_ACCEPTANCE');
  assert.deepEqual(f.calls.sql, f.bundle.sql.map(() => 1)); assert.equal(f.calls.native, 1);
  assert.equal(f.calls.assets, 0); assert.equal(f.calls.web, 0);
  const receipts = [];
  for (const phase of ['assets', 'web']) {
    const file = path.join(phaseRoot(f, phase), 'deploy-receipt.json');
    receipts.push([file, hash(file)]);
    const receipt = read(file);
    assert.equal(receipt.result, 'COMPLETE'); assert.equal(receipt.phase, phase);
    assert.equal(receipt.manifest_sha256, f.bundle.manifest.sha256);
    assert.deepEqual(receipt.runtime_before.NativePids, receipt.runtime_after.NativePids);
    assert.equal(receipt.runtime_after.Health, true);
    assert.equal(read(path.join(phaseRoot(f, phase), 'deploy-intent.json')).result, 'INTENT');
    for (const row of receipt.files) {
      assert.equal(hash(at(f.root, row.path)), row.sha256);
      if (row.preimage_sha256 !== null) assert.equal(hash(at(f.root, row.backup_path)), row.preimage_sha256);
      else assert.equal(row.backup_path, null);
    }
  }
  assert.equal((await executeKrm({ ...f.opts, action: 'resume' })).result, 'APPLIED_AWAITING_ACCEPTANCE');
  for (const [file, before] of receipts) assert.equal(hash(file), before);
  assert.deepEqual(f.calls.sql, f.bundle.sql.map(() => 1)); assert.equal(f.calls.native, 1);
  checks.push('real-engine-gate-PS-assets-web-resume-no-replay');
}
{
  const f = make();
  await assert.rejects(executeKrm({ ...f.opts, action: 'apply', afterDurable: async point => {
    if (point !== 'intent:assets') return;
    const r = callPS(f, 'assets', ['-SimulateFailureAfter', '2']);
    assert.equal(r.status, 1); assert.equal(r.json.rollback, 'PREIMAGE_RESTORED');
    const failure = read(r.json.failure_receipt);
    assert.equal(failure.automatic_rollback_attempted, true);
    assert.equal(failure.recovery_required, true);
    assert.equal(fs.existsSync(path.join(phaseRoot(f, 'assets'), 'deploy-receipt.json')), false);
    throw Error('ISOLATED_PAYLOAD_FAILURE_AFTER_REAL_ROLLBACK');
  } }), /ISOLATED_PAYLOAD_FAILURE_AFTER_REAL_ROLLBACK/);
  for (const row of f.bundle.files) {
    if (row.preimage_sha256 === null) assert.equal(fs.existsSync(at(f.root, row.path)), false);
    else assert.equal(hash(at(f.root, row.path)), row.preimage_sha256);
  }
  await assert.rejects(executeKrm({ ...f.opts, action: 'resume' }), /KRM_AMBIGUOUS_STAGE_STOP_RECOVER:assets/);
  assert.deepEqual(f.calls.sql, f.bundle.sql.map(() => 1)); assert.equal(f.calls.native, 1);
  checks.push('real-gate-PS-rollback-parent-stop-recover-no-replay');
}
{
  const f = make();
  let receiptFile, receiptHash;
  await assert.rejects(executeKrm({ ...f.opts, action: 'apply', afterDurable: async point => {
    if (point !== 'intent:web') return;
    const r = callPS(f, 'web'); assert.equal(r.status, 0);
    receiptFile = r.json.receipt; receiptHash = hash(receiptFile);
    throw Error('ISOLATED_PARENT_CRASH_AFTER_DURABLE_CHILD');
  } }), /ISOLATED_PARENT_CRASH_AFTER_DURABLE_CHILD/);
  assert.equal((await executeKrm({ ...f.opts, action: 'resume' })).result, 'APPLIED_AWAITING_ACCEPTANCE');
  assert.equal(hash(receiptFile), receiptHash);
  const stage = read(at(f.root, '.local/ro-stack/krm-transactions/' + f.opts.transactionId + '/stages/web.json'));
  assert.equal(stage.recovery_decision, 'RECONCILED_DURABLE_CHILD_RECEIPT_NO_REPLAY');
  checks.push('real-child-receipt-parent-crash-reconcile-no-replay');
}
console.log(JSON.stringify({ result: 'PASS', passed: checks.length, checks, evidence,
  gate: 'REAL_EXECUTOR_GATE', payload: 'REAL_CANONICAL_POWERSHELL', file_mutations: 'REAL_TEMP_FILES',
  native_sql_topology: 'SYNTHETIC', production_touched: false }, null, 2));
'@
[IO.File]::WriteAllText($runner, $source)
& node $runner $PSScriptRoot
if ($LASTEXITCODE -ne 0) { throw "KRM_REAL_EXECUTOR_TEST_FAILED:$LASTEXITCODE" }
