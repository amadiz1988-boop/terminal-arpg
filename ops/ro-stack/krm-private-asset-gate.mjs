import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KRM, krmDigest, isPinnedKrmManifest, krmRetiredAssetPaths } from './krm-release-identity.mjs';
import { boundedPath, readJson } from './legacy-production-baseline.mjs';
import { validateManifest, validatePackage, inspectAssets } from '../../scripts/materialize-web-runtime-assets.mjs';

const historicalKrm=KRM;
const toolingRoot = fileURLToPath(new URL('../../', import.meta.url));
const check = (ok, code) => { if (!ok) throw Error(code); };
function git(root, ...args) {
  const r = spawnSync('git', args, {cwd:root, encoding:'utf8', windowsHide:true, timeout:60000,
    env:{...process.env, GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'Never'}, maxBuffer:16*1024*1024});
  check(r.status === 0, 'KRM_ASSET_GIT_FAILED:' + args[0]); return r.stdout.trim();
}
export function readKrmAssetManifest(privateRoot,krm=KRM) {
  const bytes = fs.readFileSync(boundedPath(privateRoot, krm.assets.manifest_path));
  check(krmDigest(bytes) === krm.assets.manifest_sha256, 'KRM_ASSET_MANIFEST_CHANGED');
  const manifest = JSON.parse(bytes);
  check(isPinnedKrmManifest(manifest,krm) && validateManifest(manifest,krm) === krm.assets.asset_tree_sha256,
    'KRM_ASSET_MANIFEST_INVALID');
  return manifest;
}
// Payload view of the pinned manifest: rows retired by the pinned composite
// predecessor's live amendment are no longer part of the Web payload.
export function readKrmPayloadAssetManifest(privateRoot, krm = KRM) {
  const manifest = readKrmAssetManifest(privateRoot,krm), retired = krmRetiredAssetPaths(krm);
  check(retired.every(p => manifest.assets.some(row => row.relative_path === p)), 'KRM_RETIRED_ASSET_UNKNOWN');
  return {...manifest, assets: manifest.assets.filter(row => !retired.includes(row.relative_path)), retired_assets: retired};
}
export function verifyKrmAssetSources({privateRoot, basePackageRoot, stageRoot, verifyRemote = true,contract=KRM}) {
  const KRM=contract;
  const a = KRM.assets;
  check(privateRoot && basePackageRoot && stageRoot, 'KRM_ASSET_ROOTS_REQUIRED');
  for(const root of [privateRoot,basePackageRoot,stageRoot])
    check(!path.resolve(root).split(path.sep).some(x=>x.toLowerCase()==='ghost-island-production'),
      'KRM_PRODUCTION_ASSET_INPUT_FORBIDDEN');
  const remote = 'https://github.com/' + a.repository + '.git';
  check(git(privateRoot,'remote','get-url','origin') === remote &&
    git(privateRoot,'rev-parse','HEAD') === a.git_sha &&
    !git(privateRoot,'status','--porcelain=v1','--untracked-files=all'), 'KRM_PRIVATE_SOURCE_NOT_EXACT_CLEAN');
  if (verifyRemote) {
    check(git(privateRoot,'ls-remote','--exit-code','origin',a.release_ref).split(/\s/)[0] === a.git_sha,
      'KRM_ASSET_RELEASE_REF_CHANGED');
    // Reuse the existing authenticated, no-redirect immutable release verifier.
    const result = spawnSync('python', ['-B', path.join(toolingRoot,'scripts/fetch-web-runtime-private-release.py'),
      '--checkout',toolingRoot,'--release-config','web-runtime-private-release-v1.2.0.json',
      '--lock','web-runtime-asset-package-lock-v1.2.0.json','--manifest','web-runtime-assets-manifest-v1.2.0.json',
      '--verify-release-only'], {encoding:'utf8',windowsHide:true,timeout:90000});
    check(result.status === 0, 'KRM_BASE_REMOTE_VERIFICATION_FAILED');
    const verified = JSON.parse(result.stdout);
    check(verified.private === true && verified.immutable === true &&
      verified.release_id === a.components.existing_runtime_release.release_id &&
      verified.manifest_sha256 === a.components.existing_runtime_release.manifest_sha256 &&
      verified.archive_sha256 === a.components.existing_runtime_release.archive_sha256,
      'KRM_BASE_REMOTE_IDENTITY_CHANGED');
  }
  const manifest = readKrmAssetManifest(privateRoot,KRM);
  const metadataBytes = fs.readFileSync(boundedPath(privateRoot, a.package_metadata_path));
  check(krmDigest(metadataBytes) === a.package_sha256, 'KRM_PACKAGE_METADATA_CHANGED');
  const meta = JSON.parse(metadataBytes);
  check(meta.manifest_sha256 === a.manifest_sha256 && meta.asset_tree_sha256 === a.asset_tree_sha256 &&
    meta.asset_count === a.asset_count && meta.package_version === a.package_version &&
    JSON.stringify(meta.components) === JSON.stringify(a.components), 'KRM_COMPONENT_IDENTITY_CHANGED');
  const baseBytes = fs.readFileSync(boundedPath(basePackageRoot,'manifest.json'));
  check(krmDigest(baseBytes) === a.components.existing_runtime_release.manifest_sha256, 'KRM_BASE_MANIFEST_CHANGED');
  const base = JSON.parse(baseBytes);
  const lock = readJson(path.join(toolingRoot,'docs/project-control/web-runtime-asset-package-lock-v1.2.0.json'));
  check(lock.package_sha256 === a.components.existing_runtime_release.package_sha256 &&
    validatePackage(basePackageRoot, base, validateManifest(base), lock).ok, 'KRM_BASE_PACKAGE_CHANGED');
  const rows = new Map(manifest.assets.map(row => [row.relative_path,row]));
  for (const row of base.assets) check(JSON.stringify(rows.get(row.relative_path)) === JSON.stringify(row),
    'KRM_BASE_ASSET_NOT_PRESERVED');
  for (const row of manifest.assets.filter(row => row.source_provenance.kind === 'REFINE_PRIVATE_GIT_PACKAGE' ||
    row.source_provenance.kind === 'APPROVED_KRM_EXACT_BYTES' || row.source_provenance.kind === 'APPROVED_HEIMDALL_PRIVATE_GIT')) {
    const original = fs.readFileSync(boundedPath(privateRoot, row.source_provenance.private_path));
    check(original.length === row.size && krmDigest(original) === row.sha256, 'KRM_OVERLAY_BYTES_CHANGED');
  }
  for(const row of manifest.assets) boundedPath(stageRoot,row.relative_path);
  const staged = inspectAssets(stageRoot, manifest);
  check(staged.ok && staged.required_asset_count === a.asset_count, 'KRM_STAGE_ASSET_MISMATCH');
  return {available:true, valid:true, private:verifyRemote, remote_verified:verifyRemote,
    remote_model:a.remote_model, repository:a.repository, git_sha:a.git_sha,
    release_ref:a.release_ref, release_tag:a.release_tag, package_id:a.package_id,
    package_version:a.package_version, asset_count:a.asset_count,
    package_sha256:a.package_sha256, manifest_sha256:a.manifest_sha256,
    asset_tree_sha256:a.asset_tree_sha256, manifest};
}
