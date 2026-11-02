import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/restart-map-conf.ps1', import.meta.url));
function run(scenario, mutation = 'none', crLfSource = false) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', fixture, '-Scenario', scenario, '-Mutation', mutation, ...(crLfSource ? ['-CrLfSource'] : [])],
  {encoding: 'utf8', windowsHide: true, timeout: 45_000});
}

// Expected results come from prompt.txt:5-16, not a copy of the swap algorithm.
for (const scenario of ['group', 'conf-only', 'mixed-paths', 'second-failure', 'start-failure', 'ready-failure',
  'restore-failure', 'legacy', 'preflight', 'hash', 'duplicate', 'escape', 'traversal', 'absolute', 'ads',
  'trailing-dot', 'trailing-space', 'dot-segment', 'unc', 'drive-relative', 'root-relative',
  'source-traversal', 'source-absolute', 'symlink', 'source-symlink',
  'long-rollback', 'restore-retry', 'restore-retry-cleanup', 'readonly-preflight', 'readonly-group', 'cleanup-failure']) {
  test(`restart-map conf: ${scenario}`, {timeout: 50_000}, () => {
    const child = run(scenario);
    assert.equal(child.status, 0, child.stdout + child.stderr);
    const result = JSON.parse(child.stdout);
    assert.equal(result.result, 'PASS');
    assert.equal(result.production_touched, false);
  });
}

for (const [scenario, mutation, crLfSource = false] of [
  ['group', 'omit-group'], ['group', 'early-group'],
  ['second-failure', 'omit-inline-restore'], ['start-failure', 'omit-recovery-restore'],
  ['start-failure', 'omit-exe-restore'], ['ready-failure', 'omit-recovery-restore'],
  ['legacy', 'legacy-receipt'], ['preflight', 'omit-preflight-stage'],
  ['escape', 'outside-conf'], ['traversal', 'allow-dot-segment'],
  ['symlink', 'allow-symlink'], ['source-symlink', 'allow-symlink'],
  ['hash', 'omit-source-hash'],
  ['legacy', 'legacy-receipt', true], ['traversal', 'allow-dot-segment', true],
  ['restore-retry', 'omit-retry-cleanup'], ['restore-retry-cleanup', 'omit-retry-preclean'],
  ['readonly-group', 'omit-owned-writable'],
  ['readonly-preflight', 'omit-preflight-stage'], ['long-rollback', 'omit-recovery-restore'],
  ['cleanup-failure', 'stop-conf-cleanup'], ['cleanup-failure', 'skip-exe-cleanup'],
]) {
  test(`mutation killed: ${scenario}/${mutation}${crLfSource ? '/CRLF' : ''}`, {timeout: 50_000}, () => {
    const child = run(scenario, mutation, crLfSource);
    assert.equal(child.status, 1, child.stdout + child.stderr);
    assert.match(child.stderr, /ASSERTION:/, 'must fail a behavior assertion, not parsing or tooling');
    assert.doesNotMatch(child.stderr, /mutation anchor not unique|ParserError|UNKNOWN_MUTATION/);
  });
}
