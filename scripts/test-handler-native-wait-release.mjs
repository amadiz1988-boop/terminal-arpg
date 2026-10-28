// G8L-211 PR276 fix4 review regressions. Offline only: no Dashboard import,
// listeners, SQL, Native, or Production files. Coordinator runs serially with
// --max-old-space-size=2048 after the tests-only pre-FAIL checkpoint.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import {
  WEB_RUNTIME_IMPORT_PATHS, WEB_RUNTIME_SOURCE_CLASSES, cachedReader,
  isWebToolingPath, webRuntimeReleaseClass, webRuntimeReleasePaths, webRuntimeSourceClass,
} from '../ops/ro-stack/web-runtime-source-policy.mjs';
import { generateHandlerNativeWaitManifest, verifyHandlerNativeWaitManifest } from './generate-handler-native-wait-manifest.mjs';
import ts from 'typescript';
import { createIdentityTools } from './handler-native-wait-ast.mjs';
import { normalizeHandlerNativeWaitSource } from '../ops/ro-stack/persistent-agent/handler-native-wait-source.mjs';

const ROOT = new URL('../', import.meta.url);
const ROOT_PATH = fileURLToPath(ROOT);
const CONTEXT = 'ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const SOURCE = 'ops/ro-stack/persistent-agent/handler-native-wait-source.mjs';
const MANIFEST = 'ops/ro-stack/persistent-agent/handler-native-wait-manifest.json';
// G8L-211 P4 W-b: dashboard.mjs also reads first-job.json at startup (krm WEB_ONLY ships only static imports), so the
// reviewed asset list is exactly these two files; no wildcard and no other neighbor.
const FIRST_JOB = 'ops/ro-stack/persistent-agent/first-job.json';
const DASHBOARD = 'ops/ro-stack/dashboard.mjs';
const ASSET_CLASS = 'DASHBOARD_WEB_RUNTIME_ASSET';
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const pinned = () => JSON.parse(read(MANIFEST));
let generated;
function currentGenerated() {
  generated ??= generateHandlerNativeWaitManifest();
  assert.equal(generated.ok, true, generated.errors.join('\n'));
  return generated.manifest;
}
function checkoutPaths() {
  // Include work-in-progress new runtime files: this tests their real boundary,
  // not a false MISSING failure solely because the coordinator has not staged them.
  const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--',
    'ops/ro-stack', 'docs/ro-asset-index', 'docs/project-control/world-tree-gacha-v1-private-assets.json'], {
    cwd: ROOT_PATH, encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024,
  }).split('\0').filter(path => path && existsSync(new URL(path, ROOT)));
  return [...new Set(paths)].sort();
}

test('runtime guard module is an exact reviewed Web import, never tooling', () => {
  assert.ok(WEB_RUNTIME_IMPORT_PATHS.includes(CONTEXT), 'the actual Dashboard dependency must be in the fixed import list');
  assert.equal(webRuntimeReleaseClass(CONTEXT), 'DASHBOARD_WEB_IMPORT');
  assert.equal(isWebToolingPath(CONTEXT), false);
  assert.equal(webRuntimeReleaseClass(CONTEXT.replace('-context.mjs', '-context-extra.mjs')), null);
});

test('runtime JSON pin has an exact data-asset category without admitting neighboring JSON', () => {
  const category = WEB_RUNTIME_SOURCE_CLASSES[ASSET_CLASS];
  assert.ok(category, 'readFileSync JSON is not discovered by the module import closure');
  assert.deepEqual(category.paths, [MANIFEST, FIRST_JOB], 'only these exact runtime assets are reviewed');
  assert.equal(category.pattern, undefined, 'no JSON wildcard may broaden the release boundary');
  assert.equal(webRuntimeSourceClass(MANIFEST), ASSET_CLASS);
  assert.equal(webRuntimeReleaseClass(MANIFEST), ASSET_CLASS);
  assert.equal(WEB_RUNTIME_IMPORT_PATHS.includes(MANIFEST), false, 'data is classified explicitly, not pretended to be an import');
  for (const path of [MANIFEST.replace('.json', '-extra.json'), MANIFEST.replace('.json', '.json.bak'),
    'ops/ro-stack/persistent-agent/other-runtime-data.json', 'ops/ro-stack/krm-source-browser-runner.mjs']) {
    assert.equal(webRuntimeReleaseClass(path), null, path);
  }
});

test('a minimal valid release includes both the imported guard and non-imported runtime JSON', () => {
  const images = new Map([
    [DASHBOARD, Buffer.from("import './persistent-agent/handler-native-wait-context.mjs';\n")],
    [CONTEXT, Buffer.from(read(CONTEXT))],
    [SOURCE, Buffer.from(read(SOURCE))],
    [MANIFEST, Buffer.from(read(MANIFEST))],
  ]);
  const closure = webRuntimeReleasePaths([...images.keys()], path => {
    assert.ok(images.has(path), 'fixture has every actual relative dependency: ' + path);
    return images.get(path);
  });
  assert.deepEqual(closure, [...images.keys()].sort());
});

