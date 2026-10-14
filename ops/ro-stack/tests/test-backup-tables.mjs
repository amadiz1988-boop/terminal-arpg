import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const root = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(root, '../backup-tables.ps1');
const mock = path.join(root, 'mock-mysqldump.mjs');
const quote = (value) => "'"+value.replaceAll("'", "''")+"'";
const secret = 'synthetic-only-"slash\\line\nquote\'\t#; END-109';
function files(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory,{withFileTypes:true}).flatMap((entry)=>{
    const name=path.join(directory,entry.name);
    return entry.isDirectory()?files(name):[name];
  });
}
function cleanup(fixture) {
  assert.equal(path.dirname(path.resolve(fixture)),path.resolve(os.tmpdir()));
  assert.ok(path.basename(fixture).startsWith('g109-backup-'));
  fs.rmSync(fixture,{recursive:true});
}

function run({tables=['char','inventory'],mode='success',plan=false,extra='',mockPath=mock,password=secret,dryRun=true}={}) {
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'g109-backup-'));
  const output=path.join(fixture,'output with spaces-備份');
  const log=path.join(fixture,'client.log');
  try {
    const command=`& ${quote(script)} -Tables @(${tables.map(quote).join(',')}) -OutputDirectory ${quote(output)} ${dryRun?'-DryRun ':''}`+
      (plan?'':`-MockMysqldumpPath ${quote(mockPath)} `)+extra;
    const process=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{
      encoding:'utf8',windowsHide:true,timeout:30000,
      env:{...globalThis.process.env,RO_BACKUP_MOCK_PASSWORD:password,RO_BACKUP_MOCK_LOG:log,RO_BACKUP_MOCK_MODE:mode,
        RO_DB_PASSWORD:password,MYSQL_PWD:password},
    });
    assert.equal(process.error,undefined,'wrapper completes without timeout');
    for (const stream of [process.stdout,process.stderr]) assert.ok(!stream.includes(password),'streams conceal password');
    const allFiles=files(fixture);
    for (const name of allFiles) {
      assert.ok(!name.includes(password),'filename conceals password');
      assert.ok(!fs.readFileSync(name,'utf8').includes(password),'logs and published artifacts conceal password');
      assert.ok(!name.endsWith('.cnf') && !name.endsWith('.partial'),'temporary files removed');
    }
    const result=JSON.parse(process.stdout.trim());
    assert.equal(result.schema,'table-backup-v2');
    const calls=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse):[];
    for (const call of calls) {
      assert.ok(!call.args.some((arg)=>arg.includes(password)),'command line conceals password');
      assert.ok(call.args[0].startsWith('--defaults-file='),'isolated option file is first argument');
      assert.equal(call.credentialsAbsent,true,'child does not inherit credential environment');
      assert.equal(call.quotedRoundTrip,true,'quoted password round trip');
      assert.ok(call.acl.rules.length>0,'credential file has ACL');
      assert.ok(call.acl.rules.every((rule)=>rule.sid===call.acl.sid && rule.type==='Allow'),'ACL allows only current SID');
      assert.ok(!fs.existsSync(call.optionFile),'credential file removed');
      assert.ok(call.args.includes('--lock-tables'),'MyISAM table lock enabled');
      assert.ok(call.args.includes('--skip-single-transaction'),'transaction mode disabled');
      assert.ok(!call.args.includes('--single-transaction') && !call.args.includes('--all-databases'),'no full DB dump');
      assert.deepEqual(call.args.slice(-(tables.length+1)),['mock_db',...tables],'one call, database then every listed table');
    }
    return {process,result,calls,allFiles};
  } finally {
    // Only this newly-created fixture is removed; never follow a computed external path.
    cleanup(fixture);
  }
}

test('mock selected tables, JSON and human summaries, bytes, SHA256, ACL and secret isolation',()=>{
  // Hash verification happens inside the fixture lifetime.
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'g109-backup-'));
  try {
    const output=path.join(fixture,'out');
    const log=path.join(fixture,'client.log');
    const command=`& ${quote(script)} -Tables @('char','inventory') -OutputDirectory ${quote(output)} -DryRun -MockMysqldumpPath ${quote(mock)}`;
    const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{encoding:'utf8',windowsHide:true,timeout:30000,
      env:{...process.env,RO_BACKUP_MOCK_PASSWORD:secret,RO_BACKUP_MOCK_LOG:log,RO_BACKUP_MOCK_MODE:'success',RO_DB_PASSWORD:secret,MYSQL_PWD:secret}});
    assert.equal(p.status,0,p.stderr);
    assert.ok(!p.stdout.includes(secret) && !p.stderr.includes(secret));
    const result=JSON.parse(p.stdout);
    assert.equal(result.status,'MOCK_SUCCESS');
    assert.equal(result.mode,'MOCK');
    assert.deepEqual(result.tables,['char','inventory']);
    assert.equal(result.target,'127.0.0.1:1/mock_db');
    assert.match(p.stderr,/TARGET 127\.0\.0\.1:1\/mock_db override=False/);
    const bytes=fs.readFileSync(result.dump.path);
    assert.equal(path.basename(result.dump.path),'tables.sql');
    assert.equal(result.dump.bytes,bytes.length);
    assert.equal(result.dump.sha256,createHash('sha256').update(bytes).digest('hex'));
    assert.match(p.stderr,new RegExp(`MOCK_SUCCESS tables=char,inventory .*bytes=${bytes.length} sha256=${result.dump.sha256}`));
    for (const name of files(fixture)) assert.ok(!fs.readFileSync(name,'utf8').includes(secret));
    assert.equal(files(fixture).filter((name)=>name.endsWith('.sql')).length,1,'single consistent dump file');
    assert.equal(files(fixture).filter((name)=>name.endsWith('.cnf') || name.endsWith('.partial')).length,0);
  } finally { cleanup(fixture); }
  const {process:p,calls}=run();
  assert.equal(p.status,0);
  assert.equal(calls.length,1,'one mysqldump invocation for all tables');
});

