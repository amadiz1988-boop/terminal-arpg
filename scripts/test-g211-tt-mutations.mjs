// G8L-211 TT-W fix4: attribution must be tied to a non-TODO failed node:test event, not stdout.
import test from 'node:test';
import assert from 'node:assert/strict';
import reporter, { mutationResult } from './lib/g211-tt/mutation-results.mjs';

const TARGET = 'target (with parentheses): its own check';
const failure = (name, message = 'assertion failed') => ({ type: 'test:fail', data: { name, file: 'sample.mjs', line: 7, details: { error: { failureType: 'testCodeFailure', message } } } });
async function output(events, failed = 1) {
  async function* source() {
    yield* events;
    yield { type: 'test:summary', data: { success: failed === 0, counts: { failed } } };
  }
  let stdout = '';
  for await (const chunk of reporter(source())) stdout += chunk;
  return { stdout, stderr: '', status: failed ? 1 : 0, signal: null };
}

test('mutation attribution: a passing target title cannot credit an unrelated failure (review mutants.mjs:40)', async () => {
  const result = await output([{ type: 'test:pass', data: { name: TARGET } }, failure('unrelated outage')]);
  result.stderr = `diagnostic text also mentions ${TARGET}`;
  assert.equal(mutationResult(result, TARGET).killed, false);
  assert.deepEqual(mutationResult(result, TARGET).matched, []);
});
test('mutation attribution: only the failing target is credited, with its full title and location', async () => {
  const result = mutationResult(await output([failure('unrelated outage'), failure(TARGET)]), TARGET);
  assert.equal(result.killed, true);
  assert.deepEqual(result.matched.map(entry => [entry.name, entry.file, entry.line]), [[TARGET, 'sample.mjs', 7]]);
});
test('mutation attribution: a product prefix must occur in a failed test message, not passing output', async () => {
  const prefix = 'ROW_MISSING:POST /api/new';
  assert.equal(mutationResult(await output([{ type: 'test:stdout', data: { message: prefix } }, failure('unrelated outage')]), prefix).killed, false);
  assert.equal(mutationResult(await output([failure('real route check', prefix)]), prefix).killed, true);
});
test('mutation attribution: known W-GATE TODO failures and file/suite failures never kill a mutant', async () => {
  const todo = failure(TARGET); todo.data.todo = 'W-GATE 上線後轉綠';
  const skipped = failure(TARGET); skipped.data.skip = true;
  const suite = failure(TARGET); suite.data.details.error.failureType = 'subtestsFailed';
  const timeout = failure(TARGET); timeout.data.details.error.failureType = 'testTimeoutFailure';
  const result = mutationResult(await output([todo, skipped, suite, timeout, failure('unrelated')]), TARGET);
  assert.equal(result.killed, false);
  assert.deepEqual(result.failed, ['unrelated']);
});
test('mutation attribution: timeout, signal, spawn error, malformed output and missing summary are not kills', async () => {
  const valid = await output([failure(TARGET)]);
  for (const change of [{ status: null }, { signal: 'SIGTERM' }, { error: new Error('ETIMEDOUT') },
    { stdout: valid.stdout + 'invalid JSON\n' }, { stdout: valid.stdout.split('\n')[0] + '\n' }]) {
    assert.equal(mutationResult({ ...valid, ...change }, TARGET).killed, false);
  }
});
test('mutation attribution: missing selectors and a clean control are not kills; only a complete control is green', async () => {
  assert.equal(mutationResult(await output([failure(TARGET)]), undefined).killed, false);
  const control = await output([], 0);
  assert.equal(mutationResult(control, TARGET).green, true);
  assert.equal(mutationResult({ ...control, status: null }, TARGET).green, false);
  assert.equal(mutationResult({ ...control, stdout: '' }, TARGET).green, false);
});
