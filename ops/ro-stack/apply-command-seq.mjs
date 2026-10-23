#!/usr/bin/env node
// G8L-211 P-ASYNC-Q: apply / roll back / inspect migration 018 (persistent_agent_command.command_seq,
// persistent_agent_state.supply_config_revision / control_authority). ISOLATED TEST DATABASE ONLY.
//   node ops/ro-stack/apply-command-seq.mjs --action status|apply|rollback --host 127.0.0.1 --port 3308
//        --database test_<name> --user <user> [--execute true] [--lock-wait 5] [--mariadb-bin <dir>]
// Every target option is required (no defaults). Only host 127.0.0.1, port 3308 and a test_* database are accepted; there
// is no production or override option. The password comes only from the RO_DB_PASSWORD environment variable; no file is read.
// Guards (all checked before any DDL, also on a dry run):
//   apply:    refused while any command is QUEUED and 018 is not yet complete (the rebuild numbers old rows in primary-key
//             order, which would reorder queued commands);
//   rollback: refused when any persistent_agent_state row has a non-default supply_config_revision / control_authority
//             (those columns hold N-POLICY / N-RELEASE data); there is no way to force it.
// The command table is rebuilt with LOCK=SHARED (MariaDB refuses LOCK=NONE for an AUTO_INCREMENT column): command
// INSERTs wait while it runs, so apply in a quiet window. Native reads the column once at map-server start: apply,
// then restart the map-server; roll back only with the map-server stopped (see the rollback file).
// Each DDL statement starts after SET SESSION lock_wait_timeout (rewritten to <--lock-wait>, default 5, max 30). If an
// open transaction holds a table, that DDL fails (exit 3, DDL_LOCK_WAIT_TIMEOUT), the table stays as before, and
// nothing is retried here; the statement before it (INSTANT state columns) may already be applied, which is harmless.
// Exit codes: 0 ok, 1 finished but state is not as expected, 2 refused (nothing changed), 3 DDL lock wait timeout,
// 4 SQL/client error.
import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILES = {
  apply: 'ops/ro-stack/sql/018-persistent-agent-command-seq.sql',
  rollback: 'ops/ro-stack/sql/rollback/018-persistent-agent-command-seq-rollback.sql',
};
const MAX_LOCK_WAIT_SECONDS = 30;
const OPTIONS = new Set(['action', 'execute', 'host', 'port', 'database', 'user', 'lock-wait', 'mariadb-bin']);
const refuse = (code, detail = '') => Object.assign(new Error(code + (detail ? ': ' + detail : '')), { refusal: true });

export function parseArgs(argv, env) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = /^--([a-z-]+)$/.exec(argv[i] ?? '')?.[1];
    if (!name || !OPTIONS.has(name) || argv[i + 1] === undefined) throw refuse('REFUSED_UNKNOWN_OPTION', String(argv[i]));
    o[name] = argv[i + 1];
  }
  const action = o.action ?? 'status';
  if (!['status', 'apply', 'rollback'].includes(action)) throw refuse('REFUSED_ACTION', 'must be status, apply or rollback');
  for (const n of ['host', 'port', 'database', 'user']) if (!o[n]) throw refuse('REFUSED_TARGET_NOT_EXPLICIT', '--' + n + ' is required');
  if (o.host !== '127.0.0.1') throw refuse('REFUSED_HOST', 'only 127.0.0.1');
  if (o.port !== '3308') throw refuse('REFUSED_PORT', 'only the isolated instance 3308');
  if (!/^test_[a-z0-9_]+$/.test(o.database)) throw refuse('REFUSED_DATABASE', 'only test_* schemas');
  if (!/^[A-Za-z0-9_]{1,32}$/.test(o.user)) throw refuse('REFUSED_USER');
  const lockWait = Number(o['lock-wait'] ?? '5');
  if (!Number.isInteger(lockWait) || lockWait < 1 || lockWait > MAX_LOCK_WAIT_SECONDS) throw refuse('LOCK_WAIT_MUST_BE_1_TO_' + MAX_LOCK_WAIT_SECONDS);
  if (!env.RO_DB_PASSWORD) throw refuse('NO_DB_PASSWORD', 'set the RO_DB_PASSWORD environment variable');
  return { action, execute: (o.execute ?? 'false') === 'true', host: o.host, port: 3308, database: o.database, user: o.user, lockWait,
    bin: o['mariadb-bin'] ?? 'C:\\Program Files\\MariaDB 12.3\\bin', password: env.RO_DB_PASSWORD };
}