for (const value of ['', 'char;DROP TABLE inventory','../char','char inventory','--all-databases','char-name','角色','char\n','char$']) {
  test(`reject invalid table ${JSON.stringify(value)} before client/files`,()=>{
    const {process:p,result,calls,allFiles}=run({tables:[value]});
    assert.notEqual(p.status,0);assert.equal(result.error,'INVALID_INPUT');
    assert.deepEqual(calls,[]);assert.deepEqual(allFiles,[]);
  });
}
test('reject empty list and case-insensitive duplicates',()=>{
  for (const tables of [[],['char','CHAR']]) {
    const {process:p,result,calls}=run({tables});
    assert.notEqual(p.status,0);assert.equal(result.error,'INVALID_INPUT');assert.equal(calls.length,0);
  }
});
test('accept whitelist letters, numbers and underscores',()=>{
  const {process:p,result}=run({tables:['Table_109','123','_']});
  assert.equal(p.status,0);assert.deepEqual(result.tables,['Table_109','123','_']);
});
test('plan has no credentials, files or client and distinguishes unmeasured bytes/hash',()=>{
  const {process:p,result,calls,allFiles}=run({plan:true,mockPath:'missing.mjs'});
  assert.equal(p.status,0);assert.equal(result.status,'PLANNED');assert.equal(result.mode,'DRY_RUN');
  assert.deepEqual(result.tables,['char','inventory']);assert.ok(result.dump.bytes===null && result.dump.sha256===null);
  assert.equal(calls.length,0);assert.equal(allFiles.length,0);
});
for (const [mode,error] of [['fail','DUMP_FAILED'],['empty','DUMP_EMPTY'],['missing','DUMP_EMPTY'],['truncated','DUMP_INCOMPLETE'],['missing-table','DUMP_INCOMPLETE'],['leak','SECRET_IN_DUMP'],['leak-boundary','SECRET_IN_DUMP']]) {
  test(`${mode} fails safely and deletes incomplete output/credentials`,()=>{
    const {process:p,result,allFiles}=run({mode});
    assert.notEqual(p.status,0);assert.equal(result.status,'FAILED');assert.equal(result.error,error);
    assert.deepEqual(result.tables,[]);assert.equal(allFiles.filter((name)=>name.endsWith('.sql')).length,0);
  });
}
test('hung client is killed and reported as DUMP_TIMEOUT',()=>{
  const {process:p,result,allFiles}=run({mode:'hang',extra:'-TimeoutSeconds 3'});
  assert.notEqual(p.status,0);assert.equal(result.error,'DUMP_TIMEOUT');assert.equal(allFiles.filter((name)=>name.endsWith('.sql')).length,0);
});
test('secret file override needs explicit AllowTargetOverride',()=>{
  const {process:p,result,calls}=run({extra:'-SecretFilePath x.json'});
  assert.notEqual(p.status,0);assert.equal(result.error,'INVALID_INPUT');assert.equal(calls.length,0);
});
test('unavailable mock fails before reading credential file or writing output',()=>{
  const {process:p,result,allFiles}=run({mockPath:'missing.mjs'});
  assert.notEqual(p.status,0);assert.equal(result.error,'CLIENT_UNAVAILABLE');assert.equal(allFiles.length,0);
});
test('mock requires DryRun and is rejected before live credential access',()=>{
  const {process:p,result,allFiles}=run({dryRun:false});
  assert.notEqual(p.status,0);assert.equal(result.error,'INVALID_INPUT');assert.equal(allFiles.length,0);
});
test('secret-bearing output metadata is rejected without echo or files',()=>{
  const {process:p,result,allFiles}=run({password:'char'});
  assert.notEqual(p.status,0);assert.equal(result.error,'SECRET_IN_METADATA');assert.equal(allFiles.length,0);
});
