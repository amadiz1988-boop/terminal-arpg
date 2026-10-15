import fs from 'node:fs';
import {enumAppend,enumRegistration,withoutEnumAppend,enumAfterSchema,sqlTypeMatches} from './krm-enum-append.mjs';
import {isScopedProfile} from './krm-scoped-native-build.mjs';
import {webColumn} from './krm-web-column.mjs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { KRM, krmDigest,krmAdditiveSqlRetention,krmServiceHistoryIndex,krmNativeConfigPaths } from './krm-release-identity.mjs';
import { boundedPath, readJson } from './legacy-production-baseline.mjs';

import {verifyStartOwnership} from './krm-launch-ownership.mjs';
import {G108_HUB_CORRECTION,G108_HUB_RISK_ACCEPTANCE,assertG108HubCorrectionIdentity,g108HubAmendment,writeNew,huntBootClaim,huntPostcopyClaim,huntRunningClaim,assertHuntRunningGeneration,assertHuntPostcopyDatabase,assertHuntBootRuntime,assertHuntBootBudget} from './krm-executor-contract.mjs';

const historicalKrm=KRM;
const PRODUCTION = 'C:/Users/Administrator/ghost-island-production/ro-stack';
const need = (ok, code) => { if (!ok) throw Error(code); };
const samePath = (a,b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const hash = p => krmDigest(fs.readFileSync(p));
const equalHash = (a,b) => /^[a-f0-9]{64}$/i.test(a || '') && a.toLowerCase() === String(b).toLowerCase();
const flushFile = p => {const fd=fs.openSync(p,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}};
const names = ['login','char','map'];
const nativePaths = [...names.map(n=>`.local/ro-stack/rathena/${n}-server.exe`),
  '.local/ro-stack/rathena/conf/persistent_agent_commands.json'];
const tables = ['persistent_agent_command','persistent_agent_live_inventory','persistent_agent_live_shop',
  'persistent_agent_live_refine','persistent_agent_live_storage'];

// G112 changes persisted save points on first Native load. This source identity
// selects capture before that first start; it grants no independent authority.
const HUB_SAVE_SOURCE='244e22974690e55cdc531dd5cecb79b56abe8461';
const SAVE_KEYS=['char_id','account_id','save_map','save_x','save_y'];
const saveRows=rows=>{
  need(Array.isArray(rows)&&rows.length<=10000,'KRM_SAVEPOINT_ROW_BOUND');
  need(rows.every(r=>r&&Object.keys(r).length===5&&SAVE_KEYS.every(k=>Object.hasOwn(r,k))&&
    ['char_id','account_id'].every(k=>Number.isSafeInteger(r[k])&&r[k]>0)&&
    typeof r.save_map==='string'&&/^[A-Za-z0-9_]{1,31}$/.test(r.save_map)&&
    ['save_x','save_y'].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0&&r[k]<=65535))&&
    new Set(rows.map(r=>r.char_id)).size===rows.length,'KRM_SAVEPOINT_ROWS_INVALID');
  return structuredClone(rows).sort((a,b)=>a.char_id-b.char_id);
};
const saveQuery="SELECT JSON_OBJECT('char_id',char_id,'account_id',account_id,'save_map',save_map,'save_x',save_x,'save_y',save_y) FROM `char` ORDER BY char_id LIMIT 10001";
const saveEqual=(a,b)=>SAVE_KEYS.every(k=>a[k]===b[k]);

// Closed vocabulary only: no caller-supplied SQL or identifiers. InnoDB locks
// plus an all-row precondition prevent partial restores on current row drift.
// Historical activity remains a separate adapter gate, never inferred by CAS.
export function savepointRestoreSql(rows) {
  rows=saveRows(rows);need(rows.length>0,'KRM_SAVEPOINT_EMPTY_RESTORE');
  const matches=rows.map(r=>`(char_id=${r.char_id} AND account_id=${r.account_id} AND save_map='g8l_hub' AND save_x=19 AND save_y=16)`);
  return Buffer.from("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE; START TRANSACTION;\n"+
    saveQuery+" FOR UPDATE;\n"+
    `SET @krm_save_ok=((SELECT COUNT(*) FROM \`char\` WHERE ${matches.join(' OR ')})=${rows.length} AND (SELECT COUNT(*) FROM \`char\` WHERE online<>0)=0);\n`+
    rows.map(r=>`UPDATE \`char\` SET save_map='${r.save_map}',save_x=${r.save_x},save_y=${r.save_y} WHERE @krm_save_ok=1 AND char_id=${r.char_id} AND account_id=${r.account_id} AND save_map='g8l_hub' AND save_x=19 AND save_y=16;`).join('\n')+
    "\nSELECT JSON_OBJECT('restore_matched',@krm_save_ok);\nCOMMIT;\n");
}

// These postconditions are the complete CREATE/ALTER definitions at Native
// 8382039d762786ede1cbfef4a46297c2042aaf60. Bundle SQL must also match its pinned
// Git-blob hash. No SQL is synthesized from these read-only assertions.
const col = (name,type,nullable='NO',defaultValue=null) => ({name,type,nullable,default:defaultValue,extra:''});
const catalog = [col('char_id','int unsigned'),col('account_id','int unsigned'),
  col('revision','bigint unsigned'),col('inventory_generation','bigint unsigned'),
  col('catalog_json','longtext'),col('updated_at','datetime(3)')];
