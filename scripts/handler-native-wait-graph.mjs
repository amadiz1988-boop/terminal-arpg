// G8L-211 P-ASYNC-1 F136 static layer on the TypeScript AST (the repo's typescript devDependency, same as #260 P-GUARD
// scripts/flow-ast.mjs). It follows values, not letters: the checker resolves every name to its declaration (scopes,
// shadowing, `import { x as y }`, `export { x as y }`, `export default`, `import * as ns`, `await import('lit')`), and a
// small value flow on top of it follows aliases (`const w = W`, `let w; w = W`, `c ? W : f`, `a || W`, `(0, W)`,
// `W.bind(x)`), object and class members (`{ go: W }.go`, `o['go']`, getters, spreads, `this.m`), factory results
// (`make()()` / `const r = make(); r()` / `makeOps().run()`) and destructuring (`const { go: f } = o`).
//
// A function WAITS when it is a seed (WAIT_SEEDS, or any function named in WAIT_NAMES) or, transitively, when it calls
// a waiting function (`f()`, `f?.()`, `f.call/apply`, `Reflect.apply(f)`, a tagged template, `new`), hands one to a call
// (`then(W)`, `run(id, prepare)`, an inline callback that waits) or calls an unknown object's member whose name carries
// a wait (WAIT_NAMES, plus every name a waiting value was injected under: `{ waitCommand: W }`, `deps.x = W`).
// Rows (allowlist sites), keyed `file::scope[route]::kind:text` (code text, never line numbers):
//   call:    a call that reaches a waiting function, inside a function reachable from an HTTP request handler
//            (`createServer(fn)`, `.on('request', fn)`); `[/api/...]` is the route the call sits under
//   pass:    a waiting value (function, object or namespace holding one) handed to a call as an argument, anywhere
//   escape:  a waiting value stored where the flow cannot follow it (array element, member assignment, yield...), anywhere
//   dynamic: a call whose target cannot be known statically (`o[k]()`, `eval`, `new Function`, `Reflect.apply`,
//            `import(x)`, a call of an unknown call result) inside handler-reachable code: fails closed
import ts from 'typescript';
import { relative, resolve as resolvePath } from 'node:path';

export const WAIT_NAMES = Object.freeze(['waitForResetCommand', 'awaitLiveRevision', 'waitForCommandResult']);
// The two Native waits everything else wraps; a seed that disappears fails the check (renaming it is not a way out).
export const WAIT_SEEDS = Object.freeze([
  'ops/ro-stack/persistent-agent/stat-command-queue.mjs#waitForCommandResult',
  'ops/ro-stack/persistent-agent/await-live-revision.mjs#awaitLiveRevision',
]);
export const ROUTER_MIN_ROUTES = 3;
export const ROOT_EVENTS = Object.freeze(['request', 'checkContinue', 'checkExpectation', 'connect', 'upgrade']);
// Text a file needs to register a handler at all (`createServer(`, `new Server(`, `.on('request', …)`).
export const ROOT_TEXT = new RegExp(`createServer|\\bServer\\b|\\.(?:on|once|addListener|prependListener)\\(\\s*['"\`](?:${ROOT_EVENTS.join('|')})['"\`]`);
export const COMPILER_OPTIONS = Object.freeze({
  allowJs: true, checkJs: false, noEmit: true, noLib: true, types: [], skipLibCheck: true,
  module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, target: ts.ScriptTarget.Latest,
});

const UNKNOWN = '?';
const EMPTY = new Set();
const norm = (p) => resolvePath(p).replace(/\\/g, '/').toLowerCase();
const sourceCache = new Map(); // abs path -> SourceFile, reused while the text is the same (cheap re-analysis)

