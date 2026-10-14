import {auctionWebSchema,AUCTION_WEB_SQL_PATH,AUCTION_WEB_SQL_HASH} from './krm-auction-web-schema.mjs';
import {AUCTION_PINS,AUCTION_PROFILE,auctionProfile} from './krm-auction-build.mjs';
import fs from 'node:fs';
import {enumAppend,enumRetention,withoutEnumAppend,MONSTER_ZENY_SQL} from './krm-enum-append.mjs';
import {scopedProfile,SCOPED_CONFIG} from './krm-scoped-native-build.mjs';
import {webColumn,webColumnRetention,WEB_COLUMN_PATH} from './krm-web-column.mjs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {validateReleaseData,canonical,fixedExecutorIdentity} from './krm-release-data.mjs';
import {assertHp60Contract,toolingRefForRelease} from './krm-hp60-successor.mjs';
import { createHash } from 'node:crypto';

// Tooling authority is independent of the immutable player Web candidate.
export const KRM = JSON.parse(fs.readFileSync(new URL(
  '../../docs/project-control/ci824-krm-release-contract.json', import.meta.url), 'utf8'));
const historicalKrm = KRM;
export const G112_NATIVE_SHA='244e22974690e55cdc531dd5cecb79b56abe8461';
export const krmDigest = bytes => createHash('sha256').update(bytes).digest('hex');
// Exact G108 repair only; this is not an arbitrary migration registry.
export function krmServiceHistorySpec() {
  const text=(name,type,nullable='NO')=>({name,type,nullable,default:null,extra:'',charset:'utf8mb4',collation:'utf8mb4_unicode_ci'});
  const scalar=(name,type,nullable='NO')=>({name,type,nullable,default:null,extra:'',charset:null,collation:null});
  return {kind:'ADDITIVE_INDEX',table:'persistent_agent_command',collation:'utf8mb4_unicode_ci',
    columns:[text('command_id','char(36)'),scalar('char_id','int unsigned'),text('action','varchar(48)'),
      text('payload','longtext'),text('payload_hash','char(64)'),scalar('expected_revision','bigint unsigned'),
      text('command_status','varchar(16)'),text('reason_code','varchar(64)','YES'),scalar('resulting_revision','bigint unsigned','YES'),
      scalar('requested_at','datetime(3)'),scalar('accepted_at','datetime(3)','YES'),scalar('confirmed_at','datetime(3)','YES'),text('result_json','longtext','YES')],
    primary:['command_id'],indexes:[{name:'ix_agent_command_pending',non_unique:1,columns:['char_id','command_status','requested_at']}],checks:[],
    added_index:{name:'ix_agent_command_service_history',non_unique:1,columns:['char_id','action','command_status','accepted_at','requested_at']},
    rollback:'RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA'};
}
// Exact Native557 auction migration. The aggregate stays one migration stage.
export const AUCTION_SQL_PATH='sql-files/upgrades/upgrade_20261008_g8l_auction.sql';
export const AUCTION_SQL_HASH='468a2bc7c121d0423124b274c888b6beaa1ffa39d236fa319041b1ee4179ed5a';
export const AUCTION_NATIVE_SHA='557ffba10954eb611353d694c1e20cfa91ceb9bf';
const auctionTableRows=[["g8l_auction_item_hold",[["unique_id","bigint unsigned","NO",null,""],["detected_at","bigint unsigned","NO",null,""],["reason","varchar(32)","NO",null,""]],["unique_id"],[]],["g8l_auction_listing",[["listing_id","bigint unsigned","NO",null,"auto_increment"],["seller_account_id","int unsigned","NO",null,""],["seller_char_id","int unsigned","NO",null,""],["seller_name","varchar(30)","NO",null,""],["nameid","int unsigned","NO",null,""],["amount","int unsigned","NO",null,""],["refine","tinyint unsigned","NO",null,""],["unique_id","bigint unsigned","NO",null,""],["item_json","text","NO",null,""],["unit_price","bigint unsigned","NO",null,""],["total_price","bigint unsigned","NO",null,""],["listing_fee","bigint unsigned","NO",null,""],["state","varchar(16)","NO",null,""],["version","bigint unsigned","NO",null,""],["create_command_id","char(36)","NO",null,""],["reserve_command_id","char(36)","YES",null,""],["buyer_account_id","int unsigned","NO","0",""],["buyer_char_id","int unsigned","NO","0",""],["created_at","bigint unsigned","NO",null,""],["expires_at","bigint unsigned","NO",null,""],["settled_at","bigint unsigned","NO","0",""]],["listing_id"],[{"name":"listing_create_command","non_unique":0,"columns":["create_command_id"]},{"name":"listing_state_expiry","non_unique":1,"columns":["state","expires_at"]},{"name":"listing_seller_state","non_unique":1,"columns":["seller_char_id","state"]},{"name":"listing_item_state","non_unique":1,"columns":["nameid","state"]}]],["g8l_auction_order",[["order_id","bigint unsigned","NO",null,"auto_increment"],["buyer_account_id","int unsigned","NO",null,""],["buyer_char_id","int unsigned","NO",null,""],["buyer_name","varchar(30)","NO",null,""],["nameid","int unsigned","NO",null,""],["category","varchar(20)","NO",null,""],["unit_price","bigint unsigned","NO",null,""],["quantity_total","int unsigned","NO",null,""],["quantity_filled","int unsigned","NO","0",""],["quantity_reserved","int unsigned","NO","0",""],["deposit_remaining","bigint unsigned","NO",null,""],["listing_fee","bigint unsigned","NO",null,""],["state","varchar(16)","NO",null,""],["version","bigint unsigned","NO",null,""],["create_command_id","char(36)","NO",null,""],["created_at","bigint unsigned","NO",null,""],["expires_at","bigint unsigned","NO",null,""],["settled_at","bigint unsigned","NO","0",""]],["order_id"],[{"name":"order_create_command","non_unique":0,"columns":["create_command_id"]},{"name":"order_state_expiry","non_unique":1,"columns":["state","expires_at"]},{"name":"order_buyer_state","non_unique":1,"columns":["buyer_char_id","state"]},{"name":"order_item_state","non_unique":1,"columns":["nameid","state"]}]],["g8l_auction_order_fill",[["fill_id","bigint unsigned","NO",null,"auto_increment"],["order_id","bigint unsigned","NO",null,""],["command_id","char(36)","NO",null,""],["seller_account_id","int unsigned","NO",null,""],["seller_char_id","int unsigned","NO",null,""],["quantity","int unsigned","NO",null,""],["payment","bigint unsigned","NO",null,""],["tax","bigint unsigned","NO",null,""],["item_json","text","NO",null,""],["state","varchar(16)","NO",null,""],["created_at","bigint unsigned","NO",null,""]],["fill_id"],[{"name":"fill_command","non_unique":0,"columns":["command_id"]},{"name":"fill_order_state","non_unique":1,"columns":["order_id","state"]}]],["g8l_mail",[["mail_id","bigint unsigned","NO",null,"auto_increment"],["dest_char_id","int unsigned","NO",null,""],["sender_kind","varchar(8)","NO",null,""],["sender_name","varchar(30)","NO",null,""],["title","varchar(64)","NO",null,""],["body","text","NO",null,""],["is_read","tinyint unsigned","NO","0",""],["is_starred","tinyint unsigned","NO","0",""],["created_at","bigint unsigned","NO",null,""],["source_ref","varchar(80)","YES",null,""]],["mail_id"],[{"name":"mail_source_ref","non_unique":0,"columns":["source_ref"]},{"name":"mail_dest","non_unique":1,"columns":["dest_char_id","mail_id"]}]],["g8l_mail_attachment",[["attachment_id","bigint unsigned","NO",null,"auto_increment"],["mail_id","bigint unsigned","NO",null,""],["kind","varchar(8)","NO",null,""],["nameid","int unsigned","NO","0",""],["amount","int unsigned","NO","0",""],["unique_id","bigint unsigned","NO","0",""],["item_json","text","YES",null,""],["zeny","bigint unsigned","NO","0",""],["state","varchar(12)","NO",null,""],["claim_command_id","char(36)","YES",null,""],["version","bigint unsigned","NO",null,""]],["attachment_id"],[{"name":"attachment_mail_kind","non_unique":0,"columns":["mail_id","kind"]},{"name":"attachment_state","non_unique":1,"columns":["state"]}]],["g8l_ledger",[["entry_id","bigint unsigned","NO",null,"auto_increment"],["command_id","char(36)","NO",null,""],["operation","varchar(24)","NO",null,""],["from_kind","varchar(12)","NO",null,""],["from_ref","varchar(40)","NO",null,""],["to_kind","varchar(12)","NO",null,""],["to_ref","varchar(40)","NO",null,""],["nameid","int unsigned","NO","0",""],["unique_id","bigint unsigned","NO","0",""],["amount","int unsigned","NO","0",""],["zeny","bigint unsigned","NO","0",""],["created_at","bigint unsigned","NO",null,""]],["entry_id"],[{"name":"ledger_command","non_unique":1,"columns":["command_id"]},{"name":"ledger_unique","non_unique":1,"columns":["unique_id"]}]],["g8l_boundary_intent",[["command_id","char(36)","NO",null,""],["account_id","int unsigned","NO",null,""],["char_id","int unsigned","NO",null,""],["operation","varchar(24)","NO",null,""],["target_ref","varchar(40)","NO",null,""],["before_json","text","NO",null,""],["after_json","text","NO",null,""],["state","varchar(12)","NO",null,""],["created_at","bigint unsigned","NO",null,""],["updated_at","bigint unsigned","NO",null,""]],["command_id"],[{"name":"intent_char_state","non_unique":1,"columns":["char_id","state"]}]]];
export function krmAuctionSchemaSpec(){
 const collation={character_set_default:'utf8mb4'};
 return {kind:'ADDITIVE_TABLE_SET',tables:auctionTableRows.map(([table,columns,primary,indexes])=>({
  kind:'ADDITIVE_CREATE_TABLE',table,collation,columns:columns.map(([name,type,nullable,def,extra])=>{
   const text=/^(?:varchar|char|text)/.test(type);
   return {name,type,nullable,default:def,extra,charset:text?'utf8mb4':null,collation:text?collation:null};}),
  primary:[...primary],indexes:structuredClone(indexes),checks:[]})),rollback:'RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA'};
}
export function krmAuctionSchema(c){
 if(enumAppend(c))return krmAuctionSchema(withoutEnumAppend(c));
 if(![7,8].includes(c.sql?.length))return null;
 const r=c.sql[6];
 if(r.path!==AUCTION_SQL_PATH||r.git_blob_sha256?.toLowerCase()!==AUCTION_SQL_HASH||
  !(c.native?.accepted_source_sha===AUCTION_NATIVE_SHA || c.native?.accepted_source_sha===AUCTION_PINS.source&&c.native_build?.profile===AUCTION_PROFILE&&auctionProfile(c))||r.source_authority!==undefined||r.source_sha!==undefined||
  canonical(r.schema_contract)!==canonical(krmAuctionSchemaSpec())||
  c.rollback?.sql!=='RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA'||c.rollback.automatic_destructive_sql!==false)
  throw Error('KRM_AUCTION_SQL_CONTRACT_INVALID');
 return r.schema_contract;
}