const schemas = [
  {table:tables[2],columns:catalog,primary:['char_id'],alter:{table:tables[0],column:col('result_json','longtext','YES')}},
  {table:tables[3],columns:catalog,primary:['char_id']},
  {table:tables[4],columns:[col('account_id','int unsigned'),col('stor_id','tinyint unsigned'),
    col('storage_generation','bigint unsigned'),col('revision','bigint unsigned'),
    col('capacity','smallint unsigned'),col('used_slots','smallint unsigned'),
    col('available','tinyint unsigned','NO','1'),col('snapshot_json','longtext'),
    col('active_command_id','varchar(128)','YES'),col('updated_at','datetime(3)')],
  primary:['account_id','stor_id'],alter:{table:tables[1],column:col('identity_json','longtext','YES')}}
];
// The fourth migration is supplied by Native as exact pinned SQL plus a
// declarative information_schema contract. This module generates no DDL.
export function krmSqlSchemas(KRM=historicalKrm) {
  const append=enumAppend(KRM);if(append)return [...krmSqlSchemas(withoutEnumAppend(KRM)),append.schema_contract];
  if(KRM.sql.length===8){krmAdditiveSqlRetention(KRM,7);return [...krmSqlSchemas({...KRM,sql:KRM.sql.slice(0,7)}),KRM.sql[7].schema_contract];}
  if(KRM.sql.length===7){krmAdditiveSqlRetention(KRM,6);return [...krmSqlSchemas({...KRM,sql:KRM.sql.slice(0,6)}),KRM.sql[6].schema_contract];}
  if(KRM.sql.length===6){krmServiceHistoryIndex(KRM);return [...krmSqlSchemas({...KRM,sql:KRM.sql.slice(0,5)}),webColumn(KRM)];}
  krmAdditiveSqlRetention(KRM);
  need([3,4,5].includes(KRM.sql.length),'KRM_SQL_SUPERSET_INVALID');
  if(KRM.sql.length===3)return schemas;
  const spec=KRM.sql[3].schema_contract;
  need(spec?.kind==='ADDITIVE_CREATE_TABLE' && spec.life_schema_unchanged===true &&
    spec.retention?.seconds===7200 && spec.retention?.maxRowsPerCharacter===5000 && spec.rollback===KRM.rollback.sql &&
    KRM.sql[3].path==='sql-files/upgrades/upgrade_20260928_combat_observation.sql' &&
    spec.table==='persistent_agent_combat_event' && !spec.alter &&
    (typeof spec.collation==='string' || spec.collation?.character_set_default==='utf8mb4') &&
    Array.isArray(spec.checks) && spec.checks.length>0 && spec.checks.every(x=>(typeof x.name==='string' || x.name===null) && typeof x.clause==='string') &&
    new Set(spec.checks.map(x=>x.name)).size===spec.checks.length &&
    Array.isArray(spec.columns) && spec.columns.length>0 &&
    new Set(spec.columns.map(x=>x.name)).size===spec.columns.length &&
    spec.columns.every(x=>/^[a-z][a-z0-9_]{0,63}$/.test(x.name) && typeof x.type==='string' &&
      ['YES','NO'].includes(x.nullable) && Object.hasOwn(x,'default') && typeof x.extra==='string') &&
    Array.isArray(spec.primary) && spec.primary.length>0 && new Set(spec.primary).size===spec.primary.length &&
    spec.primary.every(x=>spec.columns.some(c=>c.name===x)), 'KRM_ADDITIVE_SQL_SCHEMA_CONTRACT_REQUIRED');
  if(spec.indexes)need(Array.isArray(spec.indexes) && spec.indexes.every(x=>
    /^[a-z][a-z0-9_]{0,63}$/i.test(x.name) && x.name!=='PRIMARY' && [0,1].includes(x.non_unique) &&
    Array.isArray(x.columns) && x.columns.length>0 && x.columns.every(n=>spec.columns.some(c=>c.name===n))) &&
    new Set(spec.indexes.map(x=>x.name)).size===spec.indexes.length,'KRM_SQL_INDEX_CONTRACT_INVALID');
  const service=krmServiceHistoryIndex(KRM);
  return [...schemas,spec,...(service?[service]:[])];
}
const sqlTables=(KRM=historicalKrm)=>[...new Set([...tables,...krmSqlSchemas(KRM).slice(3).flatMap(x=>x.tables?x.tables.map(t=>t.table):[x.table])])];
const defaultValue = x => x === 'NULL' || x === null ? null : String(x);
function columnMatches(actual,expected,resolveCollation=x=>x) {
  return actual && actual.name===expected.name && sqlTypeMatches(actual.type,expected.type) &&
    actual.nullable===expected.nullable && defaultValue(actual.default)===expected.default && actual.extra===expected.extra &&
    (!Object.hasOwn(expected,'charset') || actual.charset===expected.charset) &&
    (!Object.hasOwn(expected,'collation') || actual.collation===resolveCollation(expected.collation));
}
const checkClause=x=>String(x).split(/('(?:[^']|'')*')/).map((v,i)=>i%2?v:v.toLowerCase().replace(/\s+/g,'')).join('');
export function classify(index,rows,KRM=historicalKrm) {
  const spec=krmSqlSchemas(KRM)[index],row=KRM.sql[index];
  const registered=enumRegistration(KRM);
  if(spec.kind==='APPEND_ENUM_VALUE')return classifyEnum(spec,rows,row,KRM);
  if(registered&&index===registered.schema_contract.predecessor_sql_index&&
    classifyEnum(registered.schema_contract,rows,registered,KRM).state==='AFTER')
    return classifySchema(enumAfterSchema(spec,registered.schema_contract),rows,row);
  if(spec.kind==='ADDITIVE_TABLE_SET'){
    const results=spec.tables.map(s=>classifySchema(s,rows,row));
    const classification=results.some(r=>r.state==='AMBIGUOUS')?'MISMATCH':
      results.every(r=>r.state==='BEFORE')?'ABSENT':results.every(r=>r.state==='AFTER')?'COMPATIBLE':'PARTIAL';
    return {state:classification==='ABSENT'?'BEFORE':classification==='COMPATIBLE'?'AFTER':'AMBIGUOUS',
      evidence:{path:row.path,sha256:row.git_blob_sha256,classification,tables:results.map(r=>({table:r.evidence.table,state:r.state,reasons:r.evidence.reasons})),
        reasons:['PARTIAL','MISMATCH'].includes(classification)?['AUCTION_TABLE_SET_'+classification]:[],information_schema:rows,measured_at:new Date().toISOString()}};
  }
  return classifySchema(spec,rows,row);
}
function classifyEnum(spec,rows,row,KRM){
  const base=KRM.sql[spec.predecessor_sql_index].schema_contract;
  const after=classifySchema(enumAfterSchema(base,spec),rows,row);
  if(after.state==='AFTER')return after;
  const before=classifySchema(base,rows,row);
  return before.state==='AFTER'?{...before,state:'BEFORE'}:{...after,state:'AMBIGUOUS'};
}
function classifySchema(spec,rows,sqlRow) {
  const reasons=[];
  const resolveCollation=x=>{
    if(typeof x==='string' || x===null)return x;
    const matches=rows.filter(r=>r.kind==='charset' && r.charset===x?.character_set_default);
    return matches.length===1?matches[0].default_collation:undefined;
  };
  const tableRows=t=>rows.filter(r=>r.kind==='table' && r.table===t);
  if(typeof spec.collation==='object' && !resolveCollation(spec.collation))reasons.push('CHARACTER_SET_DEFAULT_UNVERIFIED');
  const engine=t=>{const a=tableRows(t);return a.length===1 && a[0].engine==='InnoDB' && a[0].table_type==='BASE TABLE' &&
    (t!==spec.table || !spec.collation || !!resolveCollation(spec.collation) && a[0].collation===resolveCollation(spec.collation));};
  if (!tables.slice(0,2).every(engine)) reasons.push('BASE_TABLE_ENGINE_OR_IDENTITY');
  const allColumns=rows.filter(r=>r.kind==='column' && r.table===spec.table).sort((a,b)=>Number(a.ordinal)-Number(b.ordinal));
  const addedColumn=spec.kind==='ADDITIVE_WEB_COLUMN'?spec.added_column:null;
  const addedColumnRows=addedColumn?allColumns.filter(r=>r.name===addedColumn.name):[];
  const columns=addedColumn?allColumns.filter(r=>r.name!==addedColumn.name):allColumns;
  const allIndexes=rows.filter(r=>r.kind==='index' && r.table===spec.table).sort((a,b)=>Number(a.seq)-Number(b.seq));
  const added=spec.kind==='ADDITIVE_INDEX'?spec.added_index:null;
  const addedRows=added?allIndexes.filter(r=>r.name===added.name):[];
  const indexes=added?allIndexes.filter(r=>r.name!==added.name):allIndexes;
  const checks=rows.filter(r=>r.kind==='check' && r.table===spec.table);
  const absent=tableRows(spec.table).length===0 && columns.length===0 && indexes.length===0 && checks.length===0;
  const expectedIndexes=[{name:'PRIMARY',non_unique:0,columns:spec.primary},...(spec.indexes||[])]
    .flatMap(x=>x.columns.map((column,i)=>({name:x.name,non_unique:x.non_unique,seq:i+1,column})));
  const full=engine(spec.table) && (!spec.checks || checks.length===spec.checks.length &&
    new Set(checks.map(x=>x.name)).size===checks.length && checks.every(x=>spec.checks.some(y=>
      (y.name===null || y.name===x.name) && checkClause(y.clause)===checkClause(x.clause)))) &&
    columns.length===spec.columns.length && columns.every((c,i)=>
    Number(c.ordinal)===i+1 && columnMatches(c,spec.columns[i],resolveCollation)) && indexes.length===expectedIndexes.length &&
    new Set(indexes.map(x=>x.name+':'+x.seq)).size===indexes.length &&
    indexes.every(r=>expectedIndexes.some(x=>x.name===r.name && Number(r.non_unique)===x.non_unique &&
      Number(r.seq)===x.seq && r.column===x.column && r.sub_part===null && r.index_type==='BTREE'));
  if(added) {
    const addedFull=addedRows.length===added.columns.length && addedRows.every((r,i)=>
      Number(r.seq)===i+1 && r.column===added.columns[i] && Number(r.non_unique)===1 && r.sub_part===null && r.index_type==='BTREE');
    if(!full)reasons.push('SERVICE_INDEX_BASE_SCHEMA_CHANGED');
    if(addedRows.length && !addedFull)reasons.push('SERVICE_INDEX_SHAPE_CHANGED');
    const state=reasons.length?'AMBIGUOUS':addedFull?'AFTER':'BEFORE';
    return {state,evidence:{path:sqlRow.path,sha256:sqlRow.git_blob_sha256,
      table:spec.table,reasons,information_schema:rows,measured_at:new Date().toISOString()}};
  }
  if(addedColumn){
    if(!full)reasons.push('WEB_COLUMN_BASE_SCHEMA_CHANGED');
    if(addedColumnRows.length && !(addedColumnRows.length===1&&Number(addedColumnRows[0].ordinal)===spec.columns.length+1&&columnMatches(addedColumnRows[0],addedColumn)))reasons.push('WEB_COLUMN_SHAPE_CHANGED');
    return {state:reasons.length?'AMBIGUOUS':addedColumnRows.length?'AFTER':'BEFORE',evidence:{path:sqlRow.path,sha256:sqlRow.git_blob_sha256,table:spec.table,reasons,information_schema:rows,measured_at:new Date().toISOString()}};
  }
  let alterAbsent=true,alterFull=true;
  if (spec.alter) {
    const a=rows.filter(r=>r.kind==='column' && r.table===spec.alter.table && r.name===spec.alter.column.name);
    alterAbsent=a.length===0;
    alterFull=a.length===1 && columnMatches(a[0],spec.alter.column);
  }
  if (!absent && !full) reasons.push('CREATE_POSTCONDITIONS_INCOMPLETE');
  if (!alterAbsent && !alterFull) reasons.push('ALTER_POSTCONDITIONS_INCOMPLETE');
  const state=reasons.length ? 'AMBIGUOUS' : full && alterFull ? 'AFTER' : absent && alterAbsent ? 'BEFORE' : 'AMBIGUOUS';
  if (state==='AMBIGUOUS' && !reasons.length) reasons.push('PARTIAL_MIGRATION');
  return {state,evidence:{path:sqlRow.path,sha256:sqlRow.git_blob_sha256,
    table:spec.table,reasons,information_schema:rows,measured_at:new Date().toISOString()}};
}

