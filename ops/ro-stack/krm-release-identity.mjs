import fs from 'node:fs';
import { createHash } from 'node:crypto';

// Tooling authority is independent of the immutable player Web candidate.
export const KRM = JSON.parse(fs.readFileSync(new URL(
  '../../docs/project-control/ci824-krm-release-contract.json', import.meta.url), 'utf8'));
export const krmDigest = bytes => createHash('sha256').update(bytes).digest('hex');
export function krmAdditiveSqlRetention() {
  if(KRM.sql.length===3)return null;
  const row=KRM.sql[3],spec=row?.schema_contract;
  if(KRM.sql.length!==4 || row.path!=='sql-files/upgrades/upgrade_20260928_combat_observation.sql' ||
    !/^[a-f0-9]{64}$/i.test(row.git_blob_sha256||'') || spec?.table!=='persistent_agent_combat_event' ||
    spec.kind!=='ADDITIVE_CREATE_TABLE' || spec.life_schema_unchanged!==true ||
    spec.retention?.seconds!==7200 || spec.retention?.maxRowsPerCharacter!==5000 ||
    KRM.rollback.sql!=='RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA' || KRM.rollback.automatic_destructive_sql!==false ||
    spec.rollback!==KRM.rollback.sql)throw Error('KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
  return {schema_version:'krm-schema-retained-rollback-v1',migration:row.path,sha256:row.git_blob_sha256,
    table:spec.table,receipt_stage:'sql-3',disposition:'RETAIN_SCHEMA_DATA_AND_MIGRATION_RECEIPT',
    automatic_drop:false,automatic_fact_deletion:false,automatic_receipt_deletion:false,
    code_rollback_scope:['WEB','NATIVE','CONFIG'],retention:{seconds:7200,maxRowsPerCharacter:5000},
    retention_semantics:'NORMAL_RETENTION_ONLY; NEVER_DELETE_FACTS_AS_CODE_ROLLBACK'};
}
export const isKrm = manifest => manifest?.promotion_mode === KRM.mode;
export const krmAsset = p => KRM.assets.additional_paths.find(row => row.relative_path === p);
// Only named login backgrounds may be retired by a sealed Web overlay amendment.
export const KRM_RETIRABLE_LOGIN_BACKGROUND =
  /^public\/ro\/client\/ui\/(?:original\/login\/t_login\.jpg|login-background-0[0-9]\.png)$/;
// Private asset rows retired by the last overlay's live amendment of the pinned
// composite predecessor. The pinned asset manifest itself is never edited.
export function krmRetiredAssetPaths(krm = KRM) {
  const overlays = krm.rollover?.predecessor?.web_overlays || [];
  const removed = overlays.at(-1)?.live_amendment?.removed || [];
  const paths = removed.map(x => x?.path);
  if (!paths.every(p => typeof p === 'string' && KRM_RETIRABLE_LOGIN_BACKGROUND.test(p)) ||
    new Set(paths).size !== paths.length) throw Error('KRM_RETIRED_ASSET_INVALID');
  return paths;
}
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
