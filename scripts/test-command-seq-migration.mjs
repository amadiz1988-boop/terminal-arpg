#!/usr/bin/env node
// G8L-211 P-ASYNC-Q: migration 018 (persistent_agent_command.command_seq, persistent_agent_state.supply_config_revision /
// control_authority), the apply tool, and the one-call command accept, on a real isolated MariaDB. ONE self-contained run:
//   node --max-old-space-size=1024 scripts/test-command-seq-migration.mjs [--rows 232000] [--mariadb-bin <dir>] [--dry-run true]
// Order of the run: load -> (A) FIXTURE-ONLY DDL under accept load, shape, send order, accept contract, rollback, re-apply
// -> (B) the real apply tool: status, guards, rollback, QUEUED refusal, clear QUEUED, lock-wait refusal, apply.
// Safety (isolated instance 127.0.0.1:3308 only, no option to point it elsewhere):
//  - every run creates its own schema test_g211_cmdseq_r2_<pid> and a throwaway user; it REFUSES when either already exists
//    and never drops or replaces anything it did not create in this run;
//  - the schema carries an ownership marker table (_g211_run_owner) holding this run's random token; the only DROP DATABASE
//    runs in cleanup, only for a schema this run created, only when the marker still holds this run's token;
//  - there is no --schema / --stage / --port option and no separate teardown mode;
//  - character ids are 910000000+ (never a real character); account ids 920000000+;
//  - --dry-run true prints the plan (names, statements, id ranges) and contacts nothing.
// Root setup goes through the mariadb client (isolated instance, no password); the test connects as the throwaway user.
import assert from 'node:assert/strict';
import { commandWriteGrant, enqueueCommand, withRegisteredCommand } from './fixtures/command-gate-runtime.mjs';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, spawn } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import {RESOURCE_EXIT_CODE, ResourceShortageError, waitForFreeMemorySync} from './lib/resource-wait.mjs';
import { payloadHash as fixtureHash } from './lib/command-accept-fixture.mjs';
import { commandViewSql, parseCommandViewRows } from '../ops/ro-stack/command-result-push.mjs';
import { CHAT_ACTIONS, PUBLIC_CHAT_ACTION } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Memory guard (COMMON-RULES): below 6.4 GiB free, stop; the finally block still cleans up the schema this run owns.
const MIN_FREE = 6.4 * 2 ** 30;
const memGuard = (where) => { waitForFreeMemorySync(MIN_FREE, {label: 'before ' + where}); };
const refuse = (code) => { console.error('REFUSED_' + code); process.exit(2); };

// ---- arguments: strict, three options only ----
const OPTIONS = new Set(['rows', 'mariadb-bin', 'dry-run']);
const argv = process.argv.slice(2), opt = {};
for (let i = 0; i < argv.length; i += 2) {
  const name = /^--([a-z-]+)$/.exec(argv[i] ?? '')?.[1];
  if (!name || !OPTIONS.has(name) || argv[i + 1] === undefined) refuse('UNKNOWN_OPTION ' + String(argv[i]));
  opt[name] = argv[i + 1];
}
const total = Number(opt.rows ?? '232000');
if (!Number.isInteger(total) || total < 1000 || total > 600000) refuse('ROWS must be an integer from 1000 to 600000');
const dryRun = (opt['dry-run'] ?? 'false') === 'true';
const MARIADB_BIN = opt['mariadb-bin'] ?? 'C:\\Program Files\\MariaDB 12.3\\bin';

// ---- names and ids of THIS run ----
const port = 3308;
const schema = `test_g211_cmdseq_r2_${process.pid}`;
const testUser = `cs_r2_${process.pid}`;
const testPassword = 'cs-' + randomUUID();
const runToken = randomUUID();
const CID = 910000000;          // character ids of this run: CID + n; no real character is in this range
const ACCOUNT = 920000000;      // account ids of this run
const cid = (n) => CID + n;
const NO_STATE_CID = CID + 5000000; // a character with no persistent_agent_state row

const setupStatements = (password) => [
  `CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
  `CREATE TABLE \`${schema}\`._g211_run_owner (token CHAR(36) NOT NULL PRIMARY KEY) ENGINE=InnoDB`,
  `INSERT INTO \`${schema}\`._g211_run_owner VALUES ('${runToken}')`,
  `CREATE USER '${testUser}'@'127.0.0.1' IDENTIFIED BY '${password}'`,
  `GRANT ALL ON \`${schema}\`.* TO '${testUser}'@'127.0.0.1'`,
];
const cleanupStatements = [`DROP DATABASE \`${schema}\``, `DROP USER '${testUser}'@'127.0.0.1'`];