// Same narrow Program Files discovery as krm-release-precheck; never recursively
// discover clients or accept a caller-provided executable/connection target.
function narrowProgramFiles() {
  return fs.readdirSync('C:/Program Files').filter(x=>/^MariaDB [0-9]/.test(x)).sort().reverse()
    .map(x=>path.join('C:/Program Files',x,'bin/mariadb.exe')).find(fs.existsSync);
}
function schemaQuery(KRM=historicalKrm) {
const tableList=sqlTables(KRM).map(t=>`'${t}'`).join(',');
return `SELECT JSON_OBJECT('kind','table','table',TABLE_NAME,'engine',ENGINE,'table_type',TABLE_TYPE,'collation',TABLE_COLLATION)
 FROM information_schema.TABLES WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN (${tableList})
 UNION ALL SELECT JSON_OBJECT('kind','column','table',TABLE_NAME,'name',COLUMN_NAME,'type',COLUMN_TYPE,
 'nullable',IS_NULLABLE,'default',COLUMN_DEFAULT,'extra',EXTRA,'ordinal',ORDINAL_POSITION,'charset',CHARACTER_SET_NAME,'collation',COLLATION_NAME)
 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN (${tableList})
 UNION ALL SELECT JSON_OBJECT('kind','index','table',TABLE_NAME,'name',INDEX_NAME,'column',COLUMN_NAME,
 'non_unique',NON_UNIQUE,'seq',SEQ_IN_INDEX,'sub_part',SUB_PART,'index_type',INDEX_TYPE)
 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN (${tableList})
 UNION ALL SELECT JSON_OBJECT('kind','check','table',t.TABLE_NAME,'name',c.CONSTRAINT_NAME,'clause',c.CHECK_CLAUSE)
 FROM information_schema.CHECK_CONSTRAINTS c JOIN information_schema.TABLE_CONSTRAINTS t
 ON c.CONSTRAINT_SCHEMA=t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME=t.CONSTRAINT_NAME AND c.TABLE_NAME=t.TABLE_NAME
 WHERE t.CONSTRAINT_SCHEMA='ragnarok' AND t.CONSTRAINT_TYPE='CHECK' AND t.TABLE_NAME IN (${tableList})
 UNION ALL SELECT JSON_OBJECT('kind','charset','charset',CHARACTER_SET_NAME,'default_collation',DEFAULT_COLLATE_NAME)
 FROM information_schema.CHARACTER_SETS WHERE CHARACTER_SET_NAME='utf8mb4';`;
}
const sqlTransportFailures=new WeakMap();
export function krmSqlTransportError(result,readOnly=false) {
  const stderr=String(result.stderr||''),m=/^ERROR (\d{1,5}) \(([A-Z0-9]{5})\)(?: at line \d+)?: (.*)$/m.exec(stderr);
  const safeMessages=new Set(['Lock wait timeout exceeded; try restarting transaction',
    'Deadlock found when trying to get lock; try restarting transaction',
    'Lost connection to server during query','Server has gone away']);
  const error=new Error(readOnly?'KRM_SQL_READ_FAILED':'KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED');
  sqlTransportFailures.set(error,{
    exit_code:Number.isInteger(result.status)?result.status:null,
    signal:['SIGTERM','SIGKILL','SIGABRT'].includes(result.signal)?result.signal:null,
    transport_error:['ETIMEDOUT','ENOENT','EACCES','ENOBUFS','EPIPE'].includes(result.error?.code)?result.error.code:null,
    server_errno:m?Number(m[1]):null,sqlstate:m?.[2]||null,
    server_message:m&&safeMessages.has(m[3])?m[3]:null,
    server_message_redacted:!!m&&!safeMessages.has(m[3]),
    stderr_sha256:krmDigest(Buffer.from(stderr)),stderr_bytes:Buffer.byteLength(stderr)
  });
  return error;
}
function sqlTransport(root,KRM=historicalKrm) {
  const run=(bytes,readOnly)=>{
    let client,password;
    try {
      client=narrowProgramFiles();
      password=readJson(boundedPath(root,'.local/ro-stack/secrets.json')).databasePassword;
    } catch {throw Error('KRM_SQL_CLIENT_OR_CREDENTIAL_UNAVAILABLE');}
    need(client && typeof password==='string' && password.length>0,'KRM_SQL_CLIENT_OR_CREDENTIAL_UNAVAILABLE');
    const r=spawnSync(client,['--no-defaults','--ssl=OFF','--protocol=tcp','-h','127.0.0.1','-P','3307',
      '-u','rathena_local','-D','ragnarok','--batch','--raw','--skip-column-names','--binary-mode',
      '--connect-timeout=5'],{input:bytes,env:{...process.env,MYSQL_PWD:password},encoding:'utf8',
      windowsHide:true,timeout:readOnly?10000:60000,maxBuffer:4*1024*1024});
    // Keep codes and only fixed safe messages; never publish raw stderr or SQL.
    if(r.error || r.status!==0)throw krmSqlTransportError(r,readOnly);
    return r.stdout;
  };
  return {ping:async()=>need(run(Buffer.from('SELECT 1;'),true).trim()==='1','KRM_DATABASE_PING_FAILED'),read:async()=>{
    const out=run(Buffer.from(schemaQuery(KRM)),true);
    try {return out.trim().split(/\r?\n/).filter(Boolean).map(row=>JSON.parse(row));}
    catch {throw Error('KRM_SQL_READBACK_INVALID');}
  },hubSaveState:async()=>{
    const query="SELECT JSON_OBJECT('char_id',s.char_id,'revision',s.revision,'runtime_state',s.runtime_state,"+
      "'runtime_instance_id',s.runtime_instance_id,'clean_shutdown_at',s.clean_shutdown_at,'online',c.online) "+
      "FROM persistent_agent_state s JOIN `char` c ON c.char_id=s.char_id "+
      "WHERE s.agent_enabled=1 AND s.control_owner='SERVER_AGENT' AND s.ownership_state='SERVER_AGENT' LIMIT 1001;";
    const rows=run(Buffer.from(query),true).trim().split(/\r?\n/).filter(Boolean).map(x=>JSON.parse(x));
    need(rows.length<=1000,'KRM_G108_SAVE_COVERAGE_BOUND');
    const uncovered=run(Buffer.from("SELECT COUNT(*) FROM `char` c WHERE c.online=1 AND NOT EXISTS "+
      "(SELECT 1 FROM persistent_agent_state s WHERE s.char_id=c.char_id AND s.agent_enabled=1 "+
      "AND s.control_owner='SERVER_AGENT' AND s.ownership_state='SERVER_AGENT');"),true).trim();
    need(uncovered==='0','KRM_G108_SAVE_UNCOVERED_ONLINE_PLAYER');
    return rows;
  },savepoints:async()=>{
    const rows=run(Buffer.from(saveQuery+';'),true).trim().split(/\r?\n/).filter(Boolean).map(x=>JSON.parse(x));
    const total=Number(run(Buffer.from('SELECT COUNT(*) FROM `char`;'),true).trim());
    need(rows.length===total,'KRM_SAVEPOINT_INCOMPLETE');return saveRows(rows);
  },savepointWriters:async()=>{
    need(run(Buffer.from('SELECT COUNT(*) FROM `char` WHERE online<>0;'),true).trim()==='0','KRM_SAVEPOINT_WRITERS_ACTIVE');
  },savepointRestoreReady:async()=>{
    const engine=run(Buffer.from("SELECT ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='char';"),true).trim();
    need(engine==='InnoDB','KRM_SAVEPOINT_TRANSACTIONAL_ENGINE_REQUIRED');
  },restoreSavepoints:async rows=>{
    const out=run(savepointRestoreSql(rows),false).trim().split(/\r?\n/).filter(Boolean).map(x=>JSON.parse(x));
    need(out.at(-1)?.restore_matched===1,'KRM_SAVEPOINT_TRANSACTION_CONFLICT');
  },activeDdl:async()=>{
    // Visible threads of the deployment DB account only (no PROCESS grant).
    const out=run(Buffer.from("SELECT COUNT(*) FROM information_schema.PROCESSLIST WHERE ID<>CONNECTION_ID() AND "+
      "(COALESCE(STATE,'') LIKE '%metadata lock%' OR COALESCE(STATE,'') LIKE '%table lock%' OR "+
      "UPPER(TRIM(COALESCE(INFO,''))) REGEXP '^(ALTER|CREATE|DROP|RENAME|TRUNCATE|OPTIMIZE|LOCK)[[:space:]]');"),true).trim();
    need(/^[0-9]+$/.test(out),'KRM_SQL_READBACK_INVALID');return Number(out);
  },apply:async bytes=>{run(bytes,false);}};
}

