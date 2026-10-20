// G8L-211 P-GUARD static layer on the TypeScript AST (the repo's typescript devDependency; no new package). It reads the
// way code is written, not the letters: optional calls `x?.()`, aliases (`const t = setTimeout`, `{ setInterval: every } =
// window`, `import { setInterval as tick } from 'node:timers'`, `const w = window; w.fetch()`), global-object access
// (`window.fetch`, `globalThis['setTimeout']`, `self?.fetch`), `.call/.apply/.bind`, event names that are not literals
// (resolved through `const`, `for (x of [...])` and `[...].forEach(x => ...)`, otherwise an unknown trigger that has to be
// registered), computed and string code (`window[name]()`, `eval`, `new Function`, `setTimeout('code')`), self-scheduling
// functions (`f().then(f)`) and `while (true) { await ... }` loops. Every name it looks for comes from the registry's
// `rules` (docs/g211/flow-registry.json), the same data the runtime layer (scripts/g211-flow-probe.mjs) fires events from.
// Keys stay "file + code text" (`label::line`, `name(first argument`), never line numbers.
import ts from 'typescript';

export const lineAt = (code, idx, cap = 160) => {
  const start = code.lastIndexOf('\n', idx) + 1;
  const end = code.indexOf('\n', idx);
  return code.slice(start, end < 0 ? undefined : end).trim().replace(/\s+/g, ' ').slice(0, cap);
};
export const normalizePath = (s) => s.replace(/\$\{[^}]*\}/g, ':param').replace(/\?.*$/, '').replace(/&$/, '');
export const parseScript = (text, file = 'x.js') => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

const GLOBAL = '<global>';
const TIMERS = '<timers>';
const LOCATION = '<location>';
const unwrap = (n) => { while (n && (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression?.(n) || ts.isTypeAssertionExpression?.(n) || ts.isSatisfiesExpression?.(n))) n = n.expression; return n; };
const literalText = (n) => { n = unwrap(n); return n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null; };
const memberName = (n) => (ts.isPropertyAccessExpression(n) ? n.name.text : ts.isElementAccessExpression(n) ? literalText(n.argumentExpression) : null);
const isTimersModule = (rules, spec) => rules.timerModules.includes(spec);

