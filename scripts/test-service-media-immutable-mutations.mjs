// Every mutant of the immutable/ETag rule must turn scripts/test-service-media-immutable.mjs red. Hooks alter memory only.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const MODULE = 'ops/ro-stack/dashboard/service-entry-media-http.mjs';
const cases = [
  {name: 'drop-content-verification', edits: [["if (sha256 !== row.sha256 || !sha256.startsWith(prefix)) why = 'sha256 differs from manifest or file name';", "if (false) why = 'sha256 differs from manifest or file name';"]]},
  {name: 'drop-name-prefix-check', edits: [['|| !sha256.startsWith(prefix)', '']]},
  {name: 'drop-12-char-verification', edits: [["if (!why) {\n      try {", 'if (!why && prefix.length === 16) {\n      try {']]},
  {name: 'drop-size-check', edits: [['else if (bytes.length !== row.bytes) why', 'else if (false) why']]},
  {name: 'hash-every-request', edits: [['  const listed = verified.get(pathname);', "  createHash('sha256').update(content).digest('hex');\n  const listed = verified.get(pathname);"]]},
  {name: 'unlisted-counts-as-listed', edits: [['  const listed = verified.get(pathname);',
    "  const listed = verified.get(pathname) ?? (HASH_NAME.test(pathname) ? {sha256: createHash('sha256').update(content).digest('hex'), type: 'video/mp4'} : undefined);"]]},
  {name: 'unhashed-row-counts', edits: [['if (!row.hashed || row.cache', 'if (row.cache']]},
  {name: 'reverse-304', edits: [["if (etagMatches(request", "if (!etagMatches(request"]]},
  {name: 'weak-etag-compare-off', edits: [[".replace(/^W\\//, '')", '']]},
  {name: 'public-instead-of-private', edits: [["'private, max-age=31536000, immutable'", "'public, max-age=31536000, immutable'"]]},
];
for (const item of cases) {
  test(item.name + ' is killed', {timeout: 40_000}, () => {
    const url = new URL('../' + MODULE, import.meta.url).href;
    // Test cases import the module with ?case=N; match the path, not the query.
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url.split('?')[0] !== ${JSON.stringify(url)}) return loaded;
        let source = String(loaded.source);
        for (const [from, to] of ${JSON.stringify(item.edits)}) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift');
          source = source.replace(from, () => to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return {...loaded, source};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=30000',
      fileURLToPath(new URL('./test-service-media-immutable.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 35_000, windowsHide: true, maxBuffer: 1024 * 1024,
      env: {...process.env, NODE_TEST_CONTEXT: undefined}});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.match(output, new RegExp('MUTANT_APPLIED ' + item.name));
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|testTimeoutFailure|cancelledByParent/);
    assert.equal(child.status, 1, 'mutant survived\n' + output);
    assert.match(output, /AssertionError/);
    assert.match(output, /(?:skipped 0|# skipped 0)/);
    console.log('KILLED ' + item.name + ' exit=' + child.status + ' AssertionError');
  });
}
