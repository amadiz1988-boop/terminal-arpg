#!/usr/bin/env node
// G8L-211 N5-0: apply / roll back / inspect ix_agent_command_queued.
//   node ops/ro-stack/apply-command-queued-index.mjs --action status|apply|rollback
//        [--host 127.0.0.1] [--port 3307] [--database ragnarok] [--user ..] [--execute true]
// Default is a dry run. The password comes from env RO_DB_PASSWORD (never printed).
// Online DDL (INPLACE, LOCK=NONE); run it in an off-peak window, no restart needed.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = {
  apply: 'ops/ro-stack/sql/017-persistent-agent-command-queued-index.sql',
  rollback: 'ops/ro-stack/sql/rollback/017-persistent-agent-command-queued-index-rollback.sql',
};
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const action = arg('action', 'status');
const execute = arg('execute', 'false') === 'true';
const port = Number(arg('port', '3307'));
const database = arg('database', 'ragnarok');
const bin = arg('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
const base = ['--protocol=TCP', '--host=' + arg('host', '127.0.0.1'), '--port=' + port, '--user=' + arg('user', 'root'),
  '--skip-ssl', '--batch', '--skip-column-names', database];
const run = (sql) => {
  const r = spawnSync(join(bin, 'mariadb.exe'), base, { input: sql, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, MYSQL_PWD: process.env.RO_DB_PASSWORD ?? '' } });
  if (r.status !== 0) throw new Error('SQL_FAILED: ' + (r.error?.message ?? (r.stderr ?? '').trim().split(/\r?\n/)[0]));
  return (r.stdout ?? '').trim();
};
const indexState = () => run("SELECT INDEX_NAME,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS " +
  "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' GROUP BY INDEX_NAME ORDER BY 1;");

if (!['status', 'apply', 'rollback'].includes(action)) throw new Error('ACTION_MUST_BE_status_apply_or_rollback');
const before = indexState();
const has = (state) => state.split(/\r?\n/).some((l) => l.startsWith('ix_agent_command_queued\t'));
console.log(JSON.stringify({ action, execute, port, database, rows: run('SELECT COUNT(*) FROM persistent_agent_command;'),
  index_present: has(before), indexes: before.split(/\r?\n/) }));
if (action !== 'status') {
  const sql = readFileSync(join(root, FILES[action]), 'utf8');
  if (!execute) { console.log('DRY_RUN (add --execute true to run)\n' + sql.trim()); process.exit(0); }
  const t0 = process.hrtime.bigint();
  run(sql);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const after = indexState();
  const ok = action === 'apply' ? has(after) : !has(after);
  console.log(JSON.stringify({ done: action, ddl_ms: Math.round(ms), index_present: has(after), ok }));
  process.exit(ok ? 0 : 1);
}
