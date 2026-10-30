import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const exec = promisify(execFile);
const hook = new URL('./fixtures/ci-isolation-mutation-hook.mjs', import.meta.url).href;
const suite = fileURLToPath(new URL('./test-ci-process-isolation.mjs', import.meta.url));
const {NODE_TEST_CONTEXT: _context, ...childEnv} = process.env;
for (const kind of ['p1-temp', 'p1-cache', 'p1-volume', 'p1-cleanup']) {
  test('job isolation mutation killed: ' + kind, {timeout: 120_000}, async () => {
    const result = await exec(process.execPath, ['--max-old-space-size=512',
      fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)), 'run', 'tests/ops/ci-job-isolation.test.ts'],
    {windowsHide: true, timeout: 90_000,
      env: {...childEnv, G211_ISOLATION_MUTANT: kind, NODE_OPTIONS: '--max-old-space-size=512 --import=' + hook},
    }).then(value => ({...value, code: 0}), error => error);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /AssertionError:/);
    assert.doesNotMatch(result.stdout + result.stderr, /anchor drift|SyntaxError|ERR_MODULE_NOT_FOUND/);
  });
}

for (const [kind, pattern, failure] of [
  ['p2-bare-pid', 'P2 D6', 'cleanup must not kill a reused foreign PID'],
  ['p2-owned', 'P2 owned reaper', 'reused PID must not be claimed'],
  ['p2-empty', 'P2 empty launch', 'empty launch inventory must not abandon later owned processes'],
  ['p5-root-order', 'P5.*respawn-root', 'stop the root before reaping descendants'],
  ['p5-identity', 'P5.*stale', 'foreign PID must survive cleanup'],
  ['p5-edge', 'P5.*older-grandchild', 'foreign PID must survive cleanup'],
]) {
  test('ownership mutation killed: ' + kind, {timeout: 180_000}, async () => {
    const result = await exec(process.execPath, ['--max-old-space-size=512', '--test', '--test-timeout=150000',
      '--test-name-pattern=' + pattern, suite], {windowsHide: true, timeout: 150_000,
      env: {...childEnv, G211_ISOLATION_MUTANT: kind, NODE_OPTIONS: '--max-old-space-size=512 --import=' + hook},
    }).then(value => ({...value, code: 0}), error => error);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, new RegExp(failure), 'kill the behavior, not a broken mutation harness');
    assert.doesNotMatch(result.stdout + result.stderr, /anchor drift|SyntaxError|ERR_MODULE_NOT_FOUND/);
  });
}
