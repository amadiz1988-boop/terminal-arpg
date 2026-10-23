// W-HUNT-a fix2: run the real verdict blocks with Node's TAP output, without editing game sources.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const main = readFileSync(new URL('./w-hunt-a-mutations.mjs', import.meta.url), 'utf8');
const scanner = readFileSync(new URL('./test-w2-fix21-refused-codes-reach.mjs', import.meta.url), 'utf8');
// Feed source on stdin so the real node:test runner needs no fixture files.
const tap = (body) => spawnSync(process.execPath, ['--max-old-space-size=512', '--test-reporter=tap', '--test-timeout=5000', '--input-type=module'], { input: `import test from 'node:test'; import assert from 'node:assert/strict'; ${body}`, encoding: 'utf8', timeout: 10000, env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
const green = tap("test('control', () => assert.equal(1, 1));");
const red = tap("test('mutant', () => assert.equal(1, 2));");
assert.equal(green.status, 0);
assert.equal(red.status, 1);
assert.match(red.stdout, /ERR_ASSERTION/);
const invalid = [
  ['syntax', { ...red, stdout: red.stdout + '\nSyntaxError: bad source' }],
  ['module', { ...red, stdout: red.stdout + '\nERR_MODULE_NOT_FOUND' }],
  ['test timeout', { ...red, stdout: red.stdout + '\ntestTimeoutFailure' }],
  ['process timeout', { ...red, error: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }), status: null }],
];

function runMain(result) {
  let calls = 0;
  const output = [];
  const processStub = { execPath: process.execPath, argv: ['node', 'runner'], exitCode: 0, exit(code) { throw new Error(`EXIT_${code}`); } };
  vm.runInNewContext(main.slice(main.indexOf('const runTests =')), {
    process: processStub, TESTS: ['fixture.mjs'], MUTANTS: [{ id: 'probe', file: 'fixture', from: 'original', to: 'mutant', why: 'probe' }],
    readFileSync: () => 'original', writeFileSync() {},
    spawnSync(_exe, args) { calls++; assert.ok(args.includes('--test-reporter=tap'), 'mutation child must explicitly select TAP'); return calls === 1 ? green : result; },
    console: { log: (line) => output.push(line), error: (line) => output.push(line) },
  });
  assert.equal(calls, 2);
  return { status: processStub.exitCode, output: output.join('\n') };
}

function runScanner(result) {
  let calls = 0;
  const start = scanner.indexOf('const child = (envFile)');
  const end = scanner.indexOf('  } finally', start);
  vm.runInNewContext(scanner.slice(start, end).replaceAll('import.meta.url', "'file:///scanner.mjs'"), {
    assert, process: { execPath: process.execPath, env: {} }, fileURLToPath: () => 'scanner.mjs',
    join: (...parts) => parts.join('/'), dir: 'fixture', control: 'control.mjs',
    mutants: { probe: ['DASH', /original/, 'mutant'] }, targets: { DASH: ['dashboard.mjs', 'original'] },
    writeFileSync() {}, console: { log() {} },
    spawnSync(_exe, args) { calls++; assert.ok(args.includes('--test-reporter=tap'), 'scanner child must explicitly select TAP'); return calls === 1 ? green : result; },
  }, { filename: 'scanner-verdict.mjs' });
  assert.equal(calls, 2);
}

test('mutation runner: green control and TAP assertion are accepted', () => {
  const result = runMain(red);
  assert.equal(result.status, 0);
  assert.match(result.output, /probe KILLED/);
});

test('mutation runner: a green mutant survives', () => {
  const result = runMain(green);
  assert.equal(result.status, 1);
  assert.match(result.output, /probe SURVIVED/);
});

for (const [label, result] of invalid) test(`mutation runner: ${label} is not KILLED`, () => {
  const verdict = runMain(result);
  assert.equal(verdict.status, 1);
  assert.doesNotMatch(verdict.output, /probe KILLED/);
});

test('scanner self-test: TAP assertion is accepted', () => runScanner(red));
for (const [label, result] of [['green mutant', green], ...invalid]) test(`scanner self-test: ${label} is rejected`, () => {
  assert.throws(() => runScanner(result));
});