// One file: an alias table (name -> what it stands for), then one walk that emits rows.
export function astEntries({ code }, sf, { client, rules, wrappers }) {
  const T = new Set([...rules.networkPrimitives, ...rules.clientTimers, ...rules.serverTimers, ...rules.loaders, ...rules.triggerConstructors, ...rules.dynamicCode]);
  const W = new Set(wrappers);
  const globals = new Set(rules.globalObjects);
  const alias = new Map();
  const found = [];
  const push = (kind, key) => found.push({ kind, multi: true, key });
  const line = (node) => lineAt(code, node.getStart(sf));

  // What an expression stands for: a tracked name, a wrapper, the global object, the timers module, location, or null.
  function ref(node) {
    const n = unwrap(node);
    if (!n) return null;
    if (ts.isIdentifier(n)) {
      if (alias.has(n.text)) return alias.get(n.text);
      if (globals.has(n.text)) return GLOBAL;
      if (n.text === 'location') return LOCATION;
      if (T.has(n.text) || W.has(n.text)) return n.text;
      return null;
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const base = ref(n.expression);
      const name = memberName(n);
      if (name === null) return null;
      if (base === GLOBAL || base === TIMERS) return globals.has(name) ? GLOBAL : name === 'location' ? LOCATION : T.has(name) ? name : null;
      if (ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.Identifier && n.expression.text === 'navigator' && rules.networkPrimitives.includes(name)) return name;
      if (ts.isPropertyAccessExpression(n) && ts.isPropertyAccessExpression(n.expression) && ref(n.expression.expression) === GLOBAL && n.expression.name.text === 'navigator' && rules.networkPrimitives.includes(name)) return name;
      return null;
    }
    if (ts.isCallExpression(n)) {
      const callee = unwrap(n.expression);
      if ((ts.isPropertyAccessExpression(callee)) && callee.name.text === 'bind') return ref(callee.expression);
      if (ts.isIdentifier(callee) && callee.text === 'require' && isTimersModule(rules, literalText(n.arguments[0]) ?? '')) return TIMERS;
      if (callee.kind === ts.SyntaxKind.ImportKeyword && isTimersModule(rules, literalText(n.arguments[0]) ?? '')) return TIMERS;
      return null;
    }
    if (ts.isAwaitExpression(n)) return ref(n.expression);
    if (ts.isConditionalExpression(n)) return ref(n.whenTrue) ?? ref(n.whenFalse);
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.CommaToken].includes(n.operatorToken.kind))
      return n.operatorToken.kind === ts.SyntaxKind.CommaToken ? ref(n.right) : ref(n.right) ?? ref(n.left);
    return null;
  }
  const tracked = (r) => r !== null && r !== LOCATION;

  // ---- aliases: const/let/var, destructuring of window/globalThis/timers, assignments, imports (to a fixpoint) ----
  const decls = [];
  (function collect(node) {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || (ts.isBindingElement(node) && !node.propertyName)) && node.initializer) decls.push([node.name, node.initializer]);
    else if (ts.isBindingElement(node) && node.propertyName && node.initializer && ts.isIdentifier(node.name)) decls.push([node.name, node.initializer]);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) decls.push([node.left, node.right]);
    else if (ts.isImportDeclaration(node) && isTimersModule(rules, literalText(node.moduleSpecifier) ?? '') && node.importClause) {
      const c = node.importClause;
      if (c.name) alias.set(c.name.text, TIMERS);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) alias.set(c.namedBindings.name.text, TIMERS);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) for (const s of c.namedBindings.elements) alias.set(s.name.text, (s.propertyName ?? s.name).text);
    }
    ts.forEachChild(node, collect);
  })(sf);
  for (let pass = 0, changed = true; changed && pass < 6; pass += 1) {
    changed = false;
    const set = (name, value) => { if (tracked(value) && alias.get(name) !== value && !(T.has(name) && value === name)) { alias.set(name, value); changed = true; } };
    for (const [target, init] of decls) {
      if (ts.isIdentifier(target)) set(target.text, ref(init));
      else if (ts.isObjectBindingPattern(target) || ts.isObjectLiteralExpression(target)) {
        const base = ref(init);
        if (base !== GLOBAL && base !== TIMERS) continue;
        for (const el of ts.isObjectBindingPattern(target) ? target.elements : []) {
          const key = el.propertyName ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) ? el.propertyName.text : null) : ts.isIdentifier(el.name) ? el.name.text : null;
          if (key && ts.isIdentifier(el.name)) set(el.name.text, globals.has(key) ? GLOBAL : T.has(key) ? key : null);
        }
      }
    }
  }

  // ---- event names: a literal, a const, a for-of / forEach over a literal array; anything else is unknown (null) ----
  function eventNames(arg) {
    const n = unwrap(arg);
    if (!n) return null;
    const lit = literalText(n);
    if (lit !== null) return [lit];
    if (ts.isConditionalExpression(n)) { const a = eventNames(n.whenTrue); const b = eventNames(n.whenFalse); return a && b ? [...a, ...b] : null; }
    if (!ts.isIdentifier(n)) return null;
    let names = null;
    (function find(node) {
      if (names) return;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === n.text && node.initializer && ts.isVariableDeclarationList(node.parent) && node.parent.flags & ts.NodeFlags.Const) {
        const v = literalText(node.initializer); if (v !== null) names = [v];
      }
      if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer) && node.initializer.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === n.text) && node.pos <= arg.pos && arg.end <= node.end) {
        const arr = unwrap(node.expression); if (ts.isArrayLiteralExpression(arr)) { const v = arr.elements.map(literalText); if (v.every((x) => x !== null)) names = v; }
      }
      if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && node.parameters[0] && ts.isIdentifier(node.parameters[0].name) && node.parameters[0].name.text === n.text && node.pos <= arg.pos && arg.end <= node.end && ts.isCallExpression(node.parent)) {
        const callee = unwrap(node.parent.expression);
        if (ts.isPropertyAccessExpression(callee) && ['forEach', 'map'].includes(callee.name.text) && ts.isArrayLiteralExpression(unwrap(callee.expression))) {
          const v = unwrap(callee.expression).elements.map(literalText); if (v.every((x) => x !== null)) names = v;
        }
      }
      ts.forEachChild(node, find);
    })(sf);
    return names;
  }
  const globalReceiver = (callee) => {
    if (ts.isIdentifier(callee)) return true; // bare addEventListener( is window's
    const base = unwrap(callee.expression);
    if (ref(base) === GLOBAL) return true;
    const text = base.getText(sf).replace(/\?\./g, '.');
    return /^(?:(?:window|globalThis|self)\.)?document(?:\.(?:body|documentElement))?$/.test(text);
  };
  const isLifecycle = (name, global) => rules.lifecycleEvents.includes(name) || (global && rules.globalOnlyEvents.includes(name));

  // ---- the walk ----
  const rowsAt = new Set(); // call nodes that produced a timer/trigger/call row (their arguments are not loop rows again)
  const firstArgText = (call) => (call.arguments[0] ? code.slice(call.arguments[0].getStart(sf), call.arguments[0].end) : '');
  const callOpen = (call) => call.arguments.pos - 1;
  function onCall(node) {
    const isNew = ts.isNewExpression(node);
    let callee = unwrap(node.expression);
    let r = ref(callee);
    let viaCall = false;
    if (r === null && ts.isPropertyAccessExpression(callee) && ['call', 'apply'].includes(callee.name.text)) { r = ref(callee.expression); viaCall = r !== null; }
    const name = ts.isIdentifier(callee) ? callee.text : memberName(callee);
    const anchor = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
    const args = node.arguments ?? [];
    // computed / string code
    if ((ts.isElementAccessExpression(callee) && literalText(callee.argumentExpression) === null && [GLOBAL, TIMERS].includes(ref(callee.expression)))
      || (r !== null && rules.dynamicCode.includes(r))
      || (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Reflect' && ['apply', 'construct'].includes(callee.name.text) && tracked(ref(args[0]) ?? null)))
      push(client ? 'client-call' : 'server-timer', `computed::${line(node)}`);
    if (client) {
      // network primitives and wrappers called directly, through an alias, a global object, `?.(` or `.call/.apply`
      const direct = ts.isIdentifier(callee) || (ts.isBinaryExpression(callee) && callee.operatorToken.kind === ts.SyntaxKind.CommaToken) || ((ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) && (ref(callee.expression) === GLOBAL || ref(callee) !== null)) || viaCall;
      if (!isNew && direct && r !== null && (rules.networkPrimitives.includes(r) || W.has(r) || rules.loaders.includes(r)) && !(rules.triggerConstructors.includes(r))) {
        push('client-call', `${viaCall ? r : name ?? r}(${normalizePath(firstArgText(node).replace(/\s+/g, ' ').trim()).slice(0, 70)}`); rowsAt.add(node);
      }
      if (isNew && r === 'XMLHttpRequest') { push('client-call', 'new XMLHttpRequest'); rowsAt.add(node); }
      if (isNew && direct && r !== null && ['EventSource', 'EventSourceImpl', 'StateEventSource', 'WebSocket'].includes(r)) { push('client-call', `${name}(${normalizePath(firstArgText(node).replace(/\s+/g, ' ').trim()).slice(0, 70)}`); rowsAt.add(node); }
      if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
        if (memberName(callee) === 'reload' && ref(callee.expression) === LOCATION) { push('client-call', `reload::${line(node)}`); rowsAt.add(node); }
      }
      // timers (any receiver keeps the old key: `window.setTimeout`, `this.setTimeout`)
      const timer = r !== null && rules.clientTimers.includes(r) ? r : name && rules.clientTimers.includes(name) && !isNew ? name : null;
      const member = ts.isPropertyAccessExpression(callee) ? `${unwrap(callee.expression).getText(sf).replace(/^(?:window|globalThis|self)\??\./, '')}.${callee.name.text}` : null;
      if (timer && !isNew) {
        const label = rules.timerLabels[timer] ?? (rules.pollBody.test(code.slice(callOpen(node), node.end)) ? 'timeout-poll' : 'timeout');
        push('client-timer', `${label}::${lineAt(code, anchor.getStart(sf))}`); rowsAt.add(node);
        if (literalText(args[0]) !== null || ts.isTemplateExpression(unwrap(args[0]) ?? node)) push('client-call', `computed::${line(node)}`);
      } else if (member && rules.memberTimers.includes(member.replace(/\?\./g, '.'))) { push('client-timer', `${rules.timerLabels[member.replace(/\?\./g, '.')]}::${lineAt(code, anchor.getStart(sf))}`); rowsAt.add(node); }
      // triggers: lifecycle listeners (a name that is not a literal is an unknown trigger) and observers/channels/workers
      if (!isNew && name === 'addEventListener' && args.length) {
        const names = eventNames(args[0]);
        if (names === null || names.some((e) => isLifecycle(e, globalReceiver(callee)))) { push('client-timer', `trigger::${line(node)}`); rowsAt.add(node); }
      }
      if (isNew && r !== null && rules.triggerConstructors.includes(r)) { push('client-timer', `trigger::${line(node)}`); rowsAt.add(node); }
      if (!isNew && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Object' && ['assign', 'defineProperty', 'defineProperties'].includes(callee.name.text) && [GLOBAL].includes(ref(args[0])) || (args[0] && /^(?:(?:window|globalThis|self)\.)?document$/.test(unwrap(args[0]).getText?.(sf) ?? '') && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'Object')) {
        const keys = args.slice(1).flatMap((a) => (ts.isObjectLiteralExpression(unwrap(a)) ? unwrap(a).properties.map((p) => p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null) : [literalText(a)]));
        if (keys.some((k) => k && /^on/.test(k) && isLifecycle(k.slice(2), true))) push('client-timer', `trigger::${line(node)}`);
      }
    } else {
      const timer = r !== null && rules.serverTimers.includes(r) ? r : name && rules.serverTimers.includes(name) && !isNew ? name : null;
      if (timer && !isNew) { push('server-timer', lineAt(code, anchor.getStart(sf))); rowsAt.add(node); }
    }
  }
  const valueLabel = (r) => (rules.loaders.includes(r) ? ['client-timer', 'trigger-ref'] : rules.clientTimers.includes(r) || rules.serverTimers.includes(r) ? [client ? 'client-timer' : 'server-timer', 'alias'] : ['client-call', 'alias']);
  // A reference that is not a call: who receives it can call it later (`window.onfocus = refresh`, `setTimeout(refresh)`).
  function onReference(node) {
    const p = node.parent;
    if (!p) return;
    if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && unwrap(p.expression) === node) return; // the callee
    if (ts.isPropertyAccessExpression(p) && p.name === node) return; // `x.setTimeout`: a property name, not a reference
    if (ts.isPropertyAccessExpression(p) && p.expression === node && !['bind', 'call', 'apply'].includes(p.name.text)) return; // a property of it
    if (ts.isTypeOfExpression(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return;
    if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isGetAccessor(p) || ts.isSetAccessor(p) || ts.isBindingElement(p) || ts.isPropertyAssignment(p)) && p.name === node) return;
    if (ts.isBindingElement(p) && p.propertyName === node) return; // handled with the pattern
    if (ts.isBinaryExpression(p) && p.left === node && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return;
    if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return;
    // an alias or a global member only tested for being there (`if (!Observer) return`, `!window.MutationObserver`,
    // `x === fetch`) is not handed to anyone
    if (((ts.isIdentifier(node) && alias.has(node.text)) || !ts.isIdentifier(node)) && ((ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) || (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)))) return;
    const r = ref(node);
    if (!tracked(r) || r === GLOBAL || r === TIMERS || W.has(r) || rules.dynamicCode.includes(r)) return;
    if (!client && !rules.serverTimers.includes(r)) return;
    const [kind, label] = valueLabel(r);
    push(kind, `${label}::${line(node)}`);
  }
  function onBindingPattern(node) {
    const decl = node.parent;
    if (!ts.isVariableDeclaration(decl) || !decl.initializer) return;
    const base = ref(decl.initializer);
    if (base !== GLOBAL && base !== TIMERS) return;
    for (const el of node.elements) {
      const key = el.propertyName ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) ? el.propertyName.text : null) : ts.isIdentifier(el.name) ? el.name.text : null;
      if (key && T.has(key) && (client || rules.serverTimers.includes(key))) { const [kind, label] = valueLabel(key); push(kind, `${label}::${line(el)}`); }
    }
  }
  function onAssignment(node) {
    if (!client) return;
    const left = unwrap(node.left);
    const name = ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left) ? memberName(left) : ts.isIdentifier(left) ? left.text : null;
    if (name && /^on/.test(name) && isLifecycle(name.slice(2), true) && (!ts.isIdentifier(left) || !alias.has(name))) push('client-timer', `trigger::${line(node)}`);
    else if (ts.isElementAccessExpression(left) && literalText(left.argumentExpression) === null && ref(left.expression) === GLOBAL) push('client-call', `computed::${line(node)}`);
  }
  // A function that schedules itself (`f().then(f)`, `.then(() => f())`, `queueMicrotask(f)`, an async f calling f without
  // await), and a `while (true)` / `for (;;)` loop with an await in it: a loop with no timer in it is still a loop.
  const fnName = (fn) => (fn.name && ts.isIdentifier(fn.name) ? fn.name.text : ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name) ? fn.parent.name.text : null);
  const asyncFn = (fn) => (ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async) !== 0;
  const scheduler = (call) => { const c = unwrap(call.expression); return (ts.isPropertyAccessExpression(c) && ['then', 'catch', 'finally'].includes(c.name.text)) || (ts.isIdentifier(c) && c.text === 'queueMicrotask'); };
  function onFunction(fn) {
    const self = fnName(fn);
    if (!client || !self || !fn.body) return;
    (function visit(node, nested) {
      if (node !== fn && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node))) {
        const viaScheduler = ts.isCallExpression(node.parent) && scheduler(node.parent) && node.parent.arguments.includes(node);
        if (fnName(node) === self) return;
        ts.forEachChild(node, (c) => visit(c, nested === 'scheduled' || viaScheduler ? 'scheduled' : 'plain'));
        return;
      }
      if (ts.isIdentifier(node) && node.text === self && node.parent) {
        const p = node.parent;
        const call = (ts.isCallExpression(p) && unwrap(p.expression) === node) ? p : null;
        const asArg = ts.isCallExpression(p) && p.arguments.includes(node);
        if (asArg && rowsAt.has(p)) return;
        const loop = (asArg && scheduler(p)) || (call && nested === 'scheduled') || (call && asyncFn(fn) && !nested && !ts.isAwaitExpression(p.parent) && !ts.isReturnStatement(p.parent) && !ts.isArrayLiteralExpression(p.parent));
        if (loop && !(call && call.parent && rowsAt.has(call.parent))) push('client-timer', `loop::${line(node)}`);
        return;
      }
      ts.forEachChild(node, (c) => visit(c, nested));
    })(fn.body, null);
  }
  const constantTrue = (e) => !e || e.kind === ts.SyntaxKind.TrueKeyword || (ts.isNumericLiteral(e) && Number(e.text) !== 0) || (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken && ts.isNumericLiteral(e.operand) && Number(e.operand.text) === 0);
  function onLoop(node) {
    if (!client) return;
    const cond = ts.isForStatement(node) ? node.condition : node.expression;
    if (!constantTrue(cond)) return;
    let awaits = false;
    (function find(n) { if (awaits || ts.isFunctionLike(n)) return; if (ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier)) awaits = true; ts.forEachChild(n, find); })(node.statement);
    if (awaits) push('client-timer', `loop::${lineAt(code, node.getStart(sf))}`);
  }
  (function walk(node) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) onCall(node);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) onAssignment(node);
    else if (ts.isObjectBindingPattern(node)) onBindingPattern(node);
    else if (ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isForStatement(node)) onLoop(node);
    if (ts.isIdentifier(node) || ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && ref(node.expression) === GLOBAL)) onReference(node);
    ts.forEachChild(node, walk);
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) onFunction(node);
  })(sf);
  // a server file importing the timers module (any form) is a server-timer row of its own
  if (!client) for (const st of sf.statements) if (ts.isImportDeclaration(st) && isTimersModule(rules, literalText(st.moduleSpecifier) ?? '')) push('server-timer', `import ${literalText(st.moduleSpecifier).replace(/^node:/, '')}`);
  return found;
}

