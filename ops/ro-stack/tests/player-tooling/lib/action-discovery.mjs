import ts from 'typescript';
import { parse } from 'parse5';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const normalize = value => value.replaceAll('\\', '/');
const isFunction = node => ts.isFunctionLike(node) || ts.isMethodDeclaration(node);

function owner(node, source) {
  let parent = node.parent;
  while (parent) {
    if (isFunction(parent)) {
      if (parent.name) return parent.name.getText(source);
      if (ts.isVariableDeclaration(parent.parent)) return parent.parent.name.getText(source);
      return `callback@${source.getLineAndCharacterOfPosition(parent.getStart(source)).line + 1}`;
    }
    parent = parent.parent;
  }
  return '<module>';
}

function literalEndpoint(node, source) {
  if (!node) return null;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(span =>
    '${' + span.expression.getText(source) + '}' + span.literal.text).join('');
  return null;
}

// `\`/api/state-stream?...\` + (resume ? ... : '')`: the subscription path is the leftmost literal of a concatenation.
const leftmost = node => node && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ? leftmost(node.left) : node;

export function scanClientSource(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (source.parseDiagnostics.length) throw new Error(`CLIENT_PARSE_FAILED:${file}`);
  const actions = [], dependencies = [], counters = new Map();
  const requestCallee = /^(?:api|(?:globalThis\.|window\.)?fetch|requestJson|request|this\.request)$/;
  const aliases = new Set();
  const findAliases = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
        requestCallee.test(node.initializer.getText(source))) aliases.add(node.name.text);
    ts.forEachChild(node, findAliases);
  };
  findAliases(source);
  const add = (node, kind, detail) => {
    const owned = owner(node, source);
    const base = `${file}:${owned}:${kind}:${detail.endpoint ?? detail.event ?? detail.target ?? 'dynamic'}`;
    const ordinal = counters.get(base) ?? 0; counters.set(base, ordinal + 1);
    actions.push({ id: hash(`${base}:${ordinal}`).slice(0, 20), file, owner: owned, kind,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      sourceHash: hash(node.getText(source)), ...detail });
  };
  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier))
      dependencies.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(source);
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteralLike(node.arguments[0]))
        dependencies.push(node.arguments[0].text);
      if (callee === 'loadDeferredScript' && ts.isStringLiteralLike(node.arguments[0]))
        dependencies.push(node.arguments[0].text);
      // W2-B: reads and command posts go through the http-read.mjs / command-post.mjs wrappers, called as wrapper(fetch, url, options).
      const wrapped = /^(?:readResponseJson|requestResponseJson|requestCommandResponseJson)$/.test(callee) &&
        node.arguments[0]?.getText(source) === 'fetch';
      if (requestCallee.test(callee) || aliases.has(callee) || wrapped ||
          /\.(?:api|requestJson)$/.test(callee)) {
        const endpoint = literalEndpoint(node.arguments[wrapped ? 1 : 0], source);
        // Non-API assets are presentation resources, not player protocol actions.
        if (!endpoint || endpoint.includes('/api/')) {
          const options = node.arguments[wrapped ? 2 : 1];
          let method = options ? 'UNKNOWN' : 'GET';
          if (options && ts.isObjectLiteralExpression(options)) {
            const field = options.properties.find(p => p.name?.getText(source).replaceAll(/["']/g, '') === 'method');
            method = !field ? (options.properties.some(ts.isSpreadAssignment) ? 'UNKNOWN' : 'GET')
              : ts.isPropertyAssignment(field) && ts.isStringLiteralLike(field.initializer)
                ? field.initializer.text.toUpperCase() : 'UNKNOWN';
          }
          add(node, 'request', { endpoint, method, callee,
            argumentSource: node.arguments.map(a => a.getText(source)),
            readOnly: method === 'GET', dynamic: !endpoint || endpoint.includes('${') });
        }
      }
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'addEventListener') {
        const event = literalEndpoint(node.arguments[0], source);
        const target = node.expression.expression.getText(source);
        const callback = node.arguments[1];
        const incoming = /(?:source|stream|socket)/i.test(target) && !/document|window/i.test(target);
        add(node, incoming ? 'incoming' : 'interaction', { event, target,
          callbackSource: callback?.getText(source) ?? null, dynamic: !event });
      }
    }
    // `new EventSource(..)`, or the client's conditional `new (cond && StateEventSource || EventSource)(..)`.
    if (ts.isNewExpression(node) && /(?<![\w$])(?:EventSource|WebSocket)(?![\w$])/.test(node.expression.getText(source)))
      add(node, 'subscription', { endpoint: literalEndpoint(leftmost(node.arguments?.[0]), source),
        argumentSource: node.arguments?.map(a => a.getText(source)) ?? [], transport: node.expression.getText(source) });
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && /^on[a-z]+$/.test(node.left.name.text))
      add(node, node.left.name.text === 'onmessage' ? 'incoming' : 'interaction', {
        event: node.left.name.text.slice(2), target: node.left.expression.getText(source),
        callbackSource: node.right.getText(source) });
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { actions, dependencies, source };
}

