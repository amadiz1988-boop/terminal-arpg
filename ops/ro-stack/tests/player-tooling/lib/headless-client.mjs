import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
let ts;

const declarationCache = new Map();
// W2-B: api() loads command-post.mjs / http-read.mjs with a dynamic import('/x.mjs?v=..'). A vm script has no module loader, so the
// specifier is routed to the real dashboard file (same bytes the browser gets) imported by the host; nothing is re-implemented.
const dashboardRoot = path.resolve(import.meta.dirname, '../../../dashboard');
const dynamicImport = /\bimport\(\s*(['"])(\/[\w.-]+\.mjs)(?:\?[^'"]*)?\1\s*\)/g;
const routeImports = text => text.replace(dynamicImport, (_, quote, specifier) => `__importDashboard(${quote}${specifier}${quote})`);

function copyFixture(value) {
  if (value == null || typeof value !== 'object') return value;
  if (value instanceof Set) return new Set([...value].map(copyFixture));
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, copyFixture(v)]));
  if (Array.isArray(value)) return value.map(copyFixture);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyFixture(item)]));
}

export function clientDeclaration(sourceText, name) {
  ts ??= require('typescript');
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

// Top-level state that loaded code reads and that the real client initialises to a plain literal
// (`let connectionLock = null`, a message constant, ...). The source's own initial value is used, so a
// new module-level guard in api() does not need a hand-copied fixture; names the scenario binds win.
const literalCache = new Map();
function literalGlobalNames(sourceText) {
  ts ??= require('typescript');
  let names = literalCache.get(sourceText);
  if (!names) {
    const source = ts.createSourceFile('app.js', sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    names = new Set();
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        const init = declaration.initializer;
        if (init && (init.kind === ts.SyntaxKind.NullKeyword || init.kind === ts.SyntaxKind.TrueKeyword ||
            init.kind === ts.SyntaxKind.FalseKeyword || ts.isStringLiteralLike(init) || ts.isNumericLiteral(init)))
          names.add(declaration.name.getText(source));
      }
    }
    if (literalCache.size >= 4) literalCache.delete(literalCache.keys().next().value);
    literalCache.set(sourceText, names);
  }
  return names;
}
export function literalGlobalsUsedBy(sourceText, text, skip = new Set()) {
  const literals = literalGlobalNames(sourceText);
  return [...new Set(text.match(/[A-Za-z_$][\w$]*/g))].filter(id => literals.has(id) && !skip.has(id));
}

// Execute the checked-out client's real request builder and JSON parser in a DOM-free VM.
// Injected bindings are scenario setup, never an alternative implementation of the function under test.
/** @param {string} sourceText
 * @param {{fetch?: Function, bindings?: Record<string, any>, declarations?: string[], settleFunctions?: string[]}} options */
export function createHeadlessClient(sourceText, { fetch, bindings = {}, declarations = [], settleFunctions = [] } = {}) {
  const setup = copyFixture(bindings);
  if (setup.window) {
    const events = new EventTarget();
    for (const method of ['addEventListener', 'removeEventListener', 'dispatchEvent'])
      setup.window[method] ??= events[method].bind(events);
  }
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
    Number, String, Boolean, Date, Set, Map, Event, CustomEvent, EventTarget, structuredClone, setTimeout, clearTimeout, AbortController, crypto: globalThis.crypto,
    console: { log() {}, warn() {}, error: (...args) => diagnostics.push(args.map(String).join(' ')) },
    location: { href: 'http://127.0.0.1:8788/' }, webLatencyTrace: { enabled: false },
    parseServerTiming: () => [], ...setup, fetch,
    __importDashboard: specifier => import(pathToFileURL(path.join(dashboardRoot, specifier)).href) });
  let initialising = false;
  const run = (text) => vm.runInContext(routeImports(text), context, initialising ? undefined : { timeout: 1000 });
  const hasApi = sourceText.includes('const api =');
  // inventoryLoading starts true in the source (waiting for Native); a scenario that sends a request is past that.
  if (hasApi && !('inventoryLoading' in context)) context.inventoryLoading = false;
  const lifecycle = sourceText.includes('function captureClassicAccountScope(')
    ? ['classicAuthEpoch', 'classicAuthLifetime', 'captureClassicAccountScope', 'beginClassicAuthIntent'] : [];
  const names = [...lifecycle, ...(hasApi ? ['api', ...declarations] : declarations)];
  const initialised = new Set(names);
  // Module-level state with a plain-literal initial value that the loaded code or a replayed callback reads:
  // taken from the source (as `let`, the client reassigns some of it) unless the scenario binds it.
  const loadLiteralGlobals = (text) => {
    for (const id of literalGlobalsUsedBy(sourceText, text, new Set([...Object.keys(context), ...initialised]))) {
      initialised.add(id);
      const declaration = clientDeclaration(sourceText, id).replace(/^const /, 'let ');
      run(declaration);
    }
  };
  // Parse outside the execution watchdog, just as compilation precedes a normal vm run.
  const texts = new Map([...new Set(names)].map(name => [name, clientDeclaration(sourceText, name)]));
  if (texts.size) literalGlobalNames(sourceText);
  const tracking = sourceText.includes('CommandTracking') && !context.CommandTracking
    ? fs.readFileSync(path.join(dashboardRoot, 'command-tracking.js'), 'utf8') : null;
  const observed = [];
  const initialise = () => {
    // Keep separate scripts: joining declarations changes hoisting, TDZ and global bindings.
    if (tracking) vm.runInContext(tracking, context);
    for (const [name, text] of texts) {
      loadLiteralGlobals(text);
      // AST variable extraction uses const; the account epoch/controller are reassigned by the real auth transition.
      run(lifecycle.includes(name) ? text.replace(/^const /, 'let ') : text);
    }
    // Observe detached scenario work without changing the real entry's return value.
    context.__observeClient = fn => function (...args) {
      const result = Reflect.apply(fn, this, args), work = Promise.resolve(result);
      work.catch(() => {});
      observed.push(work);
      return result;
    };
    for (const name of new Set(settleFunctions)) {
      if (!declarations.includes(name) || !/^[A-Za-z_$][\w$]*$/.test(name) ||
          !/^(?:async )?function\b/.test(clientDeclaration(sourceText, name)))
        throw new Error(`CLIENT_OBSERVER_SCENARIO_REQUIRED:${name}`);
      run(`${name} = __observeClient(${name})`);
    }
  };
  const previous = Object.getOwnPropertyDescriptor(context, '__initialiseClient');
  context.__initialiseClient = initialise;
  try {
    initialising = true;
    vm.runInContext('__initialiseClient()', context, { timeout: 1000 });
  } finally {
    initialising = false;
    if (previous) Object.defineProperty(context, '__initialiseClient', previous);
    else delete context.__initialiseClient;
    delete context.__observeClient;
  }
  return {
    context,
    diagnostics,
    async settle() {
      while (observed.length) await Promise.all(observed.splice(0));
    },
    request(args) {
      // Argument text comes from the current source AST, not a duplicated request encoder.
      loadLiteralGlobals(args.join(','));
      return run(`api(${args.join(',')})`);
    },
    event(callbackSource, event) {
      loadLiteralGlobals(callbackSource);
      context.__incomingEvent = event;
      return run(`(${callbackSource})(__incomingEvent)`);
    },
    call(name, ...args) {
      context.__callArguments = args;
      return run(`${name}(...__callArguments)`);
    },
    evaluate(expression) { return run(expression); },
  };
}

export function sourceResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', ...headers } });
}