// SSE frames written as text (`event: name\n` in a string or a template): a literal name is a send; `event: ${x}` is a
// dynamic send that has to be registered by its line.
export function sseTextSends({ code }, sf) {
  const names = new Set(); const dynamic = [];
  (function walk(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) for (const m of node.text.matchAll(/(?:^|\n)event: ?([\w-]+)\n/g)) names.add(m[1]);
    if (ts.isTemplateExpression(node)) {
      const parts = [node.head, ...node.templateSpans.map((s) => s.literal)];
      for (const p of parts) for (const m of p.text.matchAll(/(?:^|\n)event: ?([\w-]+)\n/g)) names.add(m[1]);
      parts.slice(0, -1).forEach((p) => { if (/(?:^|\n)event: ?$/.test(p.text)) dynamic.push(lineAt(code, node.getStart(sf))); });
    }
    ts.forEachChild(node, walk);
  })(sf);
  return [...[...names].map((name) => ({ kind: 'sse-event', key: `send:${name}` })), ...dynamic.map((l) => ({ kind: 'sse-event', multi: true, key: `send?::${l}` }))];
}

// A route matched on a computed part of the path (`url.pathname.slice(n) === 'claim'`, `const [, , action] =
// pathname.split('/')`, `switch (rest) { case 'x': }`, `['a', 'b'].includes(rest)`) is a route row of its own: `sub:<literal>`.
const PATH_PART = /\bpathname\s*\??\.\s*(?:slice|split|substring|substr|replace|replaceAll|at|match)\b/;
export function subRouteEntries({ code }, sf, methodNear) {
  const derived = new Set();
  (function collect(node) {
    if (ts.isVariableDeclaration(node) && node.initializer && PATH_PART.test(code.slice(node.initializer.getStart(sf), node.initializer.end))) {
      if (ts.isIdentifier(node.name)) derived.add(node.name.text);
      else for (const el of node.name.elements ?? []) if (el.name && ts.isIdentifier(el.name)) derived.add(el.name.text);
    }
    ts.forEachChild(node, collect);
  })(sf);
  const computed = (n) => {
    n = unwrap(n);
    if (!n) return false;
    if (PATH_PART.test(code.slice(n.getStart(sf), n.end))) return true;
    if (ts.isIdentifier(n)) return derived.has(n.text);
    if (ts.isElementAccessExpression(n) || ts.isPropertyAccessExpression(n)) return computed(n.expression);
    if (ts.isCallExpression(n)) return computed(n.expression) || n.arguments.some(computed);
    return false;
  };
  const out = [];
  const add = (lit, node) => { if (lit !== null && !lit.startsWith('/')) out.push({ kind: 'route', key: `${methodNear(code, node.getStart(sf))} sub:${lit}` }); };
  (function walk(node) {
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      if (computed(node.left)) add(literalText(node.right), node);
      else if (computed(node.right)) add(literalText(node.left), node);
    }
    if (ts.isSwitchStatement(node) && computed(node.expression)) for (const c of node.caseBlock.clauses) if (ts.isCaseClause(c)) add(literalText(c.expression), c);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'includes' && node.arguments.some(computed) && ts.isArrayLiteralExpression(unwrap(node.expression.expression)))
      for (const el of unwrap(node.expression.expression).elements) add(literalText(el), node);
    ts.forEachChild(node, walk);
  })(sf);
  return out;
}

