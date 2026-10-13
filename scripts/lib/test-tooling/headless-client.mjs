import vm from 'node:vm';
import ts from 'typescript';
import { performance } from 'node:perf_hooks';

const declarationCache = new Map();

function copyFixture(value) {
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Set) return new Set([...value].map(copyFixture));
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, copyFixture(v)]));
  if (Array.isArray(value)) return value.map(copyFixture);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyFixture(item)]));
}

export function clientDeclaration(sourceText, name) {
  let entries = declarationCache.get(sourceText);
  if (!entries) {
    const source = ts.createSourceFile('app.js', sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    entries = new Map();
    for (const statement of source.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name)
        entries.set(statement.name.text, statement.getText(source).replace(/^export\s+/, ''));
      if (ts.isClassDeclaration(statement) && statement.name)
        entries.set(statement.name.text, statement.getText(source).replace(/^export\s+/, ''));
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (declaration.initializer) entries.set(declaration.name.getText(source),
            `const ${declaration.name.getText(source)} = ${declaration.initializer.getText(source)};`);
        }
      }
    }
    if (declarationCache.size >= 4) declarationCache.delete(declarationCache.keys().next().value);
    declarationCache.set(sourceText, entries);
  }
  if (entries.has(name)) return entries.get(name);
  throw new Error(`CLIENT_DECLARATION_MISSING:${name}`);
}

// Execute the checked-out client's real request builder and JSON parser in a DOM-free VM.
// Injected bindings are scenario setup, never an alternative implementation of the function under test.
/** @param {string} sourceText
 * @param {{fetch?: Function, bindings?: Record<string, any>, declarations?: string[]}} options */
export function createHeadlessClient(sourceText, { fetch, bindings = {}, declarations = [] } = {}) {
  const setup = copyFixture(bindings);
  for (const [name, value] of Object.entries(setup.fixedReturns ?? {})) {
    const parts = name.split('.'); let target = setup;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = () => structuredClone(value);
  }
  delete setup.fixedReturns;
  for (const name of setup.noops ?? []) setup[name] = () => {};
  delete setup.noops;
  if (setup.selectors) {
    const selectors = setup.selectors; delete setup.selectors;
    for (const element of Object.values(selectors)) {
      element.dataset ??= {};
      if (element.classes) {
        const classes = new Set(element.classes); delete element.classes;
        element.classList = { add: (...names) => names.forEach(n => classes.add(n)),
          remove: (...names) => names.forEach(n => classes.delete(n)), contains: n => classes.has(n),
          toggle: (n, force = !classes.has(n)) => { if (force) classes.add(n); else classes.delete(n); return force; } };
      }
      if (!element.memoryChildren) continue;
      delete element.memoryChildren; element.children = [];
      element.append = row => { element.children.push(row); element.childElementCount = element.children.length; };
      element.querySelector = () => null;
      element.replaceChildren = () => { element.children = []; element.childElementCount = 0; };
    }
    setup.$ = selector => selectors[selector] ?? null;
  }
  const diagnostics = [];
  const context = vm.createContext({ performance, Headers, URL, URLSearchParams, JSON, Math,
    Number, String, Boolean, Date, Set, Map, structuredClone,
    console: { log() {}, warn() {}, error: (...args) => diagnostics.push(args.map(String).join(' ')) },
    location: { href: 'http://127.0.0.1:8788/' }, webLatencyTrace: { enabled: false },
    parseServerTiming: () => [], ...setup, fetch });
  const names = sourceText.includes('const api =') ? ['api', ...declarations] : declarations;
  for (const name of new Set(names))
    vm.runInContext(clientDeclaration(sourceText, name), context, { timeout: 1000 });
  return {
    context,
    diagnostics,
    request(args) {
      // Argument text comes from the current source AST, not a duplicated request encoder.
      return vm.runInContext(`api(${args.join(',')})`, context, { timeout: 1000 });
    },
    event(callbackSource, event) {
      context.__incomingEvent = event;
      return vm.runInContext(`(${callbackSource})(__incomingEvent)`, context, { timeout: 1000 });
    },
    call(name, ...args) {
      context.__callArguments = args;
      return vm.runInContext(`${name}(...__callArguments)`, context, { timeout: 1000 });
    },
    evaluate(expression) { return vm.runInContext(expression, context, { timeout: 1000 }); },
  };
}

export function sourceResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', ...headers } });
}
