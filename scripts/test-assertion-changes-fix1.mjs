import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';

const moduleUrl = process.env.ASSERTION_GUARD_MODULE
  ? pathToFileURL(process.env.ASSERTION_GUARD_MODULE) : new URL('./check-assertion-changes.mjs', import.meta.url);
const { scanRepository } = await import(moduleUrl.href);
const approvalPath = 'docs/g211/assertion-changes.json';
const path = 'scripts/test-a.mjs';
const a = "test('first', () => {\n  assert.equal(status, 409);\n});\n";
const b = "test('second', () => {\n  assert.equal(status, 409);\n});\n";
const c = "test('third', () => {\n  assert.equal(status, 409);\n});\n";
const command = files => JSON.stringify({ scripts: { 'test:ci': `node --test ${files.join(' ')}` } });
function fixture(t, files = {}) {
  const root = mkdtempSync(join(process.env.ASSERTION_GUARD_TMP_ROOT || tmpdir(), 'assert-fix1-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'fixture');
  git('config', 'user.email', 'fixture@example.invalid'); git('config', 'core.autocrlf', 'false');
  const put = (file, text) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); };
  const commit = () => { git('add', '--all'); git('-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'fixture'); return git('rev-parse', 'HEAD'); };
  put(approvalPath, '{"version":1,"entries":[]}');
  for (const [file, text] of Object.entries(files)) put(file, text);
  const base = commit();
  return { root, base, put, commit, git, remove: file => rmSync(join(root, file)),
    scan: () => scanRepository({ root, base, head: 'HEAD' }) };
}

for (const [label, change] of [
  ['if wrapper', text => text.replace('  assert.', '  if (process.env.NEVER_SET) {\n  assert.').replace('\n});', '\n  }\n});')],
  ['early return', text => text.replace('  assert.', '  if (!process.env.NEVER_SET) return;\n  assert.')],
  ['unconditional return', text => text.replace('  assert.', '  return;\n  assert.')],
  ['assert overwrite', text => 'assert.equal = () => {};\n' + text],
  ['helper overwrite', text => text.replace('  assert.', '  verdict = () => true;\n  assert.')],
]) test(`fix1 bypass ${label}`, t => {
  const before = 'let verdict = () => false;\n' + a;
  const f = fixture(t, { [path]: before }); f.put(path, change(before)); f.commit();
  const result = f.scan(); assert.equal(result.ok, false); assert.ok(result.findings.length > 0);
});

for (const bypass of [' || true', '; exit 0', ' --test-skip-pattern=first', ' --test-name-pattern=second', ' --test-only']) {
  test(`fix1 command bypass ${bypass}`, t => {
    const f = fixture(t, { [path]: a, 'package.json': command([path]) });
    f.put('package.json', JSON.stringify({ scripts: { 'test:ci': `node --test ${path}${bypass}` } })); f.commit();
    assert.equal(f.scan().ok, false);
  });
}

for (const [label, files] of [
  ['rename', { 'scripts/test-renamed.mjs': a + b + c }],
  ['split two', { 'scripts/test-b.mjs': a, 'scripts/test-c.mjs': b + c }],
  ['split three and reorder', { 'scripts/test-b.mjs': c, 'scripts/test-c.mjs': a, 'scripts/test-d.mjs': b }],
]) test(`fix1 registered move ${label}`, t => {
  const f = fixture(t, { [path]: a + b + c, 'package.json': command([path]) });
  f.remove(path);
  for (const [file, text] of Object.entries(files)) f.put(file, text);
  f.put('package.json', command(Object.keys(files))); f.commit();
  const result = f.scan(); assert.deepEqual(result.findings, []); assert.equal(result.ok, true);
});

test('fix1 move with duplicated imports and helpers passes', t => {
  const header = "import assert from 'node:assert/strict';\nconst helper = () => { return 409; };\n";
  const f = fixture(t, { [path]: header + a + b + c, 'package.json': command([path]) });
  f.remove(path);
  for (const [i, text] of [c, a, b].entries()) f.put(`scripts/test-part${i}.mjs`, header + text);
  f.put('package.json', command([0, 1, 2].map(i => `scripts/test-part${i}.mjs`))); f.commit();
  assert.equal(f.scan().ok, true);
});

test('fix1 move not registered in original suite is rejected', t => {
  const f = fixture(t, { [path]: a, 'package.json': command([path]) });
  f.remove(path); f.put('scripts/test-b.mjs', a); f.commit(); assert.equal(f.scan().ok, false);
});

test('fix1 move registered only in different suite is rejected', t => {
  const f = fixture(t, { [path]: a, 'package.json': command([path]) });
  f.remove(path); f.put('scripts/test-b.mjs', a);
  f.put('package.json', JSON.stringify({ scripts: { 'test:ci': 'node --test', 'test:unused': 'node --test scripts/test-b.mjs' } }));
  f.commit(); assert.equal(f.scan().ok, false);
});

test('fix1 repeated assertion uses diff position and actual test name', t => {
  const f = fixture(t, { [path]: a + b + c });
  f.put(path, '// inserted header shifts all lines\n' + a.replace('409', '429') + b + c); f.commit();
  const result = f.scan();
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].line, 2);
  assert.equal(result.findings[0].test, 'first');
  assert.match(result.findings[0].after, /429/);
});

