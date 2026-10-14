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

test('locked .partial: credential directory is still deleted first, CLEANUP_FAILED names the partial, FAILED.json written',()=>{
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'g109-backup-'));
  try {
    const output=path.join(fixture,'out');
    const log=path.join(fixture,'client.log');
    const command=`& ${quote(script)} -Tables @('char','inventory') -OutputDirectory ${quote(output)} -DryRun -MockMysqldumpPath ${quote(mock)}`;
    const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{encoding:'utf8',windowsHide:true,timeout:60000,
      env:{...process.env,RO_BACKUP_MOCK_PASSWORD:secret,RO_BACKUP_MOCK_LOG:log,RO_BACKUP_MOCK_MODE:'lock',RO_DB_PASSWORD:secret,MYSQL_PWD:secret}});
    assert.equal(p.error,undefined);
    assert.notEqual(p.status,0);
    const result=JSON.parse(p.stdout.trim());
    assert.equal(result.error,'CLEANUP_FAILED');
    assert.equal(result.cleanup.length,1,'only the locked partial failed');
    assert.ok(result.cleanup[0].endsWith('tables.sql.partial'));
    assert.match(p.stderr,/CLEANUP_FAILED path=.*tables\.sql\.partial/);
    assert.ok(!p.stdout.includes(secret) && !p.stderr.includes(secret));
    const names=files(fixture);
    assert.ok(!names.some((name)=>name.endsWith('.cnf')),'client.cnf removed despite locked partial');
    const runDir=path.join(output,fs.readdirSync(output)[0]);
    assert.ok(!fs.readdirSync(runDir).some((name)=>name.startsWith('db-backup-')),'credential directory removed');
    const marker=JSON.parse(fs.readFileSync(path.join(runDir,'FAILED.json'),'utf8'));
    assert.equal(marker.error,'CLEANUP_FAILED');
    assert.ok(!JSON.stringify(marker).includes(secret));
  } finally {
    // The undeletable partial is read-only; clear that before removing the fixture.
    for (const name of files(fixture)) fs.chmodSync(name,0o666);
    cleanup(fixture);
  }
});
test('plain failure writes FAILED.json without secrets',()=>{
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'g109-backup-'));
  try {
    const output=path.join(fixture,'out');
    const command=`& ${quote(script)} -Tables @('char') -OutputDirectory ${quote(output)} -DryRun -MockMysqldumpPath ${quote(mock)}`;
    const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{encoding:'utf8',windowsHide:true,timeout:30000,
      env:{...process.env,RO_BACKUP_MOCK_PASSWORD:secret,RO_BACKUP_MOCK_LOG:path.join(fixture,'c.log'),RO_BACKUP_MOCK_MODE:'truncated'}});
    assert.notEqual(p.status,0);
    const runDir=path.join(output,fs.readdirSync(output)[0]);
    const marker=JSON.parse(fs.readFileSync(path.join(runDir,'FAILED.json'),'utf8'));
    assert.equal(marker.error,'DUMP_INCOMPLETE');
    assert.deepEqual(marker.tables,['char']);
    assert.ok(!fs.existsSync(path.join(runDir,'tables.sql')));
  } finally { cleanup(fixture); }
});