export function krmServiceHistoryIndex(KRM = historicalKrm) {
  if(enumAppend(KRM))return krmServiceHistoryIndex(withoutEnumAppend(KRM));
  if(KRM.sql.length===8){auctionWebSchema(KRM);return krmServiceHistoryIndex({...KRM,sql:KRM.sql.slice(0,7)});}
  if(KRM.sql.length===7){krmAuctionSchema(KRM);return krmServiceHistoryIndex({...KRM,sql:KRM.sql.slice(0,6)});}
  if(KRM.sql.length===6){try{webColumn(KRM);}catch(cause){throw Error('KRM_SERVICE_INDEX_CONTRACT_INVALID',{cause});}return krmServiceHistoryIndex({...KRM,sql:KRM.sql.slice(0,5)});}
  if(KRM.sql.length<=4)return null;
  const row=KRM.sql[4];
  if(KRM.sql.length!==5 ||
    row?.path!=='sql-files/upgrades/2026-10-06-service-entry-history-index.sql' ||
    row.git_blob_sha256?.toLowerCase()!=='ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31' ||
    canonical(row.schema_contract)!==canonical(krmServiceHistorySpec()))throw Error('KRM_SERVICE_INDEX_CONTRACT_INVALID');
  return row.schema_contract;
}
// The additive index is sourced from its exact accepted repair commit even when
// B1 adopts the older Native binaries. No arbitrary per-row source override.
export function krmSqlSourceSha(row,KRM=historicalKrm) {
  if(row?.path===MONSTER_ZENY_SQL.path){if(!enumAppend(KRM)||canonical(row)!==canonical(KRM.sql.at(-1)))throw Error('KRM_ENUM_APPEND_SOURCE_INVALID');return row.source_sha;}
  if(row?.path===AUCTION_WEB_SQL_PATH){auctionWebSchema(KRM);if(canonical(row)!==canonical(KRM.sql[7]))throw Error('KRM_AUCTION_WEB_SQL_SOURCE');return KRM.web.accepted_source_sha;}
  if(row?.path===WEB_COLUMN_PATH){webColumn(KRM);if(canonical(row)!==canonical(KRM.sql[5]))throw Error('KRM_WEB_COLUMN_SOURCE_INVALID');return KRM.web.accepted_source_sha;}
  if(row?.path==='sql-files/upgrades/2026-10-06-service-entry-history-index.sql') {
    if(!krmServiceHistoryIndex(KRM) || canonical(row)!==canonical(KRM.sql[4]))
      throw Error('KRM_SERVICE_INDEX_CONTRACT_INVALID');
    return 'bfd4c1a161617e0f55f099e354928cd945bfd74a';
  }
  return KRM.native.accepted_source_sha;
}
export function krmAdditiveSqlRetention(KRM = historicalKrm,index) {
  if(enumAppend(KRM)){const added=enumRetention(KRM);if(index===KRM.sql.length-1)return added;const prior=krmAdditiveSqlRetention(withoutEnumAppend(KRM),index);return index===undefined?{schema_version:'krm-schema-retained-rollback-v2',migrations:[...(prior.migrations||[prior]),added]}:prior;}
  if(KRM.sql.length===8){const spec=auctionWebSchema(KRM),added={schema_version:'krm-table-set-retained-rollback-v1',migration:AUCTION_WEB_SQL_PATH,
    sha256:AUCTION_WEB_SQL_HASH,tables:spec.tables.map(t=>t.table),receipt_stage:'sql-7',disposition:'RETAIN_SCHEMA_DATA_AND_MIGRATION_RECEIPT',
    automatic_drop:false,automatic_fact_deletion:false,automatic_receipt_deletion:false};
    if(index===7)return added;const prior=krmAdditiveSqlRetention({...KRM,sql:KRM.sql.slice(0,7)},index);
    return index===undefined?{...prior,migrations:[...prior.migrations,added]}:prior;
  }
  if(KRM.sql.length===7){
    const spec=krmAuctionSchema(KRM),added={schema_version:'krm-table-set-retained-rollback-v1',migration:AUCTION_SQL_PATH,
      sha256:AUCTION_SQL_HASH,tables:spec.tables.map(t=>t.table),receipt_stage:'sql-6',
      disposition:'RETAIN_SCHEMA_DATA_AND_MIGRATION_RECEIPT',automatic_drop:false,automatic_fact_deletion:false,automatic_receipt_deletion:false};
    if(index===6)return added;
    const prior=krmAdditiveSqlRetention({...KRM,sql:KRM.sql.slice(0,6)},index);
    return index===undefined?{...prior,migrations:[...prior.migrations,added]}:prior;
  }
  if(KRM.sql.length===6){const added=webColumnRetention(KRM);if(index===5)return added;const prior=krmAdditiveSqlRetention({...KRM,sql:KRM.sql.slice(0,5)},index);return index===undefined?{...prior,migrations:[...prior.migrations,added]}:prior;}
  if(KRM.sql.length===3)return null;
  const row=KRM.sql[3],spec=row?.schema_contract;
  if(![4,5].includes(KRM.sql.length) || row.path!=='sql-files/upgrades/upgrade_20260928_combat_observation.sql' ||
    !/^[a-f0-9]{64}$/i.test(row.git_blob_sha256||'') || spec?.table!=='persistent_agent_combat_event' ||
    spec.kind!=='ADDITIVE_CREATE_TABLE' || spec.life_schema_unchanged!==true ||
    spec.retention?.seconds!==7200 || spec.retention?.maxRowsPerCharacter!==5000 ||
    KRM.rollback.sql!=='RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA' || KRM.rollback.automatic_destructive_sql!==false ||
    spec.rollback!==KRM.rollback.sql)throw Error('KRM_SCHEMA_RETAINED_ROLLBACK_REQUIRED');
  const combat={schema_version:'krm-schema-retained-rollback-v1',migration:row.path,sha256:row.git_blob_sha256,
    table:spec.table,receipt_stage:'sql-3',disposition:'RETAIN_SCHEMA_DATA_AND_MIGRATION_RECEIPT',
    automatic_drop:false,automatic_fact_deletion:false,automatic_receipt_deletion:false,
    code_rollback_scope:['WEB','NATIVE','CONFIG'],retention:{seconds:7200,maxRowsPerCharacter:5000},
    retention_semantics:'NORMAL_RETENTION_ONLY; NEVER_DELETE_FACTS_AS_CODE_ROLLBACK'};
  const service=krmServiceHistoryIndex(KRM);
  if(!service || index===3)return combat;
  const added={schema_version:'krm-index-retained-rollback-v1',migration:KRM.sql[4].path,sha256:KRM.sql[4].git_blob_sha256,
    table:service.table,index:service.added_index,receipt_stage:'sql-4',disposition:'RETAIN_INDEX_DATA_AND_MIGRATION_RECEIPT',
    automatic_drop:false,automatic_fact_deletion:false,automatic_receipt_deletion:false};
  if(index===4)return added;
  if(index!==undefined)throw Error('KRM_SQL_RETENTION_INDEX_INVALID');
  return {schema_version:'krm-schema-retained-rollback-v2',migrations:[combat,added]};
}
export const isKrm = (manifest,krm=KRM) => manifest?.promotion_mode === krm.mode;
export const krmAsset = (p,krm=KRM) => krm.assets.additional_paths.find(row => row.relative_path === p);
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
export function isPinnedKrmManifest(manifest,KRM=historicalKrm) {
  // The private publisher emits this exact UTF-8/LF JSON representation.
  return krmDigest(JSON.stringify(manifest, null, 2) + '\n') === KRM.assets.manifest_sha256;
}
export function assertKrmTuple(m,KRM=historicalKrm) {
  if (!isKrm(m,KRM) || m.web_git_sha !== KRM.web.accepted_source_sha ||
      m.candidate_commit !== KRM.web.accepted_source_sha ||
      m.candidate_native_commit !== KRM.native.accepted_source_sha ||
      m.asset_git_sha !== KRM.assets.git_sha ||
      m.asset_release !== KRM.assets.release_tag ||
      m.asset_package_sha256 !== KRM.assets.package_sha256 ||
      m.asset_manifest_sha256 !== KRM.assets.manifest_sha256)
    throw Error('KRM_RELEASE_TUPLE_CHANGED');
}

