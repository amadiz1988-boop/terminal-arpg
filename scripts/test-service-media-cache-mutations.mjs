// Removing the immutable cache header must turn the real-route assertion red.
// The dashboard runs in a grandchild, so the route test carries the in-memory
// mutation into that process itself when SERVICE_MEDIA_MUTATE=drop-cache. Nothing is written.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync, execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const target = fileURLToPath(new URL('../ops/ro-stack/dashboard/service-entry-media-http.mjs', import.meta.url));
const from = "'cache-control':'public, max-age=31536000, immutable'";
const source = execFileSync(process.execPath, ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1],"utf8"))', target], {encoding: 'utf8'});

test('dropping the immutable cache header is killed', {timeout: 150_000}, () => {
  assert.equal(source.split(from).length, 2, 'unique mutation anchor');
  if (!process.env.SERVICE_MEDIA_PRIVATE) return;
  const child = spawnSync(process.execPath, ['--max-old-space-size=1024',
    '--test', '--test-timeout=90000', '--test-name-pattern', 'real route',
    fileURLToPath(new URL('./test-service-media-cache.mjs', import.meta.url))],
  {encoding: 'utf8', timeout: 140_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
    env: {...process.env, NODE_TEST_CONTEXT: undefined, SERVICE_MEDIA_MUTATE: 'drop-cache'}});
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  assert.equal(child.error, undefined, 'timeout is not a kill');
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
  assert.equal(child.status, 1, 'mutant survived\n' + output);
  assert.match(output, /AssertionError/);
  assert.match(output, /real route/);
});
