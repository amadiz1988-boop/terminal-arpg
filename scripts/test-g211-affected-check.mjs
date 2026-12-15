// G8L-211 affected-check: the anchor-drift detector and the end-to-end verdict line (fixtures only, no product file is read).
// The two table shapes below are the two real ones from a07c3855e (test-g211-damage-gl-mutations.mjs rows, W4 wiring edits).
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { checkAnchors, parseArgs } from './g211-affected-check.mjs';

const ROW_TABLE = `
const D = 'ops/ro-stack/dashboard/', VIEW = 'damage-fx-view.mjs', APP = 'app.js';
const line = text => text + '\\n';
const cases = [
  ['view-keeps-width', VIEW, 'gl', 'const width = box.w * scale;', 'const width = 0;'],
  ['view-drops-line', VIEW, 'gl', line('  release(item);'), ''],
  ['prose-name-only', VIEW, 'map switch releases', 'plain words are not an anchor'],
];`;
const EDIT_TABLE = `
const D = 'ops/ro-stack/dashboard/';
const cases = [
  { name: 'page-layers', file: D + 'app.js', pattern: '^S13', edits: [
    ['layers: () => ({ log: !eye, eye }),', 'layers: () => ({ log: true, eye }),']] },
];`;
const VIEW_TEXT = 'function f() {\n  const width = box.w * scale;\n  release(item);\n}\n';
const APP_TEXT = 'const x = { layers: () => ({ log: !eye, eye }), };\n';
const world = (view, app) => {
  const files = new Map([['ops/ro-stack/dashboard/damage-fx-view.mjs', view], ['ops/ro-stack/dashboard/app.js', app]]);
  return { tracked: new Set(files.keys()), readTracked: (f) => files.get(f) ?? '' };
};
const check = (table, w, extra = {}) => checkAnchors({ ts, testText: table, ...w, ...extra });

test('row table and edits table: unchanged product files are clean and every anchor is seen', () => {
  const w = world(VIEW_TEXT, APP_TEXT);
  assert.deepEqual([check(ROW_TABLE, w).total, check(ROW_TABLE, w).drift.length], [2, 0]);
  assert.deepEqual([check(EDIT_TABLE, w).total, check(EDIT_TABLE, w).drift.length], [1, 0]);
});

test('row table: an anchor edited away in the product file is reported with its text and file', () => {
  const { drift } = check(ROW_TABLE, world(VIEW_TEXT.replace('box.w * scale', 'box.w * k'), APP_TEXT));
  assert.equal(drift.length, 1);
  assert.equal(drift[0].anchor, 'const width = box.w * scale;');
  assert.equal(drift[0].found, 0);
  assert.deepEqual(drift[0].files, ['ops/ro-stack/dashboard/damage-fx-view.mjs']);
});

test('edits table: drift is reported through the enclosing file property', () => {
  const { drift } = check(EDIT_TABLE, world(VIEW_TEXT, APP_TEXT.replace('log: !eye', 'log: eye === false')));
  assert.deepEqual(drift.map((d) => d.files), [['ops/ro-stack/dashboard/app.js']]);
});

test('anchors in files the change did not touch are not this change\'s drift', () => {
  const w = world(VIEW_TEXT, APP_TEXT.replace('log: !eye', 'x'));
  assert.equal(check(EDIT_TABLE, w, { onlyFiles: new Set(['ops/ro-stack/dashboard/damage-fx-view.mjs']) }).drift.length, 0);
});

test('a doubled anchor is a warning by default and a failure with strictUnique', () => {
  const w = world(VIEW_TEXT + VIEW_TEXT, APP_TEXT);
  assert.equal(check(ROW_TABLE, w).drift.length, 0);
  assert.equal(check(ROW_TABLE, w, { strictUnique: true }).drift.length, 2);
});

test('parseArgs rejects unknown flags and reads the knobs', () => {
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
  const o = parseArgs(['--base', 'main', '--max-tests', '3', '--run-mutations']);
  assert.deepEqual([o.base, o.maxTests, o.runMutations], ['main', 3, true]);
});

test('end to end in a scratch git repo: PASS while anchors hold, FAIL (rc 1, names test + anchor) once the product moves on', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'affected-'));
  try {
    const g = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' });
    const put = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
    g('init', '-q', '-b', 'main');
    put('ops/ro-stack/dashboard/damage-fx-view.mjs', VIEW_TEXT);
    put('ops/ro-stack/dashboard/app.js', APP_TEXT);
    put('scripts/test-fixture-mutations.mjs', ROW_TABLE);
    put('scripts/archive/self-written/test-retired-mutations.mjs', ROW_TABLE); // retired (archived) mutation table: must never be checked
    g('add', '-A'); g('commit', '-q', '-m', 'base');
    g('checkout', '-q', '-b', 'feature');
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'g211-affected-check.mjs');
    const run = () => spawnSync(process.execPath, [script, '--repo', root, '--base', 'main', '--static-only', '--no-related'], { encoding: 'utf8' });
    put('ops/ro-stack/dashboard/damage-fx-view.mjs', VIEW_TEXT + '// harmless\n');
    g('commit', '-qam', 'harmless');
    let r = run();
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /AFFECTED_CHECK PASS failures=\[\]/);
    put('ops/ro-stack/dashboard/damage-fx-view.mjs', VIEW_TEXT.replace('box.w * scale', 'box.w * k'));
    r = run();
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /anchor drift scripts\/test-fixture-mutations\.mjs/);
    assert.match(r.stdout, /GONE\s+"const width = box\.w \* scale;"/);
    assert.match(r.stdout, /AFFECTED_CHECK FAIL failures=\["anchor-drift:test-fixture-mutations\.mjs"\]/);
    assert.doesNotMatch(r.stdout, /test-retired-mutations/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('push-sweep V8: a red check-flow-registry makes the pre-push check FAIL (named flow-registry); green lets it PASS', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'affected-flow-'));
  try {
    const g = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'pipe' });
    const put = (rel, text) => { mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); writeFileSync(path.join(root, rel), text); };
    g('init', '-q', '-b', 'main');
    put('scripts/check-flow-registry.mjs', 'process.exit(0);\n');
    put('README.md', 'base\n');
    g('add', '-A'); g('commit', '-q', '-m', 'base');
    g('checkout', '-q', '-b', 'feature');
    put('README.md', 'changed\n'); g('commit', '-qam', 'change');
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'g211-affected-check.mjs');
    const run = () => spawnSync(process.execPath, [script, '--repo', root, '--base', 'main', '--static-only', '--no-related'], { encoding: 'utf8' });
    let r = run();
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /\[PASS\] flow-registry/);
    put('scripts/check-flow-registry.mjs', 'console.error("UNREGISTERED_FLOW x"); process.exit(1);\n');
    r = run();
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /\[FAIL\] flow-registry/);
    assert.match(r.stdout, /UNREGISTERED_FLOW x/);
    assert.match(r.stdout, /AFFECTED_CHECK FAIL failures=\["flow-registry"\]/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
