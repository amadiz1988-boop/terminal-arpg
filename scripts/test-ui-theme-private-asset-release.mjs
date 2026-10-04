import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { UI_THEME_ASSET_PATH, canonicalManifestBytes, validateManifest } from './materialize-web-runtime-assets.mjs';
import { metadataOnlyIncrement } from './build-web-runtime-asset-package-v1.2.0.mjs';

const control = (name) => new URL(`../docs/project-control/${name}`, import.meta.url);
const json = (name) => JSON.parse(canonicalManifestBytes(readFileSync(control(name))));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifest = json('web-runtime-assets-manifest-v1.2.0.json');
const lock = json('web-runtime-asset-package-lock-v1.2.0.json');
const release = json('web-runtime-private-release-v1.2.0.json');
const themes = json('ui-themes-manifest-v1.json');
const authority = json('production-release-authority.json');
const registry = readFileSync(new URL('../ops/ro-stack/dashboard/ui-theme.js', import.meta.url), 'utf8');
const uiAssets = manifest.assets.filter((asset) => asset.relative_path.includes('/assets/ui-themes/'));

test('scope is Default + 4 heroine themes with 16 sources and 32 runtime assets', () => {
  const scope = manifest.ui_theme_scope;
  assert.equal(scope.theme_series_count, 1);
  assert.equal(scope.heroine_theme_count, 4);
  assert.equal(scope.player_selectable_theme_count, 5);
  assert.equal(scope.licensed_source_file_count, 16);
  assert.equal(scope.runtime_asset_file_count, 32);
  assert.deepEqual(scope.heroine_themes.map((theme) => [theme.label, theme.variant_count]),
    [['洛琪希', 2], ['艾莉絲', 3], ['希露菲', 7], ['妓神', 4]]);
  assert.equal(uiAssets.length, 32);
});

test('v1.2.0 manifest, lock and release identity are consistent', () => {
  assert.equal(validateManifest(manifest), manifest.expected_package_tree_sha256);
  assert.equal(sha256(canonicalManifestBytes(readFileSync(control('web-runtime-assets-manifest-v1.2.0.json')))),
    lock.manifest_sha256);
  for (const key of ['package_id', 'package_version', 'asset_count', 'manifest_sha256', 'package_sha256'])
    assert.equal(release[key], lock[key], key);
  assert.equal(lock.package_version, '1.2.0');
  assert.equal(lock.asset_count, 5107 + 32);
  assert.equal(release.release_tag, 'web-runtime-assets-v1.2.0');
  assert.equal(release.immutable_required, true);
  assert.equal(release.production_authority, false);
});

test('every UI theme asset matches the theme manifest and Web registry exactly', () => {
  const expected = new Map();
  for (const theme of themes.themes) for (const variant of theme.variants) for (const kind of ['panel', 'thumb'])
    expected.set(`${themes.asset_root}/${theme.id}/${variant.key}/${themes.outputs[kind].file}`,
      { ...variant.outputs[kind], theme: theme.id, variant: variant.key, source: variant.source.sha256 });
  assert.equal(expected.size, 32);
  for (const asset of uiAssets) {
    const want = expected.get(asset.relative_path);
    assert.ok(want, `unreferenced:${asset.relative_path}`);
    assert.equal(asset.sha256, want.sha256);
    assert.equal(asset.size, want.size);
    assert.equal(asset.source_provenance.kind, 'USER_PROVIDED_LICENSED_UI_THEME_DERIVATIVE');
    assert.equal(asset.source_provenance.theme, want.theme);
    assert.equal(asset.source_provenance.source_sha256, want.source);
    assert.match(asset.source_provenance.license_authority, /USER_PROVIDED_LICENSED_IMAGE/);
    assert.ok(registry.includes(`key: '${want.variant}'`));
    assert.ok(registry.includes(`panel: '${expected.get(asset.relative_path.replace('thumb.webp', 'panel.webp')).sha256.slice(0, 8)}'`));
  }
  assert.equal(new Set(uiAssets.map((asset) => asset.source_provenance.source_sha256)).size, 16);
});

