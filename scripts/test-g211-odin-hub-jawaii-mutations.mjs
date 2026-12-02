// G8L-211 hub-jawaii: every mutant of scripts/lib/odin-hub-jawaii-mutants.mjs is killed by an assertion of the public-entry tests. Two children at a time
// (lesson 11/06), one timeout each. A pull request that touched none of the table's inputs skips it (scripts/lib/mutation-scope.mjs); a push to main runs it.
import assert from 'node:assert/strict';
import { freemem } from 'node:os';
import test from 'node:test';
import { scopeDecision } from './lib/mutation-scope.mjs';
import { INPUTS, MUTANTS, ROOT, runMutant } from './lib/odin-hub-jawaii-mutants.mjs';

const scope = scopeDecision({ inputs: INPUTS, cwd: ROOT });
const skip = scope.skip ? `hub-jawaii mutation table: this pull request touched none of its inputs (${scope.files} files changed)` : false;

test('hub-jawaii mutation baseline: the killing tests are green unmutated', { skip, timeout: 600000 }, async () => {
  assert.ok(freemem() >= 3 * 2 ** 30, 'at least 3 GiB free before the children');
  const result = await runMutant(null, { timeoutMs: 300000 });
  assert.equal(result.verdict, 'BASELINE-GREEN', result.output.slice(-4000));
});

test(`hub-jawaii mutation table: all ${MUTANTS.length} mutants killed by an assertion, none survived or invalid`, { skip, timeout: 3600000 }, async t => {
  assert.ok(freemem() >= 3 * 2 ** 30, 'at least 3 GiB free before the children');
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < MUTANTS.length) {
      const mutant = MUTANTS[next++];
      const result = await runMutant(mutant, { timeoutMs: 180000 });
      t.diagnostic(`${mutant[0]} ${result.verdict} ${result.ms}ms`);
      results.push(result);
    }
  };
  await Promise.all([worker(), worker()]);
  const bad = results.filter(result => result.verdict !== 'KILLED');
  assert.deepEqual(bad.map(result => [result.id, result.verdict, result.output.slice(-1500)]), []);
  assert.equal(results.length, MUTANTS.length);
});
