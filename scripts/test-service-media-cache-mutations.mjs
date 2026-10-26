// Run every mutant against repository-owned bytes. Hooks alter memory, never product files.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cases = [
  {name: 'ignore-digest', module: 'scripts/check-dashboard-static-presence.mjs',
    pattern: 'candidate media bytes', edits: [['const digestOk = !listed ||', 'const digestOk = true ||']]},
  {name: 'ignore-bytes', module: 'scripts/build-service-media-manifest.mjs',
    pattern: 'generator derives', edits: [["['sha256', 'bytes', 'hashed', 'type']", "['sha256', 'hashed', 'type']"]]},
  {name: 'ignore-hashed', module: 'scripts/build-service-media-manifest.mjs',
    pattern: 'generator derives', edits: [
      ["if (row.hashed !== Boolean(prefix)) gaps.push('HASHED ' + row.file);", ''],
      ["['sha256', 'bytes', 'hashed', 'type']", "['sha256', 'bytes', 'type']"],
    ]},
  {name: 'ignore-missing-bytes', module: 'scripts/build-service-media-manifest.mjs',
    pattern: 'explicit empty byte root', edits: [["if (!existsSync(path)) { gaps.push('MISSING ' + source); continue; }\n      const row = byFile.get(file);", 'if (!existsSync(path)) continue;\n      const row = byFile.get(file);']]},
  {name: 'ignore-deletions', module: 'ops/ro-stack/dashboard/service-media-list.mjs',
    pattern: 'target, overlay and deletion', edits: [['if (removed.has(key(target))) return null;', '']]},
];
for (const item of cases) {
  test(item.name + ' is killed by the offline contract', {timeout: 30_000}, () => {
    const url = new URL('../' + item.module, import.meta.url).href;
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(url)}) return loaded;
        let source = String(loaded.source);
        for (const [from, to] of ${JSON.stringify(item.edits)}) {
          if (source.split(from).length !== 2) throw Error('mutation anchor drift');
          source = source.replace(from, to);
        }
        console.log('MUTANT_APPLIED ${item.name}');
        return {...loaded, source};
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=20000',
      '--test-name-pattern', item.pattern, fileURLToPath(new URL('./test-service-media-cache.mjs', import.meta.url))],
    {encoding: 'utf8', timeout: 25_000, windowsHide: true, maxBuffer: 1024 * 1024,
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
