// Test-only source discovery. Never imports the publication policy or its generator.
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import ts from 'typescript';
import {parse, parseFragment} from 'parse5';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

const origin = 'https://dashboard.test';
const resource = /\.(?:m?js|css|html|json|png|webp|jpe?g|gif|svg|avif|mp4|mp3|wav|ogg|webm|woff2?|ttf|ico)(?:[?#].*)?$/i;
export const isResource = value => typeof value === 'string' && !/\s|[<>"'`{}]/.test(value) && resource.test(value);

export function referenceCollector() {
  const dashboard = new Map(), publicRoot = new Map(), endpoints = new Map();
  function add(value, from, base = '/') {
    if (typeof value !== 'string' || !value.trim() || value.startsWith('#')) return;
    const url = new URL(value, new URL(base, origin));
    if (url.origin !== origin) return; // Includes data/blob and third-party URLs.
    const pathname = decodeURIComponent(url.pathname);
    // /ro is served from publicRoot, not dashboard's publication Map. API media
    // has its own authenticated handler; neither belongs to this static oracle.
    const bucket = pathname.startsWith('/ro/') ? publicRoot
      : /^\/(?:api|sin-assets)(?:\/|$)/.test(pathname) ? endpoints : dashboard;
    if (!bucket.has(pathname)) bucket.set(pathname, new Set());
    bucket.get(pathname).add(from);
  }
  function catalog(value, from, base = '/') {
    if (isResource(value) && /^(?:\/|https?:\/\/)/.test(value)) add(value, from, base);
    else if (value && typeof value === 'object')
      for (const child of Object.values(value)) catalog(child, from, base);
  }
  return {dashboard, publicRoot, endpoints, add, catalog};
}

function cssValues(text, from, add, base = from) {
  valueParser(text).walk(node => {
    if (node.type === 'function' && node.value.toLowerCase() === 'url') {
      if (!node.unclosed && !node.nodes.some(child => child.unclosed))
        add(valueParser.stringify(node.nodes).replace(/^(['"])(.*)\1$/, '$2'), from, base);
      return false;
    }
    if (node.type === 'string' && !node.unclosed && isResource(node.value)) add(node.value, from, base);
  });
}
export function cssReferences(css, from, add, base = from) {
  const tree = postcss.parse(css, {from});
  tree.walkDecls(decl => cssValues(decl.value, from, add, base));
  tree.walkAtRules(rule => { if (rule.name.toLowerCase() === 'import') cssValues(rule.params, from, add, base); });
}

export function scriptReferences(code, from, add, html) {
  const ast = ts.createSourceFile(from, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node));
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && literal(node.moduleSpecifier))
      add(node.moduleSpecifier.text, from, from);
    if (ts.isCallExpression(node)) {
      const name = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text
        : ts.isIdentifier(node.expression) ? node.expression.text : '';
      if ((node.expression.kind === ts.SyntaxKind.ImportKeyword || name === 'loadDeferredScript') && literal(node.arguments[0]))
        add(node.arguments[0].text, from, from);
    }
    if (literal(node)) {
      // Bare filenames may be catalog components or download names, not URLs.
      // Imports/deferred scripts above and HTML attributes handle bare URLs in
      // their actual syntactic contexts; runtime builders handle composition.
      if (isResource(node.text) && /^(?:\/|\.{1,2}\/)/.test(node.text) &&
          !(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken))
        add(node.text, from, from);
      // Static DOM templates are also real browser resource references. Dynamic
      // catalog paths are covered by executing the catalog APIs in the test.
      if (node.text.includes('<')) html(node.text, from, true);
      if (node.text.includes('url(')) cssValues(node.text, from, add);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
}

export function htmlReferences(code, from, add, fragment = false) {
  const tree = fragment ? parseFragment(code) : parse(code);
  let base = from;
  const nodes = [];
  function walk(node) {
    nodes.push(node);
    for (const child of node.childNodes ?? []) walk(child);
    if (node.content) walk(node.content); // <template> content is a separate tree.
  }
  walk(tree);
  const baseNode = nodes.find(node => node.tagName === 'base');
  const baseHref = baseNode?.attrs?.find(attr => attr.name === 'href')?.value;
  if (baseHref) base = new URL(baseHref, new URL(from, origin)).href;
  for (const node of nodes) {
    const attrs = Object.fromEntries((node.attrs ?? []).map(attr => [attr.name, attr.value]));
    for (const [name, value] of Object.entries(attrs)) {
      if (['src', 'poster', 'xlink:href'].includes(name) || (name === 'data' && node.tagName === 'object') ||
          (name === 'href' && node.tagName !== 'base' && (node.tagName === 'link' || isResource(value))) ||
          (name.startsWith('data-') && isResource(value))) add(value, from, base);
      if (name === 'srcset' || name === 'imagesrcset' || name === 'data-srcset') {
        // Tokenize candidates without splitting the comma inside a data URL.
        let remaining = value;
        while (remaining) {
          remaining = remaining.replace(/^[\s,]+/, '');
          const token = /^\S+/.exec(remaining)?.[0];
          if (!token) break;
          // Data URLs contain commas. Other no-descriptor candidates may be
          // comma-adjacent, so consume only the first one in that case.
          const url = token.startsWith('data:') ? token : token.split(',')[0];
          add(url.replace(/,+$/, ''), from, base);
          remaining = remaining.slice(url.length);
          if (url.endsWith(',') || remaining.startsWith(',')) continue;
          remaining = remaining.replace(/^[^,]*(?:,|$)/, '');
        }
      }
      if (name === 'style') cssReferences(`x{${value}}`, from, add, base);
    }
    const text = (node.childNodes ?? []).filter(child => child.nodeName === '#text').map(child => child.value).join('');
    if (node.tagName === 'style') cssReferences(text, from, add, base);
    if (node.tagName === 'script' && !attrs.src) {
      if (attrs.type === 'importmap') {
        const map = JSON.parse(text);
        for (const url of Object.values(map.imports ?? {})) add(url, from, base);
        for (const scope of Object.values(map.scopes ?? {})) for (const url of Object.values(scope)) add(url, from, base);
      } else if (!attrs.type || /^(?:module|(?:application|text)\/javascript)$/.test(attrs.type))
        scriptReferences(text, base, add, (html, source, partial) => htmlReferences(html, source, add, partial));
    }
  }
}

export function discoverFrontendReferences(webRoot, refs) {
  // Enumerate sources, NOT expected URLs. A missing binary/JSON still enters
  // refs and is checked; only the optional recursive parsing needs local bytes.
  const files = new Set();
  function walk(dir, prefix = '') {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(dir, entry.name), rel);
      else files.add(rel);
    }
  }
  walk(webRoot);
  const seen = new Set();
  for (const file of files) if (file.endsWith('.html')) refs.add(file, 'HTML entrypoint');
  for (;;) {
    const next = [...refs.dashboard.keys()].find(file => !seen.has(file) && files.has(file) && /\.(?:html|m?js|css|json)$/.test(file));
    if (!next) break;
    seen.add(next);
    const code = readFileSync(join(webRoot, next), 'utf8');
    if (next.endsWith('.html')) htmlReferences(code, next, refs.add);
    else if (/\.m?js$/.test(next)) scriptReferences(code, next, refs.add,
      (html, from, partial) => htmlReferences(html, from, refs.add, partial));
    else if (next.endsWith('.css')) cssReferences(code, next, refs.add);
    else refs.catalog(JSON.parse(code), next, next);
  }
  return seen;
}
