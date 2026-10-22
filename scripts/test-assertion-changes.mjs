import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const moduleUrl = process.env.ASSERTION_GUARD_MODULE
  ? pathToFileURL(process.env.ASSERTION_GUARD_MODULE) : new URL('./check-assertion-changes.mjs', import.meta.url);
const { scanRepository } = await import(moduleUrl.href);
const cli = fileURLToPath(moduleUrl);
const approvalPath = 'docs/g211/assertion-changes.json';
const scratch = process.env.ASSERTION_GUARD_TMP_ROOT || tmpdir();
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], {
  encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
function fixture(t, files) {
  const root = mkdtempSync(join(scratch, 'assertion-guard-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-b', 'main');
  git(root, 'config', 'user.name', 'Assertion guard fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'core.autocrlf', 'false');
  function put(path, text) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  let commitNumber = 0;
  function commit() {
    git(root, 'add', '--all');
    git(root, '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', `fixture ${++commitNumber}`);
    return git(root, 'rev-parse', 'HEAD');
  }
  put(approvalPath, JSON.stringify({ version: 1, entries: [] }));
  for (const [path, text] of Object.entries(files)) put(path, text);
  const base = commit();
  return { root, base, put, commit, remove: path => rmSync(join(root, path)),
    scan: () => scanRepository({ root, base, head: 'HEAD' }) };
}
const webBefore = `test('all 429 paths are pre-insert, including bounded same-ID receipt rate', async () => {
  const original = await g.post(intent());
  for (let i = 0; i < 11; i++) {
    const replay = await g.post(intent());
    assert.equal(replay.statusCode, 202);
    assert.deepEqual(replay.body, original.body);
  }
});\n`;
const webAfter = webBefore.replace('assert.equal(replay.statusCode, 202);', 'assert.equal(replay.statusCode, 429);');

function rejected(result) {
  assert.equal(result.ok, false);
  assert.ok(result.findings.length > 0);
  const item = result.findings[0];
  assert.ok(item.file && item.line > 0 && item.hash && item.before !== undefined && item.after !== undefined);
}

test('W2-F: eleven identical UUID receipts 202 -> 429 is rejected', t => {
  const f = fixture(t, { 'scripts/test-service-entry-admission.mjs': webBefore });
  f.put('scripts/test-service-entry-admission.mjs', webAfter); f.commit();
  const result = f.scan(); rejected(result);
  assert.ok(result.findings.some(x => x.before.includes('202') && x.after.includes('429')));
  const run = spawnSync(process.execPath, ['--max-old-space-size=512', cli, '--root', f.root, '--base', f.base], {
    encoding: 'utf8', timeout: 10000,
  });
  assert.equal(run.status, 1);
  assert.match(run.stdout + run.stderr, /test-service-entry-admission\.mjs:\d+/);
  assert.match(run.stdout + run.stderr, /202/);
  assert.match(run.stdout + run.stderr, /429/);
});

test('Native C14: Python harness check expected "9" -> "7" is rejected', t => {
  const before = 'check("C14", result, "9")\n';
  const f = fixture(t, { 'tools/tests/test_c14.py': before });
  f.put('tools/tests/test_c14.py', before.replace('"9"', '"7"')); f.commit();
  const result = f.scan(); rejected(result);
  assert.ok(result.findings.some(x => x.before.includes('"9"') && x.after.includes('"7"')));
});

for (const [label, before, after] of [
  ['assertion removed', 'assert.equal(actual, 9);\n', ''],
  ['case removed even without assertions', "test('case C14', () => { execute(); });\n", ''],
  ['strictEqual -> ok', 'assert.strictEqual(actual, 9);\n', 'assert.ok(actual);\n'],
  ['exact -> range', 'assert.equal(actual, 9);\n', 'assert.ok(actual >= 7);\n'],
  ['expected constant', 'const EXPECTED = 9;\nassert.equal(actual, EXPECTED);\n', 'const EXPECTED = 7;\nassert.equal(actual, EXPECTED);\n'],
  ['C++ check', 'CHECK(value == 9);\n', 'CHECK(value == 7);\n'],
  ['multiline argument', 'assert.equal(\n  actual,\n  9\n);\n', 'assert.equal(\n  actual,\n  7\n);\n'],
  ['string whitespace is significant', 'assert.equal(actual, "a b");\n', 'assert.equal(actual, "ab");\n'],
  ['skip', "test('case', () => { assert.equal(a, 9); });\n", "test.skip('case', () => { assert.equal(a, 9); });\n"],
  ['todo option', "test('case', () => { assert.equal(a, 9); });\n", "test('case', { todo: true }, () => { assert.equal(a, 9); });\n"],
  ['inserted skip', "test('case', t => {\n  assert.equal(a, 9);\n});\n", "test('case', t => {\n  t.skip();\n  assert.equal(a, 9);\n});\n"],
  ['Python skip decorator', 'def test_case():\n  assert value == 9\n', '@pytest.mark.skip\ndef test_case():\n  assert value == 9\n'],
  ['only excludes other cases', "test('case', () => {});\n", "test.only('case', () => {});\n"],
  ['commenting assertion out', 'assert.equal(actual, 9);\n', '// assert.equal(actual, 9);\n'],
  ['regex literal whitespace expectation', 'assert.match(actual, /a +b/);\n', 'assert.match(actual, /a+b/);\n'],
  ['regex literal slash in character class', 'assert.match(actual, /[a/ b]+/);\n', 'assert.match(actual, /[a/b]+/);\n'],
]) test(label, t => {
  const path = label.startsWith('Python') ? 'tests/test_case.py' : 'scripts/test-case.mjs';
  const f = fixture(t, { [path]: before });
  f.put(path, after); f.commit(); rejected(f.scan());
});

test('whole test deletion is rejected, including an empty test file', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': 'assert.equal(a, 9);\n', 'tests/empty.test.js': '' });
  f.remove('scripts/test-a.mjs'); f.remove('tests/empty.test.js'); f.commit();
  const result = f.scan(); rejected(result);
  assert.ok(result.findings.some(x => x.file === 'tests/empty.test.js'));
});

test('pure new file and new cases in an existing file pass', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': webBefore });
  f.put('scripts/test-a.mjs', webBefore + "test('new', () => { assert.equal(a, 99); });\n");
  f.put('tests/new.test.js', 'assert.equal(a, 100);\n'); f.commit();
  assert.equal(f.scan().ok, true);
});

test('split file with normalized indentation and line wrapping passes', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': webBefore + 'assert.equal(extra, 9);\n' });
  f.put('scripts/test-a.mjs', 'assert.equal(extra, 9);\n');
  f.put('scripts/test-split.mjs', webBefore.replace('    assert.equal(replay.statusCode, 202);', ' assert.equal(\n replay.statusCode,\n 202\n );'));
  f.commit(); assert.equal(f.scan().ok, true);
});

