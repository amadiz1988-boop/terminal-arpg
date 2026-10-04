// Build web-runtime-assets-v1.2.0: the verified v1.1.0 package plus the
// approved UI theme runtime art (UI_THEME_PRODUCT_SCOPE_V1). The Production
// pin (web-runtime-*-v1.json and production-release-authority.json) is not
// touched; this writes versioned v1.2.0 files for the next promotion.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statfsSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  UI_THEME_ASSET_PATH, canonicalManifestBytes, packageDigest, validateManifest, validatePackage, validateSuccessorCandidate,
} from './materialize-web-runtime-assets.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
// Draft composition only. The existing G104 validator owns source-kind admission.
export function metadataOnlyIncrement(inputPath, outputPath) {
  const ensure = (ok, code) => { if (!ok) throw new Error(`metadata_increment:${code}`); };
  const inside = (path, root) => path === root || path.startsWith(root + sep);
  const production = resolve('C:/Users/Administrator/ghost-island-production/ro-stack').toLowerCase();
  const localPath = (path) => {
    ensure(typeof path === 'string' && isAbsolute(path), 'absolute_path_required');
    const full = resolve(path);
    ensure(!inside(full.toLowerCase(), production), 'production_path_forbidden');
    ensure(realpathSync.native(full).toLowerCase() === full.toLowerCase(), 'reparse_path_forbidden');
    return full;
  };
  const readJson = (path) => {
    const full = localPath(path), stat = lstatSync(full);
    ensure(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 16 * 1024 * 1024, 'invalid_input_file');
    const bytes = readFileSync(full);
    return { value: JSON.parse(bytes), reference: { path: full, size: bytes.length, sha256: sha256(bytes) } };
  };
  const readBound = (reference) => {
    ensure(Number.isSafeInteger(reference?.size) && reference.size >= 0 &&
      /^[0-9a-f]{64}$/.test(reference.sha256), 'invalid_reference');
    const result = readJson(reference.path);
    ensure(result.reference.size === reference.size && result.reference.sha256 === reference.sha256,
      'reference_bytes_or_hash_mismatch');
    return result.value;
  };
  const input = readJson(inputPath), spec = input.value;
  ensure(spec.schema_version === 1 && /^[0-9a-f]{40}$/.test(spec.web_head) &&
    Array.isArray(spec.retirements), 'invalid_input_schema');
  ensure(typeof outputPath === 'string' && isAbsolute(outputPath), 'absolute_output_required');
  const output = resolve(outputPath), parent = localPath(dirname(output));
  ensure(!existsSync(output) && !inside(output.toLowerCase(), production) &&
    !inside(output.toLowerCase(), resolve('.').toLowerCase()), 'unsafe_or_existing_output');
  ensure(lstatSync(parent).isDirectory(), 'output_parent_required');
  const base = readBound(spec.base_manifest), increment = readBound(spec.increment_manifest);
  const contract = spec.validation_contract ? readBound(spec.validation_contract) : undefined;
  ensure(!spec.validation_contract || (contract && typeof contract === 'object' && validateManifest.length >= 2),
    'explicit_contract_validator_required');
  validateManifest(base, contract);
  validateManifest(increment, contract);
  const rows = new Map(base.assets.map(row => [row.relative_path.toLowerCase(), row]));
  const retired = new Set(), duplicates = [];
  const same = (a, b) => a?.relative_path === b?.relative_path && a?.size === b?.size && a?.sha256 === b?.sha256;
  for (const row of spec.retirements) {
    const key = typeof row?.relative_path === 'string' ? row.relative_path.toLowerCase() : '';
    ensure(!retired.has(key) && same(rows.get(key), row), 'retirement_identity_mismatch');
    retired.add(key);
  }
  for (const row of increment.assets) {
    const key = row.relative_path.toLowerCase(), previous = rows.get(key);
    ensure(!retired.has(key), 'retired_asset_reintroduced');
    if (previous) {
      ensure(same(previous, row), 'asset_identity_conflict');
      duplicates.push(row); // Keep the increment's independent provenance, too.
    } else rows.set(key, row);
  }
  for (const key of retired) rows.delete(key);
  const assets = [...rows.values()].sort((a, b) => a.relative_path < b.relative_path ? -1 : 1);
  const classes = { AUTHORIZED_CLIENT_SOURCE: 0, PRIVATE_PACKAGE_REQUIRED: 0 }, origins = {};
  for (const row of assets) {
    classes[row.source_class] += 1;
    const kind = row.source_provenance.kind;
    origins[kind] = (origins[kind] ?? 0) + 1;
  }
  const tree = sha256(assets.map(row => `${row.relative_path}\0${row.size}\0${row.sha256}\n`).join(''));
  const metadata = ({ assets: omitted, ...rest }) => rest;
  const draft = { schema_version: 1, mode: 'metadata-only-increment', status: 'NOT_ADMITTED',
    production_authority: false, payload_copy_count: 0, admission_required: 'G104_EXISTING_PRIVATE_ASSET_ADMISSION',
    input_reference: input.reference, base_manifest_reference: spec.base_manifest,
    increment_manifest_reference: spec.increment_manifest, validation_contract_reference: spec.validation_contract ?? null,
    input_metadata: { base: metadata(base), increment: metadata(increment) },
    retirements: spec.retirements, deduplicated_assets: duplicates,
    manifest: { ...base, input_web_head: spec.web_head, admission_status: 'NOT_ADMITTED',
      approval_reference: 'G104_ADMISSION_REQUIRED', production_authority: false,
      asset_count: assets.length, package_required_asset_count: assets.length,
      expected_package_tree_sha256: tree, source_class_counts: classes, origin_evidence_counts: origins, assets } };
  const bytes = `${JSON.stringify(draft, null, 2)}\n`;
  mkdirSync(output);
  writeFileSync(join(output, 'metadata-draft.json'), bytes, { flag: 'wx' });
  return { output, status: draft.status, asset_count: assets.length, deduplicated: duplicates.length,
    retired: retired.size, metadata_sha256: sha256(bytes), payload_copy_count: 0 };
}

