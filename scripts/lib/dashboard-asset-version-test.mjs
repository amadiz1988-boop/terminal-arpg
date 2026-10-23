import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);

export function dashboardAssetUrl(name) {
  const bytes = readFileSync(new URL(name, dashboard));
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

export function dashboardModuleUrl(specifier, html = readFileSync(new URL('index.html', dashboard), 'utf8'), importer = '/app.js') {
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