test('actual checkout release closure includes every runtime pin and exactly the fixed import set', () => {
  const paths = checkoutPaths();
  assert.ok(paths.includes(CONTEXT) && paths.includes(MANIFEST), 'new files must be present before checking admission');
  const closure = webRuntimeReleasePaths(paths, cachedReader(path => Buffer.from(read(path))));
  assert.ok(closure.includes(CONTEXT), 'actual Dashboard import closure contains the guard');
  assert.ok(closure.includes(MANIFEST), 'actual release contains the JSON read at guard startup');
  assert.deepEqual(closure.filter(path => !webRuntimeSourceClass(path)), [...WEB_RUNTIME_IMPORT_PATHS]);
  for (const file of pinned().files) {
    assert.ok(webRuntimeReleaseClass(file.path), 'runtime may only hash shippable source: ' + file.path);
    assert.ok(closure.includes(file.path), 'a release-only tree can verify this pin: ' + file.path);
  }
  assert.equal(closure.includes('ops/ro-stack/krm-source-browser-runner.mjs'), false, 'offline browser tooling must stay out');
});

test('committed runtime pin contains only nonempty, current, shippable source images', () => {
  const data = pinned();
  assert.equal(data.version, 3);
  assert.ok(data.files.length > 0);
  assert.equal(new Set(data.files.map(file => file.path)).size, data.files.length);
  for (const file of data.files) {
    assert.ok(file.entries.length > 0, 'zero-entry files cannot invalidate all legacy permits: ' + file.path);
    assert.ok(webRuntimeReleaseClass(file.path), 'pin must be shippable, not developer tooling: ' + file.path);
    assert.deepEqual(Object.keys(file).sort(), ['entries', 'path', 'scopes'], 'no volatile source hash is committed');
    assert.ok(file.scopes.length > 0);
    assert.equal(file.scopes.reduce((count, group) => count + group.edges.length, 0), file.entries.length);
    for (const entry of file.entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['at', 'branch', 'scope', 'site', 'source', 'targetKind']);
      assert.equal(typeof entry.scope, 'string');
      assert.equal(typeof entry.branch, 'string');
      assert.ok(file.scopes.some(group => group.scope === entry.scope &&
        group.edges.some(edge => edge.site === entry.site && edge.at === entry.at)));
      const source = read(file.path).replaceAll('\r\n', '\n');
      const offset = source.indexOf(entry.source);
      assert.ok(offset >= 0, 'complete reviewed issuer exists in current source: ' + entry.site);
      assert.equal(source.indexOf(entry.source, offset + 1), -1, 'issuer is unique: ' + entry.site);
    }
  }
  assert.deepEqual(data, currentGenerated(), 'the checked-in asset must be reproducible from the offline generator');
});

test('generator pins only entry owners while still recognizing every legacy registration', () => {
  const data = currentGenerated();
  assert.deepEqual(data.files.filter(file => file.entries.length === 0).map(file => file.path), []);
  const allowlist = JSON.parse(read('scripts/handler-native-wait-allowlist.json')).entries;
  const entries = data.files.flatMap(file => file.entries);
  assert.equal(entries.length, allowlist.length + 3, 'shrinking allowlist plus precisely three internal bridges');
  // The two seed-internal bridges, and (2026-10-20 sync with main) the W2 admission hint listener: a flag for one SELECT, never awaited.
  assert.deepEqual(entries.filter(entry => !allowlist.some(row => row.site === entry.site && row.at === entry.at)).map(entry => entry.site).sort(), [
    'ops/ro-stack/dashboard.mjs::commandResultPush::call:persistentAgentResultWake.listen',
    'runtime-internal:awaitLiveRevision->PaNotifyRelay.onEvent',
    'runtime-internal:waitForCommandResult->commandResultWake.wait',
  ]);
  for (const row of allowlist) {
    assert.equal(entries.filter(entry => entry.site === row.site && entry.at === row.at).length, 1, row.site);
  }
});

test('zero-entry tooling and unrelated owner edits cannot churn runtime edge authority', () => {
  const data = currentGenerated();
  const zeroEntryPaths = [CONTEXT, 'ops/ro-stack/krm-source-browser-runner.mjs',
    'ops/ro-stack/pa-notify-relay.mjs', 'ops/ro-stack/persistent-agent/command-wakeup.mjs'];
  const unrelated = generateHandlerNativeWaitManifest({ files: zeroEntryPaths.map(path => ({
    path, text: read(path) + '\n// offline unrelated-source mutation\n',
  })) });
  assert.equal(unrelated.ok, true, unrelated.errors.join('\n'));
  assert.deepEqual(unrelated.manifest, data, 'no-entry files are scanned but never hashed into the production pin');
  const owner = generateHandlerNativeWaitManifest({ files: [{ path: DASHBOARD,
    text: read(DASHBOARD) + '\n// offline entry-owner mutation\n' }] });
  assert.equal(owner.ok, true, owner.errors.join('\n'));
  assert.deepEqual(owner.manifest, data, 'unrelated owner bytes are not legacy edge authority');
});

