import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { productionItemDropFile } from '../../ops/ro-stack/production-item-drop-files.mjs';
import { renderDashboardAssetVersions } from '../gen-dashboard-asset-versions.mjs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const dashboardPath = fileURLToPath(dashboard);
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
let generatedDocuments;

export function generatedDashboardHtml(name = 'index.html') {
  generatedDocuments ??= new Map(renderDashboardAssetVersions().documents.map(row => [row.document, row.html]));
  const html = generatedDocuments.get(name);
  assert.equal(typeof html, 'string', `${name} is a dashboard HTML document`);
  return html;
}

export function readDashboardTestFile(url, encoding) {
  const path = url instanceof URL ? fileURLToPath(url) : typeof url === 'string' ? resolve(url) : null;
  if (path?.startsWith(dashboardPath) && path.endsWith('.html') && existsSync(path)) {
    const html = generatedDashboardHtml(relative(dashboardPath, path).split(sep).join('/'));
    const bytes = Buffer.from(html);
    const format = typeof encoding === 'string' ? encoding : encoding?.encoding;
    return format ? bytes.toString(format) : bytes;
  }
  return readFileSync(url, encoding);
}

export function dashboardAssetUrl(name) {
  const bytes = readFileSync(productionItemDropFile(repoRoot, `/${name}`) ?? new URL(name, dashboard));
  const token = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return `/${name}?v=${token}`;
}

const origin = 'https://dashboard.invalid';
const importMaps = new Map();
function importsFor(html) {
  if (!importMaps.has(html)) {
    const text = html.match(/<script type="importmap"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(text, 'generated import map is required');
    importMaps.set(html, JSON.parse(text).imports);
  }
  return importMaps.get(html);
}

export function dashboardModuleUrl(specifier, html = generatedDashboardHtml(), importer = '/app.js') {
  const source = new URL(specifier, new URL(importer, origin));
  const key = source.pathname + source.search + source.hash;
  const target = new URL(importsFor(html)[key] ?? source.href, origin);
  assert.equal(target.origin, origin, 'local dashboard module');
  const resolved = target.pathname + target.search + target.hash;
  assert.equal(resolved, dashboardAssetUrl(target.pathname.slice(1)), `${specifier} resolves to its content URL`);
  return resolved;
}

export function dashboardModuleScriptUrl(html, name, page = '/index.html') {
  const scripts = [...html.matchAll(/<script\b(?=[^>]*\btype="module")[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  const source = scripts.map(match => new URL(match[1], new URL(page, origin)))
    .find(url => url.pathname === `/${name}`);
  assert.ok(source, `${name} module script is required`);
  const actual = source.pathname + source.search + source.hash;
  assert.equal(actual, dashboardAssetUrl(name), `${name} script src is its content URL`);
  assert.equal(actual, dashboardModuleUrl(`/${name}`, html, page), 'module entry and import map agree');
  return actual;
}