// ---- restore-tables.ps1 scope allow-list (rejections happen before credentials or any client) ----
const restore = path.resolve(root, '../restore-tables.ps1');
const goodDump = [
  '-- MariaDB dump 12.3  Distrib 12.3.1-MariaDB, for Win64 (AMD64)',
  '/*M!999999\\- enable the sandbox mode */ ',
  '/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;',
  "/*!40103 SET TIME_ZONE='+00:00' */;",
  "/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;",
  '/*!40101 SET NAMES utf8mb4 */;',
  'DROP TABLE IF EXISTS `char`;',
  'CREATE TABLE `char` (',
  '  `id` int(11) NOT NULL,',
  "  `name` varchar(40) DEFAULT 'a;b\\'c' COMMENT 'x;y',",
  '  PRIMARY KEY (`id`)',
  ') ENGINE=MyISAM DEFAULT CHARSET=utf8mb4;',
  'LOCK TABLES `char` WRITE;',
  '/*!40000 ALTER TABLE `char` DISABLE KEYS */;',
  "INSERT INTO `char` VALUES (1,'Alice; \\\\! x',0x00FF10),(2,'it''s',NULL);",
  '/*!40000 ALTER TABLE `char` ENABLE KEYS */;',
  'UNLOCK TABLES;',
  '-- Dump completed on 2026-01-01  0:00:00',
  '',
].join('\n');
function runRestore(sql,{sha,tables=['char']}={}) {
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'g109-backup-'));
  try {
    const dump=path.join(fixture,'tables.sql');
    fs.writeFileSync(dump,sql);
    const digest=sha===undefined?createHash('sha256').update(fs.readFileSync(dump)).digest('hex'):sha;
    const shaArg=sha===null?'':`-ExpectedSha256 ${quote(digest)} `;
    const command=`& ${quote(restore)} -Tables @(${tables.map(quote).join(',')}) -DumpPath ${quote(dump)} ${shaArg}-MysqlPath ${quote(path.join(fixture,'absent-mysql.exe'))} -ConfirmWritersStopped -AllowTargetOverride -SecretFilePath ${quote(path.join(fixture,'secret.json'))}`;
    const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{encoding:'utf8',windowsHide:true,timeout:60000,
      env:{...process.env,RO_DB_PASSWORD:'synthetic-restore-secret'}});
    assert.equal(p.error,undefined);
    assert.ok(!p.stdout.includes('synthetic-restore-secret') && !p.stderr.includes('synthetic-restore-secret'));
    assert.ok(!files(fixture).some((name)=>name.endsWith('.cnf')||name.endsWith('tables.sql')&&name!==dump),'private copy and credentials removed');
    const out=JSON.parse(p.stdout.trim());
    if (out.status==='FAILED' && out.error!=='INVALID_INPUT') {
      const marker=JSON.parse(fs.readFileSync(path.join(fixture,'RESTORE_FAILED.json'),'utf8'));
      assert.equal(marker.error,out.error);
      assert.ok(!JSON.stringify(marker).includes('synthetic-restore-secret'));
    }
    return out;
  } finally { cleanup(fixture); }
}
test('restore: a genuine mysqldump shape passes scope (stops later at the absent client)',()=>{
  assert.equal(runRestore(goodDump).error,'CLIENT_UNAVAILABLE');
});
test('restore: ExpectedSha256 is mandatory',()=>{
  assert.equal(runRestore(goodDump,{sha:null}).error,'INVALID_INPUT');
});
const withLine = (line) => goodDump.replace('UNLOCK TABLES;', `${line}\nUNLOCK TABLES;`);
for (const [name,line] of [
  ['client shell escape \\!','\\! calc'],
  ['client source command','source other.sql'],
  ['client delimiter command','delimiter ;;'],
  ['GRANT',"GRANT ALL ON *.* TO 'x'@'%';"],
  ['REVOKE',"REVOKE ALL ON *.* FROM 'x'@'%';"],
  ['SET PASSWORD',"SET PASSWORD FOR 'root'@'%' = 'x';"],
  ['CREATE USER',"CREATE USER 'x'@'%';"],
  ['unlisted DROP TABLE','DROP TABLE IF EXISTS `inventory`;'],
  ['unlisted INSERT','INSERT INTO `inventory` VALUES (1);'],
  ['unlisted ALTER','ALTER TABLE `inventory` ADD x int;'],
  ['TRUNCATE','TRUNCATE TABLE `inventory`;'],
  ['unlisted DELETE','DELETE FROM `inventory`;'],
  ['listed-table DELETE','DELETE FROM `char`;'],
  ['UPDATE','UPDATE `char` SET name=1;'],
  ['REPLACE','REPLACE INTO `inventory` VALUES (1);'],
  ['LOCK unlisted','LOCK TABLES `inventory` WRITE;'],
  ['version comment DROP','/*!50000 DROP TABLE `inventory` */;'],
  ['version comment GRANT',"/*M!100100 GRANT ALL ON *.* TO 'x'@'%' */;"],
  ['version comment SET PASSWORD',"/*!40101 SET PASSWORD = 'x' */;"],
  ['version comment backslash command','/*!40101 \\! calc */;'],
  ['numeric sql_mode SET','SET sql_mode = 1048576;'],
  ['numeric sql_mode in version comment','/*!40101 SET sql_mode = 1048576 */;'],
  ['text sql_mode SET',"SET sql_mode = 'NO_BACKSLASH_ESCAPES';"],
  ['text SQL_MODE SET without save',"/*!40101 SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;"],
  ['SET character_set_client other',"/*!40101 SET character_set_client = gbk */;"],
  ['bare SET character_set_client','SET character_set_client = utf8mb4;'],
  ['SET collation_connection',"/*!40101 SET collation_connection = latin1_swedish_ci */;"],
  ['SET NAMES other',"/*!40101 SET NAMES gbk */;"],
  ['bare SET NAMES','SET NAMES utf8mb4;'],
  ['SET FOREIGN_KEY_CHECKS other value',"/*!40014 SET FOREIGN_KEY_CHECKS=1 */;"],
  ['SET NO_BACKSLASH_ESCAPES',"/*!40101 SET SQL_MODE='NO_BACKSLASH_ESCAPES' */;"],
  ['INSERT with trailing statement','INSERT INTO `char` VALUES (1); DROP TABLE `inventory`;'],
  ['INSERT with subselect','INSERT INTO `char` VALUES ((SELECT 1));'],
  ['comment line carrying a backslash command','-- x \\! calc'],
  ['CREATE DATABASE','CREATE DATABASE other;'],
  ['USE','USE mysql;'],
]) {
  test(`restore rejects ${name} before any client or credential use`,()=>{
    assert.equal(runRestore(withLine(line)).error,'DUMP_MISMATCH');
  });
}
test('restore rejects a backslash command at line start and statements hidden in a table body',()=>{
  assert.equal(runRestore('\\! calc\n'+goodDump).error,'DUMP_MISMATCH');
  assertRefused(runRestore(goodDump.replace('  PRIMARY KEY (`id`)','  `x` int); DROP TABLE `inventory`; (')));
  assert.equal(runRestore(goodDump.replace('  PRIMARY KEY (`id`)','\\! calc')).error,'DUMP_MISMATCH');
});
test('restore rejects control characters and a bare CR',()=>{
  assert.equal(runRestore(goodDump.replace('UNLOCK TABLES;','UNLOCK TABLES;\r-- x')).error,'DUMP_MISMATCH');
  assert.equal(runRestore(goodDump.replace('UNLOCK TABLES;','UNLOCK\u0000 TABLES;')).error,'DUMP_MISMATCH');
});
test('restore rejects a hash mismatch and a missing listed table',()=>{
  assert.equal(runRestore(goodDump,{sha:'0'.repeat(64)}).error,'DUMP_MISMATCH');
  assert.equal(runRestore(goodDump,{tables:['char','inventory']}).error,'DUMP_MISMATCH');
});
test('restore: MariaDB 12 multi-line INSERT, bare SET and COMMIT pass; statements hidden in the row list are rejected',()=>{
  const multi = goodDump.replace(/INSERT INTO `char` VALUES .*\n/, "SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;\nINSERT INTO `char` VALUES\n(1,'a',0x41),\n(2,NULL,NULL);\nCOMMIT;\nSET AUTOCOMMIT=@OLD_AUTOCOMMIT;\n");
  assert.equal(runRestore(multi).error,'CLIENT_UNAVAILABLE');
  assert.equal(runRestore(multi.replace('(2,NULL,NULL);','(2,NULL,NULL),\nDROP TABLE `inventory`;')).error,'DUMP_MISMATCH');
  assert.equal(runRestore(multi.replace('(1,\'a\',0x41),','(1,\'a\',0x41),\n\\! calc')).error,'DUMP_MISMATCH');
  assert.equal(runRestore(multi.replace('(2,NULL,NULL);','(2,NULL,NULL),')).error,'DUMP_MISMATCH');
  assert.equal(runRestore(multi.replace('COMMIT;','SET PASSWORD = \'x\';')).error,'DUMP_MISMATCH');
});