// files: [{ path (repo-relative), text }] are the analysis roots and override the disk; their imports come from disk.
export function buildProgram(root, files, oldProgram) {
  const overlay = new Map(files.map((f) => [norm(resolvePath(root, f.path)), f.text]));
  const host = ts.createCompilerHost(COMPILER_OPTIONS, true);
  const diskRead = host.readFile.bind(host);
  const diskExists = host.fileExists.bind(host);
  const diskSource = host.getSourceFile.bind(host);
  host.readFile = (p) => overlay.get(norm(p)) ?? diskRead(p);
  host.fileExists = (p) => overlay.has(norm(p)) || diskExists(p);
  host.getSourceFile = (p, lang, onError) => {
    const key = norm(p);
    const text = overlay.get(key) ?? diskRead(p);
    if (text === undefined) return diskSource(p, lang, onError);
    const cached = sourceCache.get(key);
    if (cached && cached.text === text) return cached;
    const sf = ts.createSourceFile(p, text, lang, true, /\.(?:[cm]?js)$/i.test(p) ? ts.ScriptKind.JS : undefined);
    sourceCache.set(key, sf);
    return sf;
  };
  // Program roots: the files that can register a request handler; the program follows their imports (browser files and
  // tools that no handler imports are not part of it). The other files still override the disk when imported.
  const roots = files.filter((f) => ROOT_TEXT.test(f.text)).map((f) => resolvePath(root, f.path));
  return ts.createProgram(roots, COMPILER_OPTIONS, host, oldProgram);
}

