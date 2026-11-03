import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {readNotifyRegistry} from './lib/notify-registry.mjs';

const registryRoot = new URL('./notify-registry/', import.meta.url);
const source = readFileSync(new URL('./lib/notify-registry.mjs', import.meta.url), 'utf8');
const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-registry-'));
  for (const group of ['existing', 'added']) mkdirSync(join(dir, group));
  return dir;
};

test('registry reader preserves explicit groups, duplicate registrations and canonical path order', () => {
  const dir = fixture();
  try {
    for (const [group, name] of [['existing', 'test-Z.mjs'], ['existing', 'test-a.mjs'],
      ['added', 'test-a.mjs'], ['added', 'run-orphan-mutations.mjs']])
      writeFileSync(join(dir, group, name + '.entry'), '');
    assert.deepEqual(readNotifyRegistry(dir), {
      existing: ['scripts/test-Z.mjs', 'scripts/test-a.mjs'],
      added: ['scripts/run-orphan-mutations.mjs', 'scripts/test-a.mjs'],
    });
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('registry reader rejects invalid marker names and directories instead of silently dropping data', () => {
  const dir = fixture();
  try {
    for (const name of ['test-a.mjs', 'test-a.txt.entry']) {
      const file = join(dir, 'added', name);
      writeFileSync(file, '');
      assert.throws(() => readNotifyRegistry(dir), /invalid notify registration/);
      rmSync(file);
    }
    const nested = join(dir, 'added', 'test-a.mjs.entry');
    mkdirSync(nested);
    assert.throws(() => readNotifyRegistry(dir), /invalid notify registration/);
  } finally {rmSync(dir, {recursive: true, force: true});}
});

test('registry reader mutations die, including deletion of the validation call line', {timeout: 30000}, () => {
  const mutations = [
    ['delete validation call line', /      assert\.ok\([^\n]+\);/, ''],
    ['delete registration push call line', /      registry\[group\]\.push\([^\n]+\);/, ''],
    ['remove file type guard', /entry\.isFile\(\)/, 'true'],
    ['remove filename guard', /\/\^\[\\w\.-\]\+\\\.mjs\\\.entry\$\/\.test\(entry\.name\)/, 'true'],
  ];
  for (const [name, pattern, replacement] of mutations) {
    assert.match(source, pattern, `mutation anchor: ${name}`);
    const changed = source.replace(pattern, replacement);
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, nextLoad) {
        const result = nextLoad(url, context);
        return url === ${JSON.stringify(new URL('./lib/notify-registry.mjs', import.meta.url).href)}
          ? {...result, source: ${JSON.stringify(changed)}} : result;
      }});`;
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=10000',
      '--test-name-pattern=^registry reader (preserves|rejects)', fileURLToPath(import.meta.url)],
    {encoding: 'utf8', timeout: 15000, env});
    assert.ifError(result.error);
    assert.equal(result.status, 1, `${name} must fail assertions, not crash: ${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /ERR_ASSERTION/);
    console.log(`KILLED: ${name}`);
  }
});

test('Git worktrees merge adjacent explicit registrations in either direction without a merge driver', {timeout: 30000}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-registry-merge-'));
  const repo = join(dir, 'repo');
  const path = 'scripts/notify-registry';
  const additions = ['test-notify-merge-a.mjs', 'test-notify-merge-b.mjs'];
  mkdirSync(repo);
  const git = (cwd, args) => {
    const result = spawnSync('git', ['-c', 'user.name=Registry test', '-c', 'user.email=registry-test@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
    {cwd, encoding: 'utf8', timeout: 10000});
    assert.ifError(result.error);
    assert.equal(result.status, 0, `git ${args.join(' ')}\n${result.stdout}${result.stderr}`);
    return result.stdout;
  };
  try {
    cpSync(registryRoot, join(repo, path), {recursive: true});
    git(repo, ['init', '--quiet']);
    git(repo, ['add', path]);
    git(repo, ['commit', '--quiet', '-m', 'real registry base']);
    const base = git(repo, ['rev-parse', 'HEAD']).trim();
    const worktrees = [join(dir, 'left'), join(dir, 'right')];
    for (let i = 0; i < 2; i++) {
      git(repo, ['worktree', 'add', '--quiet', '-b', `side-${i}`, worktrees[i], base]);
      const marker = `${path}/added/${additions[i]}.entry`;
      writeFileSync(join(worktrees[i], marker), '');
      git(worktrees[i], ['add', marker]);
      git(worktrees[i], ['commit', '--quiet', '-m', `add ${additions[i]}`]);
    }
    const heads = worktrees.map(wt => git(wt, ['rev-parse', 'HEAD']).trim());
    for (let i = 0; i < 2; i++) {
      const output = git(worktrees[i], ['merge', '--no-edit', heads[1 - i]]);
      const expected = readNotifyRegistry();
      expected.added.push(...additions.map(name => 'scripts/' + name));
      expected.added.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
      assert.deepEqual(readNotifyRegistry(join(worktrees[i], path)), expected,
        'all original rows and both additions survive exactly once');
      assert.deepEqual(git(worktrees[i], ['diff', '--name-only', base, 'HEAD']).trim().split('\n').sort(),
        additions.map(name => `${path}/added/${name}.entry`));
      console.log(`merge direction ${i}: ${output.trim()}`);
    }
    for (const worktree of worktrees) git(repo, ['worktree', 'remove', worktree]);
  } finally {
    // All worktrees belong to this isolated fixture repository; no shared dependencies.
    rmSync(dir, {recursive: true, force: true});
  }
});
