import test from 'node:test';
import assert from 'node:assert/strict';
import {KRM} from '../krm-release-identity.mjs';
import {classify,krmSqlSchemas} from '../krm-authority-adapter.mjs';
import {krmSqlSourceSha,krmAdditiveSqlRetention} from '../krm-release-identity.mjs';
import {MONSTER_ZENY_SQL,enumAppend,enumValues,sqlTypeMatches} from '../krm-enum-append.mjs';
import {verifyKrmSqlSuperset} from '../krm-release-bundle.mjs';
import {sqlStateAllowed} from '../krm-web-column.mjs';
import fs from 'node:fs';

const extended=()=>({...structuredClone(KRM),sql:[...structuredClone(KRM.sql),structuredClone(MONSTER_ZENY_SQL)]});
const upgraded=()=>{const rows=metadata();rows.find(x=>x.kind==='column'&&x.name==='event_type').type="enum('COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY')";return rows;};
const sqlRows=c=>c.sql.map((r,i)=>({path:r.path,sha256:r.git_blob_sha256,source:`sql/${i}.sql`}));

function metadata(contract=KRM){
  const spec=krmSqlSchemas(contract)[3];
  return [
    ...['persistent_agent_command','persistent_agent_live_inventory',spec.table].map(table=>({kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE',collation:'utf8mb4_unicode_ci'})),
    {kind:'charset',charset:'utf8mb4',default_collation:'utf8mb4_unicode_ci'},
    ...spec.columns.map((c,i)=>({...c,kind:'column',table:spec.table,ordinal:i+1,collation:c.collation&&typeof c.collation==='object'?'utf8mb4_unicode_ci':c.collation})),
    ...[{name:'PRIMARY',non_unique:0,columns:spec.primary},...spec.indexes].flatMap(x=>x.columns.map((column,i)=>({kind:'index',table:spec.table,name:x.name,non_unique:x.non_unique,column,seq:i+1,sub_part:null,index_type:'BTREE'}))),
    ...spec.checks.map(x=>({...x,kind:'check',table:spec.table,name:x.name??'combat_facts'}))
  ];
}
test('sql-3 keeps AFTER when the registered enum append is fully AFTER',()=>{
  const rows=metadata();
  rows.find(x=>x.kind==='column'&&x.name==='event_type').type="enum('COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY')";
  assert.equal(classify(3,rows,KRM).state,'AFTER');
});
test('old schema remains AFTER for CREATE and BEFORE for the enum append',()=>{
  const c=extended(),rows=metadata();
  assert.equal(krmSqlSchemas(c).length,5);
  assert.equal(classify(3,rows,c).state,'AFTER');assert.equal(classify(4,rows,c).state,'BEFORE');
  assert.equal(classify(4,upgraded(),c).state,'AFTER');assert.equal(classify(3,upgraded(),c).state,'AFTER');
  assert.equal(classify(4,[],c).state,'AMBIGUOUS');
});
for(const values of [
  ['MONSTER_KILL','COMBAT_HIT','LOOT_ACQUIRED','MONSTER_ZENY'],
  ['COMBAT_HIT','MONSTER_KILL','MONSTER_ZENY'],
  ['COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY','UNREGISTERED'],
  ['COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','monster_zeny'],
  ['COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY','MONSTER_ZENY'],
])test('unregistered enum order or members fail closed: '+values.join(','),()=>{
  const rows=upgraded();rows.find(x=>x.kind==='column'&&x.name==='event_type').type='enum('+values.map(x=>"'"+x+"'").join(',')+')';
  assert.equal(classify(3,rows,extended()).state,'AMBIGUOUS');assert.equal(classify(4,rows,extended()).state,'AMBIGUOUS');
});
for(const [name,mutate] of [
  ['nullability',rows=>{rows.find(x=>x.kind==='column'&&x.name==='event_type').nullable='YES';}],
  ['collation',rows=>{rows.find(x=>x.kind==='column'&&x.name==='event_type').collation='utf8mb4_bin';}],
  ['other column',rows=>{rows.find(x=>x.kind==='column'&&x.name==='source').type='varchar(49)';}],
  ['missing index',rows=>rows.splice(rows.findIndex(x=>x.kind==='index'&&x.name==='combat_age'),1)],
  ['extra index',rows=>rows.push({kind:'index',table:'persistent_agent_combat_event',name:'unknown',column:'event_type',seq:1,non_unique:1,sub_part:null,index_type:'BTREE'})],
  ['JSON constraint',rows=>{rows.find(x=>x.kind==='check').clause='JSON_VALID(`facts`)';}],
])test('enum admission keeps complete base postconditions: '+name,()=>{
  const rows=upgraded();mutate(rows);
  assert.equal(classify(3,rows,KRM).state,'AMBIGUOUS');assert.equal(classify(4,rows,extended()).state,'AMBIGUOUS');
});
test('enum types compare ordered values while preserving case',()=>{
  assert.deepEqual(enumValues("ENUM('COMBAT_HIT', 'MONSTER_KILL')"),['COMBAT_HIT','MONSTER_KILL']);
  assert.equal(sqlTypeMatches("ENUM('COMBAT_HIT', 'MONSTER_KILL')","enum('COMBAT_HIT','MONSTER_KILL')"),true);
  assert.equal(sqlTypeMatches("enum('combat_hit')","enum('COMBAT_HIT')"),false);
  assert.equal(sqlTypeMatches('int(10) unsigned','int unsigned'),true);
});
test('registration pins exact SQL hash, source and append contract',()=>{
  assert.equal(enumAppend(extended()).path,'sql-files/upgrades/upgrade_20261007_monster_zeny_observation.sql');
  assert.equal(krmSqlSourceSha(MONSTER_ZENY_SQL,extended()),MONSTER_ZENY_SQL.source_sha);
  for(const mutate of [r=>{r.git_blob_sha256='a'.repeat(64);},r=>{r.source_sha='a'.repeat(40);},r=>{r.schema_contract.before_values.reverse();},r=>{r.schema_contract.appended_values=['OTHER'];}]){
    const c=extended();mutate(c.sql.at(-1));assert.throws(()=>krmSqlSchemas(c),/ENUM_APPEND_CONTRACT_INVALID/);
  }
  const c=extended();c.sql.unshift(c.sql.pop());assert.throws(()=>krmSqlSchemas(c),/ENUM_APPEND_CONTRACT_INVALID/);
});
test('sealed superset admits old and retained enum stages without changing previous SQL bytes',()=>{
  const c=extended(),rows=sqlRows(c);
  for(const n of [3,4,5])assert.equal(verifyKrmSqlSuperset({sql:rows,sql_adoption_count:n},{sql:rows.slice(0,n)},c),true);
  for(const [part,value] of [['sha256','a'.repeat(64)],['source','sql/wrong.sql'],['path','other.sql']]){
    const broken=structuredClone(rows);broken[4][part]=value;
    assert.throws(()=>verifyKrmSqlSuperset({sql:broken,sql_adoption_count:4},{sql:rows.slice(0,4)},c),/SQL_SUPERSET_INVALID/);
  }
  const broken=structuredClone(rows);broken[0].sha256='a'.repeat(64);
  assert.throws(()=>verifyKrmSqlSuperset({sql:broken,sql_adoption_count:4},{sql:rows.slice(0,4)},c),/SQL_SUPERSET_INVALID/);
});
test('enum rollback retains schema, data and migration receipt',()=>{
  const c=extended(),retention=krmAdditiveSqlRetention(c,4);
  assert.equal(retention.automatic_enum_shrink,false);assert.equal(retention.automatic_fact_deletion,false);
  assert.equal(retention.automatic_receipt_deletion,false);assert.equal(retention.receipt_stage,'sql-4');
  assert.equal(krmAdditiveSqlRetention(c).migrations.length,2);
  assert.equal(sqlStateAllowed(c,4,'BEFORE',4),true);assert.equal(sqlStateAllowed(c,4,'AFTER',4),true);
  assert.equal(sqlStateAllowed(c,4,'AMBIGUOUS',4),false);assert.equal(sqlStateAllowed(c,4,'BEFORE',5),false);
});
test('fresh reconstruction declares the upgrade after CREATE and preserves historical active stages',()=>{
  const sources=JSON.parse(fs.readFileSync(new URL('../sql/project-schema-sources.json',import.meta.url),'utf8'));
  const ref=fs.readFileSync(new URL('../sql/reference/production-project-schema-20260929.sql',import.meta.url),'utf8');
  assert.equal(sources.native.ref,MONSTER_ZENY_SQL.source_sha);
  assert.ok(sources.native.files.indexOf(MONSTER_ZENY_SQL.path)>sources.native.files.indexOf(KRM.sql[3].path));
  assert.match(ref,/enum\('COMBAT_HIT','MONSTER_KILL','LOOT_ACQUIRED','MONSTER_ZENY'\)/);
  assert.equal(KRM.sql.length,4);assert.equal(KRM.sql_extensions.length,1);
});