const unwrap = (n) => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)
    || ts.isTypeAssertionExpression(n) || ts.isAwaitExpression(n))) n = n.expression;
  return n;
};
const literal = (n) => { n = unwrap(n); return n && (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) ? n.text : null; };
const nameText = (n) => (n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) ? n.text : null);
const isFn = (n) => ts.isFunctionLike(n) && n.body !== undefined;
const isHolder = (n) => ts.isObjectLiteralExpression(n) || ts.isClassLike(n) || ts.isSourceFile(n);
const isAssignOp = (k) => k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
const squash = (s, cap = 80) => s.replace(/\?\./g, '.').replace(/\s+/g, '').slice(0, cap);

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
  for (const sf of files) (function collect(node) {
    if (ts.isBinaryExpression(node) && isAssignOp(node.operatorToken.kind) && ts.isIdentifier(unwrap(node.left))) {
      const s = symbolOf(unwrap(node.left));
      if (s) { if (!assigns.has(s)) assigns.set(s, []); assigns.get(s).push(node.right); }
    }
    ts.forEachChild(node, collect);
  })(sf);

  // ---- values: function / class / object literal / SourceFile (namespace) nodes, UNKNOWN, `prop:<name>` markers ----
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
    if (ts.isIdentifier(e)) { if (e.text === 'undefined') return EMPTY; const s = symbolOf(e); return s ? symValues(s) : new Set([UNKNOWN]); }
    if (e.kind === ts.SyntaxKind.ThisKeyword) return thisValues(e);
    if (ts.isPropertyAccessExpression(e)) return propValues(valuesOf(e.expression), e.name.text);
    if (ts.isElementAccessExpression(e)) { const k = literal(e.argumentExpression); return k === null ? anyMember(valuesOf(e.expression)) : propValues(valuesOf(e.expression), k); }
    if (ts.isCallExpression(e)) {
      const callee = unwrap(e.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) return moduleValues(e.arguments[0]);
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind') return add(new Set(valuesOf(callee.expression)), [UNKNOWN]);
      const out = new Set();
      for (const t of callTargets(e)) {
        if (typeof t !== 'string' && isFn(t)) add(out, returnValues(t));
        else out.add(UNKNOWN);
      }
      return out;
    }
    if (ts.isNewExpression(e)) { const out = new Set(); for (const t of callTargets(e)) out.add(typeof t !== 'string' && ts.isClassLike(t) ? t : UNKNOWN); return out; }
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
        if (d.initializer) add(out, valuesOf(d.initializer));
        else if (ts.isVariableDeclarationList(d.parent) && (ts.isForOfStatement(d.parent.parent) || ts.isForInStatement(d.parent.parent))) out.add(UNKNOWN);
      } else if (ts.isParameter(d)) { out.add(UNKNOWN); if (d.initializer) add(out, valuesOf(d.initializer)); }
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
    const key = el.propertyName ? nameText(el.propertyName) : nameText(el.name);
    const out = el.initializer ? new Set(valuesOf(el.initializer)) : new Set();
    if (!ts.isObjectBindingPattern(pattern) || key === null) return add(out, [UNKNOWN]);
    const holder = pattern.parent;
    let source;
    if (ts.isVariableDeclaration(holder)) source = holder.initializer ? valuesOf(holder.initializer) : new Set([UNKNOWN]);
    else if (ts.isParameter(holder)) source = add(new Set([UNKNOWN]), holder.initializer ? valuesOf(holder.initializer) : EMPTY);
    else if (ts.isBindingElement(holder)) source = bindingValues(holder);
    else source = new Set([UNKNOWN]);
    return add(out, propValues(source, key));
  }
  const memoProp = new Map(); // value node -> Map(name -> values)
  const memoNames = new Map();
  function propValues(values, name) {
    const out = new Set();
    for (const v of values) {
      if (typeof v === 'string') { out.add(UNKNOWN); out.add(`prop:${name}`); continue; }
      if (!memoProp.has(v)) memoProp.set(v, new Map());
      add(out, memo(memoProp.get(v), name, () => memberValues(v, name)));
    }
    return out;
  }
  function memberValues(v, name) {
    const out = new Set();
    if (ts.isObjectLiteralExpression(v)) {
        let found = false;
        for (const p of v.properties) {
          if (ts.isSpreadAssignment(p)) { const sub = propValues(valuesOf(p.expression), name); if (sub.size) { found = true; add(out, sub); } continue; }
          if (nameText(p.name) !== name) continue;
          found = true;
          if (ts.isPropertyAssignment(p)) add(out, valuesOf(p.initializer));
          else if (ts.isShorthandPropertyAssignment(p)) { const s = checker.getShorthandAssignmentValueSymbol(p); add(out, s ? symValues(s) : [UNKNOWN]); }
          else if (ts.isMethodDeclaration(p)) out.add(p);
          else if (ts.isGetAccessor(p)) add(out, returnValues(p));
        }
        if (!found) out.add(`prop:${name}`); // a member added later (`o.x = W`) is found by its name
      } else if (ts.isClassLike(v)) {
        let found = false;
        for (const m of v.members) {
          if (nameText(m.name) !== name) continue;
          found = true;
          if (ts.isMethodDeclaration(m)) out.add(m);
          else if (ts.isPropertyDeclaration(m)) add(out, m.initializer ? valuesOf(m.initializer) : [UNKNOWN]);
          else if (ts.isGetAccessor(m)) add(out, returnValues(m));
        }
        const base = v.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression;
        if (!found && base) add(out, propValues(valuesOf(base), name));
        else if (!found) out.add(`prop:${name}`);
      } else if (ts.isSourceFile(v)) {
        const mod = checker.getSymbolAtLocation(v) ?? v.symbol;
        const exp = mod ? checker.getExportsOfModule(mod).find((s) => s.escapedName === name) : null;
        if (exp) { let s = exp; if (s.flags & ts.SymbolFlags.Alias) { try { s = checker.getAliasedSymbol(s); } catch { s = null; } } add(out, s ? symValues(s) : [UNKNOWN]); }
      } else { out.add(UNKNOWN); out.add(`prop:${name}`); } // a property of a function
    return out;
  }
  // `o[k]` with k not known: every member of a known object, class or namespace; UNKNOWN for anything else.
  function anyMember(values) {
    const out = new Set();
    for (const v of values) {
      if (typeof v === 'string' || !isHolder(v)) { out.add(UNKNOWN); continue; }
      for (const name of memberNames(v)) for (const x of propValues([v], name)) if (typeof x !== 'string') out.add(x);
      // A member added later (`o[k] = W`) is an escape row of its own; a spread of something unknown is not closed.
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
  function callTargets(call) {
    const callee = calleeOf(call);
    if (isReflectCall(callee)) return add(new Set([UNKNOWN]), valuesOf(call.arguments?.[0]));
    if (ts.isPropertyAccessExpression(callee) && ['call', 'apply'].includes(callee.name.text))
      return add(new Set(valuesOf(callee.expression)), propValues(valuesOf(callee.expression), callee.name.text));
    return valuesOf(callee);
  }
  function isDynamicCall(call, targets) {
    let callee = calleeOf(call);
    if (isReflectCall(callee)) return true;
    if (ts.isPropertyAccessExpression(callee) && ['call', 'apply'].includes(callee.name.text)) callee = unwrap(callee.expression);
    if (ts.isCallExpression(callee) && ts.isPropertyAccessExpression(unwrap(callee.expression)) && unwrap(callee.expression).name.text === 'bind') callee = unwrap(unwrap(callee.expression).expression);
    const args = call.arguments ?? [];
    if (ts.isElementAccessExpression(callee) && literal(callee.argumentExpression) === null && targets.has(UNKNOWN)) return true;
    if (ts.isIdentifier(callee) && ['eval', 'Function'].includes(callee.text) && !symbolOf(callee)?.declarations?.length) return true;
    if ((callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) && literal(args[0]) === null) return true;
    const named = ts.isIdentifier(callee) || ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) || isFn(callee)
      || callee.kind === ts.SyntaxKind.ImportKeyword || callee.kind === ts.SyntaxKind.SuperKeyword;
    return !named && targets.has(UNKNOWN);
  }

  // ---- naming: `file::top>inner[route]` ----
  function nameOf(n) {
    if (ts.isConstructorDeclaration(n)) return 'constructor';
    const own = n.name && nameText(n.name);
    if (own) return own;
    const p = n.parent;
    if (ts.isVariableDeclaration(p) && p.initializer === n) return nameText(p.name);
    if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.initializer === n) return nameText(p.name);
    if (ts.isBinaryExpression(p) && p.right === n && isAssignOp(p.operatorToken.kind)) { const l = unwrap(p.left); return ts.isIdentifier(l) ? l.text : ts.isPropertyAccessExpression(l) ? l.name.text : null; }
    return null;
  }
  function scopeOf(node) {
    const names = [];
    let route = null; let named = false;
    for (let p = node.parent, prev = node; p && !ts.isSourceFile(p); prev = p, p = p.parent) {
      if (!named && !route && ts.isIfStatement(p) && prev !== p.expression) {
        (function find(n) { if (route) return; if (ts.isStringLiteralLike(n) && /^\/api\//.test(n.text)) route = n.text; else ts.forEachChild(n, find); })(p.expression);
      }
      if (isFn(p) || ts.isClassLike(p)) { const n = nameOf(p); if (n) { names.unshift(n); named = true; } }
      if (ts.isSourceFile(p.parent)) {
        const top = ts.isVariableStatement(p) ? nameText(p.declarationList.declarations[0]?.name) : ts.isExportAssignment(p) ? 'default' : null;
        if (top && names[0] !== top) names.unshift(top);
      }
    }
    return `${names.join('>') || '(top)'}${route ? `[${route}]` : ''}`;
  }
  function calleeText(call, sf) {
    const callee = calleeOf(call);
    const reflect = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Reflect';
    let text = squash((reflect && call.arguments?.[0] ? `Reflect.${callee.name.text}(${call.arguments[0].getText(sf)})` : callee.getText(sf)), 200);
    text = text.replace(/\.(?:call|apply)$/, '').replace(/\.bind\(.*\)$/, '');
    return (ts.isNewExpression(call) ? `new ${text}` : text).slice(0, 80);
  }

  // ---- one walk per file: calls, value uses (pass / escape / inline), roots ----
  const ownerEvents = new Map(); // owner (fn node or SourceFile) -> events
  const events = [];
  const children = new Map(); // owner -> nested function owners
  const roots = new Set();
  const rootArgs = new Set();
  const fnsBySeed = new Map();
  const nameSeeds = new Set();
  const push = (ev) => { events.push(ev); if (!ownerEvents.has(ev.owner)) ownerEvents.set(ev.owner, []); ownerEvents.get(ev.owner).push(ev); };
  function usePosition(node) {
    let cur = node;
    for (let p = node.parent; p; cur = p, p = p.parent) {
      if (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p) || ts.isSatisfiesExpression(p) || ts.isTypeAssertionExpression(p) || ts.isAwaitExpression(p)) continue;
      if (ts.isConditionalExpression(p)) { if (p.condition === cur) return { kind: 'test' }; continue; }
      if (ts.isBinaryExpression(p)) {
        const k = p.operatorToken.kind;
        if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(k)) continue;
        if (k === ts.SyntaxKind.CommaToken) { if (p.right === cur) continue; return { kind: 'test' }; }
        if (isAssignOp(k)) {
          if (p.left === cur) return { kind: 'target' };
          const left = unwrap(p.left);
          if (ts.isIdentifier(left)) return { kind: 'bind' };
          return { kind: 'escape', text: `${squash(left.getText(), 60)}=`, prop: ts.isPropertyAccessExpression(left) ? left.name.text : ts.isElementAccessExpression(left) ? literal(left.argumentExpression) : null };
        }
        return { kind: 'test' };
      }
      if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
        if (p.expression === cur) return { kind: 'callee' };
        const i = (p.arguments ?? []).indexOf(cur);
        return i >= 0 ? { kind: 'arg', call: p, index: i } : { kind: 'test' };
      }
      if (ts.isSpreadElement(p)) { if (ts.isCallExpression(p.parent) || ts.isNewExpression(p.parent)) { const i = p.parent.arguments.indexOf(p); return { kind: 'arg', call: p.parent, index: i }; } return { kind: 'escape', text: '[...]' }; }
      if (ts.isTaggedTemplateExpression(p)) return { kind: p.tag === cur ? 'callee' : 'test' };
      if (ts.isPropertyAccessExpression(p)) return { kind: p.expression === cur ? 'receiver' : 'name' };
      if (ts.isElementAccessExpression(p)) return { kind: p.expression === cur ? 'receiver' : 'test' };
      if (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isBindingElement(p) || ts.isExportAssignment(p)) return { kind: p.name === cur ? 'name' : 'bind' };
      if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === cur)) return { kind: 'return' };
      if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadAssignment(p) || ts.isPropertyDeclaration(p)) return { kind: p.name === cur ? 'name' : 'object' };
      if (ts.isArrayLiteralExpression(p)) return { kind: 'escape', text: '[]' };
      if (ts.isYieldExpression(p)) return { kind: 'escape', text: 'yield' };
      if (ts.isExportSpecifier(p) || ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return { kind: 'name' };
      if (ts.isExpressionStatement(p) || ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p) || ts.isForStatement(p) || ts.isSwitchStatement(p) || ts.isCaseClause(p)
        || ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p) || ts.isTypeOfExpression(p) || ts.isVoidExpression(p) || ts.isDeleteExpression(p) || ts.isTemplateSpan(p)
        || ts.isThrowStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isComputedPropertyName(p)) return { kind: 'test' };
      if (isFn(p) || ts.isClassLike(p) || ts.isBlock(p) || ts.isSourceFile(p)) return { kind: 'name' };
      return { kind: 'escape', text: ts.SyntaxKind[p.kind] };
    }
    return { kind: 'name' };
  }
  const isValueNode = (n) => (ts.isIdentifier(n) && !ts.isShorthandPropertyAssignment(n.parent)) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)
    || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isClassExpression(n) || ts.isObjectLiteralExpression(n) || ts.isCallExpression(n) || ts.isNewExpression(n)
    || n.kind === ts.SyntaxKind.ThisKeyword;
  const ROOT_ON = new Set(['on', 'once', 'addListener', 'prependListener']);
  for (const sf of files) {
    const rel = relOf(sf);
    (function walk(node, owner) {
      if (isFn(node)) {
        if (!children.has(owner)) children.set(owner, []);
        children.get(owner).push(node);
        const n = nameOf(node);
        if (n && WAIT_NAMES.includes(n)) nameSeeds.add(node);
        if (ts.isFunctionDeclaration(node) && n) fnsBySeed.set(`${rel}#${n}`, node);
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)) {
        const targets = callTargets(node);
        const text = calleeText(node, sf);
        push({ type: 'call', owner, node, sf, targets, text });
        if (isDynamicCall(node, targets)) push({ type: 'dynamic', owner, node, sf, text });
        const args = ts.isTaggedTemplateExpression(node) ? [] : node.arguments ?? [];
        const handlerArgs = /(?:^|\.)createServer$/.test(text) || /^new .*\bServer$/.test(text) ? args
          : ts.isPropertyAccessExpression(calleeOf(node)) && ROOT_ON.has(calleeOf(node).name.text) && ROOT_EVENTS.includes(literal(args[0])) ? args.slice(1) : [];
        if (handlerArgs.length) {
          let found = false;
          for (const a of handlerArgs) for (const v of valuesOf(a)) if (typeof v !== 'string' && isFn(v)) { roots.add(v); rootArgs.add(unwrap(a)); found = true; }
          if (!found && /createServer$/.test(text) && handlerArgs.some((a) => !ts.isObjectLiteralExpression(unwrap(a))))
            push({ type: 'dynamic', owner, node, sf, text: `${text}(handler)`, always: true });
        }
      }
      if (isValueNode(node) && !(ts.isIdentifier(node) && (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node))) {
        const use = usePosition(node);
        if (use.kind === 'arg') {
          const inline = isFn(unwrap(node));
          push({ type: inline ? 'inline' : 'pass', owner, node, sf, values: valuesOf(node), root: rootArgs.has(unwrap(node)), text: `${calleeText(use.call, sf)}#${use.index}` });
        } else if (use.kind === 'escape') push({ type: 'escape', owner, node, sf, values: valuesOf(node), prop: use.prop ?? null, text: use.text });
      }
      ts.forEachChild(node, (c) => walk(c, isFn(node) ? node : owner));
    })(sf, sf);
  }
  // Server code = the import closure of the files that register a request handler (browser files are not in it).
  const rootFiles = new Set([...roots].map((fn) => fn.getSourceFile()));
  for (const ev of events) if (ev.type === 'dynamic' && ev.always) rootFiles.add(ev.sf);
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

  // ---- fixpoint: which functions wait, which member names carry a wait ----
  const missingSeeds = WAIT_SEEDS.filter((s) => !fnsBySeed.has(s));
  const waiting = new Set([...WAIT_SEEDS.map((s) => fnsBySeed.get(s)).filter(Boolean), ...nameSeeds]);
  const waitingProps = new Set(WAIT_NAMES);
  let cache = new Map();
  function waits(v, seen = null) {
    if (v === UNKNOWN) return false;
    if (typeof v === 'string') return waitingProps.has(v.slice(5));
    if (isFn(v)) return waiting.has(v);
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
      for (const m of ts.isClassLike(v) ? v.members : v.properties) {
        if (ts.isSpreadAssignment(m)) { for (const x of valuesOf(m.expression)) if (typeof x !== 'string') add(names, memberNames(x)); }
        else if (m.name && nameText(m.name)) names.add(nameText(m.name));
      }
      return [...names];
    })];
  }
  const anyWaits = (set) => { for (const v of set) if (waits(v)) return true; return false; };
  // Member names (at any depth) under which a waiting function sits in an object / class / namespace handed on.
  const injectedNames = (set, seen = new Set()) => {
    const names = [];
    for (const v of set) {
      // Only object literals inject names; a class instance or namespace handed on is a pass row and is called through
      // its own resolved members.
      if (typeof v === 'string' || !ts.isObjectLiteralExpression(v) || seen.has(v)) continue;
      seen.add(v);
      for (const name of memberNames(v)) {
        const member = propValues([v], name);
        if ([...member].some((x) => x !== UNKNOWN && (typeof x === 'string' || isFn(x)) && waits(x))) names.push(name);
        names.push(...injectedNames(member, seen));
      }
    }
    return names;
  };
  for (let changed = true; changed;) {
    changed = false;
    cache = new Map();
    for (const [owner, list] of ownerEvents) {
      if (ts.isSourceFile(owner) || waiting.has(owner) || routers.has(owner)) continue;
      if (list.some((ev) => (ev.type === 'call' && anyWaits(ev.targets)) || ((ev.type === 'pass' || ev.type === 'inline') && anyWaits(ev.values)))) { waiting.add(owner); changed = true; cache = new Map(); }
    }
    for (const ev of events) {
      if ((ev.type !== 'pass' && ev.type !== 'escape') || !anyWaits(ev.values)) continue;
      for (const name of [...injectedNames(ev.values), ...(ev.prop ? [ev.prop] : [])]) if (!waitingProps.has(name)) { waitingProps.add(name); changed = true; cache = new Map(); }
    }
  }

  // ---- handler reachability: calls, values handed on, nested functions ----
  const reachable = new Set();
  const queue = [...roots];
  const enqueueValues = (set) => {
    for (const v of set) {
      if (typeof v === 'string') continue;
      if (isFn(v)) queue.push(v);
      else if (ts.isObjectLiteralExpression(v) || ts.isClassLike(v)) for (const name of memberNames(v)) for (const x of propValues([v], name)) if (typeof x !== 'string' && isFn(x)) queue.push(x);
    }
  };
  while (queue.length) {
    const fn = queue.pop();
    if (reachable.has(fn)) continue;
    reachable.add(fn);
    for (const child of children.get(fn) ?? []) queue.push(child);
    for (const ev of ownerEvents.get(fn) ?? []) enqueueValues(ev.type === 'call' ? ev.targets : ev.values ?? EMPTY);
  }

  const sites = [];
  const site = (ev, kind) => sites.push({ site: `${relOf(ev.sf)}::${scopeOf(ev.node)}::${kind}:${ev.text}`, line: ev.sf.getLineAndCharacterOfPosition(ev.node.getStart(ev.sf)).line + 1, kind });
  for (const ev of events) {
    if (ev.type === 'call' && reachable.has(ev.owner) && anyWaits(ev.targets)) site(ev, 'call');
    else if (ev.type === 'dynamic' && (ev.always || reachable.has(ev.owner))) site(ev, 'dynamic');
    else if (ev.type === 'pass' && !ev.root && anyWaits(ev.values)) site(ev, 'pass');
    else if (ev.type === 'escape' && anyWaits(ev.values)) site(ev, 'escape');
  }
  sites.sort((a, b) => a.site.localeCompare(b.site) || a.line - b.line);
  return { sites, missingSeeds, roots: roots.size, reachable: reachable.size, waiting: waiting.size, waitingProps: [...waitingProps].sort() };
}

let lastProgram;
export function analyzeFiles(root, files) {
  const program = buildProgram(root, files, lastProgram);
  lastProgram = program;
  return analyzeProgram(program, root);
}