const read = (rel) => readFileSync(join(root, rel), 'utf8');
const MIGRATION = read('ops/ro-stack/sql/018-persistent-agent-command-seq.sql');
const ROLLBACK = read('ops/ro-stack/sql/rollback/018-persistent-agent-command-seq-rollback.sql');
const REFERENCE = read('ops/ro-stack/sql/reference/production-project-schema-20260929.sql');
const INDEX_017 = read('ops/ro-stack/sql/017-persistent-agent-command-queued-index.sql');

// The accept statement and the payload hash exactly as dashboard.mjs has them; the replay read is W2's admission SELECT.
const source = read('ops/ro-stack/dashboard.mjs').replaceAll('\r\n', '\n');
const slice = (start, end) => { const a = source.indexOf(start), b = source.indexOf(end, a + 1); if (a < 0 || b < 0) throw Error('SOURCE ' + start); return source.slice(a, b); };
const bindings = { commandWriteGrant, enqueueCommand, isKafraAction: () => false, isGachaAction: () => false, CHAT_ACTIONS, EMOTION_ACTIONS: new Set(), AUCTION_ACTIONS: {}, String, Number, Symbol, JSON, createHash };
assert.equal(bindings.commandWriteGrant, commandWriteGrant, 'migration fixture uses the real grant');
assert.equal(bindings.enqueueCommand, enqueueCommand, 'migration fixture uses the real writer');
const web = runInNewContext([
  slice('function escapeSql(', '\nasync function executeSql('),
  slice('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand('),
  '({ buildAgentCommandInsertSql })',
].join('\n'), bindings);
const rawBuild = web.buildAgentCommandInsertSql;
web.buildAgentCommandInsertSql = (...args) => withRegisteredCommand(args[2], () => rawBuild(...args));
assert.notEqual(web.buildAgentCommandInsertSql, rawBuild, 'migration fixture enters the registered command scope');
// G8L-211 W2/P-ASYNC-Q: a duplicate id (ROW_COUNT 0) pays one admission read (command-result-push readAdmission): the
// view row plus payload_hash and the owner's account id; the caller refuses a foreign character, account or hash.
const replaySql = (commandId) => commandViewSql({ ids: [commandId], admission: true });

if (dryRun) {
  console.log(JSON.stringify({ dry_run: true, schema, user: testUser, setup: setupStatements('***'), cleanup: cleanupStatements,
    refuse_if_exists: true, accept_sample: await web.buildAgentCommandInsertSql('00000000-0000-4000-8000-000000000000', cid(1), 'equip_item', '{}', fixtureHash('equip_item', cid(1), 7, '{}'), 7), replay_sql: replaySql('00000000-0000-4000-8000-000000000000'), rows: total, cid_min: cid(0), cid_max: Math.max(NO_STATE_CID, cid(1999)),
    cids: [cid(0), cid(1), cid(2), cid(3), cid(10), cid(1999), NO_STATE_CID] }));
  process.exit(0);
}

const { default: mysql } = await import('mysql2/promise');

// ---- admin (root) access; only used for this run's own names ----
function adminSql(sql) {
  // --no-defaults first: no my.ini / .my.cnf. Bounded: a DROP waiting on a metadata lock gives up (lock_wait_timeout) and
  // the client process is killed after 120 s (run2 migration review M1/M3).
  const r = spawnSync(join(MARIADB_BIN, 'mariadb.exe'), ['--no-defaults', '--protocol=TCP', '--host=127.0.0.1', `--port=${port}`, '--user=root', '--skip-ssl', '--batch', '--skip-column-names'],
    { input: 'SET SESSION lock_wait_timeout=30;\n' + sql, encoding: 'utf8', windowsHide: true, timeout: 120000, env: { ...process.env, MYSQL_PWD: '' } });
  if (r.status !== 0) throw new Error('ADMIN_SQL_FAILED: ' + (r.error?.message ?? r.stderr ?? '').trim().split(/\r?\n/)[0]);
  return (r.stdout ?? '').trim();
}
const owned = { schema: false, user: false };
const open = new Set();
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  for (const c of open) { try { c.destroy(); } catch { /* best effort */ } }
  if (owned.schema) {
    let token = null;
    try { token = adminSql(`SELECT token FROM \`${schema}\`._g211_run_owner;`); } catch { /* marker unreadable */ }
    if (token === runToken) {
      try { adminSql(cleanupStatements[0] + ';'); console.log('CLEANUP dropped schema ' + schema); }
      catch (e) { console.log('CLEANUP FAILED schema ' + schema + ': ' + e.message + ' (remove it by hand: ' + cleanupStatements[0] + ')'); }
    } else console.log('CLEANUP LEFT schema ' + schema + ' (ownership marker missing or not this run\'s); remove it by hand if it is yours');
  }
  // Attempted even when the schema drop failed (review L4).
  if (owned.user) {
    try { adminSql(cleanupStatements[1] + ';'); console.log('CLEANUP dropped user ' + testUser); }
    catch (e) { console.log('CLEANUP FAILED user ' + testUser + ': ' + e.message + ' (remove it by hand: ' + cleanupStatements[1] + ')'); }
  }
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => { try { cleanup(); } finally { process.exit(130); } });