export function verifyG108ShutdownSave(before,after) {
  need(Array.isArray(before)&&Array.isArray(after)&&before.length<=1000&&after.length<=1000 &&
    new Set(before.map(r=>r.char_id)).size===before.length&&new Set(after.map(r=>r.char_id)).size===after.length,
    'KRM_G108_SAVE_ROWS');
  const active=before.filter(r=>r.runtime_state==='ACTIVE');
  need(before.every(r=>['ACTIVE','CLEAN_SHUTDOWN'].includes(r.runtime_state)) &&
    after.every(r=>r.online===0&&r.runtime_state==='CLEAN_SHUTDOWN') && before.length===after.length &&
    before.every(r=>after.some(x=>x.char_id===r.char_id)), 'KRM_G108_SAVE_NOT_QUIESCENT');
  need(active.every(r=>{const a=after.find(x=>x.char_id===r.char_id);return r.runtime_instance_id&&
    a.runtime_instance_id===r.runtime_instance_id&&Number(a.revision)>=Number(r.revision)+2&&
    a.clean_shutdown_at!==null;}),'KRM_G108_NATIVE_SAVE_UNCONFIRMED');
  return {schema_version:'g108-native-qualified-shutdown-readback-v1',confirmed:false,
    lifecycle_confirmed:true,persistence_status:'UNPROVEN',risk_acceptance:G108_HUB_RISK_ACCEPTANCE,
    active_characters:active.map(r=>r.char_id),before,after};
}