test('allowlist admits only the exact UI theme layout', () => {
  for (const path of ['ops/ro-stack/dashboard/assets/ui-themes/heroine-roxy/roxy-01/panel.webp',
    'ops/ro-stack/dashboard/assets/ui-themes/heroine-red-dress/red-04/thumb.webp'])
    assert.ok(UI_THEME_ASSET_PATH.test(path), path);
  for (const path of ['ops/ro-stack/dashboard/assets/ui-themes/readme.txt',
    'ops/ro-stack/dashboard/assets/ui-themes/heroine-roxy/roxy-01/full.png',
    'ops/ro-stack/dashboard/assets/ui-themes/../pets/x.webp',
    'ops/ro-stack/dashboard/assets/other/panel.webp'])
    assert.ok(!UI_THEME_ASSET_PATH.test(path), path);
  const bad = { ...manifest, assets: [...manifest.assets] };
  bad.assets.push({ ...uiAssets[0], relative_path: 'ops/ro-stack/dashboard/assets/zzz/panel.webp' });
  assert.throws(() => validateManifest(bad));
});

test('Production pin stays on v1.1.0 and licensed images stay out of public Git', () => {
  assert.equal(authority.assets.release_tag, 'web-runtime-assets-v1.1.0');
  assert.equal(json('web-runtime-private-release-v1.json').release_tag, 'web-runtime-assets-v1.1.0');
  assert.equal(json('web-runtime-asset-package-lock-v1.json').package_version, '1.1.0');
  const cwd = new URL('..', import.meta.url);
  assert.equal(execFileSync('git', ['ls-files', 'ops/ro-stack/dashboard/assets/ui-themes'], { cwd, encoding: 'utf8' }), '');
});

// Caller must run the capacity guard for this exact root before creating fixtures.
function metadataFixture(run) {
  const root = process.env.G108_METADATA_TEST_ROOT;
  assert.ok(root && isAbsolute(root), 'guarded fixture root required');
  assert.equal(realpathSync.native(root).toLowerCase(), resolve(root).toLowerCase());
  assert.ok(lstatSync(root).isDirectory() && !lstatSync(root).isSymbolicLink());
  const temporary = mkdtempSync(join(root, 'metadata-increment-'));
  assert.ok(resolve(temporary).startsWith(resolve(root) + sep));
  const put = (name, value) => {
    const bytes = Buffer.from(`${JSON.stringify(value)}\n`), path = join(temporary, name);
    writeFileSync(path, bytes);
    return { path, size: bytes.length, sha256: sha256(bytes) };
  };
  try { run({ temporary, put }); }
  finally {
    assert.ok(resolve(temporary).startsWith(resolve(root) + sep));
    assert.equal(realpathSync.native(temporary).toLowerCase(), resolve(temporary).toLowerCase());
    rmSync(temporary, { recursive: true });
    assert.equal(existsSync(temporary), false);
  }
}
const fixtureAsset = (name, extra = {}) => ({ relative_path: `public/ro/client/${name}.png`, size: 3,
  sha256: sha256(name), extension: '.png', required_for_web_runtime: true,
  source_class: 'PRIVATE_PACKAGE_REQUIRED', source_provenance: { kind: 'EXACT_HISTORICAL_GIT_BLOB',
    git_blob: 'fixture-only', evidence: name }, ...extra });
function fixtureManifest(assets) {
  assets = [...assets].sort((a, b) => a.relative_path < b.relative_path ? -1 : 1);
  return { schema_version: 1, asset_count: assets.length, package_required_asset_count: assets.length,
    source_class_counts: { AUTHORIZED_CLIENT_SOURCE: 0, PRIVATE_PACKAGE_REQUIRED: assets.length },
    expected_package_tree_sha256: sha256(assets.map(a => `${a.relative_path}\0${a.size}\0${a.sha256}\n`).join('')),
    provenance_metadata: { note: 'TINY_SYNTHETIC_FIXTURE_NOT_REAL_PRIVATE_INPUT' }, assets };
}

