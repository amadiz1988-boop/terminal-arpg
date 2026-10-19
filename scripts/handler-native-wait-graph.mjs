// G8L-211 F136 resolvable-only static layer (DECISIONS 65-68), using the repository's TypeScript AST dependency.
// Resolve declarations/imports, aliases, constant keys, finite dispatch tables, members, factories and destructuring.
// Arguments flow to the actual callee's parameters; stores flow to the actual receiver, never to every same-name member.
// Opaque targets (including eval/vm, unknown keys/receivers, thrown values and arbitrary sinks) belong to the handler
// AsyncLocalStorage runtime gate. A known wait value alone is not proof that an unknown sink executes it.
// Seeds are terminal Native-wait primitives. Summaries propagate through resolved calls and executable callbacks.
// Bare callback plumbing keeps the caller's injection/wait row instead of inventing a row at every generic invoker.
// Rows: call = resolved waiting invocation; pass = originating injection into a known helper/callback API;
// escape = reachable known-key store or array transfer. Each row is file::scope[route]::kind:text + at (arguments,
// branch path, equal-call rank), never line numbers. Trusted runtime permits preserve that original identity.
import ts from 'typescript';
import { relative } from 'node:path';
import { createOverlayProgram, createIdentityTools, createInvocationTools, createUseTools, createReceiverTools, createReceiverWaitTools, unwrap, literal, nameText, isFn, isHolder, isAssignOp, squash }
  from './handler-native-wait-ast.mjs';

export const WAIT_NAMES = Object.freeze(['waitForResetCommand', 'awaitLiveRevision', 'waitForCommandResult']);
// The Native waits everything else wraps, and the result-wake wait they are built on (`file#scope>path`); a seed that
// disappears fails the check (renaming it is not a way out).
export const WAIT_SEEDS = Object.freeze([
  'ops/ro-stack/persistent-agent/stat-command-queue.mjs#waitForCommandResult',
  'ops/ro-stack/persistent-agent/await-live-revision.mjs#awaitLiveRevision',
  'ops/ro-stack/persistent-agent/command-wakeup.mjs#createCommandResultWakeReceiver>subscribe>wait',
]);
// `new Promise(executor)` whose executor registers one of these listeners (the relay's pushes, the result wakes) is a
// hand-made wait for Native, like awaitLiveRevision (review rv-276-r2 MINOR-1).
export const LISTEN_NAMES = Object.freeze(['onEvent', 'listen']);
// Modules whose bindings are CODE (vm) or make it (module.createRequire).
export const CODE_MODULES = Object.freeze(['vm', 'node:vm']);
export const REQUIRE_MODULES = Object.freeze(['module', 'node:module']);
export const ROUTER_MIN_ROUTES = 3;
export const ROOT_EVENTS = Object.freeze(['request', 'checkContinue', 'checkExpectation', 'connect', 'upgrade']);
// Text a file needs to register a handler at all (`createServer(`, `new Server(`, `.on('request', …)`).
export const ROOT_TEXT = new RegExp(`createServer|\\bServer\\b|\\.(?:on|once|addListener|prependListener)\\(\\s*['"\`](?:${ROOT_EVENTS.join('|')})['"\`]`);
export const COMPILER_OPTIONS = Object.freeze({
  allowJs: true, checkJs: false, noEmit: true, noLib: true, types: [], skipLibCheck: true,
  module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.Latest,
});
const UNKNOWN = '?';
const DYN = '?dyn';
const CODE = '?code';
const GLOBAL = '?global'; // globalThis / global: its eval and Function are CODE, any other member is UNKNOWN
const MODULE_NS = '?module'; // node:module; its createRequire makes a require (CODE)
const MAKE_REQUIRE = '?createRequire';
const LISTENED = '?listened'; // a promise resolved by a LISTEN_NAMES listener: waits
const ANY_KEY = '[?]'; // a computed key that is not a constant
const CODE_GLOBALS = new Set(['eval', 'Function']);
const GLOBAL_NAMES = new Set(['globalThis', 'global']);
const EMPTY = new Set();
export const buildProgram = (root, files, oldProgram) => createOverlayProgram(root, files, oldProgram, ROOT_TEXT, COMPILER_OPTIONS);