// Verify every path component, including parents of the supplied root. The
// regular boundedPath helper additionally checks every artifact descendant.
function realDirectory(p) {
  const absolute=path.resolve(p);let cursor=path.parse(absolute).root;
  for(const part of absolute.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor=path.join(cursor,part);
    need(fs.existsSync(cursor) && fs.lstatSync(cursor).isDirectory() && !fs.lstatSync(cursor).isSymbolicLink(),
      'KRM_DIRECTORY_REPARSE_OR_MISSING');
  }
  return absolute;
}
function inside(parent,child) {
  // Compare canonical names only: Windows TEMP may use ADMINI~1 while the
  // parent fixture returns Administrator. Preserve supplied paths for I/O and
  // leave reparse rejection to realDirectory/boundedPath. A preflight child
  // may not exist yet, so canonicalize its nearest existing ancestor.
  const comparisonPath=p=>{
    let cursor=path.resolve(p);const missing=[];
    while(!fs.existsSync(cursor)) {
      const next=path.dirname(cursor);need(next!==cursor,'KRM_DIRECTORY_REPARSE_OR_MISSING');
      missing.unshift(path.basename(cursor));cursor=next;
    }
    return path.join(fs.realpathSync.native(cursor),...missing);
  };
  const rel=path.relative(comparisonPath(parent),comparisonPath(child));
  return !!rel && rel!=='..' && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel);
}
function validateContext(ctx,fixture) {
  const KRM=ctx.contract||historicalKrm,nativePaths=[...names.map(n=>`.local/ro-stack/rathena/${n}-server.exe`),...krmNativeConfigPaths(KRM).map(p=>'.local/ro-stack/rathena/'+p)];
  need(ctx && typeof ctx.assertOwned==='function','KRM_OWNERSHIP_CALLBACK_REQUIRED');
  const root=realDirectory(ctx.root),txRoot=path.resolve(ctx.txRoot),bundleRoot=realDirectory(ctx.bundleRoot);
  if(!fixture) need(samePath(root,PRODUCTION),'CANONICAL_PRODUCTION_REQUIRED');
  need(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(ctx.transactionId || ''),'KRM_TRANSACTION_ID_INVALID');
  need(samePath(txRoot,boundedPath(root,`.local/ro-stack/krm-transactions/${ctx.transactionId}`)),
    'KRM_TRANSACTION_PATH_INVALID');
  // Preflight reads a sealed bundle before the transaction directory/lease is
  // acquired. Only the parent's explicit read authority can admit that state.
  // Every mutation separately requires the materialized owned transaction.
  if(ctx.preflightOnly===true) {
    need(typeof ctx.assertReadOwned==='function' && /^[a-f0-9]{64}$/i.test(ctx.bundleHash || ''),
      'KRM_PREFLIGHT_READ_AUTHORITY_REQUIRED');
  } else {
    realDirectory(txRoot);need(inside(txRoot,bundleRoot),'KRM_TRANSACTION_PATH_INVALID');
  }
  need(ctx.lease?.promotion_mode===KRM.mode && ctx.lease.status==='ACTIVE' && ctx.lease.owner_task_id===KRM.owner &&
    ctx.lease.transaction_id===ctx.transactionId && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(ctx.lease.lease_id || ''),
  'KRM_ADAPTER_LEASE_INVALID');
  const bundle=structuredClone(ctx.bundle);
  need(bundle?.native?.length===nativePaths.length && new Set(bundle.native.map(r=>r.path)).size===nativePaths.length &&
    bundle.native.every(r=>nativePaths.includes(r.path) && (/^[a-f0-9]{64}$/i.test(r.preimage_sha256 || '') || r.preimage_sha256===null && KRM.rollover?.native_config_preimages?.some(x=>x.path===r.path&&x.sha256===null&&x.action==='REMOVE_CREATED_PATH'))),
  'KRM_NATIVE_FILESET_INVALID');
  need(bundle.sql?.length===krmSqlSchemas(KRM).length && bundle.sql.every((r,i)=>r.path===KRM.sql[i].path && equalHash(r.sha256,KRM.sql[i].git_blob_sha256)),
    'KRM_SQL_FILESET_INVALID');
  for(const row of [...bundle.native,...bundle.sql]) {
    need(equalHash(hash(boundedPath(bundleRoot,row.source)),row.sha256),'KRM_BUNDLE_BYTES_CHANGED');
  }
  if(ctx.bundleHash!==undefined) need(equalHash(hash(boundedPath(bundleRoot,'bundle.json')),ctx.bundleHash) &&
    equalHash(ctx.bundleHash,ctx.lease.bundle_sha256),'KRM_BUNDLE_SEAL_CHANGED');
  return {...ctx,root,txRoot,bundleRoot,bundle,lease:structuredClone(ctx.lease)};
}
function nativeHealthy(s,root,boot=false) {
  if(boot&&s.dashboard_pid===0)assertHuntBootRuntime(s,'native');
  need((s?.pass===true || boot&&s.dashboard_pid===0) && s.openkore_runtime_count===0 && Number.isInteger(s.database_pid) && s.database_pid>0 &&
    Number.isInteger(s.dashboard_pid) && (s.dashboard_pid>0 || boot&&s.dashboard_pid===0),'KRM_NATIVE_HEALTH_INVALID');
  for(const name of names) {
    const p=s.processes?.[name];
    need(s.counts?.[name]===1 && Number.isInteger(s.pids?.[name]) && s.pids[name]>0 && p?.pid===s.pids[name] &&
      typeof p.executable_path==='string' && samePath(p.executable_path,path.join(root,`.local/ro-stack/rathena/${name}-server.exe`)) &&
      typeof p.started_at==='string' && Number.isFinite(Date.parse(p.started_at)),'KRM_NATIVE_IDENTITY_INVALID');
  }
  need(new Set(names.map(n=>s.pids[n])).size===3,'KRM_NATIVE_PID_COLLISION');
  need(s.procdump_receipt?.mapPid===s.pids.map && s.procdump_receipt.procdumpAttachStatus==='ATTACHED' &&
    s.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' && s.procdump_account==='NT AUTHORITY\\SYSTEM',
  'KRM_PROCDUMP_IDENTITY_INVALID');
}
function dependenciesUnchanged(a,b) {
  need(b.openkore_runtime_count===0 && b.database_pid===a.database_pid && b.dashboard_pid===a.dashboard_pid,
    'KRM_DEPENDENCY_IDENTITY_CHANGED');
}

