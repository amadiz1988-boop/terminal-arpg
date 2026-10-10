import assert from 'node:assert/strict';
import {SCOPED_PROFILE,SCOPED_CONFIG,DROP_RUNTIME} from '../krm-scoped-native-build.mjs';
import {WEB_COLUMN_PATH,WEB_COLUMN_SQL,WEB_COLUMN_HASH,webColumnSpec,webColumn,sqlSourceRoot,sqlStateAllowed} from '../krm-web-column.mjs';
import {stagesFor,adoptsStage} from '../krm-executor-contract.mjs';
import { test,before,after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { KRM, krmDigest,krmServiceHistorySpec,krmAdditiveSqlRetention } from '../krm-release-identity.mjs';
import { windowsPowerShellEnv } from '../legacy-production-baseline.mjs';
import { createKrmAuthorityAdapter, createKrmAuthorityAdapterForTest,krmSqlSchemas,krmSqlTransportError,savepointRestoreSql } from '../krm-authority-adapter.mjs';

// Keep the historical three-migration fixture isolated from the current combat SQL.
const currentSql=KRM.sql,historicalSql=currentSql.slice(0,3);
before(()=>{KRM.sql=historicalSql;});
after(()=>{KRM.sql=currentSql;});

function saveFixture(t,options={}) {
  const f=fixture(t,options);
  f.ctx.lease.fencing_generation=22;
  f.ctx.contract=structuredClone(KRM);
  f.ctx.contract.native.accepted_source_sha='244e22974690e55cdc531dd5cecb79b56abe8461';
  let records=[{char_id:1,account_id:7,save_map:'prontera',save_x:150,save_y:33},
    {char_id:2,account_id:8,save_map:'payon',save_x:20,save_y:40}];
  const original=structuredClone(records),writes=[];
  const stop=()=>{f.current={...f.current,pass:false,counts:{login:0,char:0,map:0},pids:{},processes:{},
    native_port_owners:{login:[],char:[],map:[]}};};
  const oldRuntime=f.injection.runtime;
  f.injection.runtime=async action=>{const result=await oldRuntime(action);if(action==='stop')stop();return result;};
  f.injection.sql.savepoints=async()=>structuredClone(records);
  f.injection.sql.savepointWriters=async()=>{if(options.writer)throw Error('KRM_SAVEPOINT_WRITER_OR_ENGINE');};
  f.injection.sql.savepointRestoreReady=async()=>{if(options.nonTransactional)throw Error('KRM_SAVEPOINT_TRANSACTIONAL_ENGINE_REQUIRED');};
  f.injection.sql.restoreSavepoints=async rows=>{
    writes.push(structuredClone(rows));
    const staged=structuredClone(records);
    for(const r of rows){const index=staged.findIndex(x=>x.char_id===r.char_id&&x.account_id===r.account_id&&x.save_map==='g8l_hub'&&x.save_x===19&&x.save_y===16);
      if(index<0)throw Error('transaction conflict');staged[index]=structuredClone(r);
      if(options.sqlFailure)throw Error('transaction failed before commit');}
    records=staged;
  };
  stop();
  return {...f,stop,original,writes,options,get records(){return records;},set records(v){records=v;},
    hub(){records=records.map(r=>({...r,save_map:'g8l_hub',save_x:19,save_y:16}));},f,
    create:()=>createKrmAuthorityAdapterForTest(f.ctx,f.injection)};
}

test('savepoint capture preserves all identities including test actors; dry-run then exact restore',async t=>{
  const f=saveFixture(t),a=await f.create(),capture=await a.captureSavepoints();
  const saved=JSON.parse(fs.readFileSync(path.join(f.ctx.root,capture.path)));
  assert.deepEqual(saved.rows,f.original);assert.equal(saved.fence,22);
  assert.match(saved.persistence_status,/RAM_FINAL_SAVE_UNPROVEN/);f.hub();
  const plan=await a.restoreSavepoints();assert.equal(plan.executed,false);assert.equal(f.writes.length,0);
  assert.deepEqual(plan.selected,[1,2]);
  const result=await a.restoreSavepoints({execute:true});assert.equal(result.executed,true);
  assert.deepEqual(f.records,f.original);assert.equal(f.writes.length,1);
  await assert.rejects(a.captureSavepoints(),/EEXIST/);
});

for(const fault of ['writer','runtime','fence','owner','duplicate','oversize','bad-map','bad-coordinate'])
test('savepoint capture rejects '+fault,async t=>{
  const f=saveFixture(t),a=await f.create();
  if(fault==='writer')f.options.writer=true;
  if(fault==='runtime')f.f.current=f.healthy();
  if(fault==='fence'){f.ctx.lease.fencing_generation=0;const b=await f.create();await assert.rejects(b.captureSavepoints(),/FENCE/);return;}
  if(fault==='owner')f.options.lost=true;
  if(fault==='duplicate')f.records.push({...f.records[0]});
  if(fault==='oversize')f.records=Array.from({length:10001},(_,i)=>({...f.original[0],char_id:i+1}));
  if(fault==='bad-map')f.records[0].save_map="x'; UPDATE char";
  if(fault==='bad-coordinate')f.records[0].save_x=-1;
  await assert.rejects(a.captureSavepoints());assert.equal(f.writes.length,0);
  assert.equal(fs.existsSync(path.join(f.ctx.txRoot,'savepoints/preimage.json')),false);
});

test('savepoint restore refuses changed account/postimage and preserves new characters',async t=>{
  const f=saveFixture(t),a=await f.create();await a.captureSavepoints();f.hub();
  f.records[0].account_id=99;f.records[1].save_x=20;
  f.records.push({char_id:3,account_id:9,save_map:'g8l_hub',save_x:19,save_y:16});
  const r=await a.restoreSavepoints({execute:true});assert.equal(r.executed,false);
  assert.deepEqual(r.refused.map(x=>x.reason),['ACCOUNT_CHANGED','POSTIMAGE_CHANGED']);
  assert.deepEqual(r.new_characters,[3]);assert.equal(f.writes.length,0);
});

test('savepoint restore selects only proven rows and leaves refused/new rows intact',async t=>{
  const f=saveFixture(t),a=await f.create();await a.captureSavepoints();f.hub();
  f.records[1].account_id=99;const unchanged={...f.records[1]};
  const r=await a.restoreSavepoints({execute:true});assert.deepEqual(r.selected,[1]);
  assert.deepEqual(f.records[0],f.original[0]);assert.deepEqual(f.records[1],unchanged);
});

test('savepoint recreated adapter has no activity proof even when Hub values match',async t=>{
  const f=saveFixture(t),a=await f.create();await a.captureSavepoints();f.hub();
  const b=await f.create(),r=await b.restoreSavepoints({execute:true});
  assert.equal(r.executed,false);assert.ok(r.refused.every(x=>x.reason==='ACTIVITY_EVIDENCE_MISSING'));
  assert.equal(f.writes.length,0);
});

test('savepoint nontransactional engine permits capture but refuses restore before intent or write',async t=>{
  const f=saveFixture(t,{nonTransactional:true}),a=await f.create();await a.captureSavepoints();f.hub();
  await assert.rejects(a.restoreSavepoints({execute:true}),/TRANSACTIONAL_ENGINE_REQUIRED/);
  assert.equal(f.writes.length,0);assert.equal(fs.existsSync(path.join(f.ctx.txRoot,'savepoints/restore-intent.json')),false);
});

test('savepoint capture failure prevents new binary copy and start',async t=>{
  const f=saveFixture(t);f.f.current=f.healthy();f.injection.sql.savepoints=async()=>{throw Error('KRM_SAVEPOINT_INCOMPLETE');};
  const a=await f.create();await assert.rejects(a.applyNative(),/INCOMPLETE/);
  assert.equal(f.calls.includes('start'),false);
  for(const [i,row] of f.ctx.bundle.native.entries())assert.equal(fs.readFileSync(path.join(f.ctx.root,row.path),'utf8'),'old-'+i);
});

test('savepoint failed start still invalidates continuous stopped proof',async t=>{
  const f=saveFixture(t);f.f.current=f.healthy();const prior=f.injection.runtime;
  f.injection.runtime=async action=>{if(action==='start')throw Error('start failed');return prior(action);};
  const a=await f.create();await assert.rejects(a.applyNative(),/start failed/);
  for(const [i,row] of f.ctx.bundle.native.entries())put(path.join(f.ctx.root,row.path),Buffer.from('old-'+i));
  f.stop();f.hub();const r=await a.restoreSavepoints({execute:true});
  assert.equal(r.executed,false);assert.equal(f.writes.length,0);
});

test('savepoint final gate rechecks database continuity after asynchronous preflight',async t=>{
  const f=saveFixture(t),a=await f.create();await a.captureSavepoints();f.hub();
  f.injection.sql.savepointRestoreReady=async()=>{f.f.current.database_pid++;};
  await assert.rejects(a.restoreSavepoints({execute:true}),/ACTIVITY_CHANGED/);assert.equal(f.writes.length,0);
});

test('savepoint mismatched readback never emits completion and forbids replay',async t=>{
  const f=saveFixture(t),a=await f.create();await a.captureSavepoints();f.hub();
  let attempts=0;f.injection.sql.restoreSavepoints=async()=>{attempts++;};
  await assert.rejects(a.restoreSavepoints({execute:true}),/READBACK_FAILED/);
  assert.equal(fs.existsSync(path.join(f.ctx.txRoot,'savepoints/restore-receipt.json')),false);
  await assert.rejects(a.restoreSavepoints({execute:true}),/EEXIST/);assert.equal(attempts,1);
});

for(const fault of ['owner','binding','preimage','writer','database','old-binary'])
test('savepoint restore fails closed on '+fault,async t=>{
  const f=saveFixture(t),a=await f.create();await a.captureSavepoints();f.hub();
  if(fault==='owner')f.options.lost=true;
  if(fault==='writer')f.options.writer=true;
  if(fault==='database')f.f.current.database_pid++;
  if(fault==='old-binary')put(path.join(f.ctx.root,f.ctx.bundle.native[0].path),Buffer.from('wrong'));
  if(['binding','preimage'].includes(fault)){
    const file=path.join(f.ctx.txRoot,'savepoints/preimage.json'),r=JSON.parse(fs.readFileSync(file));
    if(fault==='binding')r.fence++;else r.rows[0].save_x++;put(file,JSON.stringify(r));
  }
  if(['preimage','database'].includes(fault)){const r=await a.restoreSavepoints({execute:true});assert.equal(r.executed,false);}
  else await assert.rejects(a.restoreSavepoints({execute:true}));
  assert.equal(f.writes.length,0);
});

test('savepoint uncertain transaction retains intent and forbids retry; SQL double rolls back',async t=>{
  const f=saveFixture(t,{sqlFailure:true}),a=await f.create();await a.captureSavepoints();f.hub();
  const prior=structuredClone(f.records);
  await assert.rejects(a.restoreSavepoints({execute:true}),/UNCERTAIN_NO_RETRY/);
  assert.deepEqual(f.records,prior);await assert.rejects(a.restoreSavepoints({execute:true}),/EEXIST/);
  assert.equal(f.writes.length,1);
});

test('savepoint G112 apply captures before copy/start and denies restore after activity',async t=>{
  const f=saveFixture(t);f.f.current=f.healthy();const a=await f.create();
  const r=await a.applyNative();assert.equal(r.savepoint_preimage.count,2);
  assert.ok(fs.existsSync(path.join(f.ctx.txRoot,'savepoints/activity-opened.json')));
  // Isolated old binary rollback; never a Production file operation.
  for(const [i,row] of f.ctx.bundle.native.entries())put(path.join(f.ctx.root,row.path),Buffer.from('old-'+i));
  f.stop();f.hub();const restore=await a.restoreSavepoints({execute:true});
  assert.equal(restore.executed,false);assert.equal(f.writes.length,0);
  assert.ok(restore.refused.every(x=>x.reason==='ACTIVITY_EVIDENCE_MISSING'));
});

test('savepoint closed SQL vocabulary updates only save fields under transaction and identity guards',()=>{
  const sql=savepointRestoreSql([{char_id:1,account_id:2,save_map:'prontera',save_x:10,save_y:20}]).toString();
  assert.match(sql,/START TRANSACTION/);assert.match(sql,/FOR UPDATE/);assert.match(sql,/online<>0/);
  assert.match(sql,/WHERE @krm_save_ok=1 AND char_id=1 AND account_id=2 AND save_map='g8l_hub'/);
  assert.match(sql,/SET save_map='prontera',save_x=10,save_y=20/);assert.match(sql,/COMMIT;/);
  assert.doesNotMatch(sql,/SET (?:account_id|char_id|last_map|zeny|online)/);
  assert.throws(()=>savepointRestoreSql([{char_id:1,account_id:2,save_map:"x'",save_x:0,save_y:0}]),/ROWS_INVALID/);
});
// Read only the three accepted blobs at the explicitly authorized Native root.
const sqlBytes=historicalSql.map(row=>{
  const r=spawnSync('git',['show',`${KRM.native.accepted_source_sha}:${row.path}`],
    {cwd:KRM.native.source_root,windowsHide:true,timeout:10000});
  assert.equal(r.status,0);assert.equal(krmDigest(r.stdout),row.git_blob_sha256);return r.stdout;
});
const put=(p,bytes)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,bytes);};
const names=['login','char','map'];
const base=['persistent_agent_command','persistent_agent_live_inventory'].map(table=>
  ({kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE'}));

// Independent fixture metadata is derived from the accepted SQL, including
// every column and ordered primary-key component. It is never sent to a DB.
function migrationRows(bytes) {
  const sql=bytes.toString(),rows=[];
  const column=(table,line,ordinal)=>{
    const m=/`(\w+)`\s+(INT|BIGINT|TINYINT|SMALLINT|LONGTEXT|DATETIME\(3\)|VARCHAR\(128\))( UNSIGNED)?\s+(NOT NULL|NULL)(?: DEFAULT (\d+))?/i.exec(line);
    assert.ok(m,line);const typ=(m[2]+(m[3] || '')).toLowerCase().replace(/^(int|bigint|tinyint|smallint)\b/, '$1(11)');
    return {kind:'column',table,name:m[1],type:typ,nullable:m[4]==='NULL'?'YES':'NO',default:m[5] ?? 'NULL',extra:'',ordinal};
  };
  const alter=/ALTER TABLE `(\w+)`\s+ADD COLUMN IF NOT EXISTS ([^;]+)/.exec(sql);
  if(alter) rows.push(column(alter[1],alter[2],99));
  const create=/CREATE TABLE IF NOT EXISTS `(\w+)` \(([\s\S]+)\) ENGINE=InnoDB;/.exec(sql);
  assert.ok(create);const table=create[1];rows.push({kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE'});
  let ordinal=0;
  for(const line of create[2].split('\n').map(x=>x.trim()).filter(x=>x.startsWith('`'))) rows.push(column(table,line,++ordinal));
  const keys=/PRIMARY KEY \(([^)]+)\)/.exec(create[2])[1].match(/`\w+`/g);
  keys.forEach((key,i)=>rows.push({kind:'index',table,name:'PRIMARY',column:key.slice(1,-1),
    non_unique:0,seq:i+1,sub_part:null,index_type:'BTREE'}));
  return rows;
}
const additions=sqlBytes.map(migrationRows);
function fixture(t,options={}) {
  const fixtureRoot=fs.mkdtempSync(path.join(os.tmpdir(),'krm-authority-test-'));
  const root=path.join(fixtureRoot,'production-fixture'),txRoot=path.join(root,'.local/ro-stack/krm-transactions/tx-test');
  const bundleRoot=path.join(txRoot,'bundle');fs.mkdirSync(bundleRoot,{recursive:true});
  // Cleanup is confined to the exact mkdtemp directory returned above.
  t.after(()=>{assert.ok(path.dirname(fixtureRoot)===path.resolve(os.tmpdir()));fs.rmSync(fixtureRoot,{recursive:true,force:true});});
  const bundle={native:[...names.map(n=>`.local/ro-stack/rathena/${n}-server.exe`),
    '.local/ro-stack/rathena/conf/persistent_agent_commands.json'].map((p,i)=>{
    const old=Buffer.from('old-'+i),next=Buffer.from('new-'+i);put(path.join(root,p),old);put(path.join(bundleRoot,'native/'+i),next);
    return {path:p,source:'native/'+i,sha256:krmDigest(next),preimage_sha256:krmDigest(old)};
  }),sql:KRM.sql.map((r,i)=>{put(path.join(bundleRoot,'sql/'+i),sqlBytes[i]);return {path:r.path,source:'sql/'+i,sha256:r.git_blob_sha256};})};
  const ctx={root,txRoot,bundleRoot,bundle,transactionId:'tx-test',lease:{promotion_mode:KRM.mode,status:'ACTIVE',
    owner_task_id:KRM.owner,lease_id:'lease-test',transaction_id:'tx-test'},assertOwned:()=>{
    if(options.lost)throw Error('OWNERSHIP_LOST');options.owned?.();
  }};
  const healthy=(offset=0)=>({pass:true,counts:{login:1,char:1,map:1},pids:{login:10+offset,char:11+offset,map:12+offset},
    processes:Object.fromEntries(names.map((n,i)=>[n,{pid:10+i+offset,executable_path:path.join(root,`.local/ro-stack/rathena/${n}-server.exe`),
      started_at:offset?'2026-09-28T01:00:00.000Z':'2026-09-28T00:00:00.000Z'}])),
    database_pid:90,dashboard_pid:91,openkore_runtime_count:0,procdump_receipt:{mapPid:12+offset,procdumpAttachStatus:'ATTACHED'},
    procdump_process_identity:{PROCESS_IDENTITY_MATCH:'YES'},procdump_account:'NT AUTHORITY\\SYSTEM'});
  let current=healthy(),rows=structuredClone(base);const calls=[],applied=[];
  const injection={fixtureRoot,runtime:async action=>{
    calls.push(action);options.onRuntime?.(action,{get current(){return current;},set current(v){current=v;},ctx});
    if(action==='snapshot')return structuredClone(current);
    if(action==='stop')current={...current,pass:false,counts:{login:0,char:0,map:0},pids:{},processes:{}};
    if(action==='start')current=healthy(100);
    options.afterRuntime?.(action,{get current(){return current;},set current(v){current=v;},ctx});
  },sql:{read:async()=>structuredClone(rows),apply:async bytes=>{
    const index=sqlBytes.findIndex(b=>b.equals(bytes));assert.ok(index>=0);applied.push(Buffer.from(bytes));
    if(options.sqlFailure)throw options.sqlFailure instanceof Error?options.sqlFailure:Error('secret-password-must-not-appear');
    rows.push(...structuredClone(additions[index]));options.afterSql?.(rows);
  }}};
  return {ctx,injection,calls,applied,healthy,get rows(){return rows;},set rows(v){rows=v;},
    get current(){return current;},set current(v){current=v;},create:()=>createKrmAuthorityAdapterForTest(ctx,injection)};
}

test('all accepted SQL bytes execute once and complete readbacks include every definition',async t=>{
  const f=fixture(t),a=await f.create();
  for(let i=0;i<3;i++)assert.equal((await a.inspectSql(i)).state,'BEFORE');
  for(let i=0;i<3;i++){
    const r=await a.applySql(i);assert.equal(r.state,'AFTER');assert.deepEqual(f.applied[i],sqlBytes[i]);
    assert.equal(r.evidence.sha256,KRM.sql[i].git_blob_sha256);
    await assert.rejects(a.applySql(i),/REAPPLY/);
  }
  assert.equal(f.applied.length,3);assert.deepEqual(f.calls,[]);
});

for(const [label,mutate] of [
  ['partial ALTER',r=>r.filter(x=>x.kind!=='table' || !x.table.endsWith('_shop')).filter(x=>!x.table.endsWith('_shop'))],
  ['partial CREATE',r=>r.filter(x=>x.name!=='result_json')],
  ['missing column',r=>r.filter(x=>x.name!=='inventory_generation')],
  ['wrong unsigned',r=>r.map(x=>x.name==='char_id'&&x.kind==='column'?{...x,type:'int(11)'}:x)],
  ['wrong NULL',r=>r.map(x=>x.name==='result_json'?{...x,nullable:'NO'}:x)],
  ['wrong default',r=>r.map(x=>x.name==='result_json'?{...x,default:"'x'"}:x)],
  ['wrong extra',r=>r.map(x=>x.name==='result_json'?{...x,extra:'VIRTUAL GENERATED'}:x)],
  ['wrong precision',r=>r.map(x=>x.name==='updated_at'?{...x,type:'datetime'}:x)],
  ['missing primary',r=>r.filter(x=>x.kind!=='index')],
  ['wrong index',r=>r.map(x=>x.kind==='index'?{...x,column:'account_id'}:x)],
  ['prefix key',r=>r.map(x=>x.kind==='index'?{...x,sub_part:1}:x)],
  ['nonunique key',r=>r.map(x=>x.kind==='index'?{...x,non_unique:1}:x)],
  ['wrong engine',r=>r.map(x=>x.kind==='table'?{...x,engine:'MyISAM'}:x)],
  ['view',r=>r.map(x=>x.kind==='table'?{...x,table_type:'VIEW'}:x)],
  ['extra column',r=>[...r,{...r.find(x=>x.kind==='column'&&x.table.endsWith('_shop')),name:'unadmitted',ordinal:7}]],
  ['duplicate column',r=>[...r,r.find(x=>x.name==='result_json')]]
]) test('ambiguous schema fails closed: '+label,async t=>{
  const f=fixture(t);f.rows=[...structuredClone(base),...mutate(structuredClone(additions[0]))];const a=await f.create();
  assert.equal((await a.inspectSql(0)).state,'AMBIGUOUS');await assert.rejects(a.applySql(0),/AMBIGUOUS/);assert.equal(f.applied.length,0);
});
test('storage default, composite primary order and varchar width are required',async t=>{
  const f=fixture(t),a=await f.create();
  for(const change of [r=>{r.find(x=>x.name==='available').default='0';},
    r=>{r.find(x=>x.kind==='index').column='stor_id';},r=>{r.find(x=>x.name==='active_command_id').type='varchar(64)';}]) {
    const rows=structuredClone(additions[2]);change(rows);f.rows=[...base,...rows];assert.equal((await a.inspectSql(2)).state,'AMBIGUOUS');
  }
});
test('base table and ordered predecessors are required',async t=>{
  const f=fixture(t),a=await f.create();await assert.rejects(a.applySql(1),/PREDECESSOR/);
  f.rows=[];assert.equal((await a.inspectSql(0)).state,'AMBIGUOUS');assert.equal(f.applied.length,0);
});
test('no SQL retry after uncertain execution and client errors are redacted',async t=>{
  const f=fixture(t,{sqlFailure:true}),a=await f.create();
  await assert.rejects(a.applySql(0),e=>e.message==='KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED');
  await assert.rejects(a.applySql(0),/REAPPLY/);assert.equal(f.applied.length,1);
});

for(const [name,result,expected] of [
  ['metadata lock',{status:1,stderr:'ERROR 1205 (HY000) at line 6: Lock wait timeout exceeded; try restarting transaction\n'},
    {exit_code:1,server_errno:1205,sqlstate:'HY000',server_message:'Lock wait timeout exceeded; try restarting transaction',server_message_redacted:false,transport_error:null}],
  ['timeout',{status:null,signal:'SIGTERM',error:{code:'ETIMEDOUT'},stderr:''},
    {exit_code:null,signal:'SIGTERM',transport_error:'ETIMEDOUT',server_errno:null}],
  ['sensitive server text',{status:1,stderr:'SQL secret-password-must-not-appear\nERROR 1846 (0A000): secret-password-must-not-appear\n'},
    {exit_code:1,server_errno:1846,sqlstate:'0A000',server_message:null,server_message_redacted:true}],
  ['spawn failure',{status:null,error:{code:'ENOENT',message:'secret-password-must-not-appear'},stderr:''},
    {exit_code:null,transport_error:'ENOENT',server_errno:null}]
])test('SQL transport evidence persists safe facts without retry: '+name,async t=>{
  const f=fixture(t,{sqlFailure:krmSqlTransportError(result)}),a=await f.create();
  await assert.rejects(a.applySql(0),e=>e.message==='KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED');
  const dir=path.join(f.ctx.txRoot,'failures'),files=fs.readdirSync(dir);assert.equal(files.length,1);
  const text=fs.readFileSync(path.join(dir,files[0]),'utf8'),proof=JSON.parse(text);
  assert(!text.includes('secret-password-must-not-appear'));
  for(const [k,v] of Object.entries(expected))assert.equal(proof.diagnostic[k],v);
  assert.equal(proof.diagnostic.stderr_sha256,krmDigest(Buffer.from(result.stderr)));
  assert.equal(proof.sql_sha256,f.ctx.bundle.sql[0].sha256);
  assert.equal(proof.transaction_id,'tx-test');assert.equal(proof.lease_id,'lease-test');
  assert.equal(proof.recovery_decision,'NO_AUTOMATIC_RETRY');
  await assert.rejects(a.applySql(0),/REAPPLY/);assert.equal(f.applied.length,1);
});

test('untrusted SQL exceptions cannot inject diagnostic receipts',async t=>{
  const forged=Object.assign(Error('secret-password-must-not-appear'),{diagnostic:{server_message:'secret-password-must-not-appear'}});
  const f=fixture(t,{sqlFailure:forged}),a=await f.create();
  await assert.rejects(a.applySql(0),/KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED/);
  assert.equal(fs.existsSync(path.join(f.ctx.txRoot,'failures')),false);
});
test('SQL partial success cannot produce AFTER',async t=>{
  const f=fixture(t,{afterSql:r=>r.splice(r.findIndex(x=>x.name==='catalog_json'),1)}),a=await f.create();
  await assert.rejects(a.applySql(0),/POSTCONDITIONS/);assert.equal((await a.inspectSql(0)).state,'AMBIGUOUS');
});
test('SQL bytes rechecked at execution; no arbitrary path or fourth SQL admitted',async t=>{
  const f=fixture(t),a=await f.create();put(path.join(f.ctx.bundleRoot,'sql/0'),Buffer.from('SELECT 1;'));
  await assert.rejects(a.applySql(0),/BYTES_CHANGED/);assert.equal(f.applied.length,0);
  await assert.rejects(a.inspectSql(-1),/INDEX/);
  const g=fixture(t);g.ctx.bundle.sql.push(g.ctx.bundle.sql[0]);await assert.rejects(g.create(),/FILESET/);
});
test('G105 coupled mob data and Native replacement preserve six SQL and savepoints',async t=>{
 const {f,contract,column,writes}=webColumnFixture(t);f.rows.push(column);delete f.ctx.bundle.native_mode;
 contract.native.accepted_source_sha='a'.repeat(40);contract.native.release_ref='refs/heads/test';
 contract.rollover={predecessor:{release:{native_sha:'b'.repeat(40)}}};
 contract.native_build={profile:SCOPED_PROFILE,schema_version:1,source_sha:'a'.repeat(40),release_ref:contract.native.release_ref,
 baseline_sha:'b'.repeat(40),compiled_sha:'c'.repeat(40),converter_sha:'d'.repeat(40),converter_ref:'refs/heads/converter',config_paths:SCOPED_CONFIG,changed_runtime_paths:DROP_RUNTIME,
 evidence:Object.fromEntries(['baseline','build','manifest','source','boundaries','default','custom','reject','converter'].map(k=>[k,'e'.repeat(64)]))};
 for(const p of SCOPED_CONFIG.slice(1)){
  const target='.local/ro-stack/rathena/'+p,source='native/'+p,old=Buffer.from('old '+p),next=Buffer.from('next '+p);
  put(path.join(f.ctx.root,target),old);put(path.join(f.ctx.bundleRoot,source),next);
  f.ctx.bundle.native.push({path:target,source,sha256:krmDigest(next),preimage_sha256:krmDigest(old)});
 }
 put(path.join(f.ctx.bundleRoot,'bundle.json'),JSON.stringify(f.ctx.bundle));f.ctx.bundleHash=krmDigest(fs.readFileSync(path.join(f.ctx.bundleRoot,'bundle.json')));f.ctx.lease.bundle_sha256=f.ctx.bundleHash;f.ctx.lease.fencing_generation=24;
 f.injection.sql.savepoints=async()=>[{char_id:1,account_id:7,save_map:'g8l_hub',save_x:19,save_y:16}];f.injection.sql.savepointWriters=async()=>{};
 const runtime=f.injection.runtime;f.injection.runtime=async action=>{const r=await runtime(action);if(action==='stop')f.current.native_port_owners={login:[],char:[],map:[]};return r;};
 const a=await f.create(),r=await a.applyNative();assert.equal(r.savepoint_preimage.count,1);assert.equal(writes.length,0);
 assert.equal(r.artifacts.length,8);assert.equal(f.calls.filter(x=>x==='stop').length,1);assert.equal(f.calls.filter(x=>x==='start').length,1);
 for(const [n,row] of f.ctx.bundle.native.entries()){
  assert.equal(krmDigest(fs.readFileSync(path.join(f.ctx.root,row.path))),row.sha256);
  assert.equal(krmDigest(fs.readFileSync(path.join(f.ctx.root,r.rollback,'preimages',String(n)))),row.preimage_sha256);
 }
 assert.equal((await a.verifyNative(r)).verified,true);
});

test('Native success: only four files, exact rollback, one stop/start and receipt process identity',async t=>{
  const f=fixture(t),a=await f.create(),r=await a.applyNative();assert.equal(r.result,'COMPLETE');
  assert.equal(f.calls.filter(x=>x==='stop').length,1);assert.equal(f.calls.filter(x=>x==='start').length,1);
  assert.equal(f.calls[f.calls.indexOf('stop')+1],'snapshot');
  for(const [i,row] of f.ctx.bundle.native.entries()) {
    assert.equal(krmDigest(fs.readFileSync(path.join(f.ctx.root,row.path))),row.sha256);
    assert.equal(krmDigest(fs.readFileSync(path.join(f.ctx.root,r.rollback,'preimages',String(i)))),row.preimage_sha256);
  }
  assert.equal((await a.verifyNative(r)).verified,true);
  await assert.rejects(a.applyNative(),/PREIMAGE_SHA256_CHANGED|ATTEMPT_EXISTS/);
  f.current.processes.map.started_at='2026-09-28T02:00:00Z';await assert.rejects(a.verifyNative(r),/PROCESS_CHANGED/);
});
test('Native receipt permits later Web Dashboard PID but rejects DB change, unbound artifacts and modified bytes',async t=>{
  const f=fixture(t),a=await f.create(),r=await a.applyNative();
  f.current.dashboard_pid++;assert.equal((await a.verifyNative(r)).verified,true);
  f.current.database_pid++;await assert.rejects(a.verifyNative(r),/DEPENDENCY/);f.current.database_pid--;
  await assert.rejects(a.verifyNative({...r,transaction_id:'other'}),/UNBOUND/);
  await assert.rejects(a.verifyNative({...r,artifacts:[r.artifacts[0],r.artifacts[0],...r.artifacts.slice(2)]}),/UNBOUND/);
  put(path.join(f.ctx.root,r.artifacts[3].path),'changed');await assert.rejects(a.verifyNative(r),/SHA256_CHANGED/);
});
test('sealed parent context produces durable bound Native child receipt, never SQL child receipts',async t=>{
  const f=fixture(t);const bundleFile=path.join(f.ctx.bundleRoot,'bundle.json');
  put(bundleFile,JSON.stringify(f.ctx.bundle));f.ctx.bundleHash=krmDigest(fs.readFileSync(bundleFile));
  f.ctx.lease.bundle_sha256=f.ctx.bundleHash;
  const a=await f.create();await a.applySql(0);assert.equal(fs.existsSync(path.join(f.ctx.txRoot,'authority/sql-0.json')),false);
  const result=await a.applyNative();const receipt=JSON.parse(fs.readFileSync(path.join(f.ctx.txRoot,'authority/native.json')));
  assert.deepEqual(receipt,{stage:'native',result:'COMPLETE',actual:result,transaction_id:f.ctx.transactionId,
    lease_id:f.ctx.lease.lease_id,owner_task_id:KRM.owner,bundle_sha256:f.ctx.bundleHash});
  const resumed=await f.create();assert.equal((await resumed.verifyNative(receipt.actual)).verified,true);
  assert.deepEqual(fs.readdirSync(path.join(f.ctx.txRoot,'authority')),['native.json']);
});
for(const [label,modify] of [
  ['duplicate runtime',s=>{s.counts.map=2;}],['missing runtime',s=>{s.counts.login=0;}],
  ['OpenKore',s=>{s.openkore_runtime_count=1;}],['path drift',s=>{s.processes.map.executable_path='C:/unrelated/map-server.exe';}],
  ['missing start time',s=>{s.processes.map.started_at=null;}],['ProcDump',s=>{s.procdump_process_identity.PROCESS_IDENTITY_MATCH='NO';}]
])test('Native before mutation guard: '+label,async t=>{
  const f=fixture(t);modify(f.current);const a=await f.create();await assert.rejects(a.applyNative());assert.ok(!f.calls.includes('stop'));
});
test('wrong preimage and arbitrary Native file are refused before stop',async t=>{
  const f=fixture(t),a=await f.create();put(path.join(f.ctx.root,f.ctx.bundle.native[0].path),'drift');
  await assert.rejects(a.applyNative(),/PREIMAGE/);assert.ok(!f.calls.includes('stop'));
  f.ctx.bundle.native[0].path='.local/ro-stack/rathena/other.exe';await assert.rejects(f.create(),/FILESET/);
});
test('stop incomplete forbids copying and starting; no automatic retry',async t=>{
  const f=fixture(t,{afterRuntime:(action,s)=>{if(action==='stop')s.current.counts.map=1;}}),a=await f.create();
  await assert.rejects(a.applyNative(),/NOT_STOPPED/);assert.ok(!f.calls.includes('start'));
  for(const r of f.ctx.bundle.native)assert.equal(krmDigest(fs.readFileSync(path.join(f.ctx.root,r.path))),r.preimage_sha256);
  f.current=f.healthy();await assert.rejects(a.applyNative(),/ATTEMPT_EXISTS/);
});
test('DB identity change after stop blocks all replacements',async t=>{
  const f=fixture(t,{afterRuntime:(action,s)=>{if(action==='stop')s.current.database_pid++;}}),a=await f.create();
  await assert.rejects(a.applyNative(),/DEPENDENCY/);assert.ok(!f.calls.includes('start'));
});
test('start happens once; stale replacement PIDs never produce COMPLETE',async t=>{
  const f=fixture(t,{afterRuntime:(action,s)=>{if(action==='start')s.current=f.healthy();}}),a=await f.create();
  await assert.rejects(a.applyNative(),/REPLACEMENT_IDENTITY/);assert.equal(f.calls.filter(x=>x==='start').length,1);
});
test('lease lost after stop blocks copying and start',async t=>{
  const options={afterRuntime:action=>{if(action==='stop')options.lost=true;}};
  const f=fixture(t,options),a=await f.create();await assert.rejects(a.applyNative(),/OWNERSHIP_LOST/);
  assert.ok(!f.calls.includes('start'));for(const r of f.ctx.bundle.native)assert.equal(krmDigest(fs.readFileSync(path.join(f.ctx.root,r.path))),r.preimage_sha256);
});
test('lease lost after SQL mutation blocks receipt with no replay',async t=>{
  const options={afterSql:()=>{options.lost=true;}},f=fixture(t,options),a=await f.create();
  await assert.rejects(a.applySql(0),/OWNERSHIP_LOST/);options.lost=false;await assert.rejects(a.applySql(0),/REAPPLY/);
});
test('production factory and injected roots are disjoint; traversal and junctions refused',async t=>{
  const f=fixture(t);await assert.rejects(createKrmAuthorityAdapter(f.ctx),/CANONICAL_PRODUCTION/);
  await assert.rejects(createKrmAuthorityAdapterForTest(f.ctx,{...f.injection,fixtureRoot:f.ctx.root}),/TEST_ROOT/);
  f.ctx.bundle.native[0].source='../escape';await assert.rejects(f.create(),/INVALID_BASELINE_PATH/);
  f.ctx.bundle.native[0].source='native/0';const link=path.join(f.injection.fixtureRoot,'junction');
  fs.symlinkSync(f.ctx.root,link,'junction');const linked={...f.ctx,root:link};
  await assert.rejects(createKrmAuthorityAdapterForTest(linked,f.injection),/REPARSE/);
});
test('context requires KRM exact lease, immutable bundle bytes and confined transaction paths',async t=>{
  const f=fixture(t);f.ctx.lease.promotion_mode='FIRST_GITHUB_FIRST_PROMOTION';await assert.rejects(f.create(),/LEASE/);
  f.ctx.lease.promotion_mode=KRM.mode;f.ctx.lease.transaction_id='wrong';await assert.rejects(f.create(),/LEASE/);
  f.ctx.lease.transaction_id='tx-test';put(path.join(f.ctx.bundleRoot,'native/0'),'changed');await assert.rejects(f.create(),/BYTES_CHANGED/);
});
test('explicit preflight permits missing transaction and external sealed bundle, performs reads only',async t=>{
  const f=fixture(t),external=path.join(f.injection.fixtureRoot,'sealed-bundle');
  fs.renameSync(f.ctx.bundleRoot,external);fs.rmdirSync(f.ctx.txRoot);f.ctx.bundleRoot=external;
  const seal=path.join(external,'bundle.json');put(seal,JSON.stringify(f.ctx.bundle));
  f.ctx.bundleHash=krmDigest(fs.readFileSync(seal));f.ctx.lease.bundle_sha256=f.ctx.bundleHash;
  let reads=0;f.ctx.assertReadOwned=()=>{reads++;};f.ctx.assertOwned=()=>{throw Error('NO_ACTIVE_LEASE');};
  f.ctx.preflightOnly=true;const a=await f.create();
  assert.equal((await a.snapshot()).pass,true);
  for(let i=0;i<3;i++)assert.equal((await a.inspectSql(i)).state,'BEFORE');
  assert.equal(reads,8);assert.equal(fs.existsSync(f.ctx.txRoot),false);
  await assert.rejects(a.applySql(0),/PREFLIGHT_READ_ONLY/);await assert.rejects(a.applyNative(),/PREFLIGHT_READ_ONLY/);
  await assert.rejects(a.verifyNative({}),/PREFLIGHT_READ_ONLY/);
  assert.equal(f.applied.length,0);assert.deepEqual(f.calls,['snapshot']);assert.equal(fs.existsSync(f.ctx.txRoot),false);
  f.ctx.preflightOnly=false;await assert.rejects(f.create(),/DIRECTORY_REPARSE_OR_MISSING/);
});
test('PREPARING and partial finalize reads use parent read authority; mutations remain strictly owned',async t=>{
  const options={},f=fixture(t,options);let reads=0;f.ctx.assertReadOwned=()=>{reads++;};
  const a=await f.create(),r=await a.applyNative();options.lost=true;reads=0;
  assert.equal((await a.snapshot()).pass,true);assert.equal((await a.inspectSql(0)).state,'BEFORE');
  f.current.dashboard_pid++;assert.equal((await a.verifyNative(r)).verified,true);assert.ok(reads>=8);
  await assert.rejects(a.applySql(0),/OWNERSHIP_LOST/);await assert.rejects(a.applyNative(),/OWNERSHIP_LOST/);
  assert.equal(f.applied.length,0);assert.equal(f.calls.filter(x=>x==='start').length,1);
});
test('read authority rejects preflight before any runtime or SQL query',async t=>{
  const f=fixture(t);f.ctx.assertReadOwned=()=>{throw Error('READ_AUTHORITY_LOST');};const a=await f.create();
  await assert.rejects(a.snapshot(),/READ_AUTHORITY_LOST/);await assert.rejects(a.inspectSql(0),/READ_AUTHORITY_LOST/);
  assert.equal(f.calls.length,0);assert.equal(f.applied.length,0);
});

test('parent engine plus real authority adapter: preflight, PREPARING, four-file Native apply and finalize cleanup recovery',async t=>{
  const {fixture:parentFixture}=await import('./krm-executor-fixture.mjs');
  const {executeKrm}=await import('../krm-release-executor.mjs');
  const {STATE,hash,read,at}=await import('../krm-executor-contract.mjs');
  const {KRM_LEASE,KRM_PENDING}=await import('../krm-successor-contract.mjs');
  const f=parentFixture();
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync.native(f.base)),fs.realpathSync.native(os.tmpdir()));
    assert.ok(path.basename(f.base).startsWith('krm-executor-'));
    fs.rmSync(f.base,{recursive:true,force:true});
  });
  // Keep the shared helper untouched; replace only this temp bundle's fixture
  // comments with exact accepted SQL bytes, then reseal its test-mode hash.
  for(const [i,row] of f.bundle.sql.entries()) {
    put(at(f.bundleRoot,row.source),sqlBytes[i]);row.sha256=hash(at(f.bundleRoot,row.source));
    assert.equal(row.sha256.toLowerCase(),KRM.sql[i].git_blob_sha256);
  }
  put(f.opts.bundleFile,JSON.stringify(f.bundle,null,2)+'\n');f.opts.bundleSha256=hash(f.opts.bundleFile);
  const txRoot=at(f.root,'.local/ro-stack/krm-transactions/'+f.opts.transactionId);
  const nativeProcessProof=()=>{
    f.runtime.processes=Object.fromEntries(names.map(n=>[n,{pid:f.runtime.pids[n],
      executable_path:at(f.root,`.local/ro-stack/rathena/${n}-server.exe`),
      started_at:f.calls.start?'2026-09-28T02:00:00.000Z':'2026-09-28T01:00:00.000Z'}]));
    f.runtime.procdump_receipt={mapPid:f.runtime.pids.map,procdumpAttachStatus:'ATTACHED'};
    f.runtime.procdump_account='NT AUTHORITY\\SYSTEM';
  };
  nativeProcessProof();
  const schemaRows=structuredClone(base),readPhases=[],lifecycle=[],sqlExecuted=[];
  let latestAdapter;
  const payloadFactory=f.opts.adapterFactory;
  f.opts.adapterFactory=async ctx=>{
    if(ctx.preflightOnly) {
      assert.equal(fs.existsSync(ctx.txRoot),false,'first preflight must precede transaction creation');
      assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
      assert.equal(ctx.bundleRoot,f.bundleRoot);
    }
    const recordRead=()=>{
      ctx.assertReadOwned();
      readPhases.push({preflight:ctx.preflightOnly===true,
        journal:fs.existsSync(at(ctx.txRoot,'journal.json'))?read(at(ctx.txRoot,'journal.json')).status:null,
        pending:fs.existsSync(at(f.root,KRM_PENDING)),lease:fs.existsSync(at(f.root,KRM_LEASE)),
        drift:read(at(f.root,STATE)).production_drift});
    };
    const actual=await createKrmAuthorityAdapterForTest({...ctx,assertReadOwned:recordRead},{fixtureRoot:f.base,
      runtime:async action=>{
        lifecycle.push(action);
        if(action==='snapshot')return structuredClone(f.runtime);
        ctx.assertOwned();
        if(action==='stop') {
          f.calls.stop++;f.runtime.pass=false;f.runtime.counts={login:0,char:0,map:0};f.runtime.pids={};f.runtime.processes={};
        } else if(action==='start') {
          // The real adapter has already copied exactly the four admitted files.
          for(const row of ctx.bundle.native)assert.equal(hash(at(ctx.root,row.path)),row.sha256.toUpperCase());
          f.calls.start++;f.runtime.pass=true;f.runtime.counts={login:1,char:1,map:1};f.runtime.pids={login:21,char:22,map:23};
          nativeProcessProof();
        } else assert.fail('unadmitted lifecycle action');
      },sql:{read:async()=>structuredClone(schemaRows),apply:async bytes=>{
        ctx.assertOwned();const index=sqlBytes.findIndex(b=>b.equals(bytes));assert.ok(index>=0);
        assert.deepEqual(sqlExecuted,Array.from({length:index},(_,i)=>i),'SQL must execute once in canonical order');
        f.calls.sql[index]++;sqlExecuted.push(index);schemaRows.push(...structuredClone(additions[index]));
      }}});
    // Only payload is borrowed from the parent fixture. SQL, Native copy,
    // receipts, preconditions and verification all use the actual new adapter.
    latestAdapter=actual;return {...actual,applyPayload:payloadFactory(ctx).applyPayload};
  };
  const run=(action,extra={})=>executeKrm({...f.opts,action,...extra});
  assert.equal((await run('apply')).result,'APPLIED_AWAITING_ACCEPTANCE');
  assert.ok(readPhases.some(r=>r.preflight && !r.lease && !r.pending && r.drift==='CLOSED'));
  assert.ok(readPhases.some(r=>r.journal==='PREPARING' && r.lease && !r.pending && r.drift==='CLOSED'));
  assert.deepEqual(f.calls.sql,[1,1,1]);assert.equal(f.calls.stop,1);assert.equal(f.calls.start,1);
  assert.equal(f.calls.native,0,'parent mock Native implementation must never run');
  assert.equal(f.calls.assets,1);assert.equal(f.calls.web,1);
  const nativeReceipt=read(at(txRoot,'authority/native.json'));
  assert.equal(nativeReceipt.bundle_sha256,f.opts.bundleSha256);
  assert.ok(f.runtime.dashboard_pid>nativeReceipt.actual.runtime_after.dashboard_pid);
  for(const [i,row] of f.bundle.native.entries()) {
    assert.equal(hash(at(f.root,row.path)),row.sha256.toUpperCase());
    assert.equal(hash(at(txRoot,'native-authority/preimages/'+i)),row.preimage_sha256.toUpperCase());
  }
  const accepted=f.acceptance();
  await assert.rejects(run('finalize',{...accepted,afterDurable:async point=>{
    if(point==='pending-closed')throw Error('TEST_AFTER_PENDING_CLEANUP');
  }}),/TEST_AFTER_PENDING_CLEANUP/);
  assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),true);
  await assert.rejects(run('resume',{afterDurable:async point=>{
    if(point!=='lease-released')return;
    assert.equal(fs.existsSync(at(f.root,KRM_LEASE)),false);
    assert.equal(fs.existsSync(at(f.root,KRM_PENDING)),false);
    const before=hash(at(f.root,STATE));
    assert.equal((await latestAdapter.snapshot()).pass,true);
    for(let i=0;i<3;i++)assert.equal((await latestAdapter.inspectSql(i)).state,'AFTER');
    assert.equal((await latestAdapter.verifyNative(nativeReceipt.actual)).verified,true);
    assert.equal(hash(at(f.root,STATE)),before,'post-release verification is read-only');
    throw Error('TEST_AFTER_LEASE_CLEANUP');
  }}),/TEST_AFTER_LEASE_CLEANUP/);
  assert.ok(readPhases.some(r=>!r.preflight && !r.pending && !r.lease && r.drift==='CLOSED'));
  const sharedState=hash(at(f.root,STATE)),callsBefore=structuredClone(f.calls),queriesBefore=readPhases.length;
  assert.equal((await run('resume')).result,'FINALIZED');
  assert.equal((await run('finalize')).result,'ALREADY_FINALIZED');
  assert.equal(hash(at(f.root,STATE)),sharedState);assert.deepEqual(f.calls,callsBefore);
  assert.equal(readPhases.length,queriesBefore,'released historical completion does not re-query authority');
  assert.deepEqual(read(at(f.root,STATE)).failed_attempt_history,['preserved-failure']);
  assert.equal(read(at(f.root,STATE)).first_promotion_phase,'HISTORICAL_KEEP');
  assert.equal(read(at(f.root,STATE)).deployment_lease,'RELEASED');
  assert.equal(read(at(txRoot,'journal.json')).status,'FINALIZED');
  assert.equal(lifecycle.filter(a=>a==='stop').length,1);assert.equal(lifecycle.filter(a=>a==='start').length,1);
});

