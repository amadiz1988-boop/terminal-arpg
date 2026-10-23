import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { syncDashboardAssetVersions } from './gen-dashboard-asset-versions.mjs';
import * as assetVersions from './lib/dashboard-asset-version-test.mjs';

const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
const mapped = html => JSON.parse(html.match(/<script type="importmap"[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? '{}').imports;
const entry = '<html><head></head><body><script src="/app.js"></script><script type="module" src="/parent.mjs?v=manual"></script></body></html>';
const sources = {
  'index.html': entry,
  'app.js': 'globalThis.load = () => import("/leaf.mjs?v=classic");',
  'parent.mjs': 'export { value } from "./leaf.mjs?v=legacy"; import "./cycle.mjs";',
  'leaf.mjs': 'export const value = 1; ',
  'cycle.mjs': 'import "./parent.mjs"; export const later = () => import("./leaf.mjs");',
};
function fixture(run, files = sources) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-module-versions-'));
  const put = (name, text) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text); };
  const read = name => readFileSync(join(root, name), 'utf8');
  for (const [name, text] of Object.entries(files)) put(name, text);
  try { run({ root, put, read, sync: (write = true) => syncDashboardAssetVersions(root, { write }) }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

test('module src and all legacy, queryless and classic dynamic import aliases resolve to exact content URLs', () => fixture(({ sync, read }) => {
  sync();
  const html = read('index.html');
  const imports = mapped(html);
  assert.ok(imports, 'generated import map is required');
  assert.equal(imports['/leaf.mjs?v=legacy'], `/leaf.mjs?v=${hash(sources['leaf.mjs'])}`);
  assert.equal(imports['/leaf.mjs?v=classic'], imports['/leaf.mjs']);
  assert.equal(imports['/leaf.mjs'], imports['/leaf.mjs?v=legacy']);
  assert.equal(imports['/parent.mjs'], `/parent.mjs?v=${hash(sources['parent.mjs'])}`);
  assert.ok(html.includes(`type="module" src="${imports['/parent.mjs']}"`));
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('src="/app.js'));
  for (const name of ['app.js', 'parent.mjs', 'leaf.mjs', 'cycle.mjs']) assert.equal(read(name), sources[name]);
}));

test('same-length leaf mutation changes resolved leaf version without rewriting parent or its URL', () => fixture(({ sync, read, put }) => {
  sync();
  const before = mapped(read('index.html'));
  const leaf = sources['leaf.mjs'].replace('1', '2');
  put('leaf.mjs', leaf);
  assert.throws(() => sync(false), /STALE/);
  sync();
  const after = mapped(read('index.html'));
  assert.ok(before && after, 'leaf must be content-versioned');
  assert.notEqual(after['/leaf.mjs'], before['/leaf.mjs']);
  assert.equal(after['/leaf.mjs'], `/leaf.mjs?v=${hash(leaf)}`);
  assert.equal(after['/parent.mjs'], before['/parent.mjs']);
  assert.equal(read('parent.mjs'), sources['parent.mjs']);
}));

test('cycles terminate and repeated generation is byte-identical', () => fixture(({ sync, read }) => {
  sync();
  const first = read('index.html');
  assert.ok(mapped(first)?.['/cycle.mjs']);
  assert.equal(sync().changed, false);
  assert.equal(read('index.html'), first);
  assert.equal(sync(false).changed, false);
}));

test('nested HTML, .js modules, inline imports, exports and template-literal dynamic imports are covered', () => fixture(({ sync, read }) => {
  sync();
  const imports = mapped(read('sub/page.html'));
  assert.ok(imports);
  assert.equal(imports['/leaf.mjs?v=inline'], `/leaf.mjs?v=${hash(sources['leaf.mjs'])}`);
  assert.equal(imports['/sub/view.js'], `/sub/view.js?v=${hash('export * from "../leaf.mjs";')}`);
  assert.equal(imports['/leaf.mjs?v=template'], imports['/leaf.mjs']);
  assert.match(read('sub/page.html'), new RegExp(`src="\\./view.js\\?v=${hash('export * from "../leaf.mjs";')}"`));
}, {
  ...sources,
  'sub/page.html': '<head></head><script type="module" src="./view.js?v=old"></script><script type="module">import "../leaf.mjs?v=inline"; import(`../leaf.mjs?v=template`);</script>',
  'sub/view.js': 'export * from "../leaf.mjs";',
}));

test('unrelated query and fragments are preserved while version aliases converge', () => fixture(({ sync, read }) => {
  sync();
  const imports = mapped(read('index.html'));
  assert.ok(imports);
  assert.equal(imports['/leaf.mjs?lang=zh&v=old#x'], `/leaf.mjs?lang=zh&v=${hash(sources['leaf.mjs'])}#x`);
}, { ...sources, 'parent.mjs': 'import "./leaf.mjs?lang=zh&v=old#x";' }));

test('missing transitive dependency fails before writing any HTML', () => fixture(({ sync, read }) => {
  assert.throws(() => sync(), /missing\.mjs|ENOENT/);
  assert.equal(read('index.html'), entry);
  assert.equal(read('sub/page.html'), '<script type="module" src="/parent.mjs"></script>');
}, { ...sources, 'leaf.mjs': 'import "./missing.mjs";', 'sub/page.html': '<script type="module" src="/parent.mjs"></script>' }));

test('nonliteral dynamic imports fail closed rather than silently retaining an unversioned module', () => fixture(({ sync, read }) => {
  assert.throws(() => sync(), /nonliteral|literal|dynamic/i);
  assert.equal(read('index.html'), entry);
}, { ...sources, 'parent.mjs': 'const name = "./leaf.mjs"; import(name);' }));

test('comments, import-shaped strings and remote imports do not create local dependencies', () => fixture(({ sync, read }) => {
  sync();
  assert.ok(mapped(read('index.html'))?.['/parent.mjs']);
}, { ...sources, 'parent.mjs': '// import "./missing.mjs"\nconst text = \'import("./missing.mjs")\'; import "https://cdn.example/a.mjs";' }));

test('CLI readonly check rejects stale modules and never repairs the document', () => fixture(({ root, read, sync, put }) => {
  sync();
  const saved = read('index.html');
  put('leaf.mjs', sources['leaf.mjs'].replace('1', '2'));
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', fileURLToPath(new URL('./gen-dashboard-asset-versions.mjs', import.meta.url)), '--dashboard-dir', root],
    { encoding: 'utf8', timeout: 15000, windowsHide: true });
  assert.equal(child.status, 1, child.stdout + child.stderr);
  assert.match(child.stderr, /STALE/);
  assert.equal(read('index.html'), saved);
}));

