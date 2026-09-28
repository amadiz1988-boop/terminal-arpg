import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { KRM, krmDigest } from './krm-release-identity.mjs';
import { boundedPath, readJson } from './legacy-production-baseline.mjs';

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
const type = x => String(x).toLowerCase().replace(/\b(tinyint|smallint|mediumint|int|bigint)\(\d+\)/g,'$1');
const defaultValue = x => x === 'NULL' || x === null ? null : String(x);
function columnMatches(actual,expected) {
  return actual && actual.name===expected.name && type(actual.type)===expected.type &&
    actual.nullable===expected.nullable && defaultValue(actual.default)===expected.default && actual.extra===expected.extra;
}
function classify(index,rows) {
  const spec=schemas[index], reasons=[];
  const tableRows=t=>rows.filter(r=>r.kind==='table' && r.table===t);
  const engine=t=>{const a=tableRows(t);return a.length===1 && a[0].engine==='InnoDB' && a[0].table_type==='BASE TABLE';};
  if (!tables.slice(0,2).every(engine)) reasons.push('BASE_TABLE_ENGINE_OR_IDENTITY');
  const columns=rows.filter(r=>r.kind==='column' && r.table===spec.table).sort((a,b)=>Number(a.ordinal)-Number(b.ordinal));
  const indexes=rows.filter(r=>r.kind==='index' && r.table===spec.table).sort((a,b)=>Number(a.seq)-Number(b.seq));
  const absent=tableRows(spec.table).length===0 && columns.length===0 && indexes.length===0;
  const full=engine(spec.table) && columns.length===spec.columns.length && columns.every((c,i)=>
    Number(c.ordinal)===i+1 && columnMatches(c,spec.columns[i])) && indexes.length===spec.primary.length &&
    indexes.every((r,i)=>r.name==='PRIMARY' && Number(r.non_unique)===0 && Number(r.seq)===i+1 &&
      r.column===spec.primary[i] && r.sub_part===null && r.index_type==='BTREE');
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
  return {state,evidence:{path:KRM.sql[index].path,sha256:KRM.sql[index].git_blob_sha256,
    table:spec.table,reasons,information_schema:rows,measured_at:new Date().toISOString()}};
}

// Same narrow Program Files discovery as krm-release-precheck; never recursively
// discover clients or accept a caller-provided executable/connection target.
function narrowProgramFiles() {
  return fs.readdirSync('C:/Program Files').filter(x=>/^MariaDB [0-9]/.test(x)).sort().reverse()
    .map(x=>path.join('C:/Program Files',x,'bin/mariadb.exe')).find(fs.existsSync);
}
const tableList=tables.map(t=>`'${t}'`).join(',');
const schemaQuery = `SELECT JSON_OBJECT('kind','table','table',TABLE_NAME,'engine',ENGINE,'table_type',TABLE_TYPE)
 FROM information_schema.TABLES WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN (${tableList})
 UNION ALL SELECT JSON_OBJECT('kind','column','table',TABLE_NAME,'name',COLUMN_NAME,'type',COLUMN_TYPE,
 'nullable',IS_NULLABLE,'default',COLUMN_DEFAULT,'extra',EXTRA,'ordinal',ORDINAL_POSITION)
 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN (${tableList})
 UNION ALL SELECT JSON_OBJECT('kind','index','table',TABLE_NAME,'name',INDEX_NAME,'column',COLUMN_NAME,
 'non_unique',NON_UNIQUE,'seq',SEQ_IN_INDEX,'sub_part',SUB_PART,'index_type',INDEX_TYPE)
 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='ragnarok' AND TABLE_NAME IN (${tableList});`;
