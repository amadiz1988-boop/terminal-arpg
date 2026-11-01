// S2c mutations stay in memory; only executed assertion failures count as kills.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';

const cases = [
  ['dashboard-ignores-capacity', 'dashboard.mjs', 'maximumViewers: process.env.STATE_SSE_MAXIMUM_VIEWERS,', 'maximumViewers: 512,'],
  ['default-is-raised', 'state-sse.mjs', 'maximumViewers = 512,', 'maximumViewers = 1000,'],
  ['invalid-capacity-accepted', 'state-sse.mjs', "throw new RangeError('STATE_SSE_MAXIMUM_VIEWERS must be a positive safe integer');", ';'],
  ['capacity-off-by-one', 'state-sse.mjs', '.length >= this.maximumViewers ?', '.length > this.maximumViewers ?'],
  ['generation-entry-retained', 'state-sse.mjs', 'this.bodyGen.delete(viewer.characterId);', ''],
  ['ordinary-read-not-cancelled', 'state-sse.mjs', "viewer.loadController?.abort(new Error('state_load_closed'));", ''],
  ['wake-read-not-cancelled', 'state-sse.mjs', "wakeState?.loadController?.abort(new Error('state_load_closed'));", ''],
];
const target = fileURLToPath(new URL('./test-state-sse-capacity.mjs', import.meta.url));
function run(hook) {
  assert.ok(freemem() >= 4 * 1024 ** 3, 'mutation requires 4GiB free memory');
  return spawnSync(process.execPath, ['--max-old-space-size=512',
    ...(hook ? ['--import', 'data:text/javascript,' + encodeURIComponent(hook)] : []),
    '--test', '--test-reporter=tap', '--test-timeout=15000', target], {
    encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024, windowsHide: true,
    env: {...process.env, NODE_TEST_CONTEXT: undefined},
  });
}
test('unmutated S2c acceptance is green', {timeout: 25000}, () => {
  const child = run();
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stdout + child.stderr);
});
for (const [name, file, from, to] of cases) test(`${name} is killed by offline public behavior`, {timeout: 25000}, () => {
  const url = new URL('../ops/ro-stack/' + file, import.meta.url).href;
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const loaded = next(url, context);
      if (url !== ${JSON.stringify(url)} && url !== ${JSON.stringify(url + '?capacity-source')}) return loaded;
      const source = String(loaded.source);
      if (source.split(${JSON.stringify(from)}).length !== 2) throw Error('mutation anchor drift');
      console.log('MUTANT_APPLIED ${name}');
      return {...loaded, source: source.replace(${JSON.stringify(from)}, () => ${JSON.stringify(to)})};
    }});`;
  const child = run(hook), output = (child.stdout ?? '') + (child.stderr ?? '');
  assert.ifError(child.error);
  assert.equal(child.signal, null, output);
  assert.match(output, new RegExp('MUTANT_APPLIED ' + name));
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|ERR_MODULE_NOT_FOUND|mutation anchor drift|testTimeoutFailure|cancelledByParent|ERR_TEST_TIMEOUT/);
  assert.equal(child.status, 1, 'mutant survived\n' + output);
  assert.match(output, /AssertionError|ERR_ASSERTION/);
  assert.match(output, /# skipped 0/);
  console.log('KILLED ' + name + ' exit=1 AssertionError');
});
