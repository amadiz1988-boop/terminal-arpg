import assert from 'node:assert/strict';
import test from 'node:test';
import { mutationRunVerdict } from './test-state-load-mutations.mjs';

// A kill is only an assertion failure. Framework cancellation, a crashed child,
// and a spawn timeout are harness faults: they fail the round, they are not kills.
const cases = [
  ['assertion failure', { status: 1, stdout: 'AssertionError: calls\n' }, 'killed'],
  ['node assertion code', { status: 1, stdout: 'ERR_ASSERTION\n' }, 'killed'],
  ['parent cancelled the runner', { status: null, stdout: 'cancelledByParent\n' }, 'error'],
  ['framework test timeout', { status: 1, stdout: 'testTimeoutFailure\n' }, 'error'],
  ['spawn timeout kills the child', { status: null, error: { code: 'ETIMEDOUT' }, signal: 'SIGTERM', stdout: '' }, 'error'],
  ['child crashed with a signal', { status: null, signal: 'SIGTERM', stdout: '' }, 'error'],
  ['spawn itself failed', { status: null, error: { code: 'ENOENT' }, stdout: '' }, 'error'],
  ['module failed to load', { status: 1, stdout: 'ERR_MODULE_NOT_FOUND\n' }, 'invalid'],
  ['syntax error in the mutant', { status: 1, stdout: 'SyntaxError: Unexpected token\n' }, 'invalid'],
  ['missing file', { status: 1, stdout: 'ENOENT: no such file\n' }, 'invalid'],
  ['reference error', { status: 1, stdout: 'ReferenceError: nope is not defined\n' }, 'invalid'],
  ['mutant still passes', { status: 0, stdout: '# pass 20\n' }, 'survived'],
  // An assertion that already failed stays a kill even if the framework also timed out.
  ['assertion plus framework timeout', { status: 1, stdout: 'AssertionError: x\ntestTimeoutFailure\n' }, 'killed'],
];

for (const [name, run, expected] of cases) {
  test(`mutation verdict: ${name} is ${expected}`, () => {
    assert.equal(mutationRunVerdict(run), expected);
  });
}
