import assert from 'node:assert/strict';
import test from 'node:test';
import { classify, MAX_TRUSTED_FILES } from './ci-change-classifier.mjs';

const mode = (f) => classify(f).mode;

test('docs-only markdown under docs/ is docs', () => {
  assert.equal(mode(['docs/GAME_DESIGN.md', 'docs/testing/TEST_TOOL_MANUAL.md']), 'docs');
});
test('mixed docs and code is full', () => {
  assert.equal(mode(['docs/ROADMAP.md', 'scripts/foo.mjs']), 'full');
});
test('workflow change is full', () => {
  assert.equal(mode(['.github/workflows/ci.yml']), 'full');
  assert.equal(mode(['docs/a.md', '.github/workflows/ci.yml']), 'full');
});
test('package-lock and package.json are full', () => {
  assert.equal(mode(['package-lock.json']), 'full');
  assert.equal(mode(['package.json']), 'full');
});
test('AGENTS.md is full, including nested', () => {
  assert.equal(mode(['AGENTS.md']), 'full');
  assert.equal(mode(['docs/AGENTS.md']), 'full');
});
test('policy docs are full', () => {
  assert.equal(mode(['docs/project-control/agents-pc-dispatch.md']), 'full');
  assert.equal(mode(['docs/control/CONTROL_LOG.md']), 'full');
});
test('unknown path is full', () => {
  assert.equal(mode(['README.md']), 'full');
  assert.equal(mode(['docs/image.png']), 'assets'); // G8L-211: 期望值變更（docs/** 任何檔＝素材），見 REPORT
  assert.equal(mode(['somewhere/else.txt']), 'full');
});
test('path traversal and absolute are full', () => {
  assert.equal(mode(['docs/../scripts/x.md']), 'full');
  assert.equal(mode(['/docs/a.md']), 'full');
});
test('empty diff is full', () => {
  assert.equal(classify([]).reason, 'empty-diff');
  assert.equal(mode([]), 'full');
});
test('fallback: unavailable diff or file limit is full', () => {
  assert.equal(classify(null).reason, 'diff-unavailable');
  const many = Array.from({ length: MAX_TRUSTED_FILES }, (_, i) => `docs/n${i}.md`);
  assert.equal(classify(many).reason, 'file-limit');
});
test('G8L-211 assets: media, docs/** data and the app-icon manifest are assets; code next to them is not', () => {
  assert.equal(mode(['docs/assets/sample-asset-manifest.json']), 'assets');
  assert.equal(mode(['ops/ro-stack/dashboard/app-icon/icon-192.png', 'ops/ro-stack/dashboard/app-icon/manifest.json']), 'assets');
  assert.equal(mode(['a/b.MP3', 'x.woff2', 'y.spr']), 'assets');
  assert.equal(mode(['scripts/x.mjs', 'a.png']), 'full');
  assert.equal(mode(['docs/project-control/a.json']), 'full');
});
test('G8L-211 web-ui: browser dashboard files only; server, scripts, workflow and package files stay full', () => {
  assert.equal(mode(['ops/ro-stack/dashboard/idle-splash.js', 'ops/ro-stack/dashboard/a.png', 'scripts/dashboard-static-files.json', 'tests/ops/dashboard-file-inventory.json']), 'web-ui');
  for (const f of ['ops/ro-stack/dashboard.mjs', 'ops/ro-stack/dashboard/service-entry.mjs', 'ops/ro-stack/dashboard/a.mjs', 'ops/ro-stack/dashboard/native-log-presentation.js', 'ops/ro-stack/x.mjs', 'scripts/x.mjs', 'package.json', '.github/workflows/ci.yml'])
    assert.equal(mode(['ops/ro-stack/dashboard/a.js', f]), 'full', f);
});
