import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import test from 'node:test';
import { serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';

const policy = "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'";
const hash = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
function serve(html, csp = policy) {
  let headers, body;
  const response = { writeHead(status, value) { assert.equal(status, 200); headers = value; }, end(value) { body = value; } };
  const security = { 'content-security-policy': csp, 'x-content-type-options': 'nosniff' };
  serveStaticContent('/', '/index.html', Buffer.from(html), response, { method: 'GET', headers: {} }, { '.html': 'text/html' }, security);
  assert.equal(security['content-security-policy'], csp, 'shared security policy must not be mutated');
  return { headers, body };
}

test('exact generated import-map bytes are CSP-authorized without unsafe-inline or other inline scripts', () => {
  const text = '\n{"imports":{"/leaf.mjs":"/leaf.mjs?v=123"}}\n';
  const html = `<script type="importmap" data-dashboard-asset-versions>${text}</script><script>alert(1)</script>`;
  const { headers, body } = serve(html);
  assert.equal(headers['content-security-policy'], policy.replace("script-src 'self'", `script-src 'self' ${hash(text)}`));
  assert.doesNotMatch(headers['content-security-policy'], /unsafe-inline/);
  assert.ok(!headers['content-security-policy'].includes(hash('alert(1)')));
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(body.toString(), html);
});

test('changed map content changes the hash allowance; HTML without a generated map leaves CSP untouched', () => {
  const html = text => `<script type="importmap" data-dashboard-asset-versions>${text}</script>`;
  const first = serve(html('{"imports":{}}')).headers['content-security-policy'];
  const next = serve(html('{ "imports":{} }')).headers['content-security-policy'];
  assert.notEqual(first, next);
  assert.equal(serve('<p>no map</p>').headers['content-security-policy'], policy);
  assert.equal(serve('<script type="importmap">{}</script>').headers['content-security-policy'], policy);
});

test('build-generated maps are allowed by the actual static response helper', () => {
  const html = readFileSync(new URL('../ops/ro-stack/dashboard/index.html', import.meta.url), 'utf8');
  const text = html.match(/<script type="importmap" data-dashboard-asset-versions>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(text);
  assert.ok(serve(html).headers['content-security-policy'].includes(hash(text)));
});