// Round 4: single-pass tokenizer allow-list (payloads from the round-3 review).
// Hostile or unsupported table-body/closing text is always refused; the code says which kind.
const assertRefused = (out) => assert.ok(['DUMP_MISMATCH','DUMP_UNSUPPORTED_SYNTAX'].includes(out.error),String(out.error));
const inBody = (line) => goodDump.replace('  PRIMARY KEY (`id`)', line);
const closing = (line) => goodDump.replace(') ENGINE=MyISAM DEFAULT CHARSET=utf8mb4;', line);
for (const [name,sql] of [
  ['quote inside backtick identifier (review payload)', inBody("  `a'` int) ENGINE=MyISAM; DROP TABLE ragnarok.victim; -- '`\n) ENGINE=MyISAM;\nCREATE TABLE `x` (")],
  ['quote payload inside body', inBody("  `a' int) ENGINE=MyISAM; DROP TABLE ragnarok.victim; -- '`")],
  ['double quote in identifier', inBody('  `a"b` int')],
  ['backslash in identifier', inBody('  `a\b` int')],
  ['semicolon in identifier', inBody('  `a;b` int')],
  ['doubled backtick in identifier', inBody('  `a``b` int')],
  ['inline comment in body', inBody('  `a` int -- x')],
  ['block comment in body', inBody('  `a` int /* x */')],
  ['unterminated string in body', inBody("  `a` varchar(3) DEFAULT 'x")],
  ['closing SELECT sleep', closing(') SELECT sleep(5);')],
  ['closing ENGINE then SELECT', closing(") ENGINE=MyISAM SELECT load_file('x');")],
  ['closing second statement', closing(') ENGINE=MyISAM; DROP TABLE `inventory`;')],
  ['closing without semicolon', closing(') ENGINE=MyISAM')],
  ['closing unknown option', closing(') ENGINE=MyISAM FOO=1;')],
  ['body SELECT', inBody('  `a` int SELECT 1')],
  ['unbalanced paren in body', inBody('  `a` int) , (`b` int')],
  ['INSERT function call', goodDump.replace('NULL);','sleep(5));')],
  ['INSERT subselect', goodDump.replace('NULL);','(select 1));')],
  ['INSERT column list', goodDump.replace('INSERT INTO `char` VALUES','INSERT INTO `char` (`id`) VALUES')],
  ['INSERT then comment', goodDump.replace('NULL);','NULL); -- x')],
  ['INSERT expression', goodDump.replace('(1,','(1+1,')],
  ['qualified table name', goodDump.replace('DROP TABLE IF EXISTS `char`;','DROP TABLE IF EXISTS ragnarok.`char`;')],
  ['table name with quote', goodDump.replace('LOCK TABLES `char` WRITE;',"LOCK TABLES `char'` WRITE;")],
  ['BOM at start', '﻿'+goodDump],
]) {
  test(`restore rejects ${name}`,()=>{
    assertRefused(runRestore(sql));
  });
}
test('restore accepts mysqldump closing options and _binary literals',()=>{
  const sql=closing(") ENGINE=MyISAM AUTO_INCREMENT=5 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci ROW_FORMAT=DYNAMIC PAGE_CHECKSUM=1 COMMENT='a;b';").replace('0x00FF10',"_binary 'ab'").replace('NULL);','-1.5e-05);');
  assert.equal(runRestore(sql).error,'CLIENT_UNAVAILABLE');
});
// Round 5: column grammar, engines, FK targets.
const body = (line) => goodDump.replace("  `name` varchar(40) DEFAULT 'a;b\\'c' COMMENT 'x;y',", line);
for (const engine of ['MEMORY','CSV','FEDERATED','BLACKHOLE','MRG_MyISAM','SEQUENCE','ARCHIVE','InnoDB; DROP']) {
  test(`restore rejects forbidden engine ${engine}`,()=>{
    assertRefused(runRestore(closing(`) ENGINE=${engine} DEFAULT CHARSET=utf8mb4;`)));
  });
}
for (const engine of ['InnoDB','MyISAM','Aria','innodb','ARIA']) {
  test(`restore accepts engine ${engine}`,()=>{
    assert.equal(runRestore(closing(`) ENGINE=${engine} DEFAULT CHARSET=utf8mb4;`)).error,'CLIENT_UNAVAILABLE');
  });
}
for (const [name,sql] of [
  ['CHECK constraint', inBody('  CONSTRAINT `c1` CHECK (`id` > 0),\n  PRIMARY KEY (`id`)')],
  ['inline CHECK', body('  `name` int CHECK (`name` > 0),')],
  ['GENERATED column', body('  `name` int GENERATED ALWAYS AS (`id` + 1) VIRTUAL,')],
  ['AS column', body('  `name` int AS (`id` + 1),')],
  ['PERSISTENT column', body('  `name` int AS (`id` + 1) PERSISTENT,')],
  ['STORED column', body('  `name` int AS (`id` + 1) STORED,')],
  ['functional index', inBody('  KEY `k` ((`id` + 1))')],
  ['function in index', inBody('  KEY `k` (lower(`name`))')],
  ['DEFAULT function', body('  `name` varchar(40) DEFAULT uuid(),')],
  ['DEFAULT expression', body('  `name` int DEFAULT (1+1),')],
  ['DEFAULT sleep', body('  `name` int DEFAULT sleep(5),')],
  ['unknown column type', body('  `name` geometry,')],
  ['unknown trailing attribute', body('  `name` int INVISIBLE,')],
  ['FK to unlisted table', inBody('  CONSTRAINT `f` FOREIGN KEY (`id`) REFERENCES `inventory` (`id`)')],
  ['FK to db-qualified table', inBody('  CONSTRAINT `f` FOREIGN KEY (`id`) REFERENCES `ragnarok`.`char` (`id`)')],
  ['FULLTEXT key', inBody('  FULLTEXT KEY `k` (`name`)')],
  ['table body line without indentation', inBody('PRIMARY KEY (`id`)')],
]) {
  test(`restore rejects ${name}`,()=>{
    assertRefused(runRestore(sql));
  });
}
test('restore accepts real mariadb-dump column, key and foreign-key forms',()=>{
  const sql = goodDump.replace("  `name` varchar(40) DEFAULT 'a;b\\'c' COMMENT 'x;y',", [
    "  `n` varchar(10) CHARACTER SET latin1 COLLATE latin1_swedish_ci DEFAULT NULL,",
    "  `k` int(10) unsigned NOT NULL DEFAULT 0,",
    "  `m` decimal(10,2) DEFAULT 1.50,",
    "  `e` enum('a','b') DEFAULT 'a',",
    "  `t` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),",
    "  `u` datetime(3) DEFAULT current_timestamp(3),",
    "  `a` int(11) NOT NULL AUTO_INCREMENT COMMENT 'x',",
  ].join('\n')).replace('  PRIMARY KEY (`id`)', [
    '  PRIMARY KEY (`id`),',
    '  UNIQUE KEY `uk` (`n`(3),`k`) USING BTREE,',
    '  KEY `kk` (`k`),',
    '  CONSTRAINT `fk1` FOREIGN KEY (`k`) REFERENCES `char` (`id`) ON DELETE CASCADE ON UPDATE SET NULL',
  ].join('\n'));
  assert.equal(runRestore(sql).error,'CLIENT_UNAVAILABLE');
});
// Genuine mariadb-dump forms outside the supported grammar get their own code so operators know why.
for (const [name,sql] of [
  ['FULLTEXT KEY', inBody('  PRIMARY KEY (`id`),\n  FULLTEXT KEY `k` (`name`)')],
  ['JSON column CHECK', body("  `name` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`name`)),")],
  ['JSON type', body('  `name` json DEFAULT NULL,')],
  ['unsupported engine option', closing(') ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 WITH SYSTEM VERSIONING;')],
]) {
  test(`restore reports DUMP_UNSUPPORTED_SYNTAX for ${name}`,()=>{
    const out=runRestore(sql);
    assert.equal(out.error,'DUMP_UNSUPPORTED_SYNTAX');assert.equal(out.status,'FAILED');
  });
}
test('restore keeps DUMP_MISMATCH for scope violations next to unsupported syntax',()=>{
  assert.equal(runRestore(withLine('DROP TABLE IF EXISTS `inventory`;')).error,'DUMP_MISMATCH');
  assert.equal(runRestore(inBody("  `a'` int) ENGINE=MyISAM; DROP TABLE x; -- '`")).error,'DUMP_MISMATCH');
});
test('restore failure writes RESTORE_FAILED.json without secrets',()=>{
  assert.equal(runRestore(goodDump,{sha:'0'.repeat(64)}).error,'DUMP_MISMATCH');
});