const conn = async () => {
  const c = await mysql.createConnection({ host: '127.0.0.1', port, user: testUser, password: testPassword, database: schema,
    multipleStatements: true, connectTimeout: 10000, rowsAsArray: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true });
  open.add(c);
  // Bounded session: a metadata-lock wait gives up after 60 s and no statement runs longer than 900 s (review M1).
  await c.query('SET SESSION lock_wait_timeout=60, max_statement_time=900');
  return c;
};
const applyScript = join(root, 'ops/ro-stack/apply-command-seq.mjs');
const runApply = (extra, timeoutMs, env = {}) => new Promise((resolve) => {
  const t0 = process.hrtime.bigint();
  const child = spawn(process.execPath, ['--max-old-space-size=256', applyScript, '--host', '127.0.0.1', '--port', String(port), '--database', schema, '--user', testUser, '--mariadb-bin', MARIADB_BIN, ...extra],
    { windowsHide: true, env: { ...process.env, RO_DB_PASSWORD: testPassword, ...env } });
  let out = '', killed = false;
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => { killed = true; child.kill(); }, timeoutMs);
  child.on('close', (code) => { clearTimeout(timer); resolve({ code, killed, out, ms: Number(process.hrtime.bigint() - t0) / 1e6 }); });
});
let failures = 0;
const check = (ok, label, detail = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' :: ' + detail : ''));
  if (!ok) failures++;
};
const round = (x) => Math.round(x * 100) / 100;
const createOf = (table) => new RegExp('CREATE TABLE IF NOT EXISTS `' + table + '` \\([\\s\\S]*?\\) ENGINE=InnoDB[^;]*;').exec(REFERENCE)[0];
const columns = async (c, table) => (await c.query(`SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,IFNULL(COLUMN_DEFAULT,'<null>'),EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' ORDER BY ORDINAL_POSITION`))[0].map((r) => r.join(' '));
const indexes = async (c) => (await c.query("SELECT INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' GROUP BY 1,2 ORDER BY 1"))[0].map((r) => r.join(' '));

// One accept call, the way dashboard.mjs sends it: numeric mirror revision + hash, same-batch ROW_COUNT and insert seq.
async function accept(c, commandId, charId, action, payload, revision) {
  const hash = fixtureHash(action, charId, revision, payload);
  const statement = await web.buildAgentCommandInsertSql(commandId, charId, action, payload, hash, revision);
  const [results] = await c.query(statement);
  const sets = results.filter(Array.isArray);
  const pair = sets.length === 1 && sets[0].length === 1 && sets[0][0].length === 2 ? sets[0][0] : null;
  const scalar = pair ? String(pair[0]).trim() : null;
  // LAST_INSERT_ID may be stale for a duplicate and is 0 before migration 018; neither proves a fresh seq.
  const seq = scalar === '1' && Number.isSafeInteger(Number(pair[1])) && Number(pair[1]) > 0 ? Number(pair[1]) : null;
  return { statement, hash, parts: results.length, sets: sets.length, scalar, seq };
}
// The W2 admission read -> parsed row, or null when there is no row or it belongs to another character or account
// (readAdmission then answers 409 idempotency_conflict and hands the caller nothing).
async function replay(c, commandId, charId, accountId) {
  const [rows] = await c.query(replaySql(commandId));
  if (!rows.length) return null;
  const columns = rows[0].map((v) => (v === null ? '' : String(v)));
  const [hit] = parseCommandViewRows(columns.join('\t'));
  if (hit.row.charId !== Number(charId) || Number(columns[12]) !== Number(accountId) || columns[12] === '') return null;
  return { command_id: hit.row.commandId, char_id: String(hit.row.charId), action: hit.row.action,
    expected_revision: String(hit.row.expectedRevision), status: hit.row.status, command_seq: hit.row.seq, payload_hash: columns[11] };
}

