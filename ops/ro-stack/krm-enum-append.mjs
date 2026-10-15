import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';

// Registration grants source/schema recognition only. Active migration stages
// still require a sealed contract, exact Git bytes, ownership and readback.
export const MONSTER_ZENY_SQL=JSON.parse(fs.readFileSync(new URL(
  '../../docs/project-control/ci824-krm-release-contract.json',import.meta.url),'utf8')).sql_extensions[0];
const need=(ok)=>{if(!ok)throw Error('KRM_ENUM_APPEND_CONTRACT_INVALID');};
export function enumValues(type){
  const match=/^enum\((.*)\)$/i.exec(String(type));
  if(!match)return null;
  const tokens=match[1].match(/'(?:[^']|'')*'/g)||[];
  if(tokens.length===0||tokens.join(',')!==match[1].replace(/\s+(?=(?:[^']*'[^']*')*[^']*$)/g,''))return null;
  return tokens.map(x=>x.slice(1,-1).replaceAll("''","'"));
}
export function sqlTypeMatches(actual,expected){
  const a=enumValues(actual),e=enumValues(expected);
  if(a||e)return !!a&&!!e&&isDeepStrictEqual(a,e);
  const normalize=x=>String(x).toLowerCase().replace(/\b(tinyint|smallint|mediumint|int|bigint)\(\d+\)/g,'$1');
  return normalize(actual)===normalize(expected);
}
export function enumRegistration(contract){
  const row=MONSTER_ZENY_SQL,spec=row.schema_contract;
  const base=contract.sql?.[spec.predecessor_sql_index]?.schema_contract;
  if(base?.table!==spec.table)return null;
  const column=base.columns.find(x=>x.name===spec.column);
  need(isDeepStrictEqual(enumValues(column?.type),spec.before_values)&&spec.appended_values.length===1&&
    !spec.before_values.includes(spec.appended_values[0])&&spec.life_schema_unchanged===true&&
    contract.rollback?.sql===spec.rollback&&contract.rollback?.automatic_destructive_sql===false);
  return row;
}
export function enumAppend(contract){
  const positions=contract.sql?.flatMap((r,i)=>r.path===MONSTER_ZENY_SQL.path||r.schema_contract?.kind==='APPEND_ENUM_VALUE'?[i]:[])||[];
  if(!positions.length)return null;
  need(positions.length===1&&positions[0]===contract.sql.length-1&&
    isDeepStrictEqual(contract.sql.at(-1),MONSTER_ZENY_SQL)&&!!enumRegistration(contract));
  return contract.sql.at(-1);
}
export function withoutEnumAppend(contract){return {...contract,sql:contract.sql.slice(0,-1)};}
export function enumAfterSchema(base,spec){
  const after=structuredClone(base);
  after.columns.find(x=>x.name===spec.column).type='enum('+[...spec.before_values,...spec.appended_values]
    .map(x=>"'"+x.replaceAll("'","''")+"'").join(',')+')';
  return after;
}
export function enumRetention(contract){
  const row=enumAppend(contract);if(!row)return null;
  return {schema_version:'krm-enum-retained-rollback-v1',migration:row.path,sha256:row.git_blob_sha256,
    table:row.schema_contract.table,column:row.schema_contract.column,receipt_stage:'sql-'+(contract.sql.length-1),
    disposition:'RETAIN_SCHEMA_DATA_AND_MIGRATION_RECEIPT',automatic_drop:false,
    automatic_fact_deletion:false,automatic_receipt_deletion:false,automatic_enum_shrink:false};
}
