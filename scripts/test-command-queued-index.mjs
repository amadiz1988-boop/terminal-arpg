#!/usr/bin/env node
// G8L-211 N5-0 / T11: the Native "load queued commands" poll must use ix_agent_command_queued.
//   node scripts/test-command-queued-index.mjs --stage load     build isolated schema + ~232k rows
//   node scripts/test-command-queued-index.mjs --stage check    assert T11 (FAIL before migration, PASS after)
//   node scripts/test-command-queued-index.mjs --stage all      load, baseline, apply under concurrent INSERT,
//                                                               idempotency, check, rollback, re-apply
// Isolated MariaDB only (default 127.0.0.1:3308, schema test_g211_n5idx). Production ports are refused.
//   node scripts/test-command-queued-index.mjs --stage lock     MAJOR-1: apply script must fail fast (<= ~5 s) while a transaction
//                                                               holds the table, not block other queries long, and succeed afterwards
//   node scripts/test-command-queued-index.mjs --stage teardown drop the throwaway user and schema
// Setup/teardown go through the mariadb client as root (no password, isolated instance); the test itself connects as a
// throwaway schema-scoped user, because mysql2 cannot use root's auth plugin here. Needs mysql2 (package.json dependency).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, spawn } from 'node:child_process';
import mysql from 'mysql2/promise';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const stage = arg('stage', 'check');
const port = Number(arg('port', '3308'));
const schema = arg('schema', 'test_g211_n5idx');
const total = Number(arg('rows', '232000'));
const runs = Number(arg('runs', '50'));
const nativeRoot = arg('native-root', 'C:\\Users\\Administrator\\source\\ghost-island-rathena');
if ([3306, 3307, 6901, 6122, 5122, 8788].includes(port) || !/^test_[a-z0-9_]+$/.test(schema)) {
  console.error('REFUSED: isolated port and test_* schema only');
  process.exit(2);
}
const MIGRATION = readFileSync(join(root, 'ops/ro-stack/sql/017-persistent-agent-command-queued-index.sql'), 'utf8');
const ROLLBACK = readFileSync(join(root, 'ops/ro-stack/sql/rollback/017-persistent-agent-command-queued-index-rollback.sql'), 'utf8');

function admittedActions() {
  const r = spawnSync('git', ['-C', nativeRoot, 'show', 'origin/main:conf/persistent_agent_commands.json'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status === 0) {
    const names = JSON.parse(r.stdout).commands.filter((c) => c.enqueueAdmitted).map((c) => c.action);
    if (names.length) return { names, source: 'native origin/main contract' };
  }
  return { names: Array.from({ length: 60 }, (_, i) => 'synthetic_action_' + i), source: 'synthetic' };
}
const { names: actions, source: actionSource } = admittedActions();
const actionList = actions.map((a) => `'${a}'`).join(',');
// Same text as ghost-island-rathena src/map/persistent_agent_state.cpp (load queued commands).
const POLL = 'SELECT `command_id`,`char_id`,`action`,`payload`,`expected_revision` FROM `persistent_agent_command` ' +
  `WHERE \`command_status\`='QUEUED' AND \`action\` IN (${actionList}) ORDER BY \`requested_at\`,\`command_id\` LIMIT 32`;

const testUser = 'n5_' + schema.replace(/^test_(g211_)?/, '').slice(0, 24);
const testPassword = 'n5idx-' + schema;
const conn = () => mysql.createConnection({
  host: '127.0.0.1', port, user: testUser, password: testPassword,
  database: schema, multipleStatements: true, connectTimeout: 10000,
});
function adminSql(sql) {
  const bin = arg('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
  const r = spawnSync(join(bin, 'mariadb.exe'), ['--protocol=TCP', '--host=127.0.0.1', `--port=${port}`, '--user=root', '--skip-ssl'],
    { input: sql, encoding: 'utf8', windowsHide: true, env: { ...process.env, MYSQL_PWD: '' } });
  if (r.status !== 0) throw new Error('ADMIN_SQL_FAILED: ' + (r.stderr ?? '').trim().split(/\r?\n/)[0]);
}
const applyScript = join(root, arg('apply-script', 'ops/ro-stack/apply-command-queued-index.mjs'));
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
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(xs.length * p) - 1)];
const round = (x) => Math.round(x * 100) / 100;
const indexColumns = async (c) => {
  const [rows] = await c.query("SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) cols FROM information_schema.STATISTICS " +
    "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' GROUP BY INDEX_NAME");
  return rows.map((r) => `${r.INDEX_NAME}(${r.cols})`);
};

