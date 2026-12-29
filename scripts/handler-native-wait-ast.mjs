// G8L-211 static AST infrastructure: overlay program construction and stable call-site identities.
import ts from 'typescript';
import { resolve as resolvePath } from 'node:path';

const isTransparentExpression = n => ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n)
  || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n);
export const unwrap = (n) => {
  while (n && (isTransparentExpression(n) || ts.isAwaitExpression(n))) n = n.expression;
  return n;
};
export const literal = (n) => { n = unwrap(n); return n && (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) ? n.text : null; };
export const nameText = (n) => (n && (ts.isIdentifier(n) || ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n)) ? n.text : null);
export const isFn = (n) => ts.isFunctionLike(n) && n.body !== undefined;
export const isHolder = (n) => ts.isObjectLiteralExpression(n) || ts.isClassLike(n) || ts.isSourceFile(n) || ts.isNewExpression(n);
export const isAssignOp = (k) => k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
export const squash = (s, cap = 80) => s.replace(/\?\./g, '.').replace(/\s+/g, '').slice(0, cap);

const norm = (p) => resolvePath(p).replace(/\\/g, '/').toLowerCase();
const sourceCache = new Map(); // abs path -> SourceFile, reused while the text is the same (cheap re-analysis)
// files: [{ path (repo-relative), text }] are the analysis roots and override the disk; their imports come from disk.
export function createOverlayProgram(root, files, oldProgram, ROOT_TEXT, COMPILER_OPTIONS) {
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


export function createIdentityTools(calleeOf) {
  // ---- naming: `file::top>inner[route]` ----
  function nameOf(n) {
    if (ts.isConstructorDeclaration(n)) return 'constructor';
    const own = n.name && nameText(n.name);
    if (own) return own;
    // Bindings belong to the expression outside all transparent wrappers. Await
    // is deliberately not transparent here: it is not a direct function binding.
    let binding = n;
    while (binding.parent && isTransparentExpression(binding.parent) && binding.parent.expression === binding) binding = binding.parent;
    const p = binding.parent;
    if (!p) return null;
    if (ts.isVariableDeclaration(p) && p.initializer === binding) return nameText(p.name);
    if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) && p.initializer === binding)
      return ts.isComputedPropertyName(p.name) ? literal(p.name.expression) : nameText(p.name);
    if (ts.isBinaryExpression(p) && p.right === binding && isAssignOp(p.operatorToken.kind)) {
      const l = unwrap(p.left);
      return ts.isIdentifier(l) ? l.text : ts.isPropertyAccessExpression(l) ? l.name.text
        : ts.isElementAccessExpression(l) ? literal(l.argumentExpression) : null;
    }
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
  // `outer>inner>name` of a named function: the seed key (`file#path`).
  function fnPath(fn) {
    const names = [nameOf(fn)];
    for (let p = fn.parent; p && !ts.isSourceFile(p); p = p.parent) if (isFn(p) || ts.isClassLike(p)) { const n = nameOf(p); if (n) names.unshift(n); }
    return names.join('>');
  }
  // Where a call sits inside its scope (review rv-276-r2 MINOR-2): the branches between it and its named function,
  // outermost first (`if(cond)`, `else(cond)`, `case(x)`, `try`, `catch`, `finally`, `loop`, `?(cond)`, `:(cond)`, `&&`...).
  const BRANCH_TEXT = 24;
  function branchPath(node, sf) {
    const marks = [];
    const cond = (n) => squash(n.getText(sf), BRANCH_TEXT);
    for (let p = node.parent, prev = node; p && !ts.isSourceFile(p); prev = p, p = p.parent) {
      if ((isFn(p) || ts.isClassLike(p)) && nameOf(p)) break;
      if (ts.isIfStatement(p)) { if (prev === p.thenStatement) marks.push(`if(${cond(p.expression)})`); else if (prev === p.elseStatement) marks.push(`else(${cond(p.expression)})`); }
      else if (ts.isCaseClause(p)) marks.push(`case(${cond(p.expression)})`);
      else if (ts.isDefaultClause(p)) marks.push('default');
      else if (ts.isTryStatement(p)) marks.push(prev === p.tryBlock ? 'try' : prev === p.finallyBlock ? 'finally' : 'catch');
      else if ((ts.isForStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && prev === p.statement) marks.push('loop');
      else if (ts.isConditionalExpression(p)) { if (prev === p.whenTrue) marks.push(`?(${cond(p.condition)})`); else if (prev === p.whenFalse) marks.push(`:(${cond(p.condition)})`); }
      else if (ts.isBinaryExpression(p) && prev === p.right && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(p.operatorToken.kind)) marks.push(p.operatorToken.getText(sf));
    }
    return marks.reverse().join('>');
  }
  function calleeText(call, sf) {
    const callee = calleeOf(call);
    const reflect = ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Reflect';
    let text = squash((reflect && call.arguments?.[0] ? `Reflect.${callee.name.text}(${call.arguments[0].getText(sf)})` : callee.getText(sf)), 200);
    text = text.replace(/\.(?:call|apply)$/, '').replace(/\.bind\(.*\)$/, '');
    return (ts.isNewExpression(call) ? `new ${text}` : text).slice(0, 80);
  }

  return { nameOf, scopeOf, fnPath, branchPath, calleeText };
}

// A bound callable keeps its captured expressions as an identity-bearing AST value. Each invocation expands its own
// prefix before mapping parameters; .call/.apply only shift arguments for callable receivers, never for object members.
const NO_BINDINGS = Object.freeze([]), NO_VALUES = new Set(); // shared, never written
export function createInvocationTools({ valuesOf, propValues, isReflectCall }) {
  const isBound = value => typeof value !== 'string' && ts.isCallExpression(value)
    && ts.isPropertyAccessExpression(unwrap(value.expression)) && unwrap(value.expression).name.text === 'bind';
  const callable = value => typeof value === 'string' || isFn(value) || ts.isClassLike(value) || isBound(value);
  const prototypeMethod = (receiver, name) => callable(receiver)
    && ![...propValues([receiver], name)].some(member => typeof member !== 'string');
  const isFunctionMethod = callee => ts.isPropertyAccessExpression(callee) && ['call', 'apply'].includes(callee.name.text)
    && [...valuesOf(callee.expression)].every(receiver => prototypeMethod(receiver, callee.name.text));
  function bindingTargets(call) {
    const callee = unwrap(call.expression);
    return ts.isCallExpression(call) && ts.isPropertyAccessExpression(callee) && callee.name.text === 'bind'
      ? new Set([...valuesOf(callee.expression)].filter(receiver => prototypeMethod(receiver, 'bind'))) : new Set();
  }
  const arrayArgs = expression => expression && ts.isArrayLiteralExpression(unwrap(expression)) ? [...unwrap(expression).elements] : [];
  function invocationEdges(call) {
    const callee = unwrap(ts.isTaggedTemplateExpression(call) ? call.tag : call.expression), args = call.arguments ?? NO_BINDINGS;
    const out = [];
    function expand(values, arguments_, receivers, bindings = NO_BINDINGS, seen = NO_VALUES) {
      for (const target of values) {
        if (!isBound(target)) { out.push({ target, arguments_, receivers, bindings }); continue; }
        if (seen.has(target)) continue;
        expand(bindingTargets(target), [...target.arguments.slice(1), ...arguments_],
          valuesOf(target.arguments[0]), [...bindings, target], new Set(seen).add(target));
      }
    }
    if (isReflectCall(callee)) {
      const construct = callee.name.text === 'construct';
      expand(valuesOf(args[0]), arrayArgs(args[construct ? 1 : 2]), construct ? new Set([call]) : valuesOf(args[1]));
    } else if (ts.isPropertyAccessExpression(callee) && ['call', 'apply'].includes(callee.name.text)) {
      for (const receiver of valuesOf(callee.expression)) {
        // Resolved own methods beat Function.prototype even on a class/function with an explicit call/apply member.
        if (prototypeMethod(receiver, callee.name.text))
          expand([receiver], callee.name.text === 'call' ? args.slice(1) : arrayArgs(args[1]), valuesOf(args[0]));
        else expand(propValues([receiver], callee.name.text), args, new Set([receiver]));
      }
    } else {
      const receivers = ts.isNewExpression(call) ? new Set([call])
        : ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? valuesOf(callee.expression) : NO_VALUES;
      expand(valuesOf(callee), args, receivers);
    }
    return out;
  }
  const bindingInvocations = binding => invocationEdges(ts.factory.createCallExpression(binding, undefined, []));
  return { isBound, bindingTargets, bindingInvocations, invocationEdges, isFunctionMethod };
}

// Value-use classification shares the same AST-only identity rules as call-site positions.
export function createUseTools(constKey) {
  function usePosition(node) {
    let cur = node;
    for (let p = node.parent; p; cur = p, p = p.parent) {
      if (isTransparentExpression(p) || ts.isAwaitExpression(p)) continue;
      if (ts.isConditionalExpression(p)) { if (p.condition === cur) return { kind: 'test' }; continue; }
      if (ts.isBinaryExpression(p)) {
        const k = p.operatorToken.kind;
        if ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(k)) continue;
        if (k === ts.SyntaxKind.CommaToken) { if (p.right === cur) continue; return { kind: 'test' }; }
        if (isAssignOp(k)) {
          if (p.left === cur) return { kind: 'target' };
          const left = unwrap(p.left);
          if (ts.isIdentifier(left)) return { kind: 'bind' };
          return { kind: 'escape', text: `${squash(left.getText(), 60)}=`, prop: ts.isPropertyAccessExpression(left) ? left.name.text : ts.isElementAccessExpression(left) ? constKey(left.argumentExpression) : null };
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
        || ts.isForOfStatement(p) || ts.isForInStatement(p) || ts.isComputedPropertyName(p)) return { kind: 'test' };
      if (ts.isThrowStatement(p)) return { kind: 'escape', text: 'throw' }; // it comes back as a catch binding (DYN)
      if (isFn(p) || ts.isClassLike(p) || ts.isBlock(p) || ts.isSourceFile(p)) return { kind: 'name' };
      return { kind: 'escape', text: ts.SyntaxKind[p.kind] };
    }
    return { kind: 'name' };
  }
  const isValueNode = (n) => (ts.isIdentifier(n) && !ts.isShorthandPropertyAssignment(n.parent)) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)
    || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isClassExpression(n) || ts.isObjectLiteralExpression(n) || ts.isCallExpression(n) || ts.isNewExpression(n)
    || n.kind === ts.SyntaxKind.ThisKeyword;
  return { usePosition, isValueNode };
}