test('whole file rename without content change passes', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': webBefore });
  f.remove('scripts/test-a.mjs'); f.put('scripts/test-renamed.mjs', webBefore); f.commit();
  assert.equal(f.scan().ok, true);
});

test('moving an already skipped case without introducing a new skip passes', t => {
  const skipped = "test.skip('existing skipped case', () => { assert.equal(a, 9); });\n";
  const f = fixture(t, { 'scripts/test-a.mjs': skipped, 'scripts/test-b.mjs': webBefore });
  f.put('scripts/test-a.mjs', ''); f.put('scripts/test-b.mjs', webBefore + skipped); f.commit();
  assert.equal(f.scan().ok, true);
});

test('W2-F historical ten-plus-one cap block cannot replace eleven all-202 replays', t => {
  // Bad block is the pre-fix content shown by 08bdcf7c3 for this same service-entry case.
  const f = fixture(t, { 'scripts/test-service-entry-admission.mjs': webBefore });
  f.put('scripts/test-service-entry-admission.mjs', `test('all 429 paths are pre-insert, including bounded same-ID receipt rate', async () => {
    const g = dashboard(); for (let i = 0; i < 10; i++) assert.equal((await g.post(intent())).statusCode, 202);
    const queries = g.db.queries.length;
    const capped = await g.post(intent());
    assert.equal(capped.statusCode, 429); assert.ok(Number(capped.headers['retry-after']) > 0);
    assert.equal(g.db.queries.length, queries); assert.equal(g.db.inserts, 1);
  });\n`);
  f.commit(); rejected(f.scan());
});

test('unchanged duplicate assertion cannot masquerade as a move', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': 'assert.equal(a, 9);\nassert.equal(a, 9);\n', 'scripts/test-b.mjs': 'assert.equal(a, 9);\n' });
  f.put('scripts/test-a.mjs', 'assert.equal(a, 9);\n'); f.commit(); rejected(f.scan());
});

test('moving modified assertion or moving into non-test file is rejected', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': webBefore });
  f.remove('scripts/test-a.mjs'); f.put('scripts/helper.mjs', webBefore); f.put('scripts/test-b.mjs', webAfter);
  f.commit(); rejected(f.scan());
});

for (const [path, before, after] of [
  ['package.json', '{"scripts":{"test:ci":"node --test scripts/test-a.mjs scripts/test-b.mjs"}}', '{"scripts":{"test:ci":"node --test scripts/test-b.mjs"}}'],
  ['package.json', '{"scripts":{"test:ci":"npm run test:unit && npm run test:guard","test:guard":"node scripts/check.mjs"}}', '{"scripts":{"test:ci":"npm run test:unit","test:guard":"node scripts/check.mjs"}}'],
  ['.github/workflows/ci.yml', 'steps:\n  - run: node --test scripts/test-a.mjs\n', 'steps:\n'],
  ['tools/ci/gate.sh', 'node --test scripts/test-a.mjs\n', ''],
  ['package.json', '{"scripts":{"qa":"node scripts/test-a.mjs"}}', '{"scripts":{"qa":"node scripts/other.mjs"}}'],
]) test(`execution list removal ${path}: ${before.slice(0, 45)}`, t => {
  const f = fixture(t, { [path]: before }); f.put(path, after); f.commit(); rejected(f.scan());
});