test('PowerShell AST isolated KRM gate: positive, malformed, failure, mode/action and retired-mode rejection',t=>{
  const f=fixture(t),folder=f.injection.fixtureRoot;
  const source=fileURLToPath(new URL('../native-runtime-adapter.ps1',import.meta.url));
  const extractor=path.join(folder,'extract.ps1'),extracted=path.join(folder,'function.ps1');
  put(extractor,`param($Source,$Output)\n$errors=$null;$tokens=$null\n$ast=[System.Management.Automation.Language.Parser]::ParseFile($Source,[ref]$tokens,[ref]$errors)\nif($errors.Count){throw 'PARSE_FAILED'}\n$f=$ast.Find({param($a) $a -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -eq 'Assert-NativeLeaseOwned'},$true)\n[IO.File]::WriteAllText($Output,$f.Extent.Text,(New-Object Text.UTF8Encoding($false)))\n`);
  const ps=(file,args=[])=>spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',file,...args],
    {encoding:'utf8',windowsHide:true,timeout:20000,env:windowsPowerShellEnv()});
  const extractedResult=ps(extractor,[source,extracted]);assert.equal(extractedResult.status,0,extractedResult.stderr);
  const harness=path.join(folder,'harness.ps1'),runtime=path.join(folder,'runtime');
  const leasePath=path.join(runtime,'production-deployment-lease/lease.json');
  put(path.join(folder,'krm-release-executor.mjs'),`import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';\nconst dir=path.dirname(fileURLToPath(import.meta.url));fs.writeFileSync(path.join(dir,'args.json'),JSON.stringify(process.argv.slice(2)));const mode=fs.readFileSync(path.join(dir,'gate-mode'),'utf8');if(mode==='fail')process.exit(1);if(mode==='bad')console.log('bad json');else console.log(JSON.stringify({eligible:mode==='string'?'true':mode==='true'}));`);
  put(harness,`param($Action='stop',$Owner,$LeaseId='lease-test')\n$ErrorActionPreference='Stop'\n$ProductionRoot=$PSScriptRoot\nfunction Read-GovernanceJson($p){Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json}\n. (Join-Path $PSScriptRoot 'function.ps1')\nAssert-NativeLeaseOwned (Join-Path $PSScriptRoot 'runtime') $Owner $LeaseId\nWrite-Output 'PASS'\n`);
  const run=(action='stop',owner=KRM.owner)=>ps(harness,['-Action',action,'-Owner',owner]);
  const writeLease=l=>put(leasePath,JSON.stringify(l));writeLease(f.ctx.lease);
  for(const action of ['stop','start']) {
    put(path.join(folder,'gate-mode'),'true');const r=run(action);assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS/);
    const args=JSON.parse(fs.readFileSync(path.join(folder,'args.json')));
    assert.deepEqual(args,['--action','native-gate','--production-root',fs.realpathSync.native(folder),'--transaction','tx-test','--owner',KRM.owner,
      '--lease-id','lease-test','--native-action',action]);
  }
  for(const mode of ['false','string','bad','fail']) {put(path.join(folder,'gate-mode'),mode);assert.notEqual(run().status,0);}
  put(path.join(folder,'gate-mode'),'true');assert.notEqual(run('stop-remaining').status,0);assert.notEqual(run('stop','other').status,0);
  writeLease({...f.ctx.lease,status:'RELEASED'});assert.notEqual(run().status,0);
  // Cutover explicitly retires this bypass. Keep the positive KRM stop/start
  // cases above, and prove an otherwise valid old lease cannot skip admission.
  writeLease({...f.ctx.lease,promotion_mode:'FIRST_GITHUB_FIRST_PROMOTION'});
  put(path.join(runtime,'production-deployment-state.json'),JSON.stringify({production_drift:'OPEN',drift_reason:'FIRST_PROMOTION_PENDING_FINAL_RECEIPT'}));
  put(path.join(runtime,'first-github-first-promotion.pending.json'),JSON.stringify({owner_task_id:KRM.owner,lease_id:'lease-test'}));
  put(path.join(folder,'gate-mode'),'fail');const old=run();assert.notEqual(old.status,0);assert.match(old.stderr,/V2_LEGACY_ENTRY_NOT_DEPLOYABLE/);
});

