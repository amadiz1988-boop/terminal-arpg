import ts from 'typescript';
import path from 'node:path';
import {WEB_RUNTIME_SOURCE_CLASSES, webRuntimeSourceClass} from '../../ops/ro-stack/web-runtime-source-policy.mjs';

const REGISTRY = 'ops/ro-stack/gacha-media.mjs';
const ROOT = 'ops/ro-stack/dashboard.mjs';
const codeFile = p => /\.(?:mjs|cjs|js)$/.test(p);
const relative = (from, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
// A web address (G8L-211: emscripten's "see https://emscripten.org/docs/..." message in Legacy's vendored wasmoon) names no repo file.
const docLiteral = value => !value.includes('://') && /(?:^|\/)docs(?:\/|$)/.test(value.replaceAll('\\', '/'));
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : null;
// An object-literal key is provenance metadata (e.g. a source-hash map); it names no file to read.
const isPropertyKey = node => ts.isPropertyAssignment(node.parent) && node.parent.name === node;
function staticString(node) {
  if (!node) return null;
  if (literal(node) !== null || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return staticString(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticString(node.left), right = staticString(node.right);
    return left === null || right === null ? null : left + right;
  }
  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) {
      const expression = staticString(span.expression);
      if (expression === null) return null;
      value += expression + span.literal.text;
    }
    return value;
  }
  return null;
}
function parse(file, text) {
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) throw Error('RUNTIME_PARSE_ERROR: ' + file);
  return ast;
}

// Read declaration data from the target tree; never execute target modules.
function fsRegistry(ast, required) {
  let declaration;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'RUNTIME_FS_READS') declaration = node;
    ts.forEachChild(node, visit);
  };
  visit(ast);
  if (!declaration && !required) return null;
  const call = declaration?.initializer;
  if (!call || !ts.isCallExpression(call) || call.expression.getText(ast) !== 'Object.freeze' ||
      !ts.isObjectLiteralExpression(call.arguments[0])) throw Error('RUNTIME_FS_REGISTRY_REQUIRED');
  const data = call.arguments[0], entries = new Map();
  for (const row of data.properties) {
    if (!ts.isPropertyAssignment(row) || literal(row.initializer) === null) throw Error('RUNTIME_FS_REGISTRY_LITERAL_REQUIRED');
    const key = ts.isIdentifier(row.name) ? row.name.text : literal(row.name);
    const value = row.initializer.text;
    if (!key || entries.has(key) || !value.startsWith('../../docs/') || value.includes('\\')) throw Error('RUNTIME_FS_REGISTRY_INVALID');
    const target = relative(REGISTRY, value);
    if (!target.startsWith('docs/') || !target.endsWith('.json')) throw Error('RUNTIME_FS_REGISTRY_INVALID');
    entries.set(key, target);
  }
  return {data, entries};
}