test('fix1 option object does not erase the actual test name', t => {
  const before = "test('with options', { timeout: 1000 }, () => {\n  assert.equal(status, 409);\n});\n";
  const f = fixture(t, { [path]: before }); f.put(path, before.replace('409', '429')); f.commit();
  const result = f.scan(); assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].test, 'with options'); assert.equal(result.findings[0].line, 2);
});

test('fix1 same-case repeated assertion uses diff hunk instead of multiset order', t => {
  const repeated = "test('same', () => {\n  assert.equal(status, 409);\n  act();\n  assert.equal(status, 409);\n  act();\n  assert.equal(status, 409);\n});\n";
  const f = fixture(t, { [path]: repeated });
  f.put(path, '// shift\n' + repeated.replace('409', '429')); f.commit();
  const result = f.scan(); assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].line, 2); assert.equal(result.findings[0].test, 'same');
});

test('fix1 reordering cases and changing one repeated assertion preserves identity', t => {
  const f = fixture(t, { [path]: a + b + c });
  f.put(path, c + b + a.replace('409', '429')); f.commit();
  const result = f.scan(); assert.equal(result.ok, false);
  assert.ok(result.findings.some(x => x.line === 2 && x.test === 'first' && /429/.test(x.after)));
});

for (const [label, before, after] of [
  ['trailing comma', 'assert.equal(actual, 409);\n', 'assert.equal(actual, 409,);\n'],
  ['quote style', "assert.equal(actual, 'a b');\n", 'assert.equal(actual, "a b");\n'],
  ['escaped quote style', "assert.equal(actual, 'it\\\'s fine');\n", 'assert.equal(actual, "it\'s fine");\n'],
]) test(`fix1 format ${label}`, t => {
  const f = fixture(t, { [path]: before }); f.put(path, after); f.commit(); assert.equal(f.scan().ok, true);
});

test('fix1 moved case cannot hide inside a newly added file-level if', t => {
  const f = fixture(t, { [path]: a, 'package.json': command([path]) });
  f.remove(path); f.put('scripts/test-b.mjs', 'if (process.env.NEVER_SET) {\n' + a + '}\n');
  f.put('package.json', command(['scripts/test-b.mjs'])); f.commit(); assert.equal(f.scan().ok, false);
});

test('fix1 moved case cannot add a skip in its new file', t => {
  const f = fixture(t, { [path]: a, 'package.json': command([path]) });
  f.remove(path); f.put('scripts/test-b.mjs', a.replace('  assert.', '  t.skip();\n  assert.'));
  f.put('package.json', command(['scripts/test-b.mjs'])); f.commit(); assert.equal(f.scan().ok, false);
});

