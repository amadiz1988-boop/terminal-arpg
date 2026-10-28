// G8L-211: tableInBase() (lib/g211-tt/base-ref.mjs) returns false ONLY when the base commit has no command table; an unresolvable base
// ref or any git failure throws (fail-closed, like loadBaseSnapshot). Runs the real module copied into a temporary git repo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const COPIED = ['scripts/lib/main-baseline.mjs', 'scripts/lib/g211-tt/base-ref.mjs', 'scripts/lib/g211-tt/ratchet.mjs',
  'scripts/lib/g211-tt/mutant.mjs', 'scripts/lib/g211-tt/deadlines.mjs'];
const TABLE = 'ops/ro-stack/command-table.mjs';
const CHILD = `import { tableInBase } from './scripts/lib/g211-tt/base-ref.mjs';
try { console.log(JSON.stringify({ value: tableInBase() })); } catch (error) { console.log(JSON.stringify({ error: error.message })); }
`;
const CATCH_ALL = /export const tableInBase = \(\) => \{[\s\S]*?\n\};/;
const OLD_BEHAVIOUR = "export const tableInBase = () => { try { const ref = baseRefName(); return refExists(ref) && gitShow(ref, TABLE) !== null; } catch { return false; } };";

// catchAll: the copied module (temp repo only) is turned back into the old swallow-everything behaviour
function fixture({ catchAll = false } = {}) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'base-ref-')); // long path: base-ref.mjs builds cwd from a percent-encoded URL pathname
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  git('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git('config', k, v);
  for (const rel of COPIED) {
    let text = readFileSync(join(here, '..', rel), 'utf8');
    if (catchAll && rel.endsWith('g211-tt/base-ref.mjs')) { assert.match(text, CATCH_ALL, 'mutation anchor moved: update with the helper'); text = text.replace(CATCH_ALL, OLD_BEHAVIOUR); }
    put(rel, text);
  }
  put('check.mjs', CHILD);
  put('other.txt', 'x'); git('add', '-A'); git('commit', '-q', '-m', 'no table'); const noTable = git('rev-parse', 'HEAD');
  put(TABLE, 'export const COMMAND_TABLE = [];\n'); git('add', '-A'); git('commit', '-q', '-m', 'table'); const withTable = git('rev-parse', 'HEAD');
  const run = ref => JSON.parse(execFileSync(process.execPath, ['check.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, G211_TT_BASE_REF: ref } }).trim().split('\n').at(-1));
  return { noTable, withTable, run, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
const MISSING = 'f'.repeat(40);

test('tableInBase: base resolves but has no table -> false; base has the table -> true', () => {
  const f = fixture();
  try {
    assert.deepEqual(f.run(f.noTable), { value: false });
    assert.deepEqual(f.run(f.withTable), { value: true });
  } finally { f.cleanup(); }
});
test('tableInBase: a base ref that cannot be resolved throws RATCHET_BASE_MISSING (never false)', () => {
  const f = fixture();
  try {
    for (const ref of [MISSING, 'no-such-branch']) {
      const result = f.run(ref);
      assert.match(result.error ?? '', /^RATCHET_BASE_MISSING:/, `ref ${ref}: ${JSON.stringify(result)}`);
    }
  } finally { f.cleanup(); }
});
test('MUTANT: tableInBase swallowing every error again is caught (unresolvable base would read as "no table")', () => {
  const f = fixture({ catchAll: true });
  try {
    assert.deepEqual(f.run(MISSING), { value: false }, 'the mutant really swallows');
    assert.deepEqual(f.run(f.withTable), { value: true });
  } finally { f.cleanup(); }
});
