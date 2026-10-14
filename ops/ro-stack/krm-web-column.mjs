import {auctionWebSchema,AUCTION_WEB_SQL_PATH} from './krm-auction-web-schema.mjs';
// Exact G106 Web-owned migration. No arbitrary SQL path, schema, or source override.
import {createHash} from 'node:crypto';
import {enumAppend,withoutEnumAppend} from './krm-enum-append.mjs';
export const WEB_COLUMN_PATH='sql-files/upgrades/2026-10-07-web-master-volume.sql';
export const WEB_COLUMN_SQL='ALTER TABLE web_preferences WAIT 5\n  ADD COLUMN IF NOT EXISTS master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100, ALGORITHM=INSTANT, LOCK=NONE;\n';
export const WEB_COLUMN_HASH=createHash('sha256').update(WEB_COLUMN_SQL).digest('hex');
const tuples=[['account_id','int unsigned',null],['music_enabled','tinyint unsigned','1'],['sound_enabled','tinyint unsigned','1'],['music_volume','tinyint unsigned','40'],['sound_volume','tinyint unsigned','70'],['damage_floats_enabled','tinyint unsigned','1'],['damage_float_size','tinyint unsigned','14'],['damage_float_scale','smallint unsigned','500'],['damage_float_opacity','tinyint unsigned','100'],['damage_float_weight','smallint unsigned','800'],['damage_float_font','varchar(16)',"'classic'"],['damage_float_position_x','tinyint unsigned','72'],['damage_float_position_y','tinyint unsigned','72'],['damage_float_arc','smallint unsigned','100'],['pet_companion_enabled','tinyint unsigned','1'],['pet_companion_species','varchar(32)',"'bulbasaur'"],['pet_companion_size','smallint unsigned','72'],['pet_activity_level','varchar(8)',"'normal'"],['pet_idle_sleep_enabled','tinyint unsigned','1'],['pet_reduce_activity_in_log','tinyint unsigned','1'],['show_pet_in_profile','tinyint unsigned','0'],['show_pet_in_ranking','tinyint unsigned','0'],['updated_at','bigint unsigned',null]];
export function webColumnSpec(){return {kind:'ADDITIVE_WEB_COLUMN',table:'web_preferences',collation:'utf8mb4_unicode_ci',columns:tuples.map(([name,type,def])=>({name,type,nullable:'NO',default:def,extra:''})),primary:['account_id'],indexes:[],checks:[],added_column:{name:'master_volume',type:'tinyint unsigned',nullable:'NO',default:'100',extra:''},rollback:'RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA'};}
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function webColumn(contract){
 if(enumAppend(contract))return webColumn(withoutEnumAppend(contract));
 if(![6,7,8].includes(contract.sql?.length))return null;
 const row=contract.sql[5];
 if(row.path!==WEB_COLUMN_PATH||row.source_authority!=='WEB'||row.source_sha!==contract.web?.accepted_source_sha||!/^[a-f0-9]{40}$/.test(row.source_sha)||row.git_blob_sha256!==WEB_COLUMN_HASH||!equal(row.schema_contract,webColumnSpec()))throw Error('KRM_WEB_COLUMN_CONTRACT_INVALID');
 return row.schema_contract;
}
export function sqlSourceRoot(row,contract,nativeRoot,webRoot){
 if(row.path===AUCTION_WEB_SQL_PATH){if(!auctionWebSchema(contract)||!equal(row,contract.sql[7])||!webRoot)throw Error('KRM_AUCTION_WEB_SQL_SOURCE');return webRoot;}
 if(row.path!==WEB_COLUMN_PATH)return nativeRoot;
 if(!webColumn(contract)||!equal(row,contract.sql[5])||!webRoot)throw Error('KRM_WEB_COLUMN_SOURCE_INVALID');
 return webRoot;
}
export function sqlStateAllowed(contract,index,state,adopted){
 if(index<adopted)return state==='AFTER';
 if(enumAppend(contract)){
  if(index===contract.sql.length-1)return state==='BEFORE';
  return sqlStateAllowed(withoutEnumAppend(contract),index,state,adopted);
 }
 return state==='BEFORE'||state==='AFTER'&&(index===5&&!!webColumn(contract)||index===6&&[7,8].includes(contract.sql?.length)&&
  contract.sql[6].path==='sql-files/upgrades/upgrade_20261008_g8l_auction.sql'&&
  contract.sql[6].git_blob_sha256?.toLowerCase()==='468a2bc7c121d0423124b274c888b6beaa1ffa39d236fa319041b1ee4179ed5a'&&
  contract.sql[6].schema_contract?.kind==='ADDITIVE_TABLE_SET'||index===7&&!!auctionWebSchema(contract));
}
export function webColumnRetention(contract){
 const spec=webColumn(contract);if(!spec)return null;
 return {schema_version:'krm-web-column-retained-rollback-v1',migration:WEB_COLUMN_PATH,sha256:WEB_COLUMN_HASH,table:spec.table,column:'master_volume',receipt_stage:'sql-5',disposition:'RETAIN_COLUMN_DATA_AND_MIGRATION_RECEIPT',automatic_drop:false,automatic_fact_deletion:false,automatic_receipt_deletion:false};
}
