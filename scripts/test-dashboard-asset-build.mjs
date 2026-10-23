import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import * as versions from './gen-dashboard-asset-versions.mjs';

const hash = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-asset-build-'));
  const base = join(root, 'base'), candidate = join(root, 'candidate');
  const page = 'ops/ro-stack/dashboard/index.html';
  const put = (tree, name, value) => { const path = join(tree, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, value); };
  const code = name => `ops/ro-stack/dashboard/${name}`;
  put(base, page, '<link rel="stylesheet" href="/styles.css"><script src="/app.js"></script><script type="module" src="/parent.mjs"></script>');
  put(base, code('styles.css'), 'body{}');
  put(base, code('app.js'), 'globalThis.a=1;');
  put(base, code('parent.mjs'), 'export * from "./leaf.mjs?v=legacy";');
  put(base, code('leaf.mjs'), 'export const n=1;');
  mkdirSync(candidate);
  try { run({ root, base, candidate, page, code, put, read: (tree, name) => readFileSync(join(tree, name), 'utf8') }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

test('build emits versioned HTML/importmap outside source; leaf edits need no source HTML edits', () => fixture(({ base, candidate, page, code, put, read }) => {
  const source = read(base, page);
  versions.checkDashboardAssetSources(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base });
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  const before = read(candidate, page);
  assert.match(before, new RegExp(`/app.js\\?v=${hash('globalThis.a=1;')}`));
  assert.match(before, /type="importmap"/);
  assert.ok(before.includes(`/leaf.mjs?v=${hash('export const n=1;')}`));
  assert.equal(read(base, page), source);
  put(base, code('leaf.mjs'), 'export const n=2;');
  versions.checkDashboardAssetSources(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base });
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  assert.notEqual(read(candidate, page), before);
  assert.equal(read(base, page), source);
  assert.ok(read(candidate, page).includes(`/leaf.mjs?v=${hash('export const n=2;')}`));
  assert.throws(() => versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: base }), /source|overlap/i);
}));

test('source check rejects committed tokens/maps, not changed asset bytes', () => fixture(({ base, page, put }) => {
  const dashboard = join(base, 'ops/ro-stack/dashboard');
  assert.equal(typeof versions.checkDashboardAssetSources, 'function');
  for (const html of ['<script src="/app.js?v=1234567890abcdef"></script>', '<script type="importmap" data-dashboard-asset-versions>{"imports":{}}</script><script src="/app.js"></script>']) {
    put(base, page, html);
    assert.throws(() => versions.checkDashboardAssetSources(dashboard, { repoRoot: base }), /generated|source/i);
  }
}));

test('sparse candidate overlay is checked against served bytes; omission/stale HTML fails; rollback preserves old pair', () => fixture(({ base, candidate, page, code, put, read }) => {
  // Seal an initial release in the fixture base, never in a source checkout.
  versions.syncDashboardAssetVersions(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base, write: true });
  const previous = read(base, page);
  const oldAsset = read(base, code('app.js'));
  put(candidate, code('app.js'), 'globalThis.a=2;');
  assert.throws(() => versions.checkDashboardCandidateVersions(base, candidate), /STALE/);
  versions.buildDashboardAssetVersions({ repoRoot: base, overlayRoot: candidate, outputDir: candidate });
  assert.ok(read(candidate, page).includes(`/app.js?v=${hash('globalThis.a=2;')}`));
  assert.equal(versions.checkDashboardCandidateVersions(base, candidate).changed, false);
  put(candidate, page, previous);
  assert.throws(() => versions.checkDashboardCandidateVersions(base, candidate), /STALE/);
  // Rollback restores captured bytes; it must not generate an old page against new assets.
  put(base, code('app.js'), oldAsset);
  put(base, page, previous);
  assert.equal(versions.syncDashboardAssetVersions(join(base, 'ops/ro-stack/dashboard'), { repoRoot: base }).changed, false);
}));

test('nested classic/CSS and module URLs use their document base, preserving other query/fragment', () => fixture(({ base, candidate, code, put, read }) => {
  put(base, code('sub/view.html'), '<link rel="stylesheet" href="../styles.css?lang=zh#x"><script src="./local.js"></script>');
  put(base, code('sub/local.js'), 'globalThis.local=1;');
  versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate });
  const html = read(candidate, code('sub/view.html'));
  assert.ok(html.includes(`../styles.css?lang=zh&amp;v=${hash('body{}')}#x`));
  assert.ok(html.includes(`./local.js?v=${hash('globalThis.local=1;')}`));
}));

test('mapped archive bytes, including candidate override, win over same-named dashboard bytes', () => fixture(({ base, candidate, page, code, put, read }) => {
  const archive = 'archive/G8L-236-production-payload/ops/ro-stack/dashboard/rainbow-item-search.js';
  put(base, page, '<script src="/rainbow-item-search.js"></script>');
  put(base, code('rainbow-item-search.js'), 'globalThis.wrong=1;');
  put(base, archive, 'globalThis.frozen=1;');
  put(candidate, archive, 'globalThis.frozen=2;');
  versions.buildDashboardAssetVersions({ repoRoot: base, overlayRoot: candidate, outputDir: candidate });
  assert.ok(read(candidate, page).includes(`v=${hash('globalThis.frozen=2;')}`));
  assert.equal(versions.checkDashboardCandidateVersions(base, candidate).changed, false);
}));

test('failed dependency planning never writes a partial build', () => fixture(({ base, candidate, page, code, put, read }) => {
  put(candidate, page, 'previous sealed output');
  put(base, code('leaf.mjs'), 'import "./missing.mjs";');
  assert.throws(() => versions.buildDashboardAssetVersions({ repoRoot: base, outputDir: candidate }), /ENOENT/);
  assert.equal(read(candidate, page), 'previous sealed output');
}));
