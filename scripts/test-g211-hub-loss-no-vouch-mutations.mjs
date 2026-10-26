// Restoring the lastSuccessAt vouch after hub loss must fail the public lock behavior. In memory only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const from = 'const vouched = this.relay?.healthy !== false && (pushed || now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, this.settings.safetyNetMs));';
const to = 'const vouched = pushed || now - viewer.lastSuccessAt < 3 * Math.max(this.refreshMs, this.settings.safetyNetMs);';

const target = fileURLToPath(new URL('../ops/ro-stack/state-sse.mjs', import.meta.url));
const source = execFileSync(process.execPath, ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1],"utf8"))', target], { encoding: 'utf8' });

test('restoring the lastSuccessAt vouch after hub loss is killed', { timeout: 30_000 }, () => {
  assert.equal(source.split(from).length, 2, 'unique mutation anchor');
  const child = spawnSync(process.execPath, ['--max-old-space-size=1024',
    '--import', pathToFileURL(fileURLToPath(new URL('./g211-hub-loss-no-vouch-mutant.mjs', import.meta.url))).href,
    '--test', '--test-timeout=20000', '--test-name-pattern', 'hub loss',
    fileURLToPath(new URL('./test-g211-hub-loss-no-vouch.mjs', import.meta.url))],
  { encoding: 'utf8', timeout: 25_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  assert.equal(child.error, undefined, 'timeout is not a kill');
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
  assert.equal(child.status, 1, 'mutant survived\n' + output);
  assert.match(output, /AssertionError/);
  assert.match(output, /hub loss must not vouch another health heartbeat/);
});