// ---- inspect-tables.ps1 (read-only inspection; mock client answers from the SQL text) ----
const inspect = path.resolve(root, '../inspect-tables.ps1');
const inspectMock = path.join(root, 'mock-mysql-inspect.mjs');
const allowedInspectSql = [
  /^SET SESSION TRANSACTION READ ONLY;$/, /^START TRANSACTION READ ONLY;$/, /^COMMIT;$/,
  /^SELECT 'T', table_name, IFNULL\(engine,''\), table_type FROM information_schema\.TABLES WHERE table_schema='mock_db' AND table_name IN \(('[A-Za-z0-9_]+',?)+\) ORDER BY table_name;$/,
  /^SELECT 'C', table_name, ordinal_position, column_name, column_type, is_nullable, column_default, column_key FROM information_schema\.COLUMNS WHERE table_schema='mock_db' AND table_name IN \(('[A-Za-z0-9_]+',?)+\) ORDER BY table_name, ordinal_position;$/,
  /^SELECT 'N', '[A-Za-z0-9_]+', COUNT\(\*\) FROM `mock_db`\.`[A-Za-z0-9_]+`;$/,
];
function runInspect({tables=['char','inventory'],mode='success',extra='',mockPath=inspectMock}={}) {
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'g109-backup-'));
  const log=path.join(fixture,'client.log');
  try {
    const command=`& ${quote(inspect)} -Tables @(${tables.map(quote).join(',')}) -MockClientPath ${quote(mockPath)} ${extra}`;
    const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command',command],{
      encoding:'utf8',windowsHide:true,timeout:30000,
      env:{...globalThis.process.env,RO_BACKUP_MOCK_PASSWORD:secret,RO_BACKUP_MOCK_LOG:log,RO_BACKUP_MOCK_MODE:mode,RO_DB_PASSWORD:secret,MYSQL_PWD:secret}});
    assert.equal(p.error,undefined);
    assert.ok(!p.stdout.includes(secret) && !p.stderr.includes(secret),'streams conceal password');
    const result=JSON.parse(p.stdout.trim());
    assert.equal(result.schema,'table-inspect-v1');
    const calls=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse):[];
    for (const call of calls) {
      assert.ok(call.args[0].startsWith('--defaults-file='),'option file first');
      assert.deepEqual(call.args.filter((a)=>a.startsWith('--defaults-file=')).length,1);
      assert.ok(!call.args.some((a)=>a.includes(secret)),'command line conceals password');
      assert.equal(call.credentialsAbsent,true);
      assert.equal(call.optionFileExists,true);
      for (const flag of ['--batch','--binary-mode','--skip-named-commands','--no-auto-rehash','--local-infile=0']) assert.ok(call.args.includes(flag),flag);
      assert.ok(!call.args.some((a)=>/^(-e|--execute)/.test(a)),'statements come from stdin only');
      assert.equal(call.args.at(-1),'mock_db');
      const lines=call.sql.split('\n').filter((l)=>l!=='');
      assert.equal(lines[0],'SET SESSION TRANSACTION READ ONLY;');
      assert.equal(lines[1],'START TRANSACTION READ ONLY;');
      assert.equal(lines.at(-1),'COMMIT;');
      for (const line of lines) assert.ok(allowedInspectSql.some((re)=>re.test(line)),`statement allowed: ${line}`);
    }
    for (const name of files(fixture)) assert.ok(!fs.readFileSync(name,'utf8').includes(secret));
    const leftovers=fs.readdirSync(os.tmpdir()).filter((n)=>n.startsWith('db-inspect-'));
    assert.deepEqual(leftovers,[],'credential directory removed');
    return {p,result,calls};
  } finally { cleanup(fixture); }
}
test('inspect: existing and missing tables, read-only statements only, no secrets',()=>{
  const {p,result,calls}=runInspect({tables:['char','missing_one','inventory']});
  assert.equal(p.status,0,p.stderr);
  assert.equal(result.status,'MOCK_SUCCESS');assert.equal(result.target,'127.0.0.1:1/mock_db');
  assert.deepEqual(result.tables.map((t)=>[t.name,t.exists]),[['char',true],['missing_one',false],['inventory',true]]);
  const char=result.tables[0];
  assert.equal(char.engine,'MyISAM');assert.equal(char.rowCount,28);
  assert.deepEqual(char.columns[0],{name:'id',type:'int(11)',nullable:false,default:'NULL',key:'PRI'});
  assert.equal(char.columns[1].nullable,true);
  assert.equal(char.kind,'BASE TABLE');assert.equal(char.privilegeError,false);
  assert.deepEqual(result.tables[1],{name:'missing_one',exists:false,kind:null,privilegeError:false,engine:null,columns:[],rowCount:null});
  assert.equal(calls.length,3,'metadata batch, count batch, one probe for the absent name');
  assert.ok(calls[2].sql.includes("'missing_one'")&&calls[2].sql.match(/COUNT\(\*\)/g).length===1);
  assert.equal(calls[1].sql.match(/COUNT\(\*\)/g).length,2,'batched COUNT only for visible base tables');
  assert.ok(!calls[1].sql.includes('missing_one'));
});
test('inspect: all tables missing skips the count batch',()=>{
  const {p,result,calls}=runInspect({tables:['missing_a']});
  assert.equal(p.status,0);assert.equal(result.tables[0].exists,false);assert.equal(calls.length,2,'metadata batch and one probe, no batched count');
});
for (const value of ['','char;DROP TABLE inventory','../char','char inventory','--all-databases','char-name','角色','char\n',"a'b",'a`b']) {
  test(`inspect rejects invalid table ${JSON.stringify(value)} before any client`,()=>{
    const {p,result,calls}=runInspect({tables:[value]});
    assert.notEqual(p.status,0);assert.equal(result.error,'INVALID_INPUT');assert.deepEqual(calls,[]);
  });
}
test('inspect: VIEW is reported as a view, not as missing, and is not counted',()=>{
  const {p,result,calls}=runInspect({tables:['view_a','char']});
  assert.equal(p.status,0,p.stderr);
  const [view,char]=result.tables;
  assert.deepEqual([view.exists,view.kind,view.privilegeError,view.engine,view.rowCount],[true,'VIEW',false,'',null]);
  assert.equal(view.columns.length,2);
  assert.deepEqual([char.exists,char.kind,char.rowCount],[true,'BASE TABLE',28]);
  assert.equal(calls.length,2);assert.ok(!calls[1].sql.includes('view_a'),'no COUNT on the view');
});
test('inspect: an invisible table is a privilege result (exists unknown), distinct from a missing one',()=>{
  const {p,result,calls}=runInspect({tables:['denied_a','missing_a','char']});
  assert.equal(p.status,0,p.stderr);
  assert.deepEqual(result.tables[0],{name:'denied_a',exists:null,kind:'UNKNOWN',privilegeError:true,engine:null,columns:[],rowCount:null});
  assert.deepEqual(result.tables[1],{name:'missing_a',exists:false,kind:null,privilegeError:false,engine:null,columns:[],rowCount:null});
  assert.equal(result.tables[2].rowCount,28);
  assert.equal(calls.length,4,'metadata, count, one probe per absent name');
});
test('inspect: COUNT denied on a visible table keeps its metadata and flags privilegeError',()=>{
  const {p,result,calls}=runInspect({tables:['char','countdenied_a']});
  assert.equal(p.status,0,p.stderr);
  const [ok,bad]=result.tables;
  assert.deepEqual([ok.exists,ok.kind,ok.privilegeError,ok.rowCount],[true,'BASE TABLE',false,28]);
  assert.deepEqual([bad.exists,bad.kind,bad.privilegeError,bad.engine,bad.rowCount],[true,'BASE TABLE',true,'MyISAM',null]);
  assert.equal(bad.columns.length,2);
  assert.equal(calls.length,4,'metadata, failed batch, then one COUNT per visible base table');
});
test('inspect rejects empty list, duplicates and secret-file without override',()=>{
  for (const [tables,extra] of [[[],''],[['char','char'],''],[['char'],'-SecretFilePath x.json'],[['char'],'-AllowTargetOverride']]) {
    const {p,result,calls}=runInspect({tables,extra});
    assert.notEqual(p.status,0);assert.equal(result.error,'INVALID_INPUT');assert.deepEqual(calls,[]);
  }
});
for (const [mode,error] of [['fail','INSPECT_FAILED'],['leak','SECRET_IN_OUTPUT'],['garbage','INSPECT_FAILED']]) {
  test(`inspect ${mode} reports ${error} without echoing client text`,()=>{
    const {p,result}=runInspect({mode});
    assert.notEqual(p.status,0);assert.equal(result.status,'FAILED');assert.equal(result.error,error);assert.deepEqual(result.tables,[]);
  });
}
test('inspect: hung client is killed and reported as INSPECT_TIMEOUT',()=>{
  const {p,result}=runInspect({mode:'hang',extra:'-TimeoutSeconds 3'});
  assert.notEqual(p.status,0);assert.equal(result.error,'INSPECT_TIMEOUT');
});
test('inspect: unavailable mock client fails before credential files',()=>{
  const {p,result,calls}=runInspect({mockPath:path.join(root,'absent.mjs')});
  assert.notEqual(p.status,0);assert.equal(result.error,'CLIENT_UNAVAILABLE');assert.deepEqual(calls,[]);
});
test('inspect: password echoed on client stderr is refused as SECRET_IN_OUTPUT',()=>{
  const {p,result}=runInspect({mode:'leak-stderr'});
  assert.notEqual(p.status,0);assert.equal(result.error,'SECRET_IN_OUTPUT');
});