export function analyzeProgram(program, root) {
  const checker = program.getTypeChecker();
  const files = program.getSourceFiles().filter((sf) => !sf.isDeclarationFile && /\.[cm]?js$/i.test(sf.fileName) && !/[\\/]node_modules[\\/]/.test(sf.fileName)
    && !relative(root, sf.fileName).startsWith('..'));
  const relOf = (sf) => relative(root, sf.fileName).replace(/\\/g, '/');

  const symbolOf = (node) => {
    let s = checker.getSymbolAtLocation(node);
    if (s && s.flags & ts.SymbolFlags.Alias) { try { s = checker.getAliasedSymbol(s); } catch { return null; } }
    return s ?? null;
  };
  const assigns = new Map(); // symbol -> right-hand sides of `name = …`
  const calls = [];
  const functions = new Set();
  const stores = [];
  const inputs = new Map(); // exact parameter declaration -> actual argument expressions
  const storedMembers = new Map(); // receiver value -> key -> assigned expressions
  const methodReceivers = new Map(); // exact function -> identity-bearing receivers of its invocations
  const contextStores = new Map(); // allocation -> key -> projected constructor values
  const refs = new Map();
  const refOf = (key) => { if (!refs.has(key)) refs.set(key, `ref:${refs.size}`); return refs.get(key); };
  for (const sf of files) (function collect(node) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) calls.push(node);
    if (isFn(node)) functions.add(node);
    if (ts.isBinaryExpression(node) && isAssignOp(node.operatorToken.kind)) {
      const left = unwrap(node.left);
      if (ts.isIdentifier(left)) {
        const s = symbolOf(left);
        if (s) { if (!assigns.has(s)) assigns.set(s, []); assigns.get(s).push(node.right); }
      } else if (ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) stores.push({ left, right: node.right });
    }
    ts.forEachChild(node, collect);
  })(sf);

  // ---- keys: a constant computed key is its text; anything else is ANY_KEY (null: not a key at all) ----
  function constKey(n, depth = 0) {
    n = unwrap(n);
    if (!n || depth > 8) return null;
    if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) {
      let text = n.head.text;
      for (const span of n.templateSpans) { const part = constKey(span.expression, depth + 1); if (part === null) return null; text += part + span.literal.text; }
      return text;
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = constKey(n.left, depth + 1), right = left === null ? null : constKey(n.right, depth + 1);
      return right === null ? null : left + right;
    }
    if (ts.isIdentifier(n)) {
      const s = symbolOf(n), d = s?.valueDeclaration;
      if (d && ts.isVariableDeclaration(d) && d.initializer && ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) return constKey(d.initializer, depth + 1);
    }
    return null;
  }
  const keyOf = (name) => (name && ts.isComputedPropertyName(name) ? constKey(name.expression) ?? ANY_KEY : nameText(name));
  // `import x from 'vm'`, `import { createRequire } from 'node:module'`, `import * as m from 'module'`: what the binding is.
  function importedValue(id) {
    const raw = checker.getSymbolAtLocation(id);
    if (!raw || !(raw.flags & ts.SymbolFlags.Alias)) return null;
    for (const d of raw.declarations ?? []) {
      const decl = ts.isImportSpecifier(d) ? d.parent.parent.parent : ts.isImportClause(d) ? d.parent : ts.isNamespaceImport(d) ? d.parent.parent : null;
      const from = decl && ts.isImportDeclaration(decl) ? literal(decl.moduleSpecifier) : null;
      if (CODE_MODULES.includes(from)) return CODE;
      if (REQUIRE_MODULES.includes(from)) return ts.isImportSpecifier(d) && (d.propertyName ?? d.name).text === 'createRequire' ? MAKE_REQUIRE : MODULE_NS;
    }
    return null;
  }

  // ---- values: declaration nodes / namespaces and identity-bearing opaque markers ----
  const memoExpr = new Map(); const memoSym = new Map(); const memoRet = new Map();
  const add = (out, set) => { for (const v of set) out.add(v); return out; };
  function memo(map, key, fn) {
    if (map.has(key)) return map.get(key);
    map.set(key, EMPTY); // a cycle contributes nothing new
    const out = fn();
    map.set(key, out);
    return out;
  }
  const valuesOf = (expr) => { expr = unwrap(expr); return expr ? memo(memoExpr, expr, () => computeValues(expr)) : EMPTY; };
  function computeValues(e) {
    if (ts.isFunctionExpression(e) || ts.isArrowFunction(e) || ts.isClassExpression(e) || ts.isObjectLiteralExpression(e)) return new Set([e]);
    if (ts.isIdentifier(e)) {
      if (e.text === 'undefined') return EMPTY;
      const imported = importedValue(e);
      if (imported) return new Set([imported]);
      const s = symbolOf(e), declarations = checker.getSymbolAtLocation(e)?.declarations ?? [];
      // JS member assignments can give the global symbol inferred declarations; only a lexical binding shadows it.
      if (GLOBAL_NAMES.has(e.text) && !declarations.some(d => d.name && nameText(d.name) === e.text)) return new Set([GLOBAL]);
      if (!s?.declarations?.length && CODE_GLOBALS.has(e.text)) return new Set([CODE]);
      return s ? symValues(s) : new Set([UNKNOWN, refOf(e.text)]);
    }
    if (e.kind === ts.SyntaxKind.ThisKeyword) return thisValues(e);
    if (ts.isPropertyAccessExpression(e)) return propValues(valuesOf(e.expression), e.name.text);
    if (ts.isElementAccessExpression(e)) { const k = constKey(e.argumentExpression); return k === null ? anyMember(valuesOf(e.expression)) : propValues(valuesOf(e.expression), k); }
    if (ts.isCallExpression(e)) {
      const permitted = permitCallback(e);
      if (permitted) return returnValues(permitted);
      const callee = unwrap(e.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) return moduleValues(e.arguments[0]);
      if (bindingTargets(e).size) return new Set([e]); // retain captured prefix, not just the unbound function
      const out = new Set();
      for (const { target: t } of invocationEdges(e)) {
        if (typeof t !== 'string' && isFn(t)) add(out, returnValues(t));
        else if (t === CODE || t === MAKE_REQUIRE) out.add(CODE);
        else { out.add(UNKNOWN); out.add(DYN); out.add(refOf(e)); } // preserve alias identity, not a guessed target
      }
      return out;
    }
    if (ts.isNewExpression(e)) {
      const out = new Set();
      for (const t of callTargets(e)) out.add(typeof t !== 'string' && ts.isClassLike(t) ? e : t === CODE ? CODE : UNKNOWN);
      return out;
    }
    if (ts.isConditionalExpression(e)) return add(new Set(valuesOf(e.whenTrue)), valuesOf(e.whenFalse));
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.CommaToken || isAssignOp(k)) return valuesOf(e.right);
      if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(k)) return add(new Set(valuesOf(e.left)), valuesOf(e.right));
      return EMPTY;
    }
    if (ts.isLiteralExpression(e) || ts.isTemplateExpression(e) || ts.isPrefixUnaryExpression(e) || ts.isTypeOfExpression(e) || ts.isArrayLiteralExpression(e)
      || [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(e.kind)) return EMPTY;
    return new Set([UNKNOWN]);
  }
  function moduleValues(spec) {
    if (!spec || literal(spec) === null) return new Set([UNKNOWN]);
    if (CODE_MODULES.includes(literal(spec))) return new Set([CODE]);
    if (REQUIRE_MODULES.includes(literal(spec))) return new Set([MODULE_NS]);
    const s = checker.getSymbolAtLocation(unwrap(spec));
    const decl = s?.valueDeclaration ?? s?.declarations?.[0];
    return decl && ts.isSourceFile(decl) ? new Set([decl]) : new Set([UNKNOWN]);
  }
  const symValues = (sym) => memo(memoSym, sym, () => {
    if (sym.flags & ts.SymbolFlags.Alias) { let target = null; try { target = checker.getAliasedSymbol(sym); } catch { /* unresolved */ } return target && target !== sym ? symValues(target) : new Set([UNKNOWN]); }
    const out = new Set();
    const decls = sym.declarations ?? [];
    if (!decls.length) out.add(UNKNOWN);
    for (const d of decls) {
      if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isClassDeclaration(d) || ts.isSourceFile(d) || ts.isFunctionExpression(d)) out.add(d);
      else if (ts.isGetAccessor(d)) add(out, returnValues(d));
      else if (ts.isVariableDeclaration(d)) {
        // No initializer is not "known empty": a catch binding is DYN, a loop variable or a `let x;` is UNKNOWN (its
        // `x = …` assignments are added below).
        if (d.initializer) add(out, valuesOf(d.initializer));
        else out.add(ts.isCatchClause(d.parent) ? DYN : UNKNOWN);
      } else if (ts.isParameter(d)) {
        out.add(UNKNOWN); out.add(refOf(d));
        if (d.initializer) add(out, valuesOf(d.initializer));
        for (const argument of inputs.get(d) ?? []) add(out, valuesOf(argument));
      }
      else if (ts.isBindingElement(d)) add(out, bindingValues(d));
      else if (ts.isPropertyAssignment(d) || ts.isPropertyDeclaration(d)) { if (d.initializer) add(out, valuesOf(d.initializer)); }
      else if (ts.isShorthandPropertyAssignment(d)) { const v = checker.getShorthandAssignmentValueSymbol(d); add(out, v ? symValues(v) : [UNKNOWN]); }
      else if (ts.isExportAssignment(d)) add(out, valuesOf(d.expression));
      else out.add(UNKNOWN);
    }
    for (const right of assigns.get(sym) ?? []) add(out, valuesOf(right));
    return out;
  });
  function bindingValues(el) {
    const pattern = el.parent;
    const key = el.propertyName ? keyOf(el.propertyName) : nameText(el.name);
    const out = el.initializer ? new Set(valuesOf(el.initializer)) : new Set();
    let holder = pattern.parent;
    while (ts.isBindingElement(holder) || ts.isObjectBindingPattern(holder) || ts.isArrayBindingPattern(holder)) holder = holder.parent;
    if (ts.isVariableDeclaration(holder) && ts.isCatchClause(holder.parent)) return add(out, [DYN]); // `catch ({ f })`
    if (!ts.isObjectBindingPattern(pattern) || key === null) return add(out, [UNKNOWN]);
    holder = pattern.parent;
    let source;
    if (ts.isVariableDeclaration(holder)) source = holder.initializer ? valuesOf(holder.initializer) : new Set([UNKNOWN]);
    else if (ts.isParameter(holder)) {
      source = add(new Set([UNKNOWN, refOf(holder)]), holder.initializer ? valuesOf(holder.initializer) : EMPTY);
      for (const argument of inputs.get(holder) ?? []) add(source, valuesOf(argument));
    } else if (ts.isBindingElement(holder)) source = bindingValues(holder);
    else source = new Set([UNKNOWN]);
    // Rest keeps the original receiver identity. Excluded keys are not invented as new targets.
    if (el.dotDotDotToken) return add(out, source);
    return add(out, key === ANY_KEY ? EMPTY : propValues(source, key));
  }
  const memoProp = new Map(); // value node -> Map(name -> values)
  const memoNames = new Map();
  function propValues(values, name) {
    const out = new Set();
    for (const v of values) {
      add(out, contextStores.get(v)?.get(name) ?? EMPTY);
      for (const expression of storedMembers.get(v)?.get(name) ?? []) add(out, valuesOf(expression));
      if (typeof v === 'string') {
        if (v === CODE || (v === GLOBAL && CODE_GLOBALS.has(name))) { out.add(CODE); continue; }
        if (v === MODULE_NS && name === 'createRequire') { out.add(MAKE_REQUIRE); continue; }
        if (name === 'constructor') out.add(CODE); // unresolved code execution belongs to runtime
        out.add(UNKNOWN);
        if ((v.startsWith('ref:') || v === GLOBAL) && v.split('/').length < 8) out.add(`${v}/${name}`);
        continue;
      }
      if (!memoProp.has(v)) memoProp.set(v, new Map());
      add(out, memo(memoProp.get(v), name, () => memberValues(v, name)));
    }
    return out;
  }
  // An unresolved property declaration is not evidence for every possible spelling.
  const keyMatches = (key, name) => key !== ANY_KEY && key === name;
  function memberValues(v, name) {
    const out = new Set();
    if (ts.isNewExpression(v)) {
      for (const { target } of invocationEdges(v)) if (typeof target !== 'string' && ts.isClassLike(target)) add(out, propValues([target], name));
    } else if (ts.isObjectLiteralExpression(v)) {
        let found = false;
        for (const p of v.properties) {
          if (ts.isSpreadAssignment(p)) { const sub = propValues(valuesOf(p.expression), name); if (sub.size) { found = true; add(out, sub); } continue; }
          const key = keyOf(p.name);
          if (!keyMatches(key, name)) continue;
          if (key === name) found = true;
          if (ts.isPropertyAssignment(p)) add(out, valuesOf(p.initializer));
          else if (ts.isShorthandPropertyAssignment(p)) { const s = checker.getShorthandAssignmentValueSymbol(p); add(out, s ? symValues(s) : [UNKNOWN]); }
          else if (ts.isMethodDeclaration(p)) out.add(p);
          else if (ts.isGetAccessor(p)) add(out, returnValues(p));
        }
        if (!found) out.add(UNKNOWN); // later stores are looked up on this receiver, not on a global property name
      } else if (ts.isClassLike(v)) {
        let found = false;
        for (const m of v.members) {
          const key = keyOf(m.name);
          if (!keyMatches(key, name)) continue;
          if (key === name) found = true;
          if (ts.isMethodDeclaration(m)) out.add(m);
          else if (ts.isPropertyDeclaration(m)) add(out, m.initializer ? valuesOf(m.initializer) : [UNKNOWN]);
          else if (ts.isGetAccessor(m)) add(out, returnValues(m));
        }
        const base = v.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
        if (!found && base) add(out, propValues(valuesOf(base), name));
        else if (!found) out.add(UNKNOWN);
      } else if (ts.isSourceFile(v)) {
        const mod = checker.getSymbolAtLocation(v) ?? v.symbol;
        const exp = mod ? checker.getExportsOfModule(mod).find((s) => s.escapedName === name) : null;
        if (exp) { let s = exp; if (s.flags & ts.SymbolFlags.Alias) { try { s = checker.getAliasedSymbol(s); } catch { s = null; } } add(out, s ? symValues(s) : [UNKNOWN]); }
      } else { out.add(UNKNOWN); if (name === 'constructor') out.add(CODE); }
    return out;
  }
  function anyMember(values) {
    const out = new Set();
    for (const v of values) {
      if (typeof v === 'string' || !isHolder(v)) { out.add(UNKNOWN); out.add(DYN); continue; }
      for (const name of memberNames(v)) add(out, propValues([v], name));
      if (ts.isObjectLiteralExpression(v) && v.properties.some((p) => ts.isSpreadAssignment(p) && [...valuesOf(p.expression)].some((x) => typeof x === 'string'))) out.add(UNKNOWN);
      if (ts.isClassLike(v) && v.heritageClauses?.length) out.add(UNKNOWN);
    }
    return out;
  }
  function thisValues(node) {
    let f = node.parent;
    while (f && !(isFn(f) && !ts.isArrowFunction(f)) && !ts.isClassLike(f) && !ts.isSourceFile(f)) f = f.parent;
    if (!f || ts.isSourceFile(f)) return new Set([UNKNOWN]);
    if (ts.isClassLike(f)) return new Set([f]);
    if (methodReceivers.has(f)) return methodReceivers.get(f);
    const holder = ts.isPropertyAssignment(f.parent) ? f.parent.parent : f.parent;
    if (ts.isClassLike(holder) || ts.isObjectLiteralExpression(holder)) return new Set([holder]);
    return new Set([UNKNOWN]);
  }
  const returnValues = (fn) => memo(memoRet, fn, () => {
    if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return valuesOf(fn.body);
    const out = new Set();
    (function walk(n) {
      if (n !== fn.body && isFn(n)) return;
      if (ts.isReturnStatement(n) && n.expression) add(out, valuesOf(n.expression));
      ts.forEachChild(n, walk);
    })(fn.body);
    return out;
  });
  const isReflectCall = (callee) => ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Reflect'
    && ['apply', 'construct'].includes(callee.name.text) && !symbolOf(callee.expression)?.declarations?.length;
  function calleeOf(call) { return unwrap(ts.isTaggedTemplateExpression(call) ? call.tag : call.expression); }
  const CONTEXT_PATH = 'ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
  function permitCallback(call) {
    if (!ts.isCallExpression(call) || call.arguments.length !== 4) return null;
    const callee = calleeOf(call);
    // Trust the resolved declaration, never an arbitrary helper with the same name or an input site string.
    const declaration = symbolOf(callee)?.valueDeclaration;
    if (!declaration || nameOf(declaration) !== 'withLegacyHandlerNativeWaitPermit'
      || relOf(declaration.getSourceFile()) !== CONTEXT_PATH) return null;
    const callback = unwrap(call.arguments[3]);
    return callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ? callback : null;
  }
  function callTargets(call) {
    const callee = calleeOf(call);
    const values = new Set();
    for (const edge of invocationEdges(call)) { values.add(edge.target); add(values, edge.bindings); }
    if (ts.isNewExpression(call) && ts.isIdentifier(callee) && callee.text === 'Promise' && !symbolOf(callee)?.declarations?.length
      && [...valuesOf(call.arguments?.[0])].some((v) => typeof v !== 'string' && isFn(v) && listens(v))) return add(new Set(values), [LISTENED]);
    return values;
  }
  // The executor (or a function inside it) registers a LISTEN_NAMES listener: `relay.onEvent(...)`, `wake.listen(...)`.
  function listens(fn) {
    let found = false;
    (function walk(n) {
      if (found) return;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(unwrap(n.expression)) && LISTEN_NAMES.includes(unwrap(n.expression).name.text)) { found = true; return; }
      ts.forEachChild(n, walk);
    })(fn.body);
    return found;
  }
  const { nameOf, scopeOf, fnPath, branchPath, calleeText } = createIdentityTools(calleeOf);
  const isSeed = fn => WAIT_SEEDS.includes(`${relOf(fn.getSourceFile())}#${fnPath(fn)}`);

  // Resolve argument edges and receiver stores to a fixed point before recording events. Adding a value-flow edge
  // invalidates memoized answers; the edge sets are finite (AST arguments / stores), so aliases and nested factories
  // can reveal further targets without a global property-name approximation.
  const { isBound, bindingTargets, bindingInvocations, invocationEdges, isFunctionMethod } = createInvocationTools({ valuesOf, propValues, isReflectCall });
  const { instance, constructorOf, contextValues, contextEdges } = createReceiverTools({
    valuesOf, propValues, anyMember, symbolOf, assigns, constKey, invocationEdges, isReflectCall });
  const clearValues = () => { memoExpr.clear(); memoSym.clear(); memoRet.clear(); memoProp.clear(); memoNames.clear(); };
  for (let changed = true; changed;) {
    changed = false;
    for (const call of calls) {
      if (permitCallback(call)) continue;
      for (const edge of invocationEdges(call)) {
        let target = edge.target;
        if (typeof target !== 'string' && ts.isClassLike(target) && ts.isNewExpression(call))
          target = target.members.find(ts.isConstructorDeclaration);
        if (!target || typeof target === 'string' || !isFn(target) || isSeed(target)) continue; // seeds remain terminal
        const arguments_ = edge.arguments_;
        if (!methodReceivers.has(target)) methodReceivers.set(target, new Set());
        for (const receiver of edge.receivers) {
          if (typeof receiver === 'string' && receiver !== GLOBAL && !receiver.startsWith('ref:')) continue;
          if (!methodReceivers.get(target).has(receiver)) { methodReceivers.get(target).add(receiver); changed = true; }
        }
        for (let index = 0; index < target.parameters.length; index++) {
          const parameter = target.parameters[index];
          if (!inputs.has(parameter)) inputs.set(parameter, new Set());
          for (const argument of parameter.dotDotDotToken ? arguments_.slice(index) : arguments_.slice(index, index + 1)) {
            if (inputs.get(parameter).has(argument)) continue;
            inputs.get(parameter).add(argument); changed = true;
          }
        }
      }
    }
    for (const { left, right } of stores) {
      const key = ts.isPropertyAccessExpression(left) ? left.name.text : constKey(left.argumentExpression);
      if (key === null) continue;
      const constructor = constructorOf(left);
      if (constructor) {
        for (const receiver of methodReceivers.get(constructor) ?? []) {
          if (!contextStores.has(receiver)) contextStores.set(receiver, new Map());
          const members = contextStores.get(receiver);
          if (!members.has(key)) members.set(key, new Set());
          for (const value of contextValues(right, receiver))
            if (!members.get(key).has(value)) { members.get(key).add(value); changed = true; }
        }
        continue; // never also store a constructor's merged parameter on every class instance
      }
      for (const receiver of valuesOf(left.expression)) {
        // UNKNOWN is shared uncertainty, not a shared receiver. Only identity-bearing values may receive a store.
        if (typeof receiver === 'string' && receiver !== GLOBAL && !receiver.startsWith('ref:')) continue;
        if (!storedMembers.has(receiver)) storedMembers.set(receiver, new Map());
        const members = storedMembers.get(receiver);
        if (!members.has(key)) members.set(key, new Set());
        if (!members.get(key).has(right)) { members.get(key).add(right); changed = true; }
      }
    }
    if (changed) clearValues();
  }

  // ---- one walk per file: calls, value uses (pass / escape / inline), roots ----
  const ownerEvents = new Map(); // owner (fn node or SourceFile) -> events
  const events = [];
  const children = new Map(); // owner -> nested function owners
  const roots = new Set();
  const rootArgs = new Set();
  const fnsBySeed = new Map();
  const push = (ev) => { events.push(ev); if (!ownerEvents.has(ev.owner)) ownerEvents.set(ev.owner, []); ownerEvents.get(ev.owner).push(ev); };
  const { usePosition, isValueNode } = createUseTools(constKey);
  const ROOT_ON = new Set(['on', 'once', 'addListener', 'prependListener']);
  function callbackArgument(call, index) {
    const callee = calleeOf(call);
    if (ts.isIdentifier(callee) && ['setTimeout', 'setImmediate', 'queueMicrotask'].includes(callee.text)
      && !symbolOf(callee)?.declarations?.length) return index === 0;
    if (!ts.isPropertyAccessExpression(callee) || !['then', 'catch', 'finally'].includes(callee.name.text)) return false;
    // Promise callbacks are executable edges; an unrelated object's similarly named member is not.
    let receiver = unwrap(callee.expression);
    while (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(unwrap(receiver.expression))) receiver = unwrap(unwrap(receiver.expression).expression);
    return ts.isIdentifier(receiver) && receiver.text === 'Promise' && !symbolOf(receiver)?.declarations?.length
      && index < (callee.name.text === 'then' ? 2 : 1);
  }
  function knownCall(call) {
    return [...callTargets(call)].some(target => typeof target !== 'string' && isFn(target) && !isSeed(target));
  }
  function bareParameter(expression) {
    expression = unwrap(expression);
    const seen = new Set();
    while (ts.isIdentifier(expression)) {
      const symbol = symbolOf(expression), declaration = symbol?.valueDeclaration;
      if (!declaration || seen.has(declaration) || assigns.has(symbol)) return false;
      seen.add(declaration);
      if (ts.isParameter(declaration)) return ts.isIdentifier(declaration.name) && !declaration.initializer ? declaration : false;
      if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
      expression = unwrap(declaration.initializer);
    }
    return false;
  }
  function callbackParameter(call) {
    let expression = calleeOf(call);
    if (isFunctionMethod(expression)) expression = unwrap(expression.expression);
    return bareParameter(expression);
  }
  const callbackPlumbing = call => Boolean(callbackParameter(call));
  function forwarded(expr) {
    expr = unwrap(expr);
    if (!ts.isIdentifier(expr)) return false;
    const symbol = symbolOf(expr), declaration = symbol?.valueDeclaration;
    if (assigns.has(symbol) || declaration?.initializer) return false;
    if (declaration && ts.isParameter(declaration)) return true;
    if (declaration && ts.isBindingElement(declaration)) {
      let holder = declaration.parent;
      while (holder && (ts.isBindingElement(holder) || ts.isObjectBindingPattern(holder) || ts.isArrayBindingPattern(holder))) holder = holder.parent;
      return holder && ts.isParameter(holder) && !holder.initializer;
    }
    return false;
  }
  function introducesCarry(expr) {
    expr = unwrap(expr);
    if (forwarded(expr)) return false;
    if (ts.isObjectLiteralExpression(expr)) return expr.properties.some(property => {
      if (ts.isSpreadAssignment(property)) return introducesCarry(property.expression);
      if (keyOf(property.name) === ANY_KEY) return false; // its target member is opaque, even if the stored value is known
      if (ts.isPropertyAssignment(property)) return introducesCarry(property.initializer);
      if (ts.isShorthandPropertyAssignment(property)) return !forwarded(property.name) && anyCarries(valuesOf(property.name));
      return isFn(property) && carries(property);
    });
    return anyCarries(valuesOf(expr));
  }
  function recordValue(node, owner, sf) {
        const use = usePosition(node);
        if (use.kind === 'arg') {
          const inline = isFn(unwrap(node));
          push({ type: inline ? 'inline' : 'pass', owner, node, sf, values: valuesOf(node), call: use.call,
            callback: callbackArgument(use.call, use.index), known: knownCall(use.call),
            root: rootArgs.has(unwrap(node)), text: `${calleeText(use.call, sf)}#${use.index}` });
        } else if (use.kind === 'escape') push({ type: 'escape', owner, node, sf, values: valuesOf(node), prop: use.prop ?? null, text: use.text });
  }
  for (const sf of files) {
    const rel = relOf(sf);
    (function walk(node, owner) {
      const permitted = ts.isCallExpression(node) ? permitCallback(node) : null;
      if (permitted) {
        // The permit grants runtime authority, not a static exemption. Analyze the actual callback body as if the
        // original call were still here, without inserting an extra call/pass edge or changing its owner/branch.
        recordValue(node, owner, sf);
        for (const argument of node.arguments.slice(0, 3)) walk(argument, owner);
        for (const parameter of permitted.parameters) walk(parameter, owner);
        walk(permitted.body, owner);
        return;
      }
      if (isFn(node)) {
        if (!children.has(owner)) children.set(owner, []);
        children.get(owner).push(node);
        const n = nameOf(node);
        if (n) { const key = `${rel}#${fnPath(node)}`; if (!fnsBySeed.has(key)) fnsBySeed.set(key, []); fnsBySeed.get(key).push(node); }
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)) {
        const targets = callTargets(node);
        const text = calleeText(node, sf);
        push({ type: 'call', owner, node, sf, targets, text, plumbing: callbackPlumbing(node) });
        // No dynamic row: only the targets actually resolved above can prove a static Native wait.
        const args = ts.isTaggedTemplateExpression(node) ? [] : node.arguments ?? [];
        const handlerArgs = /(?:^|\.)createServer$/.test(text) || /^new .*\bServer$/.test(text) ? args
          : ts.isPropertyAccessExpression(calleeOf(node)) && ROOT_ON.has(calleeOf(node).name.text) && ROOT_EVENTS.includes(literal(args[0])) ? args.slice(1) : [];
        for (const a of handlerArgs) for (const v of valuesOf(a))
          if (typeof v !== 'string' && isFn(v)) { roots.add(v); rootArgs.add(unwrap(a)); }
      }
      if (isValueNode(node) && !(ts.isIdentifier(node) && (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)))
        recordValue(node, owner, sf);
      ts.forEachChild(node, (c) => walk(c, isFn(node) ? node : owner));
    })(sf, sf);
  }
  // Server code = the import closure of the files that register a request handler (browser files are not in it).
  const rootFiles = new Set([...roots].map((fn) => fn.getSourceFile()));
  const server = new Set();
  const fileSet = new Set(files);
  const pending = [...rootFiles];
  while (pending.length) {
    const sf = pending.pop();
    if (server.has(sf)) continue;
    server.add(sf);
    (function imports(n) {
      const spec = (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) ? n.moduleSpecifier
        : ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require')) ? n.arguments[0] : null;
      if (spec && literal(spec) !== null) for (const v of moduleValues(spec)) if (v !== UNKNOWN && fileSet.has(v)) pending.push(v);
      ts.forEachChild(n, imports);
    })(sf);
  }
  for (const [owner, list] of ownerEvents) if (!server.has(ts.isSourceFile(owner) ? owner : owner.getSourceFile())) ownerEvents.delete(owner);
  const kept = events.filter((ev) => server.has(ev.sf));
  events.length = 0;
  events.push(...kept);
  // A router (a function that branches on at least ROUTER_MIN_ROUTES different `/api/...` paths) is a request entry: the
  // waits under its routes are rows of their own, so calling the router again (loadStateSsePayload replays GET /api/state
  // through it) is not a new wait. A helper that tests one path is not a router.
  const routePaths = new Map(); // function -> /api/ paths its own if-statements test
  for (const sf of server) (function find(n) {
    if (ts.isIfStatement(n)) {
      let f = n.parent;
      while (f && !isFn(f) && !ts.isSourceFile(f)) f = f.parent;
      (function lit(m) {
        if (ts.isStringLiteralLike(m) && /^\/api\//.test(m.text) && f && isFn(f)) { if (!routePaths.has(f)) routePaths.set(f, new Set()); routePaths.get(f).add(m.text); }
        else ts.forEachChild(m, lit);
      })(n.expression);
    }
    ts.forEachChild(n, find);
  })(sf);
  const routers = new Set([...routePaths].filter(([, paths]) => paths.size >= ROUTER_MIN_ROUTES).map(([fn]) => fn));

  // ---- fixpoint: which actual functions wait (never a global set of property spellings) ----
  const missingSeeds = WAIT_SEEDS.filter((s) => !fnsBySeed.has(s));
  const seedFunctions = new Set(WAIT_SEEDS.flatMap((s) => fnsBySeed.get(s) ?? []));
  const waiting = new Set(seedFunctions);
  const waitingProps = new Set(); // retained diagnostic field; name-wide inference is deliberately absent
  let cache = new Map();
  let carryCache = new Map();
  // Bound prefixes only wait when the captured parameter is actually invoked (possibly through known forwarding).
  // This projection is invocation-local: an unused first slot cannot be mistaken for the later callback slot.
  function parameterCallsWait(fn, arguments_, seen, boundSeen) {
    if (typeof fn === 'string' || !isFn(fn) || isSeed(fn) || seen.has(fn)) return false;
    const inner = new Set(seen).add(fn);
    const project = expression => {
      const parameter = bareParameter(expression), index = parameter ? fn.parameters.indexOf(parameter) : -1;
      return index >= 0 ? arguments_[index] ?? EMPTY : valuesOf(expression);
    };
    for (const event of ownerEvents.get(fn) ?? []) {
      if (event.type !== 'call') continue;
      const parameter = callbackParameter(event.node), index = parameter ? fn.parameters.indexOf(parameter) : -1;
      if (index >= 0 && [...(arguments_[index] ?? EMPTY)].some(value => waits(value, boundSeen))) return true;
      for (const edge of invocationEdges(event.node))
        if (parameterCallsWait(edge.target, edge.arguments_.map(project), inner, boundSeen)) return true;
    }
    return false;
  }
  function waits(v, seen = null) {
    if (v === LISTENED) return true;
    if (typeof v === 'string') return false;
    if (isFn(v)) return waiting.has(v);
    if (isBound(v)) {
      if (seen?.has(v)) return false;
      const inner = new Set(seen ?? []).add(v);
      return bindingInvocations(v).some(edge => waits(edge.target, inner)
        || parameterCallsWait(edge.target, edge.arguments_.map(valuesOf), new Set(), inner));
    }
    if (!isHolder(v)) return false;
    if (cache.has(v)) return cache.get(v);
    if (seen?.has(v)) return false;
    const inner = new Set(seen ?? []).add(v);
    const out = memberNames(v).some((name) => [...propValues([v], name)].some((x) => waits(x, inner)));
    if (!seen) cache.set(v, out); // only a complete answer is kept (a cycle cut short is not)
    return out;
  }
  function memberNames(v) {
    if (!isHolder(v)) return [];
    return [...memo(memoNames, v, () => {
      if (ts.isSourceFile(v)) { const mod = checker.getSymbolAtLocation(v) ?? v.symbol; return mod ? checker.getExportsOfModule(mod).map((s) => String(s.escapedName)) : []; }
      const names = new Set();
      if (ts.isNewExpression(v)) {
        for (const { target } of invocationEdges(v)) if (typeof target !== 'string' && ts.isClassLike(target)) add(names, memberNames(target));
      }
      for (const m of ts.isNewExpression(v) ? [] : ts.isClassLike(v) ? v.members : v.properties) {
        if (ts.isSpreadAssignment(m)) { for (const x of valuesOf(m.expression)) if (typeof x !== 'string') add(names, memberNames(x)); }
        else if (m.name && keyOf(m.name) && keyOf(m.name) !== ANY_KEY) names.add(keyOf(m.name));
      }
      for (const name of storedMembers.get(v)?.keys() ?? []) names.add(name);
      for (const name of contextStores.get(v)?.keys() ?? []) names.add(name);
      return [...names];
    })];
  }
  const anyWaits = (set) => { for (const v of set) if (waits(v)) return true; return false; };
  // CARRIES: waits, or returns a carrying value (`() => W`, a factory of a factory), or holds one as a member.
  function carries(v, seen = null) {
    if (waits(v)) return true;
    if (typeof v === 'string' || !(isFn(v) || isHolder(v))) return false;
    if (carryCache.has(v)) return carryCache.get(v);
    if (seen?.has(v)) return false;
    const inner = new Set(seen ?? []).add(v);
    const out = isFn(v) ? [...returnValues(v)].some((x) => carries(x, inner))
      : memberNames(v).some((name) => [...propValues([v], name)].some((x) => carries(x, inner)));
    if (!seen) carryCache.set(v, out);
    return out;
  }
  const anyCarries = (set) => { for (const v of set) if (carries(v)) return true; return false; };
  const { eventWaits } = createReceiverWaitTools({ contextValues, contextEdges, instance, ownerEvents, isSeed, routers,
    waits, introducesCarry, anyWaits, parameterCallsWait, terminalWait: event => event.targets.has(LISTENED) });
  for (let changed = true; changed;) {
    changed = false;
    cache = new Map(); carryCache = new Map();
    const reset = () => { changed = true; cache = new Map(); carryCache = new Map(); };
    for (const [owner, list] of ownerEvents) {
      if (ts.isSourceFile(owner) || waiting.has(owner) || routers.has(owner)) continue;
      if (list.some((ev) => (ev.type === 'call' && !ev.plumbing && eventWaits(ev))
        || ((ev.type === 'pass' || ev.type === 'inline') && (ev.callback || ev.known) && introducesCarry(ev.node) && anyWaits(ev.values)))) { waiting.add(owner); reset(); }
    }
  }

  // ---- handler reachability: calls, values handed on, nested functions ----
  const reachable = new Set();
  const reachableContexts = new Map(); // function -> concrete allocations (null means context-free)
  const queue = [...roots].map(fn => [fn, null]);
  const enqueue = (value, receiver = null) => {
    if (typeof value === 'string') return;
    if (isFn(value)) { if (!seedFunctions.has(value)) queue.push([value, instance(receiver) ? receiver : null]); }
    else if (ts.isClassLike(value)) { const ctor = value.members.find(ts.isConstructorDeclaration); if (ctor) queue.push([ctor, receiver]); }
    else if (isHolder(value)) for (const name of memberNames(value)) for (const member of propValues([value], name))
      if (typeof member !== 'string' && isFn(member) && !seedFunctions.has(member)) queue.push([member, instance(value) ? value : null]);
  };
  while (queue.length) {
    const [fn, receiver] = queue.pop();
    if (!reachableContexts.has(fn)) reachableContexts.set(fn, new Set());
    if (reachableContexts.get(fn).has(receiver)) continue;
    reachableContexts.get(fn).add(receiver); reachable.add(fn);
    for (const child of children.get(fn) ?? []) if (!seedFunctions.has(child)) enqueue(child, ts.isArrowFunction(child) ? receiver : null);
    for (const ev of ownerEvents.get(fn) ?? []) {
      if (ev.type === 'call') for (const edge of contextEdges(ev.node, receiver)) {
        const receivers = [...edge.receivers].filter(instance);
        if (receivers.length) for (const targetReceiver of receivers) enqueue(edge.target, targetReceiver);
        else enqueue(edge.target);
      }
      else if (ev.callback) for (const value of contextValues(ev.node, receiver)) enqueue(value, typeof value !== 'string' && ts.isArrowFunction(value) ? receiver : null);
    }
  }
  const reachableWait = ev => [...(reachableContexts.get(ev.owner) ?? [])].some(receiver => eventWaits(ev, receiver));
  const reachableCarries = ev => [...(reachableContexts.get(ev.owner) ?? [null])].some(receiver => anyCarries(contextValues(ev.node, receiver)));
  // A module-level factory can inject a wait into a returned HTTP handler without itself waiting. Keep the original
  // injection row, but do not manufacture a row for every subsequent forwarding of that same dependencies object.
  const activeFactories = new Set();
  for (const fn of reachable) for (let parent = fn.parent; parent && !ts.isSourceFile(parent); parent = parent.parent)
    if (isFn(parent)) activeFactories.add(parent);
  // Follow returned handler identities back through every resolvable factory layer, not only lexical ancestors.
  for (let changed = true; changed;) {
    changed = false;
    for (const fn of functions) {
      if (!isFn(fn) || activeFactories.has(fn)) continue;
      if ([...returnValues(fn)].some(value => reachable.has(value) || activeFactories.has(value))) {
        activeFactories.add(fn); changed = true;
      }
    }
  }
  const relevantPass = ev => reachable.has(ev.owner) || (ts.isSourceFile(ev.owner)
    && [...callTargets(ev.call)].some(target => activeFactories.has(target)));
  function relevantStore(ev) {
    if (ev.text === '[]' || ev.text === '[...]') return reachable.has(ev.owner);
    if (ev.prop === null || ev.text === 'throw') return false;
    if (reachable.has(ev.owner)) return true;
    // A module-level store counts only when a reachable call reads that receiver/member, not merely because the same
    // function is waiting elsewhere. This is the distinction between globalThis.settle and an unused worker.run.
    const assignment = ev.node.parent;
    if (!ts.isBinaryExpression(assignment)) return false;
    const left = unwrap(assignment.left);
    if (!ts.isPropertyAccessExpression(left) && !ts.isElementAccessExpression(left)) return false;
    const receivers = valuesOf(left.expression);
    return events.some(call => {
      if (call.type !== 'call' || !reachable.has(call.owner)) return false;
      const callee = calleeOf(call.node);
      if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
      const key = ts.isPropertyAccessExpression(callee) ? callee.name.text : constKey(callee.argumentExpression);
      return key === ev.prop && [...valuesOf(callee.expression)].some(receiver => receiver !== UNKNOWN && receivers.has(receiver));
    });
  }

  // A HOLDER (object/receiver) injected into a factory is not a wait just because it HAS a waiting member: the factory has to reach
  // one. `createCommandResultPush({ resultWake: receiver })` is the case: the receiver also offers `subscribe().wait`, but the factory
  // only ever calls `.listen`. Conservative: a function-valued injection keeps its row; so does any bare use of the holder (argument,
  // return, store, spread, computed key, rest), any read of a carrying member, and any target the analysis cannot see into.
  function injectsInertHolder(ev) {
    const argument = unwrap(ev.node);
    if (!argument || !ts.isObjectLiteralExpression(argument)) return false;
    const holders = new Set();
    const addHolder = (value) => {
      if (typeof value === 'string' || isFn(value) || !isHolder(value) || holders.has(value)) return true;
      if (holders.size >= 64) return false;
      holders.add(value);
      return memberNames(value).every((name) => [...propValues([value], name)].every(addHolder));
    };
    for (const property of argument.properties) {
      if (ts.isSpreadAssignment(property)) { if (introducesCarry(property.expression)) return false; continue; }
      if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) { if (isFn(property) && carries(property)) return false; continue; }
      if (keyOf(property.name) === ANY_KEY) { if (introducesCarry(ts.isPropertyAssignment(property) ? property.initializer : property.name)) return false; continue; }
      const values = valuesOf(ts.isPropertyAssignment(property) ? property.initializer : property.name);
      if (!anyCarries(values)) continue;
      if ([...values].some((value) => typeof value === 'string' || isFn(value) || !isHolder(value) || isBound(value))) return false;
      for (const value of values) if (!addHolder(value)) return false;
    }
    if (!holders.size) return false;
    holders.add(argument);
    const targets = [...callTargets(ev.call)];
    if (!targets.length || targets.some((target) => typeof target === 'string' || !isFn(target) || isSeed(target))) return false;
    const reaching = (set) => [...set].filter((value) => holders.has(value));
    const carriesMember = (set, name) => reaching(set).some((holder) => [...propValues([holder], name)].some((member) => carries(member) && !holders.has(member)));
    const patternSource = (pattern) => {
      const owner = pattern.parent;
      if (ts.isVariableDeclaration(owner)) return owner.initializer ? valuesOf(owner.initializer) : EMPTY;
      if (ts.isParameter(owner)) { const out = new Set(); for (const input of inputs.get(owner) ?? []) add(out, valuesOf(input)); return out; }
      if (ts.isBindingElement(owner)) { const key = owner.propertyName ? keyOf(owner.propertyName) : nameText(owner.name); return key === null || key === ANY_KEY ? new Set([UNKNOWN]) : propValues(patternSource(owner.parent), key); }
      return new Set([UNKNOWN]);
    };
    const reachesWaitingMember = (root) => {
      let found = false;
      (function visit(node) {
        if (found) return;
        if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
          const source = patternSource(node.parent);
          if (reaching(source).length) {
            const key = node.propertyName ? keyOf(node.propertyName) : nameText(node.name);
            if (node.dotDotDotToken || key === null || key === ANY_KEY || carriesMember(source, key)) { found = true; return; }
          }
        } else if (ts.isShorthandPropertyAssignment(node)) {
          const symbol = checker.getShorthandAssignmentValueSymbol(node);
          if (!symbol || reaching(symValues(symbol)).length) { found = true; return; }
        } else if (isValueNode(node) && !(ts.isIdentifier(node) && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          && !ts.isCallExpression(node) && !ts.isNewExpression(node) && !isFn(node) && !ts.isClassExpression(node) && !ts.isObjectLiteralExpression(node)) {
          if (reaching(valuesOf(node)).length) {
            const use = usePosition(node);
            if (use.kind === 'receiver') {
              let current = node, parent = node.parent;
              while (ts.isParenthesizedExpression(parent) || ts.isNonNullExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)) { current = parent; parent = parent.parent; }
              const key = ts.isPropertyAccessExpression(parent) ? parent.name.text : ts.isElementAccessExpression(parent) ? constKey(parent.argumentExpression) : null;
              if (parent.expression !== current || key === null || carriesMember(valuesOf(node), key)) { found = true; return; }
            } else if (use.kind === 'bind' && ts.isVariableDeclaration(node.parent) && ts.isObjectBindingPattern(node.parent.name)) {
              // `const { listen } = receiver`: each element is judged where it is visited (BindingElement above).
            } else if (use.kind !== 'name' && use.kind !== 'test') { found = true; return; }
          }
        }
        ts.forEachChild(node, visit);
      })(root);
      return found;
    };
    return targets.every((target) => !reachesWaitingMember(target));
  }

  const sites = [];
  const site = (ev, kind) => {
    const args = kind === 'call' && !ts.isTaggedTemplateExpression(ev.node) ? `(${squash((ev.node.arguments ?? []).map((a) => a.getText(ev.sf)).join(','), 60)})` : '';
    const path = branchPath(ev.node, ev.sf);
    sites.push({ site: `${relOf(ev.sf)}::${scopeOf(ev.node)}::${kind}:${ev.text}`, at: `${args}${path ? ` @${path}` : ''}`,
      line: ev.sf.getLineAndCharacterOfPosition(ev.node.getStart(ev.sf)).line + 1, kind, pos: ev.node.getStart(ev.sf) });
  };
  for (const ev of events) {
    if (ev.type === 'call' && !ev.plumbing && reachable.has(ev.owner) && reachableWait(ev)) site(ev, 'call');
    else if (ev.type === 'pass' && !ev.root && relevantPass(ev)
      && ((ev.callback && anyWaits(ev.values)) || (ev.known && introducesCarry(ev.node) && !injectsInertHolder(ev))) && reachableCarries(ev)) site(ev, 'pass');
    // An inline thunk that is actually passed to a resolved helper remains an injection, not opaque execution.
    else if (ev.type === 'inline' && ev.known && relevantPass(ev) && !anyWaits(ev.values) && introducesCarry(ev.node) && reachableCarries(ev)) site(ev, 'pass');
    else if (ev.type === 'escape' && relevantStore(ev) && reachableCarries(ev)) site(ev, 'escape');
  }
  sites.sort((a, b) => a.site.localeCompare(b.site) || a.at.localeCompare(b.at) || a.line - b.line);
  // Equal site and position text (the same call written twice in one branch) are told apart by their rank in the file.
  const rank = new Map();
  for (const s of [...sites].sort((a, b) => a.pos - b.pos)) {
    const key = `${s.site}|${s.at}`, n = rank.get(key) ?? 0;
    rank.set(key, n + 1);
    if (n) s.at += ` #${n}`;
  }
  for (const s of sites) delete s.pos;
  return { sites, missingSeeds, roots: roots.size, reachable: reachable.size, waiting: waiting.size, waitingProps: [...waitingProps].sort() };
}
let lastProgram;
export function analyzeFiles(root, files) {
  const program = buildProgram(root, files, lastProgram);
  lastProgram = program;
  return analyzeProgram(program, root);
}