export function importGraph(paths, read, {validateReads = false} = {}) {
  const tree = new Set(paths), modules = new Set(), files = new Set(), queue = [ROOT];
  const asts = new Map();
  const astFor = file => {
    if (!asts.has(file)) asts.set(file, parse(file, read(file).toString('utf8')));
    return asts.get(file);
  };
  while (queue.length) {
    const from = queue.shift();
    if (files.has(from)) continue;
    if (!tree.has(from)) throw Error('RUNTIME_DEPENDENCY_MISSING: ' + from);
    files.add(from);
    if (!codeFile(from)) continue;
    modules.add(from);
    const ast = astFor(from);
    const visit = node => {
      let specifier;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
        specifier = node.arguments[0];
        if (literal(specifier) === null) throw Error('RUNTIME_COMPUTED_IMPORT: ' + from);
      }
      const spec = literal(specifier);
      if (spec?.startsWith('.')) {
        const target = relative(from, spec.replace(/[?#].*$/, ''));
        if (!tree.has(target)) throw Error(`RUNTIME_DEPENDENCY_MISSING: ${from} -> ${spec}`);
        queue.push(target);
      }
      // Existing URL assets (e.g. startup JSON) also belong to the graph.
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL' &&
          node.arguments?.[1]?.getText(ast) === 'import.meta.url') {
        const url = staticString(node.arguments[0]);
        const location = url?.replace(/[?#].*$/, '');
        // Directory roots are not files (private media, runtime state); never sweep them.
        if (location?.startsWith('.') && !location.endsWith('/')) {
          const target = relative(from, location);
          if (!tree.has(target) && validateReads && docLiteral(url)) throw Error(`UNREGISTERED_RUNTIME_DOC: ${from} -> ${url}`);
          if (!tree.has(target)) throw Error(`RUNTIME_DEPENDENCY_MISSING: ${from} -> ${url}`);
          queue.push(target);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  return {files, modules, asts};
}

// Resolve only literal module-rooted paths, never environment/runtime inputs.
// TypeScript supplies the syntax tree; this is not a regex import scanner.
function repoPath(node, from, ast, bindings, active = new Set()) {
  if (!node) return null;
  if (node.getText(ast) === 'import.meta.url') return from;
  if (node.getText(ast) === 'import.meta.dirname') return path.posix.dirname(from);
  const text = staticString(node);
  if (text !== null) return text;
  if (ts.isParenthesizedExpression(node)) return repoPath(node.expression, from, ast, bindings, active);
  if (ts.isIdentifier(node) && !active.has(node)) {
    const binding = bindings(node);
    if (binding && !binding.helper) return repoPath(binding, from, ast, bindings, new Set([...active, node]));
  }
  if (ts.isNewExpression(node) && node.expression.getText(ast) === 'URL' && node.arguments?.[1]?.getText(ast) === 'import.meta.url') {
    const spec = staticString(node.arguments[0]);
    return spec?.startsWith('.') ? relative(from, spec.replace(/[?#].*$/, '')) : null;
  }
  if (ts.isCallExpression(node)) {
    const name = ts.isIdentifier(node.expression) ? bindings(node.expression)?.helper || node.expression.text : node.expression.getText(ast).split('.').at(-1);
    const args = node.arguments.map(arg => repoPath(arg, from, ast, bindings, active));
    if (args.some(arg => arg === null)) return null;
    if (name === 'fileURLToPath') return args[0];
    if (name === 'dirname') return path.posix.dirname(args[0]);
    if (name === 'join' || name === 'resolve') return path.posix.normalize(args.join('/'));
  }
  return null;
}
function validateAssetReads(from, ast, policyAssets, files, tree) {
  const scopes = new Map(), readers = new Set(['readFile', 'readFileSync', 'open', 'openSync', 'createReadStream']);
  const isScope = node => ts.isSourceFile(node) || ts.isBlock(node) || ts.isFunctionLike(node) ||
    ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node);
  const scopeFor = node => isScope(node) ? node : scopeFor(node.parent);
  const bind = (node, name, value) => {
    const scope = scopeFor(node.parent);
    if (!scopes.has(scope)) scopes.set(scope, new Map());
    scopes.get(scope).set(name, value);
  };
  const collect = node => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) bind(node, node.name.text, node.initializer);
    if (ts.isImportSpecifier(node)) {
      const helper = (node.propertyName || node.name).text;
      bind(node, node.name.text, {helper});
      if (readers.has(helper)) readers.add(node.name.text);
    }
    ts.forEachChild(node, collect);
  };
  collect(ast);
  const bindings = node => {
    for (let cursor = node.parent; cursor; cursor = cursor.parent) {
      if (scopes.get(cursor)?.has(node.text)) return scopes.get(cursor).get(node.text);
    }
    return null;
  };
  const visit = node => {
    if (ts.isCallExpression(node) && readers.has(node.expression.getText(ast).split('.').at(-1))) {
      const target = repoPath(node.arguments[0], from, ast, bindings);
      const repoFile = target && !path.posix.isAbsolute(target) && !target.startsWith('../') &&
        !target.startsWith('.local/') && target.includes('/') && !target.startsWith('docs/');
      if (repoFile && !policyAssets.has(target) && !webRuntimeSourceClass(target) && !target.startsWith('public/')) {
        throw Error(`UNREGISTERED_RUNTIME_ASSET: ${from} -> ${target}`);
      }
      if (repoFile) {
        if (!tree.has(target)) throw Error('RUNTIME_FS_READ_MISSING: ' + target);
        files.add(target);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
}

function validateDocPins(tree, read, registry, files) {
  for (const [key, pin] of Object.entries(WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.pinned_docs)) {
    const target = registry?.entries.get(key);
    if (!target) throw Error('RUNTIME_DOC_PIN_MISSING: registry key ' + key);
    const record = JSON.parse(read(target));
    for (const file of [pin.reader, pin.config]) {
      if (!tree.has(file)) throw Error('RUNTIME_DOC_PIN_MISSING: ' + file);
      files.add(file);
    }
    const service = read(pin.reader).toString('utf8'), config = read(pin.config).toString('utf8');
    const admitted = /\$admitted\s*=\s*'([^']+)'/.exec(service)?.[1];
    const root = /AuctionAssetRootRelative\s*=\s*'([^']+)'/.exec(config)?.[1];
    const recordPath = /\$recordPath\s*=\s*Join-Path\s+\$base\s+'([^']+)'/.exec(service)?.[1];
    const sha = /\$record\.assetTreeSha256\s+-cne\s+'([^']+)'/.exec(service)?.[1];
    const identity = /\$record\.record\s+-cne\s+'([^']+)'/.exec(service)?.[1];
    const count = /\$record\.fileCount\s+-ne\s+(\d+)/.exec(service)?.[1];
    const length = /@\(\$record\.files\)\.Count\s+-ne\s+(\d+)/.exec(service)?.[1];
    if (recordPath !== target || !/^[a-f0-9]{64}$/.test(record.assetTreeSha256) ||
        admitted !== '.local/ro-stack/private-assets/auction/' + record.assetTreeSha256 || root !== admitted ||
        sha !== record.assetTreeSha256 || identity !== record.record || count === undefined || length === undefined ||
        Number(count) !== record.fileCount || Number(length) !== record.files?.length || record.fileCount !== record.files?.length) {
      throw Error(`RUNTIME_DOC_PIN_MISMATCH: ${target} -> ${pin.reader}, ${pin.config}`);
    }
  }
}