// Context is only refined for concrete class allocations. Unknown/dynamic receivers keep the ordinary opaque layer.
// Parameters of each constructor are projected from that allocation, so a second instance cannot inherit its values.
export function createReceiverTools({ valuesOf, propValues, anyMember, symbolOf, assigns, constKey, invocationEdges, isReflectCall }) {
  const instance = value => value && typeof value !== 'string' && ts.isNewExpression(value);
  function constructorOf(left) {
    if (unwrap(left.expression).kind !== ts.SyntaxKind.ThisKeyword) return null;
    let owner = left.parent;
    while (owner && !(isFn(owner) && !ts.isArrowFunction(owner))) owner = owner.parent;
    return owner && ts.isConstructorDeclaration(owner) ? owner : null;
  }
  function contextValues(expression, receiver, seen = new Set()) {
    expression = unwrap(expression);
    if (!expression || !instance(receiver)) return valuesOf(expression);
    if (expression.kind === ts.SyntaxKind.ThisKeyword) return new Set([receiver]);
    if (seen.has(expression)) return new Set();
    const inner = new Set(seen).add(expression);
    if (ts.isIdentifier(expression)) {
      const symbol = symbolOf(expression), declaration = symbol?.valueDeclaration;
      if (declaration && ts.isParameter(declaration) && ts.isConstructorDeclaration(declaration.parent)) {
        const index = declaration.parent.parameters.indexOf(declaration), out = new Set();
        for (const edge of invocationEdges(receiver)) {
          if (typeof edge.target === 'string' || !ts.isClassLike(edge.target) || !edge.target.members.includes(declaration.parent)) continue;
          const argument = edge.arguments_[index] ?? declaration.initializer;
          for (const value of valuesOf(argument)) out.add(value);
        }
        return out;
      }
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
        const out = new Set(contextValues(declaration.initializer, receiver, inner));
        for (const right of assigns.get(symbol) ?? []) for (const value of contextValues(right, receiver, inner)) out.add(value);
        return out;
      }
    }
    if (ts.isPropertyAccessExpression(expression)) return propValues(contextValues(expression.expression, receiver, inner), expression.name.text);
    if (ts.isElementAccessExpression(expression)) {
      const key = constKey(expression.argumentExpression);
      // Dynamic context projection is not permission to guess every spelling on every instance.
      if (key === null) return anyMember(contextValues(expression.expression, receiver, inner));
      return propValues(contextValues(expression.expression, receiver, inner), key);
    }
    if (ts.isConditionalExpression(expression))
      return new Set([...contextValues(expression.whenTrue, receiver, inner), ...contextValues(expression.whenFalse, receiver, inner)]);
    return valuesOf(expression);
  }
  const contextEdges = (call, receiver) => !instance(receiver) ? invocationEdges(call)
    : createInvocationTools({ valuesOf: expression => contextValues(expression, receiver), propValues, isReflectCall }).invocationEdges(call);
  return { instance, constructorOf, contextValues, contextEdges };
}

