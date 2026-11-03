import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parseNotifyRegistry} from './lib/notify-registry.mjs';

const root = new URL('../', import.meta.url);
const source = readFileSync(new URL('./lib/notify-registry.mjs', import.meta.url), 'utf8');

 test('registry parser preserves groups, duplicates and canonical path order after union', () => {
  const rows = '["added","scripts/test-z.mjs"]\r\n["existing","scripts/test-b.mjs"]\r\n' +
    '["added","scripts/test-a.mjs"]\r\n["existing","scripts/test-b.mjs"]\r\n';
  assert.deepEqual(parseNotifyRegistry(rows), {
    existing: ['scripts/test-b.mjs', 'scripts/test-b.mjs'],
    added: ['scripts/test-a.mjs', 'scripts/test-z.mjs'],
  });
  assert.deepEqual(parseNotifyRegistry('["added","scripts/test-a.mjs"]'), {
    existing: [], added: ['scripts/test-a.mjs'],
  });
});

test('registry parser rejects malformed JSON and invalid row shapes instead of dropping data', () => {
  for (const row of ['not json', '["added","scripts/test-a.mjs"]\n\n["added","b"]',
    '["unknown","a"]', '["added",7]', '["added","a","extra"]',
    '{"0":"added","1":"a","length":2}'])
    assert.throws(() => parseNotifyRegistry(row), undefined, row);
});

test('registry parser mutations are killed, including deletion of validation and insertion calls', {timeout: 30000}, () => {
  const mutations = [
    ['delete validation call', /  assert\.ok\([^\n]+\);/, ''],
    ['delete insertion call', /  registry\[group\]\.push\(file\);/, ''],
    ['delete sort call', /entries\.sort\(\)/, 'entries'],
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
    const result = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
      'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=10000',
      '--test-name-pattern=^registry parser (preserves|rejects)', fileURLToPath(import.meta.url)],
    {encoding: 'utf8', timeout: 15000});
    assert.ifError(result.error);
    assert.equal(result.status, 1, `${name} must fail assertions, not crash: ${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /ERR_ASSERTION/);
    console.log(`KILLED: ${name}`);
  }
});

test('Git worktrees merge adjacent registry additions automatically in either direction', {timeout: 30000}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-registry-merge-'));
  const repo = join(dir, 'repo');
  const registryPath = 'scripts/notify-registry.jsonl';
  const content = readFileSync(new URL(registryPath, root), 'utf8');
  const additions = ['scripts/test-notify-merge-a.mjs', 'scripts/test-notify-merge-b.mjs'];
  mkdirSync(join(repo, 'scripts'), {recursive: true});
  const git = (cwd, args, expected = 0) => {
    const result = spawnSync('git', ['-c', 'user.name=Registry test', '-c', 'user.email=registry-test@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
    {cwd, encoding: 'utf8', timeout: 10000});
    assert.ifError(result.error);
    assert.equal(result.status, expected, `git ${args.join(' ')}\n${result.stdout}${result.stderr}`);
    return result.stdout;
  };
  try {
    git(repo, ['init', '--quiet']);
    writeFileSync(join(repo, '.gitattributes'), readFileSync(new URL('.gitattributes', root)));
    writeFileSync(join(repo, registryPath), content);
    git(repo, ['add', '.gitattributes', registryPath]);
    git(repo, ['commit', '--quiet', '-m', 'registry base']);
    const base = git(repo, ['rev-parse', 'HEAD']).trim();
    const worktrees = [join(dir, 'left'), join(dir, 'right')];
    for (let i = 0; i < 2; i++) {
      git(repo, ['worktree', 'add', '--quiet', '-b', `side-${i}`, worktrees[i], base]);
      const rows = content.trimEnd().split('\n');
      const row = JSON.stringify(['added', additions[i]]);
      const index = rows.findIndex(value => value.startsWith('["added",') && value > row);
      assert.ok(index >= 0, 'fixture inserts at the real adjacent sorted position');
      rows.splice(index, 0, row);
      writeFileSync(join(worktrees[i], registryPath), rows.join('\n') + '\n');
      git(worktrees[i], ['add', registryPath]);
      git(worktrees[i], ['commit', '--quiet', '-m', `add ${additions[i]}`]);
    }
    const heads = worktrees.map(wt => git(wt, ['rev-parse', 'HEAD']).trim());
    for (let i = 0; i < 2; i++) {
      const output = git(worktrees[i], ['merge', '--no-edit', heads[1 - i]]);
      const merged = readFileSync(join(worktrees[i], registryPath), 'utf8');
      for (const line of merged.trimEnd().split('\n')) assert.equal(JSON.parse(line).length, 2);
      const expected = parseNotifyRegistry(content);
      expected.added.push(...additions);
      expected.added.sort();
      assert.deepEqual(parseNotifyRegistry(merged), expected, 'all original rows and both additions survive exactly once');
      console.log(`merge direction ${i}: ${output.trim()}`);
    }
  } finally {
    // All worktrees belong to this isolated fixture repository; no shared dependencies.
    rmSync(dir, {recursive: true, force: true});
  }
});
