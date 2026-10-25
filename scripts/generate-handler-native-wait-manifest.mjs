// Offline only. Production consumes the JSON pin, never TypeScript or this script.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { createIdentityTools } from './handler-native-wait-ast.mjs';
import { normalizeHandlerNativeWaitSource } from '../ops/ro-stack/persistent-agent/handler-native-wait-source.mjs';

const ROOT = new URL('../', import.meta.url);
const MANIFEST = new URL('../ops/ro-stack/persistent-agent/handler-native-wait-manifest.json', import.meta.url);
const CONTEXT = 'ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
const SOURCE_PATHS = Object.freeze([
  'ops/ro-stack/dashboard.mjs', 'ops/ro-stack/cr-supply-config-test.mjs',
  'ops/ro-stack/dashboard/admin-rescue.mjs', 'ops/ro-stack/persistent-agent/stat-command-queue.mjs',
  'ops/ro-stack/persistent-agent/await-live-revision.mjs', 'ops/ro-stack/persistent-agent/command-wakeup.mjs',
  'ops/ro-stack/pa-notify-relay.mjs', 'ops/ro-stack/krm-source-browser-runner.mjs', CONTEXT,
]);
const INTERNAL = new Map([
  ['runtime-internal:waitForCommandResult->commandResultWake.wait', {
    path: 'ops/ro-stack/persistent-agent/stat-command-queue.mjs', owner: 'waitForCommandResult', expression: 'subscription.wait', targetKind: 'commandResultWake.wait',
  }],
  ['runtime-internal:awaitLiveRevision->PaNotifyRelay.onEvent', {
    path: 'ops/ro-stack/persistent-agent/await-live-revision.mjs', owner: 'awaitLiveRevision', expression: 'relay.onEvent', targetKind: 'PaNotifyRelay.onEvent',
  }],
  // W2 command admission: a hint flag for the length of one SELECT, never awaited (DECISIONS 2026-10-19 row 1).
  ['ops/ro-stack/dashboard.mjs::commandResultPush::call:persistentAgentResultWake.listen', {
    path: 'ops/ro-stack/dashboard.mjs', owner: 'commandResultPush>listen', expression: 'persistentAgentResultWake.listen', targetKind: 'commandResultWake.listen',
  }],
]);
const TARGETS = Object.freeze({ 'awaitLiveRevisionOnRelay': 'awaitLiveRevisionOnRelay',
  'transport.request': 'transport.request', 'transport.submit': 'transport.submit',
  'farm.waitCommand': 'waitForResetCommand', saveConfig: 'savePlayerConfig', selectMap: 'queueManualRainbowIntent' });
const read = path => readFileSync(new URL(path, ROOT), 'utf8');
const keyFor = (site, at) => JSON.stringify([site, at]);
const { scopeOf, branchPath } = createIdentityTools(node => node.expression);
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;

