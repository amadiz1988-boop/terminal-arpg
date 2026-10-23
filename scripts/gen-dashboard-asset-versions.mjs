#!/usr/bin/env node
// Like gen-reason-text.mjs: --write regenerates the committed artifact; --check (default) is read-only.
// Classic/CSS tags and native module import maps share one content-hash/check pipeline.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { productionItemDropFile } from '../ops/ro-stack/production-item-drop-files.mjs';

const DASHBOARD = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find(value => value !== undefined);

export function dashboardAssetVersions(source, readAsset, hashes = new Map()) {
  // Consume comments and whole script elements so markup inside inline JS is never treated as a resource.
  const html = source.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<link\b[^>]*>/gi, element => {
    if (element.startsWith('<!--')) return element;
    const tag = element.slice(0, element.indexOf('>') + 1);
    const script = /^<script\b/i.test(tag);
    if (script ? attribute(tag, 'type')?.toLowerCase() === 'module' :
      !attribute(tag, 'rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) return element;
    const name = script ? 'src' : 'href';
    const ref = attribute(tag, name);
    if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) return element;
    const url = new URL(ref.replaceAll('&amp;', '&'), 'https://dashboard.invalid/');
    if (!(script ? /\.js$/i : /\.css$/i).test(url.pathname)) return element;
    const path = decodeURIComponent(url.pathname).slice(1);
    if (!hashes.has(path)) hashes.set(path, createHash('sha256').update(readAsset(path)).digest('hex').slice(0, 16));
    const digest = hashes.get(path);
    const [base, fragment] = ref.split(/#(.*)/s);
    const versioned = /([?&](?:amp;)?v=)[^&#]*/.test(base) ?
      base.replace(/([?&](?:amp;)?v=)[^&#]*/g, (_match, prefix) => prefix + digest) :
      `${base}${base.includes('?') ? '&amp;' : '?'}v=${digest}`;
    const next = versioned + (fragment === undefined ? '' : `#${fragment}`);
    const start = tag.search(new RegExp(`\\s${name}\\s*=`, 'i'));
    const offset = tag.indexOf(ref, start);
    return element.slice(0, offset) + next + element.slice(offset + ref.length);
  });
  return { html, assets: hashes.size };
}

const elements = /<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>|<link\b[^>]*>/gi;
const generatedMap = /<script type="importmap" data-dashboard-asset-versions>[\s\S]*?<\/script>\n?/g;
const origin = 'https://dashboard.invalid';
const keyOf = url => url.pathname + url.search + url.hash;

// Use the existing TypeScript parser, not a second JavaScript lexer or a regex import rewriter.
function moduleReferences(code, path) {
  const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const refs = [];
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) refs.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (!arg || !(ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)))
        throw new Error(`Nonliteral dynamic import in ${path}: use a literal module URL`);
      refs.push(arg.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return refs;
}

export function syncDashboardAssetVersions(dashboardDir = DASHBOARD, { write = false, repoRoot = REPO } = {}) {
  const root = resolve(dashboardDir);
  const repo = resolve(repoRoot);
  const bytes = new Map(), hashes = new Map(), references = new Map();
  // Hash the bytes serveFile returns. production-item-drop-files.mjs redirects a few
  // URLs to the frozen archive; the same-named dashboard file is not what is sent.
  const read = path => {
    const served = productionItemDropFile(repo, `/${path}`);
    const target = served ?? resolve(root, path);
    if (!served && !target.startsWith(root + sep)) throw new Error(`Asset outside dashboard: ${path}`);
    if (!bytes.has(path)) bytes.set(path, readFileSync(target));
    return bytes.get(path);
  };
  const digest = path => {
    if (!hashes.has(path)) hashes.set(path, createHash('sha256').update(read(path)).digest('hex').slice(0, 16));
    return hashes.get(path);
  };
  const local = (ref, base) => {
    const url = new URL(ref.replaceAll('&amp;', '&'), base);
    return url.origin === origin && /\.(?:m?js)$/i.test(url.pathname) ? url : null;
  };
  const pathOf = url => decodeURIComponent(url.pathname).slice(1);
  const version = url => {
    const target = new URL(url);
    target.searchParams.delete('v');
    target.searchParams.set('v', digest(pathOf(url)));
    return keyOf(target);
  };
  const documents = [];
  function collect(dir, prefix = '') {
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = prefix + item.name;
      if (item.isDirectory()) collect(join(dir, item.name), path + '/');
      else if (item.isFile() && path.endsWith('.html')) documents.push(path);
    }
  }
  collect(root);
  // Require the primary artifact, even for an accidentally empty candidate directory.
  read('index.html');
  const outputs = [];
  for (const document of documents) {
    const source = read(document).toString('utf8');
    let html = source.replace(generatedMap, '');
    const base = `${origin}/${document}`;
    const imports = new Map(), visited = new Set();
    const alias = url => {
      imports.set(keyOf(url), version(url));
      const unversioned = new URL(url);
      unversioned.searchParams.delete('v');
      imports.set(keyOf(unversioned), version(url));
    };
    function scan(url, module) {
      if (module) alias(url);
      const path = pathOf(url);
      if (visited.has(path)) return;
      visited.add(path);
      if (!references.has(path)) references.set(path, moduleReferences(read(path).toString('utf8'), path));
      for (const ref of references.get(path)) {
        const dependency = local(ref, url);
        if (dependency) scan(dependency, true);
      }
    }
    html = html.replace(elements, element => {
      if (!/^<script\b/i.test(element)) return element;
      const tag = element.slice(0, element.indexOf('>') + 1);
      const type = attribute(tag, 'type')?.toLowerCase();
      if (type === 'importmap') throw new Error(`Unmanaged import map in ${document}`);
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) return element;
      const ref = attribute(tag, 'src');
      if (!ref) {
        for (const specifier of moduleReferences(element.slice(tag.length, element.lastIndexOf('</')), document)) {
          const url = local(specifier, base);
          if (url) scan(url, true);
        }
        return element;
      }
      const url = local(ref, base);
      if (!url) return element;
      // Script src bypasses import maps; map its dependencies, and stamp module entry URLs too.
      if (type !== 'module') { scan(url, false); return element; }
      const canonical = version(url);
      const unversioned = new URL(url);
      unversioned.searchParams.delete('v');
      alias(unversioned);
      scan(new URL(canonical, origin), false);
      const target = new URL(canonical, origin);
      const next = (ref.startsWith('/') ? target.pathname : ref.split(/[?#]/)[0]) + target.search + target.hash;
      const offset = tag.indexOf(ref, tag.search(/\ssrc\s*=/i));
      return element.slice(0, offset) + next.replaceAll('&', '&amp;') + element.slice(offset + ref.length);
    });
    if (imports.size) {
      const map = JSON.stringify({ imports: Object.fromEntries([...imports].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) }, null, 2).replaceAll('<', '\\u003c');
      const block = `<script type="importmap" data-dashboard-asset-versions>\n${map}\n</script>\n`;
      let inserted = false;
      html = html.replace(elements, element => {
        if (inserted || !/^<script\b/i.test(element)) return element;
        inserted = true;
        return block + element;
      });
    }
    if (document === 'index.html') html = dashboardAssetVersions(html, read, hashes).html;
    if (html !== source) outputs.push({ document, html });
  }
  if (outputs.length && !write) throw new Error(`STALE ${outputs.map(row => row.document).join(', ')} asset versions: run node scripts/gen-dashboard-asset-versions.mjs --write`);
  // Finish the entire dependency/read plan before writing any artifact (missing files fail closed).
  for (const { document, html } of outputs) writeFileSync(join(root, document), html);
  return { changed: outputs.length > 0, assets: hashes.size, pages: outputs.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { write: { type: 'boolean' }, check: { type: 'boolean' }, 'dashboard-dir': { type: 'string' } } });
    if (values.write && values.check) throw new Error('Use --write or --check, not both');
    const result = syncDashboardAssetVersions(values['dashboard-dir'], { write: values.write });
    console.log(`dashboard asset versions: ${result.assets} assets, ${result.changed ? 'updated' : 'unchanged'}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
