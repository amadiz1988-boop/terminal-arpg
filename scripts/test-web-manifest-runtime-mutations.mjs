import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const subject = new URL('./lib/web-manifest-runtime.mjs', import.meta.url).href;
const cases = [
  {name:'unregistered-fs-read-admitted', pattern:'an unregistered fs-read',
    from:'if (!imported) throw Error(`UNREGISTERED_RUNTIME_DOC:',
    to:'if (false && !imported) throw Error(`UNREGISTERED_RUNTIME_DOC:',
    failure:'unregistered fs-read was admitted'},
  {name:'runtime-docs-omitted', pattern:'runtime docs all appear',
    from:'  if (registry) for (const target of registry.entries.values()) {',
    to:'  if (false && registry) for (const target of registry.entries.values()) {',
    failure:'missing runtime doc:'},
  {name:'policy-assets-omitted', pattern:'non-import runtime assets',
    from:'for (const target of WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_ASSET.paths)',
    to:'for (const target of [])', failure:'missing policy asset:'},
  {name:'missing-url-admitted', pattern:'missing literal URL fails closed: plain',
    from:'if (!tree.has(target)) throw Error(`RUNTIME_DEPENDENCY_MISSING: ${from} -> ${url}`);',
    to:'if (!tree.has(target)) return;', failure:'missing literal URL was admitted'},
  {name:'url-suffix-not-normalized', pattern:'literal URL query and hash',
    from:"const location = url?.replace(/[?#].*$/, '');", to:'const location = url;',
    failure:'RUNTIME_DEPENDENCY_MISSING'},
  {name:'historical-base-rejected', pattern:'historical base without',
    from:"if (validateReads) throw Error('RUNTIME_FS_READ_MISSING: ' + target);",
    to:"if (true) throw Error('RUNTIME_FS_READ_MISSING: ' + target);", failure:'historical base rejected:'},
  {name:'missing-target-policy-asset-admitted', pattern:'missing target policy asset',
    from:"if (validateReads) throw Error('RUNTIME_FS_READ_MISSING: ' + target);",
    to:"if (false) throw Error('RUNTIME_FS_READ_MISSING: ' + target);", failure:'missing target policy asset was admitted'},
  {name:'retired-registry-docs-omitted', pattern:'retired registry docs',
    subject:new URL('./make-web-manifest.mjs', import.meta.url).href,
    from:'!after.tree.has(p) && previous.files.has(p)', to:'false',
    failure:'retired registry doc not removed'},
];
for (const mutation of cases) test(mutation.name + ' is behavior-killed', {timeout:120_000}, () => {
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) {
      const loaded = next(url, context);
      if (url !== ${JSON.stringify(mutation.subject || subject)}) return loaded;
      const source = String(loaded.source), from = ${JSON.stringify(mutation.from)};
      if (source.split(from).length !== 2) throw Error('mutation anchor drift');
      console.error('MUTANT_APPLIED ${mutation.name}');
      return {...loaded, source: source.replace(from, ${JSON.stringify(mutation.to)})};
    }});`;
  const hookOption = '--import=data:text/javascript,' + encodeURIComponent(hook);
  const child = spawnSync(process.execPath, ['--max-old-space-size=1024', '--test', '--test-timeout=90000',
    '--test-name-pattern=' + mutation.pattern,
    fileURLToPath(new URL('./test-web-manifest-runtime.mjs', import.meta.url))], {
    encoding:'utf8', windowsHide:true, timeout:110_000, maxBuffer:8 << 20,
    env:{...process.env, NODE_TEST_CONTEXT:undefined, NODE_OPTIONS:[process.env.NODE_OPTIONS, hookOption].filter(Boolean).join(' ')},
  });
  const output = (child.stdout || '') + (child.stderr || '');
  assert.equal(child.error, undefined, output);
  assert.equal(child.signal, null, output);
  assert.match(output, new RegExp('MUTANT_APPLIED ' + mutation.name));
  assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|cancelledByParent|testTimeoutFailure/);
  assert.equal(child.status, 1, 'mutant survived\n' + output);
  assert.match(output, /AssertionError/);
  assert.ok(output.includes(mutation.failure), output);
  console.log('KILLED ' + mutation.name + ': ' + mutation.failure);
});
