// The same behavior tests must reject in-memory transport/ownership regressions.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const target = new URL('./lib/dashboard-browser-fixture.mjs', import.meta.url).href;
const cases = [
  ['no-retry', 'if (!resourceError(error)) throw error;', 'throw error;'],
  ['retry-assertions', "if (!(error instanceof Error) || error instanceof assert.AssertionError || error instanceof SyntaxError || ['AssertionError', 'TimeoutError'].includes(error.name)) return false;", 'if (!(error instanceof Error)) return false;'],
  ['retry-every-error', 'if (!resourceError(error)) throw error;', 'if (false) throw error;'],
  ['third-attempt', 'return operation();', 'return operation().catch(() => operation());'],
  ['no-retry-evidence', 'report({attempt: 2, totalRetries: ++totalRetries, error});', 'void report;'],
  ['no-retry-count', 'totalRetries: ++totalRetries', 'totalRetries: undefined'],
  ['no-navigation-wrapper', "for (const method of ['goto', 'reload'])", 'for (const method of [])'],
  ['no-reload-wrapper', "for (const method of ['goto', 'reload'])", "for (const method of ['goto'])"],
  ['tcp-subresources', 'return route.fulfill(responseFor(request.url(), transform));', 'return route.fallback();'],
  ['lost-transform', 'return route.fulfill(responseFor(request.url(), transform));', 'return route.fulfill(responseFor(request.url()));'],
  ['implicit-context-leak', 'finally { await context.close(); }', 'finally { /* leaked owned context */ }'],
  ['server-leak', 'server.close(error => error ? reject(error) : resolve())', 'resolve(server.unref())'],
  ['no-acquisition-evidence', "console.error('[browser-fixture] original acquisition failure:', error);", 'void error;'],
  ['mask-acquisition-error', "console.error('[browser-fixture] acquisition cleanup failure:', cleanup);", 'throw cleanup;'],
  ['no-acquisition-cleanup', 'if (shared) {', 'if (false) {'],
  ['lost-primary-cause', '{cause: primaryFailure}', '{cause: undefined}'],
];

const expectedFailures = {
  'no-retry': /^navigation retries a resource error once and records /,
  'retry-assertions': /^navigation does not retry AssertionError:/,
  'retry-every-error': /^navigation does not retry AssertionError:/,
  'third-attempt': /^persistent resource failure stops at two attempts/,
  'no-retry-evidence': /^navigation retries a resource error once and records /,
  'no-retry-count': /^navigation retries a resource error once and records /,
  'no-navigation-wrapper': /^goto wrapper recovers transport errors$/,
  'no-reload-wrapper': /^reload wrapper recovers transport errors$/,
  'tcp-subresources': /^shared browser retains fresh contexts,/,
  'lost-transform': /^shared browser retains fresh contexts,/,
  'implicit-context-leak': /^browser newPage owns its context/,
  'server-leak': /^shared browser retains fresh contexts,/,
  'no-acquisition-evidence': /^acquisition failure at browser /,
  'mask-acquisition-error': /^acquisition failure at server /,
  'no-acquisition-cleanup': /^acquisition failure at server /,
  'lost-primary-cause': /^cleanup failure retains a reported primary assertion /,
};

function assertKilledOutput(output, expected) {
  const failures = [...output.matchAll(/^not ok \d+ - ([^\r\n]+)\r?\n([\s\S]*?)^  \.\.\.\r?$/gm)];
  assert.ok(failures.some(([, name]) => expected.test(name)), 'intended behavior did not fail\n' + output);
  assert.equal(failures.length, Number(output.match(/^# fail (\d+)\r?$/m)?.[1]), 'unparsed failure\n' + output);
  for (const [, , diagnostic] of failures) {
    assert.match(diagnostic, /failureType: 'testCodeFailure'/, 'infrastructure failure\n' + output);
    assert.match(diagnostic, /code: 'ERR_ASSERTION'/, 'not an assertion kill\n' + output);
  }
  assert.match(output, /^# skipped 0\r?$/m);
}

for (const [name, from, to] of cases) {
  test(name + ' is killed by public fixture behavior', {timeout: 180000}, () => {
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(target)}) return loaded;
        const source = String(loaded.source), from = ${JSON.stringify(from)};
        if (!source.includes(from)) throw Error('mutation anchor drift');
        console.log('MUTANT_APPLIED ${name}');
        return {...loaded, source: source.replace(from, ${JSON.stringify(to)})};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=2048', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-reporter=tap', '--test-timeout=120000',
      fileURLToPath(new URL('./test-browser-fixture.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 150000, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + name));
    assert.doesNotMatch(output, /mutation anchor drift|ReferenceError|testTimeoutFailure|cancelledByParent|timed out|test timeout/i);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assertKilledOutput(output, expectedFailures[name]);
    console.log('KILLED ' + name + ' exit=1 AssertionError');
  });
}

const tapFailure = (name, code) => `not ok 1 - ${name}\n  ---\n  failureType: 'testCodeFailure'\n  code: '${code}'\n  ...\n# fail 1\n# skipped 0\n`;
test('mutation oracle requires the intended assertion diagnostic, not passing names or crashes', () => {
  const expected = /^intended behavior$/;
  assert.doesNotThrow(() => assertKilledOutput(tapFailure('intended behavior', 'ERR_ASSERTION'), expected));
  assert.throws(() => assertKilledOutput('ok 2 - navigation does not retry AssertionError\n' + tapFailure('unrelated launch', 'ERR_BROWSER_CLOSED'), expected), assert.AssertionError);
  assert.throws(() => assertKilledOutput(tapFailure('unrelated assertion', 'ERR_ASSERTION'), expected), assert.AssertionError);
  assert.throws(() => assertKilledOutput(tapFailure('intended behavior', 'ECONNRESET'), expected), assert.AssertionError);
  assert.throws(() => assertKilledOutput(tapFailure('intended behavior', 'ERR_ASSERTION').replace('# fail 1', '# fail 2'), expected), assert.AssertionError);
});
