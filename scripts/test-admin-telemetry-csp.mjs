import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';

// Same script-src the dashboard sends (dashboard.mjs securityHeaders).
const policy = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const hash = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
const pageUrl = new URL('../ops/ro-stack/dashboard/admin/server-ops.html', import.meta.url);
const configUrl = new URL('../ops/ro-stack/dashboard/admin/server-ops-telemetry-config.js', import.meta.url);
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

test('the external config still lets the reporter send one admin error', { timeout: 45_000 }, () => {
  // Like the existing page probes, keep VM flags local to the child, not the notify lane.
  const fixture = fileURLToPath(new URL('../tests/ops/fixtures/admin-error-report.mjs', import.meta.url));
  const output = execFileSync(process.execPath, ['--max-old-space-size=512', '--experimental-vm-modules', fixture, 'page'], {
    encoding: 'utf8', timeout: 30_000, windowsHide: true,
  });
  const report = JSON.parse(output);
  assert.equal(report.result, 'PASS');
  assert.equal(report.reports, 1);
  assert.equal(report.event.metric, 'window_error');
});
