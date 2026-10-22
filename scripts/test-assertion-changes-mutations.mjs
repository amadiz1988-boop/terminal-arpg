import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const source = readFileSync(new URL('./check-assertion-changes.mjs', import.meta.url), 'utf8');
const testFile = fileURLToPath(new URL('./test-assertion-changes.mjs', import.meta.url));
const root = mkdtempSync(join(process.env.ASSERTION_GUARD_TMP_ROOT || tmpdir(), 'assertion-mutations-'));
const mutants = [
  { name: 'removed-content detection removed', from: 'for (const unit of removed) {\n    if (moved.has(unit)) continue;', to: 'for (const unit of []) {\n    if (moved.has(unit)) continue;', pattern: 'W2-F:|Native C14:', failures: 2 },
  { name: 'skip/todo detection removed', from: 'if (unit.disabled &&', to: 'if (false && unit.disabled &&', pattern: '^inserted skip$|^Python skip decorator$', failures: 2 },
  { name: 'execution list detection removed', from: "addFinding('execution-list', file, minus[i], plus[i]);", to: 'void minus[i];', pattern: '^execution list removal', failures: 5 },
  { name: 'move accounting removed', from: 'if (moved.has(unit)) continue;', to: 'if (false) continue;', pattern: '^split file with|^whole file rename', failures: 2 },
  { name: 'added bypass detection removed', from: 'if (oldScope && addedBypass(unit, protectedUnits))', to: 'if (false && oldScope && addedBypass(unit, protectedUnits))', pattern: '^fix1 bypass', failures: 5 },
  { name: 'move execution ownership removed', from: 'const runnableMove = (from, to) => oldOwners.filter', to: 'const runnableMove = (from, to) => [].filter', pattern: '^fix1 move not registered', failures: 1 },
  { name: 'diff line anchoring removed', from: 'pair((a, b) => a.test === b.test && mapped(a.line) === b.line);', to: 'void mapped;', pattern: '^fix1 same-case repeated assertion', failures: 1 },
];
let killed = 0;
try {
  for (const [i, mutant] of mutants.entries()) {
    assert.equal(source.split(mutant.from).length, 2, `unique mutation seam: ${mutant.name}`);
    const path = join(root, `mutant-${i}.mjs`);
    writeFileSync(path, source.replace(mutant.from, mutant.to));
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', '--test-reporter=tap',
      '--test-timeout=120000', `--test-name-pattern=${mutant.pattern}`, testFile,
      fileURLToPath(new URL('./test-assertion-changes-fix1.mjs', import.meta.url))], {
      env: { ...process.env, ASSERTION_GUARD_MODULE: path }, encoding: 'utf8', timeout: 120000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const output = result.stdout + result.stderr;
    // A timeout, import failure or broken runner is not a killed mutation. Each named domain test
    // must actually report its failing assertion; the removed-rule mutant must kill BOTH incidents.
    assert.equal(result.status, 1, `${mutant.name}: expected test failure\n${output}`);
    assert.match(output, new RegExp(`# fail ${mutant.failures}(?:\\r?\\n|$)`), output);
    assert.match(output, /AssertionError|ERR_ASSERTION/, output);
    assert.doesNotMatch(output, /ERR_MODULE_NOT_FOUND|SyntaxError|testTimeoutFailure/);
    console.log(`KILLED ${mutant.name}; failing tests=${mutant.failures}`);
    console.log(output);
    killed++;
  }
  console.log(`assertion-changes mutations: ${killed}/${mutants.length} killed; survivors=${mutants.length - killed}`);
} finally { rmSync(root, { recursive: true, force: true }); }