test('metadata increment composes only a draft, deduplicates exact identity and retains provenance', () => metadataFixture(({ temporary, put }) => {
  const kept = fixtureAsset('fixture/a'), retired = fixtureAsset('fixture/retired'), added = fixtureAsset('fixture/b');
  const duplicate = { ...kept, source_provenance: { kind: 'TRACKED_SHOWCASE_MANIFEST_REFERENCE', evidence: 'increment-proof' } };
  const base = fixtureManifest([kept, retired]), increment = fixtureManifest([duplicate, added]);
  const spec = { schema_version: 1, web_head: 'c'.repeat(40), base_manifest: put('base.json', base),
    increment_manifest: put('increment.json', increment), retirements: [retired] };
  const input = put('input.json', spec), output = join(temporary, 'output');
  const result = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./build-web-runtime-asset-package-v1.2.0.mjs', import.meta.url)),
    '--mode', 'metadata-only-increment', '--input', input.path, '--output', output],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8', windowsHide: true }));
  const bytes = readFileSync(join(output, 'metadata-draft.json')), draft = JSON.parse(bytes);
  assert.deepEqual(readdirSync(output), ['metadata-draft.json']);
  assert.equal(result.metadata_sha256, sha256(bytes));
  assert.equal(result.asset_count, 2); assert.equal(result.deduplicated, 1); assert.equal(result.retired, 1);
  assert.equal(draft.status, 'NOT_ADMITTED'); assert.equal(draft.production_authority, false);
  assert.equal(draft.payload_copy_count, 0); assert.equal(draft.admission_required, 'G104_EXISTING_PRIVATE_ASSET_ADMISSION');
  assert.deepEqual(draft.input_reference, input); assert.deepEqual(draft.base_manifest_reference, spec.base_manifest);
  assert.deepEqual(draft.increment_manifest_reference, spec.increment_manifest);
  assert.deepEqual(draft.manifest.assets, [kept, added]); assert.deepEqual(draft.deduplicated_assets, [duplicate]);
  assert.deepEqual(draft.retirements, [retired]);
  assert.deepEqual(draft.input_metadata.base.provenance_metadata, base.provenance_metadata);
  assert.deepEqual(draft.input_metadata.increment.provenance_metadata, increment.provenance_metadata);
  assert.equal(validateManifest(draft.manifest), draft.manifest.expected_package_tree_sha256);

  // Read committed G104 bytes only. This context is NOT canonical adoption or release admission.
  const toolingRoot = process.env.G108_METADATA_VALIDATOR_GIT_ROOT;
  assert.ok(toolingRoot && isAbsolute(toolingRoot), 'fixed G104 Git source root required');
  assert.equal(realpathSync.native(toolingRoot).toLowerCase(), resolve(toolingRoot).toLowerCase());
  const pin = 'b4291d8bc7e1dc32e71259e4e37787fa7c9cf3e9', context = join(temporary, 'tool-context');
  const files = ['scripts/materialize-web-runtime-assets.mjs', 'ops/ro-stack/krm-release-identity.mjs',
    'ops/ro-stack/krm-release-data.mjs', 'ops/ro-stack/web-runtime-source-policy.mjs',
    'docs/project-control/ci824-krm-release-contract.json'];
  for (const file of files) {
    const size = Number(execFileSync('git', ['cat-file', '-s', `${pin}:${file}`], { cwd: toolingRoot, encoding: 'utf8', windowsHide: true }));
    assert.ok(size > 0 && size < 128 * 1024);
    const source = execFileSync('git', ['show', `${pin}:${file}`], { cwd: toolingRoot, windowsHide: true });
    assert.equal(source.length, size);
    const target = join(context, file);
    mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, source, { flag: 'wx' });
  }
  const builder = join(context, 'scripts/build-web-runtime-asset-package-v1.2.0.mjs');
  writeFileSync(builder, readFileSync(new URL('./build-web-runtime-asset-package-v1.2.0.mjs', import.meta.url)), { flag: 'wx' });
  const contractPath = join(context, files.at(-1)), contractBytes = readFileSync(contractPath);
  const audio = { ...fixtureAsset('fixture/audio'), relative_path: 'public/ro/client/bgm/fixture-audio.mp3',
    extension: '.mp3', source_provenance: { kind: 'USER_PROVIDED_AUDIO', originalClientVerified: false,
      source_file: 'TINY_SYNTHETIC_AUDIO_REFERENCE_NO_PAYLOAD' } };
  const audioSpec = { ...spec, increment_manifest: put('audio-increment.json', fixtureManifest([duplicate, added, audio])),
    validation_contract: { path: contractPath, size: contractBytes.length, sha256: sha256(contractBytes) } };
  const audioInput = put('audio-input.json', audioSpec), audioOutput = join(temporary, 'audio-output');
  const audioResult = JSON.parse(execFileSync(process.execPath, [builder, '--mode', 'metadata-only-increment',
    '--input', audioInput.path, '--output', audioOutput], { cwd: context, encoding: 'utf8', windowsHide: true }));
  const audioDraft = JSON.parse(readFileSync(join(audioOutput, 'metadata-draft.json')));
  assert.equal(audioResult.status, 'NOT_ADMITTED'); assert.equal(audioResult.asset_count, 3);
  assert.deepEqual(audioDraft.validation_contract_reference, audioSpec.validation_contract);
  assert.deepEqual(audioDraft.manifest.assets.find(row => row.relative_path === audio.relative_path), audio);
  assert.equal(audioDraft.payload_copy_count, 0);
  assert.deepEqual(readdirSync(audioOutput), ['metadata-draft.json']);
  // Integrated source runs its current validator as well as the retained exact b429 context.
  const integratedOutput = join(temporary, 'integrated-audio-output');
  const integratedResult = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./build-web-runtime-asset-package-v1.2.0.mjs', import.meta.url)),
    '--mode', 'metadata-only-increment', '--input', audioInput.path, '--output', integratedOutput],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8', windowsHide: true }));
  const integratedDraft = JSON.parse(readFileSync(join(integratedOutput, 'metadata-draft.json')));
  assert.equal(integratedResult.asset_count, 3); assert.equal(integratedResult.status, 'NOT_ADMITTED');
  assert.deepEqual(integratedDraft.validation_contract_reference, audioSpec.validation_contract);
  assert.deepEqual(integratedDraft.manifest.assets.find(row => row.relative_path === audio.relative_path), audio);
  assert.equal(integratedDraft.payload_copy_count, 0);
  assert.equal(sha256(readFileSync(spec.base_manifest.path)), spec.base_manifest.sha256);
  assert.equal(sha256(readFileSync(spec.increment_manifest.path)), spec.increment_manifest.sha256);
}));

