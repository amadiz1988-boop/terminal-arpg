// Repository-only metadata regression. No private assets, services or historical helpers are opened.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {it} from 'vitest';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const script = join(repo, 'scripts/build-odin-a0v3-private-asset-record.mjs');
const sourceFile = join(repo, 'docs/project-control/odin-a0v3-private-assets.source.json');
const recordFile = join(repo, 'docs/project-control/odin-a0v3-private-assets.json');
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const run = (...args: string[]) => spawnSync(process.execPath, ['--max-old-space-size=128', script, ...args], {
  cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024,
});
function temporary(test: (dir: string) => void) {
  const base = process.env.G211_TEST_TMP_ROOT || join(tmpdir(), 'odin-a0v3-private-record-tests');
  mkdirSync(base, {recursive: true});
  const dir = mkdtempSync(join(base, 'record-generator-test-'));
  try { test(dir); } finally { rmSync(dir, {recursive: true, force: true}); }
}

it('checks the tracked record from repository metadata, with exact historical hashes and the recorded deployment authorization', () => {
  const sourceBytes = readFileSync(sourceFile), source = JSON.parse(sourceBytes.toString());
  const recordBytes = readFileSync(recordFile), record = JSON.parse(recordBytes.toString());
  const result = run('--check');
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).recordSha256, sha(recordBytes));
  assert.equal(JSON.parse(result.stdout).assetsRevalidated, false);
  assert.equal(record.generator.sourceManifestSha256, sha(sourceBytes));
  assert.equal(record.generator.repositoryHelperSha256, sha(readFileSync(script)));
  for (const [key, value] of Object.entries(source.historicalGenerator)) assert.equal(record.generator[key], value);
  assert.equal(record.dep2.sha256, 'a583b01db054e84b703305e6143f8cfe476d268dc48cdf98ed20854e6ba4265b');
  assert.equal(record.root.sha256, '048b62cc9cb286f5c079a3ec0136e68f1a71f7f63e1a2ee10e3aaf43d7c3c716');
  assert.equal(record.root.bytes, 7028);
  assert.equal(record.fileCount, 62975);
  assert.equal(record.totalBytes, 362005455);
  assert.equal(record.notDeployed, false);
  assert.equal(record.deployable, true);
  assert.ok(!Object.hasOwn(source.dep2, 'files'));
  assert.ok(!/outputRoot|[A-Z]:[\\/]|\/extract\//.test(sourceBytes.toString()));
  assert.deepEqual(readFileSync(recordFile), recordBytes, '--check never writes');
}, 30_000);

it('dry-runs without writing and regenerates identical bytes on repeated execution', () => temporary(dir => {
  const out = join(dir, 'record.json');
  const dry = run('--out', out);
  assert.ifError(dry.error);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).mode, 'DRY_RUN');
  assert.throws(() => readFileSync(out), {code: 'ENOENT'});
  for (let i = 0; i < 2; i++) {
    const generated = run('--execute', '--out', out);
    assert.ifError(generated.error);
    assert.equal(generated.status, 0, generated.stderr);
    assert.deepEqual(readFileSync(out), readFileSync(recordFile));
  }
}), 30_000);

it('rejects temporary record.root.bytes tampering with exit 1, without repairing or touching the tracked record', () => temporary(dir => {
  const original = readFileSync(recordFile), mutated = JSON.parse(original.toString());
  mutated.root.bytes++;
  const out = join(dir, 'tampered-record.json'), bytes = JSON.stringify(mutated, null, 2) + '\n';
  writeFileSync(out, bytes);
  const result = run('--check', '--out', out);
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PRIVATE_ASSET_RECORD_MISMATCH/);
  assert.equal(readFileSync(out, 'utf8'), bytes);
  assert.deepEqual(readFileSync(recordFile), original);
}), 30_000);

it('fails closed for mismatched bounds roots and mutually exclusive write/check modes', () => temporary(dir => {
  const source = JSON.parse(readFileSync(sourceFile, 'utf8'));
  source.boundsEvidence.rootRel = 'root.0000000000000000.json';
  const mutatedSource = join(dir, 'source.json');
  writeFileSync(mutatedSource, JSON.stringify(source));
  const result = run('--check', '--source', mutatedSource);
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /BOUNDS_ROOT_MISMATCH/);
  const conflict = run('--check', '--execute');
  assert.ifError(conflict.error);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /CHECK_EXECUTE_CONFLICT/);
}), 30_000);