function additiveFixture(t) {
  const f=fixture(t),saved=structuredClone(KRM.sql),bytes=Buffer.from('-- isolated schema adapter bytes, no DDL');
  t.after(()=>{KRM.sql=saved;});
  const spec={kind:'ADDITIVE_CREATE_TABLE',life_schema_unchanged:true,
    retention:{seconds:7200,maxRowsPerCharacter:5000},rollback:KRM.rollback.sql,
    table:'persistent_agent_combat_event',collation:'utf8mb4_bin',
    columns:[{name:'cursor',type:'bigint unsigned',nullable:'NO',default:null,extra:'auto_increment'},
      {name:'event_id',type:'varchar(96)',nullable:'NO',default:null,extra:'',charset:'ascii',collation:'ascii_bin'},
      {name:'facts',type:'longtext',nullable:'NO',default:null,extra:''}],
    primary:['cursor'],indexes:[{name:'event_id',non_unique:0,columns:['event_id']}],
    checks:[{name:'facts',clause:'json_valid(`facts`)'}]};
  KRM.sql.push({path:'sql-files/upgrades/upgrade_20260928_combat_observation.sql',git_blob_sha256:krmDigest(bytes),schema_contract:spec});
  put(path.join(f.ctx.bundleRoot,'sql/3'),bytes);
  f.ctx.bundle.sql.push({path:KRM.sql[3].path,source:'sql/3',sha256:krmDigest(bytes)});
  put(path.join(f.ctx.bundleRoot,'bundle.json'),JSON.stringify(f.ctx.bundle));
  f.ctx.bundleHash=krmDigest(fs.readFileSync(path.join(f.ctx.bundleRoot,'bundle.json')));f.ctx.lease.bundle_sha256=f.ctx.bundleHash;
  f.rows=[...structuredClone(base),...structuredClone(additions.flat())];
  const newRows=[{kind:'table',table:spec.table,engine:'InnoDB',table_type:'BASE TABLE',collation:spec.collation},
    ...spec.columns.map((r,i)=>({kind:'column',table:spec.table,...r,ordinal:i+1})),
    ...[{name:'PRIMARY',non_unique:0,columns:spec.primary},...spec.indexes].flatMap(x=>x.columns.map((column,i)=>
      ({kind:'index',table:spec.table,name:x.name,non_unique:x.non_unique,column,seq:i+1,sub_part:null,index_type:'BTREE'}))),
    ...spec.checks.map(x=>({kind:'check',table:spec.table,...x}))];
  const writes=[];f.injection.sql.apply=async input=>{assert.deepEqual(input,bytes);writes.push(input);f.rows=[...f.rows,...structuredClone(newRows)];};
  return {f,spec,newRows,writes};
}

