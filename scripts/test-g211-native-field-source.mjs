// The W6-D gate must inspect the same Native Git ref as the pin gate, not an unrelated checkout.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const gate = fileURLToPath(new URL('./test-g211-w6a-state-apply.mjs', import.meta.url));
const fields = ['phase', 'mode', 'owner', 'own', 'rstate', 'rev', 'arv', 'resident', 'hp', 'sp',
  'zeny', 'exp', 'lv', 'nxt', 'name', 'job', 'skp', 'farm', 'kills', 'grind', 'inv'];

function fixture() {
  const repo = mkdtempSync(join(tmpdir(), 'g211-native-field-source-'));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});
  git('init', '-q');
  const file = join(repo, 'tools/pa-command-contract/notify-fields.json');
  mkdirSync(join(repo, 'tools/pa-command-contract'), {recursive: true});
  const write = names => writeFileSync(file, JSON.stringify({fields: names.map(key => ({key}))}));
  const commit = () => {
    git('add', 'tools/pa-command-contract/notify-fields.json');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD').trim();
  };
  write(fields);
  git('update-ref', 'refs/remotes/origin/main', commit());
  write([...fields, 'deliberatelyuncovered']);
  git('update-ref', 'refs/heads/contract-v2', commit());
  write([...fields, 'deliberatelyUncovered']);
  git('update-ref', 'refs/heads/contract-mixed-case', commit());
  writeFileSync(file, '{bad JSON');
  git('update-ref', 'refs/heads/contract-bad-json', commit());
  for (const [ref, artifact] of [
    ['contract-no-fields', {}],
    ['contract-short', {fields: [{key: 'phase'}]}],
    ['contract-bad-key', {fields: [...fields.map(key => ({key})), {key: null}]}],
  ]) {
    writeFileSync(file, JSON.stringify(artifact));
    git('update-ref', `refs/heads/${ref}`, commit());
  }
  rmSync(file);
  git('update-ref', 'refs/heads/contract-missing', commit());
  // HEAD and the on-disk artifact deliberately disagree with origin/main.
  return repo;
}

function run(repo, ref) {
  const env = {...process.env, NATIVE_REPO: repo};
  delete env.NATIVE_REF;
  delete env.NODE_TEST_CONTEXT;
  if (ref) env.NATIVE_REF = ref;
  return spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-timeout=120000', '--test-name-pattern=^W6-D gate: Native glue fields', gate],
    {env, encoding: 'utf8', timeout: 20000, windowsHide: true});
}

test('W6-D defaults to Native origin/main even when HEAD and the checkout disagree', {timeout: 30000}, () => {
  const repo = fixture();
  try {
    const result = run(repo);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally { rmSync(repo, {recursive: true, force: true}); }
});

test('W6-D honors NATIVE_REF and still rejects an uncovered field', {timeout: 30000}, () => {
  const repo = fixture();
  try {
    const result = run(repo, 'contract-v2');
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /UNCOVERED_FIELD:deliberatelyuncovered/);
  } finally { rmSync(repo, {recursive: true, force: true}); }
});

for (const [ref, message] of [
  ['contract-mixed-case', /UNCOVERED_FIELD:deliberatelyUncovered/],
  ['contract-does-not-exist', /invalid object name/],
  ['contract-missing', /does not exist in/],
  ['contract-bad-json', /SyntaxError/],
  ['contract-no-fields', /ANCHOR:notify-fields fields/],
  ['contract-short', /ANCHOR:glue fields 1/],
  ['contract-bad-key', /ANCHOR:notify-fields key/],
]) {
  test(`W6-D rejects ${ref} without a source fallback`, {timeout: 30000}, () => {
    const repo = fixture();
    try {
      const result = run(repo, ref);
      assert.equal(result.error, undefined);
      assert.notEqual(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout + result.stderr, message);
    } finally { rmSync(repo, {recursive: true, force: true}); }
  });
}