function legacyDocRegistered(value, from, ast, registry) {
  const target = (value.startsWith('.') ? relative(from, value) : value).replace(/\/$/, '');
  const registered = new Set(registry.entries.values());
  if (registered.has(target)) return true;
  if (!value.endsWith('/') || ![...registered].some(p => p.startsWith(target + '/'))) return false;
  // Legacy directory loaders also declare their filenames. Every literal name
  // must belong to the adopted registry; this does not sweep that directory.
  const names = [];
  const visit = node => {
    const name = literal(node);
    if (name?.endsWith('.json') && !name.includes('/')) names.push(name);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return names.length > 0 && names.every(name => registered.has(target + '/' + name));
}

export function runtimeFiles(paths, read, {validateReads = true, registryText} = {}) {
  const tree = new Set(paths), {files, modules, asts} = importGraph(paths, read, {validateReads});
  // Consume exact source registrations and required data assets from the existing
  // versioned executor policy. Do not turn its static path pattern into a sweep.
  const policyAssets = new Set([
    ...WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.paths.filter(p => tree.has(p)),
    ...WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_ASSET.paths,
    ...WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_ASSET.inventory_paths,
  ]);
  for (const target of policyAssets) {
    if (!tree.has(target)) {
      if (validateReads) throw Error('RUNTIME_FS_READ_MISSING: ' + target);
      continue;
    }
    files.add(target);
  }
  const localRegistry = asts.has(REGISTRY) ? fsRegistry(asts.get(REGISTRY), validateReads && !registryText) : null;
  const registry = localRegistry || (registryText ? fsRegistry(parse(REGISTRY, registryText), true) : null);
  const legacy = !localRegistry && !!registryText;
  // A raw docs location bypasses the registry even when the file happens to exist.
  // Scan the entire runtime module, including lazy functions and aliased fs calls.
  if (validateReads) for (const from of modules) {
    const ast = asts.get(from);
    validateAssetReads(from, ast, policyAssets, files, tree);
    const lookups = new Set(['runtimeDocUrl']);
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || !statement.importClause?.namedBindings ||
          !ts.isNamedImports(statement.importClause.namedBindings)) continue;
      for (const binding of statement.importClause.namedBindings.elements) {
        if ((binding.propertyName || binding.name).text === 'runtimeDocUrl') lookups.add(binding.name.text);
      }
    }
    const visit = node => {
      if (from === REGISTRY && node === registry?.data) return;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && lookups.has(node.expression.text)) {
        const key = staticString(node.arguments[0]);
        if (!registry?.entries.has(key)) throw Error(`UNREGISTERED_RUNTIME_DOC: ${from} -> ${key ?? 'computed registry key'}`);
      }
      const value = staticString(node);
      if (value !== null && docLiteral(value) && !isPropertyKey(node)) {
        const parent = node.parent;
        const imported = ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) ||
          ts.isCallExpression(parent) && (parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
          ts.isIdentifier(parent.expression) && parent.expression.text === 'require') && parent.arguments[0] === node;
        if (!imported && !(legacy && legacyDocRegistered(value, from, ast, registry))) throw Error(`UNREGISTERED_RUNTIME_DOC: ${from} -> ${value}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  if (registry) for (const target of registry.entries.values()) {
    if (!tree.has(target)) throw Error('RUNTIME_FS_READ_MISSING: ' + target);
    files.add(target);
  }
  if (validateReads) validateDocPins(tree, read, registry, files);
  return {files, modules};
}