test('fourth additive SQL exact bytes, full schema, durable pre/post receipt and no replay',async t=>{
  const {f,writes}=additiveFixture(t),a=await f.create();
  assert.equal((await a.inspectSql(3)).state,'BEFORE');
  const r=await a.applySql(3);assert.equal(r.state,'AFTER');assert.equal(r.before.state,'BEFORE');
  assert.equal(r.rollback,KRM.rollback.sql);assert.equal(r.automatic_destructive_sql,false);
  const receipt=JSON.parse(fs.readFileSync(path.join(f.ctx.txRoot,'authority/sql-3.json')));
  assert.equal(receipt.bundle_sha256,f.ctx.bundleHash);assert.equal(receipt.actual.evidence.sha256,KRM.sql[3].git_blob_sha256);
  assert.equal(receipt.actual.evidence.information_schema.some(x=>x.kind==='check'),true);
  await assert.rejects(a.applySql(3),/REAPPLY/);assert.equal(writes.length,1);
});

for(const fault of ['collation','charset','unique','check','auto_increment','extra-column'])
test('fourth SQL schema rejects '+fault,async t=>{
  const {f,newRows}=additiveFixture(t),rows=structuredClone(newRows),a=await f.create();
  if(fault==='collation')rows.find(x=>x.kind==='table').collation='utf8mb4_general_ci';
  if(fault==='charset')rows.find(x=>x.kind==='column'&&x.name==='event_id').charset='utf8mb4';
  if(fault==='unique')rows.find(x=>x.kind==='index'&&x.name==='event_id').non_unique=1;
  if(fault==='check')rows.find(x=>x.kind==='check').clause='1';
  if(fault==='auto_increment')rows.find(x=>x.kind==='column'&&x.name==='cursor').extra='';
  if(fault==='extra-column')rows.push({...rows.find(x=>x.kind==='column'),name:'unexpected',ordinal:4});
  f.rows=[...f.rows,...rows];assert.equal((await a.inspectSql(3)).state,'AMBIGUOUS');
  await assert.rejects(a.applySql(3),/AMBIGUOUS/);
});