// A producer input binding grants no lease/admission/apply authority. The final
// release still needs its independent canonical admission after bundle creation.
const sealBindings = new WeakMap();
const sealCalls = new WeakMap();
const ensure = (ok,code) => { if(!ok)throw Error('KRM_SEAL_BINDING_'+code); };
const freeze = value => { if(value && typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value; };
export function readKrmSealInput(file,sha256) {
  return JSON.parse(readKrmSealBytes(file,sha256));
}
function readKrmSealBytes(file,sha256) {
  ensure(typeof file==='string' && path.isAbsolute(file) && !path.resolve(file).toLowerCase().split(path.sep).includes('ghost-island-production'), 'SOURCE_INPUT_REQUIRED');
  ensure(/^[a-f0-9]{64}$/i.test(sha256||''),'HASH_REQUIRED');
  ensure(fs.realpathSync.native(file).toLowerCase()===path.resolve(file).toLowerCase() && fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink() && fs.statSync(file).size<=16*2**20,'INPUT_FILE');
  const bytes=fs.readFileSync(file);ensure(krmDigest(bytes)===sha256.toLowerCase(),'HASH_CHANGED');
  return bytes;
}
// Only one parent seal call owns this scope. Live/executor authority is never cached.
export async function withKrmSealCall(options,fn) {
  if(!options.binding)return fn(undefined);
  ensure(sealBindings.has(options.binding),'CONTEXT_REQUIRED');
  const call=Object.freeze({});
  sealCalls.set(call,{binding:options.binding,productionRoot:path.resolve(options.productionRoot).toLowerCase(),
    nativeRoot:path.resolve(options.nativeRoot).toLowerCase(),validator:null});
  try{return await fn(call);}finally{sealCalls.delete(call);}
}
function sealValidatorIdentity() {
  return krmDigest(Buffer.concat([fs.readFileSync(new URL(import.meta.url)),
    fs.readFileSync(new URL('./krm-release-data.mjs',import.meta.url)),
    Buffer.from(bindKrmSealInputs.toString()+validateReleaseData.toString())]));
}
export function loadKrmSealBinding(inputs) {return bindKrmSealInputs(inputs,readKrmSealInput);}
function bindKrmSealInputs({contractFile,contractSha256,releaseFile,releaseSha256,manifestPath,manifestSha256,buildReceipt,buildSha256,owner},reader) {
  const contract=reader(contractFile,contractSha256),release=validateReleaseData(reader(releaseFile,releaseSha256));
  assertHp60Contract(release,contract);
  ensure(Object.keys(contract).every(k=>Object.keys(KRM).includes(k)||['binding','native_build_reuse'].includes(k)),'CONTRACT_FIELDS');
  ensure(contract.schema_version===1 && contract.mode===KRM.mode && release.kind==='NATIVE_SUCCESSOR','CONTRACT_KIND');
  ensure(typeof owner==='string' && owner===contract.owner && owner===release.owner_task_id,'OWNER');
  const b=contract.binding;
  ensure(b && Object.keys(b).sort().join(',')==='manifest_sha256,native_build_sha256,predecessor,release_manifest_digest','FIELDS');
  ensure(b.release_manifest_digest===release.digest && b.manifest_sha256===manifestSha256 && b.native_build_sha256===buildSha256,'INPUT_IDENTITIES');
  for(const k of ['web','native'])ensure(contract[k]?.repository===release.sources[k].repository &&
    contract[k].release_ref===release.sources[k].ref && contract[k].accepted_source_sha===release.sources[k].sha,'SOURCE_TUPLE');
  ensure('https://github.com/'+contract.assets?.repository+'.git'===release.sources.assets.repository &&
    contract.assets.release_ref===release.sources.assets.ref && contract.assets.git_sha===release.sources.assets.sha &&
    contract.assets.manifest_sha256.toUpperCase()===release.private_assets.manifest_sha256.toUpperCase() &&
    contract.assets.package_sha256.toUpperCase()===release.private_assets.package_sha256.toUpperCase(),'PRIVATE_TUPLE');
  ensure(canonical(b.predecessor)===canonical(release.predecessor),'PREDECESSOR_TUPLE');
  const p=contract.rollover?.predecessor,overlays=p?.web_overlays||[],last=overlays.at(-1);
  const control=release.predecessor.transaction,product=release.predecessor.product,cfg=contract.rollover?.config;
  // The HUNT Native APPLY successor may follow an authenticated failed control
  // transaction while retaining the last FINALIZED product. Admission checks
  // the actual closure marker and terminal revision before any seal/mutation.
  const huntFailedControl=control.status==='FAILED_CLOSED' && contract.rollover.native_mode==='APPLY' &&
    cfg?.mode==='APPLY' && cfg.value===true && canonical(cfg.changed_keys)===canonical(['WebHuntSafetyEnabled']) &&
    control.transaction_id!==product.deploy_id && control.fence>product.fence;
  const appliedControl=control.status==='APPLIED' && p?.terminal==='APPLIED' &&
    ['APPLY','ADOPT'].includes(contract.rollover.native_mode) && cfg?.mode==='ADOPT' && overlays.length===0 &&
    (contract.rollover.native_mode!=='ADOPT' || p.release?.native_sha===contract.native.accepted_source_sha) &&
    contract.rollover.evidence_closure==='CURRENT_BASELINE_V1' &&
    p.owner_task_id===owner && typeof p.lease_id==='string' && p.lease_id.length>0 &&
    p.transaction_id===control.transaction_id && p.journal_revision===control.revision &&
    p.journal_sha256?.toUpperCase()===control.receipt_sha256.toUpperCase() &&
    control.transaction_id!==product.deploy_id && control.fence>product.fence;
  ensure((appliedControl || p?.terminal==='FINALIZED') && p.transaction_id && /^[a-f0-9]{64}$/i.test(p.bundle_sha256||'') &&
    /^[a-f0-9]{64}$/i.test(p.journal_sha256||'') && Number.isSafeInteger(p.journal_revision) &&
    (appliedControl || (huntFailedControl || release.predecessor.transaction.status==='FINALIZED' &&
    release.predecessor.transaction.transaction_id===release.predecessor.product.deploy_id &&
    release.predecessor.transaction.receipt_sha256===release.predecessor.product.receipt_sha256) &&
    (last?.transaction_id||p.transaction_id)===release.predecessor.product.deploy_id &&
    (last?.final_receipt_sha256||p.final_receipt_sha256)?.toUpperCase()===release.predecessor.product.receipt_sha256.toUpperCase()),'PREDECESSOR');
  // Historical receipt readers retain their existing owner and SQL contract.
  ensure(appliedControl || !p.owner_task_id || p.owner_task_id===KRM.owner,'HISTORICAL_OWNER');
  const sqlContract=enumAppend(contract)?withoutEnumAppend(contract):contract;
  const historicalSql=canonical(sqlContract.sql)===canonical(KRM.sql);
  const serviceSql=KRM.sql.length===4 && sqlContract.sql?.length===5 &&
    canonical(sqlContract.sql.slice(0,4))===canonical(KRM.sql) && krmServiceHistoryIndex(sqlContract);
  const webSql=sqlContract.sql?.length===6 && webColumn(sqlContract) && krmServiceHistoryIndex(sqlContract) &&
    canonical(sqlContract.sql.slice(0,KRM.sql.length))===canonical(KRM.sql);
  const auctionSql=[7,8].includes(sqlContract.sql?.length) && (sqlContract.sql.length===7||auctionWebSchema(sqlContract)) && krmAuctionSchema(sqlContract) && webColumn(sqlContract) &&
    krmServiceHistoryIndex(sqlContract) && canonical(sqlContract.sql.slice(0,KRM.sql.length))===canonical(KRM.sql);
  ensure((historicalSql || serviceSql || webSql || auctionSql) && canonical(contract.rollback)===canonical(KRM.rollback),'SQL_ROLLBACK');
  ensure(contract.native_build?.source_sha===contract.native.accepted_source_sha && contract.native_build?.release_ref===contract.native.release_ref,'BUILD_CONTRACT');
  const manifest=reader(manifestPath,manifestSha256),build=reader(buildReceipt,buildSha256);
  assertKrmTuple(manifest,contract);
  ensure(build.native_git_sha===release.sources.native.sha && build.canonical_repository===release.sources.native.repository &&
    build.canonical_branch===release.sources.native.ref.slice(11) && canonical(build.native_build)===canonical(contract.native_build),'BUILD_TUPLE');
  const rows=[...manifest.files,...build.artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.path,sha256:r.sha256,source_class:'NATIVE_BINARY'})),
    ...build.config_artifacts.map(r=>({path:'.local/ro-stack/rathena/'+r.source_path,sha256:r.sha256,source_class:'NATIVE_BINARY'}))];
  ensure(rows.length===release.inventory.length && new Set(rows.map(r=>r.path.toLowerCase())).size===rows.length &&
    rows.every(r=>release.inventory.some(x=>x.path===r.path && x.sha256.toUpperCase()===r.sha256.toUpperCase() && x.source_class===r.source_class &&
      (r.size===undefined || r.size===x.size))),'INVENTORY');
  const inputs={contractFile,contractSha256,releaseFile,releaseSha256,manifestPath,manifestSha256,buildReceipt,buildSha256,owner};
  const context=freeze({contract,release,inputs});sealBindings.set(context,()=>bindKrmSealInputs(inputs,reader));return context;
}
export function assertKrmSealBinding(binding,{owner,manifestPath,buildReceipt,rollover,productionRoot,nativeRoot},call) {
  ensure(sealBindings.has(binding),'CONTEXT_REQUIRED');
  ensure(rollover===true && owner===binding.inputs.owner && manifestPath===binding.inputs.manifestPath && buildReceipt===binding.inputs.buildReceipt,'CONTEXT_CHANGED');
  const scope=call?sealCalls.get(call):null;
  if(call){ensure(scope,'CALL_CONTEXT_REQUIRED');
    ensure(scope.binding===binding && path.resolve(productionRoot).toLowerCase()===scope.productionRoot &&
      path.resolve(nativeRoot).toLowerCase()===scope.nativeRoot,'CALL_IDENTITY_CHANGED');}
  const validator=scope?sealValidatorIdentity():null;
  if(scope && scope.validator===validator){
    // Re-read every byte hash/path gate, retaining only the immutable parsed binding.
    const i=binding.inputs;
    for(const [file,sha] of [[i.contractFile,i.contractSha256],[i.releaseFile,i.releaseSha256],
      [i.manifestPath,i.manifestSha256],[i.buildReceipt,i.buildSha256]])readKrmSealBytes(file,sha);
    return binding.contract;
  }
  const fresh=sealBindings.get(binding)();ensure(canonical(fresh.contract)===canonical(binding.contract),'CONTRACT_CHANGED');
  if(scope)scope.validator=validator;
  return binding.contract;
}
export function assertKrmSealExecutor(binding,toolingRoot) {
  ensure(sealBindings.has(binding),'CONTEXT_REQUIRED');
  const git=(...args)=>{const r=spawnSync('git',args,{cwd:toolingRoot,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:2**20});ensure(r.status===0,'EXECUTOR_SOURCE_UNAVAILABLE');return r.stdout.trim();};
  const ref=toolingRefForRelease(binding.release),sha=binding.release.cutover?.executor_exact_sha;
  ensure(binding.contract.tooling_ref===ref && /^[a-f0-9]{40}$/i.test(sha||'') && git('rev-parse','HEAD')===sha &&
    !git('status','--porcelain=v1','--untracked-files=all') && git('remote','get-url','origin')===binding.release.sources.web.repository &&
    fixedExecutorIdentity(toolingRoot).sha256===binding.release.executor.sha256,'EXECUTOR_IDENTITY');
  ensure(git('ls-remote','--exit-code','origin',ref).split(/\s/)[0]===sha,'EXECUTOR_REMOTE_CHANGED');
}

