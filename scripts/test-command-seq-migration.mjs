#!/usr/bin/env node
// G8L-211 P-ASYNC-Q: migration 018 (persistent_agent_command.command_seq, persistent_agent_state.supply_config_revision /
// control_authority) and the one-call command accept statement, on a real isolated MariaDB.
//   node scripts/test-command-seq-migration.mjs --stage all       load ~232k commands, apply under concurrent accepts
//        (time + longest stalled accept), columns/keys, send order = command_seq order for one character, the accept
//        statement (ROW_COUNT, payload hash = Web hash, resend, foreign id, missing state, quotes), idempotent re-apply,
//        rollback, re-apply
//   node scripts/test-command-seq-migration.mjs --stage lock      apply script fails fast while a transaction holds the table
//   node scripts/test-command-seq-migration.mjs --stage teardown  drop the throwaway user and schema
// Isolated MariaDB only (default 127.0.0.1:3308, schema test_g211_cmdseq). Production ports are refused. Root setup goes
// through the mariadb client (isolated instance, no password); the test connects as a throwaway schema-scoped user.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, spawn } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import mysql from 'mysql2/promise';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const stage = arg('stage', 'all');
const port = Number(arg('port', '3308'));
const schema = arg('schema', 'test_g211_cmdseq');
const total = Number(arg('rows', '232000'));
if ([3306, 3307, 6901, 6122, 5122, 8788].includes(port) || !/^test_[a-z0-9_]+$/.test(schema)) {
  console.error('REFUSED: isolated port and test_* schema only');
  process.exit(2);
}
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const MIGRATION = read('ops/ro-stack/sql/018-persistent-agent-command-seq.sql');
const ROLLBACK = read('ops/ro-stack/sql/rollback/018-persistent-agent-command-seq-rollback.sql');
const REFERENCE = read('ops/ro-stack/sql/reference/production-project-schema-20260929.sql');
const INDEX_017 = read('ops/ro-stack/sql/017-persistent-agent-command-queued-index.sql');

// The accept statement exactly as dashboard.mjs builds it.
const source = read('ops/ro-stack/dashboard.mjs').replaceAll('\r\n', '\n');
const slice = (start, end) => { const a = source.indexOf(start), b = source.indexOf(end, a + 1); if (a < 0 || b < 0) throw Error('SOURCE ' + start); return source.slice(a, b); };
const web = runInNewContext([
  slice('function escapeSql(', '\nasync function executeSql('),
  slice('function buildAgentCommandInsertSql(', '\nasync function queueOwnershipCommand('),
  '({ buildAgentCommandAcceptSql, STATE_REVISION })',
].join('\n'), { isKafraAction: () => false, isGachaAction: () => false, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), AUCTION_ACTIONS: {}, String, Number, Symbol, JSON });
const webHash = (action, cid, revision, payload) => createHash('sha256').update(`${action}\0${cid}\0${revision}\0${payload}`).digest('hex');

const testUser = 'cs_' + schema.replace(/^test_(g211_)?/, '').slice(0, 24);
const testPassword = 'cmdseq-' + schema;
const conn = () => mysql.createConnection({ host: '127.0.0.1', port, user: testUser, password: testPassword, database: schema,
  multipleStatements: true, connectTimeout: 10000, rowsAsArray: true, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true });
