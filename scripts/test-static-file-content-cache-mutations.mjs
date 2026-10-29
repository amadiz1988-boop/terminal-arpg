// Mutate only the in-memory module source; run the same public behavior tests.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const target = new URL('../ops/ro-stack/static-file-content-cache.mjs', import.meta.url).href;
const cases = [
  ['no-hit', [['if (existing && !existing.invalid && sameVersion(existing.metadata, metadata))', 'if (false && existing && !existing.invalid && sameVersion(existing.metadata, metadata))']]],
  ['no-invalidation', [['metadata = await stat(path);', 'metadata = entries.get(key)?.metadata ?? await stat(path);']]],
  ['no-single-file-limit', [['metadata.size > maxFileBytes || ', '']]],
  ['no-total-byte-limit', [['bytes + metadata.size', 'metadata.size']]],
];
for (const [name, edits] of cases) {
  test(name + ' is killed by behavior', {timeout: 180000}, () => {
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(target)}) return loaded;
        let source = String(loaded.source);
        for (const [from, to] of ${JSON.stringify(edits)}) {
          if (!source.includes(from)) throw Error('mutation anchor drift');
          source = source.replaceAll(from, to);
        }
        console.log('MUTANT_APPLIED ${String(name)}');
        return {...loaded, source};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=120000',
      fileURLToPath(new URL('./test-static-file-content-cache.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 150000, windowsHide: true, maxBuffer: 1024 * 1024,
      env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent|timed out|test timeout/i);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('KILLED ' + name + ' exit=1 AssertionError');
  });
}
