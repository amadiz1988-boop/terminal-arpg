#!/usr/bin/env node
// G8L-211 N5-0: apply / roll back / inspect ix_agent_command_queued.
//   node ops/ro-stack/apply-command-queued-index.mjs --action status|apply|rollback [--execute true]
//        [--lock-wait 5] [--host 127.0.0.1] [--port 3307] [--database ragnarok] [--user rathena_local]
// Default is a dry run against the canonical Production target (127.0.0.1:3307 ragnarok, user rathena_local).
// Password: env RO_DB_PASSWORD, else databasePassword in <repo>/.local/ro-stack/secrets.json (or --secret-file);
// no password means refuse. It is never printed. Isolated tests pass --host/--port/--database/--user explicitly.
// Online DDL (INPLACE, LOCK=NONE); run it in an off-peak window, no restart needed.
// The DDL needs a short exclusive metadata lock at start and end. Production lock_wait_timeout is 86400 s, so the DDL
// file starts with SET SESSION lock_wait_timeout (rewritten to <--lock-wait>, default 5, max 30). If an open transaction holds the
// table, the DDL fails (exit 3, DDL_LOCK_WAIT_TIMEOUT), the table stays as before, and nothing is retried here.
// KRM history rollback: ix_agent_command_queued makes KRM classifySchema report sql-4 as AMBIGUOUS
// (SERVICE_INDEX_BASE_SCHEMA_CHANGED). Run `--action rollback --execute true` before any KRM rollback/precheck.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = {
  apply: 'ops/ro-stack/sql/017-persistent-agent-command-queued-index.sql',
  rollback: 'ops/ro-stack/sql/rollback/017-persistent-agent-command-queued-index-rollback.sql',
};
const MAX_LOCK_WAIT_SECONDS = 30;
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const action = arg('action', 'status');
const execute = arg('execute', 'false') === 'true';
const port = Number(arg('port', '3307'));
const database = arg('database', 'ragnarok');
const bin = arg('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
const lockWait = Number(arg('lock-wait', '5'));
if (!['status', 'apply', 'rollback'].includes(action)) throw new Error('ACTION_MUST_BE_status_apply_or_rollback');
if (!Number.isInteger(lockWait) || lockWait < 1 || lockWait > MAX_LOCK_WAIT_SECONDS) throw new Error('LOCK_WAIT_MUST_BE_1_TO_' + MAX_LOCK_WAIT_SECONDS);

function resolvePassword() {
  if (process.env.RO_DB_PASSWORD) return process.env.RO_DB_PASSWORD;
  const file = arg('secret-file', join(root, '.local', 'ro-stack', 'secrets.json'));
  if (existsSync(file)) {
    const password = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).databasePassword;
    if (password) return String(password);
  }
  throw new Error('NO_DB_PASSWORD: set RO_DB_PASSWORD or provide databasePassword via --secret-file');
}
const password = resolvePassword();
const base = ['--protocol=TCP', '--host=' + arg('host', '127.0.0.1'), '--port=' + port, '--user=' + arg('user', 'rathena_local'),
  '--skip-ssl', '--batch', '--skip-column-names', database];
const run = (sql) => {
  const r = spawnSync(join(bin, 'mariadb.exe'), base, { input: sql, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, MYSQL_PWD: password } });
  if (r.status !== 0) {
    const lines = (r.stderr ?? '').trim().split(/\r?\n/);
    const first = r.error?.message ?? lines.find((l) => l.startsWith('ERROR')) ?? lines[0];
    throw Object.assign(new Error('SQL_FAILED: ' + first), { lockTimeout: /ERROR 1205\b/.test(r.stderr ?? '') });
  }
  return (r.stdout ?? '').trim();
};
const indexState = () => run("SELECT INDEX_NAME,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS " +
  "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' GROUP BY INDEX_NAME ORDER BY 1;");

const before = indexState();
const has = (state) => state.split(/\r?\n/).some((l) => l.startsWith('ix_agent_command_queued\t'));
console.log(JSON.stringify({ action, execute, port, database, lock_wait_s: lockWait, rows: run('SELECT COUNT(*) FROM persistent_agent_command;'),
  index_present: has(before), indexes: before.split(/\r?\n/) }));
if (action !== 'status') {
  const LOCK_LINE = /^SET SESSION lock_wait_timeout=[0-9]+;$/m;
  const file = readFileSync(join(root, FILES[action]), 'utf8');
  if (!LOCK_LINE.test(file)) throw new Error('SQL_FILE_MISSING_LOCK_WAIT_TIMEOUT');
  const sql = file.replace(LOCK_LINE, `SET SESSION lock_wait_timeout=${lockWait};`);
  if (!execute) { console.log('DRY_RUN (add --execute true to run)\n' + sql.trim()); process.exit(0); }
  const t0 = process.hrtime.bigint();
  try {
    run(`SET SESSION lock_wait_timeout=${lockWait};\n` + sql);
  } catch (e) {
    const ms = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
    if (!e.lockTimeout) throw e;
    // The failed ALTER leaves the table untouched; report the state, do not retry.
    console.log(JSON.stringify({ done: action, ok: false, error: 'DDL_LOCK_WAIT_TIMEOUT', waited_ms: ms, lock_wait_s: lockWait,
      index_present: has(indexState()), hint: 'a transaction holds persistent_agent_command; retry later' }));
    process.exit(3);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const after = indexState();
  const ok = action === 'apply' ? has(after) : !has(after);
  console.log(JSON.stringify({ done: action, ddl_ms: Math.round(ms), index_present: has(after), ok }));
  process.exit(ok ? 0 : 1);
}
