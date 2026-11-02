import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const subject = new URL('./lib/web-manifest-runtime.mjs', import.meta.url).href;
const cases = [
  ...['ops/ro-stack/dashboard-service.ps1', 'ops/ro-stack/stack.config.psd1', 'ops/ro-stack/ro-stack.ps1'].map(file => ({
    name:'launcher-pins-grant-krm-release:' + file, pattern:'auction launcher pins stay outside',
    subject:new URL('../ops/ro-stack/web-runtime-source-policy.mjs', import.meta.url).href,
    from:"'ops/ro-stack/dashboard.mjs', 'docs/ro-asset-index/equipment.json'",
    to:"'ops/ro-stack/dashboard.mjs', '" + file + "', 'docs/ro-asset-index/equipment.json'",
    failure:'launcher pin admitted as KRM source: ' + file})),
  {name:'unregistered-fs-read-admitted', pattern:'an unregistered fs-read',
    from:'if (!imported && !(legacy && legacyDocRegistered(value, from, ast, registry))) throw Error(`UNREGISTERED_RUNTIME_DOC:',
    to:'if (false) throw Error(`UNREGISTERED_RUNTIME_DOC:',
    failure:'unregistered fs-read was admitted'},
  {name:'runtime-docs-omitted', pattern:'runtime docs all appear',
    from:'  if (registry) for (const target of registry.entries.values()) {',
    to:'  if (false && registry) for (const target of registry.entries.values()) {',
    failure:'missing runtime doc:'},
  {name:'policy-assets-omitted', pattern:'non-import runtime assets',
    from:'for (const target of policyAssets)',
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
  {name:'served-player-page-excluded', pattern:'reviewed player pages',
    subject:new URL('./make-web-manifest.mjs', import.meta.url).href,
    from:"const staticPath = p => currentStatic.has(p) || p.startsWith('public/');",
    to:"const staticPath = p => !p.includes('/poc/') && (currentStatic.has(p) || p.startsWith('public/'));",
    failure:'served player page excluded:'},
  {name:'non-doc-registration-bypassed', pattern:'unregistered non-doc repo read',
    from:"if (repoFile && !policyAssets.has(target) && !webRuntimeSourceClass(target) && !target.startsWith('public/')) {",
    to:'if (false) {', failure:'unregistered non-doc read admitted'},
  {name:'auction-pin-validation-bypassed', pattern:'auction stale pin',
    from:'if (validateReads) validateDocPins(tree, read, registry, files);',
    to:';', failure:'auction stale pin admitted'},
  {name:'computed-import-admitted', pattern:'computed import fails closed',
    from:"if (literal(specifier) === null) throw Error('RUNTIME_COMPUTED_IMPORT: ' + from);",
    to:';', failure:'computed import admitted'},
  {name:'import-missing-admitted', pattern:'missing import fails closed',
    from:'if (!tree.has(target)) throw Error(`RUNTIME_DEPENDENCY_MISSING: ${from} -> ${spec}`);',
    to:'if (!tree.has(target)) return;', failure:'missing import admitted'},
  {name:'registry-escape-admitted', pattern:'registry traversal outside docs',
    from:"if (!target.startsWith('docs/') || !target.endsWith('.json')) throw Error('RUNTIME_FS_REGISTRY_INVALID');",
    to:';', failure:'registry escape admitted'},
  {name:'skip-same-blob-as-copy', pattern:'unchanged runtime blobs',
    subject:new URL('./make-web-manifest.mjs', import.meta.url).href,
    from:"else if (old?.oid === current.oid) category = 'SKIP-已上';", to:';', failure:'same blob copied'},
  {name:'legacy-registry-rejected', pattern:'historical target adopts',
    from:'const legacy = !localRegistry && !!registryText;', to:'const legacy = false;',
    failure:'historical target rejected explicit registry:'},
  {name:'retired-registry-docs-omitted', pattern:'retired registry docs',
    subject:new URL('./make-web-manifest.mjs', import.meta.url).href,
    from:'!after.tree.has(p) && (previous.files.has(p) || wasStatic(p))', to:'false',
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