async function setup() {
  const exists = adminSql(`SELECT (SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='${schema}'),(SELECT COUNT(*) FROM mysql.user WHERE User='${testUser}');`);
  if (exists !== '0\t0') { console.error(`REFUSED_EXISTING: schema or user of this name already exists (${exists}); nothing was touched`); process.exit(2); }
  const statements = setupStatements(testPassword);
  owned.schema = true; // CREATE DATABASE (no IF NOT EXISTS) after a negative check; cleanup still needs the marker below
  adminSql(statements.slice(0, 3).join(';\n') + ';');
  adminSql(statements[3] + ';');
  owned.user = true;
  adminSql(statements[4] + ';');
}

async function load() {
  const c = await conn();
  // Production shape: the structure reference, the live ix_agent_command_service_history, and 017.
  await c.query(createOf('persistent_agent_command'));
  await c.query(createOf('persistent_agent_state'));
  await c.query('ALTER TABLE persistent_agent_command ADD KEY ix_agent_command_service_history (char_id, action, command_status, accepted_at, requested_at)');
  await c.query(INDEX_017);
  for (let from = 1; from <= total; from += 20000) {
    memGuard('load batch ' + from);
    const to = Math.min(total, from + 19999);
    await c.query(`INSERT INTO persistent_agent_command
      (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,reason_code,resulting_revision,requested_at,accepted_at,confirmed_at,result_json)
      SELECT UUID(), ${CID} + (seq MOD 80), ELT(1 + (seq MOD 6), 'start_farm','stop_farm','equip_item','use_item','allocate_stat_point','world_map_teleport'),
        CONCAT('{"inventoryGeneration":', seq, ',"note":"', REPEAT('x', 120), '"}'), SHA2(seq, 256), seq MOD 5000,
        CASE WHEN seq MOD 100 < 94 THEN 'CONFIRMED' WHEN seq MOD 100 < 99 THEN 'REJECTED' ELSE 'FAILED' END,
        NULL, seq MOD 5000, TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11) SECOND,
        TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11 + 1) SECOND, TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11 + 2) SECOND,
        CONCAT('{"ok":true,"detail":"', REPEAT('r', 200), '"}')
      FROM seq_${from}_to_${to}`);
  }
  await c.query(`INSERT INTO persistent_agent_state (char_id,account_id,agent_enabled,control_owner,ownership_state,revision)
    SELECT ${CID} + seq, ${ACCOUNT} + seq, 1, 'SERVER_AGENT', 'SERVER_AGENT', seq MOD 900 FROM seq_0_to_1999`);
  await c.query('ANALYZE TABLE persistent_agent_command, persistent_agent_state');
  const [[[n]]] = await c.query('SELECT COUNT(*) FROM persistent_agent_command');
  const [[[mb]]] = await c.query(`SELECT ROUND((data_length+index_length)/1048576,1) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='persistent_agent_command'`);
  const [[[low]]] = await c.query(`SELECT (SELECT COUNT(*) FROM persistent_agent_command WHERE char_id<${CID}) + (SELECT COUNT(*) FROM persistent_agent_state WHERE char_id<${CID} OR account_id<${ACCOUNT})`);
  check(Number(low) === 0, `load: every character id is ${CID}+ and every account id ${ACCOUNT}+`);
  check(Number(n) === total, 'load: row count as requested', `rows=${n}`);
  console.log(JSON.stringify({ loaded_commands: Number(n), table_mb: Number(mb), state_rows: 2000, schema }));
  return c;
}

