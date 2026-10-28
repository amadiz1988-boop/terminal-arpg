// G8L-211: Web CI queues for an hour; the checked-out code is the refs/pull/N/merge commit made at trigger time, while origin/main
// has moved on by the time `fetch-depth: 0` runs. Guards that compare with "main's copy" must use the main commit the code was
// merged with (merge-base), not the tip (scripts/lib/main-baseline.mjs). Everything here runs in temporary git repos; the real
// tt-ratchet loader (lib/g211-tt/base-ref.mjs + ratchet.mjs) is copied into them and run as a child process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainBaselineSha } from './lib/main-baseline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const COPIED = ['scripts/lib/main-baseline.mjs', 'scripts/lib/g211-tt/base-ref.mjs', 'scripts/lib/g211-tt/ratchet.mjs',
  'scripts/lib/g211-tt/mutant.mjs', 'scripts/lib/g211-tt/deadlines.mjs'];
const TABLE = 'ops/ro-stack/command-table.mjs', REGISTERS = 'scripts/g211-tt/registers.mjs';

const TIP = "'merge-base', 'HEAD', tip";
const mutate = (text, rel) => {
  if (!rel.endsWith('main-baseline.mjs')) return text;
  assert.ok(text.includes(TIP), 'mutation anchor moved: update with the helper');
  return text.replace(TIP, "'rev-parse', '--verify', tip");
};
const row = (id, legacy = ['waits-native']) => ({ id, method: 'POST', path: `/api/${id}`, status: 'legacy', until: '2026-11-30', owner: 'J1', legacy });
const table = rows => `export const COMMAND_TABLE = ${JSON.stringify(rows)};\nexport const PACKAGE_DUE = { J1: { due: '2026-11-30' } };\nexport const REASON_OWNER = {};\n`;
const REGS = 'export const FIELD_GROUPS = [], CODE_GROUPS = [], PENDING = [], SERVER_ONLY = [], NOT_COMMAND_ROUTES = [];\n';
// the child: current = the working tree table, base = what the real loader returns
const CHILD = `import { loadBaseSnapshot } from './scripts/lib/g211-tt/base-ref.mjs';
import { snapshotOf, checkRatchet } from './scripts/lib/g211-tt/ratchet.mjs';
import { COMMAND_TABLE, PACKAGE_DUE, REASON_OWNER } from './ops/ro-stack/command-table.mjs';
import * as regs from './scripts/g211-tt/registers.mjs';
try {
  const current = snapshotOf(COMMAND_TABLE, { fields: regs.FIELD_GROUPS, codes: regs.CODE_GROUPS, pending: regs.PENDING, serverOnly: regs.SERVER_ONLY, queued: [] }, { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER });
  const { snapshot: base, source } = await loadBaseSnapshot();
  console.log(JSON.stringify({ source, failures: checkRatchet({ current, base, today: '2026-10-28' }) }));
} catch (error) { console.log(JSON.stringify({ error: error.message })); }
`;

// tipMutant: the copied helper (in the temp repo only) is turned back into the old behaviour, origin/main tip
function fixture(prRows, { tipMutant = false } = {}) {
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), 'main-baseline-')) // long path: base-ref.mjs builds cwd from a percent-encoded URL pathname (8.3 names with ~ break);
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
  git('init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git('config', k, v);
  for (const rel of COPIED) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); put(rel, tipMutant ? mutate(readFileSync(join(here, '..', rel), 'utf8'), rel) : readFileSync(join(here, '..', rel), 'utf8')); }
  put('check.mjs', CHILD); put(REGISTERS, REGS);
  const commit = (message) => { git('add', '-A'); git('commit', '-q', '-m', message); return git('rev-parse', 'HEAD'); };
  put(TABLE, table([row('a'), row('skill.automation')]));
  const m0 = commit('main M0');
  // the PR branches from M0 (touching an unrelated file, or adding its own legacy row) ...
  git('checkout', '-q', '-b', 'pr'); put('pr.txt', 'x'); if (prRows) put(TABLE, table(prRows));
  const pr = commit('PR head');
  // ... main moves on while CI is queued and retires skill.automation (PR433 in the incident) ...
  git('checkout', '-q', 'main'); put(TABLE, table([row('a')])); const m1 = commit('main M1');
  git('update-ref', 'refs/remotes/origin/main', m1);
  // ... and the run checks out the merge commit made at trigger time: M0 + PR head
  git('checkout', '-q', '--detach', m0); git('merge', '-q', '--no-ff', '-m', 'refs/pull/1/merge', pr);
  return { dir, git, m0, m1, pr, run: () => JSON.parse(execFileSync(process.execPath, ['check.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, G211_TT_BASE_REF: '' } }).trim().split('\n').at(-1)), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('queued CI: main moved on and dropped a row; the old merge commit is compared with the main commit it was merged with, so no false red', () => {
  const f = fixture(null);
  try {
    assert.equal(mainBaselineSha(f.dir), f.m0, 'baseline = merge-base, not the tip');
    assert.notEqual(f.m0, f.m1);
    const out = f.run();
    assert.equal(out.error, undefined, out.error);
    assert.equal(out.source, f.m0);
    assert.deepEqual(out.failures, []);
  } finally { f.cleanup(); }
});

test('queued CI: a PR that really adds a legacy row is still red against its merge-base', () => {
  const f = fixture([row('a'), row('skill.automation'), row('brand.new')]);
  try {
    const out = f.run();
    assert.equal(out.error, undefined, out.error);
    assert.ok(out.failures.some(line => line.startsWith('RATCHET_NEW_LEGACY:brand.new')), JSON.stringify(out));
  } finally { f.cleanup(); }
});

test('on main itself (merge-base = HEAD) the baseline is HEAD', () => {
  const f = fixture(null);
  try {
    f.git('checkout', '-q', '--detach', f.m1);
    assert.equal(mainBaselineSha(f.dir), f.m1);
  } finally { f.cleanup(); }
});

test('an unresolvable baseline fails closed, it never falls back to the tip', () => {
  const f = fixture(null);
  try {
    f.git('update-ref', '-d', 'refs/remotes/origin/main');
    assert.throws(() => mainBaselineSha(f.dir), /MAIN_BASELINE_UNRESOLVED/);
    const out = f.run();
    assert.match(out.error ?? '', /MAIN_BASELINE_UNRESOLVED/);
    // unrelated history: no merge-base either
    f.git('checkout', '-q', '--orphan', 'other'); f.git('commit', '-q', '--allow-empty', '-m', 'orphan');
    f.git('update-ref', 'refs/remotes/origin/main', f.m1);
    assert.throws(() => mainBaselineSha(f.dir), /MAIN_BASELINE_UNRESOLVED/);
  } finally { f.cleanup(); }
});

test('mutation: the helper turned back into the origin/main tip is caught (false RATCHET_NEW_LEGACY, and the baseline test above would be red)', () => {
  const f = fixture(null, { tipMutant: true });
  try {
    const out = f.run();
    assert.equal(out.source, f.m1, 'the mutant reads the tip');
    assert.ok(out.failures.some(line => line.startsWith('RATCHET_NEW_LEGACY:skill.automation')), JSON.stringify(out));
  } finally { f.cleanup(); }
});
