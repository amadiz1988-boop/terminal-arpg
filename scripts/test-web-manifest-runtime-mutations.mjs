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
  // G8L-211 provenance-key fix: every judgement in the docs-literal visit and in its helpers.
  ...[
    ['pk-key-always-false', 'provenance property keys', 'const isPropertyKey = node => ts.isPropertyAssignment(node.parent) && node.parent.name === node;', 'const isPropertyKey = node => false;', 'provenance key refused as a read'],
    ['pk-key-always-true', 'an unregistered fs-read docs dependency', 'const isPropertyKey = node => ts.isPropertyAssignment(node.parent) && node.parent.name === node;', 'const isPropertyKey = node => true;', 'unregistered fs-read was admitted'],
    ['pk-parent-kind-dropped', 'docs paths as fetch', 'ts.isPropertyAssignment(node.parent) && node.parent.name === node', 'node.parent.name === node', 'class field named by a docs path is not an object key: docs read admitted'],
    ['pk-name-compare-dropped', 'docs paths as fetch', 'ts.isPropertyAssignment(node.parent) && node.parent.name === node', 'ts.isPropertyAssignment(node.parent)', 'property value beside a key: docs read admitted'],
    ['pk-name-compare-negated', 'provenance property keys', 'node.parent.name === node;', 'node.parent.name !== node;', 'provenance key refused as a read'],
    ['pk-use-dropped', 'provenance property keys', 'docLiteral(value) && !isPropertyKey(node)', 'docLiteral(value)', 'provenance key refused as a read'],
    ['pk-use-inverted', 'an unregistered fs-read docs dependency', '&& !isPropertyKey(node)', '&& isPropertyKey(node)', 'unregistered fs-read was admitted'],
    ['doc-null-check-dropped', 'provenance property keys', 'if (value !== null && docLiteral(value) && !isPropertyKey(node)) {', 'if (docLiteral(value) && !isPropertyKey(node)) {', 'provenance key refused as a read'],
    ['doc-gate-always-false', 'an unregistered fs-read docs dependency', 'if (value !== null && docLiteral(value) && !isPropertyKey(node)) {', 'if (false) {', 'unregistered fs-read was admitted'],
    ['doc-regex-no-start', 'resemble a docs path', '(?:^|\\/)docs', 'docs', 'docs lookalike refused'],
    ['doc-regex-no-end', 'resemble a docs path', 'docs(?:\\/|$)', 'docs', 'docs lookalike refused'],
    ['doc-regex-no-slash-prefix', 'docs paths as fetch', '(?:^|\\/)docs', '(?:^)docs', 'readFile argument: docs read admitted'],
    ['doc-regex-no-bare-end', 'docs paths as fetch', 'docs(?:\\/|$)', 'docs(?:\\/)', 'bare docs segment: docs read admitted'],
    ['doc-no-backslash-normalize', 'docs paths as fetch', ".replaceAll('\\\\', '/')", '', 'backslash path: docs read admitted'],
    ['registry-skip-dropped', 'runtime docs all appear', 'if (from === REGISTRY && node === registry?.data) return;', ';', 'UNREGISTERED_RUNTIME_DOC: ops/ro-stack/gacha-media.mjs'],
    ['registry-skips-whole-file', 'registry module is scanned', 'if (from === REGISTRY && node === registry?.data) return;', 'if (from === REGISTRY) return;', 'raw docs read inside the registry module was admitted'],
    ['lookup-block-disabled', 'unknown registry key', 'if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && lookups.has(node.expression.text)) {', 'if (false) {', 'AssertionError [ERR_ASSERTION]: unknown registry key'],
    ['lookup-call-test-dropped', 'runtime docs all appear', 'if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && lookups.has(node.expression.text)) {', 'if (ts.isIdentifier(node.expression) && lookups.has(node.expression.text)) {', "Cannot read properties of undefined (reading 'kind')"],
    ['lookup-set-test-dropped', 'runtime docs all appear', '&& lookups.has(node.expression.text)', '', 'UNREGISTERED_RUNTIME_DOC'],
    ['lookup-key-check-ignored', 'unknown registry key', 'if (!registry?.entries.has(key)) throw Error(', 'if (false) throw Error(', 'AssertionError [ERR_ASSERTION]: unknown registry key'],
    ['lookup-key-check-negated', 'runtime docs all appear', 'if (!registry?.entries.has(key)) throw Error(', 'if (registry?.entries.has(key)) throw Error(', 'UNREGISTERED_RUNTIME_DOC'],
    ['import-decl-dropped', 'runtime docs all appear', '((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node)', '((ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node)', 'UNREGISTERED_RUNTIME_DOC'],
    ['export-decl-dropped', 'the AST follows', '(ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent))', '(ts.isImportDeclaration(parent))', 'UNREGISTERED_RUNTIME_DOC'],
    ['dynamic-import-call-dropped', 'import\\(\\) or require', 'ts.isCallExpression(parent) && (parent.expression.kind === ts.SyntaxKind.ImportKeyword ||', 'ts.isCallExpression(parent) && (false ||', 'docs import()/require() refused'],
    ['require-call-dropped', 'import\\(\\) or require', "ts.isIdentifier(parent.expression) && parent.expression.text === 'require') && parent.arguments[0] === node;", 'false) && parent.arguments[0] === node;', 'docs import()/require() refused'],
    ['require-name-test-dropped', 'docs paths as fetch', "ts.isIdentifier(parent.expression) && parent.expression.text === 'require')", 'ts.isIdentifier(parent.expression))', 'fetch argument: docs read admitted'],
    ['first-argument-test-dropped', 'docs paths as fetch', ') && parent.arguments[0] === node;', ');', 'second argument of import(): docs read admitted'],
    ['imported-always-true', 'an unregistered fs-read docs dependency', 'if (!imported && !(legacy && legacyDocRegistered(value, from, ast, registry))) throw', 'if (false) throw', 'unregistered fs-read was admitted'],
    ['imported-ignored', 'runtime docs all appear', 'if (!imported && !(legacy', 'if (!(legacy', 'UNREGISTERED_RUNTIME_DOC'],
    ['legacy-flag-dropped', 'docs paths as fetch', '!(legacy && legacyDocRegistered(value, from, ast, registry))', '!legacyDocRegistered(value, from, ast, registry)', 'registered doc by raw literal still bypasses the registry: docs read admitted'],
    ['legacy-always-on', 'docs paths as fetch', '!(legacy && legacyDocRegistered(value, from, ast, registry))', '!(true && legacyDocRegistered(value, from, ast, registry))', 'registered doc by raw literal still bypasses the registry: docs read admitted'],
    ['legacy-registered-ignored', 'historical target adopts', '!(legacy && legacyDocRegistered(value, from, ast, registry))', '!(legacy)', 'RUNTIME_FS_REGISTRY_REQUIRED'],
  ].map(([name, pattern, from, to, failure]) => ({name:'provenance-key-' + name, pattern, from, to, failure})),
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