// FIXTURE-ONLY DDL: this runs the migration file directly with the connection's own session. It BYPASSES the apply tool and
// its QUEUED guard on purpose, only to measure how long accepts of one character block while the table is rebuilt.
// It says nothing about the apply tool's safety (that is part B).
async function ddlUnderAcceptLoad(c, label, sqlText) {
  const w = await conn();
  let stop = false, accepted = 0, maxMs = 0, err = null;
  const writer = (async () => {
    while (!stop) {
      const t0 = process.hrtime.bigint();
      try {
        const r = await accept(w, randomUUID(), cid(1), 'equip_item', '{"probe":1}', 1);
        if (r.scalar !== '1') { err = 'accept returned ' + r.scalar; break; }
        accepted++;
      } catch (e) { err = e.message; break; }
      maxMs = Math.max(maxMs, Number(process.hrtime.bigint() - t0) / 1e6);
    }
  })();
  await new Promise((r) => setTimeout(r, 200));
  const t0 = process.hrtime.bigint();
  memGuard(label + ' DDL');
  await c.query(sqlText);
  const ddlMs = Number(process.hrtime.bigint() - t0) / 1e6;
  await new Promise((r) => setTimeout(r, 200));
  stop = true;
  await writer;
  await w.end();
  open.delete(w);
  console.log(JSON.stringify({ label, kind: 'FIXTURE-ONLY DDL (bypasses the apply tool guard)', ddl_ms: Math.round(ddlMs), accepts_during_run: accepted, longest_accept_ms: round(maxMs), accept_error: err }));
  check(err === null && accepted > 0, `${label}: accepts keep working across the DDL (blocked, not failed)`, `accepts=${accepted} error=${err}`);
  check(maxMs <= ddlMs + 1000, `${label}: an accept waits at most for the DDL (LOCK=SHARED)`, `longest=${round(maxMs)} ddl=${Math.round(ddlMs)}`);
  return { ddlMs, maxMs, accepted };
}

async function verifyShape(c, label) {
  const cmd = await columns(c, 'persistent_agent_command'), st = await columns(c, 'persistent_agent_state'), ix = await indexes(c);
  const find = (list, name) => list.find((x) => x.startsWith(name + ' ')) ?? 'absent';
  check(/^command_seq bigint(\(\d+\))? unsigned NO <null> auto_increment$/.test(find(cmd, 'command_seq')), `${label}: command_seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT`, find(cmd, 'command_seq'));
  check(ix.includes('uk_agent_command_seq 0 command_seq'), `${label}: unique key uk_agent_command_seq`);
  check(ix.includes('ix_agent_command_queued_seq 1 command_status,command_seq'), `${label}: key ix_agent_command_queued_seq(command_status,command_seq)`);
  check(/^supply_config_revision bigint(\(\d+\))? unsigned NO 0 $/.test(find(st, 'supply_config_revision')), `${label}: supply_config_revision BIGINT UNSIGNED NOT NULL DEFAULT 0`, find(st, 'supply_config_revision'));
  check(/^control_authority varchar\(16\) NO '?PLAYER_DIRECTED'? $/.test(find(st, 'control_authority')), `${label}: control_authority VARCHAR(16) NOT NULL DEFAULT PLAYER_DIRECTED`, find(st, 'control_authority'));
  const [[[rows, distinct, nulls]]] = await c.query('SELECT COUNT(*), COUNT(DISTINCT command_seq), SUM(command_seq IS NULL) FROM persistent_agent_command');
  check(Number(rows) === Number(distinct) && Number(nulls) === 0, `${label}: every existing command got its own command_seq`, `rows=${rows} distinct=${distinct}`);
  const [[[defaults]]] = await c.query("SELECT COUNT(*) FROM persistent_agent_state WHERE supply_config_revision<>0 OR control_authority<>'PLAYER_DIRECTED'");
  check(Number(defaults) === 0, `${label}: existing state rows read 0 / PLAYER_DIRECTED`);
}

async function sendOrder(c) {
  // 100 accepts for one character, issued one after another like the Dashboard's write queue (and P-WRITEQ's same-key FIFO).
  const w = await conn();
  const target = cid(2);
  const ids = Array.from({ length: 100 }, () => randomUUID());
  let chain = Promise.resolve();
  const sent = ids.map((id, i) => (chain = chain.then(() => accept(w, id, target, i % 2 ? 'stop_farm' : 'start_farm', '{}', 4))));
  await Promise.all(sent);
  const [rows] = await c.query(`SELECT command_id FROM persistent_agent_command WHERE char_id=${target} AND command_id IN (${ids.map((x) => `'${x}'`).join(',')}) ORDER BY command_seq`);
  check(rows.map((r) => r[0]).join() === ids.join(), 'send order: one character\'s 100 commands sort by command_seq in the order they were sent');
  const [pick] = await c.query(`SELECT command_id FROM persistent_agent_command WHERE command_status='QUEUED' AND char_id=${target} ORDER BY command_seq LIMIT 32`);
  check(pick.map((r) => r[0]).join() === ids.slice(0, 32).join(), 'send order: the Native pickup (QUEUED ORDER BY command_seq LIMIT 32) returns the first 32 sent');
  const [explain] = await c.query("EXPLAIN SELECT command_id FROM persistent_agent_command WHERE command_status='QUEUED' AND action IN ('start_farm','stop_farm') ORDER BY command_seq LIMIT 32");
  check(explain[0][5] === 'ix_agent_command_queued_seq' || /ix_agent_command_queued_seq/.test(String(explain[0][4])), 'send order: the pickup uses ix_agent_command_queued_seq', JSON.stringify(explain[0]));
  await w.end();
  open.delete(w);
}