// Generation never adds exceptions: every registration must be exactly one of
// the shrinking static rows, or one of the three existing internal edges.
export function generateHandlerNativeWaitManifest({ files = [] } = {}) {
  const errors = [], supplied = new Map();
  for (const file of files) {
    if (!SOURCE_PATHS.includes(file.path) || supplied.has(file.path) || typeof file.text !== 'string')
      errors.push(`unknown/duplicate source: ${file.path}`);
    else supplied.set(file.path, file.text);
  }
  const allowlist = JSON.parse(read('scripts/handler-native-wait-allowlist.json')).entries;
  const allowed = new Map();
  for (const row of allowlist) {
    const key = keyFor(row.site, row.at);
    if (allowed.has(key)) errors.push(`duplicate allowlist row: ${row.site}`);
    allowed.set(key, row);
  }
  const seen = new Set(), output = [];
  for (const path of SOURCE_PATHS) {
    const text = supplied.get(path) ?? read(path);
    const canonical = normalizeHandlerNativeWaitSource(text).text;
    const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    // The AST helper also understands TS wrappers, but shipped .mjs must be JS.
    // Official syntactic diagnostics reject TS-only grammar without resolving
    // imports, type checking dependencies, or introducing a runtime parser.
    const options = { allowJs: true, noResolve: true, noLib: true };
    const host = ts.createCompilerHost(options);
    host.getSourceFile = fileName => fileName === path ? ast : undefined;
    for (const diagnostic of ts.createProgram([path], options, host).getSyntacticDiagnostics(ast))
      errors.push(`${path}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
    const names = new Set();
    for (const node of ast.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue;
      const absolute = new URL(node.moduleSpecifier.text, new URL(path, ROOT));
      if (absolute.href !== new URL(CONTEXT, ROOT).href) continue;
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const binding of bindings.elements)
        if ((binding.propertyName ?? binding.name).text === 'withLegacyHandlerNativeWaitPermit') names.add(binding.name.text);
    }
    const entries = [], scopes = new Map();
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.has(node.expression.text)) {
        const location = ast.getLineAndCharacterOfPosition(node.getStart(ast));
        const where = `${path}:${location.line + 1}:${location.character + 1}`;
        const [siteNode, atNode, kindNode, callback] = node.arguments;
        if (node.arguments.length !== 4 || ![siteNode, atNode, kindNode].every(n => n && ts.isStringLiteral(n)) ||
            !callback || !ts.isArrowFunction(callback) || callback.parameters.length || !ts.isCallExpression(callback.body)) {
          errors.push(`${where}: invalid exact permit registration`);
        } else {
          const site = siteNode.text, at = atNode.text, targetKind = kindNode.text, key = keyFor(site, at);
          const row = allowed.get(key), internal = INTERNAL.get(site);
          const expression = callback.body.expression.getText(ast);
          const scope = scopeOf(node), branch = branchPath(node, ast);
          if (seen.has(key)) errors.push(`${where}: duplicate permit registration ${site}`);
          seen.add(key);
          if (row) {
            const originalExpression = row.site.split('::').at(-1).replace(/^(?:call|pass):/, '').replace(/#\d+$/, '');
            if (row.site.split('::')[0] !== path || expression !== originalExpression ||
                targetKind !== (TARGETS[originalExpression] ?? originalExpression))
              errors.push(`${where}: changed legacy edge ${site}`);
          } else if (!internal || internal.path !== path || internal.expression !== expression || at !== '' ||
              internal.targetKind !== targetKind || scope !== internal.owner) {
            errors.push(`${where}: unknown permit registration ${site}`);
          }
          // Scope/branch and source order are authority too: an unchanged issuer
          // cannot borrow its old grant after moving under a nested named owner.
          const source = normalizeHandlerNativeWaitSource(node.getText(ast)).text;
          if (canonical.indexOf(source) !== canonical.lastIndexOf(source))
            errors.push(`${where}: ambiguous permit source ${site}`);
          entries.push({ site, at, targetKind, scope, branch, source });
          if (!scopes.has(scope)) scopes.set(scope, []);
          scopes.get(scope).push({ site, at });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    // Scan every source above, but only entry owners are runtime authority.
    // Zero-entry tooling is not shipped and must not invalidate legacy permits.
    if (entries.length) output.push({ path,
      entries: entries.sort((a, b) => compare(keyFor(a.site, a.at), keyFor(b.site, b.at))),
      // Sort independent owners, never their edge sequences. No absolute positions.
      scopes: [...scopes].sort(([a], [b]) => compare(a, b)).map(([scope, edges]) => ({ scope, edges })),
    });
  }
  for (const [key, row] of allowed) if (!seen.has(key)) errors.push(`missing permit registration: ${row.site}`);
  for (const site of INTERNAL.keys()) if (!seen.has(keyFor(site, ''))) errors.push(`missing internal registration: ${site}`);
  return { ok: !errors.length, errors, manifest: { version: 3, files: output } };
}

// Supports source-image overrides for offline mutation/fixture checks without
// changing production files. Unspecified images are read from this checkout.
export function verifyHandlerNativeWaitManifest({ files = [] } = {}) {
  const generated = generateHandlerNativeWaitManifest({ files });
  const errors = [...generated.errors];
  let pinned;
  try { pinned = JSON.parse(readFileSync(MANIFEST, 'utf8')); }
  catch (error) { errors.push(`manifest unavailable: ${error.code ?? error.name}`); }
  if (pinned?.version !== 3 || !Array.isArray(pinned?.files)) errors.push('invalid manifest schema');
  else {
    const paths = new Set();
    for (const file of pinned.files) {
      if (paths.has(file.path)) errors.push(`duplicate manifest source: ${file.path}`);
      paths.add(file.path);
      const current = generated.manifest.files.find(row => row.path === file.path);
      if (!current || JSON.stringify(current) !== JSON.stringify(file)) errors.push(`manifest source drift: ${file.path}`);
    }
    for (const file of generated.manifest.files) if (!paths.has(file.path)) errors.push(`manifest missing source: ${file.path}`);
  }
  return { ok: !errors.length, errors };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const verify = process.argv.includes('--verify');
  const result = verify ? verifyHandlerNativeWaitManifest() : generateHandlerNativeWaitManifest();
  if (!result.ok) { for (const error of result.errors) console.error(error); process.exitCode = 1; }
  else if (verify) console.log('handler Native wait manifest verified');
  else {
    writeFileSync(MANIFEST, JSON.stringify(result.manifest, null, 2) + '\n', 'utf8');
    console.log(`wrote ${fileURLToPath(MANIFEST)} (${result.manifest.files.reduce((n, file) => n + file.entries.length, 0)} exact edges)`);
  }
}