function sqlTransport(root) {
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
    // Never surface client stderr, command data, credentials or environment.
    need(!r.error && r.status===0,readOnly?'KRM_SQL_READ_FAILED':'KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED');
    return r.stdout;
  };
  return {read:async()=>{
    const out=run(Buffer.from(schemaQuery),true);
    try {return out.trim().split(/\r?\n/).filter(Boolean).map(row=>JSON.parse(row));}
    catch {throw Error('KRM_SQL_READBACK_INVALID');}
  },apply:async bytes=>{run(bytes,false);}};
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
  need(bundle?.native?.length===4 && new Set(bundle.native.map(r=>r.path)).size===4 &&
    bundle.native.every(r=>nativePaths.includes(r.path) && /^[a-f0-9]{64}$/i.test(r.preimage_sha256 || '')),
  'KRM_NATIVE_FILESET_INVALID');
  need(bundle.sql?.length===3 && bundle.sql.every((r,i)=>r.path===KRM.sql[i].path && equalHash(r.sha256,KRM.sql[i].git_blob_sha256)),
    'KRM_SQL_FILESET_INVALID');
  for(const row of [...bundle.native,...bundle.sql]) {
    need(equalHash(hash(boundedPath(bundleRoot,row.source)),row.sha256),'KRM_BUNDLE_BYTES_CHANGED');
  }
  if(ctx.bundleHash!==undefined) need(equalHash(hash(boundedPath(bundleRoot,'bundle.json')),ctx.bundleHash) &&
    equalHash(ctx.bundleHash,ctx.lease.bundle_sha256),'KRM_BUNDLE_SEAL_CHANGED');
  return {...ctx,root,txRoot,bundleRoot,bundle,lease:structuredClone(ctx.lease)};
}
function nativeHealthy(s,root) {
  need(s?.pass===true && s.openkore_runtime_count===0 && Number.isInteger(s.database_pid) && s.database_pid>0 &&
    Number.isInteger(s.dashboard_pid) && s.dashboard_pid>0,'KRM_NATIVE_HEALTH_INVALID');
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
  const {root,txRoot,bundleRoot,bundle,lease,transactionId}=ctx;
  // Lazy import keeps the parent executor/precheck/deployer graph acyclic at
  // module initialization. Production always uses the existing sole lifecycle.
  const runtime=injection?.runtime || (await import('./deploy-native-candidate.mjs')).runtimeAdapter(
    root,lease.owner_task_id,lease.lease_id,{logRoot:path.join(txRoot,'native-lifecycle-logs')});
  const sql=injection?.sql || sqlTransport(root);
  const readOwned=()=>{(ctx.assertReadOwned || ctx.assertOwned)();};
  const owned=()=>{
    ctx.assertOwned();realDirectory(txRoot);realDirectory(bundleRoot);
    need(inside(txRoot,bundleRoot),'KRM_TRANSACTION_PATH_INVALID');
  };
  const snapshot=async()=>{readOwned();const s=await runtime('snapshot');readOwned();return s;};
  const inspectSql=async index=>{
    need(Number.isInteger(index) && index>=0 && index<3,'KRM_SQL_INDEX_INVALID');
    readOwned();const rows=await sql.read();readOwned();
    need(Array.isArray(rows) && rows.every(r=>r && ['table','column','index'].includes(r.kind) && tables.includes(r.table)),
      'KRM_SQL_READBACK_INVALID');
    return classify(index,rows);
  };
  const attempted=new Set();
  const applySql=async index=>{
    need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    const before=await inspectSql(index);
    need(before.state==='BEFORE' && !attempted.has(index),'KRM_SQL_REAPPLY_OR_AMBIGUOUS_FORBIDDEN');
    for(let i=0;i<index;i++) need((await inspectSql(i)).state==='AFTER','KRM_SQL_PREDECESSOR_NOT_COMPLETE');
    const row=bundle.sql[index],bytes=fs.readFileSync(boundedPath(bundleRoot,row.source));
    need(equalHash(krmDigest(bytes),row.sha256),'KRM_SQL_BUNDLE_BYTES_CHANGED');
    owned();attempted.add(index);
    try {await sql.apply(bytes);} catch {throw Error('KRM_SQL_MUTATION_UNCERTAIN_RECOVER_REQUIRED');}
    owned();const after=await inspectSql(index);
    need(after.state==='AFTER','KRM_SQL_POSTCONDITIONS_FAILED_RECOVER_REQUIRED');
    return {...after,path:row.path,sha256:row.sha256};
  };
  const checkNativeBytes=key=>{
    for(const row of bundle.native) need(equalHash(hash(boundedPath(root,row.path)),row[key]),'KRM_NATIVE_'+key.toUpperCase()+'_CHANGED');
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
    need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    owned();const before=await snapshot();nativeHealthy(before,root);checkNativeBytes('preimage_sha256');
    const rollback=boundedPath(txRoot,'native-authority');
    // Exclusive durable staging directory also blocks a direct second attempt.
    // Parent owns the mutation intent and all interrupted-operation recovery.
    need(!fs.existsSync(rollback),'KRM_NATIVE_ATTEMPT_EXISTS_RECOVER_REQUIRED');
    fs.mkdirSync(rollback);fs.mkdirSync(path.join(rollback,'preimages'));fs.mkdirSync(path.join(rollback,'stage'));
    for(const [i,row] of bundle.native.entries()) {
      owned();
      const source=boundedPath(bundleRoot,row.source),target=boundedPath(root,row.path);
      const old=path.join(rollback,'preimages',String(i)),next=path.join(rollback,'stage',String(i));
      fs.copyFileSync(target,old,fs.constants.COPYFILE_EXCL);fs.copyFileSync(source,next,fs.constants.COPYFILE_EXCL);
      flushFile(old);flushFile(next);
      need(equalHash(hash(old),row.preimage_sha256) && equalHash(hash(next),row.sha256),'KRM_NATIVE_STAGE_CHANGED');
    }
    fs.writeFileSync(path.join(rollback,'preimages.json'),JSON.stringify({transaction_id:transactionId,artifacts:bundle.native.map((r,i)=>
      ({path:r.path,sha256:r.preimage_sha256,backup:`preimages/${i}`}))},null,2)+'\n',{flag:'wx'});
    // Recheck identities immediately before stop, after staging has completed.
    const latest=await snapshot();nativeHealthy(latest,root);dependenciesUnchanged(before,latest);
    need(names.every(n=>latest.pids[n]===before.pids[n] && latest.processes[n].started_at===before.processes[n].started_at),
      'KRM_NATIVE_PRESTOP_IDENTITY_CHANGED');
    checkNativeBytes('preimage_sha256');owned();await runtime('stop');
    const stopped=await snapshot();
    need(names.every(n=>stopped.counts?.[n]===0 && !stopped.pids?.[n] && !stopped.processes?.[n]),'KRM_NATIVE_NOT_STOPPED');
    dependenciesUnchanged(before,stopped);checkNativeBytes('preimage_sha256');
    for(const [i,row] of bundle.native.entries()) {
      owned();const target=boundedPath(root,row.path),staged=path.join(rollback,'stage',String(i));
      need(equalHash(hash(target),row.preimage_sha256) && equalHash(hash(staged),row.sha256),'KRM_NATIVE_PRECOPY_CHANGED');
      const temporary=target+'.krm-'+transactionId;
      need(!fs.existsSync(temporary),'KRM_NATIVE_TEMPORARY_EXISTS');
      fs.copyFileSync(staged,temporary,fs.constants.COPYFILE_EXCL);
      flushFile(temporary);
      need(equalHash(hash(temporary),row.sha256),'KRM_NATIVE_COPY_CHANGED');
      owned();fs.renameSync(temporary,target);
    }
    checkNativeBytes('sha256');owned();await runtime('start');
    let after;
    for(let attempt=0;attempt<30;attempt++) {
      after=await snapshot();dependenciesUnchanged(before,after);
      // Wrong process paths/counts are fatal; only incomplete startup is waited.
      if(names.some(n=>after.counts?.[n]>1)) throw Error('KRM_SECOND_RUNTIME_FORBIDDEN');
      for(const n of names) if(after.processes?.[n]) need(samePath(after.processes[n].executable_path,
        path.join(root,`.local/ro-stack/rathena/${n}-server.exe`)),'KRM_NATIVE_IDENTITY_INVALID');
      if(after.pass===true && after.procdump_receipt?.mapPid===after.pids?.map &&
        after.procdump_receipt?.procdumpAttachStatus==='ATTACHED' &&
        after.procdump_process_identity?.PROCESS_IDENTITY_MATCH==='YES' && after.procdump_account==='NT AUTHORITY\\SYSTEM') {
        nativeHealthy(after,root);break;
      }
      if(attempt<29) await new Promise(resolve=>setTimeout(resolve,1000));
    }
    nativeHealthy(after,root);
    need(names.every(n=>!names.some(old=>before.pids[old]===after.pids[n]) &&
      before.processes[n].started_at!==after.processes[n].started_at),'KRM_NATIVE_REPLACEMENT_IDENTITY_INVALID');
    checkNativeBytes('sha256');owned();
    const result={result:'COMPLETE',transaction_id:transactionId,lease_id:lease.lease_id,
      artifacts:bundle.native.map(({path,sha256,preimage_sha256})=>({path,sha256,preimage_sha256})),
      runtime_before:before,runtime_after:after,rollback:path.relative(root,rollback).split(path.sep).join('/')};
    publishNativeReceipt(result);return result;
  };
  const verifyNative=async receipt=>{
    need(ctx.preflightOnly!==true,'KRM_PREFLIGHT_READ_ONLY');
    readOwned();need(receipt?.result==='COMPLETE' && receipt.transaction_id===transactionId && receipt.lease_id===lease.lease_id &&
      receipt.artifacts?.length===4 && new Set(receipt.artifacts.map(r=>r.path)).size===4 && bundle.native.every(r=>
        receipt.artifacts.some(a=>a.path===r.path && equalHash(a.sha256,r.sha256) && equalHash(a.preimage_sha256,r.preimage_sha256))),
    'KRM_NATIVE_RECEIPT_UNBOUND');
    nativeHealthy(receipt.runtime_before,root);nativeHealthy(receipt.runtime_after,root);
    checkNativeBytes('sha256');const current=await snapshot();nativeHealthy(current,root);
    dependenciesUnchanged(receipt.runtime_before,receipt.runtime_after);
    // Web's later governed stage legitimately replaces Dashboard. Native and DB
    // identities remain pinned across assets/Web verification and reconciliation.
    need(current.database_pid===receipt.runtime_after.database_pid,'KRM_DEPENDENCY_IDENTITY_CHANGED');
    need(names.every(n=>current.pids[n]===receipt.runtime_after.pids[n] &&
      current.processes[n].started_at===receipt.runtime_after.processes[n].started_at &&
      !names.some(old=>receipt.runtime_before.pids[old]===current.pids[n])), 'KRM_NATIVE_RECEIPT_PROCESS_CHANGED');
    readOwned();return {result:'COMPLETE',verified:true,artifacts:receipt.artifacts,runtime:current};
  };
  return {snapshot,inspectSql,applySql,applyNative,verifyNative};
}

// Admission uses the same complete schema classifier as execution. This
// read-only entry exposes no mutation transport and accepts no SQL text.
export async function inspectKrmAppliedSql(root) {
  need(samePath(realDirectory(root),PRODUCTION),'CANONICAL_PRODUCTION_REQUIRED');
  const rows=await sqlTransport(root).read();
  return schemas.map((_,index)=>classify(index,rows));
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