// The Dashboard builder opts into the paired output; the writer's default scalar callers are unchanged.
const isAccept = statement => /^INSERT IGNORE INTO persistent_agent_command \(command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at\) VALUES (\([\s\S]+\));\s*SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);\s*$/.test(statement);
// A duplicate id comes from ONE separate admission SELECT (W2 readAdmission), with seq, safe intent, hash and owner.
async function acceptContract(c) {
  const id = randomUUID(), charId = cid(3), accountId = ACCOUNT + 3, payload = '{"itemId":2301,"inventoryIndex":3,"inventoryGeneration":9}';
  const [[[revision]]] = await c.query(`SELECT revision FROM persistent_agent_state WHERE char_id=${charId}`);
  const rev = Number(revision);
  const first = await accept(c, id, charId, 'equip_item', payload, rev);
  check(isAccept(first.statement) && first.hash === fixtureHash('equip_item', charId, rev, payload), 'accept: exactly INSERT IGNORE + SELECT ROW_COUNT(), LAST_INSERT_ID() with the caller-computed hash');
  check(first.parts === 2 && first.sets === 1 && first.scalar === '1' && first.seq > 0, 'accept: one call, count + seq, fresh id = 1 and a positive seq', `parts=${first.parts} scalar=${first.scalar} seq=${first.seq}`);
  const row = await replay(c, id, charId, accountId);
  check(row?.command_id === id && row.expected_revision === String(rev) && row.status === 'QUEUED' && row.payload_hash === first.hash && row.command_seq === first.seq, 'accept: the authorized SELECT returns the stored revision, hash and same-batch seq');
  await c.query(`UPDATE persistent_agent_state SET revision=revision+7 WHERE char_id=${charId}`);
  const again = await accept(c, id, charId, 'equip_item', payload, rev + 7);
  check(again.scalar === '0' && again.seq === null, 'accept: a resend is ROW_COUNT 0 and never trusts the stale insert seq', `scalar=${again.scalar} seq=${again.seq}`);
  const stored = await replay(c, id, charId, accountId);
  check(stored?.expected_revision === String(rev) && stored.payload_hash === first.hash && stored.payload_hash === fixtureHash('equip_item', charId, Number(stored.expected_revision), payload),
    'accept: replay gives the ORIGINAL revision and hash; the Web recomputes the hash from the stored revision and it matches');
  const foreign = await accept(c, id, charId + 1, 'equip_item', payload, rev);
  check(foreign.scalar === '0', 'accept: another character reusing the id is ROW_COUNT 0 (primary key)', `scalar=${foreign.scalar}`);
  check(await replay(c, id, charId + 1, ACCOUNT + 4) === null, 'accept: that character cannot read the row (authorized SELECT empty)');
  check(await replay(c, id, charId, accountId + 1) === null, 'accept: another account cannot read the row (authorized SELECT empty)');
  const noState = await accept(c, randomUUID(), NO_STATE_CID, 'equip_item', payload, 0);
  check(noState.scalar === '1', 'accept: the INSERT itself needs no state row (the memory-mirror gate is upstream in the Web)', `scalar=${noState.scalar}`);
  const [[[noStateId]]] = await c.query(`SELECT command_id FROM persistent_agent_command WHERE char_id=${NO_STATE_CID}`);
  check(await replay(c, noStateId, NO_STATE_CID, ACCOUNT + 5000000) === null, 'accept: without a state row the authorized SELECT returns nothing');
  const quoted = randomUUID(), tricky = JSON.stringify({ text: "it's a \\ test 中文" });
  const q = await accept(c, quoted, charId, PUBLIC_CHAT_ACTION, tricky, rev + 7);
  const [[[storedPayload]]] = await c.query(`SELECT payload FROM persistent_agent_command WHERE command_id='${quoted}'`);
  check(q.scalar === '1' && storedPayload === tricky && (await replay(c, quoted, charId, accountId))?.payload_hash === q.hash, 'accept: quotes, backslash and CJK round-trip and keep their hash');
  const literal = randomUUID();
  const v = await accept(c, literal, charId, 'equip_item', payload, 3);
  const lrow = await replay(c, literal, charId, accountId);
  check(v.scalar === '1' && lrow?.expected_revision === '3' && lrow.payload_hash === fixtureHash('equip_item', charId, 3, payload), 'accept: a numeric revision is stored as sent');
}