test('unrelated owner edits and shifted coordinates leave the committed edge contract byte-identical', () => {
  const before = currentGenerated();
  const shifted = generateHandlerNativeWaitManifest({ files: [{ path: DASHBOARD,
    text: '// unrelated branch edit before all issuers\n\n' + read(DASHBOARD) + '\n// unrelated branch edit after all issuers\n' }] });
  assert.equal(shifted.ok, true, shifted.errors.join('\n'));
  assert.deepEqual(shifted.manifest, before, 'source positions and whole-owner hashes must not churn the committed contract');
});

for (const mutation of ['added edge', 'deleted edge', 'changed targetKind', 'changed callback', 'duplicate edge']) {
  test('real dashboard contract mutation is rejected: ' + mutation, { timeout: 30000 }, t => {
    const entry = currentGenerated().files.find(file => file.path === DASHBOARD).entries[0];
    const original = read(DASHBOARD).replaceAll('\r\n', '\n');
    const literal = (text, from, to) => text.replaceAll(JSON.stringify(from), JSON.stringify(to))
      .replaceAll("'" + from + "'", "'" + to + "'");
    const text = mutation === 'added edge' ? original + '\n' + literal(entry.source, entry.site, 'unregistered-new-edge') + ';\n'
      : mutation === 'deleted edge' ? original.replace(entry.source, 'undefined')
      : mutation === 'changed targetKind' ? original.replace(entry.source, literal(entry.source, entry.targetKind, 'unregistered-kind'))
      : mutation === 'changed callback' ? original.replace(entry.source, entry.source.replace('() =>', '() => /* changed callback */'))
      : original + '\n' + entry.source + ';\n';
    assert.notEqual(text, original, 'mutation must actually change its source image');
    const result = verifyHandlerNativeWaitManifest({ files: [{ path: DASHBOARD, text }] });
    assert.equal(result.ok, false, mutation + ' must remain red');
    const expected = mutation === 'added edge' ? 'unknown permit registration'
      : mutation === 'deleted edge' ? 'missing permit registration'
      : mutation === 'changed targetKind' ? 'changed legacy edge'
      : mutation === 'changed callback' ? 'manifest source drift' : 'duplicate permit registration';
    assert.ok(result.errors.some(error => error.includes(expected)), result.errors.join('\n'));
    t.diagnostic(mutation + ': RED ' + result.errors.join(' | '));
  });
}

test('internal bridges cannot drift outside their declared owner', { timeout: 30000 }, () => {
  const sites = [
    'ops/ro-stack/dashboard.mjs::commandResultPush::call:persistentAgentResultWake.listen',
    'runtime-internal:awaitLiveRevision->PaNotifyRelay.onEvent',
    'runtime-internal:waitForCommandResult->commandResultWake.wait',
  ];
  for (const site of sites) {
    const file = currentGenerated().files.find(row => row.entries.some(entry => entry.site === site));
    const entry = file.entries.find(row => row.site === site);
    const text = read(file.path).replaceAll('\r\n', '\n').replace(entry.source, 'undefined') + '\n' + entry.source + ';\n';
    const result = verifyHandlerNativeWaitManifest({ files: [{ path: file.path, text }] });
    assert.equal(result.ok, false, site);
    assert.ok(result.errors.some(error => error.includes('unknown permit registration ' + site)), result.errors.join('\n'));
  }
});