const rows = (text) => String(text ?? '').split(/\r?\n/).filter(Boolean).map((l) => l.split('\t'));
// Shape of 018 as found in the database: the three columns with exact type / nullability / default / AUTO_INCREMENT, and
// both keys with the right uniqueness and column order. A column that merely exists (signed, nullable, wrong default) is not complete.
const BIGINT_UNSIGNED = /^bigint(\(\d+\))? unsigned$/i;
const unquote = (v) => String(v ?? '').replace(/^'(.*)'$/, '$1');
export function inspect(run) {
  // information_schema.COLUMNS fields: TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, EXTRA
  const cols = rows(run("SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND " +
    "((TABLE_NAME='persistent_agent_command' AND COLUMN_NAME='command_seq') OR (TABLE_NAME='persistent_agent_state' AND " +
    "COLUMN_NAME IN ('supply_config_revision','control_authority')));"));
  const col = (table, name) => cols.find((r) => r[0] === table && r[1] === name);
  const keys = rows(run("SELECT INDEX_NAME,NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE " +
    "TABLE_SCHEMA=DATABASE() AND TABLE_NAME='persistent_agent_command' AND INDEX_NAME IN ('uk_agent_command_seq','ix_agent_command_queued_seq') GROUP BY INDEX_NAME,NON_UNIQUE;"));
  const key = (name) => keys.find((r) => r[0] === name);
  const seq = col('persistent_agent_command', 'command_seq'), supply = col('persistent_agent_state', 'supply_config_revision'),
    authority = col('persistent_agent_state', 'control_authority');
  const s = {
    command_seq: !!seq, supply_config_revision: !!supply, control_authority: !!authority,
    seq_auto_increment: !!seq && BIGINT_UNSIGNED.test(seq[2]) && seq[3] === 'NO' && /auto_increment/i.test(seq[5] ?? ''),
    supply_ok: !!supply && BIGINT_UNSIGNED.test(supply[2]) && supply[3] === 'NO' && unquote(supply[4]) === '0',
    authority_ok: !!authority && /^varchar\(16\)$/i.test(authority[2]) && authority[3] === 'NO' && unquote(authority[4]) === 'PLAYER_DIRECTED',
    uk_agent_command_seq: key('uk_agent_command_seq')?.[1] === '0' && key('uk_agent_command_seq')?.[2] === 'command_seq',
    ix_agent_command_queued_seq: key('ix_agent_command_queued_seq')?.[1] === '1' && key('ix_agent_command_queued_seq')?.[2] === 'command_status,command_seq',
    keys_present: keys.length,
  };
  s.complete = s.seq_auto_increment && s.supply_ok && s.authority_ok && s.uk_agent_command_seq && s.ix_agent_command_queued_seq;
  s.absent = !s.command_seq && !s.supply_config_revision && !s.control_authority && keys.length === 0;
  return s;
}
export function assertCanApply(run) {
  if (inspect(run).complete) return;
  const queued = Number(run("SELECT COUNT(*) FROM persistent_agent_command WHERE command_status='QUEUED';"));
  if (queued > 0) throw refuse('REFUSED_QUEUED_ROWS', queued + ' QUEUED command(s); numbering old rows by primary key would reorder them. Wait until none is QUEUED.');
}
export function assertCanRollback(run) {
  const s = inspect(run);
  const conds = [s.supply_config_revision && 'supply_config_revision<>0', s.control_authority && "control_authority<>'PLAYER_DIRECTED'"].filter(Boolean);
  if (!conds.length) return;
  const used = Number(run(`SELECT COUNT(*) FROM persistent_agent_state WHERE ${conds.join(' OR ')};`));
  if (used > 0) throw refuse('REFUSED_STATE_COLUMNS_IN_USE', used + ' persistent_agent_state row(s) hold non-default supply_config_revision/control_authority; rolling back would lose them.');
}

