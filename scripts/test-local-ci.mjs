// LOCAL_CI_PASS always includes the complete canonical offline suite. Known
// main failures are accepted only after exact program/count comparison.
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { resolve, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export function canonicalOfflineResult(stdout) {
  const rows = String(stdout).split(/\r?\n/).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const programs = rows.filter((row) => typeof row.program === 'string');
  const summary = rows.findLast((row) => row.scope === 'OFFLINE_SOURCE_ONLY');
  if (!summary || summary.programs !== programs.length || programs.length !== 16 ||
      new Set(programs.map((row) => row.program)).size !== programs.length ||
      !programs.some((row) => row.program === 'scripts/test-farm-map-supply-synthetic.mjs') ||
      programs.some((row) => row.exitCode !== 0 && row.exitCode !== 1))
    throw new Error('CANONICAL_OFFLINE_INCOMPLETE');
  const failedPrograms = programs.filter((row) => row.exitCode !== 0).map((row) => row.program).sort();
  if (summary.failures !== failedPrograms.length) throw new Error('CANONICAL_OFFLINE_COUNT_MISMATCH');
  return { programs: programs.map((row) => row.program).sort(), failures: failedPrograms.length, failedPrograms };
}

export function sameCanonicalFailures(candidate, baseline) {
  return candidate.failures === baseline.failures &&
    JSON.stringify(candidate.programs) === JSON.stringify(baseline.programs) &&
    JSON.stringify(candidate.failedPrograms) === JSON.stringify(baseline.failedPrograms);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--baseline' || args[2] !== '--output')
    throw new Error('Usage: --baseline <main-offline-summary.json> --output <nonproduction-run-folder>');
  const output = resolve(args[3]);
  if (!isAbsolute(args[3]) || output.toLowerCase().includes('ghost-island-production') ||
      output === resolve(root)) throw new Error('NONPRODUCTION_OUTPUT_REQUIRED');
  const baseline = JSON.parse(readFileSync(args[1], 'utf8').replace(/^\uFEFF/, ''));
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' }).trim())
    throw new Error('CLEAN_TRACKED_HEAD_REQUIRED');
  const main = execFileSync('git', ['rev-parse', 'origin/main'], { cwd: root, encoding: 'utf8' }).trim();
  if (baseline.head !== main) throw new Error('EXACT_MAIN_BASELINE_REQUIRED');
  const offline = canonicalOfflineResult(readFileSync(baseline.stdoutPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!sameCanonicalFailures(offline, baseline)) throw new Error('MAIN_BASELINE_RECEIPT_MISMATCH');
  mkdirSync(output, { recursive: true });
  const krm = readdirSync(join(root, 'ops/ro-stack/tests')).filter((name) => /^test-krm.*\.mjs$/.test(name))
    .sort().map((name) => `ops/ro-stack/tests/${name}`);
  const commands = [
    ['canonical-offline', ['scripts/test-canonical-web-offline.mjs']],
    ['krm', ['--test', ...krm]],
    ['structure', ['scripts/check-structure-budget.mjs']],
    ['vitest', ['node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=1']],
    ['lint-changed', ['node_modules/oxlint/bin/oxlint', 'tests/stuck-farm-recovery.test.ts', 'tests/local-ci-contract.test.ts']],
    ['preflight', ['scripts/test-farm-map-supply-preflight.mjs']],
    ['entrypoint', ['scripts/test-active-web-entrypoint.mjs']],
    ['scenario', ['scripts/player-scenario-runner.mjs', '--matrix', '--source', 'prontera', '--dry-run', '--runtime-root', './.ci-no-runtime']],
    ['dashboard-syntax', ['--check', 'ops/ro-stack/dashboard.mjs']],
  ];
  const results = [];
  let candidate;
  for (const [name, command] of commands) {
    const started = Date.now();
    const result = spawnSync(process.execPath, command, { cwd: root, encoding: 'utf8',
      timeout: 900000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    writeFileSync(join(output, `${name}.stdout.log`), result.stdout ?? '', 'utf8');
    writeFileSync(join(output, `${name}.stderr.log`), result.stderr ?? '', 'utf8');
    let passed = result.status === 0;
    if (name === 'canonical-offline') {
      try {
        candidate = canonicalOfflineResult(result.stdout);
        passed = (result.status === 0 || result.status === 1) && sameCanonicalFailures(candidate, baseline);
      } catch { passed = false; }
    }
    results.push({ name, exitCode: result.status, passed, elapsedMs: Date.now() - started });
    console.log(JSON.stringify(results.at(-1)));
  }
  const diff = spawnSync('git', ['diff', '--check'], { cwd: root, encoding: 'utf8', windowsHide: true });
  results.push({ name: 'diff-check', exitCode: diff.status, passed: diff.status === 0 });
  const unchanged = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() === head;
  const summary = { head, baselineHead: baseline.head, canonicalOffline: candidate, baseline,
    results, sourceOnly: true, productionTouched: false,
    LOCAL_CI_PASS: unchanged && results.every((row) => row.passed) ? head : null };
  writeFileSync(join(output, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ head, LOCAL_CI_PASS: summary.LOCAL_CI_PASS }));
  process.exitCode = summary.LOCAL_CI_PASS ? 0 : 1;
}