async function factory(input,injection) {
  const ctx=validateContext(input,!!injection);
  const {root,txRoot,bundleRoot,bundle,lease,transactionId}=ctx,KRM=ctx.contract||historicalKrm;
  // Lazy import keeps the parent executor/precheck/deployer graph acyclic at
  // module initialization. Production always uses the existing sole lifecycle.
  const runtimeTransport=injection?.runtime || (await import('./deploy-native-candidate.mjs')).runtimeAdapter(
    root,lease.owner_task_id,lease.lease_id,{logRoot:path.join(txRoot,'native-lifecycle-logs')});
  let saveWindow=null;
  const runtime=async action=>{
    // Mark BEFORE any operation that can reopen writers, including failed starts.
    if(saveWindow&&action!=='snapshot'&&action!=='stop'){
      saveWindow.activityUnknown=true;
      const marker=boundedPath(txRoot,'savepoints/activity-opened.json');
      if(!fs.existsSync(marker))writeNew(marker,{action,transaction_id:transactionId,at:new Date().toISOString()});
    }
    return runtimeTransport(action);
  };
  const sql=injection?.sql || sqlTransport(root,KRM);
  const dashboard=async route=>{
    if(injection?.dashboard)return injection.dashboard(route);
    const response=await fetch('http://127.0.0.1:8788'+route,{signal:AbortSignal.timeout(5000)});
    need(response.status===200,'KRM_DASHBOARD_PROBE_FAILED');
    return response.json();
  };
  const readOwned=()=>{(ctx.assertReadOwned || ctx.assertOwned)();};
  const owned=()=>{
    ctx.assertOwned();realDirectory(txRoot);realDirectory(bundleRoot);
    need(inside(txRoot,bundleRoot),'KRM_TRANSACTION_PATH_INVALID');
  };
  const snapshot=async()=>{readOwned();const s=await runtime('snapshot');readOwned();return s;};
  const activeDdl=async()=>{
    readOwned();need(typeof sql.activeDdl==='function','KRM_SQL_ACTIVE_DDL_PROBE_UNAVAILABLE');
    const n=await sql.activeDdl();readOwned();need(Number.isSafeInteger(n)&&n>=0,'KRM_SQL_READBACK_INVALID');return n;
  };
  const inspectSql=async index=>{
    need(Number.isInteger(index) && index>=0 && index<bundle.sql.length,'KRM_SQL_INDEX_INVALID');
    readOwned();const rows=await sql.read();readOwned();
    need(Array.isArray(rows) && rows.every(r=>r && (r.kind==='charset'?r.charset==='utf8mb4':
      ['table','column','index','check'].includes(r.kind) && sqlTables(KRM).includes(r.table))),
      'KRM_SQL_READBACK_INVALID');
    return classify(index,rows,KRM);
  };
  const attempted=new Set();
  const applySql=async index=>{
    need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    const before=await inspectSql(index);
    if(index===5&&webColumn(KRM)&&before.state==='AFTER')return {...before,path:bundle.sql[index].path,sha256:bundle.sql[index].sha256,reused:true};
    need(before.state==='BEFORE' && !attempted.has(index),'KRM_SQL_REAPPLY_OR_AMBIGUOUS_FORBIDDEN');
    for(let i=0;i<index;i++) need((await inspectSql(i)).state==='AFTER','KRM_SQL_PREDECESSOR_NOT_COMPLETE');
    const row=bundle.sql[index],bytes=fs.readFileSync(boundedPath(bundleRoot,row.source));
    need(equalHash(krmDigest(bytes),row.sha256),'KRM_SQL_BUNDLE_BYTES_CHANGED');
    owned();attempted.add(index);
    try {await sql.apply(bytes);} catch(error) {
      const diagnostic=sqlTransportFailures.get(error);
      if(diagnostic){
        owned();writeNew(boundedPath(txRoot,'failures/sql-'+index+'-transport-'+randomUUID()+'.json'),{
          schema_version:'krm-sql-transport-failure-v1',transaction_id:transactionId,lease_id:lease.lease_id,
          bundle_sha256:ctx.bundleHash||null,stage:'sql-'+index,sql_sha256:row.sha256,
          diagnostic,at:new Date().toISOString(),recovery_decision:'NO_AUTOMATIC_RETRY'});
      }
      throw Error('KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED');
    }
    owned();const after=await inspectSql(index);
    need(after.state==='AFTER','KRM_SQL_POSTCONDITIONS_FAILED_RECOVER_REQUIRED');
    const actual={...after,path:row.path,sha256:row.sha256,before,rollback:KRM.rollback.sql,automatic_destructive_sql:false,
      ...(index>=3?{additive_sql_retention:krmAdditiveSqlRetention(KRM,index)}:{})};
    if(ctx.bundleHash!==undefined && index>=3) {
      const {writeNew}=await import('./krm-executor-contract.mjs');owned();
      writeNew(boundedPath(txRoot,'authority/sql-'+index+'.json'),{stage:'sql-'+index,result:'COMPLETE',actual,
        transaction_id:transactionId,lease_id:lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:ctx.bundleHash,
        ...(bundle.predecessor?{fencing_generation:lease.fencing_generation,config_identity_sha256:bundle.config_identity_sha256}:{})});
    }
    return actual;
  };
  const checkNativeBytes=key=>{
    for(const row of bundle.native) need(row[key]===null?!fs.existsSync(boundedPath(root,row.path)):equalHash(hash(boundedPath(root,row.path)),row[key]),'KRM_NATIVE_'+key.toUpperCase()+'_CHANGED');
  };
  const saveBinding=()=>{
    owned();need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    need(Number.isSafeInteger(lease.fencing_generation)&&lease.fencing_generation>0,'KRM_SAVEPOINT_FENCE_REQUIRED');
    return {transaction_id:transactionId,lease_id:lease.lease_id,owner:lease.owner_task_id,
      fence:lease.fencing_generation,native_source:KRM.native.accepted_source_sha};
  };
  const stoppedSaveWriters=async()=>{
    saveBinding();const s=await snapshot();
    need(s.openkore_runtime_count===0&&Number.isSafeInteger(s.database_pid)&&s.database_pid>0&&
      names.every(n=>s.counts?.[n]===0&&!s.pids?.[n]&&!s.processes?.[n]&&s.native_port_owners?.[n]?.length===0),
      'KRM_SAVEPOINT_WRITERS_ACTIVE');
    need(typeof sql.savepointWriters==='function'&&typeof sql.savepoints==='function','KRM_SAVEPOINT_TRANSPORT_REQUIRED');
    await sql.savepointWriters();saveBinding();return s;
  };
  const captureSavepoints=async()=>{
    const binding=saveBinding();checkNativeBytes('preimage_sha256');
    const runtime=await stoppedSaveWriters(),rows=saveRows(await sql.savepoints());
    const after=await stoppedSaveWriters();need(after.database_pid===runtime.database_pid,'KRM_SAVEPOINT_DATABASE_CHANGED');
    const receipt={schema_version:'krm-savepoint-preimage-v1',...binding,at:new Date().toISOString(),
      persistence_status:'PERSISTED_DB_ONLY_RAM_FINAL_SAVE_UNPROVEN',rows,runtime};
    const file=boundedPath(txRoot,'savepoints/preimage.json');writeNew(file,receipt);
    saveWindow={digest:hash(file),databasePid:runtime.database_pid,activityUnknown:false};
    return {path:path.relative(root,file).replaceAll('\\','/'),sha256:saveWindow.digest,count:rows.length,
      persistence_status:receipt.persistence_status};
  };
  const restoreSavepoints=async({execute=false}={})=>{
    const binding=saveBinding();checkNativeBytes('preimage_sha256');
    const currentRuntime=await stoppedSaveWriters();
    const file=boundedPath(txRoot,'savepoints/preimage.json'),preimage=readJson(file);
    need(Object.entries(binding).every(([k,v])=>preimage[k]===v),'KRM_SAVEPOINT_BINDING_CHANGED');
    const before=saveRows(preimage.rows),current=saveRows(await sql.savepoints());
    // Restarted adapters and a started Native have no complete activity proof.
    // Do not accept a caller boolean, a command-log absence, or equal Hub values.
    const continuous=saveWindow&&!saveWindow.activityUnknown&&hash(file)===saveWindow.digest&&
      currentRuntime.database_pid===saveWindow.databasePid&&!fs.existsSync(boundedPath(txRoot,'savepoints/activity-opened.json'));
    const selected=[],refused=[];
    for(const r of before){
      const now=current.find(x=>x.char_id===r.char_id);
      const reason=!now?'MISSING_CHARACTER':now.account_id!==r.account_id?'ACCOUNT_CHANGED':
        !continuous?'ACTIVITY_EVIDENCE_MISSING':now.save_map!=='g8l_hub'||now.save_x!==19||now.save_y!==16?'POSTIMAGE_CHANGED':null;
      if(reason)refused.push({char_id:r.char_id,reason});else selected.push(r);
    }
    const result={...binding,preimage_sha256:hash(file),selected:selected.map(r=>r.char_id),refused,
      new_characters:current.filter(r=>!before.some(b=>b.char_id===r.char_id)).map(r=>r.char_id),
      activity_evidence:continuous?'SAME_ADAPTER_UNINTERRUPTED_STOPPED_WINDOW':'UNKNOWN',executed:false};
    if(execute!==true||selected.length===0)return result;
    need(typeof sql.restoreSavepoints==='function'&&typeof sql.savepointRestoreReady==='function','KRM_SAVEPOINT_RESTORE_TRANSPORT_REQUIRED');
    await sql.savepointRestoreReady();saveBinding();
    const intent=boundedPath(txRoot,'savepoints/restore-intent.json');
    // One attempt only; a client timeout never permits replay.
    const latest=await stoppedSaveWriters();checkNativeBytes('preimage_sha256');
    need(!saveWindow.activityUnknown&&latest.database_pid===saveWindow.databasePid&&
      !fs.existsSync(boundedPath(txRoot,'savepoints/activity-opened.json')),'KRM_SAVEPOINT_ACTIVITY_CHANGED');
    need(hash(file)===saveWindow.digest,'KRM_SAVEPOINT_PREIMAGE_CHANGED');
    writeNew(intent,result);saveBinding();
    try {await sql.restoreSavepoints(selected);}catch{throw Error('KRM_SAVEPOINT_RESTORE_UNCERTAIN_NO_RETRY');}
    saveBinding();await stoppedSaveWriters();const after=saveRows(await sql.savepoints());
    need(selected.every(r=>after.some(a=>saveEqual(a,r))),'KRM_SAVEPOINT_READBACK_FAILED');
    const receipt={...result,executed:true,readback:after.filter(r=>selected.some(s=>s.char_id===r.char_id)),
      at:new Date().toISOString()};writeNew(boundedPath(txRoot,'savepoints/restore-receipt.json'),receipt);return receipt;
  };
  const publishNativeReceipt=actual=>{
    // Original minimal callers can omit bundleHash. The parent executor supplies
    // the sealed hash and receives a durable child completion for crash recovery.
    if(ctx.bundleHash===undefined) return;
    owned();need(equalHash(hash(boundedPath(bundleRoot,'bundle.json')),ctx.bundleHash),'KRM_BUNDLE_SEAL_CHANGED');
    const directory=boundedPath(txRoot,'authority');if(!fs.existsSync(directory))fs.mkdirSync(directory);
    const target=boundedPath(txRoot,'authority/native.json');
    need(!fs.existsSync(target),'KRM_NATIVE_CHILD_RECEIPT_EXISTS');
    const temporary=boundedPath(txRoot,'authority/native.'+randomUUID()+'.tmp');
    const fd=fs.openSync(temporary,'wx');
    try {
      fs.writeFileSync(fd,JSON.stringify({stage:'native',result:'COMPLETE',actual,transaction_id:transactionId,
        lease_id:lease.lease_id,owner_task_id:lease.owner_task_id,bundle_sha256:ctx.bundleHash},null,2)+'\n');
      fs.fsyncSync(fd);
    } finally {fs.closeSync(fd);}
    owned();need(!fs.existsSync(target),'KRM_NATIVE_CHILD_RECEIPT_EXISTS');fs.renameSync(temporary,target);
  };
  const applyNative=async()=>{
    const running=huntRunningClaim(ctx),post=huntPostcopyClaim(ctx);
    const boot=huntBootClaim(ctx);if(boot)assertHuntBootBudget(ctx);
    need(bundle.native_mode!=='ADOPT','KRM_ADOPTED_NATIVE_MUTATION_FORBIDDEN');
    need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    const additiveReady=async()=>{if(bundle.sql.length>3)for(let i=0;i<bundle.sql.length;i++)
      need((await inspectSql(i)).state==='AFTER','KRM_NATIVE_SQL_NOT_READY');};
    await additiveReady();
    owned();const before=running?post.observed:await snapshot();if(boot){assertHuntBootRuntime(before,'database');need(before.database_pid===readJson(path.join(txRoot,'authority/hunt-boot-database.json')).database_pid,'KRM_HUNT_BOOT_DB_CHANGED');}else nativeHealthy(before,root);checkNativeBytes(post?'sha256':'preimage_sha256');
    if(post)assertHuntPostcopyDatabase(ctx,before);
    const rollback=boundedPath(txRoot,'native-authority');
    let savepointPreimage=null;
    if(post){
      const file=path.join(txRoot,'savepoints/preimage.json'),saved=readJson(file);
      savepointPreimage={path:path.relative(root,file).replaceAll('\\','/'),sha256:hash(file),count:saved.rows.length,persistence_status:saved.persistence_status};
    }else{
    // Exclusive durable staging directory also blocks a direct second attempt.
    // Parent owns the mutation intent and all interrupted-operation recovery.
    need(!fs.existsSync(rollback),'KRM_NATIVE_ATTEMPT_EXISTS_RECOVER_REQUIRED');
    fs.mkdirSync(rollback);fs.mkdirSync(path.join(rollback,'preimages'));fs.mkdirSync(path.join(rollback,'stage'));
    for(const [i,row] of bundle.native.entries()) {
      owned();
      const source=boundedPath(bundleRoot,row.source),target=boundedPath(root,row.path);
      const old=path.join(rollback,'preimages',String(i)),next=path.join(rollback,'stage',String(i));
      if(row.preimage_sha256!==null){fs.copyFileSync(target,old,fs.constants.COPYFILE_EXCL);flushFile(old);}fs.copyFileSync(source,next,fs.constants.COPYFILE_EXCL);
      flushFile(next);
      need((row.preimage_sha256===null?!fs.existsSync(target):equalHash(hash(old),row.preimage_sha256)) && equalHash(hash(next),row.sha256),'KRM_NATIVE_STAGE_CHANGED');
    }
    fs.writeFileSync(path.join(rollback,'preimages.json'),JSON.stringify({transaction_id:transactionId,artifacts:bundle.native.map((r,i)=>
      ({path:r.path,sha256:r.preimage_sha256,backup:r.preimage_sha256===null?null:`preimages/${i}`}))},null,2)+'\n',{flag:'wx'});
    // Recheck identities immediately before stop, after staging has completed.
    const latest=await snapshot();if(boot)assertHuntBootRuntime(latest,'database');else nativeHealthy(latest,root);dependenciesUnchanged(before,latest);
    need(boot || names.every(n=>latest.pids[n]===before.pids[n] && latest.processes[n].started_at===before.processes[n].started_at),
      'KRM_NATIVE_PRESTOP_IDENTITY_CHANGED');
    checkNativeBytes('preimage_sha256');owned();if(!boot)await runtime('stop');else assertHuntBootBudget(ctx);
    const stopped=await snapshot();
    need(names.every(n=>stopped.counts?.[n]===0 && !stopped.pids?.[n] && !stopped.processes?.[n]),'KRM_NATIVE_NOT_STOPPED');
    dependenciesUnchanged(before,stopped);checkNativeBytes('preimage_sha256');
    // This receipt is required before the candidate can first normalize saves.
    savepointPreimage=KRM.native.accepted_source_sha===HUB_SAVE_SOURCE||isScopedProfile(KRM.native_build?.profile)?await captureSavepoints():null;
    for(const [i,row] of bundle.native.entries()) {
      owned();const target=boundedPath(root,row.path),staged=path.join(rollback,'stage',String(i));
      need((row.preimage_sha256===null?!fs.existsSync(target):equalHash(hash(target),row.preimage_sha256)) && equalHash(hash(staged),row.sha256),'KRM_NATIVE_PRECOPY_CHANGED');
      const temporary=target+'.krm-'+transactionId;
      need(!fs.existsSync(temporary),'KRM_NATIVE_TEMPORARY_EXISTS');
      fs.copyFileSync(staged,temporary,fs.constants.COPYFILE_EXCL);
      flushFile(temporary);
      need(equalHash(hash(temporary),row.sha256),'KRM_NATIVE_COPY_CHANGED');
      owned();fs.renameSync(temporary,target);
    }
    }
    checkNativeBytes('sha256');await additiveReady();owned();if(boot)assertHuntBootBudget(ctx);
    if(post&&!running){const latest=await snapshot();assertHuntBootRuntime(latest,'database');assertHuntPostcopyDatabase(ctx,latest);}
    if(running)assertHuntRunningGeneration(ctx,await snapshot());else await runtime('start');
    let after;
    for(let attempt=0;attempt<30;attempt++) {
      after=await snapshot();dependenciesUnchanged(before,after);if(post)assertHuntPostcopyDatabase(ctx,after);
      // Wrong process paths/counts are fatal; only incomplete startup is waited.
      if(names.some(n=>after.counts?.[n]>1)) throw Error('KRM_SECOND_RUNTIME_FORBIDDEN');
      for(const n of names) if(after.processes?.[n]) need(samePath(after.processes[n].executable_path,
        path.join(root,`.local/ro-stack/rathena/${n}-server.exe`)),'KRM_NATIVE_IDENTITY_INVALID');
      if((after.pass===true || boot&&after.dashboard_pid===0) && after.procdump_receipt?.mapPid===after.pids?.map &&
        after.procdump_receipt?.procdumpAttachStatus==='ATTACHED' &&
        after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' && after.procdump_account==='NT AUTHORITY\\SYSTEM') {
        nativeHealthy(after,root,!!boot);break;
      }
      if(attempt<29) await new Promise(resolve=>setTimeout(resolve,1000));
    }
    nativeHealthy(after,root,!!boot);if(running)assertHuntRunningGeneration(ctx,after);
    need(boot || names.every(n=>!names.some(old=>before.pids[old]===after.pids[n]) &&
      before.processes[n].started_at!==after.processes[n].started_at),'KRM_NATIVE_REPLACEMENT_IDENTITY_INVALID');
    checkNativeBytes('sha256');owned();
    const result={result:'COMPLETE',transaction_id:transactionId,lease_id:lease.lease_id,
      artifacts:bundle.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256})),
      ...(boot?{boot_recovery:{path:path.relative(root,path.join(txRoot,boot.authorization.claim_path)).replaceAll('\\','/'),sha256:hash(path.join(txRoot,boot.authorization.claim_path))}}:{}),
      ...(post?{postcopy_recovery:{path:path.relative(root,path.join(txRoot,post.authorization.claim_path)).replaceAll('\\','/'),sha256:hash(path.join(txRoot,post.authorization.claim_path))}}:{}),
      ...(running?{running_recovery:{path:path.relative(root,path.join(txRoot,running.authorization.claim_path)).replaceAll('\\','/'),sha256:hash(path.join(txRoot,running.authorization.claim_path))}}:{}),
      runtime_before:before,runtime_after:after,rollback:path.relative(root,rollback).split(path.sep).join('/')};
    if(savepointPreimage)result.savepoint_preimage=savepointPreimage;
    if(bundle.launch_ownership==='krm-start-ownership-v1') {
      const relative='.local/ro-stack/krm-transactions/'+transactionId+'/authority/native-start-ownership.json';
      result.job_independence=verifyStartOwnership(ctx,{path:relative,sha256:hash(boundedPath(root,relative))},'native',after);
    }
    publishNativeReceipt(result);return result;
  };
  const verifyNative=async(receipt,generation=null)=>{
    need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    readOwned();need(receipt?.result==='COMPLETE' && receipt.transaction_id===transactionId && receipt.lease_id===lease.lease_id &&
      receipt.artifacts?.length===bundle.native.length && new Set(receipt.artifacts.map(r=>r.path)).size===bundle.native.length && bundle.native.every(r=>
        receipt.artifacts.some(a=>a.path===r.path && equalHash(a.sha256,r.sha256) && (r.preimage_sha256===null?a.preimage_sha256===null:equalHash(a.preimage_sha256,r.preimage_sha256)))),
    'KRM_NATIVE_RECEIPT_UNBOUND');
    const boot=huntBootClaim(ctx);if(boot){need(receipt.boot_recovery?.sha256===hash(path.join(txRoot,boot.authorization.claim_path)),'KRM_HUNT_BOOT_RECEIPT');assertHuntBootRuntime(receipt.runtime_before,'database');}
    else nativeHealthy(receipt.runtime_before,root);nativeHealthy(receipt.runtime_after,root,!!boot);
    checkNativeBytes('sha256');const current=await snapshot();nativeHealthy(current,root,!!boot);
    const post=huntPostcopyClaim(ctx);if(post){
      need(receipt.postcopy_recovery?.sha256===hash(path.join(txRoot,post.authorization.claim_path)),'KRM_HUNT_POSTCOPY_RECEIPT');
      assertHuntPostcopyDatabase(ctx,receipt.runtime_before);assertHuntPostcopyDatabase(ctx,receipt.runtime_after);assertHuntPostcopyDatabase(ctx,current);
    }
    const running=huntRunningClaim(ctx);if(running){
      need(receipt.running_recovery?.sha256===hash(path.join(txRoot,running.authorization.claim_path)),'KRM_HUNT_RUNNING_RECEIPT');
      assertHuntRunningGeneration(ctx,receipt.runtime_after);assertHuntRunningGeneration(ctx,current);
    }
    dependenciesUnchanged(receipt.runtime_before,receipt.runtime_after);
    // Web's later governed stage legitimately replaces Dashboard. Native and DB
    // identities remain pinned across assets/Web verification and reconciliation.
    need(current.database_pid===receipt.runtime_after.database_pid,'KRM_DEPENDENCY_IDENTITY_CHANGED');
    const expected=generation?.runtime || receipt.runtime_after;
    need(names.every(n=>current.pids[n]===expected.pids[n] &&
      current.processes[n].started_at===expected.processes[n].started_at &&
      !names.some(old=>receipt.runtime_before.pids[old]===current.pids[n])), 'KRM_NATIVE_RECEIPT_PROCESS_CHANGED');
    const hub=g108HubAmendment(ctx);
    verifyStartOwnership(hub?{...ctx,g108HubCorrection:{intent:hub.intent,effective_config_identity:hub.identity}}:ctx,
      hub?generation.job_independence:receipt.job_independence,'native',current);
    readOwned();return {result:'COMPLETE',verified:true,artifacts:receipt.artifacts,runtime:current};
  };
  const recoveryProbe=async({fullHealth=false}={})=>{
    readOwned();
    need(typeof sql.ping==='function','KRM_DATABASE_PING_REQUIRED');await sql.ping();
    need((await dashboard('/api/probe'))?.ok===true,'KRM_DASHBOARD_PROBE_FAILED');
    if(fullHealth)need((await dashboard('/api/health'))?.ok===true,'KRM_DASHBOARD_HEALTH_FAILED');
    readOwned();return true;
  };
  const recoverRuntime=async()=>{
    owned();return runtime('recover');
  };
  const hubStopAndSave=async()=>{
    assertG108HubCorrectionIdentity(ctx);owned();checkNativeBytes('sha256');
    const before=await snapshot();nativeHealthy(before,root);
    need(typeof sql.hubSaveState==='function','KRM_G108_SAVE_TRANSPORT_REQUIRED');
    const players=await sql.hubSaveState();
    need(JSON.stringify(players.map(r=>r.char_id).sort((a,b)=>a-b))===JSON.stringify(G108_HUB_RISK_ACCEPTANCE.character_ids),
      'KRM_G108_RISK_CHARACTER_COVERAGE_CHANGED');
    need(players.every(r=>['ACTIVE','CLEAN_SHUTDOWN'].includes(r.runtime_state)), 'KRM_G108_SAVE_PRECONDITION');
    const saveFile=boundedPath(txRoot,G108_HUB_CORRECTION.directory+'/save-before.json');
    fs.writeFileSync(saveFile,JSON.stringify({runtime:before,players})+'\n',{flag:'wx'});flushFile(saveFile);
    owned();await runtime('stop');
    const after=await snapshot();dependenciesUnchanged(before,after);
    need(names.every(n=>after.counts[n]===0&&!after.pids[n]&&!after.processes[n]&&after.native_port_owners[n].length===0),
      'KRM_G108_HUB_NOT_QUIESCENT');
    const save=verifyG108ShutdownSave(players,await sql.hubSaveState());
    return {...save,runtime_before:before,runtime_stopped:after};
  };
  const hubStart=async()=>{
    assertG108HubCorrectionIdentity(ctx);owned();checkNativeBytes('sha256');
    await runtime('start');
    let after;
    for(let i=0;i<30;i++){
      after=await snapshot();
      need(names.every(n=>after.counts[n]<=1),'KRM_SECOND_RUNTIME_FORBIDDEN');
      if(after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES')break;
      if(i<29)await new Promise(resolve=>setTimeout(resolve,1000));
    }
    nativeHealthy(after,root);owned();checkNativeBytes('sha256');
    return after;
  };
  return {snapshot,inspectSql,activeDdl,applySql,applyNative,verifyNative,attachProcDump:async()=>{owned();return runtime('attach-procdump');},bootstrapDatabase:async()=>{assertHuntBootBudget(ctx);await runtime('database-bootstrap');const r=await snapshot();assertHuntBootRuntime(r,'database');writeNew(path.join(txRoot,'authority/hunt-boot-database.json'),r);return r;},recoveryProbe,recoverRuntime,hubStopAndSave,hubStart,
    captureSavepoints,restoreSavepoints};
}