function main() {
  const fail = (e) => { console.error(e.message); process.exit(e.refusal ? 2 : 4); };
  let cfg;
  try { cfg = parseArgs(process.argv.slice(2), process.env); } catch (e) { fail(e); }
  // --no-defaults first: the client reads no my.ini / .my.cnf, only these arguments and MYSQL_PWD.
  const base = ['--no-defaults', '--protocol=TCP', '--host=' + cfg.host, '--port=' + cfg.port, '--user=' + cfg.user, '--skip-ssl', '--batch', '--skip-column-names', cfg.database];
  // Every statement, reads included, runs after the session lock-wait bound, so a pending DDL elsewhere cannot hold even a
  // COUNT(*) for the server default (86400 s); the client process itself is killed after the bound plus 120 s.
  const run = (sql) => {
    const r = spawnSync(join(cfg.bin, 'mariadb.exe'), base, { input: `SET SESSION lock_wait_timeout=${cfg.lockWait};\n` + sql, encoding: 'utf8', windowsHide: true,
      timeout: (cfg.lockWait + 120) * 1000, env: { ...process.env, MYSQL_PWD: cfg.password } });
    if (r.error?.code === 'ETIMEDOUT')
      throw new Error(`SQL_TIMEOUT: the mariadb client was stopped after ${cfg.lockWait + 120} s; a DDL may still be running on the server: check SHOW PROCESSLIST for user ${cfg.user} and KILL it before retrying`);
    if (r.status !== 0) {
      const lines = (r.stderr ?? '').trim().split(/\r?\n/);
      const first = r.error?.message ?? lines.find((l) => l.startsWith('ERROR')) ?? lines[0];
      throw Object.assign(new Error('SQL_FAILED: ' + first), { lockTimeout: /ERROR 1205\b/.test(r.stderr ?? '') });
    }
    return (r.stdout ?? '').trim();
  };
  try {
    const st = inspect(run);
    console.log(JSON.stringify({ action: cfg.action, execute: cfg.execute, port: cfg.port, database: cfg.database, lock_wait_s: cfg.lockWait,
      rows: run('SELECT COUNT(*) FROM persistent_agent_command;'), ...st }));
    if (cfg.action === 'status') process.exit(st.complete || st.absent ? 0 : 1);
    if (cfg.action === 'apply') assertCanApply(run); else assertCanRollback(run);
    const LOCK_LINE = /^SET SESSION lock_wait_timeout=[0-9]+;\r?$/m;
    const file = readFileSync(join(root, FILES[cfg.action]), 'utf8');
    if (!LOCK_LINE.test(file)) throw new Error('SQL_FILE_MISSING_LOCK_WAIT_TIMEOUT');
    const sql = file.replace(LOCK_LINE, `SET SESSION lock_wait_timeout=${cfg.lockWait};`);
    if (!cfg.execute) { console.log('DRY_RUN (add --execute true to run)\n' + sql.trim()); process.exit(0); }
    const t0 = process.hrtime.bigint();
    try {
      run(sql);
    } catch (e) {
      const ms = Math.round(Number(process.hrtime.bigint() - t0) / 1e6);
      if (!e.lockTimeout) throw e;
      // The failed ALTER leaves its table untouched; report the state, do not retry.
      console.log(JSON.stringify({ done: cfg.action, ok: false, error: 'DDL_LOCK_WAIT_TIMEOUT', waited_ms: ms, lock_wait_s: cfg.lockWait,
        ...inspect(run), hint: 'a transaction holds persistent_agent_command or persistent_agent_state; retry later' }));
      process.exit(3);
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const after = inspect(run);
    const ok = cfg.action === 'apply' ? after.complete : after.absent;
    console.log(JSON.stringify({ done: cfg.action, ddl_ms: Math.round(ms), ...after, ok }));
    process.exit(ok ? 0 : 1);
  } catch (e) { fail(e); }
}
if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) main();