// One naming rule for all binding sites, not a special case for the review's arrow.
const OWNER_BINDINGS = [
  ['arrow variable', value => `const relocatedWait = ${value};`, '() => ISSUE()'],
  ['function variable', value => `const relocatedWait = ${value};`, 'function () { return ISSUE(); }'],
  ['arrow property', value => `const holder = { relocatedWait: ${value} };`, '() => ISSUE()'],
  ['function property', value => `const holder = { 'relocatedWait': ${value} };`, 'function () { return ISSUE(); }'],
  ['class field', value => `class Holder { relocatedWait = ${value}; }`, '() => ISSUE()'],
  ['identifier assignment', value => `let relocatedWait; relocatedWait = ${value};`, '() => ISSUE()'],
  ['property assignment', value => `holder.relocatedWait = ${value};`, 'function () { return ISSUE(); }'],
  ['element assignment', value => `holder['relocatedWait'] = ${value};`, '() => ISSUE()'],
];
const OWNER_WRAPPERS = [
  ['direct', value => value], ['parentheses', value => `(${value})`], ['nested parentheses', value => `(((${value})))`],
  ['as', value => `(${value}) as Callable`], ['satisfies', value => `(${value}) satisfies Callable`],
  ['non-null', value => `(${value})!`], ['type assertion', value => `<Callable>(${value})`],
  ['mixed TS', value => `(((${value}) as Callable) satisfies Callable)!`],
];
for (const [binding, bind, expression] of OWNER_BINDINGS) {
  for (const [wrapper, wrap] of OWNER_WRAPPERS) {
    test(`transparent owner naming retains ${binding} through ${wrapper}`, () => {
      const ast = ts.createSourceFile('owner.ts', `function outer() { ${bind(wrap(expression))} }`,
        ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
      assert.deepEqual(ast.parseDiagnostics, []);
      const tools = createIdentityTools(node => node.expression);
      let issue;
      (function visit(node) {
        if (ts.isCallExpression(node) && node.expression.getText(ast) === 'ISSUE') issue = node;
        ts.forEachChild(node, visit);
      })(ast);
      assert.ok(issue);
      assert.equal(tools.scopeOf(issue), binding === 'class field' ? 'outer>Holder>relocatedWait' : 'outer>relocatedWait');
      assert.equal(tools.branchPath(issue, ast), '', 'the recovered owner is also the branch boundary');
    });
  }
}

const NESTED_OWNERS = [
  ['declaration', source => `(() => { function relocatedWait() { return ${source}; } return relocatedWait(); })()`],
  ['named expression', source => `(function relocatedWait() { return ${source}; })()`],
  ['wrapped named expression', source => `((function relocatedWait() { return ${source}; }))()`],
  ['method', source => `({ relocatedWait() { return ${source}; } }).relocatedWait()`],
  ...OWNER_BINDINGS.flatMap(([binding, bind, expression]) => OWNER_WRAPPERS.slice(0, 3).map(([wrapper, wrap]) =>
    [`${binding} ${wrapper}`, source => `(() => { ${bind(wrap(expression.replace('ISSUE()', source)))} })()`])),
];
for (const [relocation, relocate] of NESTED_OWNERS) {
  test('internal bridges reject nested owner drift: ' + relocation, { timeout: 60000 }, t => {
    for (const site of [
      'ops/ro-stack/dashboard.mjs::commandResultPush::call:persistentAgentResultWake.listen',
      'runtime-internal:awaitLiveRevision->PaNotifyRelay.onEvent',
      'runtime-internal:waitForCommandResult->commandResultWake.wait',
    ]) {
      const file = currentGenerated().files.find(row => row.entries.some(entry => entry.site === site));
      const entry = file.entries.find(row => row.site === site);
      const replacement = relocate(entry.source);
      const original = read(file.path).replaceAll('\r\n', '\n');
      const text = original.replace(entry.source, replacement);
      assert.notEqual(text, original);
      const result = verifyHandlerNativeWaitManifest({ files: [{ path: file.path, text }] });
      assert.equal(result.ok, false, site + ' must reject ' + relocation);
      assert.ok(result.errors.some(error => error.includes('unknown permit registration ' + site)), result.errors.join('\n'));
      t.diagnostic(site + ': RED ' + result.errors.join(' | '));
    }
  });
}

test('legacy issuer cannot borrow its enclosing owner after nested relocation', { timeout: 30000 }, t => {
  const file = currentGenerated().files.find(row => row.path === DASHBOARD);
  const entry = file.entries.find(row => row.site.endsWith('::handleDashboardRequest::call:handleCrSupplyConfigTest'));
  const original = read(DASHBOARD).replaceAll('\r\n', '\n');
  const text = original.replace(entry.source, '(function relocatedLegacy() { return ' + entry.source + '; })()');
  const result = verifyHandlerNativeWaitManifest({ files: [{ path: DASHBOARD, text }] });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(error => error.includes('manifest source drift: ' + DASHBOARD)), result.errors.join('\n'));
  t.diagnostic('legacy nested owner: RED ' + result.errors.join(' | '));
});

test('different edges in the same owner retain their reviewed order', { timeout: 30000 }, t => {
  const file = currentGenerated().files.find(row => row.path === DASHBOARD);
  const a = file.entries.find(row => row.site.endsWith('::handleDashboardRequest::call:handleCrSupplyConfigTest'));
  const b = file.entries.find(row => row.site.endsWith('::handleDashboardRequest::call:handleAdminRescueRequest'));
  const original = read(DASHBOARD).replaceAll('\r\n', '\n');
  assert.ok(original.indexOf(a.source) < original.indexOf(b.source), 'independent reviewed router ordering');
  const text = original.replace(a.source, '__ORDER_SWAP__').replace(b.source, a.source).replace('__ORDER_SWAP__', b.source);
  const result = verifyHandlerNativeWaitManifest({ files: [{ path: DASHBOARD, text }] });
  assert.equal(result.ok, false, 'same owner edge reorder must stay red');
  assert.ok(result.errors.some(error => error.includes('manifest source drift: ' + DASHBOARD)), result.errors.join('\n'));
  t.diagnostic('same owner edge reorder: RED ' + result.errors.join(' | '));
});