export async function discoverPlayerActions(root, entry = 'ops/ro-stack/dashboard/index.html') {
  const base = path.resolve(root), dashboard = path.dirname(path.resolve(base, entry));
  const html = await readFile(path.join(base, entry), 'utf8');
  const pending = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(m => m[1].split('?')[0])
    .filter(p => !/^(?:https?:|\/ro\/)/.test(p)).map(p => path.resolve(dashboard, p.replace(/^\//, '')));
  const files = [{ file: normalize(entry), sha256: hash(html) }], actions = [], missing = [], visited = new Set();
  // Inline client scripts are included. No fixed version, slots or action inventory.
  for (const [index, match] of [...html.matchAll(/<script\b(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)].entries()) {
    // Import maps and other data blocks are not JavaScript, just as in the browser.
    const type = match[1].match(/\stype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)?.slice(1).find(value => value !== undefined)?.toLowerCase();
    if (type && type !== 'module' && !/^(?:(?:application|text)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))$/.test(type.trim())) continue;
    actions.push(...scanClientSource(match[2], `${entry}#inline${index}`).actions);
  }
  let handlerIndex = 0;
  function scanHandlers(node) {
    for (const { name, value } of node.attrs ?? []) {
      if (!/^on[a-z]+$/.test(name)) continue;
      const file = entry + '#handler' + handlerIndex++;
      const scanned = scanClientSource('element.' + name + ' = event => {\n' + value + '\n};', file);
      actions.push(...scanned.actions);
    }
    for (const child of node.childNodes ?? []) scanHandlers(child);
  }
  scanHandlers(parse(html));
  while (pending.length) {
    const absolute = pending.shift();
    if (visited.has(absolute)) continue;
    visited.add(absolute);
    if (!absolute.startsWith(base + path.sep)) { missing.push({ file: absolute, reason: 'OUTSIDE_SOURCE_ROOT' }); continue; }
    const relative = normalize(path.relative(base, absolute));
    let text;
    try { text = await readFile(absolute, 'utf8'); }
    catch { missing.push({ file: relative, reason: 'CLIENT_SOURCE_MISSING' }); continue; }
    const scanned = scanClientSource(text, relative);
    files.push({ file: relative, sha256: hash(text) });
    actions.push(...scanned.actions);
    for (const dependency of scanned.dependencies) {
      if (/^[./]/.test(dependency) && /\.(?:m?js)(?:\?|$)/.test(dependency))
        pending.push(path.resolve(dependency.startsWith('/') ? dashboard : path.dirname(absolute), dependency.replace(/^\//, '').split('?')[0]));
    }
  }
  files.sort((a, b) => a.file.localeCompare(b.file));
  const sourceDigest = hash(JSON.stringify(files));
  return { schema: 'player-protocol-inventory-v1', sourceDigest, files,
    actions: actions.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line), missing };
}

export function coverageReport(inventory, definitions = [], results = []) {
  const valid = definitions.filter(d => d.status === 'READY' && inventory.actions.some(a =>
    a.id === d.actionId && a.sourceHash === d.sourceHash));
  const passed = d => {
    const records = results.filter(r => r.actionId === d.actionId && r.name === d.name);
    return records.length > 0 && records.every(r => r.sourceHash === d.sourceHash &&
      ['SOURCE_PROTOCOL_PASS', 'READONLY_PROTOCOL_PASS'].includes(r.result) && r.assertions?.state > 0);
  };
  const covered = new Map(valid.filter(d => valid.filter(v => v.actionId === d.actionId).every(passed))
    .map(d => [d.actionId, d]));
  const uncovered = inventory.actions.filter(a => !covered.has(a.id));
  const stale = definitions.filter(d => !inventory.actions.some(a => a.id === d.actionId &&
    a.sourceHash === d.sourceHash));
  return { result: uncovered.length || stale.length || inventory.missing.length ? 'UNCOVERED' : 'COVERED',
    total: inventory.actions.length, defined: new Set(valid.map(d => d.actionId)).size,
    covered: inventory.actions.length - uncovered.length,
    uncovered: uncovered.map(({ id, file, line, kind, endpoint, event }) => ({ id, file, line, kind, endpoint, event })),
    stale: stale.map(d => d.actionId), missing: inventory.missing };
}

export function generateDefinitions(inventory) {
  return inventory.actions.map(a => ({ actionId: a.id, sourceHash: a.sourceHash, name: a.endpoint ?? a.event ?? a.id,
    mode: a.kind === 'request' ? 'request' : a.kind === 'incoming' ? 'event' : 'interaction',
    bindings: {}, expectedRequest: null, expectedResponse: null, expectedState: null,
    requires: a.kind === 'request' ? ['server_receive', 'server_response', 'client_parse', 'state_update']
      : ['server_generate', 'transport', 'client_parse', 'state_update'],
    status: 'NEEDS_SCENARIO' }));
}
