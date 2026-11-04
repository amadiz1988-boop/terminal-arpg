import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const repo = fileURLToPath(new URL('../', import.meta.url));
const generator = path.join(repo, 'scripts/build-ro-monster-private-asset-record.mjs');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9YQAAAAASUVORK5CYII=', 'base64');
const temporaryRoot = process.env.TEMP || process.env.TMP || 'E:/codex-task-data/g211-odin-scene-web/evidence/d2';
function fixture(t) {
  mkdirSync(temporaryRoot, {recursive: true});
  const dir = mkdtempSync(path.join(temporaryRoot, 'odin-monster-record-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const source = path.join(dir, 'source'), output = path.join(dir, 'record.json');
  mkdirSync(source);
  writeFileSync(path.join(source, 'poring.png'), png);
  const manifest = {schemaVersion: 1, sourceArchive: {name: 'data0.grf', sha256: 'a'.repeat(64)},
    monsters: {1002: {mobId: 1002, file: 'poring.png', sha256: sha256(png)}}};
  writeFileSync(path.join(source, 'manifest.json'), JSON.stringify(manifest) + '\n');
  const hooks = process.env.ODIN_MONSTER_ASSET_MUTANT ? ['--import', fileURLToPath(new URL('./fixtures/odin-monster-asset-mutation-hook.mjs', import.meta.url))] : [];
  const run = (...args) => spawnSync(process.execPath, ['--max-old-space-size=512', ...hooks, generator, '--source', source, '--out', output, ...args],
    {cwd: repo, encoding: 'utf8', timeout: 15000, windowsHide: true});
  return {source, output, run};
}

test('CLI records exact private bytes and --check detects a stale record without writing', {timeout: 30000}, t => {
  const f = fixture(t);
  const built = f.run('--execute');
  assert.equal(built.status, 0, built.stderr);
  const before = readFileSync(f.output);
  const record = JSON.parse(before);
  assert.equal(record.schema, 'odin-monster-actions-private-assets/1');
  assert.equal(record.publicRoot, '/ro/client/monster-actions/');
  assert.equal(record.fileCount, 2);
  assert.equal(record.pngCount, 1);
  assert.equal(record.files.find(row => row.path === 'poring.png').bytes, png.length);
  assert.equal(record.files.find(row => row.path === 'poring.png').sha256, sha256(png));
  assert.match(record.assetTreeSha256, /^[0-9a-f]{64}$/);
  assert.equal(f.run('--check').status, 0);
  // Whitespace changes are still different licensed-source bytes, not canonicalized away.
  writeFileSync(path.join(f.source, 'manifest.json'), readFileSync(path.join(f.source, 'manifest.json')) + '\n');
  const stale = f.run('--check');
  assert.equal(stale.status, 1, stale.stdout + stale.stderr);
  assert.match(stale.stderr, /MONSTER_ASSET_RECORD_STALE/);
  assert.deepEqual(readFileSync(f.output), before);
});

test('dry run preserves record, while atlas drift and extra files fail closed', {timeout: 30000}, t => {
  const f = fixture(t);
  assert.equal(f.run('--execute').status, 0);
  const before = readFileSync(f.output);
  assert.equal(f.run().status, 0);
  assert.deepEqual(readFileSync(f.output), before);
  writeFileSync(path.join(f.source, 'poring.png'), Buffer.concat([png, Buffer.from('drift')]));
  const drift = f.run('--check');
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /MONSTER_ATLAS_HASH_MISMATCH:poring.png/);
  writeFileSync(path.join(f.source, 'poring.png'), png);
  writeFileSync(path.join(f.source, 'unrecorded.png'), png);
  const extra = f.run('--execute');
  assert.equal(extra.status, 1);
  assert.match(extra.stderr, /MONSTER_ASSET_FILESET_MISMATCH/);
  assert.deepEqual(readFileSync(f.output), before);
});

test('missing source bytes never replace the record', {timeout: 30000}, t => {
  const f = fixture(t);
  assert.equal(f.run('--execute').status, 0);
  const before = readFileSync(f.output);
  rmSync(path.join(f.source, 'poring.png'));
  assert.equal(f.run('--execute').status, 1);
  assert.deepEqual(readFileSync(f.output), before);
});

if (!process.env.ODIN_MONSTER_ASSET_MUTANT) {
  test('memory-only mutations of check, atlas verification and inventory are killed', {timeout: 60000}, () => {
    for (const mutant of ['stale-check', 'atlas-hash', 'file-inventory']) {
      const run = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', fileURLToPath(import.meta.url)], {
        cwd: repo, encoding: 'utf8', timeout: 20000,
        env: {...process.env, NODE_TEST_CONTEXT: undefined, ODIN_MONSTER_ASSET_MUTANT: mutant},
        windowsHide: true,
      });
      assert.equal(run.status, 1, `${mutant} survived or tool error\n${run.stdout}\n${run.stderr}`);
      assert.match(run.stdout + run.stderr, /AssertionError/);
      assert.doesNotMatch(run.stdout + run.stderr, /MUTATION_ANCHOR_MISSING|SyntaxError/);
      console.log('KILLED ' + mutant);
    }
  });
}