// Members of an object literal or class by constant key, in source order. Spreads are kept in every list so evaluation order
// never changes. Keys are syntax only, so one index per holder replaces a scan of all members for every name.
export function createMemberIndex(keyOf, ANY_KEY) {
  const indexes = new Map();
  return (holder, name) => {
    const members = ts.isClassLike(holder) ? holder.members : holder.properties;
    if (!indexes.has(holder)) {
      const spreads = [], byKey = new Map();
      members.forEach((member, at) => {
        if (ts.isSpreadAssignment(member)) { spreads.push(at); return; }
        const key = keyOf(member.name);
        if (key === ANY_KEY || typeof key !== 'string') return;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(at);
      });
      indexes.set(holder, { spreads, byKey });
    }
    const { spreads, byKey } = indexes.get(holder), own = byKey.get(name) ?? [];
    return (spreads.length ? [...spreads, ...own].sort((a, b) => a - b) : own).map(at => members[at]);
  };
}

// Only wrap a resolver after value flow has reached its fixed point. Scope this cache to that one analysis.
// Nearly every call only has the context-free answer, so that one is stored without a map of its own.
export function memoizeContextEdges(resolve) {
  const plain = new Map(), byReceiver = new Map();
  return (call, receiver = null) => {
    if (receiver !== null && !byReceiver.has(call)) byReceiver.set(call, new Map());
    const [answers, key] = receiver === null ? [plain, call] : [byReceiver.get(call), receiver];
    if (!answers.has(key)) answers.set(key, resolve(call, receiver));
    return answers.get(key);
  };
}