async function load() {
  adminSql(`DROP DATABASE IF EXISTS \`${schema}\`; CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; ` +
    `CREATE OR REPLACE USER '${testUser}'@'127.0.0.1' IDENTIFIED BY '${testPassword}'; GRANT ALL ON \`${schema}\`.* TO '${testUser}'@'127.0.0.1';`);
  const c = await conn();
  // Production shape: ops/ro-stack/sql/reference plus ix_agent_command_service_history from the live SHOW INDEX.
  await c.query(`CREATE TABLE persistent_agent_command (
    command_id char(36) NOT NULL, char_id int unsigned NOT NULL, action varchar(48) NOT NULL, payload longtext NOT NULL,
    payload_hash char(64) NOT NULL, expected_revision bigint unsigned NOT NULL, command_status varchar(16) NOT NULL,
    reason_code varchar(64) DEFAULT NULL, resulting_revision bigint unsigned DEFAULT NULL, requested_at datetime(3) NOT NULL,
    accepted_at datetime(3) DEFAULT NULL, confirmed_at datetime(3) DEFAULT NULL, result_json longtext DEFAULT NULL,
    PRIMARY KEY (command_id),
    KEY ix_agent_command_pending (char_id, command_status, requested_at),
    KEY ix_agent_command_service_history (char_id, action, command_status, accepted_at, requested_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  // Production-like mix: almost all terminal, two in flight, three QUEUED.
  const acts = actions.map((a) => `'${a}'`);
  await c.query(`SET @n=${acts.length}`);
  for (let from = 1; from <= total; from += 20000) {
    const to = Math.min(total, from + 19999);
    await c.query(`INSERT INTO persistent_agent_command
      (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,reason_code,resulting_revision,requested_at,accepted_at,confirmed_at,result_json)
      SELECT UUID(), 150000 + (seq MOD 80), ELT(1 + (seq MOD @n), ${acts.join(',')}),
        CONCAT('{"inventoryGeneration":', seq, ',"machineId":"m', seq MOD 7, '","note":"', REPEAT('x', 120), '"}'),
        SHA2(seq, 256), seq MOD 5000,
        CASE WHEN seq MOD 100 < 94 THEN 'CONFIRMED' WHEN seq MOD 100 < 99 THEN 'REJECTED' ELSE 'FAILED' END,
        NULL, seq MOD 5000, TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11) SECOND,
        TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11 + 1) SECOND, TIMESTAMP('2026-08-01 00:00:00') + INTERVAL (seq * 11 + 2) SECOND,
        CONCAT('{"ok":true,"detail":"', REPEAT('r', 200), '"}')
      FROM seq_${from}_to_${to}`);
  }
  await c.query("UPDATE persistent_agent_command SET command_status='ACCEPTED', confirmed_at=NULL, result_json=NULL ORDER BY requested_at DESC LIMIT 2");
  await c.query(`UPDATE persistent_agent_command SET command_status='QUEUED', accepted_at=NULL, confirmed_at=NULL, result_json=NULL, action='${actions[0]}' WHERE command_status='CONFIRMED' ORDER BY requested_at DESC LIMIT 3`);
  await c.query('ANALYZE TABLE persistent_agent_command');
  const [[row]] = await c.query("SELECT COUNT(*) n, SUM(command_status='QUEUED') queued, SUM(command_status='CONFIRMED') confirmed FROM persistent_agent_command");
  const [[sz]] = await c.query(`SELECT ROUND(data_length/1048576,1) data_mb, ROUND(index_length/1048576,1) index_mb FROM information_schema.tables WHERE table_schema='${schema}' AND table_name='persistent_agent_command'`);
  console.log(JSON.stringify({ loaded: row, size: sz, actionSource, admittedActions: actions.length }));
  await c.end();
}

async function measure(c, label) {
  const indexes = await indexColumns(c);
  const [explain] = await c.query('EXPLAIN ' + POLL);
  for (let i = 0; i < 5; i++) await c.query(POLL); // warm the buffer pool
  const times = [];
  let rows = 0;
  for (let i = 0; i < runs; i++) {
    const t0 = process.hrtime.bigint();
    const [r] = await c.query(POLL);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    rows = r.length;
  }
  const out = {
    label, p50_ms: round(pct(times, 0.5)), p95_ms: round(pct(times, 0.95)), max_ms: round(Math.max(...times)), runs,
    rows_returned: rows, indexes,
    explain: explain.map((e) => ({ key: e.key, type: e.type, rows: e.rows, extra: e.Extra })),
  };
  console.log(JSON.stringify(out));
  return out;
}

function assertT11(m) {
  const has = m.indexes.some((i) => i.startsWith('ix_agent_command_queued(command_status,requested_at,command_id)'));
  check(has, `${m.label}: SHOW INDEX has ix_agent_command_queued(command_status,requested_at,command_id)`);
  check(m.explain[0]?.key === 'ix_agent_command_queued', `${m.label}: EXPLAIN uses ix_agent_command_queued`,
    `key=${m.explain[0]?.key} type=${m.explain[0]?.type} rows=${m.explain[0]?.rows}`);
  check(!/filesort/i.test(m.explain[0]?.extra ?? ''), `${m.label}: no filesort`, m.explain[0]?.extra ?? '');
  check(m.p50_ms <= 2, `${m.label}: poll p50 <= 2 ms`, `p50=${m.p50_ms} p95=${m.p95_ms}`);
}

async function applyConcurrently(c, label) {
  // A second connection inserts continuously while the DDL runs; LOCK=NONE means none of them may block.
  const w = await conn();
  let stop = false, inserted = 0, maxMs = 0, err = null;
  const writer = (async () => {
    while (!stop) {
      const t0 = process.hrtime.bigint();
      try {
        await w.query("INSERT INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) " +
          "VALUES (UUID(),150001,?, '{\"probe\":1}', SHA2(RAND(),256), 1,'CONFIRMED', NOW(3))", [actions[0]]);
        inserted++;
      } catch (e) { err = e.message; break; }
      maxMs = Math.max(maxMs, Number(process.hrtime.bigint() - t0) / 1e6);
    }
  })();
  const t0 = process.hrtime.bigint();
  await c.query(MIGRATION);
  const ddlMs = Number(process.hrtime.bigint() - t0) / 1e6;
  stop = true;
  await writer;
  await w.end();
  console.log(JSON.stringify({ label, ddl_ms: Math.round(ddlMs), concurrent_inserts: inserted, max_insert_ms: round(maxMs), insert_error: err }));
  check(err === null && inserted > 0, `${label}: INSERT not blocked during ADD INDEX`, `inserts=${inserted} max_insert_ms=${round(maxMs)} ddl_ms=${Math.round(ddlMs)}`);
  check(maxMs < Math.max(1000, ddlMs / 2), `${label}: no INSERT stalled for the DDL duration`, `max_insert_ms=${round(maxMs)}`);
  await c.query("DELETE FROM persistent_agent_command WHERE payload='{\"probe\":1}'");
}

async function lockStage() {
  // MAJOR-1: Production lock_wait_timeout is 86400 s. A transaction that holds the table must make the apply script
  // fail fast (default 5 s), leave the table as before, and not stall other queries for long; once released, apply works.
  const holder = await conn();
  await holder.query('BEGIN');
  await holder.query('SELECT COUNT(*) FROM persistent_agent_command'); // shared MDL until COMMIT
  await holder.query('SET SESSION lock_wait_timeout=86400'); // like Production
  const probe = await conn();
  let probeError = null;
  const applying = runApply(['--action', 'apply', '--execute', 'true'], 20000);
  await new Promise((r) => setTimeout(r, 1500)); // let the DDL queue for its metadata lock
  const t0 = process.hrtime.bigint();
  await probe.query('SET SESSION lock_wait_timeout=15'); // safety net so a broken apply script cannot hang the test
  try {
  await probe.query('SELECT COUNT(*) FROM persistent_agent_command');
  await probe.query("INSERT INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) " +
    "VALUES (UUID(),150001,?, '{\"probe\":2}', SHA2(RAND(),256), 1,'CONFIRMED', NOW(3))", [actions[0]]);
  } catch (e) { probeError = e.message; }
  const probeMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const res = await applying;
  console.log(JSON.stringify({ stage: 'lock', apply_exit: res.code, apply_ms: Math.round(res.ms), probe_blocked_ms: Math.round(probeMs), killed: res.killed }));
  check(!res.killed && res.ms < 12000, 'lock: apply gives up within ~5 s while a transaction holds the table', `ms=${Math.round(res.ms)} killed=${res.killed}`);
  check(res.code === 3 && /DDL_LOCK_WAIT_TIMEOUT/.test(res.out), 'lock: explicit DDL_LOCK_WAIT_TIMEOUT exit code 3', `exit=${res.code}`);
  check(/"error":"DDL_LOCK_WAIT_TIMEOUT".*"index_present":false/.test(res.out) && !(await indexColumns(probe)).some((i) => i.startsWith('ix_agent_command_queued')),
    'lock: table stays BEFORE (no index)');
  check(probeError === null && probeMs < 9000, 'lock: other queries on the table are blocked only briefly', `blocked_ms=${Math.round(probeMs)} error=${probeError}`);
  const after = process.hrtime.bigint();
  await probe.query('SELECT COUNT(*) FROM persistent_agent_command');
  check(Number(process.hrtime.bigint() - after) / 1e6 < 1000, 'lock: table readable immediately after the timeout');
  await holder.query('COMMIT');
  const ok = await runApply(['--action', 'apply', '--execute', 'true'], 60000);
  check(ok.code === 0 && /"ok":true/.test(ok.out), 'lock: apply succeeds once the transaction is released', `exit=${ok.code} ms=${Math.round(ok.ms)}`);
  const rb = await runApply(['--action', 'rollback', '--execute', 'true'], 60000);
  check(rb.code === 0 && /"ok":true/.test(rb.out), 'lock: rollback through the script works');
  // Guards: bounded --lock-wait, and no password means refuse (nothing connects).
  const big = await runApply(['--action', 'status', '--lock-wait', '31'], 10000);
  check(big.code !== 0 && /LOCK_WAIT_MUST_BE_1_TO_30/.test(big.out), 'lock: --lock-wait above 30 is refused');
  const nopw = await runApply(['--action', 'status', '--secret-file', join(root, 'no-such-secret.json')], 10000, { RO_DB_PASSWORD: '' });
  check(nopw.code !== 0 && /NO_DB_PASSWORD/.test(nopw.out), 'lock: no password -> refuse (no wrong-user default)');
  await probe.query("DELETE FROM persistent_agent_command WHERE payload='{\"probe\":2}'");
  await probe.end();
  await holder.end();
}

if (stage === 'teardown') {
  adminSql(`DROP DATABASE IF EXISTS \`${schema}\`; DROP USER IF EXISTS '${testUser}'@'127.0.0.1';`);
  console.log('TEARDOWN done');
  process.exit(0);
}
if (stage === 'load' || stage === 'all' || stage === 'lock') await load();
if (stage === 'load') process.exit(0);
if (stage === 'lock') { await lockStage(); console.log(failures === 0 ? 'COMMAND_QUEUED_APPLY_LOCK = PASS' : `COMMAND_QUEUED_APPLY_LOCK = FAIL (${failures})`); process.exit(failures === 0 ? 0 : 1); }
const c = await conn();
if (stage === 'check') assertT11(await measure(c, 'check'));
if (stage === 'all') {
  const before = await measure(c, 'before');
  check(!before.indexes.some((i) => i.startsWith('ix_agent_command_queued')), 'before: index absent (baseline)');
  check(before.p50_ms > 20, 'before: baseline poll is a slow scan', `p50=${before.p50_ms}`);
  await applyConcurrently(c, 'apply');
  const after = await measure(c, 'after');
  assertT11(after);
  console.log(JSON.stringify({ speedup_p50: round(before.p50_ms / Math.max(after.p50_ms, 0.01)), before_p50: before.p50_ms, after_p50: after.p50_ms }));
  const count = async () => (await indexColumns(c)).filter((i) => i.startsWith('ix_agent_command_queued')).length;
  const n1 = await count();
  await c.query(MIGRATION);
  check(n1 === 1 && (await count()) === 1, 'idempotent: second apply leaves one index');
  const [[r0]] = await c.query('SELECT COUNT(*) n FROM persistent_agent_command');
  await c.query(ROLLBACK);
  const [[r1]] = await c.query('SELECT COUNT(*) n FROM persistent_agent_command');
  check((await count()) === 0 && r0.n === r1.n, 'rollback: index dropped, rows unchanged', `rows ${r0.n} -> ${r1.n}`);
  await c.query(ROLLBACK);
  check((await count()) === 0, 'rollback idempotent');
  await c.query(MIGRATION);
  assertT11(await measure(c, 're-applied'));
}
await c.end();
console.log(failures === 0 ? 'COMMAND_QUEUED_INDEX = PASS' : `COMMAND_QUEUED_INDEX = FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
