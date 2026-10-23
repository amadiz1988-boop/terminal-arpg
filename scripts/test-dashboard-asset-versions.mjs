import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { generatedDashboardHtml } from './lib/dashboard-asset-version-test.mjs';

const generator = new URL('./gen-dashboard-asset-versions.mjs', import.meta.url);
const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const hash = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
const api = await import(generator.href).catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  return {};
});
const render = (html, files) => api.dashboardAssetVersions(html, name => {
  assert.ok(Object.hasOwn(files, name), `unexpected asset: ${name}`);
  return Buffer.from(files[name]);
});
const fixture = '<link rel="stylesheet" href="/styles.css?v=old">\n' +
  '<script src="/state-delta.js?v=old" defer></script>\n<script\n src="/app.js?v=old" defer></script>';
const files = { 'styles.css': 'body { color: red; }', 'state-delta.js': 'globalThis.delta = 1;', 'app.js': 'globalThis.app = 1;' };

// Check real build output without committing generated cache tokens to source.
test('build-generated classic app/state URLs match actual file content hashes', () => {
  const html = generatedDashboardHtml();
  for (const name of ['app.js', 'state-delta.js', 'state-delta-commands.js']) {
    const token = html.match(new RegExp(`src="/${name.replaceAll('.', '\\.')}\\?v=([^"&]+)`))?.[1];
    assert.equal(token, hash(readFileSync(new URL(name, dash))), name);
  }
});

test('changing only app or state-delta bytes changes only that URL, including same-length edits', () => {
  const before = render(fixture, files).html;
  for (const name of ['app.js', 'state-delta.js']) {
    const changed = { ...files, [name]: files[name].replace('1', '2') };
    const after = render(before, changed).html;
    assert.notEqual(after, before);
    assert.equal(after, before.replace(hash(files[name]), hash(changed[name])));
  }
});

test('CSS changes invalidate its URL and unchanged bytes produce identical output on repeated runs', () => {
  const first = render(fixture, files);
  assert.equal(first.assets, 3);
  assert.equal(render(first.html, files).html, first.html);
  const changed = { ...files, 'styles.css': 'body { color: tan; }' };
  assert.equal(render(first.html, changed).html,
    first.html.replace(hash(files['styles.css']), hash(changed['styles.css'])));
});

test('stamping preserves execution order, attributes, unrelated query and fragment; adds a missing version', () => {
  const html = "<script src='/app.js?lang=zh&amp;v=manual#entry' defer data-owner='ui'></script>" +
    '<link href="/styles.css" media="screen" rel="stylesheet">';
  assert.equal(render(html, files).html,
    `<script src='/app.js?lang=zh&amp;v=${hash(files['app.js'])}#entry' defer data-owner='ui'></script>` +
    `<link href="/styles.css?v=${hash(files['styles.css'])}" media="screen" rel="stylesheet">`);
});

test('ES modules, remote URLs, non-stylesheets, comments and inline code stay byte-identical', () => {
  const html = '<script type="module" src="/hunt-settings.js?v=module"></script>' +
    '<script TYPE=module src="/world-tree-return.mjs?v=g197-v5"></script>' +
    '<script src="https://example.com/app.js?v=cdn"></script>' +
    '<script src="//example.com/app.js?v=cdn"></script>' +
    '<link rel="preload" href="/app.js?v=preload">' +
    '<!-- <script src="/missing.js"></script> -->' +
    '<script>const example = \'<link rel="stylesheet" href="/missing.css">\';</script>';
  assert.equal(render(html, {}).html, html);
});

test('each asset is read/hashed once per invocation even when referenced twice', () => {
  const reads = [];
  const result = api.dashboardAssetVersions('<script src="/app.js?v=one"></script><script src="/app.js?v=two"></script>', name => {
    reads.push(name);
    return Buffer.from(files[name]);
  });
  assert.deepEqual(reads, ['app.js']);
  assert.equal(result.assets, 1);
  assert.equal(result.html.match(new RegExp(hash(files['app.js']), 'g')).length, 2);
});

test('hash represents exact bytes, including newline changes, not normalized text or mtime', () => {
  const lf = render('<script src="/app.js"></script>', { 'app.js': 'x\n' }).html;
  const crlf = render('<script src="/app.js"></script>', { 'app.js': 'x\r\n' }).html;
  assert.notEqual(lf, crlf);
  assert.ok(lf.includes(hash('x\n')));
  assert.ok(crlf.includes(hash('x\r\n')));
});

test('CLI defaults to readonly check, rejects stale assets, writes deterministically and fails closed on missing files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-versions-'));
  const index = join(dir, 'index.html');
  const run = (...args) => spawnSync(process.execPath,
    ['--max-old-space-size=256', fileURLToPath(generator), '--dashboard-dir', dir, ...args],
    { encoding: 'utf8', timeout: 10000, windowsHide: true });
  try {
    writeFileSync(index, fixture);
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
    assert.equal(run().status, 1);
    assert.equal(readFileSync(index, 'utf8'), fixture, 'failed check must never repair silently');
    assert.equal(run('--write').status, 0);
    const first = readFileSync(index, 'utf8');
    assert.equal(first, render(fixture, files).html);
    assert.equal(run('--check').status, 0);
    const mtime = statSync(index).mtimeMs;
    utimesSync(join(dir, 'app.js'), new Date(0), new Date(0));
    assert.equal(run('--write').status, 0);
    assert.equal(readFileSync(index, 'utf8'), first);
    assert.equal(statSync(index).mtimeMs, mtime, 'idempotent write must not rewrite index');
    writeFileSync(join(dir, 'app.js'), files['app.js'].replace('1', '2'));
    assert.equal(run('--check').status, 1, 'changed JS cannot keep its old URL');
    assert.equal(readFileSync(index, 'utf8'), first);
    assert.equal(run('--write').status, 0);
    assert.notEqual(readFileSync(index, 'utf8'), first);
    rmSync(join(dir, 'app.js'));
    const saved = readFileSync(index, 'utf8');
    assert.equal(run('--write').status, 1);
    assert.equal(readFileSync(index, 'utf8'), saved, 'partial generation must not be written');
    assert.equal(run('--unknown').status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('whole dashboard source is unstamped and notify setup runs the readonly source guard', () => {
  const result = api.checkDashboardAssetSources();
  assert.equal(result.changed, false);
  assert.ok(result.assets > 40);
  const check = readFileSync(new URL('./check-dashboard-syntax.mjs', import.meta.url), 'utf8');
  assert.match(check, /checkDashboardAssetSources\(\)/);
});
