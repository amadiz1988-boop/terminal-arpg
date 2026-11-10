import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// Expectation: g211-ops-place-design DESIGN.md §2.2 item 5 and LESSONS 11/10 deploy-1110: a path listed in the
// target's ops/ro-stack/deploy-211/ops-lifecycle-scripts.json is OPS (placed by deploy-211 as an ops item), whatever
// it would otherwise be (ro-stack.ps1 is SERVER, #608's scripts were TOOL); an unlisted ops script stays TOOL.
// The fixture repo borrows this checkout's objects (alternates) so the real runtime graph is the input; only the
// listed paths and the registry change. Git-only, no checkout, no Production.
const root = fileURLToPath(new URL('../', import.meta.url));
const command = path.join(root, 'scripts/make-web-manifest.mjs');
const REGISTRY = 'ops/ro-stack/deploy-211/ops-lifecycle-scripts.json';
const git = (repo, args, input, env = {}) => execFileSync('git', ['-C', repo, ...args], {
  encoding:'utf8', windowsHide:true, input, maxBuffer:64 << 20,
  env:{...process.env, GIT_AUTHOR_NAME:'Manifest fixture', GIT_AUTHOR_EMAIL:'fixture@example.invalid',
    GIT_COMMITTER_NAME:'Manifest fixture', GIT_COMMITTER_EMAIL:'fixture@example.invalid', ...env},
}).trim();

function fixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'web-manifest-ops-'));
  t.after(() => fs.rmSync(repo, {recursive:true, force:true}));
  git(repo, ['init', '-q']);
  const objects = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']), 'objects');
  fs.writeFileSync(path.join(repo, '.git/objects/info/alternates'), objects + '\n');
  const index = path.join(repo, '.git/fixture.index');
  // changes: {path: text | null}; null removes the path.
  const commit = (tree, changes, parent) => {
    git(repo, ['read-tree', tree], undefined, {GIT_INDEX_FILE:index});
    for (const [file, text] of Object.entries(changes)) {
      if (text === null) { git(repo, ['update-index', '--force-remove', file], undefined, {GIT_INDEX_FILE:index}); continue; }
      const blob = git(repo, ['hash-object', '-w', '--stdin'], text);
      git(repo, ['update-index', '--add', '--cacheinfo', `100644,${blob},${file}`], undefined, {GIT_INDEX_FILE:index});
    }
    const next = git(repo, ['write-tree'], undefined, {GIT_INDEX_FILE:index});
    return git(repo, ['commit-tree', next, ...(parent ? ['-p', parent] : []), '-m', 'fixture']);
  };
  const head = git(root, ['rev-parse', 'HEAD^{tree}']);
  return {repo, commit, head};
}
function manifest(repo, target, base) {
  const child = spawnSync(process.execPath, ['--max-old-space-size=1024', command, target, base], {
    encoding:'utf8', windowsHide:true, timeout:120_000, maxBuffer:8 << 20, env:{...process.env, REPO:repo},
  });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr);
  return new Map(child.stdout.trim().split('\n').slice(1).map(line => line.split('\t')).map(row => [row[2], row[0]]));
}
const registry = scripts => JSON.stringify({scripts}) + '\n';
const edit = name => `# fixture edit of ${name}\r\n`;

test('registered ops scripts are OPS (even a SERVER launcher); an unlisted ops script stays TOOL', {timeout:180_000}, t => {
  const f = fixture(t);
  const base = f.commit(f.head, {[REGISTRY]:null});
  const target = f.commit(f.head, {
    [REGISTRY]:registry(['restart-map.ps1', 'ro-stack.ps1']),
    'ops/ro-stack/restart-map.ps1':edit('restart-map.ps1'),
    'ops/ro-stack/ro-stack.ps1':edit('ro-stack.ps1'),
    'ops/ro-stack/restart-group.ps1':edit('restart-group.ps1'),
    'ops/ro-stack/runtime-guard.ps1':edit('runtime-guard.ps1'),
  }, base);
  const rows = manifest(f.repo, target, base);
  assert.equal(rows.get('ops/ro-stack/restart-map.ps1'), 'OPS');
  assert.equal(rows.get('ops/ro-stack/ro-stack.ps1'), 'OPS');
  assert.equal(rows.get('ops/ro-stack/restart-group.ps1'), 'TOOL', 'not in the target registry');
  assert.equal(rows.get('ops/ro-stack/runtime-guard.ps1'), 'TOOL', 'KEEP script is never OPS');
});

test('the target snapshot decides: a registry only in the base marks nothing OPS', {timeout:180_000}, t => {
  const f = fixture(t);
  const base = f.commit(f.head, {[REGISTRY]:registry(['restart-map.ps1', 'ro-stack.ps1'])});
  const target = f.commit(f.head, {
    [REGISTRY]:null,
    'ops/ro-stack/restart-map.ps1':edit('restart-map.ps1'),
    'ops/ro-stack/ro-stack.ps1':edit('ro-stack.ps1'),
  }, base);
  const rows = manifest(f.repo, target, base);
  assert.equal(rows.get('ops/ro-stack/restart-map.ps1'), 'TOOL');
  assert.equal(rows.get('ops/ro-stack/ro-stack.ps1'), 'SERVER');
});