// internal-guard on the AST: the handler of an `/api/internal/...` route is the `if` that tests the path; the guard's
// answer has to decide something (an if/?: condition, `&&`/`||`, a return, or a variable that one of those reads).
export function internalRouteHandlers(sf) {
  const out = [];
  (function walk(node) {
    if (ts.isStringLiteralLike(node) && /^\/api\/internal\//.test(node.text)) {
      let p = node.parent; let condition = null;
      while (p && !ts.isSourceFile(p)) {
        if (ts.isIfStatement(p) && node.pos >= p.expression.pos && node.end <= p.expression.end) { condition = p; break; }
        if (ts.isBlock(p) || ts.isFunctionLike(p)) break;
        p = p.parent;
      }
      out.push({ literal: node, pos: node.getStart(sf), ifStatement: condition });
    }
    ts.forEachChild(node, walk);
  })(sf);
  return out;
}
// `guardKind(call)`: 'predicate' (a loopback*Request helper: its answer must decide) or 'handler' (a safe helper that
// decides inside and returns the response, like queryCounterResponse: its result only has to be used), else null.
export function guardDecides(ifStatement, sf, guardKind) {
  const used = (call) => { let p = call.parent; while (p && (ts.isParenthesizedExpression(p) || ts.isAwaitExpression(p))) p = p.parent; return Boolean(p) && !ts.isExpressionStatement(p) && !ts.isVoidExpression(p); };
  const isGuardCall = (call) => { const k = guardKind(call); return k === 'predicate' || (k === 'handler' && used(call)); };
  const decides = (call) => {
    if (ts.isCallExpression(call) && guardKind(call) === 'handler') return used(call);
    let n = call; let p = n.parent;
    while (p && (ts.isParenthesizedExpression(p) || ts.isAwaitExpression(p) || (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken))) { n = p; p = p.parent; }
    if (!p) return false;
    if ((ts.isIfStatement(p) || ts.isWhileStatement(p)) && p.expression === n) return true;
    if (ts.isConditionalExpression(p) && p.condition === n) return true;
    if (ts.isBinaryExpression(p) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(p.operatorToken.kind)) return true;
    if (ts.isReturnStatement(p)) return true;
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
      const name = p.name.text; let used = false;
      (function find(m) { if (used) return; if (ts.isIdentifier(m) && m.text === name && m !== p.name && decides(m)) used = true; ts.forEachChild(m, find); })(ifStatement);
      return used;
    }
    return false;
  };
  let ok = false;
  (function find(m) { if (ok) return; if (ts.isCallExpression(m) && isGuardCall(m) && decides(m)) ok = true; ts.forEachChild(m, find); })(ifStatement);
  return ok;
}
