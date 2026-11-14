// G8L-211 Odin K6a mutation matrix (M10/M70): each mutant in scripts/lib/odin-fx-k6a-mutants.mjs is applied in memory through Node's module loader
// (the product file on disk is never written) and both K6a test files run against it. A mutant is killed when that run fails on an assertion or on
// the crash the mutation causes, with the mutation confirmed applied. One marked equivalent must survive, and the M70 probe
// (scripts/lib/odin-fx-k6a-m70.mjs, public entries only) must print the same lines with and without it; both outputs go to the log.
// Env: K6A_MUT_ONLY=<regex> runs a subset; K6A_MUT_LOG=<dir> writes mutants-<sha>.log and m70-<sha>-<name>.log there.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MUTANTS } from './lib/odin-fx-k6a-mutants.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const TESTS = ['scripts/test-g211-odin-fx-k6a.mjs', 'scripts/test-g211-odin-fx-k6a-edges.mjs'];
const PROBE = 'scripts/lib/odin-fx-k6a-m70.mjs';
const only = process.env.K6A_MUT_ONLY ? new RegExp(process.env.K6A_MUT_ONLY) : null;
const logDir = process.env.K6A_MUT_LOG;
const env = () => { const e = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' }; delete e.NODE_TEST_CONTEXT; return e; };
const sha = (() => { const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', env: env(), windowsHide: true }); return r.status === 0 ? r.stdout.trim() : 'nogit'; })();

function hook(mutation) {
  return `
    import { registerHooks } from 'node:module';
    const mutation = ${JSON.stringify(mutation)};
    registerHooks({ load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!url.startsWith('file:') || !decodeURIComponent(new URL(url).pathname).endsWith(mutation.file)) return result;
      let source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
      for (const [from, to] of mutation.edits) {
        if (source.split(from).length !== 2) throw new Error('MUTANT_ANCHOR_DRIFT ' + mutation.name);
        source = source.replace(from, () => to);
      }
      console.log('MUTANT_APPLIED ' + mutation.name);
      return { ...result, source };
    }});`;
}
function run(args, mutation) {
  const all = [...(mutation ? ['--import', 'data:text/javascript,' + encodeURIComponent(hook(mutation))] : []), ...args];
  const child = spawnSync(process.execPath, all, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 180000, maxBuffer: 16 * 1024 * 1024, env: env() });
  return { status: child.status, signal: child.signal, error: child.error, output: (child.stdout ?? '') + (child.stderr ?? '') };
}
const testRun = mutation => run(['--test', '--test-reporter=spec', ...TESTS], mutation);
const failing = output => [...output.matchAll(/^\s*✖ (.+?) \(\d/gm)].map(match => match[1]).filter(name => name !== 'failing tests:');
const why = output => /AssertionError/.test(output) ? 'assertion' : /TypeError|RangeError/.test(output) ? 'crash' : 'other';

void test('K6a every mutant of the changed functions is killed by a K6a test, and every equivalent one is shown equivalent on public entries', { timeout: 3600000 }, () => {
  const picked = MUTANTS.filter(mutant => !only || only.test(mutant.name));
  assert.ok(picked.length > 0);
  // Each anchor once in its file (no edit lands somewhere else), each name once, and both kinds for each judgement.
  const names = new Set();
  for (const mutant of picked) {
    assert.ok(!names.has(mutant.name), `${mutant.name} twice`); names.add(mutant.name);
    const source = readFileSync(root + mutant.file.slice(1), 'utf8');
    for (const [from] of mutant.edits) assert.equal(source.split(from).length, 2, `${mutant.name}: anchor must occur once`);
  }
  const control = testRun(null);
  assert.equal(control.status, 0, `the K6a tests pass unmutated\n${control.output.slice(-4000)}`);
  const probe = run([PROBE], null);
  assert.equal(probe.status, 0, `the M70 probe runs unmutated\n${probe.output.slice(-2000)}`);
  const lines = [`K6a mutants head=${sha} total=${picked.length} control=pass`];
  const rows = [];
  for (const mutant of picked) {
    const child = testRun(mutant);
    const applied = child.output.includes('MUTANT_APPLIED ' + mutant.name);
    const broken = /SyntaxError|ReferenceError|MUTANT_ANCHOR_DRIFT/.test(child.output) || child.error || child.signal;
    const killed = applied && !broken && child.status === 1 && failing(child.output).length > 0;
    let verdict = killed ? 'KILLED' : 'SURVIVED', m70 = '';
    if (mutant.equivalent) {
      const mutated = run([PROBE], mutant);
      const same = mutated.status === 0 && mutated.output.includes('MUTANT_APPLIED ' + mutant.name) && mutated.output.replace(/^MUTANT_APPLIED .*\n/gm, '') === probe.output;
      verdict = killed ? 'KILLED(equivalent claim wrong)' : same ? 'EQUIVALENT' : 'SURVIVED(probe differs)';
      if (logDir) {
        mkdirSync(logDir, { recursive: true });
        m70 = `${logDir}/m70-${sha}-${mutant.name.replace(/[^\w.-]+/g, '_')}.log`;
        writeFileSync(m70, [`M70 ${mutant.name} head=${sha} verdict=${verdict}`, `claim: ${mutant.equivalent}`, `edit: ${JSON.stringify(mutant.edits)}`,
          `tests: status=${child.status} failing=${JSON.stringify(failing(child.output))}`, '--- probe, original ---', probe.output, '--- probe, mutant ---', mutated.output].join('\n'));
      }
    }
    rows.push({ mutant, verdict, child, applied });
    lines.push(`${verdict}\t${mutant.kind}\t${mutant.name}\tstatus=${child.status} applied=${applied} by=${killed ? why(child.output) : '-'} first=${failing(child.output)[0] ?? '-'}${m70 ? ` m70=${m70}` : ''}`);
    console.log(lines.at(-1));
  }
  const counts = rows.reduce((sum, row) => ({ ...sum, [row.verdict]: (sum[row.verdict] ?? 0) + 1 }), {});
  lines.push(`SUMMARY ${JSON.stringify(counts)}`);
  console.log(lines.at(-1));
  if (logDir) writeFileSync(`${logDir}/mutants-${sha}${only ? '-subset' : ''}.log`, lines.join('\n') + '\n');
  for (const { mutant, verdict, child, applied } of rows) {
    assert.ok(applied, `${mutant.name}: the loader applied it\n${child.output.slice(-1500)}`);
    assert.ok(verdict === 'KILLED' || verdict === 'EQUIVALENT', `${mutant.name}: ${verdict}\n${child.output.slice(-1500)}`);
  }
});