test('unfixed fourth SQL contract is blocked, and Native cannot start before additive completion',async t=>{
  const {f,spec}=additiveFixture(t),a=await f.create();
  await assert.rejects(a.applyNative(),/NATIVE_SQL_NOT_READY/);assert.deepEqual(f.calls,[]);
  spec.retention.seconds=1;assert.throws(()=>krmSqlSchemas(),/(SCHEMA_CONTRACT|SCHEMA_RETAINED_ROLLBACK)_REQUIRED/);
  spec.retention.seconds=7200;spec.life_schema_unchanged=false;assert.throws(()=>krmSqlSchemas(),/(SCHEMA_CONTRACT|SCHEMA_RETAINED_ROLLBACK)_REQUIRED/);
});

test('additive schema resolves the migration charset default and unnamed CHECK without guessing a collation',async t=>{
  const {f,spec,newRows}=additiveFixture(t);
  spec.collation={character_set_default:'utf8mb4'};
  spec.columns[2].charset='utf8mb4';spec.columns[2].collation=spec.collation;
  spec.checks=[{name:null,clause:'JSON_VALID(`facts`) AND OCTET_LENGTH(`facts`) <= 4096'}];
  newRows.find(x=>x.kind==='column'&&x.name==='facts').charset='utf8mb4';
  newRows.find(x=>x.kind==='column'&&x.name==='facts').collation='utf8mb4_bin';
  newRows.find(x=>x.kind==='check').clause='json_valid(`facts`) and octet_length(`facts`) <= 4096';
  f.rows.push({kind:'charset',charset:'utf8mb4',default_collation:'utf8mb4_bin'});
  const a=await f.create();assert.equal((await a.inspectSql(3)).state,'BEFORE');
  await a.applySql(3);assert.equal((await a.inspectSql(3)).state,'AFTER');
  f.rows.find(x=>x.kind==='charset').default_collation='utf8mb4_general_ci';
  assert.equal((await a.inspectSql(3)).state,'AMBIGUOUS');
  f.rows.find(x=>x.kind==='charset').default_collation='utf8mb4_bin';
  f.rows.find(x=>x.kind==='check').clause='json_valid(`facts`)';
  assert.equal((await a.inspectSql(3)).state,'AMBIGUOUS');
});