test('shared module URL helper resolves relative aliases and rejects stale map content', () => {
  const target = assetVersions.dashboardAssetUrl('world-tree-return.mjs');
  const html = `<script type="importmap">${JSON.stringify({ imports: { '/world-tree-return.mjs?v=old': target } })}</script>`;
  assert.equal(assetVersions.dashboardModuleUrl('../../world-tree-return.mjs?v=old', html, '/poc/gacha-v1/app.js'), target);
  assert.equal(assetVersions.dashboardModuleUrl(target, html), target);
  assert.throws(() => assetVersions.dashboardModuleUrl('/world-tree-return.mjs?v=old', html.replace(target, '/world-tree-return.mjs?v=0000000000000000')), /content URL/);
  assert.throws(() => assetVersions.dashboardModuleUrl('/world-tree-return.mjs?v=missing', html), /content URL/);
});

test('shared script helper checks the actual module entry without applying import maps to src', () => {
  const target = assetVersions.dashboardAssetUrl('poc/gacha-v1/app.js');
  const html = `<script type="importmap">${JSON.stringify({ imports: { '/poc/gacha-v1/app.js?v=old': target, '/poc/gacha-v1/app.js': target } })}</script><script type="module" src="app.js?v=old"></script>`;
  assert.throws(() => assetVersions.dashboardModuleScriptUrl(html, 'poc/gacha-v1/app.js', '/poc/gacha-v1/live.html'), /content URL/);
  assert.equal(assetVersions.dashboardModuleScriptUrl(html.replace('src="app.js?v=old"', `src="${target}"`), 'poc/gacha-v1/app.js', '/poc/gacha-v1/live.html'), target);
  assert.throws(() => assetVersions.dashboardModuleScriptUrl('', 'poc/gacha-v1/app.js'), /module script/);
});

test('shared HTML reader returns generated real pages and leaves source/assets/fixtures untouched', () => {
  const page = new URL('../ops/ro-stack/dashboard/index.html', import.meta.url);
  const source = readFileSync(page, 'utf8');
  const html = assetVersions.generatedDashboardHtml();
  assert.notEqual(html, source, 'source contains no generated map or cache tokens');
  assert.equal(assetVersions.readDashboardTestFile(page, 'utf8'), html);
  assert.deepEqual(assetVersions.readDashboardTestFile(page), Buffer.from(html));
  assert.equal(assetVersions.readDashboardTestFile(page, { encoding: 'utf8' }), html);
  assert.equal(assetVersions.readDashboardTestFile(new URL('../ops/ro-stack/dashboard/admin/observatory.html', import.meta.url), 'utf8'), assetVersions.generatedDashboardHtml('admin/observatory.html'));
  const asset = new URL('../ops/ro-stack/dashboard/app.js', import.meta.url);
  assert.deepEqual(assetVersions.readDashboardTestFile(asset), readFileSync(asset));
  assert.equal(readFileSync(page, 'utf8'), source, 'rendering must never rewrite source HTML');
  fixture(({ root, read }) => {
    assert.equal(assetVersions.readDashboardTestFile(join(root, 'index.html'), 'utf8'), read('index.html'));
  });
});

test('build-generated main page maps world-tree imports and script entry to one content URL', () => {
  const dash = new URL('../ops/ro-stack/dashboard/', import.meta.url);
  const html = assetVersions.generatedDashboardHtml();
  const imports = mapped(html);
  assert.ok(imports, 'real page has a generated map');
  const url = `/world-tree-return.mjs?v=${hash(readFileSync(new URL('world-tree-return.mjs', dash)))}`;
  assert.equal(imports['/world-tree-return.mjs?v=g197-v5'], url);
  assert.equal(imports['/world-tree-return.mjs'], url);
  assert.ok(html.includes(`type="module" src="${url}"`));
});
