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
  assert.equal(mode(['docs/image.png']), 'full');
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