export function restoreKrmSealBinding(bundle,root,verify) {
  const refs=freeze(structuredClone({contract:bundle.producer_binding?.contract,release:bundle.producer_binding?.release,manifest:bundle.manifest,build:bundle.native_build}));
  ensure(bundle.producer_binding && Object.keys(bundle.producer_binding).sort().join(',')==='contract,release' &&
    Object.entries(refs).every(([k,r])=>r?.path===({contract:'producer-contract.json',release:'producer-release.json',manifest:'manifest.json',build:'native-build.json'})[k]),'SEALED_REFERENCES');
  const contract=verify(root,refs.contract),inputs={contractFile:path.join(root,refs.contract.path),contractSha256:refs.contract.sha256,
    releaseFile:path.join(root,refs.release.path),releaseSha256:refs.release.sha256,manifestPath:path.join(root,refs.manifest.path),manifestSha256:contract.binding?.manifest_sha256,
    buildReceipt:path.join(root,refs.build.path),buildSha256:contract.binding?.native_build_sha256,owner:bundle.owner_task_id};
  return bindKrmSealInputs(inputs,(file,sha)=>{const ref=Object.values(refs).find(r=>path.resolve(file)===path.resolve(root,r.path));
    ensure(ref && /^[a-f0-9]{64}$/i.test(sha||'') && ref.sha256.toUpperCase()===sha.toUpperCase(),'SEALED_HASH');return verify(root,ref);});
}
export function krmNativeConfigPaths(contract=KRM) {
  if(scopedProfile(contract))return [...SCOPED_CONFIG];
  const legacy=['conf/persistent_agent_commands.json'],selected=contract.native_build?.config_paths;
  if(selected===undefined)return legacy;
  const exact=[...legacy,'conf/card_synthesis_pools.json','conf/world_tree_job_change.json'];
  if(contract.native?.accepted_source_sha===G112_NATIVE_SHA)exact.push('npc/kafras/functions_kafras.txt');
  ensure(canonical(selected)===canonical(exact),'NATIVE_CONFIG_PATHS');return [...exact];
}