// Part B: the real apply tool.
async function toolPart(c) {
  const bin = (extra) => extra;
  memGuard('tool status');
  const st = await runApply(bin(['--action', 'status']), 30000);
  check(st.code === 0 && /"complete":true/.test(st.out), 'tool status: complete shape reported (columns with type/null/default, AUTO_INCREMENT, both keys)', `exit=${st.code}`);
  memGuard('drop queued key DDL');
  await c.query('ALTER TABLE persistent_agent_command DROP KEY ix_agent_command_queued_seq');
  const broken = await runApply(['--action', 'status'], 30000);
  check(broken.code === 1 && /"ix_agent_command_queued_seq":false/.test(broken.out) && /"complete":false/.test(broken.out), 'tool status: a missing key is reported as not complete (exit 1)', `exit=${broken.code}`);
  memGuard('add queued key DDL');
  await c.query('ALTER TABLE persistent_agent_command ADD KEY ix_agent_command_queued_seq (command_status, command_seq)');
  const probe = cid(10);
  await c.query(`UPDATE persistent_agent_state SET control_authority='FREE_AGENT' WHERE char_id=${probe}`);
  memGuard('tool rollback (refused)');
  const keep = await runApply(['--action', 'rollback', '--execute', 'true'], 60000);
  const [[[stillThere]]] = await c.query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND COLUMN_NAME='control_authority'");
  check(keep.code === 2 && /REFUSED_STATE_COLUMNS_IN_USE/.test(keep.out) && Number(stillThere) === 1, 'tool guard: rollback refused while a state row holds FREE_AGENT; columns kept');
  await c.query(`UPDATE persistent_agent_state SET control_authority='PLAYER_DIRECTED', supply_config_revision=3 WHERE char_id=${probe}`);
  const keep2 = await runApply(['--action', 'rollback', '--execute', 'true'], 60000);
  check(keep2.code === 2 && /REFUSED_STATE_COLUMNS_IN_USE/.test(keep2.out), 'tool guard: rollback refused while supply_config_revision is non-zero');
  await c.query(`UPDATE persistent_agent_state SET supply_config_revision=0 WHERE char_id=${probe}`);
  memGuard('tool rollback');
  const rb = await runApply(['--action', 'rollback', '--execute', 'true'], 120000);
  check(rb.code === 0 && /"ok":true/.test(rb.out) && /"absent":true/.test(rb.out), 'tool: rollback through the script works once state columns are default (shape absent)', `exit=${rb.code}`);

  // 018 is absent again: put a few commands back to QUEUED. The tool must refuse to apply (even as a dry run), nothing changes.
  await c.query("UPDATE persistent_agent_command SET command_status='QUEUED', accepted_at=NULL, confirmed_at=NULL WHERE command_status='CONFIRMED' ORDER BY requested_at DESC LIMIT 3");
  const refusedDry = await runApply(['--action', 'apply'], 60000);
  memGuard('tool apply (refused)');
  const refusedQ = await runApply(['--action', 'apply', '--execute', 'true'], 60000);
  check(refusedDry.code === 2 && /REFUSED_QUEUED_ROWS/.test(refusedDry.out), 'tool guard: apply refused (also as a dry run) while commands are QUEUED', `exit=${refusedDry.code}`);
  check(refusedQ.code === 2 && /REFUSED_QUEUED_ROWS/.test(refusedQ.out) && /"command_seq":false/.test(refusedQ.out) && !(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')),
    'tool guard: apply --execute refused while commands are QUEUED, table unchanged', `exit=${refusedQ.code}`);
  await c.query("UPDATE persistent_agent_command SET command_status='CONFIRMED', accepted_at=requested_at, confirmed_at=requested_at WHERE command_status='QUEUED'");
  const dry = await runApply(['--action', 'apply'], 60000);
  check(dry.code === 0 && /DRY_RUN/.test(dry.out) && !(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')), 'tool: without --execute true it only prints the SQL (QUEUED cleared; table unchanged)', `exit=${dry.code}`);

  const holder = await conn();
  await holder.query('BEGIN');
  await holder.query('SELECT COUNT(*) FROM persistent_agent_command');
  await holder.query('SET SESSION lock_wait_timeout=86400');
  memGuard('tool lock apply');
  const res = await runApply(['--action', 'apply', '--execute', 'true'], 30000);
  console.log(JSON.stringify({ stage: 'lock', apply_exit: res.code, apply_ms: Math.round(res.ms), killed: res.killed }));
  check(!res.killed && res.ms < 15000, 'tool lock: apply gives up within ~5 s per statement while a transaction holds the table', `ms=${Math.round(res.ms)}`);
  check(res.code === 3 && /DDL_LOCK_WAIT_TIMEOUT/.test(res.out), 'tool lock: explicit DDL_LOCK_WAIT_TIMEOUT exit code 3', `exit=${res.code}`);
  check(!(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')), 'tool lock: command table stays as before');
  await holder.query('COMMIT');
  await holder.end();
  open.delete(holder);
  memGuard('tool apply');
  const ok = await runApply(['--action', 'apply', '--execute', 'true'], 120000);
  check(ok.code === 0 && /"ok":true/.test(ok.out) && /"complete":true/.test(ok.out), 'tool: apply succeeds once the transaction is released and no command is QUEUED', `exit=${ok.code} ms=${Math.round(ok.ms)}`);
  await verifyShape(c, 'tool-applied');
  const big = await runApply(['--action', 'status', '--lock-wait', '31'], 10000);
  check(big.code === 2 && /LOCK_WAIT_MUST_BE_1_TO_30/.test(big.out), 'tool: --lock-wait above 30 is refused');
  const nopw = await runApply(['--action', 'status'], 10000, { RO_DB_PASSWORD: '' });
  check(nopw.code === 2 && /NO_DB_PASSWORD/.test(nopw.out), 'tool: no RO_DB_PASSWORD -> refuse (no secrets file is read)');
  return { applyMs: ok.ms };
}

let exitCode = 1;
try {
  await setup();
  const c = await load();
  check(!(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')), 'before: command_seq absent (baseline)');
  // Part A: FIXTURE-ONLY DDL measurement + data-level contract.
  const run1 = await ddlUnderAcceptLoad(c, 'apply (fixture DDL)', MIGRATION);
  await verifyShape(c, 'after');
  await sendOrder(c);
  await acceptContract(c);
  const t0 = process.hrtime.bigint();
  memGuard('idempotent apply');
  await c.query(MIGRATION);
  const reMs = Number(process.hrtime.bigint() - t0) / 1e6;
  check(reMs < 2000, 'idempotent: a second apply is a no-op', `ms=${Math.round(reMs)}`);
  await verifyShape(c, 'second apply');
  const [[[before]]] = await c.query('SELECT COUNT(*) FROM persistent_agent_command');
  const r0 = process.hrtime.bigint();
  memGuard('rollback');
  await c.query(ROLLBACK);
  const rollbackMs = Number(process.hrtime.bigint() - r0) / 1e6;
  const [[[after]]] = await c.query('SELECT COUNT(*) FROM persistent_agent_command');
  check(!(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')) &&
    !(await columns(c, 'persistent_agent_state')).some((x) => /^(supply_config_revision|control_authority) /.test(x)) && before === after,
    'rollback: columns and keys gone, rows unchanged', `rows ${before} -> ${after}, ${Math.round(rollbackMs)} ms`);
  check(!(await indexes(c)).some((x) => /command_seq/.test(x)), 'rollback: no command_seq key left');
  await c.query(ROLLBACK);
  check(true, 'rollback idempotent');
  const run2 = await ddlUnderAcceptLoad(c, 're-apply (fixture DDL)', MIGRATION);
  await verifyShape(c, 're-applied');
  // Part B: the real tool.
  const tool = await toolPart(c);
  console.log(JSON.stringify({ rows: Number(before), fixture_apply_ms: Math.round(run1.ddlMs), longest_accept_ms: round(run1.maxMs), fixture_reapply_ms: Math.round(run2.ddlMs), rollback_ms: Math.round(rollbackMs), tool_apply_ms: Math.round(tool.applyMs) }));
  await c.end();
  open.delete(c);
  console.log(failures === 0 ? 'COMMAND_SEQ_MIGRATION = PASS' : `COMMAND_SEQ_MIGRATION = FAIL (${failures})`);
  exitCode = failures === 0 ? 0 : 1;
} catch (e) {
  console.error('COMMAND_SEQ_MIGRATION = ERROR ' + (e?.stack ?? e));
  if (e instanceof ResourceShortageError) exitCode = RESOURCE_EXIT_CODE;
} finally {
  try { cleanup(); } catch (e) { console.error('CLEANUP ERROR ' + e.message); }
}
process.exit(exitCode);
