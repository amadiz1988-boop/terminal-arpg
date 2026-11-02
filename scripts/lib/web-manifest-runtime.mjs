import ts from 'typescript';
import path from 'node:path';
import {WEB_RUNTIME_SOURCE_CLASSES} from '../../ops/ro-stack/web-runtime-source-policy.mjs';

const REGISTRY = 'ops/ro-stack/gacha-media.mjs';
const ROOT = 'ops/ro-stack/dashboard.mjs';
const codeFile = p => /\.(?:mjs|cjs|js)$/.test(p);
const relative = (from, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
const docLiteral = value => /(?:^|\/)docs(?:\/|$)/.test(value.replaceAll('\\', '/'));
const literal = node => node && ts.isStringLiteralLike(node) ? node.text : null;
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

export function runtimeFiles(paths, read, {validateReads = true} = {}) {
  const tree = new Set(paths), {files, modules, asts} = importGraph(paths, read, {validateReads});
  // Consume exact source registrations and required data assets from the existing
  // versioned executor policy. Do not turn its static path pattern into a sweep.
  const policyAssets = new Set([
    ...WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_SOURCE.paths.filter(p => tree.has(p)),
    ...WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_ASSET.paths,
  ]);
  for (const target of policyAssets) {
    if (!tree.has(target)) {
      if (validateReads) throw Error('RUNTIME_FS_READ_MISSING: ' + target);
      continue;
    }
    files.add(target);
  }
  const registry = asts.has(REGISTRY) ? fsRegistry(asts.get(REGISTRY), validateReads) : null;
  // A raw docs location bypasses the registry even when the file happens to exist.
  // Scan the entire runtime module, including lazy functions and aliased fs calls.
  if (validateReads) for (const from of modules) {
    const ast = asts.get(from);
    const lookups = new Set(['runtimeDocUrl']);
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || !statement.importClause?.namedBindings ||
          !ts.isNamedImports(statement.importClause.namedBindings)) continue;
      for (const binding of statement.importClause.namedBindings.elements) {
        if ((binding.propertyName || binding.name).text === 'runtimeDocUrl') lookups.add(binding.name.text);
      }
    }
    const visit = node => {
      if (from === REGISTRY && node === registry.data) return;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && lookups.has(node.expression.text)) {
        const key = staticString(node.arguments[0]);
        if (!registry?.entries.has(key)) throw Error(`UNREGISTERED_RUNTIME_DOC: ${from} -> ${key ?? 'computed registry key'}`);
      }
      const value = staticString(node);
      if (value !== null && docLiteral(value)) {
        const parent = node.parent;
        const imported = ((ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === node) ||
          ts.isCallExpression(parent) && (parent.expression.kind === ts.SyntaxKind.ImportKeyword ||
          ts.isIdentifier(parent.expression) && parent.expression.text === 'require') && parent.arguments[0] === node;
        if (!imported) throw Error(`UNREGISTERED_RUNTIME_DOC: ${from} -> ${value}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  if (registry) for (const target of registry.entries.values()) {
    if (!tree.has(target)) throw Error('RUNTIME_FS_READ_MISSING: ' + target);
    files.add(target);
  }
  return {files, modules};
}