// Admission uses the same complete schema classifier as execution. This
// read-only entry exposes no mutation transport and accepts no SQL text.
export async function inspectKrmAppliedSql(root,KRM=historicalKrm) {
  need(samePath(realDirectory(root),PRODUCTION),'CANONICAL_PRODUCTION_REQUIRED');
  const rows=await sqlTransport(root,KRM).read();
  return krmSqlSchemas(KRM).map((_,index)=>classify(index,rows,KRM));
}

export async function createKrmAuthorityAdapter(ctx) {return factory(ctx);}

// No CLI/test-mode switch. All injected I/O is confined to a fresh caller-owned
// OS temporary fixture, with no symlink/junction roots or Production aliases.
export async function createKrmAuthorityAdapterForTest(ctx,{fixtureRoot,runtime,sql}) {
  const temp=realDirectory(os.tmpdir()),fixture=realDirectory(fixtureRoot);
  const approvedPrefix=path.basename(fixture).startsWith('krm-authority-test-') ||
    (ctx.testMode===true && path.basename(fixture).startsWith('krm-executor-'));
  need(inside(temp,fixture) && approvedPrefix &&
    !samePath(ctx.root,PRODUCTION) && inside(fixture,realDirectory(ctx.root)) &&
    inside(fixture,path.resolve(ctx.txRoot)) && inside(fixture,realDirectory(ctx.bundleRoot)), 'KRM_TEST_ROOT_REQUIRED');
  need(typeof runtime==='function' && typeof sql?.read==='function' && typeof sql?.apply==='function',
    'KRM_TEST_ADAPTERS_REQUIRED');
  return factory(ctx,{runtime,sql});
}
