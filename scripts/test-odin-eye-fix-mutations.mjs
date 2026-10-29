import test from 'node:test';
import assert from 'node:assert/strict';
import { runFixMutants, mutants } from './odin-eye-fix-mutants.mjs';

test('G8L-94 fixes 1–5: every mutant fails its targeted behavior assertion', { timeout: 300000 }, () => {
  const report = runFixMutants();
  for (const result of report.results) {
    console.log(`${result.killed ? 'KILLED' : 'NOT_KILLED'} ${result.name}`);
    if (!result.killed) console.log(result.out);
  }
  assert.equal(report.control.code, 0, report.control.out);
  assert.equal(report.total, mutants.length);
  assert.deepEqual(report.toolErrors, []);
  assert.deepEqual(report.survived, []);
});
