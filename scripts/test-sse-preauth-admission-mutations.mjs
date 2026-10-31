import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';

const cases = [
  ['remove-gate', 'dashboard-query-monitor.mjs', 'if (inFlight >= limit)', 'if (false)'],
  ['remove-return', 'dashboard-query-monitor.mjs', 'finally { inFlight -= 1; }', 'finally {}'],
  ['release-before-nested-SQL-settles', 'dashboard-query-monitor.mjs',
    'await withStateLoadSignal(new AbortController().signal, operation)', 'await operation()'],
  ['release-before-raw-pool-wait-settles', 'dashboard-query-monitor.mjs',
    'withStateLoadSignal(new AbortController().signal, operation)', 'withStateLoadSignal(undefined, operation)'],
  ['gate-after-SELECT', 'dashboard.mjs',
    '? await ssePreauthAdmission.run(() => sessionAccount(request, connect))',
    '? await sessionAccount(request, connect).then(account => ssePreauthAdmission.run(() => account))'],
  ['release-before-sibling-cache-settles', 'dashboard.mjs', 'await Promise.allSettled([', 'await Promise.all(['],
  ['cold-cache-after-disconnect', 'dashboard.mjs', 'if (request.aborted || request.socket?.destroyed) return null;', ''],
  // S1 moved the authoritative pre-takeover disconnect fence into the real broker.
  ['late-subscribe-after-disconnect', 'state-sse.mjs', 'if (request?.aborted || response.destroyed || response.writableEnded) return false;', ''],
];
for (const [name, file, from, to] of cases) test(`${name} is killed by public route behavior`, {timeout: 45_000}, () => {
  assert.ok(freemem() >= 4 * 1024 ** 3, 'mutation requires 4GiB free memory');
  const target = new URL('../ops/ro-stack/' + file, import.meta.url).href;
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const loaded = next(url, context);
      if (url !== ${JSON.stringify(target)} && url !== ${JSON.stringify(target + '?preauth-source')}) return loaded;
      const source = String(loaded.source);
      if (source.split(${JSON.stringify(from)}).length !== 2) throw Error('mutation anchor drift');
      console.log('MUTANT_APPLIED ${name}');
      return {...loaded, source: source.replace(${JSON.stringify(from)}, ${JSON.stringify(to)})};
    }});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
    'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-reporter=tap', '--test-timeout=30000',
    fileURLToPath(new URL('./test-sse-preauth-admission.mjs', import.meta.url))], {
    encoding: 'utf8', timeout: 40_000, maxBuffer: 1024 * 1024, windowsHide: true,
    env: {...process.env, NODE_TEST_CONTEXT: undefined},
  });
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  assert.equal(child.error, undefined, output);
  assert.match(output, new RegExp('MUTANT_APPLIED ' + name));
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
  assert.equal(child.status, 1, 'mutant survived\n' + output);
  assert.match(output, /AssertionError/);
  assert.match(output, /# skipped 0/);
  console.log('KILLED ' + name + ' exit=1 AssertionError');
});
