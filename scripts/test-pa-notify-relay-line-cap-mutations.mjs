import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { mutations } from './pa-notify-line-cap-mutant.mjs';

const hook = new URL('./pa-notify-line-cap-mutant.mjs', import.meta.url).href;
const suite = fileURLToPath(new URL('./test-pa-notify-relay-line-cap.mjs', import.meta.url));
const run = (mutant) => spawnSync(process.execPath, [
  '--max-old-space-size=512', '--import', hook, '--test', '--test-timeout=10000', suite,
], {
  encoding: 'utf8', timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
  env: { ...process.env, NODE_TEST_CONTEXT: undefined, PA_NOTIFY_LINE_MUTANT: mutant },
});

function output(result) {
  assert.equal(result.error, undefined, 'timeout or spawn error is not a killed mutant');
  assert.equal(result.signal, null);
  const text = (result.stdout ?? '') + (result.stderr ?? '');
  assert.doesNotMatch(text, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
  return text;
}

test('line-cap unmutated behavioral baseline passes', { timeout: 40_000 }, () => {
  const result = run('');
  assert.equal(result.status, 0, output(result));
});

for (const mutant of Object.keys(mutations)) {
  test(`line-cap mutant killed: ${mutant}`, { timeout: 40_000 }, () => {
    const result = run(mutant);
    const text = output(result);
    assert.equal(result.status, 1, `mutant survived: ${mutant}\n${text}`);
    assert.match(text, /AssertionError/);
    assert.match(text, /scripts[\\/]test-pa-notify-relay-line-cap\.mjs/);
  });
}