// Request reachability and waiting summaries use the same per-allocation receiver as value projection. The ordinary
// function waiting set remains useful for context-free calls; it must not override a concrete instance's this-member.
export function createReceiverWaitTools({ contextValues, contextEdges, instance, ownerEvents, isSeed, routers, waits, introducesCarry,
  anyWaits, parameterCallsWait, terminalWait }) {
  const edgeInfo = new WeakMap();
  function edgeWaits(edge, seen) {
    if (!edgeInfo.has(edge)) {
      let target = edge.target;
      if (typeof target !== 'string' && ts.isClassLike(target)) target = target.members.find(ts.isConstructorDeclaration);
      edgeInfo.set(edge, { target, receivers: [...edge.receivers].filter(instance) });
    }
    const { target, receivers } = edgeInfo.get(edge);
    if (!target) return false;
    const direct = receivers.length ? receivers.some(receiver => functionWaits(target, receiver, seen)) : waits(target);
    return direct || (edge.bindings.length > 0 && parameterCallsWait(target,
      edge.arguments_.map(argument => contextValues(argument, receivers[0] ?? null)), new Set(), new Set()));
  }
  function functionWaits(fn, receiver, seen = new Map()) {
    if (typeof fn === 'string' || !isFn(fn) || isSeed(fn)) return waits(fn);
    if (routers.has(fn) || seen.get(fn)?.has(receiver)) return false;
    const inner = new Map(seen);
    inner.set(fn, new Set(seen.get(fn) ?? []).add(receiver));
    return (ownerEvents.get(fn) ?? []).some(event => event.type === 'call'
      ? !event.plumbing && (terminalWait(event) || contextEdges(event.node, receiver).some(edge => edgeWaits(edge, inner)))
      : (event.type === 'pass' || event.type === 'inline') && (event.callback || event.known)
        && introducesCarry(event.node) && anyWaits(contextValues(event.node, receiver)));
  }
  const eventWaits = (event, receiver = null) => terminalWait(event) || contextEdges(event.node, receiver).some(edge => edgeWaits(edge, new Map()));
  return { eventWaits };
}