for (const [raw, canonical, offset, expected] of [
  ['a\r\r\nb', 'a\n\nb', 3, { offset: 4, line: 3, column: 1 }],
  ['a\r\n\rb', 'a\n\nb', 3, { offset: 4, line: 3, column: 1 }],
  ['a\r\r\r\nb', 'a\n\n\nb', 4, { offset: 5, line: 4, column: 1 }],
  ['😀\r\n  b', '😀\n  b', 5, { offset: 6, line: 2, column: 3 }],
  ['a   b', 'a   b', 4, { offset: 4, line: 3, column: 2 }],
  ['a\r\n', 'a\n', 2, { offset: 3, line: 2, column: 1 }],
]) {
  test('shared source normalization is idempotent and maps raw UTF-16 positions: ' + JSON.stringify(raw), () => {
    const normalized = normalizeHandlerNativeWaitSource(raw);
    assert.equal(normalized.text, canonical);
    assert.equal(normalizeHandlerNativeWaitSource(normalized.text).text, canonical);
    assert.deepEqual(normalized.positionAt(offset), expected);
    assert.equal(raw.slice(expected.offset), canonical.slice(offset), 'mapped source suffix is exact');
  });
}
for (const syntax of ['(() => 1) as Callable', '(() => 1) satisfies Callable', '(() => 1)!', '<Callable>(() => 1)']) {
  test('mjs generation explicitly refuses TypeScript-only source: ' + syntax, () => {
    const result = generateHandlerNativeWaitManifest({ files: [{ path: DASHBOARD,
      text: read(DASHBOARD) + '\nconst unsupportedSyntax = ' + syntax + ';\n' }] });
    assert.equal(result.ok, false, 'helper support for TS wrappers must not publish invalid runtime mjs');
    const expected = syntax.startsWith('<') ? "JSX element 'Callable' has no corresponding closing tag" : 'TypeScript files';
    assert.ok(result.errors.some(error => error.includes(expected)), result.errors.join('\n'));
  });
}

test('shared source normalization explicitly refuses unsupported inputs and coordinates', () => {
  for (const input of [null, undefined, 1, {}]) assert.throws(() => normalizeHandlerNativeWaitSource(input), TypeError);
  const normalized = normalizeHandlerNativeWaitSource('a\r\r\nb');
  for (const offset of [-1, 1.5, 5, NaN, '1']) assert.throws(() => normalized.positionAt(offset), RangeError);
});

const LINE_TERMINATORS = [['LF', '\n'], ['CR', '\r'], ['CRLF', '\r\n'],
  ['line separator', ' '], ['paragraph separator', ' ']];
const SOURCE_SEPARATORS = [...LINE_TERMINATORS, ['mixed separators', '\r\n\r  \n'],
  ...LINE_TERMINATORS.flatMap(([left, a]) => LINE_TERMINATORS.map(([right, b]) => [left + '+' + right, a + b]))];
