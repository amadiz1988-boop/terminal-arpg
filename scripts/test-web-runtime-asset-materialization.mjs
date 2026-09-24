import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { inspectAssets, materializePackage, validateManifest, validatePackage,
} from './materialize-web-runtime-assets.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const path = 'public/ro/client/items/example.png';
const good = Buffer.from('authorized fixture bytes');
const entry = { relative_path: path, size: good.length, sha256: hash(good),
  extension: '.png', required_for_web_runtime: true };
const tree = hash(`${path}\0${good.length}\0${hash(good)}\n`);
const manifest = { schema_version: 1, asset_count: 1,
  expected_package_tree_sha256: tree, assets: [entry] };
const root = mkdtempSync(join(tmpdir(), 'web-asset-contract-'));
const checkout = join(root, 'checkout');
const packageRoot = join(root, 'package');
mkdirSync(checkout);
mkdirSync(join(packageRoot, 'assets', 'public', 'ro', 'client', 'items'),
  { recursive: true });
const assetPath = join(packageRoot, 'assets', ...path.split('/'));
const markerPath = join(packageRoot, 'asset-package.json');
const writeMarker = (approval = 'approved-private-test-fixture') =>
  writeFileSync(markerPath, JSON.stringify({ schema_version: 1,
    source_authority: 'PRIVATE_CANONICAL_ASSET_PACKAGE', asset_count: 1,
    asset_tree_sha256: tree, approval_reference: approval }));

try {
  await test('manifest identity and path checks fail closed', () => {
    assert.equal(validateManifest(manifest), tree);
    assert.throws(() => validateManifest({ ...manifest, asset_count: 2 }),
      /invalid_manifest_asset_count/);
    assert.throws(() => validateManifest({ ...manifest, assets: [
      { ...entry, relative_path: 'public/ro/client/../escape.png' },
    ] }), /invalid_manifest_path/);
  });

  await test('missing, mismatch, and extra source files fail before materialization', () => {
    writeMarker();
    assert.equal(validatePackage(packageRoot, manifest, tree).missing_asset_count, 1);
    writeFileSync(assetPath, 'wrong');
    assert.equal(validatePackage(packageRoot, manifest, tree).hash_mismatch_count, 1);
    writeFileSync(assetPath, good);
    writeFileSync(join(packageRoot, 'assets', 'unmanifested.bin'), 'extra');
    assert.equal(validatePackage(packageRoot, manifest, tree).unmanifested_required_asset_count, 1);
    rmSync(join(packageRoot, 'assets', 'unmanifested.bin'));
    assert.equal(inspectAssets(checkout, manifest).missing_asset_count, 1);
  });

  await test('private marker and checkout conflicts fail closed', () => {
    writeMarker('');
    assert.throws(() => validatePackage(packageRoot, manifest, tree),
      /private_package_contract_invalid/);
    writeMarker();
    const target = join(checkout, ...path.split('/'));
    mkdirSync(join(checkout, 'public', 'ro', 'client', 'items'),
      { recursive: true });
    writeFileSync(target, 'conflict');
    assert.throws(() => materializePackage(packageRoot, checkout, manifest, tree),
      /checkout_conflict_or_unmanifested_asset/);
    assert.equal(readFileSync(target, 'utf8'), 'conflict');
    rmSync(target);
  });

  await test('verified private package materializes exact bytes', () => {
    const result = materializePackage(packageRoot, checkout, manifest, tree);
    assert.equal(result.ok, true);
    assert.equal(result.missing_asset_count, 0);
    assert.deepEqual(readFileSync(join(checkout, ...path.split('/'))), good);
  });
} finally {
  const temp = realpathSync(tmpdir()).toLowerCase();
  const target = realpathSync(root).toLowerCase();
  if (!target.startsWith(temp + sep)) throw new Error('unsafe_temp_cleanup_path');
  rmSync(root, { recursive: true, force: true });
}