function adminSql(sql) {
  const bin = arg('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
  const r = spawnSync(join(bin, 'mariadb.exe'), ['--protocol=TCP', '--host=127.0.0.1', `--port=${port}`, '--user=root', '--skip-ssl'],
    { input: sql, encoding: 'utf8', windowsHide: true, env: { ...process.env, MYSQL_PWD: '' } });
  if (r.status !== 0) throw new Error('ADMIN_SQL_FAILED: ' + (r.stderr ?? '').trim().split(/\r?\n/)[0]);
}
const applyScript = join(root, 'ops/ro-stack/apply-command-seq.mjs');
const runApply = (extra, timeoutMs, env = {}) => new Promise((resolve) => {
  const t0 = process.hrtime.bigint();
  const child = spawn(process.execPath, [applyScript, '--port', String(port), '--database', schema, '--user', testUser, ...extra],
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
const text = (rows) => rows.map((r) => r.map((v) => (v === null ? 'NULL' : String(v))).join('\t')).join('\n');
// mysql2 multi-statement result: the result set of the last statement, as the Web's queryText would print it.
const lastSet = (result) => text([...result].reverse().find(Array.isArray) ?? []);
const createOf = (table) => new RegExp('CREATE TABLE IF NOT EXISTS `' + table + '` \\([\\s\\S]*?\\) ENGINE=InnoDB[^;]*;').exec(REFERENCE)[0];
const columns = async (c, table) => (await c.query(`SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,IFNULL(COLUMN_DEFAULT,'<null>'),EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='${table}' ORDER BY ORDINAL_POSITION`))[0].map((r) => r.join(' '));
const indexes = async (c) => (await c.query("SELECT INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' GROUP BY 1,2 ORDER BY 1"))[0].map((r) => r.join(' '));

async function load() {
  adminSql(`DROP DATABASE IF EXISTS \`${schema}\`; CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; ` +
    `CREATE OR REPLACE USER '${testUser}'@'127.0.0.1' IDENTIFIED BY '${testPassword}'; GRANT ALL ON \`${schema}\`.* TO '${testUser}'@'127.0.0.1';`);
  const c = await conn();
  // Production shape: the structure reference, the live ix_agent_command_service_history, and 017.
  await c.query(createOf('persistent_agent_command'));
  await c.query(createOf('persistent_agent_state'));
  await c.query('ALTER TABLE persistent_agent_command ADD KEY ix_agent_command_service_history (char_id, action, command_status, accepted_at, requested_at)');
  await c.query(INDEX_017);
  for (let from = 1; from <= total; from += 20000) {
    const to = Math.min(total, from + 19999);
    await c.query(`INSERT INTO persistent_agent_command
      (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,reason_code,resulting_revision,requested_at,accepted_at,confirmed_at,result_json)
      SELECT UUID(), 150000 + (seq MOD 80), ELT(1 + (seq MOD 6), 'start_farm','stop_farm','equip_item','use_item','allocate_stat_point','world_map_teleport'),
        CONCAT('{"inventoryGeneration":', seq, ',"note":"', REPEAT('x', 120), '"}'), SHA2(seq, 256), seq MOD 5000,
        CASE WHEN seq MOD 100 < 94 THEN 'CONFIRMED' WHEN seq MOD 100 < 99 THEN 'REJECTED' ELSE 'FAILED' END,
        NULL, seq MOD 5000, TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11) SECOND,
        TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11 + 1) SECOND, TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11 + 2) SECOND,
        CONCAT('{"ok":true,"detail":"', REPEAT('r', 200), '"}')
      FROM seq_${from}_to_${to}`);
  }
  await c.query("UPDATE persistent_agent_command SET command_status='QUEUED', accepted_at=NULL, confirmed_at=NULL WHERE command_status='CONFIRMED' ORDER BY requested_at DESC LIMIT 3");
  await c.query(`INSERT INTO persistent_agent_state (char_id,account_id,agent_enabled,control_owner,ownership_state,revision)
    SELECT 150000 + seq, 2000000 + seq, 1, 'SERVER_AGENT', 'SERVER_AGENT', seq MOD 900 FROM seq_0_to_1999`);
  await c.query('ANALYZE TABLE persistent_agent_command, persistent_agent_state');
  const [[[n]]] = await c.query('SELECT COUNT(*) FROM persistent_agent_command');
  const [[[mb]]] = await c.query(`SELECT ROUND((data_length+index_length)/1048576,1) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='persistent_agent_command'`);
  console.log(JSON.stringify({ loaded_commands: Number(n), table_mb: Number(mb), state_rows: 2000 }));
  await c.end();
}

// One character's accepts, serialized like the Dashboard's write path, while the DDL runs.
async function applyUnderLoad(c, label) {
  const w = await conn();
  let stop = false, accepted = 0, maxMs = 0, err = null;
  const writer = (async () => {
    while (!stop) {
      const t0 = process.hrtime.bigint();
      try {
        const id = randomUUID();
        await w.query(web.buildAgentCommandAcceptSql(id, 150001, 'equip_item', '{"probe":1}', '', web.STATE_REVISION));
        accepted++;
      } catch (e) { err = e.message; break; }
      maxMs = Math.max(maxMs, Number(process.hrtime.bigint() - t0) / 1e6);
    }
  })();
  await new Promise((r) => setTimeout(r, 200));
  const t0 = process.hrtime.bigint();
  await c.query(MIGRATION);
  const ddlMs = Number(process.hrtime.bigint() - t0) / 1e6;
  await new Promise((r) => setTimeout(r, 200));
  stop = true;
  await writer;
  await w.end();
  console.log(JSON.stringify({ label, ddl_ms: Math.round(ddlMs), accepts_during_run: accepted, longest_accept_ms: round(maxMs), accept_error: err }));
  check(err === null && accepted > 0, `${label}: accepts keep working across the DDL (blocked, not failed)`, `accepts=${accepted} error=${err}`);
  check(maxMs <= ddlMs + 1000, `${label}: an accept waits at most for the DDL (LOCK=SHARED)`, `longest=${round(maxMs)} ddl=${Math.round(ddlMs)}`);
  return { ddlMs, maxMs, accepted };
}

async function verifyShape(c, label) {
  const cmd = await columns(c, 'persistent_agent_command'), st = await columns(c, 'persistent_agent_state'), ix = await indexes(c);
  check(cmd.some((x) => x === 'command_seq bigint(20) unsigned NO <null> auto_increment'), `${label}: command_seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT`, cmd.find((x) => x.startsWith('command_seq')) ?? 'absent');
  check(ix.includes('uk_agent_command_seq 0 command_seq'), `${label}: unique key uk_agent_command_seq`);
  check(ix.includes('ix_agent_command_queued_seq 1 command_status,command_seq'), `${label}: key ix_agent_command_queued_seq(command_status,command_seq)`);
  check(st.includes('supply_config_revision bigint(20) unsigned NO 0 '), `${label}: supply_config_revision BIGINT UNSIGNED NOT NULL DEFAULT 0`, st.find((x) => x.startsWith('supply')) ?? 'absent');
  check(st.includes("control_authority varchar(16) NO 'PLAYER_DIRECTED' "), `${label}: control_authority VARCHAR(16) DEFAULT PLAYER_DIRECTED`, st.find((x) => x.startsWith('control_a')) ?? 'absent');
  const [[[rows, distinct, nulls]]] = await c.query('SELECT COUNT(*), COUNT(DISTINCT command_seq), SUM(command_seq IS NULL) FROM persistent_agent_command');
  check(Number(rows) === Number(distinct) && Number(nulls) === 0, `${label}: every existing command got its own command_seq`, `rows=${rows} distinct=${distinct}`);
  const [[[defaults]]] = await c.query("SELECT COUNT(*) FROM persistent_agent_state WHERE supply_config_revision<>0 OR control_authority<>'PLAYER_DIRECTED'");
  check(Number(defaults) === 0, `${label}: existing state rows read 0 / PLAYER_DIRECTED`);
}

async function sendOrder(c) {
  // 100 accepts for one character, issued one after another like the Dashboard's write queue (and P-WRITEQ's same-key FIFO).
  const w = await conn();
  const ids = Array.from({ length: 100 }, () => randomUUID());
  let chain = Promise.resolve();
  const sent = ids.map((id, i) => (chain = chain.then(() => w.query(web.buildAgentCommandAcceptSql(id, 150002, i % 2 ? 'stop_farm' : 'start_farm', '{}', '', web.STATE_REVISION)))));
  await Promise.all(sent);
  const [rows] = await c.query(`SELECT command_id FROM persistent_agent_command WHERE char_id=150002 AND command_id IN (${ids.map((x) => `'${x}'`).join(',')}) ORDER BY command_seq`);
  check(rows.map((r) => r[0]).join() === ids.join(), 'send order: one character\'s 100 commands sort by command_seq in the order they were sent');
  const [pick] = await c.query("SELECT command_id FROM persistent_agent_command WHERE command_status='QUEUED' AND char_id=150002 ORDER BY command_seq LIMIT 32");
  check(pick.map((r) => r[0]).join() === ids.slice(0, 32).join(), 'send order: the Native pickup (QUEUED ORDER BY command_seq LIMIT 32) returns the first 32 sent');
  const [explain] = await c.query("EXPLAIN SELECT command_id FROM persistent_agent_command WHERE command_status='QUEUED' AND action IN ('start_farm','stop_farm') ORDER BY command_seq LIMIT 32");
  check(explain[0][5] === 'ix_agent_command_queued_seq' || /ix_agent_command_queued_seq/.test(String(explain[0][4])), 'send order: the pickup uses ix_agent_command_queued_seq', JSON.stringify(explain[0]));
  await w.end();
}

async function acceptStatement(c) {
  const id = randomUUID(), cid = 150003, payload = '{"itemId":2301,"inventoryIndex":3,"inventoryGeneration":9}';
  const [[[revision]]] = await c.query(`SELECT revision FROM persistent_agent_state WHERE char_id=${cid}`);
  const first = lastSet((await c.query(web.buildAgentCommandAcceptSql(id, cid, 'equip_item', payload, '', web.STATE_REVISION)))[0]).split('\t');
  check(first[0] === '1' && first[1] === id && first[4] === String(revision) && first[5] === 'QUEUED', 'accept: ROW_COUNT 1 and the new row in the same call', first.slice(0, 6).join(' '));
  check(first[10] === webHash('equip_item', cid, revision, payload), 'accept: payload_hash computed by MariaDB equals the Web hash');
  await c.query(`UPDATE persistent_agent_state SET revision=revision+7 WHERE char_id=${cid}`);
  const again = lastSet((await c.query(web.buildAgentCommandAcceptSql(id, cid, 'equip_item', payload, '', web.STATE_REVISION)))[0]).split('\t');
  check(again[0] === '0' && again[4] === String(revision), 'accept: a resend is ROW_COUNT 0 and returns the stored row (old revision)');
  const foreign = lastSet((await c.query(web.buildAgentCommandAcceptSql(id, cid + 1, 'equip_item', payload, '', web.STATE_REVISION)))[0]).split('\t');
  check(foreign[0] === '0' && foreign[1] === '', 'accept: another character\'s id is ROW_COUNT 0 and no row');
  const none = lastSet((await c.query(web.buildAgentCommandAcceptSql(randomUUID(), 999999, 'equip_item', payload, '', web.STATE_REVISION)))[0]).split('\t');
  check(none[0] === '0' && none[1] === '', 'accept: no state row inserts nothing');
  const quoted = randomUUID(), tricky = JSON.stringify({ text: "it's a \\ test 中文" });
  const q = lastSet((await c.query(web.buildAgentCommandAcceptSql(quoted, cid, 'dialog_input', tricky, '', web.STATE_REVISION)))[0]).split('\t');
  const [[[stored]]] = await c.query(`SELECT payload FROM persistent_agent_command WHERE command_id='${quoted}'`);
  check(q[0] === '1' && stored === tricky && q[10] === webHash('dialog_input', cid, Number(revision) + 7, tricky), 'accept: quotes, backslash and CJK round-trip and hash the same');
  const literal = randomUUID(), h = webHash('equip_item', cid, 3, payload);
  const v = lastSet((await c.query(web.buildAgentCommandAcceptSql(literal, cid, 'equip_item', payload, h, 3)))[0]).split('\t');
  check(v[0] === '1' && v[4] === '3' && v[10] === h, 'accept: a client revision is stored as sent');
}

async function lockStage() {
  const holder = await conn();
  await holder.query('BEGIN');
  await holder.query('SELECT COUNT(*) FROM persistent_agent_command');
  await holder.query('SET SESSION lock_wait_timeout=86400');
  const res = await runApply(['--action', 'apply', '--execute', 'true'], 30000);
  console.log(JSON.stringify({ stage: 'lock', apply_exit: res.code, apply_ms: Math.round(res.ms), killed: res.killed }));
  check(!res.killed && res.ms < 15000, 'lock: apply gives up within ~5 s per statement while a transaction holds the table', `ms=${Math.round(res.ms)}`);
  check(res.code === 3 && /DDL_LOCK_WAIT_TIMEOUT/.test(res.out), 'lock: explicit DDL_LOCK_WAIT_TIMEOUT exit code 3', `exit=${res.code}`);
  check(/"command_seq":false/.test(res.out), 'lock: command table stays as before', res.out.trim().split('\n').pop());
  await holder.query('COMMIT');
  const ok = await runApply(['--action', 'apply', '--execute', 'true'], 120000);
  check(ok.code === 0 && /"ok":true/.test(ok.out), 'lock: apply succeeds once the transaction is released', `exit=${ok.code} ms=${Math.round(ok.ms)}`);
  const rb = await runApply(['--action', 'rollback', '--execute', 'true'], 120000);
  check(rb.code === 0 && /"ok":true/.test(rb.out), 'lock: rollback through the script works');
  const big = await runApply(['--action', 'status', '--lock-wait', '31'], 10000);
  check(big.code !== 0 && /LOCK_WAIT_MUST_BE_1_TO_30/.test(big.out), 'lock: --lock-wait above 30 is refused');
  const nopw = await runApply(['--action', 'status', '--secret-file', join(root, 'no-such-secret.json')], 10000, { RO_DB_PASSWORD: '' });
  check(nopw.code !== 0 && /NO_DB_PASSWORD/.test(nopw.out), 'lock: no password -> refuse');
  await holder.end();
}

if (stage === 'teardown') {
  adminSql(`DROP DATABASE IF EXISTS \`${schema}\`; DROP USER IF EXISTS '${testUser}'@'127.0.0.1';`);
  console.log('TEARDOWN done');
  process.exit(0);
}
await load();
if (stage === 'lock') { await lockStage(); console.log(failures === 0 ? 'COMMAND_SEQ_APPLY_LOCK = PASS' : `COMMAND_SEQ_APPLY_LOCK = FAIL (${failures})`); process.exit(failures === 0 ? 0 : 1); }
const c = await conn();
check(!(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')), 'before: command_seq absent (baseline)');
const run1 = await applyUnderLoad(c, 'apply');
await verifyShape(c, 'after');
await sendOrder(c);
await acceptStatement(c);
const t0 = process.hrtime.bigint();
await c.query(MIGRATION);
const reMs = Number(process.hrtime.bigint() - t0) / 1e6;
check(reMs < 2000, 'idempotent: a second apply is a no-op', `ms=${Math.round(reMs)}`);
await verifyShape(c, 'second apply');
const [[[before]]] = await c.query('SELECT COUNT(*) FROM persistent_agent_command');
const r0 = process.hrtime.bigint();
await c.query(ROLLBACK);
const rollbackMs = Number(process.hrtime.bigint() - r0) / 1e6;
const [[[after]]] = await c.query('SELECT COUNT(*) FROM persistent_agent_command');
check(!(await columns(c, 'persistent_agent_command')).some((x) => x.startsWith('command_seq')) &&
  !(await columns(c, 'persistent_agent_state')).some((x) => /^(supply_config_revision|control_authority) /.test(x)) && before === after,
  'rollback: columns and keys gone, rows unchanged', `rows ${before} -> ${after}, ${Math.round(rollbackMs)} ms`);
check(!(await indexes(c)).some((x) => /command_seq/.test(x)), 'rollback: no command_seq key left');
await c.query(ROLLBACK);
check(true, 'rollback idempotent');
const run2 = await applyUnderLoad(c, 're-apply');
await verifyShape(c, 're-applied');
console.log(JSON.stringify({ rows: Number(before), apply_ms: Math.round(run1.ddlMs), longest_accept_ms: round(run1.maxMs), reapply_ms: Math.round(run2.ddlMs), rollback_ms: Math.round(rollbackMs) }));
await c.end();
console.log(failures === 0 ? 'COMMAND_SEQ_MIGRATION = PASS' : `COMMAND_SEQ_MIGRATION = FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
