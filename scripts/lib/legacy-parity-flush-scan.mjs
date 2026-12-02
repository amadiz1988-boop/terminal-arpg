// G8L-211 G4: static scan for the iOS flush hazard. WebKit reads a canvas used as a drawImage source when the destination flushes, not at
// the call; a canvas that one function both draws from and rewrites (resize, or its own 2D context) is rewritten within the frame it was
// drawn from, because that function runs per frame / per layer. Legacy avoids it by caching one canvas per frame, palette and colour
// (vendor/rbl/Renderer/SpriteRenderer.js:323-350; the comment there names the Safari bug: duplicated heads, grey boxes in character previews).
// Rule, per innermost function: identifier X (or a local alias `A = X`) is the first argument of a `.drawImage(` call, the same function
// rewrites X (assigns `X.width` / `X.height` or calls `X.getContext(`), and either a rewrite comes after the draw in the function, or X is
// not a canvas this function creates (`document.createElement('canvas')`), so the next call - next layer, same frame - rewrites the canvas
// the previous call drew from. A canvas created, written, then drawn from once is fine. Reported as { file, fn, canvas } (no line numbers:
// a list keyed by line would churn on every unrelated edit, COMMON-RULES 10/25 PR369).
// Scope: ops/ro-stack/dashboard **/*.js|mjs except vendor/ (Legacy itself), odin-rbl-bundle/ (built from vendor), *.generated.js, archive/.
// Borrowed from: scripts/lib/charselect-paperdoll-case.mjs:5,13-14 (acorn over dashboard sources, function lookup by node type).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse } from 'acorn';

const repo = resolve(import.meta.dirname, '../..');
export const SCAN_ROOT = 'ops/ro-stack/dashboard';
const SKIP = /(^|\/)(vendor|odin-rbl-bundle|archive|node_modules)\/|\.generated\.js$/;
const FUNCTION = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

export function scanFiles(root = join(repo, SCAN_ROOT)) {
  const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  return walk(root).map(file => relative(repo, file).replaceAll('\\', '/')).filter(rel => /\.m?js$/.test(rel) && !SKIP.test(rel)).sort();
}

const nameOf = (node, hint) => node.id?.name ?? hint ?? 'anonymous';
const identifier = node => (node?.type === 'Identifier' ? node.name : null);

export function scanSource(text) {
  let ast;
  for (const sourceType of ['module', 'script']) {
    try { ast = parse(text, { ecmaVersion: 'latest', sourceType, allowHashBang: true, allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true }); break; }
    catch (error) { if (sourceType === 'script') throw error; }
  }
  const hits = [];
  function visitFunction(fn, name) {
    const scope = { sources: new Map(), rewritten: new Map(), created: new Set(), alias: new Map(), owner: new Map() };
    walk(fn.body, scope, name);
    const root = id => { const seen = new Set(); while (scope.alias.has(id) && !seen.has(id)) { seen.add(id); id = scope.alias.get(id); } return id; };
    const rewrites = new Map();
    for (const [id, at] of scope.rewritten) rewrites.set(root(id), Math.max(rewrites.get(root(id)) ?? -1, at));
    const created = new Set([...scope.created].map(root));
    for (const [source, at] of scope.sources) {
      const canvas = root(source);
      if (rewrites.has(canvas) && (rewrites.get(canvas) > at || !created.has(canvas))) hits.push({ fn: name, canvas });
    }
  }
  function walk(node, scope, name) {
    if (!node || typeof node.type !== 'string') return;
    if (FUNCTION.has(node.type)) { visitFunction(node, nameOf(node, name)); return; }
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
      const method = node.callee.property.name, object = identifier(node.callee.object);
      if (method === 'drawImage' && identifier(node.arguments[0])) scope.sources.set(node.arguments[0].name, Math.min(scope.sources.get(node.arguments[0].name) ?? Infinity, node.start));
      if (method === 'getContext' && object) scope.rewritten.set(object, Math.max(scope.rewritten.get(object) ?? -1, node.start));
      // a command on a context this function took from canvas C (`g = C.getContext('2d')`) rewrites C, a self-draw included
      if (object && scope.owner.has(object)) { const c = scope.owner.get(object); scope.rewritten.set(c, Math.max(scope.rewritten.get(c) ?? -1, node.start)); }
    }
    if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && ['width', 'height'].includes(node.left.property.name) && identifier(node.left.object)) {
      scope.rewritten.set(node.left.object.name, Math.max(scope.rewritten.get(node.left.object.name) ?? -1, node.start));
    }
    const unchain = n => (n?.type === 'ChainExpression' ? n.expression : n);
    const createsCanvas = init => (init = unchain(init))?.type === 'CallExpression' && (init.callee.type === 'MemberExpression'
      ? init.callee.property.name === 'createElement' && init.arguments[0]?.value === 'canvas' : /^(make|create|new)w*Canvas$/i.test(init.callee.name ?? ''));
    const context = init => { init = unchain(init); return init?.type === 'CallExpression' && init.callee.type === 'MemberExpression' && init.callee.property.name === 'getContext' ? identifier(init.callee.object) : null; };
    if (node.type === 'VariableDeclarator' && identifier(node.id) && context(node.init)) scope.owner.set(node.id.name, context(node.init));
    if (node.type === 'VariableDeclarator' && identifier(node.id) && createsCanvas(node.init)) scope.created.add(node.id.name);
    if (node.type === 'AssignmentExpression' && identifier(node.left) && createsCanvas(node.right)) scope.created.add(node.left.name);
    if (node.type === 'AssignmentExpression' && identifier(node.left) && identifier(node.right)) scope.alias.set(node.left.name, node.right.name);
    if (node.type === 'VariableDeclarator' && identifier(node.id) && identifier(node.init)) scope.alias.set(node.id.name, node.init.name);
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' || key === 'loc' || key === 'start' || key === 'end') continue;
      const hint = node.type === 'VariableDeclarator' ? identifier(node.id) : node.type === 'Property' || node.type === 'MethodDefinition' ? identifier(node.key) ?? node.key?.value
        : node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' ? identifier(node.left.property) : name;
      if (Array.isArray(value)) for (const child of value) walk(child, scope, hint ?? name);
      else if (value && typeof value === 'object') walk(value, scope, hint ?? name);
    }
  }
  visitFunction({ body: ast }, '<top>');
  const seen = new Set();
  return hits.filter(h => { const key = `${h.fn}|${h.canvas}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

export function scanDashboard(files = scanFiles()) {
  return files.flatMap(file => scanSource(readFileSync(join(repo, file), 'utf8')).map(hit => ({ file, ...hit })))
    .sort((a, b) => `${a.file}|${a.fn}|${a.canvas}`.localeCompare(`${b.file}|${b.fn}|${b.canvas}`, 'en'));
}
