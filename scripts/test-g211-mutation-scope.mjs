// scripts/lib/mutation-scope.mjs on a real git repository: a pull request skips a mutation table only with proof that it touched none of its inputs; anything short of proof runs the table.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitIn, missingInputs, RECORD_HOOK, scopeDecision } from './lib/mutation-scope.mjs';
import { HOOK_INPUTS } from './lib/odin-fx-hook-mutants.mjs';

const folders = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });
const INPUTS = ['ops/engine.mjs', 'scripts/cases.mjs'], PR = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'main' };
function repo() {
  const cwd = mkdtempSync(join(tmpdir(), 'g211-scope-'));
  folders.push(cwd);
  const git = (...args) => {
    const child = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(child.status, 0, `git ${args.join(' ')}: ${child.stderr}`);
    return child.stdout.trim();
  };
  const write = (file, text = 'x') => { mkdirSync(join(cwd, file, '..'), { recursive: true }); writeFileSync(join(cwd, file), text); };
  const commit = message => { git('add', '-A'); git('commit', '-q', '-m', message); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main');
  for (const file of [...INPUTS, 'other.txt']) write(file);
  const base = commit('base');
  git('update-ref', 'refs/remotes/origin/main', base);
  git('checkout', '-q', '-b', 'pr');
  return { cwd, git, write, commit, base };
}
const decide = (cwd, env = PR, inputs = INPUTS) => scopeDecision({ inputs, cwd, env });

describe('scope decision', () => {
  it('a pull request that touched no input skips, and says how many files it did touch', () => {
    const r = repo();
    r.write('other.txt', 'y'); r.write('new/file.txt');
    r.commit('elsewhere');
    assert.deepEqual(decide(r.cwd), { skip: true, reason: 'not-touched', files: 2, touched: [] });
  });
  for (const input of INPUTS) it(`a pull request that touched ${input} runs`, () => {
    const r = repo();
    r.write(input, 'y');
    r.commit('input');
    assert.deepEqual(decide(r.cwd), { skip: false, reason: 'touched', files: 1, touched: [input] });
  });
  it('deleting an input and renaming one away both count as touching it', () => {
    const r = repo();
    r.git('rm', '-q', INPUTS[0]);
    r.git('mv', INPUTS[1], 'scripts/renamed.mjs');
    r.commit('moved');
    assert.deepEqual(decide(r.cwd).touched.sort(), [...INPUTS].sort());
  });
  it('only what the pull request itself changed counts: main moving on touching an input does not', () => {
    const r = repo();
    r.write('other.txt', 'y');
    r.commit('elsewhere');
    r.git('checkout', '-q', 'main');
    r.write(INPUTS[0], 'y');
    r.git('update-ref', 'refs/remotes/origin/main', r.commit('on main'));
    r.git('checkout', '-q', 'pr');
    assert.equal(decide(r.cwd).skip, true);
  });
  it('the merge commit CI really checks out is judged by the pull request\'s changes', () => {
    const r = repo();
    r.write(INPUTS[0], 'y');
    r.commit('input');
    r.git('checkout', '-q', 'main');
    r.write('other.txt', 'y');
    r.git('update-ref', 'refs/remotes/origin/main', r.commit('on main'));
    r.git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
    assert.deepEqual(decide(r.cwd).touched, [INPUTS[0]]);
  });
  it('a clean merge commit of an untouched pull request still skips', () => {
    const r = repo();
    r.write('other2.txt', 'y');
    r.commit('elsewhere');
    r.git('checkout', '-q', 'main');
    r.write(INPUTS[0], 'y');
    r.git('update-ref', 'refs/remotes/origin/main', r.commit('on main'));
    r.git('merge', '-q', '--no-ff', '-m', 'merge', 'pr');
    assert.equal(decide(r.cwd).skip, true);
  });
});
describe('anything short of proof runs the table', () => {
  const FAIL = { ok: false, out: '' }, OK = out => ({ ok: true, out });
  const scripted = (shallow, base, diff) => (...args) => (args[0] === 'rev-parse' ? shallow : args[0] === 'merge-base' ? base : diff);
  const CASES = [
    ['a push', { GITHUB_EVENT_NAME: 'push', GITHUB_BASE_REF: '' }, scripted(OK('false'), OK('a'), OK('other\0')), 'not-a-pull-request'],
    ['no event at all, as on a workstation', {}, scripted(OK('false'), OK('a'), OK('other\0')), 'not-a-pull-request'],
    ['no base branch', { GITHUB_EVENT_NAME: 'pull_request' }, scripted(OK('false'), OK('a'), OK('other\0')), 'no-base-ref'],
    ['a shallow clone', PR, scripted(OK('true'), OK('a'), OK('other\0')), 'shallow-or-unknown'],
    ['git not able to say whether it is shallow', PR, scripted(FAIL, OK('a'), OK('other\0')), 'shallow-or-unknown'],
    ['no merge base', PR, scripted(OK('false'), FAIL, OK('other\0')), 'no-merge-base'],
    ['an empty merge base', PR, scripted(OK('false'), OK('  '), OK('other\0')), 'no-merge-base'],
    ['a diff that fails', PR, scripted(OK('false'), OK('a'), FAIL), 'diff-failed'],
    ['an empty diff', PR, scripted(OK('false'), OK('a'), OK('')), 'empty-diff'],
    // Review R3 MINOR-4 s-git-exit-ignored: a part of the list is no list.
    ['a diff that fails after printing part of its list', PR, scripted(OK('false'), OK('a'), { ok: false, out: 'other.txt\0' }), 'diff-failed'],
  ];
  for (const [label, env, git, reason] of CASES) it(label, () => {
    assert.deepEqual(scopeDecision({ inputs: INPUTS, cwd: '.', env, git }), { skip: false, reason, files: 0, touched: [] });
  });
  it('a real shallow clone', () => {
    const r = repo();
    r.write('other.txt', 'y');
    r.commit('elsewhere');
    const shallow = mkdtempSync(join(tmpdir(), 'g211-scope-shallow-'));
    folders.push(shallow);
    const child = spawnSync('git', ['clone', '-q', '--depth=1', '--no-single-branch', `file://${r.cwd.replaceAll('\\', '/')}`, shallow], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(decide(shallow).reason, 'shallow-or-unknown');
  });
  it('real git that exits non-zero is not ok, whatever it printed', () => {
    const r = repo();
    r.write(INPUTS[0], 'y');
    r.commit('input');
    const answer = gitIn(r.cwd)('diff', '--exit-code', '--name-only', r.base);
    assert.equal(answer.out.trim(), INPUTS[0], 'git printed the list');
    assert.equal(answer.ok, false, 'and exited 1, so the list does not count');
  });
  it('a real repository with no origin/main', () => {
    const r = repo();
    r.git('update-ref', '-d', 'refs/remotes/origin/main');
    r.write('other.txt', 'y');
    r.commit('elsewhere');
    assert.equal(decide(r.cwd).reason, 'no-merge-base');
  });
});
describe('the input list', () => {
  const root = join(tmpdir(), 'g211-root');
  const loaded = name => join(root, name);
  it('a loaded file the list leaves out is named, whichever loader read it, once', () => {
    const list = ['scripts/a.mjs'];
    const url = `file:///${loaded('scripts/url.mjs').replaceAll('\\', '/').replace(/^\//, '')}?v=1`;
    assert.deepEqual(missingInputs({ loaded: [loaded('scripts/a.mjs'), loaded('scripts/b.mjs'), loaded('scripts/b.mjs'), url], inputs: list, root }), ['scripts/b.mjs', 'scripts/url.mjs']);
  });
  it('third-party code, Node\'s own modules and what lies outside the repository are not inputs', () => {
    assert.deepEqual(missingInputs({ loaded: [loaded('node_modules/x/y.js'), 'node:fs', 'data:text/javascript,1', join(tmpdir(), 'elsewhere.js'), root], inputs: [], root }), []);
  });
  it('an empty list misses everything loaded; a complete one nothing', () => {
    const files = ['ops/a.js', 'scripts/b.mjs'];
    assert.deepEqual(missingInputs({ loaded: files.map(loaded), inputs: [], root }), files);
    assert.deepEqual(missingInputs({ loaded: files.map(loaded), inputs: files, root }), []);
  });
  // Review R3 MINOR-3 (s-record-no-readfile, s-record-no-loader, s-record-nothing-written): the recorder itself, in a real child.
  it('the recorder writes what a child loaded, through the module loader and through readFileSync', () => {
    const dir = mkdtempSync(join(tmpdir(), 'g211-record-'));
    folders.push(dir);
    writeFileSync(join(dir, 'b.mjs'), 'export const b = 1;\n');
    writeFileSync(join(dir, 'c.txt'), 'c\n');
    writeFileSync(join(dir, 'a.mjs'), "import fs from 'node:fs';\nimport './b.mjs';\nfs.readFileSync(new URL('./c.txt', import.meta.url), 'utf8');\n");
    const log = join(dir, 'loaded.txt');
    const child = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(RECORD_HOOK)}`, join(dir, 'a.mjs')],
      { encoding: 'utf8', windowsHide: true, timeout: 60000, env: { ...process.env, G211_LOADED_FILES: log } });
    assert.equal(child.status, 0, child.stderr);
    const seen = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(item => item.replaceAll('\\', '/'));
    assert.ok(seen.some(item => item.startsWith('file:') && item.endsWith('/b.mjs')), `the module loader was recorded: ${seen}`);
    assert.ok(seen.some(item => !item.startsWith('file:') && item.endsWith('/c.txt')), `readFileSync was recorded: ${seen}`);
  });
  it('the FX-HOOK list names only files that are in the repository, once each', () => {
    const repoRoot = fileURLToPath(new URL('../', import.meta.url));
    assert.equal(new Set(HOOK_INPUTS).size, HOOK_INPUTS.length);
    const child = spawnSync('git', ['ls-files', '--', ...HOOK_INPUTS], { cwd: repoRoot, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.equal(child.status, 0);
    assert.deepEqual(child.stdout.trim().split('\n').sort(), [...HOOK_INPUTS].sort());
  });
});
