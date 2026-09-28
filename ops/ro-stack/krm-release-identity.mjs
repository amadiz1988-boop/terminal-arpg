import fs from 'node:fs';
import { createHash } from 'node:crypto';

// Tooling authority is independent of the immutable player Web candidate.
export const KRM = JSON.parse(fs.readFileSync(new URL(
  '../../docs/project-control/ci824-krm-release-contract.json', import.meta.url), 'utf8'));
export const krmDigest = bytes => createHash('sha256').update(bytes).digest('hex');
export const isKrm = manifest => manifest?.promotion_mode === KRM.mode;
export const krmAsset = p => KRM.assets.additional_paths.find(row => row.relative_path === p);
export function isPinnedKrmManifest(manifest) {
  // The private publisher emits this exact UTF-8/LF JSON representation.
  return krmDigest(JSON.stringify(manifest, null, 2) + '\n') === KRM.assets.manifest_sha256;
}
export function assertKrmTuple(m) {
  if (!isKrm(m) || m.web_git_sha !== KRM.web.accepted_source_sha ||
      m.candidate_commit !== KRM.web.accepted_source_sha ||
      m.candidate_native_commit !== KRM.native.accepted_source_sha ||
      m.asset_git_sha !== KRM.assets.git_sha ||
      m.asset_release !== KRM.assets.release_tag ||
      m.asset_package_sha256 !== KRM.assets.package_sha256 ||
      m.asset_manifest_sha256 !== KRM.assets.manifest_sha256)
    throw Error('KRM_RELEASE_TUPLE_CHANGED');
}
