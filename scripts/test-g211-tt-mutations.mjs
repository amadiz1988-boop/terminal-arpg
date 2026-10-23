// G8L-211 TT-W fix4: attribution must be tied to a non-TODO failed node:test event, not stdout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
test('mutation attribution: the real node:test reporter preserves assertion causes and excludes passing / TODO titles', () => {
  const scratch = join(taskTempRoot, '.g211-tt-tmp');
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'g211-tt-reporter-'));
  try {
    const fixture = join(dir, 'sample.mjs');
    writeFileSync(fixture, `import test from 'node:test';
import assert from 'node:assert/strict';
test('passing target (parentheses)', () => { console.log('ROW_MISSING:passing-only'); });
test('failing target (parentheses)', () => { assert.fail('ROW_MISSING:real-failure'); });
test('TODO target (parentheses)', { todo: 'W-GATE 上線後轉綠' }, () => { assert.fail('ROW_MISSING:todo-only'); });
test('unrelated outage', () => { throw new Error('UNRELATED_FAILURE'); });
`);
    const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' };
    delete env.NODE_TEST_CONTEXT; // The fixture is an independent test runner, not a recursive node:test worker.
    const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000',
      `--test-reporter=${new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href}`, fixture],
    { encoding: 'utf8', timeout: 120000, env });
    assert.equal(result.status, 1, result.stderr);
    const actual = mutationResult(result, 'failing target (parentheses)');
    assert.equal(actual.killed, true, JSON.stringify(actual));
    assert.deepEqual(actual.matched.map(entry => entry.name), ['failing target (parentheses)']);
    assert.ok(actual.matched[0].message.includes('ROW_MISSING:real-failure'));
    assert.ok(actual.matched[0].file.endsWith('sample.mjs') && actual.matched[0].line > 0);
    assert.deepEqual(actual.failed, ['failing target (parentheses)', 'unrelated outage']);
    for (const selector of ['passing target (parentheses)', 'ROW_MISSING:passing-only', 'TODO target (parentheses)', 'ROW_MISSING:todo-only']) {
      assert.equal(mutationResult(result, selector).killed, false, selector);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// fix5: the mutation runner's own contract. A tiny fixture suite stands in for the TT files so these
// checks finish in seconds; they still spawn the real mutants.mjs.
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const mutantsPath = join(repoRoot, 'scripts/g211-tt/mutants.mjs');
const taskTempRoot = 'E:/codex-task-data/g211-tt-w';

function runner(args, extraEnv = {}, timeout = 180000) {
  const env = { ...process.env, ...extraEnv, NODE_OPTIONS: '--max-old-space-size=2048' };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=2048', mutantsPath, ...args],
    { cwd: repoRoot, encoding: 'utf8', timeout, env });
}

test('fix5 control: a red unmutated suite stops the run and is not credited as a kill (review mutants.mjs:78)', () => {
  const dir = mkdtempSync(join(taskTempRoot, 'fix5-control-'));
  const out = join(dir, 'out.json');
  try {
    const marker = join(dir, 'marker.mjs');
    const suite = join(dir, 'suite.mjs');
    writeFileSync(marker, `import test from 'node:test';\ntest('mutation attribution: preflight stand-in', () => {});\n`);
    writeFileSync(suite, `import test from 'node:test';\ntest('A1: the good entry is already broken', () => { throw new Error('FIXTURE_ERROR:control-red'); });\n`);
    const result = runner(['--only', 'M1', '--json', out, '--preflight', marker, '--tests', suite]);
    assert.equal(existsSync(out), true, `runner wrote no json\n${result.stdout}\n${result.stderr}`);
    const saved = JSON.parse(readFileSync(out, 'utf8'));
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.equal(saved.completed, false);
    assert.equal(saved.results.some(entry => entry.id === 'M1' && entry.killed), false);
    assert.match(result.stderr + result.stdout, /CONTROL_RED|control/i);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fix5 empty selection: --only of an unknown mutant exits non-zero and does not save completed:true (review mutants.mjs:155)', () => {
  const dir = mkdtempSync(join(taskTempRoot, 'fix5-empty-'));
  const out = join(dir, 'out.json');
  try {
    const marker = join(dir, 'marker.mjs');
    const suite = join(dir, 'suite.mjs');
    writeFileSync(marker, `import test from 'node:test';\ntest('mutation attribution: preflight stand-in', () => {});\n`);
    writeFileSync(suite, `import test from 'node:test';\ntest('never reached', () => { throw new Error('a zero selection must not run the suite'); });\n`);
    const result = runner(['--only', 'M71', '--json', out, '--preflight', marker, '--tests', suite]);
    const saved = JSON.parse(readFileSync(out, 'utf8'));
    assert.notEqual(result.status, 0, result.stdout);
    assert.equal(saved.completed, false);
    assert.equal(saved.mutants, 0);
    assert.match(result.stderr, /ZERO_MUTANTS|no mutant/i);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fix5 preflight: the reporter self-test is not a per-mutant suite file (review mutants.mjs:15)', () => {
  const source = readFileSync(mutantsPath, 'utf8');
  const list = source.split('\n').filter(line => line.includes('test-g211-tt-${name}'));
  assert.equal(list.length, 1, 'suite list missing');
  assert.equal(list[0].includes("'mutations'"), false, list[0]);
  const dir = mkdtempSync(join(taskTempRoot, 'fix5-preflight-'));
  const log = join(dir, 'seen.log');
  const out = join(dir, 'out.json');
  try {
    const marker = join(dir, 'marker.mjs');
    const suite = join(dir, 'suite.mjs');
    writeFileSync(marker, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, 'reporter-ran\\n');\n`);
    writeFileSync(suite, `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('A1: the good entry', () => { if (process.env.G211_TT_MUTANT) assert.fail('killed'); });\n`);
    const result = runner(['--only', 'M1', '--json', out, '--preflight', marker, '--tests', suite]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const seen = readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    assert.deepEqual(seen, ['reporter-ran']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('fix5 fixture: the reporter fixture lives under the task directory, not the OS temp dir (review test-g211-tt-mutations.mjs:62)', () => {
  const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const usesOsTmp = /mkdtempSync\(\s*join\(\s*tmpdir\(\)/.test(source);
  assert.equal(usesOsTmp, false);
  const declared = source.match(/taskTempRoot = '([^']+)'/);
  assert.ok(declared);
  const root = resolve(declared[1]);
  assert.ok(root.replace(/\\/g, '/').toLowerCase().startsWith('e:/codex-task-data/g211-tt-w'));
  assert.equal(root.replace(/\\/g, '/').toLowerCase().startsWith(tmpdir().replace(/\\/g, '/').toLowerCase()), false);
});