function successorInputs(inputPath) {
  const ensure = (ok, code) => { if (!ok) throw new Error(`successor_package:${code}`); };
  const safe = path => {
    ensure(typeof path === 'string' && isAbsolute(path), 'absolute_path_required');
    const full = resolve(path);
    ensure(!full.split(sep).some(part => part.toLowerCase() === 'ghost-island-production'), 'production_path_forbidden');
    if (existsSync(full)) ensure(!lstatSync(full).isSymbolicLink() &&
      realpathSync.native(full).toLowerCase() === full.toLowerCase(), 'reparse_path_forbidden');
    return full;
  };
  const readJson = (path, raw = false) => {
    const full = safe(path), stat = lstatSync(full);
    ensure(stat.isFile() && stat.size <= 16 * 1024 * 1024, 'invalid_metadata_file');
    const bytes = readFileSync(full);
    return { value: raw ? bytes : JSON.parse(bytes), reference: { path: full, size: bytes.length, sha256: sha256(bytes) } };
  };
  const readBound = (ref, raw = false) => {
    ensure(ref && Number.isSafeInteger(ref.size) && /^[0-9a-f]{64}$/.test(ref.sha256), 'unbound_metadata');
    const read = readJson(ref.path, raw);
    ensure(read.reference.size === ref.size && read.reference.sha256 === ref.sha256, 'metadata_binding_changed');
    return read.value;
  };
  const relativePath = name => ensure(typeof name === 'string' && !isAbsolute(name) &&
    !name.includes(':') && !name.includes('\\') && name.split('/').every(p => p && p !== '.' && p !== '..' &&
      !/[. ]$|[<>"|?*]/.test(p) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)), 'escaping_path');
  const input = readJson(inputPath), spec = input.value;
  ensure(spec.schema_version === 1 && spec.mode === 'successor-package', 'input_schema');
  const draft = readBound(spec.draft), manifest = draft.manifest;
  ensure(draft.status === 'NOT_ADMITTED' && draft.production_authority === false &&
    draft.payload_copy_count === 0 && Array.isArray(draft.retirements), 'draft_authority_invalid');
  const output = safe(spec.output), parent = safe(dirname(output));
  ensure(lstatSync(parent).isDirectory() && !existsSync(output), 'existing_output_or_missing_parent');
  const checkout = resolve('.').toLowerCase();
  ensure(output.toLowerCase() !== checkout && !output.toLowerCase().startsWith(checkout + sep), 'checkout_output_forbidden');
  const missing = [], identity = spec.package_identity ?? {}, roots = spec.source_roots ?? {}, rootStatus = {};
  if (identity.package_id !== 'ghost-island-web-runtime-assets-v1') missing.push('identity:package_id');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(identity.package_version ?? '')) missing.push('identity:package_version');
  if (!identity.components || Array.isArray(identity.components) || !Object.keys(identity.components).length)
    missing.push('identity:components');
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  const metadata = { schema_version: 1, source_authority: 'PRIVATE_CANONICAL_ASSET_PACKAGE',
    package_id: identity.package_id, package_version: identity.package_version, components: identity.components,
    asset_count: manifest.asset_count, manifest_sha256: sha256(manifestBytes),
    asset_tree_sha256: manifest.expected_package_tree_sha256, created_from_web_head: manifest.input_web_head,
    status: 'NOT_ADMITTED', production_authority: false, custody_status: 'UNVERIFIED' };
  validateManifest(manifest, metadata);
  ensure(draft.retirements.every(r => !manifest.assets.some(a => a.relative_path.toLowerCase() === r.relative_path.toLowerCase())),
    'retired_asset_reintroduced');
  const targets = new Set(manifest.assets.map(a => a.relative_path.toLowerCase()));
  const mappings = manifest.assets.map(row => {
    ensure(!row.source_binding || (typeof row.source_binding.root === 'string' &&
      typeof row.source_binding.relative_path === 'string'), 'source_binding_incomplete');
    const root = row.source_binding?.root ?? (row.source_provenance.private_path ? 'PRIVATE_COMPOSITE' : 'BASE_RUNTIME');
    const name = row.source_binding?.relative_path ?? row.source_provenance.private_path ?? 'assets/' + row.relative_path;
    relativePath(name);
    ensure(/^[A-Z][A-Z0-9_]{0,63}$/.test(root), 'invalid_root_id');
    const parts = row.relative_path.toLowerCase().split('/');
    ensure(parts.slice(1).every((_, i) => !targets.has(parts.slice(0, i + 1).join('/'))), 'target_collision');
    if (!Object.hasOwn(rootStatus, root)) {
      const binding = roots[root];
      const path = binding?.path ? safe(binding.path) : null;
      const available = !!path && existsSync(path) && lstatSync(path).isDirectory();
      const bound = typeof binding?.identity?.reference === 'string' && binding.identity.reference.trim() &&
        /^[0-9a-f]{64}$/.test(binding.identity.sha256 ?? '');
      rootStatus[root] = { path, available, identity: binding?.identity ?? null, custody_status: 'UNVERIFIED' };
      if (!available) missing.push('root:' + root);
      if (!bound) missing.push('custody:' + root);
      ensure(!path || (output.toLowerCase() !== path.toLowerCase() &&
        !output.toLowerCase().startsWith(path.toLowerCase() + sep)), 'source_output_overlap');
    }
    return { row, source: rootStatus[root].path ? join(rootStatus[root].path, ...name.split('/')) : null };
  });
  const provenance = { schema_version: 1, status: 'NOT_ADMITTED', production_authority: false,
    input_reference: input.reference, draft_reference: spec.draft, source_roots: roots,
    retirements: draft.retirements, custody_status: 'UNVERIFIED' };
  const metadataBytes = Buffer.from(JSON.stringify(metadata, null, 2) + '\n');
  const provenanceBytes = Buffer.from(JSON.stringify(provenance, null, 2) + '\n');
  const payloadBytes = manifest.assets.reduce((n, a) => n + a.size, 0);
  const overhead = manifestBytes.length + metadataBytes.length + provenanceBytes.length;
  let capacity = null;
  if (spec.capacity_plan) {
    const p = readBound(spec.capacity_plan);
    ensure(safe(p.outputRoot) === output && Array.isArray(p.files) && p.files.length === manifest.assets.length &&
      p.files.every((f, i) => f.path === 'assets/' + manifest.assets[i].relative_path &&
        f.bytes === manifest.assets[i].size && f.sha256 === manifest.assets[i].sha256) &&
      p.extraBytes >= overhead, 'capacity_plan_unbound');
    capacity = { status: 'EXECUTION_PREFLIGHT_REQUIRED', projected_bytes: payloadBytes + p.extraBytes };
  } else missing.push('capacity:plan');
  if (spec.capacity_guard) readBound(spec.capacity_guard, true);
  else missing.push('capacity:guard-module');
  const plan = { mode: 'successor-package', status: 'NOT_ADMITTED', production_authority: false,
    complete: missing.length === 0, missing_inputs: missing, output, input_reference: input.reference,
    draft_reference: spec.draft, asset_count: manifest.asset_count, payload_bytes: payloadBytes,
    projected_bytes: payloadBytes + overhead, source_roots: rootStatus, capacity,
    package_identity: identity, payload_reads: 0, payload_copy_count: 0, custody_status: 'UNVERIFIED' };
  return { plan, mappings, manifest, manifestBytes, metadata, metadataBytes, provenanceBytes, safe, ensure, spec, readBound };
}

export function planSuccessorPackage(inputPath) { return successorInputs(inputPath).plan; }

export function buildSuccessorPackage(inputPath, { execute = false } = {}) {
  const ctx = successorInputs(inputPath), { plan, mappings, safe, ensure } = ctx;
  if (!execute) return plan;
  ensure(execute === true && plan.complete, 'execute_inputs_incomplete');
  const guard = spawnSync(process.execPath, [ctx.spec.capacity_guard.path, '--plan', ctx.spec.capacity_plan.path],
    { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 65536 });
  ensure(guard.status === 0, 'capacity_guard_failed');
  const capacity = JSON.parse(guard.stdout), volume = statfsSync(dirname(plan.output));
  ensure(capacity.result === 'PASS' && capacity.projectedBytes >= plan.projected_bytes &&
    capacity.authority === 'CAPACITY_ONLY_NO_EXECUTION_OR_DELETION_GRANT' &&
    volume.bavail * volume.bsize - capacity.projectedBytes >= capacity.limits.freeReserve, 'capacity_guard_unbound');
  ctx.readBound(ctx.spec.capacity_plan); ctx.readBound(ctx.spec.capacity_guard, true);
  // Validate all named paths/collisions before making even the output directory.
  for (const { row, source } of mappings) {
    const stat = lstatSync(safe(source));
    ensure(stat.isFile() && stat.size === row.size, 'source_file_or_size_changed');
  }
  mkdirSync(plan.output); // Exclusive: an existing destination is never overwritten.
  mkdirSync(join(plan.output, 'assets'));
  for (const { row, source } of mappings) {
    const bytes = readFileSync(safe(source));
    ensure(bytes.length === row.size && sha256(bytes) === row.sha256, 'source_bytes_changed');
    const target = join(plan.output, 'assets', ...row.relative_path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
  }
  // Metadata is written only after every exact asset row was copied successfully.
  writeFileSync(join(plan.output, 'manifest.json'), ctx.manifestBytes, { flag: 'wx' });
  writeFileSync(join(plan.output, 'provenance.json'), ctx.provenanceBytes, { flag: 'wx' });
  writeFileSync(join(plan.output, 'asset-package.json'), ctx.metadataBytes, { flag: 'wx' });
  const expected = { ...ctx.metadata, package_sha256: sha256(ctx.metadataBytes),
    package_content_sha256: packageDigest(plan.output, ctx.metadata.asset_tree_sha256) };
  const verification = validateSuccessorCandidate(plan.output, expected);
  ensure(verification.ok, 'local_candidate_verification_failed');
  return { ...plan, capacity, payload_copy_count: mappings.length, payload_reads: mappings.length * 2,
    package_sha256: expected.package_sha256, package_content_sha256: expected.package_content_sha256,
    manifest_sha256: ctx.metadata.manifest_sha256, asset_tree_sha256: ctx.metadata.asset_tree_sha256, verification };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
const args = process.argv.slice(2);
if (args[0] === '--mode' && args[1] === 'successor-package') {
  if (args[2] !== '--input' || ![4, 5].includes(args.length) || (args.length === 5 && args[4] !== '--execute'))
    throw new Error('usage: --mode successor-package --input ABS_JSON [--execute]');
  console.log(JSON.stringify(buildSuccessorPackage(args[3], { execute: args[4] === '--execute' })));
} else if (args[0] === '--mode' && args[1] === 'metadata-only-increment') {
  if (args.length !== 6 || args[2] !== '--input' || args[4] !== '--output')
    throw new Error('usage: --mode metadata-only-increment --input ABS_JSON --output ABS_NEW_DIR');
  console.log(JSON.stringify(metadataOnlyIncrement(args[3], args[5])));
} else {
const control = resolve('docs/project-control');
const read = (name) => JSON.parse(canonicalManifestBytes(readFileSync(join(control, name))));
if (args.length !== 6 || args[0] !== '--base-package' || args[2] !== '--package' || args[4] !== '--web-head')
  throw new Error('usage: --base-package V1_1_0_PACKAGE_DIR --package NEW_DIR --web-head SHA');
const base = resolve(args[1]);
const destination = resolve(args[3]);
const webHead = args[5];
if (!/^[0-9a-f]{40}$/.test(webHead)) throw new Error('web_head_sha_required');
const production = resolve('C:/Users/Administrator/ghost-island-production/ro-stack').toLowerCase();
const inside = (candidate, root) => candidate === root || candidate.startsWith(root + sep);
if (existsSync(destination) || inside(destination.toLowerCase(), production) ||
    inside(destination.toLowerCase(), resolve('.').toLowerCase()))
  throw new Error('unsafe_or_existing_package_path');

const baseManifest = read('web-runtime-assets-manifest-v1.json');
const baseLock = read('web-runtime-asset-package-lock-v1.json');
if (baseLock.package_version !== '1.1.0') throw new Error('base_must_be_v1.1.0');
const baseCheck = validatePackage(base, baseManifest, validateManifest(baseManifest), baseLock);
if (!baseCheck.ok) throw new Error('base_package_invalid');

const themes = read('ui-themes-manifest-v1.json');
const registry = readFileSync('ops/ro-stack/dashboard/ui-theme.js', 'utf8');
const scope = {
  id: 'UI_THEME_PRODUCT_SCOPE_V1',
  theme_series: ['無職轉生'],
  theme_series_count: 1,
  default_theme: 'current RO-style UI; uses no licensed heroine image',
  heroine_themes: themes.themes.map((theme) => ({ id: theme.id, label: theme.heroine,
    variant_count: theme.variants.length })),
  heroine_theme_count: themes.themes.length,
  player_selectable_theme_count: themes.themes.length + 1,
  licensed_source_file_count: themes.themes.reduce((n, theme) => n + theme.variants.length, 0),
  runtime_asset_file_count: 0,
  meaning: 'Default + 4 heroine themes = 5 selectable themes; each licensed source image is one ' +
    'rotating variant of a heroine theme (not a theme) and yields panel.webp + thumb.webp.',
  access_policy: 'ALL_PLAYERS; no Donate gating in this release',
};
if (scope.heroine_theme_count !== 4 || scope.licensed_source_file_count !== 16)
  throw new Error('theme_scope_mismatch');
const licenseAuthority = 'USER_PROVIDED_LICENSED_IMAGE: supplied by the project owner as licensed ' +
  'images for this UI (UI_THEME_SYSTEM_V1); private release approved by Project Control ' +
  'WEB_UI_THEME_PRIVATE_ASSET_RELEASE_V1_2_0';

const additions = [];
const sources = [];
const seenSources = new Set();
for (const theme of themes.themes) {
  for (const variant of theme.variants) {
    if (seenSources.has(variant.source.sha256)) throw new Error('duplicate_source_mapping');
    seenSources.add(variant.source.sha256);
    const derived = {};
    for (const kind of ['panel', 'thumb']) {
      const relativePath = `${themes.asset_root}/${theme.id}/${variant.key}/${themes.outputs[kind].file}`;
      if (!UI_THEME_ASSET_PATH.test(relativePath)) throw new Error(`ui_theme_path_invalid:${relativePath}`);
      const bytes = readFileSync(relativePath);
      const expected = variant.outputs[kind];
      if (bytes.length !== expected.size || sha256(bytes) !== expected.sha256)
        throw new Error(`ui_theme_asset_hash_mismatch:${relativePath}`);
      const version = `{ key: '${variant.key}', versions: { panel: '${variant.outputs.panel.sha256.slice(0, 8)}', thumb: '${variant.outputs.thumb.sha256.slice(0, 8)}' } }`;
      if (!registry.includes(version)) throw new Error(`web_registry_mismatch:${variant.key}`);
      derived[kind] = relativePath;
      additions.push({
        relative_path: relativePath, size: bytes.length, sha256: expected.sha256, extension: '.webp',
        required_for_web_runtime: true, source_class: 'PRIVATE_PACKAGE_REQUIRED',
        source_provenance: { kind: 'USER_PROVIDED_LICENSED_UI_THEME_DERIVATIVE',
          theme: theme.id, heroine: theme.heroine, variant: variant.key, output: kind,
          source_folder: variant.source.folder, source_file: variant.source.file,
          source_sha256: variant.source.sha256, license_authority: licenseAuthority,
          derivation: 'scripts/build-ui-themes.py per docs/project-control/ui-themes-manifest-v1.json' },
        requirement_evidence: 'ops/ro-stack/dashboard/ui-theme.js registry variant versions',
      });
    }
    sources.push({ theme: theme.id, heroine: theme.heroine, source_id: variant.key,
      source_folder: variant.source.folder, source_file: variant.source.file,
      source_sha256: variant.source.sha256, license_authority: licenseAuthority,
      derived_panel: derived.panel, derived_thumb: derived.thumb });
  }
}
scope.runtime_asset_file_count = additions.length;
if (additions.length !== 32) throw new Error('runtime_asset_count_mismatch');

const assets = [...baseManifest.assets, ...additions]
  .sort((a, b) => (a.relative_path < b.relative_path ? -1 : a.relative_path > b.relative_path ? 1 : 0));
const tree = sha256(assets.map((asset) =>
  `${asset.relative_path}\0${asset.size}\0${asset.sha256}\n`).join(''));
const origin = { ...baseManifest.origin_evidence_counts,
  USER_PROVIDED_LICENSED_UI_THEME_DERIVATIVE: additions.length };
const manifest = { ...baseManifest,
  input_web_head: webHead,
  asset_count: assets.length,
  classification_scope: `${baseManifest.classification_scope}; v1.2.0 adds UI_THEME_PRODUCT_SCOPE_V1 runtime art`,
  expected_package_tree_sha256: tree,
  source_class_counts: { ...baseManifest.source_class_counts,
    PRIVATE_PACKAGE_REQUIRED: baseManifest.source_class_counts.PRIVATE_PACKAGE_REQUIRED + additions.length },
  origin_evidence_counts: origin,
  package_required_asset_count: assets.length,
  base_release: { release_tag: 'web-runtime-assets-v1.1.0', package_sha256: baseLock.package_sha256,
    manifest_sha256: baseLock.manifest_sha256, asset_count: baseLock.asset_count },
  ui_theme_scope: scope,
  approval_reference: 'WEB_UI_THEME_PRIVATE_ASSET_RELEASE_V1_2_0',
  assets,
};
if (validateManifest(manifest) !== tree) throw new Error('manifest_tree_invalid');
const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 1)}\n`);

mkdirSync(destination, { recursive: false });
cpSync(join(base, 'assets'), join(destination, 'assets'), { recursive: true, errorOnExist: true });
for (const asset of additions) {
  const target = join(destination, 'assets', ...asset.relative_path.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, readFileSync(asset.relative_path), { flag: 'wx' });
}
const baseProvenance = JSON.parse(readFileSync(join(base, 'provenance.json'), 'utf8'));
writeFileSync(join(destination, 'manifest.json'), manifestBytes);
writeFileSync(join(destination, 'provenance.json'), `${JSON.stringify({
  ...baseProvenance, package_version: '1.2.0',
  base_package: { package_version: '1.1.0', package_sha256: baseLock.package_sha256 },
  ui_theme_scope: scope, ui_theme_sources: sources,
}, null, 2)}\n`);
const lock = { schema_version: 1, package_id: baseLock.package_id, package_version: '1.2.0',
  asset_count: assets.length, manifest_sha256: sha256(manifestBytes), created_from_web_head: webHead };
writeFileSync(join(destination, 'asset-package.json'), `${JSON.stringify({
  schema_version: 1, source_authority: 'PRIVATE_CANONICAL_ASSET_PACKAGE', ...lock,
  asset_tree_sha256: tree, approval_reference: 'WEB_UI_THEME_PRIVATE_ASSET_RELEASE_V1_2_0',
}, null, 2)}\n`);
lock.package_sha256 = packageDigest(destination, tree);
const result = validatePackage(destination, manifest, tree, lock);
if (!result.ok) throw new Error(JSON.stringify(result));
writeFileSync(join(control, 'web-runtime-assets-manifest-v1.2.0.json'), manifestBytes);
writeFileSync(join(control, 'web-runtime-asset-package-lock-v1.2.0.json'), `${JSON.stringify(lock, null, 2)}\n`);
console.log(JSON.stringify({ package: destination, ...lock, asset_tree_sha256: tree,
  added: additions.length, scope, verification: result }));
}
}