for (const placement of ['call-internal', 'issuer-prefix']) for (const [label, separator] of SOURCE_SEPARATORS) {
  test('generated ' + placement + ' ' + label + ' contract verifies and grants a real runtime permit', { timeout: 60000 }, async t => {
    const path = 'ops/ro-stack/persistent-agent/stat-command-queue.mjs';
    const entry = currentGenerated().files.find(file => file.path === path).entries[0];
    const anchor = placement === 'call-internal' ? entry.source.replace(',', ',' + separator) : entry.source;
    const text = "import { withLegacyHandlerNativeWaitPermit, assertHandlerNativeWaitAllowed } from './handler-native-wait-context.mjs';\n"
      + (placement === 'issuer-prefix' ? '// unrelated prefix' + separator : '')
      + 'export function waitForCommandResult() { const remaining = 1; const subscription = { wait() {'
      + " assertHandlerNativeWaitAllowed('commandResultWake.wait'); return 'permitted'; } }; return " + anchor + '; }\n';
    const result = generateHandlerNativeWaitManifest({ files: [{ path, text }] });
    assert.equal(result.ok, true, result.errors.join('\n'));
    const original = read(path).replaceAll('\r\n', '\n');
    const drift = placement === 'call-internal' ? original.replace(entry.source, anchor) : '// unrelated prefix' + separator + original;
    const frozen = verifyHandlerNativeWaitManifest({ files: [{ path, text: drift }] });
    assert.equal(frozen.ok, placement === 'issuer-prefix', 'unchanged contract must reject a changed exact issuer, not unrelated prefixes');
    if (placement === 'call-internal') {
      assert.ok(frozen.errors.some(error => error.includes('manifest source drift: ' + path)), frozen.errors.join('\n'));
      t.diagnostic(placement + ' ' + label + ': frozen contract RED ' + frozen.errors.join(' | '));
    }
    const base = process.env.G211_TEST_TMP_ROOT || join(tmpdir(), 'g211-handler-native-wait-release');
    mkdirSync(base, { recursive: true });
    const root = mkdtempSync(join(base, 'generated-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    function put(name, source) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), source, 'utf8');
    }
    // Only source images required by the real generator and guard, never a repo/DB/runtime clone.
    for (const name of new Set([...result.manifest.files.map(file => file.path), CONTEXT, SOURCE,
      'ops/ro-stack/krm-source-browser-runner.mjs', 'ops/ro-stack/pa-notify-relay.mjs',
      'ops/ro-stack/persistent-agent/command-wakeup.mjs', 'scripts/generate-handler-native-wait-manifest.mjs',
      'scripts/handler-native-wait-ast.mjs', 'scripts/handler-native-wait-allowlist.json'])) put(name, name === path ? text : read(name));
    put(MANIFEST, JSON.stringify(result.manifest));
    const hooks = registerHooks({ resolve(specifier, context, next) {
      return next(specifier, specifier === 'typescript' ? { ...context,
        parentURL: new URL('scripts/generate-handler-native-wait-manifest.mjs', ROOT).href } : context);
    } });
    let installed;
    try { installed = await import(pathToFileURL(join(root, 'scripts/generate-handler-native-wait-manifest.mjs')).href); }
    finally { hooks.deregister(); }
    const verified = installed.verifyHandlerNativeWaitManifest();
    assert.equal(verified.ok, true, verified.errors.join('\n'));
    const runtime = await import(pathToFileURL(join(root, CONTEXT)).href);
    const issuer = await import(pathToFileURL(join(root, path)).href);
    const events = [];
    assert.equal(runtime.runWithHandlerNativeWaitContext({ mode: 'test', onViolation: event => events.push(event) },
      () => issuer.waitForCommandResult()), 'permitted');
    assert.deepEqual(events, []);
    t.diagnostic(label + ': real generate -> installed verify -> runtime permitted, no violations');
  });
}

// Tiny synthetic source authority, not a copy of the Dashboard/runtime tree.
// Its manifest is genuinely valid and the unmodified real guard must allow it
// before any stack mutation is introduced; otherwise a broken manifest could
// hide permitCallsite() entirely and make the malformed-stack test meaningless.
async function guardFixture(t, { prefix = '', suffix = '', changeSource = text => text,
  changeManifest = data => data, allowed = true, twoIssuers = false } = {}) {
  const base = process.env.G211_TEST_TMP_ROOT || join(tmpdir(), 'g211-handler-native-wait-release');
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(path, text) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, 'utf8');
    return target;
  }
  let issuer = [
    "import { withLegacyHandlerNativeWaitPermit, assertHandlerNativeWaitAllowed } from './persistent-agent/handler-native-wait-context.mjs';",
    'export function issue(callback) {',
    "  return withLegacyHandlerNativeWaitPermit('fixture-site', 'fixture-at', 'fixture-native-wait', () => { assertHandlerNativeWaitAllowed('fixture-native-wait'); return callback(); });",
    '}', '',
  ].join('\n');
  put(CONTEXT, read(CONTEXT));
  put(SOURCE, read(SOURCE));
  const source = issuer.split('\n')[2].trim().replace(/^return /, '').replace(/;$/, '');
  const second = source.replace("'fixture-site'", "'fixture-second'");
  if (twoIssuers) issuer = issuer.replace('  return ' + source, '  ' + source + ';\n  return ' + second);
  const entries = [{ site: 'fixture-site', at: 'fixture-at', targetKind: 'fixture-native-wait',
    scope: 'issue', branch: '', source }];
  if (twoIssuers) entries.push({ ...entries[0], site: 'fixture-second', source: second });
  put(MANIFEST, JSON.stringify(changeManifest({ version: 3, files: [{ path: DASHBOARD, entries,
    scopes: [{ scope: 'issue', edges: entries.map(({ site, at }) => ({ site, at })) }],
  }] })));
  const issuerFile = put(DASHBOARD, prefix + changeSource(issuer) + suffix);
  const runtime = await import(pathToFileURL(join(root, CONTEXT)).href);
  const issuerModule = await import(pathToFileURL(issuerFile).href);
  const { issue } = issuerModule;
  const events = [];
  const run = (callback, mode = 'production') => runtime.runWithHandlerNativeWaitContext({
    mode, onViolation: event => events.push(event),
  }, callback);
  if (allowed) {
    assert.equal(run(() => issue(() => 'valid-pin'), 'test'), 'valid-pin', 'real guard must grant the valid exact source permit');
    assert.deepEqual(events, [], 'positive control is allowed, not merely reported then ignored');
  } else {
    let calls = 0;
    assert.throws(() => run(() => issue(() => { calls++; }), 'test'), error =>
      error.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN' && error.reason === 'UNREGISTERED_LEGACY_EDGE');
    assert.equal(calls, 0, 'invalid exact source must not mint a ticket');
    assert.equal(events.length, 1);
  }
  return { run, issue, events, issuerModule };
}
for (const [label, options] of [
  ['line shift', { prefix: '// unrelated edit\n\n' }],
  ['bare CR line shift', { prefix: '// unrelated edit\r' }],
  ['Unicode line separator', { prefix: '// unrelated edit' + String.fromCodePoint(0x2028) }],
  ['Unicode paragraph separator', { prefix: '// unrelated edit' + String.fromCodePoint(0x2029) }],
  ['column shift', { changeSource: text => text.replace('  return withLegacy', '        return withLegacy') }],
  ['suffix edit', { suffix: '\n// another branch edit\n' }],
  ['CRLF owner', { changeSource: text => text.replaceAll('\n', '\r\n') }],
]) {
  test('real runtime re-resolves stable source authority after ' + label, { timeout: 30000 }, async t => {
    await guardFixture(t, options);
  });
}
for (const [label, options] of [
  ['changed callback arguments', { changeSource: text => text.replace('return callback();', "return callback('changed');") }],
  ['changed target kind', { changeSource: text => text.replace("'fixture-native-wait', () =>", "'different-kind', () =>") }],
  ['changed site', { changeSource: text => text.replace("'fixture-site'", "'different-site'") }],
  ['changed at', { changeSource: text => text.replace("'fixture-at'", "'different-at'") }],
  ['copied issuer in a comment', { changeSource: text => text + '\n// ' + text.split('\n')[2].trim().replace(/^return /, '').replace(/;$/, '') + '\n' }],
  ['old anchor exists only in a comment', { changeSource: text => text.replace('return withLegacyHandlerNativeWaitPermit(', 'return withLegacyHandlerNativeWaitPermit (')
    + '\n// ' + text.split('\n')[2].trim().replace(/^return /, '').replace(/;$/, '') + '\n' }],
  ['missing manifest edge', { changeManifest: data => { data.files[0].entries = []; return data; } }],
  ['duplicate manifest edge', { changeManifest: data => { data.files[0].entries.push(data.files[0].entries[0]); return data; } }],
  ['duplicate manifest owner', { changeManifest: data => { data.files.push(data.files[0]); return data; } }],
  ['obsolete positional schema', { changeManifest: data => ({ ...data, version: 1 }) }],
  ['obsolete unordered schema', { changeManifest: data => ({ ...data, version: 2 }) }],
  ['missing scope sequence', { changeManifest: data => { data.files[0].scopes = []; return data; } }],
  ['missing scope edge', { changeManifest: data => { data.files[0].scopes[0].edges = []; return data; } }],
  ['duplicate scope', { changeManifest: data => { data.files[0].scopes.push(data.files[0].scopes[0]); return data; } }],
  ['duplicate scope edge', { changeManifest: data => { data.files[0].scopes[0].edges.push(data.files[0].scopes[0].edges[0]); return data; } }],
  ['unknown scope edge', { changeManifest: data => { data.files[0].scopes[0].edges[0].site = 'unknown'; return data; } }],
  ['inconsistent scope', { changeManifest: data => { data.files[0].scopes[0].scope = 'different-owner'; return data; } }],
  ['noncanonical CRLF anchor', { changeManifest: data => { data.files[0].entries[0].source += '\r\n'; return data; } }],
]) {
  test('real runtime fails closed for ' + label, { timeout: 30000 }, async t => {
    await guardFixture(t, { ...options, allowed: false });
  });
}

