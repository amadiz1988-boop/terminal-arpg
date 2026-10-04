import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { canonicalManifestBytes, inspectAssets, materializePackage, packageDigest,
  validateManifest, validatePackage, validateSuccessorCandidate,
} from './materialize-web-runtime-assets.mjs';
import { buildSuccessorPackage, planSuccessorPackage } from './build-web-runtime-asset-package-v1.2.0.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const path = 'public/ro/client/items/example.png';
const good = Buffer.from('authorized fixture bytes');
const entry = { relative_path: path, size: good.length, sha256: hash(good),
  extension: '.png', required_for_web_runtime: true };
const tree = hash(`${path}\0${good.length}\0${hash(good)}\n`);
const manifest = { schema_version: 1, asset_count: 1,
  package_required_asset_count: 1,
  source_class_counts: { AUTHORIZED_CLIENT_SOURCE: 0, PRIVATE_PACKAGE_REQUIRED: 1 },
  expected_package_tree_sha256: tree, assets: [entry] };
entry.source_class = 'PRIVATE_PACKAGE_REQUIRED';
entry.source_provenance = { kind: 'EXACT_HISTORICAL_GIT_BLOB' };
if (!process.argv.includes('--successor-only')) {
const root = mkdtempSync(join(tmpdir(), 'web-asset-contract-'));
const checkout = join(root, 'checkout');
const packageRoot = join(root, 'package');
mkdirSync(checkout);
mkdirSync(join(packageRoot, 'assets', 'public', 'ro', 'client', 'items'),
  { recursive: true });
const assetPath = join(packageRoot, 'assets', ...path.split('/'));
const markerPath = join(packageRoot, 'asset-package.json');
writeFileSync(join(packageRoot, 'manifest.json'), `${JSON.stringify(manifest)}\n`);
writeFileSync(join(packageRoot, 'provenance.json'), '{}\n');
const manifestHash = hash(readFileSync(join(packageRoot, 'manifest.json')));
const writeMarker = (approval = 'approved-private-test-fixture') =>
  writeFileSync(markerPath, JSON.stringify({ schema_version: 1,
    source_authority: 'PRIVATE_CANONICAL_ASSET_PACKAGE', asset_count: 1,
    asset_tree_sha256: tree, approval_reference: approval,
    package_id: 'ghost-island-web-runtime-assets-v1', package_version: '1.0.0',
    manifest_sha256: manifestHash, created_from_web_head: 'fixture' }));
const lock = () => ({ schema_version: 1, package_id: 'ghost-island-web-runtime-assets-v1',
  package_version: '1.0.0', asset_count: 1, manifest_sha256: manifestHash,
  created_from_web_head: 'fixture', package_sha256: packageDigest(packageRoot, tree) });

try {
  await test('manifest identity and path checks fail closed', () => {
    assert.equal(validateManifest(manifest), tree);
    for (const relative_path of ['ops/ro-stack/dashboard/assets/pets/example/idle.webp', 'ops/ro-stack/dashboard/skill-ui-assets.json']) {
      const expected_package_tree_sha256 = hash(`${relative_path}\0${good.length}\0${hash(good)}\n`);
      assert.equal(validateManifest({ ...manifest, expected_package_tree_sha256, assets: [{ ...entry, relative_path, extension: relative_path.endsWith('.json') ? '.json' : '.webp' }] }), expected_package_tree_sha256);
    }
    assert.throws(() => validateManifest({ ...manifest, assets: [{ ...entry, relative_path: 'ops/ro-stack/dashboard/app.js' }] }), /invalid_manifest_path/);
    assert.equal(hash(canonicalManifestBytes(Buffer.from('{\r\n  "a": 1\r\n}'))),
      hash(Buffer.from('{\n  "a": 1\n}')));
    assert.throws(() => validateManifest({ ...manifest, asset_count: 2 }),
      /invalid_manifest_asset_count/);
    assert.throws(() => validateManifest({ ...manifest, assets: [
      { ...entry, relative_path: 'public/ro/client/../escape.png' },
    ] }), /invalid_manifest_path/);
  });

  await test('missing, mismatch, and extra source files fail before materialization', () => {
    writeMarker();
    assert.equal(validatePackage(packageRoot, manifest, tree, lock()).missing_asset_count, 1);
    writeFileSync(assetPath, 'wrong');
    assert.equal(validatePackage(packageRoot, manifest, tree, lock()).hash_mismatch_count, 1);
    writeFileSync(assetPath, good);
    writeFileSync(join(packageRoot, 'assets', 'unmanifested.bin'), 'extra');
    assert.equal(validatePackage(packageRoot, manifest, tree, lock()).unmanifested_required_asset_count, 1);
    rmSync(join(packageRoot, 'assets', 'unmanifested.bin'));
    assert.equal(inspectAssets(checkout, manifest).missing_asset_count, 1);
  });

  await test('private marker and checkout conflicts fail closed', () => {
    writeMarker('');
    assert.throws(() => validatePackage(packageRoot, manifest, tree, lock()),
      /private_package_contract_invalid/);
    writeMarker();
    const target = join(checkout, ...path.split('/'));
    mkdirSync(join(checkout, 'public', 'ro', 'client', 'items'),
      { recursive: true });
    writeFileSync(target, 'conflict');
    assert.throws(() => materializePackage(packageRoot, checkout, manifest, tree, lock()),
      /checkout_conflict_or_unmanifested_asset/);
    assert.equal(readFileSync(target, 'utf8'), 'conflict');
    rmSync(target);
  });

  await test('verified private package materializes exact bytes', () => {
    const result = materializePackage(packageRoot, checkout, manifest, tree, lock());
    assert.equal(result.ok, true);
    assert.equal(result.missing_asset_count, 0);
    assert.deepEqual(readFileSync(join(checkout, ...path.split('/'))), good);
  });

  await test('wrong package digest and manifest mismatch fail closed', () => {
    assert.throws(() => validatePackage(packageRoot, manifest, tree,
      { ...lock(), package_sha256: '0'.repeat(64) }), /package_hash_mismatch/);
    const other = { ...manifest, package_required_asset_count: 2 };
    assert.throws(() => validatePackage(packageRoot, other, tree, lock()),
      /package_manifest_mismatch/);
  });
} finally {
  const temp = realpathSync(tmpdir()).toLowerCase();
  const target = realpathSync(root).toLowerCase();
  if (!target.startsWith(temp + sep)) throw new Error('unsafe_temp_cleanup_path');
  rmSync(root, { recursive: true, force: true });
}
} else {
  const parent = realpathSync(process.env.G108_SOURCE_FIXTURE_ROOT);
  const fixture = () => {
    const root = mkdtempSync(join(parent, 'candidate-'));
    const put = (name, value) => {
      const full = join(root, name); mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, value); return full;
    };
    const json = (name, value) => put(name, JSON.stringify(value, null, 2) + '\n');
    const bind = name => { const bytes = readFileSync(name); return { path: name, size: bytes.length, sha256: hash(bytes) }; };
    const row = (target, text, kind = 'EXACT_HISTORICAL_GIT_BLOB', extra = {}) => ({
      relative_path: target, size: Buffer.byteLength(text), sha256: hash(text),
      extension: target.slice(target.lastIndexOf('.')), required_for_web_runtime: true,
      source_class: 'PRIVATE_PACKAGE_REQUIRED', source_provenance: { kind }, ...extra });
    const retired = row('public/ro/client/ui/original/login/t_login.jpg', 'retired');
    const assets = [row('public/ro/client/items/retained.png', 'retained'),
      row('ops/ro-stack/dashboard/assets/ui-themes/kafra/example.png', 'overlay', 'APPROVED_SUCCESSOR10_PRIVATE_GIT',
        { source_provenance: { kind: 'APPROVED_SUCCESSOR10_PRIVATE_GIT', private_path: 'v1/example.png' } }),
      row('public/ro/client/items/increment.png', 'increment', 'ACCEPTED_MANIFEST_CLIENT_ARCHIVE_MAPPING',
        { source_binding: { root: 'G108_CARD', relative_path: 'increment.png' } })]
      .sort((a, b) => a.relative_path < b.relative_path ? -1 : 1);
    const manifest = { schema_version: 1, input_web_head: '1'.repeat(40), asset_count: assets.length,
      package_required_asset_count: assets.length, source_class_counts: { AUTHORIZED_CLIENT_SOURCE: 0, PRIVATE_PACKAGE_REQUIRED: assets.length },
      expected_package_tree_sha256: hash(assets.map(a => `${a.relative_path}\0${a.size}\0${a.sha256}\n`).join('')),
      assets, admission_status: 'NOT_ADMITTED', production_authority: false };
    const draft = { schema_version: 1, status: 'NOT_ADMITTED', production_authority: false,
      payload_copy_count: 0, retirements: [retired], manifest };
    const source_roots = Object.fromEntries(['BASE_RUNTIME', 'PRIVATE_COMPOSITE', 'G108_CARD'].map(name => {
      const dir = join(root, name); mkdirSync(dir);
      return [name, { path: dir, identity: { reference: 'LOCAL_TEST_FIXTURE/' + name, sha256: hash(name) } }];
    }));
    put('BASE_RUNTIME/assets/public/ro/client/items/retained.png', 'retained');
    put('BASE_RUNTIME/assets/' + retired.relative_path, 'retired');
    put('BASE_RUNTIME/assets/unrelated.log', 'never copy');
    put('PRIVATE_COMPOSITE/v1/example.png', 'overlay');
    put('PRIVATE_COMPOSITE/predecessor-evidence/sentinel', 'never copy');
    put('G108_CARD/increment.png', 'increment');
    const spec = { schema_version: 1, mode: 'successor-package', draft: bind(json('draft.json', draft)),
      source_roots, output: join(root, 'output'),
      package_identity: { package_id: 'ghost-island-web-runtime-assets-v1', package_version: 'fixture-successor-v1',
        components: { local_fixture: { retained: 1, overlay: 1, increment: 1, retired: 1 } } } };
    const capacity = { schema: 'storage-plan-v1', operation: 'test', scope: 'NON_PRODUCTION', owner: 'G108 test fixture',
      outputRoot: spec.output, files: assets.map(a => ({ path: 'assets/' + a.relative_path, bytes: a.size, sha256: a.sha256 })),
      extraBytes: 65536, finallyCleanup: true, maxAttempts: 1 };
    spec.capacity_plan = bind(json('capacity.json', capacity));
    spec.capacity_guard = bind(process.env.G108_STORAGE_GUARD);
    const save = () => json('input.json', spec);
    const cleanup = () => {
      const full = realpathSync(root);
      assert.ok(full.toLowerCase().startsWith(parent.toLowerCase() + sep));
      rmSync(full, { recursive: true, force: true });
    };
    return { root, spec, draft, manifest, retired, bind, json, save, cleanup, put, capacity };
  };

  await test('successor plan reads no payload and exposes missing roots/identities', () => {
    const f = fixture(), original = fs.readFileSync;
    try {
      f.spec.source_roots.BASE_RUNTIME.path = null;
      f.spec.source_roots.G108_CARD.identity = null;
      f.spec.package_identity.package_version = null;
      const input = f.save();
      fs.readFileSync = (name, ...args) => {
        const full = typeof name === 'string' ? resolve(name).toLowerCase() : '';
        if (['BASE_RUNTIME', 'PRIVATE_COMPOSITE', 'G108_CARD'].some(id => full.startsWith(join(f.root, id).toLowerCase() + sep)))
          throw Error('plan read payload');
        return original(name, ...args);
      };
      syncBuiltinESMExports();
      const result = buildSuccessorPackage(input);
      assert.equal(result.complete, false);
      assert.equal(result.payload_reads, 0);
      assert.equal(result.payload_copy_count, 0);
      assert.ok(result.missing_inputs.includes('root:BASE_RUNTIME'));
      assert.ok(result.missing_inputs.includes('custody:G108_CARD'));
      assert.ok(result.missing_inputs.includes('identity:package_version'));
      assert.equal(existsSync(f.spec.output), false);
      assert.throws(() => buildSuccessorPackage(input, { execute: true }), /execute_inputs_incomplete/);
    } finally { fs.readFileSync = original; syncBuiltinESMExports(); f.cleanup(); }
  });

  await test('successor exact tiny candidate passes real producer and composite consumers', async () => {
    const f = fixture();
    try {
      const input = f.save(), plan = planSuccessorPackage(input);
      assert.equal(plan.complete, true); assert.equal(plan.payload_reads, 0);
      assert.equal(existsSync(f.spec.output), false);
      assert.throws(() => validateManifest(f.manifest), /invalid_manifest_path/);
      const result = buildSuccessorPackage(input, { execute: true });
      assert.equal(result.payload_copy_count, 3); assert.equal(result.status, 'NOT_ADMITTED');
      assert.equal(result.verification.ok, true); assert.equal(result.production_authority, false);
      assert.deepEqual(JSON.parse(readFileSync(join(f.spec.output, 'manifest.json'))), f.manifest);
      assert.equal(existsSync(join(f.spec.output, 'assets', f.retired.relative_path)), false);
      assert.equal(existsSync(join(f.spec.output, 'assets', 'unrelated.log')), false);
      assert.equal(existsSync(join(f.spec.output, 'predecessor-evidence')), false);
      const metadata = JSON.parse(readFileSync(join(f.spec.output, 'asset-package.json')));
      const expected = { ...metadata, package_sha256: result.package_sha256,
        package_content_sha256: result.package_content_sha256 };
      assert.equal(validateSuccessorCandidate(f.spec.output, expected).ok, true);
      assert.throws(() => validatePackage(f.spec.output, f.manifest, result.asset_tree_sha256, expected), /private_package_lock_invalid/);
      assert.ok(process.env.G108_ADOPTED_TOOLING_ROOT, 'existing adopted consumer is required');
      {
        const { pathToFileURL } = await import('node:url');
        const { readKrmAssetManifest } = await import(pathToFileURL(join(process.env.G108_ADOPTED_TOOLING_ROOT,
          'ops/ro-stack/krm-private-asset-gate.mjs')).href);
        assert.deepEqual(readKrmAssetManifest(f.spec.output, { assets: { manifest_path: 'manifest.json',
          manifest_sha256: result.manifest_sha256, asset_tree_sha256: result.asset_tree_sha256,
          additional_paths: f.manifest.assets } }), f.manifest);
      }
      const changed = { ...expected, components: { invalid: true } };
      assert.throws(() => validateSuccessorCandidate(f.spec.output, changed), /successor_candidate_contract_invalid/);
    } finally { f.cleanup(); }
  });

  await test('successor binding/path/capacity conflicts fail without partial admission', () => {
    const cases = [
      f => { f.spec.draft.sha256 = '0'.repeat(64); },
      f => { delete f.spec.draft.sha256; },
      f => { f.spec.source_roots.G108_CARD.path = 'relative'; },
      f => { f.spec.output = join(f.root, 'ghost-island-production', 'output'); },
      f => { f.draft.manifest.assets.find(a => a.source_binding).source_binding.relative_path = '../escape.png';
        f.spec.draft = f.bind(f.json('draft.json', f.draft)); },
      f => { f.draft.manifest.assets.find(a => a.source_binding).source_binding = {};
        f.spec.draft = f.bind(f.json('draft.json', f.draft)); },
      f => { f.draft.manifest.assets.find(a => a.source_binding).source_binding.relative_path = 'CON.png';
        f.spec.draft = f.bind(f.json('draft.json', f.draft)); },
      f => { const row = f.draft.manifest.assets.find(a => a.source_binding);
        row.relative_path = 'public/ro/client/items/retained.png/child.png';
        f.draft.manifest.assets.sort((a, b) => a.relative_path < b.relative_path ? -1 : 1);
        f.draft.manifest.expected_package_tree_sha256 = hash(f.draft.manifest.assets.map(a => `${a.relative_path}\0${a.size}\0${a.sha256}\n`).join(''));
        f.spec.draft = f.bind(f.json('draft.json', f.draft)); },
      f => { mkdirSync(f.spec.output); },
      f => { f.capacity.outputRoot = join(f.root, 'other'); f.spec.capacity_plan = f.bind(f.json('capacity.json', f.capacity)); },
      f => { f.capacity.files[0].sha256 = '0'.repeat(64); f.spec.capacity_plan = f.bind(f.json('capacity.json', f.capacity)); },
      f => { f.spec.source_roots.G108_CARD.path = join(f.root, 'linked');
        symlinkSync(join(f.root, 'G108_CARD'), f.spec.source_roots.G108_CARD.path, 'junction'); },
    ];
    for (const change of cases) {
      const f = fixture();
      try {
        change(f); assert.throws(() => buildSuccessorPackage(f.save(), { execute: true }));
        assert.equal(existsSync(join(f.spec.output, 'asset-package.json')), false);
      } finally { f.cleanup(); }
    }
    const f = fixture();
    try {
      f.put('G108_CARD/increment.png', 'corrupt!!'); // Same size; only authoritative row hash detects it.
      assert.throws(() => buildSuccessorPackage(f.save(), { execute: true }), /source_bytes_changed/);
      assert.equal(existsSync(join(f.spec.output, 'asset-package.json')), false);
    } finally { f.cleanup(); }
  });
}