test('missing or duplicate charset-default evidence blocks additive apply before any mutation',async t=>{
  const {f,spec,writes}=additiveFixture(t);spec.collation={character_set_default:'utf8mb4'};
  const a=await f.create();await assert.rejects(a.applySql(3),/AMBIGUOUS/);
  f.rows.push(...Array.from({length:2},()=>({kind:'charset',charset:'utf8mb4',default_collation:'utf8mb4_bin'})));
  await assert.rejects(a.applySql(3),/AMBIGUOUS/);assert.equal(writes.length,0);
});

// The five-SQL repair is passed explicitly while the module default stays legacy.
function serviceIndexFixture(t) {
  const {f,newRows}=additiveFixture(t),contract=structuredClone(KRM),spec=krmServiceHistorySpec();
  contract.native.accepted_source_sha='bfd4c1a161617e0f55f099e354928cd945bfd74a';
  const file='sql-files/upgrades/2026-10-06-service-entry-history-index.sql';
  const got=spawnSync('git',['show',contract.native.accepted_source_sha+':'+file],{cwd:contract.native.source_root,windowsHide:true});
  assert.equal(got.status,0);const bytes=got.stdout;
  const row={path:file,git_blob_sha256:krmDigest(bytes),schema_contract:spec};contract.sql.push(row);
  f.ctx.contract=contract;KRM.sql=historicalSql.slice(0,3);
  put(path.join(f.ctx.bundleRoot,'sql/4'),bytes);
  f.ctx.bundle.sql.push({path:file,source:'sql/4',sha256:row.git_blob_sha256});
  put(path.join(f.ctx.bundleRoot,'bundle.json'),JSON.stringify(f.ctx.bundle));
  f.ctx.bundleHash=krmDigest(fs.readFileSync(path.join(f.ctx.bundleRoot,'bundle.json')));f.ctx.lease.bundle_sha256=f.ctx.bundleHash;
  const table=spec.table,indexRows=x=>x.columns.map((column,i)=>({kind:'index',table,name:x.name,non_unique:x.non_unique,column,seq:i+1,sub_part:null,index_type:'BTREE'}));
  f.rows=[...f.rows.filter(x=>x.table!==table),...newRows,{kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE',collation:spec.collation},
    ...spec.columns.map((c,i)=>({kind:'column',table,...c,ordinal:i+1})),
    ...[{name:'PRIMARY',non_unique:0,columns:spec.primary},...spec.indexes].flatMap(indexRows)];
  const added=indexRows(spec.added_index),writes=[];
  f.injection.sql.apply=async input=>{assert.deepEqual(input,bytes);writes.push(input);f.rows=[...f.rows,...structuredClone(added)];};
  return {f,contract,added,writes};
}
test('bound fifth index applies exact bytes once, keeps old schema and retains rollback evidence',async t=>{
  const {f,contract,writes}=serviceIndexFixture(t),a=await f.create();
  assert.equal(KRM.sql.length,3);assert.equal(krmSqlSchemas(contract).length,5);
  for(let i=0;i<4;i++)assert.equal((await a.inspectSql(i)).state,'AFTER');
  assert.equal((await a.inspectSql(4)).state,'BEFORE');
  await assert.rejects(a.applyNative(),/NATIVE_SQL_NOT_READY/);assert.deepEqual(f.calls,[]);
  const before=structuredClone(f.rows),r=await a.applySql(4);
  assert.equal(r.state,'AFTER');assert.deepEqual(f.rows.slice(0,before.length),before);
  assert.equal(r.additive_sql_retention.receipt_stage,'sql-4');
  const rollback=krmAdditiveSqlRetention(contract);
  assert.equal(rollback.schema_version,'krm-schema-retained-rollback-v2');assert.equal(rollback.migrations.length,2);
  assert.deepEqual(rollback.migrations[1],r.additive_sql_retention);
  assert.equal(rollback.migrations[1].automatic_drop,false);
  assert.deepEqual(krmAdditiveSqlRetention(contract,3),krmAdditiveSqlRetention({...contract,sql:contract.sql.slice(0,4)}));
  const receipt=JSON.parse(fs.readFileSync(path.join(f.ctx.txRoot,'authority/sql-4.json')));
  assert.deepEqual(receipt.actual.additive_sql_retention,r.additive_sql_retention);
  await assert.rejects(a.applySql(4),/REAPPLY/);assert.equal(writes.length,1);
  const reopened=await f.create();await assert.rejects(reopened.applySql(4),/REAPPLY/);assert.equal(writes.length,1);
});
for(const fault of ['wrong-order','unique','prefix','hash-index','partial','wrong-name','base-column','old-index','table-engine'])
test('fifth index rejects '+fault+' before mutation',async t=>{
  const {f,added,writes}=serviceIndexFixture(t);
  f.rows.push(...structuredClone(added));
  const target=f.rows.filter(x=>x.kind==='index'&&x.name==='ix_agent_command_service_history');
  if(fault==='wrong-order')target[0].column='action';
  if(fault==='unique')target[0].non_unique=0;
  if(fault==='prefix')target[0].sub_part=1;
  if(fault==='hash-index')target[0].index_type='HASH';
  if(fault==='partial')f.rows=f.rows.filter(x=>x!==target[0]);
  if(fault==='wrong-name')target.forEach(x=>x.name='wrong_index');
  if(fault==='base-column')f.rows.find(x=>x.table==='persistent_agent_command'&&x.kind==='column'&&x.name==='action').type='varchar(49)';
  if(fault==='old-index')f.rows=f.rows.filter(x=>x.name!=='ix_agent_command_pending');
  if(fault==='table-engine')f.rows.find(x=>x.table==='persistent_agent_command'&&x.kind==='table').engine='MyISAM';
  const a=await f.create();assert.equal((await a.inspectSql(4)).state,'AMBIGUOUS');
  await assert.rejects(a.applySql(4),/AMBIGUOUS/);assert.equal(writes.length,0);
});
for(const fault of ['source','sql-hash','table','shape','sixth','historical-default'])
test('fifth index rejects unbound '+fault,async t=>{
  const {f,contract,writes}=serviceIndexFixture(t);
  if(fault==='source')contract.native.accepted_source_sha='0'.repeat(40);
  if(fault==='sql-hash')contract.sql[4].git_blob_sha256='0'.repeat(64);
  if(fault==='table')contract.sql[4].schema_contract.table='other';
  if(fault==='shape')contract.sql[4].schema_contract.added_index.columns.reverse();
  if(fault==='sixth')contract.sql.push(contract.sql[4]);
  if(fault==='historical-default')delete f.ctx.contract;
  await assert.rejects(f.create(),/(INDEX_CONTRACT|FILESET|SCHEMA_RETAINED)/);assert.equal(writes.length,0);
});
test('fifth index uncertain SQL error does not retry or fallback',async t=>{
  const {f,writes}=serviceIndexFixture(t);let attempts=0;
  f.injection.sql.apply=async()=>{attempts++;throw Error('metadata lock or unsupported operation');};
  const a=await f.create();await assert.rejects(a.applySql(4),/UNCERTAIN/);
  await assert.rejects(a.applySql(4),/REAPPLY/);assert.equal(attempts,1);assert.equal(writes.length,0);
});

function webColumnFixture(t){
 const {f,contract,added}=serviceIndexFixture(t);f.rows.push(...added);
 contract.native.accepted_source_sha='244e22974690e55cdc531dd5cecb79b56abe8461';contract.rollover={native_mode:'ADOPT'};
 contract.web.accepted_source_sha='950a33d82db33016d8a7dfdcbd9f17223f67f589';
 const spec=webColumnSpec();contract.sql.push({path:WEB_COLUMN_PATH,source_authority:'WEB',source_sha:contract.web.accepted_source_sha,git_blob_sha256:WEB_COLUMN_HASH,schema_contract:spec});
 const table=spec.table;f.rows.push({kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE',collation:spec.collation},...spec.columns.map((c,i)=>({kind:'column',table,...c,ordinal:i+1})),{kind:'index',table,name:'PRIMARY',non_unique:0,column:'account_id',seq:1,sub_part:null,index_type:'BTREE'});
 const column={kind:'column',table,...spec.added_column,ordinal:24};
 put(path.join(f.ctx.bundleRoot,'sql/5'),WEB_COLUMN_SQL);f.ctx.bundle.sql.push({path:WEB_COLUMN_PATH,source:'sql/5',sha256:WEB_COLUMN_HASH});f.ctx.bundle.native_mode='ADOPT';
 put(path.join(f.ctx.bundleRoot,'bundle.json'),JSON.stringify(f.ctx.bundle));f.ctx.bundleHash=krmDigest(fs.readFileSync(path.join(f.ctx.bundleRoot,'bundle.json')));f.ctx.lease.bundle_sha256=f.ctx.bundleHash;
 const writes=[];f.injection.sql.apply=async bytes=>{assert.equal(bytes.toString(),WEB_COLUMN_SQL);writes.push(bytes);f.rows.push({...column});};
 return {f,contract,column,writes};
}
test('G106 exact Web SQL uses Web source; rejects arbitrary source, path, bytes and schema',t=>{
 const {contract}=webColumnFixture(t);assert.equal(sqlSourceRoot(contract.sql[5],contract,'native','web'),'web');assert.equal(sqlSourceRoot(contract.sql[0],contract,'native','web'),'native');
 for(const mutate of [x=>x.sql[5].source_sha='a'.repeat(40),x=>x.sql[5].source_authority='NATIVE',x=>x.sql[5].path='arbitrary.sql',x=>x.sql[5].git_blob_sha256='a'.repeat(64),x=>x.sql[5].schema_contract.added_column.default='0']){const c=structuredClone(contract);mutate(c);assert.throws(()=>webColumn(c),/WEB_COLUMN_CONTRACT/);}
 assert.equal(sqlStateAllowed(contract,5,'AFTER',5),true);assert.equal(sqlStateAllowed(contract,4,'BEFORE',5),false);assert.equal(sqlStateAllowed(contract,5,'AMBIGUOUS',5),false);
});
test('G106 exact additive column applies once, preserves prior schema, and retains on Web rollback',async t=>{
 const {f,writes}=webColumnFixture(t),a=await f.create(),before=structuredClone(f.rows);
 assert.equal((await a.inspectSql(5)).state,'BEFORE');const result=await a.applySql(5);assert.equal(result.state,'AFTER');assert.deepEqual(f.rows.slice(0,before.length),before);assert.equal(result.additive_sql_retention.automatic_drop,false);
 assert.equal((await a.applySql(5)).reused,true);assert.equal(writes.length,1);assert.deepEqual(f.calls,[]);await assert.rejects(a.applyNative(),/ADOPTED_NATIVE_MUTATION_FORBIDDEN/);
});
test('G106 existing exact schema reuses with zero SQL and wrong column shape refuses',async t=>{
 const {f,column,writes}=webColumnFixture(t);f.rows.push(column);const a=await f.create();assert.equal((await a.applySql(5)).reused,true);assert.equal(writes.length,0);
 column.default='0';assert.equal((await a.inspectSql(5)).state,'AMBIGUOUS');await assert.rejects(a.applySql(5),/AMBIGUOUS/);assert.equal(writes.length,0);
});
test('G106 DDL failure refuses retry; executor schedules SQL5 before assets/Web and adopts Native',async t=>{
 const {f,writes}=webColumnFixture(t);let attempts=0;f.injection.sql.apply=async()=>{attempts++;throw Error('lock timeout');};const a=await f.create();
 await assert.rejects(a.applySql(5),/UNCERTAIN/);await assert.rejects(a.applySql(5),/REAPPLY/);assert.equal(attempts,1);assert.equal(writes.length,0);assert.deepEqual(f.calls,[]);
 const bundle={...f.ctx.bundle,predecessor:{},sql_adoption_count:5,native_mode:'ADOPT',config_mode:'ADOPT'};
 const stages=stagesFor(bundle);assert.ok(stages.indexOf('sql-5')<stages.indexOf('assets'));assert.ok(stages.indexOf('sql-5')<stages.indexOf('web'));assert.equal(adoptsStage(bundle,'native'),true);assert.equal(adoptsStage(bundle,'sql-4'),true);assert.equal(adoptsStage(bundle,'sql-5'),false);
});

import {AUCTION_SQL_PATH,AUCTION_SQL_HASH,AUCTION_NATIVE_SHA,krmAuctionSchemaSpec,krmAuctionSchema} from '../krm-release-identity.mjs';
import {classify as classifyAuctionSchema} from '../krm-authority-adapter.mjs';
function auctionSqlFixture(){
 const c=structuredClone(KRM);c.sql=structuredClone(currentSql);c.native.accepted_source_sha=AUCTION_NATIVE_SHA;
 c.sql.push({path:'sql-files/upgrades/2026-10-06-service-entry-history-index.sql',git_blob_sha256:'ac6a748125246f70cd88ae985021a66c93d59b3da4e4fe0c9ae9364431fece31',schema_contract:krmServiceHistorySpec()});
 c.sql.push({path:WEB_COLUMN_PATH,source_authority:'WEB',source_sha:c.web.accepted_source_sha,git_blob_sha256:WEB_COLUMN_HASH,schema_contract:webColumnSpec()});
 const spec=krmAuctionSchemaSpec();c.sql.push({path:AUCTION_SQL_PATH,git_blob_sha256:AUCTION_SQL_HASH,schema_contract:spec});
 const collation='utf8mb4_general_ci',base=[{kind:'charset',charset:'utf8mb4',default_collation:collation},
  ...['persistent_agent_command','persistent_agent_live_inventory'].map(table=>({kind:'table',table,engine:'InnoDB',table_type:'BASE TABLE',collation}))];
 const rows=[...base,...spec.tables.flatMap(s=>[{kind:'table',table:s.table,engine:'InnoDB',table_type:'BASE TABLE',collation},
  ...s.columns.map((x,i)=>({kind:'column',table:s.table,...x,type:x.type.replace(/\bint\b/,'int(10)'),collation:x.charset?collation:null,ordinal:i+1})),
  ...[{name:'PRIMARY',non_unique:0,columns:s.primary},...s.indexes].flatMap(idx=>idx.columns.map((column,i)=>({kind:'index',table:s.table,name:idx.name,non_unique:idx.non_unique,column,seq:i+1,sub_part:null,index_type:'BTREE'})))])];
 return {c,spec,base,rows};
}
test('auction exact eight-table SQL retains six previous migrations and all financial data',()=>{
 const {c,spec}=auctionSqlFixture();assert.equal(spec.tables.length,8);assert.equal(spec.tables.reduce((n,t)=>n+t.columns.length,0),96);
 assert.equal(krmSqlSchemas(c).length,7);assert.deepEqual(krmSqlSchemas(c).slice(0,6),krmSqlSchemas({...c,sql:c.sql.slice(0,6)}));
 assert.equal(sqlSourceRoot(c.sql[5],c,'native','web'),'web');assert.equal(sqlSourceRoot(c.sql[6],c,'native','web'),'native');
 assert.equal(krmAdditiveSqlRetention(c).migrations.length,4);const retention=krmAdditiveSqlRetention(c,6);
 assert.deepEqual(retention.tables,spec.tables.map(t=>t.table));for(const k of ['automatic_drop','automatic_fact_deletion','automatic_receipt_deletion'])assert.equal(retention[k],false);
});
test('auction schema contracts reject wrong source, table, column, index and destructive rollback',()=>{
 const {c}=auctionSqlFixture();
 for(const mutate of [x=>x.native.accepted_source_sha='0'.repeat(40),x=>x.sql[6].git_blob_sha256='0'.repeat(64),x=>x.sql[6].path='other.sql',
  x=>x.sql[6].source_authority='WEB',x=>x.sql[6].source_sha=AUCTION_NATIVE_SHA,x=>x.sql[6].schema_contract.tables.pop(),
  x=>x.sql[6].schema_contract.tables[1].columns[9].type='int unsigned',x=>x.sql[6].schema_contract.tables[1].indexes[0].non_unique=1,
  x=>x.rollback.automatic_destructive_sql=true,x=>x.rollback.sql='DROP_TABLES']){
  const bad=structuredClone(c);mutate(bad);assert.throws(()=>krmSqlSchemas(bad),/KRM_AUCTION_SQL_CONTRACT_INVALID/);
 }
});
test('auction table readback distinguishes entirely absent, compatible and every partial table set',()=>{
 const {c,spec,base,rows}=auctionSqlFixture();
 assert.equal(classifyAuctionSchema(6,base,c).evidence.classification,'ABSENT');assert.equal(classifyAuctionSchema(6,base,c).state,'BEFORE');
 assert.equal(classifyAuctionSchema(6,rows,c).evidence.classification,'COMPATIBLE');assert.equal(classifyAuctionSchema(6,rows,c).state,'AFTER');
 for(const table of spec.tables){const r=classifyAuctionSchema(6,rows.filter(r=>r.table!==table.table),c);assert.equal(r.state,'AMBIGUOUS');assert.equal(r.evidence.classification,'PARTIAL');}
 assert.equal(sqlStateAllowed(c,6,'AFTER',6),true);assert.equal(sqlStateAllowed(c,6,'AMBIGUOUS',6),false);
});
test('auction mismatched monetary columns and every incomplete table fail closed',()=>{
 const {c,spec,rows}=auctionSqlFixture();
 for(const table of spec.tables){const r=classifyAuctionSchema(6,rows.filter(r=>!(r.kind==='column'&&r.table===table.table&&r.ordinal===1)),c);assert.equal(r.state,'AMBIGUOUS');assert.equal(r.evidence.classification,'MISMATCH');}
 for(const mutate of [r=>r.find(x=>x.kind==='column'&&x.name==='unit_price').type='int unsigned',
  r=>r.find(x=>x.kind==='column'&&x.name==='item_json').nullable='YES',r=>r.find(x=>x.kind==='table'&&x.table==='g8l_ledger').engine='MyISAM',
  r=>r.find(x=>x.kind==='index'&&x.name==='attachment_mail_kind').non_unique=1,
  r=>r.find(x=>x.kind==='index'&&x.name==='listing_create_command').sub_part=8,
  r=>r.find(x=>x.kind==='column'&&x.name==='sender_name').collation='utf8mb4_bin',r=>r.push({...r.find(x=>x.kind==='table'&&x.table==='g8l_mail')})]){
  const bad=structuredClone(rows);mutate(bad);assert.equal(classifyAuctionSchema(6,bad,c).evidence.classification,'MISMATCH');
 }
 assert.equal(classifyAuctionSchema(6,rows.filter(x=>x.kind!=='charset'),c).state,'AMBIGUOUS');
});

import {verifyKrmSqlSuperset} from '../krm-release-bundle.mjs';
test('auction sealing binds exact seventh migration and preserves every existing SQL receipt',()=>{
 const {c}=auctionSqlFixture(),sql=c.sql.map((r,i)=>({path:r.path,source:`sql/${i}.sql`,sha256:r.git_blob_sha256}));
 const old={sql:sql.slice(0,6)},next={sql,sql_adoption_count:6};assert.ok(verifyKrmSqlSuperset(next,old,c));
 assert.ok(verifyKrmSqlSuperset({...next,sql_adoption_count:7},{sql},c));
 for(const mutate of [x=>x.sql[0].sha256='0'.repeat(64),x=>x.sql[6].sha256='0'.repeat(64),
  x=>x.sql[6].source='sql/other.sql',x=>x.sql_adoption_count=5,x=>x.sql[6].path='other.sql']){
  const bad=structuredClone(next);mutate(bad);assert.throws(()=>verifyKrmSqlSuperset(bad,old,c),/KRM_SQL_SUPERSET_INVALID/);
 }
 assert.throws(()=>verifyKrmSqlSuperset({...next,sql_adoption_count:5},{sql:sql.slice(0,5)},c),/KRM_SQL_SUPERSET_INVALID/);
});

import {AUCTION_PINS,AUCTION_PROFILE,AUCTION_RUNTIME} from '../krm-auction-build.mjs';
import {auctionWebSchema,auctionWebSchemaSpec,AUCTION_WEB_SQL_PATH,AUCTION_WEB_SQL_HASH} from '../krm-auction-web-schema.mjs';
function auctionWebFixture(){
  const f=auctionSqlFixture(),c=f.c;c.native.accepted_source_sha=AUCTION_PINS.source;
  c.rollover={...c.rollover,native_mode:'APPLY',predecessor:{release:{native_sha:AUCTION_PINS.parent}}};
  c.native_build={schema_version:1,profile:AUCTION_PROFILE,source_sha:AUCTION_PINS.source,baseline_sha:AUCTION_PINS.parent,parent_sha:AUCTION_PINS.parent,
    release_ref:c.native.release_ref,config_paths:[...SCOPED_CONFIG],changed_runtime_paths:[...AUCTION_RUNTIME],changed_config_paths:[SCOPED_CONFIG[0]],
    evidence:{pins:AUCTION_PINS.pins,baseline:AUCTION_PINS.baseline,source_package:AUCTION_PINS.source_package}};
  const spec=auctionWebSchemaSpec();c.sql.push({path:AUCTION_WEB_SQL_PATH,git_blob_sha256:AUCTION_WEB_SQL_HASH,source_authority:'WEB',source_sha:c.web.accepted_source_sha,schema_contract:spec});
  const collation='utf8mb4_general_ci',rows=[...f.rows,...spec.tables.flatMap(s=>[{kind:'table',table:s.table,engine:'InnoDB',table_type:'BASE TABLE',collation},
    ...s.columns.map((x,i)=>({kind:'column',table:s.table,...x,collation:x.charset?collation:null,ordinal:i+1})),
    ...[{name:'PRIMARY',non_unique:0,columns:s.primary},...s.indexes].flatMap(idx=>idx.columns.map((column,i)=>({kind:'index',table:s.table,name:idx.name,non_unique:idx.non_unique,column,seq:i+1,sub_part:null,index_type:'BTREE'})))])];
  return {...f,spec,rows};
}
test('auction Web exact bookkeeping migration uses Web source and retained rollback',()=>{
  const {c,spec,rows}=auctionWebFixture();assert.equal(krmSqlSchemas(c).length,8);assert.equal(spec.tables.length,3);
  assert.equal(sqlSourceRoot(c.sql[7],c,'native','web'),'web');assert.equal(classifyAuctionSchema(7,rows,c).state,'AFTER');
  assert.equal(sqlStateAllowed(c,7,'AFTER',6),true);assert.equal(sqlStateAllowed(c,7,'AMBIGUOUS',6),false);
  const retention=krmAdditiveSqlRetention(c,7);assert.equal(retention.automatic_drop,false);assert.equal(retention.receipt_stage,'sql-7');
  const sql=c.sql.map((r,i)=>({path:r.path,source:`sql/${i}.sql`,sha256:r.git_blob_sha256}));
  assert.equal(verifyKrmSqlSuperset({sql,sql_adoption_count:6},{sql:sql.slice(0,6)},c),true);
  assert.equal(verifyKrmSqlSuperset({sql,sql_adoption_count:7},{sql:sql.slice(0,7)},c),true);
  assert.equal(verifyKrmSqlSuperset({sql,sql_adoption_count:8},{sql},c),true);
  const changed=structuredClone(sql);changed[0].sha256='0'.repeat(64);assert.throws(()=>verifyKrmSqlSuperset({sql:changed,sql_adoption_count:6},{sql:sql.slice(0,6)},c));
});
test('auction Web partial schema, forged authority and destructive rollback reject',()=>{
  const {c,spec,rows,base}=auctionWebFixture();assert.equal(classifyAuctionSchema(7,base,c).state,'BEFORE');
  for(const table of spec.tables)assert.equal(classifyAuctionSchema(7,rows.filter(r=>r.table!==table.table),c).state,'AMBIGUOUS');
  for(const mutate of [x=>x.sql[7].source_authority='NATIVE',x=>x.sql[7].source_sha='0'.repeat(40),x=>x.sql[7].git_blob_sha256='0'.repeat(64),
    x=>x.sql[7].schema_contract.tables.pop(),x=>x.native_build.source_sha='0'.repeat(40),x=>x.rollback.automatic_destructive_sql=true]){
    const bad=structuredClone(c);mutate(bad);assert.throws(()=>auctionWebSchema(bad));
  }
  const changed=structuredClone(rows);changed.find(r=>r.kind==='index'&&r.table==='web_auction_text_request'&&r.name==='PRIMARY').non_unique=1;
  assert.equal(classifyAuctionSchema(7,changed,c).state,'AMBIGUOUS');
});

import {webPath as auctionWebPath} from '../web-complete-manifest.mjs';
test('auction runtime record exact path is admitted without adjacent metadata paths',()=>{
  assert.equal(auctionWebPath('docs/project-control/world-tree-auction-v1-private-assets.json',{}),'docs/project-control/world-tree-auction-v1-private-assets.json');
  assert.throws(()=>auctionWebPath('docs/project-control/world-tree-auction-v2-private-assets.json',{}),/UNAUTHORIZED_WEB_PATH/);
});