test('real runtime accepts the reviewed ordered pair of different edges', { timeout: 30000 }, async t => {
  await guardFixture(t, { twoIssuers: true });
});

test('real runtime rejects same-scope edge reordering without updating the contract', { timeout: 30000 }, async t => {
  await guardFixture(t, { twoIssuers: true, allowed: false, changeSource: text => {
    const first = text.split('\n')[2].trim().replace(/;$/, '');
    const second = text.split('\n')[3].trim().replace(/^return /, '').replace(/;$/, '');
    return text.replace(first, '__ORDER_SWAP__').replace(second, first).replace('__ORDER_SWAP__', second);
  } });
});

test('real runtime rejects a reordered scope sequence against unchanged source', { timeout: 30000 }, async t => {
  await guardFixture(t, { twoIssuers: true, allowed: false, changeManifest: data => {
    data.files[0].scopes[0].edges.reverse(); return data;
  } });
});

test('a reformatted copied issuer cannot borrow the genuine issuer permit', { timeout: 30000 }, async t => {
  const { run, events, issuerModule } = await guardFixture(t, { changeSource: text => text + '\n'
    + text.slice(text.indexOf('export function issue')).replace('function issue', 'function impostor')
      .replace('return withLegacyHandlerNativeWaitPermit(', 'return withLegacyHandlerNativeWaitPermit (') });
  assert.throws(() => run(() => issuerModule.impostor(() => assert.fail('copied issuer cannot execute')), 'test'), error =>
    error.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN' && error.reason === 'UNREGISTERED_LEGACY_EDGE');
  assert.equal(events.length, 1, 'genuine issuer passed but copied issuer is denied');
});

function restoreProperty(object, key, descriptor) {
  if (descriptor) Object.defineProperty(object, key, descriptor);
  else delete object[key];
}
function withErrorProperties(callback) {
  const keys = ['prepareStackTrace', 'captureStackTrace', 'stackTraceLimit'];
  const saved = keys.map(key => [key, Object.getOwnPropertyDescriptor(Error, key)]);
  try { return callback(); }
  finally { for (const [key, descriptor] of saved) restoreProperty(Error, key, descriptor); }
}

const MALFORMED_STACKS = [
  ['invalid URL percent escape', () => 'Error\n    at file:///bad%ZZ.mjs:3:10'],
  ['encoded path separator', () => 'Error\n    at file:///bad%2Fpath.mjs:3:10'],
  ['stack formatter throws', () => { throw new RangeError('fixture stack formatter'); }],
  ['stack value conversion throws', () => ({ toString() { throw new TypeError('fixture stack conversion'); } })],
  ['unrecognized frame', () => 'Error\n    at opaque-frame'],
];
for (const [label, prepare] of MALFORMED_STACKS) {
  test('production malformed stack stays report-only, runs original callback, and grants no permit: ' + label, async t => {
    const { run, issue, events } = await guardFixture(t);
    let calls = 0;
    const value = withErrorProperties(() => {
      Error.prepareStackTrace = prepare;
      return run(() => issue(() => { calls++; return 'original-result'; }));
    });
    assert.equal(value, 'original-result', 'stack parsing cannot turn a production operation into an HTTP failure');
    assert.equal(calls, 1, 'production neither skips nor duplicates the original operation');
    assert.equal(events.length, 2, 'unregistered edge and actual guarded entry each report; neither grants a permit');
    assert.equal(events[0].reason, 'UNREGISTERED_LEGACY_EDGE');
    assert.ok(events.every(event => event.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN' && event.kind === 'fixture-native-wait'));
  });
}

test('malformed stack in test mode fails with the guard contract, not a URL/parser exception', async t => {
  const { run, issue, events } = await guardFixture(t);
  let calls = 0;
  withErrorProperties(() => {
    Error.prepareStackTrace = MALFORMED_STACKS[0][1];
    assert.throws(() => run(() => issue(() => { calls++; }), 'test'), error =>
      error.code === 'HANDLER_NATIVE_WAIT_FORBIDDEN' && error.reason === 'UNREGISTERED_LEGACY_EDGE');
  });
  assert.equal(calls, 0);
  assert.equal(events.length, 1);
});

test('permit stack capture is bounded even under a large caller limit and restores it before callback', async t => {
  const { run, issue, events } = await guardFixture(t);
  const limits = [], frameCounts = [];
  withErrorProperties(() => {
    const capture = Error.captureStackTrace;
    Error.stackTraceLimit = 73;
    Error.captureStackTrace = function (target, constructor) {
      limits.push(Error.stackTraceLimit);
      return capture(target, constructor);
    };
    Error.prepareStackTrace = (error, frames) => {
      frameCounts.push(frames.length);
      return `${error.name}: ${error.message}\n${frames.map(frame => '    at ' + frame).join('\n')}`;
    };
    assert.equal(run(() => issue(() => {
      assert.equal(Error.stackTraceLimit, 73, 'temporary process-global limit must be restored before user work');
      return 'bounded-positive';
    }), 'test'), 'bounded-positive');
    assert.equal(Error.stackTraceLimit, 73);
  });
  assert.deepEqual(events, [], 'bounded capture still locates and authorizes the genuine issuer');
  assert.equal(limits.length, 1);
  assert.ok(limits.every(limit => Number.isInteger(limit) && limit > 0 && limit <= 2), 'only the immediate issuer frames are captured');
  assert.equal(frameCounts.length, 1);
  assert.ok(frameCounts.every(count => count > 0 && count <= 2), 'materialization cannot expand to the callers high stack limit');
});

test('stack limit is restored if stack materialization throws, before production callback and after return', async t => {
  const { run, issue, events } = await guardFixture(t);
  withErrorProperties(() => {
    Error.stackTraceLimit = 47;
    Error.prepareStackTrace = () => { throw new Error('fixture formatter failure'); };
    assert.equal(run(() => issue(() => {
      assert.equal(Error.stackTraceLimit, 47, 'exception path restores the limit before original work');
      return 'exception-preserved';
    })), 'exception-preserved');
    assert.equal(Error.stackTraceLimit, 47);
  });
  assert.equal(events.length, 2, 'capture failure is rejected as provenance, not as the production operation');
});