test('metadata increment rejects bound-reference, identity and existing-validator violations before output', () => metadataFixture(({ temporary, put }) => {
  const asset = fixtureAsset('fixture/a'); let attempt = 0;
  const reject = (change, message) => {
    const base = fixtureManifest([asset]), increment = fixtureManifest([]);
    const spec = { schema_version: 1, web_head: 'c'.repeat(40), base_manifest: put('base.json', base),
      increment_manifest: put('increment.json', increment), retirements: [] };
    change(spec, base, increment);
    const input = put('input.json', spec), output = join(temporary, `rejected-${++attempt}`);
    assert.throws(() => metadataOnlyIncrement(input.path, output), message);
    assert.equal(existsSync(output), false, `no output for rejection ${attempt}`);
  };
  for (const field of ['base_manifest', 'increment_manifest']) {
    reject(s => { s[field].size += 1; }, /reference_bytes_or_hash_mismatch/);
    reject(s => { s[field].sha256 = '0'.repeat(64); }, /reference_bytes_or_hash_mismatch/);
  }
  for (const changed of [{ sha256: '0'.repeat(64) }, { size: 4 }, { relative_path: asset.relative_path.replace('/a.png', '/A.png') }])
    reject(s => { s.increment_manifest = put('increment.json', fixtureManifest([{ ...asset, ...changed }])); }, /asset_identity_conflict/);
  for (const row of [{ ...asset, sha256: '0'.repeat(64) }, fixtureAsset('fixture/missing')])
    reject(s => { s.retirements = [row]; }, /retirement_identity_mismatch/);
  reject(s => { s.retirements = [asset, asset]; }, /retirement_identity_mismatch/);
  reject(s => { s.retirements = [asset]; s.increment_manifest = put('increment.json', fixtureManifest([asset])); }, /retired_asset_reintroduced/);
  for (const field of ['base_manifest', 'increment_manifest'])
    reject(s => { s[field] = put('unknown.json', fixtureManifest([{ ...asset, source_provenance: { kind: 'UNKNOWN_KIND' } }])); }, /invalid_manifest_asset/);
  // Current G108 validator has not adopted G104 audio/explicit-contract support.
  if (validateManifest.length < 2) {
    reject(s => { s.increment_manifest = put('audio.json', fixtureManifest([{ ...asset,
      relative_path: 'public/ro/client/bgm/fixture-audio.mp3', extension: '.mp3',
      source_provenance: { kind: 'USER_PROVIDED_AUDIO', originalClientVerified: false } }])); }, /invalid_manifest_asset/);
    reject(s => { s.validation_contract = put('contract.json', {}); }, /explicit_contract_validator_required/);
  }
}));
