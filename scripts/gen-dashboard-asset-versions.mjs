#!/usr/bin/env node
// Source HTML is never stamped in Git. Build sealed HTML into a separate candidate tree.
// Classic/CSS tags and native module import maps share one content-hash/check pipeline.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { productionItemDropFile } from '../ops/ro-stack/production-item-drop-files.mjs';

const DASHBOARD = fileURLToPath(new URL('../ops/ro-stack/dashboard/', import.meta.url));
const REPO = fileURLToPath(new URL('..', import.meta.url));
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find(value => value !== undefined);

export function dashboardAssetVersions(source, readAsset, hashes = new Map(), documentBase = 'https://dashboard.invalid/') {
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
    const url = new URL(ref.replaceAll('&amp;', '&'), documentBase);
    if (!(script ? /\.m?js$/i : /\.css$/i).test(url.pathname)) return element;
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

export function renderDashboardAssetVersions(dashboardDir = DASHBOARD, { repoRoot = REPO, overlayRoot, removedPaths = [], appearanceRootUrl } = {}) {
  if (appearanceRootUrl !== undefined && !/^\/ro\/client\/appearance\/root\.[a-f0-9]{16}\.json$/.test(appearanceRootUrl))
    throw new Error('Invalid appearance root URL: require a pinned same-origin content identity');
  const root = resolve(dashboardDir);
  const repo = resolve(repoRoot);
  const overlay = overlayRoot && resolve(overlayRoot);
  const pathKey = path => process.platform === 'win32' ? path.toLowerCase() : path;
  const removed = new Set(removedPaths.map(path => {
    // Match deploy's repo-relative deletion paths, including either leading separator.
    const normalized = path.replaceAll('\\', '/').replace(/^\/+/, '');
    const target = resolve(repo, normalized);
    const rel = relative(repo, target);
    if (/^[a-z]:/i.test(normalized) || !rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
      throw new Error(`Removed path outside repo: ${path}`);
    return pathKey(target);
  }));
  const bytes = new Map(), hashes = new Map(), references = new Map();
  const selected = target => {
    if (removed.has(pathKey(target))) throw new Error(`Asset removed by candidate: ${relative(repo, target)}`);
    if (!overlay) return target;
    const path = relative(repo, target);
    if (path === '..' || path.startsWith('..' + sep) || resolve(repo, path) !== target)
      throw new Error(`Asset outside repo: ${target}`);
    const candidate = overlay && resolve(overlay, path);
    return candidate && existsSync(candidate) ? candidate : target;
  };
  // Hash the bytes serveFile returns. production-item-drop-files.mjs redirects a few
  // URLs to the frozen archive; the same-named dashboard file is not what is sent.
  const read = path => {
    const served = productionItemDropFile(repo, `/${path}`);
    const target = served ?? resolve(root, path);
    if (!served && !target.startsWith(root + sep)) throw new Error(`Asset outside dashboard: ${path}`);
    if (!bytes.has(path)) bytes.set(path, readFileSync(selected(target)));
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
  const documents = new Set();
  function collect(dir, prefix = '') {
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = prefix + item.name;
      if (item.isDirectory()) collect(join(dir, item.name), path + '/');
      else if (item.isFile() && path.endsWith('.html')) documents.add(path);
    }
  }
  collect(root);
  const overlayDashboard = overlay && resolve(overlay, relative(repo, root));
  if (overlayDashboard && existsSync(overlayDashboard)) collect(overlayDashboard);
  // Require the primary artifact, even for an accidentally empty candidate directory.
  read('index.html');
  const outputs = [];
  for (const document of [...documents].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    if (removed.has(pathKey(resolve(root, document)))) continue;
    const source = read(document).toString('utf8');
    let html = source.replace(generatedMap, '');
    if (document === 'index.html' && appearanceRootUrl !== undefined) {
      html = html.replace(/<link\b[^>]*\bdata-appearance-root\b[^>]*>\n?/gi, '');
      if (!/<\/head\s*>/i.test(html)) throw new Error('Appearance root preload requires a document head');
      html = html.replace(/<\/head\s*>/i, `<link rel="preload" as="fetch" href="${appearanceRootUrl}" crossorigin="anonymous" data-appearance-root>\n</head>`);
    }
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
    html = dashboardAssetVersions(html, read, hashes, base).html;
    outputs.push({ document, source, html });
  }
  return { documents: outputs, assets: hashes.size };
}

// Explicit fixture/sealed-tree check. This is NOT the source checkout's CI contract.
export function syncDashboardAssetVersions(dashboardDir = DASHBOARD, { write = false, ...options } = {}) {
  if (write && resolve(dashboardDir) === resolve(DASHBOARD))
    throw new Error('Do not write generated versions into source; use --output-dir');
  const result = renderDashboardAssetVersions(dashboardDir, options);
  const outputs = result.documents.filter(row => row.html !== row.source);
  if (outputs.length && !write) throw new Error(`STALE ${outputs.map(row => row.document).join(', ')} asset versions: build the candidate with --output-dir`);
  for (const { document, html } of outputs) writeFileSync(join(dashboardDir, document), html);
  return { changed: outputs.length > 0, assets: result.assets, pages: outputs.length };
}

export function dashboardAssetSource(source) {
  return source.replace(generatedMap, '').replace(/<link\b[^>]*\bdata-appearance-root\b[^>]*>\n?/gi, '').replace(elements, element => {
    if (element.startsWith('<!--')) return element;
    const tag = element.slice(0, element.indexOf('>') + 1);
    const name = /^<script\b/i.test(tag) ? 'src' : 'href';
    const ref = attribute(tag, name);
    if (!ref || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref)) return element;
    if (!/\.(?:m?js|css)(?:[?#]|$)/i.test(ref)) return element;
    const [base, fragment] = ref.split(/#(.*)/s);
    const [path, query] = base.split('?');
    if (query === undefined) return element;
    const queryParts = query.replaceAll('&amp;', '&').split('&');
    const parts = queryParts.filter(part => !part.startsWith('v='));
    if (parts.length === queryParts.length) return element;
    const next = path + (parts.length ? '?' + parts.join('&amp;') : '') + (fragment === undefined ? '' : '#' + fragment);
    const offset = tag.indexOf(ref, tag.search(new RegExp(`\\s${name}\\s*=`, 'i')));
    return element.slice(0, offset) + next + element.slice(offset + ref.length);
  });
}

export function checkDashboardAssetSources(dashboardDir = DASHBOARD, options = {}) {
  const result = renderDashboardAssetVersions(dashboardDir, options);
  for (const { document, source } of result.documents) {
    if (source !== dashboardAssetSource(source))
      throw new Error(`Generated asset versions in source ${document}: commit author HTML only`);
  }
  return { changed: false, assets: result.assets, pages: result.documents.length };
}

export function buildDashboardAssetVersions({ repoRoot = REPO, overlayRoot, outputDir, removedPaths = [], appearanceRootUrl } = {}) {
  if (!outputDir) throw new Error('Build requires --output-dir outside source');
  const repo = resolve(repoRoot), output = resolve(outputDir);
  const sourceDashboard = resolve(repo, 'ops/ro-stack/dashboard');
  const outputDashboard = resolve(output, 'ops/ro-stack/dashboard');
  if (output === repo || output.startsWith(repo + sep) || repo.startsWith(output + sep))
    throw new Error('Build output must not overlap source');
  const result = renderDashboardAssetVersions(sourceDashboard, { repoRoot: repo, overlayRoot, removedPaths, appearanceRootUrl });
  // Plan all dependencies before emitting anything. The caller seals HTML + assets together.
  for (const { document, html, source } of result.documents) {
    const target = join(outputDashboard, document);
    if (html === source && !existsSync(target)) continue;
    if (existsSync(target) && readFileSync(target, 'utf8') === html) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, html);
  }
  return { assets: result.assets, pages: result.documents.length };
}

// The link app.js:3 turns the raw paperdoll on from: link[rel="preload"][as="fetch"][href*="/ro/client/appearance/root."].
// Comments and whole script elements are consumed first, so markup inside them never counts.
export function appearanceRootPreload(html) {
  for (const [element] of html.matchAll(elements)) {
    if (!/^<link\b/i.test(element)) continue;
    const href = attribute(element, 'href');
    if (attribute(element, 'rel') === 'preload' && attribute(element, 'as') === 'fetch' && href?.includes('/ro/client/appearance/root.')) return href;
  }
  return null;
}

// A candidate that carries its own index.html replaces the installed page. If the installed page preloads the
// appearance root and the replacement does not, the paperdoll falls back without any error, so refuse it here.
function assertAppearanceRootKept(repoRoot, candidateRoot) {
  const page = root => join(root, 'ops/ro-stack/dashboard/index.html');
  if (!existsSync(page(repoRoot)) || !existsSync(page(candidateRoot))) return;
  const kept = appearanceRootPreload(readFileSync(page(repoRoot), 'utf8'));
  if (kept && !appearanceRootPreload(readFileSync(page(candidateRoot), 'utf8')))
    throw new Error(`APPEARANCE_ROOT_PRELOAD_DROPPED: production index.html preloads ${kept} but the candidate index.html does not, so the paperdoll would silently fall back; rebuild the candidate with --appearance-root-url ${kept}`);
}

// The a0v3 record that ships with this generator. Once it is deployable, a build for a tree that can serve the
// record's root (appearance-static.mjs sends public/<url>.br) preloads it without anyone remembering
// --appearance-root-url. An unauthorized record, or a tree where the root is not installed, changes nothing.
const APPEARANCE_RECORD = fileURLToPath(new URL('../docs/project-control/odin-a0v3-private-assets.json', import.meta.url));
export function authorizedAppearanceRoot(repoRoot, recordFile = APPEARANCE_RECORD) {
  const record = JSON.parse(readFileSync(recordFile, 'utf8'));
  if (record.deployable !== true) return { reason: 'the a0v3 record is not deployable' };
  const url = String(record.rootUrl), file = join(repoRoot, 'public', url.slice(1) + '.br');
  return existsSync(file) ? { url } : { reason: `${file} is not installed` };
}

export function checkDashboardCandidateVersions(repoRoot, candidateRoot, removedPaths = [], { appearanceRootUrl } = {}) {
  assertAppearanceRootKept(repoRoot, candidateRoot);
  return syncDashboardAssetVersions(join(repoRoot, 'ops/ro-stack/dashboard'), { repoRoot, overlayRoot: candidateRoot, removedPaths, appearanceRootUrl });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      write: { type: 'boolean' }, check: { type: 'boolean' }, 'dashboard-dir': { type: 'string' },
      'repo-root': { type: 'string' }, 'overlay-root': { type: 'string' },
      'output-dir': { type: 'string' }, 'check-candidate': { type: 'string' }, 'removed-path': { type: 'string', multiple: true },
      'appearance-root-url': { type: 'string' }, 'appearance-record': { type: 'string' },
    } });
    if (values.write && values.check) throw new Error('Use --write or --check, not both');
    const repoRoot = values['repo-root'] ?? REPO;
    const removedPaths = values['removed-path'] ?? [];
    const options = { repoRoot, overlayRoot: values['overlay-root'], removedPaths, appearanceRootUrl: values['appearance-root-url'] };
    let result;
    if (values['output-dir']) {
      // Only the build takes the root from the record; the checks judge the bytes they are given.
      const root = options.appearanceRootUrl === undefined ? authorizedAppearanceRoot(repoRoot, values['appearance-record']) : { url: options.appearanceRootUrl };
      result = buildDashboardAssetVersions({ ...options, outputDir: values['output-dir'], appearanceRootUrl: root.url });
      console.log(`appearance root preload: ${root.url ?? `not added by this build (${root.reason})`}`);
    }
    else if (values['check-candidate']) result = checkDashboardCandidateVersions(repoRoot, values['check-candidate'], removedPaths, options);
    else if (values['dashboard-dir'] || values.write)
      result = syncDashboardAssetVersions(values['dashboard-dir'], { ...options, write: values.write });
    else result = checkDashboardAssetSources(join(repoRoot, 'ops/ro-stack/dashboard'), options);
    console.log(`dashboard asset versions: ${result.assets} assets, ${result.pages} pages verified`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
