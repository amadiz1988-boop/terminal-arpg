// Exact existing auction bookkeeping schema. No SQL execution or generic migration registry.
import {auctionProfile} from './krm-auction-build.mjs';
import {enumAppend,withoutEnumAppend} from './krm-enum-append.mjs';
export const AUCTION_WEB_SQL_PATH='ops/ro-stack/auction-web-schema.sql';
export const AUCTION_WEB_SQL_HASH='235681fbc760f22bba9ea0f530b2cb54d54eec04a6ecc65d4dd891e8f90694a6';
export function auctionWebSchemaSpec(){
  const collation={character_set_default:'utf8mb4'};
  const rows=[['web_auction_player',[['char_id','int unsigned']],['char_id'],[]],
    ['web_auction_watch',[['char_id','int unsigned'],['kind','varchar(8)'],['target_id','bigint unsigned']],['char_id','kind','target_id'],[]],
    ['web_auction_text_request',[['char_id','int unsigned'],['request_id','char(36)'],['payload_hash','char(64)'],['kind','varchar(8)'],['day_key','int unsigned'],['created_at','bigint unsigned'],['receipt_json','text']],
      ['char_id','request_id'],[{name:'text_quota',non_unique:1,columns:['char_id','kind','day_key']}]]];
  return {kind:'ADDITIVE_TABLE_SET',tables:rows.map(([table,cols,primary,indexes])=>({kind:'ADDITIVE_CREATE_TABLE',table,collation,
    columns:cols.map(([name,type])=>{const text=/^(?:varchar|char|text)/.test(type);return {name,type,nullable:'NO',default:null,extra:'',charset:text?'utf8mb4':null,collation:text?collation:null};}),
    primary,indexes,checks:[]})),rollback:'RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA'};
}
export function auctionWebSchema(c){
  if(enumAppend(c))return auctionWebSchema(withoutEnumAppend(c));
  if(c.sql?.length!==8)return null;const r=c.sql[7];auctionProfile(c);
  if(r.path!==AUCTION_WEB_SQL_PATH||r.git_blob_sha256!==AUCTION_WEB_SQL_HASH||r.source_authority!=='WEB'||
    r.source_sha!==c.web?.accepted_source_sha||!/^[a-f0-9]{40}$/.test(r.source_sha)||
    JSON.stringify(r.schema_contract)!==JSON.stringify(auctionWebSchemaSpec())||
    c.rollback?.sql!=='RETAIN_ADDITIVE_SCHEMA_AND_TRANSACTION_DATA'||c.rollback.automatic_destructive_sql!==false)
    throw Error('KRM_AUCTION_WEB_SQL_CONTRACT');
  return r.schema_contract;
}