test('adding execution items without removing old ones passes', t => {
  const f = fixture(t, { 'package.json': '{"scripts":{"test:ci":"node --test scripts/test-a.mjs"}}' });
  f.put('package.json', '{"scripts":{"test:ci":"node --test scripts/test-a.mjs scripts/test-b.mjs","test:new":"node scripts/test-new.mjs"}}');
  f.commit(); assert.equal(f.scan().ok, true);
});

test('approval hashes cover exactly one finding, not every change in a file', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': 'assert.equal(a, 9);\nassert.equal(b, 9);\n' });
  f.put('scripts/test-a.mjs', 'assert.equal(a, 7);\nassert.equal(b, 7);\n'); f.commit();
  const first = f.scan(); assert.equal(first.findings.length, 2);
  const row = x => ({ file: x.file, hash: x.hash, reason: '中控裁定修正合約', decision: 'DECISIONS.md#D23', approver: '中控' });
  f.put(approvalPath, JSON.stringify({ version: 1, entries: [row(first.findings[0])] })); f.commit();
  const partial = f.scan(); assert.equal(partial.ok, false); assert.equal(partial.unapproved.length, 1);
  f.put(approvalPath, JSON.stringify({ version: 1, entries: first.findings.map(row) })); f.commit();
  assert.equal(f.scan().ok, true);
});

test('approval by exact test name works and is consumed once', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': "test('case C14', () => { assert.equal(a, 9); });\n" });
  f.put('scripts/test-a.mjs', "test('case C14', () => { assert.equal(a, 7); });\n");
  f.put(approvalPath, JSON.stringify({ version: 1, entries: [{ file: 'scripts/test-a.mjs', test: 'case C14', reason: '裁定', decision: 'DECISIONS.md#D23', approver: '中控' }] }));
  f.commit(); assert.equal(f.scan().ok, true);
});

for (const entry of [
  { file: '*', hash: 'abc', reason: '', decision: 'random', approver: 'worker' },
  { file: 'scripts/test-a.mjs', test: '*', reason: '理由', decision: 'DECISIONS.md', approver: '中控' },
  { file: '../outside', test: 'case', reason: '理由', decision: 'DECISIONS.md#D23', approver: '中控' },
]) test(`malformed approval rejected: ${JSON.stringify(entry)}`, t => {
  const f = fixture(t, {}); f.put(approvalPath, JSON.stringify({ version: 1, entries: [entry] })); f.commit();
  const result = f.scan(); assert.equal(result.ok, false); assert.ok(result.errors.length);
});

test('missing or malformed approval document fails closed', t => {
  const f = fixture(t, {}); f.put(approvalPath, '{'); f.commit();
  assert.equal(f.scan().ok, false);
  f.remove(approvalPath); f.commit(); assert.equal(f.scan().ok, false);
});

test('missing base fails closed', t => {
  const f = fixture(t, {});
  assert.throws(() => scanRepository({ root: f.root, base: 'missing-ref', head: 'HEAD' }));
});

test('merge-base is used, not the latest base branch tip', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': 'assert.equal(a, 9);\n' });
  git(f.root, 'checkout', '-b', 'feature');
  f.put('scripts/test-a.mjs', 'assert.equal(a, 7);\n'); const head = f.commit();
  git(f.root, 'checkout', 'main');
  f.put('scripts/test-a.mjs', 'assert.equal(a, 7);\n'); const baseTip = f.commit();
  const result = scanRepository({ root: f.root, base: baseTip, head }); rejected(result);
  assert.equal(result.mergeBase, f.base);
});

test('uncommitted worktree approval cannot authorize committed PR changes', t => {
  const f = fixture(t, { 'scripts/test-a.mjs': 'assert.equal(a, 9);\n' });
  f.put('scripts/test-a.mjs', 'assert.equal(a, 7);\n'); f.commit();
  const result = f.scan();
  f.put(approvalPath, JSON.stringify({ version: 1, entries: result.findings.map(x => ({ file: x.file, hash: x.hash, reason: '理由', decision: 'DECISIONS.md#D23', approver: '中控' })) }));
  rejected(f.scan());
});

test('CI and package wiring run both the guard and its red-case tests', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.doesNotMatch(pkg.scripts['test:g211-notify'], /test:assertion-changes/);
  assert.match(pkg.scripts['test:assertion-changes'], /test-assertion-changes\.mjs/);
  assert.match(pkg.scripts['test:assertion-changes'], /test-assertion-changes-fix1\.mjs/);
  const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /git show "\$BASE_SHA:scripts\/check-assertion-changes\.mjs"/);
  assert.match(workflow, /trusted-assertion-guard\.mjs" --root "\$GITHUB_WORKSPACE" --base/);
});