test('fix1 historical approval rows do not poison unrelated PRs', t => {
  const row = { file: path, test: 'past', reason: '裁定', decision: 'DECISIONS.md#D23', approver: '中控' };
  const f = fixture(t, { [approvalPath]: JSON.stringify({ version: 1, entries: [row] }), [path]: a });
  f.put(path, a + b); f.commit(); assert.equal(f.scan().ok, true);
});

test('fix1 unused approval is visible and fails closed', t => {
  const f = fixture(t);
  f.put(approvalPath, JSON.stringify({ version: 1, entries: [{ file: path, test: 'unused', reason: '裁定', decision: 'DECISIONS.md#D23', approver: '中控' }] })); f.commit();
  const result = f.scan(); assert.equal(result.ok, false); assert.ok(result.errors.some(x => /unused/i.test(x)));
  const run = spawnSync(process.execPath, ['--max-old-space-size=512', fileURLToPath(moduleUrl), '--root', f.root, '--base', f.base], { encoding: 'utf8', timeout: 10000 });
  assert.equal(run.status, 1); assert.match(run.stdout, /APPROVAL-LIST-CHANGED/); assert.match(run.stdout, /unused/);
});

test('fix1 workflow expression fallback is not a shell bypass', t => {
  const before = 'steps:\n  - run: node --test scripts/test-a.mjs\n';
  const f = fixture(t, { '.github/workflows/ci.yml': before });
  f.put('.github/workflows/ci.yml', 'env:\n  HEAD: ${{ github.event.pull_request.head.sha || github.sha }}\n' + before);
  f.commit(); assert.equal(f.scan().ok, true);
});

test('fix1 workflow shell bypass remains rejected', t => {
  const before = 'steps:\n  - run: node --test scripts/test-a.mjs\n';
  const f = fixture(t, { '.github/workflows/ci.yml': before });
  f.put('.github/workflows/ci.yml', before.trimEnd() + ' || true\n'); f.commit();
  assert.equal(f.scan().ok, false);
});

test('fix1 approval deletion is visible even when remaining document is valid', t => {
  const f = fixture(t); f.put(approvalPath, '{"version":1,"entries":[],"note":"review me"}'); f.commit();
  const result = f.scan(); assert.equal(result.approvalChanges.length, 2);
});

test('fix1 long suite executes without shell command line expansion and propagates failures', t => {
  const runner = fileURLToPath(new URL('./run-ci-suite.mjs', import.meta.url));
  const f = fixture(t, { 'package.json': JSON.stringify({ scripts: { 'test:long': 'node scripts/probe.mjs ' + Array.from({ length: 1200 }, (_, i) => `argument-${i}`).join(' ') } }),
    'scripts/probe.mjs': "if (process.argv.length !== 1202) process.exit(7); console.log('LONG_SUITE_RAN');\n" });
  const run = spawnSync(process.execPath, ['--max-old-space-size=512', runner, '--root', f.root, '--script', 'test:long'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(run.status, 0, run.stdout + run.stderr); assert.match(run.stdout, /LONG_SUITE_RAN/);
  f.put('scripts/probe.mjs', 'process.exit(7);\n');
  const bad = spawnSync(process.execPath, [runner, '--root', f.root, '--script', 'test:long'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(bad.status, 7);
});

test('fix1 suite runner rejects shell bypasses instead of executing them', t => {
  const runner = fileURLToPath(new URL('./run-ci-suite.mjs', import.meta.url));
  const f = fixture(t, { 'package.json': JSON.stringify({ scripts: { 'test:bad': 'node missing.mjs || true' } }) });
  const run = spawnSync(process.execPath, [runner, '--root', f.root, '--script', 'test:bad'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(run.status, 1); assert.match(run.stderr, /unsupported|Unsupported/);
});
