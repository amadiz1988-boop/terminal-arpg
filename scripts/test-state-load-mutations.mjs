// Run against isolated source copies, never rewrite the working implementation.
// Usage: node --max-old-space-size=2048 scripts/test-state-load-mutations.mjs <scratch-directory>
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const sourcePaths = ['ops/ro-stack/state-sse.mjs', 'ops/ro-stack/dashboard-db.mjs', 'ops/ro-stack/state-load-context.mjs'];
const sources = sourcePaths.map(path => readFileSync(join(root, path), 'utf8'));
const tests = ['scripts/test-state-load-cancellation.mjs', 'scripts/test-state-load-db-cancellation.mjs'];
const replace = (source, before, after) => {
  assert.equal(source.split(before).length, 2, `mutation anchor must be unique: ${before}`);
  return source.replace(before, after);
};
const mutations = [
  ['deadline-does-not-abort', 2, s => replace(s,
    "controller.abort(Object.assign(new Error('state_load_timeout'), { timeout: true }));", '// no cancellation')],
  ['late-result-installed', 2, s => replace(s, '    controller.signal.throwIfAborted();', '')],
  ['context-not-propagated', 2, s => replace(s,
    'await withStateLoadSignal(controller.signal,\n      () => broker.loadState(viewer, { signal: controller.signal }))',
    'await broker.loadState(viewer, { signal: controller.signal })')],
  ['independent-pools', 2, s => replace(s,
    'return broker.activeLoads + broker.activeWakeLoads < broker.maximumConcurrentLoads;',
    'return broker.activeLoads < broker.maximumConcurrentLoads;')],
  ['slot-released-at-deadline', 2, s => replace(s,
    '    broker.metrics.timeouts += 1;',
    '    broker.metrics.timeouts += 1;\n    if (owner === viewer) broker.activeLoads--; else broker.activeWakeLoads--;')],
  ['sql-after-cancelled-acquire', 1, s => replace(s,
    'connection = await pool.getConnection({ signal });\n        signal?.throwIfAborted();',
    'connection = await pool.getConnection({ signal });')],
  ['sql-late-result-accepted', 1, s => replace(s,
    'const [result] = await connection.query(statement);\n        signal?.throwIfAborted();',
    'const [result] = await connection.query(statement);')],
  ['cancelled-acquire-timeout-releases-slot', 1, s => replace(s, 'if (!signal) reject(timeoutError);', 'reject(timeoutError);')],
  ['acquire-signal-lost', 1, s => replace(s,
    'connection = await pool.getConnection({ signal });', 'connection = await pool.getConnection();')],
  ['cancelled-query-transport-retry', 1, s => replace(replace(s,
    '        signal?.throwIfAborted();\n        connection =', '        connection ='),
    '      } catch (error) {\n        signal?.throwIfAborted();', '      } catch (error) {')],
  ['parallel-sql-not-drained', 2, s => replace(s,
    '      while (context.pending.size) await Promise.allSettled([...context.pending]);', '// release early')],
  ['sql-lifetime-not-tracked', 1, s => replace(s,
    'return trackStateLoadQuery(() => executeQueryText(statement, options));', 'return executeQueryText(statement, options);')],
  ['stalled-queued-wake-forgotten', 0, s => replace(s,
    '\n        if (viewer.stalledAt !== null && !viewer.closed) viewer.dirty = true;', '')],
  ['ordinary-queue-always-first', 0, s => replace(s,
    '(this.preferWakeLoad || !this.pendingLoads.size)', '(!this.pendingLoads.size)')],
];
const HARNESS_FAULT = /testTimeoutFailure|cancelledByParent/;
const INVALID_MUTANT = /ERR_MODULE_NOT_FOUND|ENOENT|SyntaxError|ReferenceError/;
const ASSERTION_KILL = /AssertionError|ERR_ASSERTION/;

// A kill is only an assertion the mutant failed. Cancelling the runner, a
// crashed child, or a spawn timeout is a harness fault and fails the round.
export function mutationRunVerdict(run) {
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  // An assertion that already failed is a kill even when the framework also timed out.
  if (run.status !== 0 && ASSERTION_KILL.test(output) && !INVALID_MUTANT.test(output)) return 'killed';
  if (run.error || run.signal || HARNESS_FAULT.test(output)) return 'error';
  if (INVALID_MUTANT.test(output)) return 'invalid';
  return 'survived';
}

const require = createRequire(import.meta.url);

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
assert.ok(process.argv[2], 'an explicit scratch directory is required');
const folder = mkdtempSync(join(resolve(process.argv[2]), 'w5-mutations-'));
let killed = 0, survived = 0;
try {
  for (const [name, index, mutate] of [['baseline', -1, null], ...mutations]) {
    const target = join(folder, name); mkdirSync(target);
    const mapped = new Map(sourcePaths.map((path, i) => [resolve(root, path), pathToFileURL(join(target, `source-${i}.mjs`)).href]));
    function rebase(source, original) {
      return source.replace(/from '([^']+)'/g, (all, specifier) => {
        if (specifier.startsWith('node:')) return all;
        const path = specifier.startsWith('.') ? resolve(dirname(original), specifier) : require.resolve(specifier);
        return `from '${mapped.get(path) ?? pathToFileURL(path).href}'`;
      });
    }
    for (let i = 0; i < sources.length; i++) writeFileSync(join(target, `source-${i}.mjs`),
      rebase(i === index ? mutate(sources[i]) : sources[i], join(root, sourcePaths[i])));
    const testFiles = tests.map((path, i) => {
      let source = rebase(readFileSync(join(root, path), 'utf8'), join(root, path));
      source = source.replaceAll("new URL('../ops/ro-stack/dashboard.mjs', import.meta.url)",
        `new URL('${pathToFileURL(join(root, 'ops/ro-stack/dashboard.mjs')).href}')`);
      const file = join(target, `test-${i}.mjs`); writeFileSync(file, source); return file;
    });
    const run = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=120000', ...testFiles],
      { encoding: 'utf8', timeout: 12_000, maxBuffer: 512 * 1024, windowsHide: true });
    const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
    if (name === 'baseline') {
      assert.equal(run.status, 0, `isolated baseline must pass before mutation: ${output}`);
      console.log(JSON.stringify({ name, verdict: 'PASS', exit: run.status }));
      continue;
    }
    const verdict = mutationRunVerdict(run);
    assert.notEqual(verdict, 'error', `${name}: harness fault is not a kill: ${output.slice(-6000)}`);
    assert.notEqual(verdict, 'invalid', `${name}: mutant did not execute: ${output.slice(-6000)}`);
    if (verdict === 'killed') killed++; else survived++;
    console.log(JSON.stringify({ name, verdict: verdict === 'killed' ? 'KILLED' : 'SURVIVED', exit: run.status, error: run.error?.code ?? null }));
    if (verdict !== 'killed') console.log(output.slice(-6000));
  }
} finally { rmSync(folder, { recursive: true, force: true }); }
console.log(JSON.stringify({ mutations: mutations.length, killed, survived }));
assert.equal(survived, 0, 'all critical-line mutations must be detected');
}
