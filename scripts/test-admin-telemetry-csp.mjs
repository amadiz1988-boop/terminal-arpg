import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';

// Same script-src the dashboard sends (dashboard.mjs securityHeaders).
const policy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const hash = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const pageUrl = new URL('../ops/ro-stack/dashboard/admin/server-ops.html', import.meta.url);
const configUrl = new URL('../ops/ro-stack/dashboard/admin/server-ops-telemetry-config.js', import.meta.url);
const dashboardDir = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const page = readFileSync(pageUrl, 'utf8');
const config = readFileSync(configUrl, 'utf8');

function serve(html) {
  let headers;
  const response = { writeHead(status, value) { assert.equal(status, 200); headers = value; }, end() {} };
  serveStaticContent('/admin/server-ops.html', '/admin/server-ops.html', Buffer.from(html), response, { method: 'GET', headers: {} }, { '.html': 'text/html' }, { 'content-security-policy': policy });
  return headers['content-security-policy'];
}

test('the admin telemetry config is an external script, so the served CSP stays script-src self', () => {
  assert.match(page, /<script src="\.\/server-ops-telemetry-config\.js"><\/script>/);
  assert.doesNotMatch(page, /<script(?:\s[^>]*)?>[\s\S]*__webExperienceTelemetryConfig/);
  assert.match(config, /__webExperienceTelemetryConfig = \{ enabled: true, eligible: true \}/);
  const order = ['/command-tracking.js', './server-ops-telemetry-config.js', '/player-web-observability.js'];
  const at = order.map((src) => page.indexOf(src));
  assert.ok(at.every((index) => index >= 0) && at[0] < at[1] && at[1] < at[2], 'tracking, config, reporter stay in that order');
  assert.equal(serve(page), policy);
  assert.doesNotMatch(serve(page), /unsafe-inline|sha256-/);
});

test('putting those two lines back inline is not authorized by the served CSP', () => {
  const inline = readFileSync(configUrl, 'utf8');
  const html = page.replace('<script src="./server-ops-telemetry-config.js"></script>', `<script>${inline}</script>`);
  const served = serve(html);
  assert.equal(served, policy);
  assert.ok(!served.includes(hash(inline)), 'an inline config must not gain a hash');
});

test('the external config still lets the reporter send one admin error', async () => {
  const posted = [];
  const listeners = new Map();
  const context = vm.createContext({
    console, setTimeout, clearTimeout, setInterval() {}, requestAnimationFrame() {},
    addEventListener(name, callback) { const rows = listeners.get(name) ?? []; rows.push(callback); listeners.set(name, rows); },
    AbortController, URL, encodeURIComponent, JSON, Promise, Date, Math, Number, String, Object, Error,
    performance: { getEntriesByType: () => [] },
    sessionStorage: { getItem: () => 'admin-smoke-session', setItem() {} },
    location: { pathname: '/admin/server-ops.html', hash: '#overview' },
    document: { visibilityState: 'visible' },
    crypto: globalThis.crypto,
    fetch: async (url, options) => {
      posted.push({ url: String(url), body: JSON.parse(options.body) });
      return { ok: true, status: 202, json: async () => ({ ok: true }) };
    },
  });
  vm.runInContext('this.window = globalThis; this.globalThis = globalThis;', context);
  const moduleCache = new Map();
  function loadModule(specifier, parentURL) {
    const target = specifier.startsWith('/')
      ? new URL(specifier.slice(1).replace(/\?.*$/, ''), dashboardDir)
      : new URL(specifier.replace(/\?.*$/, ''), parentURL);
    if (moduleCache.has(target.href)) return moduleCache.get(target.href);
    const sourceModule = new vm.SourceTextModule(readFileSync(target, 'utf8'), {
      context, identifier: target.href,
      initializeImportMeta(meta) { meta.url = target.href; },
      importModuleDynamically: (next, referrer) => loadModule(next, referrer.identifier),
    });
    moduleCache.set(target.href, sourceModule);
    return sourceModule.link((dependency) => loadModule(dependency, target)).then(() => sourceModule.evaluate()).then(() => sourceModule.namespace);
  }
  const trackingUrl = new URL('command-tracking.js', dashboardDir);
  const tracking = new vm.SourceTextModule(readFileSync(trackingUrl, 'utf8'), { context, identifier: trackingUrl.href });
  await tracking.link(() => { throw new Error('command-tracking.js has no imports'); });
  await tracking.evaluate();
  vm.runInContext(config, context);
  const reporterUrl = new URL('player-web-observability.js', dashboardDir);
  const reporter = new vm.SourceTextModule(readFileSync(reporterUrl, 'utf8'), {
    context, identifier: reporterUrl.href, importModuleDynamically: (specifier) => loadModule(specifier, reporterUrl),
  });
  await reporter.link(() => { throw new Error('player-web-observability.js static import is unexpected'); });
  await reporter.evaluate();
  for (const callback of listeners.get('error') ?? []) callback({ message: 'TONE_CLASS is not defined', filename: 'server-ops.js', lineno: 256, colno: 84 });
  for (const callback of listeners.get('click') ?? []) callback();
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, '/api/web-experience/telemetry');
  assert.equal(posted[0].body.events[0].metric, 'window_error');
});
